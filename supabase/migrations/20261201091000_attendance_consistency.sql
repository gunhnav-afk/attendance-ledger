create or replace function public.calc_worked_minutes(
  p_check_in    timestamptz,
  p_check_out   timestamptz,
  p_break_start time,
  p_break_end   time
)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_in_vn timestamp := p_check_in at time zone 'Asia/Ho_Chi_Minh';
  v_out_vn timestamp := p_check_out at time zone 'Asia/Ho_Chi_Minh';
  v_break_seconds numeric := 0;
begin
  if p_check_in is null or p_check_out is null or p_check_out <= p_check_in then
    return 0;
  end if;

  if p_break_end > p_break_start then
    select coalesce(sum(greatest(0, extract(epoch from
      (least(v_out_vn, (v_in_vn::date + d.day_offset) + p_break_end)
       - greatest(v_in_vn, (v_in_vn::date + d.day_offset) + p_break_start))
    ))), 0)
    into v_break_seconds
    from generate_series(0, v_out_vn::date - v_in_vn::date) as d(day_offset);
  end if;

  return greatest(0, floor((extract(epoch from (p_check_out - p_check_in)) - v_break_seconds) / 60)::integer);
end;
$$;

revoke execute on function public.calc_worked_minutes(timestamptz, timestamptz, time, time) from public, anon, authenticated;

-- Share the open-session rule between the status panel and QR submission.
create function public.active_attendance_id(p_user_id uuid, p_now timestamptz)
returns uuid
language sql
stable
set search_path = ''
as $$
  select a.id
  from public.attendance_logs a
  left join public.workshop_shifts s on s.id = a.shift_id
  where a.user_id = p_user_id and a.check_out_at is null
    and (
      a.work_date = (p_now at time zone 'Asia/Ho_Chi_Minh')::date
      or (
        a.work_date = (p_now at time zone 'Asia/Ho_Chi_Minh')::date - 1
        and a.check_in_at > p_now - interval '24 hours'
        and (a.is_overtime or (
          s.end_time <= s.start_time
          and not coalesce(a.sewing_standard, public.uses_standard_sewing_hours(a.user_id, a.shift_id))
        ))
      )
    )
  order by a.work_date desc, a.check_in_at desc, a.id desc
  limit 1;
$$;

revoke execute on function public.active_attendance_id(uuid, timestamptz) from public, anon, authenticated;

drop function public.submit_qr_attendance(text, double precision, double precision, double precision, boolean);

