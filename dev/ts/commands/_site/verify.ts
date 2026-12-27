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
import { launchHeadlessShell } from "../../lib/browser.ts";
import { asUserError, tryUser, userError } from "../../lib/cli.ts";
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
  tryPw,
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

const readJson = (
  response: { json(): Promise<unknown> },
  label: string,
): Effect.Effect<Record<string, unknown>, CliError.UserError> =>
  tryPw(() => response.json() as Promise<Record<string, unknown>>, `parsing ${label}`);

const activationRead = (
  context: Playwright.BrowserContext,
  activation: string,
): Effect.Effect<Playwright.APIResponse, CliError.UserError> =>
  tryPw(() => context.request.get(activation), `GET ${activation}`).pipe(
    Effect.flatMap((res) => answered(res, activation)),
  );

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
      const [failures] = yield* loadPresented(page, url);

      const served = yield* tryPw(
        () => page.evaluate<string | undefined>("window.__leafVerifier.release()"),
        "reading served release",
      );
      yield* checkFlag(served === release, `${url} served release ${String(served)}`);

      const prefix = `/_leaf-release/${release}/`;
      const resources = yield* tryPw(
        () => page.evaluate<Array<string>>("window.__leafStartup.resourceNames()"),
        "reading resource names",
      );
      const originHost = new URL(origin).host;
      const code = resources.filter((resource) => {
        const parsed = new URL(resource);
        return (
          parsed.host === originHost &&
          (parsed.pathname.endsWith(".js") ||
            parsed.pathname.endsWith(".css") ||
            parsed.pathname.endsWith("registry.json"))
        );
      });
      yield* checkFlag(code.length > 0, `${url} loaded no runtime resources`);
      yield* checkFlag(
        code.every((resource) => new URL(resource).pathname.startsWith(prefix)),
        `${url} loaded unversioned runtime resources: ${JSON.stringify(code)}`,
      );
      yield* checkFlag(
        !resources.some((resource) => new URL(resource).pathname.endsWith("/api/news")),
        `${url} followed its news before interaction`,
      );

      const secure = new URL(origin).protocol === "https:";
      const identityCookie = secure ? "__Host-leaf-page" : "leaf-page-local";
      const cookies = yield* tryPw(() => context.cookies(), "reading cookies");
      const cookieNames = new Set(cookies.map((c) => c.name));
      yield* checkFlag(
        cookieNames.has(identityCookie),
        `${url} did not establish one session identity`,
      );
      yield* checkFlag(
        ![...cookieNames].some(
          (name) =>
            name.startsWith("__Host-leaf-active-") ||
            name.startsWith("leaf-active-local-"),
        ),
        `${url} activated a container before interaction`,
      );

      const media = yield* tryPw(
        () =>
          page.evaluate<{ readonly path: string; readonly root?: string }>(
            "window.__leafVerifier.scopedMedia()",
          ),
        "reading scopedMedia",
      );
      yield* checkFlag(
        typeof media.root === "string" &&
          media.path === `${media.root}/media/0123456789abcdef.png`,
        `${url} scoped private media into the release namespace: ${media.path}`,
      );
      yield* checkFlag(
        failures.length === 0,
        `${url} reported browser errors: ${saidErrors(failures)}`,
      );

      const startup = yield* startupReading(page);
      if (!activate) return startup;

      const stateUrl = new URL("api/state", url).href;
      const passiveResponse = yield* readState(context.request, stateUrl);
      yield* checkFlag(
        passiveResponse.headers()["leaf-session"] === "passive",
        `${stateUrl} left the edge before interaction`,
      );
      const activation = activationUrl(
        url,
        yield* readJson(passiveResponse, "passive state"),
      );
      const activationResponse = yield* activationRead(context, activation);
      yield* checkFlag(
        activationResponse.headers()["leaf-session"] === "active",
        `${activation} did not activate a private container`,
      );
      const activatedJson = yield* readJson(activationResponse, "activation response");
      yield* checkFlag(
        Predicate.isObject(activatedJson["document"]),
        `${activation} returned no document`,
      );
      if (worker !== undefined) yield* waitForHostNetwork();

      const stateResponse = yield* readState(context.request, stateUrl, {
        "Leaf-Release": release,
      });
      yield* checkFlag(
        stateResponse.headers()["leaf-session"] === "active",
        `${stateUrl} did not reach a private container`,
      );
      const state = yield* readJson(stateResponse, "active state");
      yield* checkFlag(
        state["release"] === release,
        `${stateUrl} reached a container on another release`,
      );

      if (routePath === "/examples/triage-board/") {
        const neighborUrl = new URL("how-it-works/", `${origin}/`).href;
        const neighbor = yield* scopedRenderPage(context);
        const [neighborFailures, neighborResponse] = yield* loadPresented(
          neighbor,
          neighborUrl,
          `${neighborUrl} did not load beside an active page`,
        );
        yield* checkFlag(
          neighborResponse.headers()["leaf-session"] !== "active",
          `${neighborUrl} inherited another page's private container`,
        );
        yield* checkFlag(
          neighborFailures.length === 0,
          `${neighborUrl} reported browser errors: ${saidErrors(neighborFailures)}`,
        );
      }

      return startup;
    }),
  ).pipe(Effect.mapError(asUserError));
});

