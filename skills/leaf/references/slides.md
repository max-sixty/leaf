# Slides

For a talk: slides the user edits with you, rehearses in full screen and prints as a
handout. Copy the script and the stylesheet, which keep the user's slide through a
revision, open the right one for a thread or a link, leave typed words alone, and print
one slide to a page. Don't write your own, and leave these as they are:

```bash
mkdir -p <page>/page && cp "$(leaf --root)"/skills/leaf/references/slides.{js,css} <page>/page/
```

Link them as `/page/slides.css` and `<script type="module" src="/page/slides.js">`, and
put this in a `<main>` with no Layout class, with your slides:

```html
<div id="talk" tabindex="-1">
  <div class="talk-bar">
    <button type="button" data-talk="back">Back</button>
    <button type="button" data-talk="next">Next</button>
    <span id="talk-count" role="status"></span>
    <button type="button" data-talk="present">Present</button>
  </div>
  <section id="slide-why">
    <h2>Parcels wait longest on Mondays</h2>
    <p>Half of the week's late parcels arrive before noon on Monday.</p>
    <aside>Ask who has waited in on a Monday.</aside>
  </section>
  <section id="slide-ask" inert>…</section>
</div>
```

- **Each slide** is a `<section>` with an `id`, which you keep when you move or reword
  it. Every one but the first is `inert`, which the script turns into the slide shown. Its design is yours: style
  sections in CSS of your own as boxes of 1280 by 720 pixels, with body text of 28px or
  more.
- **Everything has to fit its box**, since full screen and paper cut off the rest. So
  after writing or changing a slide, look at it with a `leaf page try` script that opens
  it by its link: `await page.evaluate(() => { location.hash = "slide-why"; })`.
- **On a phone**, in a window narrower than 40rem, a slide is an ordinary block as wide as
  the window and as tall as its content. Give it smaller type and one column there, in
  `@container (width < 40rem)`.
- **Speaker's notes** go in an `<aside>` directly in the section. They show under the
  slide on the page, and neither in full screen nor on paper.
- **Handout**: the user prints the page. For a PDF, print it yourself in a `leaf page try`
  script, which takes seconds and always has the page's latest words:
  `await page.pdf({ path: "talk.pdf", preferCSSPageSize: true, printBackground: true })`.
