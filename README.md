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
private copy, or [explore the examples](https://leaf.page/examples/):

<table>
  <tr>
    <td width="33%" valign="top">
      <a href="https://leaf.page/examples/notification-playground/"><img alt="Interactive deployment notification playground with live presets and sliders" src="https://raw.githubusercontent.com/max-sixty/leaf-assets/4a55e567b953ddb0c09c550981e4369ab38ae354/examples/example-notification-playground.jpg"></a><br>
      <strong>Playgrounds</strong> — tune parameters against live candidates
    </td>
    <td width="33%" valign="top">
      <a href="https://leaf.page/examples/alert-review/"><img alt="On-call alert review workspace with queue sidebar, chart, and option cards" src="https://raw.githubusercontent.com/max-sixty/leaf-assets/4a55e567b953ddb0c09c550981e4369ab38ae354/examples/example-alert-review.jpg"></a><br>
      <strong>Workspaces</strong> — triage queues with charts and decisions
    </td>
    <td width="33%" valign="top">
      <a href="https://leaf.page/examples/pr-walkthrough/"><img alt="Pull request review page with findings, status pills, and approval decision" src="https://raw.githubusercontent.com/max-sixty/leaf-assets/4a55e567b953ddb0c09c550981e4369ab38ae354/examples/example-pr-walkthrough.jpg"></a><br>
      <strong>Code reviews</strong> — narrative beside the exact diff
    </td>
  </tr>
</table>

- **Live back-and-forth with your active session.** Comments on exact passages,
  choices, board moves, and edits flow back to the agent mid-turn or wake it when
  idle.
- **State survives revisions.** Your decisions, card positions, open threads,
  reading position, and unsent drafts stay intact as the agent updates the page.
- **Ordinary HTML, no build step.** Pages compose opt-in themes (`reading`, `ui`)
  and packages of plain browser JS; your agent can write a new widget when a task
  calls for one.

## Install

You need [`uv`](https://docs.astral.sh/uv/),
[`jq`](https://jqlang.github.io/jq/download/) 1.6 or newer on `PATH`, and a
browser that can reach the machine the agent runs on. No Leaf account or
configuration is required.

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

Render checks and exports use Chrome or Chromium (set `LEAF_BROWSER_EXECUTABLE` to
name one), and a render check of a page last shown in Firefox uses your installed
Firefox. Claude Code's background watch also needs `python3` on `PATH`, and
Antigravity Desktop's embedded pane needs `node` on `PATH`. See
[Browser support gaps](notes/browser-support.md) for known browser limits.

Pages bind loopback by default (or the SSH host in an SSH session). To open pages
from another device, such as a phone on your tailnet, set `host` in
`~/.config/leaf/config.toml`; each new page then listens on every interface,
behind its access key:

```toml
host = "laptop.tail1234.ts.net"
```

</details>

<details>
<summary>Agent sandboxes</summary>

Sandboxed shell commands can be blocked from `~/.local/state/leaf`, localhost, or
Chrome.

**Claude Code:** Leaf's hooks module bridges sandboxed `leaf` commands over
loopback, and Claude Code asks once a session whether to allow that connection. To
allow it without asking, add `127.0.0.1` to `~/.claude/settings.json`. Every
sandboxed command can then reach any loopback server, and through Leaf's bridge
run `leaf` commands with your access.

```json
{ "sandbox": { "network": { "allowedDomains": ["127.0.0.1"] } } }
```

**Codex:** Leaf's plugin runs a `leaf` MCP server outside the sandbox, and the
agent runs `leaf` commands through its `run` tool with your access. To approve the
tool without asking, add this to `~/.codex/config.toml`:

```toml
[plugins."leaf@leaf".mcp_servers.leaf]
default_tools_approval_mode = "approve"
```

To let the agent edit page files, add Leaf's `pages` directory
(`$XDG_STATE_HOME/leaf/pages` if you set `XDG_STATE_HOME`) to the sandbox's
writable roots, inside your `[sandbox_workspace_write]` table if you have one.
Every sandboxed command can then write every page.

```toml
[sandbox_workspace_write]
writable_roots = ["~/.local/state/leaf/pages"]
```

**Antigravity:** Leaf's plugin declares the same `leaf` MCP server in
`mcp_config.json`, so sandboxed sessions run `leaf` commands through its `run`
tool outside the terminal sandbox.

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
