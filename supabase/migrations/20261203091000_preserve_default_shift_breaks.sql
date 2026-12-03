-- Saving the workshop location must not wipe the default shift's extra break windows.
create or replace function public.save_workshop_settings(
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
  v_row     public.workshop_settings%rowtype;
  v_breaks  jsonb;
  v_current jsonb;
begin
  if not public.is_manager() then
    raise exception 'Chỉ quản lý được lưu cấu hình xưởng' using errcode = '42501';
  end if;

  if (p_break_start is null) <> (p_break_end is null) or p_break_end <= p_break_start then
    raise exception 'Nhập đủ hai mốc giờ nghỉ và giờ kết thúc phải sau giờ bắt đầu';
  end if;

  select coalesce(breaks, '[]'::jsonb) into v_current
  from public.workshop_shifts
  where is_default
  limit 1;

  -- Keep the extra break windows when the first (legacy) window is unchanged
  v_breaks := case
    when p_break_start is null or p_break_end is null then '[]'::jsonb
    when jsonb_array_length(coalesce(v_current, '[]'::jsonb)) > 1
      and v_current->0->>'start' = to_char(p_break_start, 'HH24:MI')
      and v_current->0->>'end' = to_char(p_break_end, 'HH24:MI')
      then v_current
    else jsonb_build_array(jsonb_build_object('start', to_char(p_break_start, 'HH24:MI'), 'end', to_char(p_break_end, 'HH24:MI')))
  end;

  update public.workshop_shifts
  set start_time = p_shift_start, end_time = p_shift_end,
      break_start = p_break_start, break_end = p_break_end,
      breaks = v_breaks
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
