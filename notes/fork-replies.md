# Forks of a Claude Code session

The research behind Leaf's forks of the user's Claude Code session: what Claude Code
lets a hooks module fork, measured, and how the line fork did on real pages while it
was a fork of the conversation. It is now a completion that reads the thread alone.
`server/agents/forks.ts` holds the line fork's rules, `server/agents/instructions.ts`
the forks' shared helpers, and the Forks tab of `docs/internals.html` explains the
design. The main thread is the session's own conversation, as against the forks and
subagents made from it.

## What a hooks module can fork

A probe module, loaded with `claude -p --plugin-dir`, forked the conversation from its
own code while the main thread's foreground Bash command ran (Claude Code 2.1.316,
Opus 5.5, 2026-10-31; the scripts are in `.tmp/fork-probe/` of the `forked-replies`
worktree, which may be gone). Each fork was asked a side question the conversation
could answer. The main turn finished normally in every run.

`$.model.fork({ prompt })` sends the main thread's last request again with `prompt`
after it, denies every tool call, and returns the reply's text whole. Leaf's turn-end
check already calls it at each turn's end (`server/agents/turn-end-check.ts`).

| Session                   | Context | Forks | Time to answer         | Output tokens | Cache read / written / uncached             |
| ------------------------- | ------: | ----: | ---------------------- | ------------: | ------------------------------------------- |
| Fresh                     |     44k |     1 | 1.9 s                  |            32 | 43.8k / 0.2k / 0.2k                         |
| Fresh, after reading code |    225k |     3 | 5.6–6.0 s              |       204–302 | 206k / under 0.4k / 19k                     |
| Resumed copy              |    274k |     3 | 13.9 s, then 4.5–4.8 s |       210–228 | first 33k / 227k / 14k, then 260k / 0 / 14k |

The main thread's last request, mid-turn, predates the response being acted on, so a
fork doesn't see the tool call now running: at 225k all three forks said the running
command hadn't started. At a turn's end the fork does see the turn's final reply; in
one run it quoted an invented word the reply had just given.

