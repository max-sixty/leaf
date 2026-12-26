/**
 * Browser end (`BrowserEnd`), Playwright session/startup helpers, website targets
 * (`website-adapter`, `website-worker`, remote origins), and isolated harness homes.
 */
import * as crypto from "node:crypto";
import * as fsSync from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";
import {
  Clock,
  Config,
  Console,
  Context,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Path,
  Predicate,
  type Scope,
} from "effect";
import type { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as Playwright from "playwright";
import { parse as parseToml } from "smol-toml";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { accountHomeDir } from "../../../../server/platform/fs-ops.ts";
import { errorMessage, localNowIso } from "../../../../server/platform/refusals.ts";
import type { EventRecord } from "../../../../server/records/events.ts";
import { readObservations } from "../../../../server/records/observations.ts";
import { collectPageErrors } from "../../../../server/render/console.ts";
import {
  scopedRenderContext,
  scopedRenderPage,
  waitUntilReady,
} from "../../../../server/render/probes.ts";
import { userError } from "../../lib/cli.ts";
import { instantUs } from "../../lib/reply-phases.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  AgentProfile,
  agentProfile,
  boardNamesRelease,
  type BrowserSession,
  checkFlag,
  checkoutVersion,
  cleanEnv,
  COMMENTS,
  execCommand,
  extractPayload,
  inputRows,
  type Isolation,
  type JourneyServices,
  makeHttpEnd,
  monotonicS,
  namesRelease,
  noRecord,
  PageClient,
  readPageEvents,
  recordRunContext,
  releaseAsk,
  requireValue,
  runDirectory,
  type Terminal,
  User,
  type UserEnd,
  VISIBLE_MESSAGE_PATIENCE,
  VISIBLE_REPLY_PATIENCE,
} from "./shared.ts";

const STARTUP_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "startup.js");
const WEBSITE_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "in_page", "website.js");
const PERSON_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "person.js");
const WRANGLER_SERVER = path.join(REPO_ROOT, "dev", "leaf_dev", "wrangler_server.mjs");

const SITE_MANIFEST = "_leaf/site.json";
const SITE = path.join(REPO_ROOT, ".tmp", "site");
const STATE_RESET_RETRIES = 5;
const ADMISSION_LIMIT_S = 120;
const MACBOOK_VIEWPORT = { width: 1440, height: 900 } as const;

// ============================================================================
// Playwright browser & startup helpers
// ============================================================================

const tryPw = <A>(
  fn: () => Promise<A>,
  label = "Playwright error",
): Effect.Effect<A, CliError.UserError> =>
  Effect.tryPromise({
    try: fn,
    catch: (e) => userError(`${label}: ${errorMessage(e)}`, e),
  });

/** Launch Playwright's pinned Chromium headless shell, closed when the scope ends. */
export const headlessShell: Effect.Effect<
  Playwright.Browser,
  CliError.UserError,
  Scope.Scope
> = Effect.acquireRelease(
  tryPw(() => Playwright.chromium.launch(), "launching Chromium"),
  (browser) => Effect.promise(() => browser.close().catch(() => undefined)),
);

const standForPerson = (
  target: Playwright.Page | Playwright.BrowserContext,
): Effect.Effect<void, CliError.UserError> =>
  tryPw(() => target.addInitScript({ path: PERSON_SCRIPT }), "standForPerson");

const observeStartup = (
  page: Playwright.Page,
): Effect.Effect<Array<unknown>, CliError.UserError> =>
  Effect.gen(function* () {
    yield* tryPw(() => page.addInitScript({ path: STARTUP_SCRIPT }), "startup script");
    yield* tryPw(() => page.addInitScript({ path: WEBSITE_SCRIPT }), "website script");
    const failures: Array<unknown> = [];
    collectPageErrors(page, failures as never);
    return failures;
  });

const saidErrors = (failures: ReadonlyArray<unknown>): string =>
  failures.length > 0 ? failures.map((f) => String(f)).join("; ") : "none";

const startupReading = (
  page: Playwright.Page,
): Effect.Effect<Record<string, unknown>, CliError.UserError> =>
  tryPw(
    () =>
      page.evaluate(() =>
        (
          globalThis as unknown as {
            __leafStartup: { reading: () => Record<string, unknown> };
          }
        ).__leafStartup.reading(),
      ),
    "reading startup metrics",
  );

const startupProfile = (
  startup: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  const presented = startup["presented"] as Readonly<Record<string, unknown>>;
  const paint = (startup["paint"] ?? {}) as Readonly<Record<string, unknown>>;
  const upgraded = startup["upgraded"] as Readonly<Record<string, unknown>>;
  return {
    htmlFirstByteMs: startup["first_byte"],
    htmlCompleteMs: startup["document"],
    firstContentfulPaintMs: paint["first-contentful-paint"] ?? null,
    javascriptFetchedMs: presented["js_loaded"],
    upgradedMs: upgraded["at"],
    presentedMs: presented["at"],
    requestsAtPresentation: presented["requests"],
    bytesAtPresentation: presented["bytes"],
    javascriptRequestsAtPresentation: presented["js_requests"],
    javascriptBytesAtPresentation: presented["js_bytes"],
    codeRequestsAtPresentation: presented["code_requests"],
    codeBytesAtPresentation: presented["code_bytes"],
    layoutShifts: startup["shifts"],
  };
};

const awaitPresentation = (
  page: Playwright.Page,
  url: string,
  failures: ReadonlyArray<unknown>,
  timeoutMs?: number,
): Effect.Effect<void, CliError.UserError> =>
  waitUntilReady(page, null, { through: "presented", timeoutMs }).pipe(
    Effect.mapError((error) =>
      userError(
        `${url} never presented: ${errorMessage(error)}; browser errors: ${saidErrors(failures)}`,
        error,
      ),
    ),
  );

const loadPresented = Effect.fn("journey.loadPresented")(function* (
  page: Playwright.Page,
  url: string,
  unloaded?: string,
) {
  const failures = yield* observeStartup(page);
  const response = yield* tryPw(
    () => page.goto(url, { waitUntil: "load" }),
    `navigating to ${url}`,
  );
  yield* checkFlag(
    response !== null && response.ok(),
    unloaded ?? `${url} did not load`,
  );
  yield* awaitPresentation(page, url, failures);
  return [failures, response!] as const;
});

