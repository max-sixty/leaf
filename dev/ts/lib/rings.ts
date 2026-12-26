/**
 * Focus-ring reader with Chromium CDP rule resolution, shared by `leaf-dev stills`
 * over `dev/leaf_dev/in_page/focus_rings.ts`.
 */
import { TokenType, tokenize } from "@csstools/css-tokenizer";
import { Effect, type FileSystem, type Path } from "effect";
import type { CliError } from "effect/cli";
import type * as Playwright from "playwright-core";
import { rendered } from "../../../server/render/probes.ts";
import { inPage, takeScreenshot } from "./browser.ts";
import { asUserError, tryAsync } from "./cli.ts";
import type * as FocusRingsMod from "../../leaf_dev/in_page/focus_rings.ts";

type RingCandidate = ReturnType<typeof FocusRingsMod.ringCandidates>[number];
type RingPseudo = RingCandidate["pseudo"];
type RingCarrier = RingCandidate["carrier"];
type DrawnRing = NonNullable<ReturnType<typeof FocusRingsMod.ringsDrawn>>[number];
type RingBox = NonNullable<Parameters<typeof FocusRingsMod.ringsDrawn>[0][number]>;

export interface DrawnRingWithRule extends DrawnRing {
  readonly rule: string;
}

const RING_CARRIERS: Readonly<Record<RingCarrier, ReadonlyArray<string>>> = {
  outline: ["outline", "outline-style"],
  "box-shadow": ["box-shadow"],
  stroke: ["stroke"],
};

const RING_TOKEN: Readonly<Record<RingCarrier, RegExp>> = {
  outline: /--lf-(?:focus-ring|band-ink)(?![\w-])/,
  "box-shadow": /--lf-focus-shadow(?![\w-])/,
  stroke: /--lf-(?:ok|shape-ink)(?![\w-])/,
};

const focusRingsInPage = inPage<typeof FocusRingsMod>(
  "dev/leaf_dev/in_page/focus_rings.js",
);

const ringSessions = new WeakMap<Playwright.Page, Promise<Playwright.CDPSession>>();

const getRingSession = (page: Playwright.Page): Promise<Playwright.CDPSession> => {
  const existing = ringSessions.get(page);
  if (existing) return existing;
  const created = (async () => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    return cdp;
  })();
  ringSessions.set(page, created);
  created.catch(() => {
    if (ringSessions.get(page) === created) ringSessions.delete(page);
  });
  return created;
};

interface CdpProperty {
  readonly name: string;
  readonly value: string;
  readonly text?: string;
  readonly disabled?: boolean;
  readonly parsedOk?: boolean;
  readonly important?: boolean;
}

interface CdpRule {
  readonly origin: string;
  readonly selectorList?: { readonly text: string };
  readonly scopes?: ReadonlyArray<{ readonly text: string }>;
  readonly nestingSelectors?: ReadonlyArray<string>;
  readonly style: {
    readonly cssProperties: ReadonlyArray<CdpProperty>;
    readonly shorthandEntries?: ReadonlyArray<CdpProperty>;
  };
}

interface CdpRuleMatch {
  readonly rule: CdpRule;
  readonly matchingSelectors?: ReadonlyArray<number>;
}

const splitTopLevelSelectors = (selectorListText: string): Array<string> => {
  const selectors: Array<string> = [];
  let current = "";
  let depth = 0;
  for (const token of tokenize({ css: selectorListText })) {
    const type = token[0];
    const raw = token[1];
    if (
      type === TokenType.Function ||
      type === TokenType.OpenParen ||
      type === TokenType.OpenSquare ||
      type === TokenType.OpenCurly
    ) {
      depth += 1;
      current += raw;
    } else if (
      type === TokenType.CloseParen ||
      type === TokenType.CloseSquare ||
      type === TokenType.CloseCurly
    ) {
      depth = Math.max(0, depth - 1);
      current += raw;
    } else if (type === TokenType.Comma && depth === 0) {
      selectors.push(current.trim());
      current = "";
    } else if (type !== TokenType.EOF) {
      current += raw;
    }
  }
  selectors.push(current.trim());
  return selectors;
};

const matchedSelector = (match: CdpRuleMatch): string => {
  const { rule } = match;
  if (rule.origin === "inline") return "style attribute";
  const selectors = splitTopLevelSelectors(rule.selectorList?.text ?? "");
  const said = (match.matchingSelectors ?? [])
    .map((index) => selectors[index] ?? "")
    .join(", ");
  const context = [
    ...(rule.scopes ?? []).map((scope) => `@scope ${scope.text}`),
    ...[...(rule.nestingSelectors ?? [])].reverse(),
  ];
  return [...context, said].join(" { ");
};

const winningDeclaration = (
  matches: ReadonlyArray<CdpRuleMatch>,
  carrier: RingCarrier,
): readonly [CdpRuleMatch, string] | undefined => {
  let normal: readonly [CdpRuleMatch, string] | undefined;
  let important: readonly [CdpRuleMatch, string] | undefined;
  const names = RING_CARRIERS[carrier];
  for (const match of matches) {
    const style = match.rule.style;
    const withText = style.cssProperties.filter((prop) => prop.text !== undefined);
    const props =
      withText.length > 0
        ? withText
        : [...style.cssProperties, ...(style.shorthandEntries ?? [])];
    for (const prop of props) {
      if (names.includes(prop.name) && !prop.disabled && prop.parsedOk !== false) {
        if (prop.important) important = [match, prop.value];
        else normal = [match, prop.value];
      }
    }
  }
  return important ?? normal;
};

