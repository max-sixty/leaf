/* The hour the page is about: clock times, stretches of it, and sums over a stretch.
 * A time is a clock string, "14:07", and a stretch takes in `from` and stops at `to`. */

export const minuteOf = (time) => {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
};
export const clock = (minute) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

/** A stretch as the chart's `--show` command carries it, "14:07/14:19", and back:
 *  null for words that name none. */
export const spell = ({ from, to }) => `${from}/${to}`;
export const readStretch = (words) => {
  const [, from, to] = /^(\d\d:\d\d)\/(\d\d:\d\d)$/.exec(words) ?? [];
  return from && minuteOf(from) < minuteOf(to) ? { from, to } : null;
};

/** The stretch from `start` to `end`, in minutes, kept inside `hour`. */
export const within = (hour, start, end) => ({
  from: clock(Math.max(minuteOf(hour.from), start)),
  to: clock(Math.min(minuteOf(hour.to), end)),
});

/** How far along `hour` a time stands, from 0 to 1. */
export const along = (hour, time) =>
  (minuteOf(time) - minuteOf(hour.from)) / (minuteOf(hour.to) - minuteOf(hour.from));

/** Of a count for each minute from `start`, those in the stretch, added up. */
export const sumIn = (counts, start, { from, to }) =>
  counts
    .slice(minuteOf(from) - minuteOf(start), minuteOf(to) - minuteOf(start))
    .reduce((sum, count) => sum + count, 0);

const figures = new Intl.NumberFormat("en");
export const count = (n) => figures.format(n);
export const counted = (n, thing) => `${count(n)} ${thing}${n === 1 ? "" : "s"}`;
