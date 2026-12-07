# Pre-launch status (Forge #449, Dec 5 2026; Email section added by #461; database state by #542, Dec 7)

One list of what is really left before going public. Checked from git, the Forge Desk reports of
#150, #168, #185, #186, #223, #245, #352, #370, #422, and read-only queries against **staging**.
On Dec 7 (#542) production was checked **read-only** and everything below was applied to staging
and tested there (see "Database state" and "Matt: production list").

Staging = `qoriotympchrtxhjcfux`, production = `lbstantgrrrupzeasndg`.

## Done

- [x] All task branches are merged into local `main`: #150, #168, #185, #186, #223, #245, #352,
      #370, #422 (main is at v0.6.0).
- [x] Code fixes from the #168 audit are in main (staff-only claim writes, safe auto-release,
      internal RPCs revoked, bug-report emails hidden, join/scope request reads, storage limits,
      `?next=` check). `claim_join_requests` (the #150 follow-up) was fixed by #168.
- [x] Code fixes from #185 are in main (Realtime only for signed-in members on their own row,
      smaller first bundle, single ideas fetch on the project hub).
- [x] Code fixes from #186 are in main (sign-in returns you to the page, "Start here" block on Get
      Involved, claim button no longer a dead end, Dashboard empty state, idea-form notice).
