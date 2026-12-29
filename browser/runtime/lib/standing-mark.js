/* Compiled from standing-mark.ts by build/typescript.mjs; edit that file. */ /* The mark of where a question or a task stands: one symbol and one tone for each
   standing, wherever Leaf draws one (the panel's plan, `lf-work-plan`, `lf-tabs`). The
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

/** Where a step of the plan stands, by how it ended and the record that speaks for it
 *  while it is open (state/work-list-api.ts, `PlanStep`). */
export function stepStanding({
  outcome,
  lead: { next_actor, source, state },
}


 )               {
  if (outcome) return outcome;
  if (next_actor === "user") return "user";
  if (source.kind === "widget" || source.kind === "message") return "agent";
  return state === "ended" ? "done" : state;
}

export const standingSvg =      (h             , standing              ) => {
  const { symbol, tone } = MARKS[standing];
  return symbolSvg(h, symbol, "lf-action-symbol").attr("data-lf-tone", tone);
};
