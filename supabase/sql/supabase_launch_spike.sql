-- ============================================================================
-- Launch spike readiness (Forge #457)
-- ============================================================================
-- A big streamer can send thousands of visitors in a few minutes. This file
-- makes the per-visitor extras cheap and gives staff one switch to turn them
-- off during a rush. Pages, sign-up and Get Involved never depend on it.
--
--   1. site_load_settings: one row holding the spike switch ("rush mode") and
--      the heartbeat interval the server currently asks clients to use.
--   2. record_traffic_heartbeat: returns { ok, spike, beat_ms }.
--      - Rush mode on: returns at once and writes nothing.
--      - Otherwise the shared bookkeeping (sweep, count, per-minute sample)
--        runs at most once every 15 s, and the interval adapts to load:
--        under 300 active: 40 s, under 1,000: 90 s, otherwise 180 s.
--      - A presence row is not rewritten when the same visitor reported the
--        same path less than 20 s ago.
--   3. "Active now" counts anyone seen within (beat_ms + 20 s), so a longer
--      interval does not undercount (get_traffic_active_now, get_traffic_report).
--   4. traffic_pageviews retention: raw rows older than 90 days are rolled up
--      into traffic_pageviews_daily / traffic_visitors_daily and deleted,
--      daily by pg_cron ('tf-traffic-rollup'). The Traffic tab reads both, so
--      long ranges and Lifetime keep working.
--   5. Home stats cache: get_public_community_stats() reads a one-row cache
--      refreshed every minute by pg_cron ('tf-community-stats'). If the job
--      is not running, the first caller after 2 minutes recomputes it (one
--      caller at a time).
--      The payload also carries open_tasks (Forge #536): public tasks a
--      visitor can claim right now (count_claimable_public_tasks), shown in
--      Home > Happening now. Re-run this file to add it; until then Home
--      shows a "See the task boards" link instead.
--   6. set_site_spike_mode(boolean) / get_site_load_settings(): staff only.
--
-- Requires: supabase_traffic.sql, supabase_scale_prep.sql,
-- supabase_community_stats.sql, supabase_role_management.sql (is_staff).
-- Safe to re-run. Run on STAGING first, then production, outside a spike.
-- The site code works with or without this file (it treats a missing
-- spike/beat_ms in the heartbeat reply as "normal, 40 s").
--
-- Flip rush mode without the site (SQL Editor, runs as postgres):
--   update public.site_load_settings set spike_mode = true,  updated_at = now() where id = 1;
--   update public.site_load_settings set spike_mode = false, updated_at = now() where id = 1;
-- Stop the jobs:
--   select cron.unschedule('tf-traffic-rollup');
--   select cron.unschedule('tf-community-stats');
-- ============================================================================

create extension if not exists pg_cron;

-- ---------------------------------------------------------------------------
-- 1. Site load settings (single row)
-- ---------------------------------------------------------------------------
create table if not exists public.site_load_settings (
  id smallint primary key default 1 check (id = 1),
  spike_mode boolean not null default false,
  beat_ms integer not null default 40000 check (beat_ms between 10000 and 600000),
  active_count integer not null default 0 check (active_count >= 0),
  last_sweep_at timestamptz not null default to_timestamp(0),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

comment on table public.site_load_settings is
  'One row. spike_mode = rush mode (turns off heartbeat, presence and notice polling in the client). beat_ms = heartbeat interval the server asks for. Staff change it with set_site_spike_mode().';

insert into public.site_load_settings (id) values (1) on conflict (id) do nothing;

alter table public.site_load_settings enable row level security;
revoke all on table public.site_load_settings from public, anon, authenticated;
grant all on table public.site_load_settings to postgres, service_role;

-- Active-now window for a given heartbeat interval.
create or replace function public.traffic_active_window()
returns interval
language sql
stable
security definer
set search_path = public
as $$
  select make_interval(
    secs => (coalesce((select beat_ms from public.site_load_settings where id = 1), 40000) / 1000.0) + 20
  );
$$;

revoke all on function public.traffic_active_window() from public, anon, authenticated;
grant execute on function public.traffic_active_window() to service_role;

-- ---------------------------------------------------------------------------
-- 2. Heartbeat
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
  v_minute timestamptz;
  v_active int := 0;
  v_signed_n int := 0;
  v_guest_n int := 0;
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

  -- Rush mode: nothing is written; the client checks back in 5 minutes.
  if v_spike then
    return json_build_object('ok', true, 'spike', true, 'beat_ms', 300000);
  end if;

  v_session := trim(coalesce(p_session_key, ''));
  if v_session !~ '^[A-Za-z0-9_-]{16,64}$' then
    return json_build_object('ok', false, 'spike', false, 'beat_ms', v_beat);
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

  -- Shared bookkeeping: at most every 15 s, one heartbeat at a time.
  if coalesce(v_last_sweep, to_timestamp(0)) < v_now - interval '15 seconds'
     and pg_try_advisory_xact_lock(hashtext('tf_traffic_sample'))
  then
    delete from public.traffic_presence
    where last_seen_at < v_now - interval '10 minutes';

    select
      count(*)::int,
      count(*) filter (where signed_in)::int,
      count(*) filter (where not signed_in)::int
    into v_active, v_signed_n, v_guest_n
    from public.traffic_presence
    where last_seen_at > v_now - make_interval(secs => (v_beat / 1000.0) + 20);

    v_beat := case
      when v_active < 300 then 40000
      when v_active < 1000 then 90000
      else 180000
    end;

    update public.site_load_settings
    set beat_ms = v_beat,
        active_count = v_active,
        last_sweep_at = v_now
    where id = 1;

    v_minute := date_trunc('minute', v_now);
    insert into public.traffic_concurrent_samples (
      sampled_at, active_count, signed_in_count, guest_count
    ) values (
      v_minute, v_active, v_signed_n, v_guest_n
    )
    on conflict (sampled_at) do update set
      active_count = greatest(
        public.traffic_concurrent_samples.active_count,
        excluded.active_count
      ),
      signed_in_count = greatest(
        public.traffic_concurrent_samples.signed_in_count,
        excluded.signed_in_count
      ),
      guest_count = greatest(
        public.traffic_concurrent_samples.guest_count,
        excluded.guest_count
      );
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
-- 3. Active now (window follows the heartbeat interval)
-- ---------------------------------------------------------------------------
create or replace function public.get_traffic_active_now()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_active int := 0;
  v_signed int := 0;
  v_guest int := 0;
begin
  if not public.is_staff() then
    raise exception 'STAFF_ONLY' using errcode = '42501';
  end if;

  select
    count(*)::int,
    count(*) filter (where signed_in)::int,
    count(*) filter (where not signed_in)::int
  into v_active, v_signed, v_guest
  from public.traffic_presence
  where last_seen_at > now() - public.traffic_active_window();

  return json_build_object(
    'active_now', v_active,
    'signed_in', v_signed,
    'guests', v_guest
  );
end;
$$;

revoke all on function public.get_traffic_active_now() from public;
grant execute on function public.get_traffic_active_now() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Pageview retention + daily rollup
-- ---------------------------------------------------------------------------
create table if not exists public.traffic_pageviews_daily (
  day date not null,
  path text not null,
  signed_in boolean not null,
  pageviews integer not null default 0 check (pageviews >= 0),
  primary key (day, path, signed_in)
);

comment on table public.traffic_pageviews_daily is
  'Pageviews per day and path for days older than the raw retention window (see rollup_traffic_pageviews).';

create table if not exists public.traffic_visitors_daily (
  day date primary key,
  unique_visitors integer not null default 0 check (unique_visitors >= 0),
  signed_in_visitors integer not null default 0 check (signed_in_visitors >= 0),
  guest_visitors integer not null default 0 check (guest_visitors >= 0)
);

comment on table public.traffic_visitors_daily is
  'Distinct anonymous sessions per day for rolled-up days. Summed across days, so a session that spans midnight counts twice.';

alter table public.traffic_pageviews_daily enable row level security;
alter table public.traffic_visitors_daily enable row level security;
revoke all on table public.traffic_pageviews_daily from public, anon, authenticated;
revoke all on table public.traffic_visitors_daily from public, anon, authenticated;
grant all on table public.traffic_pageviews_daily to postgres, service_role;
grant all on table public.traffic_visitors_daily to postgres, service_role;

-- Roll up and delete raw pageviews older than p_keep_days (UTC days).
-- Returns the number of raw rows removed. Internal: service_role / pg_cron.
create or replace function public.rollup_traffic_pageviews(p_keep_days integer default 90)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cutoff timestamptz;
  v_deleted integer := 0;
begin
  v_cutoff := date_trunc('day', now() at time zone 'utc') at time zone 'utc'
    - make_interval(days => greatest(coalesce(p_keep_days, 90), 7));

  -- One run at a time.
  if not pg_try_advisory_xact_lock(hashtext('tf_traffic_rollup')) then
    return 0;
  end if;

  insert into public.traffic_pageviews_daily (day, path, signed_in, pageviews)
  select (occurred_at at time zone 'utc')::date, path, signed_in, count(*)::int
  from public.traffic_pageviews
  where occurred_at < v_cutoff
  group by 1, 2, 3
  on conflict (day, path, signed_in) do update
    set pageviews = public.traffic_pageviews_daily.pageviews + excluded.pageviews;

  insert into public.traffic_visitors_daily (day, unique_visitors, signed_in_visitors, guest_visitors)
  select
    (occurred_at at time zone 'utc')::date,
    count(distinct session_key)::int,
    count(distinct session_key) filter (where signed_in)::int,
    count(distinct session_key) filter (where not signed_in)::int
  from public.traffic_pageviews
  where occurred_at < v_cutoff
  group by 1
  on conflict (day) do update set
    unique_visitors = public.traffic_visitors_daily.unique_visitors + excluded.unique_visitors,
    signed_in_visitors = public.traffic_visitors_daily.signed_in_visitors + excluded.signed_in_visitors,
    guest_visitors = public.traffic_visitors_daily.guest_visitors + excluded.guest_visitors;

  delete from public.traffic_pageviews where occurred_at < v_cutoff;
  get diagnostics v_deleted = row_count;

  -- Presence rows are short-lived; per-minute samples older than 3 years go.
  delete from public.traffic_concurrent_samples
  where sampled_at < now() - interval '3 years';

  return v_deleted;
end;
$$;

revoke all on function public.rollup_traffic_pageviews(integer) from public, anon, authenticated;
grant execute on function public.rollup_traffic_pageviews(integer) to service_role;

select cron.schedule(
  'tf-traffic-rollup',
  '17 3 * * *',
  'select public.rollup_traffic_pageviews(90)'
);

-- Report: raw rows plus rolled-up days.
create or replace function public.get_traffic_report(p_range text default '7d')
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_range text;
  v_to timestamptz := now();
  v_from timestamptz;
  v_step interval;
  v_bucket text;
  v_pv_min timestamptz;
  v_daily_min timestamptz;
  v_sample_min timestamptz;
  v_window interval;
begin
  if not public.is_staff() then
    raise exception 'STAFF_ONLY' using errcode = '42501';
  end if;

  v_window := public.traffic_active_window();
  v_range := lower(trim(coalesce(p_range, '7d')));

  case v_range
    when '1h' then v_from := v_to - interval '1 hour'; v_step := interval '1 minute'; v_bucket := '1 minute';
    when '6h' then v_from := v_to - interval '6 hours'; v_step := interval '5 minutes'; v_bucket := '5 minutes';
    when '12h' then v_from := v_to - interval '12 hours'; v_step := interval '10 minutes'; v_bucket := '10 minutes';
    when '24h' then v_from := v_to - interval '24 hours'; v_step := interval '15 minutes'; v_bucket := '15 minutes';
    when '3d' then v_from := v_to - interval '3 days'; v_step := interval '1 hour'; v_bucket := '1 hour';
    when '7d' then v_from := v_to - interval '7 days'; v_step := interval '1 hour'; v_bucket := '1 hour';
    when '14d' then v_from := v_to - interval '14 days'; v_step := interval '2 hours'; v_bucket := '2 hours';
    when '21d' then v_from := v_to - interval '21 days'; v_step := interval '3 hours'; v_bucket := '3 hours';
    when '30d' then v_from := v_to - interval '30 days'; v_step := interval '6 hours'; v_bucket := '6 hours';
    when '3m' then v_from := v_to - interval '3 months'; v_step := interval '1 day'; v_bucket := '1 day';
    when '6m' then v_from := v_to - interval '6 months'; v_step := interval '1 day'; v_bucket := '1 day';
    when '9m' then v_from := v_to - interval '9 months'; v_step := interval '1 day'; v_bucket := '1 day';
    when '12m' then v_from := v_to - interval '12 months'; v_step := interval '7 days'; v_bucket := '1 week';
    when '3y' then v_from := v_to - interval '3 years'; v_step := interval '7 days'; v_bucket := '1 week';
    when 'lifetime' then
      select min(occurred_at) into v_pv_min from public.traffic_pageviews;
      select min(day)::timestamptz into v_daily_min from public.traffic_pageviews_daily;
      select min(sampled_at) into v_sample_min from public.traffic_concurrent_samples;
      v_from := least(
        coalesce(v_pv_min, v_to),
        coalesce(v_daily_min, v_to),
        coalesce(v_sample_min, v_to)
      );
      if v_from >= v_to - interval '1 day' then
        v_from := v_to - interval '1 day';
      end if;
      v_step := interval '7 days';
      v_bucket := '1 week';
    else
      v_range := '7d';
      v_from := v_to - interval '7 days';
      v_step := interval '1 hour';
      v_bucket := '1 hour';
  end case;

  return (
    with raw as (
      select occurred_at as at, path, signed_in, session_key, 1 as n
      from public.traffic_pageviews
      where occurred_at >= v_from and occurred_at <= v_to
    ),
    rolled as (
      select day::timestamptz as at, path, signed_in, pageviews as n
      from public.traffic_pageviews_daily
      where day >= (v_from at time zone 'utc')::date
        and day <= (v_to at time zone 'utc')::date
    ),
    all_pv as (
      select at, path, signed_in, n from raw
      union all
      select at, path, signed_in, n from rolled
    ),
    buckets as (
      select generate_series(v_from, v_to, v_step) as t
    ),
    pv as (
      select
        date_bin(v_step, greatest(at, v_from), v_from) as t,
        sum(n)::int as pageviews
      from all_pv
      group by 1
    ),
    cc as (
      select
        date_bin(v_step, sampled_at, v_from) as t,
        max(active_count)::int as concurrent
      from public.traffic_concurrent_samples
      where sampled_at >= v_from
        and sampled_at <= v_to
      group by 1
    ),
    series as (
      select
        b.t,
        coalesce(cc.concurrent, 0) as concurrent,
        coalesce(pv.pageviews, 0) as pageviews
      from buckets b
      left join pv on pv.t = b.t
      left join cc on cc.t = b.t
      order by b.t
    ),
    raw_totals as (
      select
        count(distinct session_key)::int as unique_visitors,
        count(distinct session_key) filter (where signed_in)::int as signed_in_visitors,
        count(distinct session_key) filter (where not signed_in)::int as guest_visitors
      from raw
    ),
    rolled_visitors as (
      select
        coalesce(sum(unique_visitors), 0)::int as unique_visitors,
        coalesce(sum(signed_in_visitors), 0)::int as signed_in_visitors,
        coalesce(sum(guest_visitors), 0)::int as guest_visitors
      from public.traffic_visitors_daily
      where day >= (v_from at time zone 'utc')::date
        and day <= (v_to at time zone 'utc')::date
    ),
    pv_totals as (
      select
        coalesce(sum(n), 0)::int as pageviews,
        coalesce(sum(n) filter (where signed_in), 0)::int as signed_in_pageviews,
        coalesce(sum(n) filter (where not signed_in), 0)::int as guest_pageviews
      from all_pv
    ),
    top_pages as (
      select
        public.traffic_page_bucket(path) as path,
        sum(n)::int as pageviews,
        count(distinct path)::int as unique_pages
      from all_pv
      group by 1
      order by pageviews desc, path asc
    ),
    live as (
      select
        count(*)::int as active_now
      from public.traffic_presence
      where last_seen_at > now() - v_window
    )
    select json_build_object(
      'range', v_range,
      'bucket', v_bucket,
      'from', v_from,
      'to', v_to,
      'active_now', (select active_now from live),
      'unique_visitors', (select unique_visitors from raw_totals) + (select unique_visitors from rolled_visitors),
      'pageviews', (select pageviews from pv_totals),
      'signed_in_visitors', (select signed_in_visitors from raw_totals) + (select signed_in_visitors from rolled_visitors),
      'guest_visitors', (select guest_visitors from raw_totals) + (select guest_visitors from rolled_visitors),
      'signed_in_pageviews', (select signed_in_pageviews from pv_totals),
      'guest_pageviews', (select guest_pageviews from pv_totals),
      'series', coalesce(
        (
          select json_agg(
            json_build_object('t', s.t, 'concurrent', s.concurrent, 'pageviews', s.pageviews)
            order by s.t
          )
          from series s
        ),
        '[]'::json
      ),
      'top_pages', coalesce(
        (
          select json_agg(
            json_build_object('path', tp.path, 'pageviews', tp.pageviews, 'unique_pages', tp.unique_pages)
            order by tp.pageviews desc, tp.path asc
          )
          from top_pages tp
        ),
        '[]'::json
      )
    )
  );
end;
$$;

revoke all on function public.get_traffic_report(text) from public;
grant execute on function public.get_traffic_report(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Home stats cache
-- ---------------------------------------------------------------------------
create table if not exists public.public_community_stats_cache (
  id smallint primary key default 1 check (id = 1),
  payload json not null,
  refreshed_at timestamptz not null default now()
);

comment on table public.public_community_stats_cache is
  'One row: the last get_public_community_stats result. Refreshed every minute by pg_cron (tf-community-stats).';

alter table public.public_community_stats_cache enable row level security;
revoke all on table public.public_community_stats_cache from public, anon, authenticated;
grant all on table public.public_community_stats_cache to postgres, service_role;

-- Tasks a visitor could claim right now (Forge #536), the same rules as
-- claim_task (supabase_task_staff_only.sql) and the board: public board (not
-- staging), not archived, not Staff Only, ToDo, not an epic, no open
-- sub-tasks, no active or pending claim, and not waiting on an unfinished
-- "Blocked by" task (unless staff set the dependency override). Internal:
-- only read through the cached stats payload. null if a column is missing.
create or replace function public.count_claimable_public_tasks()
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  select count(*)::integer into v_count
  from public.tasks t
  where coalesce(t.board_scope, 'public') = 'public'
    and t.archived_at is null
    and not coalesce(t.staff_only, false)
    and t.status = 'ToDo'
    and t.parent_task_id is not null
    and not exists (
      select 1 from public.tasks c
      where c.parent_task_id = t.id
        and c.archived_at is null
    )
    and not exists (
      select 1 from public.task_claims k
      where k.task_id = t.id
        and k.status in ('Active', 'PendingReview')
    )
    and (
      coalesce(t.dependency_override, false)
      or not exists (
        select 1
        from public.task_dependencies d
        join public.tasks b on b.id = d.blocks_on_task_id
        where d.task_id = t.id
          and b.status is distinct from 'Completed'
      )
    );
  return coalesce(v_count, 0);
exception
  when undefined_table or undefined_column then
    return null;
end;
$$;

revoke all on function public.count_claimable_public_tasks() from public, anon, authenticated;
grant execute on function public.count_claimable_public_tasks() to service_role;

-- The counting itself (same rules as supabase_community_stats.sql). Internal.
create or replace function public.compute_public_community_stats()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_members integer := 0;
  v_ideas integer := 0;
  v_supporters integer := 0;
  v_tasks integer := 0;
  v_open integer := null;
begin
  begin
    select count(*)::integer into v_members from public.profiles;
  exception
    when undefined_table then v_members := 0;
  end;

  begin
    select count(*)::integer into v_ideas
    from public.ideas
    where coalesce(status, 'Proposed') is distinct from 'Draft';
  exception
    when undefined_column then
      begin
        select count(*)::integer into v_ideas from public.ideas;
      exception
        when undefined_table then v_ideas := 0;
      end;
    when undefined_table then v_ideas := 0;
  end;

  begin
    select count(*)::integer into v_supporters
    from (
      select distinct coalesce(
        nullif(user_id::text, ''),
        nullif(trim(stripe_customer_id), ''),
        'row:' || id::text
      ) as k
      from public.donations
      where coalesce(fund_type, 'studio') in ('studio', 'runway')
        and coalesce(status, 'completed') in ('completed', 'paid', 'succeeded')
        and coalesce(amount_cents, amount * 100, 0) > 0
    ) s;
  exception
    when undefined_column then
      begin
        select count(distinct coalesce(user_id::text, 'row:' || id::text))::integer
        into v_supporters
        from public.donations
        where coalesce(status, 'completed') in ('completed', 'paid', 'succeeded');
      exception
        when others then v_supporters := 0;
      end;
    when undefined_table then v_supporters := 0;
  end;

  begin
    select count(*)::integer into v_tasks
    from public.tasks
    where status = 'Completed';
  exception
    when others then
      begin
        select count(*)::integer into v_tasks
        from public.task_claims
        where status = 'Completed';
      exception
        when others then v_tasks := 0;
      end;
  end;

  begin
    v_open := public.count_claimable_public_tasks();
  exception
    when others then v_open := null;
  end;

  return json_build_object(
    'members', coalesce(v_members, 0),
    'ideas_submitted', coalesce(v_ideas, 0),
    'supporters', coalesce(v_supporters, 0),
    'tasks_completed', coalesce(v_tasks, 0),
    'open_tasks', v_open
  );
end;
$$;

revoke all on function public.compute_public_community_stats() from public, anon, authenticated;
grant execute on function public.compute_public_community_stats() to service_role;

create or replace function public.refresh_public_community_stats()
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payload json;
begin
  v_payload := public.compute_public_community_stats();
  insert into public.public_community_stats_cache (id, payload, refreshed_at)
  values (1, v_payload, now())
  on conflict (id) do update
    set payload = excluded.payload, refreshed_at = excluded.refreshed_at;
  return v_payload;
end;
$$;

revoke all on function public.refresh_public_community_stats() from public, anon, authenticated;
grant execute on function public.refresh_public_community_stats() to service_role;

-- Public entry point (same name and shape as before). Now volatile, because
-- a stale cache is refreshed in place by one caller.
drop function if exists public.get_public_community_stats();
create function public.get_public_community_stats()
returns json
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_payload json;
  v_at timestamptz;
begin
  select payload, refreshed_at into v_payload, v_at
  from public.public_community_stats_cache
  where id = 1;

  if v_payload is not null and v_at > now() - interval '2 minutes' then
    return v_payload;
  end if;

  -- Cache missing or stale (cron not running): one caller refreshes, the
  -- rest get the stale copy (or compute without writing if there is none).
  if pg_try_advisory_xact_lock(hashtext('tf_community_stats')) then
    return public.refresh_public_community_stats();
  end if;
  return coalesce(v_payload, public.compute_public_community_stats());
end;
$$;

grant execute on function public.get_public_community_stats() to anon, authenticated, service_role;

comment on function public.get_public_community_stats() is
  'Home Community Pulse: members, submitted ideas, unique supporters, completed tasks, claimable open tasks. Cached up to 60 s (tf-community-stats).';

select cron.schedule(
  'tf-community-stats',
  '* * * * *',
  'select public.refresh_public_community_stats()'
);

select public.refresh_public_community_stats() as community_stats_now;

-- ---------------------------------------------------------------------------
-- 6. Staff switch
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
    'updated_at', v.updated_at
  );
end;
$$;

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
  insert into public.site_load_settings (id, spike_mode, updated_at, updated_by)
  values (1, coalesce(p_on, false), now(), auth.uid())
  on conflict (id) do update
    set spike_mode = excluded.spike_mode,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by;
  return public.get_site_load_settings();
end;
$$;

revoke all on function public.get_site_load_settings() from public, anon;
revoke all on function public.set_site_spike_mode(boolean) from public, anon;
grant execute on function public.get_site_load_settings() to authenticated, service_role;
grant execute on function public.set_site_spike_mode(boolean) to authenticated, service_role;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Verify
-- ---------------------------------------------------------------------------
-- select * from public.site_load_settings;
-- select jobname, schedule, active from cron.job where jobname in ('tf-traffic-rollup', 'tf-community-stats');
-- select public.get_public_community_stats();
-- select refreshed_at from public.public_community_stats_cache;
-- select public.count_claimable_public_tasks();                                  -- Home > Happening now
-- select payload->>'open_tasks' from public.public_community_stats_cache;        -- same number
-- select has_function_privilege('anon', 'public.count_claimable_public_tasks()', 'execute');     -- false
-- -- anon must not be able to flip the switch or run the internals:
-- select has_function_privilege('anon', 'public.set_site_spike_mode(boolean)', 'execute');        -- false
-- select has_function_privilege('anon', 'public.rollup_traffic_pageviews(integer)', 'execute');  -- false
-- select has_function_privilege('anon', 'public.refresh_public_community_stats()', 'execute');   -- false
