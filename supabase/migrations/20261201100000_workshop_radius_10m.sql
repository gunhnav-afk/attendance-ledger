alter table public.workshop_settings
  drop constraint workshop_settings_allowed_radius_m_check,
  add constraint workshop_settings_allowed_radius_m_check check (allowed_radius_m between 10 and 2000),
  alter column allowed_radius_m set default 10;

update public.workshop_settings
set allowed_radius_m = 10, updated_at = now()
where id = 1 and allowed_radius_m <> 10;
