/**
 * Render-check orchestrator, reader-preference lookup (`desktopViewport`,
 * `userEngine`, `userScheme`), and the URL-on-stdin handoff protocol used by
 * `leaf page _render-check` (`src/leaf/pages/render_check/command.py`).
 *
 * Launching Chromium in a forked fiber before reading the request line from
 * stdin lets Python's static source check and `preview_server` run in parallel
 * with browser startup.
 */
import { Config, Effect, Fiber, Option, Path, Schema } from "effect";
import type * as Playwright from "playwright-core";
import { readStdinLine } from "../platform/fs-ops";
import { launchBrowser } from "../platform/playwright";
import { RefusedError } from "../platform/refusals";
import { defineRecord } from "../storage/records";
import { StateHome } from "../storage/state-home";
import { liveOtherPageOrigins } from "./console";
import { readDrawnVisuals } from "./drawn-anchor";
import {
  findingToJson,
  makeFinding,
  type RenderFinding,
} from "./findings";
import { runPageCode } from "./page-code";
import { capturePicture } from "./picture";
import { RENDER_VIEWPORT, type Viewport } from "./probes";
import {
  outOfReachOnAPhone,
  type SavedScreens,
  saveOpening,
  saveScreens,
  screensJson,
} from "./screens";
import { type RenderReading, renderRevision } from "./version";
import { runWidgetQuality } from "./widget-quality";

export const PIN_VARIABLE = "LEAF_RENDER_VIEWPORT";
const READER_FILE = "reader.json";

const ReaderRecordSchema = Schema.Struct({
  viewport: Schema.Struct({
    width: Schema.Finite,
    height: Schema.Finite,
  }),
  color_scheme: Schema.Literals(["light", "dark"]),
  user_agent: Schema.String,
});

export type ReaderRecord = typeof ReaderRecordSchema.Type;

export const READER = defineRecord<ReaderRecord>({
  kind: "reader",
  since: 1,
  schema: ReaderRecordSchema,
});

interface DesktopWindow {
  readonly width: number;
  readonly height: number;
  readonly from: string;
}

const isPinned: Effect.Effect<boolean, RefusedError> = Effect.gen(function* () {
  const raw = yield* Config.option(Config.String(PIN_VARIABLE)).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  if (Option.isNone(raw) || raw.value === "") return false;
  if (raw.value === "fixed") return true;
  return yield* new RefusedError({
    reason: `${PIN_VARIABLE} takes only 'fixed', not ${JSON.stringify(raw.value)}`,
  });
});

const readReader = (pageDir: string) =>
  Effect.gen(function* () {
    const pathService = yield* Path.Path;
    return yield* READER.read(pathService.join(pageDir, READER_FILE)).pipe(
      Effect.orElseSucceed(() => undefined),
    );
  });

export const desktopViewport = (pageDir: string) =>
  Effect.gen(function* () {
    if (yield* isPinned) {
      return {
        width: RENDER_VIEWPORT.width,
        height: RENDER_VIEWPORT.height,
        from: `fixed, pinned by ${PIN_VARIABLE}`,
      } satisfies DesktopWindow;
    }
    const reader = yield* readReader(pageDir);
    if (reader === undefined) {
      return {
        width: RENDER_VIEWPORT.width,
        height: RENDER_VIEWPORT.height,
        from:
          "fixed, since no browser has shown the page yet; once the user" +
          " opens it, the check reads their window",
      } satisfies DesktopWindow;
    }
    return {
      width: Math.round(reader.viewport.width),
      height: Math.round(reader.viewport.height),
      from: "the user's window",
    } satisfies DesktopWindow;
  });

export const userEngine = (pageDir: string) =>
  Effect.gen(function* () {
    if (yield* isPinned) return "chromium" as const;
    const reader = yield* readReader(pageDir);
    if (reader === undefined) return "chromium" as const;
    const agent = reader.user_agent;
    return agent.includes("Gecko/") && agent.includes("Firefox/")
      ? ("firefox" as const)
      : ("chromium" as const);
  });

