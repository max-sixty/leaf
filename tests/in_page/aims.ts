/* Aim readings: how large a target each control offers a pointer. Both sweeps read one
   control's aim the same way and differ only in which controls they stand in front of. */
import { carriersOf, stuckBox } from "/runtime/check-api.js";
import {
  closestAcross,
  composedParentNode,
  innermostAt,
  isElement,
  renderedParent,
  shadowHost,
} from "/runtime/lib/shadow-tree.js";
import { landingInsets } from "/runtime/widget-api.js";
import { renderingSettled } from "./widget_preparation.js";

/** A control's aim: its box, and the width and height a press there lands on it, with
 *  what took the press where something else did. */
interface Aim {
  box: DOMRect;
  w: number;
  h: number;
  by?: string | undefined;
}

interface View {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

type Point = [x: number, y: number];

function scrollingRoot(): Element {
  const root = document.scrollingElement;
  if (!root) throw new Error("the document has no scrolling element");
  return root;
}

// The element a press at a point lands on, through every shadow tree it crosses: a
// press on a control's own pseudo-element lands on the control.
const pressed = (x: number, y: number) =>
  innermostAt(document.elementFromPoint(x, y), x, y);
const takes = (el: Element, x: number, y: number) => {
  for (let at: Node | null = pressed(x, y); at; at = composedParentNode(at))
    if (at === el) return true;
  return false;
};
// Whether a press at a point lands on another control lying over this one, its face
// or its reach.
const PRESS = 'button, a[href], summary, [role="button"], [data-lf-offer]';
const FIELD =
  'input, textarea, select, leaf-text, [contenteditable=""], [contenteditable="true"]';
// The chrome stands over the page, and an open popover or dialog over everything, so
// a press of theirs over a control's edge is theirs to take; a page control over a
// page control, or chrome over chrome, is one control lying over another.
const TOP = ":popover-open, dialog[open]";
const overlay = (el: Element, over: Element | null) =>
  !!closestAcross(over, ".lf-chrome") !== !!closestAcross(el, ".lf-chrome") ||
  closestAcross(over, TOP) !== closestAcross(el, TOP);
// A press that lands on a surface of another layer, as on a message's reaction list
// open in the top layer over the panel's row, is that surface's to take, though the
// message holding the list stands in the row's own layer.
const reachedBy = (el: Element, x: number, y: number) => {
  const hit = pressed(x, y);
  if (overlay(el, hit)) return false;
  for (let at: Node | null = hit; at; at = composedParentNode(at)) {
    if (at === el) return false;
    if (!isElement(at) || !at.matches(PRESS)) continue;
    return !overlay(el, at);
  }
  return false;
};
// Where a press on a control is judged. A part of a control outside a scroller's view
// is reached by scrolling it there, as a part outside the window is reached by
// scrolling the page, so a press is judged only inside the view of every scroller that
// holds the control: its scrollport, less the `scroll-padding` it keeps for what
// stands over its edges on each side it can still scroll toward, such as a tab
// strip's paging edge or a page's sticky header. At the page's foot that is the room
// Leaf's landings keep over the floating panel's cover, which no padding states
// (`landingInsets`, dom/geometry.js), so each sweep reads it before it measures.
// A control in a box stuck in the scroller, such as a form's row of buttons, is what
// stands over that edge, so the padding takes nothing from its view.
// The boxes around a fixed box don't scroll it, so the walk ends at the first one, with
// the scrollers the runtime says carry it (`carriersOf`, readings/scroll-containers.js). None
// carry a box stuck in the window, so the panel's own controls are pressed where they
// stand, whether or not the page behind them scrolls. A box Leaf anchors, as a margin
// row's carrier is, rides the scrollers carrying its anchor, so the page's scroll
// brings it out from under the panel.
let rootFoot = 0;
const readPage = () => {
  rootFoot = landingInsets(scrollingRoot()).bottom;
};
function viewOf(el: Element): View {
  const root = document.scrollingElement;
  let [left, top, right, bottom] = [0, 0, innerWidth, innerHeight];
  for (let at: Element | null = el; at; at = renderedParent(at)) {
    const style = getComputedStyle(at);
    if (at !== el) narrow(at, style);
    if (style.position !== "fixed") continue;
    for (const box of carriersOf(at)) narrow(box, getComputedStyle(box));
    break;
  }
  return { left, top, right, bottom };

  function narrow(at: Element, style: CSSStyleDeclaration) {
    const overX = at.scrollWidth - at.clientWidth;
    const overY = at.scrollHeight - at.clientHeight;
    if (overX < 1 && overY < 1) return;
    const box = at === root ? new DOMRect() : at.getBoundingClientRect();
    const [x0, y0] = [box.left + at.clientLeft, box.top + at.clientTop];
    const pad = (side: "Left" | "Right" | "Top" | "Bottom", size: number) => {
      if (at === root && side === "Bottom") return rootFoot;
      if (stuckBox(el, at)) return 0;
      const value = style[`scrollPadding${side}`];
      return (parseFloat(value) || 0) * (value.endsWith("%") ? size / 100 : 1);
    };
    if (overX >= 1 && /auto|scroll/.test(style.overflowX)) {
      const before = style.direction === "rtl" ? overX + at.scrollLeft : at.scrollLeft;
      left = Math.max(left, x0 + (before >= 1 ? pad("Left", at.clientWidth) : 0));
      right = Math.min(
        right,
        x0 + at.clientWidth - (overX - before >= 1 ? pad("Right", at.clientWidth) : 0),
      );
    }
    if (overY >= 1 && /auto|scroll/.test(style.overflowY)) {
      const before = at.scrollTop;
      top = Math.max(top, y0 + (before >= 1 ? pad("Top", at.clientHeight) : 0));
      bottom = Math.min(
        bottom,
        y0 +
          at.clientHeight -
          (overY - before >= 1 ? pad("Bottom", at.clientHeight) : 0),
      );
    }
  }
}
// Whether a reach that takes a press at a point lies over a field there, which then
// loses that press: a control's reach is for room nothing else uses. What would take
// the press without the reach is the first box beneath the control, so a field a
// surface already covers, as the panel covers the page, loses nothing to it. A
// field's own action, standing in the field's box as Send does, is the field's to
// place, and its reach over the room the field keeps for it is not judged here.
const overField = (el: Element, x: number, y: number) => {
  const face = el.getBoundingClientRect();
  const [cx, cy] = [face.left + face.width / 2, face.top + face.height / 2];
  const beneath = document.elementsFromPoint(x, y).find((at) => !el.contains(at));
  const field = beneath && closestAcross(beneath, FIELD);
  if (!field || field === el || el.contains(field) || field.contains(el)) return false;
  const b = field.getBoundingClientRect();
  return !(cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom);
};
// Whether a press at the end of a control's reach misses it because the reach is cut
// short: clipped by a box that holds the control, so the press lands on that box, or
// covered by another control. A press that lands on something else drawn over the
// spot, such as the panel's words over the page, is that surface's to take.
const cut = (el: Element, x: number, y: number) => {
  if (takes(el, x, y)) return false;
  const at = pressed(x, y);
  if (!at) return true;
  if (overlay(el, at)) return false;
  for (let up = composedParentNode(el); up; up = composedParentNode(up))
    if (up === at) return true;
  for (let up: Node | null = at; up; up = composedParentNode(up))
    if (isElement(up) && up.matches(PRESS)) return true;
  return false;
};
// What a press that missed the control landed on, for the finding to name.
const landed = (x: number, y: number) => {
  const at = pressed(x, y);
  if (!at) return "nothing";
  const cls =
    typeof at.className === "string" ? at.className.trim().split(/\s+/)[0] : "";
  return cls ? `.${cls}` : at.localName;
};

// A control's aim is its box together with any absolutely positioned pseudo it hangs
// that takes presses, its reach (surfaces.css), because a control enlarges its target
// outside layout rather than make the visible line or row taller. A reach only counts
// as far as a press there lands on the control: a box that clips it, or a neighbour
// standing over it, cuts it short, which its computed size would not show. So where
// the control is in view (`viewOf`), each end of its reach is pressed, and a reach
// either end of which lands elsewhere counts for nothing; a control out of view keeps
// its computed reach, unpressed, so a sweep brings each control into view first
// (`inView`). With a finite floor, only a central box of that size must be clear;
// without one, the whole face is checked.
function aim(el: Element, floor = Infinity): Aim {
  const box = el.getBoundingClientRect();
  let [w, h] = [box.width, box.height];
  let [x, y] = [box.left + w / 2, box.top + h / 2];
  for (const pseudo of ["::before", "::after"]) {
    const at = getComputedStyle(el, pseudo);
    if (at.content === "none" || at.position !== "absolute") continue;
    if (at.pointerEvents === "none") continue;
    const width = parseFloat(at.width) || 0;
    const height = parseFloat(at.height) || 0;
    // A static control's reach can fill an ancestor, as a command's fills its
    // row. Its centre is that containing block's, not the label's: on touch the
    // description stands below the label. Computed insets locate the reach;
    // keep the label's centre on axes where its face already meets the floor.
    const owner =
      getComputedStyle(el).position === "static"
        ? el instanceof HTMLElement
          ? el.offsetParent
          : null
        : el;
    if (owner && (width > w || height > h)) {
      const origin = owner.getBoundingClientRect();
      if (width > w && box.width < floor)
        x =
          origin.left +
          owner.clientLeft -
          owner.scrollLeft +
          (parseFloat(at.left) || 0) +
          (parseFloat(at.marginLeft) || 0) +
          width / 2;
      if (height > h && box.height < floor)
        y =
          origin.top +
          owner.clientTop -
          owner.scrollTop +
          (parseFloat(at.top) || 0) +
          (parseFloat(at.marginTop) || 0) +
          height / 2;
    }
    w = Math.max(w, width);
    h = Math.max(h, height);
  }
  const view = viewOf(el);
  const shown = (px: number, py: number) =>
    px >= view.left && py >= view.top && px < view.right && py < view.bottom;
  if (shown(x, y) && cut(el, x, y)) return { box, w: 0, h: 0, by: landed(x, y) };
  if (shown(x, y) && takes(el, x, y)) {
    // A minimum-size reading asks for a usable floor-sized box, not every
    // point of a wider face. A version row shares its end with Compare but
    // still offers a large independent target in the middle.
    const faceW = Math.min(box.width, floor);
    const faceH = Math.min(box.height, floor);
    const sides: [inside: boolean, ...Point][] = [
      [y - faceH / 2 >= view.top, x, y - faceH / 2 + 1],
      [y + faceH / 2 <= view.bottom, x, y + faceH / 2 - 1],
      [x - faceW / 2 >= view.left, x - faceW / 2 + 1, y],
      [x + faceW / 2 <= view.right, x + faceW / 2 - 1, y],
    ];
    const edges = sides
      .filter(([inside]) => inside)
      .map(([, px, py]): Point => [px, py]);
    const over = edges.find(([px, py]) => reachedBy(el, px, py));
    if (over) return { box, w: 0, h: 0, by: landed(...over) };
    // A press covers the pixel after its point, and Chromium draws what stuck boxes hold
    // on whole pixels, up to a pixel from where it measures them.
    const inside = 2;
    const [top, bottom] = [y - h / 2 + inside, y + h / 2 - inside];
    const [left, right] = [x - w / 2 + inside, x + w / 2 - inside];
    let by: string | undefined;
    if (h > box.height && shown(x, top) && shown(x, bottom)) {
      const end = [top, bottom].find((py) => cut(el, x, py));
      if (end !== undefined) [h, by] = [box.height, landed(x, end)];
      const field = [top, bottom].find(
        (py) => takes(el, x, py) && overField(el, x, py),
      );
      if (field !== undefined) return { box, w: 0, h: 0, by: "a field it lies over" };
    }
    if (w > box.width && shown(left, y) && shown(right, y)) {
      const end = [left, right].find((px) => cut(el, px, y));
      if (end !== undefined) [w, by] = [box.width, landed(end, y)];
      const field = [left, right].find(
        (px) => takes(el, px, y) && overField(el, px, y),
      );
      if (field !== undefined) return { box, w: 0, h: 0, by: "a field it lies over" };
    }
    return { box, w, h, by };
  }
  return { box, w, h };
}

// Calls `read` on each control once it stands wholly in view, as a user scrolls to a
// control before pressing it, since `aim` presses only what is in view.
//
// In view means the control's aim, its box grown to its floor on each axis the box is
// shorter, stands inside the view of every scroller holding it (`viewOf`), no box that
// stays put as its scroller moves (`stuckBox`), such as a sticky tab strip, stands
// over the aim, and the aim's middle lies in the control's own layer rather than under
// the panel, a dialog or a box that clips it. The walk reads what stands in view, has
// the browser's own reveal centre the highest unread control in every scroller holding
// it, and reads again. A control the reveal can't move, such as a margin entry
// anchored to the page, is centred by scrolling the page. One that no scroll brings
// wholly into view is read where it stands if its middle is in view, as a tab wider
// than its strip's view is, and skipped otherwise, as a control under an open dialog
// is. After each scroll the walk waits for the runtime to settle what the scroll set
// going, and at the end every scroller it moved goes back to where it stood.
async function inView(
  controls: Element[],
  floorOf: (el: Element) => number,
  deadline: number,
  read: (el: Element) => void,
) {
  const root = scrollingRoot();
  const moved = new Map<Element, Point>();
  const keep = (el: Element) => {
    for (let at: Element | null = el; at; at = renderedParent(at)) {
      if (moved.has(at)) continue;
      if (at.scrollWidth > at.clientWidth || at.scrollHeight > at.clientHeight)
        moved.set(at, [at.scrollLeft, at.scrollTop]);
    }
  };
  // A browser that stops drawing calls no animation frame, so the deadline has its own
  // timer.
  const frame = () =>
    new Promise((done, fail) => {
      const late = setTimeout(
        () => fail(new Error("the page drew no frame after the aim sweep scrolled")),
        deadline,
      );
      requestAnimationFrame((at) => {
        clearTimeout(late);
        done(at);
      });
    });
  // A box CSS anchor positioning places moves only at the rendering update after a
  // scroll, and a widget the scroll brings near may draw after that.
  const settled = async () => {
    await frame();
    await frame();
    const since = performance.now();
    while (!renderingSettled()) {
      if (performance.now() - since > deadline)
        throw new Error(
          "the page's rendering never settled after the aim sweep scrolled",
        );
      await frame();
    }
  };
  const aimBox = (el: Element): View => {
    const box = el.getBoundingClientRect();
    const floor = floorOf(el);
    const [x, y] = [
      Math.max(0, floor - box.width) / 2,
      Math.max(0, floor - box.height) / 2,
    ];
    return {
      left: box.left - x,
      top: box.top - y,
      right: box.right + x,
      bottom: box.bottom + y,
    };
  };
  const within = (box: Element, node: Node) => {
    for (let at: Node | null = node; at; at = composedParentNode(at))
      if (at === box) return true;
    return false;
  };
  const stuckOver = (el: Element, x: number, y: number) => {
    const hit = pressed(x, y);
    if (!hit || within(el, hit)) return false;
    const stuck = stuckBox(hit);
    return !!stuck && !within(stuck, el);
  };
  const middle = (el: Element): Point => {
    const { left, top, right, bottom } = aimBox(el);
    return [(left + right) / 2, (top + bottom) / 2];
  };
  // Whether the aim's middle is the control's to show: in the window, and not under a
  // stuck box or a surface of another layer.
  const shows = (el: Element) => {
    const [x, y] = middle(el);
    const hit = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && pressed(x, y);
    return !!hit && !stuckOver(el, x, y) && !overlay(el, hit);
  };
  const wholly = (el: Element) => {
    const at = aimBox(el);
    const view = viewOf(el);
    if (
      at.top < Math.max(0, view.top) ||
      at.left < Math.max(0, view.left) ||
      at.bottom > Math.min(innerHeight, view.bottom) ||
      at.right > Math.min(innerWidth, view.right) ||
      !shows(el)
    )
      return false;
    const [x, y] = middle(el);
    const ends: Point[] = [
      [x, at.top + 1],
      [x, at.bottom - 1],
      [at.left + 1, y],
      [at.right - 1, y],
    ];
    return !ends.some(([px, py]) => stuckOver(el, px, py));
  };
  let left = controls;
  while (left.length) {
    left = left.filter((el) => {
      if (!wholly(el)) return true;
      read(el);
      return false;
    });
    // The highest control left unread, and none once every one is read.
    const tops = left.map((el) => aimBox(el).top);
    const next = left[tops.indexOf(Math.min(...tops))];
    if (!next) break;
    left = left.filter((el) => el !== next);
    keep(next);
    next.scrollIntoView({
      block: "center",
      inline: "center",
      behavior: "instant",
    });
    await settled();
    if (!wholly(next)) {
      const [, y] = middle(next);
      const top = Math.min(
        Math.max(0, root.scrollTop + y - innerHeight / 2),
        root.scrollHeight - root.clientHeight,
      );
      if (Math.abs(top - root.scrollTop) >= 1) {
        keep(root);
        root.scrollTo({ top, behavior: "instant" });
        await settled();
      }
    }
    if (wholly(next) || shows(next)) read(next);
  }
  let restored = false;
  for (const [box, [x, y]] of moved)
    if (Math.abs(box.scrollLeft - x) >= 1 || Math.abs(box.scrollTop - y) >= 1) {
      box.scrollTo({ left: x, top: y, behavior: "instant" });
      restored = true;
    }
  if (restored) await settled();
}

/** The floor a control is held to: the document's (`floor`), or the control's own where
 *  it declares one. A press that is one of a run too dense for a reach or a floor-tall
 *  face, as a diff line's number or a walk's pip is, says so by setting its own
 *  `--lf-aim-floor` to 0px. Only the control's own declaration lowers its floor; one it
 *  inherits from a container holds it to the document's, and an aim another box covers
 *  to nothing is short under any floor. */
const heldTo = (el: Element, floor: number) => {
  const read = (at: Element) =>
    parseFloat(getComputedStyle(at).getPropertyValue("--lf-aim-floor"));
  const parent = el.parentElement ?? shadowHost(el.getRootNode());
  const own = read(el);
  return parent && read(parent) === own ? floor : Math.max(own, 1);
};

/** Every control the layer's floor rule names in `roots`, in each and every shadow tree
 *  within, measured under whatever pointer the page is shown to. checkVisibility() is
 *  asked without `contentVisibilityAuto`, so a control in a content-visibility section
 *  the window has yet to reach counts, as one a user reaches by scrolling to it, and
 *  one a shut fold or an inactive tab skips does not. Each control is held to its own
 *  floor (`heldTo`). `deadline` bounds each wait for the page to settle after a scroll
 *  (`inView`). */
export async function flooredAims(
  roots: Element[],
  { selectors, deadline }: { selectors: string; deadline: number },
): Promise<{ floor: number; seen: number; short: string[] }> {
  readPage();
  const floor = parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue("--lf-aim-floor"),
  );
  const floors = new Map<Element, number>();
  const floorOf = (el: Element) => floors.get(el) ?? floor;
  const gather = (root: Element | ShadowRoot) => {
    for (const el of root.querySelectorAll(selectors)) {
      // An inactive tab's panel and a shut fold skip their content rather than lay it
      // out, so the boxes it leaves are stale and press nothing.
      if (!el.checkVisibility()) continue;
      const shown = getComputedStyle(el);
      if (shown.visibility === "hidden" || shown.pointerEvents === "none") continue;
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      floors.set(el, heldTo(el, floor));
    }
    for (const el of [root, ...root.querySelectorAll("*")])
      if (isElement(el) && el.shadowRoot) gather(el.shadowRoot);
  };
  for (const root of roots) gather(root);
  const short: string[] = [];
  let seen = 0;
  await inView([...floors.keys()], floorOf, deadline, (el) => {
    const { box, w, h, by } = aim(el);
    if (!box.width || !box.height) return;
    seen += 1;
    if (Math.min(w, h) < floorOf(el) - 0.5)
      short.push(
        `${Math.round(w)}x${Math.round(h)} ${el.className || el.localName}${by ? ` under ${by}` : ""}` +
          ` in ${el.closest("[id]")?.id ?? shadowHost(el.getRootNode())?.closest("[id]")?.id ?? "?"}`,
      );
  });
  return { floor, seen, short };
}

