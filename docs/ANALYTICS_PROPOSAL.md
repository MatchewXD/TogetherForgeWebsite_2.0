# Proposal: visitor analytics and "Active now" off the main database (Forge #470)

Research and recommendation only: nothing in the code or the databases changes with this document.
Also covers the analytics half of Go Public item #43.

**Short answer.** Big sites don't write analytics into the database that serves their pages. The
browser sends small fire-and-forget events to a separate system built for heavy writes, and "who is
on right now" is counted there. Today every Together Forge visitor calls `record_traffic_heartbeat`
on the same Supabase Postgres that serves pages and sign-ups, which is why a rush hurts and why rush
mode exists. The recommendation is:

1. **Vercel Web Analytics** for pageviews, visitors, top pages, referrers, countries and devices
   (first-party script, cookieless, no CSP change, about $27/month at 10k visitors a day).
2. **A tiny "Active now" counter in Redis** (Upstash, through the Vercel Marketplace), fed by a
   `navigator.sendBeacon` ping to a Vercel function every 60 s. No Postgres writes per visitor.
3. **A public "online now" number on Home**, computed from that counter and served from Vercel's
   CDN cache (refreshed at most once a minute), so visitors only *read* a cached number. Shown only
   above a small floor so a quiet hour never looks empty (section 4a).
4. **Supabase keeps only history** (the existing daily rollup tables, frozen) and the rush-mode flag
   moves next to the counter. Rush mode stays as a safety valve, but it no longer protects the main
   database from analytics, because analytics no longer touches it.

Matt's requirements (note on #470, Dec 5, 8:26 PM): the Home "online now" counter is the main reason
for the traffic system, as social proof; keep it only if it's cheap and never loads our database,
otherwise remove it and show other signs of life; analytics only on a separate system, and on hold
if it would cause problems. Section 4a answers the first, section 4 the second.

Prices below were checked on the vendors' pages on Sat Dec 5, 2026 where marked "(checked)"; the
rest are from memory or third-party listings and say "verify" — check them before paying.

---

## 1. What the current system does (inventory)

### Pieces

| Piece | Where | What it does |
|---|---|---|
| `TrafficBeacon` | `src/components/traffic/TrafficBeacon.jsx`, mounted in `App.jsx` for every visitor | Calls `record_traffic_heartbeat` on each page change and then every `beat_ms` (40 s; 90 s / 180 s under load). Skips hidden tabs and the Moderator Traffic tab. |
| Session key | `src/utils/trafficSession.js` (`tf_traffic_sk` in localStorage, 30-min idle reset) | Anonymous visit id. **Also used by `lib/errorReporter.js`** (`log_client_error`), so it must stay. |
| Path cleaning | `src/utils/trafficPath.js` + SQL `sanitize_traffic_path` | Strips query strings and fragments (tokens, emails), caps length. |
| `record_traffic_heartbeat` RPC | `supabase_traffic.sql`, rewritten in `supabase_scale_prep.sql` and `supabase_launch_spike.sql` | Upserts `traffic_presence`; every 15 s (advisory lock) sweeps old presence, counts active, writes `site_load_settings.beat_ms/active_count` and a per-minute peak into `traffic_concurrent_samples`; inserts into `traffic_pageviews` on a page change. Returns `{ ok, spike, beat_ms }`. |
| Tables | `traffic_presence`, `traffic_pageviews`, `traffic_concurrent_samples`, `traffic_pageviews_daily`, `traffic_visitors_daily`, `site_load_settings` | Presence (one row per visitor), raw pageviews (90 days), per-minute peaks, daily rollups, the rush-mode row. |
| pg_cron `tf-traffic-rollup` | `supabase_launch_spike.sql` | Nightly: rolls raw pageviews older than 90 days into the daily tables and deletes them. |
| `get_traffic_active_now`, `get_traffic_report(range)` | same | Staff-only reads for the Traffic tab. |
| Moderator → Traffic | `src/components/moderation/TrafficPanel.jsx` | **Active now** (polled every 8 s, 60 s in rush mode); **Rush mode** card; range picker 1 h … Lifetime; cards **Unique visitors**, **Pageviews**, **Signed in**, **Guests**; chart of **concurrent** or **pageviews** over time; **Signed-in vs guest** split; **Pages** list (grouped by `traffic_page_bucket`). Report polled every 45 s. |
| Rush mode | `src/utils/siteLoadMode.js`, `hooks/useSiteLoadMode.js`, `RushModeCard.jsx`, `set_site_spike_mode` / `get_site_load_settings` | The switch is stored in `site_load_settings` and **delivered to browsers only through the heartbeat reply**. Also read by `UserNoticesContext.jsx` (stops the signed-in notices poll). `VITE_SPIKE_MODE` forces it at build time. |
| Spike test | `scripts/staging-spike-test.mjs` | Simulates heartbeats on staging. |

