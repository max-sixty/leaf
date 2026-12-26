/* Mark geometry and clip readings for `leaf-dev placement marks`
   (dev/ts/commands/_placement/marks.ts). */

type Box = { left: number; top: number; right: number; bottom: number };
type MarkSides = { left: number; right: number; top: number; bottom: number };
type MarkKind = "aim" | "comment" | "focus" | "tab";

export interface MarkReading {
  readonly box: Box;
  readonly focused: string | null;
  readonly flush: boolean;
  readonly carrier: string | null;
  readonly offset?: string | null;
  readonly mark?: Box;
  readonly clip?: string | null;
  readonly cut?: MarkSides;
  readonly over?: MarkSides;
}

const up = (el: Element): Element | null => {
  if (el.assignedSlot) return el.assignedSlot;
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
};

/** Measure the drawn mark (outline or border-image), its clipping ancestor, and text overlap. */
export function readMark(target: Element, kind: MarkKind): MarkReading {
  let start: Element | null = target;
  if (kind === "tab") {
    start = document.activeElement;
    while (start?.shadowRoot?.activeElement) start = start.shadowRoot.activeElement;
  }
  const px = (v: string) => Number.parseFloat(v) || 0;
  const sides = (v: string): readonly [number, number, number, number] => {
    const a = v.split(" ").map(px);
    return [a[0]!, a[1] ?? a[0]!, a[2] ?? a[0]!, a[3] ?? a[1] ?? a[0]!];
  };
  let carrier: Element | null = null;
  let style: CSSStyleDeclaration | null = null;
  for (let at = start; at; at = up(at)) {
    const s = getComputedStyle(at);
    if (
      (s.outlineStyle !== "none" && px(s.outlineWidth) > 0) ||
      s.borderImageSource !== "none"
    ) {
      carrier = at;
      style = s;
      break;
    }
    if (kind !== "tab") break;
  }
  const name = (el: Element) =>
    el.localName +
    (el.id ? `#${el.id}` : "") +
    (el.getAttribute("part") ? `::part(${el.getAttribute("part")})` : "");
  const r = (carrier ?? target).getBoundingClientRect();
  const box: Box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  const base = {
    box,
    focused: start && start !== target ? name(start) : null,
    flush: target.hasAttribute("data-lf-flush"),
  };
  if (!carrier || !style) return { ...base, carrier: null };
  const byBorder = style.borderImageSource !== "none";
  const [t, ri, b, l] = byBorder
    ? sides(style.borderImageOutset)
    : Array<number>(4).fill(px(style.outlineOffset) + px(style.outlineWidth));
  const outer: Box = {
    left: box.left - l!,
    top: box.top - t!,
    right: box.right + ri!,
    bottom: box.bottom + b!,
  };
  const band = byBorder ? sides(style.borderImageWidth)[0] : px(style.outlineWidth);
  const inner: Box = {
    left: outer.left + band,
    top: outer.top + band,
    right: outer.right - band,
    bottom: outer.bottom - band,
  };
  let clip: Element | null = null;
  const cut = { left: 0, top: 0, right: 0, bottom: 0 };
  for (
    let at = up(carrier);
    at && at !== document.documentElement && at !== document.body;
    at = up(at)
  ) {
    const s = getComputedStyle(at);
    if (s.overflowX === "visible" && s.overflowY === "visible") continue;
    const ar = at.getBoundingClientRect();
    const ax = s.overflowX === "auto" || s.overflowX === "scroll";
    const ay = s.overflowY === "auto" || s.overflowY === "scroll";
    const left = ar.left + at.clientLeft - (ax ? at.scrollLeft : 0);
    const top = ar.top + at.clientTop - (ay ? at.scrollTop : 0);
    const right = left + (ax ? at.scrollWidth : at.clientWidth);
    const bottom = top + (ay ? at.scrollHeight : at.clientHeight);
    const here = {
      left: s.overflowX !== "visible" ? Math.max(0, left - outer.left) : 0,
      right: s.overflowX !== "visible" ? Math.max(0, outer.right - right) : 0,
      top: s.overflowY !== "visible" ? Math.max(0, top - outer.top) : 0,
      bottom: s.overflowY !== "visible" ? Math.max(0, outer.bottom - bottom) : 0,
    };
    if (
      !clip ||
      (Object.values(here).some((a) => a >= 0.5) &&
        !Object.values(cut).some((a) => a >= 0.5))
    ) {
      clip = at;
    }
    for (const side of ["left", "top", "right", "bottom"] as const) {
      cut[side] = Math.max(cut[side], here[side]);
    }
  }
  const words = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  const walker = document.createTreeWalker(carrier, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text) || !node.data.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const wr of range.getClientRects()) {
      if (!wr.width || !wr.height) continue;
      words.left = Math.min(words.left, wr.left);
      words.top = Math.min(words.top, wr.top);
      words.right = Math.max(words.right, wr.right);
      words.bottom = Math.max(words.bottom, wr.bottom);
    }
  }
  const over: MarkSides =
    words.left < Infinity
      ? {
          left: Math.max(0, inner.left - words.left),
          right: Math.max(0, words.right - inner.right),
          top: Math.max(0, inner.top - words.top),
          bottom: Math.max(0, words.bottom - inner.bottom),
        }
      : { left: 0, top: 0, right: 0, bottom: 0 };
  return {
    ...base,
    carrier: name(carrier),
    offset: byBorder ? null : style.outlineOffset,
    mark: outer,
    clip: clip ? name(clip) : null,
    cut,
    over,
  };
}

/** Horizontal overflow (`scrollWidth - clientWidth`) of the nearest scrolling ancestor. */
export function scrollSpill(section: Element): number {
  for (
    let at = section.parentElement;
    at && at !== document.body;
    at = at.parentElement
  ) {
    const o = getComputedStyle(at).overflowX;
    if (o === "auto" || o === "scroll") return at.scrollWidth - at.clientWidth;
  }
  return 0;
}

/** Client bounding box of `el`. */
export function elementBox(el: Element): Box {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
}

/** Scroll `el` to the viewport center immediately. */
export function scrollCenterInstant(el: Element): void {
  el.scrollIntoView({ block: "center", behavior: "instant" });
}

/** Whether `el` currently matches `:focus-within`. */
export function isFocusWithin(el: Element): boolean {
  return el.matches(":focus-within");
}
