/* Browser focus evidence, which the ring reader
   (`tests/e2e/harness/ring-reader.ts`) and the ring tests read. The exports share one
   reading of focus, resolved ink, and ring paint. */
// `ringsDrawn` measures with shownBand, rather than another reading of what a box clips
// to. Its own comment carries why: page check --render imports it so the band a
// handover is refused against and the band the page paints to are one reading, and a
// copy can go wrong in both of the ways that comment names — asking only about
// overflow, so paint containment and content-visibility clip a ring away with nothing
// said, and measuring the padding box with the scrollbar's gutter still in it. These
// are the page's own check API, as its runtime has it.
import { fitsWhole, ringBox, shownBand } from "/runtime/check-api.js";
import { isHTML, renderedParent, renderedUnder } from "/runtime/lib/shadow-tree.js";
import { named } from "./control_name.js";

type Edges = { top: number; left: number; bottom: number; right: number };
type Pseudo = "after" | null;
type Carrier = "outline" | "box-shadow" | "stroke";
type Point = [number, number];
type Rgb = readonly [number, number, number];
type CoverPoint = { index: number; point: Point; side: string; width: number };

// The share of a run's samples the ring's colour must cover. A run hit testing found
// clear but painted over, or never painted, reads near nought.
const RUN_DRAWN = 0.9;
// The fewest unpainted samples, 4px apart, that count: a neighbour's edge blending into
// a short run's end sample is one.
const RUN_MISSED = 3;
// How far across its edge a whole run's band may stand from its rectangle. A sticky box of a
// fractional height is painted from a whole pixel, so what stands in it is drawn up to a
// pixel off. A cover over one pixel row of a band goes unreported.
const RUN_SNAP = [0, -1, 1] as const;
// How far a sample's channels may stray from the ring's, summed: a band on a fractional
// edge blends a little of the ground into its middle pixel, and ground or text that
// covers it differs by far more.
const RUN_INK = 90;

/** Decode a base64 PNG screenshot via `createImageBitmap` + `OffscreenCanvas` and read
 *  RGB triples at `coords` (optionally scaled from CSS pixels against `cssWidth`). */
export async function samplePng(
  base64: string,
  coords: readonly (readonly [number, number])[],
  cssWidth: number | null = null,
): Promise<{
  readonly width: number;
  readonly height: number;
  readonly pixels: Rgb[];
}> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  const { width, height } = bitmap;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("missing 2d canvas context");
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { data } = ctx.getImageData(0, 0, width, height);
  const scale = cssWidth ? width / cssWidth : 1;
  const pixels: Rgb[] = coords.map(([x, y]) => {
    const cx = Math.min(Math.max(Math.trunc(x * scale), 0), width - 1);
    const cy = Math.min(Math.max(Math.trunc(y * scale), 0), height - 1);
    const idx = (cy * width + cx) * 4;
    return [data[idx] ?? 0, data[idx + 1] ?? 0, data[idx + 2] ?? 0];
  });
  return { width, height, pixels };
}

// Whether a computed colour paints nothing.
const clear = (colour: string) => /^(transparent$|rgba\(.*,\s*0\))/.test(colour);

function deepFocus(): Element | null {
  let e = document.activeElement;
  while (e) {
    let next = e.shadowRoot?.activeElement;
    if (!next && isHTML(e, "iframe")) {
      const frame = e.contentDocument;
      const child = frame?.activeElement;
      if (frame && child && child !== frame.body) next = child;
    }
    if (!next) break;
    e = next;
  }
  return e;
}

// A node is laid out and painted inside its rendered parent (`renderedParent`): its slot
// where it is slotted. A control slotted into a field stands inside the field's own
// shadow tree, whose frame draws the ring for it; the DOM parent skips that frame for
// the host.

// The focus ring where a box casts it as a shadow rather than drawing it as an outline,
// and how far past its edge that band reaches. Two rules in the layer draw it that way —
// the anchored comment box, which writes `outline: none` so its states keep one
// silhouette, and the target hint the keyboard is browsing, a chip in a layer nothing can
// focus — and to a user they are the same band as every other ring (--lf-focus-shadow,
// base.css).
//
// What makes it that band rather than the layer's other shadows: no offsets, no blur, and
// the ring's own width as its spread. The elevation shadows are the third length away —
// a lift blurs and a ring does not — and the two inset washes are the `inset` keyword
// away. Returned as the width, because a spread has no offset of its own, so the outset
// a caller measures is the whole of the band; nought where the box paints no such thing.
//
// The ring's ink arrives resolved twice because the layer spells it twice: a plain
// `var(--lf-ok)` serializes as `rgb(...)` while a `color-mix()` into srgb serializes as
// `color(srgb r g b / a)`. The mix is matched on its triple alone, so how much of the
// ink a rule laid down is not part of the question.
function shadowBand(cs: CSSStyleDeclaration, ringInk: string, mixed: string | null) {
  const w = parseFloat(cs.getPropertyValue("--lf-focus-ring-w")) || 0;
  if (!w) return 0;
  // Split on the commas between layers, not on the ones inside `rgba(...)`.
  for (const layer of cs.boxShadow.split(/,(?![^(]*\))/)) {
    const text = layer.trim();
    if (/(^|\s)inset(\s|$)/.test(text)) continue;
    const lengths = text.match(/-?(?:\d*\.)?\d+px/g);
    if (!lengths || lengths.length < 4) continue;
    const [x, y, blur, spread] = lengths.map(parseFloat);
    if (x || y || blur || spread !== w) continue;
    const ink = text.replace(/-?(?:\d*\.)?\d+px/g, "").trim();
    if (ink === ringInk || (mixed && ink.includes(mixed))) return w;
  }
  return 0;
}

// The edges of what a box and the boxes inside it paint, each grown by its outset
// shadows' reach: a layer reaches past its box by its offset, blur and spread.
function shadowed(box: Element): Edges {
  let { left, top, right, bottom } = box.getBoundingClientRect();
  for (const el of [box, ...box.querySelectorAll("*")]) {
    const r = el.getBoundingClientRect();
    for (const layer of getComputedStyle(el).boxShadow.split(/,(?![^(]*\))/)) {
      const text = layer.trim();
      if (text === "none" || /(^|\s)inset(\s|$)/.test(text)) continue;
      const [x = 0, y = 0, blur = 0, spread = 0] = (
        text.match(/-?(?:\d*\.)?\d+px/g) ?? []
      ).map(parseFloat);
      const reach = blur + spread;
      left = Math.min(left, r.left + x - reach);
      right = Math.max(right, r.right + x + reach);
      top = Math.min(top, r.top + y - reach);
      bottom = Math.max(bottom, r.bottom + y + reach);
    }
  }
  return { left, top, right, bottom };
}

