/**
 * Open one page in a browser, bring it to a state, and print what it shows.
 *
 * SOURCE is a page name, an authored `.html` path built fresh and served by a snapshot
 * of this working tree, or any http(s) URL. `--state NAME` opens a state of
 * `dev/ts/lib/states/`. `--base[=REF]` adds the merge base or REF before `head`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Console, Effect, FileSystem, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import type * as Playwright from "playwright-core";
import {
  armCommit,
  type Arms,
  authoredFlag,
  chooseArms,
  optionalBaseFlag,
} from "../lib/arms.ts";
import {
  chosenWindow,
  evalExpression,
  parseWindow,
  schemeFlag,
  touchFlag,
  viewportFlag,
  visitEngineFlag,
  WINDOWS,
} from "../lib/browser.ts";
import { runDirectory, tryAsync, userError } from "../lib/cli.ts";
import { namedSource } from "../lib/page-fixtures.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import { makeState, stateByName } from "../lib/states/index.ts";
import {
  type DriveContext,
  formatTraceback,
  isIosTab,
  launchVisitBrowser,
  said,
  screenshotTab,
  type State,
  visitArms,
  VisitsLayer,
  type VisitStep,
} from "../lib/visits.ts";

const OUT = path.join(REPO_ROOT, ".tmp", "probe");
const FRAMES_SCRIPT = path.join(REPO_ROOT, "dev", "scripts", "frames.js");
const ANIMATIONS_SCRIPTS = ["animations.js", "jumps.js"].map((file) =>
  path.join(REPO_ROOT, "dev", "scripts", file),
);
const STEP_VERBS = ["press", "type", "click", "focus"] as const;

const beginFrames = (expression: string): void => {
  let read: (() => unknown) | null = null;
  try {
    const v: unknown = (0, eval)(`(${expression})`);
    if (typeof v === "function") read = v as () => unknown;
  } catch (e) {
    if (e instanceof SyntaxError) throw e;
  }
  read ??= () => (0, eval)(`(${expression})`);
  const frames = (
    globalThis as unknown as {
      readonly lfFrames: { begin(reader: () => unknown): void };
    }
  ).lfFrames;
  frames.begin(() => {
    try {
      return read!();
    } catch (e) {
      return { error: String(e) };
    }
  });
};

export interface ParsedStep {
  readonly raw: string;
  readonly verb: (typeof STEP_VERBS)[number];
  readonly arg: string;
}

export const parseStep = (raw: string): ParsedStep | null => {
  const idx = raw.indexOf(":");
  const verb = idx > 0 ? raw.slice(0, idx) : "";
  const arg = idx > 0 ? raw.slice(idx + 1) : "";
  return (STEP_VERBS as ReadonlyArray<string>).includes(verb) && arg
    ? { raw, verb: verb as ParsedStep["verb"], arg }
    : null;
};

export const isHttpUrl = (raw: string): boolean => {
  const parsed = URL.parse(raw);
  return (
    parsed !== null && (parsed.protocol === "http:" || parsed.protocol === "https:")
  );
};

const runStepVerb = async (page: Playwright.Page, step: ParsedStep): Promise<void> => {
  switch (step.verb) {
    case "press":
      await page.keyboard.press(step.arg);
      return;
    case "type":
      await page.keyboard.type(step.arg);
      return;
    case "click":
      await page.locator(step.arg).first().click();
      return;
    case "focus":
      await page.locator(step.arg).first().focus();
      return;
  }
};

type JourneyFn = (
  page: Playwright.Page,
  expect: DriveContext["expect"],
) => Promise<unknown> | unknown;

const loadJourney = Effect.fn("probe.loadJourney")(function* (filePath: string) {
  const resolved = path.resolve(filePath);
  const mod = (yield* tryAsync(() => import(pathToFileURL(resolved).href))) as {
    readonly run?: unknown;
  };
  if (typeof mod.run !== "function") {
    return yield* userError("the journey must define run(page)");
  }
  return mod.run as JourneyFn;
});

export default Command.make(
  "probe",
  {
    sourceArg: Argument.String("source").pipe(Argument.optional),
    stateName: Flag.String("state").pipe(
      Flag.optional,
      Flag.withMetavar("NAME"),
      Flag.withDescription("Open a state of dev/ts/lib/states/ in place of SOURCE."),
    ),
    authored: authoredFlag,
    rawSteps: Flag.String("do").pipe(
      Flag.atLeast(0),
      Flag.withMetavar("VERB:ARG"),
      Flag.withDescription("An input step, VERB:ARG, run in order; repeat for more."),
    ),
    expression: Flag.String("js").pipe(
      Flag.optional,
      Flag.withDescription(
        "JavaScript expression or function to evaluate once settled; its JSON value is `result`.",
      ),
    ),
    frameExpression: Flag.String("frames").pipe(
      Flag.optional,
      Flag.withDescription(
        "JavaScript expression or function read after every frame the page draws, from the first --do step until the page settles; its values are `frames`.",
      ),
    ),
    animations: Flag.Boolean("animations").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Record finite Web Animations, shadow-root CSS transitions/animations, and smooth scrolls started during --do steps or --journey, printed as `animations`, and each part that jumped to its place beside one that moved there, printed as `jumps`.",
      ),
    ),
    log: Flag.File("log", { mustExist: true }).pipe(
      Flag.optional,
      Flag.withDescription(
        "A JSON-lines file of events to admit before the page loads.",
      ),
    ),
    shot: Flag.Boolean("shot").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Screenshot the viewport."),
    ),
    journey: Flag.File("journey", { mustExist: true }).pipe(
      Flag.optional,
      Flag.withDescription(
        "TypeScript or JavaScript module exporting run(page, expect); run after --do steps. Its return is JSON and is the arm's `result`, as --js's value is; the two are exclusive.",
      ),
    ),
    recordDir: Flag.Directory("record").pipe(
      Flag.optional,
      Flag.withDescription(
        "Write a Playwright trace and video to DIR/ARM, including failures.",
      ),
    ),
    motion: Flag.Literals("motion", ["reduce", "no-preference"]).pipe(
      Flag.optional,
      Flag.withDescription(
        "Defaults to normal motion, as the user sees it; reduce settles transitions at once.",
      ),
    ),
    viewport: viewportFlag,
    scheme: schemeFlag,
    touch: touchFlag,
    engine: visitEngineFlag,
    throttle: Flag.Finite("cpu-throttle").pipe(
      Flag.optional,
      Flag.withDescription(
        "Slow Chromium's CPU this many times from before the page loads (>= 1).",
      ),
    ),
    base: optionalBaseFlag,
  },
  Effect.fn(function* (args) {
    if (Option.isSome(args.sourceArg) === Option.isSome(args.stateName)) {
      return yield* userError("give either SOURCE or --state NAME");
    }
    if (Option.isSome(args.expression) && Option.isSome(args.journey)) {
      return yield* userError(
        "--js and --journey both set `result`; have the journey return the value",
      );
    }
    const throttle = Option.getOrUndefined(args.throttle);
    if (throttle !== undefined && throttle < 1) {
      return yield* userError("--cpu-throttle must be at least 1");
    }
    if (throttle !== undefined && args.engine !== "chromium") {
      return yield* userError(
        `--cpu-throttle needs Chromium's CDP, not ${args.engine}`,
      );
    }
    const recordDir = Option.getOrUndefined(args.recordDir);
    if (args.engine === "ios" && recordDir !== undefined) {
      return yield* userError("--record needs Playwright, which --browser ios lacks");
    }
    const baseOpt = Option.getOrUndefined(args.base);
    if (baseOpt) yield* armCommit(baseOpt);

    const parsedSteps: Array<ParsedStep> = [];
    for (const raw of args.rawSteps) {
      const parsed = parseStep(raw);
      if (parsed === null) {
        return yield* userError(
          `${JSON.stringify(raw)}: a step is VERB:ARG, VERB one of press, type, click, focus`,
        );
      }
      parsedSteps.push(parsed);
    }

    const rawSource = Option.getOrUndefined(args.sourceArg);
    const isUrl = rawSource !== undefined && isHttpUrl(rawSource);
    const logPath = Option.getOrUndefined(args.log);
    if (isUrl && (baseOpt !== undefined || logPath !== undefined || args.authored)) {
      return yield* userError(
        "--base, --authored and --log require a Leaf source, not a URL",
      );
    }

    const vpRaw = Option.getOrUndefined(args.viewport);
    const parsedViewport = vpRaw !== undefined ? yield* parseWindow(vpRaw) : null;
    const stateName = Option.getOrUndefined(args.stateName);

    let state: State;
    let source: string;
    if (stateName !== undefined) {
      state = yield* stateByName(stateName);
      source = yield* namedSource(state.source);
    } else {
      source = isUrl
        ? rawSource!
        : rawSource!.endsWith(".html")
          ? path.resolve(rawSource!)
          : yield* namedSource(rawSource!);
      state = makeState(source, source);
    }

    const window = chosenWindow(
      stateName !== undefined ? state.window : WINDOWS.macbook,
      parsedViewport,
      Option.getOrUndefined(args.touch),
    );

    const journeyPath = Option.getOrUndefined(args.journey);
    const journeyRun =
      journeyPath !== undefined ? yield* loadJourney(journeyPath) : undefined;

    let steps: Array<VisitStep> = parsedSteps.map((step) => ({
      label: step.raw,
      run: (page) => runStepVerb(page, step),
    }));

    if (args.animations) {
      const animJs = ANIMATIONS_SCRIPTS.map((file) => readFileSync(file, "utf8")).join(
        "\n",
      );
      steps = [
        {
          label: "animations",
          run: async (page) => {
            await page.evaluate(animJs);
            await page.evaluate("lfAnimations.begin(); lfJumps.begin()");
          },
        },
        ...steps.map((step) => ({
          label: step.label,
          run: async (page: Playwright.Page, ctx: DriveContext) => {
            await page.evaluate((name: string) => {
              (
                globalThis as unknown as {
                  readonly lfAnimations?: { step(label: string): void };
                }
              ).lfAnimations?.step(name);
            }, step.label);
            return step.run(page, ctx);
          },
        })),
      ];
      if (journeyRun !== undefined) {
        steps.push({
          label: "animations:journey",
          run: async (page) => {
            await page.evaluate("globalThis.lfAnimations?.step('journey')");
          },
        });
      }
    }

    const frameExpression = Option.getOrUndefined(args.frameExpression);
    if (frameExpression !== undefined || args.animations) {
      const framesJs = readFileSync(FRAMES_SCRIPT, "utf8");
      steps = [
        {
          label: "frames",
          run: async (page) => {
            await page.evaluate(framesJs);
            if (frameExpression !== undefined)
              await page.evaluate(beginFrames, frameExpression);
          },
        },
        ...steps,
      ];
    }

    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(OUT, { recursive: true });
    let evidenceDir: string | undefined;
    const ensureEvidenceDir = () =>
      Effect.gen(function* () {
        evidenceDir ??= (yield* Effect.scoped(runDirectory(REPO_ROOT, "probe"))).outDir;
        return evidenceDir;
      });
    if (args.shot) yield* ensureEvidenceDir();

    const expression = Option.getOrUndefined(args.expression);
    const resolvedRecordDir = recordDir ? path.resolve(recordDir) : null;

    const failed = yield* Effect.scoped(
      Effect.gen(function* () {
        const built = yield* fs.makeTempDirectoryScoped({ directory: OUT });
        const arms: Arms = isUrl
          ? { head: { directory: REPO_ROOT, commit: yield* armCommit(null) } }
          : yield* chooseArms(baseOpt, built);
        const browser = yield* launchVisitBrowser(args.engine, args.scheme);

        const visited = yield* visitArms(browser, arms, state, source, built, {
          window,
          scheme: args.scheme,
          motion: Option.getOrElse(args.motion, () => "no-preference" as const),
          log: logPath ? path.resolve(logPath) : null,
          authored: args.authored,
          steps,
          ...(journeyRun !== undefined
            ? { run: (page, ctx) => Promise.resolve(journeyRun(page, ctx.expect)) }
            : {}),
          recordDir: resolvedRecordDir,
          throttle: throttle ?? null,
          isUrl,
          read: (arm, visit) =>
            Effect.gen(function* () {
              const tab = visit.page!;
              const evalTab = <A = unknown>(expr: string) =>
                isIosTab(tab)
                  ? tab.evaluate<A>(expr)
                  : tryAsync(() => evalExpression<A>(tab, expr));
              if (frameExpression !== undefined) {
                visit.doing = "frames";
                visit.reading["frames"] = yield* evalTab(
                  "() => globalThis.lfFrames?.end() ?? []",
                );
              }
              if (args.animations) {
                visit.doing = "animations";
                visit.reading["animations"] = yield* evalTab(
                  "() => globalThis.lfAnimations?.end() ?? []",
                );
                visit.reading["jumps"] = yield* evalTab(
                  "() => globalThis.lfJumps?.end() ?? []",
                );
              }
              if (expression !== undefined) {
                visit.doing = "js";
                visit.reading["result"] = yield* evalTab(expression);
              }
              if (evidenceDir !== undefined) {
                visit.doing = "shot";
                const shotPath = path.join(evidenceDir, `${arm}.png`);
                visit.reading["shot"] = shotPath;
                writeFileSync(shotPath, yield* screenshotTab(tab));
              }
            }),
        });

        let anyFailed = false;
        for (const visit of visited) {
          const reading: Record<string, unknown> = { ...visit.reading };
          if (visit.error !== null) {
            anyFailed = true;
            reading["failed"] = `${visit.doing}: ${said(visit.error)}`;
            const tbPath = path.join(
              yield* ensureEvidenceDir(),
              `${visit.arm}-error.txt`,
            );
            writeFileSync(tbPath, formatTraceback(visit.error), "utf8");
            reading["traceback"] = tbPath;
          }
          yield* Console.log(
            JSON.stringify({ arm: visit.arm, commit: visit.commit, ...reading }),
          );
        }
        return anyFailed;
      }),
    ).pipe(Effect.provide(VisitsLayer));

    if (failed) {
      return yield* userError("probe failed; see the arm's reading and recording");
    }
  }),
).pipe(
  Command.withDescription(
    `Open SOURCE, or a state with --state NAME, in Chromium, Firefox or WebKit, or Safari on an iPhone simulator (--browser), run each --do step, and print what --js or --journey returns.

SOURCE is an example or fixture name, an authored .html path built fresh from this working tree (with its companions beside it), or any http(s) URL. --base builds the base's page from this working tree's source too unless --authored is set.

Each --do step is one input, run after the state's:
  press:KEY   a key or chord, as Playwright names it (Tab, Shift+a)
  type:TEXT   type characters into the focused element
  click:SEL   click the first element matching the CSS selector
  focus:SEL   focus it

--log FILE admits each line, one event as its writer would hand it to the log, after the source's own history and before the page loads, so a user's message in it is still waiting for its delivery. A line may name its id for a later one to answer; give the revision a message was made on:
  {"kind":"comment","author":"user","revision":1,"id":"q","text":"Can the gutters wait?","anchor":{"element":"gutters"}}
  {"kind":"reply","author":"agent","agent":"Codex","parent":"q","revision":1,"text":"Until spring, yes."}
  {"kind":"resolve","author":"user","thread":"q"}

Prints one JSON line per arm, base before head, each with its commit: startup phases and resources; layout_shifts; main_thread long animation frames during startup and interaction; result (from --js or --journey); failed and traceback (under .tmp/probe/); console errors and warnings; shot (with --shot); frames (with --frames); animations and jumps (with --animations); and recording (with --record, viewable via \`dev/leaf-dev trace-server DIR/head/trace.zip\`). On --browser ios, the iPhone sets viewport/touch/motion, takes no input, lacks --record, and reports logged runtime errors instead of console.`,
  ),
);