A fork reads the main thread's cache up to the breakpoint before its last request and
pays that request's new part uncached each time. The main thread writes one-hour
cache entries (`ephemeral_1h` in every run), so a session idle for longer than that,
or just resumed, makes its first fork write the whole context, as the resumed copy's
first fork did; the forks after it read that fork's entry. The fork keeps the main
thread's model, system prompt and tools. Since Claude Code 2.1.318 `$.model.fork`
takes an effort too, and a fork at low in a session at xhigh read the whole
conversation from the cache where per-message effort reaches the model
(2026-11-04), but rewrote it elsewhere, as on Vertex (#5891, #5904). Every light
fork now runs at the session's effort, and the turn-end check and the line fork ask
for a quick answer in their prompts (`light-fork` in `server/agents/instructions.ts`).
On the turn-end and
line-fork eval cases, a fork at xhigh asked for one did as well as a fork at low, and a
fork at low wrote lines as good as xhigh's while skipping the occasional line xhigh spent
seconds thinking over.

`$.agent.spawn({ prompt, subagentType: "fork" })` starts a background subagent with
the main thread's current transcript and all its tools. It started within 40 ms of the
call and answered in 3.7–8.6 s over four runs at 44k–274k (the first run's result
survives only in its transcript, `agent-a4e7eb29990913a44.jsonl`), reading the context from
the cache, its time following its output (197–739 tokens). Its transcript stays at
`<session>/subagents/agent-<id>.jsonl`, which `$.session.messages({ agentId })` reads.
Under `claude -p` the main thread got no notification when it finished; the module
hears its answer at `turn.complete`, carrying its `agentId`.

`$.session.append` of a user row, made while the command ran, reached the main thread
with the command's result in its next request. In that one run the main thread
reported the row and treated its question as answered.

## Costs and limits

- A fork's time follows its output, most of it thinking at the session's effort.
  Short side answers of 200–300 tokens took 4.5–6 s (above). Reading the context from
  cache or writing it cold changed the time little. The follower's look and two `leaf`
  processes add 0.12–0.62 s each under load
  ([Leaf's process overhead](https://github.com/max-sixty/leaf/issues/4069#issuecomment-7605736818)).
- While the main thread's cache entry lives, each fork reads the context from it and
  pays the main thread's last request uncached, 14–19k tokens in the runs above.
- Claude Code only. The Leaf side is harness-neutral: Pi's extension could resend
  its session (#6547). A Codex `thread/fork` read only 0–27% of the conversation from
  cache on its first turn, so Leaf runs no forks in Codex (#6547).
- `$.model.fork` has nothing to fork in a new process until the main thread's first
  request, and after `/clear` (its doc comment). After a compaction it resends the
  compacted conversation, and after Claude Code's away summary the conversation as it
  was. One fork after a compaction still had nothing to fork, unexplained; it is the
  only one whose session had shown an away summary before the compaction (page
  gh-needs-me, session `cfdfabd1`, 19 November). A forked subagent starts from the
  transcript instead, so it would cover a new process.

## Forks on real pages

From 1 to 5 November, forks ran on 40 of 58 thread messages on 26 pages
(`leaf-dev logs response-times`, whose `fork_*` and `delivered` rows read this) and
failed on 7. All 7 failures were `nothing-to-fork`, which Claude Code 2.1.318 returns
when it holds no main-thread request to resend. Each came after the session had sent
none for 1.8 to 23 hours, and after one of these since its last: a compaction (3),
Claude Code's away summary (2), or a restart of Claude Code (1 shown by a version
change, 1 presumed). A fork after 5.9 idle hours with none of them succeeded.

From 6 to 9 November, the line fork's lines that `logs response-times` times went in a
median 2.4 s after sending (1.9–5.3 s, 7 lines).

A message no fork answered reads Delivered until the session's first model call ends, a
median 14 s and 41 s at p90. In 12 of 14 idle sessions that call posted the one-line
reply `conversation-loop.md` asks for first, so the wait is the thinking before it:
0.5–6k output tokens at xhigh, about 95 a second. On a busy session a message first
waits for the next tool boundary, a median 16 s and 99 s at p90; the longest were
foreground commands (a `sleep 280`, benchmark scripts).

## Turn-end check context pruning

Across 4,174 unique `turn_end_check` runs from 25 to 29 December (5,765 page-runs across
927 surveyed pages; 88.65M uncached input, 1,047.63M `cache_read`, 1.53M `cache_create`,
1.97M output tokens), 72.1% of page HTML text sat inside closed `<details>` disclosures,
while visible text made up 27.9% of characters and produced 69.3% of real stale edits (6×
higher density). Over the earlier 25–29 December sample (141 `page_repair` spawns), 73
of 74 unchanged `page_repair` forks (51.8% of spawns; 46.5M `cache_read`, 23 min wall
time) were stale task lines in `events.jsonl` reported as HTML-only `stale` with
`edit: null`; agents updated the task after 73 of 73 catches once the unchanged repair
queued the finding.

Replaying `budgetedPageText` over `loadRevision` and `pageReading(...).passages()` with
`dev/leaf-dev logs turn-end-budget --since 2026-12-25T00:00:00Z` across 4,511 matched
historical page-runs (173.91M HTML characters, 178 located exact stale edits) traces the
trade-off across closed-`<details>` budgets:

| Closed `<details>` budget | HTML chars | Saved | Exact stale edits kept |
| ------------------------- | ---------: | ----: | ---------------------: |
| Full (`300k`)             |    173.91M |  0.0% |     178 / 178 (100.0%) |
| `40k`                     |    103.24M | 40.6% |      156 / 178 (87.6%) |
| `25k`                     |     89.15M | 48.7% |      154 / 178 (86.5%) |
| `20k`                     |     82.75M | 52.4% |      149 / 178 (83.7%) |
| `15k` (shipped)           |     73.45M | 57.8% |      149 / 178 (83.7%) |
| `10k`                     |     67.20M | 61.4% |      141 / 178 (79.2%) |
| `0` (summaries only)      |     48.85M | 71.9% |      115 / 178 (64.6%) |

Budgeting closed `<details>` on their own at `DETAILS_BUDGET_CHARS = 15_000` sits at the
knee of that curve (same 149/178 recall as `20k` at 9.3M fewer characters) and avoids
the cliff of a total-page 25,000-character cap, which dropped every `<= 1k` closed
`<details>` on pages with over 25,000 visible characters (419 of the 4,511 page-runs)
and kept fewer stale edits at the same character budget. Three other candidate cuts were
measured and ruled out:

- **Compressing `server/agents/turn-end-check.md`** (5.9k → 3.2k chars, ~4% production
  token reduction) regressed 4 of 33 existing eval cases (`overtaken-correction`,
  `stale-lead`, `ask-beside-passage`, `ask-question`); restoring the wording recovered
  8 of 8 repeats.
- **Skipping `<task-notification>` turns or rapid bursts**: across 5 active campaign
  transcripts, `<task-notification>` turns carried 28%–49% finding hit rates because
  subagent completions arrive in those turns.
- **Title-only `asked` rows**: across 865 local pages, 196 of 951 agent questions share
  a thread with another question, making title-only rows indistinguishable for `again`.
  Keeping each row's words capped at 120 characters (down from 300) keeps them distinct.

To rerun the evidence after future page or prompt changes:

```sh
dev/leaf-dev logs turn-end-budget --since 2026-12-25T00:00:00Z
dev/leaf-dev eval run 'turn-end-check*' --harness claude-code --base -j 4
```
