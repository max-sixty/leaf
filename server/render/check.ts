/**
 * Render-check orchestrator and URL-on-stdin handoff protocol used by
 * `leaf page _render-check`.
 *
 * Launching Chromium/Firefox in a forked fiber while streaming stdin lets the
 * caller's static check and preview server overlap browser startup. Keeping
 * stdin open until the JSON response is written lets EOF at any moment
 * interrupt the Effect scope and tear down Playwright/Chrome cleanly.
 */
import {
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Option,
  Path,
  Schema,
  Stdio,
  Stream,
} from "effect";
import type * as Playwright from "playwright-core";
import { readPageListing } from "../agents/presence";
import { FileLock } from "../platform/file-lock";
import { SERVER_LOCK } from "../platform/leases";
import { launchBrowser } from "../platform/playwright";
import { RefusedError, errorMessage } from "../platform/refusals";
import { pageOrigin } from "../serving/service-record";
import { isAbsentError } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { readDrawnVisuals } from "./drawn-anchor";
import {
  makeFinding,
  OutputReadingSchema,
  type RenderFinding,
  RenderFindingSchema,
} from "./findings";
import { runPageCode } from "./page-code";
import { capturePicture } from "./picture";
import { PlaywrightOpError, type Viewport } from "./probes";
import {
  outOfReachOnAPhone,
  type SavedScreens,
  saveOpening,
  saveScreens,
} from "./screens";
import { type RenderReading, renderRevision } from "./version";
import { runWidgetQuality } from "./widget-quality";

// --- Request schemas ---

const ViewportSchema = Schema.Struct({
  width: Schema.Int,
  height: Schema.Int,
});

const SchemeSchema = Schema.Literals(["light", "dark"]);

const PageCheckRequestSchema = Schema.Struct({
  mode: Schema.Literal("page"),
  url: Schema.String,
  pageDir: Schema.String,
  render: Schema.Boolean,
  screens: Schema.Boolean,
  desktop: ViewportSchema,
  scheme: SchemeSchema,
  servedTimeoutMs: Schema.optionalKey(Schema.Int),
});

const ServedExampleSchema = Schema.Struct({
  layout: Schema.String,
  url: Schema.String,
});

const WidgetQualityRequestSchema = Schema.Struct({
  mode: Schema.Literal("widget-quality"),
  packageRoot: Schema.String,
  tags: Schema.Array(Schema.String),
  missingExampleTags: Schema.optionalKey(Schema.Array(Schema.String)),
  examples: Schema.Array(ServedExampleSchema),
  saveScreens: Schema.optionalKey(Schema.Boolean),
});

const PictureRequestSchema = Schema.Struct({
  mode: Schema.Literal("picture"),
  url: Schema.String,
  pageDir: Schema.String,
  message: Schema.String,
  revision: Schema.Int,
  anchorElement: Schema.String,
  viewport: Schema.Tuple([Schema.Int, Schema.Int]),
  scheme: SchemeSchema,
});

const DrawnVisualsRequestSchema = Schema.Struct({
  mode: Schema.Literal("drawn-visuals"),
  url: Schema.String,
  viewport: ViewportSchema,
});

const RenderCheckRequestSchema = Schema.Union([
  PageCheckRequestSchema,
  WidgetQualityRequestSchema,
  PictureRequestSchema,
  DrawnVisualsRequestSchema,
]);

const decodeRequest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(RenderCheckRequestSchema),
);

// --- Response schemas (R4: typed Schema for resultCommand, zero casts) ---

const ScreensPayloadSchema = Schema.Struct({
  directory: Schema.String,
  files: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
});

const VisualsRecordSchema = Schema.Record(
  Schema.String,
  Schema.Record(Schema.String, Schema.Unknown),
);

const RenderPayloadSchema = Schema.Struct({
  findings: Schema.Array(RenderFindingSchema),
  arrangement: Schema.Array(Schema.Tuple([Schema.Int, Schema.String, Schema.String])),
  complete: Schema.Boolean,
  visuals: VisualsRecordSchema,
  outputs: Schema.Array(OutputReadingSchema),
});

const PageCheckResultSchema = Schema.Struct({
  ok: Schema.Literal(true),
  browser: Schema.String,
  page_code: Schema.Array(RenderFindingSchema),
  render: Schema.NullOr(RenderPayloadSchema),
  screens: Schema.NullOr(ScreensPayloadSchema),
});

