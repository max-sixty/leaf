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
  Duration,
  Effect,
  FileSystem,
  Option,
  type Scope,
} from "effect";
import type { CliError } from "effect/cli";
import type * as Playwright from "playwright-core";
import { parse as parseToml } from "smol-toml";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { accountHomeDir } from "../../../../server/platform/fs-ops.ts";
import { errorMessage } from "../../../../server/platform/refusals.ts";
import {
  type EventRecord,
  parseJsonlObjects,
} from "../../../../server/records/events.ts";
import { collectPageErrors } from "../../../../server/render/console.ts";
import {
  formatConsoleFinding,
  type RenderFinding,
} from "../../../../server/render/findings.ts";
import {
  scopedRenderContext,
  scopedRenderPage,
} from "../../../../server/render/probes.ts";
import { SERVED_TIMEOUT_MS } from "../../../../server/render/readiness.ts";
import { copyWorkingTree } from "../../lib/arms.ts";
import { unfoldRow, waitUntilReady, WINDOWS } from "../../lib/browser.ts";
import { asUserError, evidenceDirectory, tryAsync, userError } from "../../lib/cli.ts";
import { recordRunContext } from "../../lib/fixtures.ts";
import { makePageClient, type PageStateSnapshot } from "../../lib/page-client.ts";
import { runChecked, runProcess } from "../../lib/process.ts";
import { instantUs } from "../../lib/reply-phases.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  assetSite,
  builtRelease,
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
  type BrowserSession,
  checkFlag,
  checkoutVersion,
  cleanEnv,
  clockS,
  COMMENTS,
  holdsWithin,
  inputRows,
  type Isolation,
  type JourneyServices,
  type JsonRecord,
  localRows,
  makeHttpEnd,
  makeUser,
  namesRelease,
  readPageEvents,
  releaseAsk,
  requireValue,
  type Terminal,
  type UserEnd,
  VISIBLE_MESSAGE_PATIENCE,
  VISIBLE_REPLY_PATIENCE,
} from "./shared.ts";

const STARTUP_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "startup.js");
const WEBSITE_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "in_page", "website.js");
const PERSON_SCRIPT = path.join(REPO_ROOT, "dev", "leaf_dev", "person.js");
export const WRANGLER_SERVER = path.join(
  REPO_ROOT,
  "dev",
  "leaf_dev",
  "wrangler_server.mjs",
);

const STATE_RESET_RETRIES = 5;
const ADMISSION_LIMIT_S = 120;

// ============================================================================
// Playwright browser & startup helpers
// ============================================================================

async function attachStartupObservers(
  page: Playwright.Page,
): Promise<Array<RenderFinding>> {
  await page.addInitScript({ path: STARTUP_SCRIPT });
  await page.addInitScript({ path: WEBSITE_SCRIPT });
  const failures: Array<RenderFinding> = [];
  collectPageErrors(page, failures);
  return failures;
}

export const saidErrors = (failures: ReadonlyArray<RenderFinding>): string =>
  failures.length > 0 ? failures.map(formatConsoleFinding).join("; ") : "none";

export const startupReading = (
  page: Playwright.Page,
): Promise<Record<string, unknown>> =>
  page.evaluate<Record<string, unknown>>("window.__leafStartup.reading()");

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

async function awaitPresentation(
  page: Playwright.Page,
  url: string,
  failures: ReadonlyArray<RenderFinding>,
): Promise<void> {
  try {
    await waitUntilReady(page, null, { through: "presented" });
  } catch (error) {
    throw userError(
      `${url} never presented: ${errorMessage(error)}; browser errors: ${saidErrors(failures)}`,
      error,
    );
  }
}

export async function loadPresented(
  page: Playwright.Page,
  url: string,
  unloaded?: string,
): Promise<readonly [Array<RenderFinding>, Playwright.Response]> {
  const failures = await attachStartupObservers(page);
  const response = await page.goto(url, { waitUntil: "load" });
  if (response === null || !response.ok()) {
    throw userError(unloaded ?? `${url} did not load`);
  }
  await awaitPresentation(page, url, failures);
  return [failures, response];
}

