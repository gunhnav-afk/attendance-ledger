-- Public sign-ups always start pending. Provision the initial owner explicitly.
alter policy production_orders_select on public.production_orders
  using ((select public.is_manager()));

alter policy attendance_logs_select on public.attendance_logs
  using ((select public.is_manager()) or
    ((select public.is_approved_member()) and (select auth.uid()) = user_id));

alter policy attendance_grants_select on public.attendance_grants
  using ((select public.is_manager()) or
    ((select public.is_approved_member()) and (select auth.uid()) = user_id));

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email     text := lower(coalesce(new.email, ''));
  v_full_name text;
  v_phone     text;
begin
  v_full_name := coalesce(
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''),
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'name', '')), ''),
    split_part(v_email, '@', 1)
  );
  v_phone := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'phone', '')), '');

  insert into public.profiles (id, email, full_name, phone)
  values (
    new.id,
    new.email,
    v_full_name,
    v_phone
  )
  on conflict (id) do update set
    email     = coalesce(excluded.email, public.profiles.email),
    full_name = coalesce(public.profiles.full_name, excluded.full_name),
    phone     = coalesce(public.profiles.phone, excluded.phone);

  return new;
end;
$$;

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

  if (p_role = 'super_admin' or exists (
    select 1 from public.profiles where id = p_user_id and role = 'super_admin'
  )) and not public.is_super_admin() then
    raise exception 'Chỉ Chủ xưởng mới được cấp quyền Chủ xưởng';
  end if;

  if p_role <> 'super_admin' and exists (
    select 1 from public.profiles where id = p_user_id and role = 'super_admin'
  ) then
    raise exception 'Không thể hạ quyền Chủ xưởng';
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

  if (p_role = 'super_admin' or v_role = 'super_admin') and not public.is_super_admin() then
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
