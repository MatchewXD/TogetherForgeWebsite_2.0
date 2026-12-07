# Supabase SQL scripts

Run these in the **Supabase SQL Editor** or via CLI (`supabase db query --linked -f …`) after linking a project.

Most scripts are **idempotent / safe to re-run**. Prefer the ordered list below for a **new staging** (or empty) project.

Edge Functions live in `../functions/`. Function env: `../.env` (see `../.env.example`). Isolation: `../../docs/STAGING_ISOLATION.md`.

---

## Troubleshooting: `relation "public.ideas" does not exist`

That error means **core tables were never created** — later scripts were run while bootstrap failed or was skipped.

1. **Stop** cascading commands.
2. Apply core schema in the **Supabase Dashboard → SQL Editor** (most reliable for multi-statement DDL):
   - Open staging project → SQL → paste/run all of `supabase_schema.sql` → Run.
3. Verify:
   ```sql
   select to_regclass('public.ideas'), to_regclass('public.profiles');
   -- both must be non-null
   ```
   Or: `supabase db query --linked -f supabase/sql/supabase_verify_core.sql`
4. Only then re-run the rest of the ordered list (or `scripts/apply-staging-sql.ps1`).

**Do not continue** past a failed `supabase_schema.sql`. CLI `db query --linked` sometimes returns 400 without creating tables; Dashboard SQL Editor is the fallback.

Fail-fast helper (after `supabase link` to **staging**):

```powershell
powershell -ExecutionPolicy Bypass -File scripts/apply-staging-sql.ps1
```

## Greenfield apply order (staging / new project)

Run **top to bottom**. Skip the “skip / optional” section unless you need those features.

**Gate:** after step 1 (`supabase_schema.sql`), confirm `ideas` + `profiles` exist before anything else.

### 1. Core + profiles + ideas foundation

1. `supabase_schema.sql` — ideas, profiles shell, donations shell, base RLS  
2. `supabase_moderation.sql` — `profiles.role`, `is_staff()`, content reports  
3. `supabase_profiles_api_grants.sql` — grants so anon/authenticated can read profiles (username check)  
4. `supabase_profiles_banner.sql` — banner_url + avatar/banner storage policies  
5. `supabase_public_profile_support.sql` — GitHub field, donation-total opt-in, public support RPC  
6. `supabase_votes_rls.sql` — idea votes RLS + unique index  
6b. `supabase_anti_abuse.sql` — rate limits, delayed public vote/like counts, spam checks  
7. `supabase_ideas_guided.sql` — guided fields + status  
8. `supabase_ideas_project_id.sql` — `ideas.project_id`  
9. `supabase_idea_parent.sql` — related ideas parent link  
10. `supabase_idea_tags.sql` — tag catalog + RPCs  
11. `supabase_ideas_insert_rls.sql` — authenticated owner-only idea insert  
11b. `supabase_ideas_table_grants.sql` — SELECT/UPDATE grants for drafts (required after insert-only RLS)  

### 2. Projects / tasks / claims (+ idea images after staff helper)

