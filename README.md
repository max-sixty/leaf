# leaf

[![maintained with tend](https://img.shields.io/badge/maintained_with-tend-bba580?logo=data:image/svg%2bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxNiAxNiI+PGcgdHJhbnNmb3JtPSJ0cmFuc2xhdGUoMCwxNikgc2NhbGUoMC4wMTI1LC0wLjAxMjUpIiBmaWxsPSIjZmZmIiBzdHJva2U9Im5vbmUiPjxwYXRoIGQ9Ik02ODAgMTEyOCBjNjIgLTk2IDY5IC0xNzggMjAgLTI0MSAtMTcgLTIyIC0yMCAtNDAgLTIwIC0xMzQgbDEgLTEwOCAyMSAyOCBjMTEgMTYgMzAgNDcgNDIgNzAgMTIgMjIgMzIgNDkgNDYgNTkgMzcgMjcgMTE0IDM4IDE4NCAyNyA5MyAtMTUgOTQgLTE4IDQ0IC03OSAtNzIgLTg4IC0xMDkgLTExMyAtMTc2IC0xMTcgLTMxIC0yIC02NCAxIC03MiA2IC0yMyAxNSAyMSA1NiAxMDcgOTggNDAgMjAgNzEgMzggNjkgNDAgLTYgNyAtODggLTE3IC0xMjYgLTM3IC00OSAtMjUgLTEwMCAtNzggLTEyMSAtMTI1IC0xNSAtMzMgLTE5IC02NiAtMTkgLTE4OCAwIC0xNTcgOCAtMTk1IDUwIC0yMzIgMTcgLTE2IDM2IC0yMCA4NSAtMTkgNjIgMSA2MyAxIDczIC0zMiA5IC0zMiA5IC0zMyAtMjIgLTQwIC01MCAtMTIgLTEzMiAtNyAtMTY0IDEwIC00MCAyMSAtNzkgNjkgLTkyIDExNCAtNSAyMCAtMTAgMTAyIC0xMCAxODIgMCA4MCAtNSAxNjIgLTExIDE4NCAtMjIgNzkgLTEzNSAxNjYgLTIzNCAxODEgLTM3IDYgLTM1IDMgMzAgLTI4IDc4IC0zOSAxNDQgLTkxIDEzMiAtMTA0IC01IC00IC0zNyAtOCAtNzEgLTggLTc3IDAgLTExNyAyNCAtMTgyIDEwOSAtNTIgNjggLTUxIDcwIDQyIDg1IDcxIDExIDE0MyAwIDE4MyAtMjkgMTYgLTExIDQwIC00MyA1NCAtNzMgMTMgLTI5IDMyIC01OSA0MSAtNjYgMTQgLTEyIDE2IC03IDE2IDU4IDAgNTkgNCA3NyAyMyAxMDIgMTkgMjYgMjMgNDYgMjUgMTMwIDMgNjcgMCA5OSAtNyA5OSAtNyAwIC0xMSAtMjMgLTEyIC01NyAwIC0zMiAtNiAtNzYgLTEyIC05NyBsLTEyIC00MCAtMjcgMzIgYy0zNCA0MSAtNDMgOTYgLTI0IDE1MSAxNCA0MSA3NSAxNDEgODYgMTQxIDMgMCAyMSAtMjQgNDAgLTUyeiIvPjwvZz48L3N2Zz4K)](https://github.com/max-sixty/tend)

> **Experimental software; not ready for general use.**

Leaf is generative UI for Claude Code, Codex, and Antigravity. Review a plan, make a
decision, or follow live work in a page you can comment on and change. The agent
responds by revising the page.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/max-sixty/leaf-assets/4a55e567b953ddb0c09c550981e4369ab38ae354/demo/session-dark.png">
  <img alt="A Leaf page with an anchored comment, the agent's reply, and a revised plan" src="https://raw.githubusercontent.com/max-sixty/leaf-assets/4a55e567b953ddb0c09c550981e4369ab38ae354/demo/session-light.png">
</picture>

<details>
<summary>Watch the comment-and-revision loop</summary>

![A Leaf page receiving a comment, revising the work, and preserving a moved card](https://raw.githubusercontent.com/max-sixty/leaf-assets/4a55e567b953ddb0c09c550981e4369ab38ae354/demo/demo.gif)

</details>

[Try Leaf on the home page](https://leaf.page/), where a small demo agent responds in your
private copy, or [explore the examples](https://leaf.page/examples/).

## Install

You need [`uv`](https://docs.astral.sh/uv/),
[`jq`](https://jqlang.github.io/jq/download/) 1.6 or newer on `PATH`, and a
browser that can reach the machine the agent runs on. No Leaf account or
configuration is required.
Users and package authors never need to build Leaf or run a package manager;
custom widgets are ordinary browser JavaScript.

Install the Leaf plugin, which includes the application, harness integration, and
Leaf's skills (`leaf` and `leaf-session-review`). The skills supply the agent's
instructions; copying them alone does not install the application.

Claude Code 2.1.275 or later, with hooks modules (an early-access Claude Code
feature), which Leaf's hooks need:

```
/plugin install leaf --marketplace max-sixty/leaf
```

Codex:

```
codex plugin marketplace add max-sixty/leaf
codex plugin add leaf@leaf
```

Antigravity (Desktop App and `agy` CLI):

```
agy plugin install https://github.com/max-sixty/leaf
```

Pi (experimental trial):

```
pi install git:github.com/max-sixty/leaf
```

Then ask: “Use Leaf to write up the options for this change.” The explicit skill is
`/leaf [topic]` in Claude Code and Antigravity, `$leaf [topic]` in Codex, and
`/skill:leaf [topic]` in Pi; without a topic, it presents the work already under
discussion. The result opens in a browser page (or a side pane in Antigravity Desktop
and Codex Desktop), and comments and choices return to the same agent session. See
[harness support](https://leaf.page/how-it-works/#harnesses) for what each harness
provides.

<details>
<summary>Browser and environment requirements</summary>

Known functional limitations and accepted visual differences in current browsers
are recorded in [Browser support gaps](notes/browser-support.md).

The first run syncs the plugin's uv environment through your configured package
index. Render checks and exports use the executable named by
`LEAF_BROWSER_EXECUTABLE`, `CHROME_PATH`, or `CHROME_BIN`, then installed Google
Chrome, then the first `google-chrome`, `google-chrome-stable`, `chrome`,
`chromium`, or `chromium-browser` on `PATH`. A render check of a page last shown in
Firefox uses the installed Firefox instead, where there is one. Claude Code's
background watch also requires `python3` on `PATH`, and Antigravity Desktop's
embedded pane requires `node` on `PATH`.

Pages are served on loopback, or on the SSH destination in a session you reached
over SSH. To open them from another device, such as a phone on your tailnet, set
`host` in `~/.config/leaf/config.toml` to the name that device reaches this machine
by:

```toml
host = "laptop.tail1234.ts.net"
```

Each new page then listens on every interface, behind its access key, and its URL
names that host wherever you open it.

In Claude Code, background `Stop` and `UserPromptSubmit` hooks watch the
session's pages between turns. If a Leaf hook fails to start, Leaf pauses and
says so above the prompt; `/reload-plugins` resumes it. While the session holds
a page, Leaf moves a foreground shell command still running after 90 s to the
background so your comments reach the agent between its steps.

Above the prompt, the hooks module shows a line for each page the session owns, with
a link, how much waits on you and the first item's name, the agent's status, and how
many threads hold replies you haven't read. While anything waits on you, a `more`
button lists it under the line. Press `Ctrl+X Tab` then `Enter` to open the first
page in your browser, or, in a session you reached over SSH, copy its link to your
clipboard.

When input arrives while nothing watches a page, as can happen after you interrupt a
turn, the page messages its session. A session that bypasses permissions holds that
message for your approval unless Claude Code's `crossSessionInbound` setting is
`"accept"`.

</details>

<details>
<summary>Agent sandboxes</summary>

Leaf's hooks run outside an agent's sandbox, but `leaf` commands run wherever the
agent's shell commands do. The sandbox can block access to resources Leaf needs:
writes to its state in `~/.local/state/leaf`, a port on localhost for the page server, and
a browser for render checks.

In Claude Code, Leaf's hooks module starts a bridge outside the sandbox before a
`leaf` command, and each sandboxed `leaf` command hands itself to the bridge
through the sandbox's network proxy. The first time in a session, Claude Code asks
whether to allow that connection. To allow it without asking, add `127.0.0.1` to Claude Code's settings,
such as `~/.claude/settings.json`:

```json
{ "sandbox": { "network": { "allowedDomains": ["127.0.0.1"] } } }
```

Allowing `127.0.0.1` lets every sandboxed command reach any server listening on
this machine's loopback, Leaf's bridge among them, and through the bridge run
`leaf` commands with your own access, as Leaf's hooks already run.

Codex's sandbox gives a command no such route, so Leaf's Codex plugin adds an MCP
server, `leaf`, which Codex starts outside the sandbox. In the sandbox the agent runs
`leaf` commands with the server's `run` tool. The first time, Codex asks whether to
allow the tool, for the session or always. Allowing it lets the agent run any `leaf`
command with your own access, including a package's scripts, with arguments it
chooses. To allow it without being asked, add this to `~/.codex/config.toml`:

```toml
[plugins."leaf@leaf".mcp_servers.leaf]
default_tools_approval_mode = "approve"
```

The agent's own edits to a page's files still run in Codex's sandbox, which lets
them write only the task's directory and the temporary directories. So Codex
refuses each edit to a page in Leaf's state home, or asks you to approve it. To let
the agent edit pages there, add the state home's `pages` directory to the sandbox's
writable roots in `~/.codex/config.toml`, inside the `[sandbox_workspace_write]`
table if you already have one:

```toml
[sandbox_workspace_write]
writable_roots = ["~/.local/state/leaf/pages"]
```

If you set `XDG_STATE_HOME`, the directory is `$XDG_STATE_HOME/leaf/pages`. Every
command the sandbox runs can then write every page's files, as it can the task's
directory.

Antigravity's terminal sandbox also blocks writes to `~/.local/state/leaf` and localhost
connections. Leaf's Antigravity plugin declares the same `leaf` MCP server in
`mcp_config.json`, which Antigravity runs outside the sandbox, so sandboxed sessions run
`leaf` commands through its `run` tool.

</details>

## Explore and extend

- [Examples](https://leaf.page/examples/): pages agents built for plan reviews,
  decisions, editable drafts, code reviews, interactive playgrounds, and live work.
- [Using a page](https://leaf.page/using/): the floating panel, threads, On Me, and
  the keyboard and touch routes.
- [How it works](https://leaf.page/how-it-works/): the exchange between agent and
  page, [harness support](https://leaf.page/how-it-works/#harnesses), the event log,
  revisions, and the browser runtime.
- [Extending](https://leaf.page/extending/): themes, layouts, packages, and widgets
  your agent builds for a task and reuses in later pages.
- [Principles](skills/leaf/SOUL.md) and [Leaf skill](skills/leaf/SKILL.md): what
  users and authors can count on, and the agent instructions for authoring, serving,
  and continuing a Leaf page.
- [Session review](skills/leaf-session-review/SKILL.md): run `/leaf:leaf-session-review`
  in Claude Code (`$leaf-session-review` in Codex, `/skill:leaf-session-review` in
  Pi, or ask for the `leaf-session-review` skill in Antigravity) on your local
  sessions to surface improvements to Leaf and to your own Leaf practice.
