/** Shared axe-core serious/critical accessibility checker, kept separate from
 *  `watches.ts` so specs that do not run axe skip loading `axe-core`. */
import axe from "axe-core";
import type { Frame, Page } from "playwright/test";

interface AxeCheck {
  readonly relatedNodes: Array<{ readonly target: Array<string | string[]> }>;
}

export interface AxeNode {
  readonly html?: string;
  readonly target: Array<string | string[]>;
  readonly failureSummary?: string;
  readonly any: AxeCheck[];
  readonly all: AxeCheck[];
  readonly none: AxeCheck[];
}

export interface AxeViolation {
  readonly id: string;
  readonly impact?: string;
  readonly help: string;
  readonly nodes: AxeNode[];
}

const DEFAULT_AXE_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22a",
  "wcag22aa",
] as const;

/** Run axe-core on `target` and return serious or critical violations. Disables
 *  `scrollable-region-focusable` (Chrome 132+ natively focuses scrollers). */
export async function seriousAxeViolations(
  target: Page | Frame,
  options?: { readonly skippedRules?: readonly string[] },
): Promise<AxeViolation[]> {
  await target.evaluate((src) => {
    if (!("axe" in window)) (0, eval)(src);
  }, axe.source);
  const disabled = new Set<string>([
    "scrollable-region-focusable",
    ...(options?.skippedRules ?? []),
  ]);
  const rules = Object.fromEntries(
    [...disabled].map((rule) => [rule, { enabled: false }]),
  );
  return target.evaluate(
    async ([tagValues, ruleConfig]) => {
      const { axe: axeApi } = window as unknown as {
        axe: {
          run: (
            ctx: Document,
            opts: Record<string, unknown>,
          ) => Promise<{ violations: AxeViolation[] }>;
        };
      };
      const { violations } = await axeApi.run(document, {
        runOnly: { type: "tag", values: tagValues },
        resultTypes: ["violations"],
        iframes: false,
        rules: ruleConfig,
      });
      return violations.filter(
        (v) => v.impact === "serious" || v.impact === "critical",
      );
    },
    [[...DEFAULT_AXE_TAGS], rules] as const,
  );
}
