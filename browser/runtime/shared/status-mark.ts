/* Status mark for a question or task: one symbol and one tone for each status,
   wherever Leaf renders one: the panel's plan, `lf-work-plan`, `lf-tabs`, and the
   margin entry and Page Map row of the agent's own task, which take the symbol alone. The
   tone says whose it is (styles/tokens.css, "Leaf's own marks"), so a question that
   waits on the agent's work is the agent's blue, and amber is left for trouble. The
   words beside a mark are its surface's own. */
import type { Html } from "/vendor/effect-ui.js";
import type {
  ServedOutcome,
  ServedQuestion,
  ServedRecordState,
  ServedTask,
} from "../../types/contract.js";
import { symbolSvg } from "./symbols.js";

/** Whose turn an open question is, where the agent is with an open task, or how either
 *  ended. */
export type StatusMark =
  | "user"
  | "agent"
  | Exclude<ServedRecordState, "ended">
  | NonNullable<ServedOutcome>;

// The tones' colors are in styles/components/controls.css, beside the symbols' stroke.
const MARKS: Record<
  StatusMark,
  { symbol: string; tone: "ok" | "accent" | "warn" | "danger" | "muted" }
> = {
  user: { symbol: "inbox", tone: "ok" },
  agent: { symbol: "waiting", tone: "accent" },
  waiting: { symbol: "ring", tone: "muted" },
  later: { symbol: "ring", tone: "muted" },
  running: { symbol: "activity", tone: "accent" },
  stalled: { symbol: "waiting", tone: "warn" },
  on_hold: { symbol: "pause", tone: "warn" },
  done: { symbol: "check", tone: "muted" },
  dropped: { symbol: "subtract", tone: "muted" },
  failed: { symbol: "cross", tone: "danger" },
};

/** The status mark for a step in the plan, from how it ended and the record that
 *  represents it while open (state/work-list-api.ts, `PlanStep`). A running one held by
 *  a dialog in the agent's own window is stalled, since the agent isn't at work on it
 *  until the user answers there. */
export function stepStatus({
  outcome,
  lead: { next_actor, reason, source, state },
}: {
  readonly outcome: ServedOutcome;
  readonly lead: Pick<
    ServedQuestion | ServedTask,
    "next_actor" | "reason" | "source" | "state"
  >;
}): StatusMark {
  if (outcome) return outcome;
  if (next_actor === "user") return "user";
  if (source.kind === "widget" || source.kind === "message") return "agent";
  if (state === "running" && reason !== null) return "stalled";
  return state === "ended" ? "done" : state;
}

export const statusSymbol = (status: StatusMark) => MARKS[status].symbol;

export const statusSvg = <Msg>(h: Html.H<Msg>, status: StatusMark) => {
  const { symbol, tone } = MARKS[status];
  return symbolSvg(h, symbol, "lf-action-symbol").attr("data-lf-tone", tone);
};
