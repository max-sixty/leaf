/**
 * Screenshot UI states on a base's runtime and this working tree's, and show which ones
 * changed, comparing pixels via `packages/default/widgets/image-difference.js` and
 * reporting computed style, matched declaration (Chromium CDP), and geometry differences.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { diffArrays } from "diff";
import { Cause, Console, Effect, Exit, Layer, Option, type Scope } from "effect";
import { type CliError, Command, Flag } from "effect/cli";
import type * as Playwright from "playwright-core";
import browserRegistryJson from "../../../browser/registry.json";
import {
  scopedRenderContext,
  scopedRenderPage,
  tryPlaywright,
} from "../../../server/render/probes.ts";
import { readRings } from "../../../tests/e2e/harness/ring-reader.ts";
import { ServingRuntime } from "../../../server/serving/runtime.ts";
import { isElementName } from "../../../server/source/registry.ts";
import {
  armCommit,
  authoredFlag,
  chooseArms,
  describeArms,
  pairedBaseFlag,
} from "../lib/arms.ts";
import {
  inPage,
  launchHeadlessShell,
  rendered,
  schemeFlag,
  touchFlag,
  type ViewportWindow,
  viewportFlag,
  type VisitEngine,
  visitEngineFlag,
} from "../lib/browser.ts";
import { runDirectory, tryAsync } from "../lib/cli.ts";
import type * as FrameEdgesMod from "../../leaf_dev/in_page/frame_edges.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import { resolveStates } from "../lib/states/index.ts";
import {
  formatTraceback,
  isIosTab,
  launchVisitBrowser,
  loadPlaywrightExpect,
  said,
  screenshotTab,
  type Visit,
  visitArms,
  VisitsLayer,
  type VisitTab,
} from "../lib/visits.ts";

const DEFAULT_PACKAGE = path.join(REPO_ROOT, "packages", "default");
const DIFFERENCE = path.join(DEFAULT_PACKAGE, "widgets", "image-difference.js");
const ORIGIN = "http://stills.invalid";
const CROP_MARGIN = 32;
const SCALE = 2;

const frameEdgesInPage = inPage<typeof FrameEdgesMod>(
  "dev/leaf_dev/in_page/frame_edges.js",
);

export const STYLED: ReadonlyArray<string> = [
  "color background-color background-image",
  "border-top-width border-right-width border-bottom-width border-left-width",
  "border-top-style border-right-style border-bottom-style border-left-style",
  "border-top-color border-right-color border-bottom-color border-left-color",
  "border-top-left-radius border-top-right-radius border-bottom-right-radius border-bottom-left-radius",
  "box-shadow outline-style outline-width outline-color outline-offset",
  "font-family font-size font-weight font-style font-variant-numeric line-height letter-spacing",
  "text-transform text-align text-decoration-line text-decoration-color text-underline-offset text-wrap-style",
  "white-space overflow-wrap margin-top margin-right margin-bottom margin-left",
  "padding-top padding-right padding-bottom padding-left display position max-width min-width max-height",
  "overflow-x overflow-y vertical-align list-style-type gap flex-direction align-items justify-content",
  "color-scheme container-type opacity visibility cursor box-sizing z-index",
]
  .join(" ")
  .split(" ");

const readStyles = (properties: ReadonlyArray<string>) => {
  const skip = new Set(["head", "script", "style", "template", "link", "meta"]);
  const faces = new Map<string, number>();
  const elements: Record<string, number> = {};
  const read = new Map<string, Element>();
  (window as unknown as { stillsRead: Map<string, Element> }).stillsRead = read;
  const valuesOf =
    "computedStyleMap" in Element.prototype
      ? (el: Element) => {
          const s = el.computedStyleMap();
          return properties.map((n) => String(s.get(n)));
        }
      : (el: Element) => {
          const s = getComputedStyle(el);
          return properties.map((n) => s.getPropertyValue(n));
        };
  const walk = (parent: ParentNode, prefix: string) => {
    const seen: Record<string, number> = {};
    for (const el of parent.children) {
      if (skip.has(el.localName)) continue;
      const label =
        el.localName +
        (el.id && !el.id.startsWith("lf-")
          ? `#${el.id}`
          : [...el.classList]
              .slice(0, 2)
              .map((n) => `.${n}`)
              .join(""));
      seen[label] = (seen[label] ?? -1) + 1;
      const key = prefix + label + (seen[label] ? `:${seen[label]}` : "");
      const face = JSON.stringify(valuesOf(el));
      if (!faces.has(face)) faces.set(face, faces.size);
      elements[key] = faces.get(face)!;
      read.set(key, el);
      walk(el, `${key} > `);
      if (el.shadowRoot) walk(el.shadowRoot, `${key} >> `);
    }
  };
  walk(document, "");
  return {
    faces: [...faces.keys()].map((f) => JSON.parse(f) as Array<string>),
    elements,
  };
};

export interface RegionRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly side?: string;
  readonly kind?: string;
}

export interface GeometryFinding {
  readonly kind: string;
  readonly side: string;
  readonly box: string;
  readonly frame: string;
  readonly gap?: number;
  readonly said?: string;
}

export interface StillsStateInfo {
  readonly name: string;
  readonly source: string;
  readonly window: ViewportWindow;
}

export interface StillsArmVisit {
  readonly region: RegionRect | null;
  readonly styles: Record<string, ReadonlyArray<string>> | null;
  readonly geometry: ReadonlyArray<GeometryFinding>;
  readonly error: string | null;
  readonly traceback: string | null;
}

export interface CompareResult {
  readonly changed: number;
  readonly regions: ReadonlyArray<RegionRect>;
}

const authoredClasses = (): Array<string> => {
  const classes = new Set<string>();
  for (const key of Object.keys(browserRegistryJson)) {
    if (key.startsWith("$") || isElementName(key)) continue;
    for (const match of key.matchAll(/\.(lf-[\w-]+)/g)) {
      classes.add(match[1]!);
    }
  }
  return [...classes].sort();
};

const readGeometry = (
  tab: VisitTab,
  upgraded: boolean,
  idioms: ReadonlyArray<string>,
): Effect.Effect<Array<GeometryFinding>, CliError.UserError> => {
  if (isIosTab(tab)) return Effect.succeed([]);
  return tryAsync(async () => {
    const findings: Array<GeometryFinding> = await frameEdgesInPage.call(
      "findings",
      tab,
      idioms,
    );
    const browser = tab.context().browser();
    if (upgraded && browser?.browserType().name() === "chromium") {
      await rendered(tab);
      for (const seen of await readRings(tab)) {
        const faults = [...seen.cuts, ...seen.covers];
        if (faults.length > 0) {
          findings.push({
            kind: "ring",
            side: "",
            box: seen.who,
            frame: "",
            said: faults.join("; "),
          });
        }
      }
    }
    return findings;
  });
};

interface CdpSheetHeader {
  readonly styleSheetId: string;
  readonly isConstructed?: boolean;
  readonly isInline?: boolean;
  readonly sourceURL?: string;
}

interface CdpMatchedRule {
  readonly origin: string;
  readonly styleSheetId?: string;
  readonly layers?: ReadonlyArray<{ readonly text?: string }>;
  readonly scopes?: ReadonlyArray<{ readonly text: string }>;
  readonly selectorList: { readonly text: string };
  readonly style: {
    readonly cssProperties: ReadonlyArray<{ readonly text?: string }>;
  };
}

const readDeclarationsForPage = (
  page: Playwright.Page,
  keys: ReadonlyArray<string>,
): Effect.Effect<Record<string, ReadonlyArray<string>>, unknown> =>
  tryAsync(async () => {
    const cdp = await page.context().newCDPSession(page);
    const sheets = new Map<string, CdpSheetHeader>();
    cdp.on("CSS.styleSheetAdded", (ev: { readonly header: CdpSheetHeader }) => {
      sheets.set(ev.header.styleSheetId, ev.header);
    });
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    await cdp.send("DOM.getDocument");

    const label = (rule: CdpMatchedRule): string => {
      const header = sheets.get(rule.styleSheetId ?? "");
      let sheet: string;
      if (rule.origin !== "regular") sheet = rule.origin;
      else if (header?.isConstructed) sheet = "constructed";
      else if (header?.isInline || !header?.sourceURL) sheet = "<style>";
      else sheet = header.sourceURL.split("/").at(-1) ?? header.sourceURL;
      const layers = (rule.layers ?? [])
        .map((layer) => layer.text || "anonymous")
        .join(".");
      return [
        sheet,
        ...(layers ? [`@layer ${layers}`] : []),
        ...(rule.scopes ?? []).map((scope) => `@scope ${scope.text}`),
        rule.selectorList.text,
      ].join(" ");
    };

    const out: Record<string, ReadonlyArray<string>> = {};
    for (const key of keys) {
      const el = (await cdp.send("Runtime.evaluate", {
        expression: `stillsRead.get(${JSON.stringify(key)})`,
      })) as { readonly result: { readonly objectId?: string } };
      if (!el.result.objectId) {
        out[key] = [];
        continue;
      }
      const node = (await cdp.send("DOM.requestNode", {
        objectId: el.result.objectId,
      })) as { readonly nodeId: number };
      const matched = (await cdp.send("CSS.getMatchedStylesForNode", node)) as {
        readonly matchedCSSRules: ReadonlyArray<{ readonly rule: CdpMatchedRule }>;
        readonly inlineStyle?: CdpMatchedRule["style"];
      };
      const rules: Array<readonly [string, CdpMatchedRule["style"]]> =
        matched.matchedCSSRules.map((entry) => [label(entry.rule), entry.rule.style]);
      if (matched.inlineStyle) {
        rules.push(["style attribute", matched.inlineStyle]);
      }
      out[key] = rules.flatMap(([ruleName, style]) =>
        style.cssProperties
          .filter((decl): decl is { readonly text: string } => decl.text !== undefined)
          .map((decl) => `${ruleName} { ${decl.text.trim().split(/\s+/).join(" ")} }`),
      );
    }
    await cdp.detach().catch(() => undefined);
    return out;
  });

export const geometryAdded = (
  base: ReadonlyArray<GeometryFinding>,
  head: ReadonlyArray<GeometryFinding>,
): Array<GeometryFinding> => {
  const key = (f: GeometryFinding) => JSON.stringify([f.kind, f.side, f.box, f.frame]);
  const seen = new Set(base.map(key));
  const fresh = new Map<string, GeometryFinding>();
  for (const f of head) {
    const k = key(f);
    if (!seen.has(k) && !fresh.has(k)) fresh.set(k, f);
  }
  return [...fresh.values()];
};

export const geometrySaid = (f: GeometryFinding): string =>
  f.kind === "ring"
    ? `ring on ${f.box}: ${f.said ?? ""}`
    : `${f.kind} ${f.side} ${f.gap}px: ${f.box} in ${f.frame}`;

const styleChanges = (
  base: Readonly<Record<string, ReadonlyArray<string>>>,
  head: Readonly<Record<string, ReadonlyArray<string>>>,
) => {
  const groups = new Map<
    string,
    { name: string; before: string; after: string; keys: Array<string> }
  >();
  for (const key of Object.keys(base)) {
    if (!(key in head)) continue;
    const b = base[key]!,
      h = head[key]!;
    for (let i = 0; i < STYLED.length; i++) {
      if (b[i] === h[i]) continue;
      const gk = `${STYLED[i]!}\0${b[i] ?? ""}\0${h[i] ?? ""}`;
      let g = groups.get(gk);
      if (!g) {
        g = { name: STYLED[i]!, before: b[i] ?? "", after: h[i] ?? "", keys: [] };
        groups.set(gk, g);
      }
      g.keys.push(key);
    }
  }
  const onlyIn = (a: Record<string, unknown>, b: Record<string, unknown>) => {
    const keys = new Set(Object.keys(a).filter((k) => !(k in b)));
    return [...keys].filter((k) => !keys.has(k.replace(/ >>? [^ ]+$/, ""))).sort();
  };
  const alone: ReadonlyArray<readonly [string, Array<string>]> = [
    ["only in base", onlyIn(base, head)],
    ["only in head", onlyIn(head, base)],
  ];
  const lines: Array<string> = [];
  const firsts = new Set<string>();
  const sorted = [...groups.values()].sort((a, b) => b.keys.length - a.keys.length);
  for (const g of sorted) {
    g.keys.sort();
    firsts.add(g.keys[0]!);
    lines.push(
      `${g.name}: ${g.before} -> ${g.after}  x${g.keys.length}`,
      ...g.keys.slice(0, 4).map((k) => `    ${k}`),
    );
  }
  for (const [heading, keys] of alone) {
    if (keys.length > 0)
      lines.push(
        `${heading}  x${keys.length}`,
        ...keys.slice(0, 4).map((k) => `    ${k}`),
      );
  }
  return {
    count:
      sorted.reduce((s, g) => s + g.keys.length, 0) +
      alone.reduce((s, [, ks]) => s + ks.length, 0),
    lines,
    firsts: [...firsts],
  };
};

const declarationChanges = (
  baseDecls: Readonly<Record<string, ReadonlyArray<string>>>,
  headDecls: Readonly<Record<string, ReadonlyArray<string>>>,
  keys: ReadonlyArray<string>,
): Array<string> => [
  "declarations that differ, on each group's first element",
  ...keys.flatMap((key) => {
    const diff = diffArrays(
      [...(baseDecls[key] ?? [])],
      [...(headDecls[key] ?? [])],
    ).flatMap((p) =>
      p.removed
        ? p.value.map((r) => `- ${r}`)
        : p.added
          ? p.value.map((r) => `+ ${r}`)
          : [],
    );
    return [
      `    ${key}`,
      ...(diff.length > 0
        ? diff
        : ["none: it inherits the difference or reads it from a custom property"]
      ).map((l) => `        ${l}`),
    ];
  }),
];

type CompareImagesFn = (
  base: HTMLImageElement,
  head: HTMLImageElement,
) => Promise<CompareResult>;

const scopedDifferences = (out: string) =>
  Effect.gen(function* () {
    const runtime = (yield* ServingRuntime).source;
    const shell = yield* launchHeadlessShell();
    const context = yield* scopedRenderContext(shell);
    yield* tryPlaywright(() =>
      context.route(`${ORIGIN}/**`, async (route) => {
        const reqPath = route.request().url().slice(ORIGIN.length);
        const pkgFile = path.join(DEFAULT_PACKAGE, reqPath.replace(/^\/+/, ""));
        if (reqPath === "/image-difference.js")
          await route.fulfill({ path: DIFFERENCE, contentType: "text/javascript" });
        else if (reqPath.startsWith("/vendor/") && existsSync(pkgFile))
          await route.fulfill({ path: pkgFile });
        else if (runtime.has(reqPath)) {
          const res = runtime.get(reqPath)!;
          await route.fulfill({ body: Buffer.from(res.data), contentType: res.mime });
        } else if (reqPath.endsWith(".png"))
          await route.fulfill({ path: path.join(out, reqPath.replace(/^\/+/, "")) });
        else await route.fulfill({ body: "<!doctype html>", contentType: "text/html" });
      }),
    );
    const page = yield* scopedRenderPage(context);
    const compareHandle = yield* tryPlaywright(async () => {
      await page.goto(`${ORIGIN}/`);
      return (await page.evaluateHandle(
        "(async () => (await import('/image-difference.js')).compareImages)()",
      )) as Playwright.JSHandle<CompareImagesFn>;
    });
    return {
      compare: (name: string) =>
        tryPlaywright(() =>
          compareHandle.evaluate(async (compareImages, stateName: string) => {
            const load = async (arm: string) => {
              const img = new Image();
              img.src = `/${stateName}/${arm}.png`;
              await img.decode();
              return img;
            };
            return compareImages(await load("base"), await load("head"));
          }, name),
        ),
      crop: (
        name: string,
        folder: string,
        regions: ReadonlyArray<RegionRect>,
        framing: ReadonlyArray<RegionRect> | null,
      ) =>
        tryPlaywright(async () => {
          const pngs = await page.evaluate(
            async ({ stateName, regs, frms, margin }) => {
              const load = async (arm: string) => {
                const img = new Image();
                img.src = `/${stateName}/${arm}.png`;
                await img.decode();
                return img;
              };
              const [baseImg, headImg] = await Promise.all([
                load("base"),
                load("head"),
              ]);
              const w = headImg.naturalWidth;
              const h = headImg.naturalHeight;
              const [l, t, r, b] =
                frms.length > 0
                  ? [
                      Math.max(
                        0,
                        Math.floor(Math.min(...frms.map((x) => x.x)) - margin),
                      ),
                      Math.max(
                        0,
                        Math.floor(Math.min(...frms.map((x) => x.y)) - margin),
                      ),
                      Math.min(
                        w,
                        Math.ceil(Math.max(...frms.map((x) => x.x + x.width)) + margin),
                      ),
                      Math.min(
                        h,
                        Math.ceil(
                          Math.max(...frms.map((x) => x.y + x.height)) + margin,
                        ),
                      ),
                    ]
                  : [0, 0, w, h];
              const cw = Math.max(1, r - l);
              const ch = Math.max(1, b - t);
              const toB64 = (c: HTMLCanvasElement) =>
                c.toDataURL("image/png").split(",")[1]!;
              const cropImg = (img: CanvasImageSource) => {
                const c = document.createElement("canvas");
                c.width = cw;
                c.height = ch;
                c.getContext("2d")!.drawImage(img, l, t, cw, ch, 0, 0, cw, ch);
                return toB64(c);
              };
              const full = document.createElement("canvas");
              full.width = w;
              full.height = h;
              const ctx = full.getContext("2d")!;
              ctx.drawImage(headImg, 0, 0);
              ctx.fillStyle = "rgba(255,255,255,0.6)";
              ctx.fillRect(0, 0, w, h);
              ctx.lineWidth = 3;
              for (const [color, isChanged] of [
                ["rgb(220,0,0)", true],
                ["rgb(40,110,230)", false],
              ] as const) {
                ctx.strokeStyle = color;
                for (const reg of regs) {
                  if (reg.side === "after" && (reg.kind === "changed") === isChanged) {
                    ctx.beginPath();
                    ctx.roundRect(
                      reg.x - 4,
                      reg.y - 3,
                      reg.width + 8,
                      reg.height + 6,
                      4,
                    );
                    ctx.stroke();
                  }
                }
              }
              return {
                base: cropImg(baseImg),
                head: cropImg(headImg),
                diff: cropImg(full),
              };
            },
            {
              stateName: name,
              regs: regions,
              frms: framing ?? regions,
              margin: CROP_MARGIN,
            },
          );
          for (const [f, b64] of [
            ["base-crop.png", pngs.base],
            ["head-crop.png", pngs.head],
            ["diff.png", pngs.diff],
          ] as const) {
            writeFileSync(path.join(folder, f), Buffer.from(b64, "base64"));
          }
        }),
    };
  });

export interface StillsDeps<R = never> {
  readonly states: ReadonlyArray<StillsStateInfo>;
  readonly out: string;
  readonly arms: Readonly<Record<string, string>>;
  readonly visitState: (req: {
    readonly state: StillsStateInfo;
    readonly folder: string;
  }) => Effect.Effect<
    {
      readonly arms: Record<string, StillsArmVisit>;
      readonly declarations: (
        keys: ReadonlyArray<string>,
      ) => Effect.Effect<
        Record<string, Record<string, ReadonlyArray<string>>>,
        unknown,
        R
      >;
    },
    unknown,
    R | Scope.Scope
  >;
  readonly compare: (name: string) => Effect.Effect<CompareResult, unknown, R>;
  readonly crop: (
    name: string,
    folder: string,
    regions: ReadonlyArray<RegionRect>,
    framing: ReadonlyArray<RegionRect> | null,
  ) => Effect.Effect<void, unknown, R>;
  readonly writeLine: (line: string) => Effect.Effect<void, never, R>;
}

/** Core orchestration loop for `leaf-dev stills`, testable without launching a browser. */
export const runStills = <R>(
  options: { readonly engine: VisitEngine },
  deps: StillsDeps<R>,
) =>
  Effect.gen(function* () {
    const failed = new Map<string, Array<string>>();
    const read = new Map<
      string,
      { changed: number; styles: number; faults: Array<string> }
    >();
    const recordFailure = (
      name: string,
      phase: string,
      message: string,
      traceback: string,
    ) => {
      failed.set(name, [...(failed.get(name) ?? []), `on ${phase}: ${message}`]);
      writeFileSync(path.join(deps.out, name, `${phase}-error.txt`), traceback, "utf8");
    };

    for (const state of deps.states) {
      const folder = path.join(deps.out, state.name);
      mkdirSync(folder, { recursive: true });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const visited = yield* deps.visitState({ state, folder });
          for (const [arm, entry] of Object.entries(visited.arms)) {
            if (entry.error)
              recordFailure(
                state.name,
                arm,
                entry.error,
                entry.traceback ?? entry.error,
              );
          }
          if (failed.has(state.name)) return;
          const exit = yield* Effect.exit(
            Effect.gen(function* () {
              const diff = yield* deps.compare(state.name);
              if (diff.changed) {
                const framing = Object.values(visited.arms)
                  .map((a) => a.region)
                  .filter((r) => r !== null);
                yield* deps.crop(
                  state.name,
                  folder,
                  diff.regions,
                  framing.length > 0 ? framing : null,
                );
              }
              const sc = styleChanges(
                visited.arms["base"]!.styles ?? {},
                visited.arms["head"]!.styles ?? {},
              );
              const lines = [...sc.lines];
              if (sc.firsts.length > 0 && options.engine === "chromium") {
                const decls = yield* visited.declarations(sc.firsts);
                lines.push(
                  ...declarationChanges(
                    decls["base"] ?? {},
                    decls["head"] ?? {},
                    sc.firsts,
                  ),
                );
              }
              if (lines.length > 0)
                writeFileSync(
                  path.join(folder, "styles.txt"),
                  `${lines.join("\n")}\n`,
                  "utf8",
                );
              read.set(state.name, {
                changed: diff.changed,
                styles: sc.count,
                faults: geometryAdded(
                  visited.arms["base"]!.geometry,
                  visited.arms["head"]!.geometry,
                ).map(geometrySaid),
              });
            }),
          );
          if (Exit.isFailure(exit)) {
            if (Cause.hasInterruptsOnly(exit.cause))
              return yield* Effect.failCause(exit.cause);
            const err = Cause.squash(exit.cause);
            recordFailure(state.name, "comparison", said(err), formatTraceback(err));
          }
        }),
      );
    }

    yield* deps.writeLine(describeArms(deps.arms));
    let unchanged = 0;
    for (const state of deps.states) {
      const errs = failed.get(state.name);
      if (errs) yield* deps.writeLine(`  failed  ${state.name} ${errs.join("; ")}`);
      else {
        const diff = read.get(state.name)!;
        if (diff.changed || diff.styles || diff.faults.length > 0) {
          yield* deps.writeLine(
            `  changed ${state.name}: ${diff.changed} px, ${diff.styles} styles -> ${path.join(deps.out, state.name)}`,
          );
          for (const fault of diff.faults) yield* deps.writeLine(`    adds ${fault}`);
        } else unchanged += 1;
      }
    }
    yield* deps.writeLine(`${unchanged} of ${deps.states.length} states unchanged`);
    yield* deps.writeLine(`files in ${deps.out}`);
    return { failedCount: failed.size };
  });

