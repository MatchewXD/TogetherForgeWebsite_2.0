-- =============================================================================
-- Contributions: one public list per profile + a stored total (Forge #495)
--
-- Run on STAGING first, then production. Safe to re-run (idempotent).
-- Prerequisites: supabase_contributions_memorial.sql (project_contributions
-- ledger), supabase_staff_credit.sql, supabase_community_showcase.sql,
-- supabase_donations_stripe.sql / supabase_public_profile_support.sql,
-- supabase_task_review_workflow.sql (task_claims.reviewed_at),
-- supabase_task_staff_only.sql (tasks.staff_only).
--
-- What counts as one contribution (keep in sync with
-- src/constants/contributions.js; a unit test checks the rules match):
--   * every public memorial credit for the person in project_contributions
--     (user_id = person, archived_at is null, not anonymous, not a donation
--     mirror row, and not a credit for an idea that is a draft). That ledger already holds completed tasks (task-claim:),
--     idea credits (idea:), approved Community Showcase posts (showcase:),
--     Official Media credits (official-media:), Staff Grant Credits
--     (staff-credit:) and manual staff credits (playtests, feedback,
--     moderation, ...). One row per source_key, so nothing counts twice.
--   * every non-anonymous completed donation (the same gifts the public
--     profile already counts in get_public_profile_support). Amounts are
--     never returned.
--   Donation mirror rows in project_contributions (category 'donations') are
--   skipped so a gift is never counted twice.
--
-- Draft ideas are private (Forge #535). supabase_launch_prep.sql lets only
-- the author and staff read an idea whose status is 'draft'. The functions
-- here are security definer and skip that policy, so they apply the same test
-- themselves, written exactly as the policy writes it:
--   lower(coalesce(status, '')) <> 'draft'
--   * no idea credit is recorded while the idea is a draft (the idea trigger,
--     the backfill, and a guard on the ledger for any other writer such as
--     ensure_project_contribution);
--   * publishing a draft records the credit and refreshes the total;
--   * a published idea set back to draft loses its credit (the ledger row is
--     removed, so the list, the total and /contributors/all drop it);
--   * contribution_items also skips any idea credit whose idea is a draft, so
--     a stray row can never show. Credits for deleted ideas still show as
--     "Idea (removed)".
--
-- Kinds (for the profile filter chips):
--   task, idea, showcase, media, feedback (community feedback / playtests),
--   credit (other memorial and staff credits), support.
--
-- Why triggers (not pg_cron): contributions are written rarely (a task
-- completes, an idea is posted, a gift lands) and each refresh recounts one
-- person's rows through indexed lookups. Triggers keep the number exact the
-- moment the credit appears, and a cron job would rescan every profile on a
-- schedule for no gain. Page views only read the stored number.
--
-- What this file does:
--   1. Records idea + approved Showcase credits in the ledger from the
--      database (triggers), instead of only when someone opens
--      /contributors/all, and backfills the missing rows once.
--   2. contribution_items(user): internal, the single definition of the list.
--   3. list_public_contributions(user, kind, limit, offset): public, paged.
--   4. profile_contribution_counts: public read-only table of totals, kept
--      current by triggers on project_contributions and donations.
--   5. Fills every total once.
-- =============================================================================

do $$
begin
  if to_regclass('public.project_contributions') is null then
    raise exception 'project_contributions missing: run supabase_contributions_memorial.sql first.';
  end if;
  if to_regclass('public.community_showcase_posts') is null then
    raise exception 'community_showcase_posts missing: run supabase_community_showcase.sql first.';
  end if;
  if to_regclass('public.donations') is null then
    raise exception 'donations missing: run supabase_donations_stripe.sql first.';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'ideas' and column_name = 'status'
  ) then
    raise exception 'ideas.status missing: run the ideas scripts first.';
  end if;
end $$;

create index if not exists idx_donations_user
  on public.donations (user_id)
  where user_id is not null;

-- ---------------------------------------------------------------------------
-- 1) Idea + Showcase credits recorded by the database
-- ---------------------------------------------------------------------------
-- Draft ideas never get a credit, whoever writes it (Forge #535). Returning
-- null skips the insert; ensure_project_contribution then records nothing.
create or replace function public.trg_skip_draft_idea_credit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.source_key ~ '^idea:[0-9]{1,18}$'
     and exists (
       select 1 from ideas i
       where i.id = substr(new.source_key, 6)::bigint
         and lower(coalesce(i.status, '')) = 'draft'
     ) then
    return null;
  end if;
  return new;
end;
$$;

revoke all on function public.trg_skip_draft_idea_credit() from public, anon, authenticated;

drop trigger if exists trg_skip_draft_idea_credit on public.project_contributions;
create trigger trg_skip_draft_idea_credit
  before insert on public.project_contributions
  for each row
  execute function public.trg_skip_draft_idea_credit();

-- Credit an idea when it is posted or published; take the credit away when a
-- published idea goes back to draft.
create or replace function public.trg_idea_memorial_credit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_username text;
  v_is_draft boolean := lower(coalesce(new.status, '')) = 'draft';
  v_was_draft boolean := false;
begin
  if tg_op = 'UPDATE' then
    v_was_draft := lower(coalesce(old.status, '')) = 'draft';
    if v_is_draft = v_was_draft then
      return new;
    end if;
  end if;
  begin
    if v_is_draft then
      -- Published -> draft: the idea is private again. Staff-archived rows
      -- stay as they are (already hidden).
      if tg_op = 'UPDATE' then
        delete from project_contributions
        where source_key = 'idea:' || new.id::text
          and archived_at is null;
      end if;
    elsif new.user_id is not null then
      select nullif(trim(username), '') into v_username
      from profiles where id = new.user_id;
      if found then
        insert into project_contributions (
          project_id, user_id, display_name, category, subcategory, role_label,
          source_key, project_title_snapshot, username_snapshot, is_anonymous,
          sort_order, created_at
        ) values (
          null, new.user_id, coalesce(v_username, 'Idea author'), 'community',
          'Feedback', 'Idea author', 'idea:' || new.id::text, 'Ideas', v_username,
          false, 0, coalesce(new.created_at, now())
        )
        on conflict (source_key) where source_key is not null do nothing;
      end if;
    end if;
    -- The ledger triggers refresh the total; this also covers a status change
    -- that left the ledger untouched (contribution_items reads the status).
    if tg_op = 'UPDATE' and new.user_id is not null
       and to_regprocedure('public.refresh_contribution_count(uuid)') is not null then
      perform public.refresh_contribution_count(new.user_id);
    end if;
  exception when others then
    raise warning 'idea memorial credit skipped: %', sqlerrm;
  end;
  return new;
end;
$$;

revoke all on function public.trg_idea_memorial_credit() from public, anon, authenticated;

drop trigger if exists trg_idea_memorial_credit on public.ideas;
create trigger trg_idea_memorial_credit
  after insert or update of status on public.ideas
  for each row
  execute function public.trg_idea_memorial_credit();

create or replace function public.trg_showcase_memorial_credit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_username text;
begin
  if new.status is distinct from 'approved' or new.creator_user_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'approved' then
    return new;
  end if;
  begin
    select nullif(trim(username), '') into v_username
    from profiles where id = new.creator_user_id;
    if not found then
      return new;
    end if;
    insert into project_contributions (
      project_id, user_id, display_name, category, subcategory, role_label,
      source_key, project_title_snapshot, username_snapshot, is_anonymous,
      sort_order, created_at
    ) values (
      null, new.creator_user_id,
      coalesce(nullif(trim(new.creator_display_name), ''), v_username, 'Showcase creator'),
      'marketing', 'Content Creation', 'Community Showcase',
      'showcase:' || new.id::text,
      'Community Showcase'
        || coalesce(' · ' || left(nullif(trim(new.project_tag), ''), 60), ''),
      v_username, false, 0, coalesce(new.published_at, now())
    )
    on conflict (source_key) where source_key is not null do nothing;
  exception when others then
    raise warning 'showcase memorial credit skipped: %', sqlerrm;
  end;
  return new;
end;
$$;

revoke all on function public.trg_showcase_memorial_credit() from public, anon, authenticated;

drop trigger if exists trg_showcase_memorial_credit on public.community_showcase_posts;
create trigger trg_showcase_memorial_credit
  after insert or update of status on public.community_showcase_posts
  for each row
  execute function public.trg_showcase_memorial_credit();

-- Remove idea credits for ideas that are drafts now (Forge #535).
delete from public.project_contributions pc
using public.ideas i
where pc.source_key ~ '^idea:[0-9]{1,18}$'
  and i.id = substr(pc.source_key, 6)::bigint
  and lower(coalesce(i.status, '')) = 'draft'
  and pc.archived_at is null;

-- One-time backfill of published ideas / approved posts the client never
-- recorded. Drafts are skipped.
insert into public.project_contributions (
  project_id, user_id, display_name, category, subcategory, role_label,
  source_key, project_title_snapshot, username_snapshot, is_anonymous,
  sort_order, created_at
)
select
  null, i.user_id, coalesce(nullif(trim(p.username), ''), 'Idea author'),
  'community', 'Feedback', 'Idea author', 'idea:' || i.id::text, 'Ideas',
  nullif(trim(p.username), ''), false, 0, coalesce(i.created_at, now())
from public.ideas i
join public.profiles p on p.id = i.user_id
where lower(coalesce(i.status, '')) <> 'draft'
  and not exists (
  select 1 from public.project_contributions pc
  where pc.source_key = 'idea:' || i.id::text
);

insert into public.project_contributions (
  project_id, user_id, display_name, category, subcategory, role_label,
  source_key, project_title_snapshot, username_snapshot, is_anonymous,
  sort_order, created_at
)
select
  null, s.creator_user_id,
  coalesce(nullif(trim(s.creator_display_name), ''), nullif(trim(p.username), ''), 'Showcase creator'),
  'marketing', 'Content Creation', 'Community Showcase', 'showcase:' || s.id::text,
  'Community Showcase' || coalesce(' · ' || left(nullif(trim(s.project_tag), ''), 60), ''),
  nullif(trim(p.username), ''), false, 0, coalesce(s.published_at, s.created_at, now())
from public.community_showcase_posts s
join public.profiles p on p.id = s.creator_user_id
where s.status = 'approved'
  and not exists (
    select 1 from public.project_contributions pc
    where pc.source_key = 'showcase:' || s.id::text
  );

-- ---------------------------------------------------------------------------
-- 2) The single definition of a person's contributions (internal)
-- ---------------------------------------------------------------------------
create or replace function public.contribution_items(p_user_id uuid)
returns table (
  kind text,
  item_key text,
  title text,
  project_title text,
  project_slug text,
  link_path text,
  occurred_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    x.kind,
    x.item_key,
    x.title,
    x.project_title,
    x.project_slug,
    x.link_path,
    x.occurred_at
  from (
    select
      case
        when pc.source_key like 'task-claim:%' then 'task'
        when pc.source_key like 'idea:%' then 'idea'
        when pc.source_key like 'showcase:%' then 'showcase'
        when pc.source_key like 'official-media:%' then 'media'
        when pc.category = 'community'
             and lower(trim(coalesce(pc.subcategory, ''))) in ('feedback', 'playtesting', 'playtest')
          then 'feedback'
        else 'credit'
      end as kind,
      coalesce(pc.source_key, 'credit:' || pc.id::text) as item_key,
      case
        when pc.source_key like 'task-claim:%' then
          case
            when t.id is null then 'Task'
            when coalesce(t.staff_only, false) then 'Staff task'
            else coalesce(nullif(trim(t.title), ''), 'Task')
          end
        when pc.source_key like 'idea:%' then
          coalesce(nullif(trim(i.title), ''), 'Idea (removed)')
        when pc.source_key like 'showcase:%' then
          coalesce(nullif(trim(s.title), ''), 'Community Showcase post')
        when pc.source_key like 'official-media:%' then
          coalesce(nullif(trim(pc.project_title_snapshot), ''), nullif(trim(pc.role_label), ''), 'Official Media')
        else
          coalesce(nullif(trim(pc.role_label), ''), nullif(trim(pc.subcategory), ''), initcap(pc.category))
      end as title,
      case
        when pc.source_key like 'idea:%' then 'Ideas'
        when pc.source_key like 'showcase:%' then 'Community Showcase'
        when pc.source_key like 'official-media:%' then 'Official Media'
        else coalesce(nullif(trim(pr.title), ''), nullif(trim(pc.project_title_snapshot), ''), 'Together Forge')
      end as project_title,
      case
        when pc.source_key like 'idea:%'
          or pc.source_key like 'showcase:%'
          or pc.source_key like 'official-media:%' then null
        else pr.slug
      end as project_slug,
      case
        when pc.source_key like 'idea:%' then
          case when i.id is not null then '/ideas/' || i.id::text end
        when pc.source_key like 'showcase:%' then '/showcase'
        when pc.source_key like 'official-media:%' then '/media'
        when pr.slug is not null then '/projects/' || pr.slug
        else null
      end as link_path,
      case
        when pc.source_key like 'task-claim:%' then
          coalesce(c.reviewed_at, t.completed_at, pc.created_at)
        when pc.source_key like 'idea:%' then coalesce(i.created_at, pc.created_at)
        when pc.source_key like 'showcase:%' then coalesce(s.published_at, pc.created_at)
        else pc.created_at
      end as occurred_at
    from project_contributions pc
    left join projects pr on pr.id = pc.project_id
    -- Keys are cast (guarded by a pattern) so the joins use primary keys.
    left join task_claims c
      on c.id = case
        when pc.source_key ~* '^task-claim:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then substr(pc.source_key, 12)::uuid
      end
    left join tasks t on t.id = c.task_id
    left join ideas i
      on i.id = case
        when pc.source_key ~ '^idea:[0-9]{1,18}$'
          then substr(pc.source_key, 6)::bigint
      end
    left join community_showcase_posts s
      on s.id = case
        when pc.source_key ~* '^showcase:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then substr(pc.source_key, 10)::uuid
      end
     and s.status = 'approved'
    where pc.user_id = p_user_id
      and pc.archived_at is null
      and coalesce(pc.is_anonymous, false) = false
      and pc.category <> 'donations'
      -- Draft ideas are private (same test as the ideas read policy). A
      -- deleted idea has no row here and still shows as "Idea (removed)".
      and lower(coalesce(i.status, '')) <> 'draft'

    union all

    select
      'support' as kind,
      'donation:' || d.id::text as item_key,
      'Support gift' as title,
      coalesce(nullif(trim(pr.title), ''), nullif(trim(pr.slug), ''), 'Together Forge') as project_title,
      pr.slug as project_slug,
      case when pr.slug is not null then '/projects/' || pr.slug else '/donate' end as link_path,
      d.created_at as occurred_at
    from donations d
    left join projects pr on pr.id = d.project_id
    where d.user_id = p_user_id
      and coalesce(d.is_anonymous, true) = false
      and coalesce(d.status, 'completed') in ('completed', 'paid', 'succeeded')
      and coalesce(d.amount_cents, d.amount * 100, 0) > 0
  ) x
$$;

revoke all on function public.contribution_items(uuid) from public, anon, authenticated;
grant execute on function public.contribution_items(uuid) to service_role;

comment on function public.contribution_items(uuid) is
  'Internal: every public contribution for a person. The list RPC and the stored count both read this, so they never disagree.';

-- ---------------------------------------------------------------------------
-- 3) Public, paged list for the profile Contributions section
-- ---------------------------------------------------------------------------
create or replace function public.list_public_contributions(
  p_user_id uuid,
  p_kind text default null,
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (
  kind text,
  item_key text,
  title text,
  project_title text,
  project_slug text,
  link_path text,
  occurred_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select ci.*
  from public.contribution_items(p_user_id) ci
  where p_user_id is not null
    and (nullif(trim(coalesce(p_kind, '')), '') is null or ci.kind = trim(p_kind))
  order by ci.occurred_at desc nulls last, ci.item_key desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset least(greatest(coalesce(p_offset, 0), 0), 10000)
$$;

revoke all on function public.list_public_contributions(uuid, text, integer, integer) from public;
grant execute on function public.list_public_contributions(uuid, text, integer, integer)
  to anon, authenticated, service_role;

comment on function public.list_public_contributions(uuid, text, integer, integer) is
  'Public: one page (max 50) of a person''s contributions, newest first. Never returns amounts or private notes.';

-- ---------------------------------------------------------------------------
-- 4) Stored totals
-- ---------------------------------------------------------------------------
create table if not exists public.profile_contribution_counts (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  total integer not null default 0 check (total >= 0),
  updated_at timestamptz not null default now()
);

comment on table public.profile_contribution_counts is
  'Public: number of contributions per person (same rules as contribution_items). Written only by triggers.';

alter table public.profile_contribution_counts enable row level security;

drop policy if exists "Public can read contribution counts" on public.profile_contribution_counts;
create policy "Public can read contribution counts"
  on public.profile_contribution_counts for select
  using (true);

revoke all on table public.profile_contribution_counts from public, anon, authenticated;
grant select on table public.profile_contribution_counts to anon, authenticated;
grant all on table public.profile_contribution_counts to service_role;

create or replace function public.refresh_contribution_count(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_user_id is null then
    return;
  end if;
  if not exists (select 1 from profiles where id = p_user_id) then
    return;
  end if;
  insert into profile_contribution_counts (user_id, total, updated_at)
  values (
    p_user_id,
    (select count(*)::int from public.contribution_items(p_user_id)),
    now()
  )
  on conflict (user_id) do update
    set total = excluded.total,
        updated_at = excluded.updated_at;
end;
$$;

revoke all on function public.refresh_contribution_count(uuid) from public, anon, authenticated;
grant execute on function public.refresh_contribution_count(uuid) to service_role;

-- Ledger changes (task completed, credit archived, idea credit, ...)
create or replace function public.trg_contribution_count_ledger()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    if tg_op in ('INSERT', 'UPDATE') then
      perform public.refresh_contribution_count(new.user_id);
    end if;
    if tg_op in ('UPDATE', 'DELETE')
       and (tg_op = 'DELETE' or old.user_id is distinct from new.user_id) then
      perform public.refresh_contribution_count(old.user_id);
    end if;
  exception when others then
    -- Never block the credit itself; the next change for this person fixes it.
    raise warning 'contribution count refresh skipped: %', sqlerrm;
  end;
  return null;
end;
$$;

revoke all on function public.trg_contribution_count_ledger() from public, anon, authenticated;

drop trigger if exists trg_contribution_count_ledger on public.project_contributions;
create trigger trg_contribution_count_ledger
  after insert or delete or update of user_id, archived_at, is_anonymous, category, subcategory, source_key
  on public.project_contributions
  for each row
  execute function public.trg_contribution_count_ledger();

-- Donations (gift completed, refunded, made anonymous, ...)
create or replace function public.trg_contribution_count_donations()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    if tg_op in ('INSERT', 'UPDATE') then
      perform public.refresh_contribution_count(new.user_id);
    end if;
    if tg_op in ('UPDATE', 'DELETE')
       and (tg_op = 'DELETE' or old.user_id is distinct from new.user_id) then
      perform public.refresh_contribution_count(old.user_id);
    end if;
  exception when others then
    raise warning 'contribution count refresh skipped: %', sqlerrm;
  end;
  return null;
end;
$$;

revoke all on function public.trg_contribution_count_donations() from public, anon, authenticated;

drop trigger if exists trg_contribution_count_donations on public.donations;
create trigger trg_contribution_count_donations
  after insert or delete or update of user_id, is_anonymous, status, amount_cents, amount
  on public.donations
  for each row
  execute function public.trg_contribution_count_donations();

-- ---------------------------------------------------------------------------
-- 5) Fill every total once (re-running recomputes them)
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select distinct u.user_id
    from (
      select pc.user_id from public.project_contributions pc where pc.user_id is not null
      union
      select d.user_id from public.donations d where d.user_id is not null
      union
      select cc.user_id from public.profile_contribution_counts cc
    ) u
  loop
    perform public.refresh_contribution_count(r.user_id);
  end loop;
end $$;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Verify (staging):
--   select * from public.profile_contribution_counts order by total desc limit 10;
--   select count(*) from public.list_public_contributions('<user uuid>', null, 50, 0);
--   -- total must equal the number of rows the list can page through:
--   select cc.total, (select count(*) from public.contribution_items(cc.user_id))
--   from public.profile_contribution_counts cc limit 20;
--   -- anon cannot call the internal function:
--   set role anon; select * from public.contribution_items('<user uuid>'); reset role;
--
-- Verify: no draft idea is credited, listed or counted (Forge #535).
-- Each query must return 0.
--   -- no ledger credit for a draft idea (archived rows are hidden anyway):
--   select count(*) from public.project_contributions pc
--   join public.ideas i on pc.source_key = 'idea:' || i.id::text
--   where lower(coalesce(i.status, '')) = 'draft' and pc.archived_at is null;
--   -- no draft in anyone's list (run as postgres / service role):
--   select count(*) from public.ideas i
--   cross join lateral public.contribution_items(i.user_id) ci
--   where lower(coalesce(i.status, '')) = 'draft'
--     and ci.item_key = 'idea:' || i.id::text;
--   -- every stored total matches the list:
--   select count(*) from public.profile_contribution_counts cc
--   where cc.total <> (select count(*) from public.contribution_items(cc.user_id));
--
-- Publish / unpublish check (staging, on a test idea you own, then undo):
--   update public.ideas set status = 'Draft' where id = <idea id>;
--     -- its idea: credit is gone and the author's total dropped by one
--   update public.ideas set status = 'Proposed' where id = <idea id>;
--     -- the credit is back and the total went up by one
-- ---------------------------------------------------------------------------
