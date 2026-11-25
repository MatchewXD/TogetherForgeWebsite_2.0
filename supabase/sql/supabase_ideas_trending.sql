-- =============================================================================
-- Ideas: Trending sort (Forge #245)
--
-- Adds ideas.trending_score, a time-decayed like score the Ideas page sorts on
-- ("Trending"), so new ideas can rise above years-old all-time favorites.
--
--   score = sum over the idea's likes of 0.5 ^ (age_in_hours / 72)
--
-- Half-life 3 days (a like from today counts 1, three days ago 0.5, a week ago
-- about 0.2). Likes older than 30 days are ignored. Tune the two constants at
-- the top of refresh_idea_trending_scores() (and mirror them in
-- src/utils/ideaListing.js).
--
-- The score is recomputed hourly by pg_cron (job 'tf-idea-trending'), never
-- per request, so the listing stays a cheap ORDER BY on one table. Hourly
-- refresh and rounding keep it coarse: it does not expose live vote counts or
-- voter ids (see supabase_votes_likes_lockdown.sql, Forge #223).
-- Browsers cannot write the column (guard trigger) or call the refresh.
--
-- Run AFTER supabase_votes_likes_lockdown.sql. Run on staging first, then
-- production. Deploy the site code first or after: the client falls back to
-- Newest while the column is missing. Safe to re-run.
--
-- Run now:  select public.refresh_idea_trending_scores();
-- Stop:     select cron.unschedule('tf-idea-trending');
-- =============================================================================

create extension if not exists pg_cron;

-- ---------------------------------------------------------------------------
-- Column + sort index
-- ---------------------------------------------------------------------------
alter table public.ideas
  add column if not exists trending_score real not null default 0;

create index if not exists idx_ideas_trending_score
  on public.ideas (trending_score desc, created_at desc);

-- ---------------------------------------------------------------------------
-- Guard: only the refresh function may change trending_score. Idea owners
-- have UPDATE on their own rows, so without this they could boost themselves.
-- ---------------------------------------------------------------------------
create or replace function public.guard_idea_trending_score()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_setting('app.idea_trending_refresh', true) = '1' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.trending_score := 0;
  else
    new.trending_score := old.trending_score;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_idea_trending_score()
  from public, anon, authenticated;

drop trigger if exists trg_ideas_trending_guard on public.ideas;
create trigger trg_ideas_trending_guard
  before insert or update on public.ideas
  for each row
  execute function public.guard_idea_trending_score();

-- ---------------------------------------------------------------------------
-- Refresh (internal: service_role / pg_cron only). Returns rows changed.
-- ---------------------------------------------------------------------------
create or replace function public.refresh_idea_trending_scores()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Tuning: a like loses half its weight every c_half_life_hours.
  c_half_life_hours constant double precision := 72;
  -- Tuning: likes older than this are ignored.
  c_max_age constant interval := interval '30 days';
  v_now timestamptz := now();
  v_changed integer;
begin
  -- Let this update through the guard trigger, and tell
  -- enforce_idea_submit_rules it is vote-derived maintenance (not an owner
  -- edit), like refresh_idea_vote_count() does.
  perform set_config('app.idea_trending_refresh', '1', true);
  perform set_config('app.idea_vote_count_update', '1', true);

  with scores as (
    select
      v.idea_id,
      round(
        sum(
          power(
            0.5::double precision,
            greatest(0, extract(epoch from (v_now - v.created_at)))
              / 3600.0 / c_half_life_hours
          )
        )::numeric,
        2
      )::real as score
    from public.votes v
    where v.idea_id is not null
      and v.created_at > v_now - c_max_age
    group by v.idea_id
  ),
  target as (
    select i.id, coalesce(s.score, 0)::real as score
    from public.ideas i
    left join scores s on s.idea_id = i.id
  )
  update public.ideas i
  set trending_score = t.score
  from target t
  where i.id = t.id
    and i.trending_score is distinct from t.score;

  get diagnostics v_changed = row_count;

  perform set_config('app.idea_trending_refresh', '', true);
  perform set_config('app.idea_vote_count_update', '', true);

  return v_changed;
end;
$$;

revoke all on function public.refresh_idea_trending_scores()
  from public, anon, authenticated;
grant execute on function public.refresh_idea_trending_scores()
  to service_role;

-- ---------------------------------------------------------------------------
-- Schedule hourly (cron.schedule replaces a job with the same name) and fill
-- the scores once now.
-- ---------------------------------------------------------------------------
select cron.schedule(
  'tf-idea-trending',
  '7 * * * *',
  'select public.refresh_idea_trending_scores()'
);

select public.refresh_idea_trending_scores() as ideas_rescored;

-- ---------------------------------------------------------------------------
-- Verify
-- ---------------------------------------------------------------------------
-- select jobname, schedule, active from cron.job where jobname = 'tf-idea-trending';
-- select id, title, votes, trending_score, created_at
--   from public.ideas order by trending_score desc, created_at desc limit 10;
-- -- anon / authenticated must NOT be able to run the refresh:
-- select has_function_privilege('anon', 'public.refresh_idea_trending_scores()', 'execute');          -- false
-- select has_function_privilege('authenticated', 'public.refresh_idea_trending_scores()', 'execute'); -- false
