/* What the orders-store widgets share: the readings' formats, the thresholds, the lane
 * that offers Ask, and the report of what a widget drew. */
import { Effect, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import { strictRef } from "/runtime/lib/effect-helpers.js";

export const SHARDS = Array.from({ length: 8 }, (_, i) => `s${i}`);
export const LAG_WARN = 10;
export const LAG_CRIT = 30;
export const DISK_WARN = 80;
export const DISK_CRIT = 90;
export const LAG_STEP = 5; // seconds between the lag history's points

export const nf = (v, d) =>
  v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
export const secs = (v) => nf(v, v < 1 ? 2 : 1);
export const clock = (t) => new Date(t).toISOString().slice(11, 19);
export const hhmm = (t) => clock(t).slice(0, 5);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const level = (v, warn, crit) => (v >= crit ? "crit" : v >= warn ? "warn" : "");
export const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};

// A bound value, compared by identity: Leaf names the delivery a drawing came from by
// the value object it passed (`ReportDrawn`, below).
export const Delivered = Schema.NullOr(
  strictRef((value) => typeof value === "object" && value !== null),
);

/** An icon from the page's sprite. */
export const icon = (h, id, cls = "i") =>
  h.svg
    .class(cls)
    .attr("aria-hidden", "true")
    .children(h.use.attr("href", `#${id}`));

export const statusIcon = (h, st) =>
  st
    ? [
        icon(h, st === "crit" ? "i-crit" : "i-warn", "st"),
        h.span.class("vh").children(st === "crit" ? "Critical:" : "Warning:"),
      ]
    : [];

/** The lane at a row's end: Ask, which opens Leaf's comment box on the row. Leaf marks
 *  each conversation on the row beside it and opens the conversation as a card there.
 *  In a table's row the lane is one of its cells (`cell`). */
export const lane = (h, { name, ask, cell = false }) =>
  h.span
    .class("lane")
    .attr("role", cell ? "cell" : undefined)
    .children(
      h.button
        .class("ask")
        .attr("type", "button")
        .attr("aria-label", `Ask the agent about ${name}`)
        .on("click", ask)
        .children(icon(h, "i-ask")),
    );

/** Tell Leaf which delivery of the bound `property` the widget's marked rows show, so it
 *  stamps them as data a comment can stand on (`records/projection/data.ts`). Without it
 *  Leaf's comment box declines the rows' datums without a word. `shown` names the rows
 *  drawn, so a redraw that shows other rows of the same delivery reports again. */
export const ReportDrawn = Mount.makeStream(
  "orders/ReportDrawn",
  { args: { property: Schema.String, value: Delivered, shown: Schema.String } },
  (el, _args, changes) =>
    changes.pipe(
      Stream.tap(({ property, value }) =>
        Effect.sync(() => {
          const host = el.closest("lf-orders-shards, lf-orders-log");
          host?.dispatchEvent(
            new CustomEvent("drawn", { detail: { [property]: value ?? null } }),
          );
        }),
      ),
      Stream.drain,
    ),
);