const readRingBoxes = (
  page: Playwright.Page,
  wants: ReadonlyArray<{ readonly pseudo: RingPseudo; readonly carrier: RingCarrier }>,
): Effect.Effect<
  {
    readonly rules: Array<string>;
    readonly rectangles: Array<RingBox | null>;
  },
  CliError.UserError
> =>
  tryAsync(async () => {
    const cdp = await getRingSession(page);
    await cdp.send("DOM.getDocument", { depth: 0 });
    const group = { objectGroup: "lf-rings" };
    const evaluated = (await cdp.send("Runtime.evaluate", {
      expression: "globalThis.__lfRingBoxes",
      ...group,
    })) as { readonly result: { readonly objectId: string } };
    await cdp.send("Runtime.evaluate", {
      expression: "delete globalThis.__lfRingBoxes",
    });
    const listed = (await cdp.send("Runtime.getProperties", {
      objectId: evaluated.result.objectId,
      ownProperties: true,
    })) as {
      readonly result: ReadonlyArray<{
        readonly name: string;
        readonly value?: { readonly objectId?: string };
      }>;
    };
    const ids = new Map<number, string>();
    for (const prop of listed.result) {
      if (/^\d+$/.test(prop.name) && prop.value?.objectId) {
        ids.set(Number(prop.name), prop.value.objectId);
      }
    }

    const rules: Array<string> = [];
    const rectangles: Array<RingBox | null> = [];
    for (let index = 0; index < wants.length; index += 1) {
      const { pseudo, carrier } = wants[index]!;
      const { nodeId } = (await cdp.send("DOM.requestNode", {
        objectId: ids.get(index)!,
      })) as { readonly nodeId: number };
      const styles = (await cdp.send("CSS.getMatchedStylesForNode", {
        nodeId,
      })) as {
        readonly matchedCSSRules: ReadonlyArray<CdpRuleMatch>;
        readonly inlineStyle?: CdpRule["style"];
        readonly pseudoElements?: ReadonlyArray<{
          readonly pseudoType: string;
          readonly matches: ReadonlyArray<CdpRuleMatch>;
        }>;
      };

      let matches: Array<CdpRuleMatch>;
      if (pseudo) {
        const entry = styles.pseudoElements?.find((p) => p.pseudoType === pseudo);
        if (!entry) throw new Error(`missing pseudo-element ${pseudo} styles`);
        matches = [...entry.matches];
        const { node } = (await cdp.send("DOM.describeNode", { nodeId })) as {
          readonly node: {
            readonly pseudoElements?: ReadonlyArray<{
              readonly pseudoType: string;
              readonly backendNodeId: number;
            }>;
          };
        };
        const pseudoNode = node.pseudoElements?.find((p) => p.pseudoType === pseudo);
        if (!pseudoNode) throw new Error(`missing pseudo-element ${pseudo} node`);
        const { model } = (await cdp.send("DOM.getBoxModel", {
          backendNodeId: pseudoNode.backendNodeId,
        })) as { readonly model: { readonly border: ReadonlyArray<number> } };
        const xs = [
          model.border[0]!,
          model.border[2]!,
          model.border[4]!,
          model.border[6]!,
        ];
        const ys = [
          model.border[1]!,
          model.border[3]!,
          model.border[5]!,
          model.border[7]!,
        ];
        rectangles.push({
          left: Math.min(...xs),
          right: Math.max(...xs),
          top: Math.min(...ys),
          bottom: Math.max(...ys),
        });
      } else {
        matches = [...styles.matchedCSSRules];
        if (styles.inlineStyle) {
          matches.push({ rule: { origin: "inline", style: styles.inlineStyle } });
        }
        rectangles.push(null);
      }

      const won = winningDeclaration(matches, carrier);
      const drew = won !== undefined && RING_TOKEN[carrier].test(won[1]);
      rules.push(drew ? matchedSelector(won[0]) : "");
    }
    await cdp.send("Runtime.releaseObjectGroup", group);
    return { rules, rectangles };
  });

/** Read every visible focus ring on `page`, its winning CSS rule, and any cut/cover faults. */
export const ringsDrawn = (
  page: Playwright.Page,
): Effect.Effect<
  Array<DrawnRingWithRule>,
  CliError.UserError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const browser = page.context().browser();
    if (browser?.browserType().name() !== "chromium") return [];
    yield* rendered(page).pipe(Effect.mapError(asUserError));
    const candidates = yield* focusRingsInPage.call("ringCandidates", page);
    if (candidates.length === 0) return [];
    const { rules, rectangles } = yield* readRingBoxes(page, candidates);
    const immediate = yield* focusRingsInPage.call("ringsDrawn", page, rectangles);
    const answers =
      immediate !== null
        ? immediate
        : yield* takeScreenshot(page).pipe(
            Effect.flatMap((shot) =>
              focusRingsInPage.call(
                "confirmRings",
                page,
                Buffer.from(shot.buffer, shot.byteOffset, shot.byteLength).toString(
                  "base64",
                ),
                page.viewportSize()?.width ?? null,
              ),
            ),
          );
    const drawn: Array<DrawnRingWithRule> = [];
    for (let i = 0; i < answers.length; i += 1) {
      const seen = answers[i]!;
      const rule = rules[i] ?? "";
      if (seen.mark && !seen.focused && !rule) continue;
      drawn.push({ ...seen, rule });
    }
    return drawn;
  });