### Load it puts on Postgres

From `docs/LAUNCH_SPIKE_PLAN.md` (staging burst tests, Dec 5): about 10 heartbeat writes a second at
400 visitors on the site, 17/s at 1,500, 25/s at 4,500, even after the adaptive interval. Before
the interval change, heartbeats were the single most frequent request. Every one of them is a
PostgREST request plus a write on the same small instance that serves the Tether board and sign-ups.

### What Matt actually uses

I can't see dashboard usage from the repo, so this is a question for Matt (see section 6). From the
code and the launch plan, the things the Traffic tab exists for are: **Active now** (watching a
rush live), **Rush mode**, **visitors/pageviews over time**, **top pages**, and **signed-in vs guest**.
Things it does not have and Matt may want for launch: **referrers** (which video or streamer sent
people), **countries**, **devices**. Every option below adds those for free.

---

## 2. Assumptions for the cost numbers

Same as the launch plan: a visitor stays about **4 minutes** and views about **3 pages**.

| Scenario | Pageviews | On the site at once |
|---|---|---|
| **10k visitors a day** | ~30k/day, **~900k/month** | ~30 on average (10k × 4 min / 1,440 min), peaks maybe 100 to 200 |
| **5k visitors in 10 minutes** | ~15k in the spike | ~1,500 at the peak |

An "Active now" ping every 60 s: about 0.5 pings/s on an average 10k day (~1.3M/month); 25 pings/s
at a 1,500-visitor peak (~30k over a 20-minute rush).

---

## 3. Options compared

### 3a. Pageview analytics (history)

