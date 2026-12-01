create function public.attendance_keepalive()
returns boolean
language sql
stable
set search_path = ''
as $$ select true $$;

revoke execute on function public.attendance_keepalive() from public;
grant execute on function public.attendance_keepalive() to anon;
notify pgrst, 'reload schema';
