// The arithmetic of a walk (`trail`, registry.json), and the pointer on a drawing of it.

import {
  Atom,
  Effect,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
  UiAtom,
} from "/vendor/effect-ui.js";
import { clamp } from "/runtime/lib/rect.js";
import { capitalized } from "/runtime/lib/text-format.js";

/** The place on the walk that every drawing of it shows, in miles from the start. It opens
 *  at the foot of the cables. Each drawing reads it and sets it, and none owns it. */
export const Place = UiAtom.share(Atom.make(6.93).pipe(Atom.keepAlive), {
  name: "half-dome/Place",
});

const [MI, FEET, ARRIVES, LEAVES] = [0, 3, 4, 5];

// The trail's row where `column` reaches `value`, mixed from the two beside it.
const rowAt = ({ trail }, column, value) => {
  const next = trail.findIndex((row) => row[column] >= value);
  if (next <= 0) return trail[next === 0 ? 0 : trail.length - 1];
  const [before, after] = [trail[next - 1], trail[next]];
  const part = (value - before[column]) / (after[column] - before[column] || 1);
  return before.map((from, i) => from + (after[i] - from) * part);
};

/** What the walk holds at `mi` miles: where on the map, how high, and the minutes after
 *  setting out at which the walker gets there. */
export const at = (walk, mi) => {
  const [miles, x, y, feet, minutes] = rowAt(walk, MI, mi);
  return { mi: miles, x, y, feet, minutes };
};

/** The miles walked `minutes` after setting out. A rest holds them where they are. */
export const milesAt = (walk, minutes) =>
  walk.trail.findLast((row) => row[ARRIVES] <= minutes && minutes <= row[LEAVES])?.[
    MI
  ] ?? rowAt(walk, ARRIVES, minutes)[MI];

export const length = ({ trail }) => trail.at(-1)[MI];
export const lasts = ({ trail }) => trail.at(-1)[ARRIVES];

/** The stop nearest `mi` miles. */
export const nearest = ({ stops }, mi) =>
  stops.reduce((best, stop) =>
    Math.abs(stop.mi - mi) < Math.abs(best.mi - mi) ? stop : best,
  );

/** A stop's name, which says so where the walk has been there before. */
export const named = ({ stops }, stop) =>
  capitalized(
    stops.find(({ name }) => name === stop.name) === stop
      ? stop.name
      : `${stop.name} again`,
  );

/** Where `mi` miles is, in words: the stop there, or the last one passed. */
export const whereabouts = (walk, mi) => {
  const stop = nearest(walk, mi);
  if (Math.abs(stop.mi - mi) < 0.03) return named(walk, stop);
  const top = walk.trail.reduce((best, row) => (row[FEET] > best[FEET] ? row : best));
  const passed = walk.stops.findLast((each) => each.mi < mi);
  return `Past ${passed.name}, going ${mi < top[MI] ? "up" : "down"}`;
};

/** The hours of the day that a start of `hour` spends on bare rock, from and to. */
export const onRock = (walk, hour) =>
  walk.bare.map((mi) => hour + at(walk, mi).minutes / 60);

/** An hour of the day, such as 5.5, on a clock face. */
export const clock = (hour) => {
  const minutes = Math.round(hour * 60);
  const h = Math.floor(minutes / 60) % 24;
  return `${h % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};

/** The hour that a start's four digits name, as `0730` names 7.5. */
export const hourOf = (start) =>
  Number(start.slice(0, 2)) + Number(start.slice(2)) / 60;

/** What a message `At` holds, which `Pointing` sends. */
export const At = { on: Schema.String, x: Schema.Number, y: Schema.Number };
const Pointed = UiSchema.TaggedEnum({ At });

/** The pointer's place on the element as parts of its width and height: as a mouse moves
 *  over it, and as a finger presses it and slides along. `on` names the element. */
export const Pointing = Mount.makeStream(
  "Pointing",
  { args: { on: Schema.String } },
  (element, { on }) =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        const signal = yield* Effect.abortSignal;
        const point = ({ clientX, clientY }) => {
          const box = element.getBoundingClientRect();
          const x = clamp((clientX - box.left) / box.width, 0, 1);
          const y = clamp((clientY - box.top) / box.height, 0, 1);
          Queue.offerUnsafe(queue, Pointed.At({ on, x, y }));
        };
        element.addEventListener("pointermove", point, { signal });
        element.addEventListener("pointerdown", point, { signal });
      }),
    ),
);
