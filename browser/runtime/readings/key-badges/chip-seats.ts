/* Where key chips stand. Each chip stands in a seat, a box anchored to the target the
   chip names (readings/target-paint-geometry.js, `paintSet`, with nothing cutting it), so the
   browser carries the chip with every scroll that moves its target, and no scroll
   writes it. A placement pass seats chips where the room around their targets puts
   them at rest; a scroll leaves each chip riding where it was seated, hidden once its
   target is out of sight, and the pass seats them again once the scroll settles. A
   chip the window's edge or the chrome holds in, or one naming a control on the fixed
   chrome, stands where the window holds it, so a scroll leaves it in place.

   A chip stacks under the chrome it keeps clear of, so one riding a scroll
   slides beneath them as the page does, unless its target stacks at or above that
   level, in a surface standing over the page, where the chip stands above every
   surface instead (chrome.css, `.lf-key-chips`).

   The seats draw each chip with the chip component they are given (`draw`): a seat
   holds one Effect UI root for as long as it stands, mounted into it by its first draw,
   which draws at once, and given props by each later one, which draws in Effect UI's
   flush, a microtask later (readings/effect-root.js), so a caller that measures what a
   later draw leaves waits with `afterDraw`. One root over every chip can't hold them,
   since a seat moves between the stands that carry it and out of the document while its
   target is far (`paintSet`). A seat's root closes as the seat goes. */
import { Cause, Effect, Exit, Scope } from "/vendor/effect-ui.js";
import { paintSet } from "../target-paint-geometry.js";
import { CHROME_LEVEL, stackLevel } from "../../dom/geometry.js";
import { keeps } from "../../lib/keeps.js";
import { mountRoot } from "../effect-root.js";
import type { Component, Html, Renderer } from "/vendor/effect-ui.js";
import type { Box } from "../../base/box.js";

type Chip<Props> = Component.Component<
  string,
  Props,
  object,
  never,
  never,
  never,
  Html.Elements,
  unknown
>;

let chipLevel = 0;
const plane = (target: Element | null) => {
  chipLevel ||=
    CHROME_LEVEL +
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--lf-z-page-hints"),
    );
  return !target || stackLevel(target) >= chipLevel ? "chrome" : "page";
};

let mounts = 0;

/** Mounts `chip` into `node`, an empty node the caller owns, drawn from `props` at
 *  once: its root, for later props, and what closes it. A chip that fails stands as an
 *  empty box and reports its failure. */
export function mountChip<Props>(chip: Chip<Props>, props: Props, node: Element) {
  const scope = Scope.makeUnsafe();
  const root: Renderer.Root<object, never, Props> = Effect.runSync(
    mountRoot(chip, props, node, {
      key: `chip-${++mounts}`,
      fallback: (failure, h) => {
        queueMicrotask(() => reportError(Cause.squash(failure.cause)));
        return h.span;
      },
    }).pipe(Scope.provide(scope)),
  );
  return { root, close: () => Effect.runSync(Scope.close(scope, Exit.void)) };
}

export function chipSeats<Props>(root: HTMLElement, chip: Chip<Props>) {
  const set = paintSet(root);
  const seats = new Map<unknown, HTMLSpanElement>(); // key → seat
  // seat → its chip's root
  const drawn = new Map<HTMLElement, ReturnType<typeof mountChip<Props>>>();

  // The seat for `key`, made where there is none, in the document so the chip it is
  // given can be read before it is seated.
  function seat(key: unknown) {
    let seat = seats.get(key);
    if (!seat) {
      seat = document.createElement("span");
      seat.className = "lf-chip-seat";
      seats.set(key, seat);
    }
    if (!seat.isConnected) root.append(seat);
    return seat;
  }

  function remove(seat: HTMLElement) {
    drawn.get(seat)?.close();
    drawn.delete(seat);
    seat.remove();
  }

  return {
    // The seat for `key`, its chip drawn from `props`.
    draw(key: unknown, props: Props) {
      const at = seat(key);
      const standing = drawn.get(at);
      if (standing) {
        standing.root.setProps(props);
        return at;
      }
      drawn.set(at, mountChip(chip, props, at));
      return at;
    },
    // The seat for `key`, if one is seated.
    seated(key: unknown) {
      const seat = seats.get(key);
      return seat?.isConnected ? seat : null;
    },
    // Hides every seat but those for `keys`, as a scroll holds the seats while
    // what they say changes: a typed letter leaves chips that no longer match, and a
    // command can leave reach. Hidden, a seat keeps its box, so the pass that seats it
    // again once the scroll settles reads its chip where it stands.
    keepOnly(keys: ReadonlySet<unknown>) {
      for (const [key, seat] of seats) {
        const visibility = keys.has(key) ? "" : "hidden";
        if (seat.style.visibility !== visibility) seat.style.visibility = visibility;
      }
    },
    // The box `seat`'s chip takes with the seat at `at`, read off where both stand.
    measure(seat: HTMLElement, at: { left: number; top: number }) {
      const element = seat.firstElementChild;
      if (!(element instanceof HTMLElement))
        throw new Error("A hint seat has no rendered chip");
      const chip = element.getBoundingClientRect();
      const own = seat.getBoundingClientRect();
      const box = new DOMRect(
        at.left + chip.left - own.left,
        at.top + chip.top - own.top,
        chip.width,
        chip.height,
      );
      return { chip: element, box };
    },
    // Stands each seat over `target` so its chip takes `box`, read as `start` with the
    // seat at `at`, or where the window holds it where it is `held` by the window's edge
    // or the chrome, and puts away every seat not among them. A seat placed `hidden`, as
    // a chip with no room is, stays withheld through the scroll after (`keepOnly`), which
    // hides seats of its own, until a placement shows it (`data-lf-withheld`, chrome.css).
    place(
      seated: readonly {
        seat: HTMLElement;
        target: Element | null;
        at: { left: number; top: number };
        start: Box;
        box: Box;
        held?: boolean;
        hidden?: boolean;
      }[],
    ) {
      set.place(
        seated.map(({ seat, target, at, start, box, held = false }) => ({
          node: seat,
          target: held ? null : target,
          plane: plane(target),
          cut: false,
          rect: {
            left: at.left + box.left - start.left,
            top: at.top + box.top - start.top,
          },
        })),
      );
      const kept = new Map(seated.map(({ seat, hidden = false }) => [seat, hidden]));
      for (const [key, seat] of seats) {
        const hidden = kept.get(seat);
        if (hidden === undefined) {
          seats.delete(key);
          remove(seat);
        } else {
          seat.style.removeProperty("visibility");
          keeps(seat, "data-lf-withheld", hidden ? "" : null);
        }
      }
    },
    clear() {
      set.clear();
      for (const seat of seats.values()) remove(seat);
      seats.clear();
    },
  };
}