interface SimpleApiResponse {
  ok(): boolean;
  status(): number;
  headers(): Record<string, string>;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

const answered = <R extends SimpleApiResponse>(
  response: R,
  url: string,
): Effect.Effect<R, CliError.UserError> =>
  Effect.gen(function* () {
    if (!response.ok()) {
      const body = (yield* tryPw(() => response.text(), url)).trim().slice(0, 400);
      return yield* userError(`${url} returned ${response.status()}: ${body}`);
    }
    return response;
  });

const readState = (
  request: Playwright.APIRequestContext,
  url: string,
  headers?: Readonly<Record<string, string>>,
): Effect.Effect<Playwright.APIResponse, CliError.UserError> =>
  tryPw(
    () =>
      request.get(url, {
        ...(headers ? { headers: { ...headers } } : {}),
        maxRetries: STATE_RESET_RETRIES,
      }),
    `GET ${url}`,
  ).pipe(Effect.flatMap((res) => answered(res, url)));

const DELIVERY_HEADERS = new Set([
  "content-type",
  "content-length",
  "content-encoding",
  "etag",
  "cache-control",
  "cf-cache-status",
  "cf-ray",
  "leaf-release",
  "leaf-state-source",
]);

/** Retain reload script responses on stderr if `body` fails. */
const withScriptResponseCapture = <A, E, R>(
  page: Playwright.Page,
  body: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.scoped(
    Effect.gen(function* () {
      const scripts: Array<{
        readonly record: Record<string, unknown>;
        readonly bodyPromise: Promise<Buffer | null>;
      }> = [];
      const onFinished = (req: Playwright.Request): void => {
        if (req.resourceType() !== "script") return;
        void req.response().then((res) => {
          if (!res) return;
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers())) {
            if (DELIVERY_HEADERS.has(k.toLowerCase())) headers[k.toLowerCase()] = v;
          }
          const record: Record<string, unknown> = {
            url: res.url(),
            status: res.status(),
            headers,
          };
          const bodyPromise = res.body().catch((err: unknown) => {
            record["bodyError"] = errorMessage(err);
            return null;
          });
          scripts.push({ record, bodyPromise });
        });
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          page.on("requestfinished", onFinished);
        }),
        () =>
          Effect.sync(() => {
            page.off("requestfinished", onFinished);
          }),
      );
      return yield* body.pipe(
        Effect.tapError(() =>
          Effect.promise(async () => {
            const out: Array<Record<string, unknown>> = [];
            for (const { record, bodyPromise } of scripts) {
              const bytes = await bodyPromise;
              if (bytes !== null) {
                record["sha256"] = crypto
                  .createHash("sha256")
                  .update(bytes)
                  .digest("hex");
                const gz = zlib.gzipSync(bytes, { level: 9 });
                const b64 = gz.toString("base64");
                const chunks: Array<string> = [];
                for (let i = 0; i < b64.length; i += 4096) {
                  chunks.push(b64.slice(i, i + 4096));
                }
                record["gzipBase64"] = chunks;
              }
              out.push(record);
            }
            process.stderr.write(
              `${JSON.stringify({ scriptResponses: out }, null, 2)}\n`,
            );
          }),
        ),
      );
    }),
  );

// ============================================================================
// BrowserEnd interactions (typing comments, opening news, reload verification)
// ============================================================================

const unfoldRow = (page: Playwright.Page): Effect.Effect<void, CliError.UserError> =>
  tryPw(async () => {
    const host = page.locator(".lf-floating-panel");
    if ((await host.getAttribute("data-lf-open")) !== null) {
      await page.locator(".lf-fp-close").click();
      await page.waitForFunction(
        '() => !document.querySelector(".lf-floating-panel")?.hasAttribute("data-lf-open")',
      );
    }
    if ((await host.getAttribute("data-lf-rest")) === "mark") {
      await page.locator("body").press(".");
      await page.waitForFunction(
        '() => document.querySelector(".lf-floating-panel")?.getAttribute("data-lf-rest") === "row"',
      );
    }
  }, "unfolding floating panel row");

const uncoveredWord = (
  page: Playwright.Page,
  passage: string,
): Effect.Effect<readonly [number, number] | null, CliError.UserError> =>
  tryPw(
    () =>
      page.locator(passage).evaluate((element) => {
        const range = element.ownerDocument.createRange();
        range.selectNodeContents(element);
        for (const line of range.getClientRects()) {
          const y = line.top + line.height / 2;
          for (let x = line.left + 4; x < line.right; x += 8) {
            const hit = element.ownerDocument.elementFromPoint(x, y);
            if (hit && element.contains(hit)) return [x, y] as const;
          }
        }
        return null;
      }),
    `finding uncovered word in ${passage}`,
  );

const selectPassage = Effect.fn("journey.selectPassage")(function* (
  page: Playwright.Page,
  passage: string,
) {
  yield* tryPw(
    () => page.locator(passage).scrollIntoViewIfNeeded(),
    `scroll ${passage}`,
  );
  const point = yield* requireValue(
    yield* uncoveredWord(page, passage),
    `no word of ${passage} is uncovered to select`,
  );
  yield* tryPw(
    () => page.mouse.click(point[0], point[1], { clickCount: 3 }),
    `selecting ${passage}`,
  );
});

const writeComment = Effect.fn("journey.writeComment")(function* (
  session: BrowserSession,
  text: string,
  passage?: string,
) {
  const { page } = session;
  let box: Playwright.Locator;
  if (passage === undefined) {
    yield* unfoldRow(page);
    box = page.locator(".lf-fp-field leaf-text");
    yield* tryPw(() => box.click(), "clicking page comment field");
  } else {
    yield* selectPassage(page, `#${passage}`);
    yield* tryPw(
      () => page.locator(".lf-response-control").click(),
      "clicking response control",
    );
    box = page.locator(".lf-anchored-comment-box-draft leaf-text");
  }
  yield* tryPw(() => box.focus(), "focusing comment box");
  yield* tryPw(() => page.keyboard.insertText(text), "typing comment text");
  return box;
});

