/**
 * Verify that `leaf.page` serves one exact, coherent release in a real browser
 * (`leaf-dev site verify`).
 *
 * The release pass loads three pages, holds each to the release `leaf-dev site build`
 * built (or `--release`), checks cross-tab session activation, and prints each page's
 * startup profile. `website-worker` runs it against the built site through the local
 * Worker and its Docker page container, also verifying durable recall of a private
 * revision, stylesheet, comment, and choice while the container is stopped, followed by
 * a mechanical media write that wakes the container and restores the canonical record.
 */
import fs from "node:fs";
import path from "node:path";
import { Clock, Console, Duration, Effect, Equal, Option, Predicate } from "effect";
import { Argument, type CliError, Command, Flag } from "effect/cli";
import type * as Playwright from "playwright-core";
import {
  scopedRenderContext,
  scopedRenderPage,
} from "../../../../server/render/probes.ts";
import { SITE_MANIFEST } from "../../../../worker/server/manifest.ts";
import { goToThreads, launchHeadlessShell } from "../../lib/browser.ts";
import { asUserError, tryAsync, tryUser, userError } from "../../lib/cli.ts";
import { checkFlag, type JourneyServices } from "../_journey/shared.ts";
import {
  activationUrl,
  answered,
  loadPresented,
  localWorker,
  type LocalWorkerHandle,
  openUserSession,
  readState,
  saidErrors,
  startupProfile,
  startupReading,
  waitForHostNetwork,
} from "../_journey/website.ts";
import { SITE } from "./common.ts";

const PAGES: ReadonlyArray<readonly [routePath: string, activate: boolean]> = [
  ["/", true],
  ["/examples/triage-board/", true],
  ["/examples/feature-gallery/versions/v1.html", false],
];

const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGbcAAAAASUVORK5CYII=",
  "base64",
);

const observedTime = (value: unknown): string =>
  typeof value === "number" ? `${value.toFixed(0)} ms` : "not observed";

interface ShiftRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface ShiftSource {
  readonly node: string | null;
  readonly previousRect: ShiftRect;
  readonly currentRect: ShiftRect;
}

interface LayoutShift {
  readonly startTime: number;
  readonly phase: string;
  readonly value: number;
  readonly hadRecentInput: boolean;
  readonly sources: ReadonlyArray<ShiftSource>;
}

const fmtG = (n: number): string => Number(n.toPrecision(6)).toString();

/** Render observed startup costs without turning machine speed into a gate. */
export const startupLine = (
  routePath: string,
  startup: Readonly<Record<string, unknown>>,
): string => {
  const profile = startupProfile(startup);
  const shifts = (profile["layoutShifts"] ?? []) as ReadonlyArray<LayoutShift>;
  let line =
    `  ${routePath} — HTML first byte ${Number(profile["htmlFirstByteMs"]).toFixed(0)} ms, ` +
    `complete ${Number(profile["htmlCompleteMs"]).toFixed(0)} ms; ` +
    `first contentful paint ${observedTime(profile["firstContentfulPaintMs"])}; ` +
    `JS fetched ${observedTime(profile["javascriptFetchedMs"])}; ` +
    `upgraded ${Number(profile["upgradedMs"]).toFixed(0)} ms; ` +
    `presented ${Number(profile["presentedMs"]).toFixed(0)} ms; ` +
    `by presentation ${String(profile["javascriptRequestsAtPresentation"])} JS / ` +
    `${(Number(profile["javascriptBytesAtPresentation"]) / 1024).toFixed(0)} KiB, ` +
    `${String(profile["codeRequestsAtPresentation"])} code / ` +
    `${(Number(profile["codeBytesAtPresentation"]) / 1024).toFixed(0)} KiB, ` +
    `${String(profile["requestsAtPresentation"])} total / ` +
    `${(Number(profile["bytesAtPresentation"]) / 1024).toFixed(0)} KiB; ` +
    `${shifts.length} initial layout shifts (diagnostic)`;
  for (const shift of shifts) {
    const sources = shift.sources.map((source) => {
      const b = source.previousRect;
      const a = source.currentRect;
      return (
        `${String(source.node)} (${fmtG(b.x)},${fmtG(b.y)} ` +
        `${fmtG(b.width)}x${fmtG(b.height)}) → ` +
        `(${fmtG(a.x)},${fmtG(a.y)} ${fmtG(a.width)}x${fmtG(a.height)})`
      );
    });
    line +=
      `\n    ${shift.startTime.toFixed(0)} ms ${shift.phase}, ` +
      `value ${fmtG(shift.value)}, recent input ${String(shift.hadRecentInput)}: ` +
      sources.join("; ");
  }
  return line;
};