create or replace function public.submit_qr_attendance(
  p_qr_token      text,
  p_lat           double precision,
  p_lng           double precision,
  p_accuracy_m    double precision default null,
  p_confirm_early boolean default false,
  p_expected_attendance_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_settings   public.workshop_settings%rowtype;
  v_shift      public.workshop_shifts%rowtype;
  v_row_shift  public.workshop_shifts%rowtype;
  v_grant      public.attendance_grants%rowtype;
  v_now        timestamptz;
  v_today      date;
  v_distance   double precision;
  v_open_row   public.attendance_logs%rowtype;
  v_last_row   public.attendance_logs%rowtype;
  v_end_at     timestamptz;
  v_worked_min integer;
  v_ot_min     integer;
  v_sewing     boolean;
  v_record_id  uuid;
  v_bstart     time;
  v_bend       time;
  v_early      boolean := false;
begin
  if v_uid is null or not public.is_approved_member() then
    raise exception 'Tài khoản chưa đăng nhập hoặc chưa được duyệt vào xưởng' using errcode = '42501';
  end if;

  if coalesce(btrim(p_qr_token), '') = '' then
    raise exception 'Thiếu mã QR chấm công';
  end if;

  select * into v_settings
  from public.workshop_settings
  where id = 1 and qr_token = btrim(p_qr_token);

  if not found then
    raise exception 'Mã QR không hợp lệ hoặc đã được quản lý đổi mới';
  end if;

  if v_settings.latitude is null or v_settings.longitude is null then
    raise exception 'Quản lý chưa cài đặt vị trí bản đồ của xưởng may';
  end if;

  if p_lat is null or p_lng is null or p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180 then
    raise exception 'Không đọc được toạ độ GPS hợp lệ từ thiết bị';
  end if;

  if p_accuracy_m is null or not (p_accuracy_m between 0 and v_settings.max_gps_accuracy_m) then
    raise exception 'Bạn không thể chấm công tại khu vực này';
  end if;

  v_distance := public.haversine_meters(v_settings.latitude, v_settings.longitude, p_lat, p_lng);

  if v_distance > v_settings.allowed_radius_m then
    raise exception 'Bạn không thể chấm công tại khu vực này';
  end if;

  -- Ca của nhân viên hoặc ca mặc định
  select s.* into v_shift
  from public.profiles p
  join public.workshop_shifts s on s.id = p.shift_id
  where p.id = v_uid;

  if not found then
    select * into v_shift
    from public.workshop_shifts
    where is_default = true
    order by created_at asc
    limit 1;
  end if;

  -- Serialize reads and writes even when there is no attendance row to lock.
  perform pg_advisory_xact_lock(hashtextextended('attendance:' || v_uid::text, 0));
  v_now := clock_timestamp();
  v_today := (v_now at time zone 'Asia/Ho_Chi_Minh')::date;

  select * into v_open_row
  from public.attendance_logs a
  where a.id = public.active_attendance_id(v_uid, v_now)
  for update;

  if coalesce(p_confirm_early, false)
     and (p_expected_attendance_id is null or v_open_row.id is distinct from p_expected_attendance_id) then
    raise exception 'Ca cần xác nhận đã thay đổi. Vui lòng quét lại mã QR';
  end if;

  -- ĐANG TRONG CA -> tan ca
  if found then
    v_sewing := coalesce(v_open_row.sewing_standard, public.uses_standard_sewing_hours(
      v_uid, case when v_open_row.is_overtime then v_shift.id else v_open_row.shift_id end
    ));
    if extract(epoch from (v_now - v_open_row.check_in_at)) < 300 then
      return jsonb_build_object(
        'id', v_open_row.id,
        'action', 'already_in',
        'timestamp', v_open_row.check_in_at,
        'shift_name', v_open_row.shift_name
      );
    end if;

    if v_sewing and not v_open_row.is_overtime then
      v_end_at := (v_open_row.work_date + time '17:00') at time zone 'Asia/Ho_Chi_Minh';
    elsif v_open_row.shift_id is not null and not v_open_row.is_overtime then
      select * into v_row_shift from public.workshop_shifts where id = v_open_row.shift_id;
      if found then
        v_end_at := public.shift_end_at(v_open_row.work_date, v_row_shift.start_time, v_row_shift.end_time);
        v_bstart := v_row_shift.break_start;
        v_bend := v_row_shift.break_end;
      end if;
    elsif v_open_row.shift_id is null and not v_open_row.is_overtime then
      -- Lượt cũ chưa gắn ca: giữ cách trừ nghỉ trưa như trước
      v_bstart := coalesce(v_shift.break_start, v_settings.break_start);
      v_bend := coalesce(v_shift.break_end, v_settings.break_end);
    end if;

    if v_end_at is not null and v_now < v_end_at then
      if not coalesce(p_confirm_early, false) then
        return jsonb_build_object(
          'id', v_open_row.id,
          'action', 'confirm_early',
          'timestamp', v_open_row.check_in_at,
          'shift_name', v_open_row.shift_name,
          'shift_end', to_char(v_end_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI')
        );
      end if;
      v_early := true;
    end if;

    if v_open_row.is_overtime then
      v_worked_min := 0;
      v_ot_min := coalesce(v_open_row.overtime_override_minutes, least(1440, public.calc_worked_minutes(
        v_open_row.check_in_at, v_now,
        case when v_sewing then time '17:30' end,
        case when v_sewing then time '18:00' end
      )));
    elsif v_sewing then
      select m.regular_minutes, coalesce(v_open_row.overtime_override_minutes, m.overtime_minutes)
      into v_worked_min, v_ot_min
      from public.standard_sewing_minutes(v_open_row.work_date, v_open_row.check_in_at, v_now) m;
    else
      v_worked_min := public.calc_worked_minutes(v_open_row.check_in_at, v_now, v_bstart, v_bend);
      v_ot_min := v_open_row.overtime_minutes;
    end if;

    update public.attendance_logs
    set check_out_at         = v_now,
        check_out_lat        = p_lat,
        check_out_lng        = p_lng,
        check_out_distance_m = round(v_distance::numeric, 1),
        worked_minutes       = v_worked_min,
        overtime_minutes     = v_ot_min,
        sewing_standard      = v_sewing,
        left_early           = v_early
    where id = v_open_row.id
    returning id into v_record_id;

    return jsonb_build_object(
      'id', v_record_id,
      'action', 'check_out',
      'timestamp', v_now,
      'distance_m', round(v_distance::numeric, 1),
      'worked_minutes', case when v_open_row.is_overtime then v_ot_min else v_worked_min end,
      'overtime_minutes', v_ot_min,
      'is_overtime', v_open_row.is_overtime,
      'left_early', v_early
    );
  end if;

  -- CHƯA CÓ CA MỞ: đã xong ca trong ngày thì cần phiếu phân công
  select * into v_last_row
  from public.attendance_logs a
  where a.user_id = v_uid
    and a.work_date = v_today
  order by a.check_out_at desc nulls last
  limit 1;

  if found then
    select * into v_grant
    from public.attendance_grants g
    where g.user_id = v_uid
      and g.work_date = v_today
      and g.used_attendance_id is null
      and v_last_row.check_out_at <= v_now - interval '5 seconds'
    order by g.created_at asc, g.id asc
    limit 1
    for update;

    if not found then
      return jsonb_build_object(
        'id', v_last_row.id,
        'action', 'completed',
        'timestamp', v_last_row.check_out_at,
        'check_in_at', v_last_row.check_in_at,
        'shift_name', v_last_row.shift_name
      );
    end if;

    if v_grant.kind = 'shift' then
      select * into v_row_shift from public.workshop_shifts where id = v_grant.shift_id;
    end if;
    v_sewing := public.uses_standard_sewing_hours(v_uid,
      case when v_grant.kind = 'shift' then v_row_shift.id else v_shift.id end);

    insert into public.attendance_logs (
      user_id, work_date, check_in_at,
      check_in_lat, check_in_lng, check_in_distance_m,
      source, shift_id, shift_name, grant_id, is_overtime, note, sewing_standard
    )
    values (
      v_uid, v_today, v_now,
      p_lat, p_lng, round(v_distance::numeric, 1),
      'qr_gps',
      case when v_grant.kind = 'shift' then v_row_shift.id end,
      case when v_grant.kind = 'shift' then coalesce(v_row_shift.name, 'Ca phân công') else 'Tăng ca' end,
      v_grant.id,
      v_grant.kind = 'overtime',
      v_grant.note,
      v_sewing
    )
    returning id into v_record_id;

    update public.attendance_grants set used_attendance_id = v_record_id where id = v_grant.id;

    return jsonb_build_object(
      'id', v_record_id,
      'action', 'check_in',
      'timestamp', v_now,
      'distance_m', round(v_distance::numeric, 1),
      'worked_minutes', 0,
      'is_overtime', v_grant.kind = 'overtime'
    );
  end if;

  -- A duplicate arriving just after an overnight checkout must not start today's shift.
  select * into v_last_row
  from public.attendance_logs a
  where a.user_id = v_uid and a.work_date = v_today - 1
    and a.check_out_at between v_now - interval '5 seconds' and v_now
  order by a.check_out_at desc
  limit 1;

  if found then
    return jsonb_build_object(
      'id', v_last_row.id,
      'action', 'completed',
      'timestamp', v_last_row.check_out_at,
      'check_in_at', v_last_row.check_in_at,
      'shift_name', v_last_row.shift_name
    );
  end if;

  -- LẦN ĐẦU TRONG NGÀY -> vào ca theo ca được gán
  insert into public.attendance_logs (
    user_id, work_date, check_in_at,
    check_in_lat, check_in_lng, check_in_distance_m,
    source, shift_id, shift_name, sewing_standard
  )
  values (
    v_uid, v_today, v_now,
    p_lat, p_lng, round(v_distance::numeric, 1),
    'qr_gps', v_shift.id, v_shift.name, public.uses_standard_sewing_hours(v_uid, v_shift.id)
  )
  returning id into v_record_id;

  return jsonb_build_object(
    'id', v_record_id,
    'action', 'check_in',
    'timestamp', v_now,
    'distance_m', round(v_distance::numeric, 1),
    'worked_minutes', 0,
    'is_overtime', false
  );
end;
$$;

revoke execute on function public.submit_qr_attendance(text, double precision, double precision, double precision, boolean, uuid) from public, anon;
grant execute on function public.submit_qr_attendance(text, double precision, double precision, double precision, boolean, uuid) to authenticated;

create or replace function public.get_my_attendance_today()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_today  date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  v_open   public.attendance_logs%rowtype;
  v_last   public.attendance_logs%rowtype;
  v_shift  public.workshop_shifts%rowtype;
  v_grant  public.attendance_grants%rowtype;
  v_gshift text;
  v_end_at timestamptz;
begin
  if v_uid is null or not public.is_approved_member() then
    raise exception 'Tài khoản chưa đăng nhập hoặc chưa được duyệt vào xưởng' using errcode = '42501';
  end if;

  select * into v_grant
  from public.attendance_grants g
  where g.user_id = v_uid and g.work_date = v_today and g.used_attendance_id is null
  order by g.created_at asc, g.id asc
  limit 1;
  if found and v_grant.shift_id is not null then
    select name into v_gshift from public.workshop_shifts where id = v_grant.shift_id;
  end if;

  select * into v_open
  from public.attendance_logs a
  where a.id = public.active_attendance_id(v_uid, now());

  if found then
    if not v_open.is_overtime then
      if coalesce(v_open.sewing_standard, public.uses_standard_sewing_hours(v_uid, v_open.shift_id)) then
        v_end_at := (v_open.work_date + time '17:00') at time zone 'Asia/Ho_Chi_Minh';
      elsif v_open.shift_id is not null then
        select * into v_shift from public.workshop_shifts where id = v_open.shift_id;
        v_end_at := public.shift_end_at(v_open.work_date, v_shift.start_time, v_shift.end_time);
      end if;
    end if;
    return jsonb_build_object(
      'state', 'in_shift',
      'check_in_at', v_open.check_in_at,
      'shift_name', v_open.shift_name,
      'shift_end', to_char(v_end_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI'),
      'shift_end_at', v_end_at,
      'is_overtime', v_open.is_overtime
    );
  end if;

  select * into v_last
  from public.attendance_logs a
  where a.user_id = v_uid and a.work_date = v_today
  order by a.check_out_at desc nulls last
  limit 1;

  if found then
    return jsonb_build_object(
      'state', 'completed',
      'check_in_at', v_last.check_in_at,
      'check_out_at', v_last.check_out_at,
      'shift_name', v_last.shift_name,
      'grant_kind', v_grant.kind,
      'grant_shift_name', case when v_grant.id is null then null
        when v_grant.kind = 'overtime' then 'Tăng ca' else coalesce(v_gshift, 'Ca phân công') end
    );
  end if;

  return jsonb_build_object('state', 'none');
end;
$$;

create or replace function public.admin_upsert_attendance(
  p_attendance_id    uuid,
  p_user_id          uuid,
  p_work_date        date,
  p_check_in_at      timestamptz,
  p_check_out_at     timestamptz,
  p_note             text,
  p_shift_id         uuid default null,
  p_overtime_minutes integer default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing   public.attendance_logs%rowtype;
  v_settings   public.workshop_settings%rowtype;
  v_shift      public.workshop_shifts%rowtype;
  v_shift_id   uuid := p_shift_id;
  v_shift_name text;
  v_bstart     time;
  v_bend       time;
  v_worked_min integer := 0;
  v_ot_min     integer := coalesce(p_overtime_minutes, 0);
  v_sewing     boolean;
  v_end_at     timestamptz;
  v_id         uuid;
begin
  if not public.is_manager() then
    raise exception 'Chỉ quản lý xưởng được chỉnh sửa bảng chấm công' using errcode = '42501';
  end if;

  if p_work_date is null or p_work_date > (now() at time zone 'Asia/Ho_Chi_Minh')::date then
    raise exception 'Không được chấm công cho ngày trong tương lai';
  end if;

  if p_check_in_at is null then
    raise exception 'Vui lòng nhập giờ vào ca';
  end if;

  if not isfinite(p_check_in_at) or p_check_in_at > now()
     or (p_check_out_at is not null and (not isfinite(p_check_out_at) or p_check_out_at > now())) then
    raise exception 'Giờ vào ca và giờ tan ca phải là thời điểm hợp lệ đã qua';
  end if;

  if (p_check_in_at at time zone 'Asia/Ho_Chi_Minh')::date <> p_work_date then
    raise exception 'Ngày công phải trùng ngày vào ca theo giờ Việt Nam';
  end if;

  if p_check_out_at is not null and p_check_out_at <= p_check_in_at then
    raise exception 'Giờ tan ca phải sau giờ vào ca';
  end if;

  if v_ot_min < 0 or v_ot_min > 1440 then
    raise exception 'Số phút tăng ca không hợp lệ (0–1440 phút)';
  end if;

  if p_check_out_at > p_check_in_at + interval '24 hours' then
    raise exception 'Một ca làm không được dài quá 24 giờ';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('attendance:' || p_user_id::text, 0));

  if p_attendance_id is not null then
    select * into v_existing from public.attendance_logs where id = p_attendance_id for update;
    if not found then
      raise exception 'Không tìm thấy dòng chấm công cần sửa';
    end if;
    if v_existing.grant_id is not null
       and (v_existing.user_id is distinct from p_user_id or v_existing.work_date is distinct from p_work_date) then
      raise exception 'Không thể đổi nhân viên hoặc ngày của lượt đã dùng phân công';
    end if;
  end if;

  if p_check_out_at is null and exists (
    select 1 from public.attendance_logs a
    where a.user_id = p_user_id and a.work_date = p_work_date and a.check_out_at is null
      and a.id is distinct from p_attendance_id
  ) then
    raise exception 'Nhân viên đã có ca chưa tan trong ngày này';
  end if;

  if (v_existing.user_id, v_existing.check_in_at, v_existing.check_out_at)
       is distinct from (p_user_id, p_check_in_at, p_check_out_at)
     and exists (
       select 1 from public.attendance_logs a
       where a.user_id = p_user_id and a.id is distinct from p_attendance_id
         and (a.check_out_at is not null or a.work_date = p_work_date)
         and a.check_in_at < coalesce(p_check_out_at, now())
         and coalesce(a.check_out_at, now()) > p_check_in_at
     ) then
    raise exception 'Khoảng giờ này trùng với lượt chấm công khác của nhân viên';
  end if;

  select * into v_settings from public.workshop_settings where id = 1;

  if v_shift_id is null then
    select shift_id into v_shift_id from public.profiles where id = p_user_id;
  end if;

  if v_shift_id is not null then
    select * into v_shift from public.workshop_shifts where id = v_shift_id;
  end if;

  if v_shift.id is null then
    select * into v_shift from public.workshop_shifts where is_default = true order by created_at asc limit 1;
  end if;

  if v_shift.id is not null then
    v_shift_id   := v_shift.id;
    v_shift_name := v_shift.name;
    v_bstart     := v_shift.break_start;
    v_bend       := v_shift.break_end;
  else
    v_bstart := v_settings.break_start;
    v_bend   := v_settings.break_end;
  end if;

  v_sewing := case
    when v_existing.user_id = p_user_id and (v_existing.is_overtime or v_existing.shift_id is not distinct from v_shift_id)
      then coalesce(v_existing.sewing_standard, public.uses_standard_sewing_hours(p_user_id, v_shift_id))
    else public.uses_standard_sewing_hours(p_user_id, v_shift_id)
  end;

  if v_existing.is_overtime then
    if p_overtime_minutes is null or (not v_sewing and v_ot_min = v_existing.overtime_minutes
         and (p_check_in_at, p_check_out_at) is distinct from (v_existing.check_in_at, v_existing.check_out_at)) then
      v_ot_min := public.calc_worked_minutes(
        p_check_in_at, p_check_out_at,
        case when v_sewing then time '17:30' end,
        case when v_sewing then time '18:00' end
      );
    end if;
    v_shift_id := null;
    v_shift_name := v_existing.shift_name;
  elsif v_sewing then
    select m.regular_minutes, coalesce(p_overtime_minutes, m.overtime_minutes)
    into v_worked_min, v_ot_min
    from public.standard_sewing_minutes(p_work_date, p_check_in_at, p_check_out_at) m;
    v_end_at := (p_work_date + time '17:00') at time zone 'Asia/Ho_Chi_Minh';
  else
    v_worked_min := public.calc_worked_minutes(p_check_in_at, p_check_out_at, v_bstart, v_bend);
    v_end_at := public.shift_end_at(p_work_date, v_shift.start_time, v_shift.end_time);
  end if;

  if p_attendance_id is null then
    insert into public.attendance_logs (
      user_id, work_date, check_in_at, check_out_at,
      worked_minutes, overtime_minutes, shift_id, shift_name,
      source, note, adjusted_by, sewing_standard, overtime_override_minutes
    )
    values (
      p_user_id, p_work_date, p_check_in_at, p_check_out_at,
      v_worked_min, v_ot_min, v_shift_id, v_shift_name,
      'manual', nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), v_sewing,
      case when v_sewing then p_overtime_minutes end
    )
    returning id into v_id;
  else
    update public.attendance_logs
    set user_id          = p_user_id,
        work_date        = p_work_date,
        check_in_at      = p_check_in_at,
        check_out_at     = p_check_out_at,
        worked_minutes   = v_worked_min,
        overtime_minutes = v_ot_min,
        sewing_standard  = v_sewing,
        overtime_override_minutes = case when v_sewing then p_overtime_minutes end,
        shift_id         = v_shift_id,
        shift_name       = v_shift_name,
        left_early       = source = 'qr_gps' and not is_overtime and coalesce(p_check_out_at < v_end_at, false),
        note             = nullif(btrim(coalesce(p_note, '')), ''),
        adjusted_by      = auth.uid()
    where id = p_attendance_id
    returning id into v_id;

  end if;

  return v_id;
end;
$$;

notify pgrst, 'reload schema';
