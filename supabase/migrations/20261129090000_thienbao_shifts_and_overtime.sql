-- =============================================================================
-- Hệ thống Ca làm việc riêng (Ca sáng, Ca tối, Ca hành chính...), gán ca cho nhân viên
-- và ghi nhận / cộng thêm giờ Tăng ca cho Thiên Bảo Clothes.
-- =============================================================================

-- 1. Bảng danh mục Ca làm việc của xưởng
create table if not exists public.workshop_shifts (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique check (char_length(btrim(name)) between 1 and 80),
  start_time  time not null,
  end_time    time not null,
  break_start time,
  break_end   time,
  is_default  boolean not null default false,
  created_at  timestamptz not null default now(),
  constraint workshop_shifts_break_check check (
    (break_start is null and break_end is null)
    or (break_start is not null and break_end is not null and break_end > break_start)
  )
);

alter table public.workshop_shifts enable row level security;

drop policy if exists workshop_shifts_select on public.workshop_shifts;
create policy workshop_shifts_select on public.workshop_shifts
  for select to authenticated
  using ((select public.is_approved_member()));

drop policy if exists workshop_shifts_insert_manager on public.workshop_shifts;
create policy workshop_shifts_insert_manager on public.workshop_shifts
  for insert to authenticated
  with check ((select public.is_manager()));

drop policy if exists workshop_shifts_update_manager on public.workshop_shifts;
create policy workshop_shifts_update_manager on public.workshop_shifts
  for update to authenticated
  using ((select public.is_manager()))
  with check ((select public.is_manager()));

drop policy if exists workshop_shifts_delete_manager on public.workshop_shifts;
create policy workshop_shifts_delete_manager on public.workshop_shifts
  for delete to authenticated
  using ((select public.is_manager()));

revoke all on public.workshop_shifts from anon;
grant select, insert, update, delete on public.workshop_shifts to authenticated;

-- Khởi tạo 3 ca chuẩn nếu bảng chưa có dữ liệu
do $$
declare
  v_start  time := '07:30';
  v_end    time := '17:00';
  v_bstart time := '11:30';
  v_bend   time := '12:30';
begin
  if not exists (select 1 from public.workshop_shifts) then
    select
      coalesce(shift_start, '07:30'::time),
      coalesce(shift_end, '17:00'::time),
      break_start,
      break_end
    into v_start, v_end, v_bstart, v_bend
    from public.workshop_settings
    where id = 1;

    insert into public.workshop_shifts (name, start_time, end_time, break_start, break_end, is_default)
    values
      ('Ca hành chính', coalesce(v_start, '07:30'::time), coalesce(v_end, '17:00'::time), v_bstart, v_bend, true),
      ('Ca sáng', '07:30'::time, '11:30'::time, null, null, false),
      ('Ca tối', '17:30'::time, '21:30'::time, null, null, false)
    on conflict (name) do nothing;
  end if;
end;
$$;

-- 2. Gán ca làm việc cho từng nhân viên & lưu snapshot ca + tăng ca trên bảng chấm công
alter table public.profiles
  add column if not exists shift_id uuid references public.workshop_shifts (id) on delete set null;

create index if not exists profiles_shift_id_idx on public.profiles (shift_id);

alter table public.attendance_logs
  add column if not exists shift_id uuid references public.workshop_shifts (id) on delete set null,
  add column if not exists shift_name text,
  add column if not exists overtime_minutes integer not null default 0 check (overtime_minutes >= 0 and overtime_minutes <= 1440);

create index if not exists attendance_logs_shift_id_idx on public.attendance_logs (shift_id);

-- 3. Lấy cấu hình xưởng kèm đúng ca làm việc riêng của nhân viên (hoặc ca mặc định)
create or replace function public.get_workshop_public_config()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row   public.workshop_settings%rowtype;
  v_shift public.workshop_shifts%rowtype;