type Json = Record<string, unknown>;

const readJson = async (response: { json(): Promise<unknown> }): Promise<Json> =>
  (await response.json()) as Json;

/** Throw `message` unless `condition` holds (`checkFlag` inside a Playwright driver). */
function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw userError(message);
}

const stateUrlOf = (url: string): string => new URL("api/state", url).href;

/** Hold `url` as it first loads, before anything activates it, to `release`. */
async function checkPassivePage(
  context: Playwright.BrowserContext,
  page: Playwright.Page,
  url: string,
  release: string,
): Promise<Json> {
  const [failures] = await loadPresented(page, url);

  const served = await page.evaluate<string | undefined>(
    "window.__leafVerifier.release()",
  );
  check(served === release, `${url} served release ${String(served)}`);

  const prefix = `/_leaf-release/${release}/`;
  const resources = await page.evaluate<Array<string>>(
    "window.__leafStartup.resourceNames()",
  );
  const { host, protocol } = new URL(url);
  const code = resources.filter((resource) => {
    const parsed = new URL(resource);
    return (
      parsed.host === host &&
      (parsed.pathname.endsWith(".js") ||
        parsed.pathname.endsWith(".css") ||
        parsed.pathname.endsWith("registry.json"))
    );
  });
  check(code.length > 0, `${url} loaded no runtime resources`);
  check(
    code.every((resource) => new URL(resource).pathname.startsWith(prefix)),
    `${url} loaded unversioned runtime resources: ${JSON.stringify(code)}`,
  );
  check(
    !resources.some((resource) => new URL(resource).pathname.endsWith("/api/news")),
    `${url} followed its news before interaction`,
  );

  const identityCookie = protocol === "https:" ? "__Host-leaf-page" : "leaf-page-local";
  const cookieNames = (await context.cookies()).map((cookie) => cookie.name);
  check(
    cookieNames.includes(identityCookie),
    `${url} did not establish one session identity`,
  );
  check(
    !cookieNames.some(
      (name) =>
        name.startsWith("__Host-leaf-active-") || name.startsWith("leaf-active-local-"),
    ),
    `${url} activated a container before interaction`,
  );

  const media = await page.evaluate<{ readonly path: string; readonly root?: string }>(
    "window.__leafVerifier.scopedMedia()",
  );
  check(
    typeof media.root === "string" &&
      media.path === `${media.root}/media/0123456789abcdef.png`,
    `${url} scoped private media into the release namespace: ${media.path}`,
  );
  check(
    failures.length === 0,
    `${url} reported browser errors: ${saidErrors(failures)}`,
  );
  return startupReading(page);
}

/** Read `url`'s activation address, holding its state to the edge until then. */
async function passiveActivation(
  context: Playwright.BrowserContext,
  url: string,
): Promise<string> {
  const stateUrl = stateUrlOf(url);
  const passive = await readState(context.request, stateUrl);
  check(
    passive.headers()["leaf-session"] === "passive",
    `${stateUrl} left the edge before interaction`,
  );
  return activationUrl(url, await readJson(passive));
}

async function checkActivated(
  response: Playwright.APIResponse | Playwright.Response,
  activation: string,
): Promise<void> {
  await answered(response, activation);
  check(
    Predicate.isObject((await readJson(response))["document"]),
    `${activation} returned no document`,
  );
}

