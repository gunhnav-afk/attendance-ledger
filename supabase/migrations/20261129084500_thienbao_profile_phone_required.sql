-- Cho phép trigger đăng ký lưu phone vào profiles và cho nhân viên tự bổ sung Họ tên + SĐT lần đầu đăng nhập

grant update (full_name, phone) on public.profiles to authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email     text := lower(coalesce(new.email, ''));
  v_is_owner  boolean := false;
  v_full_name text;
  v_phone     text;
begin
  if v_email = 'hungng28900@gmail.com' then
    v_is_owner := true;
  elsif not exists (
    select 1 from public.profiles where role in ('super_admin', 'manager') and status = 'approved'
  ) then
    v_is_owner := true;
  end if;

  v_full_name := coalesce(
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''),
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'name', '')), ''),
    split_part(v_email, '@', 1)
  );
  v_phone := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'phone', '')), '');

  insert into public.profiles (id, email, full_name, phone, role, status, department)
  values (
    new.id,
    new.email,
    v_full_name,
    v_phone,
    case when v_is_owner then 'super_admin' else 'staff' end,
    case when v_is_owner then 'approved' else 'pending' end,
    case when v_is_owner then 'Quản lý' else 'May' end
  )
  on conflict (id) do update set
    email     = coalesce(excluded.email, public.profiles.email),
    full_name = coalesce(public.profiles.full_name, excluded.full_name),
    phone     = coalesce(public.profiles.phone, excluded.phone),
    role      = case when v_is_owner then 'super_admin' else public.profiles.role end,
    status    = case when v_is_owner then 'approved' else public.profiles.status end;

  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
