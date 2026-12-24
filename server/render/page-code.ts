/**
 * Page-code browser gate: runs a candidate page once through upgrade,
 * authoritative presentation, and one settled rendering frame, collecting every
 * `leaf: ` error reported by `runtime/transport/server-client.js`.
 */
import { Effect, FileSystem, Path } from "effect";
import type * as Playwright from "playwright-core";
import {
  type ConsoleMessageLike,
  servedJson,
  standInOtherPages,
  unreadyFinding,
} from "./console";
import { makeFinding, type RenderFinding } from "./findings";
import {
  askedAgain,
  type HeldServerState,
  PageNotReadyError,
  type PlaywrightOpError,
  ProbeTimeoutError,
  RENDER_VIEWPORT,
  rendered,
  scopedRenderPage,
  setPageProbeTimeout,
  startNearWork,
  tryPlaywright,
  type Viewport,
  waitForProbe,
  waitUntilReady,
} from "./probes";

/** Prefix `runtime/transport/server-client.js:reportPageError` writes before each report. */
const REPORTED_PREFIX = "leaf: ";
const INLINE_BLOB_RE = /blob:\S+\/[0-9a-f-]{36}/g;

export interface PageCodeCollector {
  readonly reports: Array<RenderFinding>;
  readonly collect: (
    page: Playwright.Page,
    unready?: PageNotReadyError,
  ) => Effect.Effect<
    Array<RenderFinding>,
    ProbeTimeoutError | PlaywrightOpError | PageNotReadyError,
    FileSystem.FileSystem | Path.Path
  >;
}

/**
 * Attach a page-code listener before navigation so every `leaf: ` error line
 * emitted by the runtime is captured once per load (`PageCode`).
 */
export const attachPageCode = (page: Playwright.Page): PageCodeCollector => {
  const reports: Array<RenderFinding> = [];
  const heard = new Set<string>();

  page.on("console", (message: ConsoleMessageLike) => {
    if (message.type() !== "error") return;
    const raw = message.text();
    if (!raw.startsWith(REPORTED_PREFIX)) return;
    const text = raw.slice(REPORTED_PREFIX.length);
    if (heard.has(text)) return;
    heard.add(text);
    reports.push(makeFinding("page-report", { values: { text } }));
  });

  const collect: PageCodeCollector["collect"] = (targetPage, unready) =>
    Effect.gen(function* () {
      if (unready === undefined || unready.stage === "refused") {
        yield* waitForProbe(targetPage, "sendsAcked").pipe(
          Effect.ensuring(
            Effect.sync(() => {
              if (unready !== undefined) {
                reports.push(unreadyFinding(unready));
              }
            }),
          ),
        );
      } else {
        reports.push(unreadyFinding(unready));
      }
      return reports;
    });

  return { reports, collect };
};

/**
 * Whether a console error or native exception duplicates a `page-report` finding
 * already recorded by `PageCode`, normalizing ephemeral `blob:` script URLs.
 */
export const saysAgain = (
  found: RenderFinding,
  said: ReadonlyArray<RenderFinding>,
): boolean => {
  const rawText = found.values?.["text"];
  const text = typeof rawText === "string" ? rawText : "";
  if (found.code.startsWith("console-") && !text.startsWith(REPORTED_PREFIX)) {
    return false;
  }
  const withoutPrefix = text.startsWith(REPORTED_PREFIX)
    ? text.slice(REPORTED_PREFIX.length)
    : text;
  const firstLine = (withoutPrefix.split("\n", 1)[0] ?? "").replace(INLINE_BLOB_RE, "");
  return said.some((report) => {
    if (report.code !== "page-report") return false;
    const reportText = report.values?.["text"];
    if (typeof reportText !== "string") return false;
    return reportText.replace(INLINE_BLOB_RE, "").includes(firstLine);
  });
};

/** Turn an HTTP >= 400 document navigation response into a `browser-error` finding. */
export const unserved = (
  response: Playwright.Response | null,
): RenderFinding | undefined => {
  if (response === null || response.status() < 400) return undefined;
  return makeFinding("browser-error", {
    values: { error: `the document request returned HTTP ${response.status()}` },
  });
};

export interface RunPageCodeOptions {
  readonly scheme?: "light" | "dark" | undefined;
  readonly viewport?: Viewport | undefined;
  readonly liveOrigins?: ReadonlyArray<string> | undefined;
  readonly timeoutMs?: number | undefined;
  readonly then?: (
    page: Playwright.Page,
  ) => Effect.Effect<
    void,
    PlaywrightOpError | ProbeTimeoutError | PageNotReadyError,
    FileSystem.FileSystem | Path.Path
  >;
}

/**
 * Run a served page once through upgrade and first presentation, returning any
 * runtime reports and readiness failures.
 */
export const runPageCode = (
  browser: Playwright.Browser,
  url: string,
  options?: RunPageCodeOptions,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const scheme = options?.scheme ?? "light";
      const viewport = options?.viewport ?? RENDER_VIEWPORT;
      const reports: Array<RenderFinding> = [];
      return yield* Effect.gen(function* () {
        const page = yield* scopedRenderPage(browser, {
          viewport,
          colorScheme: scheme,
        });
        if (options?.timeoutMs !== undefined) {
          setPageProbeTimeout(page, options.timeoutMs);
        }
        const code = attachPageCode(page);
        return yield* Effect.gen(function* () {
          yield* standInOtherPages(page, options?.liveOrigins ?? []);
          const response = yield* tryPlaywright(() => page.goto(askedAgain(url)));
          const refused = unserved(response);
          if (refused !== undefined) return [refused];

          let unready: PageNotReadyError | undefined;
          const readyOutcome = yield* Effect.gen(function* () {
            const state = yield* servedJson<HeldServerState>(
              page,
              url,
              "/api/state",
              options?.timeoutMs,
            );
            yield* waitUntilReady(page, state, {
              fixedServer: true,
              timeoutMs: options?.timeoutMs,
            });
            yield* startNearWork(page, state, {
              fixedServer: true,
              timeoutMs: options?.timeoutMs,
            });
            yield* rendered(page, { timeoutMs: options?.timeoutMs });
          }).pipe(Effect.result);

          if (readyOutcome._tag === "Failure") {
            if (readyOutcome.failure._tag === "PageNotReadyError") {
              unready = readyOutcome.failure;
            } else {
              return yield* readyOutcome.failure;
            }
          }

          const found = yield* code.collect(page, unready);
          if (options?.then !== undefined && unready === undefined) {
            yield* options.then(page);
          }
          return found;
        }).pipe(
          Effect.tapError(() =>
            Effect.sync(() => {
              reports.push(...code.reports);
            }),
          ),
        );
      }).pipe(
        Effect.catchTags({
          PlaywrightOpError: (err) =>
            Effect.succeed([
              ...reports,
              makeFinding("browser-error", { values: { error: err.message } }),
            ]),
          ProbeTimeoutError: (err) =>
            Effect.succeed([
              ...reports,
              makeFinding("browser-error", { values: { error: err.message } }),
            ]),
          PageNotReadyError: (err) => Effect.succeed([...reports, unreadyFinding(err)]),
        }),
      );
    }),
  );