const sentGesture = Effect.fn("journey.sentGesture")(function* (
  page: Playwright.Page,
  stateUrl: string,
  send: () => Effect.Effect<void, CliError.UserError>,
  headers?: Readonly<Record<string, string>>,
): Effect.fn.Return<
  readonly [Record<string, unknown>, Playwright.APIResponse],
  CliError.UserError
> {
  const settled = new Set<Playwright.Request>();
  const onSettle = (req: Playwright.Request) => {
    settled.add(req);
  };
  return yield* Effect.scoped(
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          page.on("requestfinished", onSettle);
          page.on("requestfailed", onSettle);
        }),
        () =>
          Effect.sync(() => {
            page.off("requestfinished", onSettle);
            page.off("requestfailed", onSettle);
          }),
      );
      const reqPromise = page.waitForRequest((req) => {
        if (req.method() !== "POST") return false;
        const urlPath = req.url().split("?")[0] ?? "";
        if (!urlPath.endsWith("/api/event")) return false;
        const body = req.postDataJSON() as Record<string, unknown> | null;
        return body !== null && typeof body === "object" && "attempt" in body;
      });
      yield* send();
      const request = yield* tryPw(() => reqPromise, "waiting for /api/event POST");
      const postBody = request.postDataJSON() as Readonly<Record<string, unknown>>;
      const attemptKey = postBody["attempt"];
      const deadline = monotonicS() + ADMISSION_LIMIT_S;
      while (true) {
        const read = yield* readState(page.context().request, stateUrl, headers);
        const body = (yield* tryPw(
          () => read.json(),
          "parsing state JSON",
        )) as Readonly<Record<string, unknown>>;
        const events = Array.isArray(body["events"])
          ? (body["events"] as ReadonlyArray<Record<string, unknown>>)
          : [];
        const event = events.find((e) => e["attempt"] === attemptKey);
        if (event !== undefined) return [event, read] as const;
        if (settled.has(request)) {
          const answer = yield* tryPw(
            () => request.response(),
            "reading POST response",
          );
          if (answer !== null && !answer.ok()) {
            const text = (yield* tryPw(() => answer.text(), "reading refusal"))
              .trim()
              .slice(0, 400);
            return yield* userError(
              `${stateUrl} refused the gesture: ${answer.status()} ${text}`,
            );
          }
        }
        if (monotonicS() >= deadline) {
          return yield* userError(
            `${stateUrl} did not admit the gesture within ${ADMISSION_LIMIT_S} s`,
          );
        }
        yield* Effect.sleep(Duration.millis(250));
      }
    }),
  );
});

const sendWritten = Effect.fn("journey.sendWritten")(function* (
  session: BrowserSession,
  box: Playwright.Locator,
  profile: AgentProfile,
  clockExpr: string | null,
) {
  const { page } = session;
  yield* tryPw(() => box.focus(), "focusing comment box");
  if (clockExpr !== null) {
    profile.started = monotonicS();
    profile.visibleReplyStartedMs = yield* tryPw(
      () => page.evaluate(clockExpr) as Promise<number>,
      `evaluating ${clockExpr}`,
    );
  }
  const [comment, read] = yield* sentGesture(
    page,
    session.stateUrl,
    () => tryPw(() => box.press("ControlOrMeta+Enter"), "sending comment"),
    session.headers,
  );
  profile.reference = read.headers()["leaf-session-reference"] ?? null;
  profile.acknowledge();
  const stateJson = (yield* tryPw(() => read.json(), "reading state")) as Record<
    string,
    unknown
  >;
  profile.observe(stateJson);
  profile.eventIds.push(String(comment["id"]));
  if (session.afterPost !== null) {
    yield* session.afterPost(comment);
  }
  return comment;
});

const sendComment = Effect.fn("journey.sendComment")(function* (
  session: BrowserSession,
  text: string,
  profile: AgentProfile,
  clockExpr: string | null,
) {
  const box = yield* writeComment(session, text);
  return yield* sendWritten(session, box, profile, clockExpr);
});

const openNews = (page: Playwright.Page, thread: string): Effect.Effect<void> =>
  Effect.promise(async () => {
    const news = await page.$(
      `:is(.lf-page-thread, [data-lf-thread-view])[data-lf-thread="${thread}"] .lf-thread-news`,
    );
    if (news !== null && (await news.isVisible().catch(() => false))) {
      await news.click().catch(() => undefined);
    }
  });

export interface ShownReplyReading {
  readonly at: number;
  readonly by: string;
  readonly message: number | null;
}

const shownReply = (
  page: Playwright.Page,
  answer: Readonly<Record<string, unknown>>,
): Effect.Effect<ShownReplyReading | null, CliError.UserError> =>
  tryPw(
    () =>
      page.evaluate(
        (arg) =>
          (
            globalThis as unknown as {
              __leafVerifier: {
                replyShownAt: (a: {
                  thread: string;
                  id: string;
                }) => ShownReplyReading | null;
              };
            }
          ).__leafVerifier.replyShownAt(arg),
        { thread: String(answer["parent"]), id: String(answer["id"]) },
      ),
    "reading replyShownAt",
  );

export const awaitReplyShown = Effect.fn("journey.awaitReplyShown")(function* (
  session: BrowserSession,
  answer: Readonly<Record<string, unknown>>,
  nowFn: () => number = monotonicS,
): Effect.fn.Return<ShownReplyReading, CliError.UserError> {
  const { page } = session;
  let deadline = nowFn() + VISIBLE_REPLY_PATIENCE / 1000;
  let shown: ShownReplyReading | null;
  while ((shown = yield* shownReply(page, answer)) === null) {
    if (nowFn() >= deadline) {
      const debug = yield* tryPw(
        () =>
          page.evaluate(() =>
            (
              globalThis as unknown as {
                __leafVerifier: { visibleReplyDebug: () => unknown };
              }
            ).__leafVerifier.visibleReplyDebug(),
          ),
        "reading visibleReplyDebug",
      );
      return yield* userError(
        `${session.url} reply ${String(answer["id"])} never showed, its news opened; ` +
          `the page reports ${JSON.stringify(debug)}`,
      );
    }
    yield* openNews(page, String(answer["parent"]));
    yield* session.pause(0.5);
  }
  if (shown.message === null) {
    deadline = nowFn() + VISIBLE_MESSAGE_PATIENCE;
    while (shown.message === null && nowFn() < deadline) {
      yield* session.pause(0.1);
      const next = yield* shownReply(page, answer);
      if (next !== null) shown = next;
    }
  }
  return shown;
});

