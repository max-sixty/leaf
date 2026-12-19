/* Where key chips stand. Each chip stands in a seat, a box anchored to the target the
   chip names (readings/target-paint-geometry.js, `paintHomes`, with nothing cutting
   it), so the browser carries the chip with every scroll that moves its target, and no
   scroll writes it. A placement pass seats chips where the room around their targets
   puts them at rest; a scroll leaves each chip riding where it was seated, hidden once
   its target is out of sight, and the pass seats them again once the scroll settles. A
   chip the window's edge or the chrome holds in, or one naming a control on the fixed
   chrome, stands where the window holds it, so a scroll leaves it in place.

   A chip stacks under the chrome it keeps clear of, so one riding a scroll
   slides beneath them as the page does, unless its target stacks at or above that
   level, in a surface standing over the page, where the chip stands above every
   surface instead (chrome.css, `.lf-key-chips`).

   A layer of chips is a view (`chipSeats`): it binds a seat to each chip its reading
   holds, by the chip's key, and draws the seat in the home the last placement stood it
   in, or otherwise in an unseen box at the layer's corner (`.lf-paint-unplaced`), where
   a seat the reading has just brought waits to be measured and a seat whose target is
   far waits to come near. The layer's one Mount measures what the view drew once the
   draw has committed, the box each chip takes with its seat where it stands
   (`chipBox`), and places the seats through the layer's `paintHomes`, writing only their
   styles; one its placement found no room for stands hidden. The view, the measuring
   and the placing all run in the microtasks of the task that changed the reading, so
   a chip stands where it belongs in the frame that first shows it. */
import { Component, Html, Schema, UiAtom } from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import { drawStands, type paintHomes } from "../target-paint-geometry.js";
import { CHROME_LEVEL, stackLevel } from "../../dom/geometry.js";
import { contents } from "../../lib/effect-helpers.js";
import type { Box } from "../../base/box.js";

let chipLevel = 0;
/** The plane a chip naming `target` stacks in: over every surface where its target
 *  stands in one, else under the chrome with the page. */
const chipPlane = (target: Element | null) => {
  chipLevel ||=
    CHROME_LEVEL +
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--lf-z-page-hints"),
    );
  return !target || stackLevel(target) >= chipLevel ? "chrome" : "page";
};

/** The box the chip in `seat` takes with the seat standing at `at`, read off where both
 *  stand now. */
export function chipBox(seat: Element, at: { left: number; top: number }) {
  const element = seat.firstElementChild;
  if (!(element instanceof HTMLElement)) throw new Error("A chip's seat holds no chip");
  const chip = element.getBoundingClientRect();
  const own = seat.getBoundingClientRect();
  return new DOMRect(
    at.left + chip.left - own.left,
    at.top + chip.top - own.top,
    chip.width,
    chip.height,
  );
}

/** The seat of `key` as its layer's placement stands it (`paintHomes`' `place`): its
 *  chip at `box`, measured as `start` with the seat at `at`, beside `target`, or where
 *  the window holds it where it is `held`, and hidden where it is `withheld` for want of
 *  room. */
export const chipItem = ({
  key,
  target,
  at,
  start,
  box,
  held,
  withheld,
}: {
  key: string;
  target: Element | null;
  at: { left: number; top: number };
  start: Box;
  box: Box;
  held: boolean;
  withheld: boolean;
}) => ({
  node: key,
  target: held ? null : target,
  plane: chipPlane(target),
  cut: false,
  rect: { left: at.left + box.left - start.left, top: at.top + box.top - start.top },
  style: { visibility: withheld ? "hidden" : "" },
});

/** Whether `seat` stands in a home its layer's placement stood it in, rather than
 *  waiting at the layer's corner. */
export const homed = (seat: Element | null): seat is HTMLElement =>
  seat instanceof HTMLElement && !seat.closest(".lf-paint-unplaced");

/** The seats of a layer of chips, which its view draws inside the layer (the header):
 *  one bound to each of `faces`, by its `key`, drawing the chip `chip` draws for it, in
 *  its home among `homes`' stands or else at the layer's corner. */
export function chipSeats<F extends { readonly key: string }>(
  name: string,
  homes: ReturnType<typeof paintHomes>,
  face: Schema.Codec<F>,
  chip: (h: Html.H<never>, face: F) => View.Content<never>,
) {
  const Seat = Html.component({
    name: `${name}.seat`,
    props: face,
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) =>
      h.span
        .class("lf-chip-seat")
        .onMount(homes.Stand({ key: h.props.key }))
        .children(chip(h, h.props)),
  });
  const Homes = UiAtom.share(homes.atom, { name: `${name}.homes` });
  return Html.component({
    name: `${name}.seats`,
    props: Schema.Struct({ faces: Schema.Array(face) }),
    model: Schema.Null,
    message: Schema.Never,
    reads: { homes: Homes },
    children: ($) => {
      const faces = new Map($.props.faces.map((one) => [one.key, one]));
      return {
        seats: Component.childMany(Seat, {
          keys: [...faces.keys()],
          props: (key) => faces.get(key)!,
        }),
      };
    },
  }).make({
    init: () => null,
    update: {},
    view: (h) => {
      const stood = new Set(h.reads.homes.flatMap(({ boxes }) => boxes));
      return contents(h, [
        ...drawStands(h, h.reads.homes, (key) => h.children.seats(key), homes.Stand),
        h.div
          .key("unplaced")
          .class("lf-paint-unplaced")
          .children(
            h.props.faces.flatMap(({ key }) =>
              stood.has(key) ? [] : [h.children.seats(key)],
            ),
          ),
      ]);
    },
  });
}
