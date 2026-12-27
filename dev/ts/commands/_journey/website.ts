/**
 * Browser end (`BrowserEnd`), Playwright startup/presentation probes, website
 * targets (`website-adapter`, `website-worker`, and remote origins), and
 * isolated harness homes.
 *
 * Website targets run the single `release` step in Chromium against the triage
 * board and verify:
 * - startup presentation and resource/shift metrics with zero browser errors;
 * - posting the release ask via the comment box, observing reply visibility on
 *   screen (opening thread news when held back), and reading server-clock
 *   milestones;
 * - reloading the page after the agent's activation, following the new revision
 *   with zero browser errors, and rendering the release marker on screen (with
 *   `withScriptResponseCapture` retaining script bytes if reload fails).
 */
import * as crypto from "node:crypto";
import * as fsSync from "node:fs";
import * as os from "node:os";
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
  Option,
  Path,
  Predicate,
  type Scope,
  Stream,
} from "effect";
import type { CliError } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type * as Playwright from "playwright-core";
import { parse as parseToml } from "smol-toml";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { accountHomeDir } from "../../../../server/platform/fs-ops.ts";
import { errorMessage, localNowIso } from "../../../../server/platform/refusals.ts";
import type { EventRecord } from "../../../../server/records/events.ts";
import { collectPageErrors } from "../../../../server/render/console.ts";
import {
  formatConsoleFinding,
  type RenderFinding,
} from "../../../../server/render/findings.ts";
import {
  scopedRenderContext,
  scopedRenderPage,
  waitUntilReady,
} from "../../../../server/render/probes.ts";
import { SITE_MANIFEST } from "../../../../worker/server/manifest.ts";
import { unfoldRow } from "../../lib/browser.ts";
import { evidenceDirectory, userError } from "../../lib/cli.ts";
import { makePageClient } from "../../lib/page-client.ts";
import { runChecked, runProcess } from "../../lib/process.ts";
import { instantUs } from "../../lib/reply-phases.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  assetSite,
  installTree,
  scopedServer,
  serveSite,
  SITE,
  siteLock,
} from "../_site/common.ts";
import {
  AgentProfile,
  agentProfile,
  asRecord,
  boardNamesRelease,
  type BrowserSession,
  checkFlag,
  checkoutVersion,
  cleanEnv,
  clockS,
  COMMENTS,
  extractPayload,
  inputRows,
  type Isolation,
  type JourneyServices,
  type JsonRecord,
  makeHttpEnd,
  makeUser,
  namesRelease,
  noRecord,
  recordRunContext,
  releaseAsk,
  requireValue,
  type Terminal,
  toUserError,
  type User,
  type UserEnd,
  VISIBLE_MESSAGE_PATIENCE,
  VISIBLE_REPLY_PATIENCE,
} from "./shared.ts";

const STARTUP_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "startup.js");
const WEBSITE_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "in_page", "website.js");
const PERSON_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "person.js");
const WRANGLER_SERVER = path.join(REPO_ROOT, "dev", "leaf_dev", "wrangler_server.mjs");

const STATE_RESET_RETRIES = 5;
const ADMISSION_LIMIT_S = 120;
const MACBOOK_VIEWPORT = { width: 1440, height: 900 } as const;

// ============================================================================
// Playwright browser & startup helpers
// ============================================================================

export const tryPw = <A>(
  fn: () => Promise<A>,
  label = "Playwright error",
): Effect.Effect<A, CliError.UserError> =>
  Effect.tryPromise({
    try: fn,
    catch: (e) => userError(`${label}: ${errorMessage(e)}`, e),
  });

const standForPerson = (
  target: Playwright.Page | Playwright.BrowserContext,
): Effect.Effect<void, CliError.UserError> =>
  tryPw(() => target.addInitScript({ path: PERSON_SCRIPT }), "standForPerson");

const observeStartup = (
  page: Playwright.Page,
): Effect.Effect<Array<RenderFinding>, CliError.UserError> =>
  Effect.gen(function* () {
    yield* tryPw(() => page.addInitScript({ path: STARTUP_SCRIPT }), "startup script");
    yield* tryPw(() => page.addInitScript({ path: WEBSITE_SCRIPT }), "website script");
    const failures: Array<RenderFinding> = [];
    collectPageErrors(page, failures);
    return failures;
  });

