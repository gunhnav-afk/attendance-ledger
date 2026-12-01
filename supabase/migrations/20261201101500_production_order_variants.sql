alter table public.production_orders
  add column if not exists variants jsonb not null default '[]'::jsonb;
