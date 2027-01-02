/* CANDIDATES `move` and `room`, for the maintainer to try and not to land: the corner of
   the window the floating panel stands in, folded or open.

   - `move`: the user drags the panel by its icon, its head line, its tab bar or the edge
     of its box, or presses `>`, and it stands in the corner it was let go nearest,
     on every page, until they move it again. `foot` is today's place.
   - `room`: until the user has moved it, the page's layout chooses: beside the reading
     column where a margin holds a card, else the first corner clear of the page's own
     fixed controls. It is read as the page loads and as the window changes size, never as
     the page scrolls or the panel opens.

   A corner at the window's top makes the panel grow down (box-motion.ts, `boxFlippedAtom`).
   Comments' cards on the page stay by their words wherever the panel stands. A phone's
   thread about words on the page keeps the end its subject leaves it (thread-place.ts). */
import { Atom, Schema } from "/vendor/effect-ui.js";
import {
  type AtomRead,
  createStateAtom,
  readAtom,
} from "../base/state-atom.js";
import { preference } from "../state/storage.js";
import { playMotion } from "../dom/motion.js";
import { inChrome } from "../base/ui-marks.js";

const SEATS = ["foot", "br", "tr", "tl", "bl"] as const;
export type Seat = (typeof SEATS)[number];
/** `side` is the margin beside the column, which only the layout chooses. */
type Stands = Seat | "side" | "side-left";
export const SEAT_NAMES: Record<Stands, string> = {
  foot: "Bottom middle",
  br: "Bottom right",
  tr: "Top right",
  tl: "Top left",
  bl: "Bottom left",
  side: "Beside the text",
  "side-left": "Beside the text",
};

const offered = (name: string) =>
  (document.documentElement.dataset["lfCandidate"] ?? "")
    .split(" ")
    .includes(name);

const keptSeat = preference({
  key: "lf-panel-seat",
  schema: Schema.NullOr(Schema.Literals(SEATS)),
  defaultValue: (): Seat | null => null,
});
const layoutSeat = createStateAtom<Stands>("foot");

/** Where the panel stands, or null where neither candidate is on. */
export const seatAtom = Atom.make((get): Stands | null =>
  offered("move") && get(keptSeat) !== null
    ? get(keptSeat)
    : offered("room")
      ? get(layoutSeat.atom)
      : offered("move")
        ? "foot"
        : null,
);
export const seatAtTop = (get: AtomRead) =>
  get(seatAtom)?.startsWith("t") ?? false;
export const movable = () => offered("move");

/** The next place round the window, and its name. */
export function stepSeat(set: (seat: Seat) => void) {
  const at = SEATS.indexOf((readAtom(seatAtom) ?? "foot") as Seat);
  const next = SEATS[(at + 1) % SEATS.length]!;
  set(next);
  return SEAT_NAMES[next];
}
export const seatPreference = keptSeat;

// ---------- the layout's choice ----------
const TILE = 64;
const CONTROLS =
  "a[href], button, input, select, textarea, summary, [role=button]";
function readLayout() {
  const root = document.documentElement;
  const { clientWidth: width, clientHeight: height } = root;
  const column = document.querySelector("[data-lf-layout-box].layout-column");
  if (column && width > 640) {
    layoutSeat.set(
      getComputedStyle(column).direction === "rtl" ? "side-left" : "side",
    );
    return;
  }
  // A control that scrolls by is passed in reading; one that stands there is pressed.
  const fixed = [...document.querySelectorAll<HTMLElement>(CONTROLS)]
    .filter((el) => !inChrome(el) && el.checkVisibility())
    .filter((el) => {
      if (root.scrollHeight <= height + 1) return true;
      for (let at: HTMLElement | null = el; at; at = at.parentElement)
        if (/fixed|sticky/.test(getComputedStyle(at).position)) return true;
      return false;
    })
    .map((el) => el.getBoundingClientRect());
  const clear = (["br", "tr", "bl", "tl"] as const).find((seat) => {
    const left = seat.endsWith("r") ? width - TILE - 16 : 0;
    const top = seat.startsWith("t") ? 0 : height - TILE - 16;
    return !fixed.some(
      (box) =>
        box.right > left &&
        box.left < left + TILE + 16 &&
        box.bottom > top &&
        box.top < top + TILE + 16,
    );
  });
  layoutSeat.set(width <= 640 ? "foot" : (clear ?? "br"));
}
export function followLayout() {
  if (!offered("room")) return () => {};
  const listening = new AbortController();
  const again = () => requestAnimationFrame(readLayout);
  again();
  addEventListener("resize", again, { signal: listening.signal });
  addEventListener("load", () => setTimeout(readLayout, 400), {
    signal: listening.signal,
  });
  return () => listening.abort();
}

