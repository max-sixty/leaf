/**
 * Screenshot UI states on a base's runtime and this working tree's, and show which ones
 * changed, comparing pixels via `packages/default/widgets/image-difference.js` and
 * reporting computed style, matched declaration (Chromium CDP), and geometry differences.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { diffArrays } from "diff";
import {
  Cause,
  Console,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  type Scope,
} from "effect";
import { Command, Flag } from "effect/cli";
import {
  scopedRenderContext,
  scopedRenderPage,
  tryPlaywright,
} from "../../../server/render/probes.ts";
import { ServingRuntime } from "../../../server/serving/runtime.ts";
import {
  type Arm,
  armCommit,
  authoredFlag,
  chooseArms,
  describeArms,
  namedSource,
  PagePrepLayer,
  pairedBaseFlag,
  runDirectory,
  toDevToolError,
} from "../lib/arms.ts";
import { userError } from "../lib/cli.ts";
import {
  chosenWindow,
  type Engine,
  engineFlag,
  formatTraceback,
  resolveViewport,
  said,
  schemeFlag,
  scopedHeadlessShell,
  touchFlag,
  viewportFlag,
  type Window,
} from "../lib/browser.ts";
import {
  listPythonStates,
  scopedPythonStillsWorker,
  type StateInfo,
  type GeometryFinding,
  type RegionRect,
  type StillsWorkerVisit,
} from "../lib/py-states.ts";
import { REPO_ROOT } from "../lib/repo.ts";

const OUT = path.join(REPO_ROOT, ".tmp", "stills");
const DEFAULT_PACKAGE = path.join(REPO_ROOT, "packages", "default");
const DIFFERENCE = path.join(DEFAULT_PACKAGE, "widgets", "image-difference.js");
const ORIGIN = "http://stills.invalid";
const CROP_MARGIN = 32;
const SCALE = 2;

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

const STYLES = `(properties) => {
  const skip = new Set(["head", "script", "style", "template", "link", "meta"]);
  const faces = new Map(), elements = {}, read = (window.stillsRead = new Map());
  const valuesOf = Element.prototype.computedStyleMap
    ? (el) => { const s = el.computedStyleMap(); return properties.map((n) => String(s.get(n))); }
    : (el) => { const s = getComputedStyle(el); return properties.map((n) => s.getPropertyValue(n)); };
  const walk = (parent, prefix) => {
    const seen = {};
    for (const el of parent.children) {
      if (skip.has(el.localName)) continue;
      const label = el.localName + (el.id && !el.id.startsWith("lf-") ? \`#\${el.id}\` : [...el.classList].slice(0, 2).map((n) => \`.\${n}\`).join(""));
      seen[label] = (seen[label] ?? -1) + 1;
      const key = prefix + label + (seen[label] ? \`:\${seen[label]}\` : "");
      const face = JSON.stringify(valuesOf(el));
      if (!faces.has(face)) faces.set(face, faces.size);
      elements[key] = faces.get(face);
      read.set(key, el);
      walk(el, \`\${key} > \`);
      if (el.shadowRoot) walk(el.shadowRoot, \`\${key} >> \`);
    }
  };
  walk(document, "");
  return { faces: [...faces.keys()].map((f) => JSON.parse(f)), elements };
}`;

export interface CompareResult {
  readonly changed: number;
  readonly regions: ReadonlyArray<RegionRect>;
}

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

const COMPARE_PAIR_JS = `async (compareImages, stateName) => { const load = async (arm) => { const img = new Image(); img.src = "/" + stateName + "/" + arm + ".png"; await img.decode(); return img; }; return compareImages(await load("base"), await load("head")); }`;
const CROP_PAIR_JS = `async ({ stateName, regs, frms, margin }) => {
  const load = async (arm) => { const img = new Image(); img.src = "/" + stateName + "/" + arm + ".png"; await img.decode(); return img; };
  const [baseImg, headImg] = await Promise.all([load("base"), load("head")]);
  const w = headImg.naturalWidth, h = headImg.naturalHeight;
  const [l, t, r, b] = frms.length > 0
    ? [Math.max(0, Math.floor(Math.min(...frms.map((x) => x.x)) - margin)), Math.max(0, Math.floor(Math.min(...frms.map((x) => x.y)) - margin)), Math.min(w, Math.ceil(Math.max(...frms.map((x) => x.x + x.width)) + margin)), Math.min(h, Math.ceil(Math.max(...frms.map((x) => x.y + x.height)) + margin))]
    : [0, 0, w, h];
  const cw = Math.max(1, r - l), ch = Math.max(1, b - t);
  const toB64 = (c) => c.toDataURL("image/png").split(",")[1];
  const cropImg = (img) => { const c = document.createElement("canvas"); c.width = cw; c.height = ch; c.getContext("2d").drawImage(img, l, t, cw, ch, 0, 0, cw, ch); return toB64(c); };
  const full = document.createElement("canvas"); full.width = w; full.height = h;
  const ctx = full.getContext("2d"); ctx.drawImage(headImg, 0, 0); ctx.fillStyle = "rgba(255,255,255,0.6)"; ctx.fillRect(0, 0, w, h); ctx.lineWidth = 3;
  for (const [color, isChanged] of [["rgb(220,0,0)", true], ["rgb(40,110,230)", false]]) {
    ctx.strokeStyle = color;
    for (const reg of regs) if (reg.side === "after" && (reg.kind === "changed") === isChanged) { ctx.beginPath(); ctx.roundRect(reg.x - 4, reg.y - 3, reg.width + 8, reg.height + 6, 4); ctx.stroke(); }
  }
  return { base: cropImg(baseImg), head: cropImg(headImg), diff: cropImg(full) };
}`;

const scopedDifferences = (out: string) =>
  Effect.gen(function* () {
    const runtime = (yield* ServingRuntime).source;
    const context = yield* scopedRenderContext(yield* scopedHeadlessShell);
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
      return page.evaluateHandle(
        "(async () => (await import('/image-difference.js')).compareImages)()",
      );
    });
    return {
      compare: (name: string) =>
        Effect.tryPromise({
          try: () =>
            compareHandle.evaluate(
              new Function("return " + COMPARE_PAIR_JS)() as (
                fn: unknown,
                s: string,
              ) => Promise<CompareResult>,
              name,
            ),
          catch: toDevToolError,
        }),
      crop: (
        name: string,
        folder: string,
        regions: ReadonlyArray<RegionRect>,
        framing: ReadonlyArray<RegionRect> | null,
      ) =>
        Effect.tryPromise({
          try: async () => {
            const pngs = (await page.evaluate(
              `(${CROP_PAIR_JS})(${JSON.stringify({ stateName: name, regs: regions, frms: framing ?? regions, margin: CROP_MARGIN })})`,
            )) as { base: string; head: string; diff: string };
            for (const [f, b64] of [
              ["base-crop.png", pngs.base],
              ["head-crop.png", pngs.head],
              ["diff.png", pngs.diff],
            ] as const) {
              writeFileSync(path.join(folder, f), Buffer.from(b64, "base64"));
            }
          },
          catch: toDevToolError,
        }),
    };
  });

export interface StillsDeps<R = never> {
  readonly states: ReadonlyArray<StateInfo>;
  readonly out: string;
  readonly arms: Readonly<Record<string, Arm>>;
  readonly resolveSource: (name: string) => Effect.Effect<string, unknown, R>;
  readonly visitState: (req: {
    readonly state: StateInfo;
    readonly source: string;
    readonly folder: string;
    readonly window: Window;
  }) => Effect.Effect<
    {
      readonly arms: Record<string, StillsWorkerVisit>;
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
  options: {
    readonly names: ReadonlyArray<string>;
    readonly viewport?: Window | undefined;
    readonly touch?: boolean | undefined;
    readonly engine: Engine;
  },
  deps: StillsDeps<R>,
) =>
  Effect.gen(function* () {
    const known = new Set(deps.states.map((s) => s.name));
    for (const name of options.names)
      if (!known.has(name))
        return yield* userError(`unknown state ${JSON.stringify(name)}`);
    const states =
      options.names.length > 0
        ? deps.states.filter((s) => options.names.includes(s.name))
        : deps.states;
    const sources = new Map<string, string>();
    for (const state of states)
      sources.set(state.name, yield* deps.resolveSource(state.source));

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

    for (const state of states) {
      const folder = path.join(deps.out, state.name);
      mkdirSync(folder, { recursive: true });
      const window = chosenWindow(state.window, options.viewport, options.touch);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const visited = yield* deps.visitState({
            state,
            source: sources.get(state.name)!,
            folder,
            window,
          });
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
    for (const state of states) {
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
    yield* deps.writeLine(`${unchanged} of ${states.length} states unchanged`);
    yield* deps.writeLine(`files in ${deps.out}`);
    return { failedCount: failed.size };
  });

export default Command.make(
  "stills",
  {
    base: pairedBaseFlag,
    names: Flag.String("state").pipe(
      Flag.atLeast(0),
      Flag.withMetavar("NAME"),
      Flag.withDescription(
        "Capture a state of dev/leaf_dev/states.py; repeat for more. Defaults to them all.",
      ),
    ),
    authored: authoredFlag,
    viewport: viewportFlag,
    scheme: schemeFlag,
    touch: touchFlag,
    engine: engineFlag,
  },
  Effect.fn(function* ({ base, names, authored, viewport, scheme, touch, engine }) {
    if (base) yield* armCommit(base);
    const parsedViewport = yield* resolveViewport(viewport);
    const states = yield* listPythonStates;
    const out = yield* runDirectory(OUT);
    const result = yield* Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const scratch = yield* fs.makeTempDirectoryScoped({ directory: out });
        const diffs = yield* scopedDifferences(out);
        const arms = yield* chooseArms(base, scratch);
        const worker = yield* scopedPythonStillsWorker({
          engine,
          scheme,
          scale: SCALE,
          authored,
          styled: STYLED,
          stylesJs: STYLES,
          arms,
        });
        return yield* runStills(
          {
            names,
            viewport: parsedViewport,
            touch: Option.getOrUndefined(touch),
            engine,
          },
          {
            states,
            out,
            arms,
            resolveSource: (name) => namedSource(name),
            ...diffs,
            writeLine: (line) => Console.log(line),
            visitState: ({ state, source, folder, window }) =>
              Effect.gen(function* () {
                yield* Effect.addFinalizer((exit) =>
                  Exit.isSuccess(exit)
                    ? worker.closeState.pipe(Effect.ignore)
                    : Effect.void,
                );
                const visited = yield* worker.visit({
                  state: state.name,
                  source,
                  folder,
                  scratch: path.join(scratch, state.name),
                  window,
                });
                return { arms: visited, declarations: worker.declarations };
              }),
          },
        );
      }),
    ).pipe(Effect.provide(ServingRuntime.layer.pipe(Layer.provide(PagePrepLayer))));
    if (result.failedCount > 0) process.exitCode = 1;
  }),
).pipe(
  Command.withDescription(
    `Screenshot UI states on the base's runtime and this working tree's, in Chromium, Firefox, WebKit or Safari on an iPhone simulator (--browser), and crop each state that changed into a before/after pair under .tmp/stills/.

--viewport, --scheme and --touch set the window of every state captured; a state that names its own window keeps it unless --viewport gives another, and --touch or --no-touch sets the pointer of either. The iPhone sets its own window, and its Safari takes no input, so only a state at rest captures there.`,
  ),
);