begin
  if not public.is_approved_member() then
    raise exception 'Tài khoản của bạn chưa được duyệt vào xưởng Thiên Bảo Clothes' using errcode = '42501';
  end if;

  select * into v_row from public.workshop_settings where id = 1;
  if not found then
    return null;
  end if;

  select s.* into v_shift
  from public.profiles p
  join public.workshop_shifts s on s.id = p.shift_id
  where p.id = auth.uid();

  if not found then
    select * into v_shift
    from public.workshop_shifts
    where is_default = true
    order by created_at asc
    limit 1;
  end if;

  return jsonb_build_object(
    'workshop_address', v_row.workshop_address,
    'latitude', v_row.latitude,
    'longitude', v_row.longitude,
    'allowed_radius_m', v_row.allowed_radius_m,
    'max_gps_accuracy_m', v_row.max_gps_accuracy_m,
    'shift_id', v_shift.id,
    'shift_name', coalesce(v_shift.name, 'Ca hành chính'),
    'shift_start', to_char(coalesce(v_shift.start_time, v_row.shift_start), 'HH24:MI'),
    'shift_end', to_char(coalesce(v_shift.end_time, v_row.shift_end), 'HH24:MI'),
    'break_start', case when v_shift.id is not null then to_char(v_shift.break_start, 'HH24:MI') else to_char(v_row.break_start, 'HH24:MI') end,
    'break_end', case when v_shift.id is not null then to_char(v_shift.break_end, 'HH24:MI') else to_char(v_row.break_end, 'HH24:MI') end,
    'is_manager', public.is_manager()
  );
end;
$$;

revoke execute on function public.get_workshop_public_config() from public, anon;
grant execute on function public.get_workshop_public_config() to authenticated;

-- 4. Cập nhật submit_qr_attendance để gắn ca của nhân viên & tính nghỉ trưa đúng theo ca
create or replace function public.submit_qr_attendance(
  p_qr_token   text,
  p_lat        double precision,
  p_lng        double precision,
  p_accuracy_m double precision default null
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
  v_now        timestamptz := now();
  v_today      date := (v_now at time zone 'Asia/Ho_Chi_Minh')::date;
  v_distance   double precision;
  v_open_row   public.attendance_logs%rowtype;
  v_last_touch timestamptz;
  v_worked_min integer;
  v_record_id  uuid;
  v_bstart     time;
  v_bend       time;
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

  select greatest(a.check_in_at, coalesce(a.check_out_at, a.check_in_at))
  into v_last_touch
  from public.attendance_logs a
  where a.user_id = v_uid
  order by greatest(a.check_in_at, coalesce(a.check_out_at, a.check_in_at)) desc
  limit 1;

  if v_last_touch is not null and extract(epoch from (v_now - v_last_touch)) < 90 then
    raise exception 'Bạn vừa chấm công xong, vui lòng đợi ít nhất 2 phút trước khi quét tiếp';
  end if;

  -- Lấy ca của nhân viên hoặc ca mặc định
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

  if not found then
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
      'worked_minutes', 0
    );
  else
    if v_open_row.shift_id is not null then
      select break_start, break_end into v_bstart, v_bend
      from public.workshop_shifts
      where id = v_open_row.shift_id;
    elsif v_shift.id is not null then
      v_bstart := v_shift.break_start;
      v_bend := v_shift.break_end;
    else
      v_bstart := v_settings.break_start;
      v_bend := v_settings.break_end;
    end if;

    v_worked_min := public.calc_worked_minutes(
      v_open_row.check_in_at,
      v_now,
      v_bstart,
      v_bend
    );

    update public.attendance_logs
    set check_out_at         = v_now,
        check_out_lat        = p_lat,
        check_out_lng        = p_lng,
        check_out_distance_m = round(v_distance::numeric, 1),
        worked_minutes       = v_worked_min
    where id = v_open_row.id
    returning id into v_record_id;

    return jsonb_build_object(
      'id', v_record_id,
      'action', 'check_out',
      'timestamp', v_now,
      'distance_m', round(v_distance::numeric, 1),
      'worked_minutes', v_worked_min
    );
  end if;
end;
$$;

revoke execute on function public.submit_qr_attendance(text, double precision, double precision, double precision) from public, anon;
grant execute on function public.submit_qr_attendance(text, double precision, double precision, double precision) to authenticated;

-- 5. Cập nhật admin_upsert_attendance để hỗ trợ chọn Ca làm & nhập Tăng ca
drop function if exists public.admin_upsert_attendance(uuid, uuid, date, timestamptz, timestamptz, text);

