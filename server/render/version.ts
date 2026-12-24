/**
 * Whole-revision browser render reading (`renderPage`, `renderRevision`)
 * (`src/leaf/pages/render_check/version.py`).
 */
import { Effect, FileSystem, Path, Predicate } from "effect";
import type * as Playwright from "playwright-core";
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
  findingToJson,
  makeFinding,
  outputFindings,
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
  type ArrangementChange,
  arrangementChanges,
  elementDeclarations,
  finishAtTop,
  type GeometryReading,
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
import {
  askedAgain,
  closeRenderPage,
  evaluateProbe,
  firstLine,
  type HeldServerState,
  installWindowErrors,
  observeOutputs,
  oneFrame,
  openRenderPage,
  outputValues,
  PageNotReadyError,
  type PlaywrightOpError,
  ProbeTimeoutError,
  RENDER_VIEWPORT,
  rendered,
  SERVED_TIMEOUT_MS,
  setPageProbeTimeout,
  startNearWork,
  tryPlaywright,
  type Viewport,
  waitForProbe,
  waitUntilReady,
} from "./probes";

export interface RenderReading {
  readonly findings: ReadonlyArray<RenderFinding>;
  readonly arrangement: ReadonlyArray<ArrangementChange>;
  readonly complete: boolean;
  readonly visuals: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly hasQuestions: boolean;
}

export interface RenderPageOptions {
  readonly viewport?: Viewport | undefined;
  readonly servedTimeoutMs?: number | undefined;
  readonly scheme?: "light" | "dark" | undefined;
  readonly liveOrigins?: ReadonlyArray<string> | undefined;
  readonly pageCode?: Array<RenderFinding> | undefined;
  readonly waiting?: Array<boolean> | undefined;
  readonly openedPages?: Array<Playwright.Page> | undefined;
  readonly then?: (
    page: Playwright.Page,
    registry: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<
    void,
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
  /** Optional test hooks to simulate stalled stages or slow probes without monkeypatching. */
  readonly hooks?:
    | {
        readonly onPage?: (
          page: Playwright.Page,
        ) => Effect.Effect<void, PlaywrightOpError>;
        readonly waitUntilReady?: typeof waitUntilReady | undefined;
        readonly waitForProbe?: typeof waitForProbe | undefined;
        readonly servedJson?: typeof servedJson | undefined;
      }
    | undefined;
}

export interface RenderPageResult {
  readonly findings: ReadonlyArray<RenderFinding>;
  readonly complete: boolean;
}

/**
 * Read and report the browser gate on one page at `viewport` in `scheme`
 * (`version.py:_render_page`).
 */
export const renderPage = (
  browser: Playwright.Browser,
  url: string,
  options?: RenderPageOptions,
): Effect.Effect<
  RenderPageResult,
  PlaywrightOpError | ProbeTimeoutError | PageNotReadyError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const viewport = options?.viewport ?? RENDER_VIEWPORT;
    const servedTimeoutMs = options?.servedTimeoutMs ?? SERVED_TIMEOUT_MS;
    const scheme = options?.scheme ?? "light";
    const pageCode = options?.pageCode;
    const waitReady = options?.hooks?.waitUntilReady ?? waitUntilReady;
    const waitProbe = options?.hooks?.waitForProbe ?? waitForProbe;
    const fetchServed = options?.hooks?.servedJson ?? servedJson;

    const page = yield* openRenderPage(browser, {
      viewport,
      colorScheme: scheme,
    });
    options?.openedPages?.push(page);
    setPageProbeTimeout(page, servedTimeoutMs);

    const errors: Array<RenderFinding> = [];

    const ended = (
      found: ReadonlyArray<RenderFinding>,
      complete = false,
    ): Effect.Effect<RenderPageResult> =>
      closeRenderPage(page).pipe(
        Effect.as({ findings: [...found], complete }),
      );

    const notReady = (stage: string, error: string) => {
      const consoleJson = errors.map((problem) => findingToJson(problem, false));
      return ended([
        makeFinding("not-ready", {
          values: { stage, error, console: consoleJson },
        }),
      ]);
    };

    const probeFailure = (error: string) =>
      ended([makeFinding("browser-error", { values: { error } })]);

    let code: PageCodeCollector | undefined;

    const neverReady = (error: PageNotReadyError) =>
      Effect.gen(function* () {
        if (code !== undefined && pageCode !== undefined) {
          const collected = yield* code.collect(page, error);
          pageCode.push(...collected);
          return yield* ended([]);
        }
        return yield* notReady(error.stage, error.message);
      });

