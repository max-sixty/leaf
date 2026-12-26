/* What tests/e2e/browser/margin/scrollers.spec.ts and its journeys namesake do inside the
   page: targets in scrollers, shadow trees and constrained boxes, each holding a
   contribution (contributions.ts, `standAt`), and where the row each one's controls
   stand in sits beside it; and the margin's passes (layout_passes.ts) over a scroll, a
   write or a layout a widget says changed. A test's own scripts reach a scenario's
   boxes through the window global the scenario names. */
import {
  type Registration,
  standAt,
  withdraw,
} from "../../dev/leaf_dev/in_page/contributions.js";
import {
  countPasses,
  layoutChanged,
  nextPass,
  passesCounted,
} from "../../dev/leaf_dev/in_page/layout_passes.js";

const frame = () => new Promise((done) => requestAnimationFrame(done));

const byQuery = (selector: string, scope: ParentNode = document) => {
  const element = scope.querySelector(selector);
  if (!element) throw new Error(`nothing matches ${selector}`);
  return element;
};

/** Stand controls named "<label>" on `target`, under the key `key`, whose one entry
 *  shares the key. */
const offer = (key: string, target: Element, label: string) =>
  standAt(key, { target }, { entries: [{ key, glyph: "!", label }] });

/** The row the controls of `registration`'s entry `key` stand in. */
const rowOf = (registration: Registration | null, key: string) => {
  const row = registration?.control(key, "margin")?.closest(".lf-margin-cluster");
  if (!row) throw new Error(`the margin drew no row for ${key}`);
  return row;
};

/** Whether a point at the middle of `row` hits it. */
const hitsMiddle = (row: Element) => {
  const r = row.getBoundingClientRect();
  return row.contains(
    document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2),
  );
};

type Deep = {
  host: HTMLElement;
  target: HTMLElement;
  inner: HTMLElement;
  wide: HTMLElement;
  margin: Registration;
  sideways: Registration;
};
let deep: Deep | null = null;
const deeply = () => {
  if (!deep) throw new Error("no shadow scroller stands");
  return deep;
};

/** A shadow tree first in `main`, holding a scroller `inner` with the target `#deep`
 *  in it, a narrow box `wide` scrolling `#side` sideways, and a third scroller with a
 *  slot `moved`; with `tree` "slotted", both targets are light children of the host
 *  slotted into their places. Each holds controls of its own, "deep controls" and
 *  "side controls". The test reaches the boxes as `window.__deep`. */
export function offerShadowScroller(tree: "shadow" | "slotted"): void {
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML =
    '<div id="inner" style="height: 100px; overflow: auto">' +
    '<div style="height: 40px"></div><p id="deep">Deep target</p>' +
    '<div style="height: 400px"></div></div>' +
    '<div id="wide" style="width: 100px; overflow: auto">' +
    '<div style="display: flex; width: 600px">' +
    '<p id="side" style="flex: none; width: 80px; margin: 0">Side</p>' +
    "</div></div>" +
    '<div style="height: 100px; overflow: auto">' +
    '<div style="height: 20px"></div><slot name="moved"></slot>' +
    '<div style="height: 400px"></div></div>';
  byQuery("main").prepend(host);
  const inShadow = (id: string) => {
    const element = root.getElementById(id);
    if (!(element instanceof HTMLElement))
      throw new Error(`no #${id} in the shadow tree`);
    return element;
  };
  const target = inShadow("deep");
  const side = inShadow("side");
  if (tree === "slotted")
    for (const [element, name] of [
      [target, "deep"],
      [side, "side"],
    ] as const) {
      const slot = document.createElement("slot");
      slot.name = name;
      element.replaceWith(slot);
      element.slot = name;
      host.append(element);
    }
  deep = {
    host,
    target,
    inner: inShadow("inner"),
    wide: inShadow("wide"),
    margin: offer("deep", target, "deep controls"),
    sideways: offer("side", side, "side controls"),
  };
  const { inner, wide } = deep;
  Object.assign(window, { __deep: { host, target, inner, wide } });
}

/** Where the deep target's row stands: its top less the target's, whether it is
 *  withheld, whether it stands wholly above its scroller's top, and whether a point at
 *  its middle hits it. */
export function deepPlace(): {
  offset: number;
  withheld: boolean;
  above: boolean;
  hit: boolean;
} {
  const { target, margin, inner } = deeply();
  const row = rowOf(margin, "deep");
  const r = row.getBoundingClientRect();
  return {
    offset: r.top - target.getBoundingClientRect().top,
    withheld: row.classList.contains("lf-withheld"),
    above: r.bottom <= inner.getBoundingClientRect().top + 1,
    hit: hitsMiddle(row),
  };
}

/** Whether the side target's row is withheld. */
export function sideWithheld(): boolean {
  return rowOf(deeply().sideways, "side").classList.contains("lf-withheld");
}

type Position = "sticky" | "sticky-ancestor" | "fixed" | "fixed-scroller";
type Constrained = {
  host: HTMLElement;
  target: HTMLElement;
  position: Position;
  contribution: Registration;
};
let constrained: Constrained | null = null;
const constraint = () => {
  if (!constrained) throw new Error("no constrained target stands");
  return constrained;
};