// The ring's ink as the browser resolves it, in both of the spellings the layer writes
// it in. Read back through an outline so a comparison is between values of one kind:
// read straight off an element, a custom property serializes as it was written while
// `outline-color` serializes as it resolved, and the two agree for a plain hex colour
// and for nothing more exotic. Read straight, `color-mix()` or `light-dark()` in a package's
// ink would leave every rule in the layer uncredited and the gate red on a page
// drawing every ring correctly.
//
// `mixed` is the srgb triple a `color-mix()` resolves the ink into, which is a
// different serialization of the same colour, so a shadow written that way is read on the
// triple and not on the whole string.
//
// In <head>, because this must not put a node in the page's own content while the page is
// being read. The same span in <body> answers the same.
function ringSwatch() {
  const swatch = document.createElement("span");
  swatch.style.cssText = "outline: 1px solid var(--lf-ok)";
  document.head.append(swatch);
  const ringInk = getComputedStyle(swatch).outlineColor;
  swatch.style.outlineColor = "color-mix(in srgb, var(--lf-ok) 100%, transparent)";
  const mixed =
    getComputedStyle(swatch).outlineColor.match(
      /color\(srgb ([\d.]+ [\d.]+ [\d.]+)/,
    )?.[1] ?? null;
  swatch.style.outlineColor = "var(--lf-mark-ink)";
  const markInk = getComputedStyle(swatch).outlineColor;
  swatch.remove();
  return { ringInk, mixed, markInk };
}

// A page script can't measure a pseudo-element's box or hand an element to the DevTools
// protocol, which can, so the boxes wait on this one global, in the order of the answers
// `ringCandidates` returns, until the reader has measured them.
function stash(boxes: Element[]) {
  Object.assign(window, { __lfRingBoxes: boxes });
}

// The carriers of every focus ring the page is showing right now. Faults are read
// after the protocol supplies the pseudo-elements' own border boxes.
//
// Asked of every box painting one, rather than of the focused one.
// The two are not the same set: three rules draw the ring on something other than the
// control holding focus — a decision wears it while the user is on its margin
// marker, an option wears the one its pick gives up, and an element
// a focused thread is anchored to wears it with no focus of its own — and a reading that
// asks only `getComputedStyle(activeElement)` returns `no ring here` for every one, so a
// cut planted on one of those carriers would pass the entire example corpus.
//
// The focused element is a candidate too, whatever paints its outline, so a ring the
// platform draws and the layer never drew is still measured.
//
// Both carriers of the band are read. Most of the layer's rules draw it as an outline;
// two cast it as a shadow instead, and a reading that knew only the outline would report
// the comment box and the browsed target hint as boxes with no ring on them at all.
// A box drawing the ring for the focused element as its own mark (element-marks.css,
// "Every runtime mark on a box is drawn by the box itself"): the target painter's focus
// state or the proxy ring round what a focused stop stands for.
const carriesFocus = (el: Element) =>
  el.matches('[data-lf-mark~="focus"], [data-lf-proxied]');

// A subordinate Tier 2 reference mark (1.5px open brackets) on an unfocused box: the aim,
// the margin trace or an element comment mark. When the same box also carries Tier 1 focus,
// element-marks.css clears its bracket clip and upgrades its outline width to
// `--lf-focus-ring-w` (2px) and ink to `--lf-ok`, cleanly separating Tier 2 from Tier 1.
const isReferenceMark = (el: Element, cs = getComputedStyle(el)) =>
  el.matches("[data-lf-aimed], [data-lf-traced], [data-lf-mark]") &&
  !carriesFocus(el) &&
  (cs.clipPath !== "none" ||
    cs.outlineWidth !== cs.getPropertyValue("--lf-focus-ring-w").trim());

type Claim = { el: Element; cs: CSSStyleDeclaration; pseudo?: true };
type Ring = Claim & { outlined: number; cast: number; here: boolean };

// The rings the last `ringCandidates` found, which `ringsDrawn` measures.
let ringClaims: Ring[] | null = null;

export function ringCandidates(): { pseudo: Pseudo; carrier: Carrier }[] {
  const { ringInk, mixed } = ringSwatch();
  // The band this box casts as a shadow, where it draws one, in the width it draws it
  // at. Its own comment carries what makes a shadow that band rather than a lift.
  const hereShadow = (cs: CSSStyleDeclaration) => shadowBand(cs, ringInk, mixed);
  // Whether this box paints the layer's ring: `--lf-focus-ring` is
  // `var(--lf-focus-ring-w) solid var(--lf-ok)`, so style, width and colour are all what
  // the element computes them to.
  //
  // Or the same band cast as a shadow, which is the same ring to the user and so the
  // same ring here: the anchored comment box and the browsed target hint draw it that
  // way. Left out, the bar's own controls would come back drawn by the floor rule whose
  // outline this one takes away, and the hint's band would go unmeasured wherever it
  // stood.
  const focused = deepFocus();
  const isFocusRing = (cs: CSSStyleDeclaration) =>
    (cs.outlineStyle === "solid" &&
      cs.outlineWidth === cs.getPropertyValue("--lf-focus-ring-w").trim() &&
      cs.outlineColor === ringInk) ||
    hereShadow(cs) > 0;
  // Every box painting the ring, read off the composed page. Whether a ring is there is
  // what the paint says, so this asks the paint. An authored contour in the same ink and
  // width counts as one. A subordinate 1.5px bracketed reference mark is excluded below (`isReferenceMark`).
  //
  // The focused element joins them whatever paints its outline, since a visible ring
  // cut in half is a fault whoever drew it.
  //
  // Roots are collected as the sweep goes. Pushing onto the array being walked carries
  // it into a shadow tree another shadow tree opened, which a pass over the document's
  // own hosts never reached.
  const roots: (Document | ShadowRoot)[] = [document];
  const claimed: Claim[] = [];
  for (const root of roots)
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) roots.push(el.shadowRoot);
      const cs = getComputedStyle(el);
      if (!isReferenceMark(el, cs) && isFocusRing(cs)) claimed.push({ el, cs });
      const after = getComputedStyle(el, "::after");
      if (after.content !== "none" && isFocusRing(after))
        claimed.push({ el, cs: after, pseudo: true });
    }
  if (
    focused &&
    focused !== document.body &&
    focused !== document.documentElement &&
    !isReferenceMark(focused) &&
    !claimed.some((claim) => claim.el === focused)
  )
    claimed.push({ el: focused, cs: getComputedStyle(focused) });
  // A skipped `hidden="until-found"` fold retains stale boxes; only rendered carriers
  // count. A
  // `display: contents` element has no box, so the platform calls it unrendered, but
  // its pseudo-element still renders, in its parent's box: a page of parts' holder
  // draws the open part's ring that way. Such a pseudo is shown where its parent is.
  const shown = (el: Element, pseudo: boolean): boolean =>
    pseudo && getComputedStyle(el).display === "contents"
      ? shown(renderedParent(el)!, false)
      : el.checkVisibility({
          contentVisibilityAuto: true,
          opacityProperty: true,
          visibilityProperty: true,
        });
  const visible = claimed.filter(({ el, pseudo }) => shown(el, pseudo ?? false));
  const rings = visible
    .map((claim) => ({
      ...claim,
      outlined:
        claim.cs.outlineStyle === "none" ? 0 : parseFloat(claim.cs.outlineWidth) || 0,
      cast: hereShadow(claim.cs),
      here: isFocusRing(claim.cs),
    }))
    .filter(({ outlined, cast }) => outlined || cast);
  ringClaims = rings;
  stash(rings.map(({ el }) => el));
  return rings.map(({ outlined, pseudo }) => ({
    pseudo: pseudo ? "after" : null,
    carrier: outlined ? "outline" : "box-shadow",
  }));
}

