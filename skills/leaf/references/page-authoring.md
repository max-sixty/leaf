# Page authoring

## Design

Start from what makes the page immediately useful to the person opening it. Keep titles,
introductions, callouts, and navigation compact so the opening desktop screen shows the
main finding, visual, comparison, or decision controls. Signal hierarchy with size,
weight, and spacing rather than colored left borders on boxes, and choose type, color,
spacing, and tone that fit the subject.

## The user's own page or document

Where the original itself is what the user wants to look over, such as a report to
comment on, show it as it is: its look, words, order and every part of it, with its
controls working. Put what you notice about it in your message or in a thread on its
words, and add nothing around it. A document they asked you to change, such as an essay
to cut, is different: its page also says what the changes that matter cost, and why you
would make them.

- **HTML** becomes `index.html` with its own styles and scripts, changed only where Leaf
  needs it, such as an `id` or a path.
- **A file it loads or links to** goes under `page/`, and the link to it names
  `/page/…`. Copy the whole folder where it links within itself.
- **Markdown or text**: show each file with `leaf file bind` in a text document widget
  (`authoring-evidence.md`, "Source files and media").

## Show the subject

Show the real thing the user came to judge: an interactive prototype, a change on a
concrete example, or the exact words. A redesign of an existing screen keeps everything
that screen holds, at real size. A plan shows what it changes before asking anything. When
a request, record, or user flow changes, draw the current path with additions and removals
marked. Then state the worst failure it could cause, whether it can be undone, and what
you will do to prevent it.

Open with one concrete case right under the title. Start with what a person does and sees
now, and show that same case after the change. Then explain the mechanism with one simple
picture of its steps and a sentence or two on each, and put code and measurements after
that. A page answering “Why does the upload fail?” opens “You drop in a 3 GB video and the
bar stops at 99%.” The reader does not know the internal names you have been working with.

Pick the form that fits the material:

- **A plan the user will carry out, and so keep changing, such as a trip, a rota or a
  budget** → its own parts as controls, in a playground, a board or a widget you write.
  The user drops, swaps, moves or reprices a part by hand, every total and warning
  follows at once, and you hear of it with their next message. A comment would have them
  wait for you each time.
- **Quantities compared by length, position, or slope** → a chart widget, which draws
  scales, value tooltips, and commentable points rather than hand-sized CSS bars.
- **Exact lookup values** → a table.
- **Networks or flows** → a diagram package, or inline `svg.lf-drawing` for a handful of
  boxes whose places carry the meaning. Say on each line what it means, put each fact on
  the box it is about, and give each kind of line and box its own color. A comment lands
  on one box only where a `<g>` with an `id` holds the box and its words.
- **A hierarchy, a schema, or cards in a grid** → HTML and CSS, which keep the words in
  their boxes and fit a phone.
