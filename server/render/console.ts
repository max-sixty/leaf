/**
 * Console/window/exception filters, trusted served-document reads, live sibling
 * page stand-ins, and event-post interception.
 */
import { Effect, FileSystem, Path, Predicate } from "effect";
import type * as Playwright from "playwright-core";
import { readPageListing } from "../agents/presence";
import { FileLock } from "../platform/file-lock";
import { SERVER_LOCK } from "../platform/leases";
import { pageOrigin } from "../serving/service-record";
import { isAbsentError } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { makeFinding, type RenderFinding } from "./findings";
import {
  type PageNotReadyError,
  type PlaywrightOpError,
  SERVED_TIMEOUT_MS,
  tryPlaywright,
  waitForProbe,
  type WindowErrorPayload,
} from "./probes";

/** What a frame of another live Leaf page shows during a check. */
const OTHER_LEAF = "<!doctype html><p>Another Leaf page, checked on its own.</p>";

const FORCED_LAYOUT =
  '[JavaScript Warning: "Layout was forced before the page was fully loaded';
const REORDERED_MICROTASKS =
  '[JavaScript Warning: "The execution of microtasks on this page was reordered';
const UNRECOGNIZED_INTERACTIVE_WIDGET =
  'Viewport argument key "interactive-widget" not recognized and ignored.';
const SAMPLE_PATH = /\/api\/samples\/[0-9a-f]{32}/;
const VERSION_FILE_RE = /^v(\d+)\.html$/;

const stayOnPageFn = (): void => {
  (
    globalThis as {
      readonly addEventListener: (
        type: string,
        listener: (event: { preventDefault(): void }) => void,
      ) => void;
    }
  ).addEventListener("beforeunload", (event) => {
    event.preventDefault();
  });
};

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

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
 * Answer a child frame targeting another live Leaf page on this machine with a
 * stand-in document (`scheme.py:stand_in_other_pages`).
 *
 * Uses Chromium CDP `Fetch.enable` scoped to `Document` requests so module/asset
 * requests stay cached and unpaused. Falls back to `page.route` on Firefox.
 */
export const standInOtherPages = (
  page: Playwright.Page,
  origins: ReadonlyArray<string>,
): Effect.Effect<void, PlaywrightOpError> =>
  origins.length === 0
    ? Effect.void
    : tryPlaywright(async () => {
        const browser = page.context().browser();
        if (browser?.browserType().name() === "chromium") {
          const cdp = await page.context().newCDPSession(page);
          const tree = await cdp.send("Page.getFrameTree");
          const mainFrameId = tree.frameTree.frame.id;
          const bodyBase64 = Buffer.from(OTHER_LEAF, "utf8").toString("base64");
          cdp.on("Fetch.requestPaused", (paused) => {
            if (paused.frameId === mainFrameId) {
              void cdp
                .send("Fetch.continueRequest", { requestId: paused.requestId })
                .catch(() => undefined);
              return;
            }
            void cdp
              .send("Fetch.fulfillRequest", {
                requestId: paused.requestId,
                responseCode: 200,
                responseHeaders: [{ name: "Content-Type", value: "text/html" }],
                body: bodyBase64,
              })
              .catch(() => undefined);
          });
          await cdp.send("Fetch.enable", {
            patterns: origins.map((origin) => ({
              urlPattern: `${origin}/*`,
              resourceType: "Document" as const,
            })),
          });
          return;
        }

        const pattern = new RegExp(`^(?:${origins.map(escapeRegex).join("|")})/`);
        await page.route(pattern, async (route) => {
          const req = route.request();
          if (req.isNavigationRequest() && req.frame().parentFrame() !== null) {
            await route.fulfill({ contentType: "text/html", body: OTHER_LEAF });
          } else {
            await route.fallback();
          }
        });
      });

interface JsonRequestPage {
  readonly request: {
    get(
      url: string,
      options?: { readonly timeout?: number },
    ): Promise<{
      ok(): boolean;
      status(): number;
      text(): Promise<string>;
      json(): Promise<unknown>;
      dispose(): Promise<void>;
    }>;
  };
}

/** Read a JSON document from the served page's server through `page.request`. */
export const servedJson = <A = Record<string, unknown>>(
  page: JsonRequestPage,
  url: string,
  path: string,
  timeoutMs = SERVED_TIMEOUT_MS,
): Effect.Effect<A, PlaywrightOpError> =>
  tryPlaywright(async () => {
    const target = new URL(path, url).href;
    const response = await page.request.get(target, { timeout: timeoutMs });
    try {
      if (!response.ok()) {
        const detail = await response.text().catch(() => "");
        throw new Error(
          detail.trim().length > 0
            ? `HTTP ${response.status()} from ${path}: ${detail.trim()}`
            : `HTTP ${response.status()} from ${path}`,
        );
      }
      return (await response.json()) as A;
    } finally {
      await response.dispose();
    }
  });

const eventRejectionBody = (event: unknown): Record<string, unknown> => {
  const attempt =
    Predicate.isObject(event) &&
    typeof event["attempt"] === "string" &&
    event["attempt"]
      ? event["attempt"]
      : undefined;
  return {
    ok: false,
    error: "a render check records no reading",
    findings: [],
    final: true,
    ...(attempt !== undefined ? { attempt } : {}),
  };
};

const safePostDataJson = (request: Playwright.Request): unknown => {
  try {
    return request.postDataJSON();
  } catch {
    return null;
  }
};

const refuseEventRoute = async (
  route: Playwright.Route,
  event: unknown,
): Promise<void> => {
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(eventRejectionBody(event)),
  });
};

