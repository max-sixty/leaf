/* What the page's widgets share besides the pick: how a time, a length of time and an
 * amount are written, the clock two of them draw on, and a flight's own sums. */

/** Minutes since midnight of an `HH:MM`. */
export const minutes = (time) => {
  const [hours, rest] = time.split(":").map(Number);
  return hours * 60 + rest;
};

/** Minutes since midnight as `6:05 am`. */
export const clock = (at) => {
  const hours = Math.floor(at / 60);
  return `${hours % 12 || 12}:${String(at % 60).padStart(2, "0")} ${hours < 12 ? "am" : "pm"}`;
};

/** A length of time as `45 min`, `6 h` or `1 h 24`. */
export const span = (length) => {
  const hours = Math.floor(length / 60);
  const rest = length % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${String(rest).padStart(2, "0")}` : `${hours} h`;
};

export const dollars = (amount) => `$${amount}`;

/** The clock the day is drawn on, from 3 am to midnight. */
const OPENS = 3 * 60;
const CLOSES = 24 * 60;
export const HOURS = [3, 6, 9, 12, 15, 18, 21].map((hour) => ({
  at: hour * 60,
  label: hour === 12 ? "noon" : `${hour % 12} ${hour < 12 ? "am" : "pm"}`,
}));
export const across = (at) => `${((at - OPENS) / (CLOSES - OPENS)) * 100}%`;
/** Where a band from one minute to another stands on that clock. */
export const band = (from, to) => ({
  left: across(from),
  width: `${((to - from) / (CLOSES - OPENS)) * 100}%`,
});

/** The flight a `choice` holds, or undefined while it holds none. */
export const picked = (plans, choice) =>
  plans?.flights.find((flight) => flight.id === choice?.value);

const legOf = (flight) => flight.legs.find((leg) => leg.kind === "flight");
export const ticket = (flight) => legOf(flight).cost;
export const leaves = (flight) => minutes(legOf(flight).from);
export const lands = (flight) => minutes(legOf(flight).to);
/** When they are at the hotel with the bag. */
export const reachesHotel = (flight) => minutes(flight.legs.at(-1).to);

/** What a flight costs them by the time they are at the hotel, by what it goes on. */
export const costs = (flight) => {
  const on = (kind) =>
    flight.legs
      .filter((leg) => leg.kind === kind)
      .reduce((sum, leg) => sum + (leg.cost ?? 0), 0);
  return [
    { kind: "flight", name: "Ticket", cost: on("flight") },
    { kind: "bag", name: "Bag", cost: flight.bag },
    { kind: "taxi", name: "Taxi with tip", cost: on("taxi") },
    { kind: "train", name: "Train", cost: on("train") },
  ];
};
export const toTheDoor = (flight) =>
  costs(flight).reduce((sum, { cost }) => sum + cost, 0);

/** One figure under the words that name it. */
export const stat = (h, name, figure) =>
  h.dl
    .class("lf-stat")
    .children(h.dt.children(name), h.dd.children(h.strong.children(figure)));