const StillsLayer = ServingRuntime.layer.pipe(Layer.provideMerge(VisitsLayer));

export default Command.make(
  "stills",
  {
    base: pairedBaseFlag,
    names: Flag.String("state").pipe(
      Flag.atLeast(0),
      Flag.withMetavar("NAME"),
      Flag.withDescription(
        "Capture a state of dev/ts/lib/states/; repeat for more. Defaults to them all.",
      ),
    ),
    authored: authoredFlag,
    viewport: viewportFlag,
    scheme: schemeFlag,
    touch: touchFlag,
    engine: visitEngineFlag,
  },
  Effect.fn(function* ({ base, names, authored, viewport, scheme, touch, engine }) {
    if (base) yield* armCommit(base);
    const result = yield* Effect.scoped(
      Effect.gen(function* () {
        const resolved = yield* resolveStates(
          names,
          Option.getOrNull(viewport),
          Option.getOrNull(touch),
        );
        const byName = new Map(resolved.map((entry) => [entry.state.name, entry]));
        const { outDir: out, scratch } = yield* runDirectory(REPO_ROOT, "stills");
        const arms = yield* chooseArms(base, scratch);
        const armCommits: Record<string, string> = {
          ...(arms.base ? { base: arms.base.commit } : {}),
          head: arms.head.commit,
        };
        const browser = yield* launchVisitBrowser(engine, scheme);
        const diffs = yield* scopedDifferences(out);
        const idioms = authoredClasses();
        const expect = engine === "ios" ? undefined : yield* loadPlaywrightExpect();

        return yield* runStills(
          { engine },
          {
            states: resolved.map((entry) => ({
              name: entry.state.name,
              source: entry.source,
              window: entry.window,
            })),
            out,
            arms: armCommits,
            ...diffs,
            writeLine: (line) => Console.log(line),
            visitState: ({ state: stateInfo, folder }) =>
              Effect.gen(function* () {
                const entry = byName.get(stateInfo.name)!;
                const found = yield* visitArms(
                  browser,
                  arms,
                  entry.state,
                  entry.source,
                  path.join(scratch, entry.state.name),
                  {
                    window: entry.window,
                    scheme,
                    scale: SCALE,
                    authored,
                    read: (arm, visit) =>
                      Effect.gen(function* () {
                        const tab = visit.page!;
                        if (entry.state.region && !isIosTab(tab)) {
                          const target = tab.locator(entry.state.region);
                          yield* tryAsync(() => expect!(target).toBeVisible());
                          const box = yield* tryAsync(() => target.boundingBox());
                          const vp = tab.viewportSize();
                          if (box !== null && vp !== null) {
                            const x = Math.max(0, box.x - 8);
                            const y = Math.max(0, box.y - 8);
                            visit.reading["region"] = {
                              x: x * SCALE,
                              y: y * SCALE,
                              width:
                                (Math.min(vp.width, box.x + box.width + 8) - x) * SCALE,
                              height:
                                (Math.min(vp.height, box.y + box.height + 8) - y) *
                                SCALE,
                            } satisfies RegionRect;
                          }
                        }
                        const rawStyles = yield* isIosTab(tab)
                          ? tab.evaluate<ReturnType<typeof readStyles>>(
                              String(readStyles),
                              STYLED,
                            )
                          : tryAsync(() => tab.evaluate(readStyles, STYLED));
                        const styles: Record<string, ReadonlyArray<string>> = {};
                        for (const [k, face] of Object.entries(rawStyles.elements)) {
                          styles[k] = rawStyles.faces[face]!;
                        }
                        visit.reading["styles"] = styles;
                        visit.reading["geometry"] = yield* readGeometry(
                          tab,
                          entry.state.upgraded,
                          idioms,
                        );
                        const png = yield* screenshotTab(tab);
                        writeFileSync(path.join(folder, `${arm}.png`), png);
                      }),
                  },
                );

                const armVisits: Record<string, StillsArmVisit> = {};
                const pagesByArm = new Map<string, Visit>();
                for (const v of found) {
                  pagesByArm.set(v.arm, v);
                  armVisits[v.arm] = {
                    region: (v.reading["region"] as RegionRect | undefined) ?? null,
                    styles:
                      (v.reading["styles"] as
                        | Record<string, ReadonlyArray<string>>
                        | undefined) ?? null,
                    geometry:
                      (v.reading["geometry"] as
                        | ReadonlyArray<GeometryFinding>
                        | undefined) ?? [],
                    error: v.error !== null ? said(v.error) : null,
                    traceback: v.error !== null ? formatTraceback(v.error) : null,
                  };
                }

                return {
                  arms: armVisits,
                  declarations: (keys) =>
                    Effect.gen(function* () {
                      const outDecls: Record<
                        string,
                        Record<string, ReadonlyArray<string>>
                      > = {};
                      for (const [arm, visit] of pagesByArm) {
                        if (visit.page !== null && !isIosTab(visit.page)) {
                          outDecls[arm] = yield* readDeclarationsForPage(
                            visit.page,
                            keys,
                          );
                        }
                      }
                      return outDecls;
                    }),
                };
              }),
          },
        );
      }),
    ).pipe(Effect.provide(StillsLayer));
    if (result.failedCount > 0) process.exitCode = 1;
  }),
).pipe(
  Command.withDescription(
    `Screenshot UI states on the base's runtime and this working tree's, in Chromium, Firefox, WebKit or Safari on an iPhone simulator (--browser), and crop each state that changed into a before/after pair under .tmp/stills/.

--viewport, --scheme and --touch set the window of every state captured; a state that names its own window keeps it unless --viewport gives another, and --touch or --no-touch sets the pointer of either. The iPhone sets its own window, and its Safari takes no input, so only a state at rest captures there.`,
  ),
);
