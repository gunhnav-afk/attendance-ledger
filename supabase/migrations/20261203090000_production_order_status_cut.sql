-- Add the 'cut' (Đã cắt) stage between 'cutting' and 'sewing'.
alter table public.production_orders
  drop constraint if exists production_orders_status_check;

alter table public.production_orders
  add constraint production_orders_status_check
  check (status in ('pending', 'cutting', 'cut', 'sewing', 'finishing', 'completed', 'cancelled'));
