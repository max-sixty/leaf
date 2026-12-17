# Harness handoff and delivery

## Shared contract

Serve a page with `leaf server start <page>`: it activates saved source, connects
delivery for this session, prints JSON with the keyed `url`, the On lists' counts
(`on_user`, `on_agent`) and `source_error`, and returns. Do not run `leaf server run` in an
agent turn, as it blocks ending the turn. Hand over the URL per `conversation-loop.md`,
"Page availability and handoff" (`serving-pages.md` covers unreachable URLs, `--host`, keys,
and lifetimes). Run `leaf page claim <page>` to take ownership of a page this session did
not serve. Both refuse a second claim while this session holds another page unless
`--alongside` is passed (close a finished page with `leaf page close <page>` first, or
pass `--lifetime persistent` on `server start` to serve unclaimed).

Once the page is handed over, end your turn and do not run `leaf wait`. Your harness watches
every page this session holds and delivers input mid-turn or by waking an idle session.
Handle each delivery's `ack` state per `conversation-loop.md`, "Delivered event
batches". Follow every event's `handling` and post replies with
`leaf thread reply <answer.ref>` — chat replies stay in the harness and never reach the
page.

## Claude Code

Claude Code puts `${CLAUDE_SKILL_DIR}/../../bin/leaf` on `PATH` and watches pages via its
Stop hook. Unanswered updates return once in a turn of their own and again on the next user
prompt; when nothing was watching (e.g., after an interrupted turn), Leaf delivers a notice
through session messaging naming the page.

At first handoff, when Claude Desktop offers its built-in Browser pane (`preview_start`
with `url`, or `browser_repl`), open the keyed URL in a tab beside the chat. Still include
the URL in the final chat reply (`conversation-loop.md`), and if the pane is unavailable or
the user declines access, move on with the chat link rather than retrying.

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
doing>"` before moving on, since the line fork's progress message in the thread doesn't
start it.

## Codex

Applies to desktop, IDE, terminal, and hosted Codex. When Codex offers `open_in_codex`, open
the keyed URL as a browser target beside the task (still follow `conversation-loop.md` for
the final chat reply; a host starting the task on the page has already handed it over).
`leaf server start` connects delivery even when already running and restarts a stopped
adapter; follow any refusal before handing over.

A retried delivery's `leaf delivery read` or `leaf delivery ack` says if an earlier turn
picked it up and what it still owes — do not redo that work. Codex without `codex queue`
refuses queue connections.

In Codex's `workspace-write` sandbox, run `leaf` through the `leaf` MCP server's `run` tool
(outside the sandbox). Direct edits to pages in Leaf's state home require its `pages`
directory in Codex's writable roots ([Sandboxes](#sandboxes)).

Without the adapter: confirm each batch with `leaf delivery ack <id>` before handling it,
then run `leaf wait` in unified exec (polled with `write_stdin`) once the batch is handled.

## Antigravity

At turn end, pending input or an update you owe an answer and haven't started continues
the turn. Idle conversations wake automatically in both the Desktop App and `agy` CLI.
Each Antigravity subagent has its own conversation id — keep page ownership and deliveries
in the parent conversation and integrate subagent results here.

## Pi

Experimental. Pi's extension puts `leaf` on `PATH` and watches after each run; unanswered
updates return on the next prompt. `pi --print` exits with its run with no later wakes.

## Sandboxes

These settings are the user's to make. When a sandbox blocks `leaf`, tell the user which
settings below would let it run in your harness, and what each allows; don't edit these
files yourself.

**Claude Code:** Leaf's hooks module bridges sandboxed `leaf` commands over loopback, and
Claude Code asks once a session whether to allow that connection. To allow it without
asking, the user can add `127.0.0.1` to `~/.claude/settings.json`. Every sandboxed command
can then reach any loopback server, and through Leaf's bridge run `leaf` commands with the
user's access.

```json
{ "sandbox": { "network": { "allowedDomains": ["127.0.0.1"] } } }
```

**Codex:** Leaf's plugin runs a `leaf` MCP server outside the sandbox, and you run `leaf`
commands through its `run` tool with the user's access. To approve the tool without asking,
the user can add this to `~/.codex/config.toml`:

```toml
[plugins."leaf@leaf".mcp_servers.leaf]
default_tools_approval_mode = "approve"
```

To let you edit page files, the user can add Leaf's `pages` directory
(`$XDG_STATE_HOME/leaf/pages` if they set `XDG_STATE_HOME`) to the sandbox's writable
roots, inside their `[sandbox_workspace_write]` table if they already have one. Every
sandboxed command can then write every page.

```toml
[sandbox_workspace_write]
writable_roots = ["~/.local/state/leaf/pages"]
```

**Antigravity:** When the terminal sandbox is on, you run `leaf` with `BypassSandbox: true`
on `run_command`, and Antigravity asks the user to approve each such command. To approve it
without asking, the user can add `command(leaf)` to their allow list (`unsandboxed(leaf)` on
enterprise accounts): under **Settings > General > Global Permissions** in the Desktop App,
or in `~/.gemini/antigravity-cli/settings.json` for `agy` CLI. Every `leaf` command then runs
outside the sandbox with the user's access.

To let you edit page files without asking, the user can also allow writes to Leaf's `pages`
directory (`/Users/<you>/.local/state/leaf/pages`, as an absolute path). You can then edit
every page without asking.

```json
{
  "permissions": {
    "allow": ["command(leaf)", "write_file(/Users/<you>/.local/state/leaf/pages)"]
  }
}
```