export const userScheme = (pageDir: string) =>
  Effect.gen(function* () {
    if (yield* isPinned) return "light" as const;
    const reader = yield* readReader(pageDir);
    return reader === undefined ? ("light" as const) : reader.color_scheme;
  });

// --- Tagged-union stdin request schema ---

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

const PageCodeRequestSchema = Schema.Struct({
  mode: Schema.Literal("page-code"),
  url: Schema.String,
  viewport: Schema.optionalKey(ViewportSchema),
  scheme: Schema.optionalKey(SchemeSchema),
  timeoutMs: Schema.optionalKey(Schema.Int),
});

const RenderRevisionRequestSchema = Schema.Struct({
  mode: Schema.Literal("render-revision"),
  url: Schema.String,
  desktop: Schema.optionalKey(ViewportSchema),
  scheme: Schema.optionalKey(SchemeSchema),
  servedTimeoutMs: Schema.optionalKey(Schema.Int),
  withPageCode: Schema.optionalKey(Schema.Boolean),
  saveScreensTo: Schema.optionalKey(Schema.String),
});

const ServedExampleSchema = Schema.Struct({
  layout: Schema.String,
  url: Schema.String,
  registry: Schema.Record(Schema.String, Schema.Unknown),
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

const CancelRequestSchema = Schema.Struct({
  mode: Schema.Literal("cancel"),
});

const RenderCheckRequestSchema = Schema.Union([
  PageCheckRequestSchema,
  PageCodeRequestSchema,
  RenderRevisionRequestSchema,
  WidgetQualityRequestSchema,
  PictureRequestSchema,
  DrawnVisualsRequestSchema,
  CancelRequestSchema,
]);

const decodeRequest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(RenderCheckRequestSchema),
);

// --- Core page check execution ---

const serializeScreens = (screens: SavedScreens | undefined) =>
  screens === undefined
    ? null
    : {
        directory: screens.directory,
        files: screens.files.map((item) => [item.file, item.label]),
        json: screensJson(screens),
      };

const serializeFindings = (findings: ReadonlyArray<RenderFinding>) =>
  findings.map((f) => findingToJson(f, false));

const runBrowserPageCheck = (
  browser: Playwright.Browser,
  request: typeof PageCheckRequestSchema.Type,
  liveOrigins: ReadonlyArray<string>,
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
                  const opening = yield* saveOpening(page, request.pageDir).pipe(
                    Effect.result,
                  );
                  if (opening._tag === "Success") {
                    saved = opening.success;
                  }
                  onPhone.push(...(yield* outOfReachOnAPhone(page)));
                }).pipe(Effect.provideService(StateHome, stateHome)),
            }
          : {}),
      });
      return {
        ok: true as const,
        page_code: serializeFindings([...code, ...onPhone]),
        render: null,
        screens: serializeScreens(saved),
      };
    }

    const errors: Array<RenderFinding> = [];
    let reading: RenderReading = yield* renderRevision(browser, request.url, {
      desktop,
      scheme: request.scheme,
      servedTimeoutMs: request.servedTimeoutMs,
      pageCode: errors,
      liveOrigins,
    });

    if (errors.length > 0 && !reading.complete) {
      return {
        ok: true as const,
        page_code: serializeFindings(errors),
        render: null,
        screens: null,
      };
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
      page_code: serializeFindings(errors),
      render: {
        findings: serializeFindings(reading.findings),
        arrangement: reading.arrangement.map(([w, sel, said]) => [w, sel, said]),
        complete: reading.complete,
        visuals: reading.visuals,
        has_questions: reading.hasQuestions,
      },
      screens: serializeScreens(saved),
    };
  });

/**
 * Execute one URL-on-stdin render-check request, starting the host browser in
 * parallel while reading the JSON request line from stdin (`page _render-check`).
 */
