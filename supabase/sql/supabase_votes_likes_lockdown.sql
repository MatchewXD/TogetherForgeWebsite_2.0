-- =============================================================================
-- Votes and likes lockdown (Forge #223, from #168 finding 14 / #179)
--
-- Purpose: nobody can list who voted for or liked what. Before this script,
-- several vote / like tables were readable by anyone with the anon key
-- (`using (true)` policies plus SELECT grants to anon), so a script could
-- list every voter id per idea / post and count exact live totals that the
-- site deliberately delays and buckets (ideas.votes_public,
-- community_showcase_posts.likes_public).
--
-- After this script, for every table below:
--   - anon cannot SELECT it at all;
--   - signed-in members can SELECT only their own rows (user_id = auth.uid()),
--     which is all the site needs for "you voted" / "you liked" state;
--   - staff (is_staff()) can SELECT every row;
--   - inserts / deletes stay own-row only (unchanged).
--
-- Tables:
--   votes                     idea votes (counts: ideas.votes_public)
--   community_showcase_likes  showcase likes (counts: community_showcase_posts.likes_public)
--   founders_thought_likes    Founders Thoughts likes (counts: founders_thoughts.likes)
--   comment_likes             idea comment likes (counts: get_comment_like_counts RPC)
--   open_question_supports    Open Question suggestion supports
--                             (counts: get_open_question_support_counts RPC)
--   poll_votes                already own-row + staff only for authenticated,
--                             no anon grant (supabase_polls.sql): unchanged.
--
-- Public counts come from the existing denormalized count columns (kept by
-- SECURITY DEFINER triggers, so they keep working under the new RLS) or from
-- the two aggregate-only RPCs below. Neither RPC returns user ids.
--
-- Older scripts (supabase_votes_rls.sql, supabase_community_showcase_likes.sql,
-- supabase_founders_thoughts.sql, supabase_ideas_guided.sql,
-- supabase_ideas_table_grants.sql, supabase_open_questions.sql) recreate the
-- public read policies / grants, so run this AFTER every other script,
-- including supabase_security_audit_fixes.sql. Re-run it if you re-run any of
-- those older scripts.
--
-- Deploy the site code from the same change first (comment likes and Open
-- Question supports now read counts through the RPCs, Founders Thoughts likes
-- from the count column). Then run on STAGING first, check, then production.
-- Idempotent / safe to re-run.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Own-row SELECT policies on every vote / like table
--    Drops every existing SELECT policy (whatever its name) so no leftover
--    `using (true)` policy can keep the table public, then adds one policy.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  pol record;
begin
  foreach t in array array[
    'votes',
    'community_showcase_likes',
    'founders_thought_likes',
    'comment_likes',
    'open_question_supports'
  ]
  loop
    if to_regclass('public.' || t) is null then
      raise notice 'votes/likes lockdown: public.% does not exist, skipped', t;
      continue;
    end if;

    execute format('alter table public.%I enable row level security', t);

    for pol in
      select policyname
      from pg_policies
      where schemaname = 'public'
        and tablename = t
        and cmd = 'SELECT'
    loop
      execute format('drop policy if exists %I on public.%I', pol.policyname, t);
    end loop;

    execute format(
      'create policy %I on public.%I for select to authenticated '
      || 'using (user_id = auth.uid() or public.is_staff())',
      'Members read own rows; staff read all',
      t
    );

    execute format('revoke select on table public.%I from anon', t);
    execute format('grant select on table public.%I to authenticated, service_role', t);
  end loop;
end $$;

-- comment_likes had one FOR ALL policy ("Users manage own comment likes").
-- Its USING clause is own-row only, but replace it with explicit
-- insert / delete policies so all SELECT access goes through the policy above.
do $$
begin
  if to_regclass('public.comment_likes') is null then
    return;
  end if;

  drop policy if exists "Users manage own comment likes" on public.comment_likes;

  drop policy if exists "Members like comments as themselves" on public.comment_likes;
  create policy "Members like comments as themselves"
    on public.comment_likes for insert
    to authenticated
    with check (user_id = auth.uid());

  drop policy if exists "Members remove own comment likes" on public.comment_likes;
  create policy "Members remove own comment likes"
    on public.comment_likes for delete
    to authenticated
    using (user_id = auth.uid());

  revoke insert, update, delete on table public.comment_likes from anon;
  grant insert, delete on table public.comment_likes to authenticated, service_role;
end $$;

-- votes: the insert policy from supabase_schema.sql / supabase_votes_rls.sql
-- has no role, so make sure anon holds no write grant either (writes go
-- through idea_cast_vote / toggle_idea_vote anyway).
do $$
begin
  if to_regclass('public.votes') is not null then
    revoke insert, update, delete on table public.votes from anon;
  end if;
  if to_regclass('public.founders_thought_likes') is not null then
    revoke insert, update, delete on table public.founders_thought_likes from anon;
  end if;
  if to_regclass('public.community_showcase_likes') is not null then
    revoke insert, update, delete on table public.community_showcase_likes from anon;
  end if;
  if to_regclass('public.open_question_supports') is not null then
    revoke insert, update, delete on table public.open_question_supports from anon;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Aggregate-only count RPCs (callable by anyone; return counts, never ids)
--    Input is capped at 500 ids per call so one request cannot scan the
--    whole table. Comment likes and supports have no delayed public column
--    today, so these return the current count (as the site showed before).
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.comment_likes') is null then
    raise notice 'get_comment_like_counts skipped: public.comment_likes does not exist';
    return;
  end if;

  execute $fn$
    create or replace function public.get_comment_like_counts(p_comment_ids bigint[])
    returns table (comment_id bigint, likes integer)
    language sql
    stable
    security definer
    set search_path = public
    as $body$
      select l.comment_id, count(*)::integer as likes
      from public.comment_likes l
      where l.comment_id = any (
        (coalesce(p_comment_ids, array[]::bigint[]))[1:500]
      )
      group by l.comment_id;
    $body$
  $fn$;

  revoke all on function public.get_comment_like_counts(bigint[]) from public;
  grant execute on function public.get_comment_like_counts(bigint[])
    to anon, authenticated, service_role;
end $$;

do $$
begin
  if to_regclass('public.open_question_supports') is null then
    raise notice 'get_open_question_support_counts skipped: public.open_question_supports does not exist';
    return;
  end if;

  execute $fn$
    create or replace function public.get_open_question_support_counts(p_reply_ids uuid[])
    returns table (reply_id uuid, supports integer)
    language sql
    stable
    security definer
    set search_path = public
    as $body$
      select s.reply_id, count(*)::integer as supports
      from public.open_question_supports s
      where s.reply_id = any (
        (coalesce(p_reply_ids, array[]::uuid[]))[1:500]
      )
      group by s.reply_id;
    $body$
  $fn$;

  revoke all on function public.get_open_question_support_counts(uuid[]) from public;
  grant execute on function public.get_open_question_support_counts(uuid[])
    to anon, authenticated, service_role;
end $$;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Verify (paste into the SQL Editor after running)
-- ---------------------------------------------------------------------------
-- -- 1. anon holds no SELECT on any vote / like table (all false):
-- select t, has_table_privilege('anon', 'public.' || t, 'select') as anon_can_select
-- from unnest(array['votes', 'community_showcase_likes', 'founders_thought_likes',
--                   'comment_likes', 'open_question_supports', 'poll_votes']) as t;
--
-- -- 2. The only SELECT policy left on each table is own-row / staff:
-- select tablename, policyname, roles, qual
-- from pg_policies
-- where schemaname = 'public'
--   and tablename in ('votes', 'community_showcase_likes', 'founders_thought_likes',
--                     'comment_likes', 'open_question_supports', 'poll_votes')
--   and cmd in ('SELECT', 'ALL')
-- order by 1, 2;
--
-- -- 3. As anon, reading voter rows fails (permission denied) and counts still work:
-- begin;
-- set local role anon;
-- select set_config('request.jwt.claims', '{"role":"anon"}', true);
-- select count(*) from public.votes;                                  -- ERROR: permission denied
-- select * from public.get_comment_like_counts(array[1, 2, 3]::bigint[]);  -- counts only
-- rollback;
