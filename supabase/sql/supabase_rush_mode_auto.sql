-- ============================================================================
-- Automatic rush mode + alerts + rush log (Forge #467)
-- ============================================================================
-- A streamer can send thousands of visitors with no warning, so rush mode
-- (supabase_launch_spike.sql, Forge #457) now turns itself on.
--
--   1. site_load_settings gains a control (rush_control):
--        'auto' (default) : the server turns rush mode on and off by itself;
--        'on' / 'off'     : staff override, kept until changed back to Auto.
--      and thresholds staff can change in Moderator -> Traffic:
--        auto_on_visitors        on when this many are online (default 500)
--        auto_jump_factor        or when online >= factor x last hour's
--                                average (default 3; 0 = no jump rule) ...
--        auto_jump_min_visitors  ... and at least this many are online (150)
--        auto_off_visitors       off once below this ...       (default 250)
--        auto_off_minutes        ... for this many minutes     (default 30)
--   2. The check runs inside the existing traffic sweep (at most every 15 s,
--      one heartbeat at a time), so there is no extra query per visitor.
--      While rush mode is on in Auto, a pg_cron job ('tf-rush-mode-check')
--      also runs it every minute, so rush mode can end even if every
--      visitor has left.
--   3. Counting during rush mode: heartbeats come every 5 minutes and, to
--      keep writes near zero, only 1 visitor in 4 (by a hash of the session
--      key) writes a presence row. Active now = 4 x those, an estimate
--      (reported with estimated = true). Page views are still not counted.
--   4. rush_mode_events: one row per rush (start, end, start/peak/end
--      visitors, auto or manual, who). Staff read it with
--      list_rush_mode_events().
--   5. Alerts: every on/off posts to the private Discord channel through the
--      existing watchdog (public.watchdog_send, pg_net, webhook in Vault:
--      'watchdog_discord_webhook'). If the watchdog is not set up the alert
--      is skipped with a warning; rush mode itself never depends on it.
--
-- Requires: supabase_launch_spike.sql (and what it requires).
-- Optional: supabase_watchdog.sql + its Vault webhook (for the alerts).
-- Safe to re-run. Run on STAGING first, then production, outside a spike.
--
-- Override without the site (SQL Editor, runs as postgres):
--   select public.rush_mode_set_control('on',   null);  -- force on
--   select public.rush_mode_set_control('off',  null);  -- force off
--   select public.rush_mode_set_control('auto', null);  -- back to automatic
-- Stop the job:
--   select cron.unschedule('tf-rush-mode-check');
-- ============================================================================

create extension if not exists pg_cron;

-- ---------------------------------------------------------------------------
-- 1. Settings columns
-- ---------------------------------------------------------------------------
alter table public.site_load_settings
  add column if not exists rush_control text,
  add column if not exists auto_on_visitors integer not null default 500,
  add column if not exists auto_jump_factor numeric(5,2) not null default 3,
  add column if not exists auto_jump_min_visitors integer not null default 150,
  add column if not exists auto_off_visitors integer not null default 250,
  add column if not exists auto_off_minutes integer not null default 30,
  add column if not exists auto_active boolean not null default false,
  add column if not exists below_since timestamptz,
  add column if not exists current_event_id bigint;

-- First run: a switch that is already on stays on (as a manual override).
update public.site_load_settings
set rush_control = case when spike_mode then 'on' else 'auto' end
where rush_control is null;

alter table public.site_load_settings alter column rush_control set default 'auto';
alter table public.site_load_settings alter column rush_control set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'site_load_settings_rush_control_check'
      and conrelid = 'public.site_load_settings'::regclass
  ) then
    alter table public.site_load_settings
      add constraint site_load_settings_rush_control_check
      check (rush_control in ('auto', 'on', 'off'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'site_load_settings_auto_thresholds_check'
      and conrelid = 'public.site_load_settings'::regclass
  ) then
    alter table public.site_load_settings
      add constraint site_load_settings_auto_thresholds_check
      check (
        auto_on_visitors between 20 and 1000000
        and auto_off_visitors between 0 and 1000000
        and auto_off_visitors < auto_on_visitors
        and auto_off_minutes between 1 and 1440
        and auto_jump_factor >= 0 and auto_jump_factor <= 100
        and auto_jump_min_visitors between 0 and 1000000
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Rush log
-- ---------------------------------------------------------------------------
create table if not exists public.rush_mode_events (
  id bigint generated by default as identity primary key,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  started_by_auto boolean not null default false,
  ended_by_auto boolean,
  start_reason text,
  end_reason text,
  start_visitors integer not null default 0 check (start_visitors >= 0),
  peak_visitors integer not null default 0 check (peak_visitors >= 0),
  peak_at timestamptz,
  end_visitors integer check (end_visitors is null or end_visitors >= 0),
  started_by uuid,
  ended_by uuid
);

comment on table public.rush_mode_events is
  'One row per rush-mode period (Forge #467): start, end, visitors at start/peak/end, auto or manual. Visitor counts during rush mode are estimates (1-in-4 sample).';

create index if not exists idx_rush_mode_events_started
  on public.rush_mode_events (started_at desc);

alter table public.rush_mode_events enable row level security;
revoke all on table public.rush_mode_events from public, anon, authenticated;
grant all on table public.rush_mode_events to postgres, service_role;

-- ---------------------------------------------------------------------------
-- 3. Helpers (internal)
-- ---------------------------------------------------------------------------

-- 1 visitor in 4 writes presence during rush mode.
create or replace function public.traffic_rush_sampled(p_session_key text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select (hashtext(coalesce(p_session_key, '')) & 3) = 0;
$$;

revoke all on function public.traffic_rush_sampled(text) from public, anon, authenticated;
grant execute on function public.traffic_rush_sampled(text) to service_role;

-- Visitors online now: exact in normal mode, a 4x estimate in rush mode.
create or replace function public.traffic_presence_counts(
  p_spike boolean,
  p_beat_ms integer,
  p_now timestamptz default now()
)
returns table (active integer, signed_in integer, guests integer)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(p_spike, false) then
    return query
    select
      (count(*) * 4)::int,
      (count(*) filter (where p.signed_in) * 4)::int,
      (count(*) filter (where not p.signed_in) * 4)::int
    from public.traffic_presence p
    where p.last_seen_at > p_now - interval '320 seconds'
      and public.traffic_rush_sampled(p.session_key);
  else
    return query
    select
      count(*)::int,
      count(*) filter (where p.signed_in)::int,
      count(*) filter (where not p.signed_in)::int
    from public.traffic_presence p
    where p.last_seen_at > p_now
      - make_interval(secs => (coalesce(p_beat_ms, 40000) / 1000.0) + 20);
  end if;
end;
$$;

revoke all on function public.traffic_presence_counts(boolean, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.traffic_presence_counts(boolean, integer, timestamptz) to service_role;

-- Active-now window: rush-mode clients check in every 5 minutes.
create or replace function public.traffic_active_window()
returns interval
language sql
stable
security definer
set search_path = public
as $$
  select case
    when coalesce((select spike_mode from public.site_load_settings where id = 1), false)
      then interval '320 seconds'
    else make_interval(
      secs => (coalesce((select beat_ms from public.site_load_settings where id = 1), 40000) / 1000.0) + 20
    )
  end;
$$;

revoke all on function public.traffic_active_window() from public, anon, authenticated;
grant execute on function public.traffic_active_window() to service_role;

-- Post to the private Discord channel through the watchdog, if it is set up.
-- Never raises: an alert must not break a heartbeat or the switch.
create or replace function public.rush_mode_alert(p_text text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_label text := '';
  v_sent boolean := false;
begin
  if to_regprocedure('public.watchdog_send(text)') is null then
    raise warning 'rush mode: watchdog not installed, alert skipped (%)', left(p_text, 200);
    return false;
  end if;
  begin
    execute 'select env_label from public.watchdog_settings where id = 1' into v_label;
  exception when others then
    v_label := null;
  end;
  execute 'select public.watchdog_send($1)'
    into v_sent
    using case
      when coalesce(v_label, '') <> '' then format('[%s] %s', v_label, p_text)
      else p_text
    end;
  return coalesce(v_sent, false);
exception when others then
  raise warning 'rush mode: alert failed: %', sqlerrm;
  return false;
end;
$$;

revoke all on function public.rush_mode_alert(text) from public, anon, authenticated;
grant execute on function public.rush_mode_alert(text) to service_role;

-- Turn the effective rush mode on/off: updates the row, opens or closes the
-- log entry and sends the alert. No-op when it is already in that state.
-- Caller holds the settings row lock (select ... for update).
create or replace function public.rush_mode_apply(
  p_on boolean,
  p_auto boolean,
  p_reason text,
  p_visitors integer,
  p_uid uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.site_load_settings%rowtype;
  v_event public.rush_mode_events%rowtype;
  v_now timestamptz := now();
  v_visitors int := greatest(coalesce(p_visitors, 0), 0);
  v_minutes int;
begin
  select * into s from public.site_load_settings where id = 1;
  if coalesce(s.spike_mode, false) = coalesce(p_on, false) then
    return;
  end if;

  if p_on then
    insert into public.rush_mode_events (
      started_at, started_by_auto, start_reason, start_visitors,
      peak_visitors, peak_at, started_by
    ) values (
      v_now, coalesce(p_auto, false), p_reason, v_visitors,
      v_visitors, v_now, p_uid
    )
    returning * into v_event;

    update public.site_load_settings
    set spike_mode = true,
        current_event_id = v_event.id,
        updated_at = v_now,
        updated_by = p_uid
    where id = 1;

    perform public.rush_mode_alert(format(
      E'🚨 **Rush mode ON** (%s). %s visitors online. %s',
      case when p_auto then 'automatic' else 'turned on by staff' end,
      v_visitors,
      coalesce(p_reason, '')
    ));
  else
    update public.rush_mode_events
    set ended_at = v_now,
        ended_by_auto = coalesce(p_auto, false),
        end_reason = p_reason,
        end_visitors = v_visitors,
        ended_by = p_uid
    where id = s.current_event_id and ended_at is null
    returning * into v_event;

    update public.site_load_settings
    set spike_mode = false,
        current_event_id = null,
        updated_at = v_now,
        updated_by = p_uid
    where id = 1;

    v_minutes := case
      when v_event.id is null then null
      else greatest(round(extract(epoch from (v_now - v_event.started_at)) / 60.0)::int, 0)
    end;

    perform public.rush_mode_alert(format(
      E'✅ **Rush mode OFF** (%s). %s visitors online.%s %s',
      case when p_auto then 'automatic' else 'turned off by staff' end,
      v_visitors,
      case
        when v_event.id is null then ''
        else format(' Lasted %s min, peak about %s visitors.', v_minutes, v_event.peak_visitors)
      end,
      coalesce(p_reason, '')
    ));
  end if;
end;
$$;

revoke all on function public.rush_mode_apply(boolean, boolean, text, integer, uuid) from public, anon, authenticated;
grant execute on function public.rush_mode_apply(boolean, boolean, text, integer, uuid) to service_role;

-- The auto decision, in one place (also used by tests in SQL comments below).
-- Returns 'on', 'off' or null (no change), and the new below_since.
create or replace function public.rush_mode_decide(
  p_active boolean,
  p_visitors integer,
  p_hour_avg numeric,
  p_on_visitors integer,
  p_jump_factor numeric,
  p_jump_min integer,
  p_off_visitors integer,
  p_off_minutes integer,
  p_below_since timestamptz,
  p_now timestamptz,
  out decision text,
  out below_since timestamptz,
  out reason text
)
language plpgsql
immutable
set search_path = public
as $$
begin
  decision := null;
  below_since := null;
  reason := null;
  if not coalesce(p_active, false) then
    if p_visitors >= p_on_visitors then
      decision := 'on';
      reason := format('Passed %s visitors online.', p_on_visitors);
    elsif coalesce(p_jump_factor, 0) > 0
      and p_visitors >= greatest(coalesce(p_jump_min, 0), 1)
      and p_hour_avg is not null
      and p_visitors >= p_jump_factor * greatest(p_hour_avg, 1)
    then
      decision := 'on';
      reason := format(
        'Sharp jump: %sx the last hour''s average (%s).',
        trim(to_char(p_jump_factor, 'FM999990.##')),
        round(p_hour_avg)
      );
    end if;
  else
    if p_visitors < p_off_visitors then
      below_since := coalesce(p_below_since, p_now);
      if below_since <= p_now - make_interval(mins => p_off_minutes) then
        decision := 'off';
        below_since := null;
        reason := format('Below %s visitors for %s minutes.', p_off_visitors, p_off_minutes);
      end if;
    end if;
  end if;
end;
$$;

revoke all on function public.rush_mode_decide(boolean, integer, numeric, integer, numeric, integer, integer, integer, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.rush_mode_decide(boolean, integer, numeric, integer, numeric, integer, integer, integer, timestamptz, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 4. The shared sweep (was inline in the heartbeat). Caller holds the
--    'tf_traffic_sample' advisory lock. Counts, adapts the heartbeat,
--    writes the per-minute sample, updates the rush log peak and runs the
--    auto rush-mode check.
-- ---------------------------------------------------------------------------
create or replace function public.traffic_sweep(p_now timestamptz default now())
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.site_load_settings%rowtype;
  c record;
  v_beat int;
  v_avg numeric;
  d record;
begin
  select * into s from public.site_load_settings where id = 1 for update;
  if not found then
    return json_build_object('ok', false);
  end if;

  delete from public.traffic_presence
  where last_seen_at < p_now - interval '10 minutes';

  select * into c
  from public.traffic_presence_counts(s.spike_mode, s.beat_ms, p_now);

  v_beat := case
    when c.active < 300 then 40000
    when c.active < 1000 then 90000
    else 180000
  end;

  -- Last hour's average (before this minute's sample is written).
  select avg(active_count) into v_avg
  from public.traffic_concurrent_samples
  where sampled_at >= p_now - interval '1 hour'
    and sampled_at < date_trunc('minute', p_now);

  update public.site_load_settings
  set beat_ms = v_beat,
      active_count = c.active,
      last_sweep_at = p_now
  where id = 1;

  insert into public.traffic_concurrent_samples (
    sampled_at, active_count, signed_in_count, guest_count
  ) values (
    date_trunc('minute', p_now), c.active, c.signed_in, c.guests
  )
  on conflict (sampled_at) do update set
    active_count = greatest(public.traffic_concurrent_samples.active_count, excluded.active_count),
    signed_in_count = greatest(public.traffic_concurrent_samples.signed_in_count, excluded.signed_in_count),
    guest_count = greatest(public.traffic_concurrent_samples.guest_count, excluded.guest_count);

  if s.current_event_id is not null then
    update public.rush_mode_events
    set peak_visitors = c.active, peak_at = p_now
    where id = s.current_event_id
      and ended_at is null
      and peak_visitors < c.active;
  end if;

  if s.rush_control = 'auto' then
    select * into d from public.rush_mode_decide(
      s.auto_active, c.active, v_avg,
      s.auto_on_visitors, s.auto_jump_factor, s.auto_jump_min_visitors,
      s.auto_off_visitors, s.auto_off_minutes, s.below_since, p_now
    );
    if d.decision = 'on' then
      update public.site_load_settings
      set auto_active = true, below_since = null
      where id = 1;
      perform public.rush_mode_apply(true, true, d.reason, c.active, null);
    elsif d.decision = 'off' then
      update public.site_load_settings
      set auto_active = false, below_since = null
      where id = 1;
      perform public.rush_mode_apply(false, true, d.reason, c.active, null);
    else
      update public.site_load_settings
      set below_since = d.below_since
      where id = 1 and below_since is distinct from d.below_since;
      -- Keep the effective switch in line with Auto (e.g. a direct edit).
      perform public.rush_mode_apply(s.auto_active, true, null, c.active, null);
    end if;
  end if;

  return json_build_object(
    'active', c.active,
    'beat_ms', v_beat,
    'hour_avg', v_avg
  );
end;
$$;

revoke all on function public.traffic_sweep(timestamptz) from public, anon, authenticated;
grant execute on function public.traffic_sweep(timestamptz) to service_role;

-- pg_cron: only does work while rush mode is on in Auto (heartbeats are rare
-- then, and none arrive once everyone has left).
create or replace function public.rush_mode_cron_check()
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.site_load_settings%rowtype;
begin
  select * into s from public.site_load_settings where id = 1;
  if not found or s.rush_control <> 'auto' or not s.spike_mode then
    return json_build_object('ran', false);
  end if;
  if s.last_sweep_at > now() - interval '15 seconds' then
    return json_build_object('ran', false);
  end if;
  if not pg_try_advisory_xact_lock(hashtext('tf_traffic_sample')) then
    return json_build_object('ran', false);
  end if;
  return public.traffic_sweep(now());
end;
$$;

revoke all on function public.rush_mode_cron_check() from public, anon, authenticated;
grant execute on function public.rush_mode_cron_check() to service_role;

select cron.schedule(
  'tf-rush-mode-check',
  '* * * * *',
  'select public.rush_mode_cron_check()'
);

-- ---------------------------------------------------------------------------
-- 5. Heartbeat (same signature and reply as #457)
-- ---------------------------------------------------------------------------
create or replace function public.record_traffic_heartbeat(
  p_session_key text,
  p_path text,
  p_is_pageview boolean default false
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session text;
  v_path text;
  v_uid uuid;
  v_visitor text;
  v_signed boolean;
  v_now timestamptz := now();
  v_prev_path text;
  v_prev_seen timestamptz;
  v_spike boolean := false;
  v_beat int := 40000;
  v_last_sweep timestamptz;
begin
  select spike_mode, beat_ms, last_sweep_at
    into v_spike, v_beat, v_last_sweep
  from public.site_load_settings
  where id = 1;
  v_spike := coalesce(v_spike, false);
  v_beat := coalesce(v_beat, 40000);

  v_session := trim(coalesce(p_session_key, ''));
  if v_session !~ '^[A-Za-z0-9_-]{16,64}$' then
    if v_spike then
      return json_build_object('ok', true, 'spike', true, 'beat_ms', 300000);
    end if;
    return json_build_object('ok', false, 'spike', false, 'beat_ms', v_beat);
  end if;

  -- Rush mode: only 1 visitor in 4 writes (presence only, no page view).
  if v_spike and not public.traffic_rush_sampled(v_session) then
    return json_build_object('ok', true, 'spike', true, 'beat_ms', 300000);
  end if;

  v_path := public.sanitize_traffic_path(p_path);
  v_uid := auth.uid();
  v_signed := v_uid is not null;
  if v_signed then
    v_visitor := 'u:' || v_uid::text;
  else
    v_visitor := 's:' || v_session;
  end if;

  select path, last_seen_at
    into v_prev_path, v_prev_seen
  from public.traffic_presence
  where visitor_key = v_visitor;

  -- Skip the write when this visitor reported the same path moments ago
  -- (several tabs, quick reloads).
  if v_prev_seen is null
     or v_prev_path is distinct from v_path
     or v_prev_seen < v_now - interval '20 seconds'
  then
    insert into public.traffic_presence (
      visitor_key, session_key, user_id, last_seen_at, path, signed_in
    ) values (
      v_visitor, v_session, v_uid, v_now, v_path, v_signed
    )
    on conflict (visitor_key) do update set
      session_key = excluded.session_key,
      user_id = excluded.user_id,
      last_seen_at = excluded.last_seen_at,
      path = excluded.path,
      signed_in = excluded.signed_in;
  end if;

  -- Shared bookkeeping and the auto rush check: at most every 15 s, one
  -- heartbeat at a time.
  if coalesce(v_last_sweep, to_timestamp(0)) < v_now - interval '15 seconds'
     and pg_try_advisory_xact_lock(hashtext('tf_traffic_sample'))
  then
    perform public.traffic_sweep(v_now);
    select spike_mode, beat_ms into v_spike, v_beat
    from public.site_load_settings where id = 1;
    v_spike := coalesce(v_spike, false);
    v_beat := coalesce(v_beat, 40000);
  end if;

  if v_spike then
    return json_build_object('ok', true, 'spike', true, 'beat_ms', 300000);
  end if;

  if coalesce(p_is_pageview, false)
     and (
       v_prev_path is null
       or v_prev_path is distinct from v_path
       or v_prev_seen is null
       or v_prev_seen < v_now - interval '2 seconds'
     )
  then
    insert into public.traffic_pageviews (
      occurred_at, session_key, signed_in, path
    ) values (
      v_now, v_session, v_signed, v_path
    );
  end if;

  return json_build_object('ok', true, 'spike', false, 'beat_ms', v_beat);
end;
$$;

revoke all on function public.record_traffic_heartbeat(text, text, boolean) from public;
grant execute on function public.record_traffic_heartbeat(text, text, boolean)
  to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Active now (estimate during rush mode)
-- ---------------------------------------------------------------------------
create or replace function public.get_traffic_active_now()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_spike boolean := false;
  v_beat int := 40000;
  c record;
begin
  if not public.is_staff() then
    raise exception 'STAFF_ONLY' using errcode = '42501';
  end if;

  select spike_mode, beat_ms into v_spike, v_beat
  from public.site_load_settings where id = 1;

  select * into c
  from public.traffic_presence_counts(coalesce(v_spike, false), coalesce(v_beat, 40000), now());

  return json_build_object(
    'active_now', c.active,
    'signed_in', c.signed_in,
    'guests', c.guests,
    'estimated', coalesce(v_spike, false)
  );
end;
$$;

revoke all on function public.get_traffic_active_now() from public;
grant execute on function public.get_traffic_active_now() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Staff: settings, control, thresholds, log
-- ---------------------------------------------------------------------------
create or replace function public.get_site_load_settings()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v public.site_load_settings%rowtype;
begin
  if not public.is_staff() then
    raise exception 'STAFF_ONLY' using errcode = '42501';
  end if;
  select * into v from public.site_load_settings where id = 1;
  return json_build_object(
    'spike_mode', coalesce(v.spike_mode, false),
    'beat_ms', coalesce(v.beat_ms, 40000),
    'active_count', coalesce(v.active_count, 0),
    'updated_at', v.updated_at,
    'rush_control', coalesce(v.rush_control, 'auto'),
    'auto_active', coalesce(v.auto_active, false),
    'below_since', v.below_since,
    'auto_on_visitors', coalesce(v.auto_on_visitors, 500),
    'auto_jump_factor', coalesce(v.auto_jump_factor, 3),
    'auto_jump_min_visitors', coalesce(v.auto_jump_min_visitors, 150),
    'auto_off_visitors', coalesce(v.auto_off_visitors, 250),
    'auto_off_minutes', coalesce(v.auto_off_minutes, 30),
    'alerts_ready', to_regprocedure('public.watchdog_send(text)') is not null
  );
end;
$$;

-- Internal: change the control (also usable from the SQL Editor).
create or replace function public.rush_mode_set_control(p_mode text, p_uid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mode text := lower(trim(coalesce(p_mode, '')));
  s public.site_load_settings%rowtype;
begin
  if v_mode not in ('auto', 'on', 'off') then
    raise exception 'INVALID_MODE' using errcode = '22023';
  end if;

  insert into public.site_load_settings (id) values (1) on conflict (id) do nothing;
  select * into s from public.site_load_settings where id = 1 for update;

  if v_mode = 'auto' then
    -- Carry on from the current state: if rush mode is on, Auto keeps it on
    -- until visitors stay below the off threshold.
    update public.site_load_settings
    set rush_control = 'auto',
        auto_active = s.spike_mode,
        below_since = null,
        updated_at = now(),
        updated_by = p_uid
    where id = 1;
  else
    update public.site_load_settings
    set rush_control = v_mode,
        auto_active = (v_mode = 'on'),
        below_since = null,
        updated_at = now(),
        updated_by = p_uid
    where id = 1;
    perform public.rush_mode_apply(
      v_mode = 'on',
      false,
      case when v_mode = 'on' then 'Manual override: On.' else 'Manual override: Off.' end,
      s.active_count,
      p_uid
    );
  end if;
end;
$$;

revoke all on function public.rush_mode_set_control(text, uuid) from public, anon, authenticated;
grant execute on function public.rush_mode_set_control(text, uuid) to service_role;

create or replace function public.set_site_rush_control(p_mode text)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_staff() then
    raise exception 'STAFF_ONLY' using errcode = '42501';
  end if;
  perform public.rush_mode_set_control(p_mode, auth.uid());
  return public.get_site_load_settings();
end;
$$;

-- Older clients (#457 card): on -> 'on', off -> back to 'auto'.
create or replace function public.set_site_spike_mode(p_on boolean)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_staff() then
    raise exception 'STAFF_ONLY' using errcode = '42501';
  end if;
  if coalesce(p_on, false) then
    perform public.rush_mode_set_control('on', auth.uid());
  else
    perform public.rush_mode_set_control('off', auth.uid());
    perform public.rush_mode_set_control('auto', auth.uid());
  end if;
  return public.get_site_load_settings();
end;
$$;

create or replace function public.set_rush_auto_settings(
  p_on_visitors integer,
  p_off_visitors integer,
  p_off_minutes integer,
  p_jump_factor numeric,
  p_jump_min_visitors integer
)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_staff() then
    raise exception 'STAFF_ONLY' using errcode = '42501';
  end if;
  if p_on_visitors is null or p_on_visitors < 20 or p_on_visitors > 1000000
     or p_off_visitors is null or p_off_visitors < 0 or p_off_visitors >= p_on_visitors
     or p_off_minutes is null or p_off_minutes < 1 or p_off_minutes > 1440
     or p_jump_factor is null or p_jump_factor < 0 or p_jump_factor > 100
     or (p_jump_factor > 0 and p_jump_factor < 1.5)
     or p_jump_min_visitors is null or p_jump_min_visitors < 0 or p_jump_min_visitors > 1000000
  then
    raise exception 'INVALID_THRESHOLDS' using errcode = '22023';
  end if;

  update public.site_load_settings
  set auto_on_visitors = p_on_visitors,
      auto_off_visitors = p_off_visitors,
      auto_off_minutes = p_off_minutes,
      auto_jump_factor = round(p_jump_factor, 2),
      auto_jump_min_visitors = p_jump_min_visitors,
      updated_at = now(),
      updated_by = auth.uid()
  where id = 1;
  return public.get_site_load_settings();
end;
$$;

create or replace function public.list_rush_mode_events(p_limit integer default 20)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_staff() then
    raise exception 'STAFF_ONLY' using errcode = '42501';
  end if;
  return coalesce(
    (
      select json_agg(row_to_json(e) order by e.started_at desc)
      from (
        select id, started_at, ended_at, started_by_auto, ended_by_auto,
               start_reason, end_reason, start_visitors, peak_visitors,
               peak_at, end_visitors
        from public.rush_mode_events
        order by started_at desc
        limit least(greatest(coalesce(p_limit, 20), 1), 100)
      ) e
    ),
    '[]'::json
  );
end;
$$;

revoke all on function public.get_site_load_settings() from public, anon;
revoke all on function public.set_site_spike_mode(boolean) from public, anon;
revoke all on function public.set_site_rush_control(text) from public, anon;
revoke all on function public.set_rush_auto_settings(integer, integer, integer, numeric, integer) from public, anon;
revoke all on function public.list_rush_mode_events(integer) from public, anon;
grant execute on function public.get_site_load_settings() to authenticated, service_role;
grant execute on function public.set_site_spike_mode(boolean) to authenticated, service_role;
grant execute on function public.set_site_rush_control(text) to authenticated, service_role;
grant execute on function public.set_rush_auto_settings(integer, integer, integer, numeric, integer) to authenticated, service_role;
grant execute on function public.list_rush_mode_events(integer) to authenticated, service_role;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Verify
-- ---------------------------------------------------------------------------
-- select rush_control, spike_mode, auto_active, auto_on_visitors, auto_off_visitors,
--        auto_off_minutes, auto_jump_factor, auto_jump_min_visitors from public.site_load_settings;
-- select jobname, schedule, active from cron.job where jobname = 'tf-rush-mode-check';
-- select * from public.rush_mode_events order by started_at desc limit 5;
-- -- decision rule (expect on / on / null / null / off):
-- select (public.rush_mode_decide(false, 600, 10, 500, 3, 150, 250, 30, null, now())).decision;
-- select (public.rush_mode_decide(false, 200, 50, 500, 3, 150, 250, 30, null, now())).decision;
-- select (public.rush_mode_decide(false, 100, 10, 500, 3, 150, 250, 30, null, now())).decision;
-- select (public.rush_mode_decide(true, 100, 10, 500, 3, 150, 250, 30, now() - interval '10 minutes', now())).decision;
-- select (public.rush_mode_decide(true, 100, 10, 500, 3, 150, 250, 30, now() - interval '31 minutes', now())).decision;
-- -- members and anon must not reach the internals:
-- select has_function_privilege('anon', 'public.set_site_rush_control(text)', 'execute');            -- false
-- select has_function_privilege('authenticated', 'public.rush_mode_set_control(text, uuid)', 'execute'); -- false
-- select has_function_privilege('authenticated', 'public.traffic_sweep(timestamptz)', 'execute');      -- false
-- select has_function_privilege('authenticated', 'public.rush_mode_alert(text)', 'execute');           -- false
