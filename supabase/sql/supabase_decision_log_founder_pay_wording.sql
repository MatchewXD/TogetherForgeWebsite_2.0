-- =============================================================================
-- Decision Log: new founder-pay wording (Forge #370 follow-up, applied by #542)
--
-- supabase_decision_logs.sql only seeds an empty table, so projects seeded
-- before #370 still show the old "family-supporting wage" text on the
-- Transparency page. This updates that one row to the current seed text.
--
-- Guarded: it changes the row only while its body is still exactly the old
-- seed text, so a row staff already edited by hand is left alone. Safe to
-- re-run (a second run changes nothing). Run on STAGING first, then production.
--
-- Undo (puts the old text back):
--   update public.decision_logs
--   set body = 'Together Forge project support funds development and operations only. Founder living wage comes from profits once the studio can pay all employees a family-supporting wage, or from a separate personal runway path that is not project funds.',
--       updated_at = now()
--   where title = 'Studio support builds projects, not founder pay';
-- =============================================================================

update public.decision_logs
set body = 'Together Forge project support funds development and operations only. The founder takes a salary only once the studio earns enough profit from its games to hire him, and it comes from that profit, never from donations. Until then, personal support for the founder goes through the separate Founder Runway, not project funds.',
    updated_at = now()
where title = 'Studio support builds projects, not founder pay'
  and body = 'Together Forge project support funds development and operations only. Founder living wage comes from profits once the studio can pay all employees a family-supporting wage, or from a separate personal runway path that is not project funds.';

-- Verify (expect has_new_wording = true, has_old_wording = false):
select title,
       body ilike '%takes a salary only once%' as has_new_wording,
       body ilike '%family-supporting%' as has_old_wording,
       updated_at
from public.decision_logs
where title = 'Studio support builds projects, not founder pay';