/** Start the private container behind `url`. */
async function activatePage(
  context: Playwright.BrowserContext,
  url: string,
): Promise<void> {
  const activation = await passiveActivation(context, url);
  const response = await context.request.get(activation);
  await checkActivated(response, activation);
  check(
    response.headers()["leaf-session"] === "active",
    `${activation} did not activate a private container`,
  );
}

async function checkActiveState(
  context: Playwright.BrowserContext,
  url: string,
  release: string,
): Promise<void> {
  const stateUrl = stateUrlOf(url);
  const response = await readState(context.request, stateUrl, {
    "Leaf-Release": release,
  });
  check(
    response.headers()["leaf-session"] === "active",
    `${stateUrl} did not reach a private container`,
  );
  check(
    (await readJson(response))["release"] === release,
    `${stateUrl} reached a container on another release`,
  );
}

/** Load `url` beside an active page, whose private container it must not share. */
async function checkNeighbor(page: Playwright.Page, url: string): Promise<void> {
  const [failures, response] = await loadPresented(
    page,
    url,
    `${url} did not load beside an active page`,
  );
  check(
    response.headers()["leaf-session"] !== "active",
    `${url} inherited another page's private container`,
  );
  check(
    failures.length === 0,
    `${url} reported browser errors: ${saidErrors(failures)}`,
  );
}

const verifyPage = Effect.fn("site.verify.page")(function* (
  browser: Playwright.Browser,
  routePath: string,
  release: string,
  activate: boolean,
  origin: string,
  worker?: LocalWorkerHandle,
) {
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const context = yield* scopedRenderContext(browser);
      const page = yield* scopedRenderPage(context);
      const url = new URL(routePath.replace(/^\/+/, ""), `${origin}/`).href;
      const startup = yield* tryAsync(() =>
        checkPassivePage(context, page, url, release),
      );
      if (!activate) return startup;

      yield* tryAsync(() => activatePage(context, url));
      if (worker !== undefined) yield* waitForHostNetwork();
      yield* tryAsync(() => checkActiveState(context, url, release));

      if (routePath === "/examples/triage-board/") {
        const neighbor = yield* scopedRenderPage(context);
        yield* tryAsync(() =>
          checkNeighbor(neighbor, new URL("how-it-works/", `${origin}/`).href),
        );
      }
      return startup;
    }),
  ).pipe(Effect.mapError(asUserError));
});

/** Activate `url` in `leader` and wait for `follower` to hear of it. */
async function checkCrossTab(
  context: Playwright.BrowserContext,
  leader: Playwright.Page,
  follower: Playwright.Page,
  url: string,
): Promise<void> {
  await loadPresented(leader, url);
  await loadPresented(follower, url);
  const activation = await passiveActivation(context, url);
  await follower.evaluate("window.__leafVerifier.observeCrossTabActivation()");
  const [response] = await Promise.all([
    leader.waitForResponse((r) => r.url() === activation),
    leader.evaluate((targetUrl: string) => {
      (
        globalThis as unknown as {
          __leafVerifier: { activateSession(u: string): Promise<unknown> };
        }
      ).__leafVerifier
        .activateSession(targetUrl)
        .catch(console.error);
    }, activation),
  ]);
  await checkActivated(response, activation);
  await follower.waitForFunction("window.__leafVerifier.crossTabActivated()");
}

const verifyCrossTabActivation = Effect.fn("site.verify.crossTabActivation")(function* (
  browser: Playwright.Browser,
  origin: string,
  worker?: LocalWorkerHandle,
) {
  yield* Effect.scoped(
    Effect.gen(function* () {
      const context = yield* scopedRenderContext(browser);
      if (worker !== undefined) {
        yield* tryAsync(() => activatePage(context, `${origin}/`));
        yield* waitForHostNetwork();
      }
      const leader = yield* scopedRenderPage(context);
      const follower = yield* scopedRenderPage(context);
      yield* tryAsync(() =>
        checkCrossTab(context, leader, follower, `${origin}/examples/triage-board/`),
      );
    }),
  ).pipe(Effect.mapError(asUserError));
});

