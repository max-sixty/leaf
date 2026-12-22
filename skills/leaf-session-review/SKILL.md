---
name: leaf-session-review
description:
  Reviews local agent conversations and Leaf state to propose concrete improvements to
  Leaf and to the user's Leaf practice. Use regularly or when asked to audit Leaf
  sessions, find Leaf friction, or improve how Leaf works in practice.
---

# Leaf session review

Review recent local conversations and Leaf state to surface long-horizon issues and
real user reactions that unit tests and synthetic evals miss. Produce concrete,
evidence-backed proposals split between **Leaf itself** and **the user's own practice
and setup**.

## Step 1: Survey Leaf's state

Run Leaf's read-only session-review survey, as `leaf` where the harness puts its
launcher on `PATH`, and otherwise as `../../bin/leaf` from the directory holding this
`SKILL.md`:

```bash
leaf session-review --days 14
```

- Pass `--since YYYY-MM-DD` (or another `--days N`) for a specific window, and
  `--harness <name>` to narrow to one harness. For busy windows, redirect stdout to a
  file or pipe through `jq` so long output is not truncated.
- The command reads Leaf's state home and every page under `pages/` or named by a claim, returning
  one JSON summary: per-page engagement and event counts (`pages.list`), response
  timings (`timings`), command exit statuses, findings and measured stdout bytes (`cli.by_command`),
  background automation yield and token cost (`automation`), actual inline or pointer offers by harness
  (`deliveries.hook_offers`), frozen envelopes and their thread elisions (`deliveries`), browser errors, and linked harness sessions with local
  `transcript_path` and `transcript_bytes`.
- Use `stdout_bytes.observed` to see how many command runs supplied a byte count.
  A hook offer records what Leaf selected. Use the transcript to check what reached
  the model. The frozen envelope's current-reader size estimates what a read would
  cost with the Leaf running the survey.
- Check `exclusions`: if `unreadable_pages` or `unreadable_deliveries` is non-zero (for
  example because a sandbox blocked `~/.local/state/leaf`), report what could not be
  read rather than treating missing data as zero incidents.

## Step 2: Read primary transcripts and page logs

Never propose changes from aggregate numbers alone. Open the linked transcripts and
page files (`events.jsonl`, `observations.jsonl`, `index.html`, `deliveries/*.json`;
use `leaf page observations` when `observations/` holds rotated archives) to
see what was in context and how the user reacted. When the window holds many candidates,
fan out transcript reading to parallel subagents with exact session and page paths.

Focus on outcomes that tests and narrow evals cannot see:

- **Long-session and compaction lifecycle**: post-compaction reload storms vs silent
  drift, multi-turn context growth and delivery spills or elisions, and session resume
  or Leaf-upgrade handoffs. Large `transcript_bytes` is a quick signal for long or
  compacted sessions.
- **User reactions**: explicit corrections in comments or chat, `about: "design"`
  comments, immediate `undo`s, edit bursts, threads a revision detached (a null in `moved`),
  abandoned On Me items, and browser errors.
- **Agent–Leaf friction and real latency**: recurring CLI refusals, extra `page state`
  or `index.html` reads right after deliveries, ignored hooks or reminders, foreground
  commands blocking incoming updates, and slow pickups or unanswered comments.
- **Background automation and harness quirks**: yield, errors, and uncached token cost
  of the turn-end check (`turn_end_check`, and `page_repair` for the fork it starts), line/summary
  forks, and thread titles; harness-specific delivery, wake, and sandbox behavior.
- **Authoring fit and user practice**: pages built where chat would have been faster
  (or vice versa), reading and decision load, harness config gaps, and personal
  instructions that collide with Leaf.

Read **contrasts**, not only failures: from `pages.list`, compare pages with high
refusals, errors, undos, or slow pickups against smooth multi-round pages to see what
makes collaboration click, and distinguish `read_only` pages (opened and read by a
human) from genuinely `unopened` pages (zero lifetime visits or actions).

Two practical notes when opening raw logs:

- `events.jsonl` keys records by `.kind`; `observations.jsonl` (or `leaf page observations`,
  which includes rotated chunks under `observations/`) keys by `.type` (mostly
  high-frequency browser pointer, scroll, and resource rows, so filter by `.type`, e.g.
  `leaf_command` with `.refused`, `turn_end_check` with `.usage`, `fork_outcome`,
  `render_pass`). A browser row names the kind of control and the command it ran. What the
  user typed and the words of a `browser_errors` notice, whose `message` is otherwise
  null, are there only if `~/.config/leaf/config.toml` holds `full_trace = true`. Leaf
  deletes traces older than 14 days unless it does, so a longer window counts only the
  events before then.
- Harnesses expose no transcript-read API. `leaf session-review` checks each harness's
  standard local transcript store automatically; when `transcript_path` is null, look
  under any custom config dir (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`,
  `ANTIGRAVITY_APP_DATA_DIR`, `PI_CODING_AGENT_DIR`), Codex desktop SQLite
  (`~/.codex/state_*.sqlite` / `thread_history_*.sqlite`), or the harness's store for
  an unrecorded session.

## Step 3: Verify context, check staleness, and attribute one layer

- **Reconstruct context before blaming instructions.** When an agent broke a Leaf rule,
  check whether the rule or page state was actually in context at that turn (not evicted
  by compaction, truncated by a hook cap, filtered out by a pipe, or absent in a
  subagent).
- **Check staleness.** Compare each finding against `window.leaf_version` (and current
  `main` if running inside a Leaf checkout). Drop already-fixed issues or note clearly
  that they predate the current install.
- **Assign one owning layer and weigh cost.** Attribute each finding to **Leaf code**,
  **Leaf's shipped instructions**, **harness behavior or local config**, or **user
  practice & personal setup**. Read `../leaf/SOUL.md` (when present in the Leaf plugin)
  when judging Leaf changes: report exposure (count, denominator, window) and severity,
  prefer fixing the underlying primitive, default, or envelope over adding an
  instruction rule or special-case guard, and drop rare low-severity hiccups that do
  not repay their maintenance or context cost.

## Step 4: Present proposals

Structure the review into four parts:

1. **Scope & health snapshot**: window, installed Leaf version, harnesses scanned (and
   any unreadable sources), exclusions, active pages/sessions, and baseline figures.
2. **What worked well**: 2–3 concrete patterns from high-flow sessions worth keeping.
3. **Proposed improvements to Leaf** (ranked by prevalence × severity): observed impact,
   count with denominator and window, session/page evidence (and contrast), owning
   layer, and a specific change.
4. **Proposed improvements to your practice & setup**: concrete habits, harness config
   fixes, or personal instruction updates backed by recurring evidence across
   independent sessions.

When running interactively with multiple proposals, present the review on a Leaf page
(via `/leaf`), putting claims and proposed changes up front and tucking raw log
evidence into `<details>`; otherwise reply in markdown.

Never modify user config or file a public issue without explicit approval. Before
filing a chosen Leaf proposal against `max-sixty/leaf`, draft an issue body stripped of
private repository names, local paths, session IDs, and confidential excerpts and show
it for review.