11. `supabase_tasks_schema.sql` — projects, tasks, claims, activity, `is_project_staff()`  
11b. `supabase_project_tether_slug.sql` — public slug Prototype Systems → `tether`  
11c. `supabase_projects_public_grants.sql` — projects/tasks SELECT grants + donation project_id backfill  
11d. `supabase_billing_table_grants.sql` — service_role INSERT/UPDATE on donations + subscriptions (webhook/sync)  
12. `supabase_ideas_image.sql` — idea image + storage (needs `is_project_staff`)  
13. `supabase_projects_completion.sql` — summary, completed_at, completion links  
14. `supabase_projects_release_meta.sql` — `release_meta` JSON for released games  
15. `supabase_project_github.sql` — per-project GitHub URL / contribution meta  
16. `supabase_task_hierarchy.sql` — parent_task_id, nesting rules  
17. `supabase_claim_anti_hoarding.sql` — claim caps, cooldown, join requests  
18. `supabase_claim_auto_release.sql` — idle 14d + hard max 30d release  
19. `supabase_task_claim_hierarchy_rules.sql` — claim leaf Medium/Small only  
20. `supabase_task_review_workflow.sql` — submit for review / accept / reject  
20b. `supabase_activity_log_drop_progress.sql` — do not log checklist/progress ticks in activity_log  
21. `supabase_parent_ready_for_review.sql` — parent → InReview when children done  
22. `supabase_task_anti_abuse.sql` — trust, velocity, identity gate, fake-work  
23. `supabase_identity_gate_github.sql` — GitHub counts for identity gate  
24. `supabase_task_dependencies.sql` — blocked-by edges  
25. `supabase_task_scope_requests.sql` — “scope larger than expected”  
26. `supabase_helpers_join_dedupe.sql` — approve join → helper append  
27. `supabase_join_request_no_dupes.sql` — no duplicate join requests  
27b. `supabase_task_staff_only.sql` — Staff Only flag; volunteers can view, only staff can claim  
27b2. `supabase_release_parent_claim_on_smalls.sql` — Adding Smalls under a claimed Medium returns the claim and notifies the volunteer  
27c. `supabase_task_board_scope.sql` — Staging vs Public board; staff-only staging; publish Epic/Medium  
27c2. `supabase_publish_staging_archive.sql` — After publish, archive staging copies so they leave the staging board  
27c3. `supabase_move_public_to_staging.sql` — Staff can move public Epic/Medium work back to Staging  
27d. `supabase_tether_task_tree_v06.sql` — Tether Task Breakdown v0.6 onto staging only (Staff Only / Blocked / Parked; not public Ready)  
27e. `supabase_tether_archive_legacy_tasks.sql` — Archive leftover Tether demo/public cards; hide from boards; do not delete v0.6  
27eb. `supabase_tether_p_ready_lane_rehome.sql` — Rehome Tether-P cards in place; archive Ready lane; do not recreate P.1  
27f. `supabase_open_questions.sql` — staff-initiated Open Questions; community Suggestions (support, threaded replies, staff Adopt / close note)
27g. `supabase_open_questions_threads.sql` — allow comment threads under an answer (reply to a reply)
27g2. `supabase_open_questions_prompt.sql` — Ideas-style prompt fields on Open Questions (context, question, conditions)
27h. `supabase_project_updates.sql` — staff Devlogs & announcements on the project hub
27i. `supabase_task_suggestion_activity.sql` — credit accepted task suggestions in Recent Activity
27j. `supabase_task_suggestion_staff_notes.sql` — staff-only internal notes on suggestion strikes
27k. `supabase_mfa_trusted_devices.sql` — remember this device for 30 days after 2FA  
27l. `supabase_claims_activity_lockdown.sql` — public reads of `task_claims` / `activity_log` limited to Public-board rows and safe columns; claimant/staff private fields via RPCs (deploy the site code first)  

### 3. Contributions + media + community

28. `supabase_project_contributions.sql` — public credits table  
29. `supabase_contributions_memorial.sql` — permanent ledger + triggers  
30. `supabase_official_videos.sql` — Official Media library  
31. `supabase_community_showcase.sql` — showcase posts + moderation RLS  
31b. `supabase_community_showcase_images.sql` — showcase art upload bucket  
32. `supabase_community_showcase_likes.sql` — showcase likes  
33. `supabase_founders_thoughts.sql` — Founders Thoughts + likes  
34. `supabase_platform_suggestions.sql` — platform/site suggestions  
35. `supabase_bug_reports.sql` — bug tracker + screenshots bucket  
36. `supabase_require_auth_to_post.sql` — auth-only inserts (ideas/showcase/bugs)  
37. `supabase_page_content.sql` — editable Early/Mid/Late hub copy  

### 4. Payments / billing

38. `supabase_donations_stripe.sql` — Stripe donation columns + summary RPC  
39. `supabase_stripe_subscriptions.sql` — webhook events + subscription rows  
40. `supabase_donations_public_feed.sql` — MRR + recent public feed RPCs  
40b. `supabase_kofi_runway.sql` — Ko-fi personal runway payments + coverage settings  
40c. `supabase_kofi_runway_stack.sql` — runway totals from Ko-fi ledger only; optional PayPal net  
40d. `supabase_public_supporter_count.sql` — unique studio supporter count for Transparency  
40e. `supabase_recent_donations_amount_privacy.sql` — recent feed hides anonymous (and pre-wording named) amounts; monthly totals RPC for Transparency (after 40b and `supabase_fund_contributors_live_profiles.sql`)  
41. `supabase_billing_account.sql` — My Plan / Billing RPCs + own-row RLS  
42. `supabase_subscription_renewal_credit.sql` — subscription credit identity columns  
43. `supabase_donation_project_attribution.sql` — attach studio donations to active project  
43b. `supabase_forge_marks.sql` — Forge Marks balances, award ledger, donation grant trigger  
43c. `supabase_forge_marks_awards.sql` — Spark/Hammer/Anvil/Masterwork placement on posts  
43d. `supabase_studio_published_expenses.sql` — Transparency published LLC expense report (Relay Operating; not a bank feed)  
43e. `supabase_traffic.sql` — Staff Traffic tab (first-party presence + pageviews; no public counter)  
43f. `supabase_staff_credit.sql` — Staff Grant Credit (off-site help on Contributors + profile; pending-email bind)  
43g. `supabase_conduct.sql` — Staff Conduct cases, reports, notices, strikes, restrictions (not a public shame board)  

### 5. Badges + MFA + legal acceptance + AI tokens

