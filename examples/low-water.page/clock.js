/* The coast's own clock. Every time on the page is Pacific time, whatever clock the
 * reader's machine keeps: the tide tables are printed in it, and so is a school day. */

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** The nth Sunday of a month, at 2 in the morning, as UTC would name that local time. */
const sunday = (year, month, nth) => {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  return Date.UTC(year, month, 1 + ((7 - first) % 7) + 7 * (nth - 1), 2);
};
const summers = new Map();
const summer = (year) => {
  if (!summers.has(year))
    summers.set(year, [sunday(year, 2, 2) + 8 * HOUR, sunday(year, 10, 1) + 7 * HOUR]);
  return summers.get(year);
};

/** How far the coast's clock is from UTC, in ms (-7 h in summer, -8 h in winter). */
export function offset(ms) {
  const [starts, ends] = summer(new Date(ms).getUTCFullYear());
  return ms >= starts && ms < ends ? -7 * HOUR : -8 * HOUR;
}

/** "2027-01-03 14:32", as the tide tables print it, as an instant. */
export function fromLocal(text) {
  const wall = Date.parse(
    `${text.replace(" ", "T")}${text.length > 10 ? "" : "T00:00"}Z`,
  );
  return wall - offset(wall + 8 * HOUR);
}

/** An instant's date and time on the coast. */
export function local(ms) {
  const wall = new Date(ms + offset(ms));
  return {
    year: wall.getUTCFullYear(),
    month: wall.getUTCMonth(),
    date: wall.getUTCDate(),
    weekday: wall.getUTCDay(),
    minutes: wall.getUTCHours() * 60 + wall.getUTCMinutes() + wall.getUTCSeconds() / 60,
  };
}

const two = (n) => String(n).padStart(2, "0");
/** "2027-01-03", the key of a day. */
export const dayKey = (ms) => {
  const { year, month, date } = local(ms);
  return `${year}-${two(month + 1)}-${two(date)}`;
};

export const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );
export const WEEKDAYS =
  "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(" ");

const twelve = (minutes) => {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return {
    hour: Math.floor(m / 60) % 12 || 12,
    minute: two(m % 60),
    half: m < 720 ? "am" : "pm",
  };
};
/** "2:32", or with `half`, "2:32 pm". */
export function clockOf(minutes, half = true) {
  const at = twelve(minutes);
  return `${at.hour}:${at.minute}${half ? ` ${at.half}` : ""}`;
}
export const timeOf = (ms, half = true) => clockOf(local(ms).minutes, half);
/** "1:25 to 3:40 pm", or "11:10 am to 1:05 pm" across noon. */
export function spanOf(from, to) {
  const a = twelve(local(from).minutes);
  const b = twelve(local(to).minutes);
  return `${a.hour}:${a.minute}${a.half === b.half ? "" : ` ${a.half}`} to ${b.hour}:${b.minute} ${b.half}`;
}
/** "Sunday 3 January", and with `short`, "Sun 3 Jan". */
export function dateOf(ms, short = false) {
  const { weekday, date, month } = local(ms);
  return short
    ? `${WEEKDAYS[weekday].slice(0, 3)} ${date} ${MONTHS[month].slice(0, 3)}`
    : `${WEEKDAYS[weekday]} ${date} ${MONTHS[month]}`;
}
/** "1 h 25 min". */
export function lengthOf(ms) {
  const total = Math.round(ms / MINUTE);
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return [hours ? `${hours} h` : "", rest || !hours ? `${rest} min` : ""]
    .filter(Boolean)
    .join(" ");
}
/** "−0.4 ft", "+0.5 ft", "0.0 ft". */
export function feet(v, unit = true) {
  const text = Math.abs(v).toFixed(1);
  const sign = text === "0.0" ? "" : v < 0 ? "−" : "+";
  return `${sign}${text}${unit ? " ft" : ""}`;
}