const ExampleOutputsSchema = Schema.Struct({
  index: Schema.Int,
  readings: Schema.Array(OutputReadingSchema),
});

const WidgetQualityResultSchema = Schema.Struct({
  ok: Schema.Literal(true),
  browser: Schema.String,
  findings: Schema.Array(RenderFindingSchema),
  example_outputs: Schema.Array(ExampleOutputsSchema),
  screens: Schema.NullOr(ScreensPayloadSchema),
});

const PictureOkResultSchema = Schema.Struct({
  ok: Schema.Literal(true),
  browser: Schema.String,
  file: Schema.String,
});

const PictureErrorResultSchema = Schema.Struct({
  ok: Schema.Literal(false),
  browser: Schema.String,
  error: Schema.String,
});

const DrawnVisualsResultSchema = Schema.Struct({
  ok: Schema.Literal(true),
  browser: Schema.String,
  visuals: Schema.NullOr(VisualsRecordSchema),
});

const NoBrowserResultSchema = Schema.Struct({
  ok: Schema.Literal(false),
  no_browser: Schema.String,
});

const CanceledResultSchema = Schema.Struct({
  ok: Schema.Literal(true),
  canceled: Schema.Literal(true),
});

export const RenderCheckResultSchema = Schema.Union([
  PageCheckResultSchema,
  WidgetQualityResultSchema,
  PictureOkResultSchema,
  PictureErrorResultSchema,
  DrawnVisualsResultSchema,
  NoBrowserResultSchema,
  CanceledResultSchema,
]);

export type RenderCheckResult = typeof RenderCheckResultSchema.Type;

// --- Core page check execution ---

const serializeScreens = (
  screens: SavedScreens | undefined,
): typeof ScreensPayloadSchema.Type | null =>
  screens === undefined
    ? null
    : {
        directory: screens.directory,
        files: screens.files.map((item) => [item.file, item.label] as const),
      };

/**
 * Execute one `mode: "page"` check (plain page-code or full `--render`),
 * saving screens when requested and ready. Exported for direct unit testing.
 */
export const runBrowserPageCheck = (
  browser: Playwright.Browser,
  browserName: string,
  request: typeof PageCheckRequestSchema.Type,
  liveOrigins: ReadonlyArray<string>,
  hooks?: {
    readonly renderRevision?: typeof renderRevision | undefined;
  },
) =>
  Effect.gen(function* () {
    const desktop: Viewport = request.desktop;
    if (!request.render) {
      const stateHome = yield* StateHome;
      let saved: SavedScreens | undefined;
      const onPhone: Array<RenderFinding> = [];
      const code = yield* runPageCode(browser, request.url, {
        scheme: request.scheme,
        viewport: desktop,
        liveOrigins,
        timeoutMs: request.servedTimeoutMs,
        ...(request.screens
          ? {
              then: (page) =>
                Effect.gen(function* () {
                  // R3: propagate screenshot/FS errors to `runPageCode` so plain
                  // `page check` reports `browser-error` rather than dropping them.
                  saved = yield* saveOpening(page, request.pageDir).pipe(
                    Effect.catchTag("PlatformError", (err) =>
                      Effect.fail(
                        new PlaywrightOpError({
                          message: errorMessage(err),
                          isTimeout: false,
                          cause: err,
                        }),
                      ),
                    ),
                  );
                  onPhone.push(...(yield* outOfReachOnAPhone(page)));
                }).pipe(Effect.provideService(StateHome, stateHome)),
            }
          : {}),
      });
      return {
        ok: true as const,
        browser: browserName,
        page_code: [...code, ...onPhone],
        render: null,
        screens: serializeScreens(saved),
      } satisfies typeof PageCheckResultSchema.Type;
    }

    const errors: Array<RenderFinding> = [];
    const runRender = hooks?.renderRevision ?? renderRevision;
    let reading: RenderReading = yield* runRender(browser, request.url, {
      desktop,
      scheme: request.scheme,
      servedTimeoutMs: request.servedTimeoutMs,
      pageCode: errors,
      liveOrigins,
    });

    if (errors.length > 0 && !reading.complete) {
      return {
        ok: true as const,
        browser: browserName,
        page_code: errors,
        render: null,
        screens: null,
      } satisfies typeof PageCheckResultSchema.Type;
    }

    const ready =
      reading.complete && !reading.findings.some((f) => f.code === "not-ready");
    let saved: SavedScreens | undefined;
    if (request.screens && ready) {
      const screenOutcome = yield* saveScreens(
        browser,
        request.url,
        reading,
        request.pageDir,
        desktop,
        request.scheme,
        {
          known: [...errors, ...reading.findings],
          liveOrigins,
        },
      ).pipe(Effect.result);

      if (screenOutcome._tag === "Success") {
        saved = screenOutcome.success;
      } else if (screenOutcome.failure._tag === "ScreenFailedError") {
        reading = {
          ...reading,
          findings: [...reading.findings, ...screenOutcome.failure.findings],
        };
      } else {
        const message =
          "message" in screenOutcome.failure
            ? String(screenOutcome.failure.message)
            : String(screenOutcome.failure);
        reading = {
          ...reading,
          findings: [
            ...reading.findings,
            makeFinding("browser-error", { values: { error: message } }),
          ],
          complete: false,
        };
      }
    }

    return {
      ok: true as const,
      browser: browserName,
      page_code: errors,
      render: {
        findings: [...reading.findings],
        arrangement: reading.arrangement.map(
          ([w, sel, said]) => [w, sel, said] as const,
        ),
        complete: reading.complete,
        visuals: reading.visuals,
        outputs: [...reading.outputs],
      },
      screens: serializeScreens(saved),
    } satisfies typeof PageCheckResultSchema.Type;
  });

