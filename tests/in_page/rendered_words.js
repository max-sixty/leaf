/* Compiled from rendered_words.ts by build/typescript.mjs; edit that file. */ /* The words a page shows: where they are painted, whether code is dark enough to read,
   and whether any stand where no selection can start. */
import { at } from "/probes/locate.js";
import { openRoots } from "/probes/open-roots.js";
import { wordRuns } from "/probes/words.js";
import { TEXT_BOX } from "/runtime/check-api.js";
import { canvas2D } from "/runtime/lib/canvas.js";
import { holdingElement, upFrom } from "/runtime/lib/shadow-tree.js";

// Where the words under the element `selector` names are painted, one box per run:
// the reading `coveredWords` compares, for a suite test asking what a box hides. It
// sees what the user is shown, so a word said only to a screen reader (`.lf-quiet`),
// whose text still lays out a line box past the pixel clipping it, hides nothing.
export function paintedWords(selector        ) {
  const { runs, painted } = wordRuns(document.querySelector(selector));
  return runs.flatMap((run) => {
    const box = painted(run);
    return box && box.width > 1 && box.height > 1
      ? [
          {
            left: box.left,
            top: box.top,
            right: box.right,
            bottom: box.bottom,
            text: run.text,
          },
        ]
      : [];
  });
}

// Inspect the theme's actual token paint, including declared widget shadow roots.
// Shiki supplies styles; page CSS resolves their variables. A theme may intentionally
// give a token the surrounding ink, so the suite checks legibility rather than requiring
// every syntax category to look different. Group identical styles by painted surface.
//
// What a colour is comes back from the browser painting it, not from a parse of how it
// wrote it down — getComputedStyle serializes a hex as rgb() in 0–255 and a color-mix as
// color(srgb …) in 0–1, and a probe reading one as the other reports a ratio against a
// colour nothing on the page is. Painting the backgrounds in order composites the
// translucent ones the way the page does, over the white the browser paints under
// everything, so a tint over a tint is the colour the user actually has behind the
// glyphs. A marked passage is not among them: the highlight registry styles glyphs and
// not boxes, so a mark is no element's background, and it is the user's own paint over a
// page that had to be legible before they put it there.
//
// 4.5:1 is WCAG AA for body text, and body text is the threshold that applies — code is
// 13px. Axe runs over this corpus too and passes it, which is not the same guarantee:
// asked for colour-contrast alone on an example with a beige comment, it passed the
// page without checking one of its spans.
//
// Which shadow roots it crosses into is openRoots' answer (that module says why it
// crosses at all), which is the choice everything else here makes — colour is
// asked of what the browser painted, so where it painted is too, and a root a widget
// attached without declaring one still holds code the user has to read.
export function unreadSyntax() {
  const cx = canvas2D(document.createElement("canvas"), { willReadFrequently: true });
  const paint = (...layers          )                           => {
    cx.clearRect(0, 0, 1, 1);
    for (const c of ["white", ...layers]) {
      cx.fillStyle = c;
      cx.fillRect(0, 0, 1, 1);
    }
    const data = cx.getImageData(0, 0, 1, 1).data;
    const pixel = new DataView(data.buffer, data.byteOffset, data.byteLength);
    return [pixel.getUint8(0), pixel.getUint8(1), pixel.getUint8(2)];
  };
  const chan = (v        ) =>
    (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const lum = ([r, g, b]                          ) =>
    0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
  const ratio = (a                          , b                          ) => {
    const left = lum(a),
      right = lum(b);
    return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
  };
  const under = (el         ) => {
    const layers = [];
    let a                 = el;
    for (; a; a = upFrom(a)) layers.unshift(getComputedStyle(a).backgroundColor);
    return layers;
  };
  const seen = new Set        ();
  const found = new Map                                          ();
  const check = (el         , style        , colour        ) => {
    if (found.has(style)) return;
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      return;
    const layers = under(el);
    const on = paint(...layers);
    const ink = paint(...layers, colour);
    const surface = `${style} ink ${ink} on ${on}`;
    if (seen.has(surface)) return;
    seen.add(surface);
    const read = ratio(ink, on);
    if (read < 4.5) found.set(style, { style, ratio: Math.round(read * 10) / 10 });
  };
  for (const span of openRoots(document).flatMap((r) => {
    const tokens                          = r.querySelectorAll("[data-lf-syn]");
    return [...tokens];
  })) {
    const style = span.style.cssText;
    if (found.has(style) || !span.textContent.trim()) continue;
    check(span, style, getComputedStyle(span).color);
  }
  const rangeText = (range               ) => {
    const { startContainer, startOffset, endContainer, endOffset } = range;
    if (startContainer === endContainer && startContainer instanceof Text)
      return startContainer.data.slice(startOffset, endOffset);
    const live = document.createRange();
    live.setStart(startContainer, startOffset);
    live.setEnd(endContainer, endOffset);
    return live.toString();
  };
  for (const [name, highlight] of CSS.highlights) {
    const match = name.match(/^lf-(?:token|syntax)-([\w-]+)$/);
    if (!match) continue;
    const style = `color: var(--lf-${match[1]});`;
    if (found.has(style)) continue;
    const checked = new Set();
    for (const range of highlight) {
      if (found.has(style)) break;
      const el = holdingElement(range.startContainer);
      if (!el || !el.isConnected || checked.has(el)) continue;
      if (!rangeText(range).trim()) continue;
      checked.add(el);
      check(el, style, getComputedStyle(el, `::highlight(${name})`).color);
    }
  }
  return [...found.values()];
}

// A declared label inside a form control is out of reach whatever it is marked: WebKit
// starts no pointer selection inside one, whatever its `user-select`, which is why
// `selectableAttributes` marks a press as a span wearing its role (lib/controls.js). A
// widget module reaching for <button> anyway puts its label where no selection can go.
// The suite asks it of Leaf's own widgets over the shipped pages; an authored page has
// never been found doing it.
export function wordsInFormControls() {
  const form = `button, ${TEXT_BOX}, input, select`;
  return [...document.querySelectorAll("[data-lf-said]")]
    .filter((el) => el.closest(form))
    .flatMap((el) => {
      let widget                 = el;
      while (widget && !widget.tagName.startsWith("LF-")) widget = widget.parentElement;
      return widget
        ? [{ at: at(widget), words: el.textContent.trim().slice(0, 40) }]
        : [];
    });
}