/** The ids of logged events `state` shows: direct events and opening thread comments. */
export const shownIds = (state: Readonly<Record<string, unknown>>): Set<string> => {
  const ids = new Set<string>();
  const events = Array.isArray(state["events"])
    ? (state["events"] as ReadonlyArray<Readonly<Record<string, unknown>>>)
    : [];
  for (const event of events) {
    if (typeof event["id"] === "string") ids.add(event["id"]);
  }
  const browser = state["browser"] as
    | { readonly views?: Readonly<Record<string, unknown>> }
    | null
    | undefined;
  for (const view of Object.values(browser?.views ?? {})) {
    const thread = (
      view as {
        readonly thread?: {
          readonly threads?: ReadonlyArray<{ readonly id?: string }>;
        };
      }
    )?.thread;
    for (const item of thread?.threads ?? []) {
      if (typeof item.id === "string") ids.add(item.id);
    }
  }
  return ids;
};

const SAVED_STATE_PAGE = `
import fs from "node:fs";
import path from "node:path";
const root = process.env.LEAF_SITE_ROOT;
const manifest = JSON.parse(fs.readFileSync(path.join(root, ${JSON.stringify(SITE_MANIFEST)}), "utf8"));
const page = path.join(root, manifest.pages["/examples/heat-loss"].directory);
`;

/** Bun script executed inside a verifier-owned container to seed private state. */
export const savedStateFixture = (origin = "http://127.0.0.1:8080"): string =>
  `${SAVED_STATE_PAGE}
const url = ${JSON.stringify(`${origin}/examples/heat-loss/`)};
const ask = async (endpoint, body) => {
  const response = await fetch(
    url + endpoint,
    body === undefined
      ? undefined
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  if (!response.ok) {
    throw new Error(\`\${endpoint} returned \${response.status}: \${await response.text()}\`);
  }
  return response.json();
};
const before = (await ask("api/state")).active.revision;
const stylesheet = "#saved-state-recall { font-weight: 600; }\\n";
fs.mkdirSync(path.join(page, "page"), { recursive: true });
fs.writeFileSync(path.join(page, "page", "saved-state-recall.css"), stylesheet);
let source = fs.readFileSync(path.join(page, "index.html"), "utf8");
source = source.replaceAll("</head>", '<link rel="stylesheet" href="/page/saved-state-recall.css"></head>');
source = source.replaceAll("</main>", '<p id="saved-state-recall">Saved private document</p></main>');
fs.writeFileSync(path.join(page, "index.html"), source);
const state = await ask("api/state");
let active = state.active;
if (active.revision === before) {
  throw new Error(\`the revised document did not activate: \${state.source_error}\`);
}
const write = async (name, event) => {
  const answer = await ask("api/event", {
    attempt: \`saved-state-\${name}\`,
    revision: active.revision,
    ...event,
  });
  await ask("_leaf/agent/fail", {
    event: answer.event.id,
    failure: "startup_failed",
  });
  return answer.event.id;
};
const choice = await write("choice", {
  kind: "action",
  widget: "heat-first",
  verb: "choose",
  detail: { value: ["heat-opt-window"] },
  answered: true,
});
const comment = await write("comment", {
  kind: "comment",
  text: "Saved before the container stopped.",
});
active = (await ask("api/state")).active;
console.log(JSON.stringify({
  revision: active.revision,
  revision_name: path.posix.basename(active.url),
  comment,
  choice,
  stylesheet,
}));
`;

interface SavedState {
  readonly revision: number;
  readonly revision_name: string;
  readonly comment: string;
  readonly choice: string;
  readonly stylesheet: string;
}

