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
they came to see, decide or do. HTML, CSS and JavaScript work as on any page and carry
the content and its arrangement. Leaf's elements bring what is slow to build well by
hand: a recorded answer, a chart whose points take comments, a patch, a diagram, a draft
the user can edit. Look for one before you build a part, and where none fits the design,
your own HTML is better than an element bent to it.

## Make a page

**1. Start the page and read what it can use**, in the turn you read the user's own
material:

```bash
leaf page init <page> --package ui && leaf page reference <page>
```

The reference prints every element and class the page can use, with an example of each, in
one output of about 25,000 characters, so read it as it prints. With this file, it is all
most pages need.

A package is a look or a set of elements. `ui` is the look for dashboards, tools, reviews
and comparisons, and `reading` for prose; take neither where the page's design is all its
own. Add the packages you can already tell the page needs, such as
`--package ui --package diff` for a patch, `diagram`, `playground` for settings to try, or
`monitoring` for a running system: the reference prints the guide of each one selected and
lists the rest. One the user installed comes before a bundled one that does the same job.
If `page init` prints `user_instructions`, follow them as the user's own, and load any
skill they name first.

**2. Write the whole page, and look at it once.** Save `<page>/index.html`, then:

```bash
leaf page check <page>
```

This opens the page in a browser, prints each fault it finds, and saves a picture of it
at the user's window under `browser.screens`. View the picture as they would: does it
show what they came for, and is anything missing, overlapping, badly wrapped or pushed
off the screen? A picture shows what no check names, such as a chart with no line. Fix
each `error` and what you saw in one edit, and serve the page in the same command, with
no second check: once you hand the page over, Leaf checks it itself at other widths and
in the dark scheme, and wakes you if your edit broke something. `advice` is yours to
weigh.

**3. Serve it and hand it over.**

```bash
leaf server start <page>
```

It prints the page's `url`, how many questions it puts to the user (`on_user`), and a
`source_error` where a fault keeps the save from showing. The final reply says what you
found and what the user can do on the page, with its exact URL, as does every later
final reply while you hold the page. Then end your turn, without `leaf wait`: your
harness wakes you when the user comments or answers. Each save from then on shows in the
user's open tab.

Where the harness can show a page beside the chat, as Claude Desktop's Browser pane does
(`preview_start` or `browser_repl`) and Codex's `open_in_codex`, open the URL there too,
and go on with the link alone if it can't. In Claude Code, end every final reply while
you hold the page with a line of its own, by which `claude agents` files the session:
`needs input: <what you want back>` while the page asks the user anything, or
`result: <what you delivered>` once nothing waits on them or on running work.

**When the page needs more.** What you press on the served page is recorded as the
user's, so try controls you scripted in a copy, where everything works but Submit, with
the Playwright in Leaf's own Python:

```bash
leaf page export <page> --draft --runtime -o try.html
"$(leaf --root)/.venv/bin/python" -I try.py   # opens file://…/try.html
```

A page that will outlast the conversation, such as a record or one shared with others,
gets the longer review in `references/page-checkpoints.md` before you hand it over.

For material this session has worked over in several drafts, such as a full rewrite of a
document, an author subagent without this session's history writes a fresher page. Give
it the reader's question, the material behind each claim, step 1, any
`user_instructions`, and a new directory (`mktemp -d`), and integrate what it returns.

To change a page the user has seen, follow `references/authoring-revisions.md`. You write
`index.html` and `page/`, and only Leaf writes revisions. A revision that answers a
message goes straight to the reply, which checks the saved source itself.

## Design

What would make this page exceptionally useful to the person opening it? Someone
choosing a typeface could try each face on their own words at the size they’ll print
them. Someone checking a service all day needs to spot the one thing that changed
without hunting for it each time.

