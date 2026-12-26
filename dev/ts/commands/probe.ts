/**
 * Open one page in a browser, bring it to a state, and print what it shows.
 *
 * SOURCE is a page name, an authored `.html` path built fresh and served by a snapshot
 * of this working tree, or any http(s) URL. `--state NAME` opens a state of
 * `dev/leaf_dev/states.py`. `--base[=REF]` adds the merge base or REF before `head`.
 */
import { writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Console, Effect, FileSystem, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import {
  type Arm,
  armCommit,
  authoredFlag,
  chooseArms,
  namedSource,
  optionalBaseFlag,
  PagePrepLayer,
  runDirectory,
} from "../lib/arms.ts";
import { userError } from "../lib/cli.ts";
import {
  chosenWindow,
  engineFlag,
  resolveViewport,
  schemeFlag,
  touchFlag,
  viewportFlag,
  WINDOWS,
} from "../lib/browser.ts";
import { listPythonStates, runPythonProbe, type StateInfo } from "../lib/py-states.ts";
import { REPO_ROOT } from "../lib/repo.ts";

const OUT = path.join(REPO_ROOT, ".tmp", "probe");
const BEGIN_FRAMES = `(expression) => {
  let read = null;
  try { const v = (0, eval)(\`(\${expression})\`); if (typeof v === "function") read = v; }
  catch (e) { if (e instanceof SyntaxError) throw e; }
  read ??= () => (0, eval)(\`(\${expression})\`);
  lfFrames.begin(() => { try { return read(); } catch (e) { return { error: String(e) }; } });
}`;

const STEP_VERBS = ["press", "type", "click", "focus"];

export interface ParsedStep {
  readonly raw: string;
  readonly verb: "press" | "type" | "click" | "focus";
  readonly arg: string;
}

export const parseStep = (raw: string): ParsedStep | null => {
  const idx = raw.indexOf(":");
  const verb = idx > 0 ? raw.slice(0, idx) : "";
  const arg = idx > 0 ? raw.slice(idx + 1) : "";
  return STEP_VERBS.includes(verb) && arg
    ? { raw, verb: verb as ParsedStep["verb"], arg }
    : null;
};

export const resolveSourceArg = (raw: string) =>
  Effect.gen(function* () {
    const parsed = URL.parse(raw);
    if (parsed && (parsed.protocol === "http:" || parsed.protocol === "https:")) {
      return { source: raw, isUrl: true } as const;
    }
    const expanded =
      raw === "~"
        ? os.homedir()
        : raw.startsWith("~/")
          ? path.join(os.homedir(), raw.slice(2))
          : raw;
    return {
      source: expanded.endsWith(".html")
        ? path.resolve(expanded)
        : yield* namedSource(raw),
      isUrl: false,
    } as const;
  });

export default Command.make(
  "probe",
  {
    sourceArg: Argument.String("source").pipe(Argument.optional),
    stateName: Flag.String("state").pipe(
      Flag.optional,
      Flag.withMetavar("NAME"),
      Flag.withDescription(
        "Open a state of dev/leaf_dev/states.py in place of SOURCE.",
      ),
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
        "Record finite Web Animations, shadow-root CSS transitions/animations, and smooth scrolls started during --do steps or --journey; printed as `animations`.",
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
        "Python file defining run(page); run after --do steps. Its return is JSON and is the arm's `result`, as --js's value is; the two are exclusive.",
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
    engine: engineFlag,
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
    if (throttle !== undefined && throttle < 1)
      return yield* userError("--cpu-throttle must be at least 1");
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
    const parsedViewport = yield* resolveViewport(args.viewport);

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

    let stateInfo: StateInfo | null = null;
    let source: string;
    let isUrl = false;
    if (Option.isSome(args.stateName)) {
      const wanted = args.stateName.value;
      stateInfo = (yield* listPythonStates).find((s) => s.name === wanted) ?? null;
      if (stateInfo === null)
        return yield* userError(`unknown state ${JSON.stringify(wanted)}`);
      source = yield* namedSource(stateInfo.source);
    } else {
      ({ source, isUrl } = yield* resolveSourceArg(Option.getOrThrow(args.sourceArg)));
    }

    const logPath = Option.getOrUndefined(args.log);
    if (isUrl && (baseOpt !== undefined || logPath !== undefined || args.authored)) {
      return yield* userError(
        "--base, --authored and --log require a Leaf source, not a URL",
      );
    }

    const journeyPath = Option.map(args.journey, (p) => path.resolve(p));
    const window = chosenWindow(
      stateInfo?.window ?? WINDOWS["macbook"]!,
      parsedViewport,
      Option.getOrUndefined(args.touch),
    );
    const motion = Option.getOrElse(args.motion, () => "no-preference" as const);
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(OUT, { recursive: true });
    let evidenceDir: string | undefined = args.shot
      ? yield* runDirectory(OUT)
      : undefined;
    const ensureEvidenceDir = () =>
      Effect.gen(function* () {
        evidenceDir ??= yield* runDirectory(OUT);
        return evidenceDir;
      });
    const jsExpr = Option.getOrUndefined(args.expression);
    const frameExpr = Option.getOrUndefined(args.frameExpression);

    const failed = yield* Effect.scoped(
      Effect.gen(function* () {
        const built = yield* fs.makeTempDirectoryScoped({ directory: OUT });
        const arms: Record<string, Arm> = isUrl
          ? { head: { directory: REPO_ROOT, commit: yield* armCommit(null) } }
          : yield* chooseArms(baseOpt, built);

        {
          const results = yield* runPythonProbe({
            source,
            isUrl,
            stateName: stateInfo?.name ?? null,
            arms,
            built,
            window,
            scheme: args.scheme,
            engine: args.engine,
            motion,
            log: logPath ? path.resolve(logPath) : null,
            authored: args.authored,
            steps: parsedSteps,
            js: jsExpr ?? null,
            frames: frameExpr ?? null,
            beginFrames: BEGIN_FRAMES,
            animations: args.animations,
            shots: evidenceDir ?? null,
            journey: Option.getOrUndefined(journeyPath) ?? null,
            recordDir: recordDir ? path.resolve(recordDir) : null,
            throttle: throttle ?? null,
          });
          let anyFailed = false;
          for (const row of results) {
            const reading = { ...row.reading };
            if (row.traceback !== null) {
              anyFailed = true;
              const tbPath = path.join(
                yield* ensureEvidenceDir(),
                `${row.arm}-error.txt`,
              );
              writeFileSync(tbPath, row.traceback, "utf8");
              reading["traceback"] = tbPath;
            }
            yield* Console.log(
              JSON.stringify({ arm: row.arm, commit: row.commit, ...reading }),
            );
          }
          return anyFailed;
        }
      }),
    ).pipe(Effect.provide(PagePrepLayer));

    if (failed)
      return yield* userError("probe failed; see the arm's reading and recording");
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

Prints one JSON line per arm, base before head, each with its commit: startup phases and resources; layout_shifts; main_thread long animation frames during startup and interaction; result (from --js or --journey); failed and traceback (under .tmp/probe/); console errors and warnings; shot (with --shot); frames (with --frames); animations (with --animations); and recording (with --record, viewable via \`dev/leaf-dev trace-server DIR/head/trace.zip\`). On --browser ios, the iPhone sets viewport/touch/motion, takes no input, lacks --record, and reports logged runtime errors instead of console.`,
  ),
);