44. `supabase_badges.sql` — `user_badges`, pin, sync RPCs, triggers  
44b. `supabase_badges_recognition.sql` — Starter / Impact / Giving / Collaboration families  
44c. `supabase_concern_reports.sql` — private Report a concern inbox  
44d. `supabase_role_management.sql` — Founder role, Founder-only `set_user_role()`, role change audit  
45. `supabase_mfa_recovery_codes.sql` — hashed MFA recovery codes (Edge Function only)  
46. `supabase_legal_acceptance.sql` — `profiles` Terms + Community Guidelines version columns  
46b. `supabase_payments_policy_acceptance.sql` — `profiles` Payments and refunds policy version columns  
47. `supabase_ai_tokens.sql` — AI token balances, immutable ledger, purchases, generation log, caps  
47b. `supabase_ai_token_ledger_security_invoker.sql` — ledger user view SECURITY INVOKER + safe column grants  
48. `supabase_ai_tokens_scale_50k.sql` — one-time migrate legacy pack sizes (250/700/1600 → 250k/600k/1.25M)  
48b. `supabase_ai_token_pack_grants.sql` — canonical pack grants + top-up under-credited purchases  
49. `supabase_security_audit_fixes.sql` — **run last**: staff-only direct claim/task writes, internal RPCs service-role only, safe auto-release / credit RPCs, private bug-report columns, join/scope request reads, storage limits (deploy the site code first)  
50. `supabase_votes_likes_lockdown.sql` — **after the security audit fixes**: vote / like tables (`votes`, showcase likes, Founders Thoughts likes, comment likes, Open Question supports) readable only by their owner and staff; public totals from count columns and aggregate-only RPCs (deploy the site code first)  
51. `supabase_ideas_trending.sql` — **after the votes lockdown**: `ideas.trending_score` (time-decayed likes, half-life 3 days, 30 day window) refreshed hourly by pg_cron for the Ideas page "Trending" sort  
52. `supabase_launch_spike.sql` — **after `supabase_traffic.sql` and `supabase_scale_prep.sql`**: rush-mode switch, adaptive heartbeat, `traffic_pageviews` 90-day retention + daily rollup, cached Home stats (pg_cron)  
53a. `supabase_contribution_counts.sql` — **after the security audit fixes** (needs the memorial ledger, staff credit, showcase and donations scripts): one public contributions list per profile (`list_public_contributions`) and stored totals (`profile_contribution_counts`, kept by triggers)  
53. `supabase_rush_mode_auto.sql` — **after `supabase_launch_spike.sql`** (and, for the alerts, `supabase_watchdog.sql` + its Vault webhook): automatic rush mode (Auto / On / Off, thresholds), Discord alerts on each on/off, `rush_mode_events` log, pg_cron `tf-rush-mode-check`  

### After apply (optional cleanup)

```sql
-- Only useful after real users exist; empty staging is a no-op
-- Re-run after supabase_badges_recognition.sql so existing users get new families
select public.backfill_all_user_badges();
```

---

## Skip / do not run for a normal staging bootstrap

| File | Why |
|------|-----|
| `supabase_claim_limit.sql` | **Superseded** by `supabase_claim_anti_hoarding.sql` (older claim_task body). |
| `supabase_bug_reports_MINIMAL.sql` | **Fallback only** if full `supabase_bug_reports.sql` fails. Prefer the full file. |
| `supabase_mechanic_demos.sql` | **Optional / future** Mechanic Lab storage. Not needed for current site MVP. |
| `supabase_task_limit_bypass.sql` | **Optional.** Staff/test-account bypass for claim/submit limits (dev/internal testing). Skip on production; optional on staging. |

`supabase_ideas_insert_rls.sql` and `supabase_require_auth_to_post.sql` both tighten idea inserts; running **both** is fine (idempotent). Keep both so either path alone still works.

---

## CLI: ordered apply (after linking staging)

From the **repo root**, with the staging project linked:

```bash
supabase link --project-ref YOUR_STAGING_PROJECT_REF
```

Then run (PowerShell-friendly; stop if one fails):