export const makeBrowserEnd = (
  session: BrowserSession,
  pageDir: string | null,
  fs: FileSystem.FileSystem,
  pathService: Path.Path,
  nowFn: () => number = monotonicS,
): UserEnd => {
  const withFsPath = <A, E>(
    eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
  ) =>
    eff.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, pathService),
    );

  const state = readState(
    session.context.request,
    session.stateUrl,
    session.headers,
  ).pipe(
    Effect.flatMap((res) =>
      tryPw(() => res.json() as Promise<Record<string, unknown>>, "state JSON"),
    ),
  );

  const events = readState(
    session.context.request,
    new URL("api/events", session.url).href,
    session.headers,
  ).pipe(
    Effect.flatMap((res) =>
      tryPw(() => res.json() as Promise<ReadonlyArray<EventRecord>>, "events JSON"),
    ),
  );

  const source = (active: Readonly<Record<string, unknown>>) =>
    Effect.gen(function* () {
      const relUrl = String(active["url"] ?? "").replace(/^\/+/, "");
      const docUrl = new URL(relUrl, session.url).href;
      const res = yield* tryPw(
        () => session.context.request.get(docUrl),
        `GET ${docUrl}`,
      );
      return res.ok() ? yield* tryPw(() => res.text(), `reading ${docUrl}`) : null;
    });

  return {
    name: "browser",
    url: session.url,
    pause: session.pause,
    state,
    events,
    source,
    names: (active, marker) =>
      source(active).pipe(
        Effect.map((html) => html !== null && boardNamesRelease(html, marker)),
      ),
    ask: (marker, profile, ask) =>
      sendComment(
        session,
        releaseAsk(marker),
        profile,
        ask === 1 ? "window.__leafVerifier.startVisibleReplyClock()" : null,
      ),
    opening: startupReading(session.page).pipe(
      Effect.map((reading) => ({ page: startupProfile(reading) })),
    ),
    closing: (activated, _answer, marker) =>
      withScriptResponseCapture(
        session.page,
        Effect.gen(function* () {
          const { page, url, failures } = session;
          const reloaded = yield* tryPw(
            () => page.reload({ waitUntil: "load" }),
            `reloading ${url}`,
          );
          yield* checkFlag(
            reloaded !== null && reloaded.ok(),
            `${url} did not reload after its agent turn`,
          );
          yield* awaitPresentation(page, url, failures);
          const startup = yield* startupReading(page);
          const targetRev = Number(activated["revision"]);
          const followedAt = nowFn();
          yield* Effect.promise(() =>
            page
              .waitForFunction(
                (rev: number) =>
                  (
                    globalThis as unknown as {
                      __leafVerifier: { revisionAtLeast: (r: number) => boolean };
                    }
                  ).__leafVerifier.revisionAtLeast(rev),
                targetRev,
              )
              .catch(() => undefined),
          );
          const followedIn = (nowFn() - followedAt) * 1000;
          yield* checkFlag(
            failures.length === 0,
            `${url} reported browser errors: ${saidErrors(failures)}`,
          );
          const shown = yield* tryPw(
            () =>
              page.evaluate(() =>
                (
                  globalThis as unknown as {
                    __leafVerifier: { revision: () => string | null };
                  }
                ).__leafVerifier.revision(),
              ),
            "reading revision",
          );
          const status = yield* tryPw(
            () =>
              page.evaluate(() =>
                (
                  globalThis as unknown as {
                    __leafVerifier: { status: () => string | null };
                  }
                ).__leafVerifier.status(),
              ),
            "reading status",
          );
          yield* checkFlag(
            shown !== null && /^\d+$/.test(shown) && Number(shown) >= targetRev,
            `${url} stands on revision ${String(shown)} rather than following the activated ` +
              `${targetRev}, with its status reading ‘${String(status)}’`,
          );
          const finished = yield* tryPw(
            () =>
              page.evaluate(
                (rev: number) =>
                  (
                    globalThis as unknown as {
                      __leafVerifier: { revisionAtLeast: (r: number) => boolean };
                    }
                  ).__leafVerifier.revisionAtLeast(rev),
                targetRev,
              ),
            "checking revisionAtLeast",
          );
          yield* checkFlag(
            finished,
            `${url} reached revision ${String(shown)} but did not finish presenting it, ` +
              `with its status reading ‘${String(status)}’`,
          );
          const rendered = yield* tryPw(
            () =>
              page.evaluate<string>(
                '([...document.body.children].filter((el) => !el.matches(".lf-chrome, [data-lf-runtime]")).map((el) => el.innerText).join("\\n"))',
              ),
            "reading rendered page text",
          );
          yield* checkFlag(
            namesRelease(rendered, marker),
            `${url} rendered a page that never names ‘${marker}’, which the agent's ` +
              "activated revision did",
          );
          yield* Console.error(
            `  the reloaded page followed it ${followedIn.toFixed(0)} ms after presentation`,
          );
          return {
            changedPage: {
              ...startupProfile(startup),
              followedRevisionMs: followedIn,
            },
          };
        }),
      ),
    write: (name) =>
      Effect.gen(function* () {
        const entry = yield* requireValue(
          COMMENTS[name],
          `unknown step comment ${name}`,
        );
        const [section, text] = entry;
        const box = yield* writeComment(session, text, section);
        return () =>
          Effect.gen(function* () {
            const profile = new AgentProfile();
            profile.askCount = 1;
            const comment = yield* sendWritten(session, box, profile, "Date.now()");
            return [String(comment["id"]), profile] as const;
          });
      }),
    wait: (comment) => openNews(session.page, comment),
    timings: (records = noRecord) =>
      Effect.gen(function* () {
        if (pageDir !== null) {
          const until = instantUs(yield* localNowIso);
          return yield* withFsPath(inputRows(pageDir, until, records));
        }
        const servedEvents = yield* events;
        const st = yield* state;
        const nowIso = String(st["now"]);
        const until = instantUs(nowIso);
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const dir = yield* fs
              .makeTempDirectoryScoped({ prefix: "leaf-served-log-" })
              .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
            const body = servedEvents.map((e) => `${JSON.stringify(e)}\n`).join("");
            yield* fs
              .writeFileString(pathService.join(dir, "events.jsonl"), body)
              .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
            return yield* inputRows(dir, until, records);
          }),
        ).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, pathService),
        );
      }),
    reading: (profile, milestones, answer) =>
      Effect.gen(function* () {
        if (profile.visibleReplyBy === null) {
          profile.show(yield* awaitReplyShown(session, answer, nowFn));
        }
        return agentProfile(profile, milestones);
      }),
    close: Effect.promise(() => session.context.close().catch(() => undefined)),
  };
};

