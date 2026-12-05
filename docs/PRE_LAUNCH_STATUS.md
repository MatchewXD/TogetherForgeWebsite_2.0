# Pre-launch status (Forge #449, Dec 5 2026)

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

## Matt: merge

- [ ] **Push `main`.** Local `main` is 16 commits ahead of `origin/main`. `origin/main` only has #150
      and #168 (plus your Nov 19 fix `f052463`). Everything from #185 onward (#185, #186, #223,
      #245, #352, #370, #422) is **not on GitHub and not deployed**. Do the #422 production steps
      below **before** pushing, or the Contact page will show "could not be sent".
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
```

Then on staging (`npm run dev:staging`): send a Contact message and see it in `/moderator?tab=contact`
and the contact@ inbox; check Ideas votes / Trending, comment likes, showcase likes, Founders
Thoughts likes, Open Questions supports. Each SQL file ends with verify queries.

- [ ] Staging Decision Log row "Studio support builds projects, not founder pay" still has the old
      "family" wording: edit it on `/transparency` as staff (Decision Logs manager). The seed SQL
      won't update it (it only seeds an empty table).

**Production** (state unknown, see below), same order:

```powershell
supabase link --project-ref lbstantgrrrupzeasndg
# Only if not applied yet (origin/main already has the site code they need):
supabase db query --linked -f supabase/sql/supabase_claims_activity_lockdown.sql
supabase db query --linked -f supabase/sql/supabase_security_audit_fixes.sql
# Then the same five steps as staging:
supabase db query --linked -f supabase/sql/supabase_founders_thoughts.sql
supabase db query --linked -f supabase/sql/supabase_votes_likes_lockdown.sql
supabase db query --linked -f supabase/sql/supabase_ideas_trending.sql
supabase db query --linked -f supabase/sql/supabase_launch_traffic_indexes.sql
supabase db query --linked -f supabase/sql/supabase_contact_messages.sql
supabase functions deploy submit-contact-message --no-verify-jwt --project-ref lbstantgrrrupzeasndg
```

Then push `main` (site deploy), fix the production Decision Log row the same way, and add
`submit-contact-message` to `$Functions` in `scripts/apply-hardening.ps1`.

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
      for sign-up emails and raised email rate limits; Vercel **Pro** (Hobby is non-commercial) with a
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

## Still to build / do (open in main)

- [ ] **Stock ~15–20 Easy tasks** across Art, Writing, Testing, Level Design (#186: staging had 4
      Easy public ToDo tasks, mostly Code).
- [ ] "Good first task" filter or badge on the board / Open Work (not built).
- [ ] Email sign-up loses the return page: `emailConfirmRedirectUrl()` always goes to `/dashboard`.
- [ ] Live click-through on staging with a fresh account, incl. mobile width (#186 couldn't).
- [ ] Shrink `public/favicon.png` (352 kB) and remove unreferenced master PNGs (`public/images` is
      51 MB; 6 files over 1 MB under `spot_illustrations/`).
- [ ] Small: Edge Functions import `esm.sh/@supabase/supabase-js@2` unpinned (14 imports);
      `recompute_idea_tag_usage` still callable by any member; client-side "Discord or email"
      check on the volunteer form; the Open Work card shows a raw board path.
- [ ] Go Public board: #36 (load test / plan limits), #37 (security), #39 (Get Involved audit) and
      #44 (FAQ) can be closed once the push and the apply steps above are done and checked.
