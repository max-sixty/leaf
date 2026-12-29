You previously wrote the first draft of an audit decision page covering two shared
stylesheet defects. The user commented on the draft:

- On Decision 1 (3-column comparison cards): "what would it look like with our
  recommended option??"
- On Decision 2 (CSS Grid radio cards): "I don't understand, it's not presented
  visually enough — show what the fix looks like and the checkbox tradeoff"

You rendered the missing captures and saved all captures under `captures/` (device
scale 1):

- `captures/cards-1280-today.png` (1280×720): current stylesheet at CI width — fits
  inside 720 px, which is why CI passed.
- `captures/cards-1920-today.png` (1920×720): current stylesheet on a wide monitor —
  previews grow past 720 px and clip the rollback box, captions, and Apply footer.
- `captures/cards-1920-cap-only.png` (1920×720): adding only
  `max-block-size: 50dvh; width: auto;` while keeping the row full-width — fits
  inside 720 px, but leaves large empty white sidebars flanking each portrait preview.
- `captures/cards-1920-cap-wide.png` (1920×720): adding
  `max-block-size: 50dvh; width: auto;` and bounding the 3-column row to
  `max-inline-size: 1120px` (recommended) — all three cards, captions, and the Apply
  footer fit tightly inside 720 px.
- `captures/grid-current.png` (960×476): current theme on the 4-column GPU selector
  and 2-column priority selector — every radio card shrinks to its text width.
- `captures/grid-proposed.png` (960×476): exact same screen after moving
  `justify-self: start` off themed page labels onto internal `.app-choice` only —
  every card fills its grid column.
- `captures/grid-checkbox-tradeoff.png` (960×220): the one concrete tradeoff — a
  bare unstyled `<label><input type="checkbox">` placed directly as a CSS Grid item
  stretches its clickable hit area across its column instead of hugging its text.

Here is the existing draft HTML that you are revising (its image paths name the
capture files under `captures/`; register all media you use with `leaf page media`
and replace the paths with the `/media/…` URLs it prints). Revise the page to answer
both comments cleanly and save it.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Shared stylesheet audit: two layout fixes</title>
    <meta
      name="description"
      content="Two shared stylesheet layout defects awaiting decisions."
    />
    <style>
      .shot-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: var(--lf-sp-3);
        margin-block: var(--lf-sp-3);
      }
      @container (width < 42rem) {
        .shot-grid {
          grid-template-columns: 1fr;
        }
      }
      .shot-grid figure {
        margin: 0;
      }
      .shot-grid figcaption {
        font: var(--lf-font-small);
        color: var(--lf-muted);
        margin: 0 0 6px;
      }
      .shot-grid img,
      .single-shot img {
        display: block;
        inline-size: 100%;
        block-size: auto;
        border: 1px solid var(--lf-border);
        border-radius: var(--lf-r);
      }
    </style>
  </head>
  <body>
    <main class="layout-column">
      <h1>Shared stylesheet audit: two layout fixes</h1>

      <lf-group id="dec-cards-height">
        <h2>Cap portrait preview height in 3-column comparison cards?</h2>
        <p>
          Cropped portrait previews (920×1018) fit at <code>1280×720</code> CI width,
          then stretch 50% larger at <code>1920×720</code> and clip the rollback box,
          captions, and Apply footer below the fold. We recommend adding
          <code>max-block-size: 50dvh; width: auto;</code> and bounding 3-column rows to
          <code>max-inline-size: 1120px</code> in <code>cards.css</code> (+4 lines;
          tradeoff: intentionally tall posters/charts inside a 3-column card are capped
          to <code>50dvh</code> unless overridden in page CSS).
        </p>
        <div id="grid-cards-clip" class="shot-grid" data-width="available">
          <figure id="fig-cards-1280">
            <figcaption>1280×720 (what CI shows — fits)</figcaption>
            <img
              id="img-cards-1280"
              src="captures/cards-1280-today.png"
              alt="Three rollout cards fitting inside 1280x720."
            />
          </figure>
          <figure id="fig-cards-1920">
            <figcaption>1920×720 today — stretched wide, clipped below fold</figcaption>
            <img
              id="img-cards-1920"
              src="captures/cards-1920-today.png"
              alt="Three rollout cards stretched at 1920x720 and clipped below 720px."
            />
          </figure>
        </div>
        <lf-options id="opt-cards-height" across data-width="wide">
          <lf-option
            id="opt-cards-css"
            label="Cap preview height (50dvh) and bound 3-column row width in shared CSS"
          >
            <small class="lf-tag ok">+4 CSS lines</small>
            <strong class="lf-recommended"
              >Cap preview height and bound row width in shared CSS</strong
            >
            Fixes wide-monitor clipping automatically on every page; intentionally tall
            visuals in 3-column cards cap at <code>50dvh</code> unless overridden.
          </lf-option>
          <lf-option
            id="opt-cards-docs"
            label="Document height cap and row bound for authors only"
          >
            <small class="lf-tag">docs only</small>
            <strong>Document height cap and row bound for authors only</strong>
            Leaves shared CSS untouched, but authors who omit it keep passing 1280×720
            CI and clipping at 1920×720.
          </lf-option>
          <lf-option id="opt-cards-keep" label="Keep current uncapped CSS and guidance">
            <small class="lf-tag">status quo</small>
            <strong>Keep current uncapped CSS and guidance</strong>
            Accept 1920×720 clipping unless authors manually cap height.
          </lf-option>
        </lf-options>
      </lf-group>

      <lf-group id="dec-grid-justify">
        <h2>
          Move <code>justify-self: start</code> off themed page radio/checkbox labels?
        </h2>
        <p>
          Our shared theme sets <code>justify-self: start</code> on every
          <code>label:has(input[type="radio"|"checkbox"])</code>, shrinking author radio
          cards inside CSS Grids to their text width. Moving it onto internal
          <code>.app-choice</code> checkboxes restores standard CSS Grid stretching; the
          only tradeoff is a bare unstyled checkbox placed directly as a grid item
          stretching its clickable hit area to its track width.
        </p>
        <figure id="fig-grid-current" class="single-shot" data-width="wide">
          <img
            id="img-grid-current"
            src="captures/grid-current.png"
            alt="GPU and priority radio cards shrink-wrapped inside CSS Grid tracks."
          />
          <figcaption>
            Current theme: radio cards shrink to text width inside their grid columns.
          </figcaption>
        </figure>
        <lf-options id="opt-grid-justify" across data-width="wide">
          <lf-option
            id="opt-grid-fix"
            label="Move justify-self: start off themed page labels onto .app-choice only"
          >
            <small class="lf-tag ok">standard grid stretch</small>
            <strong class="lf-recommended"
              >Move <code>justify-self: start</code> onto
              <code>.app-choice</code> only</strong
            >
            Author radio/checkbox cards fill their grid columns; bare grid checkboxes
            stretch their hit area across the column unless wrapped.
          </lf-option>
          <lf-option
            id="opt-grid-keep"
            label="Keep justify-self: start on themed page labels"
          >
            <small class="lf-tag">status quo</small>
            <strong>Keep <code>justify-self: start</code> on themed page labels</strong>
            Bare grid checkboxes stay tight, but every grid of custom radio cards stays
            shrink-wrapped.
          </lf-option>
        </lf-options>
      </lf-group>
    </main>
  </body>
</html>
```