const showsSaved = (state: Json, seeded: SavedState): boolean => {
  const ids = shownIds(state);
  return ids.has(seeded.comment) && ids.has(seeded.choice);
};

const activeRevision = (state: Json): unknown => (state["active"] as Json)["revision"];

/** Reload the seeded private document while its container still runs. */
async function readWarm(
  context: Playwright.BrowserContext,
  page: Playwright.Page,
  url: string,
  seeded: SavedState,
): Promise<Json> {
  const current = await readJson(await readState(context.request, stateUrlOf(url)));
  check(
    activeRevision(current) === seeded.revision,
    "private revision was not activated",
  );
  const [failures] = await loadPresented(
    page,
    url,
    "warm private document did not load",
  );
  check(
    failures.length === 0,
    `warm saved-state browser errors: ${saidErrors(failures)}`,
  );
  return startupReading(page);
}

/** Read the page, its events and its revision's files from the durable record alone. */
async function readStopped(
  context: Playwright.BrowserContext,
  page: Playwright.Page,
  url: string,
  seeded: SavedState,
) {
  const durable = (
    response: Playwright.APIResponse | Playwright.Response,
    message: string,
  ) => check(response.headers()["leaf-state-source"] === "durable", message);
  const get = async (address: string) =>
    answered(await context.request.get(address), address);

  const [failures, response] = await loadPresented(
    page,
    url,
    "saved private document did not load",
  );
  durable(response, "private document woke its container");
  await page.locator("#saved-state-recall").waitFor({ state: "visible" });
  await page.locator("#heat-opt-window[selected]").waitFor({ state: "visible" });

  const state = await readState(context.request, stateUrlOf(url));
  durable(state, "saved state woke its container");
  check(showsSaved(await readJson(state), seeded), "saved events were not restored");

  const href = await page
    .locator('link[href*="saved-state-recall.css"]')
    .getAttribute("href");
  check(
    href !== null && href.includes("/revisions/"),
    "private stylesheet was not revision scoped",
  );
  const stylesheet = await get(new URL(href!, url).href);
  durable(stylesheet, "private revision resource woke its container");
  check(
    (await stylesheet.text()) === seeded.stylesheet,
    "private revision stylesheet changed",
  );

  const revision = await get(new URL(`revisions/${seeded.revision_name}`, url).href);
  durable(revision, "private revision document woke its container");
  check(
    (await revision.text()).includes("Saved private document"),
    "private revision document was lost",
  );
  return { failures, profile: await startupReading(page) };
}

/** Write media to the stopped page, which must wake its container. */
async function uploadMedia(
  context: Playwright.BrowserContext,
  url: string,
  release: string,
): Promise<void> {
  const endpoint = new URL("api/media", url).href;
  const uploaded = await answered(
    await context.request.post(endpoint, {
      data: ONE_PIXEL_PNG,
      headers: { "Content-Type": "image/png", "Leaf-Release": release },
    }),
    endpoint,
  );
  check(
    Boolean((await readJson(uploaded))["path"]),
    "the next write did not upload media",
  );
}

async function checkResumed(
  context: Playwright.BrowserContext,
  url: string,
  seeded: SavedState,
): Promise<void> {
  const resumed = await readJson(await readState(context.request, stateUrlOf(url)));
  check(showsSaved(resumed, seeded), "the next write lost saved events");
  check(
    activeRevision(resumed) === seeded.revision,
    "the next write lost the private document",
  );
}

async function openSavedThread(page: Playwright.Page): Promise<void> {
  const said = "Saved before the container stopped.";
  await goToThreads(page);
  await page.locator(".lf-fp-thread", { hasText: said }).click();
  await page
    .locator('.lf-fp-view[data-lf-route="thread"]')
    .getByText(said, { exact: true })
    .waitFor({ state: "visible" });
}

