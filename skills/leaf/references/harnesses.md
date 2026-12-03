# Harness handoff and delivery

## Shared contract

Serve a page with `leaf server start <page>`: it connects delivery for this session, prints
JSON with the page's keyed `url`, and returns. Do not run `leaf server run` in an agent
turn, as it blocks ending the turn. Hand over the URL per `conversation-loop.md`, "Page
availability and handoff" (`serving-pages.md` covers unreachable URLs, `--host`, keys, and
lifetimes). Run `leaf page claim <page>` to take ownership of a page this session did not
serve.

Once the page is handed over, end your turn and do not run `leaf wait`. Your harness watches
every page this session holds and delivers input mid-turn or by waking an idle session. Run
the delivery's `acknowledge` command whenever it is non-null (`acknowledge: null` means your
harness already confirmed it; see `conversation-loop.md`, "Delivered event batches"). Follow
every event's `handling` and post replies with `leaf thread reply <answer.ref>` — chat
replies stay in the harness and never reach the page.

## Claude Code

Claude Code puts `${CLAUDE_SKILL_DIR}/../../bin/leaf` on `PATH` and watches pages via its
Stop hook. Unanswered updates return once in a turn of their own and again on the next user
prompt; when nothing was watching (e.g., after an interrupted turn), Leaf delivers a notice
through session messaging naming the page.

At turn end, an experimental check (`turn-end-check.md`) scans the conversation for unlisted
On Me asks (posting them as your messages or reopening an earlier question under its id),
swaps small stale passages in place and reports the old and new words (change them back or
rewrite them if they're wrong, and carry the change into any file you build the page from),
and flags other drift. Keep registering asks yourself, and resolve any thread it opens that
is not the user's.

**Session list (`claude agents`)** files a session by the last line of its final chat
message (`needs input:` under Needs input, `result:` under Completed; prose like "the page
will pick up comments" reads as in progress). When On Me holds anything, end with
`needs input: <what you want back>` naming those items; end with `result: <what you
delivered>` only when nothing waits on the user or running work (≤200 chars, own line,
outside a code block).

### Subagents

Subagents share this session's id and leave your input for you; pages a subagent claims
belong to this session. Keep `leaf wait` with the parent (a subagent's wait is refused while
Leaf watches, or steals input from every page you hold). Separate Claude Code sessions have
their own ids.

Each thread message comes to you, and you decide who does its work, so that the user hears
back soon while your own work goes on. Give a message whose work can run beside yours to a
fork of yourself in the background (the Agent tool's `fork` type): work that changes nothing
you are working on, such as your files and branch, the page's source or your pull requests,
settles no question you are weighing, and waits on nothing you have under way, such as a
command you are running or a change you have started. Reading, a lookup, or research that
writes only its own scratch files is such work, and the fork's answer in the thread carries
what it found. Answer a message yourself where its work is a step or two, or you have
nothing else under way. Unlike a worker that reports to you, the fork answers the message
itself, with its `answer.ref`. A later message in that thread can go to the same fork with
`SendMessage`, or to a new fork, each with its `answer.ref`. Explicitly start every message
you give a fork with `leaf task status <page> <message> running --text "<what the fork is
doing>"` before moving on — Leaf's working line in the thread does not start it.

## Codex

Applies to desktop, IDE, terminal, and hosted Codex. When Codex offers `open_in_codex`, open
the keyed URL as a browser target beside the task (still follow `conversation-loop.md` for
the final chat reply; a host starting the task on the page has already handed it over).
`leaf server start` connects delivery even when already running and restarts a stopped
adapter; follow any refusal before handing over.

Hooks offer JSON or a pointer mid-turn; while idle, the adapter queues a `leaf-delivery`
pointer or starts a turn with `leaf_delivery` tool output in an open desktop/hosted chat. A
retried delivery's `leaf delivery ack` says if an earlier turn picked it up and what it still
owes — do not redo that work. Codex without `codex queue` refuses queue connections.

In Codex's `workspace-write` sandbox, run `leaf` through the `leaf` MCP server's `run` tool
(outside the sandbox). Direct edits to pages in Leaf's state home require its `pages`
directory in Codex's writable roots ("Agent sandboxes" in `README.md`; if missing, pass the
config line from the tool's first result to the user).

Without the adapter: run `leaf wait` in unified exec (polled with `write_stdin`, acking with
`leaf delivery ack <id> && leaf wait`), or — only when the user explicitly authorizes a
visible watcher task — follow `codex-watcher.md`.

## Antigravity

When the terminal sandbox blocks `~/.local/state/leaf` and localhost, run `leaf` through the
`leaf` MCP server's `run` tool (outside the sandbox, carrying this conversation's identity).

In the Antigravity Desktop App, include `[Leaf](sidecar://leaf/leaf/)` alongside the keyed
URL in chat so the user gets a clickable pill for the sidecar panel; omit it in `agy` CLI.

Pending input or an unstarted obligation at turn end continues the turn. Idle conversations
wake automatically in the Desktop App; sandboxed `agy` CLI sessions have no idle wakes (new
input arrives at the user's next prompt). Each Antigravity subagent has its own conversation
id — keep page ownership and deliveries in the parent conversation and integrate subagent
results here.

## Pi

Experimental. Pi's extension puts `leaf` on `PATH` and watches after each run; unanswered
updates return on the next prompt. `pi --print` exits with its run with no later wakes.