| | **Vercel Web Analytics** | **Plausible (cloud)** | **Umami Cloud** | **Umami self-hosted** | **PostHog** | **Cloudflare Web Analytics** |
|---|---|---|---|---|---|---|
| Cost at 10k/day (~900k events/month) | $0.03 per 1k events (checked) → **~$27/month**, billed as usage on Pro (counts against the Pro monthly usage credit) | No free tier; priced by pageview tier. ~1M tier roughly **$69 to $139/month** depending on plan (third-party listings: verify) | Pro **$20/month** for 1M events (checked) | Software free; a small server + its own Postgres/MySQL, **~$5 to $20/month**, plus our time to run and patch it | 1M events/month free, then ~$0.00005/event (checked) → **~$0** if limited to pageviews | **Free** |
| Cost of a 5k-in-10-min spike (~15k events) | **~$0.45** | **$0**: a one-month overage is not charged (checked); two months in a row asks for an upgrade | ~$0.45 if over the 1M (overage $0.00003/event, checked) | $0 extra, but **its database takes the spike** and must be sized for it | ~$0.75 if over 1M | $0 |
| Realtime "active now" | **No** (no live-visitor view or API found; checked docs) | **Yes**: "current visitors" on the dashboard; the realtime Stats API needs the Business plan (verify) | **Yes**: realtime view (checked) and API | Yes | Yes (live events view; verify the web analytics "live" count) | **No** |
| Privacy | Cookieless, daily-rotating request hash, no cross-day/cross-site tracking (checked) | Cookieless, no persistent identifiers (checked) | Cookieless | Cookieless; we hold the data | Uses cookies/localStorage by default; has a cookieless/memory persistence mode (verify); much broader product (session replay, autocapture) to keep switched off | Cookieless |
| Consent banner needed | No | No | No | No | Only if left in default mode | No |
| CSP / header changes | **None**: script is `/_vercel/insights/script.js` and events go to `/_vercel/insights/*` on our own origin | `script-src` + `connect-src` `https://plausible.io`, or a Vercel rewrite proxy to keep `'self'` | `script-src` + `connect-src` `https://cloud.umami.is` (or proxy) | Our analytics host in `script-src`/`connect-src` | `us.i.posthog.com` + `us-assets.i.posthog.com`, or a rewrite proxy | `script-src https://static.cloudflareinsights.com`, `connect-src https://cloudflareinsights.com` (checked) |
| Data in the Moderator page | Vercel dashboard; a Web Analytics **query API** exists (`/v1/query/web-analytics/`, bearer token) so a staff-only Vercel function could feed the Traffic tab later (plan availability: verify) | Dashboard; Stats API on Business | Dashboard + API | Dashboard + API + direct SQL | Dashboard + API | Dashboard; GraphQL Analytics API |
| Effort | **Smallest**: `npm i @vercel/analytics`, `<Analytics />` in `App.jsx`, enable in the Vercel project | Small (script tag or npm, CSP in 3 files) | Small (same) | Medium to large (hosting, backups, upgrades, sizing for spikes) | Medium (SDK config to stay cookieless and lean; bigger bundle) | Small, but not proxied through Cloudflare here, so the manual beacon only; data is sampled at high volume |
| Ad blockers | Some block `/_vercel/insights`; undercounts a little | Often blocked unless proxied | Often blocked unless proxied | Depends on host | Often blocked unless proxied | Often blocked |

### 3b. "Active now" off Postgres

| | **Redis presence counter (Upstash via Vercel Marketplace) + Vercel function** | **Use the analytics vendor's realtime** (Plausible / Umami) | **Supabase Realtime presence channel** | **Vercel Web Analytics query API, last 5 min** |
|---|---|---|---|---|
| How | Browser `navigator.sendBeacon('/api/presence', …)` every 60 s while visible. Function does `ZADD presence <now> <sessionKey>` and, for staff, `ZCOUNT` over the last 90 s. Per-minute peak kept in a small Redis hash with a TTL. | Read their "current visitors" number (dashboard, or API on the plan that has it) | A channel every visitor joins | Poll `visits/count` with a 5-minute window from a staff-only function |
| Cost at 10k/day | ~1.3M pings → ~3 to 4M Redis commands/month: **~$6 to $8/month** on pay-as-you-go (~$0.20 per 100k commands: verify). Function invocations sit inside Vercel Pro's included amount. | Included in that vendor's plan | Plan's Realtime quotas | Included |
| Cost at the spike | ~25 pings/s for ~20 min → ~100k commands: **~$0.20** | $0 | **Every signed-out visitor holds a socket**: 1,500 at the target, 4,500 at the stretch, against Pro's 500 included | $0 |
| Touches our Postgres | **No** | No | No (but uses the Realtime quota) | No |
| Freshness | ~60 to 90 s | Vendor's (Plausible: last 5 min) | Instant | Unknown ingestion delay (verify) |
| Fits CLAUDE.md rules | Yes (same origin, no socket, nothing for signed-out visitors beyond one beacon a minute) | Yes | **No**: "never add a channel for signed-out visitors" (each socket counts against the connection limit) | Yes, if it is fresh enough |
| CSP | None (`/api/presence` is same origin) | Vendor host | None new | None |
| Effort | Small to medium: one function, one Redis store, swap the beacon target | Smallest if we pick Plausible/Umami anyway | Rejected | Small, but unproven |