export const saidErrors = (failures: ReadonlyArray<RenderFinding>): string =>
  failures.length > 0 ? failures.map(formatConsoleFinding).join("; ") : "none";

export const startupReading = (
  page: Playwright.Page,
): Effect.Effect<Record<string, unknown>, CliError.UserError> =>
  tryPw(
    () => page.evaluate<Record<string, unknown>>("window.__leafStartup.reading()"),
    "reading startup metrics",
  );

export const startupProfile = (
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
  failures: ReadonlyArray<RenderFinding>,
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

export const loadPresented = Effect.fn("journey.loadPresented")(function* (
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

export const answered = <R extends SimpleApiResponse>(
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

export const readState = (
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
    yield* tryPw(() => unfoldRow(page), "unfolding floating panel row");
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
      const deadline = (yield* clockS) + ADMISSION_LIMIT_S;
      while (true) {
        const read = yield* readState(page.context().request, stateUrl, headers);
        const body = (yield* tryPw(
          () => read.json(),
          "parsing state JSON",
        )) as JsonRecord;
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
        if ((yield* clockS) >= deadline) {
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
    profile.started = yield* clockS;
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
  const now = yield* clockS;
  profile.reference = read.headers()["leaf-session-reference"] ?? null;
  profile.acknowledge(now);
  const stateJson = asRecord(yield* tryPw(() => read.json(), "reading state"));
  profile.observe(stateJson, now);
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
    // Hold the notice by its DOM node rather than a locator: the runtime removes
    // the notice with the news it held, so a click on a detached node fails at
    // once, whereas a locator would wait for a match that never comes and block
    // the permission prompts the journey answers between looks.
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
  answer: JsonRecord,
): Effect.Effect<ShownReplyReading | null, CliError.UserError> =>
  tryPw(
    () =>
      page.evaluate<ShownReplyReading | null>(
        `window.__leafVerifier.replyShownAt(${JSON.stringify({ thread: String(answer["parent"]), id: String(answer["id"]) })})`,
      ),
    "reading replyShownAt",
  );

export const awaitReplyShown = Effect.fn("journey.awaitReplyShown")(function* (
  session: BrowserSession,
  answer: JsonRecord,
): Effect.fn.Return<ShownReplyReading, CliError.UserError, JourneyServices> {
  const { page } = session;
  let deadline = (yield* clockS) + VISIBLE_REPLY_PATIENCE / 1000;
  let shown: ShownReplyReading | null;
  while ((shown = yield* shownReply(page, answer)) === null) {
    if ((yield* clockS) >= deadline) {
      const debug = yield* tryPw(
        () => page.evaluate("window.__leafVerifier.visibleReplyDebug()"),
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
    deadline = (yield* clockS) + VISIBLE_MESSAGE_PATIENCE;
    while (shown.message === null && (yield* clockS) < deadline) {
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
): UserEnd => {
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

  const source = (active: JsonRecord) =>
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
    ask: (marker, profile) =>
      sendComment(
        session,
        releaseAsk(marker),
        profile,
        "window.__leafVerifier.startVisibleReplyClock()",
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
          const followedAt = yield* clockS;
          yield* Effect.promise(() =>
            page
              .waitForFunction(`window.__leafVerifier.revisionAtLeast(${targetRev})`)
              .catch(() => undefined),
          );
          const followedIn = ((yield* clockS) - followedAt) * 1000;
          yield* checkFlag(
            failures.length === 0,
            `${url} reported browser errors: ${saidErrors(failures)}`,
          );
          const shown = yield* tryPw(
            () => page.evaluate<string | null>("window.__leafVerifier.revision()"),
            "reading revision",
          );
          const status = yield* tryPw(
            () => page.evaluate<string | null>("window.__leafVerifier.status()"),
            "reading status",
          );
          yield* checkFlag(
            shown !== null && /^\d+$/.test(shown) && Number(shown) >= targetRev,
            `${url} stands on revision ${String(shown)} rather than following the activated ` +
              `${targetRev}, with its status reading ‘${String(status)}’`,
          );
          const finished = yield* tryPw(
            () =>
              page.evaluate<boolean>(
                `window.__leafVerifier.revisionAtLeast(${targetRev})`,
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
            const profile = new AgentProfile(yield* clockS);
            const comment = yield* sendWritten(session, box, profile, "Date.now()");
            return [String(comment["id"]), profile] as const;
          });
      }),
    wait: (comment) => openNews(session.page, comment),
    timings: (records = noRecord) =>
      Effect.gen(function* () {
        if (pageDir !== null) {
          const until = instantUs(yield* localNowIso);
          return yield* inputRows(pageDir, until, records);
        }
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const servedEvents = yield* events;
        const st = yield* state;
        const until = instantUs(String(st["now"]));
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const dir = yield* toUserError(
              fs.makeTempDirectoryScoped({ prefix: "leaf-served-log-" }),
            );
            const body = servedEvents.map((e) => `${JSON.stringify(e)}\n`).join("");
            yield* toUserError(
              fs.writeFileString(pathService.join(dir, "events.jsonl"), body),
            );
            return yield* inputRows(dir, until, records);
          }),
        );
      }),
    reading: (profile, milestones, answer) =>
      Effect.gen(function* () {
        if (profile.visibleReplyBy === null) {
          profile.show(yield* awaitReplyShown(session, answer));
        }
        return agentProfile(profile, milestones);
      }),
    close: Effect.promise(() => session.context.close().catch(() => undefined)),
  };
};

const localSession = Effect.fn("journey.localSession")(function* (
  browser: Playwright.Browser,
  url: string,
  pause: (seconds: number) => Effect.Effect<void, CliError.UserError, JourneyServices>,
): Effect.fn.Return<BrowserSession, CliError.UserError, Scope.Scope> {
  const context = yield* toUserError(
    scopedRenderContext(browser, { viewport: MACBOOK_VIEWPORT }),
  );
  yield* standForPerson(context);
  const page = yield* toUserError(scopedRenderPage(context));
  const [failures] = yield* loadPresented(page, url);
  const stateUrl = makePageClient(url).stateUrl;
  const stateRes = yield* readState(context.request, stateUrl);
  const state = asRecord(yield* tryPw(() => stateRes.json(), "parsing local state"));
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
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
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
      ? makeHttpEnd(server.url, place.page, (s) => terminal.hear(s))
      : makeBrowserEnd(
          yield* localSession(browser, server.url, (s) => terminal.hear(s)),
          place.page,
        );

  const version = yield* checkoutVersion();
  const user = makeUser(end, version, place.page, terminal);

  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      const records = yield* terminal.records.pipe(
        Effect.orElseSucceed(() => [] as ReadonlyArray<unknown>),
      );
      const lines = records.map((r) => `${JSON.stringify(r)}\n`).join("");
      yield* fs
        .writeFileString(path.join(place.evidence, "trace.jsonl"), lines)
        .pipe(Effect.ignore);
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, pathService),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    ),
  );

  yield* terminal.passed(user, place.page, "setup", started);
  return user;
});

// ============================================================================
// Isolated harness homes (Claude Code, Codex, Pi)
// ============================================================================

const hostCodexHome: Effect.Effect<string> = Config.String("CODEX_HOME").pipe(
  Config.withDefault(""),
  Effect.orElseSucceed(() => ""),
  Effect.map((v) => v || path.join(accountHomeDir(), ".codex")),
);

const hostClaudeConfig: Effect.Effect<string> = Config.String("CLAUDE_CONFIG_DIR").pipe(
  Config.withDefault(""),
  Effect.orElseSucceed(() => ""),
  Effect.map((v) => v || path.join(accountHomeDir(), ".claude")),
);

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

export const claudeHome = Effect.fn("journey.claudeHome")(function* (homePath: string) {
  keychainHome(homePath);
  const claudeDir = path.join(homePath, ".claude");
  fsSync.mkdirSync(claudeDir, { recursive: true });
  fsSync.writeFileSync(
    path.join(claudeDir, "settings.json"),
    '{"crossSessionInbound": "accept"}',
  );
  const credentials = path.join(yield* hostClaudeConfig, ".credentials.json");
  if (fsSync.existsSync(credentials) && fsSync.statSync(credentials).isFile()) {
    fsSync.copyFileSync(credentials, path.join(claudeDir, ".credentials.json"));
  }
  return homePath;
});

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

export const codexHome = Effect.fn("journey.codexHome")(function* (
  homePath: string,
  config = "",
) {
  fsSync.mkdirSync(homePath, { recursive: true, mode: 0o700 });
  const authPath = path.join(yield* hostCodexHome, "auth.json");
  if (fsSync.existsSync(authPath)) {
    fsSync.symlinkSync(fsSync.realpathSync(authPath), path.join(homePath, "auth.json"));
  }
  fsSync.writeFileSync(path.join(homePath, "config.toml"), config);
  return homePath;
});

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
    runProcess(argv[0]!, argv.slice(1), {
      cwd,
      env,
      extendEnv: false,
    }).pipe(
      Effect.flatMap((res) => {
        appendLog(res.stdout);
        appendLog(res.stderr);
        if (res.exitCode !== 0) {
          return Effect.fail(
            userError(
              `${argv.join(" ")} exited ${res.exitCode}:\n${res.stdout}${res.stderr}`,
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
  const authPath = path.join(yield* hostCodexHome, "auth.json");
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
  const nowS = yield* clockS;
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

export const activationUrl = (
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

export const openUserSession = Effect.fn("journey.openUserSession")(function* (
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
      readonly failures: Array<RenderFinding>;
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
  const getAttempt = yield* tryPw(
    () => context.request.get(activation),
    `GET ${activation}`,
  ).pipe(Effect.result);
  if (getAttempt._tag === "Failure") {
    yield* closeContext();
    if (errorMessage(getAttempt.failure).includes("read ECONNRESET")) {
      return { ok: false as const, reason: "lost its activation connection" };
    }
    return yield* getAttempt.failure;
  }
  const activatedAttempt = yield* answered(getAttempt.success, activation).pipe(
    Effect.result,
  );
  if (activatedAttempt._tag === "Failure") {
    yield* closeContext();
    if (getAttempt.success.status() >= 500) {
      return {
        ok: false as const,
        reason: `failed: ${errorMessage(activatedAttempt.failure)}`,
      };
    }
    return yield* activatedAttempt.failure;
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
  const deadline = (yield* clockS) + 180;
  while (true) {
    const opened = yield* openUserSession(browser, url, stateUrl, release, directAgent);
    if (opened.ok) return opened;
    if ((yield* clockS) >= deadline) {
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

const hostAddressesKey = (): string => {
  const ifaces = os.networkInterfaces();
  return Object.keys(ifaces)
    .sort()
    .map((name) => {
      const addrs = (ifaces[name] ?? [])
        .map((info) => `${info.family}:${info.address}`)
        .sort();
      return `${name}=${addrs.join(",")}`;
    })
    .join(";");
};

/**
 * Wait for Docker's host interface changes to stop for 2.5 s.
 *
 * Chrome and Docker share only this local host: starting a page container adds
 * a host interface, and Chromium answers an address change by failing in-flight
 * loads with `ERR_NETWORK_CHANGED`, loopback included.
 */
export const waitForHostNetwork = Effect.fn("journey.waitForHostNetwork")(
  function* (): Effect.fn.Return<void, CliError.UserError> {
    let previous = hostAddressesKey();
    let now = yield* Clock.currentTimeMillis;
    let quietSince = now;
    const deadline = now + 15_000;
    while (now - quietSince < 2_500) {
      yield* checkFlag(now < deadline, "host interface addresses did not settle");
      yield* Effect.sleep(Duration.millis(100));
      const current = hostAddressesKey();
      now = yield* Clock.currentTimeMillis;
      if (current !== previous) {
        previous = current;
        quietSince = now;
      }
    }
  },
);

const runDocker = (
  args: ReadonlyArray<string>,
  options?: { readonly input?: string; readonly timeoutSeconds?: number },
) => {
  const timeoutS = options?.timeoutSeconds ?? 30;
  return runChecked("docker", args, {
    ...(options?.input !== undefined ? { stdin: options.input } : {}),
  }).pipe(
    Effect.timeoutOption(Duration.seconds(timeoutS)),
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Effect.fail(
            userError(`docker ${args.join(" ")} timed out after ${timeoutS}s`),
          ),
        onSome: Effect.succeed,
      }),
    ),
  );
};

/** Build the site and serve it locally via the website adapter (`website-adapter`). */
export const localAdapter = Effect.fn("journey.localAdapter")(
  function* (): Effect.fn.Return<
    readonly [string, string],
    CliError.UserError,
    JourneyServices | Scope.Scope
  > {
    const fs = yield* FileSystem.FileSystem;
    const out = yield* evidenceDirectory(path.join(REPO_ROOT, ".tmp", "site-verify"));
    const logPath = path.join(out, "website-adapter.log");
    const root = yield* toUserError(
      fs.makeTempDirectoryScoped({ prefix: "leaf-site-agent." }),
    );
    const site = path.join(root, "site");
    const config = fsSync.readFileSync(
      path.join(REPO_ROOT, "worker", "codex-config.toml"),
      "utf8",
    );
    const home = yield* codexHome(path.join(root, "codex-home"), config);
    const built = yield* runProcess(
      path.join(REPO_ROOT, "dev", "leaf-dev"),
      ["site", "build", "--output", site],
      { cwd: REPO_ROOT },
    );
    fsSync.writeFileSync(logPath, built.stdout + built.stderr);
    if (built.exitCode !== 0) {
      return yield* userError(
        `site build exited ${built.exitCode}:\n${built.stdout}${built.stderr}`,
      );
    }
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
    fsSync.cpSync(installTree(site), plugin, { recursive: true });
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
    const origin = yield* scopedServer({
      command: [...serveSite(installTree(site)), "--port", "0"],
      cwd: REPO_ROOT,
      env: childEnv,
      logPath,
      appendLog: true,
      event: "container_http_ready",
      healthPath: "/health",
      patienceSeconds: 30,
    });
    return [origin, release] as const;
  },
);

const containerFilter = (name: string): string => `name=^workerd-[0-9a-f]+-${name}-`;

const makeLocalWorkerHandle = (
  origin: string,
  release: string,
  name: string,
  evidence: string,
) => {
  const containers = (options?: { readonly includeStopped?: boolean }) =>
    Effect.gen(function* () {
      const listed = yield* runDocker([
        "ps",
        ...(options?.includeStopped ? ["--all"] : []),
        "--filter",
        containerFilter(name),
        "--format",
        "{{json .}}",
      ]);
      const ids = new Set<string>();
      for (const line of listed.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const record = JSON.parse(trimmed) as {
          readonly ID: string;
          readonly Image: string;
        };
        if (!record.Image.includes("cloudflare/proxy-everything")) {
          ids.add(record.ID);
        }
      }
      return ids;
    });

  const bun = <T = unknown>(container: string, source: string) =>
    Effect.gen(function* () {
      yield* checkFlag(
        (yield* containers()).has(container),
        "the page container is not owned by this verifier",
      );
      const result = yield* runDocker(
        ["exec", "--interactive", container, "bun", "-"],
        { input: source, timeoutSeconds: 120 },
      );
      const lines = result.trimEnd().split("\n");
      return JSON.parse(lines.at(-1) ?? "") as T;
    });

  const stop = (container: string) =>
    Effect.gen(function* () {
      yield* checkFlag(
        (yield* containers()).has(container),
        "refusing to stop another run's container",
      );
      const stopping = Math.floor((yield* Clock.currentTimeMillis) / 1000);
      yield* runDocker(["stop", "--time", "60", container], {
        timeoutSeconds: 120,
      });
      const dieEvent = yield* Effect.scoped(
        Effect.gen(function* () {
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const child = yield* spawner
            .spawn(
              ChildProcess.make(
                "docker",
                [
                  "events",
                  "--since",
                  String(stopping),
                  "--filter",
                  `container=${container}`,
                  "--filter",
                  "event=die",
                  "--format",
                  "{{.Action}}",
                ],
                { stdin: "ignore", stdout: "pipe", stderr: "ignore" },
              ),
            )
            .pipe(Effect.mapError((e) => userError(errorMessage(e), e)));
          return yield* child.stdout.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.filter((line) => line.trim().length > 0),
            Stream.runHead,
            Effect.mapError((e) => userError(errorMessage(e), e)),
            Effect.timeoutOption(Duration.seconds(30)),
          );
        }),
      );
      yield* checkFlag(
        Option.isSome(dieEvent) && Option.isSome(dieEvent.value),
        "the page container did not report its exit",
      );
      yield* checkFlag(
        !(yield* containers()).has(container),
        "the page container started again after it stopped",
      );
      const code = (yield* runDocker([
        "inspect",
        "--format",
        "{{.State.ExitCode}}",
        container,
      ])).trim();
      yield* checkFlag(
        code !== "137",
        "the page container was killed before its server finished stopping",
      );
      yield* waitForHostNetwork();
    });

  const empty = (container: string, paths: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      yield* checkFlag(
        !(yield* containers()).has(container),
        "refusing to change a running page container's files",
      );
      const fs = yield* FileSystem.FileSystem;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const emptyFile = yield* toUserError(
            fs.makeTempFileScoped({ prefix: "leaf-empty-" }),
          );
          for (const target of paths) {
            yield* runDocker(["cp", emptyFile, `${container}:${target}`]);
          }
        }),
      );
    });

  return { origin, release, evidence, containers, bun, stop, empty };
};

export type LocalWorkerHandle = ReturnType<typeof makeLocalWorkerHandle>;

/** Serve the built site through `wrangler dev` and its Docker page container (`website-worker`). */
export const localWorker = Effect.fn("journey.localWorker")(
  function* (): Effect.fn.Return<
    LocalWorkerHandle,
    CliError.UserError,
    JourneyServices | Scope.Scope
  > {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const out = yield* evidenceDirectory(path.join(REPO_ROOT, ".tmp", "site-verify"));
    const name = `lv-${Buffer.from(path.basename(out)).toString("hex")}`;
    const imageTag = `${name}:latest`;
    const logPath = path.join(out, "wrangler-dev.log");
    let builtImage: string | null = null;

    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        const listed = yield* runProcess("docker", [
          "ps",
          "--all",
          "--quiet",
          "--filter",
          containerFilter(name),
        ]).pipe(Effect.orElseSucceed(() => ({ exitCode: 0, stdout: "", stderr: "" })));
        const started = listed.stdout.trim().split(/\s+/).filter(Boolean);
        if (started.length > 0) {
          yield* runProcess("docker", ["rm", "--force", ...started]).pipe(
            Effect.ignore,
          );
        }
        if (builtImage !== null) {
          yield* runProcess("docker", ["image", "rm", "--force", builtImage]).pipe(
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
            { recursive: true },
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

    const dockerBuild = yield* runProcess(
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
      { cwd: REPO_ROOT },
    );
    fsSync.writeFileSync(logPath, dockerBuild.stdout + dockerBuild.stderr);
    if (dockerBuild.exitCode !== 0) {
      return yield* userError(
        `docker build exited ${dockerBuild.exitCode}:\n${dockerBuild.stdout}${dockerBuild.stderr}`,
      );
    }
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

    const origin = yield* scopedServer({
      command: [
        "node",
        WRANGLER_SERVER,
        REPO_ROOT,
        configPath,
        path.join(root, "state"),
      ],
      cwd: path.join(REPO_ROOT, "worker"),
      logPath,
      appendLog: true,
      event: "local_worker_ready",
      healthPath: "/",
      patienceSeconds: 180,
    });

    const worker = makeLocalWorkerHandle(origin, release, name, out);

    // Registered after `scopedServer`, so LIFO runs this first on failure,
    // appending container logs to `logPath` before `scopedServer` dumps it.
    yield* Effect.addFinalizer((exit) =>
      exit._tag !== "Failure"
        ? Effect.void
        : Effect.gen(function* () {
            const ids = yield* worker
              .containers({ includeStopped: true })
              .pipe(Effect.result);
            if (ids._tag === "Failure") {
              fsSync.appendFileSync(
                logPath,
                `Cannot collect container logs: ${errorMessage(ids.failure)}\n`,
              );
              return;
            }
            for (const container of ids.success) {
              fsSync.appendFileSync(logPath, `Container ${container} log:\n`);
              const logs = yield* runProcess("docker", ["logs", container]).pipe(
                Effect.timeoutOption(Duration.seconds(10)),
                Effect.orElseSucceed(() => Option.none()),
              );
              if (Option.isSome(logs)) {
                fsSync.appendFileSync(logPath, logs.value.stdout + logs.value.stderr);
              }
            }
          }).pipe(
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          ),
    );

    return worker;
  },
);
