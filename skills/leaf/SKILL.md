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

`<page>` is a directory, usually `~/.local/state/leaf/pages/<slug>`. `--package` adds a
theme or a set of widgets; repeat it for each. `ui` is a theme for tools, dashboards and
technical work, and `reading` one for prose; without either, the page is yours to style.
`leaf package list` prints the rest, such as patches, diagrams, playgrounds and live
readings, with any the user installed. `page reference` prints how to use the packages and
every element, with an example of each. `leaf page reference <page> lf-options table`
prints those elements' full instructions.

Write `<page>/index.html`, a complete HTML document with a `<title>`, `<head>` and
`<body>`, and any files it loads under `<page>/page/`, which it names as `/page/…`. Your
own HTML, CSS and scripts work as they do on any page. Leaf adds its elements, comments on
every passage, and the user's answers:

- Give each section, and each thing the user might comment on or link to, an `id`, and
  keep it when you revise.
- An answer reaches you only through a widget that records it, such as `lf-options`. Put
  the question in an `lf-group` that opens with a heading asking it, with what the answer
  rests on and the widget.
- `<main class="layout-column">` is a reading column, and
  `<main class="layout-workspace">` a screen of panes filling the window. Without either,
  lay out `main` yourself.

Serve the page as soon as it is written, and tell the user the URL:

```bash
leaf server start <page>
```

Each later save that passes its check replaces the page they are looking at. Then run
`leaf page check <page> --render`, fix each `error`, and look at the screens it saves.

End your turn with the page's URL. Input on the page wakes you.

## When the user responds

Read `references/conversation-loop.md`, `references/threads.md` and
`references/harnesses.md`.
