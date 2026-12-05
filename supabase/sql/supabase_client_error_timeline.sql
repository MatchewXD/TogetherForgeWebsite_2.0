-- =============================================================================
-- Site errors timeline (Forge #450): staff-only counts of browser errors per
-- hour (or per day), for the chart at the top of Moderator -> Site errors.
-- Lets staff see a spike (e.g. right after a deploy) at a glance.
--
-- Requires: supabase_launch_prep.sql (client_error_log) and is_staff().
-- Read-only: no table or data changes. Safe to re-run.
-- Run on STAGING first, then production.
-- =============================================================================

create or replace function public.get_client_error_timeline(
  p_hours integer default 24
)
returns table (
  bucket_start timestamptz,
  errors bigint,
  sessions bigint,
  auth_email_failures bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  -- Clamp to 1 hour .. 30 days (the log keeps 30 days)
  v_hours integer := least(greatest(coalesce(p_hours, 24), 1), 720);
  -- Up to 3 days: one bar per hour. Longer: one bar per day.
  v_unit text := case when v_hours <= 72 then 'hour' else 'day' end;
begin
  if not public.is_staff() then
    raise exception 'STAFF_ONLY' using errcode = '42501';
  end if;

  return query
  select
    date_trunc(v_unit, e.occurred_at) as bucket_start,
    count(*) filter (where e.kind <> 'auth_email')::bigint,
    count(distinct coalesce(e.session_key, e.id::text))
      filter (where e.kind <> 'auth_email')::bigint,
    count(*) filter (where e.kind = 'auth_email')::bigint
  from public.client_error_log e
  where e.occurred_at > now() - make_interval(hours => v_hours)
  group by 1
  order by 1;
end;
$$;

revoke all on function public.get_client_error_timeline(integer) from public, anon;
grant execute on function public.get_client_error_timeline(integer) to authenticated, service_role;

-- Verify (as a staff member in the SQL editor this raises STAFF_ONLY, because
-- the editor has no auth.uid(); check from the Moderator dashboard instead):
--   select has_function_privilege('anon', 'public.get_client_error_timeline(integer)', 'execute');  -- false
