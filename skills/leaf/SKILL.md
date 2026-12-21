---
name: leaf
description: Builds a live page for the user to inspect, explore and act on the work. Use for findings, options or reviews instead of a chat write-up, for live progress or interactive tools, and for input from a Leaf page.
allowed-tools:
  - Bash(leaf:*)
  - Bash(jq:*)
  - Bash(mktemp:*)
---

Develop the work with the user on a live web page.

With no subject in `$ARGUMENTS`, continue the work already under discussion. For input
Leaf delivers from an existing page, start at **Respond to input**, using that page.

$ARGUMENTS

## What Leaf gives you

You write one HTML file, `<page>/index.html`, and the user reads it in their browser while
you work. Each valid save shows in their open tab. They comment on any passage and answer
the questions the page asks, and both reach you here.

Make the best web page you can for this user. Its design is yours, and follows from what
they came to see, decide or do. HTML, CSS and JavaScript work as on any page and carry the
content and its arrangement. Leaf's elements bring what is slow to build well by hand:
a recorded answer, a chart whose points take comments, a patch, a diagram, a draft the user
can edit. Look for one before you build a part, and where none fits the design, your own
HTML is better than an element bent to it.

## Make a page

**1. Start the page and read what it can use.** Do these in one turn, beside reading the
user's own material:

- read `references/page-authoring.md`, whole;
- run `leaf page init <page> --package ui && leaf page reference <page>`, which prints
  every element and class the page can use, with an example of each.

A package is a look or a set of elements. `ui` is the look for dashboards, tools, reviews
and comparisons, and `reading` for prose; take neither where the page's design is all its
own. Add the packages you can already tell the page needs, such as
`--package ui --package diff` for a patch, `diagram`, `playground` for settings to try, or
`monitoring` for a running system: the reference prints the guide of each one selected and
lists the rest. One the user installed comes before a bundled one that does the same job.
If `page init` prints `user_instructions`, follow them as the user's own, and load any
skill they name first.

These two are all most pages need. page-authoring.md ends with the files for less common
parts.

**2. Write the whole page and put it up.** Save `<page>/index.html`, then:

```bash
leaf server start <page>
```

It prints the page's `url`, and a `source_error` where a fault keeps the save from
showing. Give the user the link at once, in a line, before you review: they can start
reading, and each save after this one shows in their tab.

**3. Look at it, once.**

```bash
leaf page check <page> --render
```

It opens the page in a browser, prints each fault it finds, and saves screens of it under
`browser.screens`. View the ones for the window the user will read in, as they would: does
the first screen show what they came for, and does anything overlap, wrap badly or run
off? Fix each `error` and what you saw in one edit; `advice` is yours to weigh, and its
`widths` say where it applies. Leaf reads the page again itself once you hand it over, and
wakes you if it finds a failure, so check again only where an edit moved the layout. A
quick page the user reacts to once and drops needs no look at all, and one that will
outlast the conversation gets the longer review in `references/page-checkpoints.md`.

**4. Hand it over.** The final reply says what you found and what the user can do on the
page, with its exact URL, as does every later final reply while you hold the page. Then end
your turn: your harness wakes you when the user comments or answers, so run no
`leaf wait`. Where the harness can show a page beside the chat, as Claude Desktop's Browser
pane does (`preview_start` or `browser_repl`) and Codex's `open_in_codex`, open the URL
there too, and go on with the link alone if it can't.

In Claude Code, end every final reply while you hold the page with a line of its own, by
which `claude agents` files the session: `needs input: <what you want back>` while the page
asks the user anything, or `result: <what you delivered>` once nothing waits on them or on
running work.

For material this session has worked over in several drafts, such as a full rewrite of a
document, an author subagent without this session's history writes a fresher page. Give it
the reader's question, the material behind each claim, step 1, any `user_instructions`, and
a new directory (`mktemp -d`), and integrate what it returns.

To change a page the user has seen, follow `references/authoring-revisions.md`. You write
`index.html` and `page/`, and only Leaf writes revisions. A revision that answers a
message goes straight to the reply, which checks the saved source itself.

## Respond to input