// ---------- the drag ----------
// How far a press travels before it is a drag: a mouse's press hardly moves, and a
// finger's rolls.
const SLOP = { mouse: 4, touch: 10 };
const HANDLES = ".lf-fp-icon, .lf-fp-head, .lf-fp-controls, .lf-fp-row";
const PRESSES =
  "button, a, input, textarea, leaf-text, [contenteditable], [role=tab], .lf-fp-field";

/** Hears a drag of the panel at `host`, whose box is `card`: while it is held it follows
 *  the pointer, with the places it can stand drawn in the window, and let go it goes to
 *  the nearest. */
export function followDrag(
  host: HTMLElement,
  card: HTMLElement,
  set: (seat: Seat) => void,
  say: (words: string) => void,
) {
  if (!offered("move")) return () => {};
  const listening = new AbortController();
  const { signal } = listening;
  let held: {
    id: number;
    x: number;
    y: number;
    slop: number;
    icon: boolean;
  } | null = null;
  let marks: HTMLElement | null = null;
  const handle = (target: EventTarget | null) => {
    const at = target instanceof Element ? target : null;
    const icon = at?.closest(".lf-fp-icon");
    if (icon) return { icon: true };
    return at?.closest(HANDLES) && !at.closest(PRESSES)
      ? { icon: false }
      : null;
  };
  // Where the pointer chooses: the window's nearest corner, or the middle of its foot.
  const nearest = (x: number, y: number): Seat => {
    const { clientWidth: w, clientHeight: h } = document.documentElement;
    const top = y < h / 2;
    const folded = host.dataset["lfRest"] === "mark" && !host.dataset["lfOpen"];
    if (!top && !folded && w > 640 && Math.abs(x - w / 2) < w / 6)
      return "foot";
    return `${top ? "t" : "b"}${x < w / 2 ? "l" : "r"}`;
  };
  const show = (to: Seat) => {
    if (!marks) {
      marks = document.createElement("div");
      marks.className = "lf-chrome lf-fp-seats";
      marks.setAttribute("aria-hidden", "true");
      for (const seat of SEATS) {
        const mark = document.createElement("div");
        mark.dataset["seat"] = seat;
        marks.append(mark);
      }
      document.documentElement.append(marks);
    }
    for (const mark of marks.children)
      mark.toggleAttribute(
        "data-on",
        (mark as HTMLElement).dataset["seat"] === to,
      );
  };
  const end = () => {
    held = null;
    marks?.remove();
    marks = null;
    delete host.dataset["lfDragged"];
    host.style.removeProperty("translate");
  };
  host.addEventListener(
    "pointerdown",
    (event) => {
      const at =
        event.button === 0 && event.isPrimary ? handle(event.target) : null;
      if (!at) return;
      const slop = event.pointerType === "mouse" ? SLOP.mouse : SLOP.touch;
      held = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        slop,
        ...at,
      };
    },
    { signal },
  );
  addEventListener(
    "pointermove",
    (event) => {
      if (held?.id !== event.pointerId) return;
      const [x, y] = [event.clientX - held.x, event.clientY - held.y];
      if (host.dataset["lfDragged"] === undefined) {
        if (Math.hypot(x, y) < held.slop) return;
        host.dataset["lfDragged"] = "";
        host.setPointerCapture(event.pointerId);
      }
      host.style.translate = `${x}px ${y}px`;
      show(nearest(event.clientX, event.clientY));
    },
    { signal },
  );
  addEventListener(
    "pointerup",
    (event) => {
      if (held?.id !== event.pointerId) return;
      if (host.dataset["lfDragged"] === undefined) return end();
      // The click that ends a drag presses nothing.
      const swallow = (click: Event) => {
        click.stopImmediatePropagation();
        click.preventDefault();
      };
      addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(
        () => removeEventListener("click", swallow, { capture: true }),
        0,
      );
      const from = card.getBoundingClientRect();
      const to = nearest(event.clientX, event.clientY);
      end();
      set(to);
      say(SEAT_NAMES[to]);
      requestAnimationFrame(() => {
        const box = card.getBoundingClientRect();
        const x = to.endsWith("l")
          ? from.left - box.left
          : from.right - box.right;
        const y = to.startsWith("t")
          ? from.top - box.top
          : from.bottom - box.bottom;
        playMotion(
          host,
          [{ translate: `${x}px ${y}px` }, { translate: "0 0" }],
          {
            duration: 220,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          },
        );
      });
    },
    { signal },
  );
  addEventListener("pointercancel", end, { signal });
  addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || host.dataset["lfDragged"] === undefined)
        return;
      event.stopImmediatePropagation();
      end();
    },
    { capture: true, signal },
  );
  return () => {
    end();
    listening.abort();
  };
}