const localSession = Effect.fn("journey.localSession")(function* (
  browser: Playwright.Browser,
  url: string,
  pause: (seconds: number) => Effect.Effect<void, CliError.UserError>,
): Effect.fn.Return<BrowserSession, CliError.UserError, Scope.Scope> {
  const context = yield* scopedRenderContext(browser, {
    viewport: MACBOOK_VIEWPORT,
  }).pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
  yield* standForPerson(context);
  const page = yield* scopedRenderPage(context).pipe(
    Effect.mapError((e) => userError(errorMessage(e), e)),
  );
  const [failures] = yield* loadPresented(page, url);
  const stateUrl = new PageClient(url).stateUrl;
  const stateRes = yield* readState(context.request, stateUrl);
  const state = (yield* tryPw(
    () => stateRes.json() as Promise<Record<string, unknown>>,
    "parsing local state",
  )) as Record<string, unknown>;
  return {
    context,
    page,
    failures,
    url,
    stateUrl,
    state,
    headers: {},
    afterPost: null,
    pause,
  };
});

/**
 * Create the `User` at the page `terminal`'s session serves, record `setup`, and
 * persist `trace.jsonl` into `place.evidence` when the scope closes.
 */
export const withUserAt = Effect.fn("journey.withUserAt")(function* (
  browser: Playwright.Browser | null,
  place: Isolation,
  terminal: Terminal,
  started: number,
): Effect.fn.Return<User, CliError.UserError, JourneyServices | Scope.Scope> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  yield* recordRunContext(place.page, {
    purpose: "automated",
    run: place.evidence,
  });
  const server = yield* requireValue(
    yield* place.leaf.runningServer(place.page),
    "withUserAt: no running page server",
  );
  const end: UserEnd =
    browser === null
      ? makeHttpEnd(server.url, place.page, (s) => terminal.hear(s), fs, pathService)
      : makeBrowserEnd(
          yield* localSession(browser, server.url, (s) => terminal.hear(s)),
          place.page,
          fs,
          pathService,
        );

  const readForks = () =>
    readObservations(place.page, { types: ["fork_outcome"] }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, pathService),
      Effect.mapError((e) => userError(errorMessage(e), e)),
      Effect.map(
        (obs) =>
          obs.filter((r) => r.type === "fork_outcome") as ReadonlyArray<
            Readonly<Record<string, unknown>>
          >,
      ),
    );
  const readPageEv = () =>
    readPageEvents(place.page).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, pathService),
    );

  const version = yield* checkoutVersion();
  const user = new User(end, version, readPageEv, terminal, readForks);

  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      const records = yield* terminal
        .records()
        .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<unknown>));
      const lines = records.map((r) => `${JSON.stringify(r)}\n`).join("");
      yield* fs
        .writeFileString(path.join(place.evidence, "trace.jsonl"), lines)
        .pipe(Effect.ignore);
    }),
  );

  yield* terminal.passed(user, place.page, "setup", started);
  return user;
});

// ============================================================================
// Isolated harness homes (Claude Code, Codex, Pi)
// ============================================================================

const hostCodexHome = (): string =>
  Effect.runSync(Config.String("CODEX_HOME").pipe(Config.withDefault(""))) ||
  path.join(accountHomeDir(), ".codex");

const hostClaudeConfig = (): string =>
  Effect.runSync(Config.String("CLAUDE_CONFIG_DIR").pipe(Config.withDefault(""))) ||
  path.join(accountHomeDir(), ".claude");

const keychainHome = (homePath: string): string => {
  fsSync.mkdirSync(homePath, { recursive: true, mode: 0o700 });
  fsSync.chmodSync(homePath, 0o700);
  const keychains = path.join(accountHomeDir(), "Library", "Keychains");
  const target = path.join(homePath, "Library", "Keychains");
  if (fsSync.existsSync(keychains) && fsSync.statSync(keychains).isDirectory()) {
    fsSync.mkdirSync(path.dirname(target), { recursive: true });
    if (!fsSync.existsSync(target)) {
      fsSync.symlinkSync(keychains, target);
    }
  }
  return homePath;
};

export const claudeHome = (homePath: string): string => {
  keychainHome(homePath);
  const claudeDir = path.join(homePath, ".claude");
  fsSync.mkdirSync(claudeDir, { recursive: true });
  fsSync.writeFileSync(
    path.join(claudeDir, "settings.json"),
    '{"crossSessionInbound": "accept"}',
  );
  const credentials = path.join(hostClaudeConfig(), ".credentials.json");
  if (fsSync.existsSync(credentials) && fsSync.statSync(credentials).isFile()) {
    fsSync.copyFileSync(credentials, path.join(claudeDir, ".credentials.json"));
  }
  return homePath;
};

export const claudeEnvironment = (
  home: string,
  extra: Readonly<Record<string, string | undefined>> = {},
): Record<string, string> =>
  cleanEnv({
    HOME: home,
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CONFIG_DIR: undefined,
    ...extra,
  });

export const codexHome = (homePath: string, config = ""): string => {
  fsSync.mkdirSync(homePath, { recursive: true, mode: 0o700 });
  const authSrc = fsSync.realpathSync(path.join(hostCodexHome(), "auth.json"));
  fsSync.symlinkSync(authSrc, path.join(homePath, "auth.json"));
  fsSync.writeFileSync(path.join(homePath, "config.toml"), config);
  return homePath;
};