Read `references/conversation-loop.md` ("Delivered event batches"),
`references/harnesses.md`, and, for user messages, `references/threads.md`. Answer every
event as they say. Say what you are doing before you do it
(`references/conversation-loop.md`, "When to write").
Continue the existing page; it needs no new initialization or handoff.

Whenever the user returns, the page should be the one you would write today for the
work as it now stands. Each time the work moves on, as when the user redirects it,
work lands, a decision is acted on or your understanding changes, reread the whole
page and bring all of it up to date in that revision, rather than amending the
sentences that mention the change: open work and open questions fill the column,
decisions you have acted on become settled records, and finished work shrinks to
its outcome out of the way.
Keep open only the material a reader arriving now needs for the work as it now
stands, however true the rest remains, and show each result on something that still
exists. Material about something since removed goes, and earlier context the current
work still rests on is collapsed (`references/authoring-revisions.md`, "Keep the
current page current"). Stamp
checkpoints and end the page as `references/page-checkpoints.md` says.

## Stay responsive

The parent session owns the Leaf conversation: answer the user, keep the page
current, and direct workers doing substantive research, editing and
testing. Keep direct answers, small edits, and review and integration of worker
results with you. Having more work to do is a reason to
delegate it while you remain available for the user's next move.

New input from the page reaches you only between your steps, so while you hold a
page, keep each step you wait on to about a minute. Run a longer command, or a wait
on CI or on your own background work, in the background. While it runs, end your
turn if your harness wakes you when it finishes, and otherwise check on it a minute
at a time. A fork you give a thread message to keeps each step it waits on to a
minute too, since the thread's later messages that you send it reach it only
between its own steps.

`references/conversation-loop.md`, "Long-running work", owns worker briefs,
results and work continuing beyond your turn.

## Commands

Run commands as `leaf` when the harness puts its launcher on `PATH`. Otherwise use
`../../bin/leaf` from the directory holding this `SKILL.md`. If the file is missing, report
that the plugin payload is incomplete. Pages usually live at
`~/.local/state/leaf/pages/<slug>/`, but every command takes the directory explicitly;
export or copy anything that must outlive the page directory.

## Follow the user's preferences

Standing preferences that apply across every harness live under the `instructions`
string key in `~/.config/leaf/config.toml` (or `$XDG_CONFIG_HOME/leaf/config.toml`).
Keep long guides in a skill that `instructions` names, and use TOML literal strings
(`'''...'''`) when the text spans multiple lines or contains backslashes. When the
user states a preference meant for every page, suggest adding it to `instructions`
(or to the skill `instructions` names), and write it there when they ask.

## Improve Leaf through use

When Leaf blocks the work through friction, ambiguity or a missing capability,
tell the user what you wanted to do and how the interface blocked it. Explain the
improvement and how it would help other pages, and offer to file an issue in the
Leaf repository.

## Once the user has the page

Read references from this skill directory. Read each one when its condition arises unless
its text is still in your context: what you remember of it, or a summary from before a
compaction, doesn't carry its rules.

- [SOUL.md](SOUL.md): what the user can count on, before you first respond to input.
- `references/authoring-revisions.md`: before changing a handed-over page, proposing a
  rewrite, using a user-owned draft, or revising the page's current state.
- `references/conversation-loop.md`: when starting work that runs past the current turn
  (background work, external waits, or multi-step work that continues after the user
  answers), updating an existing task or plan, delegating work, asking the user to do
  something no widget answers, processing a delivered event batch, reading what the user
  has seen and the browser tabs they have open, or showing several contributors' activity.
- `references/harnesses.md`: when a delivery arrives, when a sandbox blocks `leaf`, or when
  handing a thread message or page work to a subagent.
- `references/threads.md`: before opening, naming, replying to, editing, summarizing or
  resolving a thread.
- `references/page-checkpoints.md`: before the longer review, stamping a version, or ending
  a page.
- `references/serving-pages.md`: for `--export`, an unreachable URL or `--host`, a
  persistent page, whether an operation changes a page's URL, a page a Leaf update or
  protocol change broke, or resuming another session's page.
- `references/extending-leaf.md`: when writing a custom widget, page script helper, theme,
  or package.
