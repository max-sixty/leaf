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
 *  `scrollable-region-focusable` (Chrome 132+ natively focuses scrollers). A target too
 *  small where it stands is judged again at the middle of its scrollers, since a list's
 *  sticky foot covers part of whatever the window's height leaves under its edge, and the
 *  user scrolls that clear. */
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
            ctx: Document | Element,
            opts: Record<string, unknown>,
          ) => Promise<{
            violations: (Omit<AxeViolation, "nodes"> & {
              nodes: (AxeNode & { element?: Element })[];
            })[];
          }>;
        };
      };
      const { violations } = await axeApi.run(document, {
        runOnly: { type: "tag", values: tagValues },
        resultTypes: ["violations"],
        iframes: false,
        rules: ruleConfig,
        elementRef: true,
      });
      const smallInReach = async (element: Element) => {
        const scrolled: [Element, number, number][] = [];
        for (
          let at: Element | null = element;
          at;
          at =
            at.assignedSlot ??
            at.parentElement ??
            (at.getRootNode() as Partial<ShadowRoot>).host ??
            null
        )
          scrolled.push([at, at.scrollLeft, at.scrollTop]);
        element.scrollIntoView({
          block: "center",
          inline: "center",
          behavior: "instant",
        });
        try {
          const again = await axeApi.run(element, {
            runOnly: { type: "rule", values: ["target-size"] },
            resultTypes: ["violations"],
            iframes: false,
          });
          return again.violations.length > 0;
        } finally {
          for (const [box, left, top] of scrolled)
            if (box.scrollLeft !== left || box.scrollTop !== top)
              box.scrollTo({ left, top, behavior: "instant" });
        }
      };
      const serious: AxeViolation[] = [];
      for (const violation of violations) {
        if (violation.impact !== "serious" && violation.impact !== "critical") continue;
        const nodes: AxeNode[] = [];
        for (const { element, ...node } of violation.nodes)
          if (
            violation.id !== "target-size" ||
            !element ||
            (await smallInReach(element))
          )
            nodes.push(node);
        if (nodes.length > 0) serious.push({ ...violation, nodes });
      }
      return serious;
    },
    [[...DEFAULT_AXE_TAGS], rules] as const,
  );
}
