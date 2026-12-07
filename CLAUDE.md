# CLAUDE.md

Guidance for Claude Code (and other agents) working in this repo.

## What this is

The website for **Together Forge**, a community-funded indie game studio, live at
[togetherforge.net](https://togetherforge.net). It is the studio's community hub: public project
task boards people can claim work from (the active project is **Tether**), the Ideas board, the
**Get Involved** page (volunteer applications, ways to help), Open Questions, Polls, Showcase,
profiles/badges/Forge Marks, support/donations, and a public Transparency hub. Staff tools live in
the Moderator dashboard. See `README.md` for the product overview.

## Stack

- **Client:** React 19 single-page app, Vite 8, React Router 7, Tailwind CSS 3 (+ PostCSS/autoprefixer),
  framer-motion, lucide-react, react-markdown. Plain **JavaScript/JSX** (no TypeScript in `src/`).
  ES modules (`"type": "module"`).
- **Backend:** Supabase (Postgres + RLS, Auth incl. OAuth and MFA, Storage, Realtime, Edge Functions
  written in Deno TypeScript).
- **Payments:** Stripe (checkout, subscriptions, billing portal, webhooks) and a Ko-fi webhook for
  the Founder Runway.
- **Hosting:** Vercel (`vercel.json`, the `api/` serverless function, `VERCEL_GIT_COMMIT_SHA` in
  `vite.config.js`). `public/_headers` mirrors the same headers for Netlify/Cloudflare Pages.
- **Tests:** Vitest 4 + jsdom + Testing Library. **Lint:** oxlint (`.oxlintrc.json`).
- CI: `.github/workflows/ci.yml` on Node 22.

## Commands

All defined in `package.json` (scripts) or `.github/workflows/ci.yml`. Run from the repo root.

| Command | What it does | Source |
|---|---|---|
| `npm install` / `npm ci` | Install dependencies | README / CI |
| `npm run dev` | Vite dev server against the Supabase in `.env.local` | package.json |
| `npm run dev:staging` | Dev server in `staging` mode (uses `.env.staging`) | package.json |
| `npm run build` | Production build to `dist/` | package.json |
| `npm run build:staging` | Build in staging mode | package.json |
| `npm run preview` | Serve `dist/` with production security headers | package.json |
| `npm run lint` | oxlint | package.json |
| `npm test` | Vitest in watch mode | package.json |
| `npx vitest run` | Vitest single run (what CI uses) | ci.yml |

**Verification commands** (the CI job, run all three before handing work back):

1. `npm run lint`
2. `npx vitest run`
3. `npm run build`

Tests do not need `.env.local`: `vite.config.js` sets placeholder `VITE_SUPABASE_URL` /
`VITE_SUPABASE_ANON_KEY` for tests, and tests mock network calls.

Other repo tooling (not part of verification):

- `node scripts/staging-load-check.mjs`: read-mostly load probe against **staging only** (reads
  `.env.staging`, aborts if the URL is not staging). See `docs/STAGING_LOAD_CHECK.md`.
- `node scripts/staging-spike-test.mjs [--visitors 1500] [--ramp 180] [--mix before|after] [--signups N]`:
  launch-rush burst test, **staging only** (refuses any other URL). Writes heartbeat rows with
  `spiketest*` session keys and, with `STAGING_SERVICE_ROLE_KEY` set, temporary test accounts it
  deletes afterwards. Results in `.local/spike/`. See `docs/LAUNCH_SPIKE_PLAN.md`.
- `scripts/apply-staging-sql.ps1`: applies `supabase/sql` in order to the **linked** Supabase project.
- `scripts/apply-hardening.ps1 -Target staging|production`: applies hardening SQL and redeploys
  browser-facing Edge Functions. Staging first.
- `scripts/generate-tether-*-sql.mjs`: generate the Tether task-tree SQL from `src/data/tetherTaskTree*.js`
  (September snapshots; they no longer match the live board, use the export below instead).
- `node scripts/export-taskboard.mjs [--target staging|production]`: **read-only** export of the
  whole live Tether board (all items, descriptions, staff-only, deps, claim status) plus Open
  Questions/Polls to the git-ignored `.local/taskboard/` (`tether_board.md`, `tether_board.json`,
  `open_questions.md`). Default target production; staging goes to `.local/taskboard/staging/`.
  Safe to run whenever you need the real board.
- `node scripts/apply-taskboard-changes.mjs --target staging|production [--dry-run] <changes.json>`:
  turns a change list into one idempotent `supabase/sql/supabase_tether_board_changes_<id>.sql`,
  shows a dry-run summary, then applies it. Production is refused unless the same SQL was applied
  to staging. Never deletes items with claims or submissions (archives them). Format and rules:
  `docs/TASKBOARD_TOOLS.md`. Shared code in `scripts/lib/` (tested in `taskboardTools.test.js`).
- The Tether board is Tether game development only; completing a task there earns Tether credit.
  Never add general Together Forge tasks to it.

These touch real Supabase projects. Never run them unless the task explicitly asks (the read-only
export is the exception).

## Layout

```
src/
  main.jsx, App.jsx        app entry; routes (pages are lazy-loaded via lib/lazyPage.js)
  pages/                   one file per route; big pages split into pages/workspace/ (project
                           task board) and pages/moderator/ (staff dashboard tabs)
  components/              UI by feature (tasks/, ideas/, account/, support/, ui/ shared kit, ...)
  services/                all Supabase access (ideasService, tasksService, ...); tasks logic is
                           split under services/tasks/ (claims, review, rules, selects, ...)
  constants/               feature flags (*Enabled.js) and fixed copy/config
  utils/                   pure helpers (most have unit tests)
  hooks/, context/         shared React hooks and providers
  data/                    static/demo data, Tether task-tree definitions
  content/legal/           Terms, Privacy, Guidelines, Payments text
  lib/                     supabase client, error reporter, Turnstile, lazy page loader
  __tests__/               all unit/component tests (*.test.js / *.test.jsx)
api/og.js                  Vercel function: share-preview HTML for link-preview crawlers (vercel.json
                           rewrites: ideas, projects, profiles, then every other page). Page titles and
                           descriptions live in src/utils/routeMeta.js, shared by the app (RouteMeta,
                           usePageMeta) and api/og.js; edit copy there, not in pages
api/health.js              Vercel function: uptime-monitor health check (no DB; ?deep=1 checks
                           Supabase, edge-cached 60s). See docs/MONITORING_AND_BACKUPS.md
supabase/
  sql/                     hand-applied, idempotent SQL scripts (schema, RLS, RPCs, data fixes);
                           apply order and troubleshooting in supabase/sql/README.md
  functions/               Edge Functions (claim-task, create-checkout, stripe-webhook, kofi-webhook,
                           submit-volunteer-application, submit-concern-report,
                           submit-contact-message, idea-* AI tools, ...)
  functions/_shared/       shared Edge code (origin allowlist, auth, rate limiting, Turnstile, ...)
docs/                      staging isolation, Stripe setup/deploy, manual QA checklist, load check,
                           monitoring/alerts/backups (MONITORING_AND_BACKUPS.md), launch spike plan
public/                    static assets (the .webp images the site uses), boot.js, _headers
art/masters/               full-size PNG masters of public/images (not deployed)
security-headers.mjs       single source for CSP/security headers (dev, preview)
```

Loose root files (`TF_Guide.txt`, `Tether_Task_Breakdown_v0.6.txt`, `Vera.txt`, `body.txt`,
`build_tree.bat`) are notes, not part of the build. `.github/copilot-instructions.md` holds an old
schema snapshot and is out of date; trust `supabase/sql` instead.

## Supabase

- **Client:** `src/lib/supabase.js` creates the one shared client from `VITE_SUPABASE_URL` and
  `VITE_SUPABASE_ANON_KEY`. Its custom fetch makes sure PostgREST/Functions/Storage calls carry the
  user's JWT (not the anon key), so `auth.uid()` works in RPCs. Don't create other clients in `src/`.
- **Access goes through `src/services/*`.** Pages and components call services, not `supabase` directly.
- **Tables** (main ones): `profiles`, `ideas`, `comments`, `votes`, `idea_tags`, `projects`, `tasks`,
  `task_claims`, `task_dependencies`, `task_suggestions`, `task_scope_requests`, `open_questions`,
  `polls`/`poll_options`/`poll_votes`, `volunteer_applications`, `donations`, `forge_awards`,
  `forge_mark_ledger`, `user_badges`, `ai_token_*`, `conduct_*`, `traffic_*`, `edge_rate_limits`,
  `client_error_log`. Definitions are in `supabase/sql/*.sql`; there is no migrations folder and no
  local schema tooling in the repo.
- **Row Level Security:** tables are created with RLS enabled in their SQL scripts; anon/authenticated get only the grants
  they need, and privileged writes go through `security definer` RPCs or Edge Functions using the
  service role (e.g. task claims via `claim-task`, Get Involved / concern / Contact forms via their functions;
  Contact messages land in `contact_messages`, staff-read only).
  Staff checks use `is_staff()` / `is_project_staff()`. `task_claims` and `activity_log` use
  column-level SELECT grants (`supabase_claims_activity_lockdown.sql`): never select `notes`,
  `submission_evidence`, `review_feedback` or `metadata` from the client; use the
  `get_task_claim_private_details` / `list_my_activity` RPCs (`services/tasks/claimDetails.js`).
  When adding a table: enable RLS, write
  policies, add explicit grants, and keep it in an idempotent SQL file.
- **Security audit rules** (`supabase_security_audit_fixes.sql`, run last on every project):
  members never write `tasks`, `task_claims` or `activity_log` directly (RPCs only; direct writes
  are staff-only). `bug_reports.reporter_email` / `staff_notes` are not selectable: use
  `BUG_REPORT_COLUMNS`, never `select('*')`. An internal `security definer` function must be
  revoked `from public, anon, authenticated` (Supabase grants new functions to anon and
  authenticated by default) and granted only to `service_role`. Any RPC callable by members or
  anon must check the caller itself (`is_project_staff()`, `auth.uid()`), and must not let the
  caller pick thresholds that widen its effect.
- **Applying SQL:** scripts are run by hand (SQL Editor or `supabase db query --linked -f ...`),
  **staging first, then production**. Don't apply SQL to any project yourself unless asked.
- **Environments:** local/dev, staging (separate Supabase project + Stripe test keys) and production
  (main project + Stripe live keys) must never share keys or data. Read `docs/STAGING_ISOLATION.md`
  before touching env, payments or deploy config.

### Env vars and secrets

- Client env (only `VITE_*`, all public): templates `.env.example` (copy to `.env.local`),
  `.env.staging.example`, `.env.production.example`.
- Edge Function secrets: `supabase/.env.example` (copy to `supabase/.env` for local functions);
  hosted projects use `supabase secrets set`. Checklists: `supabase/.env.staging.example`,
  `supabase/.env.production.example`.
- Feature flags: `VITE_ENABLE_DONATIONS`, `VITE_ENABLE_RUNWAY`, `VITE_ENABLE_POLLS`,
  `VITE_ENABLE_CLAIMS`, `VITE_SPIKE_MODE` (forces rush mode, see below), `VITE_TURNSTILE_SITE_KEY` (client) mirrored by `ENABLE_*` / `TURNSTILE_SECRET_KEY`
  on the Edge side. Parsing lives in `src/constants/*Enabled.js` and `supabase/functions/_shared/`.
- **Never commit secrets.** `.env`, `.env.local`, `.env.staging`, `.env.production`, `supabase/.env*`
  are gitignored; don't read them into commits, logs or notes. Never put `sk_*`, `whsec_*`, the
  service_role key or any other secret in a `VITE_*` variable (it ships to the browser).

## Deployment

- The site is a static Vite build on Vercel. `vercel.json` sets security headers, cache headers,
  the `/projects/prototype-systems` redirect, crawler rewrites to `/api/og`, and the SPA fallback to
  `index.html`. How deploys are triggered is not documented in the repo; don't deploy unless asked.
- Edge Functions deploy with the Supabase CLI, e.g. `supabase functions deploy <name> --no-verify-jwt`
  (see `docs/STRIPE_WEBHOOK_DEPLOY.md` and `scripts/apply-hardening.ps1`). Origins allowed to call
  them are in `supabase/functions/_shared/origins.ts` plus `ALLOWED_ORIGINS`.
- Security headers must stay in sync across `security-headers.mjs`, `vercel.json` and
  `public/_headers`; `src/__tests__/securityHeaders.test.js` enforces this. If you add a third-party
  host (script, iframe, API), update all three.
- Before release or after auth/billing changes, use `docs/MANUAL_TEST_CHECKLIST.md`.

## Coding conventions

- Follow existing style: 2-space indent, single quotes, semicolons in `src/`, function components
  and hooks, Tailwind utility classes (theme in `tailwind.config.js`).
- New route pages are added in `App.jsx` with `lazyPage(() => import(...))`.
- Keep Supabase calls in a service; keep pure logic in `utils/` or `constants/` so it can be unit
  tested. Add tests in `src/__tests__/` (`describe`/`it` from vitest, mock the service or
  `../lib/supabase`), named after the module (`fooService.test.js`, `Component.test.jsx`).
- Feature flags follow the `*Enabled.js` pattern: parse env, default safely, test the parsing.
- Edge Functions: reuse `_shared/` helpers (origin check, auth, rate limit, Turnstile) rather than
  re-implementing them; fail closed.
- SQL files: idempotent (`create ... if not exists`, `create or replace`), comment the purpose at the
  top, note "run on staging first".
- Images: ship only the `.webp` in `public/images/`; keep the PNG master under `art/masters/images/`
  (same sub-path) so it is not deployed.
- User-facing copy is plain, calm and specific.
- Staff tools never render inline on public pages. Staff see pages exactly as visitors do and reach
  tools through a clearly labelled staff-only button (StaffToolsButton) or a Moderator dashboard tab.
  `components/ui/StaffToolsButton.jsx` renders nothing unless `visible` is true (fails closed) and
  either opens a staff-only drawer (children), links to a tool page (`to`) or runs an action
  (`onClick`, e.g. opening an existing form modal). The project task board's own staff review
  flows (`StaffToolsBar`) are the exception.
- Commit messages: a short imperative sentence (e.g. "Hide completed tasks on the Task Map by
  default"), no type prefixes.

## Performance-sensitive areas (heavy launch traffic expected)

- **Every visitor:** `TrafficBeacon` calls the `record_traffic_heartbeat` RPC on each page and then
  at the interval the server returns (`beat_ms`: 40 s normally, 90/180 s under load;
  `supabase_launch_spike.sql`). Keep it cheap.
- **Rush mode** (`src/utils/siteLoadMode.js`, hook `useSiteLoadMode`): turns itself on and off
  (Auto: visitors online pass a threshold or jump sharply; off after staying low for 30 min;
  `supabase_rush_mode_auto.sql`, checked in the existing 15 s heartbeat sweep, alerts to the
  watchdog's Discord channel, logged in `rush_mode_events`), with an Auto / On / Off control and
  thresholds in Moderator → Traffic (`site_load_settings`, delivered as `spike` in every heartbeat
  reply), or `VITE_SPIKE_MODE=true`. During rush mode 1 visitor in 4 still reports presence every
  5 min so Active now stays an estimate; don't remove that sample. It stops the heartbeat (one check every 5 min), slows the staff Active-now
  poll and skips the signed-in notices poll and page-change refresh. New per-visitor extras
  (polls, live counts) must check `isSpikeMode()` and switch off; pages, sign-up and Get Involved
  must never depend on it. Plan and launch-day checklist: `docs/LAUNCH_SPIKE_PLAN.md`.
- **Realtime:** only signed-in members open a Realtime socket. `Navbar.jsx` subscribes to their own
  `profiles` row (`id=eq.<uid>`) and `UserNoticesContext.jsx` to their own `dashboard_notices`.
  Never add an unfiltered channel or one for signed-out visitors: each open socket counts against
  the Supabase plan's concurrent Realtime connection limit.
- **Signed-in notices poll:** `UserNoticesContext.jsx` refreshes every 120 s (`NOTICES_POLL_MS`;
  Realtime covers dashboard notices) and on each page change (about 8 requests per refresh). Its services load on demand so they stay out of the first bundle;
  keep the app shell free of service imports that only signed-in members need.
- **Ideas listing:** `GameIdeas` uses the paginated `ideasService.getIdeasListingPage`. Its
  Trending sort reads the denormalized `ideas.trending_score`, refreshed hourly by pg_cron
  (`supabase_ideas_trending.sql`); never compute it per request from `votes`. The older
  `getIdeasListing()` (all ideas plus all comment ids, counted in JS) is still used by
  `contributorsService.js` and will grow with the tables.
- **Contributions:** the profile Contributions list pages through `list_public_contributions`
  (20 rows per "Show more", max 50) and the totals on profiles and All Contributors read the
  stored `profile_contribution_counts`, kept current by triggers (`supabase_contribution_counts.sql`).
  What counts lives in `src/constants/contributions.js` and `contribution_items()`; change both
  together (`contributions.test.js` checks they match). Never count contributions per page view.
  Draft ideas are private: they never appear in the list, the total or /contributors/all (same
  `lower(coalesce(status, '')) <> 'draft'` test as the ideas read policy).
- **Home stats:** `get_public_community_stats` reads a one-row cache refreshed every minute by
  pg_cron (`supabase_launch_spike.sql`); the client also keeps it 60 s per tab. Its `open_tasks`
  (claimable public tasks, `count_claimable_public_tasks()`) feeds Home › Happening now.
- **Home feed:** `communityStatsService.getHomeFeed` loads Recent Activity plus the Happening now
  newest idea (from the same ideas read) and current poll or open question (one or two small
  reads; none in rush mode), once per page view, kept 60 s per tab. No polling or Realtime.
  Row copy and fallbacks: `utils/happeningNow.js`.
- **Project ideas:** `getIdeasForProject` falls back to the newest `PROJECT_IDEAS_FALLBACK_LIMIT`
  project-linked ideas when the exact filter is empty; never scan the whole `ideas` table.
- **Edge Function cold starts:** `ai-token-status` showed multi-second tails in the staging load
  check; don't put Edge calls on the critical render path.
- **Connections:** the staging project allows 60 Postgres connections; don't open a new Supabase
  client per request in Edge Functions.
- Rate limits for Edge Functions are durable (`edge_rate_limits`, `_shared/rateLimit.ts`).
- Static caching is set in `vercel.json` (`/assets` immutable, `/images` 1 day + SWR). Route pages
  are code-split; `lazyPage` reloads once if a chunk is missing after a deploy.
- Background: `docs/STAGING_LOAD_CHECK.md` (findings and recommended pre-launch work).