Supabase Realtime presence is ruled out by the repo's own rule and by cost at the stretch target.

---

## 4. Recommendation

**Vercel Web Analytics + a Redis "Active now" counter, with Supabase keeping only frozen history.**

Why this pair:

- **Nothing per-visitor touches Postgres.** Pageviews go to Vercel's collector; presence pings go
  to a Vercel function and Redis, both built for this write pattern and billed per use. The main
  database only serves pages, sign-ups and staff tools.
- **No new third-party host and no CSP change.** Vercel's script and endpoint are on our own
  origin, and so is `/api/presence`. `security-headers.mjs`, `vercel.json` and `public/_headers`
  stay as they are.
- **Privacy stays where it is today:** cookieless, no IP stored by us, no cross-day identity. The
  Privacy page already covers "pages visited"; we add one line naming Vercel as the analytics
  processor.
- **Cheap and predictable:** about $27 + $7 a month at 10k/day, well under a dollar for a 5k rush.
  We're already on Vercel Pro, and its spend management can cap it.
- **Small effort,** and the existing rush-mode plumbing moves over almost unchanged.

**Runner-up: Umami Cloud Pro ($20/month).** One product gives history *and* a realtime count, with
an API. Pick it instead if Matt would rather not run any presence code at all; the costs are a CSP
change in three files (or a rewrite proxy) and a third-party host. Plausible is the same idea but
more expensive at our volume and puts its realtime API on the top plan. PostHog is much more than
we need and is not cookieless by default. Cloudflare is free but has no realtime and we aren't
proxied through it. Self-hosted Umami just moves the database problem onto a server we'd have to
size for spikes.

**Will analytics cause problems for the site?** Not that we can find: the Vercel script is small,
loads after the page, runs on our own origin (no CSP change), never blocks rendering, and writes
nothing to Supabase. If it misbehaves, removing `<Analytics />` is a one-line revert, and the Vercel
toggle stops collection without a deploy. So it doesn't need to go on hold; if Matt prefers, step 1
can wait until after launch, since nothing else in this plan depends on it.

### 4a. The Home "online now" counter

**Today there is no such counter on Home.** The Home "community pulse" shows members, ideas
submitted, supporters and tasks completed from the cached `get_public_community_stats` (one-row
cache, refreshed by pg_cron every minute), plus the recent activity feed. "Active now" exists only
on the staff Traffic tab. So this is a new public feature, and it can be built so visitors never
write to our database:

1. **Counting** is the Redis presence counter from section 3b: one `sendBeacon` a minute per
   visible tab, to `/api/presence`, into Redis. Nothing reaches Postgres.
2. **Publishing:** a public `GET /api/online-now` function reads the count from Redis and replies
   `{ online, at }` with `Cache-Control: public, s-maxage=60, stale-while-revalidate=300`. Vercel's
   CDN serves every visitor the cached copy, so a rush of thousands costs about one function call
   and one Redis read a minute per region. If Redis is down, the stale copy keeps being served and
   the Home card simply hides the number.
3. **Showing it:** Home fetches it once on load (and maybe every 2 minutes while visible, skipped in
   rush mode via `isSpikeMode()`, per CLAUDE.md). Show "N people here now" only when N is at least
   a floor (say 5); below that show nothing, so a quiet night never advertises an empty site.
4. **Cost:** included in the ~$7/month Redis estimate, plus a few thousand cached function calls a
   day. Rush cost is flat because reads are cached.

If Matt picks **Umami Cloud** instead, the same `/api/online-now` function can read Umami's realtime
API once a minute (cached the same way), with no presence code of our own.

