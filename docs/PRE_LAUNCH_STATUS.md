# Pre-launch status (Forge #449, Dec 5 2026; Email section added by #461)

One list of what is really left before going public. Checked from git, the Forge Desk reports of
#150, #168, #185, #186, #223, #245, #352, #370, #422, and read-only queries against **staging**.
Production was **not** checked (see "Matt: decide / check").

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

**Order (do not skip ahead):** 1. merge the branch below → 2. apply/deploy on **staging** → 3.
apply/deploy on **production** (including the #422 Contact SQL and Edge Function) → 4. **only then
push `main`**. Pushing first ships a Contact page whose backend doesn't exist yet.

## Matt: merge

- [ ] **Push `main` — last, after the production steps in "Matt: apply / deploy".** Local `main` is
      16 commits ahead of `origin/main`. `origin/main` only has #150 and #168 (plus your Nov 19 fix
      `f052463`). Everything from #185 onward (#185, #186, #223, #245, #352, #370, #422) is **not on
      GitHub and not deployed**. If you push before the #422 production steps, the Contact page will
      show "could not be sent".
- [ ] **Merge `claude/task-353-ignore-worktrees`** (1 commit, not merged). It keeps `.worktrees/`
      (where Forge Desk's merge worktree now lives) out of vitest, oxlint, the dev watcher and git.
      Without it a vitest run from the repo folder may also run the merge worktree's copy.
- Other `claude/*` branches are all merged and can be deleted.

## Matt: apply / deploy (staging first)

Run from `E:\Coding\TFWebsite_2`. Order matters.

**Staging** (verified missing on staging today):

```powershell
supabase link --project-ref qoriotympchrtxhjcfux
# 1. #370 founder-pay essay text (upserts by slug). It re-adds a public read policy on
#    founders_thought_likes, so it must run BEFORE the votes lockdown.
supabase db query --linked -f supabase/sql/supabase_founders_thoughts.sql
# 2. #223 votes / likes lockdown (staging anon can still read `votes` today)
supabase db query --linked -f supabase/sql/supabase_votes_likes_lockdown.sql
# 3. #245 Trending score + hourly pg_cron job (column, function and cron job all missing)
supabase db query --linked -f supabase/sql/supabase_ideas_trending.sql
# 4. #185 indexes (both missing; briefly blocks writes on two tables, run outside traffic)
supabase db query --linked -f supabase/sql/supabase_launch_traffic_indexes.sql
# 5. #422 Contact (table + function missing; Edge Function not deployed)
supabase db query --linked -f supabase/sql/supabase_contact_messages.sql
supabase functions deploy submit-contact-message --no-verify-jwt --project-ref qoriotympchrtxhjcfux
# optional: supabase secrets set CONTACT_FROM_EMAIL=... --project-ref qoriotympchrtxhjcfux
# 6. Transparency published expenses (table + RLS; needs is_staff(), already live). Without it
#    the Financial dashboard's spending list stays empty and the staff "Published expenses"
#    tool can't save. Place in the full apply order: supabase/sql/README.md step 43d.
supabase db query --linked -f supabase/sql/supabase_studio_published_expenses.sql
```

Then on staging (`npm run dev:staging`): as staff, open `/transparency` → "Staff · Published
expenses", add and archive a test expense (it shows in the Financial dashboard while published);
send a Contact message and see it in `/moderator?tab=contact`
and the contact@ inbox; check Ideas votes / Trending, comment likes, showcase likes, Founders
Thoughts likes, Open Questions supports. Each SQL file ends with verify queries.

- [ ] Staging Decision Log row "Studio support builds projects, not founder pay" still has the old
      "family" wording: edit it on `/transparency` as staff ("Staff · Decision logs" button). The seed SQL
      won't update it (it only seeds an empty table).

**Production** (state unknown, see below), same order:

```powershell
supabase link --project-ref lbstantgrrrupzeasndg
# Only if not applied yet (origin/main already has the site code they need):
supabase db query --linked -f supabase/sql/supabase_claims_activity_lockdown.sql
supabase db query --linked -f supabase/sql/supabase_security_audit_fixes.sql
# Then the same six steps as staging:
supabase db query --linked -f supabase/sql/supabase_founders_thoughts.sql
supabase db query --linked -f supabase/sql/supabase_votes_likes_lockdown.sql
supabase db query --linked -f supabase/sql/supabase_ideas_trending.sql
supabase db query --linked -f supabase/sql/supabase_launch_traffic_indexes.sql
supabase db query --linked -f supabase/sql/supabase_contact_messages.sql
supabase functions deploy submit-contact-message --no-verify-jwt --project-ref lbstantgrrrupzeasndg
supabase db query --linked -f supabase/sql/supabase_studio_published_expenses.sql
```

**Only now** push `main` (this is the site deploy). Then fix the production Decision Log row the
same way as on staging.

## Matt: decide / check

- [ ] **Production state.** My read-only existence check on production was blocked by the
      permission system, so I don't know which SQL is applied there. Quick check in the production
      SQL Editor:
      ```sql
      select to_regprocedure('public.get_task_claim_private_details(uuid[])') is not null as s150,
             exists(select 1 from pg_proc where proname = 'claim_auto_release_caller_trusted') as s168,
             exists(select 1 from pg_proc where proname = 'get_comment_like_counts') as s223,
             exists(select 1 from pg_proc where proname = 'refresh_idea_trending_scores') as s245,
             to_regclass('public.contact_messages') is not null as s422;
      ```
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
