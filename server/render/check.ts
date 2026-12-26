/**
 * One `page check` in a launched browser: the page's code alone, or the full render
 * check, with the screens it saves.
 */
import { Effect, FileSystem, Path } from "effect";
import type * as Playwright from "playwright-core";
import { readPageListing } from "../agents/presence";
import { FileLock } from "../platform/file-lock";
import { SERVER_LOCK } from "../platform/leases";
import { errorMessage } from "../platform/refusals";
import { pageOrigin } from "../serving/service-record";
import { isAbsentError } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { makeFinding, type RenderFinding } from "./findings";
import { PlaywrightOpError, SERVED_TIMEOUT_MS, type Viewport } from "./probes";
import {
  outOfReachOnAPhone,
  type SavedScreens,
  saveOpening,
  saveScreens,
} from "./screens";
import { renderPage, type RenderReading, renderRevision } from "./version";

export interface BrowserPageCheckRequest {
  readonly url: string;
  readonly pageDir: string;
  readonly render: boolean;
  readonly screens: boolean;
  readonly desktop: Viewport;
  readonly scheme: "light" | "dark";
  readonly servedTimeoutMs?: number | undefined;
}

interface BrowserPageCheck {
  readonly pageCode: ReadonlyArray<RenderFinding>;
  /** Null where only the page's code was asked for, or where it stopped the page. */
  readonly render: RenderReading | null;
  readonly screens: SavedScreens | null;
}

/**
 * Check one served page (plain page-code or full `--render`), saving screens when
 * requested and ready.
 */
export const runBrowserPageCheck = (
  browser: Playwright.Browser,
  request: BrowserPageCheckRequest,
  liveOrigins: ReadonlyArray<string>,
  hooks?: {
    readonly renderRevision?: typeof renderRevision | undefined;
  },
) =>
  Effect.gen(function* () {
    const { desktop } = request;
    const errors: Array<RenderFinding> = [];
    if (!request.render) {
      const stateHome = yield* StateHome;
      let saved: SavedScreens | undefined;
      const onPhone: Array<RenderFinding> = [];
      const codeOnly = (page: Playwright.Page) =>
        Effect.gen(function* () {
          if (!request.screens) return;
          // A screenshot that can't be saved fails the check as `browser-error`.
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
        }).pipe(Effect.provideService(StateHome, stateHome));
      const stopped = yield* renderPage(browser, request.url, {
        viewport: desktop,
        scheme: request.scheme,
        servedTimeoutMs: request.servedTimeoutMs,
        // An agent runs this check after each edit, so a page that has stopped is
        // reported in half the time the render check gives it.
        stallTimeoutMs: request.servedTimeoutMs ?? SERVED_TIMEOUT_MS,
        liveOrigins,
        pageCode: errors,
        codeOnly,
      }).pipe(
        Effect.map(({ findings }) => findings),
        Effect.catch((error) =>
          Effect.succeed([
            makeFinding("browser-error", { values: { error: error.message } }),
          ]),
        ),
      );
      return {
        pageCode: [...errors, ...stopped, ...onPhone],
        render: null,
        screens: saved ?? null,
      } satisfies BrowserPageCheck;
    }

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
        pageCode: [...errors, ...reading.findings],
        render: null,
        screens: null,
      } satisfies BrowserPageCheck;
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
      pageCode: errors,
      render: reading,
      screens: saved ?? null,
    } satisfies BrowserPageCheck;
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