export const runRenderCheckStdin = (engine: "chromium" | "firefox") =>
  Effect.scoped(
    Effect.gen(function* () {
      // Boot Chromium/Firefox in the background while waiting for Python's preview URL.
      const browserFiber = yield* Effect.forkScoped(launchBrowser({ engine }));

      const [rawLine, liveOrigins] = yield* Effect.all(
        [readStdinLine, liveOtherPageOrigins()],
        { concurrency: "unbounded" },
      );

      if (rawLine === undefined || rawLine.trim().length === 0) {
        return { ok: true, mode: "cancel" } as Record<string, unknown>;
      }

      const request = yield* decodeRequest(rawLine).pipe(
        Effect.mapError(
          (err) =>
            new RefusedError({
              reason: `invalid _render-check request: ${err.message}`,
            }),
        ),
      );

      if (request.mode === "cancel") {
        return { ok: true, mode: "cancel" } as Record<string, unknown>;
      }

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
          ok: false,
          no_browser: errorMessage,
        } as Record<string, unknown>;
      }

      const { browser, name: browserName } = launchedOutcome.value;

      switch (request.mode) {
        case "page": {
          const result = yield* runBrowserPageCheck(browser, request, liveOrigins);
          return {
            ...result,
            browser: browserName,
          } as Record<string, unknown>;
        }
        case "page-code": {
          const found = yield* runPageCode(browser, request.url, {
            scheme: request.scheme,
            viewport: request.viewport,
            timeoutMs: request.timeoutMs,
            liveOrigins,
          });
          return {
            ok: true,
            browser: browserName,
            findings: serializeFindings(found),
          } as Record<string, unknown>;
        }
        case "render-revision": {
          const pageCodeErrors: Array<RenderFinding> | undefined =
            request.withPageCode ? [] : undefined;
          const reading = yield* renderRevision(browser, request.url, {
            desktop: request.desktop,
            scheme: request.scheme,
            servedTimeoutMs: request.servedTimeoutMs,
            pageCode: pageCodeErrors,
            liveOrigins,
          });
          let saved: SavedScreens | undefined;
          if (request.saveScreensTo !== undefined) {
            const screenOutcome = yield* saveScreens(
              browser,
              request.url,
              reading,
              request.saveScreensTo,
              request.desktop ?? RENDER_VIEWPORT,
              request.scheme ?? "light",
              {
                known: [...(pageCodeErrors ?? []), ...reading.findings],
                liveOrigins,
              },
            ).pipe(Effect.result);
            if (screenOutcome._tag === "Success") {
              saved = screenOutcome.success;
            }
          }
          return {
            ok: true,
            browser: browserName,
            page_code:
              pageCodeErrors !== undefined
                ? serializeFindings(pageCodeErrors)
                : null,
            render: {
              findings: serializeFindings(reading.findings),
              arrangement: reading.arrangement.map(([w, sel, said]) => [
                w,
                sel,
                said,
              ]),
              complete: reading.complete,
              visuals: reading.visuals,
              has_questions: reading.hasQuestions,
            },
            screens: serializeScreens(saved),
          } as Record<string, unknown>;
        }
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
            ok: true,
            browser: browserName,
            findings: serializeFindings(result.findings),
            screens: serializeScreens(result.screens),
          } as Record<string, unknown>;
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
            ? ({ ok: true, browser: browserName, file: result.file } as Record<
                string,
                unknown
              >)
            : ({
                ok: false,
                browser: browserName,
                error: result.error,
              } as Record<string, unknown>);
        }
        case "drawn-visuals": {
          const visuals = yield* readDrawnVisuals(browser, request.url, {
            viewport: request.viewport,
            liveOrigins,
          });
          return {
            ok: true,
            browser: browserName,
            visuals: visuals ?? null,
          } as Record<string, unknown>;
        }
      }
    }),
  );