create or replace function public.admin_upsert_attendance(
  p_attendance_id    uuid,
  p_user_id          uuid,
  p_work_date        date,
  p_check_in_at      timestamptz,
  p_check_out_at     timestamptz,
  p_note             text,
  p_shift_id         uuid default null,
  p_overtime_minutes integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings   public.workshop_settings%rowtype;
  v_shift      public.workshop_shifts%rowtype;
  v_shift_id   uuid := p_shift_id;
  v_shift_name text;
  v_bstart     time;
  v_bend       time;
  v_worked_min integer := 0;
  v_ot_min     integer := coalesce(p_overtime_minutes, 0);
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

  if p_check_out_at is not null and p_check_out_at <= p_check_in_at then
    raise exception 'Giờ tan ca phải sau giờ vào ca';
  end if;

  if v_ot_min < 0 or v_ot_min > 1440 then
    raise exception 'Số phút tăng ca không hợp lệ (0–1440 phút)';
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

  if p_check_out_at is not null then
    v_worked_min := public.calc_worked_minutes(
      p_check_in_at,
      p_check_out_at,
      v_bstart,
      v_bend
    );
  end if;

  if p_attendance_id is null then
    insert into public.attendance_logs (
      user_id, work_date, check_in_at, check_out_at,
      worked_minutes, overtime_minutes, shift_id, shift_name,
      source, note, adjusted_by
    )
    values (
      p_user_id, p_work_date, p_check_in_at, p_check_out_at,
      v_worked_min, v_ot_min, v_shift_id, v_shift_name,
      'manual', nullif(btrim(coalesce(p_note, '')), ''), auth.uid()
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
        shift_id         = v_shift_id,
        shift_name       = v_shift_name,
        note             = nullif(btrim(coalesce(p_note, '')), ''),
        adjusted_by      = auth.uid()
    where id = p_attendance_id
    returning id into v_id;

    if not found then
      raise exception 'Không tìm thấy dòng chấm công cần sửa';
    end if;
  end if;

  return v_id;
end;
$$;

revoke execute on function public.admin_upsert_attendance(uuid, uuid, date, timestamptz, timestamptz, text, uuid, integer) from public, anon;
grant execute on function public.admin_upsert_attendance(uuid, uuid, date, timestamptz, timestamptz, text, uuid, integer) to authenticated;

-- 6. Cập nhật các RPC quản lý nhân sự để trả & gán Ca làm việc (shift_id)
drop function if exists public.workshop_list_staff();

create or replace function public.workshop_list_staff()
returns table (
  user_id         uuid,
  email           text,
  full_name       text,
  role            text,
  status          text,
  worker_code     text,
  department      text,
  shift_id        uuid,
  shift_name      text,
  phone           text,
  note            text,
  last_sign_in_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then
    raise exception 'Chỉ quản lý xưởng được xem danh sách nhân sự' using errcode = '42501';
  end if;

  return query
  select
    p.id as user_id,
    coalesce(u.email::text, p.email, '') as email,
    p.full_name,
    p.role,
    p.status,
    p.worker_code,
    p.department,
    p.shift_id,
    s.name as shift_name,
    p.phone,
    p.note,
    u.last_sign_in_at
  from public.profiles p
  left join auth.users u on u.id = p.id
  left join public.workshop_shifts s on s.id = p.shift_id
  order by
    case when p.status = 'pending' then 0 when p.status = 'approved' then 1 else 2 end,
    case p.role when 'super_admin' then 0 when 'manager' then 1 else 2 end,
    p.full_name nulls last,
    u.email;
end;
$$;

revoke execute on function public.workshop_list_staff() from public, anon;
grant execute on function public.workshop_list_staff() to authenticated;

drop function if exists public.workshop_approve_user(uuid, text, text, text, text);

create or replace function public.workshop_approve_user(
  p_user_id     uuid,
  p_role        text default 'staff',
  p_department  text default 'May',
  p_worker_code text default null,
  p_phone       text default null,
  p_shift_id    uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then
    raise exception 'Chỉ quản lý xưởng được duyệt tài khoản' using errcode = '42501';
  end if;

  if p_role not in ('super_admin', 'manager', 'staff') then
    raise exception 'Vai trò không hợp lệ';
  end if;

  if p_role = 'super_admin' and not public.is_super_admin() then
    raise exception 'Chỉ Chủ xưởng mới được cấp quyền Chủ xưởng';
  end if;

  if p_department not in ('Cắt', 'May', 'Ủi', 'Đóng gói', 'Phụ xưởng', 'Quản lý') then
    raise exception 'Tổ chuyên môn không hợp lệ';
  end if;

  update public.profiles
  set status      = 'approved',
      role        = p_role,
      department  = p_department,
      shift_id    = coalesce(p_shift_id, shift_id),
      worker_code = coalesce(nullif(btrim(coalesce(p_worker_code, '')), ''), worker_code),
      phone       = coalesce(nullif(btrim(coalesce(p_phone, '')), ''), phone)
  where id = p_user_id;

  if not found then
    raise exception 'Không tìm thấy tài khoản';
  end if;
end;
$$;

revoke execute on function public.workshop_approve_user(uuid, text, text, text, text, uuid) from public, anon;
grant execute on function public.workshop_approve_user(uuid, text, text, text, text, uuid) to authenticated;

drop function if exists public.workshop_update_worker(uuid, text, text, text, text, text, text);

create or replace function public.workshop_update_worker(
  p_user_id     uuid,
  p_full_name   text,
  p_role        text,
  p_worker_code text,
  p_department  text,
  p_phone       text,
  p_note        text,
  p_shift_id    uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_role  text;
begin
  if not public.is_manager() then
    raise exception 'Chỉ quản lý xưởng được cập nhật hồ sơ nhân sự' using errcode = '42501';
  end if;

  if p_role not in ('super_admin', 'manager', 'staff') then
    raise exception 'Vai trò không hợp lệ';
  end if;

  if p_department not in ('Cắt', 'May', 'Ủi', 'Đóng gói', 'Phụ xưởng', 'Quản lý') then
    raise exception 'Tổ chuyên môn không hợp lệ';
  end if;

  select lower(coalesce(email, '')), role into v_email, v_role
  from public.profiles
  where id = p_user_id;

  if not found then
    raise exception 'Không tìm thấy nhân sự';
  end if;

  if (v_email = 'hungng28900@gmail.com' or v_role = 'super_admin') and p_role <> 'super_admin' then
    raise exception 'Không thể hạ quyền Chủ xưởng';
  end if;

  if p_role = 'super_admin' and v_role <> 'super_admin' and not public.is_super_admin() then
    raise exception 'Chỉ Chủ xưởng mới được phân quyền Chủ xưởng';
  end if;

  update public.profiles
  set full_name   = coalesce(nullif(btrim(coalesce(p_full_name, '')), ''), full_name),
      role        = p_role,
      worker_code = nullif(btrim(coalesce(p_worker_code, '')), ''),
      department  = p_department,
      shift_id    = p_shift_id,
      phone       = nullif(btrim(coalesce(p_phone, '')), ''),
      note        = nullif(btrim(coalesce(p_note, '')), '')
  where id = p_user_id;
end;
$$;

revoke execute on function public.workshop_update_worker(uuid, text, text, text, text, text, text, uuid) from public, anon;
grant execute on function public.workshop_update_worker(uuid, text, text, text, text, text, text, uuid) to authenticated;

-- 7. RPC đặt ca mặc định cho xưởng (đảm bảo chỉ 1 ca mặc định tại một thời điểm)
create or replace function public.workshop_set_default_shift(p_shift_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shift public.workshop_shifts%rowtype;
begin
  if not public.is_manager() then
    raise exception 'Chỉ quản lý xưởng được đổi ca mặc định' using errcode = '42501';
  end if;

  select * into v_shift from public.workshop_shifts where id = p_shift_id;
  if not found then
    raise exception 'Không tìm thấy ca làm việc';
  end if;

  update public.workshop_shifts set is_default = (id = p_shift_id);

  update public.workshop_settings
  set shift_start = v_shift.start_time,
      shift_end   = v_shift.end_time,
      break_start = coalesce(v_shift.break_start, '11:30'::time),
      break_end   = coalesce(v_shift.break_end, '12:30'::time),
      updated_at  = now()
  where id = 1;
end;
$$;

revoke execute on function public.workshop_set_default_shift(uuid) from public, anon;
grant execute on function public.workshop_set_default_shift(uuid) to authenticated;
