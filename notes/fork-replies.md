# Forks of a Claude Code session

The research behind Leaf's forks of the user's Claude Code session: what Claude Code
lets a hooks module fork, measured, and how the line fork does on real pages.
`src/leaf/agents/forks.py` holds the line fork's rules, `src/leaf/agents/instructions.py`
the forks' shared helpers, and How it works' Forks tab (`docs/how-it-works.html`)
explains the design. The main thread is the session's own conversation, as against the
forks and subagents made from it.

## What a hooks module can fork

A probe module, loaded with `claude -p --plugin-dir`, forked the conversation from its
own code while the main thread's foreground Bash command ran (Claude Code 2.1.316,
Opus 5.5, 2026-10-31; the scripts are in `.tmp/fork-probe/` of the `forked-replies`
worktree, which may be gone). Each fork was asked a side question the conversation
could answer. The main turn finished normally in every run.

`$.model.fork({ prompt })` sends the main thread's last request again with `prompt`
after it, denies every tool call, and returns the reply's text whole. Leaf's turn-end
check already calls it at each turn's end (`src/leaf/agents/turn_end_check.py`).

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
for a quick answer in their prompts (`instructions.light_fork`). On the turn-end and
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