/** A scroller first in `main` holding `#nonlinear-target`, which a sticky or fixed
 *  box carries as `position` says: the target itself, its ancestor `#constraint`, or
 *  the scroller; a fixed target leaves its scroller for the end of `main`. The target
 *  holds "Constrained controls". The case before, if any, is withdrawn and removed
 *  first. The test reaches the boxes as `window.__nonlinear`. */
export function offerConstrained(position: Position): void {
  if (constrained) {
    // The case before leaves its host, or its fixed target, and its row.
    withdraw("nonlinear");
    constrained.host.remove();
    constrained.target.remove();
  }
  const host = document.createElement("div");
  host.style.cssText = "height: 300px; width: 400px; overflow: auto";
  host.dataset["bound"] = "start";
  host.innerHTML =
    '<div style="height: 80px"></div>' +
    '<div id="constraint"><p id="nonlinear-target" ' +
    'style="height: 30px; margin: 0">Constrained passage.</p></div>' +
    '<div style="height: 700px"></div>';
  byQuery("main").prepend(host);
  const target = byQuery("p", host);
  const ancestor = byQuery("#constraint", host);
  if (!(target instanceof HTMLElement) || !(ancestor instanceof HTMLElement))
    throw new Error("the scroller holds no target");
  if (position === "sticky") ancestor.replaceWith(target);
  const box = {
    sticky: target,
    fixed: target,
    "sticky-ancestor": ancestor,
    "fixed-scroller": host,
  }[position];
  const fixed = position.startsWith("fixed");
  box.style.position = fixed ? "fixed" : "sticky";
  box.style.top = fixed ? "300px" : "0";
  if (fixed) {
    box.style.left = "180px";
    // Over the page's later positioned blocks, such as a diff's scroller, which would
    // otherwise paint over its top.
    box.style.zIndex = "1";
    document.body.style.minHeight = "2000px";
  }
  if (position === "fixed") {
    target.style.width = "300px";
    byQuery("main").append(target);
    host.remove();
  }
  constrained = {
    host,
    target,
    position,
    contribution: offer("nonlinear", target, "Constrained controls"),
  };
  Object.assign(window, { __nonlinear: { host, target, position } });
}

/** Where the constrained target's row stands: its top less the target's, its top, the
 *  target's top, whether a point at its middle hits it, and whether it is withheld. */
export function constrainedPlace(): {
  offset: number;
  top: number;
  target: number;
  hit: boolean;
  withheld: boolean;
} {
  const { target, contribution } = constraint();
  const row = rowOf(contribution, "nonlinear");
  const r = row.getBoundingClientRect();
  const t = target.getBoundingClientRect();
  return {
    offset: r.top - t.top,
    top: r.top,
    target: t.top,
    hit: hitsMiddle(row),
    withheld: row.classList.contains("lf-withheld"),
  };
}

/** Scroll the constrained case back, name its scroller `#constrained-host`, and paint
 *  the target `subject` and an outline `follower` on its row, for a trace of the
 *  compositor's frames. */
export function markConstrained(subject: string, follower: string): void {
  const { host, target, contribution } = constraint();
  host.scrollTop = 0;
  host.id = "constrained-host";
  target.style.background = subject;
  const cluster = rowOf(contribution, "nonlinear");
  if (!(cluster instanceof HTMLElement)) throw new Error("the row is no HTML element");
  cluster.style.outline = `6px solid ${follower}`;
  cluster.style.outlineOffset = "-6px";
}

let distant: { target: HTMLElement; contribution: Registration } | null = null;

/** `#distant-margin-target` at a top of `--target-y`, 123456.578125px to start with,
 *  in a 140000px space at the end of `main`, holding "Distant controls". */
export function offerDistant(): void {
  const space = document.createElement("div");
  space.style.cssText = "position: relative; height: 140000px";
  const target = document.createElement("p");
  target.id = "distant-margin-target";
  target.textContent = "A distant passage";
  target.style.cssText =
    "position: absolute; left: 40px; top: var(--target-y);" +
    "width: 300px; height: 30px; margin: 0";
  target.style.setProperty("--target-y", "123456.578125px");
  space.append(target);
  byQuery("main").append(space);
  distant = { target, contribution: offer("distant", target, "Distant controls") };
}

/** The tops of the distant target and its row. */
export function distantTops(): { target: number; row: number } {
  if (!distant) throw new Error("no distant target stands");
  return {
    target: distant.target.getBoundingClientRect().top,
    row: rowOf(distant.contribution, "distant").getBoundingClientRect().top,
  };
}

/** Whether the distant target's row stands at `top`. */
export function distantRowAt(top: number): boolean {
  return distantTops().row === top;
}

let paneDeep: { target: HTMLElement; margin: Registration } | null = null;

/** A shadow tree first in `#other-pane`'s body, holding a scroller `inner` with the
 *  target `#deep` in it, which holds "deep controls". The test reaches the scroller
 *  as `window.__deep.inner`. */