export const installCodexPlugin = Effect.fn("journey.installCodexPlugin")(function* (
  codexExe: string,
  payload: string,
  cwd: string,
  env: Readonly<Record<string, string>>,
  logPath?: string,
) {
  const appendLog = (text: string) => {
    if (logPath !== undefined && text.length > 0) {
      fsSync.appendFileSync(logPath, text);
    }
  };
  const runLogged = (argv: ReadonlyArray<string>) =>
    execCommand(argv[0]!, argv.slice(1), {
      cwd,
      env,
      extendEnv: false,
      check: false,
    }).pipe(
      Effect.flatMap((res) => {
        appendLog(res.stdout);
        appendLog(res.stderr);
        if (res.status !== 0) {
          return Effect.fail(
            userError(
              `${argv.join(" ")} exited ${res.status}:\n${res.stdout}${res.stderr}`,
            ),
          );
        }
        return Effect.succeed(res);
      }),
    );

  yield* runLogged([codexExe, "plugin", "marketplace", "add", payload, "--json"]);
  const added = yield* runLogged([codexExe, "plugin", "add", "leaf@leaf", "--json"]);
  const installedPath = (JSON.parse(added.stdout) as { readonly installedPath: string })
    .installedPath;
  yield* runLogged([path.join(installedPath, "bin", "leaf"), "--root"]);
  return installedPath;
});

export const piHome = Effect.fn("journey.piHome")(function* (homePath: string) {
  const authPath = path.join(hostCodexHome(), "auth.json");
  const tokens = (
    JSON.parse(fsSync.readFileSync(authPath, "utf8")) as {
      readonly tokens: {
        readonly access_token: string;
        readonly account_id: string;
      };
    }
  ).tokens;
  const payloadB64 = tokens.access_token.split(".")[1] ?? "";
  const claims = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
    readonly exp: number;
  };
  const nowS = (yield* Clock.currentTimeMillis) / 1000;
  if (claims.exp - nowS < 3600) {
    return yield* userError(
      "The Codex login expires within the hour; run `codex` once to refresh it.",
    );
  }
  fsSync.mkdirSync(homePath, { recursive: true, mode: 0o700 });
  const dst = path.join(homePath, "auth.json");
  fsSync.writeFileSync(
    dst,
    JSON.stringify({
      "openai-codex": {
        type: "oauth",
        access: tokens.access_token,
        refresh: "",
        expires: claims.exp * 1000,
        accountId: tokens.account_id,
      },
    }),
  );
  fsSync.chmodSync(dst, 0o600);
  return homePath;
});

// ============================================================================
// Website session, local adapter, and local Worker
// ============================================================================

const activationUrl = (
  pageUrlStr: string,
  state: Readonly<Record<string, unknown>>,
): string => {
  const active = state["active"] as Readonly<Record<string, unknown>>;
  const browser = state["browser"] as Readonly<Record<string, unknown>>;
  const basis = browser["basis"] as Readonly<Record<string, unknown>>;
  const params = new URLSearchParams({
    revision: String(active["revision"]),
    through_seq: String(basis["through_seq"]),
  });
  return new URL(`api/view?${params.toString()}`, pageUrlStr).href;
};

const servedInstead = (reached: string | undefined, release: string): string => {
  const served = reached ? `release ${reached.slice(0, 8)}` : "no release";
  return `served ${served}, not ${release.slice(0, 8)}`;
};

const openUserSession = Effect.fn("journey.openUserSession")(function* (
  browser: Playwright.Browser,
  url: string,
  stateUrl: string,
  release: string | null,
  directAgent: boolean,
): Effect.fn.Return<
  | {
      readonly ok: true;
      readonly context: Playwright.BrowserContext;
      readonly page: Playwright.Page;
      readonly failures: Array<unknown>;
      readonly url: string;
      readonly stateUrl: string;
      readonly state: Record<string, unknown>;
    }
  | { readonly ok: false; readonly reason: string },
  CliError.UserError
> {
  const context = yield* tryPw(async () => {
    const ctx = await browser.newContext();
    ctx.setDefaultTimeout(120_000);
    return ctx;
  }, "opening browser context");
  const closeContext = () =>
    Effect.promise(() => context.close().catch(() => undefined));

  yield* standForPerson(context);
  const page = yield* tryPw(() => context.newPage(), "opening page");
  const [failures] = yield* loadPresented(
    page,
    url,
    `${url} did not load for its agent`,
  );
  const passiveRes = yield* readState(context.request, stateUrl);
  const passive = (yield* tryPw(
    () => passiveRes.json() as Promise<Record<string, unknown>>,
    "parsing passive state",
  )) as Record<string, unknown>;
  if (directAgent) {
    const reached =
      typeof passive["release"] === "string" ? passive["release"] : undefined;
    if (release !== null && reached !== release) {
      yield* closeContext();
      return { ok: false as const, reason: servedInstead(reached, release) };
    }
    return {
      ok: true as const,
      context,
      page,
      failures,
      url,
      stateUrl,
      state: passive,
    };
  }
  const activation = activationUrl(url, passive);
  const activatedAttempt = yield* tryPw(
    () => context.request.get(activation),
    `GET ${activation}`,
  ).pipe(
    Effect.flatMap((res) => answered(res, activation)),
    Effect.result,
  );
  if (activatedAttempt._tag === "Failure") {
    const msg = errorMessage(activatedAttempt.failure);
    yield* closeContext();
    if (msg.includes("read ECONNRESET")) {
      return { ok: false as const, reason: "lost its activation connection" };
    }
    return { ok: false as const, reason: `failed: ${msg}` };
  }
  const activated = activatedAttempt.success;
  yield* checkFlag(
    activated.headers()["leaf-session"] === "active",
    `${activation} did not activate a private container for its agent`,
  );
  const headers = release !== null ? { "Leaf-Release": release } : undefined;
  const stateRes = yield* readState(context.request, stateUrl, headers);
  yield* checkFlag(
    stateRes.headers()["leaf-session"] === "active",
    `${stateUrl} did not reach a private container for its agent`,
  );
  const stateJson = (yield* tryPw(
    () => stateRes.json() as Promise<Record<string, unknown>>,
    "parsing active state",
  )) as Record<string, unknown>;
  const reached =
    typeof stateJson["release"] === "string" ? stateJson["release"] : undefined;
  if (release !== null && reached !== release) {
    yield* closeContext();
    return { ok: false as const, reason: servedInstead(reached, release) };
  }
  return {
    ok: true as const,
    context,
    page,
    failures,
    url,
    stateUrl,
    state: stateJson,
  };
});