```bash
# 1. Core + ideas
supabase db query --linked -f supabase/sql/supabase_schema.sql
supabase db query --linked -f supabase/sql/supabase_moderation.sql
supabase db query --linked -f supabase/sql/supabase_profiles_banner.sql
supabase db query --linked -f supabase/sql/supabase_public_profile_support.sql
supabase db query --linked -f supabase/sql/supabase_votes_rls.sql
supabase db query --linked -f supabase/sql/supabase_ideas_guided.sql
supabase db query --linked -f supabase/sql/supabase_ideas_project_id.sql
supabase db query --linked -f supabase/sql/supabase_idea_parent.sql
supabase db query --linked -f supabase/sql/supabase_idea_tags.sql
supabase db query --linked -f supabase/sql/supabase_ideas_insert_rls.sql

# 2. Tasks (is_project_staff) then idea images
supabase db query --linked -f supabase/sql/supabase_tasks_schema.sql
supabase db query --linked -f supabase/sql/supabase_ideas_image.sql
supabase db query --linked -f supabase/sql/supabase_projects_completion.sql
supabase db query --linked -f supabase/sql/supabase_projects_release_meta.sql
supabase db query --linked -f supabase/sql/supabase_project_github.sql
supabase db query --linked -f supabase/sql/supabase_task_hierarchy.sql
supabase db query --linked -f supabase/sql/supabase_claim_anti_hoarding.sql
supabase db query --linked -f supabase/sql/supabase_claim_auto_release.sql
supabase db query --linked -f supabase/sql/supabase_task_claim_hierarchy_rules.sql
supabase db query --linked -f supabase/sql/supabase_task_review_workflow.sql
supabase db query --linked -f supabase/sql/supabase_activity_log_drop_progress.sql
supabase db query --linked -f supabase/sql/supabase_parent_ready_for_review.sql
supabase db query --linked -f supabase/sql/supabase_task_anti_abuse.sql
supabase db query --linked -f supabase/sql/supabase_identity_gate_github.sql
supabase db query --linked -f supabase/sql/supabase_task_dependencies.sql
supabase db query --linked -f supabase/sql/supabase_task_scope_requests.sql
supabase db query --linked -f supabase/sql/supabase_helpers_join_dedupe.sql
supabase db query --linked -f supabase/sql/supabase_join_request_no_dupes.sql
supabase db query --linked -f supabase/sql/supabase_task_staff_only.sql
supabase db query --linked -f supabase/sql/supabase_task_board_scope.sql
supabase db query --linked -f supabase/sql/supabase_publish_staging_archive.sql
supabase db query --linked -f supabase/sql/supabase_move_public_to_staging.sql
supabase db query --linked -f supabase/sql/supabase_tether_task_tree_v06.sql
supabase db query --linked -f supabase/sql/supabase_tether_archive_legacy_tasks.sql
supabase db query --linked -f supabase/sql/supabase_claims_activity_lockdown.sql

# 3. Community / content
supabase db query --linked -f supabase/sql/supabase_project_contributions.sql
supabase db query --linked -f supabase/sql/supabase_contributions_memorial.sql
supabase db query --linked -f supabase/sql/supabase_official_videos.sql
supabase db query --linked -f supabase/sql/supabase_community_showcase.sql
supabase db query --linked -f supabase/sql/supabase_community_showcase_images.sql
supabase db query --linked -f supabase/sql/supabase_community_showcase_likes.sql
supabase db query --linked -f supabase/sql/supabase_founders_thoughts.sql
supabase db query --linked -f supabase/sql/supabase_platform_suggestions.sql
supabase db query --linked -f supabase/sql/supabase_bug_reports.sql
supabase db query --linked -f supabase/sql/supabase_require_auth_to_post.sql
supabase db query --linked -f supabase/sql/supabase_page_content.sql

# 4. Payments
supabase db query --linked -f supabase/sql/supabase_donations_stripe.sql
supabase db query --linked -f supabase/sql/supabase_stripe_subscriptions.sql
supabase db query --linked -f supabase/sql/supabase_donations_public_feed.sql
supabase db query --linked -f supabase/sql/supabase_public_supporter_count.sql
supabase db query --linked -f supabase/sql/supabase_billing_account.sql
supabase db query --linked -f supabase/sql/supabase_subscription_renewal_credit.sql
supabase db query --linked -f supabase/sql/supabase_donation_project_attribution.sql
supabase db query --linked -f supabase/sql/supabase_forge_marks.sql
supabase db query --linked -f supabase/sql/supabase_forge_marks_awards.sql
supabase db query --linked -f supabase/sql/supabase_studio_published_expenses.sql
supabase db query --linked -f supabase/sql/supabase_traffic.sql
supabase db query --linked -f supabase/sql/supabase_staff_credit.sql
supabase db query --linked -f supabase/sql/supabase_conduct.sql

# 5. Badges + MFA
supabase db query --linked -f supabase/sql/supabase_badges.sql
supabase db query --linked -f supabase/sql/supabase_badges_recognition.sql
supabase db query --linked -f supabase/sql/supabase_mfa_recovery_codes.sql
supabase db query --linked -f supabase/sql/supabase_legal_acceptance.sql
supabase db query --linked -f supabase/sql/supabase_payments_policy_acceptance.sql
supabase db query --linked -f supabase/sql/supabase_ai_tokens.sql
supabase db query --linked -f supabase/sql/supabase_ai_token_ledger_security_invoker.sql
supabase db query --linked -f supabase/sql/supabase_ai_tokens_scale_50k.sql
supabase db query --linked -f supabase/sql/supabase_ai_token_pack_grants.sql

# Last: security audit fixes (after every other script)
supabase db query --linked -f supabase/sql/supabase_security_audit_fixes.sql

# After the audit fixes: votes / likes lockdown (Forge #223)
supabase db query --linked -f supabase/sql/supabase_votes_likes_lockdown.sql

# After the votes lockdown: Ideas Trending score + hourly refresh (Forge #245)
supabase db query --linked -f supabase/sql/supabase_ideas_trending.sql

# Contributions list + stored totals per profile (Forge #495)
supabase db query --linked -f supabase/sql/supabase_contribution_counts.sql

# Launch spike readiness: rush mode, heartbeat throttle, traffic retention, Home stats cache (Forge #457)
supabase db query --linked -f supabase/sql/supabase_launch_spike.sql
```

