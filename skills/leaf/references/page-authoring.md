# Page authoring

What a page needs, whatever it is for. `leaf page reference <page>` has the elements it
can use, each with an example. "More on one part", at the end, says which file holds
what only some pages need.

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
context, or a disclosure away when long. Quote sources faithfully, tell illustrative
material from observations, check calculations and units against the inputs, and call out
conflicts in the evidence. Say what you were not given rather than filling it in.

Link each pull request, issue, commit and file with a known address wherever a section
names it, since the user reaches each section on its own. A link to `#<id>` previews what
it points to.

## Questions

The user answers on the page: a pick, an edit or a comment reaches you as they make it, and
Leaf lists each open question for them. So put every decision you need from them in an
element that asks, and add no Copy button, mail link or "tell me in chat" to carry it.

Make each question complete where it stands. Its heading asks it; the lines under it say
why it arises and what you'd do and why; its options follow. An option's title says what
choosing it does (“Keep handwritten types”, not “Not now”), and the option shows its result
rather than describing it wherever a picture, a diff or the wording itself can. Say what
each costs, your recommendation included. Place a question beside the finding it depends
on, ask independent ones separately, and keep the main decision on the first screen or
one link from it.

Anything else you need from them, such as running a command, goes on the same list as a
question of its own (`conversation-loop.md`, "The On lists").

Where the user would choose by trying, let the control that tries an option also record
the pick, which is what a playground does.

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

Keep the `<title>` to about 24 characters, so a browser tab shows it whole. CSS goes in a
`<style>`, or in `<page>/page/styles.css` linked as above once there is much of it. Close
custom elements explicitly. An element whose body is code or data, such as a chart or a
patch, holds it in `<script type="text/plain">` as it stands, or in a `<pre>` with `&`,
`<` and `>` escaped. Add images, video and audio with `leaf page media <page> <file>…`,
which prints the `/media/…` paths to use.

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

Leaf's own button stands in the window's bottom corner.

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
finding, a table's row. Keep ids through revisions, so comments stay with their subject.

**Narrow windows.** Use container queries (`@container (width < 44rem)`) where columns
should stack.

## Scripts

A script of the page's own runs once, after Leaf has drawn the page, and can do what it
would on any page: filter, sort, step a drawing, compute from inputs. Three things differ:

- What it keeps in memory or `localStorage` never reaches you. An answer you need comes
  through an element that asks, or a playground, which submits its fields.
- A save that changes only words or styles updates the open page in place and doesn't run
  the script again. Draw into elements the markup leaves empty, attach listeners to
  `document.body` and match with `event.target.closest(…)`, and redraw on Leaf's
  `lf-page-interface` event, which it sends on `document` after each update.
- Leaf has keys of its own, and leaves letters to a focused input.

## More on one part

Read one of these before writing the part it names, and no others:

- `page-layout.md`: a workspace's regions, page views in tabs, a box that scrolls on its own.
- `page-behavior.md`: modules, custom elements, following a widget's state, live data.
- `authoring-on-me.md`: a decision with several drawn or captured options, permission for
  an action, retiring a question.
- `authoring-evidence.md`: captures before and after, a file on disk shown live,
  recordings.
- `page-margins-and-layers.md`: margin notes, a CSS framework or reset, a page modal,
  restyling Leaf's controls.
- `live-samples.md`: a Leaf page the user operates inside this one.
- `extending-leaf.md`: an element or theme of your own.
