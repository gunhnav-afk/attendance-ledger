-- Use calc_shift_worked_minutes (supporting multiple break windows) in submit_qr_attendance and upsert_manual_attendance.
create or replace function public.submit_qr_attendance(
  p_qr_token      text,
  p_lat           double precision,
  p_lng           double precision,
  p_accuracy_m    double precision default null,
  p_confirm_early boolean default false,
  p_expected_attendance_id uuid default null,
  p_shift_id      uuid default null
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
  v_open_row   public.attendance_logs%rowtype;
  v_last_row   public.attendance_logs%rowtype;
  v_distance   double precision;
  v_worked_min integer;
  v_ot_min     integer;
  v_record_id  uuid;
  v_shift_end  timestamptz;
  v_shift_end_local time;
  v_left_early boolean;
  v_use_sewing boolean;
begin
  if v_uid is null then
    raise exception 'Chưa đăng nhập' using errcode = '42501';
  end if;

  if not public.is_approved_member() then
    raise exception 'Tài khoản của bạn chưa được duyệt vào xưởng Thiên Bảo Clothes' using errcode = '42501';
  end if;

  if p_lat is null or p_lng is null
     or p_lat < -90 or p_lat > 90
     or p_lng < -180 or p_lng > 180 then
    raise exception 'Toạ độ GPS không hợp lệ';
  end if;

  select * into v_settings
  from public.workshop_settings
  where id = 1;

  if not found or v_settings.qr_token <> coalesce(p_qr_token, '') then
    raise exception 'Mã QR không hợp lệ hoặc đã bị vô hiệu hoá';
  end if;

  if v_settings.latitude is null or v_settings.longitude is null then
    raise exception 'Xưởng chưa ghim vị trí trên bản đồ. Liên hệ quản lý để cài đặt.';
  end if;

  if p_accuracy_m is not null and p_accuracy_m > v_settings.max_gps_accuracy_m then
    raise exception 'Bạn không thể chấm công tại khu vực này';
  end if;

  v_distance := public.haversine_meters(v_settings.latitude, v_settings.longitude, p_lat, p_lng);

  if v_distance > v_settings.allowed_radius_m then
    raise exception 'Bạn không thể chấm công tại khu vực này';
  end if;

  if p_shift_id is not null then
    select * into v_shift from public.workshop_shifts where id = p_shift_id;
  end if;

  if v_shift.id is null then
    select s.* into v_shift
    from public.profiles p
    join public.workshop_shifts s on s.id = p.shift_id
    where p.id = v_uid;
  end if;

  if v_shift.id is null then
    select * into v_shift
    from public.workshop_shifts
    where is_default = true
    order by created_at asc
    limit 1;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('attendance:' || v_uid::text, 0));
  v_now := clock_timestamp();
  v_today := (v_now at time zone 'Asia/Ho_Chi_Minh')::date;

  select * into v_open_row
  from public.attendance_logs a
  where a.id = public.active_attendance_id(v_uid, v_now)
  for update;

  if found then
    if extract(epoch from (v_now - v_open_row.check_in_at)) < 5 then
      return jsonb_build_object(
        'id', v_open_row.id,
        'action', 'check_in',
        'timestamp', v_open_row.check_in_at,
        'distance_m', v_open_row.check_in_distance_m,
        'worked_minutes', 0,
        'is_overtime', v_open_row.is_overtime
      );
    end if;

    v_use_sewing := coalesce(
      v_open_row.sewing_standard,
      public.uses_standard_sewing_hours(v_uid, case when v_open_row.is_overtime then v_shift.id else v_open_row.shift_id end)
    );

    if v_open_row.is_overtime then
      v_row_shift := null;
    elsif v_open_row.shift_id is not null then
      select * into v_row_shift from public.workshop_shifts where id = v_open_row.shift_id;
    elsif v_shift.id is not null then
      v_row_shift := v_shift;
    end if;

    v_shift_end := null;
    if not v_open_row.is_overtime then
      if v_use_sewing then
        v_shift_end := (v_open_row.work_date::text || ' 17:00:00')::timestamp at time zone 'Asia/Ho_Chi_Minh';
        v_shift_end_local := '17:00:00'::time;
      elsif v_row_shift.id is not null then
        if v_row_shift.end_time > v_row_shift.start_time then
          v_shift_end := (v_open_row.work_date::text || ' ' || v_row_shift.end_time::text)::timestamp at time zone 'Asia/Ho_Chi_Minh';
        else
          v_shift_end := ((v_open_row.work_date + 1)::text || ' ' || v_row_shift.end_time::text)::timestamp at time zone 'Asia/Ho_Chi_Minh';
        end if;
        v_shift_end_local := v_row_shift.end_time;
      end if;
    end if;

    v_left_early := v_shift_end is not null and v_now < v_shift_end;

    if v_left_early and not p_confirm_early then
      return jsonb_build_object(
        'action', 'confirm_early',
        'attendance_id', v_open_row.id,
        'shift_name', coalesce(v_open_row.shift_name, v_row_shift.name, 'Ca làm'),
        'shift_end', to_char(v_shift_end_local, 'HH24:MI'),
        'distance_m', round(v_distance::numeric, 1)
      );
    end if;

    if p_confirm_early and p_expected_attendance_id is not null and p_expected_attendance_id <> v_open_row.id then
      raise exception 'Phiên chấm công đã thay đổi, vui lòng quét lại mã QR';
    end if;

    if v_open_row.is_overtime then
      v_worked_min := 0;
      v_ot_min := greatest(0, floor(extract(epoch from (v_now - v_open_row.check_in_at)) / 60)::integer);
    elsif v_use_sewing then
      select worked_minutes, overtime_minutes
      into v_worked_min, v_ot_min
      from public.calc_sewing_attendance_minutes(v_open_row.check_in_at, v_now, v_open_row.work_date);
    else
      v_worked_min := public.calc_shift_worked_minutes(
        v_open_row.check_in_at,
        v_now,
        v_row_shift.breaks,
        v_row_shift.break_start,
        v_row_shift.break_end,
        v_open_row.work_date
      );
      v_ot_min := public.calc_overtime_minutes(v_open_row.check_in_at, v_now, v_row_shift.end_time, v_open_row.work_date, v_row_shift.start_time);
    end if;

    update public.attendance_logs
    set check_out_at = v_now,
        check_out_lat = p_lat,
        check_out_lng = p_lng,
        check_out_distance_m = round(v_distance::numeric, 1),
        worked_minutes = v_worked_min,
        overtime_minutes = coalesce(overtime_override_minutes, v_ot_min),
        left_early = v_left_early
    where id = v_open_row.id;

    return jsonb_build_object(
      'id', v_open_row.id,
      'action', 'check_out',
      'timestamp', v_now,
      'distance_m', round(v_distance::numeric, 1),
      'worked_minutes', v_worked_min,
      'overtime_minutes', coalesce(v_open_row.overtime_override_minutes, v_ot_min),
      'left_early', v_left_early
    );
  end if;

  if exists (select 1 from public.attendance_logs a where a.user_id = v_uid and a.work_date = v_today) then
    select * into v_grant
    from public.attendance_grants g
    where g.user_id = v_uid
      and g.work_date = v_today
      and g.used_attendance_id is null
    order by g.created_at asc
    limit 1
    for update;

    if not found then
      raise exception 'Bạn đã hoàn thành ca hôm nay. Nếu cần tăng ca hoặc làm thêm ca, liên hệ quản lý cấp quyền quét thêm.';
    end if;

    if v_grant.shift_id is not null then
      select * into v_row_shift from public.workshop_shifts where id = v_grant.shift_id;
    else
      v_row_shift := null;
    end if;

    insert into public.attendance_logs (
      user_id, work_date, check_in_at,
      check_in_lat, check_in_lng, check_in_distance_m,
      source, shift_id, shift_name, grant_id, is_overtime, note, sewing_standard
    )
    values (
      v_uid, v_today, v_now,
      p_lat, p_lng, round(v_distance::numeric, 1),
      'qr_gps',
      case when v_grant.kind = 'overtime' then null else coalesce(v_row_shift.id, v_shift.id) end,
      case when v_grant.kind = 'overtime' then 'Tăng ca' else coalesce(v_row_shift.name, v_shift.name, 'Ca bổ sung') end,
      v_grant.id,
      v_grant.kind = 'overtime',
      v_grant.note,
      case when v_grant.kind = 'overtime' then false else public.uses_standard_sewing_hours(v_uid, coalesce(v_row_shift.id, v_shift.id)) end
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

create or replace function public.upsert_manual_attendance(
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
  v_breaks     jsonb;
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
    v_breaks     := v_shift.breaks;
  else
    v_bstart := v_settings.break_start;
    v_bend   := v_settings.break_end;
    v_breaks := null;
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
    v_worked_min := public.calc_shift_worked_minutes(p_check_in_at, p_check_out_at, v_breaks, v_bstart, v_bend, p_work_date);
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