const executeRequest = (
  browser: Playwright.Browser,
  browserName: string,
  request: typeof RenderCheckRequestSchema.Type,
  liveOrigins: ReadonlyArray<string>,
): Effect.Effect<
  RenderCheckResult,
  never,
  import("effect").FileSystem.FileSystem | import("effect").Path.Path | StateHome
> =>
  Effect.gen(function* () {
    switch (request.mode) {
      case "page":
        return yield* runBrowserPageCheck(browser, browserName, request, liveOrigins);
      case "widget-quality": {
        const result = yield* runWidgetQuality(browser, {
          packageRoot: request.packageRoot,
          tags: request.tags,
          missingExampleTags: request.missingExampleTags,
          examples: request.examples,
          liveOrigins,
          saveScreens: request.saveScreens ?? true,
        });
        return {
          ok: true as const,
          browser: browserName,
          findings: [...result.findings],
          example_outputs: result.exampleOutputs.map((entry) => ({
            index: entry.index,
            readings: [...entry.readings],
          })),
          screens: serializeScreens(result.screens),
        } satisfies typeof WidgetQualityResultSchema.Type;
      }
      case "picture": {
        const result = yield* capturePicture(browser, request.url, {
          pageDir: request.pageDir,
          message: request.message,
          revision: request.revision,
          anchorElement: request.anchorElement,
          viewport: request.viewport,
          scheme: request.scheme,
        });
        return result.ok
          ? ({
              ok: true as const,
              browser: browserName,
              file: result.file,
            } satisfies typeof PictureOkResultSchema.Type)
          : ({
              ok: false as const,
              browser: browserName,
              error: result.error,
            } satisfies typeof PictureErrorResultSchema.Type);
      }
      case "drawn-visuals": {
        const visuals = yield* readDrawnVisuals(browser, request.url, {
          viewport: request.viewport,
          liveOrigins,
        });
        return {
          ok: true as const,
          browser: browserName,
          visuals: visuals ?? null,
        } satisfies typeof DrawnVisualsResultSchema.Type;
      }
    }
  });

/**
 * Discover origins (plus loopback `127.0.0.1` on each port) of every currently
 * live Leaf page on this machine.
 */
