# How Leaf compares with other tools

For someone choosing between Leaf and another tool, or writing something about Leaf,
such as its launch material. The last part, for Leaf's maintainers, covers formats and
hosts Leaf may meet.

A project belongs here when an agent or its user builds an interface with it, or when
the user responds through it to something an agent made. A tool doesn't belong if all it
does is run sessions, list them, or sort them by whether they are waiting for the user.

The facts come from release notes, repositories, official documentation and
announcements, read between December 9 and 21, 2026. No product was signed into or
installed, so a described behavior is what its maker says it does. Where no public text
settles a question, the entry says so. These products ship weekly, so check a claim
again before publishing it.

## What sets Leaf apart

With Leaf, the user's own agent writes an HTML page for the work in hand, and the user
comments and decides on it. A page directory on the user's machine keeps the page's
immutable revisions and an append-only log of every comment and decision ([page
storage](../src/leaf/page-storage.md)). Leaf runs beside a session the user already has
in Claude Code, Codex, Antigravity or Pi. The user's input goes back to that session,
and wakes it when it is idle.

Leaf has each property in this table, and so do other products, so no one of them makes
Leaf unique. The lists aren't complete, and some of the smaller projects belong in them
too:

| Property                                                                                        | Also true of                                                                                                                           |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| The user comments on a passage or element of an agent's page, and the comment reaches the agent | Claude artifacts, Claude Docs, OpenAI Space, Antigravity, Grok Build, Plannotator, Open Artifacts, Artideck, Crit, lavish-axi, OpenBot |
| It works beside the user's own session, with local files in reach and no account                | Plannotator, Open Artifacts, Artideck, Crit, lavish-axi                                                                                |
| Input starts a turn in an idle session                                                          | Claude artifacts, Plannotator, Open Artifacts, Artideck, Sfora                                                                         |
| The user's pick is a record of its own                                                          | Chopin, Plannotator, Artideck                                                                                                          |
| Unsent words survive a reload                                                                   | Plannotator, Sfora, OpenBot                                                                                                            |

Leaf also does the three things below. Some of the products covered here describe one of
them, or part of one, and none describes all three:

- **One page of free-form HTML can combine widgets from packages that know nothing of
  each other, with one record of all the page's comments and decisions.** A widget is an
  element such as a set of options or a diff, and a package is a folder of widgets that
  anyone can write. Open Artifacts and Artideck have nine formats each, one to an
  artifact, with free-form HTML as one of them.
- **A decision stays in force when the agent rewrites the page around it**, unless the
  user takes it back or the agent marks the changed element as asked again (`restated`).
  Artideck says this of its HTML bench, a page of controls for tuning one thing: the
  values the user set stay put. Chopin and Plannotator do part of this: they protect a
  decision from being overwritten.
- **When the agent revises a page the user has open, the page keeps their place, open
  controls and typed words.** Artideck says an update keeps the viewer's page, camera
  and comment draft.