    page.on("console", (message) => {
      const problem = consoleFinding(message, true);
      if (problem !== undefined) errors.push(problem);
    });
    collectPageExceptions(page, errors);
    code = pageCode !== undefined ? attachPageCode(page) : undefined;

    return yield* Effect.gen(function* () {
      yield* standInOtherPages(page, options?.liveOrigins ?? []);
      yield* installWindowErrors(page, (error) => {
        const problem = windowFinding(error);
        if (problem.code !== "resize-loop") errors.push(problem);
      });
      yield* observeOutputs(page);
      if (options?.hooks?.onPage !== undefined) {
        yield* options.hooks.onPage(page);
      }

      const startOutcome = yield* Effect.gen(function* () {
        const response = yield* tryPlaywright(() => page.goto(askedAgain(url)));
        const refused = unserved(response);
        if (refused !== undefined) return { _tag: "refused" as const, refused };
        yield* waitProbe(page, "runtimeStarted", [], { fixedServer: true });
        return { _tag: "started" as const };
      }).pipe(Effect.result);

      if (startOutcome._tag === "Failure") {
        const err = startOutcome.failure;
        if (err._tag === "PageNotReadyError") return yield* neverReady(err);
        if (err._tag === "ProbeTimeoutError" || err.isTimeout) {
          return yield* notReady("started", "the runtime never started");
        }
        return yield* probeFailure(err.message);
      }
      if (startOutcome.success._tag === "refused") {
        if (pageCode === undefined) {
          return yield* ended([startOutcome.success.refused]);
        }
        pageCode.push(startOutcome.success.refused);
        return yield* ended([]);
      }

      const upgradedOutcome = yield* waitReady(page, undefined, {
        through: "upgraded",
        fixedServer: true,
      }).pipe(Effect.result);

      if (upgradedOutcome._tag === "Failure") {
        const err = upgradedOutcome.failure;
        if (err._tag === "PageNotReadyError") return yield* neverReady(err);
        return yield* probeFailure(err.message);
      }

      const docsOutcome = yield* Effect.gen(function* () {
        const registry = yield* fetchServed<Readonly<Record<string, unknown>>>(
          page,
          url,
          "/registry.json",
          servedTimeoutMs,
        );
        const declarations = elementDeclarations(registry);
        const visualProviderProblems = yield* evaluateProbe<
          ReadonlyArray<Readonly<Record<string, unknown>>>
        >(page, "invalidVisualProviders", declarations);
        if (visualProviderProblems.length > 0) {
          return {
            _tag: "invalidVisuals" as const,
            findings: [
              ...errors,
              ...visualProviderProblems.map((r) => readProbeFinding(r)),
            ],
          };
        }
        const state = yield* fetchServed<
          Readonly<Record<string, unknown>> & HeldServerState
        >(page, url, "/api/state", servedTimeoutMs);
        const here = renderedRevision(url, state);
        if (options?.waiting !== undefined) {
          const browserState = state["browser"];
          const views =
            Predicate.isObject(browserState) &&
            Predicate.isObject(browserState["views"])
              ? browserState["views"]
              : {};
          const view = views[String(here)];
          let hasQuestions = true;
          if (Predicate.isObject(view) && Predicate.isObject(view["work_lists"])) {
            const q = view["work_lists"]["questions"];
            hasQuestions = Array.isArray(q) ? q.length > 0 : Boolean(q);
          }
          options.waiting.push(hasQuestions);
        }
        return { _tag: "ok" as const, registry, state };
      }).pipe(Effect.result);

      if (docsOutcome._tag === "Failure") {
        const err = docsOutcome.failure;
        if (err.isTimeout) {
          const stopped = makeFinding("browser-error", {
            values: { error: firstLine(err.message) },
          });
          return yield* ended([...errors, stopped]);
        }
        return yield* err;
      }

      if (docsOutcome.success._tag === "invalidVisuals") {
        return yield* ended(docsOutcome.success.findings, true);
      }

      const { registry, state } = docsOutcome.success;

      let unready: PageNotReadyError | undefined;
      const readyStateOutcome = yield* Effect.gen(function* () {
        yield* waitReady(page, state, { fixedServer: true });
        yield* startNearWork(page, state, { fixedServer: true });
      }).pipe(Effect.result);

      if (readyStateOutcome._tag === "Failure") {
        if (readyStateOutcome.failure._tag === "PageNotReadyError") {
          unready = readyStateOutcome.failure;
        } else {
          return yield* readyStateOutcome.failure;
        }
      }

      if (code !== undefined && pageCode !== undefined) {
        if (unready === undefined) {
          yield* rendered(page);
        }
        const collected = yield* code.collect(page, unready);
        pageCode.push(...collected);
        if (unready !== undefined) {
          return yield* ended([]);
        }
        for (let i = errors.length - 1; i >= 0; i--) {
          if (saysAgain(errors[i]!, pageCode)) {
            errors.splice(i, 1);
          }
        }
      }

      if (unready !== undefined && unready.stage === "rendering") {
        return yield* ended([...errors, unreadyFinding(unready)]);
      }

      const unsettled: Array<RenderFinding> = [];
      if (unready !== undefined) {
        unsettled.push(unreadyFinding(unready));
      } else {
        yield* waitProbe(page, "pageSettled").pipe(
          Effect.catchTag("ProbeTimeoutError", () => Effect.void),
          Effect.catchIf(
            (err): err is PlaywrightOpError =>
              err._tag === "PlaywrightOpError" && err.isTimeout,
            () => Effect.void,
          ),
        );
        yield* evaluateProbe(page, "look");
        yield* oneFrame(page);
        const changed = yield* evaluateProbe<ReadonlyArray<string>>(
          page,
          "lookAgain",
        );
        if (Array.isArray(changed) && changed.length > 0) {
          unsettled.push(
            makeFinding("still-drawing", { values: { changed } }),
          );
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
      if (options?.then !== undefined) {
        yield* options.then(page, registry);
      }
      found.push(...(yield* threadFindings(context, found)));
      const outputs = yield* outputValues(page);
      found.push(...outputFindings(outputs, registry));
      if (options?.after !== undefined) {
        yield* options.after(page, registry);
      }
      found.push(...errors.slice(heard));
      return yield* ended(found, true);
    }).pipe(
      Effect.onInterrupt(() => closeRenderPage(page)),
    );
  });

export interface RenderRevisionOptions {
  readonly servedTimeoutMs?: number | undefined;
  readonly desktop?: Viewport | undefined;
  readonly scheme?: "light" | "dark" | undefined;
  readonly pageCode?: Array<RenderFinding> | undefined;
  readonly liveOrigins?: ReadonlyArray<string> | undefined;
  readonly hooks?: RenderPageOptions["hooks"];
}

/**
 * Full single-load browser render check across desktop, responsive width sweep,
 * threads, widget outputs, and preview-shift controls (`version.py:render_revision`).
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
    const openedPages: Array<Playwright.Page> = [];
    const samples: Array<readonly [number, GeometryReading]> = [];
    const advice: Array<RenderFinding> = [];
    const arrangement: Array<ArrangementChange> = [];
    const visuals: Array<Readonly<Record<string, Readonly<Record<string, unknown>>>>> =
      [];
    const waiting: Array<boolean> = [];
    const steps = [...new Set([...SWEEP_WIDTHS, desktop.width])].sort((a, b) => b - a);

    const desktopSweep = (
      page: Playwright.Page,
      registry: Readonly<Record<string, unknown>>,
    ) =>
      Effect.gen(function* () {
        const openTags = openWidgets(registry);
        const drawn = yield* evaluateProbe<
          Readonly<Record<string, Readonly<Record<string, unknown>>>>
        >(page, "drawnVisuals", elementDeclarations(registry));
        visuals.push(drawn ?? {});
        yield* finishAtTop(page);
        const initialReading = yield* evaluateProbe<GeometryReading>(
          page,
          "geometryReading",
          openTags,
        );
        samples.push([desktop.width, initialReading]);
        const widths = yield* sweep(page, steps, openTags);
        samples.push(...widths);
        advice.push(...shrunkLabelAdvice(widths));
        arrangement.push(...arrangementChanges(widths));
        yield* settleAt(page, desktop.width, desktop.height);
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
      waiting,
      openedPages,
      then: desktopSweep,
      after: afterReadings,
      hooks: options?.hooks,
    }).pipe(Effect.result);

    if (outcome._tag === "Failure") {
      for (const openPage of openedPages) {
        if (!openPage.isClosed()) {
          yield* closeRenderPage(openPage);
        }
      }
      const failure = makeFinding("browser-error", {
        values: { error: outcome.failure.message },
      });
      return {
        findings: [failure],
        arrangement: [],
        complete: false,
        visuals: {},
        hasQuestions: true,
      };
    }

    const { findings: found, complete } = outcome.success;
    return {
      findings: [...dedupeFindings(found), ...sweptFaults(samples), ...advice],
      arrangement,
      complete,
      visuals: visuals[0] ?? {},
      hasQuestions: waiting.length === 0 || waiting.some(Boolean),
    };
  });
