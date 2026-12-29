/* The mark of where a question or a task stands: one symbol and one tone for each
   standing, wherever Leaf draws one (the panel's plan, `lf-work-plan`, `lf-tabs`). The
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
export type StandingMark =
  | "user"
  | "agent"
  | Exclude<ServedRecordState, "ended">
  | NonNullable<ServedOutcome>;

// The tones' colours are in styles/components/controls.css, beside the symbols' stroke.
const MARKS: Record<
  StandingMark,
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

/** Where a step of the plan stands, by how it ended and the record that speaks for it
 *  while it is open (state/work-list-api.ts, `PlanStep`). */
export function stepStanding({
  outcome,
  lead: { next_actor, source, state },
}: {
  readonly outcome: ServedOutcome;
  readonly lead: Pick<ServedQuestion | ServedTask, "next_actor" | "source" | "state">;
}): StandingMark {
  if (outcome) return outcome;
  if (next_actor === "user") return "user";
  if (source.kind === "widget" || source.kind === "message") return "agent";
  return state === "ended" ? "done" : state;
}

export const standingSvg = <Msg>(h: Html.H<Msg>, standing: StandingMark) => {
  const { symbol, tone } = MARKS[standing];
  return symbolSvg(h, symbol, "lf-action-symbol").attr("data-lf-tone", tone);
};
