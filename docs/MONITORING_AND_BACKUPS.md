# Monitoring, alerts and database backups

Forge #450 (Go Public item #38). The goal: if togetherforge.net goes down or starts throwing
errors during launch traffic, you hear about it on your phone within minutes, and the database can
be put back if something goes badly wrong. Everything here uses free tiers unless it says otherwise.

Nothing in this file has been switched on yet. Each section is a checklist for you to do by hand.
Do staging first where it applies.

> Prices and plan limits below are what the providers published at the time of writing (Dec 2026).
> They change; glance at each pricing page as you sign up. Menu names in dashboards also move
> around a little, so look for the closest match.

---

## 0. What already exists

| Piece | What it does | Where |
|---|---|---|
| Browser error reporter | Sends visitors' JavaScript errors, page crashes, failed chunk loads and sign-up/password email failures to the database. No accounts or IPs. Capped at 600 rows/hour total and 10/hour per visitor, kept 30 days. | `src/lib/errorReporter.js`, `client_error_log`, `log_client_error()` in `supabase/sql/supabase_launch_prep.sql` |
| Moderator → Site errors | Staff list of errors grouped by message. **New in #450:** a bar chart of errors per hour (per day for 7/30 days) at the top, so a spike after a deploy is obvious. | `src/components/moderation/ErrorsPanel.jsx`, `ErrorTimeline.jsx`, `get_client_error_timeline()` in `supabase/sql/supabase_client_error_timeline.sql` |
| Database watchdog | Runs inside Postgres every 5 minutes and posts to a private Discord channel when: site errors spike (25+ errors or 8+ visitors in 10 min), auth emails fail, connections pass 75%, a query is stuck 5+ minutes, the DB passes 6 GB, or a scheduled job fails. Daily "I'm alive" check-in. | `supabase/sql/supabase_watchdog.sql` |
| Edge Function logs | Each function's `console.log`/errors. No alerting on their own. | Supabase → Edge Functions → *function* → Logs |
| **New:** health endpoint | `/api/health` for uptime monitors (details in section 1). | `api/health.js`, `api/_lib/health.js` |

What was missing, and what this doc covers:

- Nothing outside the database watches the site. The watchdog cannot tell you "the whole database
  (or Vercel) is down", because it runs inside the database. → **Section 2: uptime monitor.**
- The watchdog only alerts if it has been set up with a Discord webhook. → **Section 3.**
- No backup plan is written down. → **Section 5.**

---

## 1. The health endpoint (code in this branch)

Once this branch is merged and deployed:

| URL | What it checks | Database load | Answer |
|---|---|---|---|
| `https://togetherforge.net/` | Vercel is serving the site | none | 200 + the page |
| `https://togetherforge.net/api/health` | Vercel functions run | **none** | 200 `{"ok":true,"build":"abc1234",...}` |
| `https://togetherforge.net/api/health?deep=1` | Supabase Auth answers + Postgres answers one tiny read (`projects`, one id) | at most about **one check a minute per Vercel region**, however often it is pinged (Vercel's CDN caches the answer 60 s, 30 s on failure) | 200 when both pass, **503** when either fails |

Any other query string (`?deep=true`, `?x=1`, …) gets a 400, so nobody can bypass the cache by
adding junk to the URL. The response never includes keys; it shows the short build id (handy to
confirm which deploy is live) and per-check timings.

After deploying, open both URLs in a browser once to check you see JSON, not the website.

---

## 2. Uptime monitor with phone alerts (free)

Pick **one** of these. Both are free and can push to your phone.

| | UptimeRobot Free | Better Stack (Uptime) Free |
|---|---|---|
| Cost | $0 | $0 |
| Monitors | 50 | 10 |
| Check interval | every 5 minutes | every 3 minutes |
| Alerts | email, mobile app push | email, mobile app push, Slack |
| Status page | 1 basic | 1 |
| Watch out for | Free plan terms say personal / non-commercial use. Together Forge takes donations, so read the current terms when signing up; the cheapest paid plan (~$7–8/month) removes that question and gives 1-minute checks. | Phone-call and SMS alerts are paid. |

My suggestion: **Better Stack** (3-minute checks, no non-commercial clause on the free tier at the
time of writing). UptimeRobot steps are the same idea.

### Better Stack, click by click

1. Go to **betterstack.com** → **Sign up** (use the email you check most). Choose **Uptime** if it
   asks which product.
2. Install the **Better Stack** app on your phone (App Store / Google Play), sign in, and allow
   notifications. In the web dashboard: your avatar → **Profile / Notification settings** → make sure
   **Push** and **Email** are on for incidents.
3. **Monitors → Create monitor**:
   - **Alert us when:** *URL becomes unavailable*
   - **URL:** `https://togetherforge.net/`
   - **Check frequency:** 3 minutes
   - **On-call escalation:** *Send push notification* + *Send e-mail* (leave call/SMS off; they cost money)
   - **Advanced → Recovery period:** 3 minutes; **Confirmation period:** 1 minute (avoids alerts for
     a single blip)
   - Save.
4. **Create monitor** again for the database path:
   - **URL:** `https://togetherforge.net/api/health?deep=1`
   - **Alert us when:** *URL becomes unavailable* (a 503 counts as unavailable)
   - Optional, if offered: *URL doesn't contain keyword* → `"ok":true`
   - Same frequency and alert settings. Save.
5. (Optional) A third monitor for `https://togetherforge.net/api/health` tells you apart "Vercel
   functions are down" from "Supabase is down". Not essential.
6. Test it: pause and resume one monitor, or temporarily change its URL to
   `https://togetherforge.net/api/health?broken=1` (returns 400). You should get a push within a few
   minutes. Change it back.
7. (Optional) **Status pages → Create** a public status page at e.g. `status.togetherforge.net`
   (needs a DNS CNAME in your domain settings). Nice for launch day, not required.

### UptimeRobot instead

1. **uptimerobot.com** → **Register for FREE** → confirm email.
2. Install the **UptimeRobot** phone app, sign in, allow notifications. Web: **My Settings → Alert
   Contacts**: your email is already there; the app adds itself as a push contact.
3. **+ New monitor** → type **HTTP(s)** → Friendly name `TF homepage` → URL
   `https://togetherforge.net/` → interval 5 minutes → tick your email + app alert contacts → **Create**.
4. Repeat for `https://togetherforge.net/api/health?deep=1` (name `TF database`). Optionally use type
   **Keyword**, keyword `"ok":true`, alert when *keyword not exists*.
5. Test as in step 6 above.

### What the alerts mean

| Homepage | `?deep=1` | Likely cause | First thing to do |
|---|---|---|---|
| down | down | Vercel or DNS problem | vercel-status.com; Vercel → Deployments: is the latest deploy healthy? Promote the previous one if a deploy broke it |
| up | down | Supabase down or overloaded | status.supabase.com; Supabase → Reports → Database (CPU, connections); Discord watchdog channel |
| up | up but people report errors | A broken page/feature | Moderator → Site errors (chart + list); watchdog's "Site errors are spiking" message |

---

## 3. Error alerts: switch on the Discord watchdog (free)

The watchdog already checks for error spikes every 5 minutes; it needs a Discord webhook to talk to
you. Discord's phone app gives you the push notification.

1. In Discord, create a **private** channel (e.g. `#tf-alerts`) in a server only you/staff can see.
2. Channel → **Edit Channel → Integrations → Webhooks → New Webhook** → name it, **Copy Webhook URL**.
   Treat the URL as a secret (anyone with it can post there).
3. In the Discord phone app: long-press the channel → **Notification settings → All messages**, so
   every alert pushes.
4. **Staging first.** Supabase dashboard → staging project → **SQL Editor**:
   - Run `supabase/sql/supabase_watchdog.sql` (paste the whole file) if it has not been run yet.
     It needs the `pg_cron` and `pg_net` extensions (the file enables them).
   - Store the webhook in Vault and label the environment (paste your URL; do not save it in any file):
     ```sql
     select vault.create_secret('<discord webhook url>', 'watchdog_discord_webhook');
     insert into public.watchdog_settings (id, env_label) values (1, 'STAGING')
       on conflict (id) do update set env_label = excluded.env_label;
     select public.watchdog_test();   -- you should get a "Test message" in Discord
     select public.watchdog_run();    -- returns the current numbers as JSON
     ```
5. Repeat on **production** with `'PRODUCTION'` as the label (a separate webhook or channel is
   fine, so staging noise is easy to ignore).
6. Run `supabase/sql/supabase_client_error_timeline.sql` on staging, then production, for the new
   errors-per-hour chart in Moderator → Site errors (read-only, staff-only, safe to re-run).
   Deploying the site before running it is fine: the tab just hides the chart until the function exists.

Tuning: thresholds live in `public.watchdog_settings` (e.g. `update public.watchdog_settings set
site_errors_10m = 50;`). Pause everything: `update public.watchdog_settings set enabled = false;`.

Cost: free. pg_cron and pg_net are included on every Supabase plan; one tiny query batch every 5
minutes is negligible.

---

## 4. Vercel deployment and error notifications

Cost: free on Hobby. (Note: Vercel's Hobby plan is for non-commercial use; if the site is on Hobby
and taking payments, check whether you need Pro, $20/month per member.)

1. **vercel.com** → your avatar (top right) → **Account Settings → Notifications** (on a team:
   Team **Settings → Notifications**).
2. Turn on, for **Email** and (if listed) **Web/Push**:
   - **Deployment Failed** (production at least)
   - **Deployment Promoted / Ready** (optional; useful on launch day to know a deploy went live)
   - **Usage / spend** alerts (warns before you hit a plan limit)
   - **Domain / certificate** problems (a lapsed domain or TLS cert takes the site down)
3. Install the **Vercel** mobile app if available for your phone, sign in and allow notifications;
   otherwise email + the uptime monitor is enough.
4. Know the rollback, before you need it: **Project → Deployments** → the last good production
   deploy → **⋯ → Promote to Production** (Instant Rollback). Takes seconds; no rebuild.
5. Runtime errors from `api/og.js` / `api/health.js` show under **Project → Logs** (Hobby keeps
   about an hour of logs, Pro about a day). The site itself is static, so most real errors are in the
   browser and land in Moderator → Site errors instead.

Paid extras you do **not** need for launch: Vercel Observability Plus / anomaly alerts, Sentry
(its free Developer plan, 5k errors/month, is a reasonable later upgrade if Site errors stops being
enough, but it adds a third-party script and CSP changes).

---

## 5. Database backups

### First: check which Supabase plan production is on

Supabase dashboard → **Organization (top left) → Billing**: it says **Free** or **Pro**. Then
production project → **Database → Backups**.

| Plan | Cost | What you get | Restore |
|---|---|---|---|
| **Free** | $0 | **No backups you can download or restore yourself.** | Only your own `pg_dump` (below). **Do the manual dump; it is your only backup.** |
| **Pro** | $25/month per org (includes $10 compute credit) | **Daily backups, kept 7 days**, listed under Database → Backups | Backups page → pick a day → **Restore**. Restores the **whole database** to that day: everything written since is lost, and the project is offline during the restore (minutes to an hour+). |
| Pro + PITR add-on | ~$100+/month extra | Restore to any second in the last 7 days | Not worth it at this stage. |

Things Supabase backups do **not** cover, on any plan:

- **Storage files** (avatars, showcase images, bug screenshots). Backups hold the rows that point to
  them, not the files. Keep originals of anything important (e.g. the official media) elsewhere.
- **Edge Function secrets** (`supabase secrets`) and **Vault secrets** (the watchdog webhook). Keep a
  note of what is set where (not the values) so you can re-create them.

**Recommendation:** even on Pro, take a **manual dump weekly, and right before launch, and before
any risky SQL** (big data fixes, the hardening scripts). Daily backups are all-or-nothing; a dump lets
you restore one table (e.g. if a bad script wipes `ideas`) without rolling back everyone's last day.

### Manual dump, safely (Windows, about 10 minutes the first time)

You need the Postgres client tools once: install **PostgreSQL 17** from postgresql.org (Windows
installer; you can untick the server, you only need *Command Line Tools*). The dump tool must be the
same major version as the database or newer (Supabase → Settings → Infrastructure shows the version).

1. Supabase → production project → **Connect** (top bar) → **Session pooler** → copy the URI. It
   looks like `postgresql://postgres.<ref>:[YOUR-PASSWORD]@aws-0-<region>.pooler.supabase.com:5432/postgres`.
   Use the **session pooler**, not "Direct connection" (direct is IPv6-only unless you pay for IPv4)
   and not the transaction pooler (port 6543; pg_dump does not work through it).
2. The password is the database password (Settings → Database → Reset database password if you
   do not have it; resetting is safe for this app, which only uses API keys, but note it down).
3. Pick a backup folder **outside** the repo, e.g. `D:\TF_Backups`. The dump contains members'
   emails and other personal data: never commit it, upload it to a public place, or paste it into
   chat tools. Ideally put the folder on an encrypted drive (BitLocker) or a private cloud folder.
4. In PowerShell (the password is asked for, so it is never saved in history or a file):

   ```powershell
   $env:PGPASSWORD = Read-Host 'DB password' -MaskInput   # PowerShell 7; on 5.1 use the two lines below
   # $s = Read-Host 'DB password' -AsSecureString
   # $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuth([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
   $stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
   & 'C:\Program Files\PostgreSQL\17\bin\pg_dump.exe' `
     --dbname 'postgresql://postgres.<ref>@aws-0-<region>.pooler.supabase.com:5432/postgres' `
     --format custom --no-owner --no-privileges `
     --schema public --schema auth --schema storage `
     --file "D:\TF_Backups\tf-prod-$stamp.dump"
   Remove-Item Env:PGPASSWORD
   ```

   - `public` is the app's data, `auth` holds the accounts, `storage` the file records.
   - It is read-only and runs as one consistent snapshot. On this database size it takes seconds to
     a minute; run it outside traffic peaks anyway.
5. Check it worked: `& 'C:\Program Files\PostgreSQL\17\bin\pg_restore.exe' --list "D:\TF_Backups\tf-prod-<stamp>.dump" | Select-Object -First 20`
   should list tables. Keep the last 4–8 weekly dumps plus the pre-launch one; delete older ones.
6. Optional, to make it weekly: Windows **Task Scheduler** can run this, but then the password has
   to be stored somewhere (a `pgpass.conf` file in `%APPDATA%\postgresql\`, readable only by you).
   A calendar reminder to run it by hand on Sundays is simpler and keeps the password out of files.

Same steps work for staging (useful to practise a restore there first).

### Restoring

- **Pro daily backup** (whole database back to a day): Database → Backups → Restore. Use this when
  the database is broadly broken. Tell members that recent activity may be lost.
- **One table from a dump** (the usual case): restore into **staging** or a scratch project first,
  never straight over production:
  ```powershell
  & 'C:\Program Files\PostgreSQL\17\bin\pg_restore.exe' --dbname '<staging session pooler URI>' `
    --no-owner --no-privileges --data-only --table ideas "D:\TF_Backups\tf-prod-<stamp>.dump"
  ```
  Check the rows look right, then copy just what is missing into production with SQL (e.g.
  `insert ... select ... where not exists`). Ask Claude Code to write that SQL if needed; run it on
  staging first like any other script.
- A full restore of a dump into a **new** project (disaster case: project deleted) needs the
  schema scripts in `supabase/sql` plus the dump; follow Supabase's "Backup and restore using the
  CLI" guide and do it on a fresh project, then repoint `VITE_SUPABASE_URL`/keys.

---

## 6. Launch-day checklist

- [ ] Branch with `/api/health` deployed; both URLs return JSON.
- [ ] Uptime monitor: homepage + `?deep=1`, push alerts tested on your phone.
- [ ] Watchdog on production: `watchdog_test()` message arrived; Discord channel set to all-messages
      push.
- [ ] `supabase_client_error_timeline.sql` run on staging, then production; chart shows in
      Moderator → Site errors.
- [ ] Vercel: Deployment Failed + usage notifications on; you know where Promote to Production is.
- [ ] Supabase plan checked; a fresh `pg_dump` taken the day before launch, `pg_restore --list` works.
- [ ] Phone not on Do Not Disturb for the alert apps during launch.

## Monthly cost summary

| Item | Cost |
|---|---|
| Better Stack or UptimeRobot free | $0 |
| Discord watchdog | $0 |
| Vercel notifications | $0 (Hobby) / $20 per member if Pro is needed |
| Supabase backups | $0 on Free (manual dumps only), included in Pro ($25) |
| PostgreSQL client tools for dumps | $0 |