const verifySavedState = Effect.fn("site.verify.savedState")(function* (
  browser: Playwright.Browser,
  worker: LocalWorkerHandle,
) {
  const url = `${worker.origin}/examples/heat-loss/`;
  const before = yield* worker.containers();
  const cookies = yield* tryAsync(async () => {
    const opened = await openUserSession(
      browser,
      url,
      stateUrlOf(url),
      worker.release,
      false,
    );
    if (!opened.ok) {
      throw userError(`saved-state fixture could not activate: ${opened.reason}`);
    }
    try {
      return await opened.context.cookies();
    } finally {
      await opened.context.close().catch(() => undefined);
    }
  });
  yield* waitForHostNetwork();

  const allocated = [...(yield* worker.containers()).difference(before)];
  yield* checkFlag(
    allocated.length === 1,
    `fixture allocated ${allocated.length} page containers`,
  );
  const container = allocated[0]!;
  const seeded = yield* worker.bun<SavedState>(container, savedStateFixture());

  /** A tab of the same user, whose session the cookies name. */
  const returningTab = Effect.gen(function* () {
    const context = yield* scopedRenderContext(browser);
    yield* tryAsync(() => context.addCookies(cookies));
    return { context, page: yield* scopedRenderPage(context) };
  });

  const warmProfile = yield* Effect.scoped(
    Effect.gen(function* () {
      const { context, page } = yield* returningTab;
      return yield* tryAsync(() => readWarm(context, page, url, seeded));
    }),
  ).pipe(Effect.mapError(asUserError));

  // Docker may retain a stopped container's writable layer. Empty the fixture's
  // saved source and log there so the next write must restore the external
  // record, just as a replacement container must. Published baseline assets stay
  // intact. The container stops first, since its server would publish the emptied
  // files as the session's own change.
  const pagePath = yield* worker.bun<string>(
    container,
    `${SAVED_STATE_PAGE}console.log(JSON.stringify(page));\n`,
  );
  yield* worker.stop(container);
  yield* worker.empty(container, [
    `${pagePath}/index.html`,
    `${pagePath}/events.jsonl`,
  ]);
  const asleep = yield* worker.containers();

  const stoppedProfile = yield* Effect.scoped(
    Effect.gen(function* () {
      const { context, page } = yield* returningTab;
      const { failures, profile } = yield* tryAsync(() =>
        readStopped(context, page, url, seeded),
      );
      yield* checkFlag(
        Equal.equals(yield* worker.containers(), asleep),
        "reading saved content started a page container",
      );

      yield* tryAsync(() => uploadMedia(context, url, worker.release));
      yield* waitForHostNetwork();
      yield* tryAsync(() => checkResumed(context, url, seeded));
      // The last good revision outlives a source that fails its check, so the active
      // revision alone can't show the source was restored.
      const woken = [...(yield* worker.containers()).difference(asleep)];
      yield* checkFlag(
        woken.length === 1,
        `the next write woke ${woken.length} containers, not one`,
      );
      const sourceRestored = yield* worker.bun<boolean>(
        woken[0]!,
        `${SAVED_STATE_PAGE}console.log(JSON.stringify(fs.readFileSync(path.join(page, "index.html"), "utf8").includes("saved-state-recall")));\n`,
      );
      yield* checkFlag(sourceRestored, "the next write lost the private source");

      // Opening the thread focuses its reply box, and a text box's focus starts the
      // session's container (`prewarmContainer`), so it comes after the reads and
      // the write above, which must each find the container stopped.
      yield* tryAsync(() => openSavedThread(page));
      yield* checkFlag(
        failures.length === 0,
        `saved-state browser errors: ${saidErrors(failures)}`,
      );
      return profile;
    }),
  ).pipe(Effect.mapError(asUserError));

  return { running: warmProfile, stopped: stoppedProfile };
});

/** The release `leaf-dev site build` last built. */
export const builtRelease = (
  siteDir: string = SITE,
): Effect.Effect<string, CliError.UserError> =>
  tryUser(() => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(siteDir, SITE_MANIFEST), "utf8"),
    ) as { readonly release: string };
    return manifest.release;
  });

