# Task board export and change tools

Two scripts let Claude Code (or anyone with the Supabase CLI logged in) read the real Tether board
and later apply agreed changes to it safely. Both use `supabase db query --linked` inside a
throwaway work directory linked to the chosen project, so the repo's own `supabase link` is never
changed. Requires `supabase login`.

## 1. Export (read-only)

```
node scripts/export-taskboard.mjs                    # production (default)
node scripts/export-taskboard.mjs --target staging   # writes to .local/taskboard/staging/
```

Writes to `.local/taskboard/` (git-ignored: staff-only items may be sensitive):

| File | What |
|---|---|
| `tether_board.md` | Export time and counts (total, open, done, staff-only, per group), then the tree (group › task › subtask). One line per item: title, short id, markers, (category · difficulty · effort), who claimed it, what it waits on; the description is quoted below. Then the staff staging board, the archived items (titles only), **Staff-only candidates** (live items not yet [STAFF] that match the staff-only rule: review rules, style lock, Docs/*.md design docs, master mix, Steam/store/release/keys, networking architecture, playtest sign-off, money, access; keyword match, confirm by hand) and **Gaps** (public groups with no networking/replication work; whether Tether-1..3 exist and their status). |
| `tether_board.json` | The same data, machine-readable (full ids, parent, status, staff_only, board_scope, sort order, dependencies both ways, claim summary and history, checklist, dates). |
| `open_questions.md` / `.json` | Open Questions (status, replies, body) and Polls (status, options, votes). |

Markers: `[STAFF]` staff only, `[DONE]` completed, `[CLAIMED]` claimed now, `[IN REVIEW]`
submitted, `[HOLD]` claims held, `[ARCHIVED]` hidden from boards.

Read-only by construction: every query must be a single `SELECT`/`WITH` with no write keywords
(`scripts/lib/supabaseCli.mjs` `assertReadOnlySql`) and runs inside `begin transaction read only`, so
Postgres rejects any write. Claim rows use only the safe columns (status, dates, public username),
never `notes`, `submission_evidence`, `review_feedback` or `metadata`.

## 2. Change lists

Write a JSON file, e.g. `.local/taskboard/changes.json`. Refer to tasks by the short id shown in
`tether_board.md` (resolved against `tether_board.json`), a full uuid, or `$key` for a task added
earlier in the same list.

```json
{
  "id": "2026-11-30-audit-1",
  "project": "tether",
  "changes": [
    { "op": "note", "text": "Audit pass 1: staff-only review" },
    { "op": "set_staff_only", "task": "1f8c6f2b", "value": true, "include_children": true },
    { "op": "edit", "task": "58fe8dd8", "title": "New title", "description": "New text",
      "category": "Code", "difficulty": "Easy", "effort": "Small" },
    { "op": "add_task", "key": "hud-icons", "parent": "9ef55908", "title": "HUD icons",
      "description": "...", "category": "Art", "difficulty": "Easy", "effort": "Small",
      "staff_only": false, "sort_order": 50 },
    { "op": "move", "task": "266ccfbf", "parent": "$hud-icons", "sort_order": 10 },
    { "op": "archive", "task": "266ccfbf" },
    { "op": "delete", "task": "266ccfbf" },
    { "op": "add_dependency", "task": "$hud-icons", "blocks_on": "58fe8dd8" },
    { "op": "open_question_draft", "title": "Which enemy should come first?",
      "body": "...", "related_to": "tether" }
  ]
}
```

| op | Effect |
|---|---|
| `set_staff_only` | Staff Only on/off (`include_children` for the whole subtree). |
| `edit` | Any of title, description, category, difficulty (Easy/Medium/Hard), effort (FirstSpark/Small/Medium/Large). |
| `add_task` | New ToDo item under `parent` (`null` = new top-level group), on the parent's board. Its id is derived from the list `id` + `key`, so re-running never adds it twice. |
| `move` | New parent (`null` = top level) and optional sort order. Refused if the tree would get deeper than 3 levels. |
| `archive` | Sets `archived_at` on the item and its children. Refused if any has an active claim unless `"force": true`. |
| `delete` | Deletes only if the item and its children have no claims (any status), join or scope requests, progress (status other than ToDo) or publish links; otherwise archives instead. Refused if a claim is active. |
| `add_dependency` | `task` waits on `blocks_on`. |
| `open_question_draft` | Written to `.local/taskboard/open_question_drafts_<id>.md` only. Open Questions have no draft state and need a staff author, so post it from the site. |
| `note` | Kept as a comment in the SQL. |

## 3. Apply

```
node scripts/apply-taskboard-changes.mjs --dry-run .local/taskboard/changes.json
node scripts/apply-taskboard-changes.mjs --target staging .local/taskboard/changes.json
node scripts/apply-taskboard-changes.mjs --target production .local/taskboard/changes.json
```

1. Validates the list and resolves ids (errors stop it).
2. Writes one idempotent SQL file, `supabase/sql/supabase_tether_board_changes_<id>.sql`: commented
   header with the change summary and "staging first", everything in one transaction (all or
   nothing), a results table at the end. Re-running reports "already done".
3. Prints the dry-run summary (`--dry-run` stops here).
4. **Production** is refused unless this exact SQL (same sha256) was applied to staging successfully
   (recorded in `.local/taskboard/apply_history.json`), and unless every referenced task exists on
   production (checked read-only).
5. Asks you to type the target name (skip with `--yes`), applies, prints per-change results and
   records the run.

Staging has a different, much smaller board, so production ids are not found there: those changes
report "skipped: task not found". The staging run still proves the file parses and runs cleanly.
After applying, re-run the export to refresh `.local/taskboard/`.

The Staff Only guard trigger (`trg_protect_task_staff_only`) checks `auth.uid()`, which is empty on
this admin connection, so the SQL disables it inside the transaction and re-enables it before
commit, as earlier Tether SQL scripts do. Any failure rolls back both.
