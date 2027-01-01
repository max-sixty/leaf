/**
 * Whole-revision browser render reading (`renderPage`, `renderRevision`).
 */
import { type Duration, Effect, FileSystem, Path, Predicate } from "effect";
import type * as Playwright from "playwright-core";
import type { DrawnVisual } from "../records/render-reading-schema";
import {
  collectPageExceptions,
  consoleFinding,
  renderedRevision,
  servedJson,
  standInOtherPages,
  unreadyFinding,
  windowFinding,
} from "./console";
import {
  dedupeFindings,
  makeFinding,
  type OutputReading,
  readProbeFinding,
  type RenderFinding,
} from "./findings";
import {
  attachPageCode,
  type PageCodeCollector,
  saysAgain,
  unserved,
} from "./page-code";
import {
  askedAgain,
  evaluateProbe,
  firstLine,
  installWindowErrors,
  observeOutputs,
  oneFrame,
  outputValues,
  type PlaywrightOpError,
  RENDER_VIEWPORT,
  rendered,
  scopedRenderPage,
  startNearWork,
  tryPlaywright,
  type Viewport,
  waitForProbe,
  waitUntilReady,
} from "./probes";
import {
  type HeldServerState,
  PageNotReadyError,
  ProbeTimeoutError,
  SERVED_TIMEOUT_MS,
  setPageProbeTimeout,
} from "./readiness";
import {
  type ArrangementChange,
  arrangementChanges,
  elementDeclarations,
  finishAtTop,
  type GeometryReading,
  missingFaults,
  openWidgets,
  pageFindings,
  type PageReadingContext,
  previewShiftAdvice,
  settleAt,
  shrunkLabelAdvice,
  sweep,
  SWEEP_WIDTHS,
  sweptFaults,
  threadFindings,
} from "./readings";

export interface RenderReading {
  readonly findings: ReadonlyArray<RenderFinding>;
  readonly arrangement: ReadonlyArray<ArrangementChange>;
  readonly complete: boolean;
  readonly visuals: Readonly<Record<string, DrawnVisual>>;
  readonly outputs: ReadonlyArray<OutputReading>;
  readonly hasQuestions: boolean;
}

