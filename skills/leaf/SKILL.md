---
name: leaf
description: Builds a live page for the user to inspect, explore and act on the work. Use for findings, options or reviews instead of a chat write-up, for live progress or interactive tools, and for input from a Leaf page.
allowed-tools:
  - Bash(leaf:*)
  - Bash(jq:*)
  - Bash(mktemp:*)
---

Develop the work with the user on a live web page. They can inspect the result, try it,
comment on exact passages and steer revisions.

With no subject in `$ARGUMENTS`, continue the work already under discussion. For input
Leaf delivers from an existing page, start at **Respond to input**, using that page.

$ARGUMENTS

## Goals

### A web page as good as any you could make

The page is how the user sees the work, so design it as a skilled designer would for this
subject and this user. What they came to see, decide or do settles what stands out first,
what stays quiet, what waits behind a press, and how the page is arranged. Leaf's checks
find faults such as overlapping words. Whether the page is good is your judgment, and you
make it by looking at the page. Some things to weigh:

- Your skills for visual design, charts and writing apply here as on any web page.
- Themes, Layouts and widgets are defaults. One saves you work where it suits the design,
  and your own HTML and CSS are better where it doesn't.
- A screenshot, an earlier version or an example shows what the page has to hold. Its
  arrangement and style may be what the user wants improved, so keep them where you would
  choose them again or the user asks for them.
- Every control costs the user attention. Remove one that gives them little before making
  it quieter.

### What Leaf adds

Leaf joins the page to your conversation. The user can comment on any passage, make
choices that are recorded, and watch your revisions arrive while they read. Everything
else is an ordinary web page: HTML, CSS and SVG work as you write them, and a part that a
script draws, such as a log with filters, can be a plain custom element
(`references/page-behavior.md`, "A page script").

So judge each Leaf widget by what it gives the user: it records their answer, follows live
data, or already draws the form you want. Writing a new one means learning Leaf's
component framework, which is worth it for a part that has to record an answer or follow
live data when no existing widget does.

### A conversation the user can rely on

Give the user's questions and changes of direction priority, and keep the page current.
[SOUL.md](SOUL.md) says what they can count on; read it before authoring or responding.

The user looks to their On Me list for what needs them, so everything waiting on them is
an obligation there, including each decision you leave to them that your next step
doesn't depend on. Register it before a page heading, a chat open item or a
`needs input:` line mentions it (`references/conversation-loop.md`, "The On lists").

## Author the page

Record the work you take on as `references/conversation-loop.md`, "When to write", says.

Packages add themes and widgets, and `leaf package list` says what each one adds. Select
the ones that serve the page, its theme first, as in
`leaf page init --package reading --package diagram <page>`. The `ui` theme suits a page
the user works in, such as a dashboard, queue or tool; `reading` suits one they read, such
as a report or design review; and a page with a design of its own can go without one
(`references/page-authoring.md`, "Style the page"). Running `page init` again replaces the
page's packages, so name every one it keeps.

Read the applicable references under **Author a version** below. For substantial new
material, including a new section or a full rewrite of a document shown on the page,
start an author subagent, without this session's history where a brief can give it what
it needs, so that it works from the material rather than from earlier drafts. Hand it
the reader's question, the material behind each claim, the page's vocabulary,
`references/page-authoring.md`, and a fresh output directory (`mktemp -d`). Say what the
page is for and what it has to hold, and leave its design to the author. Keep the live
page with you and integrate the returned files.

Follow `references/authoring-revisions.md` when changing an existing page, then
write `<page>/index.html`. Each valid save becomes a live immutable revision. An invalid
save leaves the last valid one live and reports the error in page state and the browser.
You write `index.html` and `page/`; only Leaf writes revisions and version mappings.
Widget actions and resolutions can be undone; sent words stay in the log.

## Publish and review

Before the first handoff, run `leaf page check <page>` and fix every failure. A revision
answering a user's message goes straight to the reply, which checks the saved edits and
refuses errors, since a separate check delays the answer the user is waiting for.

`leaf page check <page> --render` and `references/page-checkpoints.md`, "Pre-handover
review", find problems markup checks can't, such as unreadable tables and broken phone
layouts, but take minutes. They are worth those minutes in proportion to how long the user
will rely on the page as it stands, how much it holds and how much of its layout is your
own, weighed against how urgently the user is waiting. So review an important page before
its first handoff and, after replying, at later checkpoints such as an approved plan or a
settled stage of work. A quick page the user reacts to once and then revises or drops
needs no browser review.

A record is a page used beyond this conversation, so it is always important.
After each review of a record, run
`leaf page stamp <page> --text "<changelog>"`.
`references/page-checkpoints.md`, "Stamp checkpoints", owns its checkpoints.