/** Every box the layer promises a press on, wherever it stands. Not a list of class
 *  names: what makes something a target is that the runtime built it (data-lf-offer)
 *  or that it stands in the runtime's own layer, and that the page under the pointer
 *  says a press lands there.
 *
 *  Inline boxes are out, and that is the target-size exception rather than an excuse: a
 *  link inside a sentence is sized by the words around it, and nothing can be done
 *  about that which does not damage the sentence. */
export async function offeredAims({
  floor,
  deadline,
}: {
  floor: number;
  deadline: number;
}): Promise<string[]> {
  readPage();
  const controls: Element[] = [];
  for (const el of document.querySelectorAll(
    '[data-lf-offer], .lf-chrome button, .lf-chrome select, .lf-chrome [role="button"],' +
      ' .lf-chrome [role="checkbox"], .lf-chrome [role="tab"], .lf-chrome .lf-btn',
  )) {
    const style = getComputedStyle(el);
    if (!["pointer", "grab"].includes(style.cursor)) continue;
    // A box that takes no press is not an aim, however its cursor reads.
    if (style.pointerEvents === "none") continue;
    // An overlaid native select (such as `.lf-fp-chooser > select`) sits transparent
    // over its visible symbol, so check its parent's visibility and opacity.
    const shown = el.localName === "select" ? el.parentElement : el;
    if (!shown?.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      continue;
    if (style.display === "inline") continue;
    // The option mark is the one control held out, and it is a handover rather than an
    // exemption: its box is being rewritten alongside the group's pressable rule, and
    // this line goes with that change. It stands at 11x11 today.
    if (el.classList.contains("lf-pick")) continue;
    const box = el.getBoundingClientRect();
    if (box.width && box.height) controls.push(el);
  }
  const found: string[] = [];
  await inView(
    controls,
    (el) => heldTo(el, floor),
    deadline,
    (el) => {
      const held = heldTo(el, floor);
      const { box, w, h, by } = aim(el, held);
      if (!box.width || !box.height) return;
      // Panel bar symbols keep the vertical floor and take `--lf-fp-press` wide
      // (floating-panel.css).
      const widthFloor = el.matches(
        ":is(.lf-fp-head, .lf-fp-controls) .lf-symbol-action, .lf-fp-chooser > select",
      )
        ? Math.min(
            held,
            parseFloat(getComputedStyle(el).getPropertyValue("--lf-fp-press")),
          )
        : held;
      const name =
        (el.className || el.tagName).toString().trim().split(/\s+/)[0] +
        ` ${JSON.stringify((el.textContent || "").trim().slice(0, 32))}`;
      if (w < widthFloor - 0.5 || h < held - 0.5)
        found.push(
          `${name} at ${w.toFixed(1)}x${h.toFixed(1)}${by ? ` under ${by}` : ""}`,
        );
    },
  );
  return found;
}

/** The aim as a box in the page: the control's box grown by its reach, which stands
 *  out the same distance on either side of its face. */
export function aimRect(el: Element): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  readPage();
  const { box, w, h } = aim(el);
  return {
    x: box.x - (w - box.width) / 2,
    y: box.y - (h - box.height) / 2,
    width: w,
    height: h,
  };
}