- **File changes** → a diff package widget (`leaf package list`), including its prose
  diff for Markdown, rather than `<pre>` or hand-written `<ins>`/`<del>`. Edits to
  user-owned words go up as suggestions (`authoring-revisions.md`, "Revisions and
  user-owned words").
- **Side-by-side comparisons** → wrap items in `.lf-compare` so matching rows stay level
  when one side wraps (`leaf page reference`).

When page controls change a verdict or calculation, update every place that states it,
including the heading and opening, and make clear which control sends you an answer
(`authoring-questions.md`).

## Show what a claim rests on

Let the reader verify every claim on the spot. Place the decisive case or verbatim source
lines, in context and with their conditions, right beside it. Keep longer supporting
material whole inside `<details>`, or explain how to reach it when size or privacy
prevents inclusion. Say which claims you tried, which you only read in the code or a
source, and which you are guessing. Separate observations from illustrative examples,
check calculations and units against inputs, and call out conflicting evidence.

## Reading cost

Give someone arriving now everything needed to act, including any caveat that could change
their mind. Write scannable headings that carry the takeaway, and weigh what a reader must
remember across a scroll or click against the attention a detail takes when kept in view.

The user may open the page days after you wrote it, from among dozens of others, when they
no longer remember what they sent you. An opening written as your next message to them,
such as “Yes, and two more like it are fixed”, then tells them nothing. So let the title,
the heading, and the first lines say what the page is about and what raised it, in words
that need no earlier message, and with that where it now stands.

A “Today” or “23 days to go” that you typed, or that a script drew once, is wrong by then
too, as in a tab left open overnight. Never hardcode relative dates, even over a list for
today. Name the calendar date and use `<lf-age datetime="…">` beside or around it (see the
page reference for formatting and static-export fallback).

Link every pull request, issue, commit, URL, and file or source line with a known
destination in every section, decision, and reply that names it, since the reader may
reach that one first and click through to verify. Links to page `#id`s preview on hover or
focus. For a saved local file you cite, copy it with `leaf page media <page> <file>` and
link the returned path with a percent-encoded `#:~:text=` fragment, or `#page=N:~:text=`
for a PDF. The command copies the whole file, so whoever opens the page can read all of
it. Note the page or section beside the link for browsers that download or open at the
start, and for saved HTML pick fragment words without tags or entities.

## Read the page reference

Before writing markup, read the selected packages' instructions, scan available elements
and unselected packages (`$available-packages`), and inspect the full entry for each
element you use plus any Leaf elements inside its `example`:

```bash
leaf page reference <page> | jq -r '.["$instructions"] | to_entries[] | .key as $audience | .value | to_entries[] | "# \(.key) (\($audience))\n\n\(.value)"'
leaf page reference <page> | jq -r '(to_entries[] | select(.key | startswith("$") | not) | "\(.key): \(.value.description?)"), (.["$available-packages"][] | "--package \(.name)\(if .installed then " (installed)" else "" end): \(.description)\(if (.entries | length) > 0 then " [\(.entries | join(", "))]" else "" end)")'
leaf page reference <page> lf-options lf-option
```

Check `.["$data"].contracts["<id>"]` when an element's `inputs` name a data contract. If
`$instructions` exceeds your tool's output limit, read one package at a time at
`.["$instructions"]["<audience>"]["<package>"]`.

## Style the page

Write a complete HTML document with explicit `<head>` and `<body>`, a `<title>` around
24 characters so browser tabs show it whole, an `<h1>` that, read alone, says what the
page is about and what you found, and `<meta name="description" content="…">` for link
previews. Close custom tags explicitly. Leaf supplies the viewport, runtime, and
selected themes. Beyond a short draft, put CSS and scripts in `page/`, linked as
`/page/styles.css`, so later edits stay focused.

- **Unthemed pages**: Leaf adds no default styling, so what you leave unstyled shows in
  the browser's black Times. Set typography, colors, image bounds, and spacing in page
  CSS. Leave about 8px of horizontal padding on a table's first and last columns so row
  highlights align with the edges. Set `--lf-paper`, `--lf-ink`, and `--lf-accent` on
  `:root` so Leaf controls follow your palette; `--lf-muted` and `--lf-rule` derive
  automatically, and `--lf-serif`, `--lf-sans`, `--lf-mono`, and `$public-styling` cover
  the rest. Declare `color-scheme: light dark` with `light-dark(<light>, <dark>)`
  colors, or pin one scheme explicitly, so pages do not flash white in dark browsers.
- **Themed pages**: Native buttons, text fields, selects, and labeled radios and
  checkboxes already match Leaf's controls, with an accent outline on submit buttons.
  Leave their look alone unless redesigning, and scope custom styles with a class
  (`.card .action`) or widget id (`#triage button`). Bare `button`, `details`, and `pre`
  rules stay out of Leaf widgets, while bare `a`, `label`, `code`, heavier selectors like
  `.card button` or `button:hover`, and `!important` reach inside them.
- **Layout**: Put `layout-column` on `<main>` for a reading column and
  `data-width="available"` on blocks that need the window. Use `layout-workspace` for
  independently scrolling regions (`page-layout.md`), or write your own layout. Leaf's
  panel floats over the bottom of the window and reserves no space.

## Markup

- Put filenames, paths, symbols, commands, and flags in `<code>` so they wrap cleanly.
- Put source code or runnable commands in `<pre><code class="language-…">` to get a Copy
  button; put logs and command output in a plain `<pre>`.
- Put math formulas in `<code class="language-math">`, inside `<pre id="…">` for a display
  formula, numbered by a `\tag{n}` you write.
- Put a `data` or `markdown` widget body in `<script type="text/plain">` unescaped, or in
  `<pre>` with `&`, `<`, and `>` escaped. Use `<pre>` inside thread replies or when the
  text contains `</script>`.
- Put whatever the user will print, send or hand over on the page itself, even when they
  ask for a file or ask in a thread. Keep one copy of its words, where they are used from:
  - **In a file**, where the user can edit that file themselves, such as a Word document,
    where the words are posted, committed or published, such as a reply to post, a pull
    request's text, a commit message or a page of docs, or where they are in a format
    other than Markdown, whoever sends them, such as LaTeX, wiki markup for Jira or a
    config block, which go under the page's `files/` if no file holds them yet. Write the
    file first, and have the page show it (`authoring-files.md`): a text file live, in a
    text document under its folded editor, where the user reads, changes and copies it.
  - **In an editable draft**, for other words the user copies out of the page, such as an
    email.
  - **In the page's HTML**, for a laid-out piece, as it will print, rather than in a
    picture, so that they can comment on its words. Make a PDF or picture of it from that
    copy, and again after each change.
- Wrap wide drawings, pictures, videos, or timelines in `.lf-scroll`. On unthemed pages,
  wrap wide `<table>`s too; themed tables scroll automatically.

## Stable anchors

Readers can select any words, but can point at a whole element only when it has an `id`.
Give a stable `id` to every section, figure, Leaf element, and per-item entry (`<tr>`,
`<li>`, or headed `<article>`) that the reader might respond to individually; a dense
lookup table needs only one `id` on the table. Keep `id`s stable across revisions so
comments, reading position, and comparisons follow the work.

## Code reviews on a page

Explain a change when the person asks how it works, as in “walk me through this pull
request”, even one that is waiting to be merged. Review it when they ask for a judgment,
such as what is wrong with it or whether to merge it. When they ask for both, explain what
you read in the code while the reviewer checks it, and keep the verdict for the review.
For a walk-through, hand over the explanation once you can trace its example through the
code, before you run the change yourself. Give any remaining checks to a worker (`SKILL.md`,
"Stay responsive") and update the page with what they find.

Review a change yourself only when you cannot start a subagent or every check runs at once
from existing setup. Otherwise delegate fault-finding to a fresh background subagent
without this session's history in the same turn, deciding from reading the change without
running tests first so neither review nor page stalls.

Give the subagent only the user's request in their own words and where the change is,
leaving out anything about showing it on a Leaf page. Have it message you each fault as
soon as it has shown it, with what shows it, before looking for the next, and send its
full review at the end. Meanwhile put the change on the page: what its author says it
does, presented as their claim, and the diff with the parts that matter first. You have
tested none of it, so state that there is no verdict yet, and where only a review was
asked for, add nothing of your own about how it works. Reserve places for the verdict and
findings from the start so they fill in without moving the reader. Check, serve, hand over
the URL in one short line, and open a review task. Add each fault as it arrives in your
own voice without widening the subagent's claims or redoing the review. Once the whole
review is in, add the verdict, minor faults in a collapsed list, what went unchecked, and
any user decisions. Route follow-up questions to the same subagent.