const agentSession = Effect.fn("journey.agentSession")(function* (
  browser: Playwright.Browser,
  release: string | null,
  origin: string,
  directAgent: boolean,
) {
  const url = `${origin}/examples/triage-board/`;
  const stateUrl = new URL("api/state", url).href;
  const deadline = monotonicS() + 180;
  while (true) {
    const opened = yield* openUserSession(browser, url, stateUrl, release, directAgent);
    if (opened.ok) return opened;
    if (monotonicS() >= deadline) {
      return yield* userError(
        `${url} reached no container able to admit its agent's turn; ` +
          `the last allocation ${opened.reason}`,
      );
    }
    yield* Effect.sleep(Duration.seconds(10));
  }
});

const startDirectAgent = (
  context: Playwright.BrowserContext,
  url: string,
  comment: Readonly<Record<string, unknown>>,
): Effect.Effect<void, CliError.UserError> =>
  Effect.gen(function* () {
    const endpoint = new URL("_leaf/agent/", url).href;
    const startUrl = new URL("start", endpoint).href;
    const res = yield* tryPw(
      () => context.request.post(startUrl, { data: { event: comment["id"] } }),
      `POST ${startUrl}`,
    ).pipe(Effect.flatMap((r) => answered(r, startUrl)));
    const reading = (yield* tryPw(
      () => res.json() as Promise<Record<string, unknown>>,
      "parsing agent start",
    )) as Record<string, unknown>;
    yield* checkFlag(
      reading["status"] === "started" || reading["status"] === "settled",
      `${startUrl} returned ${JSON.stringify(reading)}`,
    );
  });

export const websiteSession = Effect.fn("journey.websiteSession")(function* (
  browser: Playwright.Browser,
  release: string | null,
  options: { readonly origin: string; readonly directAgent: boolean },
): Effect.fn.Return<readonly [BrowserSession, string], CliError.UserError> {
  const opened = yield* agentSession(
    browser,
    release,
    options.origin,
    options.directAgent,
  );
  const resolvedRelease =
    release ??
    (typeof opened.state["release"] === "string" ? opened.state["release"] : null);
  if (resolvedRelease === null) {
    return yield* userError(`${opened.stateUrl} returned no release`);
  }
  const session: BrowserSession = {
    context: opened.context,
    page: opened.page,
    failures: opened.failures,
    url: opened.url,
    stateUrl: opened.stateUrl,
    state: opened.state,
    headers: { "Leaf-Release": resolvedRelease },
    afterPost: options.directAgent
      ? (comment) => startDirectAgent(opened.context, opened.url, comment)
      : null,
    pause: (seconds) => Effect.sleep(Duration.millis(Math.round(seconds * 1000))),
  };
  return [session, resolvedRelease] as const;
});

const announcedOrigin = (logPath: string, eventName: string): string | null => {
  if (!fsSync.existsSync(logPath)) return null;
  const text = fsSync.readFileSync(logPath, "utf8");
  for (const line of text.split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      const rec = JSON.parse(line) as Record<string, unknown>;
      if (rec["event"] === eventName && typeof rec["port"] === "number") {
        return `http://127.0.0.1:${rec["port"]}`;
      }
    } catch {
      // Partial line.
    }
  }
  return null;
};

const httpAnswers = (url: string): Effect.Effect<boolean> =>
  Effect.promise(async () => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1000) });
      return res.ok;
    } catch {
      return false;
    }
  });

const spawnServed = Effect.fn("journey.spawnServed")(function* (
  argv: ReadonlyArray<string>,
  options: {
    readonly cwd: string;
    readonly env?: Readonly<Record<string, string | undefined>> | undefined;
    readonly logPath: string;
    readonly eventName: string;
    readonly probePath: string;
    readonly patienceS: number;
  },
): Effect.fn.Return<
  string,
  CliError.UserError,
  ChildProcessSpawner.ChildProcessSpawner | Scope.Scope
> {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fd = yield* Effect.acquireRelease(
    Effect.sync(() => fsSync.openSync(options.logPath, "w")),
    (opened) => Effect.sync(() => fsSync.closeSync(opened)),
  );
  const handle = yield* spawner
    .spawn(
      ChildProcess.make(argv[0]!, argv.slice(1), {
        cwd: options.cwd,
        env: options.env,
        extendEnv: options.env === undefined,
        stdin: "ignore",
        stdout: fd,
        stderr: fd,
      }),
    )
    .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));

  yield* Effect.addFinalizer((exit) =>
    Effect.gen(function* () {
      if (exit._tag === "Failure" && fsSync.existsSync(options.logPath)) {
        process.stderr.write(fsSync.readFileSync(options.logPath));
      }
      yield* handle.kill({ killSignal: "SIGTERM" }).pipe(Effect.ignore);
    }),
  );

  const deadline = monotonicS() + options.patienceS;
  while (true) {
    const origin = announcedOrigin(options.logPath, options.eventName);
    if (origin !== null && (yield* httpAnswers(`${origin}${options.probePath}`))) {
      return origin;
    }
    const running = yield* handle.isRunning.pipe(Effect.orElseSucceed(() => false));
    yield* checkFlag(running, `${argv[0]} exited before serving`);
    yield* checkFlag(monotonicS() < deadline, `${argv[0]} did not serve`);
    yield* Effect.sleep(Duration.millis(100));
  }
});

const installTree = (siteOut: string): string => `${siteOut}-install`;
const assetSite = (siteOut: string): string => `${siteOut}-assets`;
const siteLock = (siteOut: string): string => `${siteOut}.lock`;

const serveSiteArgv = (install: string): Array<string> => [
  "bun",
  "--no-install",
  "--no-env-file",
  "--config=/dev/null",
  `--tsconfig-override=${path.join(install, "server", "vendor", "tsconfig.json")}`,
  path.join(install, "worker", "server", "main.ts"),
  "serve",
];

