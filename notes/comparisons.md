# How Leaf compares with other tools

For someone choosing between Leaf and another tool, or writing something about Leaf,
such as its launch material. The last part, for Leaf's maintainers, covers formats and
hosts Leaf may meet.

A project belongs here when an agent or its user builds an interface with it, or when
the user responds through it to something an agent made. A tool doesn't belong if all it
does is run sessions, list them, or sort them by whether they are waiting for the user.
The note isn't a full survey. It covers the projects that many people use, and those that
do something the others here don't.

The facts come from release notes, repositories, official documentation and
announcements, read between December 9 and 31, 2026. Seven tools were also installed and
used in Claude Code, for the same four tasks, twice, in December 2026: Claude Code
alone, Plannotator, Open Artifacts, Artideck, Crit, lavish-axi and visual-explainer. The
tasks were a plan with open choices, new looks for a settings page, a code change to
review and a question about a data file. marimo was used the same way for three
questions about data files. One feature was also built twice, as a Leaf package and as a
plugin for Pi Roam ([below](#pi-roam)). Each tool's entry gives its version, and the
points after it are what was seen, unless they name another source. Another version or
harness may differ. No other product was installed or signed into, apart from one Claude
artifact, so any other described behavior is what its maker says it does or what its
source shows. Where no public text settles a question, the entry says so. These products
ship weekly, so check a claim again before publishing it.

## What sets Leaf apart

With Leaf, the user's own agent writes an HTML page for the work in hand, and the user
comments and decides on it. A page directory on the user's machine keeps the page's
immutable revisions and an append-only log of every comment and decision ([page
storage](../server/storage/page-storage.md)). Leaf runs beside a session the user already has
in Claude Code, Codex, Antigravity or Pi. The user's input goes back to that session,
and wakes it when it is idle.

Leaf has each property in this table, and so do other products, so no one of them makes
Leaf unique. The lists aren't complete, and some of the smaller projects belong in them
too:

| Property                                                                                        | Also true of                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The user comments on a passage or element of an agent's page, and the comment reaches the agent | Claude artifacts, Claude Docs, OpenAI Space, Antigravity, Grok Build, Pi Roam (its documents and diffs), Fabric (on its author's site, when the comment tags a model), Plannotator, Open Artifacts, Artideck, Crit, lavish-axi, visual-explainer (the user pastes it, except from its Glimpse window in Pi), Claude Code (its plan pane), OpenBot |
| It works beside the user's own session, with local files in reach and no account                | Plannotator, Open Artifacts, Artideck, Crit, lavish-axi, visual-explainer                                                                                                                                                                                                                                                                         |
| Input starts a turn in an idle session                                                          | Claude artifacts, Pi Roam, Plannotator, Open Artifacts (once its skill is loaded), Artideck, Crit (when the user finishes a review), lavish-axi (while its poll runs), visual-explainer (from its Glimpse window in Pi), Sfora                                                                                                                    |
| The user's pick is a record of its own                                                          | Chopin, Plannotator, Artideck                                                                                                                                                                                                                                                                                                                     |
| Unsent words survive a reload                                                                   | Pi Roam (document comments, once added), Fabric (comments on its author's site, by its code), Plannotator (in its Inbox), Crit, lavish-axi (queued notes, and by its code those on an element), visual-explainer (comments, once added), Sfora, OpenBot                                                                                           |

Leaf also does the three things below. Some of the products covered here describe one of
them, or part of one, and none describes all three:

- **One page of free-form HTML can combine widgets from packages that know nothing of
  each other, with one record of all the page's comments and decisions.** A widget is an
  element such as a set of options or a diff, and a package is a folder of widgets that
  anyone can write. Open Artifacts and Artideck have nine formats each, one to an
  artifact, with free-form HTML as one of them.
- **A decision stays in force when the agent rewrites the page around it**, unless the
  user takes it back or the agent marks the changed element as asked again (`invalidated`).
  Artideck says this of its HTML bench, a page of controls for tuning one thing: the
  values the user set stay put. Chopin and Plannotator protect a
  decision from being overwritten, and a Pi Roam widget can keep values that carry over
  to its next version.
- **When the agent revises a page the user has open, the page keeps their place, open
  controls and typed words.** Artideck says an update keeps the viewer's page, camera
  and comment draft, though a draft on a passage that the update rewrote was lost when
  tried. A document in Open Artifacts kept such a draft when tried
  ([below](#open-artifacts-and-artideck)). Pi Roam keeps the reader's place and unsent
  comments in a Markdown document, but loads each new version of an HTML widget afresh.

Leaf makes no claim to be faster. The model takes nearly all of the wait between a
comment and its answer: 92% of a 19.4 s average over three Codex trials on [October
22](https://github.com/max-sixty/leaf/issues/4069#issuecomment-7605736818).

## When another tool fits better

- **You mostly review plans, documents and diffs as the agent sends them.** Plannotator
  does that in most harnesses, with question cards that keep the user's picks, a guided
  order for reading a diff, and one Inbox for every project's agents. Claude artifacts
  take comments on a paid plan. Leaf is for a page the agent designs for one task, with
  the evidence, controls and decisions together on it.
- **The agent builds an app that people go on using together**, such as an issue tracker
  or a family calendar. Pi Roam is made for that: its agent writes the app, and other
  people join by a link, each with a role. In Cloudflare OS, a company's employees build
  and share apps. In Fabric, an early prototype, anyone can copy an app whose owner has
  opened its source, and send changes back. [Other systems for shared
  apps](#other-systems-for-shared-apps) lists more.
- **People edit a document together, or comment under their own names.** A Leaf page has
  one user, with no accounts or co-editing. Use Claude Docs, OpenAI Space, Workbench, Pi
  Roam or a self-hosted Chopin. Leaf's website doesn't fill that gap: it keeps private
  copies of its examples for each visitor, and has no team accounts ([website
  design](../docs/website.html), **Private sessions**).
- **The result is a link for other people.** Claude artifacts and Artideck Cloud host
  and share, and a team can run Artifact Server or Dropshelf on its own servers. Leaf
  exports a page as one file.
- **The user explores a dataset, or keeps the analysis as code.** marimo gives them every
  row to page through and a notebook they can run again.
- **The user edits the document by hand.** A Leaf user comments or uses the controls the
  author gave the page. Documents in Open Artifacts and Artideck can be edited in place.
- **The output is a deck, a spreadsheet or a film.** Claude's templates and Open
  Artifacts have editors and exports for each. Artideck also makes decks, and
  visual-explainer makes decks and video.
- **The agent can't run local commands.** Leaf's CLI and harness adapters need a shell.
  An HTTP document API such as Workbench's or Sfora's reaches any client.
- **An application serves many users.** Application frameworks such as CopilotKit give
  it deployment and an agent runtime of its own.
- **A short answer.** A reply in the terminal is simpler where nothing needs inspecting,
  deciding or keeping.

## Products a user would weigh against Leaf

Stars are GitHub's on December 22.

| Product                                                                                | What the agent makes                                                                                                       | Runs                                                         | How the user's answer reaches the agent                                                                                                                                                      |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Leaf](../README.md) (MIT, experimental)                                               | Pages of HTML with widgets                                                                                                 | Local                                                        | It enters the running turn, or wakes an idle session, in Claude Code, Codex, Antigravity and Pi                                                                                              |
| [Claude Code](https://code.claude.com/docs/en/overview) alone                          | Answers, tables and charts in the terminal, a plan in a side pane, HTML files                                              | Local, with a Claude account, an API key or a cloud provider | The user types in the terminal, or comments on a line of the plan                                                                                                                            |
| [Claude artifacts](https://code.claude.com/docs/en/artifacts)                          | One HTML page, or a Docs, Slides, Sheets, Data, Whiteboard, Motion or Design template                                      | claude.ai, paid plans                                        | A comment sent to Claude reaches the publishing session, subject to its permission mode                                                                                                      |
| [Pi Roam](https://pi.dev/roam) (MIT, alpha)                                            | HTML widgets, Markdown documents, sketch boards, and whole apps as plugins                                                 | Self-hosted, with a desktop app                              | It goes to Roam's own agent as the user's message, and starts a turn when the agent is idle                                                                                                  |
| [Fabric](https://stevekrouse.com/fabric) (prototype, no license stated)                | Web apps that carry their own editor, comments, history and source                                                         | On the user's computer or Cloudflare account                 | On its author's site, a comment that tags a model starts that model on the server; the owner's own agent connects over MCP, and a comment doesn't wake it                                    |
| [Plannotator](https://github.com/backnotprop/plannotator) (MIT or Apache-2.0, 17.7k)   | Plans, Markdown, HTML, diffs, question cards, guided reviews                                                               | Local                                                        | A plan or code review goes back as one batch, with an `@` in code review to send one comment at once; an Inbox reply wakes an idle session in Claude Code, Codex, Antigravity, Pi and others |
| [Open Artifacts](https://github.com/openartifactsai/open-artifacts) (Apache-2.0, 2.0k) | Nine types with an editor each, free HTML among them                                                                       | Local                                                        | **Send to Claude**, or another agent, goes to the session that owns the artifact, and starts a turn when it is idle, if it has loaded the plugin's skill                                     |
| [Artideck](https://github.com/Innei/artideck) (source-available, 1.3k)                 | Nine formats, among them an artboard of options, a document, a table and a verify page                                     | Local, with a cloud to publish to                            | Claude Code, Codex, Antigravity, Pi, OMP and LobeHub (with a plugin) pick answers up on their own; other harnesses read them when asked                                                      |
| [Chopin](https://github.com/githubnext/chopin) (MIT, 760)                              | An MDX planning document with decision cards                                                                               | Self-hosted                                                  | Chopin runs its own planning agent; other agents can answer decisions over MCP                                                                                                               |
| [Crit](https://github.com/tomasz-tomczyk/crit) (MIT, 1.4k)                             | A "story", which walks through a diff in chapters; otherwise the user reviews Markdown, HTML, diffs and running apps in it | Local                                                        | **Finish Review** returns every comment at once to a waiting `crit` process, which wakes an idle Claude Code session                                                                         |
| [lavish-axi](https://github.com/kunchenguid/lavish-axi) (MIT, 4.8k)                    | HTML pages, with Mermaid diagrams the user can edit as whiteboards                                                         | Local                                                        | The CLI holds a long poll that returns it. In Claude Code the poll runs in the background, and its return wakes an idle session                                                              |
| [visual-explainer](https://github.com/nicobailon/visual-explainer) (MIT)               | One HTML file led by drawings: a plan, a review, a comparison, slides; also video                                          | Local                                                        | The user pastes one reply into the terminal; in Pi, its Glimpse window can send it                                                                                                           |
| [marimo](https://github.com/marimo-team/marimo) (Apache-2.0, 24.1k)                    | Python notebooks of text, charts and tables                                                                                | Local                                                        | The user types in the terminal, or adds notes to parts of the notebook and tells the agent there to read them                                                                                |
| [Nimbalyst](https://github.com/nimbalyst/nimbalyst) (MIT, 2.2k)                        | A wiki whose pages each have a type, and interactive HTML                                                                  | Desktop app                                                  | Its own workspace runs the agent                                                                                                                                                             |
| [Workbench](https://workbench.md/)                                                     | Multiplayer Markdown with boards, sheets and charts                                                                        | Hosted                                                       | Agents watch events over HTTP, CLI or MCP                                                                                                                                                    |
| [Sfora](https://www.sfora.ai/)                                                         | Shared projects, cards, posts and documents                                                                                | Hosted                                                       | Hooks deliver mentions; Claude Code, Codex, opencode and Pi wake when idle                                                                                                                   |
| [OpenBot](https://github.com/CopilotKit/OpenBot) (MIT, 16.7k)                          | Versioned artifacts from its own Bots                                                                                      | Self-hosted or cloud                                         | "Send to Bot" hands a thread to the person's own Bot                                                                                                                                         |

### Claude Code alone

This is what a user has before adding Leaf. Version 2.1.358 was used on December 25, in
the terminal:

- **A plan can open in a side pane.** The user moves to a paragraph or list item and
  types a comment. Claude answers under that item and revises the plan in place, with
  the changed lines marked. A plan opened there in one task, and was printed in the
  conversation in another. Escape leaves the pane, and pressed again it interrupts
  Claude.
- **It draws charts in the terminal**, as lines or bars with dates marked on them. The
  user can't point at a part of one, so they name the date.
- **`/diff` opens the session's changes beside the conversation**, with a control on
  each file to ask about it. It showed nothing for a branch committed before the session
  began.
- **For looks to choose between, it wrote an HTML file** with controls beside a preview.
  The user copied the chosen settings into the terminal, and a reload put them back to
  their start. Signed in with artifacts on, it published an artifact instead.
- **A half-typed line wasn't kept.** When the terminal was closed on one,
  `claude --continue` reopened the conversation without that line.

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

### Pi Roam

[Pi Roam](https://earendil.com/posts/pi-roam/) is a workspace for agents from Earendil,
which makes the Pi CLI. It became a public alpha on December 21. The user runs it as a
server on their own machine and opens it in a browser or a desktop app. Roam runs its own
agents and keeps their sessions, files and apps in one place. Invited people see the same
session live.

Most of Roam is plugins, its coding app included, and the agent can write more of them.
Three of the [built-in
plugins](https://github.com/earendil-works/pi/tree/main/apps/roam/plugins) cover work a
user might do on a Leaf page:

- **An HTML widget** is one HTML document in a sandboxed frame, with every version kept.
  Its script can store values that every viewer and the agent share, and can send a
  value to the agent as the user's message.
  Roam keeps only the latest value of what a script stores, so the widget's author
  decides whether to record who picked what, and when.
- **A Markdown document** is edited by people and agents at the same time. The user
  selects passages, writes comments on them, and sends the comments together. They then
  appear in the chat rather than as threads on the document.
- **Review comments on a diff** are threads, which the agent can answer and resolve.

For a page that an agent makes, Leaf does more:

- **It works with the session the user already runs**, in Claude Code, Codex, Antigravity
  or the Pi CLI. Roam can use Claude and Codex models, but only in its own sessions.
- **The user comments on any part of the page**, down to a row inside a widget. In Roam
  they comment on a document's text or a diff's lines, and on no part of an HTML widget.
- **A revision keeps the user's picks and typed words.** A new version of a Roam HTML
  widget loads afresh, and loses whatever its script hadn't stored.
- **Every widget gets undo, one delivery of each answer, and a state that the agent can
  read.** In Roam, a plugin's author writes each of these.

Roam does more around the page. People share it, each with a role, and a plugin can run
code on the server, give the agent tools, and add to or replace most of the interface. A
plugin could also give Roam what Leaf gives a page: the Markdown documents plugin takes
comments and shows edits in place, and it uses only the API open to every plugin.

To compare the two for an author, agents on one model built the same sign-off as a Leaf
package and as a plugin for Roam 1.12.0, once each, on December 31. The user approves or
rejects three changes, types a reason for a rejection, and presses Done. Both work, and
both keep the marks through a reload and in a second tab. They differ in what the author
writes:

| Part of the sign-off                         | Leaf package               | Roam plugin                            |
| -------------------------------------------- | -------------------------- | -------------------------------------- |
| All of its code, without tests               | 233 lines                  | 326 lines                              |
| Tell the agent at Done, and not at each mark | One key of the declaration | A message that the author composes     |
| Count a retried press once                   | Leaf does it               | A fixed id that the author gives it    |
| Let the agent read the marks at any time     | Leaf does it               | A tool that the author writes          |
| Undo a mark, or comment on one change        | Leaf does it               | Not there, and the author's to write   |
| Say who may press                            | Not there                  | A role that the author puts on the act |

Agents have full access to the machine they work on, because sandboxing hasn't shipped.
Leaf has no adapter for Roam, so a comment on a Leaf page wouldn't wake an idle agent
there. Leaf's Pi adapter is an extension of the Pi CLI, which Roam doesn't load.

### Fabric

[Fabric](https://stevekrouse.com/fabric) is Steve Krouse's prototype for web apps that
people and agents change from inside the running app. He introduced it on December 26,
in an essay on his own website, which runs on it. A Leaf page is written for one task in
a session, while a Fabric app is a website that stays up after the session ends.

An app's login, editor, comments, version history and pull requests are plugins in its
own source, so its owner or an agent can change them like the rest of the app. A change
is live in under a second, and every version is kept. Anyone can copy an app whose owner
has opened its source, and [send a change
back](https://fabric.stevekrouse.com/protocol) over HTTP without an account. Each app
chooses its plugins. By its source, Krouse's own website works with agents like this:

- **A comment** goes on selected words or a page element. If it tags a model, such as
  `@opus`, that model runs on the server and answers in the thread. For Krouse it can
  also publish a change to the site, and for anyone else it can only read what is
  public. The code that runs the model isn't in the source that a copy gets.
- **The owner's own agent** connects over MCP to read the source, publish a version or
  undo one. A comment that tags Krouse's Claude Code waits until he asks it to read.
- **A suggested edit** is a comment that holds the new words. When the owner accepts it,
  the page changes in one new version, which the owner can undo.

### Other systems for shared apps

Pi Roam and Fabric are examples of malleable software, which the people who use it can
change. Other systems take different approaches. Stars are GitHub's on December 26.

- **[Cloudflare OS](https://github.com/cloudflare/cloudflare-os)** (Apache-2.0, 12.2k)
  is an agent workspace that a company runs for its staff. Thousands of Cloudflare's
  employees [used the first version
  daily](https://blog.cloudflare.com/cloudflare-os/). In October, Cloudflare said that
  [thousands of organizations](https://blog.cloudflare.com/managed-cloudflare-os/) had
  started using the open-source rewrite. Each document, deck or app is a separate copy of
  a small program, and an agent can change that copy's code. When the original program
  changes, the user can review and accept an update that combines both sets of changes.
  When an agent's action needs approval, the system simulates the result, so the agent
  carries on and the user approves or rejects the action later. If an agent rewrites
  words in a document while the user is changing them, the user's version wins.
- **[Quick](https://shopify.engineering/quick)** is Shopify's internal web host, which
  other companies can't use. By June 2026 it had more than 50,000 sites, and over half of
  Shopify's employees had made one. A site is a folder of HTML that any employee can open
  or overwrite. Its pages can call a small, fixed set of services, such as a database, AI
  models and live updates between viewers, and Quick supplies skills that teach an agent
  to use them. One site can import another's code, and employees share libraries that
  way, including some that add comments to a page.
- **[Patchwork](https://patchwork.inkandswitch.com/)**, from the research lab Ink &
  Switch, had its first public release in July 2026, and the lab
  [works in it every day](https://www.inkandswitch.com/newsletter/dispatch-017/).
  Different tools can open the same document, and people can combine tools that weren't
  designed to work together. The lab provides a skill that teaches coding agents to build
  new tools. Patchwork is built on
  [Automerge](https://github.com/automerge/automerge) (MIT, 6.8k), a library that merges
  changes made at the same time or offline.
- **[Playbit](https://playbit.app/)** runs apps on each person's own Mac or iPhone, where
  they work offline and sync. While a developer or their coding agent changes an app,
  everyone using it in the same session gets the new version at once. If the new code
  doesn't compile, the last working version stays open.
- **[Webstrates](https://webstrates.net/)**, a research project from Aarhus University,
  and **[Hyperclay](https://hyperclay-website.pages.dev/docs/how-hyperclay-works/)**
  store an app's data and code together, in the page itself. Webstrates saves each change
  to the open page's HTML and shows it to everyone viewing the page. Its makers wrote up
  [what they learned in ten years](https://hal.science/hal-03860618). A Hyperclay app is
  one HTML file, and saving it sends the whole file to the server. Leaf records decisions
  apart from the page's HTML, so they survive when the agent rewrites the page.

### Other labs

- **OpenAI.** [Space](https://learn.chatgpt.com/docs/space/agents) pages take comments
  that tag ChatGPT or the user's dot (their personal agent). Space reached the Plus plan
  on November 20. Its documentation doesn't mention a local Codex session. The [Browser
  Annotation API](https://learn.chatgpt.com/docs/annotations-extensibility) lets a site
  say what is selectable, and sends annotations to Codex when the user sends them.
- **Google.** [Antigravity](https://antigravity.google/docs/implementation-plan) takes
  comments on plans and artifacts. They go with the user's next message, or when the
  user clicks **Proceed** on a plan, so a comment alone doesn't wake an idle agent.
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
and publish to a self-hosted site. Version 0.35.0 was used on December 25:

- **An idle session wakes** through a monitor that starts when the agent loads the
  plugin's skill, and a comment then woke it. In some sessions the agent used the tools
  without the skill. Comments then showed "Waiting for the agent" until the user's next
  message in the terminal, as the plugin's README says.
- **Designs to compare** stand side by side on a canvas, each with a panel for text
  size, spacing, corners and colors. The values the user saves reach the agent when the
  user asks it to build the design.
- **A choice in a document** is a dropdown the user sets in place. Setting it doesn't
  tell the agent, so the user also sends a comment or a request.
- **A comment on a chart** is on the whole chart, and the user can draw on it to show
  which part they mean.
- **A document is the user's to edit** as they read it.
- **An unsent comment** in a document was kept when the agent rewrote its passage. One
  on a data page was gone after the browser closed.

Anonymous usage statistics are on until the user turns them off, and it tells the user
about them before it counts anything.

Artideck's artboard is the nearest match to the choices on a Leaf page. The agent marks
the option it recommends in each group. The user picks one per group and submits the
picks as a round, where a group left alone takes the recommendation. Once the agent has
the round, the artboard offers **Change picks**. A question in a document can be
withdrawn while it waits for the agent and then locks, so the user changes that answer
by comment. Its verify page, which has no counterpart in Leaf, sets the built result
beside the approved design. Its license is not open source. Version 2.3.13 was used on
December 25:

- **After an update**, a bar on the page counts the changes and steps through them until
  the user marks them read.
- **An artboard's Parameters** let the user tune a design, such as its accent color.
  Unlike the values on an HTML bench, they stay in the browser: a submitted pick didn't
  carry them, and a reload reset them, so the user wrote the values in a comment.
- **An unsent comment** was lost when the agent rewrote its passage: the comment box
  closed, and what the user typed next went into the document. One was also gone after
  the browser closed.
- **Comments reach Claude Code** through a monitor in Artideck's plugin. The copy that
  its npm installer put in place lacked the monitor, and the one from its plugin
  marketplace had it.

### Plannotator

From December 2 to 8 an average of 6,081 computers a day reported running Plannotator,
before it stopped publishing the count. It began as a hook on Claude Code's plan
approval. A question card can name an attached HTML prototype for each choice, and if
the agent sends a question again in a way that would drop the user's pick, Plannotator
refuses it. Its local server keeps the user's Inbox drafts, so they are there on any
device that opens the Inbox. Its anonymous daily ping is on by default. The hosted
product, [Spaces](https://plannotator.ai/workspaces), is open only through a waitlist.

Version 0.29.53 was used on December 25. It has three surfaces:

- **Plan review** opens in the browser when the agent leaves plan mode. It has a
  contents list, comments on selected text, and question cards, each with an **Accept
  recommended** button. **Send Feedback** sends every pick and comment together, and
  ends that review. The next version of the plan opens by itself, with a diff against
  the last.
- **The Inbox** holds the threads, questions and files of every project's agents. A
  reply sent while the agent works waits for the turn to end. A question card shows a
  thumbnail of each prototype, which opens at full size, one at a time. The user copied
  the values they tuned there into a reply. A chart was a picture, which the user
  comments on by drawing a box over a part of it.
- **Code review** can open as a guided review, in chapters that each put an explanation
  beside their diffs. Comments on lines are sent together, and the comment box also
  offers to send one at once to an agent named with `@`. The agent is told to discuss
  them before it changes any code, and answered in the terminal. The user can mark files
  viewed and chapters reviewed, and create a share link. A line comment still being
  typed was gone after the browser closed.

The installer needs no account. It also adds a note about the Inbox to the user's Claude
Code instructions, and says so in the Inbox.

Its maker's [Artifact Server](https://github.com/plannotator/artifact-server) (MIT or
Apache-2.0, 436 stars) is a self-hosted alternative to Claude artifacts, for one laptop
or a team. Agents publish versioned HTML, images and video to it. A reviewer comments on
selected text or an element, and can send the comments to a live Pi or Claude Code
session as follow-up work. For Claude Code that needs the development flag for channels.

### Chopin

Chopin, a GitHub Next research prototype, has the closest equivalent of Leaf's recorded
decisions. A decision is a record apart from the document's text. Only an explicit Save
settles it, the record says who settled it and when, and later edits can't change it.
Where a decision is tied to a passage, Save writes the answer into the passage, and
fails rather than guessing when the passage was deleted. Unlike Leaf, it runs a planning
agent of its own and lets several people edit together.

### Crit

Crit is a review tool: the agent writes a file or changes code, and the user comments on
its lines, or on elements of an HTML page or running app. Version 0.25.1 was used on
December 25.

Comments are held until **Finish Review** and go as one round. When the user changed
their mind and sent that while the agent was working, the agent didn't see it until the
user repeated it in the next round. The dialog had said "Agent notified", and offered a
prompt to copy in case the agent wasn't listening. A half-written comment is kept when
the browser closes, and Crit says "Draft restored" when the user returns.

After each round of a plan, Crit marks the changed lines, with a split or unified diff
one press away. A story puts each hunk of a diff in a chapter, or in a list of
supporting files, in the order to read them, and Crit refuses one that leaves a hunk
out. The user can mark files as viewed. The plugin for Claude Code opens a plan for
review when the agent leaves plan mode.

Crit's documentation describes more, which wasn't tried. With `agent_cmd` set, each
comment goes at once to a separate agent process. Crit can sync comments and approvals
with a GitHub pull request or GitLab merge request, and viewed marks with GitHub. A
review can be shared by link through crit.md or a self-hosted server.

It has no control for picking an option, so the user types a pick as a comment, and
copies into one the values they set with a page's own controls.

### lavish-axi

The agent writes an ordinary HTML file, and the CLI opens it in the browser beside a
panel that holds their conversation about it. The user selects words or clicks an
element, types, and queues or sends the note. Each message shows whether it was
delivered, is being worked on or is done. A **Revisions** button steps through the
changes the agent marked in each round, and a list of layout faults lets the user choose
which to send. The agent writes the choice controls itself, from the CLI's guidance, and
a pick is sent as a message.

Pages and notes are stored on the user's machine, and publishing one, to ht-ml.app for
example, is a separate command. On a machine with Tailscale, the server can also listen
there, and devices that reach it need no login. The npm release sends anonymous counts
of the commands run unless `LAVISH_AXI_TELEMETRY=0`. Version 0.1.103 was used on
December 25:

- **Notes sent while the agent works** wait for its next poll, and the panel says so.
- **Closing the page ends the poll**, after a short grace period. When the user came
  back, the panel said that no agent was listening, and a note waited until the user
  asked the agent in the terminal to poll.
- **A half-written note** on selected words was gone after the page updated, and one was
  gone after the browser closed. By its code, lavish-axi brings back a note on an
  element after an update, which wasn't tried.
- **A note on a line of a diff**, drawn with the library the CLI recommends, named the
  diff and not the line. The agent found the line from the note's words.

### visual-explainer

visual-explainer is a skill for many harnesses, whose agent writes one self-contained
HTML file. Version 0.16.0 was used on December 25:

- **A page opens with a drawing.** The skill asks for the mechanism, drawn, before the
  words. A plan's drawing and its count of files can change with the option the user
  picks.
- **A plan becomes a receipt.** Its claims carry the checks that would prove them. The
  next version lists what changed since the user's answers and marks those claims, and
  after the build the agent marks each one built, changed or dropped.
- **The agent looks at its own page.** The renderer refuses faults in the source. With
  Chrome and `playwright-core` installed, it also checks the page in a browser and gives
  the agent a sheet of pictures.
- **Answers go back in one reply.** The user selects words or clicks a part of a figure
  to comment, picks options, and presses one button that copies everything as Markdown
  to paste into the terminal. In Pi, its Glimpse window can send the reply itself. The
  agent answers in the terminal, and the user reloads the page to see its new version.
  Saved comments and picks survive a reload, but words still in the comment box don't.
- **A diff review** offers each fix to accept or leave. The ones made here cited lines
  and didn't draw the patch, though the skill has a part for that.

### marimo

marimo is a Python notebook that reruns the cells a change affects. With its
[marimo pair](https://github.com/marimo-team/marimo-pair) plugin, an agent works in the
notebook that the user has open. Version 0.26.1 was used on December 28, for three questions
about data files of 10,000 to 337,000 rows:

- **Every row is there to browse.** A table pages, searches and exports, with a small chart
  over each column. For the same questions, Leaf's pages showed a few rows and a file of
  the rest.
- **The analysis is a Python file** that the user can edit and run again. Its code shows
  between the results, so a user who doesn't write Python reads around it.
- **The user can point at a result and add a note**, with
  [marimo-lens](https://github.com/marimo-team/marimo-lens), which `marimo[recommended]`
  installs. They then tell the agent in the terminal to read it, and most answers came back
  there. A half-typed note was lost on reload, both times it was tried.

## When the agent rewrites what the user commented on

When the words a comment quotes are gone, none of these guesses which new words it
belongs to:

- **Leaf** looks for the exact quote, using the words around it where it appears more
  than once. Where the quote is gone, the thread moves to the section that held it, and
  Leaf tells the agent which threads moved ([events](../server/records/events.md), "Anchors").
- **Crit** keeps the comment at a nearby line, marks it Drifted and can show the
  original lines.
- **Nimbalyst** leaves the thread orphaned unless the quote and its context match.
- **Pi Roam** moves an unsent comment on a Markdown document along with its text, and
  sends the comment without a quote if that text was deleted. A review thread on a diff
  shows as Outdated once its lines change.
- **Sfora** tells whoever made an edit which of the document's blocks it could match
  again and which it orphaned.
- **Chopin** has this problem with decisions: saving one writes the answer into its
  passage, and fails when the passage was deleted.
- **Builder.io's** [visual
  plans](https://github.com/BuilderIO/skills/blob/main/skills/visual-plan/SKILL.md) flag
  the comment `detached`.

[Hypothesis](https://github.com/hypothesis/client), which annotates pages whose authors
don't know of the annotations, matches the quote approximately and takes the best
candidate. The website that [Fabric](#fabric) was introduced on also matches
approximately. Its matching code, run on sample text, kept a comment on a sentence that
was reworded, and moved it to an unrelated sentence written in the same place. Where it
finds no clear match, the thread keeps its quote and is listed under "Comments on
removed text". Leaf matches only the exact quote, because a thread moved silently to the
wrong sentence would misstate what the user said. The agent that revised the page can
move the thread itself.

## Smaller projects

Each was read once, and is worth a look when its subject comes up:

- [Visual Review Page](https://github.com/pavel-molyanov/visual-review-page): shows a
  plan as a local page with an answer field under each item. In the next round, a note
  above each answer says what changed.
- [architect](https://github.com/jordyvanvorselen/herdr-architect), for the Herdr
  desktop app: shows a plan as diagrams, with decisions whose recommended option is
  marked. The user answers and comments on boxes and arrows, but not on text, and one
  button sends the review to the agent's terminal.
- [html-canvas](https://github.com/tt-a1i/html-canvas): a local board of HTML variants
  side by side. The user adopts, keeps or rejects each one and pins notes on it, and the
  agent reads the feedback when asked. The interface is in Chinese.
- [Dropshelf](https://github.com/dropshelf/dropshelf): a self-hosted shelf for a
  company's agent-made pages, which can save data and query company databases. A comment
  pins to as many as eight elements, and can be a change request that the agent
  resolves.
- [Tandem](https://github.com/bloknayrb/tandem): a Markdown editor for the user and
  Claude Code. A comment wakes a session that Tandem started, and Claude's rewrites
  usually wait for the user to accept or dismiss them. It costs $45 after a trial.
- [Whiteboard](https://github.com/devdotfast/whiteboard): the agent explains a code
  change with diagrams that open the code behind them. In the desktop app, the user
  copies a passage back to the agent to ask for a change.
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

To try Leaf against one of these tools, or a new one, use `/compare-tools`.

### Interfaces the user can rebuild

These let an agent change an app's own interface, and the change stays for every
session. A Leaf page, by contrast, is written for one task. In [Pi
Roam](#pi-roam) and [Fabric](#fabric), an agent can change the whole interface. Others:

- [bb](https://github.com/get-bb/bb) (MIT, 7.1k stars on December 26) is a workspace for
  Claude Code, Codex and other agents. Much of it is built as plugins, and the user asks
  an agent to write more or picks from [more than 500](https://getbb.app/marketplace).
  Plugins run with full trust. One of bb's own shows an agent's HTML inside its reply.
  Another lets the user put notes on elements of a page open in the desktop app's
  browser tab, and the notes go with the user's next message.
- [Moi](https://github.com/moi-computer/moi) (Elastic License) is a local workspace
  whose widgets and full views the user's own Claude Code or Codex builds. A button in a
  view can send the agent a chat message.
- [Agent-Native](https://github.com/BuilderIO/agent-native), from Builder.io, is a Mac
  app with a store of open-source apps. The user asks an agent to change an app's
  source, or installs a change that someone else published.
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
- [OpenCode](https://opencode.ai/docs/build/plugins/gui) 2.6 has experimental plugins
  that add panels, commands and settings pages to its desktop app, in JavaScript with no
  build step.
- [Notion custom blocks](https://www.notion.com/help/custom-blocks) (beta) are blocks,
  database views and full pages that Notion's agent, Claude Code or Codex builds on live
  Notion data. They need a Business or Enterprise plan.
- [Rex](https://www.superlogical.com/rex/changelog), Superlogical's terminal
  multiplexer, previewed custom blocks on December 21. A block is a pane that a Lua
  plugin draws from terminal-style parts such as lists, text fields and images, and that
  other programs can call. The API is experimental and undocumented. [Graphical
  blocks](https://x.com/mitchellh/status/2135139540893577598) are "coming soon", and
  nothing says yet whether one could show a web page such as Leaf's.
- [Shopify Shell](https://shell.app/), a Shopify Labs experiment launched on December
  21, has agents that build apps on a store's live data and change its Products, Orders
  and Customers pages. By default, changes start as a draft, which the merchant applies
  or discards.

### Component formats for models

[A2UI](https://github.com/a2ui-project/a2ui),
[json-render](https://github.com/vercel-labs/json-render),
[OpenUI](https://github.com/thesysdev/openui) and
[Hashbrown](https://github.com/liveloveapp/hashbrown) give a model a catalog of
components to fill in, for a developer's application to draw. With [Liquid
Surface](https://github.com/coplane/liquid-surface) (MIT, experimental, released
December 22) the model instead writes TSX using the components and actions that the
application exposes. This code runs in a sandboxed interpreter, so the view can hold
state and respond to input without asking the model again. Leaf's agent writes HTML, and
can add widgets from Leaf's packages. To take in one of these formats, Leaf would need
to know four things about each component: its visible text, the parts a comment can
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

[Artideck](https://github.com/Innei/artideck/blob/main/docs/integrations.md) opens its
artifacts as MCP Apps since version 2.3.6, from a local HTTP server. Its maker has tried
that only in the LobeHub desktop app.

A view that reaches its server only through `tools/call`, and keeps no state in the
browser, avoids the loopback and storage limits. Version 2.2.0 of the
[extension](https://github.com/modelcontextprotocol/ext-apps) also has the host store
state for each view (`ui/set-view-state`). `ui/message` adds a message to the
conversation and asks for a turn, but only while the view is open, so delivery after it
closes still needs Leaf's watcher, the process that wakes the session ([session
lifetime](../server/agents/session-lifetime.md#watchers)).

MCP's Events extension
([SEP-3415](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3415))
lets a server start a turn in a client that subscribed. Claude Code 2.1.345 and later
supports it as a public beta. It needs a sign-in to a paid claude.ai plan and a local
terminal session, in a permission mode other than `bypassPermissions` or `dontAsk`.
Leaf's watcher has none of those limits.