Leaf makes no claim to be faster. The model takes nearly all of the wait between a
comment and its answer: 92% of a 19.4 s average over three Codex trials on [October
22](https://github.com/max-sixty/leaf/issues/4069#issuecomment-7605736818).

## When another tool fits better

- **You mostly review plans, documents and diffs as the agent sends them.** Plannotator
  does that in most harnesses, with question cards that keep the user's picks, and
  Claude artifacts take comments on a paid plan. Leaf is for a page the agent designs
  for one task, with the evidence, controls and decisions together on it.
- **People edit a document together, or comment under their own names.** A Leaf page has
  one user, with no accounts or co-editing. Use Claude Docs, OpenAI Space, Workbench or
  a self-hosted Chopin. Leaf's website doesn't fill that gap: it keeps private copies of
  its examples for each visitor, and has no team accounts ([website
  design](../docs/website.html), **Private sessions**).
- **The result is a link for other people.** Claude artifacts and Artideck Cloud host
  and share; Leaf exports a page as one file.
- **The user edits the document by hand.** A Leaf user comments or uses the controls the
  author gave the page.
- **The output is a deck, a spreadsheet or a film.** Claude's templates and Open
  Artifacts have editors and exports for each.
- **The agent can't run local commands.** Leaf's CLI and harness adapters need a shell.
  An HTTP document API such as Workbench's or Sfora's reaches any client.
- **An application serves many users.** Application frameworks such as CopilotKit give
  it deployment and an agent runtime of its own.
- **A short answer.** A reply in the terminal is simpler where nothing needs inspecting,
  deciding or keeping.

## Products a user would weigh against Leaf

Stars are GitHub's on December 21.

| Product                                                                                | What the agent makes                                                                   | Runs                              | How the user's answer reaches the agent                                                               |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [Leaf](../README.md) (MIT, experimental)                                               | Pages of HTML with widgets                                                             | Local                             | It enters the running turn, or wakes an idle session, in Claude Code, Codex, Antigravity and Pi       |
| [Claude artifacts](https://code.claude.com/docs/en/artifacts)                          | One HTML page, or a Docs, Slides, Sheets, Data, Whiteboard, Motion or Design template  | claude.ai, paid plans             | A comment sent to Claude reaches the publishing session, subject to its permission mode               |
| [Plannotator](https://github.com/backnotprop/plannotator) (Apache-2.0, 17.7k)          | Plans, Markdown, HTML, diffs, question cards                                           | Local                             | An idle session is woken in Claude Code, Codex, Antigravity, Pi and others                            |
| [Open Artifacts](https://github.com/openartifactsai/open-artifacts) (Apache-2.0, 1.9k) | Nine types with an editor each, free HTML among them                                   | Local                             | **Send to agent** goes to the session that owns the artifact, and starts a turn when it is idle       |
| [Artideck](https://github.com/Innei/artideck) (source-available, 1.3k)                 | Nine formats, among them an artboard of options, a document, a table and a verify page | Local, with a cloud to publish to | Claude Code, Codex and Antigravity pick answers up on their own; other harnesses read them when asked |
| [Chopin](https://github.com/githubnext/chopin) (MIT, 760)                              | An MDX planning document with decision cards                                           | Self-hosted                       | Chopin runs its own planning agent; other agents can answer decisions over MCP                        |
| [Crit](https://github.com/tomasz-tomczyk/crit) (MIT, 1.4k)                             | Nothing; the user reviews Markdown, HTML, diffs and running apps in it                 | Local                             | A `crit` process waits for the user's review and returns the comments to the agent                    |
| [lavish-axi](https://github.com/kunchenguid/lavish-axi) (MIT, 4.8k)                    | HTML pages                                                                             | Local                             | The agent polls the CLI                                                                               |
| [Nimbalyst](https://github.com/nimbalyst/nimbalyst) (MIT, 2.2k)                        | A wiki whose pages each have a type, and interactive HTML                              | Desktop app                       | Its own workspace runs the agent                                                                      |
| [Workbench](https://workbench.md/)                                                     | Multiplayer Markdown with boards, sheets and charts                                    | Hosted                            | Agents watch events over HTTP, CLI or MCP                                                             |
| [Sfora](https://www.sfora.ai/)                                                         | Shared projects, cards, posts and documents                                            | Hosted                            | Hooks deliver mentions; Claude Code, Codex, opencode and Pi wake when idle                            |
| [OpenBot](https://github.com/CopilotKit/OpenBot) (MIT, 16.7k)                          | Versioned artifacts from its own Bots                                                  | Self-hosted or cloud              | "Send to Bot" hands a thread to the person's own Bot                                                  |

### Claude artifacts and Claude Docs

Claude Code publishes a live page on claude.ai from a session signed in to a Pro, Max,
Ultra, Team or Enterprise account; API keys and other model providers can't publish. A
comment sent to Claude reaches that session, and where the permission mode allows
posting, Claude answers without stopping for approval. Only someone who can edit the
artifact can send a comment to Claude. People with only the public link can neither see
comments nor add them. An answer can be held back by a permission prompt, by plan mode,
or because the session has stopped watching for comments, as it can after several hours
without activity. The page can call claude.ai connectors but no server of the user's.
For a decision made on the page, the documentation suggests a "Copy as prompt" button
whose text the user pastes back. No public text says whether a comment keeps its passage
when the page is published again. An [installed
artifact](https://claude.com/blog/install-as-app) (beta, Mac and Windows) can read local
files and run programs once the user approves.

[Claude
Docs](https://support.claude.com/en/articles/16923645-get-started-with-claude-docs) is a
product of its own on claude.ai, on every plan, with real-time co-editing, comments, and
export to Word, PDF, Markdown and Google Docs. A comment with **Send to Claude** ticked,
or `@Claude`, asks for an edit, and Claude replies in the thread. Its help doesn't say
that a doc comment reaches a Claude Code session.

### Other labs

- **OpenAI.** [Space](https://learn.chatgpt.com/docs/space/agents) pages take comments
  that tag ChatGPT or the user's dot (their personal agent). Space reached the Plus plan
  on November 20. Its documentation doesn't mention a local Codex session. The [Browser
  Annotation API](https://learn.chatgpt.com/docs/annotations-extensibility) lets a site
  say what is selectable, and sends annotations to Codex when the user sends them.
- **Google.** [Antigravity](https://antigravity.google/docs/implementation-plan) takes
  comments on plans and artifacts. They ride on the user's next message, so they don't
  wake an idle agent.
- **xAI.** [Grok Build](https://docs.grok.com/build/agents-window/agent/design-mode)
  (formerly Cursor) sends a note on an element of the running app to the agent at once.
  Its canvases are durable artifacts, and the user can leave notes on them too.
- **GitHub.** Agents attach versioned HTML or Markdown to
  [issues](https://blog.github.com/changelog/2026-12-10-issue-artifacts-ga/) (generally
  available) and [pull
  requests](https://blog.github.com/changelog/2026-12-15-pull-request-artifacts-public-preview/)
  (public preview). The announcements don't describe comments going back to the agent.
  [Noodles](https://docs.github.com/en/github-noodles/about-github-noodles), a
  waitlisted technical preview, has pages, comments and settled decisions, and hands a
  local agent a link to read through GitHub's MCP server.
- **Microsoft.** Comments that ask Copilot to edit a Copilot Page are [in
  development](https://mc.merill.net/message/RM580449).

### Open Artifacts and Artideck

These two are the closest to Leaf. Both run beside the user's harness, keep
agent-written artifacts as plain files, and return comments to the session that made the
artifact.

Open Artifacts shows where each request stands, and marks it done when the turn that
picked it up ends. Leaf instead tracks whether the agent still owes an answer. In Open
Artifacts, a free-form HTML page can declare a shared database, uploads and comments,
and publish to a self-hosted site.

Artideck's artboard is the nearest match to the choices on a Leaf page. The agent marks
the option it recommends in each group. The user picks one per group and submits the
picks as a round. They can't change a submitted round, but can withdraw it until the
next one appears. Its verify page, which has no counterpart in Leaf, sets the built
result beside the approved design. Its license is not open source.

### Plannotator

Of the local tools, Plannotator has the clearest evidence of real use: from December 2
to 8 an average of 6,081 computers a day reported running it, before it stopped
publishing the count. It began as a hook on Claude Code's plan approval. A question card
can name an attached HTML prototype for each choice, and if the agent sends a question
again in a way that would drop the user's pick, Plannotator refuses it. Its local server
keeps the user's drafts, so they are there on any device that opens the Inbox. Its
anonymous daily ping is on by default. The hosted product,
[Spaces](https://plannotator.ai/workspaces), is open only through a waitlist.

### Chopin

Chopin, a GitHub Next research prototype, has the closest equivalent of Leaf's recorded
decisions. A decision is a record apart from the document's text. Only an explicit Save
settles it, the record says who settled it and when, and later edits can't change it.
Where a decision is tied to a passage, Save writes the answer into the passage, and
fails rather than guessing when the passage was deleted. Unlike Leaf, it runs a planning
agent of its own and lets several people edit together.

## When the agent rewrites what the user commented on

When the words a comment quotes are gone, none of these guesses which new words it
belongs to:

- **Leaf** looks for the exact quote, using the words around it where it appears more
  than once. Where the quote is gone, the thread moves to the section that held it, and
  Leaf tells the agent which threads moved ([events](../src/leaf/events.md), "Anchors").
- **Crit** marks the comment Drifted and shows the original lines.
- **Nimbalyst** leaves the thread orphaned unless the quote and its context match.
- **Sfora** tells whoever made an edit which of the document's blocks it could match
  again and which it orphaned.
- **Chopin** has this problem with decisions: saving one writes the answer into its
  passage, and fails when the passage was deleted.
- **Builder.io's** [visual
  plans](https://github.com/BuilderIO/skills/blob/main/skills/visual-plan/SKILL.md) flag
  the comment `detached`.

[Hypothesis](https://github.com/hypothesis/client), which annotates pages whose authors
don't know of the annotations, matches the quote approximately and takes the best
candidate. Leaf doesn't, because a thread moved silently to the wrong sentence would
misstate what the user said. The agent that revised the page can move the thread itself.

## Smaller projects

Each was read once, and is worth a look when its subject comes up:

- [Visual Review Page](https://github.com/pavel-molyanov/visual-review-page): shows a
  plan as a local page with an answer field under each item. In the next round, a note
  above each answer says what changed.
- [Floorplan](https://github.com/haydenschmitty/floorplan) and
  [Atlas](https://github.com/papapitufo/atlas): codebase maps.
- [Draftmux](https://github.com/raine/draftmux): the user edits a draft with a fork of
  the session alongside.
- [TasteLab](https://github.com/PostHog/tastelab): shows rounds of HTML sketches or
  draft wording through an MCP call that waits for the user's answer.
- [Impeccable Loop](https://app.impeccable.style/docs/loop.md): shows cards of a fixed
  set of kinds, and live HTML. The user's answers wake the waiting agent. It needs a
  paid plan.
- [Agent Autoloop](https://github.com/KKKKhazix/agent-autoloop): questions sent to
  Slack, Discord or Feishu, whose answers resume the session.
- [Papilot](https://github.com/PapilotAI/papilot): comments on a paper's PDF, returned
  as edits to its source.
- [Recalc](https://github.com/sshah03/recalc): a grid whose cells can be agents.
- [bypane](https://github.com/vladzima/bypane): a terminal pane with comments, sliders,
  and `ask` prompts that hold the agent until the user answers.
- [Sideshow](https://github.com/modem-dev/sideshow): a board where agents post; no
  release since September 7.
- [Agentation](https://github.com/benjitaylor/agentation): element annotation embedded
  in the user's own app.
- affectUI: React components for AI products. Its Pro license bars porting its source,
  and Leaf's maintainer decided on October 20 to take nothing more from it than Leaf
  already had.

## For Leaf's maintainers

### Interfaces the user can rebuild

These let the user's agent change an app's own interface, and the change stays for every
session. A Leaf page, by contrast, is written for one task:

- [T3 Code](https://github.com/pingdotgg/t3code/blob/main/docs/user/custom-frontends.md)
  loads the user's own build of its web app, usually a fork kept current by an agent.
- [herdr](https://github.com/herdrdev/herdr-app) reads its layouts and panels from files
  the agent edits; panels draw native elements, not HTML.
- [Claude Code mods](https://code.claude.com/docs/en/plugins/mods/overview.md) are
  JavaScript plugins that draw panes, bands and fields from a fixed set of elements,
  unsandboxed.
- [Paseo plugins](https://paseo.sh/plugins) add panels in React, and can run
  agent-written HTML in a sandboxed frame whose input goes to the plugin rather than the
  agent.

### Component formats for models

[A2UI](https://github.com/a2ui-project/a2ui),
[json-render](https://github.com/vercel-labs/json-render),
[OpenUI](https://github.com/thesysdev/openui) and
[Hashbrown](https://github.com/liveloveapp/hashbrown) give a model a catalog of
components to fill in, for a developer's application to draw. Leaf's agent writes HTML,
and can add widgets from Leaf's packages. To take in one of these formats, Leaf would
need to know four things about each component: its visible text, the parts a comment can
point at, what it records, and what it needs from the user. Without them Leaf's checks
and log couldn't read its content.

### MCP Apps

MCP Apps lets a host draw a server's `ui://` page inside the conversation. Drawing a
Leaf page there ([#4086](https://github.com/max-sixty/leaf/issues/4086)) is postponed
until a host passes that issue's acceptance test. How the hosts of the harnesses Leaf
supports behave:

| Host                                                    | Draws `ui://`      | Limits for Leaf                                                                                                                                                                                       |
| ------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code CLI, Codex CLI, Antigravity CLI and IDE, Pi | No                 | A tool that has a page returns only its text.                                                                                                                                                         |
| Claude desktop app, Code tab                            | Yes                | A page from a plugin's MCP server isn't drawn ([claude-code#115208](https://github.com/anthropics/claude-code/issues/115208), open), and `connect-src` is limited to the view's own origin.           |
| Codex desktop app                                       | Yes                | [codex#45913](https://github.com/openai/codex/issues/45913), which blocked a declared loopback address, closed as completed on December 20. Whether a build since then allows it hasn't been checked. |
| Antigravity App                                         | Yes, since v2.34.0 | [Plugin servers draw](https://antigravity.google/docs/mcp-apps), in a default-deny frame with no persistent storage.                                                                                  |

A view that reaches its server only through `tools/call`, and keeps no state in the
browser, avoids the loopback and storage limits. Version 2.2.0 of the
[extension](https://github.com/modelcontextprotocol/ext-apps) also has the host store
state for each view (`ui/set-view-state`). `ui/message` adds a message to the
conversation and asks for a turn, but only while the view is open, so delivery after it
closes still needs Leaf's watcher, the process that wakes the session ([session
lifetime](../src/leaf/session-lifetime.md#watchers)).

MCP's Events extension
([SEP-3415](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3415))
lets a server start a turn in a client that subscribed. Claude Code 2.1.345 and later
supports it as a public beta. It needs a sign-in to a paid claude.ai plan and a local
terminal session, in a permission mode other than `bypassPermissions` or `dontAsk`.
Leaf's watcher has none of those limits.
