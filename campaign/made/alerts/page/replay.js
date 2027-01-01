// Replays a history against a set of choices. Times are minutes since the first
// handover, Tuesday 1 December at noon, so each 1,440-minute row runs noon to noon
// and holds one whole night.
export const DAY = 1440;
export const WEEK = 7 * DAY;
export const isNight = (t) => t % DAY >= 600 && t % DAY < 1140; // 22:00 to 07:00

// When a reading that climbs from `low` to its peak crosses a threshold, or null.
const crosses = (rule, firing, at) => {
  if (!rule.above) return firing.t;
  if (firing.peak < at) return null;
  const { min } = rule.above;
  return Math.round(firing.t + (firing.rise * (at - min)) / Math.max(1, firing.peak - min));
};

// choices: { [rule]: { action: "page" | "ticket" | "delete" | null, above?: number } }
// A rule with no action yet still pages, as it did in the month.
export function replay(history, choices) {
  const rules = Object.fromEntries(history.rules.map((r) => [r.id, r]));
  const firings = history.firings.map((f) => {
    const rule = rules[f.rule];
    const choice = choices[f.rule] ?? {};
    const was = crosses(rule, f, rule.above?.today);
    const t = crosses(rule, f, choice.above ?? rule.above?.today);
    const action = choice.action ?? "page";
    const fate = t === null || action === "delete" ? "silent" : action;
    return { ...f, was, t: t ?? was, fate };
  });
  const incidents = history.incidents.map((i) => {
    const during = (t) => t !== null && t >= i.t && t <= i.t + i.lasts;
    const first = (times) => (times.length ? Math.min(...times) - i.t : null);
    return {
      ...i,
      was: first(firings.filter((f) => during(f.was)).map((f) => f.was)),
      paged: first(firings.filter((f) => f.fate === "page" && during(f.t)).map((f) => f.t)),
      ticketed: first(firings.filter((f) => f.fate === "ticket" && during(f.t)).map((f) => f.t)),
      // Which rules had anything to say about it, and what became of that.
      rules: Object.fromEntries(
        firings
          .filter((f) => during(f.was) || (f.fate !== "silent" && during(f.t)))
          .map((f) => [f.rule, f.fate]),
      ),
    };
  });
  return { firings, incidents };
}

export const inWeek = (t, week) => t >= week * WEEK && t < (week + 1) * WEEK;
export const nightly = (times, nights) => times.filter(isNight).length / nights;
