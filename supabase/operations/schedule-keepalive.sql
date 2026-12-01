begin;

do $$
declare
  project_url text := 'https://YOUR_PROJECT_REF.supabase.co';
  publishable_key text := 'YOUR_PUBLISHABLE_KEY';
begin
  if project_url !~ '^https://[a-z0-9]+\.supabase\.co$'
     or publishable_key !~ '^sb_publishable_[a-zA-Z0-9_-]+$' then
    raise exception 'Set the Supabase project URL and its publishable key before scheduling';
  end if;

  create extension if not exists pg_cron;
  create extension if not exists pg_net;

  perform cron.schedule(
    'attendance-supabase-keepalive',
    '17 1,9,17 * * *',
    format(
      'select net.http_get(url := %L, headers := jsonb_build_object(''apikey'', %L), timeout_milliseconds := 5000);',
      project_url || '/rest/v1/rpc/attendance_keepalive', publishable_key
    )
  );
end;
$$;

commit;
