create function public.save_workshop_settings(
  p_address text,
  p_latitude double precision,
  p_longitude double precision,
  p_radius integer,
  p_shift_start time,
  p_shift_end time,
  p_break_start time,
  p_break_end time
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row public.workshop_settings%rowtype;
begin
  if not public.is_manager() then
    raise exception 'Chỉ quản lý được lưu cấu hình xưởng' using errcode = '42501';
  end if;

  if (p_break_start is null) <> (p_break_end is null) or p_break_end <= p_break_start then
    raise exception 'Nhập đủ hai mốc giờ nghỉ và giờ kết thúc phải sau giờ bắt đầu';
  end if;

  update public.workshop_shifts
  set start_time = p_shift_start, end_time = p_shift_end,
      break_start = p_break_start, break_end = p_break_end
  where is_default;
  if not found then
    raise exception 'Chọn ca mặc định trước khi lưu cấu hình xưởng';
  end if;

  update public.workshop_settings
  set workshop_address = p_address, latitude = p_latitude, longitude = p_longitude,
      allowed_radius_m = p_radius, shift_start = p_shift_start, shift_end = p_shift_end,
      break_start = coalesce(p_break_start, '11:30'::time),
      break_end = coalesce(p_break_end, '12:30'::time), updated_at = now()
  where id = 1
  returning * into v_row;
  if not found then
    raise exception 'Không tìm thấy cấu hình xưởng';
  end if;

  return to_jsonb(v_row);
end;
$$;

revoke execute on function public.save_workshop_settings(text, double precision, double precision, integer, time, time, time, time) from public, anon;
grant execute on function public.save_workshop_settings(text, double precision, double precision, integer, time, time, time, time) to authenticated;
notify pgrst, 'reload schema';