**If neither is wanted**, remove the idea of a live counter and lean on what is already cached and
cheap (all from the one-row Home stats cache, refreshed once a minute, so no per-visitor load):
members (already shown), **tasks completed this week** and **new members this week** (two more
columns in the existing cache), and the recent activity feed already on Home ("Sam claimed a task
2 min ago" reads as alive even when few people are online at once).

### Is rush mode still needed afterwards?

Only as a **safety valve**, not something to flip for every rush. Once the heartbeat is gone the
per-visitor extras left are: the presence beacon (now off Postgres) and the signed-in notices poll
(signed-in members only, a small share of a rush). Keep the switch so Matt can still:
stop presence pings if Redis costs or errors spike, and stop the signed-in notices poll if
Postgres is struggling for other reasons. Its delivery has to move, because today it rides on the
heartbeat reply (see step 4 below).

---

## 5. Migration plan

Each step ships on its own and can be checked on staging first. Supabase SQL follows the usual
rule: staging first, then production, outside a rush.

**Step 1. Add Vercel Web Analytics alongside the current system (1 to 2 weeks of overlap).**
- Enable Web Analytics on the Vercel project (and set a spend alert under Spend Management).
- `npm i @vercel/analytics`; render `<Analytics />` from `@vercel/analytics/react` next to
  `TrafficBeacon` in `App.jsx`, with a `beforeSend` that runs the URL through
  `sanitizeTrafficPath` (drop query strings and fragments, as today) and drops `/moderator` and the
  auth callback pages.
- Privacy page (`src/content/legal/privacyContent.js`): one line naming Vercel Web Analytics as a
  cookieless, aggregated analytics processor.
- Compare its daily visitors/pageviews with the Traffic tab for a week to see the ad-blocker gap.

**Step 2. Build the presence counter.**
- Add Upstash Redis through the Vercel Marketplace (env vars land in the Vercel project; nothing
  in `VITE_*`).
- `api/presence.js` (Vercel function): accepts `POST { k: sessionKey, s: signedIn }` from
  `sendBeacon`, validates the key format, rate-limits per key, `ZADD`s it with the current time,
  trims entries older than 10 minutes now and then, keeps a per-minute peak (`HSET` with a 14-day
  TTL) and a daily peak (kept 3 years), and replies `{ spike, beat_ms }` read from one Redis key.
  Same-origin only (check `Origin`), fail closed, never throw to the page.
- `api/traffic-live.js` (staff read): verifies the caller's Supabase JWT and staff role (one Auth
  check, cached briefly per token), returns `{ activeNow, signedIn, guests, perMinute[] }`, and
  sets/clears the rush flag in Redis on a staff POST.
- Tests for both functions with a mocked Redis, in `src/__tests__/` like the rest.

**Step 3. Point the browser at the new counter.**
- `TrafficBeacon` sends `navigator.sendBeacon('/api/presence', …)` (or `fetch` with `keepalive`)
  every 60 s while the tab is visible, and stops calling `record_traffic_heartbeat`.
- `siteLoadMode.applyHeartbeatReply` reads the same `{ spike, beat_ms }` from the new reply, so
  `useSiteLoadMode`, `UserNoticesContext` and `VITE_SPIKE_MODE` keep working unchanged.
- `trafficSession.js` stays (error reports use it).

**Step 4. Change Moderator → Traffic.**
- **Active now** and the **concurrent** chart (last 14 days per minute, then daily peaks) come from
  `/api/traffic-live`. Polling can stay at 8 s: it reads Redis, not Postgres.
- **Rush mode** card calls `/api/traffic-live` to flip the Redis flag.
- **Pageviews, unique visitors, top pages, referrers, countries, devices:** a clear "Open in
  Vercel Analytics" link at first. Later, if wanted, a staff-only function can pull the headline
  numbers and top pages from the Web Analytics query API into the same cards.