export function offerDeepInPane(): void {
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML =
    '<div id="inner" style="height: 100px; overflow: auto">' +
    '<div style="height: 40px"></div><p id="deep">Deep target</p>' +
    '<div style="height: 400px"></div></div>';
  byQuery("#other-pane > div").prepend(host);
  const target = root.getElementById("deep");
  if (!(target instanceof HTMLElement)) throw new Error("no #deep in the shadow tree");
  paneDeep = { target, margin: offer("deep", target, "deep controls") };
  Object.assign(window, { __deep: { inner: root.getElementById("inner") } });
}

/** How far the pane comment's row stands below `#pane-top`'s top, and the deep
 *  target's below its own, and whether neither row is withheld. */
export function paneAndDeep(): { pane: number; deep: number; shown: boolean } {
  if (!paneDeep) throw new Error("no deep target stands in the pane");
  const pane = byQuery('[data-lf-margin-for="pane-top"]');
  const row = rowOf(paneDeep.margin, "deep");
  const top = (a: Element, b: Element) =>
    a.getBoundingClientRect().top - b.getBoundingClientRect().top;
  return {
    pane: top(pane, byQuery("#pane-top")),
    deep: top(row, paneDeep.target),
    shown:
      !pane.classList.contains("lf-withheld") && !row.classList.contains("lf-withheld"),
  };
}

/** Scroll `box` through `tops`, each a top or "end" for its scroll height, letting two
 *  frames pass after each, and count the margin's passes meanwhile. */
export async function scrollPasses(
  box: Element,
  tops: readonly (number | "end")[],
): Promise<number> {
  countPasses();
  for (const top of tops) {
    box.scrollTop = top === "end" ? box.scrollHeight : top;
    await frame();
    await frame();
  }
  return passesCounted();
}

/** Scroll `#pane-top`'s scroller to `top`, letting two frames pass, and return how far
 *  the pane comment's row stood below its target before and after, and how many passes
 *  the margin made meanwhile. */
export async function scrollPaneTop(
  top: number,
): Promise<{ before: number; after: number; laidOut: number }> {
  const row = byQuery('[data-lf-margin-for="pane-top"]');
  const target = byQuery("#pane-top");
  const body = target.parentElement;
  if (!body) throw new Error("#pane-top stands in no scroller");
  const offset = () =>
    row.getBoundingClientRect().top - target.getBoundingClientRect().top;
  const before = offset();
  const laidOut = await scrollPasses(body, [top]);
  return { before, after: offset(), laidOut };
}

/** Scroll `code` to `top`, letting it end and two frames pass, and count the margin's
 *  passes meanwhile. */
export async function scrollCodePasses(code: Element, top: number): Promise<number> {
  countPasses();
  const ended = new Promise((done) =>
    code.addEventListener("scrollend", done, { once: true }),
  );
  code.scrollTop = top;
  await ended;
  await frame();
  await frame();
  return passesCounted();
}

/** Move `target` down by its `data-offset` rule, and say its layout changed. */
export function offsetTarget(target: Element): void {
  target.setAttribute("data-offset", "");
  layoutChanged(target);
}

/** Write `#behind`, in a closed tab, as a document there draws, then in a later task
 *  say the page's layout changed, and count the margin's passes until the pass that
 *  follows ends. */
export async function passesThroughClosedTabWrites(): Promise<number> {
  countPasses();
  const behind = byQuery("#behind");
  if (!(behind instanceof HTMLElement)) throw new Error("#behind is no HTML element");
  behind.classList.add("drawn");
  behind.style.marginTop = "120px";
  await new Promise((done) => setTimeout(done));
  const laidOut = nextPass();
  layoutChanged(document.body);
  await laidOut;
  return passesCounted();
}

/** Write the tab's title `title` with a count, as Questions' count fills it, then
 *  without, letting frames pass, and count the margin's passes meanwhile. */
export async function passesThroughTitleWrites(title: string): Promise<number> {
  countPasses();
  document.title = `(1) ${title}`;
  await frame();
  document.title = title;
  await frame();
  await frame();
  return passesCounted();
}

/** Redraw the page's drawing once a frame for twelve frames: a mark put in the `<svg>`
 *  itself for the last (`#drawing`), one put in a group for another (`#join`), and one
 *  restyled by class and by style (`#mark`). Count the margin's passes meanwhile. */
export async function passesThroughDrawnFrames(): Promise<number> {
  const drawing = byQuery("#drawing");
  const join = byQuery("#join");
  const mark = byQuery("#mark") as SVGElement;
  const circle = (r: number) => {
    const made = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    made.setAttribute("r", String(r));
    return made;
  };
  let last: Element | null = null;
  countPasses();
  for (let i = 0; i < 12; i++) {
    last?.remove();
    last = drawing.appendChild(circle(2 + i));
    join.replaceChildren(circle(3 + i));
    mark.classList.toggle("hot");
    mark.style.opacity = String(1 - i / 20);
    await frame();
  }
  await frame();
  await frame();
  return passesCounted();
}
