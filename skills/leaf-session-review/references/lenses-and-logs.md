# Observed-outcome lenses and local log formats

- [What requires observed outcomes](#what-requires-observed-outcomes)
  - [1. Long-session and compaction lifecycle](#1-long-session-and-compaction-lifecycle)
  - [2. User reactions and behavioral signals](#2-user-reactions-and-behavioral-signals)
  - [3. Agent–Leaf friction and tool loops](#3-agentleaf-friction-and-tool-loops)
  - [4. Background automation and real-world latency](#4-background-automation-and-real-world-latency)
  - [5. Harness-specific behavior](#5-harness-specific-behavior)
  - [6. Authoring fit and user practice](#6-authoring-fit-and-user-practice)
- [Local data stores and inspection recipes](#local-data-stores-and-inspection-recipes)
  - [Leaf state home](#leaf-state-home)
  - [Claude Code](#claude-code)
  - [Antigravity](#antigravity)
  - [Codex](#codex)
  - [Pi](#pi)

## What requires observed outcomes

Use these six lenses when reading transcripts and page logs.

### 1. Long-session and compaction lifecycle

Look for:

- **Post-compaction reload storms**: a hook or reminder prompts the agent to re-read
  `SKILL.md` or references even though the harness already re-attached them (for
  example Claude Code's `invoked_skills` attachment), wasting tool calls and context
  or delaying pending notifications.
- **Post-compaction silent drift**: a compaction drops Leaf's skill, references, or
  page path from context, and the agent afterwards replies in chat instead of the
  thread, re-initializes the page, drops On Me items, or forgets `leaf thread reply`
  conventions.
- **Context pressure from Leaf itself**: repeated `handling` clauses, multi-turn thread
  digests resending messages already seen earlier in the session, oversized
  `leaf page state` or `index.html` reads, or inline hook payloads spilling over the
  harness's inline threshold.
- **Session resume and upgrade handoffs**: servers failing to reconnect on resume,
  claims stranding updates after a Leaf update or worktree switch, or watches exiting
  unexpectedly.

### 2. User reactions and behavioral signals

Look for:

- **Explicit friction in comments and chat**: user corrections about Leaf itself
  ("reply in the thread", "put that on the page", "don't overwrite my pick", "too long
  to read", "why is this still On Me", "did you see my comment?"), and `about: "design"`
  comments reporting broken UI or confusing controls.
- **Behavioral friction in `events.jsonl`**:
  - `undo` events immediately after widget actions or comments (confusing control,
    unexpected effect, or wrongly anchored comment).
  - `edit` bursts rewriting comments for clarity or retrying something that didn't land.
  - Detached `reanchor` events (`anchor: null`) where a revision silently dropped a
    passage the user commented on.
  - Unanswered user messages or long waits followed by a nudge in chat.
  - Abandoned On Me obligations: widgets or questions left unanswered while the user
    answered in chat instead or closed the page.
- **Positive contrast (what worked well)**:
  - High-flow pages with multi-round back-and-forth, fast answers, decisive widget picks
    or drawings that settled ambiguity in one turn, and low error/undo counts.
  - Compare what made those pages and turns click against the sessions that stalled:
    page length, widget choice, how the agent structured decisions, how fast first
    feedback arrived, and how clearly the user stated intent.

### 3. Agent–Leaf friction and tool loops

Look for:

- **CLI refusal loops**: grouped `leaf_command` refusals in `observations.jsonl` and
  consecutive `is_error` tool results in transcripts. `leaf_command` observations
  record the subcommand name and refusal text without full `argv`; use the linked
  `transcript` path in the collector's JSON report to see the exact command and flags.
  Ask whether the error message was unclear, the CLI required a fragile ID/flag, or a
  better default would eliminate the failure class.
- **Post-delivery lookup storms**: deliveries immediately followed by `leaf page state`
  or `Read .../index.html`. Check _why_ the agent needed more context — was a thread
  elided (for example because dead ephemeral lines filled the digest), was a comment
  anchor only a section/viewing ID without surrounding text, or did the agent look up
  state habitually when the delivery already held it?
- **Pipeline hazards**: `leaf delivery read ... | jq ...` commands that drop `handling`
  instructions or batch metadata.
- **Ignored hooks and reminders**: `status_reminder`, `needs_attention`, or `clerk`
  notices that agents ignore on the next turn (signal that the reminder is noisy,
  poorly timed, or asking for work the agent shouldn't have to do manually).
- **Responsiveness blocks**: the parent session running long foreground commands (tests,
  builds, CI waits) while holding a page, blocking incoming user comments from arriving
  until the command finishes, or subagents accidentally calling `leaf wait`.

### 4. Background automation and real-world latency

Look for:

- **Turn-end check (`clerk` / `turn_end_check`)**: ratio of empty runs to runs that
  acted or flagged something useful; uncached input tokens (cache misses on large
  pages); false-positive asks or page edits the main agent had to revert or ignore.
- **Line forks (`fork_outcome`) and summary forks (`summary_fork`)**: failure/race
  rates, whether working lines actually arrived well before the main agent answered,
  and uncached token cost on summary forks.
- **Thread titles (`thread_title_failed`)**: model/provider errors causing untitled
  threads (which can cascade into `leaf thread reply` `--title` refusals).
- **End-to-end latency**: distribution of `pickup` wait, first feedback, and final
  answer; inspect `slow_pickup_samples` and `unanswered_samples` to see whether delays
  came from missing watches, interrupted turns, long foreground commands, or slow
  `render_pass` checks before replying.
- **Browser runtime health**: unexpected `runtime_errors` vs expected edit/offline
  banners in `observations.jsonl` and `events.jsonl`, plus `offline` spikes.

### 5. Harness-specific behavior

Each harness delivers Leaf events and enforces sandboxes differently:

- **Claude Code**: `asyncRewake` Stop hook watch reliability, `invoked_skills`
  post-compaction interaction, auto-mode classifier denying actions triggered by Leaf
  deliveries (which arrive via hooks rather than typed user messages), sandbox bridge
  loopback prompts (`allowedDomains: ["127.0.0.1"]`), and pages-follower status lines.
- **Codex**: background adapter disconnects/restarts, `codex queue` vs desktop
  `leaf_delivery` tool output, sandbox `writable_roots` blocking edits to
  `~/.local/state/leaf/pages`, and approval friction on the `leaf` MCP server's `run`
  tool.
- **Antigravity**: `PreInvocation`/`Stop` hook delivery, idle wake via
  `agentapi send-message`, desktop sidecar panel links (`sidecar://leaf/leaf/`),
  `CHECKPOINT` compactions, and sandbox friction on the `leaf` MCP server's `run` tool
  (`leaf_leaf:run`).
- **Pi**: extension watch restarts and inline delivery confirmation.

### 6. Authoring fit and user practice

Separate product improvements from practice and setup improvements:

- **Page vs chat fit**: unopened pages where authoring a rich HTML page added wait time
  for a question chat would have settled quickly — or conversely, long chat threads
  where a Leaf page would have made options or diffs much clearer.
- **Reading and decision load**: overly long pages, too many On Me items at once, or
  prose describing a diff/UI instead of showing it.
- **Personal setup & recurring preferences**: harness config gaps (sandbox allowlists,
  writable roots, `crossSessionInbound`), user preferences repeated across sessions
  that belong in personal memory/instructions, or personal `CLAUDE.md`/`AGENTS.md`
  rules that contradict Leaf's skill (for example forcing chat-only output or blocking
  background delegation).

---

## Local data stores and inspection recipes

Inspect the JSON report written by `scripts/collect.py` (`jq 'keys' <report>.json`)
for full metrics and file/line pointers, then read the underlying logs directly.

### Leaf state home

Default location: `$XDG_STATE_HOME/leaf` or `~/.local/state/leaf`.

- `pages/<slug>/events.jsonl`: append-only event log.
- `pages/<slug>/observations.jsonl`: diagnostic trace; most lines are high-frequency
  browser events (`resource`, `request`, `pointermove`, `scroll`, `wheel`), so filter
  by `.type` before reading.
- `deliveries/<id>.json`: frozen delivery envelopes (`batches[].events`, `threads`,
  `handling`, `held`).

Inspect a page's user-facing timeline (excluding high-frequency bookkeeping):

```bash
jq -c 'select(.kind | IN("read","seen","receipt") | not) |
  {ts, kind, author, id, parent, about, text: ((.text // "")[0:100])}' \
  ~/.local/state/leaf/pages/<slug>/events.jsonl
```

Inspect CLI refusals and fork/browser diagnostics on a page:

```bash
jq -c 'select(.type | IN("leaf_command","turn_end_check","fork_outcome","summary_fork","thread_title_failed","error","watch")) |
  select(.type != "leaf_command" or .refused != null)' \
  ~/.local/state/leaf/pages/<slug>/observations.jsonl
```

### Claude Code

Store: `$CLAUDE_CONFIG_DIR/projects/<encoded-cwd>/<session-id>.jsonl` (default
`~/.claude/projects/`). Subagent transcripts live under
`<session-id>/subagents/agent-*.jsonl`.

Important format details:

- Both `.message.content` and a `tool_result` block's `.content` can be either a string
  or an array of blocks.
- Mid-turn user messages arrive as `attachment` lines with
  `.attachment.type == "queued_command"` (words in `.attachment.prompt`), not `user`
  lines.
- Leaf hook injections arrive as `attachment` lines with
  `.attachment.type == "hook_additional_context"`.
- Compaction markers are `subtype == "compact_boundary"`, followed by
  `isCompactSummary == true` and `attachment.type == "invoked_skills"` (which lists the
  skill bodies Claude Code re-attached). Note that `SessionStart:compact` hooks can
  appear right before `compact_boundary` in the file.

Inspect around a compaction boundary or flagged line `<N>`:

```bash
sed -n "$((N-5)),$((N+25))p" <SESSION>.jsonl | jq -c '{
  type, subtype,
  att: .attachment.type?,
  skills: (if .attachment.type == "invoked_skills" then [.attachment.skills[].name] else null end),
  hook: (if .attachment.type == "hook_additional_context" then (.attachment.content | tostring | .[0:160]) else null end),
  tools: (if .type == "assistant" then [.message.content[]? | select(.type=="tool_use") | {name, cmd: (.input.command // .input.file_path // .input.skill // "")[0:100]}] else null end),
  user: (if .type == "user" and (.message.content | type) == "string" then .message.content[0:140] else null end)
}'
```

### Antigravity

Stores: `~/.gemini/antigravity/brain/<id>/.system_generated/logs/` (desktop app) and
`~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/` (`agy` CLI). Prefer
`transcript_full.jsonl` when present; `transcript.jsonl` truncates large fields.
`conversation_summaries.db` (open read-only with `mode=ro`) maps `conversation_id` to
`title`, `parent_conversation_id`, and `workspace_uris`.

Record `.type` values: `USER_INPUT`, `SYSTEM_MESSAGE` (includes Leaf hook deliveries),
`PLANNER_RESPONSE`, `GENERIC` (tool calls/results), `CHECKPOINT` (compaction), and
`ERROR_MESSAGE` (message in `.error`).

```bash
jq -c 'select(.type | IN("USER_INPUT","SYSTEM_MESSAGE","CHECKPOINT","ERROR_MESSAGE")) |
  {step_index, type, created_at, text: ((.content // .error // "")[0:180])}' \
  ~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript_full.jsonl
```

### Codex

Store: `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl` and
`$CODEX_HOME/archived_sessions/` (default `~/.codex/`). Desktop Codex chats also store
history in `state_*.sqlite` (`threads` table, indexed on `updated_at`) and
`thread_history_*.sqlite` (`thread_items`, query by indexed `thread_id`).

```bash
jq -c 'select(.type == "response_item" or (.type == "event_msg" and (.payload.type | IN("turn_aborted","context_compacted")))) |
  {timestamp, type, ptype: .payload.type?, name: .payload.name?, text: ((.payload.content // .payload.output // "") | tostring | .[0:140])}' \
  <ROLLOUT>.jsonl
```

### Pi

Store: `$PI_CODING_AGENT_DIR/sessions/` (default `~/.pi/agent/sessions/`), containing
JSONL session transcripts. Inspect matching files from the collector's
`transcripts.pi.top_sessions` list.