const handlePressRoute = async (route: Playwright.Route): Promise<void> => {
  const event = safePostDataJson(route.request());
  if (Predicate.isObject(event) && event["kind"] === "error") {
    await route.fallback();
  } else {
    await refuseEventRoute(route, event);
  }
};

const keepOnPage = (page: Playwright.Page): Effect.Effect<void, PlaywrightOpError> =>
  tryPlaywright(async () => {
    page.on("dialog", (dialog) => {
      void dialog.dismiss().catch(() => undefined);
    });
    await page.evaluate(stayOnPageFn);
  });

/** Answer every non-error `/api/event` post as final-refused under 200 and keep the page from navigating away. */
export const answerPresses = (
  page: Playwright.Page,
): Effect.Effect<void, PlaywrightOpError> =>
  Effect.gen(function* () {
    yield* tryPlaywright(() => page.route("**/api/event", handlePressRoute));
    yield* keepOnPage(page);
  });

/**
 * Hold non-error `/api/event` posts pending while `body` runs, refusing them all
 * on exit and waiting for `sendsAcked`.
 */
export const withHoldingPresses = <A, E, R>(
  page: Playwright.Page,
  body: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const held: Array<Playwright.Route> = [];
    yield* tryPlaywright(() =>
      page.route("**/api/event", async (route) => {
        const event = safePostDataJson(route.request());
        if (Predicate.isObject(event) && event["kind"] === "error") {
          await route.fallback();
        } else {
          held.push(route);
        }
      }),
    );
    yield* keepOnPage(page);
    const result = yield* body.pipe(
      Effect.ensuring(
        Effect.promise(async () => {
          await page.route("**/api/event", handlePressRoute).catch(() => undefined);
          while (held.length > 0) {
            const route = held.shift()!;
            await refuseEventRoute(route, safePostDataJson(route.request())).catch(
              () => undefined,
            );
          }
        }),
      ),
    );
    yield* waitForProbe(page, "sendsAcked");
    return result;
  });

/** Resolve the immutable revision shown at `url` from `/api/state`. */
export const renderedRevision = (
  url: string,
  state: Readonly<Record<string, unknown>>,
): number => {
  const parsed = URL.parse(url);
  const pathname = parsed?.pathname ?? "/";
  if (pathname.endsWith("/")) {
    const active = state["active"];
    if (Predicate.isObject(active) && typeof active["revision"] === "number") {
      return active["revision"];
    }
    return 0;
  }
  const baseName = pathname.slice(pathname.lastIndexOf("/") + 1);
  const match = VERSION_FILE_RE.exec(baseName);
  const version = match !== null ? Number.parseInt(match[1]!, 10) : -1;
  const versions = Array.isArray(state["versions"]) ? state["versions"] : [];
  for (const stamped of versions) {
    if (
      Predicate.isObject(stamped) &&
      stamped["version"] === version &&
      typeof stamped["revision"] === "number"
    ) {
      return stamped["revision"];
    }
  }
  const active = state["active"];
  return Predicate.isObject(active) && typeof active["revision"] === "number"
    ? active["revision"]
    : 0;
};

const inFrame = (location: string): boolean => {
  if (location === "about:srcdoc") return true;
  const parsed = URL.parse(location);
  return parsed !== null && SAMPLE_PATH.test(parsed.pathname);
};

export interface ConsoleMessageLike {
  readonly type: () => string;
  readonly text: () => string;
  readonly location: () => { readonly url: string };
}

export const consoleFinding = (
  message: ConsoleMessageLike,
  warnings = true,
): RenderFinding | undefined => {
  const text = message.text();
  const url = message.location().url;
  const parsed = URL.parse(url);
  if (parsed?.protocol === "chrome:") return undefined;
  const kind = message.type();
  if (kind === "warning" && text.startsWith(REORDERED_MICROTASKS)) return undefined;
  if (kind === "warning" && text.startsWith(FORCED_LAYOUT) && inFrame(url)) {
    return undefined;
  }
  if (kind === "error" && text === UNRECOGNIZED_INTERACTIVE_WIDGET) return undefined;
  if (kind === "warning" && warnings) {
    return makeFinding("console-warning", { values: { text, url } });
  }
  if (kind !== "error") return undefined;
  return makeFinding("console-error", { values: { text, url } });
};

export const windowFinding = (error: WindowErrorPayload): RenderFinding =>
  makeFinding(error.resizeLoop ? "resize-loop" : "page-exception", {
    values: { text: error.text },
  });

const exceptionFinding = (error: Error): RenderFinding => {
  const message = error.message || String(error);
  const stack = error.stack;
  const text = stack
    ? stack.includes(message)
      ? stack
      : `${message}\n${stack}`
    : message;
  return makeFinding("page-exception", { values: { text } });
};

export const unreadyFinding = (error: PageNotReadyError): RenderFinding =>
  makeFinding("not-ready", {
    values: { stage: error.stage, error: error.message },
  });

export const collectPageExceptions = (
  page: Playwright.Page,
  errors: Array<RenderFinding>,
): void => {
  page.on("pageerror", (error) => {
    errors.push(exceptionFinding(error));
  });
};

export const collectPageErrors = (
  page: Playwright.Page,
  errors: Array<RenderFinding>,
  warnings = false,
): void => {
  page.on("console", (message) => {
    const found = consoleFinding(message, warnings);
    if (found !== undefined) errors.push(found);
  });
  collectPageExceptions(page, errors);
};
