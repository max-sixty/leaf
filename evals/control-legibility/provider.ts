/**
 * The cold vision reader for control-legibility.
 *
 * It sees only one real Leaf screenshot and a one-sentence description of the app —
 * zero Leaf documentation or control names — so its answers reflect a first-time user's
 * reading before hovering. Supports two complementary modes on the same captured views:
 *
 * - `reading`: shown the magenta-numbered capture, says what clicking each numbered
 *   control appears to do.
 * - `discovery`: shown the clean unnumbered capture, says where it would click for each
 *   concrete user task.
 *
 * `ask` gives the reader none of the host's settings and nothing to read but the image
 * (`dev/ts/lib/harnesses/ask.ts`).
 */
import type { ProviderResponse } from "promptfoo";
import { ask, evalHarness, MODELS } from "../../dev/ts/lib/harnesses/ask.ts";

interface ReaderVars {
  readonly mode: "reading" | "discovery";
  readonly image: string;
  readonly context: string;
  readonly count?: number;
  readonly tasks?: string;
}

/** Extract the outermost JSON array or object from a model's answer. */
export function answerJson(text: string, kind: "array" | "object" = "array"): unknown {
  const [open, close] = kind === "object" ? ["{", "}"] : ["[", "]"];
  const start = text.indexOf(open);
  const end = text.lastIndexOf(close);
  if (start < 0 || end < start) throw new Error(`No JSON ${kind} in: ${text}`);
  return JSON.parse(text.slice(start, end + 1)) as unknown;
}

const READING_SYSTEM =
  "You are a first-time user of a web app where an AI agent writes pages and reports, and you review, comment on, and make decisions on them. Small magenta numbered badges (with thin pointer lines to each control's outer edge) label controls in the screenshot; those badges are annotations, not part of the app.";

const DISCOVERY_SYSTEM =
  "You are a first-time user of a web app where an AI agent writes pages and reports, and you review, comment on, and make decisions on them. You are looking at an unannotated screenshot of the interface.";

function readingPrompt(vars: ReaderVars): string {
  return [
    vars.context,
    "",
    `For each numbered control (1 through ${vars.count}), say in a few words what you expect clicking it will do, judging only from how it looks in this screen before hovering it. If you can't tell, say so.`,
    'Answer with only a JSON array: [{"n": 1, "does": "..."}].',
  ].join("\n");
}

function discoveryPrompt(vars: ReaderVars): string {
  return [
    vars.context,
    "",
    "For each numbered task below, say where in this screenshot you would click — describe the exact control (its icon, label, or visual mark) and where it sits in the screen. If you don't see a control for it or aren't sure, say so honestly.",
    'Answer with only a JSON array: [{"task": 1, "where": "...", "confident": true}].',
    "",
    "Tasks:",
    vars.tasks,
  ].join("\n");
}

export default class ControlLegibilityReader {
  id(): string {
    return `control-legibility:${MODELS[evalHarness()]}`;
  }

  async callApi(
    _prompt: string,
    { vars }: { readonly vars: ReaderVars },
  ): Promise<ProviderResponse> {
    const isDiscovery = vars.mode === "discovery";
    const harness = evalHarness();
    return ask({
      harness,
      model: MODELS[harness],
      system: isDiscovery ? DISCOVERY_SYSTEM : READING_SYSTEM,
      prompt: isDiscovery ? discoveryPrompt(vars) : readingPrompt(vars),
      images: [vars.image],
    });
  }
}
