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
leaf page init --package ui <page> && leaf page reference <page>
```

`<page>` is a new directory, usually `~/.local/state/leaf/pages/<slug>`. A package adds a
theme or widgets, and a page takes as many as it needs, each with its own `--package`.
`ui` is the theme for tools, dashboards and technical work, and `reading` the one for
prose; with neither, the page's look is all yours.

What it prints is all you need to write the page: the Layouts, colours and elements it
can use, each with an example, and the packages that would add more. To take one of
those, run the command again naming every package the page should have.
`leaf page reference <page> lf-options lf-chart` prints the finer points of the elements
you name.

Write `<page>/index.html` as a complete HTML document, with a `<title>` short enough for
a browser tab, and keep files it loads in `<page>/page/`, which the page names as
`/page/…`. Your own HTML, CSS and scripts work as on any page. Leaf adds comments on
every passage and the user's answers, and asks two things for them:

- Give each section, and each thing the user might comment on or link to, an `id`, and
  keep it through your revisions.
- Take an answer you need through a widget that records it, such as `lf-options`. Nothing
  else on the page reaches you.

As soon as the page is written, serve it and give the user its URL, then look at it while
they read:

```bash
leaf server start <page>
leaf page check <page> --render
```

The check draws the page at a desktop, a phone and the widths between, in light and dark.
Fix each `error`, look at the screens it saves, and weigh its `advice` at the sizes your
user has. A save that breaks the page stays off it, so once the page holds together, a
small fix needs no second check.

End your turn with the page's URL and what you need from the user. Input on the page
wakes you.

## When the user responds

Read `references/conversation-loop.md`, `references/threads.md` and
`references/harnesses.md`.