export interface RenderPageOptions<T = void> {
  readonly viewport?: Viewport | undefined;
  readonly servedTimeoutMs?: number | undefined;
  /** How long the page may go without progress towards ready (`waitUntilReady`). */
  readonly stallTimeoutMs?: number | undefined;
  readonly scheme?: "light" | "dark" | undefined;
  readonly liveOrigins?: ReadonlyArray<string> | undefined;
  readonly pageCode?: Array<RenderFinding> | undefined;
  readonly then?: (
    page: Playwright.Page,
    registry: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<
    T,
    PlaywrightOpError | ProbeTimeoutError | PageNotReadyError,
    FileSystem.FileSystem | Path.Path
  >;
  readonly after?: (
    page: Playwright.Page,
    registry: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<
    void,
    PlaywrightOpError | ProbeTimeoutError | PageNotReadyError,
    FileSystem.FileSystem | Path.Path
  >;
  /**
   * Stop once the page's own code has run and `pageCode` holds what it reported, after
   * this last look at the ready page.
   */
  readonly codeOnly?:
    | ((
        page: Playwright.Page,
        registry: Readonly<Record<string, unknown>>,
      ) => Effect.Effect<
        void,
        PlaywrightOpError | ProbeTimeoutError | PageNotReadyError,
        FileSystem.FileSystem | Path.Path
      >)
    | undefined;
  /** Optional test hooks to simulate stalled stages or slow probes without monkeypatching. */
  readonly hooks?:
    | {
        readonly onPage?: (
          page: Playwright.Page,
        ) => Effect.Effect<void, PlaywrightOpError>;
        readonly waitUntilReady?: typeof waitUntilReady | undefined;
        readonly waitForProbe?: typeof waitForProbe | undefined;
      }
    | undefined;
}

export interface RenderPageResult<T = void> {
  readonly findings: ReadonlyArray<RenderFinding>;
  readonly complete: boolean;
  readonly outputs: ReadonlyArray<OutputReading>;
  readonly hasQuestions: boolean;
  readonly thenResult?: T | undefined;
}

/** Read and report the browser gate on one page at `viewport` in `scheme`. */
export const renderPage = <T = void>(
  browser: Playwright.Browser,
  url: string,
  options?: RenderPageOptions<T>,
): Effect.Effect<
  RenderPageResult<T>,
  PlaywrightOpError | ProbeTimeoutError | PageNotReadyError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.scoped(
    Effect.gen(function* () {
      const viewport = options?.viewport ?? RENDER_VIEWPORT;
      const servedTimeoutMs = options?.servedTimeoutMs ?? SERVED_TIMEOUT_MS;
      const scheme = options?.scheme ?? "light";
      const pageCode = options?.pageCode;
      const waitReady = options?.hooks?.waitUntilReady ?? waitUntilReady;
      const waitProbe = options?.hooks?.waitForProbe ?? waitForProbe;
      const readyOptions = {
        fixedServer: true,
        timeoutMs: options?.stallTimeoutMs,
      };

      const page = yield* scopedRenderPage(browser, {
        viewport,
        colorScheme: scheme,
      });
      setPageProbeTimeout(page, servedTimeoutMs);

      const errors: Array<RenderFinding> = [];
      let hasQuestions = true;

      const done = (
        found: ReadonlyArray<RenderFinding>,
        complete = false,
        outputs: ReadonlyArray<OutputReading> = [],
        thenResult?: T,
      ): RenderPageResult<T> => ({
        findings: [...found],
        complete,
        outputs,
        hasQuestions,
        ...(thenResult !== undefined ? { thenResult } : {}),
      });

      const notReady = (stage: string, error: string): RenderPageResult<T> =>
        done([
          makeFinding("not-ready", {
            values: { stage, error, console: [...errors] },
          }),
        ]);

      const probeFailure = (error: string): RenderPageResult<T> =>
        done([makeFinding("browser-error", { values: { error } })]);

      let code: PageCodeCollector | undefined;

      const neverReady = (error: PageNotReadyError) =>
        Effect.gen(function* () {
          if (code !== undefined && pageCode !== undefined) {
            yield* code.collect(page, error);
            return done([]);
          }
          return notReady(error.stage, error.message);
        });

      page.on("console", (message) => {
        const problem = consoleFinding(message, true);
        if (problem !== undefined) errors.push(problem);
      });
      collectPageExceptions(page, errors);
      code = pageCode !== undefined ? attachPageCode(page, pageCode) : undefined;

      yield* standInOtherPages(page, options?.liveOrigins ?? []);
      yield* installWindowErrors(page, (error) => {
        if (!error.resizeLoop) errors.push(windowFinding(error));
      });
      yield* observeOutputs(page);
      if (options?.hooks?.onPage !== undefined) {
        yield* options.hooks.onPage(page);
      }

      const startOutcome = yield* Effect.gen(function* () {
        const response = yield* tryPlaywright(() =>
          page.goto(askedAgain(url), { timeout: servedTimeoutMs }),
        );
        const refused = unserved(response);
        if (refused !== undefined) return { _tag: "refused" as const, refused };
        // Reading the page's code alone leaves this and the upgrade to the wait for the
        // whole page, which follows a page that reloads or goes elsewhere.
        if (options?.codeOnly === undefined) {
          yield* waitProbe(page, "runtimeStarted", [], { fixedServer: true });
        }
        return { _tag: "started" as const };
      }).pipe(Effect.result);

      if (startOutcome._tag === "Failure") {
        const err = startOutcome.failure;
        if (err._tag === "PageNotReadyError") return yield* neverReady(err);
        if (err._tag === "ProbeTimeoutError") {
          return notReady(
            "started",
            "Leaf's panel never appeared in the page; a page script that replaces what" +
              " <body> holds, as document.body.innerHTML = … does, takes it out",
          );
        }
        if (err.isTimeout) {
          return notReady(
            "started",
            "the page never finished loading, as when a stylesheet it links never arrives: " +
              firstLine(err.message),
          );
        }
        return probeFailure(err.message);
      }
      if (startOutcome.success._tag === "refused") {
        if (pageCode === undefined) return done([startOutcome.success.refused]);
        pageCode.push(startOutcome.success.refused);
        return done([]);
      }

      if (options?.codeOnly === undefined) {
        const upgradedOutcome = yield* waitReady(page, undefined, {
          ...readyOptions,
          through: "upgraded",
        }).pipe(Effect.result);

        if (upgradedOutcome._tag === "Failure") {
          const err = upgradedOutcome.failure;
          if (err._tag === "PageNotReadyError") return yield* neverReady(err);
          return probeFailure(err.message);
        }
      }

      const docsOutcome = yield* Effect.gen(function* () {
        const registry = yield* servedJson<Readonly<Record<string, unknown>>>(
          page,
          url,
          "/registry.json",
          servedTimeoutMs,
        );
        const declarations = elementDeclarations(registry);
        const visualProviderProblems =
          options?.codeOnly === undefined
            ? yield* evaluateProbe<ReadonlyArray<Readonly<Record<string, unknown>>>>(
                page,
                "invalidVisualProviders",
                declarations,
              )
            : [];
        if (visualProviderProblems.length > 0) {
          return {
            _tag: "invalidVisuals" as const,
            findings: [
              ...errors,
              ...visualProviderProblems.map((r) => readProbeFinding(r)),
            ],
          };
        }
        const state = yield* servedJson<
          Readonly<Record<string, unknown>> & HeldServerState
        >(page, url, "/api/state", servedTimeoutMs);
        const here = renderedRevision(url, state);
        const browserState = state["browser"];
        const views =
          Predicate.isObject(browserState) && Predicate.isObject(browserState["views"])
            ? browserState["views"]
            : {};
        const view = views[String(here)];
        if (Predicate.isObject(view) && Predicate.isObject(view["work_lists"])) {
          const q = view["work_lists"]["questions"];
          hasQuestions = Array.isArray(q) ? q.length > 0 : Boolean(q);
        }
        return { _tag: "ok" as const, registry, state };
      }).pipe(Effect.result);

      if (docsOutcome._tag === "Failure") {
        const err = docsOutcome.failure;
        if (err.isTimeout) {
          const stopped = makeFinding("browser-error", {
            values: { error: firstLine(err.message) },
          });
          return done([...errors, stopped]);
        }
        return yield* err;
      }

      if (docsOutcome.success._tag === "invalidVisuals") {
        return done(docsOutcome.success.findings, true);
      }

      const { registry, state } = docsOutcome.success;

      let unready: PageNotReadyError | undefined;
      const readyStateOutcome = yield* Effect.gen(function* () {
        yield* waitReady(page, state, readyOptions);
        yield* startNearWork(page, state, readyOptions);
      }).pipe(Effect.result);

      if (readyStateOutcome._tag === "Failure") {
        if (readyStateOutcome.failure._tag === "PageNotReadyError") {
          unready = readyStateOutcome.failure;
        } else {
          return yield* Effect.fail(readyStateOutcome.failure);
        }
      }

      if (code !== undefined && pageCode !== undefined) {
        if (unready === undefined) {
          yield* rendered(page);
        }
        yield* code.collect(page, unready);
        if (unready !== undefined) return done([]);
        if (options?.codeOnly !== undefined) {
          yield* options.codeOnly(page, registry);
          return done([], true);
        }
        code.stop();
        for (let i = errors.length - 1; i >= 0; i--) {
          if (saysAgain(errors[i]!, pageCode)) {
            errors.splice(i, 1);
          }
        }
      }

      if (unready !== undefined && unready.stage === "rendering") {
        return done([...errors, unreadyFinding(unready)]);
      }

      const unsettled: Array<RenderFinding> = [];
      if (unready !== undefined) {
        unsettled.push(unreadyFinding(unready));
      } else {
        // Leaf's settled reading too: a motion's end can queue the frame that places
        // what follows the moved box, such as a margin mark, after `pageSettled` holds.
        yield* waitProbe(page, "pageSettled").pipe(
          Effect.andThen(rendered(page)),
          Effect.catchTag("ProbeTimeoutError", () => Effect.void),
          Effect.catchIf(
            (err): err is PlaywrightOpError =>
              err._tag === "PlaywrightOpError" && err.isTimeout,
            () => Effect.void,
          ),
        );
        yield* evaluateProbe(page, "holdEndless");
        yield* oneFrame(page);
        yield* evaluateProbe(page, "look");
        yield* oneFrame(page);
        const changed = yield* evaluateProbe<ReadonlyArray<string>>(page, "lookAgain");
        if (Array.isArray(changed) && changed.length > 0) {
          unsettled.push(makeFinding("still-drawing", { values: { changed } }));
        }
      }

      const context: PageReadingContext = {
        page,
        errors,
        registry,
        replayed: unready === undefined || unready.stage === "arrived",
        unsettled,
      };
      const heard = errors.length;
      const found = yield* pageFindings(context);
      const thenResult =
        options?.then !== undefined ? yield* options.then(page, registry) : undefined;
      found.push(...(yield* threadFindings(context, found)));
      const outputs = yield* outputValues(page);
      if (options?.after !== undefined) {
        yield* options.after(page, registry);
      }
      found.push(...errors.slice(heard));
      return done(found, true, outputs, thenResult);
    }),
  );

/**
 * What each visual on a served page draws, for `leaf page state <page> <visual-id>`
 * when no render check reading holds it; `undefined` where the page can't be read.
 */
export const readDrawnVisuals = (
  browser: Playwright.Browser,
  url: string,
  options: Pick<RenderPageOptions, "viewport" | "liveOrigins">,
) => {
  let visuals: Readonly<Record<string, DrawnVisual>> | undefined;
  return renderPage(browser, url, {
    ...options,
    pageCode: [],
    codeOnly: (page, registry) =>
      Effect.map(
        evaluateProbe<Readonly<Record<string, DrawnVisual>>>(
          page,
          "drawnVisuals",
          elementDeclarations(registry),
        ),
        (drawn) => {
          visuals = drawn;
        },
      ),
  }).pipe(
    Effect.map(() => visuals),
    Effect.orElseSucceed(() => undefined),
  );
};

export interface RenderRevisionOptions {
  readonly servedTimeoutMs?: number | undefined;
  readonly sweepLimit?: Duration.Duration | undefined;
  readonly desktop?: Viewport | undefined;
  readonly scheme?: "light" | "dark" | undefined;
  readonly pageCode?: Array<RenderFinding> | undefined;
  readonly liveOrigins?: ReadonlyArray<string> | undefined;
  readonly hooks?: RenderPageOptions["hooks"];
}

/**
 * Full single-load browser render check across desktop, responsive width sweep,
 * threads, exercised widget outputs, and preview-shift controls.
 */
export const renderRevision = (
  browser: Playwright.Browser,
  url: string,
  options?: RenderRevisionOptions,
): Effect.Effect<RenderReading, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const desktop = options?.desktop ?? RENDER_VIEWPORT;
    const servedTimeoutMs = options?.servedTimeoutMs ?? SERVED_TIMEOUT_MS;
    const scheme = options?.scheme ?? "light";
    const samples: Array<readonly [number, GeometryReading]> = [];
    const advice: Array<RenderFinding> = [];
    const arrangement: Array<ArrangementChange> = [];
    const steps = [...new Set([...SWEEP_WIDTHS, desktop.width])].sort((a, b) => b - a);

    const desktopSweep = (
      page: Playwright.Page,
      registry: Readonly<Record<string, unknown>>,
    ) =>
      Effect.gen(function* () {
        const openTags = openWidgets(registry);
        const drawn = yield* evaluateProbe<Readonly<Record<string, DrawnVisual>>>(
          page,
          "drawnVisuals",
          elementDeclarations(registry),
        );
        yield* finishAtTop(page);
        const initialReading = yield* evaluateProbe<GeometryReading>(
          page,
          "geometryReading",
          openTags,
        );
        samples.push([desktop.width, initialReading]);
        const { readings: widths, slow } = yield* sweep(
          page,
          steps,
          openTags,
          options?.sweepLimit,
        );
        advice.push(...slow);
        samples.push(...widths);
        advice.push(...shrunkLabelAdvice(widths));
        arrangement.push(...arrangementChanges(widths));
        yield* settleAt(page, desktop.width, desktop.height);
        advice.push(...(yield* missingFaults(page, openTags)));
        return drawn ?? {};
      });

    const afterReadings = (
      page: Playwright.Page,
      registry: Readonly<Record<string, unknown>>,
    ) =>
      Effect.gen(function* () {
        advice.push(...(yield* previewShiftAdvice(page, registry)));
      });

    const outcome = yield* renderPage(browser, url, {
      viewport: desktop,
      servedTimeoutMs,
      scheme,
      liveOrigins: options?.liveOrigins,
      pageCode: options?.pageCode,
      then: desktopSweep,
      after: afterReadings,
      hooks: options?.hooks,
    }).pipe(Effect.result);

    if (outcome._tag === "Failure") {
      return {
        findings: [
          makeFinding("browser-error", {
            values: { error: outcome.failure.message },
          }),
        ],
        arrangement: [],
        complete: false,
        visuals: {},
        outputs: [],
        hasQuestions: true,
      };
    }

    const {
      findings: found,
      complete,
      outputs,
      hasQuestions,
      thenResult,
    } = outcome.success;
    return {
      findings: [...dedupeFindings(found), ...sweptFaults(samples), ...advice],
      arrangement,
      complete,
      visuals: thenResult ?? {},
      outputs,
      hasQuestions,
    };
  });
