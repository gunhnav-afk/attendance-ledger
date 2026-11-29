-- =============================================================================
-- Quy tắc quét QR theo trạng thái ca + phân công quét thêm (ca mới / tăng ca).
--  - Đang trong ca: lần quét tiếp theo là tan ca; trước giờ kết thúc ca phải xác nhận về sớm.
--  - Đã tan ca trong ngày: chỉ quét tiếp khi quản lý phân công ca mới hoặc tăng ca.
--  - Bỏ chặn chung "đợi 2 phút"; kết quả không phải lỗi trả về action thay vì exception.
-- =============================================================================

-- 1. Phiếu phân công quét thêm trong ngày
create table if not exists public.attendance_grants (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  work_date          date not null,
  kind               text not null check (kind in ('overtime', 'shift')),
  shift_id           uuid references public.workshop_shifts (id) on delete set null,
  note               text check (note is null or char_length(note) <= 300),
  granted_by         uuid references public.profiles (id) on delete set null,
  used_attendance_id uuid,
  created_at         timestamptz not null default now(),
  constraint attendance_grants_shift_check check (kind = 'overtime' or shift_id is not null)
);

create index if not exists attendance_grants_user_date_idx on public.attendance_grants (user_id, work_date);
create index if not exists attendance_grants_work_date_idx on public.attendance_grants (work_date);

alter table public.attendance_grants enable row level security;

drop policy if exists attendance_grants_select on public.attendance_grants;
create policy attendance_grants_select on public.attendance_grants
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_manager()));

revoke all on public.attendance_grants from anon;
grant select on public.attendance_grants to authenticated;

-- 2. Đánh dấu lượt tăng ca / về sớm trên bảng chấm công
alter table public.attendance_logs
  add column if not exists grant_id uuid references public.attendance_grants (id) on delete set null,
  add column if not exists is_overtime boolean not null default false,
  add column if not exists left_early boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'attendance_grants_used_attendance_fk'
  ) then
    alter table public.attendance_grants
      add constraint attendance_grants_used_attendance_fk
      foreign key (used_attendance_id) references public.attendance_logs (id) on delete set null;
  end if;
end;
$$;

-- 3. Giờ kết thúc ca (timestamptz, giờ VN); ca qua đêm thì cộng 1 ngày
create or replace function public.shift_end_at(p_work_date date, p_start time, p_end time)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select ((p_work_date + p_end)::timestamp
          + case when p_end <= p_start then interval '1 day' else interval '0' end)
         at time zone 'Asia/Ho_Chi_Minh';
$$;

-- 4. Quét QR theo trạng thái ca
drop function if exists public.submit_qr_attendance(text, double precision, double precision, double precision);