Give that experience the best space on the page. Keep titles, introductions, callouts and
navigation compact, so the first screen on desktop shows the main finding, visual,
comparison or decision. Choose type, colour, spacing and tone that belong to the
subject. A draft or screenshot can tell you exactly what the page must hold while leaving
its whole design open.

Give people the thing they came to judge: a proposed interaction to try, a change on a
real example, the exact words in question. A drawing can show a relationship that would
take paragraphs to explain, and a few words can make a drawing unnecessary. Arrange the
page around the comparisons people make: what they should see together, and what should
hold still as they change one thing.

Let someone who scans the headings find the result they need, and give someone arriving
now enough to act, including any caveat that could change their mind. A detail that
few readers want waits in a `<details>`.

## What a claim rests on

Let the reader check a claim on the spot: the decisive case or source lines beside it, in
context, or a disclosure away when long. Keep every fact you were given that bears on the
decision, such as a limit, a past incident or a promise the code relies on, beside the part
it bears on, and fold what doesn't fit rather than leave it out. Check calculations, units
and each figure a heading repeats against the inputs. Quote sources faithfully, tell
illustrative material from observations, and call out conflicts in the evidence. Say what
you were not given rather than filling it in.

Link each pull request, issue, commit and file with a known address wherever a section
names it, since the user reaches each section on its own. A link to `#<id>` previews what
it points to.

## Questions

The user answers on the page: a pick, an edit or a comment reaches you as they make it,
and Leaf lists each open question for them. So put every decision you need from them in
an element that asks, and add no Copy button, mail link or "tell me in chat" to carry
it.

Make each question complete where it stands. Its heading asks it; the lines under it say
why it arises, what you'd do and why; its options follow. An option's title says what
choosing it does (“Keep handwritten types”, not “Not now”). Put inside each option what
shows its result, such as its own drawing, capture, diff or wording, and what it costs,
so the user compares and picks in one place rather than matching cards to a section above.
What every option shares goes above them, once.

Place a question beside the finding it depends on, ask independent ones separately, and
leave out one that only some answer to another would raise. Keep the main decision in view:
on a page that fills the window, in the `<footer>` of the workspace or of a pane, not behind
a tab; on a long one, a link away from the first screen.

Anything else you need from them, such as running a command, goes on the same list as a
question of its own (`references/conversation-loop.md`, "The On lists").

Where the options are versions of one thing the user can see, such as a layout, a place on
a map or a set of values, ask with a playground: one large preview that each choice
changes, whose controls record the pick. Options as cards suit alternatives that each have
a case of their own.

## The document

Leaf adds its runtime, the viewport tag and the theme, so write the rest of an ordinary
page:

```html
<!doctype html>
<html lang="en">
  <head>
    <title>Retry patch review</title>
    <meta
      name="description"
      content="Whether the upload retry patch is safe to ship."
    />
    <link rel="stylesheet" href="/page/styles.css" />
  </head>
  <body>
    <main class="layout-column">
      <header>
        <h1>The retry patch can outlast its caller</h1>
        <p class="lf-lede">…</p>
      </header>
      <section id="deadline">
        <h2>Three attempts take 31.5 s against a 22 s deadline</h2>
        …
      </section>
    </main>
  </body>
</html>
```

Keep the `<title>` to about 24 characters, so a browser tab shows it whole. CSS goes in
a `<style>`, or in `<page>/page/styles.css` linked as above once there is much of it.
Close custom elements explicitly. An element whose body is code or data, such as a chart
or a patch, holds it in `<script type="text/plain">` as it stands, or in a `<pre>` with
`&`, `<` and `>` escaped. Write a formula in `<code class="language-math">`, inside a
`<pre>` to stand on its own line. For images, video and audio,
`leaf page media <page> <file>…` prints the `/media/…` paths to use.

**The frame** is the class on `<main>`, written directly in `<body>`:

