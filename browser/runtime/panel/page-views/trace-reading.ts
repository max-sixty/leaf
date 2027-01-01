/* What the page's private trace says of its life, for a view to draw: when nobody had the
 * page on a screen, when somebody was there, and when the agent could not be at work, and
 * why. `GET /api/trace` answers with the rows (`server/serving/trace.ts`).
 *
 * Each reading claims only what a row shows. Where nothing was recorded, as before the
 * first row or while the page's server was down, it says neither that the page was away
 * nor that the agent was halted. Nor does it say who was there, since two tabs, or two
 * people, can show the page at once and no row says whose it is. */
import type { ServedTraceResponse } from "../../../types/contract.js";

export type Stretch = { readonly from: number; readonly to: number };
/** Why the agent was not at work: it waited at a dialog in its own window, its account's
 *  quota had run out, its turn had failed otherwise, its turn had ended, or no session
 *  held the page. */
type Reason = "asked" | "quota" | "failed" | "stopped" | "gone";
/** `to` is `Infinity` where it still stands. */
export type Halt = Stretch & { readonly why: Reason };
export type Trace = {
  /** When the page was on no screen. */
  readonly away: readonly Stretch[];
  /** When somebody was at the page. */
  readonly visits: readonly Stretch[];
  readonly halts: readonly Halt[];
};

const MINUTE = 60_000;
// How far two rows that follow on can stand apart, by their rounding.
const ROUNDING = 1000;
/** How long somebody can leave the page alone and still be at it. */
export const PAUSE = 30 * MINUTE;

/** Whether `stretch` is long enough to count. */
export const lasts = ({ from, to }: Stretch) => to - from >= MINUTE;

/** The parts of `stretches` inside `within`, leaving out what passes in under a minute,
 *  as a look at another tab or the agent's moment between two turns does. */
export const inside = <S extends Stretch>(
  stretches: readonly S[],
  within: Stretch,
): S[] =>
  stretches
    .map((one) => ({
      ...one,
      from: Math.max(one.from, within.from),
      to: Math.min(one.to, within.to),
    }))
    .filter(lasts);

type Activity = Extract<ServedTraceResponse[number], { type: "activity" }>;
function reasonOf(row: Activity): Reason | null {
  if (row.step === "awaiting_user") return "asked";
  if (row.step) return null;
  if (row.presence === "gone") return "gone";
  if (row.failed) return row.failed === "rate_limit" ? "quota" : "failed";
  // Not every harness shows its steps, so an open turn may be at work, and a session with
  // no turn yet says nothing.
  return row.turn_closed && row.state !== "running" ? "stopped" : null;
}

/** What lies between the first and the last of `stretches` and in none of them. */
function between(stretches: readonly Stretch[], ends: readonly Stretch[]): Stretch[] {
  const last = Math.max(...ends.map(({ to }) => to));
  const gaps: Stretch[] = [];
  let reached = Math.min(...ends.map(({ from }) => from));
  for (const { from, to } of stretches.toSorted((a, b) => a.from - b.from)) {
    if (from > reached) gaps.push({ from: reached, to: Math.min(from, last) });
    reached = Math.max(reached, to);
  }
  return gaps.filter(({ from, to }) => to > from);
}

/** The stretches the page was on a screen, as visits. One ends where the page left the
 *  screen, and at the last thing anybody did in it once it is left alone for `PAUSE`. */
function visitsOf(rows: readonly (Stretch & { readonly touched: number | null })[]) {
  const visits: { from: number; to: number; touched: number }[] = [];
  for (const { from, to, touched } of rows.toSorted((a, b) => a.from - b.from)) {
    const last = visits.at(-1);
    if (last && from - last.to < ROUNDING && from - last.touched < PAUSE) {
      last.to = Math.max(last.to, to);
      last.touched = Math.max(last.touched, touched ?? 0);
    } else visits.push({ from, to, touched: touched ?? from });
  }
  return visits.map(({ from, to, touched }) => ({
    from,
    to: to - touched < PAUSE ? to : touched,
  }));
}

export function readTrace(rows: ServedTraceResponse): Trace {
  const shown: (Stretch & { readonly touched: number | null })[] = [];
  const halts: Halt[] = [];
  const unrecorded: Stretch[] = [];
  const close = <S extends Stretch>(open: S[], at: number) => {
    const last = open.at(-1);
    if (last?.to === Infinity) open.splice(-1, 1, { ...last, to: at });
  };
  const halt = (at: number, why: Reason | null) => {
    const last = halts.at(-1);
    if (last?.to === Infinity && last.why === why) return;
    close(halts, at);
    if (why) halts.push({ from: at, to: Infinity, why });
  };
  for (const row of rows) {
    const at = Date.parse(row.ts);
    if (row.type === "on_screen") {
      // A browser that lost the server sends its rows late, by its own clock on time.
      const to = Math.min(at, Date.parse(row.observed_at));
      const from = to - row.ms;
      const touched = row.last_input_ms == null ? null : from + row.last_input_ms;
      shown.push({ from, to, touched });
    } else if (row.type === "activity") {
      close(unrecorded, at);
      halt(at, reasonOf(row));
    } else {
      unrecorded.push({ from: at, to: Infinity });
      // An `orphaned` page lost its session, and one that takes it up serves it again. A
      // server that replaces this one starts at once, and says where the agent stands.
      if (row.reason !== "replaced")
        halt(at, row.reason === "orphaned" ? "gone" : null);
    }
  }
  return {
    away: between([...shown, ...unrecorded], shown),
    visits: visitsOf(shown),
    halts,
  };
}