create or replace function public.submit_qr_attendance(
  p_qr_token      text,
  p_lat           double precision,
  p_lng           double precision,
  p_accuracy_m    double precision default null,
  p_confirm_early boolean default false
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
  v_now        timestamptz := now();
  v_today      date := (v_now at time zone 'Asia/Ho_Chi_Minh')::date;
  v_distance   double precision;
  v_open_row   public.attendance_logs%rowtype;
  v_last_row   public.attendance_logs%rowtype;
  v_end_at     timestamptz;
  v_worked_min integer;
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

  if p_accuracy_m is not null and p_accuracy_m > v_settings.max_gps_accuracy_m then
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

  select * into v_open_row
  from public.attendance_logs a
  where a.user_id = v_uid
    and a.work_date = v_today
    and a.check_out_at is null
  order by a.check_in_at desc
  limit 1
  for update;

  -- ĐANG TRONG CA -> tan ca
  if found then
    if extract(epoch from (v_now - v_open_row.check_in_at)) < 300 then
      return jsonb_build_object(
        'id', v_open_row.id,
        'action', 'already_in',
        'timestamp', v_open_row.check_in_at,
        'shift_name', v_open_row.shift_name
      );
    end if;

    if v_open_row.shift_id is not null and not v_open_row.is_overtime then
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
          'shift_end', to_char(v_row_shift.end_time, 'HH24:MI')
        );
      end if;
      v_early := true;
    end if;

    v_worked_min := public.calc_worked_minutes(
      v_open_row.check_in_at,
      v_now,
      case when v_open_row.is_overtime then null else v_bstart end,
      case when v_open_row.is_overtime then null else v_bend end
    );

    update public.attendance_logs
    set check_out_at         = v_now,
        check_out_lat        = p_lat,
        check_out_lng        = p_lng,
        check_out_distance_m = round(v_distance::numeric, 1),
        worked_minutes       = case when v_open_row.is_overtime then 0 else v_worked_min end,
        overtime_minutes     = case when v_open_row.is_overtime then least(1440, v_worked_min) else overtime_minutes end,
        left_early           = v_early
    where id = v_open_row.id
    returning id into v_record_id;

    return jsonb_build_object(
      'id', v_record_id,
      'action', 'check_out',
      'timestamp', v_now,
      'distance_m', round(v_distance::numeric, 1),
      'worked_minutes', v_worked_min,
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
    order by g.created_at asc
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

    insert into public.attendance_logs (
      user_id, work_date, check_in_at,
      check_in_lat, check_in_lng, check_in_distance_m,
      source, shift_id, shift_name, grant_id, is_overtime, note
    )
    values (
      v_uid, v_today, v_now,
      p_lat, p_lng, round(v_distance::numeric, 1),
      'qr_gps',
      case when v_grant.kind = 'shift' then v_row_shift.id end,
      case when v_grant.kind = 'shift' then coalesce(v_row_shift.name, 'Ca phân công') else 'Tăng ca' end,
      v_grant.id,
      v_grant.kind = 'overtime',
      v_grant.note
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

  -- LẦN ĐẦU TRONG NGÀY -> vào ca theo ca được gán
  insert into public.attendance_logs (
    user_id, work_date, check_in_at,
    check_in_lat, check_in_lng, check_in_distance_m,
    source, shift_id, shift_name
  )
  values (
    v_uid, v_today, v_now,
    p_lat, p_lng, round(v_distance::numeric, 1),
    'qr_gps', v_shift.id, v_shift.name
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

revoke execute on function public.submit_qr_attendance(text, double precision, double precision, double precision, boolean) from public, anon;
grant execute on function public.submit_qr_attendance(text, double precision, double precision, double precision, boolean) to authenticated;

-- 5. Trạng thái chấm công hôm nay của chính nhân viên (để màn quét hiển thị đúng nút)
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
begin
  if v_uid is null or not public.is_approved_member() then
    raise exception 'Tài khoản chưa đăng nhập hoặc chưa được duyệt vào xưởng' using errcode = '42501';
  end if;

  select * into v_grant
  from public.attendance_grants g
  where g.user_id = v_uid and g.work_date = v_today and g.used_attendance_id is null
  order by g.created_at asc
  limit 1;
  if found and v_grant.shift_id is not null then
    select name into v_gshift from public.workshop_shifts where id = v_grant.shift_id;
  end if;

  select * into v_open
  from public.attendance_logs a
  where a.user_id = v_uid and a.work_date = v_today and a.check_out_at is null
  order by a.check_in_at desc
  limit 1;

  if found then
    if v_open.shift_id is not null and not v_open.is_overtime then
      select * into v_shift from public.workshop_shifts where id = v_open.shift_id;
    end if;
    return jsonb_build_object(
      'state', 'in_shift',
      'check_in_at', v_open.check_in_at,
      'shift_name', v_open.shift_name,
      'shift_end', to_char(v_shift.end_time, 'HH24:MI'),
      'shift_end_at', case when v_shift.id is not null
        then public.shift_end_at(v_open.work_date, v_shift.start_time, v_shift.end_time) end,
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

revoke execute on function public.get_my_attendance_today() from public, anon;
grant execute on function public.get_my_attendance_today() to authenticated;

-- 6. Quản lý phân công / huỷ phân công quét thêm
create or replace function public.workshop_grant_attendance(
  p_user_id   uuid,
  p_work_date date,
  p_kind      text,
  p_shift_id  uuid default null,
  p_note      text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not public.is_manager() then
    raise exception 'Chỉ quản lý xưởng mới được phân công ca' using errcode = '42501';
  end if;
  if p_kind not in ('overtime', 'shift') then
    raise exception 'Loại phân công không hợp lệ';
  end if;
  if p_kind = 'shift' and p_shift_id is null then
    raise exception 'Chọn ca làm việc cần phân công';
  end if;
  if p_work_date < (now() at time zone 'Asia/Ho_Chi_Minh')::date then
    raise exception 'Không phân công cho ngày đã qua';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id and status = 'approved') then
    raise exception 'Nhân viên chưa được duyệt vào xưởng';
  end if;

  insert into public.attendance_grants (user_id, work_date, kind, shift_id, note, granted_by)
  values (
    p_user_id, p_work_date, p_kind,
    case when p_kind = 'shift' then p_shift_id end,
    nullif(btrim(coalesce(p_note, '')), ''),
    auth.uid()
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.workshop_grant_attendance(uuid, date, text, uuid, text) from public, anon;
grant execute on function public.workshop_grant_attendance(uuid, date, text, uuid, text) to authenticated;

create or replace function public.workshop_revoke_attendance_grant(p_grant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then
    raise exception 'Chỉ quản lý xưởng mới được huỷ phân công' using errcode = '42501';
  end if;
  delete from public.attendance_grants where id = p_grant_id and used_attendance_id is null;
  if not found then
    raise exception 'Phân công đã được nhân viên sử dụng hoặc không còn tồn tại';
  end if;
end;
$$;

revoke execute on function public.workshop_revoke_attendance_grant(uuid) from public, anon;
grant execute on function public.workshop_revoke_attendance_grant(uuid) to authenticated;
