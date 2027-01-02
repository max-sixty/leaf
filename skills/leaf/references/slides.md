# Slides

For a talk: slides the user edits with you, rehearses in full screen and prints as a
handout. Copy the script and the stylesheet into the page, which then owns them. They
keep the user's slide through a revision, open the right one for a thread or a link,
leave typed words alone, show the notes and a clock in full screen, and print one slide
to a page:

```bash
mkdir -p <page>/page && cp "$(leaf --root)"/skills/leaf/references/slides.{js,css} <page>/page/
```

Link them as `/page/slides.css` and `<script type="module" src="/page/slides.js">`, and
put this in a `<main>` with no Layout class, with your slides and nothing else in the
`<main>`:

```html
<div id="talk" tabindex="-1">
  <div class="talk-bar">
    <button type="button" data-talk="back">Back</button>
    <button type="button" data-talk="next">Next</button>
    <span id="talk-count" role="status"></span>
    <span id="talk-clock"></span>
    <button type="button" data-talk="notes">Notes (N)</button>
    <button type="button" data-talk="present">Present</button>
  </div>
  <section id="slide-why" data-minutes="1.5">
    <h2>Parcels wait longest on Mondays</h2>
    <p>Half of the week's late parcels arrive before noon on Monday.</p>
    <aside id="notes-why">Ask who has waited in on a Monday.</aside>
  </section>
  <section id="slide-ask" data-minutes="2" inert>…</section>
</div>
```

- **Each slide** is a `<section>` with an `id`, which you keep when you move or reword
  it. Every one but the first is `inert`, which the script turns into the slide shown.
  Its design is yours: style sections in CSS of your own as boxes of 1280 by 720 pixels,
  with body text of 28px or more.
- **Everything has to fit its box**, since full screen and paper cut off the rest. After
  writing or changing a slide or its CSS, run `leaf page check`, which fails on a slide
  whose content is taller than its box.
- **Speaker's notes** go in an `<aside>` with an `id`, directly in the section, and the minutes planned
  for the slide in `data-minutes`. Present shows the notes beside the slide, and the time
  spent against the plan. N or the Notes button hides both, for showing the slides to
  others, and they stay hidden the next time the user presses Present, until a reload.
  Paper leaves the notes out.
- **On a phone**, in a window narrower than 40rem, a slide is an ordinary block as wide as
  the window and as tall as its content. Give it smaller type and one column there, in
  `@container (width < 40rem)`.
- **Handout**: the user prints the page. For a PDF, print it yourself in a `leaf page try`
  script, which takes seconds and always has the page's latest words:
  `await page.pdf({ path: "talk.pdf", preferCSSPageSize: true, printBackground: true })`.
