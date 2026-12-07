-- =============================================================================
-- Recent donations: never send an anonymous gift's amount to the browser
-- (Forge #546). Safe to re-run. Run on staging first, then production.
--
-- Run after supabase_kofi_runway.sql and supabase_fund_contributors_live_profiles.sql
-- (this replaces the get_public_recent_donations they define).
--
-- 1. get_public_recent_donations(limit_n, p_fund_type)
--    Same rows and columns as before, but amount_cents is NULL when:
--      - the gift is anonymous (Stripe is_anonymous, or Ko-fi not is_public), or
--      - it is a named Stripe gift made before 2026-08-18 06:13:19 UTC, when the
--        checkout still said "Amount stays private" (the "name and amount"
--        wording arrived in commit 00f63aa). Keep this timestamp in sync with
--        NAMED_AMOUNT_WORDING_SINCE in src/constants/donationAmounts.js.
--    The previous versions returned amount_cents for every row, anonymous
--    ones included.
--
-- 2. get_public_monthly_support(p_fund_type, p_months)
--    Monthly totals (all gifts, named and anonymous) for the Transparency
--    "Money in" chart, which used to add up the per-gift amounts from (1).
--    Aggregates only; the all-time total is already public.
--
-- How many named Stripe gifts were made before the wording existed
-- (their amounts stay hidden), for the hand-back report:
--
--   select coalesce(fund_type, 'studio') as fund, count(*)
--   from public.donations
--   where coalesce(is_anonymous, true) = false
--     and created_at < timestamptz '2026-08-18 06:13:19+00'
--     and coalesce(status, 'completed') in ('completed', 'paid', 'succeeded')
--   group by 1;
-- =============================================================================

create or replace function public.get_public_recent_donations(
  limit_n integer default 12,
  p_fund_type text default 'studio'
)
returns json
language sql
stable
security definer
set search_path = public
as $$
  with lim as (
    select least(greatest(coalesce(limit_n, 12), 1), 20) as n
  ),
  fund as (
    select coalesce(nullif(trim(p_fund_type), ''), 'studio') as kind
  ),
  stripe_rows as (
    select
      case
        when coalesce(d.is_anonymous, true) = false
         and d.created_at >= timestamptz '2026-08-18 06:13:19+00'
          then coalesce(d.amount_cents, d.amount * 100, 0)::integer
        else null
      end as amount_cents,
      d.created_at,
      (coalesce(d.interval, 'once') = 'month') as is_recurring,
      coalesce(d.is_anonymous, true) as is_anonymous,
      case
        when coalesce(d.is_anonymous, true) = false then p.username
        else null
      end as username,
      case
        when coalesce(d.is_anonymous, true) = false then p.avatar_url
        else null
      end as avatar_url,
      case
        when coalesce(d.is_anonymous, true) = false then
          coalesce(
            nullif(trim(p.username), ''),
            nullif(trim(d.display_name), ''),
            null
          )
        else null
      end as display_name,
      case
        when coalesce(d.is_anonymous, true) = false then p.pinned_badge_key
        else null
      end as pinned_badge_key
    from public.donations d
    left join public.profiles p on p.id = d.user_id
    where coalesce(d.fund_type, 'studio') = (select kind from fund)
      and coalesce(d.status, 'completed') in ('completed', 'paid', 'succeeded')
      and coalesce(d.amount_cents, d.amount * 100, 0) > 0
  ),
  kofi_rows as (
    select
      case when k.is_public then k.amount_cents else null end as amount_cents,
      coalesce(k.paid_at, k.created_at) as created_at,
      k.is_subscription_payment as is_recurring,
      (not k.is_public) as is_anonymous,
      case
        when k.is_public then coalesce(
          nullif(trim(p.username), ''),
          nullif(trim(k.from_name), '')
        )
        else null
      end as username,
      case when k.is_public then p.avatar_url else null end as avatar_url,
      case
        when k.is_public then coalesce(
          nullif(trim(p.username), ''),
          nullif(trim(k.from_name), '')
        )
        else null
      end as display_name,
      case when k.is_public then p.pinned_badge_key else null end as pinned_badge_key
    from public.kofi_runway_payments k
    left join public.profiles p
      on k.is_public
     and p.username is not null
     and lower(p.username) = lower(trim(k.from_name))
    where (select kind from fund) = 'runway'
      and lower(coalesce(k.currency, 'usd')) = 'usd'
      and k.amount_cents > 0
  ),
  combined as (
    select * from stripe_rows
    union all
    select * from kofi_rows
  )
  select coalesce(
    (
      select json_agg(row_to_json(t))
      from (
        select *
        from combined
        order by created_at desc nulls last
        limit (select n from lim)
      ) t
    ),
    '[]'::json
  );
$$;

grant execute on function public.get_public_recent_donations(integer, text)
  to anon, authenticated;

comment on function public.get_public_recent_donations(integer, text) is
  'Last N public support payments for studio or runway. amount_cents is null for anonymous gifts and for named Stripe gifts made before the "name and amount" checkout wording (2026-08-18 06:13:19 UTC).';

-- ---------------------------------------------------------------------------
-- Monthly totals for the Transparency chart (aggregates only)
-- ---------------------------------------------------------------------------
create or replace function public.get_public_monthly_support(
  p_fund_type text default 'studio',
  p_months integer default 6
)
returns json
language sql
stable
security definer
set search_path = public
as $$
  with fund as (
    select coalesce(nullif(trim(p_fund_type), ''), 'studio') as kind
  ),
  win as (
    -- Clamped so callers cannot widen the scan past a year.
    select date_trunc(
      'month',
      (now() at time zone 'utc')
        - make_interval(months => least(greatest(coalesce(p_months, 6), 1), 12) - 1)
    ) as since
  ),
  gifts as (
    select
      (d.created_at at time zone 'utc') as at_utc,
      coalesce(d.amount_cents, d.amount * 100, 0)::bigint as cents
    from public.donations d
    where coalesce(d.fund_type, 'studio') = (select kind from fund)
      and coalesce(d.status, 'completed') in ('completed', 'paid', 'succeeded')
      and coalesce(d.amount_cents, d.amount * 100, 0) > 0
      and (d.created_at at time zone 'utc') >= (select since from win)
    union all
    select
      (coalesce(k.paid_at, k.created_at) at time zone 'utc') as at_utc,
      k.amount_cents::bigint as cents
    from public.kofi_runway_payments k
    where (select kind from fund) = 'runway'
      and lower(coalesce(k.currency, 'usd')) = 'usd'
      and k.amount_cents > 0
      and (coalesce(k.paid_at, k.created_at) at time zone 'utc') >= (select since from win)
  )
  select coalesce(
    (
      select json_agg(json_build_object('month', m.month, 'amount_cents', m.cents) order by m.month)
      from (
        select to_char(date_trunc('month', at_utc), 'YYYY-MM') as month,
               sum(cents) as cents
        from gifts
        group by 1
      ) m
    ),
    '[]'::json
  );
$$;

grant execute on function public.get_public_monthly_support(text, integer)
  to anon, authenticated;

comment on function public.get_public_monthly_support(text, integer) is
  'Monthly support totals (named and anonymous) for the last N months (1-12), oldest first. Aggregates only, for the Transparency chart.';