const verifyCrossTabActivation = Effect.fn("site.verify.crossTabActivation")(function* (
  browser: Playwright.Browser,
  origin: string,
  worker?: LocalWorkerHandle,
) {
  yield* Effect.scoped(
    Effect.gen(function* () {
      const context = yield* scopedRenderContext(browser);
      if (worker !== undefined) {
        const neighbor = `${origin}/`;
        const stateRes = yield* readState(
          context.request,
          new URL("api/state", neighbor).href,
        );
        yield* activationRead(
          context,
          activationUrl(neighbor, yield* readJson(stateRes, "neighbor state")),
        );
        yield* waitForHostNetwork();
      }
      const url = `${origin}/examples/triage-board/`;
      const stateUrl = new URL("api/state", url).href;
      const leader = yield* scopedRenderPage(context);
      const follower = yield* scopedRenderPage(context);
      yield* loadPresented(leader, url);
      yield* loadPresented(follower, url);
      const passive = yield* readState(context.request, stateUrl);
      yield* checkFlag(
        passive.headers()["leaf-session"] === "passive",
        `${stateUrl} activated before the cross-tab interaction`,
      );
      yield* tryPw(
        () => follower.evaluate("window.__leafVerifier.observeCrossTabActivation()"),
        "observing cross-tab activation",
      );
      const activation = activationUrl(url, yield* readJson(passive, "passive state"));
      const response = yield* tryPw(async () => {
        const [res] = await Promise.all([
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
        return res;
      }, `activating ${activation}`);
      const activated = yield* readJson(
        yield* answered(response, activation),
        "activation body",
      );
      yield* checkFlag(
        Predicate.isObject(activated["document"]),
        "activation returned no document",
      );
      yield* tryPw(
        () => follower.waitForFunction("window.__leafVerifier.crossTabActivated()"),
        "waiting for crossTabActivated",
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
const SAVED_STATE_FIXTURE = `${SAVED_STATE_PAGE}
const url = "http://127.0.0.1:8080/examples/heat-loss/";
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

const goToThreads = (page: Playwright.Page): Effect.Effect<void, CliError.UserError> =>
  tryPw(async () => {
    if (
      (await page.locator(".lf-floating-panel").getAttribute("data-lf-open")) ===
      "threads"
    ) {
      return;
    }
    await page.evaluate("document.activeElement?.blur()");
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+t");
    await page.locator('.lf-fp-view[data-lf-route="threads"]').waitFor();
  }, "opening Threads view");

const verifySavedState = Effect.fn("site.verify.savedState")(function* (
  browser: Playwright.Browser,
  worker: LocalWorkerHandle,
) {
  const url = `${worker.origin}/examples/heat-loss/`;
  const stateUrl = new URL("api/state", url).href;
  const before = yield* worker.containers();
  const opened = yield* openUserSession(browser, url, stateUrl, worker.release, false);
  if (!opened.ok) {
    return yield* userError(`saved-state fixture could not activate: ${opened.reason}`);
  }
  const cookies = yield* tryPw(() => opened.context.cookies(), "reading cookies");
  yield* Effect.promise(() => opened.context.close().catch(() => undefined));
  yield* waitForHostNetwork();

  const allocated = [...(yield* worker.containers()).difference(before)];
  yield* checkFlag(
    allocated.length === 1,
    `fixture allocated ${allocated.length} page containers`,
  );
  const container = allocated[0]!;
  const seeded = yield* worker.bun<{
    readonly revision: number;
    readonly revision_name: string;
    readonly comment: string;
    readonly choice: string;
    readonly stylesheet: string;
  }>(container, SAVED_STATE_FIXTURE);

  const warmProfile = yield* Effect.scoped(
    Effect.gen(function* () {
      const context = yield* scopedRenderContext(browser);
      yield* tryPw(() => context.addCookies(cookies), "restoring session cookies");
      const current = yield* readJson(
        yield* readState(context.request, stateUrl),
        "warm state",
      );
      const active = current["active"] as Record<string, unknown>;
      yield* checkFlag(
        active["revision"] === seeded.revision,
        "private revision was not activated",
      );
      const warmPage = yield* scopedRenderPage(context);
      const [warmFailures] = yield* loadPresented(
        warmPage,
        url,
        "warm private document did not load",
      );
      yield* checkFlag(
        warmFailures.length === 0,
        `warm saved-state browser errors: ${saidErrors(warmFailures)}`,
      );
      return yield* startupReading(warmPage);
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
      const context = yield* scopedRenderContext(browser);
      yield* tryPw(() => context.addCookies(cookies), "restoring session cookies");
      const page = yield* scopedRenderPage(context);
      const [failures, response] = yield* loadPresented(
        page,
        url,
        "saved private document did not load",
      );
      yield* checkFlag(
        response.headers()["leaf-state-source"] === "durable",
        "private document woke its container",
      );
      yield* tryPw(
        () => page.locator("#saved-state-recall").waitFor({ state: "visible" }),
        "waiting for #saved-state-recall",
      );
      yield* tryPw(
        () => page.locator("#heat-opt-window[selected]").waitFor({ state: "visible" }),
        "waiting for #heat-opt-window[selected]",
      );

      const stateResponse = yield* readState(context.request, stateUrl);
      yield* checkFlag(
        stateResponse.headers()["leaf-state-source"] === "durable",
        "saved state woke its container",
      );
      const restoredIds = shownIds(yield* readJson(stateResponse, "durable state"));
      yield* checkFlag(
        restoredIds.has(seeded.comment) && restoredIds.has(seeded.choice),
        "saved events were not restored",
      );

      const resourceUrl = yield* tryPw(
        () => page.locator('link[href*="saved-state-recall.css"]').getAttribute("href"),
        "reading private stylesheet href",
      );
      yield* checkFlag(
        resourceUrl !== null && resourceUrl.includes("/revisions/"),
        "private stylesheet was not revision scoped",
      );
      const absResource = new URL(resourceUrl!, url).href;
      const resource = yield* tryPw(
        () => context.request.get(absResource),
        `GET ${absResource}`,
      ).pipe(Effect.flatMap((res) => answered(res, absResource)));
      yield* checkFlag(
        resource.headers()["leaf-state-source"] === "durable",
        "private revision resource woke its container",
      );
      yield* checkFlag(
        (yield* tryPw(() => resource.text(), "reading private stylesheet text")) ===
          seeded.stylesheet,
        "private revision stylesheet changed",
      );

      const revisionUrl = new URL(`revisions/${seeded.revision_name}`, url).href;
      const revision = yield* tryPw(
        () => context.request.get(revisionUrl),
        `GET ${revisionUrl}`,
      ).pipe(Effect.flatMap((res) => answered(res, revisionUrl)));
      yield* checkFlag(
        revision.headers()["leaf-state-source"] === "durable",
        "private revision document woke its container",
      );
      yield* checkFlag(
        (yield* tryPw(
          () => revision.text(),
          "reading private revision document",
        )).includes("Saved private document"),
        "private revision document was lost",
      );
      yield* checkFlag(
        Equal.equals(yield* worker.containers(), asleep),
        "reading saved content started a page container",
      );

      const profile = yield* startupReading(page);

      const mediaEndpoint = new URL("api/media", url).href;
      const uploaded = yield* tryPw(
        () =>
          context.request.post(mediaEndpoint, {
            data: ONE_PIXEL_PNG,
            headers: {
              "Content-Type": "image/png",
              "Leaf-Release": worker.release,
            },
          }),
        `POST ${mediaEndpoint}`,
      ).pipe(Effect.flatMap((res) => answered(res, mediaEndpoint)));
      const uploadedJson = yield* readJson(uploaded, "media upload response");
      yield* checkFlag(
        Boolean(uploadedJson["path"]),
        "the next write did not upload media",
      );
      yield* waitForHostNetwork();

      const resumed = yield* readJson(
        yield* readState(context.request, stateUrl),
        "resumed state",
      );
      const resumedIds = shownIds(resumed);
      yield* checkFlag(
        resumedIds.has(seeded.comment) && resumedIds.has(seeded.choice),
        "the next write lost saved events",
      );
      const resumedActive = resumed["active"] as Record<string, unknown>;
      yield* checkFlag(
        resumedActive["revision"] === seeded.revision,
        "the next write lost the private document",
      );
      const awake = yield* worker.containers();
      yield* checkFlag(
        !Equal.equals(awake, asleep),
        "the mutation did not wake the container",
      );
      // The last good revision outlives a source that fails its check, so the active
      // revision alone can't show the source was restored.
      const wokenList = [...awake.difference(asleep)];
      yield* checkFlag(
        wokenList.length === 1,
        `expected one woken container, found ${wokenList.length}`,
      );
      const sourceRestored = yield* worker.bun<boolean>(
        wokenList[0]!,
        `${SAVED_STATE_PAGE}console.log(JSON.stringify(fs.readFileSync(path.join(page, "index.html"), "utf8").includes("saved-state-recall")));\n`,
      );
      yield* checkFlag(sourceRestored, "the next write lost the private source");

      // Opening the thread focuses its reply box, and a text box's focus starts the
      // session's container (`prewarmContainer`), so it comes after the reads and
      // the write above, which must each find the container stopped.
      yield* goToThreads(page);
      yield* tryPw(
        () =>
          page
            .locator(".lf-fp-thread", {
              hasText: "Saved before the container stopped.",
            })
            .click(),
        "opening saved thread",
      );
      yield* tryPw(
        () =>
          page
            .locator('.lf-fp-view[data-lf-route="thread"]')
            .getByText("Saved before the container stopped.", { exact: true })
            .waitFor({ state: "visible" }),
        "waiting for saved thread text",
      );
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
