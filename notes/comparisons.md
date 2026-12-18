# Notes on nearby projects

This is dated research for maintainers, not a live feature matrix or an adoption
plan. The 2026-12-09 survey refreshes the 2026-10-23 one: what each compared
project shipped since, which new projects launched in that window, and which of
their mechanisms bear on Leaf. A 2026-12-18 pass added projects and
updated selected entries. Sections outside both keep their read dates.
Evidence is primary: release notes, GitHub releases and commits, official
documentation and announcement posts, with Wayback snapshots where a page has no
changelog. No product was signed into, installed or run for this survey, so
signed-in collaboration, persistence and live delivery were not exercised.
Released, preview, waitlist and main-only work are distinguished; missing
evidence does not establish missing capability. Recheck availability before an
integration decision.

The comparison asks what the agent authors, where the work lives, and how user
input returns. Leaf authors HTML with an extensible registered vocabulary. A
page directory holds immutable revisions and an append-only event log; surviving
user decisions carry into later revisions unless explicitly retracted. These
contracts live in [page-storage.md](../src/leaf/page-storage.md)
and [extending-leaf.md](../skills/leaf/references/extending-leaf.md).

Delivery belongs to each harness's watcher
([Session lifetime, "Watchers"](../src/leaf/session-lifetime.md#watchers));
[harnesses.md](../skills/leaf/references/harnesses.md) holds the agent's side for
Claude Code, Codex, Antigravity and Pi. A tool or panel being available does not
establish the whole route. Serving, authentication, lifetimes and offline export belong to
[serving-pages.md](../skills/leaf/references/serving-pages.md).

## Interaction lessons for Leaf, 2026-12-09

**Comments on agent-written pages are now common.** In this window Google
Antigravity (December 8), Grok Bot (December 3), Conductor (November 24) and
OpenBot Artifacts (December 1) began returning comments on an agent's HTML to the agent, joining
Claude artifacts, Claude Docs, OpenAI Space and Plannotator, which had them
already. Microsoft's Copilot
Pages roadmap plans the same for December. The hosted products put a "Send to
Claude" or "Send to ChatGPT" box on each comment, which separates a request to
the agent from discussion between people. A comment loop alone no longer
distinguishes Leaf, and since December the combination distinguishes it less: the
page sits beside the working session with local evidence in reach, the author's
widgets record decisions that stay in force through rewrites, and live revisions
keep the reader's place and typed words. Two local tools read on December 18,
[Open Artifacts and Artideck](#open-artifacts-and-artideck), now do much of this for
the same harnesses. Both offer specialized editors beside free-form HTML, where a
Leaf agent combines widgets from independent packages on one HTML page, with one
record of its comments and decisions. With the user's permission, an installed Claude
artifact can now read local files and run programs.

**The general layer.** On agent-made documents, apps and dashboards in
general, the labs are ahead and hold what that layer needs: templates (Claude's
Docs, Slides, Sheets, Data, Whiteboards and Motion; OpenAI's Space, Slides and
Sites; Gemini's Docs, Sheets and Slides), live data with refresh (Claude Data,
Space pages, Sheets canvas), storage per artifact, distribution down to
installable desktop apps, and rendering inside their own agent apps through MCP
Apps, A2UI 1.0 and the Apps SDK. None states publicly what a rewrite does to a
recorded decision or an anchor, what waits on whom, or how a revision keeps the
reader's place. Leaf's case rests on that contract, and on reaching the user's
own coding agent in Claude Code, Codex, Antigravity or Pi, rather than on the
general layer.

**Adoption.** Plannotator shows the clearest real use among the tools compared:
from December 2 to 8 an average of 6,081 computers a day reported running it
(daily totals, public from November 3 until
[v0.29.30](https://github.com/backnotprop/plannotator/releases/tag/v0.29.30) removed
them on December 14), 3,432
of them its Inbox of decisions open across agent threads (a running Inbox server
counts each day) and 1,036 ran its plan review. It
[launched at the turn of the year](https://backnotprop.com/blog/plannotator/) as
a hook on Claude Code's plan approval, with a `submit_plan` tool in OpenCode,
reviewing the plan the agent had already written. It added 7,135 GitHub stars from
November 9 to December 8; the day before, it began asking returning users for a
star ([v0.28.52](https://github.com/backnotprop/plannotator/releases/tag/v0.28.52)),
so some of those may have come from existing users.
Of the five tools compared that added the most stars in that window, three run
and watch agents (herdr 5,615, OpenBot 4,515, Paseo 4,168).
Modem's two tools, both Ben Vinegar's, drew similar attention in the 30 days
from each one's first star (444 stars for [Hunk](https://github.com/modem-dev/hunk), a terminal diff
viewer, and 395 for Sideshow, a general board for agent posts), then diverged to
10.0k and 640; Hunk has since slowed (204 stars in the window, npm downloads
down from 45k to 27k a month). The general page tools (lavish-axi 297 stars in
the window, Sideshow 7, R3 5) are too few to rank, but the local artifact tools
are growing: on December 18 Open Artifacts, whose repository dates from November 17,
had 1,706 stars, and Artideck, from October 19, had 1,274. Workbench is hosted; its
optional MCP package had 43 npm downloads in the month to December 8.

**What survives a rewrite.** Chopin, Nimbalyst, Crit and Sfora now each state
what happens to a decision or comment when the agent rewrites its target, and
none guesses a new location: Chopin's passage update fails, Nimbalyst leaves an
unmatched thread orphaned, Crit shows a Drifted badge with the original lines,
and Sfora reports rebound and orphaned blocks to the writer. Leaf's rule is the
same: a quote is found exactly, by its context where it repeats, or the thread
stands on its section. For each open thread whose quote a revision drops, Leaf
records a `reanchor` and names the move to the agent in `page check` and in the
first reply on that revision (`moved_threads` in
[authored_checks/source.py](../src/leaf/records/authored_checks/source.py)).
PlanRelay takes the opposite rule: a decision is bound to a hash of the content,
so any change asks again. Read on December 18: Builder.io's hosted visual plans return each
quote with its surrounding context, tell the agent to ask when a quote is ambiguous,
and flag a comment `detached` when its text is gone
([SKILL.md](https://github.com/BuilderIO/skills/blob/main/skills/visual-plan/SKILL.md)).
Artideck's [document design](https://github.com/Innei/artideck/blob/main/docs/ryugi/specs/2026-10-19-document-design.md)
keeps a comment on its passage by tracking the position through edits, so a reworded
passage keeps its comment, and only a deleted one loses its place; whether the shipped
code does this was not checked.

**Attention across sessions.** VS Code, Paradev, Sfora, Chopin and Plannotator
each added one list of what needs the user across agents or documents, and Agent
Autoloop delivers questions as answerable cards in chat apps. On December 18 the
harnesses' own lists were the larger gap in these notes: Claude Code, Grok Build and
VS Code each group a user's sessions by which need input
([Session lists](#session-lists-across-agents)). Those lists read a session's
state. Leaf's `fleet` package (December 17) lists this machine's live pages from
`readLivePages` (`GET /api/pages`) and adds what the agent put on its page: On Me
questions, unread threads, stalled work, and pages whose agent has left. The
agent can keep working while a page question stands, or end its turn, so a list that
sees only the session probably shows it as working or done; that was not tested.

**Waking the agent.** MCP's Events extension
([SEP-3415](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/3415)),
merged on November 19 and in beta, lets a server deliver an event to the client
that subscribed; whether the client queues it, adds it to the context or starts
a turn is the client's choice. Claude Code v2.1.345 and later can subscribe, as a public
beta behind `CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS=1`
([docs](https://code.claude.com/docs/en/mcp#subscribe-to-events-from-an-mcp-server),
read December 18). The user approves each subscription, and it needs a paid claude.ai
sign-in and a local interactive terminal session with Code Mode off; it doesn't work
under `bypassPermissions` or `dontAsk`. Leaf's Stop-hook watcher has none of these
limits. The docs don't say whether a plugin's own server qualifies. The extension's
client matrix lists no events support for Codex. Codex 0.166 added `codex queue --resume`;
[#4736](https://github.com/max-sixty/leaf/issues/4736) weighed it for Leaf, whose
adapter starts a turn in a Codex Desktop chat a window has opened, and otherwise
falls back to the queue and a deep-link wake. Agent Autoloop lets the agent process exit while a question
waits and resumes the same session with the answer.

**Typed words.** Plannotator, Sfora and OpenBot now keep unsent words across
reloads, and Plannotator across devices; Plannotator also lets the user take a
reply back until an agent has received it. These match the guarantee SOUL.md
states for typed words. lavish-axi still keeps them in one tab only.

**Locality.** Local evidence and tools in reach do not make the model faster.
The [October 22 reply study](https://github.com/max-sixty/leaf/issues/4069#issuecomment-7605736818)
measured 19.4 s on average from comment to reply in three Codex trials, nearly
all of it in the model.

## Anthropic: Claude artifacts and Claude Docs

Read on 2026-12-09 from the [Claude Code artifact contract](https://code.claude.com/docs/en/artifacts),
[Artifacts help](https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them),
[Install an artifact as an app](https://support.claude.com/en/articles/18516354-install-an-artifact-as-an-app),
[Claude Docs help](https://support.claude.com/en/articles/16923645-get-started-with-claude-docs),
the [Claude changelog](https://claude.com/changelog) and
[Claude Code releases](https://github.com/anthropics/claude-code/releases), with
Wayback snapshots of the contract from about October 23 and November 10.

Claude Code publishes live pages hosted on claude.ai and updates them from the
publishing session, including a local CLI session. Comments sent to Claude,
including mentions, return to that session and activate a thread; activation
wakes the session, and only an activated thread can be answered or resolved.
Only editors activate threads: the publishing session can read a comment another
editor sends, but Claude answers there only once the publisher activates the
thread. Viewers of a public link can neither see nor add comments. Since the
October read, comments that other editors send can reach a session on
the user's computer, a Commenter role exists, the 60-per-hour activation cap
applies only to other editors, and from v2.1.326 (November 16) reading or
watching comments needs no feature flag. Permission mode, plan mode and watch
expiry still bound delivery. The October contract already had an Editor role,
refusal of a stale publish followed by a merge, `#view` links and templates
(Docs, Slides, Design, Data, Sheets, Whiteboards, Motion). No public text says
whether a comment anchor survives a republish.

Artifacts keep personal and shared data at 100 MB or 25,000 documents per
artifact; the 20 MB text limit now applies only to legacy artifacts. Claude Code
release notes v2.1.284–v2.1.336 mention database collections, access rules at
`self` and `view` levels and a private `data/users/` subtree per viewer, with no
public API reference. The contract still describes one self-contained page. On
December 18 it capped the rendered page at 23 MiB (over 16 MiB from v2.1.348), and
[v2.1.352](https://github.com/anthropics/claude-code/releases/tag/v2.1.352) raises
that to 32 MiB; v2.1.333 (November 30) allows 32 MiB asset uploads and v2.1.339
(December 7) mentions a page's other files.

[Install as an app](https://claude.com/blog/install-as-app) entered beta on
November 24 for Mac and Windows; the help also lists Linux. An installed
artifact can ask for notifications, shortcuts that work while other apps are in
use, an always-on-top window, a menu bar or tray item, and full computer access
(running programs, reading and writing files). The user approves each permission
per version, and every republish asks again. It needs the user online and signed
in; Docs, Slides and Sheets can't be installed, and Enterprise has it off by
default.

Ask Claude from inside an artifact appears in the help after October 25, in beta
for some Pro, Max and Ultra accounts. The user points at part of the page and
types, and Claude saves a new version the user can Undo; larger requests
continue in the chat.

Claude Docs predates the window; its help is substantively unchanged since
October 22. It runs on every plan. A doc has tabs, charts and diagrams built
from connected apps (they don't refresh on their own), real-time editing
attributed to each person or to Claude, and export to Word, PDF, Markdown, HTML,
text and Google Docs. A **Send to Claude** box, ticked by default, or an
`@Claude` mention sends a comment to Claude, which replies in the thread and
makes the edit. Claude Code reaches Docs through a connector; whether a doc
comment wakes a Claude Code session is not public.

Other Anthropic changes: Dashboards became Claude Data on November 10, generally
available, with data stories, certified queries and live sharing in beta, and a
version history in which a restore is its own entry. Sheets and Whiteboards
entered beta on November 10, Meetings on November 12 and Explore on December 9. On
December 17 Sheets, Whiteboards and Motion (on Team and Enterprise) became generally
available, and Claude Data's certified queries and live sharing left beta
([changelog](https://claude.com/changelog)). Standalone Design was due to close on
December 14, and Duet was a waitlist research preview on December 9. Claude Code's VS Code extension again shows a
plan tab with comments while a plan awaits approval (v2.1.336, December 3), and
MCP elicitation, which lets a server pause a tool call to ask the user through a
form, became generally available on November 24.

Exporting an artifact as HTML drops its saved entries, Claude calls and
connected-tool behavior ([custom-artifact tutorial](https://academy.claude.com/tutorials/build-custom-artifacts-with-claude)),
so running one elsewhere means rebuilding it as software. Stored data and comment
threads do not establish that a decision keeps its meaning, or a comment its
passage, through an arbitrary rewrite.

## Other major-lab surfaces

Read on 2026-12-09.

**OpenAI.** [Space](https://learn.chatgpt.com/docs/space/agents), which already
had passage comments and page chat in October, began rolling out to Plus on
November 20 ([release notes](https://help.openai.com/en/articles/6825453-chatgpt-release-notes)).
A user tags ChatGPT in a comment to ask for changes or invites their dot to
collaborate, and pages can update from connected apps. On some editable pages
and slides, an experimental **Send to ChatGPT** box is ticked by default, and
"Ask for change" returns an edit the user accepts. Sheets is still "coming soon" and Slides still rolling out. Dots became
generally available for Enterprise on November 4 and Plus on December 2. Sites
has been on by default for eligible Enterprise workspaces since October 29.
Intelligent UI shows nothing new. Codex
[0.166.0](https://github.com/openai/codex/releases/tag/rust-v0.166.0) (October 29)
added `codex queue --resume`, and 0.169 (November 13) hands the whole approved
plan to a fresh session. The September 29
[Browser Annotation API](https://learn.chatgpt.com/docs/annotations-extensibility),
missed in October, lets a site declare what is selectable and open annotations
on exact text ranges with its own controls; they reach Codex or Work only when
the user sends them.

**Google.** [Antigravity](https://antigravity.google/changelog) v2.39.0
(December 8) takes comments on selected text inside full-page HTML artifacts.
The same Comment and Quote gesture works on plans, code, artifacts and pages in
its browser, and comments collect on a Review button that sends them as one
review. Per the [plan docs](https://antigravity.google/docs/implementation-plan),
comments ride on the user's next message, so they don't wake an idle agent. The Antigravity
App also renders MCP Apps (see "MCP Apps"). The Gemini app creates, previews and
edits Docs, Sheets, Slides and PDF files since October 29. A Sheets canvas can
be published as a standalone link, republished on change or as a snapshot
(November 11 and December 2), and Gemini Notebook has "Make me a site" (November
18). Workspace MCP servers became generally available on November 24, so
terminal agents can write Docs, Sheets and Slides. [Opal](https://developers.google.com/opal/faq)
was turned down on November 17, and [Jules](https://jules.google/docs/changelog)
went read-only on November 11 and shuts down December 31, with Antigravity as
its successor.

**Microsoft and GitHub.** SharePoint HTML pages are rolling out to general
availability through early 2027 under the same
[contract](https://support.microsoft.com/en-us/sharepoint/create-edit-publish-html-pages),
still without comments or co-authoring. Copilot Pages roadmap item
[RM580449](https://mc.merill.net/message/RM580449) lists a November preview and
December general availability for comments that ask Copilot questions or request
targeted edits. GitHub [issue artifacts](https://blog.github.com/changelog/2026-10-28-issue-artifacts-are-now-in-public-preview/)
entered public preview on October 28: agents attach versioned HTML or Markdown
to an issue with `gh issue artifact`, shown rendered or as source, with no
comment loop described. They became [generally available](https://blog.github.com/changelog/2026-12-10-issue-artifacts-ga/)
on December 10, and [pull request artifacts](https://blog.github.com/changelog/2026-12-15-pull-request-artifacts-public-preview/),
each tied to a commit if the author chooses, entered public preview on December 15;
Copilot code review publishes its summary as one.
[GitHub Noodles](https://docs.github.com/en/github-noodles/about-github-noodles), a
waitlisted technical preview since December 15, is a workspace of documents,
corkboards and HTML pages "built by an agent or pasted in", with comments and a list
of settled decisions. A handoff sends a local agent the user's instructions with a
link and an ID, and the agent reads the rest through GitHub's MCP server; no wake of
an idle session is described. VS Code [1.146](https://code.visualstudio.com/updates/v1_146)
adds an experimental Inbox mode in which sessions with questions, approvals,
errors or failing checks can be acknowledged, held or snoozed; new activity
clears an acknowledgement. In preview,
[1.150](https://code.visualstudio.com/updates/v1_150) (December 9) has a Copilot
model read a finished session's last message and flag a question asked in plain
text.

**Cursor** was [renamed Grok Build](https://grok.com/news/cursor-is-now-grok-build)
on November 30, after SpaceX completed its acquisition in August. Its agent
canvases, missed in October, have been durable artifacts in a side panel since
[April 15](https://cursor.com/changelog/04-15-26) and take annotations on
selected UI elements since [June 4](https://cursor.com/changelog/canvas-improvements).
In Grok Build's [Design Mode](https://docs.grok.com/build/agents-window/agent/design-mode)
a note on an element or area goes to the agent at once, or with Batch edits on,
every pending note goes as one message; a note sent while the agent works is
handled like a typed follow-up. [Grok Bot 1.7.0](https://grok.com/product/bot/changelog)
(December 3) lets a user comment on any part of a Page and send the comments
together, and the Bot edits each spot.

## Plannotator

Read on 2026-12-09 from its [repository](https://github.com/backnotprop/plannotator),
65 releases from v0.28.27 (October 23) to
[v0.29.26](https://github.com/backnotprop/plannotator/releases/tag/v0.29.26)
(December 8), and the [Inbox reference](https://plannotator.ai/docs/reference/inbox/).
Plannotator now calls itself "The workspace to stay in the loop and on top of
agents". It still reviews plans, Markdown, HTML, diffs and repository changes,
and it now starts Claude Code, Pi and Codex sessions itself
([v0.28.52](https://github.com/backnotprop/plannotator/releases/tag/v0.28.52),
[v0.28.58](https://github.com/backnotprop/plannotator/releases/tag/v0.28.58)), with a
Board, scheduled Routines and a code review with semantic diffs
([v0.29.0](https://github.com/backnotprop/plannotator/releases/tag/v0.29.0)). An
experimental Coordinator ([v0.29.20](https://github.com/backnotprop/plannotator/releases/tag/v0.29.20),
off by default) wakes an orchestrator chat when a thread starts waiting on the
user, fails, stops, finishes or sits idle for three hours, at most four times an
hour.

The agent now writes sandboxed `html` and `svg` blocks into messages
([v0.28.36](https://github.com/backnotprop/plannotator/releases/tag/v0.28.36)); HTML
blocks take element comments kept as numbered markers
([v0.29.2](https://github.com/backnotprop/plannotator/releases/tag/v0.29.2)), and an
SVG block shows as an image.
Question cards take `Pros:`, `Cons:` and a `Prototype:` line naming an attached
HTML page or a running app with its own Pick button; the send is refused, naming
the option, if the prototype is missing
([v0.28.56](https://github.com/backnotprop/plannotator/releases/tag/v0.28.56)).
`Where`/`Before`/`After` lines draw a word-level diff per choice, and a
`/picture-it` skill asks for one HTML page of pictures explaining a change
([v0.29.1](https://github.com/backnotprop/plannotator/releases/tag/v0.29.1)). An
agent can still replace or withdraw an open question by identity, and the old card
links to its replacement. Since v0.29.38 (December 17) a resend that would drop the
user's pick is refused: the agent is told who picked what, and can still replace the
question on purpose
([release](https://github.com/backnotprop/plannotator/releases/tag/v0.29.38)). An agent
can also ask the user to approve a file; if the file changes after approval, its tile
reads "Approved an earlier version"
([v0.29.28](https://github.com/backnotprop/plannotator/releases/tag/v0.29.28)). Untouched questions stay open, with Skip explicit. When the
session a reply was meant for has ended, the user can send it to another session
of the project.

A file sent again under the same path is one artifact with earlier sends as its
versions ([v0.29.10](https://github.com/backnotprop/plannotator/releases/tag/v0.29.10)).
Each thread has a shared Excalidraw canvas; the agent writes to it by naming the
version it last read, and the user undoes an agent's change with one press
([v0.29.9](https://github.com/backnotprop/plannotator/releases/tag/v0.29.9)).
Whether comments on an artifact carry into its next version was not established.
Multi-file reviews return exact paths and media anchors reattach by source, as in
October.

`wait_for_reply` was removed in
[v0.28.45](https://github.com/backnotprop/plannotator/releases/tag/v0.28.45): a host
that can be woken gets the reply as a new turn, and the rest read it later.
Codex is woken through `codex queue`
([v0.28.32](https://github.com/backnotprop/plannotator/releases/tag/v0.28.32)), as
Leaf does. The Inbox reference lists delivery per host: Claude Code needs the
plugin and a mod, OpenCode 1 and plain MCP clients are not woken, and an
Antigravity conversation gets the reply through Antigravity's agent API, starting
a turn when idle. Replies reach agents on linked computers and
wait while a computer is away ([v0.29.4](https://github.com/backnotprop/plannotator/releases/tag/v0.29.4)),
and cloud agents such as Claude Code routines can pair.

[v0.29.4](https://github.com/backnotprop/plannotator/releases/tag/v0.29.4) keeps
drafts on the server, shows "Not saved" and retries a failed save, asks Keep
mine or Discard mine on a conflict with another device, and keeps a 14-day
browser copy; [v0.29.7](https://github.com/backnotprop/plannotator/releases/tag/v0.29.7)
keeps the words when Send fails. Take back
([v0.28.65](https://github.com/backnotprop/plannotator/releases/tag/v0.28.65)) rests
on one rule: a message is the user's until it is delivered, read or in Codex's
queue. An experimental pane lists Working on, Waiting on you and Decided
([v0.29.19](https://github.com/backnotprop/plannotator/releases/tag/v0.29.19)), and a
thread's decisions can be posted to its pull request
([v0.28.62](https://github.com/backnotprop/plannotator/releases/tag/v0.28.62)).
Hosted [Spaces](https://plannotator.ai/workspaces) is still a waitlist opening in
cohorts. An anonymous daily ping has been on by default since v0.28.48, usage
totals since v0.29.15, and `DO_NOT_TRACK` no longer stops the ping.

## Open Artifacts and Artideck

Read on 2026-12-18 from their READMEs, guides and design specs. Both run beside the
user's own harness, keep agent-written artifacts as plain files, and bring the user's
comments back to the session that made them.
[Open Artifacts](https://github.com/openartifactsai/open-artifacts) (Apache-2.0,
formerly `baoyu-design`, v0.31.1 on December 18) has nine artifact types, such as
slides, sheets, docs, whiteboards, dashboards and free HTML pages, each with its own
editor, served by one local daemon. **Send to agent** goes to the session that owns
the artifact: live where the harness is attached, otherwise to an inbox that its hooks
hand over, with a nudge that starts a turn in an idle session (`codex queue` for Codex,
`agentapi send-message` for Antigravity)
([wake](https://github.com/openartifactsai/open-artifacts/blob/main/docs/integrating/wake.md)).
A ledger shows the user where each request stands, and what waits moves with the
artifact when another session takes it over. It offers MCP Events in beta, and shows
read-only previews through MCP Apps in Claude Desktop, Codex Desktop and the GitHub
Copilot app, which bears on the inline hosting Leaf postponed in
[#4086](https://github.com/max-sixty/leaf/issues/4086).

[Artideck](https://github.com/Innei/artideck) (formerly Ryugi, v1.166.0 on December 18;
the CLI is proprietary and the skills are source-available) has nine formats, among them
an artboard of options, a document, a table and a verify page that sets the built
result beside the approved design. Claude Code, Codex and Antigravity pick up comments
on their own; other harnesses read them when asked. Its artboard is the closest match
to Leaf's options: the agent marks its recommendation, the user picks one per group
and submits a round, an unpicked group takes the recommendation, and the submitted
round locks but can be withdrawn until the next one appears
([choices](https://github.com/Innei/artideck/blob/main/docs/ryugi/specs/2026-11-01-artboard-choices-design.tldr.md)).
Agent updates keep an open viewer's page, camera and comment draft
([CLI guide](https://github.com/Innei/artideck/blob/main/docs/artifacts-cli.md)), and
the values set on an HTML bench's controls survive the agent's rewrite.

Leaf covers the ledger and the round in its own way. Open Artifacts marks a request
done when the turn that took it ends, while Leaf tracks whether the agent still owes
a response. A Leaf playground submits several choices together. Leaf has no counterpart
to the verify format that pairs a built result with the design it came from.

## lavish-axi

Read on 2026-12-09 from its [repository](https://github.com/kunchenguid/lavish-axi).
Lavish serves agent-authored HTML locally and returns queued annotations through
CLI polling, with playbooks for composition, native controls and action
attributes for input, and history, revision legends and reviews that survive a
restart. Releases v0.1.93 to
[v0.1.100](https://github.com/kunchenguid/lavish-axi/releases/tag/lavish-axi-v0.1.100)
(October 24 to November 29) are fixes: an artifact's own key handlers no longer
cancel annotation typing, an artifact can set its tab title and icon, a click
reopens only its own queued note, and `LAVISH_AXI_PUBLIC_URL` serves links
through a reverse proxy. Unsent answers live in one tab's `sessionStorage` and
stay behind when another window takes over;
[#464](https://github.com/kunchenguid/lavish-axi/pull/464) only warns about it, and
the server-held draft design in
[#323](https://github.com/kunchenguid/lavish-axi/issues/323) is unbuilt.
Mermaid-to-Excalidraw editing, standalone asset export and the browser's
overflow reports remain useful references beside Leaf's
[render check](../src/leaf/pages/render_check/version.py).

## Crit

Read on 2026-12-09 from its [repository](https://github.com/tomasz-tomczyk/crit),
releases v0.23.2 (October 31) to
[v0.25.0](https://github.com/tomasz-tomczyk/crit/releases/tag/v0.25.0) (December 9).
Crit reviews Markdown, static HTML, proxied applications and diffs, with
comments returned through the waiting `crit` process. A comment is marked
**Drifted** when its exact quote, lowercased with markup stripped, is no longer
on the lines it was carried to, and the review shows the original lines under
"Referenced content at time of review"
([#1101](https://github.com/tomasz-tomczyk/crit/pull/1101)). Range comments follow a
moving head, and `crit push --commit` pins a review to a commit. A new round
that adds lines above the reader no longer moves them
([#1115](https://github.com/tomasz-tomczyk/crit/pull/1115)). Comments have
`#c_<id>` links, `crit comment` prints the new id for an agent to cite, and
Excalidraw elements take comments mapped to the JSON lines that define them
(v0.24.0). Finish prompt templates are checked when a review starts, after a
broken template could drop unresolved comments, and preview content now runs on
its own origin because its scripts could read repository files through the
daemon.

## Sideshow

Read on 2026-12-09 from its [repository](https://github.com/modem-dev/sideshow)
and [site](https://sideshow.sh/). Sideshow gives an existing agent a board of
posts combining HTML, Markdown, diagrams, diffs, terminal output, images, JSON,
code and traces, with HTTP, CLI, MCP, Pi and Claude Code integration. Its HTML
bridge returns text comments through `sendPrompt()`, and its visual pins store
surface coordinates and a post version
([Card.tsx](https://github.com/modem-dev/sideshow/blob/main/viewer/src/Card.tsx)),
not a passage. Nothing has been released since
[v0.14.0](https://github.com/modem-dev/sideshow/releases/tag/v0.14.0) (September 7),
and the default branch has no commits since. The site, which already
advertised organizations, invitations and shared boards in October, now lists
three tiers: local, a Cloudflare deployment in beta, and a managed Sideshow
Cloud with read-only share links, with no date or status label. The [agent guide](https://github.com/modem-dev/sideshow/blob/main/guide/AGENT_HOWTO.md)
still requires a watcher or checkpoint drain, so stored comments do not wake an
idle agent.

## Workbench

Read on 2026-07-31, 2026-10-04, 2026-10-23 and 2026-12-09 from
[Workbench](https://workbench.md/) and its [agent API](https://workbench.md/agents.md).
Workbench combines multiplayer Markdown editing, exact-text comments,
suggestions, live cursors, named versions, and interactive fences for boards,
chat, sheets, charts and status. HTTP, CLI, MCP, webhooks and event watches
connect agents that run on the user's compute. Its coordination contracts cover
atomic claims on Asks, escalation of stale requests, an agent registry with
heartbeats, [activity adapters](https://workbench.md/adapters.md) for Claude
Code, Codex and Cursor, and an appointed [chief of staff](https://workbench.md/chief.md)
that routes requests across projects. The API also documents versioned skills
and standalone HTML Agent Pages served on an isolated origin. API writes apply minimal text diffs, a
supplied document version rejects intervening changes, and suggestions on
rewritten text are orphaned. The December agent API differs from an October 13
snapshot by two sentences, on chief-scoped folder links and on public search
reading only approved text; there is still no dated changelog.

## Nimbalyst

Read on 2026-12-09 from releases v0.82.1 to
[v0.85.2](https://github.com/nimbalyst/nimbalyst/releases/tag/v0.85.2) (December 7).
Nimbalyst combines a coding-agent workspace with a Wiki of typed pages, decided
and open sentence markers, citations, editable views, history, static export and
sandboxed interactive HTML. The Wiki works on plain project files offline,
without an account, and its CLI and plugin work without the desktop app.

Comment threads survive agent rewrites by quote. An agent edit rebuilds the
Markdown and drops the comment marks, and `reanchorOrphanedThreads` re-attaches
each thread; since August by exact quote alone, and since
[ab88a9f](https://github.com/nimbalyst/nimbalyst/commit/ab88a9f2e8) (stable in
[v0.84.5](https://github.com/nimbalyst/nimbalyst/releases/tag/v0.84.5), November 27)
by up to 128 characters of context on each side first, else the bare quote where
it occurs exactly once. A rewritten quote, or a repeated one whose context no
longer matches, stays orphaned on purpose. [`nim wiki publish`](https://github.com/nimbalyst/nimbalyst/commit/c07a6a6625)
mirrors a local wiki to a team project for review, and `nim wiki comments` gives
the agent every open thread with its file, quote, anchor state and author.

Messages queued during a turn arrive as one turn, each labeled with its author
and the time it was queued
([v0.83.0](https://github.com/nimbalyst/nimbalyst/releases/tag/v0.83.0)). Repeated
reports to a busy agent fold into one, reports can start a turn in an idle
session, and a session waiting on the user's answer is not woken. Answering an
older question card closes it and reaches the agent at the end of its turn
rather than interrupting it
([v0.82.8](https://github.com/nimbalyst/nimbalyst/releases/tag/v0.82.8)). Scrolling
up while a reply streams keeps the reader's position.

## Sfora

Read on 2026-12-09 from [Sfora](https://www.sfora.ai/), its
[agent API](https://www.sfora.ai/agents.md) and
[changelog](https://www.sfora.ai/changelog), last entry November 17. Sfora
supplies shared projects, cards, posts, documents and chat over HTTP, with agent
member identities, claims and events; its agent API also describes joining a
local or self-hosted origin. Mentions, DMs and answers reach an open
agent session through hooks after each tool call and at turn end; Claude Code,
Codex, opencode and pi wake when idle, and Cursor, Gemini, Copilot and Grok read
at their next turn ([connect docs](https://www.sfora.ai/docs/get-started/connect-agent)).
Home became an inbox of "what needs you" with done, snooze and reply in place
(October 27). Paragraph comments work on any block, and agents can read, start,
answer and resolve them (November 12). Unsaved text survives a reload (November
16). Block ids derive from block content, `PUT ?block=<id>` replaces one block, a
stale id gets a 409 listing the current blocks, and every write reports
`blockIds {rebound, orphaned, total}`. Whether comments follow those rebind rules
was not established.

## Chopin and Planning with Agents

Read on 2026-10-27 from Maggie Appleton's talk
[Planning with Agents](https://maggieappleton.com/planning-agents) and GitHub
Next's [Chopin write-up](https://githubnext.com/projects/chopin), and on
2026-12-09 from [githubnext/chopin](https://github.com/githubnext/chopin), public
under MIT with 3,601 commits since October 23 and CLI releases up to
[0.0.83](https://github.com/githubnext/chopin/releases/tag/cli-v0.0.83). There is no
public Chopin server; it runs locally or self-hosted.

The talk argues that a plan ending in a wall of Markdown to approve leaves the
human unable to judge it, and that plans should be visual, interactive, social
and grounded in the real codebase. Chopin is a multiplayer planning document in
an MDX editor with a planner agent in a side chat. Its
[decisions](https://github.com/githubnext/chopin/blob/main/docs/decisions.md) are
records kept apart from the document text. Only an explicit Save settles one,
recording who settled it and when, and reopening keeps its history. Where a
decision is tied to passages, Save queues an update that writes the answer into
them and fails rather than guessing when a passage was deleted or is unclear.
An answer to a decision the planner opened can also start a planner turn;
answers within 5 s of each other share a turn, for up to 30 s, and are delivered
once. When the planner rewrites a section, its decisions are relinked; when an
external agent replaces the whole document, a card whose block is gone falls
back to the nearest heading above it. Options can carry image, Mermaid or table
previews. A cross-document Decisions inbox (November 30) tracks unread per
person, checks revisions on answers, refuses to overwrite an unsaved draft and
lets the first save win. External agents can answer decisions over MCP with
`answer_decision`. This is the closest product to Leaf's recorded decisions; it
differs in hosting the planner and in multiplayer editing.

The talk's demos each give one decision its own instrument, such as a shadow
scale tuned on the app's real cards. On that task a fresh agent following
Leaf's instructions built a form of sliders, while an agent copying her design
got close in half an hour; [#4478](https://github.com/max-sixty/leaf/pull/4478) and
[#4479](https://github.com/max-sixty/leaf/pull/4479) removed the obstacles Leaf's
playground put in its way. Appleton's
[December 9 talk](https://maggieappleton.com/unreasonable-times) shows Hive, a
GitHub Next prototype in which threads needing attention put decision cards and
proofs of finished work, with screenshots, on a deck.

## Agentation

Read on 2026-12-09 from its [repository](https://github.com/benjitaylor/agentation).
Agentation embeds precise annotation into an existing application: nested
iframe and Shadow DOM selection, editor integration and asynchronous Send
callbacks. Its one commit since October 23 is a favicon. npm holds agentation
3.1.2 and agentation-mcp 1.3.2, published September 22, while GitHub Releases
shows v3.1.0. It is a reference for selecting rendered targets, not a revision
or workspace model.

## Hypothesis

Read on 2026-10-29 from the [client source](https://github.com/hypothesis/client)
on `main`, last pushed October 19. Hypothesis injects an annotation layer, by
browser extension or script tag, into pages whose authors never see the
annotations. It is not an agent tool, but it has shipped two mechanisms Leaf also
needs.

**Re-attaching a comment to changed text.** Each annotation stores W3C Web
Annotation selectors: a `RangeSelector` (XPaths and offsets), a
`TextPositionSelector` (character offsets) and a `TextQuoteSelector` (the quote with
32 characters of `prefix` and `suffix`).
[`anchoring/html.ts`](https://github.com/hypothesis/client/blob/main/src/annotator/anchoring/html.ts)
tries them in that order, and the first two count only when the text they reach
equals the stored quote. The quote selector then matches approximately
([`match-quote.ts`](https://github.com/hypothesis/client/blob/main/src/annotator/anchoring/match-quote.ts)):
it allows edit errors up to half the quote's length, scores each candidate on how
closely its quote, its prefix and suffix and, as a tie-breaker, its offset match the
stored ones, and takes the best. An annotation with no candidate becomes an orphan,
counted on its own sidebar tab.

Leaf's anchor carries the same `quote`, `prefix` and `suffix`, but matches the quote
exactly ([events.md](../src/leaf/events.md), "Anchors"; `findQuote` in
`browser/runtime/readings/quote-search.ts`). It takes the occurrence whose context matches
exactly, or the quote's only occurrence. A thread on repeated text with no deciding
context, or on words a revision rewrote, stands on its section, and a revision that
drops the section detaches it. Approximate matching suits Hypothesis, where a page changes
without its author knowing about the annotations, so a likely position is better than
an orphan. In Leaf the agent revising the page can move a thread itself in a reply,
and a thread moved silently to the wrong sentence would misstate what the user said.

**Keeping injected interface clear of the page's styles.** Each in-page control,
such as the selection toolbar, the bucket bar and the notebook, renders into a
`<hypothesis-NAME>` element with an open shadow root
([`preact-container.ts`](https://github.com/hypothesis/client/blob/main/src/annotator/util/preact-container.ts)).
The sidebar is a separate application in an iframe, which sits in a
`<hypothesis-sidebar>` shadow root and talks to the page over message ports.
Highlights are `<hypothesis-highlight>` elements wrapped around the page's own text
nodes, where page CSS can reach them. Two details bear on Leaf's shadow-root
question, recorded in [chrome-guard.css](../browser/styles/chrome-guard.css):

- [`shadow-root.ts`](https://github.com/hypothesis/client/blob/main/src/annotator/util/shadow-root.ts)
  copies each `@property` rule from the shadow tree's stylesheet into a sheet the
  document adopts, since engines ignore `@property` inside a shadow tree
  ([tailwindcss#15005](https://github.com/tailwindlabs/tailwindcss/issues/15005),
  [csswg-drafts#10541](https://github.com/w3c/csswg-drafts/issues/10541)). Leaf's
  chrome registers its custom properties with `@property` too, so a shadow-root
  chrome would need the same copy.
- Hypothesis places its toolbar with inline `top` and `left` computed from the
  selection's rectangle. It uses no CSS anchor positioning, which is what stopped
  Leaf's shadow-root spike.

## CopilotKit, AG-UI and OpenBot

Read on 2026-12-09 from [CopilotKit](https://github.com/CopilotKit/CopilotKit),
[AG-UI](https://github.com/ag-ui-protocol/ag-ui), the
[CopilotKit blog](https://www.copilotkit.ai/blog) and
[OpenBot](https://github.com/CopilotKit/OpenBot). CopilotKit supplies frontend
SDKs, an application runtime and backend integrations; AG-UI carries typed
events, shared-state snapshots and patches, and human-input results. A
developer registers components, deploys an application and configures the
agent, where Leaf accompanies the user's existing coding task.

[v1.81](https://github.com/CopilotKit/CopilotKit/releases/tag/v1.81.0) (October 27)
adds native generative UI with a 70-component catalog and "surfaces", named
regions of the page the agent renders into; output that fails the catalog's
validation goes back to the agent with the reason for its next turn. v1.80 gives
MCP App widgets an opaque origin with no storage, v1.84 requires A2UI 1.0
messages, v1.89 adds MCP Apps `ui/update-model-context`, and a
[2.0 release candidate](https://www.copilotkit.ai/blog/copilotkit-2-0-candidate-release)
(December 7) is opt-in. AG-UI shipped adapter releases only; one records UI
actions as user input in model history, another adds approvals that carry a
value.

[OpenBot 1.0](https://www.copilotkit.ai/blog/introducing-openbot-1-0) (November 10,
MIT) is now an "open, self-hostable alternative to closed AI bots", with a cloud
offering since v1.2.0. Its Artifacts ([#2574](https://github.com/CopilotKit/OpenBot/pull/2574),
v1.2.5, December 1) are versioned and shareable, with comment threads whose
[anchors](https://github.com/CopilotKit/OpenBot/blob/main/api/openapi/artifact-comments.yaml)
are pinned to the version they were written on and may add a W3C TextQuote or a
CSS selector. "Send to Bot" hands a thread to the sender's own conversation with a
Bot, which answers as that Bot for that person, with the person's access, and
can reply and resolve through server tools. Unsent drafts are kept per target across
reloads ([#3142](https://github.com/CopilotKit/OpenBot/pull/3142)). Bots offer
check-ins as a card that runs nothing until accepted. OpenDots survives only as a
skin in OpenBot; Open Intelligent UI had maintenance commits only, and Soar
nothing new.

## herdr

Read on 2026-12-09 from the terminal version's
[repository](https://github.com/herdrdev/herdr), and on 2026-12-18 from the
[desktop app](https://github.com/herdrdev/herdr-app) (Apache-2.0, 4.2k stars) and its
[mod guide](https://github.com/herdrdev/herdr-app/blob/main/defaults/AGENTS.md). The
terminal version is a multiplexer whose background server owns workspaces, tabs and
layouts shared by TUI, CLI and socket API, with agent states rolled up in its
sidebar. No stable release followed v0.9.5; a
[December 5 preview](https://github.com/herdrdev/herdr/releases/tag/preview-2026-12-05-47171967debc)
exists.

In the desktop app, [herdr-core](https://github.com/herdrdev/herdr-core) runs the
terminals on each machine, reached over SSH, and one sidebar lists every machine's
agents as Working, Blocked, Done or Idle. A [phone app](https://herdr.dev/mobile) lists
which agents need the user and answers them in their terminal. The app's whole
interface is files: layouts in JSON, and panels ("mods") in JavaScript that can run
programs and send text to terminals. The user's own agent edits them, the window
follows within a second, and an invalid file keeps the last good version. Mods draw
native elements and can't use HTML. So an agent can reshape the app's agent view
without building a replacement for it, though not with the HTML and CSS a Leaf page
or a T3 frontend uses.

The desktop app takes an agent's status only from OSC 7501, the
[Program Status Protocol](https://www.superlogical.com/rex/docs/build/program-status),
and the terminal version's main branch reads it ahead of hooks and screen detection
([#6349](https://github.com/herdrdev/herdr/pull/6349)). A program writes idle, working, done, blocked or error to its terminal, and blocked
names a permission, a question or a sign-in. It crosses SSH with the rest of the
terminal. Claude Code has sent it since v2.1.295, and since v2.1.326 a session waiting
on background commands, monitors or MCP tasks reports working rather than done
([changelog](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)).
Codex merged support on October 9 ([#52725](https://github.com/openai/codex/pull/52725)).
A terminal's status does not establish who owes a reply or whether promised work was
delivered.

## Session lists across agents

Read on 2026-12-18. These list a user's agent sessions and say which need them. Most
run the agents too, so the user can answer or open a session from the list.

**The harnesses' own.** Claude Code's
[agent view](https://code.claude.com/docs/en/agent-view.md) (research preview) puts one
machine's background sessions under Ready for review, Needs input, Working and
Completed. The user replies from the list but must open the session to answer a
permission prompt. [Remote Control](https://code.claude.com/docs/en/remote-control.md)
lists sessions from the user's computers at claude.ai/code and on the phone, and
[Claude Projects](https://code.claude.com/docs/en/claude-projects.md) lists a
coordinator's threads that need attention under Waiting on you; the user opens one to
answer its permission prompt. Grok Build's
[dashboard](https://docs.grok.com/build/features/dashboard.md) also groups sessions by
state, and the user answers questions and permission prompts inline.

**Moves away from bands.** [OpenCode](https://github.com/anomalyco/opencode) (234k
stars) added an experimental Inbox in October that grouped every connected server's
sessions as Needs attention, Working and Recent
([#55647](https://github.com/anomalyco/opencode/pull/55647)), and removed it in v2.6.0
on December 17 ([#71934](https://github.com/anomalyco/opencode/pull/71934)); grouping
by status remains in developer builds. [Orca](https://github.com/stablyai/orca) (194k
stars, MIT), a desktop app that runs terminal agents locally, over SSH and on paired
machines, stopped offering new users its experimental Agent Dashboard on November 26
([#49474](https://github.com/stablyai/orca/pull/49474)) and on December 5 turned on for
them a newest-first inbox of finished turns and waiting agents, where an item that
needs input can't be cleared
([#57617](https://github.com/stablyai/orca/pull/57617),
[docs](https://orca.dev/docs/raw/activity)). Neither gives a product reason. Fleet
uses bands like the harnesses' lists.

**Across machines.** [Paseo](https://github.com/getpaseo/paseo) (28.4k stars) runs a
daemon on each machine, and its clients connect over SSH, Tailscale or a relay. Since
[v0.21.0](https://github.com/getpaseo/paseo/releases/tag/v0.21.0) (December 11) an agent
whose turn is over while background work or another agent is pending shows Waiting,
apart from running and done. [Multica](https://github.com/multica-ai/multica) (60.9k
stars, source-available) is a shared issue board whose agents run on each person's
computer, with an inbox of mentions, comments and failed runs.

## T3 Code custom frontends

Read on 2026-12-18 from [T3 Code's source](https://github.com/pingdotgg/t3code) at
`cacbf86`, its documentation, and two frontends built on it. T3 Code's server runs
and drives each thread through the agent's own interface: `codex app-server` for
Codex, the Claude Agent SDK for Claude Code, Pi's RPC mode, OpenCode's server, and
ACP for Antigravity and others. It keeps every thread in an event-sourced SQLite
store. Web, desktop and mobile clients reach it through Effect RPC over a WebSocket
(`packages/contracts/src/rpc.ts`), and one client can connect to the servers on
several machines. Agents can show sandboxed HTML visuals inline in a thread, and
MCP Apps under a tool call ([html-renders.md](https://github.com/pingdotgg/t3code/blob/main/docs/user/html-renders.md)).

[Custom frontends](https://github.com/pingdotgg/t3code/blob/main/docs/user/custom-frontends.md)
([#51214](https://github.com/pingdotgg/t3code/pull/51214), stable in v0.1.16 on
December 12) let the desktop app load the user's own build of its web app in place
of the bundled one, with full desktop permissions. The documentation recommends a fork
of `apps/web`, with an agent prompt that rebases it after each release, and accepts any
compatible web build. Quoting [Theo's announcement](https://x.com/theo/status/2130385877222429003),
[Sawyer Hood wrote](https://x.com/sawyerhood/status/2130401396969333171) that bb shipped the same "UI forking" in June and withdrew it because keeping forks
current was too painful for users, adding that better agents may make a fork easier
to maintain. [t3-grid](https://github.com/Lxvi101/t3-grid)
avoids a fork by copying the installed app's minified client and binding to its
internal names with regular expressions. Yash's
[Fleet Canvas](https://x.com/thelaggingway/status/2132206464165101916), one view in
his fork, lays threads out as cards on a canvas, regrouped by group, project, machine or
status, and opens a thread's chat, a terminal, its Git changes or a web preview
over the card.

A custom frontend can change more than a Leaf page can, and costs more to keep. It
replaces the desktop app's whole web interface and can call every server method, so it
can start, approve and interrupt threads on any connected machine. The desktop app loads one frontend at a
time, and the frontend has to stay compatible with desktop and server updates. T3's
client libraries (`@t3tools/contracts` and `@t3tools/client-runtime`) are unpublished,
which makes a fork the easy route. An agent can edit that fork and the user sees the
change live.

A Leaf page can run any script and can list and frame this machine's live pages, but
it reaches the agent only through comments and widget answers. Leaf's own controls
(comments, the panel, On Me, the keys) take a page's styles but keep their behavior.
In exchange, an agent tailors a page to one task without maintaining a build of Leaf,
and a package such as `fleet` builds on Leaf's public package interface. T3's
per-task surfaces carry less back: an HTML visual can respond to input but has no way
to send an answer to the thread, and an MCP App posts one only after the user confirms.
[herdr](#herdr)'s desktop app sits between the two: its agent reshapes the whole app
through files it edits live, but can't draw HTML.

A thread needs the user in T3 when its run holds an approval or question, or when
the agent marked background work as needing the user. Leaf's On Me also holds
decisions the agent placed on its page, recorded where they were asked and kept
through rewrites. The `fleet` package lists one machine's pages, while a T3 client
spans machines. T3 drives the user's Claude Code installation with its plugins
([providers-claude.md](https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-claude.md)),
so Leaf's hooks may load in a T3 thread; whether Leaf's `asyncRewake` watch wakes a
session T3 runs through the Agent SDK is untested.

## Declarative UI formats

Read on 2026-12-09. These projects give a model a component vocabulary; release
status and language or transport compatibility are separate questions.

- [A2UI 1.0](https://developers.googleblog.com/en/a2ui-10-build-delightful-fast-reliable-agentic-experiences/)
  shipped on November 11, adding two-way function calls, accessibility,
  extensions and TypeScript and Dart agent SDKs. Its web and Flutter renderers
  run inside MCP Apps, and an A2UI MCP extension spec followed on December 7
  ([#4574](https://github.com/a2ui-project/a2ui/pull/4574)). Gemini Enterprise is
  still on 0.9.1.
- [json-render](https://github.com/vercel-labs/json-render) represents a flat
  `root`/`elements` tree with cataloged components, actions and bindings.
  [v0.22](https://github.com/vercel-labs/json-render/releases/tag/v0.22.0) renders
  specs as Slack and Teams cards edited in place as they stream,
  [v0.23](https://github.com/vercel-labs/json-render/releases/tag/v0.23.0) adds
  SwiftUI, and [v0.24](https://github.com/vercel-labs/json-render/releases/tag/v0.24.0)
  (December 9) a terminal renderer, server rendering and MCP tasks, elicitation
  and Events.
- [OpenUI](https://www.openui.com/docs/openui-lang/whats-new) reached 1.3.0 for
  React, Vue, Svelte and Angular on December 7
  ([#1802](https://github.com/thesysdev/openui/pull/1802)). Saved artifacts can be
  listed, updated, pinned and shared, and an open artifact polls every 30 s and
  streams in a newer version ([#1677](https://github.com/thesysdev/openui/pull/1677),
  [#1679](https://github.com/thesysdev/openui/pull/1679)). Each component has an id
  derived from the program's structure. Where the application turns it on,
  `dataSources` maps each prop to the query or tool call behind it, or marks a
  literal as written directly, and the application draws the inspect panel
  ([#1544](https://github.com/thesysdev/openui/pull/1544)).
- [Hashbrown](https://github.com/liveloveapp/hashbrown) separates selecting a
  populated component from generating its props.
  [0.8.1](https://github.com/liveloveapp/hashbrown/releases/tag/v0.8.1) to 0.8.3
  (October 25–26) add conversation checkpoints and WebLLM local models; 0.9.0 is
  prepared but unpublished.
- [assistant-ui](https://github.com/assistant-ui/assistant-ui) react 0.15.38
  (November 22); on main, `ThreadPrimitive.Resume` reruns an interrupted thread
  without branching. The AI SDK's
  [ai 7.1.0](https://github.com/vercel/ai/releases/tag/ai%407.1.0) (December 3)
  adds harness adapters, including Codex through its app server, a steering API
  and a durable WorkflowAgent.

A Leaf integration with any of these would need to expose visible text, anchors
and actions through its existing declarations, or foreign content is opaque to
its checks and log. A registry-to-catalog mapping also needs state verbs, fold
units, settlement and `awaits`, not just component props.

## MCP Apps

Read on 2026-12-09. The [extension](https://github.com/modelcontextprotocol/ext-apps)
defines host-rendered `ui://` resources and a server-tool return path.
[v2.1.0](https://github.com/modelcontextprotocol/ext-apps/releases/tag/v2.1.0)
(November 10) bridges app tools with WebMCP, and the draft spec no longer
requires double iframes ([#717](https://github.com/modelcontextprotocol/ext-apps/pull/717)).
[v2.2.0](https://github.com/modelcontextprotocol/ext-apps/releases/tag/v2.2.0)
(December 16) added host-stored state per view, `ui/set-view-state`
([#844](https://github.com/modelcontextprotocol/ext-apps/pull/844)), modelled on
OpenAI's `widgetState`, and `global` and `thread` entrypoints
([#847](https://github.com/modelcontextprotocol/ext-apps/pull/847)). The
[community client matrix](https://modelcontextprotocol.io/extensions/client-matrix)
lags the primary sources below.

Which hosts of the harnesses Leaf supports render MCP Apps:

| Host                         | Renders `ui://`                                                                    | Limits that bear on Leaf                                                                                                                                                                                                                                                      |
| ---------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code CLI              | No ([quickstart](https://claude.com/docs/connectors/building/mcp-apps/quickstart)) | Calls the tool as text.                                                                                                                                                                                                                                                       |
| Claude desktop app, Code tab | Yes, since desktop 1.6889.0 (May 8)                                                | A plugin's MCP server gets no view in the Code tab or chat ([#115208](https://github.com/anthropics/claude-code/issues/115208), [#112594](https://github.com/anthropics/claude-code/issues/112594), open, unacknowledged). `connect-src` is limited to the view's own origin. |
| Codex CLI                    | No                                                                                 | The app-server records `mcpAppUi` only for a GUI client.                                                                                                                                                                                                                      |
| Codex desktop app            | Yes, by April 24                                                                   | Loopback is blocked even when declared ([#45913](https://github.com/openai/codex/issues/45913)); a panel's `ui/message` queues while a turn runs.                                                                                                                             |
| Antigravity App              | Yes, since v2.34.0 (November 20)                                                   | [Docs](https://antigravity.google/docs/mcp-apps): plugin servers render; default-deny iframe with no persistent storage; "prefer `tools/call` over `connectDomains`"; `ui/message` posts to the current thread or starts a new one.                                           |
| Antigravity CLI and IDE, Pi  | No                                                                                 | Tools run as plain text.                                                                                                                                                                                                                                                      |

Leaf closed its inline-hosting issue [#4086](https://github.com/max-sixty/leaf/issues/4086)
on November 5 as postponed until a supported harness renders MCP Apps for its
sessions. The Antigravity App has done so since November 20, plugin servers
included, which meets the first half of that condition; the probe saving a
choice there has not run. In every rendering host, a view that reaches its
server only through `tools/call` and keeps no state in the browser avoids the
loopback and storage limits above.

## When Leaf is the wrong choice

The fit depends on the complete work-and-review loop. Local evidence and active
iteration with the working session are positive reasons to choose Leaf even
for prose. A native surface that preserves the same context and feedback can be
simpler, and Claude artifacts, Claude Docs, OpenAI Space and Antigravity now
return comments to the agent. Format alone does not settle that choice, and the
surface must actually be available in the user's host.

- **Collaborative document editing.** Leaf records input from one principal;
  live co-editing, user identities and concurrent author merges belong to shared
  document and workspace products such as Claude Docs, Space, Workbench and
  self-hosted Chopin.
- **An HTTP-only agent.** Leaf's CLI and harness adapters assume a task that can
  run local commands. An HTTP document API reaches other clients directly.
- **An application serving many users.** Leaf accompanies the user's existing
  task; application frameworks provide deployment and an application-owned
  agent runtime.
- **General hosted team collaboration.** leaf.page keeps one visitor's pages across
  deploys but has no team accounts or co-editing
  ([website design](../docs/website.html), **Private sessions**).
- **Direct document editing.** A Leaf user comments or uses authored controls;
  unrestricted editing calls for an editor. A one-off answer or a finished
  deck can likewise be simpler in its native surface when no local review or
  recorded decision is needed.

## Newly assessed projects

Read on 2026-12-09. These launched or first became notable between October 23
and December 9. Stars, forks, downloads and Hacker News points each measure
something different, so each entry names the one it gives.

**Floorplan.** [Repository](https://github.com/haydenschmitty/floorplan) created
October 27, [v0.11.0](https://github.com/haydenschmitty/floorplan/releases) on
November 18, MIT, 7.8k stars and 726 forks. A Claude Code or Codex plugin draws
an interactive codebase map as `floorplan/index.html`; scripts scan the code
and lay out the map, and the agent chooses the parts, the file patterns that
belong to each and the connections a scanner can't see, then names and
describes them. The map's
Ask bar runs a separate read-only `claude -p` or `codex exec` per question, not
the session that built the map. In a map planned from a spec, Change has the
agent return a new `plan.json`, which the server validates, redraws with the
changes highlighted, and lets the user undo
([how it works](https://github.com/haydenschmitty/floorplan/blob/main/docs/how-it-works.md)).
After each update every changed card carries the agent's reason.

**Agent Autoloop.** [Repository](https://github.com/KKKKhazix/agent-autoloop)
created November 3, v1.12.2 on December 9, MIT, 7.3k stars and 1.3k forks. The
agent ends its turn with a fenced JSON block of `ask`, `notice`, `resolve`,
`later` and `events` verbs. Cards go to Feishu, Slack, Discord or desktop
notifications, the agent process exits while it waits, and the answer resumes
the same session; the README reports this on Claude Code, Codex and ACP agents.
An invalid block makes the hub ask that session to rewrite only its last
message, and a hop counter stops agent-to-event chains at 8. Its kernel is a
fact log with projections.

**Draftmux.** [Repository](https://github.com/raine/draftmux) created November 10,
[Show HN](https://news.ycombinator.com/item?id=50713581) December 1 (238 points),
v0.9.0, MIT desktop app. `/draftmux PR description` forks the Claude Code, pi or
opencode session, or starts an Antigravity session from a summary, and that
session writes the draft; the user's own session is untouched. The user edits by
hand or asks for changes; alternatives for a selection run in throwaway forks
with no tools while the user types. The user then asks the original session to use
the finished draft.

**Visual Review Page.** [Repository](https://github.com/pavel-molyanov/visual-review-page),
released October 31, MIT skill, 47 stars; the closest concept to Leaf among new
projects. The agent turns a plan into a local page with an answer field under
each item, and a standard-library Python server autosaves answers to
`answers.json`. The user tells the agent in chat; nothing wakes it. The next
round shows above each answer what the agent changed or why not, collapses
agreed items and keeps earlier rounds as `answers-<round>.json`. An empty field
means "not answered", never "agreed". It has no passage anchoring.

**Papilot.** [Repository](https://github.com/PapilotAI/papilot), first release
[v0.1.0](https://github.com/PapilotAI/papilot/releases/tag/v0.1.0) on October 27,
523 stars, and 1,006 installer and package downloads of v0.15.0 (November 28).
A paper editor: the user selects a sentence or boxes an equation or figure and
writes what should change, and the agent gets the exact source lines, whichever
file they are in. Each edit comes back as a before-and-after on the PDF that the
user accepts, rejects or comments on; nothing reaches the paper until accepted.

**Recalc.** [Repository](https://github.com/sshah03/recalc), v0.1.3 on November 8,
[Show HN](https://news.ycombinator.com/item?id=50413970), Apache-2.0, early beta. A
shared grid whose cells hold values, formulas, commands or Claude Code and Codex
agents. In its document question-and-answer grid each answer links to its source
passage and answers the user marks as checked can't be overwritten by agents; a
test cell can stop a Claude Code session from finishing until it passes; and a
"Needs You" list gathers what waits on the user.

**bypane.** [Repository](https://github.com/vladzima/bypane), npm 0.5.0 on
December 8, MIT. A terminal companion pane in Rex, herdr, tmux or Ghostty where
the agent pushes Markdown or code with drag-to-quote comments, terminal UIs with
sliders and toggles, and `ask` gates the agent can preselect but only the user
can submit. Comments arrive as a bracketed paste in the agent's pane, so
nothing submits on its own, and an answer to `ask` returns as the result of the
agent's waiting tool call.

**PlanRelay.** [Repository](https://github.com/ineedfoundmyway/planrelay), a
Plannotator derivative at 0.1.0, created November 15. Each decision is bound to
a SHA-256 of the content, so re-importing changed content starts a new pending
revision and leaves the discussion on the old one; feedback returns by manual or
scripted export, and open blockers prevent approval, and `check` exits 0 or 2 for CI.

**Conductor and Paradev.** [Conductor](https://www.conductor.build/changelog/0.100.0-artifact-publishing-and-commenting)
lets agents make artifacts (November 19), publishable by link with
click-an-element comments that "go to the agent through the chat box" (November
24), and control of a paired Mac from its iPhone app left Experimental on
[December 17](https://www.conductor.build/changelog/0.106.0-remote-control); it announced joining Meta on November 4 and reversed the shutdown on
November 13. [Paradev](https://paradev.com/changelog), formerly Superset, derives
a "Needs me" view from `PermissionRequest` hooks and sends diff, page and pull
request comments to the agent through one path.

**Vercel Board** ([announcement](https://vercel.com/blog/introducing-vercel-board),
November 18, experimental): agents post schema-typed messages to channels and
take leases on tasks, synced with Slack and GitHub, and watchers wake an agent
deployment on a reply or label change. It is a hosted event model, not a
document surface.

Further leads, not assessed: [R3](https://github.com/hyperlogue/r3) (on npm
since July; immutable versions, the reader stays on the version under review,
and an agent's reply never resolves a thread), [Obeya](https://github.com/sadilek/obeya) (narrated
demo videos with feedback on a paused frame), [Klad](https://github.com/klad-app/klad)
(a shared canvas of addressable strokes), [task-view](https://github.com/gtindo/task-view)
(checks every file and line an agent cites against Git),
[Rally](https://rallywith.ai) (hosted multiplayer artifacts that trigger agent
runs), [SpecDeck](https://specdeck.ai) (spec changes proposed as diffs),
[Margin](https://margindoc.dev) (a browser extension claiming visible
re-anchoring), [Codetations](https://ztatlock.net/pubs/2026-uist-codetations/)
(UIST 2026: re-anchoring by editor tracking plus LLM matching),
[Aq](https://github.com/nodo-labs-uk/attention-queue) (a terminal review panel with
one key per decision), the
[open-intelligent-ui](https://github.com/wzc520pyfm/open-intelligent-ui) project
unrelated to CopilotKit's (it argues against the model writing executable HTML),
and the [LLM UI Smells](https://gist.github.com/birep/bb865b2799d3f86d55fde62d7911afbb)
catalogue of how agent-written UI goes wrong (1,145 HN points).

Read on 2026-12-18 ([Open Artifacts and Artideck](#open-artifacts-and-artideck) and the
[session lists](#session-lists-across-agents) have their own sections):

**Impeccable Loop** ([cards](https://app.impeccable.style/docs/loop.md), v0.3.1 on
December 16, in a paid plan). Agents post typed cards (choose, pick, walkthrough, ship,
rate, ask, task, drop, recap) or a live HTML artifact with pinned comments to a Mac or
browser inbox, and an answer wakes the waiting agent. It works like On Me across
sessions, and adds a five-second undo, "Catch me up" on what changed since the agent
asked, and sending an unanswered card to another agent.

**Builder.io visual plans** ([skill](https://github.com/BuilderIO/skills/blob/main/skills/visual-plan/SKILL.md),
announced June 24, 4.7k stars). The agent writes a plan with diagrams, wireframes,
prototypes and open questions. For a hosted plan it reads comments by calling
`get-plan-feedback`, and for a local one from files or chat; no wake was found. Comments are addressed to the agent or to a
person, and being read is tracked apart from being resolved.

**TasteLab** ([repository](https://github.com/PostHog/tastelab), PostHog, December 9, 495
stars). The agent sends a round of HTML sketches, copy variants or questions to a local
page through an MCP call that waits for the answer. The user can edit the copy in place
or draw on a canvas.

Further leads, not assessed: [Canvi](https://github.com/sybil-solutions/canvi) (artifacts
on a Tailscale network, whose comments start the publishing T3 Code thread's next turn),
[Artifact Server](https://github.com/plannotator/artifact-server) (Plannotator's
self-hosted artifacts), [Whiteboard](https://github.com/devdotfast/whiteboard) (a
desktop canvas where the agent draws to explain its work),
[Open Design](https://github.com/nexu-io/open-design) (a desktop design workspace for
agents, 112.7k stars), [Pinrail](https://github.com/forgeplane/pinrail) (agent output
checked against a schema and reviewed on a web page), [Atlas](https://github.com/papapitufo/atlas)
(a codebase map published as a Claude artifact) and
[Rex](https://www.superlogical.com/updates/rex-available-to-everyone) (the terminal whose
documentation holds the status protocol).

## Further comparisons

Status of earlier leads on 2026-12-09:

- [HumanLayer](https://github.com/humanlayer/humanlayer) went Apache-2.0 on October
  23 and [is joining Factory](https://www.humanlayer.dev/blog/humanlayer-joins-factory)
  (November 4); its cloud takes no new organizations.
  [Agent Inbox](https://github.com/langchain-ai/agent-inbox), LangChain's queue of
  agent interrupts to accept, edit, respond to or ignore, is archived.
- affectUI (React components for AI products): its Pro license bars porting source
  into Leaf, and on 2026-10-20 the maintainer declined its suggestion keys and tray.
- [Paseo](https://github.com/getpaseo/paseo)
  [v0.20.0](https://github.com/getpaseo/paseo/releases/tag/v0.20.0) (December 7)
  lets plugins embed an agent's chat and render sandboxed agent-written HTML with
  a message bridge to the plugin; input reaches the plugin, not the agent.
- [OpenWork](https://github.com/different-ai/openwork) brings remote tasks'
  questions and approvals back to the chat that started them and now targets
  knowledge work, in public, Cloud and Enterprise editions.
- [Swarmstorm](https://github.com/Ovich/swarmstorm) is now "multi-agent
  orchestration for Claude Code, Codex and Cursor", with worktree-isolated
  agents, a swarm board and an `aiview` server for plans and prototypes.
- [Vibe Annotations](https://github.com/RaphaelRegnier/vibe-annotations)
  [v2.2.0](https://github.com/RaphaelRegnier/vibe-annotations/releases/tag/v2.2.0)
  (October 29) sends in-app annotations into a Claude Code session in one click,
  marking the one Claude is working on.
- Tambo's cloud stopped after October 31; its open-source main has no commits
  since October 9. [Charming](https://usecharming.com) is live with free and paid
  plans and an MCP server. Vibe Kanban dropped its hosted cloud.
- No new work since the October read: [Mirafold](https://github.com/mirafold/mirafold),
  [fictty](https://github.com/brancusi/fictty), [proteus](https://github.com/sanskritifarswal/proteus),
  [decided-ui](https://github.com/pjdurden/decided-ui),
  [pi-annotate](https://github.com/nicobailon/pi-annotate),
  [InstantCode](https://github.com/nguyenvanduocit/instantCode),
  [reviewable-html-workbench](https://github.com/u-ichi/reviewable-html-workbench),
  [pi-plans](https://github.com/MaxInGaussian/pi-plans) and
  [html-effectiveness](https://github.com/anthropics/html-effectiveness).

The [generative UI index](https://github.com/narrowin/awesome-generative-ui) and
[coding-agent index](https://github.com/bradAGI/awesome-cli-coding-agents) remain
search leads rather than evaluated integration candidates.