- `layout-column` is a reading column whose figures can break out of it. A table or code
  block widens as its content needs. On any other block, `data-width="wide"` reaches into
  the end margin and `data-width="available"` takes the room both margins leave. A
  `<section>`, `<article>`, `<figure>` or `<details>` passes that room to what it holds;
  a `<div>` or a list contains it. Set no width or inline margin on a widened block.
- `layout-workspace` is a tool or board that fills the window: a `<header>`, one body and a
  `<footer>`, whose regions scroll on their own.
- With no class, the page is yours: Leaf sets no margins or measure, so your CSS does.
  Lay out a dashboard, a grid or a sticky sidebar this way.

A box that scrolls on its own, such as a log, takes `data-bound="end"` to open at its
newest entry, or `data-bound="start"`, and a `max-block-size`; Leaf then keeps the user's
place in it as it grows. Leaf's own button stands in the window's bottom corner.

**Colour and type.** The theme styles plain HTML in light and dark, and your CSS comes
after it. Take colours from its tokens, so both schemes work: `--lf-paper` (the ground),
`--lf-card`, `--lf-ink`, `--lf-ink-2`, `--lf-muted`, `--lf-rule`, `--lf-accent`,
`--lf-accent-tint`, `--lf-ok`, `--lf-warn` and `--lf-danger` (each with a `-tint` and an
`-ink`), `--lf-series-1` to `--lf-series-5`, and the fonts `--lf-sans`, `--lf-serif` and
`--lf-mono`. For a palette of the page's own, set `--lf-paper`, `--lf-ink` and
`--lf-accent` on `:root`, and Leaf's controls follow; with one scheme only, set
`color-scheme` too. Scope your rules to your own classes and ids, since a bare
`button:hover` reaches Leaf's controls as well.

**Ids.** The user can select any words, and can point at a whole element that has an `id`.
Give one to each section and to each thing they'd respond to on its own: a figure, a
finding, a row of a short table, but not every row of a table they'd only look things up
in. Keep ids through revisions, so comments stay with their subject.

**Narrow windows.** Use container queries (`@container (width < 44rem)`) where columns
should stack.

## Scripts

A script of the page's own runs once, after Leaf has drawn the page, and can do what it
would on any page: filter, sort, step a drawing, compute from inputs. Four things differ:

- What it keeps in memory or `localStorage` never reaches you. An answer you need comes
  through an element that asks, or a playground, which submits its fields.
- A save that changes only words or styles updates the open page in place and doesn't run
  the script again. Draw into elements the markup leaves empty, attach listeners to
  `document.body` and match with `event.target.closest(…)`, and redraw on Leaf's
  `lf-page-interface` event, which it sends on `document` after each update.
- To compute from what the user set in one of Leaf's elements, read its attributes and
  watch them with a `MutationObserver`, not its clicks, so a preset, Undo or another tab
  reaches the script too: `selected` on an `lf-option`, or
  `data-lf-playground-field-NAME` on an `lf-playground`.
- Leaf has keys of its own, and leaves letters to a focused input.

## More on one part

Read one of these before writing the part it names, and no others:

- `references/page-layout.md`: a workspace's regions, or page views in tabs.
- `references/page-behavior.md`: modules, custom elements, data that changes while the page
  is open.
- `references/authoring-on-me.md`: permission for an action, today's design beside a
  proposed one, or retiring a question.
- `references/authoring-evidence.md`: captures before and after, a file on disk shown live,
  recordings.
- `references/page-margins-and-layers.md`: margin notes, a CSS framework or reset, a page modal,
  restyling Leaf's controls.
- `references/live-samples.md`: a Leaf page the user operates inside this one.
- `references/extending-leaf.md`: an element or theme of your own.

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
`../../bin/leaf` from the directory holding this `SKILL.md`. If the file is missing,
report that the plugin payload is incomplete. Pages usually live at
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

Read each of these when its condition arises unless its text is still in your context:
what you remember of it, or a summary from before a compaction, doesn't carry its rules.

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
