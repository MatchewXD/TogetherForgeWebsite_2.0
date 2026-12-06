-- Public count of unique studio supporters (Transparency page, Forge #466).
-- Run after supabase_kofi_runway_stack.sql. Safe to re-run. Run on staging first.
--
-- get_public_support_summary() counts payments, not people. This returns how many
-- distinct people have backed the studio: one per signed-in account, one per Stripe
-- customer for guests, and one per payment when neither is known. Aggregate only:
-- no names, emails or Stripe ids leave the database.

create or replace function public.get_public_studio_supporter_count()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(distinct coalesce(
    'u:' || d.user_id::text,
    'c:' || nullif(trim(d.stripe_customer_id), ''),
    'r:' || d.id::text
  ))::integer
  from public.donations d
  where coalesce(d.status, 'completed') in ('completed', 'paid', 'succeeded')
    and coalesce(d.fund_type, 'studio') = 'studio'
    and coalesce(d.amount_cents, d.amount * 100, 0) > 0;
$$;

revoke all on function public.get_public_studio_supporter_count() from public;
grant execute on function public.get_public_studio_supporter_count() to anon, authenticated;

comment on function public.get_public_studio_supporter_count() is
  'Unique studio supporters (accounts, Stripe customers, else payments). Aggregate only.';