export const liveOtherPageOrigins = Effect.fn("render.liveOtherPageOrigins")(
  function* (): Effect.fn.Return<
    ReadonlyArray<string>,
    never,
    FileSystem.FileSystem | Path.Path | FileLock | StateHome
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const fileLock = yield* FileLock;
    const home = yield* StateHome;

    const names = yield* fs.readDirectory(home.pageListingsDir).pipe(
      Effect.catchIf(isAbsentError, () => Effect.succeed([] as Array<string>)),
      Effect.orElseSucceed(() => [] as Array<string>),
    );

    const origins = new Set<string>();
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const candidate = yield* readPageListing(
        pathService.join(home.pageListingsDir, name),
      );
      if (candidate === undefined) continue;
      const lockPath = pathService.join(candidate.page, SERVER_LOCK);
      const held = yield* fileLock
        .probeHeld(lockPath)
        .pipe(Effect.orElseSucceed(() => false));
      if (!held) continue;
      const holder = yield* fs
        .readFileString(lockPath)
        .pipe(Effect.orElseSucceed(() => undefined));
      if (holder !== candidate.serverId) continue;
      const parsed = URL.parse(candidate.listing.url);
      if (parsed === null || !parsed.hostname || !parsed.port) continue;
      const port = Number.parseInt(parsed.port, 10);
      if (!Number.isInteger(port) || port <= 0) continue;
      origins.add(pageOrigin(parsed.hostname, port));
      origins.add(pageOrigin("127.0.0.1", port));
    }
    return [...origins].sort();
  },
);

/**
 * Execute one URL-on-stdin render-check request, launching the host browser in
 * parallel while reading the JSON request line from `Stdio.stdin`.
 *
 * The caller keeps stdin open until the response arrives; stdin EOF at any
 * point interrupts the work and closes the browser scope cleanly (B1).
 */
export const runRenderCheckStdin = (engine: "chromium" | "firefox") =>
  Effect.scoped(
    Effect.gen(function* () {
      const stdio = yield* Stdio.Stdio;
      const firstLine = yield* Deferred.make<string | undefined>();
      const stdinClosed = yield* Deferred.make<void>();

      // Keep reading stdin until EOF so parent death or early close cancels us.
      yield* Effect.forkScoped(
        stdio.stdin.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.runForEach((line) =>
            Deferred.succeed(firstLine, line).pipe(Effect.asVoid),
          ),
          Effect.ensuring(
            Deferred.succeed(firstLine, undefined).pipe(
              Effect.andThen(Deferred.succeed(stdinClosed, undefined)),
            ),
          ),
          Effect.ignore,
        ),
      );

      // Boot Chromium/Firefox eagerly in the background while waiting for line 1.
      const browserFiber = yield* Effect.forkScoped(launchBrowser({ engine }));

      const [rawLine, liveOrigins] = yield* Effect.all(
        [Deferred.await(firstLine), liveOtherPageOrigins()],
        { concurrency: "unbounded" },
      );

      if (rawLine === undefined || rawLine.trim().length === 0) {
        return {
          ok: true as const,
          canceled: true as const,
        } satisfies typeof CanceledResultSchema.Type;
      }

      const request = yield* decodeRequest(rawLine).pipe(
        Effect.mapError(
          (err) =>
            new RefusedError({
              reason: `invalid _render-check request: ${err.message}`,
            }),
        ),
      );

      // Race browser readiness + check execution against stdin EOF so a killed
      // caller tears down Playwright/Chrome immediately even on hung scripts.
      const runWithBrowser = Effect.gen(function* () {
        const launchedOutcome = yield* Fiber.await(browserFiber);
        if (launchedOutcome._tag === "Failure") {
          const firstCause = launchedOutcome.cause.reasons.find(
            (r) => r._tag === "Fail",
          );
          const errorMessage =
            firstCause !== undefined &&
            firstCause._tag === "Fail" &&
            typeof firstCause.error === "object" &&
            firstCause.error !== null &&
            "message" in firstCause.error
              ? String(firstCause.error.message)
              : "no browser launched";
          return {
            ok: false as const,
            no_browser: errorMessage,
          } satisfies typeof NoBrowserResultSchema.Type;
        }

        const { browser, name: browserName } = launchedOutcome.value;
        return yield* executeRequest(browser, browserName, request, liveOrigins);
      });

      const outcome = yield* Effect.raceFirst(
        runWithBrowser.pipe(Effect.asSome),
        Deferred.await(stdinClosed).pipe(Effect.as(Option.none())),
      );

      return Option.getOrElse(
        outcome,
        () =>
          ({
            ok: true as const,
            canceled: true as const,
          }) satisfies typeof CanceledResultSchema.Type,
      );
    }),
  );
