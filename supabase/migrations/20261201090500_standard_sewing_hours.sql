alter table public.attendance_logs
  add column sewing_standard boolean,
  add column overtime_override_minutes integer check (overtime_override_minutes between 0 and 1440);

create function public.uses_standard_sewing_hours(p_user_id uuid, p_shift_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    left join public.workshop_shifts s on s.id = p_shift_id
    where p.id = p_user_id and p.department = 'May'
      and (p_shift_id is null or s.is_default)
  );
$$;

create function public.standard_sewing_minutes(p_work_date date, p_check_in timestamptz, p_check_out timestamptz)
returns table (regular_minutes integer, overtime_minutes integer)
language sql
immutable
set search_path = ''
as $$
  with attendance as (
    select date_trunc('minute', p_check_in, 'Asia/Ho_Chi_Minh') as check_in,
           date_trunc('minute', p_check_out, 'Asia/Ho_Chi_Minh') as check_out
    where p_work_date is not null and p_check_in is not null and p_check_out is not null
  ), windows as (
    select
      (p_work_date + time '08:00') at time zone 'Asia/Ho_Chi_Minh' as shift_start,
      (p_work_date + time '11:30') at time zone 'Asia/Ho_Chi_Minh' as lunch_start,
      (p_work_date + time '12:30') at time zone 'Asia/Ho_Chi_Minh' as lunch_end,
      (p_work_date + time '17:00') at time zone 'Asia/Ho_Chi_Minh' as shift_end,
      (p_work_date + time '17:30') at time zone 'Asia/Ho_Chi_Minh' as dinner_start,
      (p_work_date + time '18:00') at time zone 'Asia/Ho_Chi_Minh' as dinner_end,
      (p_work_date + time '21:00') at time zone 'Asia/Ho_Chi_Minh' as overtime_end
  ), overlap_seconds as (
    select
      greatest(0, extract(epoch from least(check_out, lunch_start) - greatest(check_in, shift_start))) as morning,
      greatest(0, extract(epoch from least(check_out, shift_end) - greatest(check_in, lunch_end))) as afternoon,
      greatest(0, extract(epoch from least(check_out, dinner_start) - greatest(check_in, shift_end))) as before_dinner,
      greatest(0, extract(epoch from least(check_out, overtime_end) - greatest(check_in, dinner_end))) as after_dinner
    from attendance cross join windows
  )
  select coalesce(floor((sum(morning) + sum(afternoon)) / 60)::integer, 0),
         coalesce(floor((sum(before_dinner) + sum(after_dinner)) / 60)::integer, 0)
  from overlap_seconds;
$$;

revoke execute on function public.uses_standard_sewing_hours(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.standard_sewing_minutes(date, timestamptz, timestamptz) from public, anon, authenticated;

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
  v_sewing boolean;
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

  v_sewing := public.uses_standard_sewing_hours(auth.uid(), v_shift.id);

  return jsonb_build_object(
    'workshop_address', v_row.workshop_address,
    'latitude', v_row.latitude,
    'longitude', v_row.longitude,
    'allowed_radius_m', v_row.allowed_radius_m,
    'max_gps_accuracy_m', v_row.max_gps_accuracy_m,
    'shift_id', v_shift.id,
    'shift_name', coalesce(v_shift.name, 'Ca hành chính'),
    'shift_start', case when v_sewing then '08:00' else to_char(coalesce(v_shift.start_time, v_row.shift_start), 'HH24:MI') end,
    'shift_end', case when v_sewing then '17:00' else to_char(coalesce(v_shift.end_time, v_row.shift_end), 'HH24:MI') end,
    'break_start', case when v_sewing then '11:30' when v_shift.id is not null then to_char(v_shift.break_start, 'HH24:MI') else to_char(v_row.break_start, 'HH24:MI') end,
    'break_end', case when v_sewing then '12:30' when v_shift.id is not null then to_char(v_shift.break_end, 'HH24:MI') else to_char(v_row.break_end, 'HH24:MI') end,
    'is_manager', public.is_manager()
  );
end;
$$;
