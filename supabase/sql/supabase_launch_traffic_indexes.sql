-- ============================================================================
-- Launch traffic indexes (Forge #185)
-- ============================================================================
-- Indexes for queries that every signed-in member runs on a timer. The
-- avatar / dashboard notices refresh every 30 seconds while a tab is visible
-- and on every page change (src/context/UserNoticesContext.jsx), and two of
-- its queries filter on columns with no index today:
--
--   1. list_my_activity(): activity_log where user_id = auth.uid()
--      and action = any(...) order by created_at desc. Called twice per
--      refresh (claim splits + auto-release notices) and on board open.
--      activity_log only had (created_at) and (project_id, created_at), so
--      each call walks the newest rows of the whole log. The log grows with
--      every claim, review and publish, so this gets slower with launch volume.
--   2. open_question_replies where user_id = ? and hidden_at is not null
--      order by hidden_at desc (hidden-reply notices). Only question_id and
--      parent_id were indexed.
--
-- Plain CREATE INDEX (not CONCURRENTLY) so it runs in the SQL Editor; it
-- briefly blocks writes to each table while the index builds, which takes
-- well under a second at current sizes. Apply outside a traffic spike.
--
-- Safe to re-run. Run on STAGING first, then production.
-- No data or behaviour changes.
-- ============================================================================

create index if not exists idx_activity_log_user_created
  on public.activity_log (user_id, created_at desc)
  where user_id is not null;

do $do$
begin
  if to_regclass('public.open_question_replies') is null then
    raise notice 'open_question_replies not found: skipping its index';
    return;
  end if;
  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'open_question_replies'
      and column_name = 'hidden_at'
  ) then
    execute 'create index if not exists idx_open_question_replies_user
      on public.open_question_replies (user_id)';
  else
    execute 'create index if not exists idx_open_question_replies_user_hidden
      on public.open_question_replies (user_id, hidden_at desc)
      where hidden_at is not null';
  end if;
end;
$do$;

-- Verify (both should list the new index names):
--   select indexname from pg_indexes
--   where schemaname = 'public'
--     and indexname in (
--       'idx_activity_log_user_created',
--       'idx_open_question_replies_user_hidden',
--       'idx_open_question_replies_user'
--     );
--
-- Check it is used (signed-in context not needed for the plan):
--   explain select id from public.activity_log
--   where user_id = '00000000-0000-0000-0000-000000000000'
--     and action = any (array['claim_auto_released'])
--   order by created_at desc limit 20;