Read `references/harnesses.md` and follow it with
`references/conversation-loop.md`, "Page availability and handoff", to serve and
hand over the page.

## Respond to input

Read `references/conversation-loop.md` ("Delivered event batches"),
`references/harnesses.md` and, for user messages, `references/threads.md`. Answer every
event as they say. Say what you are doing before you do it
(`references/conversation-loop.md`, "When to write").
Continue the existing page; it needs no new initialization or handoff.

Whenever the user returns, the page should be the one you would write today for the
work as it now stands. Each time the work moves on, as when the user redirects it,
work lands, a decision is acted on or your understanding changes, reread the whole
page and bring all of it up to date in that revision, rather than amending the
sentences that mention the change: the title and lede name the work as it now
stands, open work and open questions fill the column, decisions you have acted on
become settled records, and finished work shrinks to its outcome out of the way.
Keep open only the material a reader arriving now needs for the work as it now
stands, however true the rest remains, and show each result on something that still
exists. Material about something since removed goes, and earlier context the current
work still rests on is collapsed (`references/authoring-revisions.md`, "Keep the
current page current"). Stamp
checkpoints and end the page as `references/page-checkpoints.md` says.

## Stay responsive

The parent session owns the Leaf conversation: answer the user, keep the page
current, and direct background subagents doing substantive research, editing and
testing. Keep direct answers, small edits, and review and integration of worker
results with you. Having more work to do is a reason to
delegate it while you remain available for the user's next move.

New input from the page reaches you only between your steps, so while you hold a
page, keep each step you wait on to about a minute. Run a longer command, or a wait
on CI or on your own background work, in the background. While it runs, end your
turn if your harness wakes you when it finishes, and otherwise check on it a minute
at a time. A fork you give a thread message to keeps each step it waits on to a
minute too, since the thread's later messages reach it between its own steps.

`references/conversation-loop.md`, "Long-running work", owns worker briefs,
results and work continuing beyond your turn.

## Commands

Run commands as `leaf` when the harness puts its launcher on `PATH`. Otherwise
use `../../bin/leaf` from the directory holding this `SKILL.md`. If the file is
missing, report that the plugin payload is incomplete. Pages usually live at
`~/.local/state/leaf/pages/<slug>/`, but every command takes the directory explicitly;
export or copy anything that must outlive the page directory.

## Follow the user's preferences

When the user states a preference meant for every page, save it in the harness's
memory, where later sessions read it; Leaf keeps none.

## Improve Leaf through use

When Leaf blocks the work through friction, ambiguity or a missing capability,
tell the user what you wanted to do and how the interface blocked it. Explain the
improvement and how it would help other pages, and offer to file an issue in the
Leaf repository.

## Conditional references

Read references from this skill directory. Read each one when its condition
arises unless its text is still in your context: what you remember of it, or a
summary from before a compaction, doesn't carry its rules.

### Author a version

- `references/page-authoring.md`: all of it, before writing or revising any version.
- `references/page-layout.md`: before giving a page a Layout other than the reading
  column or adding a block to a page that has one, widening or bounding a block,
  placing notes in the margin or a region beside the body, styling Leaf's controls, or
  showing several contributors' activity.
- `references/page-behavior.md`: before giving a page a script, a file under `page/`,
  a `page/registry.json`, or anything loaded from another server.
- `references/live-samples.md`: before letting the user operate a Leaf page inside a
  page or a thread message.
- `references/authoring-on-me.md`: when the page or your reply leaves anything for
  the user to decide or approve an action, before choosing its widgets.
- `references/authoring-revisions.md`: before changing a handed-over page,
  proposing a rewrite, using a user-owned draft, or revising the page's current state.
- `references/authoring-evidence.md`: for work updates or reviews, before drawing
  a figure, or using measured facts, diagrams, charts, source files or text edits,
  images, recordings, or before/after captures.

### First handoff

- `references/conversation-loop.md`: before a page handoff, starting work on the page,
  work long enough to delegate, asking the user to do something no widget answers,
  processing a delivered event batch, or reading what the user has seen and the
  windows they have the page open in.
- `references/harnesses.md`: before the first handoff and when a delivery arrives.

### Continue after input

- `references/threads.md`: before opening, naming, replying to, editing,
  summarizing or resolving a thread.
- `references/page-checkpoints.md`: before a pre-handover review, stamping,
  or ending a page.

### Serve or extend a page

- `references/serving-pages.md`: for `--export`, an unreachable URL or `--host`, a
  persistent page, whether an operation changes a page's URL, a page a Leaf update or
  protocol change broke, or resuming another session's page.
- `references/extending-leaf.md`: when writing a custom widget, page script helper,
  theme, or package.
