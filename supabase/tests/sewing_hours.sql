-- Run against a local database with all migrations applied.
begin;

do $$
declare
  v_day date := (now() at time zone 'Asia/Ho_Chi_Minh')::date - 1;
  v_manager uuid := gen_random_uuid();
  v_sewer uuid := gen_random_uuid();
  v_id uuid;
  v_case record;
  v_minutes record;
  v_row public.attendance_logs%rowtype;
begin
  for v_case in
    select * from (values
      ('08:00'::time, '17:00'::time, 480, 0),
      ('08:00', '17:20', 480, 20),
      ('08:00', '17:45', 480, 30),
      ('08:00', '18:00', 480, 30),
      ('08:00', '21:00', 480, 210),
      ('07:30', '22:00', 480, 210),
      ('08:30', '16:30', 420, 0),
      ('11:45', '12:15', 0, 0),
      ('17:25', '18:10', 0, 15),
      ('08:00:35', '17:00:10', 480, 0),
      ('08:00', null, 0, 0)
    ) as cases(check_in, check_out, regular, overtime)
  loop
    select * into v_minutes from public.standard_sewing_minutes(
      v_day,
      (v_day + v_case.check_in) at time zone 'Asia/Ho_Chi_Minh',
      (v_day + v_case.check_out) at time zone 'Asia/Ho_Chi_Minh'
    );
    if (v_minutes.regular_minutes, v_minutes.overtime_minutes) is distinct from (v_case.regular, v_case.overtime) then
      raise exception 'Unexpected sewing minutes for % to %: %', v_case.check_in, v_case.check_out, v_minutes;
    end if;
  end loop;

  insert into auth.users (id, email) values
    (v_manager, v_manager::text || '@example.invalid'),
    (v_sewer, v_sewer::text || '@example.invalid');
  update public.profiles set role = 'manager', status = 'approved', department = 'Quản lý' where id = v_manager;
  update public.profiles set role = 'staff', status = 'approved', department = 'May', shift_id = null where id = v_sewer;
  perform set_config('request.jwt.claim.sub', v_manager::text, true);

  v_id := public.admin_upsert_attendance(null, v_sewer, v_day,
    (v_day + time '08:00') at time zone 'Asia/Ho_Chi_Minh',
    (v_day + time '21:00') at time zone 'Asia/Ho_Chi_Minh', null);
  select * into v_row from public.attendance_logs where id = v_id;
  if (v_row.worked_minutes, v_row.overtime_minutes) is distinct from (480, 210) then
    raise exception 'Manual sewing attendance was not split correctly';
  end if;

  begin
    perform public.admin_upsert_attendance(null, v_sewer, v_day,
      (v_day + time '20:00') at time zone 'Asia/Ho_Chi_Minh',
      (v_day + time '22:00') at time zone 'Asia/Ho_Chi_Minh', null);
    raise exception 'Overlapping manual attendance was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Khoảng giờ này trùng với lượt chấm công khác của nhân viên' then raise; end if;
  end;

  insert into public.attendance_logs (user_id, work_date, check_in_at, check_out_at, is_overtime, sewing_standard)
  values (v_sewer, v_day, (v_day + time '21:00') at time zone 'Asia/Ho_Chi_Minh',
    (v_day + time '22:00') at time zone 'Asia/Ho_Chi_Minh', true, true)
  returning id into v_id;
  perform public.admin_upsert_attendance(v_id, v_sewer, v_day,
    (v_day + time '21:00') at time zone 'Asia/Ho_Chi_Minh',
    (v_day + time '22:00') at time zone 'Asia/Ho_Chi_Minh', null);
  select * into v_row from public.attendance_logs where id = v_id;
  if (v_row.worked_minutes, v_row.overtime_minutes) is distinct from (0, 60) then
    raise exception 'Assigned overtime after 21:00 was not recorded';
  end if;
end;
$$;

rollback;