/** Internal ring measurement before screenshot confirmation (`confirmRings`). */
type RingReading = {
  who: string;
  ink: number[];
  ringAt: string;
  runs: { side: string; points: Point[] }[];
  coverPoints: CoverPoint[];
  here: boolean;
  mark: boolean;
  pseudo: Pseudo;
  carrier: Carrier;
  focused: boolean;
  sample: boolean;
  scrolled: boolean;
  cuts: string[];
  covers: string[];
};

export interface DrawnRing {
  readonly who: string;
  readonly here: boolean;
  readonly mark: boolean;
  readonly pseudo: Pseudo;
  readonly carrier: Carrier;
  readonly focused: boolean;
  readonly sample: boolean;
  readonly scrolled: boolean;
  readonly cuts: string[];
  readonly covers: string[];
  readonly fault: string | null;
}

// Pending measurements whose covers or runs need screenshot confirmation (`confirmRings`).
let pendingReadings: RingReading[] | null = null;

function finalizeReading(seen: RingReading, covers: string[]): DrawnRing {
  const fault =
    seen.cuts.length > 0 || covers.length > 0
      ? `the ring on ${seen.who} is not all there: ${[...seen.cuts, ...covers].join("; ")}`
      : null;
  return {
    who: seen.who,
    here: seen.here,
    mark: seen.mark,
    pseudo: seen.pseudo,
    carrier: seen.carrier,
    focused: seen.focused,
    sample: seen.sample,
    scrolled: seen.scrolled,
    cuts: seen.cuts,
    covers,
    fault,
  };
}