interface SimpleApiResponse {
  ok(): boolean;
  status(): number;
  headers(): Record<string, string>;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

export async function answered<R extends SimpleApiResponse>(
  response: R,
  url: string,
): Promise<R> {
  if (!response.ok()) {
    const body = (await response.text()).trim().slice(0, 400);
    throw userError(`${url} returned ${response.status()}: ${body}`);
  }
  return response;
}

export async function readState(
  request: Playwright.APIRequestContext,
  url: string,
  headers?: Readonly<Record<string, string>>,
): Promise<Playwright.APIResponse> {
  const res = await request.get(url, {
    ...(headers ? { headers: { ...headers } } : {}),
    maxRetries: STATE_RESET_RETRIES,
  });
  return answered(res, url);
}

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

/** One script response as the page received it, its bytes gzipped into lines a CI log
 *  holds whole. */
async function scriptResponse(
  request: Playwright.Request,
): Promise<JsonRecord | undefined> {
  const response = await request.response();
  if (response === null) return undefined;
  const body = await response.body().then(
    (bytes) => ({
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
      gzipBase64: zlib
        .gzipSync(bytes, { level: 9 })
        .toString("base64")
        .match(/.{1,4096}/g),
    }),
    (error: unknown) => ({ bodyError: errorMessage(error) }),
  );
  const headers = Object.entries(response.headers()).filter(([name]) =>
    DELIVERY_HEADERS.has(name),
  );
  return {
    url: response.url(),
    status: response.status(),
    headers: Object.fromEntries(headers),
    ...body,
  };
}

/** Write the scripts `page` loads during `body` to stderr if `body` fails. */
const withScriptResponseCapture = <A, E, R>(
  page: Playwright.Page,
  body: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.suspend(() => {
    const scripts: Array<Promise<JsonRecord | undefined>> = [];
    const onFinished = (request: Playwright.Request): void => {
      if (request.resourceType() === "script") scripts.push(scriptResponse(request));
    };
    page.on("requestfinished", onFinished);
    return body.pipe(
      Effect.tapError(() =>
        Effect.promise(async () => {
          const scriptResponses = (await Promise.all(scripts)).filter(
            (item): item is JsonRecord => item !== undefined,
          );
          process.stderr.write(`${JSON.stringify({ scriptResponses }, null, 2)}\n`);
        }),
      ),
      Effect.ensuring(Effect.sync(() => page.off("requestfinished", onFinished))),
    );
  });

// ============================================================================
// BrowserEnd interactions (typing comments, opening news, reload verification)
// ============================================================================

async function findUncoveredWord(
  page: Playwright.Page,
  passage: string,
): Promise<readonly [number, number] | null> {
  return page.locator(passage).evaluate((element) => {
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
  });
}

async function draftComment(
  page: Playwright.Page,
  text: string,
  passage?: string,
): Promise<Playwright.Locator> {
  let box: Playwright.Locator;
  if (passage === undefined) {
    await unfoldRow(page);
    box = page.locator(".lf-fp-field leaf-text");
    await box.click();
  } else {
    const selector = `#${passage}`;
    await page.locator(selector).scrollIntoViewIfNeeded();
    const point = await findUncoveredWord(page, selector);
    if (point === null) {
      throw userError(`no word of ${selector} is uncovered to select`);
    }
    await page.mouse.click(point[0], point[1], { clickCount: 3 });
    await page.locator(".lf-response-control").click();
    box = page.locator(".lf-anchored-comment-box-draft leaf-text");
  }
  await box.focus();
  await page.keyboard.insertText(text);
  return box;
}

/** Send the comment written in `box`, and hold the profile to its admission. */
const sendWritten = Effect.fn("journey.sendWritten")(function* (
  session: BrowserSession,
  box: Playwright.Locator,
  profile: AgentProfile,
  clockExpr: string,
) {
  const { page, stateUrl, headers } = session;
  profile.started = yield* clockS;
  let refusal: Playwright.Response | null = null;
  const attempt = yield* tryAsync(async () => {
    await box.focus();
    profile.visibleReplyStartedMs = await page.evaluate<number>(clockExpr);
    const [request] = await Promise.all([
      page.waitForRequest(
        (req) =>
          req.method() === "POST" &&
          new URL(req.url()).pathname.endsWith("/api/event") &&
          asRecord(req.postDataJSON())["attempt"] !== undefined,
      ),
      box.press("ControlOrMeta+Enter"),
    ]);
    // The page may cancel its POST once the state shows the event.
    void request.response().then(
      (response) => {
        if (response?.ok() === false) refusal = response;
      },
      () => undefined,
    );
    return asRecord(request.postDataJSON())["attempt"];
  });
  const lookForComment = tryAsync(async () => {
    const read = await readState(page.context().request, stateUrl, headers);
    const state = (await read.json()) as PageStateSnapshot;
    const comment = state.events.find((event) => event.attempt === attempt);
    if (comment !== undefined) return { comment, state, headers: read.headers() };
    if (refusal !== null) await answered(refusal, stateUrl);
    return undefined;
  });
  let admitted: Effect.Success<typeof lookForComment>;
  yield* holdsWithin(
    lookForComment.pipe(Effect.map((found) => (admitted = found) !== undefined)),
    ADMISSION_LIMIT_S,
    Effect.sleep("250 millis"),
  );
  const found = yield* requireValue(
    admitted,
    `${stateUrl} did not admit the gesture within ${ADMISSION_LIMIT_S} s`,
  );
  const now = yield* clockS;
  profile.reference = found.headers["leaf-session-reference"] ?? null;
  profile.acknowledged.push(now - profile.started);
  profile.observe(found.state, now);
  profile.eventId = found.comment.id;
  if (session.afterPost !== null) yield* session.afterPost(profile.eventId);
  return profile.eventId;
});

async function openNews(page: Playwright.Page, thread: string): Promise<void> {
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
}

interface ShownReply {
  readonly at: number;
  readonly by: string;
  readonly message: number | null;
}

export const awaitReplyShown = Effect.fn("journey.awaitReplyShown")(function* (
  session: BrowserSession,
  answer: { readonly parent: string; readonly id: string },
) {
  const { page, pause } = session;
  const asked = JSON.stringify({ thread: answer.parent, id: answer.id });
  let shown: ShownReply | null = null;
  const look = tryAsync(async () => {
    shown =
      (await page.evaluate<ShownReply | null>(
        `window.__leafVerifier.replyShownAt(${asked})`,
      )) ?? shown;
    return shown;
  });
  const came = yield* holdsWithin(
    look.pipe(Effect.map((reading) => reading !== null)),
    VISIBLE_REPLY_PATIENCE,
    tryAsync(() => openNews(page, answer.parent)).pipe(Effect.andThen(pause(0.5))),
  );
  if (!came) {
    const debug = yield* tryAsync(() =>
      page.evaluate("window.__leafVerifier.visibleReplyDebug()"),
    );
    return yield* userError(
      `${session.url} reply ${answer.id} never showed, its news opened; ` +
        `the page reports ${JSON.stringify(debug)}`,
    );
  }
  yield* holdsWithin(
    look.pipe(Effect.map((reading) => reading!.message !== null)),
    VISIBLE_MESSAGE_PATIENCE,
    pause(0.1),
  );
  return shown!;
});

/** Reload `session`'s page after the agent's turn, and hold it to `revision`. */
const followRevision = Effect.fn("journey.followRevision")(function* (
  { page, url, failures }: BrowserSession,
  revision: number,
  marker: string,
) {
  const startup = yield* tryAsync(async () => {
    const reloaded = await page.reload({ waitUntil: "load" });
    if (reloaded === null || !reloaded.ok()) {
      throw userError(`${url} did not reload after its agent turn`);
    }
    await awaitPresentation(page, url, failures);
    return startupReading(page);
  });
  const presentedAt = yield* clockS;
  const atRevision = `window.__leafVerifier.revisionAtLeast(${revision})`;
  yield* tryAsync(() => page.waitForFunction(atRevision)).pipe(Effect.ignore);
  const followedRevisionMs = ((yield* clockS) - presentedAt) * 1000;
  yield* checkFlag(
    failures.length === 0,
    `${url} reported browser errors: ${saidErrors(failures)}`,
  );
  const { shown, status, finished, rendered } = yield* tryAsync(async () => ({
    shown: await page.evaluate<string | null>("window.__leafVerifier.revision()"),
    status: await page.evaluate<string | null>("window.__leafVerifier.status()"),
    finished: await page.evaluate<boolean>(atRevision),
    rendered: await page.evaluate<string>(
      '([...document.body.children].filter((el) => !el.matches(".lf-chrome, [data-lf-runtime]")).map((el) => el.innerText).join("\\n"))',
    ),
  }));
  yield* checkFlag(
    shown !== null && /^\d+$/.test(shown) && Number(shown) >= revision,
    `${url} stands on revision ${String(shown)} rather than following the activated ` +
      `${revision}, with its status reading ‘${String(status)}’`,
  );
  yield* checkFlag(
    finished,
    `${url} reached revision ${String(shown)} but did not finish presenting it, ` +
      `with its status reading ‘${String(status)}’`,
  );
  yield* checkFlag(
    namesRelease(rendered, marker),
    `${url} rendered a page that never names ‘${marker}’, which the agent's ` +
      "activated revision did",
  );
  yield* Console.error(
    `  the reloaded page followed it ${followedRevisionMs.toFixed(0)} ms after presentation`,
  );
  return { changedPage: { ...startupProfile(startup), followedRevisionMs } };
});

/** The user in a browser, at a page served from `pageDir` on this machine or, where that
 *  is `null`, by a website. */
export const makeBrowserEnd = (
  session: BrowserSession,
  pageDir: string | null,
): UserEnd => {
  const { page, url } = session;
  const { request } = session.context;
  const read = <A>(from: string) =>
    tryAsync(
      async () => (await (await readState(request, from, session.headers)).json()) as A,
    );
  const state = read<PageStateSnapshot>(session.stateUrl);
  const events =
    pageDir !== null
      ? readPageEvents(pageDir)
      : read<ReadonlyArray<EventRecord>>(new URL("api/events", url).href);

  return {
    name: "browser",
    url,
    pause: session.pause,
    state,
    events,
    source: (active) =>
      tryAsync(async () => {
        const res = await request.get(
          new URL(active.url.replace(/^\/+/, ""), url).href,
        );
        return res.ok() ? res.text() : null;
      }),
    ask: Effect.fnUntraced(function* (marker, profile) {
      const box = yield* tryAsync(() => draftComment(page, releaseAsk(marker)));
      const clock = "window.__leafVerifier.startVisibleReplyClock()";
      return yield* sendWritten(session, box, profile, clock);
    }),
    opening: tryAsync(() => startupReading(page)).pipe(
      Effect.map((reading) => ({ page: startupProfile(reading) })),
    ),
    closing: (revision, marker) =>
      withScriptResponseCapture(page, followRevision(session, revision, marker)),
    write: Effect.fnUntraced(function* (name) {
      const [section, text] = COMMENTS[name]!;
      const box = yield* tryAsync(() => draftComment(page, text, section));
      return Effect.gen(function* () {
        const profile = new AgentProfile();
        yield* sendWritten(session, box, profile, "Date.now()");
        return profile;
      });
    }),
    wait: (comment) => tryAsync(() => openNews(page, comment)),
    timings: (records) =>
      pageDir !== null
        ? localRows(pageDir, records)
        : Effect.scoped(
            Effect.gen(function* () {
              const dir = yield* tempDirectory("leaf-served-log-");
              const log = yield* events;
              const { now } = yield* state;
              fsSync.writeFileSync(
                path.join(dir, "events.jsonl"),
                log.map((event) => `${JSON.stringify(event)}\n`).join(""),
              );
              return yield* inputRows(dir, instantUs(now), records);
            }),
          ),
    reading: Effect.fnUntraced(function* (profile, milestones, answer) {
      if (profile.visibleReplyBy === null) {
        const { id, parent } = answer;
        profile.show(yield* awaitReplyShown(session, { id, parent: parent! }));
      }
      const ms = (s: number | null) => (s === null ? null : s * 1000);
      return {
        ...agentProfile(profile, milestones),
        sinceSendMs: {
          acknowledged: profile.acknowledged.map((at) => at * 1000),
          responseVisible: ms(profile.visibleReplyS),
          responseMessageVisible: ms(profile.visibleMessageS),
        },
        responseShownBy: profile.visibleReplyBy,
      };
    }),
    close: Effect.promise(() => session.context.close().catch(() => undefined)),
  };
};

const localSession = Effect.fn("journey.localSession")(function* (
  browser: Playwright.Browser,
  url: string,
  pause: UserEnd["pause"],
): Effect.fn.Return<BrowserSession, CliError.UserError, Scope.Scope> {
  const [width, height] = WINDOWS.macbook.size;
  const { context, page } = yield* Effect.gen(function* () {
    const context = yield* scopedRenderContext(browser, {
      viewport: { width, height },
    });
    return { context, page: yield* scopedRenderPage(context) };
  }).pipe(Effect.mapError(asUserError));
  const failures = yield* tryAsync(async () => {
    await context.addInitScript({ path: PERSON_SCRIPT });
    return (await loadPresented(page, url))[0];
  });
  const { stateUrl } = makePageClient(url);
  return {
    context,
    page,
    failures,
    url,
    stateUrl,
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
) {
  const started = yield* clockS;
  yield* terminal.setup;
  yield* recordRunContext(place.page, {
    purpose: "automated",
    run: place.evidence,
  }).pipe(Effect.provide(FileLock.layer));
  const { url } = yield* requireValue(
    yield* place.leaf.server,
    "withUserAt: no running page server",
  );
  const end =
    browser === null
      ? makeHttpEnd(url, place.page, terminal.hear)
      : makeBrowserEnd(yield* localSession(browser, url, terminal.hear), place.page);
  const user = makeUser(end, yield* checkoutVersion(), started, {
    pageDir: place.page,
    terminal,
  });
  yield* Effect.addFinalizer(() =>
    terminal.records.pipe(
      Effect.map((records) =>
        fsSync.writeFileSync(
          path.join(place.evidence, "trace.jsonl"),
          records.map((record) => `${JSON.stringify(record)}\n`).join(""),
        ),
      ),
      Effect.ignore,
    ),
  );
  yield* terminal.passed(user, "setup");
  return user;
});

// ============================================================================
// Isolated harness homes (Claude Code, Codex, Pi)
// ============================================================================

/** The user's own home for a harness: `variable`'s, or `directory` in their account. */
const hostHome = (variable: string, directory: string): Effect.Effect<string> =>
  Config.String(variable).pipe(
    Config.withDefault(""),
    Effect.orElseSucceed(() => ""),
    Effect.map((configured) => configured || path.join(accountHomeDir(), directory)),
  );

export const claudeHome = Effect.fn("journey.claudeHome")(function* (homePath: string) {
  fsSync.mkdirSync(homePath, { recursive: true, mode: 0o700 });
  const keychains = path.join("Library", "Keychains");
  if (fsSync.existsSync(path.join(accountHomeDir(), keychains))) {
    fsSync.mkdirSync(path.join(homePath, "Library"));
    fsSync.symlinkSync(
      path.join(accountHomeDir(), keychains),
      path.join(homePath, keychains),
    );
  }
  const claudeDir = path.join(homePath, ".claude");
  fsSync.mkdirSync(claudeDir);
  fsSync.writeFileSync(
    path.join(claudeDir, "settings.json"),
    '{"crossSessionInbound": "accept"}',
  );
  const host = yield* hostHome("CLAUDE_CONFIG_DIR", ".claude");
  const credentials = path.join(host, ".credentials.json");
  if (fsSync.existsSync(credentials)) {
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
  const authPath = path.join(yield* hostHome("CODEX_HOME", ".codex"), "auth.json");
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
  logPath: string,
) {
  const runLogged = Effect.fnUntraced(function* (
    command: string,
    ...args: ReadonlyArray<string>
  ) {
    const { stdout, stderr, exitCode } = yield* runProcess(command, args, { cwd, env });
    fsSync.appendFileSync(logPath, stdout + stderr);
    yield* checkFlag(
      exitCode === 0,
      `${command} ${args.join(" ")} exited ${exitCode}:\n${stdout}${stderr}`,
    );
    return stdout;
  });

  yield* runLogged(codexExe, "plugin", "marketplace", "add", payload, "--json");
  const added = yield* runLogged(codexExe, "plugin", "add", "leaf@leaf", "--json");
  const { installedPath } = JSON.parse(added) as {
    readonly installedPath: string;
  };
  yield* runLogged(path.join(installedPath, "bin", "leaf"), "--root");
  return installedPath;
});

export const piHome = Effect.fn("journey.piHome")(function* (homePath: string) {
  const authPath = path.join(yield* hostHome("CODEX_HOME", ".codex"), "auth.json");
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
  if (claims.exp - (yield* clockS) < 3600) {
    return yield* userError(
      "The Codex login expires within the hour; run `codex` once to refresh it.",
    );
  }
  fsSync.mkdirSync(homePath, { recursive: true, mode: 0o700 });
  fsSync.writeFileSync(
    path.join(homePath, "auth.json"),
    JSON.stringify({
      "openai-codex": {
        type: "oauth",
        access: tokens.access_token,
        refresh: "",
        expires: claims.exp * 1000,
        accountId: tokens.account_id,
      },
    }),
    { mode: 0o600 },
  );
  return homePath;
});

// ============================================================================
// Website session, local adapter, and local Worker
// ============================================================================

export const activationUrl = (
  pageUrlStr: string,
  { active }: PageStateSnapshot,
): string => new URL(`api/view?revision=${active.revision}`, pageUrlStr).href;

type OpenedSession =
  | {
      readonly ok: true;
      readonly context: Playwright.BrowserContext;
      readonly page: Playwright.Page;
      readonly failures: Array<RenderFinding>;
      readonly url: string;
      readonly stateUrl: string;
      readonly state: PageStateSnapshot;
    }
  | { readonly ok: false; readonly reason: string };

/** Open and activate a user's session, closing its context unless the session is ready. */
export async function openUserSession(
  browser: Playwright.Browser,
  url: string,
  stateUrl: string,
  release: string | null,
  directAgent: boolean,
): Promise<OpenedSession> {
  const context = await browser.newContext();
  let ready = false;
  try {
    context.setDefaultTimeout(SERVED_TIMEOUT_MS);
    await context.addInitScript({ path: PERSON_SCRIPT });
    const page = await context.newPage();
    const [failures] = await loadPresented(
      page,
      url,
      `${url} did not load for its agent`,
    );
    const passiveRes = await readState(context.request, stateUrl);
    let state = (await passiveRes.json()) as PageStateSnapshot;
    if (!directAgent) {
      const activation = activationUrl(url, state);
      let activationRes: Playwright.APIResponse;
      try {
        activationRes = await context.request.get(activation);
      } catch (err) {
        if (errorMessage(err).includes("read ECONNRESET")) {
          return { ok: false, reason: "lost its activation connection" };
        }
        throw err;
      }
      try {
        await answered(activationRes, activation);
      } catch (err) {
        if (activationRes.status() >= 500) {
          return { ok: false, reason: `failed: ${errorMessage(err)}` };
        }
        throw err;
      }
      if (activationRes.headers()["leaf-session"] !== "active") {
        throw userError(
          `${activation} did not activate a private container for its agent`,
        );
      }
      const headers = release !== null ? { "Leaf-Release": release } : undefined;
      const stateRes = await readState(context.request, stateUrl, headers);
      if (stateRes.headers()["leaf-session"] !== "active") {
        throw userError(`${stateUrl} did not reach a private container for its agent`);
      }
      state = (await stateRes.json()) as PageStateSnapshot;
    }
    if (release !== null && state.release !== release) {
      const served = state.release
        ? `release ${state.release.slice(0, 8)}`
        : "no release";
      const reason = `served ${served}, not ${release.slice(0, 8)}`;
      return { ok: false, reason };
    }
    ready = true;
    return { ok: true, context, page, failures, url, stateUrl, state };
  } finally {
    if (!ready) await context.close().catch(() => undefined);
  }
}

const startDirectAgent = (
  context: Playwright.BrowserContext,
  url: string,
  commentId: string,
) => {
  const startUrl = new URL("_leaf/agent/start", url).href;
  return tryAsync(async () => {
    const res = await answered(
      await context.request.post(startUrl, { data: { event: commentId } }),
      startUrl,
    );
    const reading = (await res.json()) as { readonly status?: string };
    if (reading.status !== "started" && reading.status !== "settled") {
      throw userError(`${startUrl} returned ${JSON.stringify(reading)}`);
    }
  });
};

export const websiteSession = Effect.fn("journey.websiteSession")(function* (
  browser: Playwright.Browser,
  release: string | null,
  { origin, directAgent }: { readonly origin: string; readonly directAgent: boolean },
): Effect.fn.Return<readonly [BrowserSession, string], CliError.UserError> {
  const url = `${origin}/examples/triage-board/`;
  const stateUrl = new URL("api/state", url).href;
  const open = tryAsync(() =>
    openUserSession(browser, url, stateUrl, release, directAgent),
  );
  const deadline = (yield* clockS) + 180;
  let opened = yield* open;
  while (!opened.ok) {
    if ((yield* clockS) >= deadline) {
      return yield* userError(
        `${url} reached no container able to admit its agent's turn; ` +
          `the last allocation ${opened.reason}`,
      );
    }
    yield* Effect.sleep("10 seconds");
    opened = yield* open;
  }
  const { context, page, failures, state } = opened;
  const served = yield* requireValue(
    release ?? state.release,
    `${stateUrl} returned no release`,
  );
  const session: BrowserSession = {
    context,
    page,
    failures,
    url,
    stateUrl,
    headers: { "Leaf-Release": served },
    afterPost: directAgent
      ? (commentId) => startDirectAgent(context, url, commentId)
      : null,
    pause: (seconds) => Effect.sleep(Duration.seconds(seconds)),
  };
  return [session, served];
});

const hostAddressesKey = (): string =>
  Object.entries(os.networkInterfaces())
    .map(([name, addresses]) => {
      const held = (addresses ?? []).map(
        ({ family, address }) => `${family}:${address}`,
      );
      return `${name}=${held.sort().join(",")}`;
    })
    .sort()
    .join(";");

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
  { input, timeoutSeconds = 30 }: { input?: string; timeoutSeconds?: number } = {},
) =>
  runChecked("docker", args, input === undefined ? {} : { stdin: input }).pipe(
    Effect.timeoutOrElse({
      duration: Duration.seconds(timeoutSeconds),
      orElse: () =>
        Effect.fail(
          userError(`docker ${args.join(" ")} timed out after ${timeoutSeconds}s`),
        ),
    }),
  );

const tempDirectory = (prefix: string) =>
  FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped({ prefix })).pipe(
    Effect.mapError(asUserError),
  );

/** Build the site and serve it locally via the website adapter (`website-adapter`). */
export const localAdapter = Effect.fn("journey.localAdapter")(
  function* (): Effect.fn.Return<
    readonly [string, string],
    CliError.UserError,
    JourneyServices | Scope.Scope
  > {
    const out = yield* evidenceDirectory(path.join(REPO_ROOT, ".tmp", "site-verify"));
    const logPath = path.join(out, "website-adapter.log");
    const root = yield* tempDirectory("leaf-site-agent.");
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
    const release = yield* builtRelease(site);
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
      const records = parseJsonlObjects(new TextEncoder().encode(listed));
      return new Set(
        records
          .map(
            ({ record }) => record as { readonly ID: string; readonly Image: string },
          )
          .filter(({ Image }) => !Image.includes("cloudflare/proxy-everything"))
          .map(({ ID }) => ID),
      );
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
      yield* runDocker(["stop", "--time", "60", container], { timeoutSeconds: 120 });
      yield* checkFlag(
        !(yield* containers()).has(container),
        "the page container started again after it stopped",
      );
      const code = (yield* runDocker(["wait", container])).trim();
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
      const emptyFile = path.join(yield* tempDirectory("leaf-empty-"), "empty");
      fsSync.writeFileSync(emptyFile, "");
      for (const target of paths) {
        yield* runDocker(["cp", emptyFile, `${container}:${target}`]);
      }
    }).pipe(Effect.scoped);

  return { origin, release, evidence, containers, bun, stop, empty };
};

export type LocalWorkerHandle = ReturnType<typeof makeLocalWorkerHandle>;

/** What `localWorker` changes of `worker/wrangler.toml`. */
interface WranglerConfig {
  env?: unknown;
  name: string;
  main: string;
  readonly assets: { directory: string };
  readonly containers: ReadonlyArray<{
    readonly images: Readonly<
      Record<string, { dockerfile: string; build_context: string }>
    >;
  }>;
}

/** Serve the built site through `wrangler dev` and its Docker page container (`website-worker`). */
export const localWorker = Effect.fn("journey.localWorker")(
  function* (): Effect.fn.Return<
    LocalWorkerHandle,
    CliError.UserError,
    JourneyServices | Scope.Scope
  > {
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
      }),
    );

    const root = yield* tempDirectory("leaf-worker-");
    const contextDir = path.join(root, "context");
    yield* copyWorkingTree(contextDir, [
      "worker/Dockerfile",
      "package.json",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "worker/codex-config.toml",
    ]);
    yield* FileLock.use((fileLock) =>
      fileLock.withLock(siteLock(SITE), () =>
        Effect.sync(() => {
          for (const [from, to] of [
            [SITE, path.join(contextDir, ".tmp", "site")],
            [installTree(SITE), path.join(contextDir, ".tmp", "site-install")],
            [assetSite(SITE), path.join(root, "assets")],
          ] as const) {
            fsSync.cpSync(from, to, { recursive: true });
          }
        }),
      ),
    ).pipe(Effect.provide(FileLock.layer), Effect.mapError(asUserError));

    const release = yield* builtRelease(path.join(contextDir, ".tmp", "site"));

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
    ) as unknown as WranglerConfig;
    delete config.env;
    config.name = name;
    config.main = path.join(REPO_ROOT, "worker", "src", "index.ts");
    config.assets.directory = path.join(root, "assets");
    for (const { images } of config.containers) {
      for (const build of Object.values(images)) {
        build.dockerfile = path.join(contextDir, "worker", "Dockerfile");
        build.build_context = contextDir;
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
          }),
    );

    return worker;
  },
);
