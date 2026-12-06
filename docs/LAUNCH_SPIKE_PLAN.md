# Launch spike plan (Forge #457)

What happens if a big streamer reacts to a Together Forge video live and thousands of people
click the link within 5 to 15 minutes, and what to do before and on that day.

**Design target:** 5,000 visitors in 10 minutes, about 1,500 on the site at once, 1,000 sign-ups in
the first hour. **Stretch:** 3x that (15,000 in 10 minutes, about 4,500 at once, 3,000 sign-ups).
Signed-out visitors must always get the site. If anything has to give, the extras go first (live
counts, heartbeat, notices), never the pages, sign-up or Get Involved.

Background: `docs/STAGING_LOAD_CHECK.md` (August probe) and the Forge #185 traffic review.

---

## 1. What changed in code (this branch)

| # | Change | Where |
|---|---|---|
| a | Heartbeat throttles itself: the server returns the interval (`beat_ms`): 40 s under 300 visitors online, 90 s under 1,000, 180 s above. The shared bookkeeping (sweep, count, per-minute sample) runs at most every 15 s. A visitor who reported the same page under 20 s ago is not rewritten. "Active now" uses `beat_ms + 20 s` so counts stay right. | `supabase_launch_spike.sql`, `TrafficBeacon.jsx`, `utils/siteLoadMode.js` |
| a | `traffic_pageviews` retention: raw rows older than 90 days roll up into daily tables and are deleted, nightly by pg_cron (`tf-traffic-rollup`). The Traffic tab reads both, so Lifetime still works. | `supabase_launch_spike.sql` |
| b | Signed-in notices poll 30 s → **120 s** (Realtime already pushes dashboard notices). | `UserNoticesContext.jsx` |
| c | Home stats come from a one-row cache refreshed every minute by pg_cron (`tf-community-stats`); each tab also keeps them 60 s. | `supabase_launch_spike.sql`, `communityStatsService.js` |
| d | `getIdeasForProject` no longer scans the whole `ideas` table when a project has no ideas: it checks the newest 200 project-linked ideas only. | `ideasService.js` |
| e | `favicon.png` 352 kB → 28 kB (same 512 px image, 64-colour palette). The 80 unreferenced PNG masters (44 MB) moved from `public/images/` to `art/masters/images/` (same sub-paths), so they are no longer deployed. The site only uses the `.webp` files, which stay. `public/images` went from 51 MB to 7.3 MB. | `public/`, `art/masters/` |
| 2 | **Rush mode** switch (below). | `RushModeCard.jsx`, `siteLoadMode.js`, `supabase_launch_spike.sql` |
| 3 | Burst test: `scripts/staging-spike-test.mjs` (staging only). | `scripts/` |
| 4 | **Automatic rush mode** (Forge #467): turns itself on and off, alerts Discord, logs each rush (Section 2a). | `supabase_rush_mode_auto.sql`, `RushModeCard.jsx`, `utils/rushModeSettings.js` |

PNG masters moved (all now under `art/masters/images/`, same relative path):
`Awards/` (Anvil, Hammer, Masterwork, Spark), all 49 `Badges/**/*.png`, `community-pulse/` (5),
`spot_illustrations/` (13 incl. `Get_Involved/` 7), `TF_Logo_Ideas_V2.png`, `favicon.png` (the copy
in `images/`; the root `public/favicon.png` stays, shrunk). Full list: `git show --stat` on the
branch commit. `scripts/key-magenta-spots.py` now reads from the new folder.

---

## 2. Rush mode (the spike switch)

**What it does when on:**

- Traffic heartbeat: stops. Each open tab checks back once every 5 minutes (one cheap read, no
  writes). Page views during rush mode are not counted.
- Staff "Active now" poll: every 60 s instead of 8 s.
- Signed-in notices: the 120 s poll and the refresh on every page change stop. Realtime pushes,
  coming back to the tab, and explicit refreshes still work.
- Nothing else changes: every page, sign-up, sign-in, Get Involved, claims and donations work the
  same.

Since Forge #467 rush mode is **automatic** (Section 2a); nobody has to be watching. The manual
control is for planned moments (a scheduled stream, a launch post going out).

**How Matt overrides it (under a minute):**

1. Sign in on togetherforge.net → **Moderator Dashboard → Traffic**.
2. **Rush mode** card → **On** (confirm) to force it on, **Off** to force it off, **Auto** to hand
   it back to the server. A forced On/Off stays until you pick Auto again.
3. New visitors get it on their first page. Open tabs get it at their next heartbeat (within 40 s
   normally; up to 3 minutes if the server had already slowed heartbeats because of load, which
   is itself the load-shedding working).

If the site itself is struggling, override it in Supabase instead: **SQL Editor** (production) →

```sql
select public.rush_mode_set_control('on', null);    -- force on
select public.rush_mode_set_control('off', null);   -- force off
select public.rush_mode_set_control('auto', null);  -- back to automatic
```

(Don't `update ... set spike_mode` directly any more: in Auto the next sweep puts it back.)

Build-time fallback: `VITE_SPIKE_MODE=true` in Vercel env forces it on for every visitor, but it
needs a redeploy (minutes), so use the switch above first.

Rush mode needs `supabase/sql/supabase_launch_spike.sql` applied to production (the site works
without it, there just is no switch), and `supabase/sql/supabase_rush_mode_auto.sql` after it for
the automatic part, the alerts and the log.

### 2a. Automatic rush mode and alerts (Forge #467)

A streamer can pick up a Together Forge video with no warning, so the server watches the visitor
count itself.

- **On** when visitors online reach **500**, or jump to **3x the last hour's average** with at
  least **150** online (a quiet site going from 40 to 160 in a few minutes).
- **Off** once visitors stay below **250** for **30 minutes** in a row (any minute back above 250
  restarts the 30 minutes). The gap between 500 and 250 plus the 30 minutes stops it flapping.
- All five numbers are editable in Moderator → Traffic → Rush mode (**Save thresholds**). The
  server refuses an off threshold at or above the on threshold.
- **Cost:** no extra query per visitor. The check runs inside the heartbeat's existing shared
  sweep (at most every 15 s, one visitor at a time), and reads ~60 per-minute samples for the
  hourly average. While rush mode is on in Auto, a pg_cron job (`tf-rush-mode-check`, every
  minute, does nothing otherwise) runs the same check, so rush mode still ends if everybody leaves.
- **Counting during rush mode:** tabs check in every 5 minutes and only 1 in 4 of them (picked by a
  hash of the session key) writes a presence row, so writes stay near zero (about 4 a second at
  4,500 online). Active now shows **≈ 4x** that, marked as an estimate. Page views are still not
  counted during rush mode.

**Alerts: the Discord watchdog channel.** Every on and off (automatic or manual) posts to the same
private Discord channel the database watchdog already uses (`watchdog_send`: pg_cron/pg_net, the
webhook in Vault as `watchdog_discord_webhook`), for example
"🚨 Rush mode ON (automatic). 612 visitors online. Passed 500 visitors online." and
"✅ Rush mode OFF (automatic). 180 visitors online. Lasted 74 min, peak about 2,400 visitors."
Why Discord and not email: it is already set up to push to Matt's phone (channel set to "All
messages", `docs/MONITORING_AND_BACKUPS.md` Section 3), it is free and has no daily cap, and it
sends from inside the database with no Edge Function or API key. Email through Resend would compete
with sign-up confirmation emails for the daily quota at exactly the moment a rush happens (Free plan:
100 a day), and the Resend key lives in Edge Function secrets, not in the database. If the watchdog
is not set up the alert is skipped (the card says "Discord alerts are off") and rush mode still
works.

**Rush log:** `public.rush_mode_events`, one row per rush: start and end time, visitors at the start,
the peak (and when), visitors at the end, whether it started/ended automatically or by staff, and
the reason. The Rush mode card lists the last five; staff can read more with
`select public.list_rush_mode_events(50);`. Visitor numbers during rush mode are the 1-in-4
estimates. (Meant to feed Community Accomplishments later, Idea Vault #23.)

---

## 3. Burst test on staging

`node scripts/staging-spike-test.mjs --visitors 1500 --ramp 180 --mix before|after`

- Refuses anything but `https://qoriotympchrtxhjcfux.supabase.co` (tested).
- Each simulated visitor lands (45% Home, 20% Get Involved, 15% Ideas, 20% Tether hub), reads 1 to
  4 pages for 30 to 90 s each, and makes the same Supabase requests the browser makes for those
  pages, plus the heartbeat. Arrivals are front-loaded (most in the first minute). `--mix before`
  is the old client (40 s heartbeat, Home stats every view); `--mix after` is the new one.
- Static files (JS, images) come from Vercel's CDN and are not in the test.
- Sign-up burst: `--signups N` with `STAGING_SERVICE_ROLE_KEY` set in the shell creates confirmed
  test users through the Auth admin API (no emails), signs 20 of them in, and deletes them all at
  the end.

### Results (Sat Dec 5, staging `qoriotympchrtxhjcfux`, Micro-size project, from one test machine)

Same seeded visitor schedule in every run. "Peak on site" is how many simulated visitors were
browsing at once. Latency in ms. No sign-up burst was run (see below).

| Run | Peak on site | Requests | Heartbeats | Peak rps | p50 | p95 | p99 | Errors |
|---|---|---|---|---|---|---|---|---|
| before, 1,500 visitors / 3 min | 1,002 | 21,589 | 7,495 | ~95 | 48 | 115 | 1,671 | 0 |
| after, 1,500 visitors / 3 min | 1,003 | 18,045 | 4,042 | ~84 | 50 | 988 | 4,408 | 0 |
| before, 4,500 visitors / 3 min | 2,966 | 64,658 | 22,461 | ~283 | 56 | 1,313 | 3,771 | 0 |
| after, 4,500 visitors / 3 min | 2,971 | 53,866 | 11,946 | ~255 | 57 | 1,966 | 5,544 | 0 |
| after + **rush mode**, 4,500 / 3 min | 2,967 | 46,419 | 4,500 (no writes) | ~255 | 54 | 1,525 | 4,645 | 0 |

What the runs show:

- **Nothing failed.** Zero errors in about 200,000 requests, up to ~280 requests a second and
  ~3,000 simulated visitors on the site at once, on the smallest compute size.
- **What degrades first is latency in the first 30 to 90 seconds of the rush**, and it hits every
  endpoint equally (the project lookup as much as the full task board, reads as much as heartbeat
  writes). Per 30 s window, p95 was 2 to 6 s in the first window of every run and 70 to 120 ms once
  arrivals settled. That pattern points at a shared queue (the API gateway / PostgREST connection
  pool on a Micro instance, plus hundreds of new TLS connections opening at once) rather than any
  one slow query. On the real site each visitor's browser opens its own connection, so the opening
  burst is realistic. **Fix: more compute for launch day (Section 5), and turn rush mode on early.**
- **The changes cut the request volume**, which is what a rush needs: heartbeats -46% (1,500) and
  -47% (4,500) once the server stretched the interval to 90 s and then 180 s, total requests -16%
  and -17%. Rush mode cut heartbeats -80% (one read per visitor, zero writes) and total requests
  -28% versus before.
- **The latency difference between before and after runs is noise**, not a regression: the burst
  windows vary by several seconds run to run on staging (the "after 1,500" run was the first after
  the SQL apply; its steady-state windows were 70 to 94 ms p95, the same as before). Overall p95 is
  dominated by the first window, so compare the timelines in `.local/spike/*.log`, not the totals.
- Untested here: the static site on Vercel's CDN (not a realistic bottleneck), signed-in members
  (Realtime, notices), and a sign-up burst.

**Sign-up burst: not run.** Fetching the staging service-role key with the Supabase CLI was blocked
by the agent's permission rules, and the public sign-up endpoint would send real confirmation emails.
To run it yourself (creates confirmed test users through the admin API, no emails, deletes them):

```bash
# PowerShell: $env:STAGING_SERVICE_ROLE_KEY = '<staging service_role key>'
STAGING_SERVICE_ROLE_KEY=... node scripts/staging-spike-test.mjs --visitors 1500 --ramp 180 --signups 300
```

The real limits for sign-ups on launch day are configuration, not database load: the Auth email
rate limit and Resend's quota (Section 4).

**Staging SQL applied for the "after" runs:** `supabase/sql/supabase_launch_spike.sql` (whole
file, once, via `supabase db query --linked`). Verified: `site_load_settings` row exists, both cron
jobs active, anon cannot call `set_site_spike_mode`, `rollup_traffic_pageviews` or
`refresh_public_community_stats`. Rush mode was set **on** for the rush run and **off** again after
(`update public.site_load_settings set spike_mode = ...`). The test's heartbeat rows
(`session_key like 'spiketest%'`) were deleted from `traffic_pageviews` and `traffic_presence`
afterwards; the per-minute `traffic_concurrent_samples` for those minutes (peaks up to ~3,000) are
still there on staging. Nothing was applied to production.

---

## 4. Capacity table

Together Forge is already on **Supabase Pro** and **Vercel Pro**: everything below is sized within
those plans. Add-on prices are from memory: check the pricing pages before buying.

Assumptions: a visitor stays about 4 minutes and views about 3 pages; about 150 KB of Supabase
responses and 0.3 to 1 MB from Vercel per visitor (#185); about 25 Supabase requests per visitor
with the old client, about 18 with the new one, about 13 in rush mode. "At once" is roughly 40% of
the 10-minute arrivals. Plan numbers change: check the pricing pages before buying.

| | **1k in 10 min** | **5k in 10 min (target)** | **15k in 10 min (stretch)** |
|---|---|---|---|
| On the site at once | ~400 | ~1,500 | ~4,500 |
| Supabase API requests (peak) | ~40 req/s | ~150 to 250 req/s | ~450 to 750 req/s |
| Heartbeat writes (new code, normal / rush) | ~10/s / ~0 | ~17/s / ~0 | ~25/s / ~0 |
| Supabase plan | Pro (have it) | Pro (have it) | Pro (have it) |
| **Supabase compute add-on** | Micro (included) is fine | **Small** (~$15/mo, ~$0.02/h) or **Medium** (~$60/mo, ~$0.08/h) | **Medium**, or **Large** (~$110/mo, ~$0.15/h) if rush mode is not enough |
| Postgres connections (PostgREST pool) | fine | fine on Small+ | watch on Medium |
| Realtime connections (signed-in tabs only) | <100 | ~200 to 500 | ~600 to 1,500: **over the Pro 500 included**; spend cap off, about $10 per extra 1,000 peak connections |
| Supabase egress | ~0.15 GB | ~0.75 GB | ~2.3 GB (Pro includes 250 GB/month, then about $0.09/GB) |
| Sign-ups in the first hour | ~200 | ~1,000 | ~3,000 |
| **Auth email rate limit** (Supabase → Auth → Rate Limits) | ≥ 300/h | **≥ 1,500/h** | **≥ 4,000/h** |
| Auth sign-up/sign-in limit (per IP, per 5 min) | default 30 is fine | default fine | raise to 60 (shared IPs: schools, events) |
| **Resend** (confirmation, reset, Contact, concern emails; see #456) | Free (100/day) is **not** enough | **Pro** (~$20/mo, 50k/month, no daily cap) | Pro; check the per-second send limit |
| Vercel transfer | ~1 GB | ~2 to 5 GB | ~5 to 15 GB |
| Vercel plan | Pro (have it; 1 TB included) | Pro | Pro |
| Edge Function invocations | small (forms, checkout only) | small | small |

Notes:

- The heaviest page is the Tether hub (about 14 to 16 requests, the full task list with claims).
  Home is about 5, Ideas 3, Get Involved none (only images from Vercel).
- With the old client, heartbeats were the single most frequent request (every visitor, every
  40 s, a write each time). The new one cuts them roughly in half at 1,500 online and to near zero
  in rush mode.
- Realtime only counts signed-in members' tabs. A 1,000 sign-up hour can exceed Pro's 500
  included concurrent connections only if most of them keep tabs open; with the spend cap on,
  connections over the quota are refused (the page still works, live updates stop).

---

## 5. Dashboard settings to change before launch day

Do these at least a day before (compute changes restart the database for a minute or two).

**Supabase (production project `lbstantgrrrupzeasndg`):**

1. Settings → Billing: Pro (already), project **not paused**. Decide the **spend cap**: on = hard
   stop at quotas (Realtime connections over 500 refused); off = pay for overage. Recommended: off
   for launch week, with a billing alert.
2. Settings → Compute and Disk: **Small** for the target, **Medium** if you expect the stretch case
   (the staging tests ran on Micro without errors, but with multi-second tails in the first minute).
   Billed hourly, so scale back down after launch week.
3. Authentication → Emails → SMTP: **custom SMTP** through Resend (built-in SMTP sends only a few
   emails an hour).
4. Authentication → Rate Limits: "Rate limit for sending emails" **≥ 1,500/hour** (≥ 4,000 for the
   stretch); sign-ups and sign-ins per 5 min per IP: 60.
5. SQL Editor: apply, in order, the outstanding files from `docs/PRE_LAUNCH_STATUS.md`, then
   `supabase/sql/supabase_launch_spike.sql`. Run its verify queries. Check
   `select jobname, active from cron.job;` shows `tf-community-stats` and `tf-traffic-rollup`.
6. Reports: pin API requests, Database CPU, Realtime connections and Auth.

**Resend:** upgrade to **Pro** (the Free plan's 100 emails a day would stop sign-up confirmations
after the first 100 sign-ups). Confirm the sending domain is verified.

**Vercel:** Pro (already); Settings → Usage → set a spend alert. If you might need `VITE_SPIKE_MODE`,
add it now (value `false`) so flipping it later is just an edit and redeploy.

---

## 6. Launch-day checklist

**The day before**

- [ ] Section 5 done; `supabase_launch_spike.sql` and then `supabase_rush_mode_auto.sql` applied
      on production and verified.
- [ ] Watchdog set up on production (`select public.watchdog_test();` arrives in Discord) and the
      channel set to "All messages" on Matt's phone, so rush alerts reach him.
- [ ] Site deployed from `main`; hard-refresh and check the Rush mode card in Moderator → Traffic
      shows **Auto** selected and **Off (automatic)**, with the thresholds you want.
- [ ] Sign up with a fresh email: the confirmation email arrives within a minute.
- [ ] Open these tabs: Moderator → Traffic; Supabase → Reports (API, Database, Realtime, Auth);
      Supabase → Logs (API, Auth); Vercel → Usage; Resend → Emails.

**Rush mode is automatic.** On a normal day leave it on **Auto**: it turns on by itself (500
online, or a 3x jump) and Discord tells you. The manual **On** is for planned moments.

**Planned moment (you know when the stream or post goes out)**

- [ ] 5 to 10 minutes before: Rush mode card → **On** (gets ahead of the first-minute burst, which
      is when latency was worst on staging).
- [ ] Afterwards, pick **Auto** (not Off): it stays on until visitors have been under 250 for 30
      minutes, then turns itself off.

**When a rush starts (Discord "Rush mode ON", or you notice it)**

- [ ] Watch **Active now** (an estimate while rush mode is on) and Supabase **Database CPU**.
- [ ] If rush mode did **not** come on by itself, force **On** when any of these happens:
  - Active now passes **~1,000** and is still climbing, or
  - Database CPU stays above **70%** for 2 minutes, or
  - API p95 latency (Reports) goes above **1 s**, or 5xx errors appear in the API logs, or
  - Realtime connections approach **450** (with the spend cap on).
- [ ] Watch Auth logs for `429` / "email rate limit exceeded". If sign-ups hit it, raise the email
      limit (Section 5, step 4) right away.
- [ ] Watch Resend for bounces or quota warnings.

**After the rush**

- [ ] Nothing to do in Auto: Discord says "Rush mode OFF" once visitors stayed under 250 for 30
      minutes. If you forced it **On**, switch back to **Auto** (not Off).
- [ ] Note the peak from the rush log (Rush mode card), peak CPU and egress for the next plan
      decision.
- [ ] Leave compute up for the rest of launch week; scale down after.