// Complete the same candidate reading after the protocol has measured pseudo boxes.
// A pseudo-element need not share its originating element's border box: anchored
// frames and frames moving with scrolled contents both depend on its actual layout.
// `rectangles` holds the border box of each candidate's pseudo-element, and null for
// each candidate that is no pseudo-element. Returns finalized readings directly when
// nothing needs screenshot confirmation, or null after stashing them for `confirmRings`.
export function ringsDrawn(rectangles: (Edges | null)[]): DrawnRing[] | null {
  const focused = deepFocus();
  // The face the focused control names (`ringBox`, dom/focus-box.js), as a choice's
  // label is its checkbox's: it wears the focused control's ring.
  const wearer = focused && ringBox(focused);
  const { ringInk } = ringSwatch();
  // A colour as the screenshot holds it, whatever space it was written in: a canvas
  // paints it into sRGB.
  const canvas = document.createElement("canvas").getContext("2d", {
    willReadFrequently: true,
  });
  const srgb = (colour: string) => {
    canvas!.clearRect(0, 0, 1, 1);
    canvas!.fillStyle = colour;
    canvas!.fillRect(0, 0, 1, 1);
    return [...canvas!.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  };
  const claimed = ringClaims;
  ringClaims = null;
  if (!claimed) throw new Error("ringsDrawn measures the rings ringCandidates found");
  const answers: RingReading[] = [];
  for (const [index, { el, cs, pseudo, cast, outlined, here }] of claimed.entries()) {
    // Straight off the computed style, which holds because no ring in this layer
    // moves. A ring on its way somewhere reads as wherever it has got to —
    // mid-transition the platform reports the animated value, which early on is the
    // value the property is leaving. The reduced-motion guard (state.css) removes
    // transitions rather than shortening them: `transition-property` is `all`, so a
    // shortened one would make a ring arriving a ring in transit for two frames on
    // every page. A layer that deliberately animates a ring owes this
    // reading a wait on `getAnimations()`; one written here would wait on nothing, in
    // front of the reading it is meant to protect.
    //
    // The band, and how far past the box's own edge it reaches. An outline's is its
    // width and its offset, which the layer's inset rings write negative; a shadow
    // ring's is its spread, which has no offset to add. The outline answers first
    // wherever there is one, so every box this reading already measured is measured the
    // same way: the two carriers are on different boxes in this layer, and where a box
    // ever wears both, the outline is the one the layer's own rules put there.
    //
    // Both are in the box's own pixels, which a scaled box, such as a film's terminal
    // drawn in an SVG's foreignObject, shows smaller on screen. offsetWidth is the
    // unscaled width in whole pixels, so a difference of a pixel or less is its rounding.
    const drawn = pseudo ? null : el.getBoundingClientRect();
    const b = drawn ?? rectangles[index]!;
    const scale =
      drawn && isHTML(el) && Math.abs(drawn.width - el.offsetWidth) > 1
        ? drawn.width / el.offsetWidth
        : 1;
    const w = (outlined || cast) * scale;
    const grow =
      (outlined ? outlined + (parseFloat(cs.outlineOffset) || 0) : cast) * scale;
    const ring = {
      top: b.top - grow,
      left: b.left - grow,
      bottom: b.bottom + grow,
      right: b.right + grow,
    };
    const at = (r: Edges) => [r.left, r.top, r.right, r.bottom].map(Math.round).join();
    // A ring drawn inside its control's box — twelve of the layer's rules inset theirs —
    // cannot leave it, so `cuts` is empty for those by geometry and the covers half is
    // the whole of what this says about them.
    const cuts: string[] = [];
    let scrolled = false;
    const above = renderedParent;
    // One side, one message, named for the innermost box that took it. A scroll region's
    // edge is often the window's to the pixel — a list flush with a window-edge panel
    // shares its right edge, which is innerWidth — and one ring reported twice reads as
    // two defects. The innermost box is the more useful of the two answers anyway: it
    // is the box the control lives in.
    const taken: Record<string, string> = {};
    // A mark on a box that ends the page's flow at the window's foot, as a question
    // filling a full-height workspace does, runs its bottom band below the window: Leaf
    // doesn't pad the page for a mark. The focused control's own ring is still
    // held to its foot, since a landing keeps a control's ring room, and so is a box
    // fixed there, which no scroll moves.
    const own = el === focused || el === wearer || carriesFocus(el);
    const root = document.scrollingElement!;
    const fixed = (n: Element) => {
      for (let a: Element | null = n; a; a = above(a))
        if (getComputedStyle(a).position === "fixed") return true;
      return false;
    };
    // A decision's ring while the user is on its margin marker: the landing reveals
    // the marker, not the decision, so a decision taller than its room is held only
    // through the marker's own ring, not the edge rule below.
    const unlanded = !own && el.matches("[data-lf-in-question]") && !fitsWhole(el);
    const pastFoot =
      !own &&
      b.bottom >= innerHeight - 0.5 &&
      root.scrollTop + root.clientHeight >= root.scrollHeight - 0.5 &&
      !fixed(el);
    // What of the page the ring can show through: every band that clips it, and the
    // window. The pixel reading below samples only there.
    const clip = { top: 0, left: 0, bottom: innerHeight, right: innerWidth };
    const took = (band: Edges, who: string) => {
      clip.top = Math.max(clip.top, band.top);
      clip.left = Math.max(clip.left, band.left);
      clip.bottom = Math.min(clip.bottom, band.bottom);
      clip.right = Math.min(clip.right, band.right);
      // Only the sides where this box is showing the control's own edge (and, for a
      // decision's ring, only where the decision fits, `unlanded`), which is the
      // claim a box can be held to: where the control can be seen, so can the ring
      // around it. Asked of the edge rather than of the size, because the two answers
      // differ for everything not focused — a code block taller than the window hangs
      // out of it however the browser scrolls; a decision wears its ring for a control the
      // user reached near its top and its own foot is below the fold; a thread's
      // element mark is painted on a widget nobody has scrolled to at all. None of
      // those is a ring drawn outside its box, and a size test excuses the first and
      // reports the other two.
      //
      // What it gives up in exchange: a control whose own box its holder clips gets no
      // ring reading on that side, where a size test would have reported one. That is
      // a control drawn where no user can reach it rather than a ring leaving its
      // box, and CLIPPED_CONTROLS is the reading that owns it.
      //
      // Asked of the control's border box and not of its ring, because a ring is the one
      // thing a box is asked to find room for beyond what it holds: a control filling its
      // scroller to the pixel excused itself from every reading it should have answered.
      const shows: Record<string, boolean> = {
        top: b.top >= band.top - 0.5,
        bottom: b.bottom <= band.bottom + 0.5,
        left: b.left >= band.left - 0.5,
        right: b.right <= band.right + 0.5,
      };
      for (const [side, by] of Object.entries({
        top: band.top - ring.top,
        left: band.left - ring.left,
        bottom: ring.bottom - band.bottom,
        right: ring.right - band.right,
      }))
        if (
          !taken[side] &&
          by > 0.5 &&
          shows[side] &&
          !unlanded &&
          !(side === "bottom" && pastFoot && band.bottom >= innerHeight - 0.5)
        )
          taken[side] =
            `its ${side} edge is ${Math.round(by * 10) / 10}px outside ` +
            who +
            ` (ring ${at(ring)} vs band ${at(band)})`;
    };
    // `clipped` in runtime/dom/geometry.js is this walk, and this is its shape: from the box itself
    // rather than its parent, skipping the box's own band because an element is not clipped
    // by its own overflow, and stopping at the first fixed box. Its comment records what
    // starting at the parent costs — "the question of every ancestor of a fixed box and
    // never of the box" — which it would cost this reading too.
    for (let a: Element | null = el; a; a = above(a)) {
      if (a !== el) {
        if (a.scrollHeight > a.clientHeight) scrolled = true;
        const band = shownBand(a);
        if (band) took(band, named(a));
      }
      if (getComputedStyle(a).position === "fixed") break;
    }
    // The window last, so an inner box that shares an edge with it is the one named, and
    // unconditionally, because the walk above may have stopped at a fixed box and every
    // box stops somewhere. It is the outermost clip there is: a fixed subtree is laid out
    // against it, and everything else reaches it through body, which is this page's
    // scroller. Not a claim that nothing else could clip a fixed box — a containing block
    // established by transform, filter or containment is a real case, and a chrome
    // surface's backdrop-filter is one such generator — but the walk covers that case
    // by asking every box on the way up instead of branching on the focused one's own
    // position.
    took({ top: 0, left: 0, bottom: innerHeight, right: innerWidth }, "the window");
    for (const side of ["top", "left", "bottom", "right"]) {
      const said = taken[side];
      if (said) cuts.push(said);
    }
    // Whether a box paints at a ring sample: its fill anywhere, or its border where the
    // sample lies on it. A face drawn by its border alone, such as a playground choice,
    // can cover a pixel of its neighbour's ring, which a reading of fills alone misses.
    const paints = (n: Element, x: number, y: number) => {
      const s = getComputedStyle(n);
      if (s.backgroundImage !== "none" || !clear(s.backgroundColor)) return true;
      const o = n.getBoundingClientRect();
      return Object.entries({
        left: x - o.left,
        right: o.right - x,
        top: y - o.top,
        bottom: o.bottom - y,
      }).some(
        ([side, by]) =>
          by < parseFloat(s.getPropertyValue(`border-${side}-width`)) &&
          !clear(s.getPropertyValue(`border-${side}-color`)),
      );
    };
    const mid = (x: number, y: number) => (x + y) / 2;
    const covers: string[] = [];
    const coverPoints: CoverPoint[] = [];
    // Whether this reading has an order to read at all. It works by hit-testing the ring's
    // own pixels and taking whatever comes back as standing over them — but an outline is
    // painted by its control, at its control's level, and an outline's pixels are not
    // hit-testable. A pixel of ring outside the control's box therefore returns whatever
    // is beneath, and beneath is where the answer would have to come from.
    //
    // That is sound where an ancestor's hit surface covers the sample. A chrome layer
    // that takes no hits, such as the floating panel's window-wide ground, returns the
    // page underneath for a ring pixel there, unless a box inside it restores hits
    // over the sample. Read each ring side under the nearest such box;
    // `cuts` remains a geometry reading even where hit order says nothing.
    const orderedAt = (x: number, y: number) => {
      let hitSurface: Element | null = null;
      for (let a: Element | null = el; a; a = above(a)) {
        if (getComputedStyle(a).pointerEvents === "none") {
          if (!hitSurface) return false;
          const b = hitSurface.getBoundingClientRect();
          return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
        }
        hitSurface = a;
      }
      return true;
    };
    // Whether a fixed surface standing over this ring is worth reporting. Tab scrolls
    // the control it lands on clear of fixed chrome — that is what the document's
    // scroll-padding is for — so a fixed bar over the focused control's ring is a
    // promise broken. Over a ring some ancestor wears it is not: nobody scrolled that
    // box, and where its top edge comes to rest a pixel under the bar is the user's
    // scroll position rather than the layer's doing. A tall option group whose pick the
    // walk has landed on is such a case.
    const fixedOver = (n: Element) => {
      for (let a: Element | null = n; a; a = above(a))
        if (getComputedStyle(a).position === "fixed") return true;
      return false;
    };
    const scrolledTo = el === focused;
    // Whether a box inside the control paints after the ring. The control's own outline
    // paints with its in-flow content, so a descendant standing on it paints beneath it
    // unless a positioned box, itself or one between it and the control, lifts it into
    // the positioned layer painted afterwards. A reply row pinned to a transcript's foot
    // and painting the thread's surface can take the bottom run of the thread's inset
    // ring, which a reading excusing everything inside the control as the control itself
    // would miss. A ring carried by a positioned `::after` is in
    // that layer already, at its own z-index and after every descendant in tree order,
    // so only a descendant lifted to a higher z-index stands over it.
    //
    // A z-index places a flex or grid item as it places a positioned box, and makes either
    // a stacking context that holds everything inside it at its own level. The thread
    // list's ring is the case: a `::after` at z-index 1 over the list, both grid items of
    // one frame, the list at 0, so an open card filling the list reaches the ring's bottom
    // run and stays beneath it.
    const stacked = (s: CSSStyleDeclaration, holder: Element | null) =>
      s.zIndex !== "auto" &&
      (s.position !== "static" || /flex|grid/.test(getComputedStyle(holder!).display));
    const carrier = pseudo && stacked(cs, el) ? parseFloat(cs.zIndex) || 0 : null;
    const lifted = (n: Element) => {
      let lift: number | null = null;
      for (let a: Element | null = n; a && a !== el; a = above(a)) {
        const s = getComputedStyle(a);
        if (stacked(s, above(a))) lift = parseFloat(s.zIndex) || 0;
        else if (s.position !== "static") lift = Math.max(lift ?? 0, 0);
      }
      return lift !== null && (carrier === null || lift > carrier);
    };
    // Each run sampled in the middle of the part of it that is on screen, rather than in
    // the middle of the whole run. They differ for anything taller or wider than the
    // window, and then the plain midpoint is a point the user cannot see: a tall option
    // group would be sampled near the window's top, inside the chrome fixed there, and
    // its status dot would come back as standing over its ring.
    const runX: Point = [Math.max(ring.left, 0), Math.min(ring.right, innerWidth)];
    const runY: Point = [Math.max(ring.top, 0), Math.min(ring.bottom, innerHeight)];
    const shownRun = runX[0] <= runX[1] && runY[0] <= runY[1];
    // Each run sampled in the middle of the band it is, rather than half a pixel inside
    // its outer edge. Both points are on the ring; the outer one is also the last
    // fraction of a pixel of the control, and hit testing rounds a subpixel edge to the
    // device pixel it shares with the next box. Butted cells are where that shows:
    // where rows meet on a fractional line, the ring on the row the keyboard is on would
    // report the row below as painting over its bottom edge — the seam's rounding, not
    // anything drawn there. Floored at half a pixel so a hairline
    // ring still samples inside itself.
    const into = Math.max(w / 2, 0.5);
    const samples: [string, number, number][] = shownRun
      ? [
          ["top", mid(...runX), ring.top + into],
          ["bottom", mid(...runX), ring.bottom - into],
          ["left", ring.left + into, mid(...runY)],
          ["right", ring.right - into, mid(...runY)],
        ]
      : [];
    for (const [side, x, y] of samples) {
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      if (!orderedAt(x, y)) continue;
      for (const over of document.elementsFromPoint(x, y)) {
        if (renderedUnder(el, over)) break;
        // The box the kit places a tooltip in reaches its control, so the pointer can
        // cross onto the face inside it, and paints nothing itself.
        if (over.matches(".lf-preview")) continue;
        if (renderedUnder(over, el)) {
          if (!lifted(over)) break;
          if (!paints(over, x, y)) continue;
          // A hit on a pseudo-element names its host, whose styles don't say what the
          // pseudo-element paints there, as with the transparent reach an option's
          // mark lays over its row's ring. So the screenshot confirms the cover, as
          // it does a neighbour's (below).
          coverPoints.push({
            index: covers.length,
            point: [x, y],
            side,
            width: w,
          });
          covers.push(
            `its ${side} edge is under ` +
              named(over) +
              `, inside it` +
              ` (ring ${at(ring)}, sampled ${Math.round(x)},${Math.round(y)})`,
          );
          break;
        }
        if (!paints(over, x, y)) continue;
        if (!scrolledTo && fixedOver(over)) break;
        // Is the control itself under this too? Where a control stands partly behind
        // something, the ring's run on that side is behind whatever the control is behind,
        // which is a fact about where the control was put rather than about the ring being
        // drawn outside its box. The claim worth making is the other one: where the control
        // can be seen, so can the ring that names it. Stated without a case on purpose.
        //
        // The step in has to clear the ring's own band. Past an outward ring, `grow + 1`
        // lands on the control's own outermost pixels, so a control whose edge stands
        // behind the cover counts as behind it. An inset ring, where grow is nought,
        // needs `grow + w + 1` to land `w + 1` inside the box. With `grow + 1` there,
        // every covered inset ring would answer that the control was behind the same
        // thing and be dropped without a word. The rings the panel's own list draws are
        // all inset — a thread lying two pixels under a cover is a card with three
        // sides, and the gate written to catch exactly that would report nothing.
        const step = grow > 0 ? grow + 1 : grow + w + 1;
        const inx = x + (side === "left" ? step : side === "right" ? -step : 0);
        const iny = y + (side === "top" ? step : side === "bottom" ? -step : 0);
        const inside = document.elementsFromPoint(inx, iny);
        if (inside.includes(over)) break;
        // The same surface counts, not only the same box: a page control under the open
        // Threads panel, where it overlays a narrow window, can have its ring's run under
        // one card's title while the stepped-in point lands on the card's body.
        const front = inside.findIndex((n) => renderedUnder(n, el));
        if (
          inside
            .slice(0, front < 0 ? inside.length : front)
            .some((n) => renderedUnder(over, n) && !renderedUnder(el, n))
        )
          break;
        // Or the other way about: a box the control itself paints over. An outline is
        // painted by its control at its control's level, so a box the control stands in
        // front of cannot stand over the ring around it — and the sample lands on one of
        // those whenever a control floats above content its own holder scrolls, which
        // the coarse-pointer edge grip does over the panel's threads. Left unasked, the
        // grip's ring would read as covered by whichever line of a thread its band
        // happened to cross, and a small change to the card's own padding could move one
        // under it.
        //
        // Read off the stepped-in point already taken, whose stack is the paint order
        // there: `over` is not in it, but a box holding `over` usually is, and one
        // ranking below the control puts everything it holds below the control too. A
        // box that holds the control answers nothing — the control is inside it — so the
        // walk stops there rather than reading its rank.
        //
        // A z-index named on the way up orders its box only inside the stacking context
        // around it, so the walk goes on from that context, which paints in the
        // positioned layer around it as a positioned box does. Position lifts a box
        // the same way without naming one — a positioned box leaves its holder's place in
        // the flow to paint in the positioned layer of the nearest ancestor stacking
        // context. A positioned holder still answers for it, since the two paint in that
        // same layer and, with the control outside the holder, in the holder's own tree
        // order. A static holder does not, and the question is then whether the control
        // stands above that layer at all — which is what a z-index of its own says, and
        // what the grip's `z-index: 1` says: nothing painting there can reach its ring,
        // whatever holds it. A control that names none shares the layer, and a neighbour
        // lifted into it can stand over the ring, so the reading reports it.
        const control = inside.findIndex((n) => renderedUnder(n, el));
        // Whether this box stands clear of the layer a box with no z-index of its own
        // paints in, read up to the box that holds them both.
        const clears = (n: Element) => {
          for (let a: Element | null = n; a && !renderedUnder(over, a); a = above(a)) {
            const z = parseFloat(getComputedStyle(a).zIndex);
            if (!Number.isNaN(z)) return z > 0;
          }
          return false;
        };
        // Ending the walk at the first z-index would leave the grip's ring reported under
        // a thread's sticky title, whose z-index lifts it inside the list and no further,
        // while every pixel of the ring's run is the ring's. The context paints as one
        // unit, so its own rank answers for everything in it; a static holder above a
        // static context answers through `clears`, as above a positioned box.
        const forms = (n: Element) => {
          const s = getComputedStyle(n);
          return (
            stacked(s, above(n)) ||
            s.position === "fixed" ||
            s.position === "sticky" ||
            s.isolation === "isolate" ||
            s.transform !== "none" ||
            s.filter !== "none" ||
            parseFloat(s.opacity) < 1
          );
        };
        // The level a box's side paints at inside the box holding both sides: the
        // outermost stacking context on its way up, at its z-index, or at nought for a
        // context that names none.
        const level = (n: Element) => {
          let z = 0;
          for (
            let a: Element | null = n;
            a && !(renderedUnder(el, a) && renderedUnder(over, a));
            a = above(a)
          ) {
            const s = getComputedStyle(a);
            if (stacked(s, above(a))) z = parseFloat(s.zIndex) || 0;
            else if (forms(a)) z = 0;
          }
          return z;
        };
        let under = false;
        let hoisted = false;
        for (let a: Element | null = over; a && control >= 0;) {
          // Neither side ranked at the stepped-in point, so their order is that of the
          // two sides inside the box holding both: a control whose side paints at a
          // higher level paints over the cover. A shot's rail, sticky at z-index 1, is
          // the case: its buttons' rings run onto the image the rail stands above.
          if (renderedUnder(el, a)) {
            under = level(el) > level(over);
            break;
          }
          const acs = getComputedStyle(a);
          const ranked = inside.indexOf(a);
          if (ranked >= 0) {
            under =
              hoisted && acs.position === "static" ? clears(el) : ranked > control;
            break;
          }
          if (acs.zIndex !== "auto") {
            let context = above(a);
            while (context && !renderedUnder(el, context) && !forms(context))
              context = above(context);
            a = context;
            hoisted = false;
            continue;
          }
          if (acs.position !== "static" || forms(a)) hoisted = true;
          a = above(a);
        }
        // Nothing beneath a box the control paints over is over the ring either, so this
        // side is answered rather than carried on down the stack.
        if (under) break;
        const o = over.getBoundingClientRect();
        // Or the control is in front of it, which answers the same question and answers
        // it exactly. An outline is painted by its control, at its control's level, so a
        // box the control paints over cannot be over the ring either, however little of
        // the control it reaches. The depth test above cannot tell that from a band laid
        // across the ring, because both are a box overlapping the control, and only the
        // order says which — and the depth it asks for is more than a shallow overlap
        // has: a control standing over a scrolling list can have a thread's receipt reach
        // its last two pixels, and its ring's bottom run would come back reported while
        // every pixel of it is the ring's own. Asked where
        // the two boxes meet, since that is the only place hit testing can order them,
        // and only when both answer there — a point some third box owns says nothing
        // about these two. Hit testing answers a control inside a shadow root with its
        // host, as it does a code block's Copy, whose ring is its shadow button's, so
        // the control's place in the stack is the first box that is it or holds it.
        const meetX: Point = [Math.max(o.left, b.left), Math.min(o.right, b.right)];
        const meetY: Point = [Math.max(o.top, b.top), Math.min(o.bottom, b.bottom)];
        if (meetX[0] <= meetX[1] && meetY[0] <= meetY[1]) {
          const stack = document.elementsFromPoint(mid(...meetX), mid(...meetY));
          const control = stack.findIndex((n) => renderedUnder(el, n));
          const covering = stack.indexOf(over);
          if (control >= 0 && covering >= 0 && control < covering) break;
        }
        coverPoints.push({
          index: covers.length,
          point: [x, y],
          side,
          width: w,
        });
        covers.push(
          `its ${side} edge is under ` +
            named(over) +
            ` (ring ${at(ring)} vs ${at(o)}, sampled ${Math.round(x)},` +
            `${Math.round(y)})`,
        );
        break;
      }
    }
    // Hit testing sees only boxes that take hits, so paint that takes none passes the
    // reading above: a box shadow, a pseudo-element or a layer with no pointer events,
    // or a ring never painted at all: a box shadow laid over a ring reads whole to hit
    // testing with the run under it gone. So each run is also read off the screenshot where
    // nothing in front of the ring takes hits, which leaves every box hit testing
    // can see to the reading above and its excuses. `confirmRings` checks the
    // screenshot and reports a run the ring's colour doesn't cover.
    //
    // Only the layer's own ring is read, whose colour is known; a rounded ring's
    // corners curve off the run's line, so the run is read short of them. A ring
    // the screenshot can't show in its known colour is left to the reading above:
    // one faded with its box, as a disabled control is at reduced opacity; one scaled,
    // whose band lands on fractional pixels and blends with its ground; and an inline
    // box's split over lines, whose fragments each wear their own ring rather than
    // the one rectangle the runs follow.
    const runs: { side: string; points: Point[] }[] = [];
    let opacity = 1;
    for (let a: Element | null = el; a; a = renderedParent(a))
      opacity *= +getComputedStyle(a).opacity;
    const readable =
      here && opacity === 1 && scale === 1 && el.getClientRects().length === 1;
    if (readable) {
      const radius = Math.max(
        ...["top-left", "top-right", "bottom-left", "bottom-right"].map(
          (corner) => parseFloat(cs.getPropertyValue(`border-${corner}-radius`)) || 0,
        ),
      );
      const end = radius + grow + w + 1;
      // A focused control's tooltip stands clear of the control and may cover the rest of
      // the page (browser/runtime/lib/tooltip.ts), such as the question around it, so
      // only the focused control's own ring is read under it. One its drawer placed at a
      // part of a drawing (`data-lf-placed`) may stand over the control itself, as a
      // chart's point's words do past the chart's edge, so no ring is read under it.
      // What the tooltip paints reaches past its box by its face's shadow, so the
      // extent read is the box grown by that shadow's reach.
      const preview = document.querySelector(".lf-preview");
      const previewed =
        preview && (!own || preview.hasAttribute("data-lf-placed"))
          ? shadowed(preview)
          : null;
      const inside = (r: Edges, x: number, y: number) =>
        x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      // A press of the box's own standing in front is chrome seated on its border on
      // purpose, as a draft's toolbar and a code block's Copy are, so the ring under
      // it is not read; the box's other contents are, since nothing makes their cover
      // deliberate.
      const exposed = (x: number, y: number) => {
        const front = document.elementsFromPoint(x, y)[0];
        if (!front || front === el) return true;
        const press = front.closest("button, a[href]");
        if (press && press !== el && renderedUnder(press, el)) return false;
        return renderedUnder(front, el) || renderedUnder(el, front);
      };
      const lines: [string, number, boolean][] = [
        ["top", ring.top + w / 2, true],
        ["bottom", ring.bottom - w / 2, true],
        ["left", ring.left + w / 2, false],
        ["right", ring.right - w / 2, false],
      ];
      for (const [side, line, horizontal] of lines) {
        const [from, to]: Point = horizontal
          ? [ring.left + end, ring.right - end]
          : [ring.top + end, ring.bottom - end];
        const points: Point[] = [];
        for (let t = from; t <= to; t += 4) {
          const [x, y]: Point = horizontal ? [t, line] : [line, t];
          if (x < clip.left || x >= clip.right || y < clip.top || y >= clip.bottom)
            continue;
          if (previewed && inside(previewed, x, y)) continue;
          if (orderedAt(x, y) && exposed(x, y)) points.push([x, y]);
        }
        if (points.length >= 4) runs.push({ side, points });
      }
    }
    answers.push({
      who: named(el),
      ink: srgb(outlined ? cs.outlineColor : ringInk),
      ringAt: at(ring),
      runs,
      // A hit names a candidate cover, not outline paint. Confirm it in pixels
      // where the ring has an unscaled, opaque colour the screenshot can read.
      coverPoints: readable ? coverPoints : [],
      here,
      mark: el.matches("[data-lf-mark]"),
      pseudo: pseudo ? "after" : null,
      carrier: outlined ? "outline" : "box-shadow",
      focused: own,
      sample:
        carriesFocus(el) ||
        renderedUnder(focused, el) ||
        renderedUnder(el, focused) ||
        el.hasAttribute("data-lf-ring-sample"),
      scrolled,
      cuts,
      covers,
    });
  }
  if (!answers.some((seen) => seen.runs.length > 0 || seen.coverPoints.length > 0)) {
    pendingReadings = null;
    return answers.map((seen) => finalizeReading(seen, seen.covers));
  }
  pendingReadings = answers;
  return null;
}

// The pixels across a ring's band at a candidate cover's sample, which hit testing took
// at the band's middle. A band on a fractional edge is painted from a whole pixel, up to a
// pixel off its rectangle in either direction, so the pixels read reach that far past
// it. The cover stands unless the band's width of them in a row wears the ring's ink:
// a band drawn whole a pixel off is whole, and one with a pixel of it covered is not.
function acrossBand({ point: [x, y], side, width }: CoverPoint): Point[] {
  const level = side === "top" || side === "bottom";
  const middle = level ? y : x;
  const points: Point[] = [];
  for (let t = Math.floor(middle - width / 2 - 1); t <= middle + width / 2 + 1; t += 1)
    points.push(level ? [x, t + 0.5] : [t + 0.5, y]);
  return points;
}

/** Confirm candidate covers and check unoccluded runs against a whole-window PNG
 *  screenshot (`pngBase64`) for the readings stashed by `ringsDrawn`. */
export async function confirmRings(
  pngBase64: string,
  viewportWidth: number | null = null,
): Promise<DrawnRing[]> {
  const answers = pendingReadings;
  pendingReadings = null;
  if (!answers) throw new Error("confirmRings completes the rings ringsDrawn measured");

  const samplePoints: Point[] = [];
  for (const seen of answers) {
    for (const c of seen.coverPoints) samplePoints.push(...acrossBand(c));
    for (const run of seen.runs) {
      const level = run.side === "top" || run.side === "bottom";
      for (const off of RUN_SNAP) {
        for (const [x, y] of run.points) {
          samplePoints.push(level ? [x, y + off] : [x + off, y]);
        }
      }
    }
  }
  const { pixels } = await samplePng(pngBase64, samplePoints, viewportWidth);
  let cursor = 0;
  return answers.map((seen) => {
    const ink: Rgb = [seen.ink[0] ?? 0, seen.ink[1] ?? 0, seen.ink[2] ?? 0];
    const nextPainted = () => {
      const px = pixels[cursor++]!;
      return (
        Math.abs(px[0] - ink[0]) + Math.abs(px[1] - ink[1]) + Math.abs(px[2] - ink[2]) <
        RUN_INK
      );
    };
    const visible = new Set<number>();
    for (const c of seen.coverPoints) {
      const inked = acrossBand(c).map(() => nextPainted());
      const whole = Math.max(1, Math.round(c.width));
      if (
        inked.some(
          (_, at) => inked.slice(at, at + whole).filter(Boolean).length === whole,
        )
      )
        visible.add(c.index);
    }
    const covers = seen.covers.filter((_, idx) => !visible.has(idx));
    for (const run of seen.runs) {
      let bestCount = -1;
      for (let snap = 0; snap < RUN_SNAP.length; snap += 1) {
        let count = 0;
        for (let i = 0; i < run.points.length; i += 1) {
          if (nextPainted()) count += 1;
        }
        if (count > bestCount) bestCount = count;
      }
      const total = run.points.length;
      const share = total > 0 ? bestCount / total : 1;
      const missed = total - bestCount;
      if (share < RUN_DRAWN && missed >= RUN_MISSED) {
        covers.push(
          `its ${run.side} edge shows the ring at ${Math.round(share * 100)}% of its ` +
            `${total} samples where nothing in front takes hits: paint ` +
            `hit testing can't see is over it, or it isn't painted (ring ${seen.ringAt})`,
        );
      }
    }
    return finalizeReading(seen, covers);
  });
}

// The stops the current sweep has reached (`startSweep`, `newStop`).
let reached = new WeakSet<Element>();

/** Start a sweep of keyboard stops, with none of them reached yet. */
export function startSweep(): void {
  reached = new WeakSet();
}

// A keyboard stop this sweep has not reached, one it has, or the document boundary.
// This deliberately waits for no settled geometry: focus paint, and the scroll that
// brings a stop into view, are synchronous, so the rings a stop lights read as it
// lands, and only a stop whose rings read faulty waits for the page to come to rest
// before it is read again. Avoiding a layout-settlement probe at every Tab keeps a
// complete native-stop sweep affordable.
export function newStop(): "empty" | "seen" | "new" {
  const e = deepFocus();
  if (!e || e === document.body || e === document.documentElement) return "empty";
  if (reached.has(e)) return "seen";
  reached.add(e);
  return "new";
}

// A focused sample the user cannot find, or null when they can.
//
// Three answers count, because the layer leaves "here" drawn in three ways and every one of
// them is the user seeing the same thing.
//
// The platform's own ring (`outline-style: auto`) is the first and the commonest. Leaf
// restyles the controls it draws and leaves that ring on the rest — an authored link, a
// `summary`, a widget's own native control — and replacing it everywhere would be a
// change to how the product looks rather than a thing this test is owed.
//
// The layer's focus ring is the second, on the stop, a child, or an ancestor: an option group
// takes the ring for the pick mark inside it, whose own rule states `outline: none`
// exactly so the two do not both draw, and the user sees the group.
//
// A marked element answers the keyboard with the same ring as any other
// focusable passage. Its hover and current-thread contours are written out rather
// than drawn with the ring's token, so they cannot be mistaken for focus.
//
// The band cast as a shadow is the third. The anchored comment box draws it that way —
// its focused states take the outline off so the field and its choices keep one
// silhouette — and to a user that is the same ring. It is the sweep's own reading
// (shadowBand), so the paint and keyboard-stop readings agree on a shadow ring
// rather than each keeping a spelling of it: taking any shadow carrying the ring's ink
// would accept a wash or a tinted lift. Read on the
// stop itself and never on an ancestor, since a card's decorative drop shadow is no
// answer to where the keyboard is and accepting one from any ancestor would pass every
// stop on a page with one shadowed box above it.
//
// Every colour is resolved through a swatch rather than compared as written, and the
// ring's ink is resolved twice: `outline-color` serializes as the browser resolved it, and a
// `color-mix` resolves into a different space than a plain token does, so the ring's
// `rgb(...)` and the shadow's `color(srgb ...)` are the same colour written two ways and
// each needs the browser to say so.
export function seenStop(): string | null {
  const e = deepFocus();
  if (!e) return null;
  const { ringInk, mixed } = ringSwatch();
  const ringed = (cs: CSSStyleDeclaration) =>
    cs.outlineStyle === "solid" &&
    cs.outlineWidth === cs.getPropertyValue("--lf-focus-ring-w").trim() &&
    cs.outlineColor === ringInk;
  // A box can draw the same ring on a pseudo-element instead: a later one where its own
  // content paints over its outline, as in the scrolling thread list's frame, a page thread
  // over its pinned reply row and a code block's host over its sticky notes, or the disc a
  // symbol stands on. It answers under the same rule as an ancestor's outline.
  //
  // Off the stop itself, only the layer's own band answers, since an ancestor contains
  // the focus whatever contour it draws.
  const overlaid = (el: Element) =>
    ["::before", "::after"].some((part) => {
      const cs = getComputedStyle(el, part);
      return cs.content !== "none" && ringed(cs);
    });
  // The stop's own outline shows where the keyboard is in any visible ink: an
  // author's outline replaces Leaf's ring as it replaces the browser's
  // (surfaces.css, "The user chose this").
  const cs = getComputedStyle(e);
  if (
    cs.outlineStyle !== "none" &&
    Number.parseFloat(cs.outlineWidth) > 0 &&
    !clear(cs.outlineColor)
  )
    return null;
  if (shadowBand(cs, ringInk, mixed) > 0 || overlaid(e)) return null;
  // The target painter's focus state names the current keyboard carrier even
  // when its source has no id, and so does a focused stop's proxy ring round what it
  // stands for (`carriesFocus`). Each box draws it as its own outline. The painter's
  // other states are 1.5px bracketed Tier 2 reference marks.
  for (const box of e.ownerDocument.querySelectorAll(
    '[data-lf-mark~="focus"], [data-lf-proxied]',
  ))
    if (
      carriesFocus(box) &&
      box.checkVisibility({ visibilityProperty: true }) &&
      ringed(getComputedStyle(box))
    )
      return null;
  // Tabs draw focus on their label inside the larger hit target, and a drawing's part on
  // the contour of a shape in it.
  for (const child of e.querySelectorAll("*"))
    if (child.checkVisibility({ visibilityProperty: true, opacityProperty: true })) {
      const style = getComputedStyle(child);
      if (ringed(style) || overlaid(child)) return null;
      if (child instanceof SVGGeometryElement && style.stroke === ringInk) return null;
    }
  for (let el = renderedParent(e); el; el = renderedParent(el)) {
    const up = getComputedStyle(el);
    if (up.outlineStyle === "auto" || ringed(up) || overlaid(el)) return null;
  }
  const cls =
    typeof e.className === "string" && e.className.trim()
      ? "." + e.className.trim().split(/\s+/).join(".")
      : "";
  return (
    e.tagName.toLowerCase() +
    (e.id ? "#" + e.id : "") +
    cls +
    " [outline " +
    cs.outlineStyle +
    ", shadow " +
    cs.boxShadow +
    "]"
  );
}