**Optional on staging only:**

```bash
supabase db query --linked -f supabase/sql/supabase_task_limit_bypass.sql
# supabase db query --linked -f supabase/sql/supabase_mechanic_demos.sql
```

> CLI note: current Supabase CLI uses `supabase db query --linked -f <file>`, not `db execute`.  
> Confirm `supabase projects list` / link target before running so you do not hit production.

---

## Catalog (alphabetical purpose list)

| File | Purpose |
|------|---------|
| `supabase_schema.sql` | Base schema (ideas, profiles, donations shell, RLS starters) |
| `supabase_profiles_banner.sql` | profiles.banner_url + avatars storage policies for banner uploads |
| `supabase_tasks_schema.sql` | Projects, tasks, claims, activity |
| `supabase_projects_completion.sql` | Project summary, completed_at, completion_links |
| `supabase_projects_release_meta.sql` | release_meta JSON for Released Game Detail |
| `supabase_official_videos.sql` | Official Media library + RLS |
| `supabase_community_showcase.sql` | Community Showcase posts + moderation RLS |
| `supabase_community_showcase_images.sql` | Showcase art uploads (`showcase-images` bucket) |
| `supabase_require_auth_to_post.sql` | Auth-only inserts for showcase + bugs + ideas |
| `supabase_ideas_insert_rls.sql` | Ideas insert: `user_id = auth.uid()` |
| `supabase_community_showcase_likes.sql` | Showcase likes |
| `supabase_project_contributions.sql` | Public credits per project |
| `supabase_contributions_memorial.sql` | Permanent credits ledger + triggers |
| `supabase_donation_project_attribution.sql` | Studio donations → active project |
| `supabase_forge_marks.sql` | Forge Marks balances, award ledger, donation grants |
| `supabase_forge_marks_awards.sql` | Spark/Hammer/Anvil/Masterwork placement on posts |
| `supabase_task_hierarchy.sql` | parent_task_id, max 3 levels |
| `supabase_task_claim_hierarchy_rules.sql` | Claim leaf Medium/Small only |
| `supabase_helpers_join_dedupe.sql` | Join approve → helper append |
| `supabase_join_request_no_dupes.sql` | Block duplicate join requests |
| `supabase_bug_reports.sql` | Bug tracker + screenshots bucket |
| `supabase_bug_reports_MINIMAL.sql` | Fallback only if full bug script fails |
| `supabase_ideas_guided.sql` | Guided idea fields + status |
| `supabase_ideas_project_id.sql` | Link ideas to projects |
| `supabase_ideas_image.sql` | Idea image_url + storage |
| `supabase_idea_tags.sql` | Hybrid idea tags catalog |
| `supabase_idea_parent.sql` | Related ideas parent link |
| `supabase_platform_suggestions.sql` | Platform/site suggestions |
| `supabase_subscription_renewal_credit.sql` | Subscription credit fields |
| `supabase_billing_account.sql` | My Plan + Billing RPCs |
| `supabase_votes_rls.sql` | Idea votes RLS |
| `supabase_anti_abuse.sql` | Rate limits + delayed public counts |
| `supabase_votes_likes_lockdown.sql` | Vote / like rows own-row + staff only; aggregate count RPCs |
| `supabase_ideas_trending.sql` | `ideas.trending_score` + hourly pg_cron refresh for the Trending sort |
| `supabase_decision_logs.sql` | Staff-managed Transparency decision logs |
| `supabase_decision_log_founder_pay_wording.sql` | One-off: new founder-pay wording on the seeded Decision Log row, only if it still has the old text (Forge #542) |
| `supabase_studio_published_expenses.sql` | Published LLC operating expenses (Transparency; Relay Operating only) |
| `supabase_traffic.sql` | Staff Traffic dashboard (first-party; staff aggregates only) |
| `supabase_launch_spike.sql` | Rush mode switch, adaptive heartbeat, pageview retention/rollup, cached Home stats |
| `supabase_rush_mode_auto.sql` | Automatic rush mode, Discord alerts, rush log (Forge #467) |
| `supabase_staff_credit.sql` | Staff Grant Credit (off-site help; pending email bind; audit) |
| `supabase_contribution_counts.sql` | Profile Contributions list RPC + stored per-person totals (triggers) |
| `supabase_conduct.sql` | Staff Conduct queue (reports, strikes, restrictions; private) |
| `supabase_claim_limit.sql` | **Superseded** by anti-hoarding |
| `supabase_claim_anti_hoarding.sql` | Claim limits, cooldown, join requests |
| `supabase_claim_auto_release.sql` | Idle + hard-max auto-release |
| `supabase_task_review_workflow.sql` | Submit for review workflow |
| `supabase_activity_log_drop_progress.sql` | Stop logging checklist/progress ticks in activity_log |
| `supabase_task_anti_abuse.sql` | Progressive trust + identity gate |
| `supabase_task_limit_bypass.sql` | Optional staff/test claim limit bypass |
| `supabase_project_github.sql` | Project GitHub URL / meta |
| `supabase_public_profile_support.sql` | Public profile GitHub + support total |
| `supabase_badges.sql` | Badges + pin + sync |
| `supabase_badges_recognition.sql` | Starter / Impact / Giving / Collaboration auto-grants |
| `supabase_mfa_recovery_codes.sql` | MFA recovery codes table |
| `supabase_legal_acceptance.sql` | Terms + Guidelines acceptance columns on profiles |
| `supabase_payments_policy_acceptance.sql` | Payments and refunds policy acceptance columns on profiles |
| `supabase_ai_tokens.sql` | AI token balance, ledger, packs purchases, spend caps |
| `supabase_ai_token_ledger_security_invoker.sql` | Ledger user view as SECURITY INVOKER; no cost-column grants |
| `supabase_ai_tokens_scale_50k.sql` | Migrate old pack token amounts to 50k/$1 scale |
| `supabase_ai_token_pack_grants.sql` | Canonical pack grants + top-up under-credited purchases |
| `supabase_identity_gate_github.sql` | GitHub for identity gate |
| `supabase_task_dependencies.sql` | Task blocked-by edges |
| `supabase_task_staff_only.sql` | Staff Only tasks (viewable by all, claimable by staff) |
| `supabase_task_board_scope.sql` | Staging vs Public task boards + publish RPC |
| `supabase_publish_staging_archive.sql` | Publish then archive staging copies (leave staging board) |
| `supabase_move_public_to_staging.sql` | Staff move public Epic/Medium work back to Staging |
| `supabase_tether_task_tree_v06.sql` | Tether v0.6 task tree on staff staging board only |
| `supabase_tether_archive_legacy_tasks.sql` | Hide leftover Tether demo/public cards (archive, do not delete v0.6) |
| `supabase_tether_p_ready_lane_rehome.sql` | Rehome Tether-P cards; archive Ready lane; no P.1 recreate |
| `supabase_project_tether_slug.sql` | Rename public project slug to `tether` |
| `supabase_open_questions.sql` | Staff Open Questions; community Suggestions with support, rank, Adopt, close note |
| `supabase_open_questions_threads.sql` | True comment threads under an answer (reply to a reply) |
| `supabase_project_updates.sql` | Staff Devlogs & announcements on the project hub |
| `supabase_task_suggestion_activity.sql` | Credit accepted task suggestions in Recent Activity |
| `supabase_task_suggestion_staff_notes.sql` | Staff-only internal notes on suggestion strikes |
| `supabase_mfa_trusted_devices.sql` | Remember this device for 30 days after 2FA |
| `supabase_claims_activity_lockdown.sql` | Public `task_claims` / `activity_log` reads: Public-board rows and safe columns only; private fields via RPCs |
| `supabase_task_scope_requests.sql` | Scope help requests |
| `supabase_parent_ready_for_review.sql` | Parent ready when children complete |
| `supabase_page_content.sql` | Phase hub editable content |
| `supabase_moderation.sql` | Staff roles + content reports |
| `supabase_role_management.sql` | Founder role + Role Management RPC / audit log |
| `supabase_founders_thoughts.sql` | Founders Thoughts + likes |
| `supabase_donations_stripe.sql` | Stripe donation columns + summary |
| `supabase_donations_public_feed.sql` | MRR + recent feed RPCs |
| `supabase_public_supporter_count.sql` | Unique studio supporter count (Transparency) |
| `supabase_kofi_runway.sql` | Ko-fi personal runway payments + months-of-coverage setting |
| `supabase_stripe_subscriptions.sql` | Webhook log + subscriptions |
| `supabase_mechanic_demos.sql` | Optional future Mechanic Lab tables |

## Security hardening (run on every project)

`supabase_profiles_hardening.sql` closes four holes on `public.profiles`: public email / moderation-note exposure, self-service changes to `task_limit_bypass` / `moderation_status`, `role` set on first insert, and staff-credit matching on a client-writable email.

- Run **after** `supabase_role_management.sql` (and after `supabase_staff_credit.sql` where that is installed). Re-runnable.
- Run on **staging first**, then production.
- After it runs, `profiles.email` and `profiles.moderation_note` are always `NULL`. Emails come from `auth.users`; staff read both through `staff_profile_private()`.
- Verify: `select count(*) from public.profiles where email is not null or moderation_note is not null;` returns `0`.

## Scale prep (run on every project)

`supabase_scale_prep.sql` adds database-backed rate limiting for Edge Functions (`edge_rate_limit_hit`, service role only), makes `record_traffic_heartbeat` cheap under many concurrent visitors, and indexes `ideas.created_at`. Re-runnable. Run after `supabase_traffic.sql`. The functions fall back to their in-memory limiter until this script is applied.

## Launch traffic indexes (run on every project)

`supabase_launch_traffic_indexes.sql` (Forge #185) indexes `activity_log (user_id, created_at)` for `list_my_activity()` and `open_question_replies (user_id, hidden_at)` for hidden-reply notices. Both run for every signed-in member on the 30 second notices refresh. Re-runnable, no data or behaviour change. Run on **staging first**, then production, outside a traffic spike (plain `create index` briefly blocks writes to those two tables).

## Launch spike readiness (run on every project)

`supabase_launch_spike.sql` (Forge #457) prepares for a sudden rush (thousands of visitors in minutes). Full plan: `docs/LAUNCH_SPIKE_PLAN.md`. Re-runnable.

- `site_load_settings` (one row): the **rush mode** switch and the heartbeat interval the server asks for. Staff flip it in Moderator → Traffic (`set_site_spike_mode`), or in the SQL Editor with `update public.site_load_settings set spike_mode = true, updated_at = now() where id = 1;`.
- `record_traffic_heartbeat` now returns `{ ok, spike, beat_ms }`. Rush mode: writes nothing. Otherwise the shared sweep runs at most every 15 s and the interval grows with load (40 s under 300 active, 90 s under 1,000, else 180 s). "Active now" uses `beat_ms + 20 s` as its window.
- `traffic_pageviews`: raw rows older than 90 days roll up into `traffic_pageviews_daily` / `traffic_visitors_daily` and are deleted daily by pg_cron (`tf-traffic-rollup`). `get_traffic_report` reads both.
- `get_public_community_stats()` reads a one-row cache refreshed every minute by pg_cron (`tf-community-stats`); the counting moved to the internal `compute_public_community_stats()`.
- The payload also has `open_tasks` (Forge #536): public tasks a visitor can claim right now, counted by the internal `count_claimable_public_tasks()` with the same rules as `claim_task` (public board, not archived, not Staff Only, ToDo, not an epic, no open sub-tasks, no active or pending claim, not waiting on an unfinished "Blocked by" task). Home › Happening now shows it. **Re-run this file** on staging, then production, to add it; until then Home shows a "See the task boards" link in its place.
- Needs `pg_cron` (the file enables it), `is_staff()` and the traffic tables. The site code works with or without it.
- Run on **staging first**, then production, outside a spike. Verify with the queries at the end of the file.

## Automatic rush mode (run on every project)

`supabase_rush_mode_auto.sql` (Forge #467), after `supabase_launch_spike.sql`. Re-runnable.

- `site_load_settings.rush_control`: `auto` (default), `on` or `off`. Auto turns rush mode on when visitors online reach `auto_on_visitors` (500) or jump to `auto_jump_factor` (3) x the last hour's average with at least `auto_jump_min_visitors` (150), and off after `auto_off_minutes` (30) below `auto_off_visitors` (250). Staff change all of it in Moderator → Traffic (`set_site_rush_control`, `set_rush_auto_settings`). SQL Editor: `select public.rush_mode_set_control('on' | 'off' | 'auto', null);` (a direct `update ... set spike_mode` is undone by Auto within 15 s).
- The check runs in the heartbeat's existing 15 s sweep (now `traffic_sweep()`); pg_cron `tf-rush-mode-check` runs it every minute only while rush mode is on in Auto, so it can end when nobody is left.
- During rush mode 1 visitor in 4 (hash of the session key) writes presence once per 5 minute check-in; Active now is 4x that and flagged `estimated`.
- Each on/off posts to the watchdog's Discord channel (`watchdog_send`, Vault `watchdog_discord_webhook`) and is logged in `rush_mode_events` (start, end, start/peak/end visitors, auto or manual). Without the watchdog the alert is skipped with a warning.
- Run on **staging first**, then production, outside a spike. Verify with the queries at the end of the file.

## Launch prep (run on every project)

`supabase_launch_prep.sql` removes direct browser inserts into `concern_reports` and `volunteer_applications` (the Edge Functions insert with the service role, so deploy `submit-concern-report` and `submit-volunteer-application` first), and adds the client error log (`log_client_error`, staff `get_client_errors`) behind the Moderator "Site errors" tab. Re-runnable.

## Site errors timeline and watchdog (run on every project)

`supabase_client_error_timeline.sql` (Forge #450) adds the staff-only `get_client_error_timeline(p_hours)` (errors per hour up to 3 days, per day beyond) behind the chart in Moderator → Site errors. Read-only, needs `supabase_launch_prep.sql`. Re-runnable. The tab hides the chart until it exists.

`supabase_watchdog.sql` posts alerts to a private Discord channel every 5 minutes (pg_cron + pg_net; webhook in Vault). Setup steps are in its header and in `docs/MONITORING_AND_BACKUPS.md`.

Run on **staging first**, then production.

## Security audit fixes (run on every project, last)

`supabase_security_audit_fixes.sql` (Forge #168) closes the holes found in the pre-launch audit; the file header lists each one. Re-runnable. Run it after every other script, because older scripts used to create the policies it removes.

- Deploy the site code from the same change first (bug reports no longer use `select('*')`).
- Run on **staging first**, then production.
- Verify with the queries at the end of the file.
- Rule for new SQL: revoke an internal SECURITY DEFINER function `from public, anon, authenticated`. Supabase grants new functions in `public` to anon and authenticated by default, so `from public` alone does not lock it down.

## Votes and likes lockdown (run on every project, after the audit fixes)

`supabase_votes_likes_lockdown.sql` (Forge #223) stops anyone listing who voted for or liked what. `votes`, `community_showcase_likes`, `founders_thought_likes`, `comment_likes` and `open_question_supports` become readable only by the member who owns the row and by staff (`is_staff()`); anon has no SELECT. Public totals come from the existing count columns (`ideas.votes_public`, `community_showcase_posts.likes_public`, `founders_thoughts.likes`) and the aggregate-only RPCs `get_comment_like_counts` / `get_open_question_support_counts`. Re-runnable.

- Deploy the site code from the same change first (comment likes and supports read counts through the new RPCs, with a fallback while the RPCs are missing).
- Run it **after** `supabase_security_audit_fixes.sql`, and again if you re-run an older script that recreates a public read policy (`supabase_votes_rls.sql`, `supabase_community_showcase_likes.sql`, `supabase_founders_thoughts.sql`, `supabase_ideas_guided.sql`, `supabase_ideas_table_grants.sql`, `supabase_open_questions.sql`).
- Run on **staging first**, then production. Verify with the queries at the end of the file.

## Ideas Trending sort (run on every project, after the votes lockdown)

`supabase_ideas_trending.sql` (Forge #245) adds `ideas.trending_score` and the internal `refresh_idea_trending_scores()` (service_role only), scheduled hourly by pg_cron as `tf-idea-trending`. Score = sum over the idea's likes of `0.5 ^ (age_in_hours / 72)`, ignoring likes older than 30 days. A guard trigger stops idea owners writing the column. The file fills the scores once when it runs. Re-runnable.

- Run it **after** `supabase_votes_likes_lockdown.sql`.
- Run on **staging first**, then production. Verify with the queries at the end of the file.
- Until it runs, the site's Trending sort falls back to Newest.

## Contact messages (run on every project)

`supabase_contact_messages.sql` (Forge #422) adds `contact_messages` for the Contact page. The `submit-contact-message` Edge Function writes it with the service role and emails `contact@togetherforge.net`; anon and members have no insert or read. Staff (`is_staff()`) read it in the Moderator "Contact" tab and mark messages handled through `set_contact_message_handled(p_id, p_handled)`. Re-runnable.

- Needs `is_staff()` (`supabase_role_management.sql`).
- Run on **staging first**, then production, then deploy `submit-contact-message` (`--no-verify-jwt`) to the same project.

## Contributions list and totals (run on every project)

`supabase_contribution_counts.sql` (Forge #495) gives every profile one Contributions list and a stored total. `contribution_items(user)` (internal, service_role only) is the single definition: public memorial credits in `project_contributions` (completed tasks, ideas, approved Showcase posts, Official Media, staff and manual credits; archived, anonymous and donation mirror rows skipped) plus non-anonymous completed gifts from `donations` (no amounts). `list_public_contributions(user, kind, limit, offset)` (anon + members, max 50 rows) pages through it; `profile_contribution_counts` (public read, no client writes) holds the totals, refreshed by triggers on `project_contributions` and `donations`. New triggers also record idea and approved Showcase credits in the ledger, and the file backfills missing ones and fills every total once. Draft ideas are private (Forge #535): they are never credited (idea trigger, backfill, and a `before insert` guard on the ledger), a draft gets its credit when it is published, a published idea set back to draft loses it, and `contribution_items` skips any draft with the same test as the ideas read policy. Verify queries at the end of the file must return 0. Re-runnable.

- Run it **after** `supabase_security_audit_fixes.sql`.
- Run on **staging first**, then production. Verify with the queries at the end of the file.
- Until it runs, profiles fall back to reading the memorial ledger and no totals are shown.
