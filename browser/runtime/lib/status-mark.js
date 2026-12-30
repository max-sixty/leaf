/* Compiled from status-mark.ts by build/typescript.mjs; edit that file. */ /* Status mark for a question or task: one symbol and one tone for each status,
   wherever Leaf renders one (the panel's plan, `lf-work-plan`, `lf-tabs`). The
   tone says whose it is (styles/tokens.css, "Leaf's own marks"), so a question that
   waits on the agent's work is the agent's blue, and amber is left for trouble. The
   words beside a mark are its surface's own. */







import { symbolSvg } from "./symbols.js";

/** Whose turn an open question is, where the agent is with an open task, or how either
 *  ended. */






// The tones' colours are in styles/components/controls.css, beside the symbols' stroke.
const MARKS


  = {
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
 *  represents it while open (state/work-list-api.ts, `PlanStep`). */
export function stepStatus({
  outcome,
  lead: { next_actor, source, state },
}


 )             {
  if (outcome) return outcome;
  if (next_actor === "user") return "user";
  if (source.kind === "widget" || source.kind === "message") return "agent";
  return state === "ended" ? "done" : state;
}

export const statusSvg =      (h             , status            ) => {
  const { symbol, tone } = MARKS[status];
  return symbolSvg(h, symbol, "lf-action-symbol").attr("data-lf-tone", tone);
};