- [x] Votes/likes lockdown (#223), Trending sort (#245), FAQ + founder-pay wording (#370) and the
      Contact form + staff Contact tab (#422) are in main.
- [x] **Staging database:** #150 `supabase_claims_activity_lockdown.sql` and #168
      `supabase_security_audit_fixes.sql` are applied (RPCs exist, anon can't read claim notes or
      bug reporter emails, `credit_ai_tokens` not callable by anon, old member claim policies gone,
      all 5 storage buckets limited to 5 MB images).
- [x] No secrets in the repo; `npm audit` was clean at #168.
- [x] **Staging database is complete (#542, Dec 7):** every file in "Matt: production list" was
      applied to staging in that order and `submit-contact-message` was deployed there. Verify
      queries passed (anon can't read vote/like rows or `contact_messages`, internal RPCs not
      callable by anon, no draft idea credited, every stored contribution total matches its list,
      Home stats show 4 open tasks). Lint, vitest (1,860 tests) and both builds pass on `main`.
      Checked through the API as a signed-out visitor; a click-through in a browser is still open
      (see "Still to build / do").

**Order (do not skip ahead):** 1. backup → 2. run "Matt: production list" on **production** in
one sitting → 3. **then push `main`** straight away. Pushing first ships a Contact page whose
backend doesn't exist yet and a Home page without its task count.

## Matt: merge

- [ ] **Push `main` — last, right after the production list below.** Local `main` is 63 commits
      ahead of `origin/main` (Dec 7). `origin/main` only has #150 and #168 (plus your Nov 19 fix
      `f052463`). Everything from #185 onward is **not on GitHub and not deployed**.
- [ ] **Merge `claude/task-353-ignore-worktrees`** (1 commit, still not merged). It keeps
      `.worktrees/` out of vitest, oxlint, the dev watcher and git.
- Other `claude/*` branches are all merged and can be deleted.

## Database state (Forge #542, Dec 7 2026)

Checked with read-only SELECTs. "Staging after" = after #542 applied everything to staging.

| Item | Production | Staging before | Staging after |
|---|---|---|---|
| #150 claims lockdown | yes | yes | yes |
| #168 security fixes | yes | yes | yes |
| #223 votes / likes lockdown | **no** (anon can read `votes`) | no | yes |
| #245 Trending (column, function, hourly cron) | **no** | no | yes |
| #185 traffic indexes | **no** | no | yes |
| #422 Contact table + function | **no** | no | yes |
| #422 `submit-contact-message` Edge Function | **not deployed** | not deployed | deployed |
| Published expenses (`studio_published_expenses`) | yes | no | yes |
| #457 launch spike (rush switch, stats cache, rollup) | **no** | yes (old version) | yes |
| #536 `count_claimable_public_tasks` (Home task count) | **no** | no | yes (4 open tasks) |
| #467 rush mode auto | **no** | no | yes |
| Client error timeline (#450) | **no** | no | yes |
| #466 supporter count | **no** | no | yes |
| #495 / #535 contribution counts (no draft ideas) | **no** | no | yes (draft checks all 0) |
| pg_cron / pg_net | on / on | on / on | on / on |
| Prerequisites (`is_staff`, traffic, scale prep, launch prep, community stats, watchdog) | all present | all present | all present |

- **Founders Thoughts (production):** nobody edited the text by hand. Of the 5 essays,
  `founder-compensation` is the pre-#370 seed (old "family of five" wording) and
  `why-transparency-matters` is an older seed ("this project" instead of "Together Forge");
  `supabase_founders_thoughts.sql` updates both to the current text. The other three only differ in
  line endings. No retired slugs exist, so its `delete` removes nothing. All likes are 0.
- **Decision Log (production):** the 4 seeded rows are untouched since Aug 24 (`updated_at` =
  `created_at`). "Studio support builds projects, not founder pay" still has the old "family"
  wording. `supabase_decision_logs.sql` never overwrites rows, so the new guarded
  `supabase_decision_log_founder_pay_wording.sql` fixes that one row (applied on staging).
- **Production secrets:** `RESEND_API_KEY` is **not set** on production (nor on staging), so Contact
  messages (and concern reports) are stored but not emailed. Set it, plus `CONTACT_FROM_EMAIL` /
  `REPORTS_FROM_EMAIL` with a verified `@togetherforge.net` sender (see "Email" below).
- Data the production run will change (counted read-only on Dec 7): contribution counts deletes
  0 draft credits and adds 0 idea / 0 Showcase credits (45 ledger rows stay); the daily traffic
  rollup will summarise and delete 155 of 1,393 raw pageviews older than 90 days at its first run.

## Matt: production list (run in this order, outside traffic)

Applied and verified on staging on Dec 7 in exactly this order. Run from `E:\Coding\TFWebsite_2`
on the latest `main`. Each file is safe to re-run.

**0. Backup first.** Take a manual `pg_dump` of production as in
`docs/MONITORING_AND_BACKUPS.md` section 5 (and check `pg_restore --list` works). On Pro, also note
today's daily backup under Database → Backups. The dump is the undo for any data change below.

```powershell
supabase link --project-ref lbstantgrrrupzeasndg
Get-Content supabase\.temp\project-ref   # must print lbstantgrrrupzeasndg
```

| # | Command | What it does | Changes live data? | Undo |
|---|---|---|---|---|
| 1 | `supabase db query --linked -f supabase/sql/supabase_founders_thoughts.sql` | Current essay text (#370). Must run before #3: it re-adds a public read policy on `founders_thought_likes` | Yes: rewrites 2 essays' text (see above) | Restore the 2 rows from the dump |
| 2 | `supabase db query --linked -f supabase/sql/supabase_decision_log_founder_pay_wording.sql` | New founder-pay wording on one Decision Log row (only if still the old text) | Yes: 1 row's body | UPDATE in the file header |
| 3 | `supabase db query --linked -f supabase/sql/supabase_votes_likes_lockdown.sql` | #223: vote / like rows readable only by owner + staff | No (permissions only). Until `main` is pushed, the old live site may show 0 comment likes / Open Question supports | Re-run `supabase_votes_rls.sql`, `supabase_community_showcase_likes.sql` (re-adds public reads) |
| 4 | `supabase db query --linked -f supabase/sql/supabase_ideas_trending.sql` | #245: `ideas.trending_score` + hourly cron `tf-idea-trending` | Fills the new column only | `select cron.unschedule('tf-idea-trending');` (site falls back to Newest if the column is dropped) |
| 5 | `supabase db query --linked -f supabase/sql/supabase_launch_traffic_indexes.sql` | #185: two indexes (blocks writes on 2 tables for under a second) | No | `drop index public.idx_activity_log_user_created, public.idx_open_question_replies_user_hidden;` |
| 6 | `supabase db query --linked -f supabase/sql/supabase_contact_messages.sql` | #422: `contact_messages` + staff RPC | No (new table) | Leave it (harmless) |
| 7 | `supabase functions deploy submit-contact-message --no-verify-jwt --project-ref lbstantgrrrupzeasndg` | Contact form backend | No | `supabase functions delete submit-contact-message --project-ref lbstantgrrrupzeasndg` |
| 8 | `supabase db query --linked -f supabase/sql/supabase_client_error_timeline.sql` | Staff Site errors chart | No (read-only function) | `drop function public.get_client_error_timeline(integer);` |
| 9 | `supabase db query --linked -f supabase/sql/supabase_public_supporter_count.sql` | #466 Transparency supporter count | No (read-only function) | `drop function public.get_public_studio_supporter_count();` |
| 10 | `supabase db query --linked -f supabase/sql/supabase_contribution_counts.sql` | #495/#535: one Contributions list + stored totals, triggers on the ledger and donations | Yes in principle (deletes draft-idea credits, backfills idea/Showcase credits); on Dec 7 that is 0 rows each. Fills `profile_contribution_counts` | Drop the 5 triggers in the file; restore `project_contributions` from the dump if needed |
| 11 | `supabase db query --linked -f supabase/sql/supabase_launch_spike.sql` | #457 + #536: rush switch, adaptive heartbeat, Home stats cache with `open_tasks` (cron every minute), daily pageview rollup | Yes: from 03:17 UTC daily, raw pageviews older than 90 days are summarised into daily tables then deleted (155 rows today) | `select cron.unschedule('tf-traffic-rollup'); select cron.unschedule('tf-community-stats');` |
| 12 | `supabase db query --linked -f supabase/sql/supabase_rush_mode_auto.sql` | #467: Auto / On / Off rush mode, Discord alerts, `rush_mode_events`. **Must run after #11** (re-running #11 alone overwrites the heartbeat with the older version; then run #12 again) | Adds settings columns (default Auto) | `select public.rush_mode_set_control('off', null); select cron.unschedule('tf-rush-mode-check');` |

Then check (each should match staging): `select public.get_public_community_stats();` has
`open_tasks`; `select jobname from cron.job;` lists `tf-community-stats`, `tf-idea-trending`,
`tf-rush-mode-check`, `tf-traffic-rollup`, `tf-watchdog`, `tf-watchdog-daily`; the verify queries
at the end of files 3, 4, 5, 6, 10 and 11 (file 10's draft checks must return 0).

**13. Then push `main`** (the site deploy). Then set `RESEND_API_KEY` (+ `CONTACT_FROM_EMAIL`) on
production so Contact messages are emailed, and send one test message.

Finally relink the repo to staging: `supabase link --project-ref qoriotympchrtxhjcfux`.

## Matt: decide / check

- [ ] #168 manual steps (not visible from the repo): Turnstile keys (Vercel `VITE_TURNSTILE_SITE_KEY`,
      `TURNSTILE_SECRET_KEY` secret on both projects, Auth → CAPTCHA); look for past abuse (AI token
      `award`/`adjustment` rows, Completed claims with no reviewer, restrictions by non-staff);
      Auth settings (Confirm email on, Site URL and redirect URLs).
- [ ] #185 plan checks: Supabase production on **Pro** and not paused, spend cap choice, custom SMTP
      for sign-up emails and raised email rate limits (see "Email" below); Vercel **Pro** (Hobby is non-commercial) with a
      usage alert.
- [ ] Anonymous Contact: the form requires sign-in today. Keep, or allow signed-out visitors?
- [ ] Staff view of bug reporter emails (today only in the Supabase dashboard).
- [ ] Exact live totals `ideas.votes` / `community_showcase_posts.likes` are still public next to
      the delayed counts (#223 follow-up). Fine to launch with?
- [ ] Donations: production shows "Coming Soon" until `VITE_ENABLE_DONATIONS` is on.
- [ ] Get Involved: link Polls / Open Questions / Founder Runway or not.
- [ ] Read the Founders Thoughts essay wording (#370, written in your voice).
- [ ] #185 options, none built: `traffic_pageviews` retention, notices poll 30 s → 60–120 s, cache
      Home stats, bound the `getIdeasForProject` full-table fallback.

## Email (Forge #461: size the Resend plan)

**Short answer: upgrade Resend to Pro before going public.** Free (100/day) runs out after roughly
50–75 sign-ups in a day. Then confirmation emails stop for everyone, and nobody new can finish signing
up until the next day. Also raise Supabase Auth's email rate limit (see step 3 below).

### 1. Where the site sends email

All of it goes through **one Resend account**. Edge Functions call the Resend API, and Supabase
Auth sends through Resend SMTP. So **everything counts against the same Resend quota**.

| Email | Sent by | Through | Who gets it |
|---|---|---|---|
| Sign-up confirmation | Supabase Auth on `signUp` (`Account.jsx`) | Auth custom SMTP → Resend* | New member (email + password only; Google/Discord/etc. OAuth sign-ups get none) |
| Resend confirmation | `auth.resend({ type: 'signup' })` (`EmailConfirmation.jsx`, `ConnectedAccounts.jsx`) | Auth SMTP → Resend | Member who clicks "resend" |
| Password reset | `resetPasswordForEmail` (`authPasswordService.js`) | Auth SMTP → Resend | Member |
| Email change | `updateUser({ email })` (`authPasswordService.js`) | Auth SMTP → Resend | New address, plus the old one if "Secure email change" is on (2 emails) |
| Magic link / OTP | **Not used**: the site never calls `signInWithOtp` | — | — |
| Auth security notices (password/email changed) | Only if turned on in the dashboard (off by default) | Auth SMTP → Resend | Member |
| Contact form (#422) | Edge Function `submit-contact-message` | Resend API (`RESEND_API_KEY`) | contact@ inbox (1 email; Reply-To = sender) |
| Concern report | Edge Function `submit-concern-report` | Resend API | `REPORTS_EMAIL` + `FOUNDER_EMAIL` in one send, then a second "copy" to the founder if the two differ (2 sends, 3 recipients) |
| Conduct notice | Edge Function `send-conduct-notice` (staff action) | Resend API | The member being warned/suspended (1 email) |

\* The repo doesn't hold Auth's SMTP settings (they live in the dashboard). `src/lib/errorReporter.js`
says the Auth SMTP provider is Resend, and `src/constants/authEmail.js` says Auth mail comes from
`hello@togetherforge.net`. Confirm both on production with step 3.

Nothing else uses `RESEND_API_KEY` or SMTP. `submit-volunteer-application` notifies a Discord
webhook, not email. The function senders fall back to `onboarding@resend.dev` when
`REPORTS_FROM_EMAIL` / `CONTACT_FROM_EMAIL` / `CONDUCT_FROM_EMAIL` aren't set. That sender only
delivers to the Resend account owner's address, so set them to a verified `togetherforge.net`
address on production.

### 2. How many emails

**Per new member, first week** (estimate):

| Email | Per member |
|---|---|
| Sign-up confirmation (assume most use email + password) | ~0.9 |
| Confirmation re-sends (didn't arrive / went to spam) | ~0.2 |
| Password reset | ~0.1 |
| Email change | ~0.02 |
| Contact / concern / conduct (rare, rate-limited 5 per 15 min per sender) | ~0.05 |
| **Total** | **~1.3 typical, plan for 2** |

**Launch day:**

| Sign-ups that day | Emails (1.3 / 2 per member) | Resend Free (100/day, 3,000/month) | Resend Pro ($20/mo, 50,000/month, no daily cap) |
|---|---|---|---|
| 1,000 | ~1,300 – 2,000 | **Fails** after ~50–75 sign-ups, and this one day uses the whole month's quota | Fine: 3–4% of the month |
| 5,000 | ~6,500 – 10,000 | **Fails** after ~50–75 sign-ups | Fine: 13–20% of the month |

Pro covers about 25,000–38,000 new members a month (50,000 ÷ 2 or ÷ 1.3). Above that, the next
Resend tier is needed. Resend also limits API requests per second (2/s by default on every plan).
Even 5,000 sign-ups with a busy peak hour is well under 1/s, so that's fine.

**Supabase Auth's own limit is the other bottleneck.** With custom SMTP, Auth caps emails per hour
for the whole project (the default is low, around 30/hour). If 20–25% of a launch day's sign-ups
land in the busiest hour, that hour needs about 400 emails for 1,000 sign-ups and about 2,500 for
5,000. Set "Rate limit for sending emails" to at least **2,500/hour** before launch. When it's
exceeded, sign-ups fail with `over_email_send_rate_limit`, and the watchdog reports that as
`auth_email` (`errorReporter.js`).

### 3. Check on production (read-only, look and don't change)

Supabase dashboard, production project `lbstantgrrrupzeasndg`:

1. **Authentication → Emails → SMTP Settings**: "Enable Custom SMTP" should be **on**, with host
   `smtp.resend.com`, port `465` (or `587`), username `resend`, and sender `hello@togetherforge.net` /
   "Together Forge". If it's off, Auth uses Supabase's built-in mailer, which only sends a few emails
   an hour and only to team addresses. Sign-ups would break at launch.
2. **Authentication → Rate Limits**: read "Rate limit for sending emails" (per hour). It should be
   ≥ 2,500 for launch (see above). This field only appears once custom SMTP is on.
3. **Authentication → Sign In / Providers → Email**: "Confirm email" on (#168); note whether
   "Secure email change" is on (it doubles email-change mail, which is fine).
4. **Authentication → Emails → Templates**: confirm the links point at `https://togetherforge.net`.
5. Do the same on staging (`qoriotympchrtxhjcfux`) for comparison.

Resend dashboard: **Settings → Billing** (current plan), **Usage** (emails sent today / this month),
**Domains** (`togetherforge.net` verified).

Optional CLI alternative (read-only GET; needs a personal access token from Account → Access Tokens):

```powershell
curl.exe -s -H "Authorization: Bearer $env:SUPABASE_ACCESS_TOKEN" `
  https://api.supabase.com/v1/projects/lbstantgrrrupzeasndg/config/auth |
  ConvertFrom-Json | Select-Object smtp_host, smtp_port, smtp_user, smtp_admin_email, smtp_sender_name, rate_limit_email_sent, mailer_secure_email_change_enabled, mailer_autoconfirm
```

- [ ] **Upgrade Resend to Pro** before going public.
- [ ] Production: custom SMTP is on and points at Resend; email rate limit raised to ≥ 2,500/hour.
- [ ] Production secrets: set `REPORTS_FROM_EMAIL` (and optionally `CONTACT_FROM_EMAIL`,
      `CONDUCT_FROM_EMAIL`) to a verified `@togetherforge.net` sender:
      `supabase secrets list --project-ref lbstantgrrrupzeasndg` shows which are set.

## Still to build / do (open in main)

- [ ] **Stock ~15–20 Easy tasks** across Art, Writing, Testing, Level Design (#186: staging had 4
      Easy public ToDo tasks, mostly Code).
- [ ] "Good first task" filter or badge on the board / Open Work (not built).
- [ ] Email sign-up loses the return page: `emailConfirmRedirectUrl()` always goes to `/dashboard`.
- [ ] Live click-through on staging with a fresh account, incl. mobile width (#186 couldn't).
- [ ] Shrink `public/favicon.png` (352 kB) and remove unreferenced master PNGs (`public/images` is
      51 MB; 6 files over 1 MB under `spot_illustrations/`).
- [ ] Add `submit-contact-message` to `$Functions` in `scripts/apply-hardening.ps1` (code change,
      so future hardening runs redeploy it too; the manual deploy above covers launch).
- [ ] Small: Edge Functions import `esm.sh/@supabase/supabase-js@2` unpinned (14 imports);
      `recompute_idea_tag_usage` still callable by any member; client-side "Discord or email"
      check on the volunteer form; the Open Work card shows a raw board path.
- [ ] Go Public board: #36 (load test / plan limits), #37 (security), #39 (Get Involved audit) and
      #44 (FAQ) can be closed once the push and the apply steps above are done and checked.
