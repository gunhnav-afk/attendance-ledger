-- Support multiple break windows (breaks jsonb) per shift and add Ca ngoài giờ (16:00–21:00, break 17:30–18:00).
alter table public.workshop_shifts
  add column if not exists breaks jsonb not null default '[]'::jsonb;

update public.workshop_shifts
set breaks = jsonb_build_array(
  jsonb_build_object(
    'start', to_char(break_start, 'HH24:MI'),
    'end', to_char(break_end, 'HH24:MI')
  )
)
where break_start is not null
  and break_end is not null
  and (breaks is null or breaks = '[]'::jsonb);

insert into public.workshop_shifts (name, start_time, end_time, break_start, break_end, breaks, is_default)
values (
  'Ca ngoài giờ',
  '16:00',
  '21:00',
  '17:30',
  '18:00',
  '[{"start":"17:30","end":"18:00"}]'::jsonb,
  false
)
on conflict (name) do nothing;

create or replace function public.calc_shift_worked_minutes(
  p_check_in    timestamptz,
  p_check_out   timestamptz,
  p_breaks      jsonb,
  p_break_start time,
  p_break_end   time,
  p_work_date   date default null
)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_in_vn       timestamp := p_check_in at time zone 'Asia/Ho_Chi_Minh';
  v_out_vn      timestamp := p_check_out at time zone 'Asia/Ho_Chi_Minh';
  v_total_min   integer;
  v_break_sec   numeric := 0;
  v_item        jsonb;
  v_b_start     time;
  v_b_end       time;
  v_overlap_sec numeric;
  v_day_offset  integer;
begin
  if p_check_in is null or p_check_out is null or p_check_out <= p_check_in then
    return 0;
  end if;

  v_total_min := greatest(0, floor(extract(epoch from (p_check_out - p_check_in)) / 60.0)::integer);

  if p_breaks is not null and jsonb_typeof(p_breaks) = 'array' and jsonb_array_length(p_breaks) > 0 then
    for v_item in select value from jsonb_array_elements(p_breaks)
    loop
      v_b_start := nullif(btrim(coalesce(v_item->>'start', '')), '')::time;
      v_b_end   := nullif(btrim(coalesce(v_item->>'end', '')), '')::time;
      if v_b_start is not null and v_b_end is not null and v_b_end > v_b_start then
        for v_day_offset in 0..1 loop
          v_overlap_sec := greatest(0, extract(epoch from (
            least(v_out_vn, (v_in_vn::date + v_day_offset) + v_b_end)
            - greatest(v_in_vn, (v_in_vn::date + v_day_offset) + v_b_start)
          )));
          v_break_sec := v_break_sec + v_overlap_sec;
        end loop;
      end if;
    end loop;
    return greatest(0, v_total_min - floor(v_break_sec / 60.0)::integer);
  end if;

  return public.calc_worked_minutes(p_check_in, p_check_out, p_break_start, p_break_end, p_work_date);
end;
$$;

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
  v_row    public.workshop_settings%rowtype;
  v_breaks jsonb;
begin
  if not public.is_manager() then
    raise exception 'Chỉ quản lý được lưu cấu hình xưởng' using errcode = '42501';
  end if;

  if (p_break_start is null) <> (p_break_end is null) or p_break_end <= p_break_start then
    raise exception 'Nhập đủ hai mốc giờ nghỉ và giờ kết thúc phải sau giờ bắt đầu';
  end if;

  v_breaks := case
    when p_break_start is not null and p_break_end is not null
      then jsonb_build_array(jsonb_build_object('start', to_char(p_break_start, 'HH24:MI'), 'end', to_char(p_break_end, 'HH24:MI')))
    else '[]'::jsonb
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