- **Signed in vs guest:** Vercel Web Analytics can't split pageviews by sign-in on its own (custom
  event properties are limited on Pro). Use the presence counter's `s` flag for the live split, and
  a daily HyperLogLog per group in Redis (`PFADD`) for "signed-in visitors per day". Or drop the
  split if Matt doesn't use it (question below).
- **Lifetime / long ranges before the switch:** read once from the frozen Supabase daily tables
  (staff only, rare), shown as "before <date>".

**Step 4b. Home "online now" (section 4a).**
- `api/online-now.js` (CDN-cached public read) and a small Home card behind the floor, with tests
  for the floor/hide logic and the cache headers.

**Step 5. Remove the per-visitor work from Supabase** (one idempotent SQL file, e.g.
`supabase_traffic_retire.sql`, staging first):
- Run a final `rollup_traffic_pageviews(0)` so every raw pageview lands in the daily tables.
- `revoke execute on function record_traffic_heartbeat(...) from anon, authenticated`; leave the
  function in place for one release so old open tabs fail quietly (the client already swallows
  errors), then drop it.
- `cron.unschedule('tf-traffic-rollup')`.
- Drop `traffic_presence` and `traffic_pageviews` (after the final rollup) and
  `traffic_concurrent_samples` (or keep it read-only as history; it's small).
- **Keep** `traffic_pageviews_daily`, `traffic_visitors_daily` (history) and
  `get_traffic_report` for the "before" view, or export them to a CSV and drop them too.
- `site_load_settings` and `set_site_spike_mode` / `get_site_load_settings` go once the flag lives
  in Redis. Keep the SQL-Editor fallback in the docs: with the flag in Redis, the equivalent is the
  Upstash console (`SET tf:spike 1`), and `VITE_SPIKE_MODE` remains the build-time fallback.
- Update `CLAUDE.md` (performance section), `docs/LAUNCH_SPIKE_PLAN.md`, `supabase/sql/README.md`,
  and retire the heartbeat part of `scripts/staging-spike-test.mjs` (point it at a preview deploy's
  `/api/presence` instead, if we still want to load-test the counter).

**Rough effort:** step 1 is under an hour; steps 2 to 4 are one task of about a day with tests;
step 5 is a short SQL task plus docs.

---

## 6. Questions for Matt

1. Which parts of the Traffic tab do you actually look at? Especially: the **signed-in vs guest**
   split, and **Lifetime** history from before the switch. If neither, steps 4 and 5 get simpler.
2. Is it fine for the pageview history (top pages, referrers, countries) to live in the Vercel
   dashboard behind a link at first, with only Active now and Rush mode on the Moderator page?
3. Vercel analytics (+ a small Redis counter we own) or Umami Cloud (one third-party product with
   its own realtime view, one CSP change)? This proposal recommends the first.
4. Home "online now": what floor below which the number is hidden (5? 10?), and should it refresh
   while the page is open or only on load?
5. OK to add Upstash Redis through the Vercel Marketplace (a new paid-by-use service, ~$7/month)?

## Sources

- Vercel Web Analytics pricing (checked Dec 5, 2026): https://vercel.com/docs/analytics/limits-and-pricing
- Vercel Web Analytics overview, cookieless visitor hash: https://vercel.com/docs/analytics
- Vercel Web Analytics API: https://vercel.com/changelog/web-analytics-api
- Plausible plans and overage policy: https://plausible.io/docs/subscription-plans , https://plausible.io/
- Umami Cloud pricing: https://umami.is/pricing
- PostHog pricing: https://posthog.com/pricing
- Cloudflare Web Analytics limits and CSP: https://developers.cloudflare.com/web-analytics/limits/ ,
  https://developers.cloudflare.com/fundamentals/reference/policies-compliances/content-security-policies
- Current system: `supabase/sql/supabase_traffic.sql`, `supabase_scale_prep.sql`,
  `supabase_launch_spike.sql`, `docs/LAUNCH_SPIKE_PLAN.md`
