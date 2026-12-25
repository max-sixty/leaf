/* What the widget and its stage both draw from: the page's state, as a string on the
 * widget's root, and everything read from it. Both ask here, so the reading is made once
 * for each state. */
import { HOUR } from "./clock.js";
import { holdsOf, lookHeld, looks, prepare, settle } from "./shore.js";

let known = null;
/** The data in hand. */
export const open = (shore) => (known = prepare(shore));

export const spell = ({ place, rules, corrections, chosen, pressed }) =>
  JSON.stringify({ place, rules, corrections, chosen, pressed });

const kept = new Map();
export function derive(key) {
  if (kept.has(key) && kept.get(key).known === known) return kept.get(key);
  if (!known) return null;
  const { place, rules, corrections, chosen: id, pressed } = JSON.parse(key);
  const all = settle(known, rules, corrections);
  const settled = all.at(place);
  const holds = holdsOf(known, pressed);
  const held = new Map(holds.map((hold) => [hold.id, hold]));
  const views = looks(known, settled, held);
  const good = views.filter((view) =>
    held.has(view.low.id) ? view.turn > known.now : view.ok && view.off > known.now,
  );
  // Every day she holds, wherever it is, so that none can be booked twice.
  const plans = holds.map((hold) => {
    const there = all.at(hold.id.split("/")[0]);
    const low = there.place.lows.find((other) => other.id === hold.id);
    const { arrive, off } = lookHeld(known, there, low, hold);
    return {
      id: hold.id,
      day: low.day,
      here: there === settled,
      place: there.place,
      from: arrive ?? low.ms - HOUR,
      to: off ?? low.ms + HOUR,
    };
  });
  // Unless she has pressed one, the day in view is the next she holds, else the next good one.
  const chosen =
    views.find(({ low }) => low.id === id) ??
    good.find(({ low }) => held.has(low.id)) ??
    good[0] ??
    views.find(({ turn }) => turn > known.now);
  const scene = {
    key,
    known,
    all,
    settled,
    views,
    holds,
    held,
    good,
    plans,
    left: good.filter((view) => (view.search ?? view).ok).length,
    chosen,
    // The low water itself, which stays put while the height is pulled.
    centre: chosen.low.ms,
  };
  if (kept.size > 8) kept.delete(kept.keys().next().value);
  kept.set(key, scene);
  return scene;
}
