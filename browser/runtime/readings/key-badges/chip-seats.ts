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

   The seats draw each chip synchronously in place through `paint` (`draw`), so a caller
   measures what `draw` leaves in the same turn with no microtask wait. A seat moves
   between the stands that carry it and out of the document while its target is far
   (`paintSet`). */
import { paintSet } from "../target-paint-geometry.js";
import { watchOwner } from "../../dom/arrivals.js";
import { CHROME_LEVEL, stackLevel } from "../../dom/geometry.js";
import { keeps } from "../../lib/keeps.js";
import type { Box } from "../../base/box.js";

let chipLevel = 0;
const plane = (target: Element | null) => {
  chipLevel ||=
    CHROME_LEVEL +
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--lf-z-page-hints"),
    );
  return !target || stackLevel(target) >= chipLevel ? "chrome" : "page";
};

// `paint(seat, props)` updates the chip inside `seat` synchronously from `props`.
export function chipSeats<Props>(
  root: HTMLElement,
  paint: (seat: HTMLElement, props: Props) => void,
) {
  const set = paintSet(root);
  const seats = new Map<unknown, HTMLSpanElement>(); // key → seat
  const watched = new Map<HTMLSpanElement, { target: Element; stop: () => void }>();

  function unwatch(seat: HTMLSpanElement) {
    const entry = watched.get(seat);
    if (!entry) return;
    watched.delete(seat);
    entry.stop();
  }
  function watchTarget(seat: HTMLSpanElement, target: Element | null) {
    const current = watched.get(seat);
    if (current?.target === target) return;
    unwatch(seat);
    if (!target) return;
    // If an anchored target leaves the document before the next paint frame (for
    // example during a revision patch), drop its seat immediately so CSS anchor
    // fallback never parks the stale chip off-screen for a frame.
    const stop = watchOwner(target, {
      disconnect() {
        if (watched.get(seat)?.target !== target) return;
        unwatch(seat);
        for (const [key, held] of seats)
          if (held === seat) {
            seats.delete(key);
            break;
          }
        seat.remove();
      },
    });
    watched.set(seat, { target, stop });
  }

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

  // Shows `seat` where `keys` holds its `key`, and hides it otherwise. Setting the
  // value the seat already holds is no write (lib/keeps.js), so a seat that stays
  // hidden or shown is never written.
  function show(
    seat: HTMLElement,
    key: unknown,
    keys: ReadonlySet<unknown> | undefined,
  ) {
    seat.style.visibility = !keys || keys.has(key) ? "" : "hidden";
  }

  return {
    // The seat for `key`, with its chip painted synchronously from `props`.
    draw(key: unknown, props: Props) {
      const at = seat(key);
      paint(at, props);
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
      for (const [key, seat] of seats) show(seat, key, keys);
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
    // Given the keys of the seats that show (`showing`), it hides every other as
    // `keepOnly` does, in the one write that settles each seat's visibility.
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
      showing?: ReadonlySet<unknown>,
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
      const kept = new Map(
        seated.map(({ seat, target, held = false, hidden = false }) => [
          seat,
          { target: held ? null : target, hidden },
        ]),
      );
      for (const [key, seat] of seats) {
        const state = kept.get(seat);
        if (state === undefined) {
          unwatch(seat);
          seats.delete(key);
          seat.remove();
        } else {
          watchTarget(seat, state.target);
          show(seat, key, showing);
          keeps(seat, "data-lf-withheld", state.hidden ? "" : null);
        }
      }
    },
    clear() {
      set.clear();
      for (const seat of seats.values()) {
        unwatch(seat);
        seat.remove();
      }
      seats.clear();
    },
  };
}