/** Run one release pass against `origin`, including stopped-container recall locally. */
const runVerification = Effect.fn("site.verify.runVerification")(function* (
  origin: string,
  release: string,
  worker?: LocalWorkerHandle,
) {
  const profiles: Record<string, Record<string, unknown>> = {};
  yield* Effect.scoped(
    Effect.gen(function* () {
      const browser = yield* launchHeadlessShell();
      yield* Console.log("Leaf startup profile (observed, not a pass/fail budget):");
      for (const [routePath, activate] of PAGES) {
        const profile = yield* verifyPage(
          browser,
          routePath,
          release,
          activate,
          origin,
          worker,
        );
        profiles[routePath] = startupProfile(profile);
        yield* Console.log(startupLine(routePath, profile));
      }
      yield* verifyCrossTabActivation(browser, origin, worker);
      if (worker !== undefined) {
        const recalled = yield* verifySavedState(browser, worker);
        for (const [phase, profile] of Object.entries(recalled)) {
          profiles[`saved-state-${phase}`] = startupProfile(profile);
          yield* Console.log(startupLine(`saved state, container ${phase}`, profile));
        }
      }
    }),
  );

  if (worker !== undefined) {
    const output = path.join(worker.evidence, "startup.json");
    fs.writeFileSync(
      output,
      `${JSON.stringify({ release, profiles }, null, 2)}\n`,
      "utf8",
    );
    yield* Console.log(`Startup evidence: ${output}`);
  }
  yield* Console.log(`✓ ${origin} serves release ${release}`);
});

const verifyTarget = Effect.fn("site.verify.target")(function* (
  target: string,
  release: string | null,
): Effect.fn.Return<void, CliError.UserError, JourneyServices> {
  if (target === "website-worker") {
    yield* Effect.scoped(
      Effect.gen(function* () {
        const worker = yield* localWorker();
        yield* runVerification(worker.origin, release ?? worker.release, worker);
      }),
    );
    return;
  }
  yield* runVerification(target.replace(/\/+$/, ""), release!);
});

/** Rerun `pass` until one verifies or `waitSeconds` elapses. */
export const verifySite = Effect.fn("site.verify.site")(function* <R>(
  pass: Effect.Effect<void, CliError.UserError, R>,
  waitSeconds: number,
): Effect.fn.Return<void, CliError.UserError, R> {
  const deadline = (yield* Clock.currentTimeMillis) + waitSeconds * 1_000;
  while (true) {
    const outcome = yield* pass.pipe(Effect.result);
    if (outcome._tag === "Success") return;
    if ((yield* Clock.currentTimeMillis) >= deadline) {
      return yield* outcome.failure;
    }
    yield* Console.log(`Not verified yet, retrying: ${outcome.failure.message}`);
    yield* Effect.sleep(Duration.seconds(10));
  }
});

export const verifyCommand = Command.make(
  "verify",
  {
    target: Argument.String("target").pipe(Argument.withDefault("https://leaf.page")),
    release: Flag.String("release").pipe(
      Flag.withDescription(
        "Require this release (default: the one `leaf-dev site build` built).",
      ),
      Flag.optional,
    ),
    wait: Flag.Int("wait").pipe(
      Flag.withDescription("Rerun a failed pass until one verifies or SECONDS pass."),
      Flag.withDefault(0),
    ),
  },
  Effect.fn(function* ({ target, release, wait }) {
    const requested = Option.getOrUndefined(release) ?? null;
    // Resolve a missing local manifest upfront rather than retrying for `--wait` seconds.
    const expected =
      target === "website-worker" ? requested : (requested ?? (yield* builtRelease()));
    yield* verifySite(verifyTarget(target, expected), wait);
  }),
).pipe(
  Command.withDescription(
    "Verify a release at TARGET: an origin, or `website-worker` for the built site " +
      "through the local Worker. `leaf-dev journey run` runs the agent at either.",
  ),
);
