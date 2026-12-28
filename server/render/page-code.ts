/**
 * What a page's own code reports as it loads: every `leaf: ` error that
 * `runtime/transport/server-client.js` writes to the console.
 */
import { Effect, FileSystem, Path } from "effect";
import type * as Playwright from "playwright-core";
import { type ConsoleMessageLike, unreadyFinding } from "./console";
import { makeFinding, type RenderFinding } from "./findings";
import { type PlaywrightOpError, waitForProbe } from "./probes";
import { type PageNotReadyError, type ProbeTimeoutError } from "./readiness";

/** Prefix `runtime/transport/server-client.js:reportPageError` writes before each report. */
const REPORTED_PREFIX = "leaf: ";
const INLINE_BLOB_RE = /blob:\S+\/[0-9a-f-]{36}/g;

export interface PageCodeCollector {
  readonly reports: Array<RenderFinding>;
  /** Hear no more, so that a report from here on is the render check's own to name. */
  readonly stop: () => void;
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
 * emitted by the runtime until `stop` lands once in `reports`.
 */
export const attachPageCode = (
  page: Playwright.Page,
  reports: Array<RenderFinding> = [],
): PageCodeCollector => {
  const heard = new Set<string>();

  const hear = (message: ConsoleMessageLike) => {
    if (message.type() !== "error") return;
    const raw = message.text();
    if (!raw.startsWith(REPORTED_PREFIX)) return;
    const text = raw.slice(REPORTED_PREFIX.length);
    if (heard.has(text)) return;
    heard.add(text);
    reports.push(makeFinding("page-report", { values: { text } }));
  };
  page.on("console", hear);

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

  return { reports, collect, stop: () => page.off("console", hear) };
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