/** Build the site and serve it locally via the website adapter (`website-adapter`). */
export const localAdapter = Effect.fn("journey.localAdapter")(
  function* (): Effect.fn.Return<
    readonly [string, string],
    CliError.UserError,
    JourneyServices | Scope.Scope
  > {
    const fs = yield* FileSystem.FileSystem;
    const out = yield* runDirectory(path.join(REPO_ROOT, ".tmp", "site-verify"));
    const logPath = path.join(out, "website-adapter.log");
    const root = yield* fs
      .makeTempDirectoryScoped({ prefix: "leaf-site-agent." })
      .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
    const site = path.join(root, "site");
    const config = fsSync.readFileSync(
      path.join(REPO_ROOT, "worker", "codex-config.toml"),
      "utf8",
    );
    const home = codexHome(path.join(root, "codex-home"), config);
    const built = yield* execCommand(
      path.join(REPO_ROOT, "dev", "leaf-dev"),
      ["site", "build", "--output", site],
      { cwd: REPO_ROOT, check: true },
    );
    fsSync.writeFileSync(logPath, built.stdout + built.stderr);
    const release = (
      JSON.parse(fsSync.readFileSync(path.join(site, SITE_MANIFEST), "utf8")) as {
        readonly release: string;
      }
    ).release;
    const childEnv = cleanEnv({
      CODEX_HOME: home,
      LEAF_SITE_ROOT: site,
      XDG_STATE_HOME: path.join(root, "state"),
    });
    const plugin = path.join(root, "leaf-plugin");
    fsSync.cpSync(installTree(site), plugin, {
      recursive: true,
      filter: (src) => {
        const base = path.basename(src);
        return base !== ".venv" && base !== "__pycache__";
      },
    });
    const codexExe = Bun.which("codex");
    if (!codexExe) {
      return yield* userError("Codex tasks require the Codex CLI; install it");
    }
    yield* installCodexPlugin(
      codexExe,
      plugin,
      REPO_ROOT,
      childEnv,
      path.join(out, "plugin-install.log"),
    );
    const origin = yield* spawnServed(
      [...serveSiteArgv(installTree(site)), "--port", "0"],
      {
        cwd: REPO_ROOT,
        env: childEnv,
        logPath,
        eventName: "container_http_ready",
        probePath: "/health",
        patienceS: 30,
      },
    );
    return [origin, release] as const;
  },
);

const containerFilter = (name: string): string => `name=^workerd-[0-9a-f]+-${name}-`;

/** Serve the built site through `wrangler dev` and its Docker page container (`website-worker`). */
export const localWorker = Effect.fn("journey.localWorker")(
  function* (): Effect.fn.Return<
    readonly [string, string],
    CliError.UserError,
    JourneyServices | Scope.Scope
  > {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const out = yield* runDirectory(path.join(REPO_ROOT, ".tmp", "site-verify"));
    const name = `lv-${Buffer.from(path.basename(out)).toString("hex")}`;
    const imageTag = `${name}:latest`;
    const logPath = path.join(out, "wrangler-dev.log");
    let builtImage: string | null = null;

    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        const listed = yield* execCommand("docker", [
          "ps",
          "--all",
          "--quiet",
          "--filter",
          containerFilter(name),
        ]).pipe(Effect.orElseSucceed(() => ({ status: 0, stdout: "", stderr: "" })));
        const started = listed.stdout.trim().split(/\s+/).filter(Boolean);
        if (started.length > 0) {
          yield* execCommand("docker", ["rm", "--force", ...started]).pipe(
            Effect.ignore,
          );
        }
        if (builtImage !== null) {
          yield* execCommand("docker", ["image", "rm", "--force", builtImage]).pipe(
            Effect.ignore,
          );
        }
      }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)),
    );

    const root = yield* fs
      .makeTempDirectoryScoped({ prefix: "leaf-worker-" })
      .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
    const contextDir = path.join(root, "context");
    yield* extractPayload(contextDir, [
      "worker/Dockerfile",
      "package.json",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "worker/codex-config.toml",
    ]);
    const lockCtx = yield* Layer.build(FileLock.layer).pipe(
      Effect.mapError((e) => userError(errorMessage(e), e)),
    );
    const fileLock = Context.get(lockCtx, FileLock);
    yield* fileLock
      .withLock(siteLock(SITE), () =>
        Effect.sync(() => {
          fsSync.cpSync(SITE, path.join(contextDir, ".tmp", "site"), {
            recursive: true,
          });
          fsSync.cpSync(
            installTree(SITE),
            path.join(contextDir, ".tmp", "site-install"),
            {
              recursive: true,
              filter: (src) => path.basename(src) !== ".venv",
            },
          );
          fsSync.cpSync(assetSite(SITE), path.join(root, "assets"), {
            recursive: true,
          });
        }),
      )
      .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));

    const release = (
      JSON.parse(
        fsSync.readFileSync(
          path.join(contextDir, ".tmp", "site", SITE_MANIFEST),
          "utf8",
        ),
      ) as { readonly release: string }
    ).release;

    const dockerBuild = yield* execCommand(
      "docker",
      [
        "build",
        "--platform",
        "linux/amd64",
        "--file",
        path.join(contextDir, "worker", "Dockerfile"),
        "--tag",
        imageTag,
        contextDir,
      ],
      { cwd: REPO_ROOT, check: true },
    );
    fsSync.writeFileSync(logPath, dockerBuild.stdout + dockerBuild.stderr);
    builtImage = imageTag;

    const config = parseToml(
      fsSync.readFileSync(path.join(REPO_ROOT, "worker", "wrangler.toml"), "utf8"),
    ) as Record<string, unknown>;
    delete config["env"];
    config["name"] = name;
    config["main"] = path.join(REPO_ROOT, "worker", "src", "index.ts");
    if (Predicate.isObject(config["assets"])) {
      (config["assets"] as Record<string, unknown>)["directory"] = path.join(
        root,
        "assets",
      );
    }
    if (Array.isArray(config["containers"])) {
      for (const container of config["containers"]) {
        if (Predicate.isObject(container) && Predicate.isObject(container["images"])) {
          for (const build of Object.values(
            container["images"] as Record<string, unknown>,
          )) {
            if (Predicate.isObject(build)) {
              (build as Record<string, unknown>)["dockerfile"] = path.join(
                contextDir,
                "worker",
                "Dockerfile",
              );
              (build as Record<string, unknown>)["build_context"] = contextDir;
            }
          }
        }
      }
    }
    const configPath = path.join(root, "wrangler.json");
    fsSync.writeFileSync(configPath, JSON.stringify(config));

    const origin = yield* spawnServed(
      ["node", WRANGLER_SERVER, REPO_ROOT, configPath, path.join(root, "state")],
      {
        cwd: path.join(REPO_ROOT, "worker"),
        logPath,
        eventName: "local_worker_ready",
        probePath: "/",
        patienceS: 180,
      },
    );
    return [origin, release] as const;
  },
);
