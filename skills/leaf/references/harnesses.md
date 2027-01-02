# Harness delivery and sandboxes

How each harness brings a page's updates to you, and what lets `leaf` run in its
sandbox. `SKILL.md`, "Hand over the page" and "End the turn", covers what you send the
user.

## Claude Code

Claude Code watches pages via its Stop hook. Unanswered updates return once in a turn of
their own and again on the next user prompt; when nothing was watching (e.g., after an
interrupted turn), Leaf delivers a notice through session messaging naming the page.

### Background sessions

A Claude Code background session (`$CLAUDE_JOB_DIR` is set) ends each turn's final
message (`SKILL.md`, "End the turn") with a line of its own, outside a code block
and at most 200 characters, by which `claude agents` files it: `needs input: <what you
want back>`, naming what Questions holds, or `result: <what you delivered>` once nothing
waits on the user and no work is running.

### Subagents

Subagents share this session's id, so a page a subagent claims belongs to this session,
and its input still comes to you. The Stop hook already watches, so neither you nor a
subagent runs `leaf wait`, which in a subagent would take the input of every page you
hold.

Every thread message comes to you. When its work can run beside yours, such as research
that writes only its own scratch files, give it to a fork of yourself in the background
(the Agent tool's `fork` type), so that the user hears back soon while your own work
goes on. Keep one yourself when it takes a step or two, when you have nothing else under
way, or when it touches what you are working on: your files and branch, the page's
source, your pull requests, a question you are weighing, or a command or change you have
under way.

The fork posts the answer itself, so give it the message's `answer.ref`. Before you move
on, mark the message as started. Leaf posts a progress line in the thread on its own,
but that doesn't mark it:

```bash
leaf task status <page> <message> running --text "<what the fork is doing>"
```

When a later message arrives in that thread, send it to the same fork with
`SendMessage`, or start a new one, and give it the later message's `answer.ref`.

## Codex

When a delivery is retried, `leaf delivery read` and `leaf delivery ack` say whether an
earlier turn picked it up and what is still owed. Do only what is still owed. Codex
without `codex queue` can't hold a page.

In Codex's `workspace-write` sandbox, run `leaf` through the `leaf` MCP server's `run` tool
(outside the sandbox), and keep pages in the project's `.leaf/`, which you can edit there.

Without the adapter: confirm each batch with `leaf delivery ack <id>` before handling it,
then run `leaf wait` in unified exec (polled with `write_stdin`) once the batch is handled.

## Antigravity

At turn end, pending input or an update you owe an answer and haven't started continues
the turn. Idle conversations wake automatically in both the Desktop App and `agy` CLI.
Each Antigravity subagent has its own conversation id — keep page ownership and deliveries
in the parent conversation and integrate subagent results here.

## T3 Code

Updates that arrive while your turn runs wait until the turn finishes, or until you check
`leaf page state <page>`. Once the thread is idle with no open approval or question dialog,
Leaf wakes it with a `leaf wake:` message naming `leaf delivery read <id>`. Run that
command to read the batch with each `answer.ref` and acknowledge the delivery; do not run
`leaf wait`. Starting a claimed page hands its URL to T3 Code's built-in browser pane
(`t3 browser open --in-app --reuse`), and stateless completions (thread titles and widget
`/api/llm`) dispatch through the thread's active provider (`claude`, `codex`, or `agy`).
Keep page ownership and deliveries in the parent thread, since `delegate_task` runs in a
child thread of its own.

## Pi

Experimental. Pi's extension watches after each run; unanswered updates return on the next
prompt. `pi --print` exits with its run with no later wakes.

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

Where plugins' hooks are off (`disableAllHooks`, or an organization's
`allowManagedHooksOnly`), nothing bridges the command, and `leaf` says so. Installing,
reloading or restarting won't help. If the user turned the hooks off, Leaf works once they
turn them on again. If their organization did, or its managed settings keep the sandbox
from `127.0.0.1`, promise no setting that fixes it. Give the user a request to pass on,
which whoever manages the computer can weigh:

- **What Leaf needs:** its hooks to run in Claude Code, and sandboxed commands to reach
  `127.0.0.1`, which is how the hooks run `leaf` outside the sandbox.
- **What that gives:** every `leaf` command, and Leaf's hooks, run with the user's own
  access to files and the network. Any sandboxed command can run `leaf` this way, and reach
  any other server on the computer. Leaf keeps its pages' records in the user's home
  folder, and serves pages to the user's own browser from `127.0.0.1`.

**Codex:** Leaf's plugin runs a `leaf` MCP server outside the sandbox, and you run `leaf`
commands through its `run` tool with the user's access. To approve the tool without asking,
the user can add this to `~/.codex/config.toml`:

```toml
[plugins."leaf@leaf".mcp_servers.leaf]
default_tools_approval_mode = "approve"
```

To keep pages in Leaf's state home, where they outlast the project's directory, the user
can add its `pages` directory (`$XDG_STATE_HOME/leaf/pages` if they set `XDG_STATE_HOME`)
to the sandbox's writable roots, inside their `[sandbox_workspace_write]` table if they
already have one. Every sandboxed command can then write every page.

```toml
[sandbox_workspace_write]
writable_roots = ["~/.local/state/leaf/pages"]
```

**Antigravity:** Leaf can't serve or write a page inside the terminal sandbox, so `leaf`
runs outside it, and outside Auto mode Antigravity asks the user to approve each such
command. To approve it without asking, the user can add `command(leaf)` to their allow list
(`unsandboxed(leaf)` on enterprise accounts): under **Settings > General > Global
Permissions** in the Desktop App, or in `~/.gemini/antigravity-cli/settings.json` for `agy`
CLI. Every `leaf` command then runs outside the sandbox with the user's access.

Antigravity also asks about each edit to a file outside the project, and in its default mode
about each edit anywhere. To let you edit pages without asking, the user can allow writes to
the directory that holds them, as an absolute path: the project's `.leaf`, or Leaf's `pages`
directory for every page there.

```json
{
  "permissions": {
    "allow": ["command(leaf)", "write_file(/Users/<you>/.local/state/leaf/pages)"]
  }
}
```
