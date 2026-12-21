---
name: leaf
description: Builds a live page for the user to inspect, explore and act on the work. Use for findings, options or reviews instead of a chat write-up, for live progress or interactive tools, and for input from a Leaf page.
allowed-tools:
  - Bash(leaf:*)
  - Bash(jq:*)
  - Bash(mktemp:*)
---

Develop the work with the user on a live web page: they read it, comment on any passage
and answer its questions, and you revise it while they watch.

With no subject in `$ARGUMENTS`, continue the work already under discussion. For input
Leaf delivers from an existing page, start at **When the user responds**, using that page.

$ARGUMENTS

## Write a page

```bash
leaf page init --package ui <page> && leaf page reference <page> && leaf server start <page>
```

Give the user the `url` it ends with before you write, in the message with your next command.
The page appears there when you first save it, and each later save replaces what they are
looking at.

`<page>` is a new directory, usually `~/.local/state/leaf/pages/<slug>`. A package adds a
theme or widgets, and a page takes as many as it needs, each with its own `--package`.
`ui` is the theme for tools, dashboards and technical work, and `reading` the one for
prose; with neither, the page's look is all yours. Others add widgets, such as `diff` for a
patch, `diagram` for boxes and arrows, `playground` for settings the user tries on a live
preview, and `monitoring` for readings that change.

The reference is all you need to write the page: the Layouts, colours and elements it can
use, each with an example, and the packages that would add more. A package the user
installed shows how they want their pages, so it comes before one of Leaf's that does the
same job. To add one, run `page init` and `page reference` again, naming every package the
page should have. `leaf page reference <page> lf-options lf-chart` prints the finer points
of the elements you name. `user_instructions`, where a command prints any, is what the user
asks of every page: follow it over this file, and load a skill it names.

Make the page you would want if you had come to it for what this user has to see, decide or
do. Open on that, with the title and introduction short enough to leave it the first
screen. Let them check each claim where it stands: beside it, all the readings, cases or
lines it rests on, in a `<details>` when they are long. Where the material disagrees with
itself, or a figure is your own estimate, say so there, since a choice you make in silence
reads as a fact.

Write `<page>/index.html` as a complete HTML document, with a `<title>` of about 24
characters, which a browser tab shows whole. Your own HTML, CSS and scripts work as on any
page. Files it loads go in `<page>/page/`, which the page names as `/page/…`; put long CSS
or script there, so a later edit touches that file alone. Leaf adds comments on every
passage and the user's answers, and asks two things for them:

- Give each section, and each thing the user might comment on or link to, an `id`, and
  keep it through your revisions.
- Take an answer you need through a widget that records it, such as `lf-options`. What the
  user does with a button or field of your own stays in their browser.

The user may be waiting at its URL. With the material in hand, write the page in one go.
Where you have to find things out first, save it as soon as you know what it is about, with
what you know so far, and add each part as you learn it rather than holding them all for the
end. `leaf page check <page>` says what, if anything, keeps it from showing there. Then
look at it at the sizes your user has, and try what it asks of them, by opening the URL with
Playwright, which `"$(leaf --root)/.venv/bin/python"` has (`channel="chrome"`). Wait for an
element, since a served page never reaches `networkidle`. An answer pressed on the page is
recorded as the user's, so press it on a copy: the same packages and files in another
directory, started with `--lifetime persistent`.

When your turn ends, Leaf reads the page as drawn at every width, and wakes you if something
on it fails. `leaf page check <page> --render` does that while you wait, and saves screens.
It is slow, so keep it for a page that must be right before anyone opens it, as one you
publish must.

End this turn, and each later one, with the page's URL and what you need from the user.
Input on the page wakes you, so there is nothing to wait for. Where your harness shows
pages beside the chat, as Claude Desktop's Browser pane and Codex's `open_in_codex` do,
open the URL there too. In Claude Code, make the last line
`needs input: <what you need>` while the page asks the user anything and
`result: <what you delivered>` once it doesn't, since the session list sorts by it.

## When the user responds

Answer on the page, since a chat reply doesn't change it. Before your first answer, read
`references/conversation-loop.md` and `references/harnesses.md`, and
`references/threads.md` for a message.

Whenever the user returns, the page should be the one you would write today for the work as
it now stands. Each time the work moves on, reread the whole page and bring all of it up to
date in that revision, rather than amending the sentences that mention the change: open
work and open questions fill it, a decision you have acted on becomes a settled record, and
finished work shrinks to its outcome.

The user's input reaches you only between your steps, and it comes before the work in hand.
While you hold a page, keep each step you wait on to about a minute: run anything longer in
the background, and give substantial work to a subagent while you stay free for the user.

## Other work

Read a reference when its subject comes up, unless its text is still in your context.

- `references/conversation-loop.md`: work that runs past the turn, delegated work, a
  request no widget answers, and what the user has seen.
- `references/authoring-on-me.md`: asking the user something in a thread, or on a page
  they have already seen.
- `references/authoring-revisions.md`: changing a page the user has seen.
- `references/page-checkpoints.md`: a page that has to be especially good or outlast this
  conversation, stamping a version, and ending a page.
- `references/live-samples.md`: a Leaf page the user operates inside a page or a message.
- `references/serving-pages.md`: `--export`, a URL the user can't reach, a page that
  outlives the session, a page from another session, and a page a Leaf update broke.
- `references/page-behavior.md`: a page script that draws asynchronously, takes keys, uses
  shadow DOM or lays out comments itself.
- `references/extending-leaf.md`: writing a widget, a theme or a package.
