/** When a starting page presents and opens interaction: first-draw state answers,
 *  startup fault fallbacks and recovery reloads, form/editable/secret continuity
 *  across reloads and live revisions, runtime-restart reloads, and browser-support
 *  boundaries. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Request, Route } from "playwright/test";
import type * as Checkpoint from "../../../in_page/checkpoint.ts";
import type * as StartupReadiness from "../../../in_page/startup_readiness.ts";
import {
  blurActive,
  openPanelThread,
  openQuestions,
  openThreads,
  pageComment,
  PANEL_THREAD,
  panelField,
  reviseSource,
  saveSource,
  setVisibility,
  storedDrafts,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { setFullTrace } from "../../harness/interaction-log.ts";
import { HELD_WIDGET, HELD_WIDGET_MODULE, QUESTION_PAGE } from "../../harness/pages.ts";
import {
  leafPage,
  LONG_PAGE,
  runLeaf,
  type ServeFixture,
  startServer,
} from "../../harness/serve.ts";
import {
  compose,
  holdMatching,
  holdRoutes,
  openPage,
  PANEL,
  panelView,
  refuse,
  rendered,
  resized,
  roundTrip,
  sending,
  told,
  waitUntilReady,
} from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  drainBrowserErrors,
  httpErrorConsole,
  takeBrowserErrors,
} from "../../harness/watches.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";
import {
  afterWake,
  answerAsAnotherRuntime,
  askedAgain,
  collectErrorTexts,
  holdRuntimeReloadAtLeaf,
  pagePath,
  wakePage,
} from "./helpers.ts";

test.use({ watchShifts: false });

const WAITING = "Leaf couldn’t start. This page reloads when it can.";
const STOPPED = "Leaf couldn’t start. Reload to try again.";
const FAILED_ENTRY_ERRORS = [
  "dynamically imported module",
  "ERR_INTERNET_DISCONNECTED",
  "Loading failed for the module",
  "NetworkError",
  "thrown early",
  "Failed to fetch",
] as const;

const checkpoint = inPage<typeof Checkpoint>("tests/in_page/checkpoint.js");
const startupReadiness = inPage<
  Omit<typeof StartupReadiness, "anchoringIsReady"> & { anchoringIsReady(): boolean }
>("tests/in_page/startup_readiness.js");

type Served = Awaited<ReturnType<ServeFixture>>;

const SHORT_SUGGESTION = leafPage(
  "short suggestion",
  '<h1 id="t">Short</h1><section id="s"><lf-suggestion id="sug"><lf-old><p id="was">Retry twice.</p></lf-old><lf-new><p id="now">Retry three times.</p></lf-new></lf-suggestion><p id="after">The backoff is unchanged either way.</p></section>',
);
const CHART_PAGE = leafPage(
  "charts",
  '<h1 id="t">Charts</h1>' +
    '<lf-chart id="c-bars"><pre>{ariaLabel: "Bars", marks: [Plot.barY([12, 19, 14]), Plot.ruleY([0])]}</pre></lf-chart>' +
    '<lf-chart id="c-rows"><pre>{ariaLabel: "Rows", marks: [Plot.barX([{a: "x", n: 42}, {a: "y", n: 19}], {x: "n", y: "a"})]}</pre></lf-chart>' +
    '<lf-chart id="c-stack"><pre>{ariaLabel: "Stack", marks: [Plot.barY([{w: "w1", k: "a", h: 21}, {w: "w1", k: "b", h: 9}], {x: "w", y: "h", fill: "k"})]}</pre></lf-chart>' +
    '<lf-chart id="c-line"><pre>{ariaLabel: "Line", marks: [Plot.lineY([31, 26, 19])]}</pre></lf-chart>' +
    '<lf-chart id="c-dots"><pre>{ariaLabel: "Dots", marks: [Plot.dot([{x: 1, y: 4}, {x: 2, y: 9}], {x: "x", y: "y"})]}</pre></lf-chart>',
);

const NAME_AND_TOWN =
  '<h1>Form</h1><p><label>Name <input id="who" autocomplete="off"></label></p>' +
  '<p><label>Town <input id="town" autocomplete="off"></label></p><p id="later">Later.</p>';
const EVERY_EDITABLE =
  '<h1>Form</h1><form autocomplete="off"><p><label>Town <input id="town"></label></p>' +
  '<p><label>Name <input name="who"></label></p><button id="go">Go</button></form>' +
  '<div id="notes" contenteditable="true"><p>Notes</p><p>Two</p></div>' +
  "<details><summary>More</summary><p>Inside.</p></details>";
const TYPED_KEPT = "Name: Grace\n\nNotes for Monday\nTwo";
const EARLY_THROW =
  'document.addEventListener("readystatechange", () => { throw new Error("thrown early"); }, {once: true});';
const LINKED_NOTE =
  '<h1>Note</h1><details id="more" open><summary>More</summary><div id="note" contenteditable="true">' +
  '<p><a href="https://example.com/">Original link</a></p><p>red<br>oaks</p><ul><li>one</li><li>two</li></ul><p>on Monday</p></div></details>';
const NOTE_KEPT = "Original link\nred\noaks\none\ntwo\non Monday with Bob";
const RESULT = '<p id="result">The backfill copied 310 million rows.</p>';
const ROWS: Parameters<Served["appendEvent"]>[0] = {
  kind: "comment",
  author: "user",
  revision: 1,
  id: "rows",
  text: "Which rows?",
  anchor: { element: "result" },
};
const ROWS_CARD = '.lf-margin-preview .lf-page-thread[data-lf-thread="rows"]';
const PLAN = '<p><label>Plan <input id="plan" autocomplete="off"></label></p>';

const rewriteTheNote = (s: string) =>
  s.replace("Original link", "Revision two").replace("Monday", "Friday");
const timeOrigin = (page: Page) => page.evaluate(() => performance.timeOrigin);
const expectDraft = (page: Page, value: string) =>
  expect(panelField(page)).toHaveJSProperty("value", value);
const eventsOf = async (served: Served, kind: string) =>
  (await served.readEvents()).filter((e) => e.kind === kind);
const filler = (label: string, count = 40) =>
  Array.from({ length: count }, (_, n) => `<p>${label} ${n}.</p>`).join("");
const reloadReady = async (page: Page) => {
  await page.reload();
  await waitUntilReady(page);
};

async function openLive(
  page: Page,
  serve: ServeFixture,
  body: string,
  options?: Parameters<ServeFixture>[1],
) {
  const source = leafPage("Restarted", body);
  const served = await serve(source, options);
  await openPage(page, served.baseUrl);
  return { served, source };
}

async function editTheNote(page: Page) {
  await page.locator("#note > p").last().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" with Bob");
  await page.getByText("More").click();
}

async function typeEverywhere(page: Page) {
  await page.locator("#town").fill("Paris");
  await page.locator('[name="who"]').fill("Grace");
  await page.locator("#notes p").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" for Monday");
  await blurActive(page);
}

async function typeIntoWho(
  page: Page,
  box: { x: number; y: number; width: number; height: number },
  words: string,
) {
  await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
  await page.keyboard.type(words);
}

async function withDeferredRuntimeReload(
  page: Page,
  served: Served,
  whileDeferred: () => Promise<void>,
  finish: () => Promise<unknown>,
) {
  const unroute = await answerAsAnotherRuntime(page);
  try {
    await afterWake(
      page.waitForResponse((res) => res.url().endsWith("/registry.json")),
      served,
    );
    await whileDeferred();
    await finish();
    await waitUntilReady(page);
  } finally {
    await unroute();
  }
}

async function expectSuggestionFallback(page: Page) {
  await expect(page.getByRole("status")).toContainText("Leaf couldn’t start");
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-presented", "1");
  await expect(page.locator("#sug lf-old")).toBeVisible();
}

async function reloadIntoRevision(page: Page, served: Served, source: string) {
  const response = await page.request.get(`${new URL(page.url()).origin}/api/state`);
  const left = String(
    ((await response.json()) as { active: { revision: number } }).active.revision,
  );
  await response.dispose();
  const route = await page.route("**/api/**", async (r) => {
    if (r.request().headers()["leaf-view-revision"] !== left) await r.fallback();
  });
  try {
    await reviseSource(served, source);
    await reloadReady(page);
  } finally {
    await route.dispose().catch(() => {});
  }
}

/** Answer `route` as a Leaf of another runtime does, and say whether the page took it. */
async function fromAnotherRuntime(route: Route): Promise<boolean> {
  try {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "Leaf-Runtime": "0123456789abcdef" },
    });
    return true;
  } catch {
    await route.abort("failed").catch(() => {});
    return false;
  }
}
async function restartUnderAnotherRuntime(page: Page, served: Served) {
  const unroute = await answerAsAnotherRuntime(page);
  try {
    await afterWake(page.waitForNavigation(), served);
    await waitUntilReady(page);
  } finally {
    await unroute();
  }
}

/** Reload into another runtime, hold the arriving document's requests that `holds`
 *  matches by path while `meanwhile` runs, then reload again: the user does, or Leaf does
 *  on hearing of another runtime still. */
async function reloadTwice(
  page: Page,
  served: Served,
  holds: (path: string) => boolean,
  meanwhile: () => Promise<void>,
  by: "the user" | "Leaf",
) {
  let documents = 0;
  let released = false;
  const held: Route[] = [];
  const arrived = Promise.withResolvers<void>();
  const passOn = (route: Route) => route.continue().catch(() => {});
  const onRequest = (req: Request) => {
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) documents += 1;
  };
  const answer = async (route: Route) => {
    const at = pagePath(route.request().url());
    if (at.startsWith("/api/stream")) return passOn(route);
    if (documents === 0) return fromAnotherRuntime(route);
    if (documents === 1 && holds(at) && !released) {
      held.push(route);
      return arrived.resolve();
    }
    return documents === 1 && by === "Leaf" && (at === "/registry.json" || isApi(at))
      ? fromAnotherRuntime(route)
      : passOn(route);
  };
  page.on("request", onRequest);
  const routes = [
    await page.route("**/api/**", answer),
    await page.route("**/registry.json", answer),
    await page.route("**/leaf.js", answer),
  ];
  try {
    await afterWake(page.waitForNavigation({ waitUntil: "commit" }), served);
    await arrived.promise;
    // No frame comes while the reload holds the old page on screen.
    await page.waitForFunction(() => document.readyState !== "loading", undefined, {
      polling: 100,
    });
    await meanwhile();
    released = true;
    if (by === "the user") {
      await page.reload({ waitUntil: "commit" });
      await Promise.all(held.map(passOn));
    } else {
      await Promise.all([
        page.waitForNavigation({ waitUntil: "commit" }),
        ...held.map(answer),
      ]);
    }
    await waitUntilReady(page);
  } finally {
    page.off("request", onRequest);
    for (const route of routes) await route.dispose().catch(() => {});
  }
}

async function scrollAway(page: Page) {
  await page.mouse.move(400, 300);
  await page.evaluate(() => {
    Object.assign(window, { __lfWheeled: false });
    addEventListener("wheel", () => Object.assign(window, { __lfWheeled: true }), {
      capture: true,
      once: true,
      passive: true,
    });
  });
  await page.mouse.wheel(0, 200);
  await page.waitForFunction(
    () => (window as Window & { __lfWheeled?: boolean }).__lfWheeled === true,
  );
}

async function withFailedEntry(
  page: Page,
  options: {
    readonly replacement?: "starts" | "fails too";
    readonly initialRuntimeReload?: boolean;
    readonly holdSecondWidget?: boolean;
  },
  run: (hooks: {
    readonly probeHeld: Promise<void>;
    readonly releaseProbe: () => void;
    readonly moduleHeld: Promise<void>;
    readonly releaseModule: () => void;
  }) => Promise<void>,
) {
  const replacement = options.replacement ?? "starts";
  let documents = 0;
  // Documents whose `effect-ui.js` load was lost. A document asks for it twice, through its
  // modulepreload link and its import, so count documents rather than requests.
  const failed = new Set<number>();
  const probeHeld = Promise.withResolvers<void>();
  const releaseProbe = Promise.withResolvers<void>();
  const moduleHeld = Promise.withResolvers<void>();
  const releaseModule = Promise.withResolvers<void>();

  const onRequest = (req: Request) => {
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) documents += 1;
  };
  page.on("request", onRequest);
  const loseRoute = await page.route("**/vendor/effect-ui.js", async (route) => {
    if (documents === 1 || replacement === "fails too") {
      failed.add(documents);
      await route.abort("internetdisconnected");
    } else {
      await route.continue();
    }
  });
  const answerHandler = async (route: Route) => {
    const url = route.request().url();
    if (url.includes("/api/stream")) {
      await route.continue().catch(() => {});
      return;
    }
    if (options.initialRuntimeReload && documents === 0) {
      await fromAnotherRuntime(route);
      return;
    }
    if (documents === 1 && pagePath(url) === "/registry.json") {
      probeHeld.resolve();
      await releaseProbe.promise;
    }
    await route.continue().catch(() => {});
  };
  const apiRoute = options.initialRuntimeReload
    ? await page.route("**/api/**", answerHandler)
    : null;
  const regRoute = await page.route("**/registry.json", answerHandler);
  const modRoute = options.holdSecondWidget
    ? await page.route(HELD_WIDGET_MODULE, async (route) => {
        if (documents === 2) {
          moduleHeld.resolve();
          await releaseModule.promise;
        }
        await route.continue().catch(() => {});
      })
    : null;

  try {
    await run({
      probeHeld: probeHeld.promise,
      releaseProbe: () => releaseProbe.resolve(),
      moduleHeld: moduleHeld.promise,
      releaseModule: () => releaseModule.resolve(),
    });
  } finally {
    releaseProbe.resolve();
    releaseModule.resolve();
    page.off("request", onRequest);
    if (!page.isClosed()) {
      await loseRoute.dispose().catch(() => {});
      await apiRoute?.dispose().catch(() => {});
      await regRoute.dispose().catch(() => {});
      await modRoute?.dispose().catch(() => {});
    }
  }
  expect([...failed]).toEqual(replacement === "starts" ? [1] : [1, 2]);
  drainBrowserErrors(page, ...FAILED_ENTRY_ERRORS);
}

async function recoverFromFailedEntry(
  page: Page,
  replacement: "starts" | "fails too",
  meanwhile: () => Promise<void>,
) {
  await withFailedEntry(page, { replacement }, async ({ probeHeld, releaseProbe }) => {
    await page.reload({ waitUntil: "commit" });
    await probeHeld;
    await expect(page.getByText(WAITING)).toBeVisible();
    await meanwhile();
    await Promise.all([
      page.waitForNavigation({ waitUntil: "commit" }),
      Promise.resolve().then(releaseProbe),
    ]);
    if (replacement === "starts") {
      await waitUntilReady(page);
    } else {
      await page.waitForFunction(() =>
        document.documentElement.hasAttribute("data-lf-startup-error"),
      );
      await expect(page.getByText(STOPPED)).toBeVisible();
    }
  });
}

async function reloadHeldByLeaf(
  page: Page,
  served: Served,
  onDoc: (route: Route) => Promise<void>,
) {
  await page.evaluate(() => {
    addEventListener("pagehide", () =>
      sessionStorage.setItem(
        "lf-test-left",
        (document.getElementById("who") as HTMLInputElement).value,
      ),
    );
  });
  const unrouteRuntime = await answerAsAnotherRuntime(page);
  const docHeld = Promise.withResolvers<void>();
  const docRoute = await page.route("**/*", async (route) => {
    if (
      route.request().isNavigationRequest() &&
      route.request().frame() === page.mainFrame()
    ) {
      docHeld.resolve();
      await onDoc(route);
    } else {
      await route.fallback();
    }
  });
  await wakePage(served);
  await docHeld.promise;
  return async () => {
    if (!page.isClosed()) {
      await docRoute.dispose().catch(() => {});
      await unrouteRuntime();
    }
  };
}

async function runMakeAgain(
  page: Page,
  served: Served,
  env: NodeJS.ProcessEnv,
  duringRestart: () => Promise<void>,
  afterRestart: () => Promise<void>,
) {
  const port = Number(new URL(served.baseUrl).port);
  const cleanup: Array<() => Promise<void>> = [];
  try {
    expect(takeBrowserErrors(page), "unexpected problems before restart").toEqual([]);
    await served.stop();
    fs.renameSync(
      served.pageDir,
      path.join(
        path.dirname(served.pageDir),
        `aside-${crypto.randomBytes(4).toString("hex")}`,
      ),
    );
    await runLeaf(["page", "init", "--no-packages", served.pageDir], env);
    fs.writeFileSync(
      path.join(served.pageDir, "index.html"),
      LONG_PAGE.replace("</main>", "<p>Made again.</p></main>"),
      "utf8",
    );
    await runLeaf(["page", "publish", served.pageDir, "--text", "made again"], env);
    const unroute = await answerAsAnotherRuntime(page);
    const next = await startServer(served.pageDir, env, "persistent", port);
    cleanup.push(unroute, next.stop);
    await duringRestart();
    await expect(page.getByText("Made again.")).toBeAttached();
    await waitUntilReady(page);
    takeBrowserErrors(page);
    await afterRestart();
    await page.close();
  } finally {
    for (const fn of cleanup) await fn();
  }
}

const readAllFiles = (dir: string) =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => fs.readFileSync(path.join(entry.parentPath, entry.name), "utf8"))
    .join("");

test("startup succeeds with blocked storage and zero-height reopened draft", async ({
  browser,
  serve,
}) => {
  await test.step("refusing storage and cookies does not block startup", async () => {
    const served = await serve(SHORT_SUGGESTION);
    const page = await browser.newPage();
    await page.addInitScript(
      "for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, { configurable: true, get() { throw new DOMException('blocked', 'SecurityError'); } });" +
        "Object.defineProperty(Document.prototype, 'cookie', { configurable: true, get() { return ''; }, set() {} });",
    );
    await openPage(page, served.url);
    await expect(page.locator("main")).toBeVisible();
    const scope = await page.locator("html").getAttribute("data-lf-page-scope");
    expect(await startupReadiness.call("keptForTheTab", page, "refused")).toEqual({
      before: null,
      after: 1,
      where: { store: "session", key: `${scope}refused` },
    });
    await expect(page.locator(PANEL)).toHaveAttribute("data-lf-rest", "row");
    await page.locator("body").focus();
    await page.keyboard.press(".");
    await expect(page.locator(PANEL)).toHaveAttribute("data-lf-rest", "mark");
    await setVisibility(page, "hidden", "visible");
    await expect(page.locator(PANEL)).toHaveAttribute("data-lf-rest", "mark");
  });

  await test.step("page goes live though reopened draft has no room", async () => {
    const served = await serve(LONG_PAGE);
    const page = await openPage(await browser.newPage(), served.baseUrl);
    await compose(page, "#p0");
    await writeField(page.locator(".lf-response-control"), "Half a thought");
    await storedDrafts(page);
    await page.setViewportSize({ width: 1200, height: 8 });
    await page.reload();
    await expect(page.locator("body")).toHaveAttribute("data-lf-presented", "1");
    const box = page.locator(".lf-anchored-comment-box");
    await expect(box).toHaveCount(1);
    await expect(box).not.toHaveAttribute("data-lf-placement", /.+/);

    await served.appendEvent({
      kind: "comment",
      author: "agent",
      agent: "Claude",
      revision: 1,
      text: "The agent's note",
      anchor: { element: "p1" },
    });
    await told(page);
    await expect(
      page.locator('.lf-margin-marker[data-lf-kinds~="comment"]'),
    ).toHaveCount(1);

    await resized(page, 1200, 900);
    const field = page.locator(".lf-anchored-comment-box .lf-response-control");
    await expect(field).toBeFocused();
    await expect(field).toHaveJSProperty("value", "Half a thought");
  });
});

test("first-draw widgets show recorded answers, take immediate presses, and fire lf-page-interface", async ({
  browser,
  serve,
}) => {
  await test.step("widget first draws the answer its page already holds", async () => {
    const served = await serve(
      leafPage(
        "Recorded",
        '<lf-group id="recorded-question" label="Which color?"><h2>Which color?</h2>' +
          '<lf-options id="recorded"><lf-option id="recorded-a">Red</lf-option><lf-option id="recorded-b">Blue</lf-option></lf-options></lf-group>',
      ),
    );
    await served.postEvent({
      kind: "action",
      revision: 1,
      widget: "recorded",
      verb: "choose",
      detail: { value: ["recorded-b"] },
    });
    const page = await browser.newPage();
    await page.addInitScript(() => {
      const states: string[] = [];
      Object.assign(window, { __lfPickStates: states });
      new MutationObserver(() => {
        const shown = document
          .querySelector("#recorded-b .lf-pick")
          ?.getAttribute("aria-checked");
        if (shown != null && states.at(-1) !== shown) states.push(shown);
      }).observe(document, { subtree: true, childList: true, attributes: true });
    });
    await holdRoutes(page, "**/widgets/lf-options.js", async (held) => {
      await page.goto(served.url, { waitUntil: "commit" });
      await held;
      await page.waitForFunction(() => document.body.hasAttribute("data-lf-reading"));
    });
    await waitUntilReady(page);
    await expect(page.locator("#recorded-b .lf-pick")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(
      await page.evaluate(
        () => (window as Window & { __lfPickStates?: string[] }).__lfPickStates,
      ),
    ).toEqual(["true"]);
  });

  await test.step("option pressed as it first draws is recorded", async () => {
    const served = await serve(
      leafPage(
        "Pressed",
        '<lf-group id="pressed-question" label="Which color?"><h2>Which color?</h2>' +
          '<lf-options id="pressed"><lf-option id="pressed-a">Red</lf-option><lf-option id="pressed-b">Blue</lf-option></lf-options></lf-group>',
      ),
    );
    const page = await browser.newPage();
    await page.goto(served.url, { waitUntil: "commit" });
    const pick = page.locator("#pressed-b .lf-pick");
    await pick.waitFor({ state: "attached" });
    await pick.dispatchEvent("click");
    await roundTrip(page);
    expect(
      (await eventsOf(served, "action"))
        .filter((e) => e["widget"] === "pressed")
        .map((e) => (e["detail"] as { value: string[] }).value),
    ).toEqual([["pressed-b"]]);
    await waitUntilReady(page);
    await expect(pick).toHaveAttribute("aria-checked", "true");
  });

  const ifaceScript =
    "<script>window.heardInterface = []; document.addEventListener('lf-page-interface', () => {" +
    " const tally = document.querySelector('lf-tally');" +
    " window.heardInterface.push({ upgraded: document.body.dataset.lfUpgraded === '1', tally: tally ? !tally.inert : null });" +
    "});</script>";
  for (const [id, body, hasWidget] of [
    ["no-widget", "<h1>Plain words</h1><p>No widget stands on this page.</p>", false],
    [
      "widget",
      '<h1>A tally</h1><section id="queue"><p>Words.</p></section><lf-tally id="tally" for="queue"></lf-tally>',
      true,
    ],
  ] as const) {
    await test.step(`lf-page-interface fires once drawn (${id})`, async () => {
      const page = await browser.newPage();
      await openLive(page, serve, ifaceScript + body);
      await page.waitForFunction(
        () =>
          ((window as Window & { heardInterface?: unknown[] }).heardInterface?.length ??
            0) > 0,
      );
      expect(
        await page.evaluate(
          () => (window as Window & { heardInterface?: unknown[] }).heardInterface,
        ),
      ).toEqual([{ upgraded: false, tally: hasWidget ? true : null }]);
    });
  }
});

test("visual comment controls wait for all charts and report invalid visual part ids", async ({
  browser,
  serve,
}) => {
  await test.step("visual comments arrive only once every chart has drawn", async () => {
    const served = await serve(CHART_PAGE);
    const page = await browser.newPage();
    await page.addInitScript(
      "window.__lfVisualActionInsertions = []; new MutationObserver(rs => { for (const r of rs) for (const n of r.addedNodes) {" +
        " if (!(n instanceof Element)) continue;" +
        " for (const _ of [...(n.matches('.lf-visual-actions') ? [n] : []), ...n.querySelectorAll('.lf-visual-actions')])" +
        " window.__lfVisualActionInsertions.push(!document.querySelector('lf-chart:not([data-lf-rendered])'));" +
        "} }).observe(document, { childList: true, subtree: true });",
    );
    await openPage(page, served.url);
    await expect(page.locator("lf-chart[data-lf-rendered]")).toHaveCount(5);
    await expect(page.locator(".lf-visual-actions")).toHaveCount(5);
    const insertions = await page.evaluate(
      () =>
        (window as Window & { __lfVisualActionInsertions?: boolean[] })
          .__lfVisualActionInsertions ?? [],
    );
    expect(insertions.length).toBeGreaterThan(0);
    expect(insertions.every(Boolean)).toBe(true);
  });

  await test.step("invalid visual part ids report package error without presenting", async () => {
    const served = await serve(
      leafPage(
        "registered visual parts",
        '<h1 id="title">Registered visual parts</h1><lf-test-visual id="visual" outer-part="two words"></lf-test-visual>',
      ),
      {
        files: {
          "page/registry.json": JSON.stringify({
            "lf-test-visual": {
              description: "Generic rendered visual.",
              attributes: {
                properties: {
                  staged: { type: "boolean" },
                  "outer-part": { type: "string" },
                },
                required: ["id"],
              },
              content: "empty",
              visual: { prefixes: ["out", "inn", "htm"] },
              example: '<lf-test-visual id="visual"></lf-test-visual>',
            },
          }),
          "page/widgets/lf-test-visual.js": widgetFixture("visual-fixture"),
        },
      },
    );
    const page = await browser.newPage();
    await Promise.all([
      page.waitForEvent("console", (msg) =>
        msg.text().includes("page failed to start"),
      ),
      page.goto(askedAgain(served.url), { waitUntil: "load" }),
    ]);
    await expect(panelField(page)).toHaveAttribute("placeholder", /reload/);
    await served.appendEvent({
      kind: "comment",
      author: "agent",
      agent: "Claude",
      revision: 1,
      text: "The agent's note",
    });
    await expect(page.locator(".lf-live")).toContainText("The agent's note");
    await expect(panelField(page)).toHaveAttribute("placeholder", /reload/);
    await expect(page.locator("body")).not.toHaveAttribute("data-lf-presented", "1");
    await consumeBrowserErrors(page, "Visual part 1 has no single-token id");
  });
});

test("post-body markup and inline document.write no-op keep pages working", async ({
  browser,
  serve,
}) => {
  await test.step("markup and script written after </body> show and revise cleanly", async () => {
    const source = (foot: string) =>
      leafPage(
        "After",
        '<p id="words">Words.</p><template id="held">Held</template>',
      ).replace(
        "</body>\n",
        `</body>\n<footer id="foot">${foot}</footer><script>window.found = !!document.getElementById('words')</script>\n`,
      );
    const served = await serve(source("First foot"));
    const page = await openPage(await browser.newPage(), served.baseUrl);
    const foot = page.locator("body > #foot");
    await expect(foot).toHaveText("First foot");
    expect(
      await page.evaluate(() => (window as Window & { found?: boolean }).found),
    ).toBe(true);
    await saveSource(served, page, source("Second foot"));
    await expect(foot).toHaveText("Second foot");
    await expect(page.locator("#words")).toHaveText("Words.");
  });

  await test.step("inline classic script calling document.write leaves page intact", async () => {
    const served = await serve(
      leafPage("No write wipe", '<p id="words">Words.</p>').replace(
        "</main>",
        "</main><script>document.write('<p id=\"written\">wiped</p>'); window.afterWrite = true;</script>",
      ),
    );
    const page = await openPage(await browser.newPage(), served.url);
    expect(
      await page.evaluate(
        () => (window as Window & { afterWrite?: boolean }).afterWrite,
      ),
    ).toBe(true);
    await expect(page.locator("#words")).toHaveText("Words.");
    await expect(page.locator("#written")).toHaveCount(0);
    await expect(page.locator(".lf-chrome").first()).toBeAttached();
    await consumeBrowserErrors(page, "asynchronously-loaded external script");
  });
});

test("older browser without URL.parse is told what starts Leaf without booting", async ({
  browser,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.addInitScript(() => {
    Reflect.deleteProperty(URL, "parse");
  });
  const booted: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/registry.json")) booted.push(req.url());
  });
  for (const address of [served.url, served.url.split("?")[0]!]) {
    await page.goto(address, { waitUntil: "load" });
    const notice = page.getByRole("status");
    await expect(notice).toContainText("This browser is too old for Leaf");
    await expect(notice.getByRole("button")).toHaveCount(0);
    await expect(page.locator("#mounts-p")).toBeVisible();
    expect(booted).toEqual([]);
    await expect(page.locator(PANEL)).toHaveCount(0);
  }
});

test("page whose state the server cannot read opens as written and recovers once readable", async ({
  browser,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "bracket",
    verb: "choose",
    detail: { value: ["br-steel"] },
  });
  const eventsPath = path.join(served.pageDir, "events.jsonl");
  const validEvents = fs.readFileSync(eventsPath);
  fs.appendFileSync(eventsPath, '{"kind":"action","author":"user"}\n');

  const page = await browser.newPage();
  const eventPosts: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/event")) eventPosts.push(req.url());
  });
  try {
    await page.goto(served.url, { waitUntil: "load" });
    await expect(page.locator(".lf-fp-icon")).toHaveAttribute(
      "aria-label",
      /Hit a problem/,
    );
    await expect(page.locator("#mounts-p")).toBeVisible();
    await page.locator("#br-cedar .lf-pick").dispatchEvent("click");
    await expect(page.locator("#bracket .lf-pick[aria-checked=true]")).toHaveCount(0);
    await consumeBrowserErrors(page, httpErrorConsole(500));
    expect(eventPosts).toEqual([]);
  } finally {
    fs.writeFileSync(eventsPath, validEvents);
    served.nudge();
  }
  await expect(page.locator("#br-steel .lf-pick")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await waitUntilReady(page);
  expect(await eventsOf(served, "action")).toHaveLength(1);
  drainBrowserErrors(page, httpErrorConsole(500));
});

test("startup faults leave authored content readable and report the first fault", async ({
  browser,
  serve,
}) => {
  await test.step("empty registry keeps authored page readable with status", async () => {
    const served = await serve(SHORT_SUGGESTION);
    await served.postEvent({
      kind: "action",
      revision: 1,
      widget: "sug",
      verb: "decide",
      detail: { outcome: "accept" },
    });
    const page = await browser.newPage();
    await page.route("**/registry.json", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: "{}" }),
    );
    await Promise.all([
      page.waitForEvent("console", (msg) =>
        msg.text().includes("page failed to start"),
      ),
      page.goto(askedAgain(served.url), { waitUntil: "load" }),
    ]);
    await expectSuggestionFallback(page);
    await expect(page.getByRole("status")).toBeVisible();
    expect(
      await page.evaluate(() => getComputedStyle(document.body, "::after").content),
    ).toBe("none");
    await consumeBrowserErrors(page, (p) =>
      /page failed to start: .*\bidentity\b/.test(
        String(p.values["text"] ?? "").split("\n")[0] ?? "",
      ),
    );
  });

  await test.step("unreadable carried first answer leaves page readable and logs fault", async () => {
    const served = await serve(SHORT_SUGGESTION);
    const page = await browser.newPage();
    await page.route("**/*", async (route) => {
      if (
        route.request().isNavigationRequest() &&
        route.request().frame() === page.mainFrame()
      ) {
        const response = await route.fetch();
        const body = (await response.text()).replace(
          /(<script[^>]*data-lf-initial-state[^>]*>)[\s\S]*?(<\/script>)/,
          "$1not-json$2",
        );
        await route.fulfill({ response, body });
      } else {
        await route.fallback();
      }
    });
    await Promise.all([
      page.waitForEvent("console", (msg) =>
        msg.text().includes("page failed to start"),
      ),
      page.goto(askedAgain(served.url), { waitUntil: "load" }),
    ]);
    const malformedWords = await page.evaluate(() => {
      try {
        JSON.parse("not-json");
        return "";
      } catch (error) {
        return (error as Error).message;
      }
    });
    await expectSuggestionFallback(page);
    await expect
      .poll(async () =>
        (await eventsOf(served, "error")).some((e) =>
          String(e["text"] ?? "").includes(malformedWords),
        ),
      )
      .toBe(true);
    await consumeBrowserErrors(page, malformedWords, "page failed to start");
  });

  const shared = await serve(SHORT_SUGGESTION);

  await test.step("broken root module leaves authored document readable", async () => {
    const page = await browser.newPage();
    await page.route("**/leaf.js", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/javascript",
        body: "export const boot = null; throw new Error('root module failed')",
      }),
    );
    await page.goto(shared.url, { waitUntil: "load" });
    await consumeBrowserErrors(page, "root module failed");
    await expect(page.locator("main")).toBeVisible();
    await expect(page.locator("h1")).toHaveText("Short");
    expect(
      await page.evaluate(() => getComputedStyle(document.body, "::after").content),
    ).toBe("none");
  });

  await test.step("first startup fault names the page and later faults leave it alone", async () => {
    const page = await browser.newPage();
    await page.route("**/leaf.js", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/javascript",
        body:
          "export const boot = () => {}; for (const word of ['first fault', 'first fault', 'later fault']) setTimeout(() => { throw new Error(word); });" +
          " setTimeout(() => { window.dispatchEvent(new CustomEvent('lf-startup-failed', { detail: { reason: 'declared fault' } })); window.faulted = true; });",
      }),
    );
    await page.goto(askedAgain(shared.url), { waitUntil: "load" });
    await page.waitForFunction(() =>
      Boolean((window as Window & { faulted?: boolean }).faulted),
    );
    const root = page.locator("html");
    await expect(root).toHaveAttribute("data-lf-startup-error", /first fault/);
    expect(await startupReadiness.call("startupFault", page)).toBe("first fault");
    await expect(root).not.toHaveAttribute("data-lf-interactive", "");
    const seen = await collectErrorTexts(
      page,
      ["Error: first fault", "Error: later fault"],
      3,
    );
    expect(seen.map((e) => e.firstLine)).toEqual([
      expect.stringContaining("Error: first fault"),
      expect.stringContaining("Error: first fault"),
      expect.stringContaining("Error: later fault"),
    ]);
  });

  await test.step("boot failing after an await names the startup fault", async () => {
    const page = await browser.newPage();
    await page.route("**/registry.json", refuse);
    await page.goto(askedAgain(shared.url), { waitUntil: "load" });
    const unread = /Failed to fetch|NetworkError/;
    await expect(page.locator("html")).toHaveAttribute("data-lf-startup-error", unread);
    expect(await startupReadiness.call("startupFault", page)).toMatch(unread);
    await consumeBrowserErrors(page, "Failed to fetch", "NetworkError");
  });
});

test("failed entry locks editing, preserves copyable carried words, and recovers on reload", async ({
  browser,
  serve,
}) => {
  const editableServed = await serve(leafPage("Restarted", EVERY_EDITABLE));

  await test.step("failed entry reads and opens disclosures but blocks typing until recovery", async () => {
    const page = await openPage(await browser.newPage(), editableServed.baseUrl);
    await recoverFromFailedEntry(page, "starts", async () => {
      await expect(page.locator("#town")).toBeDisabled();
      await expect(page.locator('[name="who"]')).toBeDisabled();
      await expect(page.locator("#go")).toBeDisabled();
      await expect(page.locator("#notes")).toHaveJSProperty("isContentEditable", false);
      await page.getByText("More").click();
      await expect(page.locator("details")).toHaveJSProperty("open", true);
      await page.locator("h1").selectText();
      expect(await page.evaluate(() => getSelection()?.toString())).toBe("Form");
    });
    await expect(page.locator("#town")).toBeEditable();
    await expect(page.locator("#notes")).toHaveJSProperty("isContentEditable", true);
  });

  await test.step("early error before failed entry keeps page locked and carried words visible", async () => {
    const page = await browser.newPage();
    await page.addInitScript(EARLY_THROW);
    await openPage(page, editableServed.baseUrl);
    await page.locator("#town").fill("Paris");
    await recoverFromFailedEntry(page, "starts", async () => {
      await expect(page.locator("#town")).toBeDisabled();
      await expect(page.locator("#notes")).toHaveJSProperty("isContentEditable", false);
      const kept = page.locator("label[data-lf-runtime] textarea");
      await expect(kept).toHaveCount(1);
      await expect(kept).toHaveValue("Town: Paris");
    });
    await expect(page.locator("#town")).toHaveValue("Paris");
  });

  await test.step("contenteditable body locks on failure and Reload button triggers navigation", async () => {
    const served = await serve(
      leafPage("Restarted", "<h1>Notes</h1><p>One</p>").replace(
        "<body",
        '<body contenteditable="true"',
      ),
    );
    const page = await openPage(await browser.newPage(), served.baseUrl);
    await page.route("**/vendor/effect-ui.js", (route) =>
      route.abort("internetdisconnected"),
    );
    await page.route("**/registry.json", async (route) => {
      if (pagePath(route.request().url()) !== "/registry.json") await route.continue();
    });
    await page.reload({ waitUntil: "commit" });
    const notice = page.getByText(WAITING);
    await expect(notice).toHaveJSProperty("isContentEditable", false);
    await expect(page.locator("body")).toHaveJSProperty("isContentEditable", false);
    await page.unroute("**/vendor/effect-ui.js");
    await Promise.all([
      page.waitForNavigation({ waitUntil: "commit" }),
      notice.getByRole("button", { name: "Reload" }).click(),
    ]);
    await waitUntilReady(page);
    drainBrowserErrors(page, ...FAILED_ENTRY_ERRORS);
  });

  for (const replacement of ["starts", "fails too"] as const) {
    await test.step(`carried words stay copyable across failed entry (${replacement})`, async () => {
      const page = await openPage(await browser.newPage(), editableServed.baseUrl);
      await typeEverywhere(page);
      const kept = page.locator("label[data-lf-runtime] textarea");
      const shown = `Town: Paris\n\n${TYPED_KEPT}`;
      await recoverFromFailedEntry(page, replacement, () =>
        expect(kept).toHaveValue(shown),
      );
      if (replacement === "fails too") {
        await expect(kept).toHaveValue(shown);
      } else {
        await expect(page.locator("#town")).toHaveValue("Paris");
        await expectDraft(page, TYPED_KEPT);
      }
    });
  }

  await test.step("recovery reloads cleanly when sessionStorage is refused and nothing was typed", async () => {
    const served = await serve(leafPage("Restarted", NAME_AND_TOWN));
    const page = await browser.newPage();
    await page.addInitScript(
      "Object.defineProperty(window, 'sessionStorage', { configurable: true, get() { throw new DOMException('blocked', 'SecurityError'); } });",
    );
    await openPage(page, served.baseUrl);
    await recoverFromFailedEntry(page, "starts", async () => {});
    await expect(page.locator("#who")).toHaveValue("");
  });
});

test("words typed before the root fails come back after its reload", async ({
  browser,
  serve,
}) => {
  const served = await serve(leafPage("Restarted", EVERY_EDITABLE));
  const context = await browser.newContext();
  await context.route(/(?<!\/runtime)\/leaf\.js/, async (route) => {
    const body = await (await route.fetch()).text();
    // The root's view spreads the authored nodes it draws. The runtime is minified, so
    // the rewrite finds that spread by the property names, which minifying keeps.
    const drawn = /\.\.\.([\w$]+)\(([\w$]+),\s*\2\.reads\.nodes\)/g;
    expect(body.match(drawn)).toHaveLength(1);
    const failing = body.replace(
      drawn,
      '...(globalThis.lfFailRoot ? (() => { throw new Error("the root fails"); })() : $1($2, $2.reads.nodes))',
    );
    await route.fulfill({
      body: failing,
      headers: { "content-type": "text/javascript; charset=utf-8" },
    });
  });
  const page = await openPage(await context.newPage(), served.baseUrl);
  await typeEverywhere(page);
  await page.evaluate(() => Object.assign(globalThis, { lfFailRoot: true }));
  await Promise.all([
    page.waitForNavigation(),
    served.publish(
      2,
      leafPage("Restarted", EVERY_EDITABLE.replace("Inside.", "Revised.")),
      "Revise",
    ),
  ]);
  await waitUntilReady(page);
  drainBrowserErrors(
    page,
    ...["Paris", "Grace", "Notes for MondayTwo"].map((words) => ({
      code: "words-left-screen",
      words,
    })),
  );
  await expect(page.locator("details p")).toHaveText("Revised.");
  await expect(page.locator("#town")).toHaveValue("Paris");
  await expect(page.locator('[name="who"]')).toHaveValue("");
  await expectDraft(page, TYPED_KEPT);
});

test("reloads preserve select choices, form resets, slider silence, named-body defaults, and what scripts start fields with", async ({
  page,
  serve,
}) => {
  await test.step("tab reloads into restarted runtime carrying single and multi-select choices", async () => {
    const { served } = await openLive(
      page,
      serve,
      '<h1>Form</h1><form autocomplete="off"><p><label>Name <input id="who"></label></p>' +
        '<p><label>Plan <select id="plan"><option>Starter</option><option>Team</option><option>Scale</option></select></label></p>' +
        '<p><label>Days <select id="days" multiple><option>Mon</option><option selected>Tue</option><option>Wed</option></select></label></p></form>',
    );
    await page.evaluate(() => Object.assign(window, { lfSameDocument: true }));
    await page.locator("#who").fill("Ada");
    await page.locator("#plan").selectOption("Team");
    await page.locator("#days").selectOption(["Mon", "Wed"]);
    await blurActive(page);
    await restartUnderAnotherRuntime(page, served);
    expect(
      await page.evaluate(
        () => (window as Window & { lfSameDocument?: boolean }).lfSameDocument ?? null,
      ),
    ).toBeNull();
    await expect(page.locator("#who")).toHaveValue("Ada");
    await expect(page.locator("#plan")).toHaveValue("Team");
    await expect(page.locator("#days")).toHaveValues(["Mon", "Wed"]);
  });

  await test.step("words a page script writes over as it starts join the page draft", async () => {
    const { served } = await openLive(
      page,
      serve,
      '<h1>Form</h1><p><label>Name <input id="who" autocomplete="off"></label></p><script>0</script>' +
        "<script>document.getElementById('who').value = 'initial'</script>",
    );
    await expect(page.locator("#who")).toHaveValue("initial");
    await page.locator("#who").fill("Ada");
    await blurActive(page);
    await restartUnderAnotherRuntime(page, served);
    await expect(page.locator("#who")).toHaveValue("initial");
    await expectDraft(page, "Name: Ada");
  });

  await test.step("reload keeps form reset and ignores moved slider in page draft", async () => {
    await openLive(
      page,
      serve,
      '<h1>Form</h1><form><label>Ticked <input id="tick" type="checkbox"></label> <button type="reset">Reset</button></form>' +
        '<p><label>Count <input type="range" name="count" min="0" max="100" value="50"></label></p>',
    );
    const tick = page.locator("#tick");
    await tick.check();
    await page.getByLabel("Count").focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByLabel("Count")).toHaveValue("51");
    await reloadReady(page);
    await expect(tick).toBeChecked();
    await expectDraft(page, "");
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(tick).not.toBeChecked();
    await reloadReady(page);
    await expect(tick).not.toBeChecked();
  });

  await test.step("reload into revision takes new defaults when body has an id", async () => {
    const source = leafPage(
      "Restarted",
      '<h1>Form</h1><p><label>Plan <input name="plan" value="Starter"></label></p>',
    ).replace("<body", '<body id="main-body"');
    const served = await serve(source);
    await openPage(page, served.baseUrl);
    await reloadIntoRevision(
      page,
      served,
      source.replace('value="Starter"', 'value="Team"'),
    );
    await expect(page.getByLabel("Plan")).toHaveValue("Team");
  });
});

test("page scripts hear restored inputs across reloads regardless of order or overwrite policy", async ({
  page,
  serve,
}) => {
  const fields = [
    '<p><label>Letter <textarea id="letter"></textarea></label></p>',
    '<p><label>Hours <input id="hours" type="range" min="1" max="9" value="3"></label> <output id="cost">€60</output></p>',
  ] as const;
  for (const letterFirst of [true, false]) {
    for (const minds of [true, false]) {
      await test.step(`letterFirst=${String(letterFirst)} minds=${String(minds)}`, async () => {
        await openLive(
          page,
          serve,
          `<h1>Carers</h1>${(letterFirst ? fields : [fields[1], fields[0]]).join("")}<script>
let rewritten = false;
const letter = document.getElementById("letter"), hours = document.getElementById("hours");
const write = () => { if (!rewritten || !${String(minds)}) letter.value = \`Please come for \${hours.value} hours.\`; };
document.body.addEventListener("input", ({ target }) => {
  if (target === letter) rewritten = true;
  if (target !== hours) return;
  document.getElementById("cost").textContent = \`€\${hours.value * 20}\`;
  write();
});
if (!letter.value) write();</script>`,
        );
        const [letter, hours, cost] = [
          page.locator("#letter"),
          page.locator("#hours"),
          page.locator("#cost"),
        ];
        for (const [value, euros, touched] of [
          [4, "€80", true],
          [5, "€100", true],
          [5, "€100", false],
        ] as const) {
          if (touched) await hours.press("ArrowRight");
          if (touched && (value === 4 || !minds))
            await letter.fill("Mornings only, please.");
          await expect(letter).toHaveValue("Mornings only, please.");
          await reloadReady(page);
          await expect(hours).toHaveValue(String(value));
          await expect(cost).toHaveText(euros);
          await expect(letter).toHaveValue("Mornings only, please.");
        }
      });
    }
  }
});

test("an edit in a form for the picked item never lands on the item a reload starts on", async ({
  page,
  serve,
}) => {
  const { served, source } = await openLive(
    page,
    serve,
    `<h1>Repair day</h1><button id="pick-callum">Callum</button><h2 id="who"></h2>
<p><label>Start <input id="start" autocomplete="off"></label></p>
<p><label>Notes <textarea id="notes"></textarea></label></p>
<p><label>State <select id="state"><option>To do</option><option>Done</option></select></label></p>
<ul><li id="hal"></li><li id="callum"></li></ul><script>
const jobs = { hal: { start: "8:30", notes: "", state: "To do" }, callum: { start: "14:00", notes: "", state: "To do" } };
const field = (key) => document.getElementById(key);
let picked;
const list = (who) => { field(who).textContent = Object.values(jobs[who]).join(", "); };
const pick = (who) => {
  picked = who;
  field("who").textContent = who;
  for (const key in jobs[who]) field(key).value = jobs[who][key];
};
field("pick-callum").addEventListener("click", () => pick("callum"));
document.body.addEventListener("input", ({ target }) => {
  if (!(target.id in jobs[picked])) return;
  jobs[picked][target.id] = target.value;
  list(picked);
});
pick("hal");
list("hal");
list("callum");</script>`,
  );
  const kept: string[] = [];
  for (const arrives of ["by a reload", "by a revision"] as const) {
    await test.step(arrives, async () => {
      await page.locator("#pick-callum").click();
      await page.locator("#start").fill("15:00");
      await page.locator("#notes").fill("Bring a ladder");
      await page.locator("#state").focus();
      await page.keyboard.press("D");
      await expect(page.locator("#callum")).toHaveText("15:00, Bring a ladder, Done");
      await blurActive(page);
      if (arrives === "by a reload") await reloadReady(page);
      else
        await reloadIntoRevision(
          page,
          served,
          source.replace("Repair day", "Hall repair day"),
        );
      await expect(page.locator("#hal")).toHaveText("8:30, , To do");
      await expect(page.locator("#who")).toHaveText("hal");
      await expect(page.locator("#start")).toHaveValue("8:30");
      await expect(page.locator("#notes")).toHaveValue("");
      await expect(page.locator("#state")).toHaveValue("To do");
      kept.push("Start: 15:00", "Notes: Bring a ladder");
      await expectDraft(page, kept.join("\n\n"));
    });
  }
});

test("shorter correction carried across reload joins the page draft", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Restarted", EVERY_EDITABLE));
  await openPage(page, served.baseUrl);
  const name = page.locator('input[name="who"]');
  for (const words of ["Anna", "Ann"]) {
    await name.fill(words);
    await blurActive(page);
    await reloadReady(page);
  }
  await expectDraft(page, "Name: Anna\n\nName: Ann");
});

test("rewritten editable boxes show author words and move user edits to the page draft", async ({
  page,
  serve,
}) => {
  for (const mode of ["reload", "live"] as const) {
    for (const edits of [false, true]) {
      await test.step(`${mode} into rewritten box (edits=${String(edits)})`, async () => {
        const { served, source } = await openLive(
          page,
          serve,
          mode === "live" ? `<section id="part">${LINKED_NOTE}</section>` : LINKED_NOTE,
        );
        if (edits) await editTheNote(page);
        const next = rewriteTheNote(source);
        if (mode === "live") {
          await saveSource(
            served,
            page,
            next
              .replace('<section id="part">', '<article id="part">')
              .replace("</section>", "</article>"),
          );
        } else {
          await reloadIntoRevision(page, served, next);
        }
        await expect(page.locator("#note > p")).toHaveText([
          "Revision two",
          "redoaks",
          "on Friday",
        ]);
        await expectDraft(page, edits ? NOTE_KEPT : "");
      });
    }
  }

  await test.step("revision around active editable keeps words and caret", async () => {
    const { served, source } = await openLive(
      page,
      serve,
      '<h1>Notes</h1><div id="notes" contenteditable="true"><p>Notes</p><p>Two</p></div><p id="after">After.</p>',
    );
    await page.locator("#notes p").first().click();
    await page.keyboard.press("End");
    await page.keyboard.type(" for Monday");
    await saveSource(served, page, source.replace("After.", "After, revised."));
    await expect(page.locator("#after")).toHaveText("After, revised.");
    await expect(page.locator("#notes p")).toHaveText(["Notes for Monday", "Two"]);
    await expect(page.locator("#notes")).toBeFocused();
    expect(await page.evaluate(() => getSelection()?.anchorOffset)).toBe(
      "Notes for Monday".length,
    );
    await page.keyboard.type("!");
    await expect(page.locator("#notes p").first()).toHaveText("Notes for Monday!");
    await expectDraft(page, "");
  });

  await test.step("revision rewriting active editable waits for blur then drafts once", async () => {
    const { served, source } = await openLive(
      page,
      serve,
      '<h1>Notes</h1><div id="notes" contenteditable="true"><p>Original</p><p>Second</p></div><p id="after">After.</p>',
    );
    for (const p of await page.locator("#notes p").all()) {
      await p.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" plans");
    }
    const next = source.replace("<p>Original</p>", "<p>Replacement</p>");
    await saveSource(served, page, next);
    await page.keyboard.type(" too");
    await expect(page.locator("#notes p")).toHaveText([
      "Original plans",
      "Second plans too",
    ]);
    await expectDraft(page, "");
    await blurActive(page);
    await expect(page.locator("#notes p").first()).toHaveText("Replacement");
    const kept = "Original plans\nSecond plans too";
    await expectDraft(page, kept);
    await saveSource(served, page, next.replace("After.", "Later."));
    await expect(page.locator("#after")).toHaveText("Later.");
    await expectDraft(page, kept);
    await consumeBrowserErrors(page, {
      code: "words-left-screen",
      words: "Original plansSecond plans too",
    });
  });
});

test("live revisions and arrival faults preserve words in replaced, removed, and script-edited fields", async ({
  browser,
  page,
  serve,
}) => {
  await test.step("live revision replacing name-only field keeps its words in draft", async () => {
    const { served, source } = await openLive(
      page,
      serve,
      '<h1>Trip</h1><section id="part"><p><label>Plan <input name="plan" autocomplete="off"></label></p></section>',
    );
    await page.getByLabel("Plan").fill("Paris trip");
    await blurActive(page);
    await saveSource(
      served,
      page,
      source
        .replace('<section id="part">', '<article id="part">')
        .replace("</section>", "</article>"),
    );
    await expect(page.getByLabel("Plan")).toHaveValue("");
    await expectDraft(page, "Plan: Paris trip");
    await consumeBrowserErrors(page, {
      code: "words-left-screen",
      words: "Paris trip",
    });
  });

  await test.step("revision rewriting script-edited box moves its words once", async () => {
    const { served, source } = await openLive(
      page,
      serve,
      '<h1>Form</h1><div id="editor" contenteditable="true"><p>Draft</p></div><p id="after">After.</p><script>0</script><script>' +
        "const editor = document.getElementById('editor'); editor.addEventListener('beforeinput', (e) => {" +
        " e.preventDefault(); const p = editor.querySelector('p'); p.append(e.data.toUpperCase());" +
        " getSelection().collapse(p, p.childNodes.length); });</script>",
    );
    await page.locator("#editor p").click();
    await page.keyboard.type("abc");
    await expect(page.locator("#editor p")).toHaveText("DraftABC");
    await blurActive(page);
    const next = source.replace("<p>Draft</p>", "<p>New</p>");
    await saveSource(served, page, next);
    await expect(page.locator("#editor p")).toContainText("New");
    await expectDraft(page, "DraftABC");
    await saveSource(served, page, next.replace("After.", "Later."));
    await expect(page.locator("#after")).toHaveText("Later.");
    await expectDraft(page, "DraftABC");
  });

  await test.step("revision removing active name-only field waits for blur then drafts", async () => {
    const { served, source } = await openLive(
      page,
      serve,
      '<h1>Trip</h1><p><label>Plan <input name="plan" autocomplete="off"></label></p><p id="after">After.</p>',
    );
    await page.getByLabel("Plan").click();
    await page.keyboard.type("Paris");
    await saveSource(
      served,
      page,
      source.replace(
        '<p><label>Plan <input name="plan" autocomplete="off"></label></p>',
        "",
      ),
    );
    await page.keyboard.type(" trip");
    await expect(page.getByLabel("Plan")).toHaveValue("Paris trip");
    await blurActive(page);
    await expect(page.getByLabel("Plan")).toHaveCount(0);
    await expectDraft(page, "Plan: Paris trip");
    await rendered(page);
    drainBrowserErrors(page, { code: "words-left-screen", words: "Paris trip" });
  });

  await test.step("carried words reach draft even when caret restoration throws", async () => {
    const served = await serve(leafPage("Restarted", EVERY_EDITABLE));
    const fresh = await openPage(await browser.newPage(), served.baseUrl);
    await fresh.locator('[name="who"]').fill("Grace");
    await fresh.locator("#town").click();
    await fresh.keyboard.type("Paris");
    await fresh.addInitScript(() => {
      HTMLInputElement.prototype.setSelectionRange = () => {
        throw new Error("caret refused");
      };
    });
    await reloadReady(fresh);
    const errors = await consumeBrowserErrors(fresh, "caret refused");
    expect(errors).toHaveLength(1);
    expect(String(errors[0]!.values["text"] ?? "")).toContain(
      "Revision continuity failed",
    );
    await expectDraft(fresh, "Name: Grace");
  });
});

test("words in an id field a revision removes or changes type join the page draft", async ({
  page,
  serve,
}) => {
  const revisions: readonly [string, (s: string) => string][] = [
    ["takes the field away", (s) => s.replace(PLAN, "")],
    ["makes it a date input", (s) => s.replace('id="plan"', 'id="plan" type="date"')],
    ["makes it a checkbox", (s) => s.replace('id="plan"', 'id="plan" type="checkbox"')],
    ["hides it", (s) => s.replace('id="plan"', 'id="plan" type="hidden"')],
  ];
  for (const [label, transform] of revisions) {
    for (const arrives of ["live", "by the user's reload"] as const) {
      await test.step(`${label} (${arrives})`, async () => {
        const { served, source } = await openLive(
          page,
          serve,
          `<h1>Trip</h1>${PLAN}<p id="after">After.</p>`,
        );
        await page.getByLabel("Plan").fill("Paris trip");
        await blurActive(page);
        const next = transform(source);
        if (arrives === "live") await saveSource(served, page, next);
        else await reloadIntoRevision(page, served, next);
        await expectDraft(page, "Plan: Paris trip");
        await rendered(page);
        drainBrowserErrors(page, "does not conform to the required format", {
          code: "words-left-screen",
          words: "Paris trip",
        });
      });
    }
  }
});

test("fields turning secret keep words in place without leaking to drafts or disk", async ({
  page,
  serve,
}) => {
  for (const arrives of ["live", "on a reload"] as const) {
    for (const moved of [false, true]) {
      await test.step(`${arrives} (${moved ? "moved" : "in place"})`, async () => {
        const { served, source } = await openLive(
          page,
          serve,
          `<h1>Trip</h1>${PLAN}<p id="after">After.</p>`,
        );
        await page.getByLabel("Plan").fill("4000-0000");
        await blurActive(page);
        const secret = PLAN.replace('autocomplete="off"', 'autocomplete="cc-number"');
        const next = source.replace(PLAN, moved ? `<div>${secret}</div>` : secret);
        if (arrives === "live") await reviseSource(served, next);
        else await reloadIntoRevision(page, served, next);
        await expect(page.locator("[autocomplete=cc-number]")).toHaveValue("4000-0000");
        await expectDraft(page, "");
        await storedDrafts(page);
        expect(readAllFiles(served.pageDir)).not.toContain("4000-0000");
      });
    }
  }
});

test("passwords, payment codes, and one-time codes never reach drafts or full-trace files", async ({
  isolatedSession,
  page,
  serve,
}) => {
  setFullTrace(isolatedSession.env);

  for (const shown of [
    "before they type",
    "while they type",
    "before they press in it",
  ] as const) {
    await test.step(`password toggled ${shown}`, async () => {
      const first = shown === "before they press in it";
      await openLive(
        page,
        serve,
        `<h1>Sign in</h1><p><label>Secret <input name="secret" type="password" autocomplete="off"${first ? "" : " autofocus"}></label>` +
          '<button type="button" id="show">Show</button></p><script>0</script><script>' +
          "document.getElementById('show').onclick = () => { const f = document.querySelector('[name=secret]'); f.type = f.type === 'password' ? 'text' : 'password'; };</script>",
      );
      const secret = page.getByLabel("Secret");
      if (first) {
        await page.getByRole("button", { name: "Show" }).click();
        await secret.click();
        await page.keyboard.type("hunter2");
      } else {
        await expect(secret).toBeFocused();
        if (shown === "while they type") await page.keyboard.type("hunter");
        await page.getByRole("button", { name: "Show" }).click();
        await secret.press("End");
        await page.keyboard.type("2");
      }
      if (shown === "while they type")
        await page.getByRole("button", { name: "Show" }).click();
      await reloadReady(page);
      await expect(page.getByLabel("Secret")).toHaveValue("");
      await expectDraft(page, "");
    });
  }

  for (const leaves of ["reload", "revision"] as const) {
    await test.step(`card and one-time codes dropped on ${leaves} with full_trace`, async () => {
      const fields =
        ["cc-number", "section-pay CC-CSC", "one-time-code"]
          .map((kind, n) => `<label>Secret ${n} <input autocomplete="${kind}"></label>`)
          .join("") +
        '<label>Secret 3 <textarea autocomplete="one-time-code"></textarea></label>';
      const { served } = await openLive(
        page,
        serve,
        `<h1>Pay</h1><p id="pay">${fields}<label>Note <input></label></p>`,
      );
      const typed = [0, 1, 2, 3].map((n) => `hunter-${n}`);
      for (let n = 0; n < typed.length; n += 1) {
        await page.getByLabel(`Secret ${n}`).pressSequentially(typed[n]!);
      }
      await page.getByLabel("Note").pressSequentially("Leave it here");
      await page.getByRole("heading", { name: "Pay" }).click();
      if (leaves === "reload") {
        await reloadReady(page);
        for (let n = 0; n < typed.length; n += 1) {
          await expect(page.getByLabel(`Secret ${n}`)).toHaveValue("");
        }
      } else {
        await reviseSource(served, leafPage("Pay", "<h1>Pay</h1><p>Paid.</p>"));
        await expect(page.getByLabel("Note")).toHaveCount(0);
        await rendered(page);
        drainBrowserErrors(page, { code: "words-left-screen" });
      }
      await expectDraft(page, "Note: Leave it here");
      await storedDrafts(page);
      const held = readAllFiles(served.pageDir);
      expect(held).toContain("Leave it here");
      expect(typed.filter((w) => held.includes(w))).toEqual([]);
    });
  }
});

test("script-edited, isolated, dynamic, and nested inputs carry or draft words accurately", async ({
  page,
  serve,
}) => {
  for (const [label, body] of [
    [
      "handler stopping input still reaches draft",
      '<h1>Form</h1><p><label>Name <input name="who" autocomplete="off"></label></p><script>0</script><script>' +
        'document.querySelector("[name=who]").addEventListener("input", (e) => e.stopPropagation());</script>',
    ],
    [
      "handler stopping beforeinput and input still reaches draft",
      '<h1>Form</h1><p><label>Name <input name="who" autocomplete="off"></label></p><script>0</script><script>' +
        'for (const t of ["beforeinput", "input"]) document.querySelector("[name=who]").addEventListener(t, (e) => e.stopPropagation());</script>',
    ],
    [
      "input inside contenteditable is its own field",
      '<h1>Form</h1><div contenteditable="true"><p>Notes</p><p><label>Name <input name="who" autocomplete="off"></label></p></div>',
    ],
  ] as const) {
    await test.step(label, async () => {
      await openLive(page, serve, body);
      await page.getByLabel("Name").click();
      await page.keyboard.type("Abc");
      await blurActive(page);
      await reloadReady(page);
      await expectDraft(page, "Name: Abc");
    });
  }

  await test.step("script-added field and nameless contenteditable join page draft", async () => {
    await openLive(
      page,
      serve,
      '<h1>Trip</h1><form id="trip" autocomplete="off"><p><label>Original traveller <input name="traveller"></label></p>' +
        '<button type="button" id="add">Add traveller</button></form><div contenteditable="true"><p>Notes</p></div>' +
        "<script>0</script><script>document.getElementById('add').onclick = () => { const m = document.createElement('p');" +
        " m.innerHTML = '<label>Extra traveller <input name=\"traveller\"></label>'; document.getElementById('add').before(m); };</script>",
    );
    await page.getByRole("button", { name: "Add traveller" }).click();
    await page.getByLabel("Extra traveller").fill("Ada");
    await page.locator("[contenteditable] p").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" for Monday");
    await blurActive(page);
    await reloadReady(page);
    await expect(page.getByLabel("Original traveller")).toHaveValue("");
    await expect(page.locator("[contenteditable] p")).toHaveText("Notes");
    await expectDraft(page, "Extra traveller: Ada\n\nNotes for Monday");
  });

  await test.step("self-restoring page script keeps words out of page draft", async () => {
    await openLive(
      page,
      serve,
      '<h1>Night jobs</h1><p><label>Start <input autocomplete="off"></label></p><script>0</script><script>' +
        "const s = document.querySelector('label input'); s.value = sessionStorage.getItem('start') ?? '';" +
        " s.onchange = () => sessionStorage.setItem('start', s.value);</script>",
    );
    const start = page.getByLabel("Start");
    await start.fill("01:10");
    await start.press("Enter");
    await reloadReady(page);
    await expect(start).toHaveValue("01:10");
    await expectDraft(page, "");
  });

  await test.step("masked input and button-stepped count ride reload", async () => {
    await openLive(
      page,
      serve,
      '<h1>Form</h1><form autocomplete="off"><p><label>Code <input id="code"></label></p>' +
        '<p><label>Count <input id="count" value="10"></label><button type="button" id="more">Add one</button></p></form>' +
        "<script>0</script><script>const code = document.getElementById('code');" +
        "code.addEventListener('beforeinput', (e) => { e.preventDefault(); code.value += e.data.toUpperCase(); });" +
        "document.getElementById('more').onclick = () => { const c = document.getElementById('count'); c.value = Number(c.value) + 1; };</script>",
    );
    await page.getByLabel("Code").click();
    await page.keyboard.type("grace");
    await expect(page.getByLabel("Code")).toHaveValue("GRACE");
    await page.getByRole("button", { name: "Add one" }).click();
    await expect(page.getByLabel("Count")).toHaveValue("11");
    await reloadReady(page);
    await expect(page.getByLabel("Code")).toHaveValue("GRACE");
    await expect(page.getByLabel("Count")).toHaveValue("11");
  });

  await test.step("script-intercepted typing into nameless input and editor reaches draft", async () => {
    await openLive(
      page,
      serve,
      '<h1>Form</h1><p><label>Code <input autocomplete="off"></label></p><div id="editor" contenteditable="true"><p>Draft</p></div>' +
        "<script>0</script><script>const code = document.querySelector('label input');" +
        "code.addEventListener('beforeinput', (e) => { e.preventDefault(); code.value += e.data.toUpperCase(); });" +
        "const ed = document.getElementById('editor');" +
        "ed.addEventListener('beforeinput', (e) => { e.preventDefault(); ed.querySelector('p').append(e.data.toUpperCase()); });</script>",
    );
    await page.getByLabel("Code").click();
    await page.keyboard.type("grace");
    await expect(page.getByLabel("Code")).toHaveValue("GRACE");
    await page.locator("#editor p").click();
    await page.keyboard.type("grace");
    await expect(page.locator("#editor p")).toHaveText("DraftGRACE");
    await blurActive(page);
    await reloadReady(page);
    await expect(page.locator("#editor p")).toHaveText("Draft");
    await expectDraft(page, "Code: GRACE\n\nDraftGRACE");
  });
});

test("input during slow startup scripts wins over carried state and positional focus skips text fields", async ({
  page,
  serve,
}) => {
  await test.step("words typed while redraw script loads outlast carried value", async () => {
    await openLive(
      page,
      serve,
      '<h1>Form</h1><p><label>Who <input id="who" autocomplete="off"></label></p><script src="page/redraw.js"></script>',
      {
        files: {
          "page/redraw.js":
            "const o = document.getElementById('who'); const f = o.cloneNode(); f.value = o.value; f.dataset.drawn = performance.now(); o.replaceWith(f);",
        },
      },
    );
    const who = page.getByLabel("Who");
    await who.fill("Ada");
    await blurActive(page);
    await holdRoutes(page, "**/redraw.js", async (held) => {
      await page.reload({ waitUntil: "commit" });
      await held;
      await expect(who).toHaveValue("Ada");
      await typeIntoWho(page, (await who.boundingBox())!, " local");
    });
    await waitUntilReady(page);
    await expect(who).toHaveValue("Ada local");
  });

  for (const group of ["radios", "disclosures"] as const) {
    await test.step(`exclusive ${group} choice during slow script outlasts carried choice`, async () => {
      const members = ["slow", "steady", "fast"] as const;
      const markup =
        group === "radios"
          ? `<form autocomplete="off">${members.map((m) => `<label><input type="radio" name="pace" id="${m}"${m === "steady" ? " checked" : ""}> ${m}</label>`).join("")}</form>`
          : members
              .map(
                (m) =>
                  `<details name="pace" id="${m}"><summary>${m}</summary><p>At a ${m} pace.</p></details>`,
              )
              .join("");
      await openLive(
        page,
        serve,
        `<h1>Form</h1>${markup}<script src="page/held.js"></script>`,
        { files: { "page/held.js": "" } },
      );
      const choose = (m: string) =>
        group === "radios"
          ? page.locator(`#${m}`).check()
          : page.locator(`#${m} > summary`).click();
      const chosen = (m: string) =>
        group === "radios"
          ? expect(page.locator(`#${m}`)).toBeChecked()
          : expect(page.locator(`#${m}`)).toHaveAttribute("open", "");
      await choose("slow");
      await holdRoutes(page, "**/held.js", async (held) => {
        await page.reload({ waitUntil: "commit" });
        await held;
        await chosen("slow");
        await choose("fast");
      });
      await waitUntilReady(page);
      await chosen("fast");
    });
  }

  await test.step("reload returns focus to positional button but not positional text field", async () => {
    await openLive(
      page,
      serve,
      '<h1>Form</h1><p><button type="button">One</button> <button type="button">Two</button></p>',
    );
    await page.getByRole("button", { name: "Two" }).click();
    await expect(page.getByRole("button", { name: "Two" })).toBeFocused();
    await reloadReady(page);
    await expect(page.getByRole("button", { name: "Two" })).toBeFocused();

    await openLive(
      page,
      serve,
      '<h1>Form</h1><form id="form" autocomplete="off"><p><input name="first"></p><p><input name="second"></p></form>' +
        "<script>0</script><script>if (performance.getEntriesByType('navigation')[0].type === 'reload')" +
        " document.getElementById('form').prepend(Object.assign(document.createElement('input'), {name: 'added'}));</script>",
    );
    await page.locator('[name="second"]').click();
    await reloadReady(page);
    await page.keyboard.type("x");
    for (const name of ["added", "first", "second"]) {
      await expect(page.locator(`[name="${name}"]`)).toHaveValue("");
    }
  });
});

test(
  "words typed while a Leaf reload loads or drops are preserved",
  { tag: "@firefox" },
  async ({ browser, serve }) => {
    const served = await serve(leafPage("Restarted", NAME_AND_TOWN));

    await test.step("words typed while Leaf reload loads come back", async () => {
      const page = await openPage(await browser.newPage(), served.baseUrl);
      const who = page.locator("#who");
      await who.fill("Ada");
      await blurActive(page);
      const box = (await who.boundingBox())!;
      const release = Promise.withResolvers<void>();
      const cleanup = await reloadHeldByLeaf(page, served, async (route) => {
        await release.promise;
        await route.continue().catch(() => {});
      });
      await typeIntoWho(page, box, " Lovelace");
      await Promise.all([
        page.waitForNavigation({ waitUntil: "commit" }),
        Promise.resolve().then(() => release.resolve()),
      ]);
      await cleanup();
      await waitUntilReady(page);
      expect(await page.evaluate(() => sessionStorage.getItem("lf-test-left"))).toBe(
        "Ada Lovelace",
      );
      await expect(who).toHaveValue("Ada Lovelace");
    });

    await test.step("reload answered with 204 leaves page taking typing across user reload", async () => {
      const page = await openPage(await browser.newPage(), served.baseUrl);
      const who = page.locator("#who");
      await who.fill("Ada");
      await blurActive(page);
      const box = (await who.boundingBox())!;
      const cleanup = await reloadHeldByLeaf(page, served, (route) =>
        route.fulfill({ status: 204 }),
      );
      await cleanup();
      await typeIntoWho(page, box, " Lovelace");
      await expect(who).toHaveValue("Ada Lovelace");
      await reloadReady(page);
      await expect(who).toHaveValue("Ada Lovelace");
    });
  },
);

test("checkpoints survive hidden tabs, pre-start hiding, back-to-entry, recovery reloads, and stay prompts", async ({
  browser,
  serve,
}) => {
  const served = await serve(leafPage("Restarted", NAME_AND_TOWN));

  for (const arrives of ["back at its entry", "at another entry"] as const) {
    await test.step(`checkpoint hidden before Leaf starts restores only ${arrives}`, async () => {
      const page = await openPage(await browser.newPage(), served.baseUrl);
      await page.locator("#who").fill("Ada");
      await blurActive(page);
      await holdRuntimeReloadAtLeaf(page, served, async () => {
        // No frame comes before Leaf runs, which the default polling waits for.
        await page.waitForFunction(
          () =>
            [
              ...document.querySelectorAll<HTMLLinkElement>("link[rel=stylesheet]"),
            ].every((l) => Boolean(l.sheet)),
          undefined,
          { polling: 100 },
        );
        await setVisibility(page, "hidden");
        await page.evaluate(() =>
          addEventListener("pagehide", (e) => e.stopImmediatePropagation(), {
            capture: true,
          }),
        );
        await page.goto("about:blank");
      });
      if (arrives === "back at its entry") {
        await page.goBack();
        expect(
          await page.evaluate(
            () =>
              (
                performance.getEntriesByType(
                  "navigation",
                )[0] as PerformanceNavigationTiming
              ).type,
          ),
        ).toBe("back_forward");
      } else {
        await page.goto(served.baseUrl);
      }
      await waitUntilReady(page);
      await expect(page.locator("#who")).toHaveValue(
        arrives === "back at its entry" ? "Ada" : "",
      );
    });
  }

  await test.step("page starting hidden keeps its checkpoint", async () => {
    const page = await openPage(await browser.newPage(), served.baseUrl);
    await page.locator("#who").fill("Ada");
    await blurActive(page);
    await page.addInitScript(() => {
      Object.defineProperty(document, "visibilityState", {
        value: "hidden",
        configurable: true,
      });
    });
    let stored: Record<string, string | null> = {};
    await holdRuntimeReloadAtLeaf(page, served, async () => {
      expect(await page.evaluate(() => document.visibilityState)).toBe("hidden");
      stored = await checkpoint.call("carriedValues", page);
    });
    expect(stored).toEqual({ who: "Ada" });
  });

  await test.step("page hidden before Leaf starts keeps reload values and restores on start", async () => {
    const page = await openPage(await browser.newPage(), served.baseUrl);
    await page.locator("#who").fill("Ada");
    await page.locator("#town").fill("Paris");
    await blurActive(page);
    let hidden: Record<string, string | null> = {};
    await holdRuntimeReloadAtLeaf(page, served, async () => {
      await page.mouse.click(10, 10);
      await setVisibility(page, "hidden");
      hidden = await checkpoint.call("carriedValues", page);
      await setVisibility(page, "visible");
    });
    await waitUntilReady(page);
    expect(hidden).toEqual({ who: "Ada", town: "Paris" });
    await expect(page.locator("#who")).toHaveValue("Ada");
    await expect(page.locator("#town")).toHaveValue("Paris");
  });

  await test.step("startup recovery reload carries on values a Leaf reload brought", async () => {
    const page = await openPage(await browser.newPage(), served.baseUrl);
    await page.locator("#who").fill("Ada");
    await page.locator("#town").fill("Paris");
    await blurActive(page);
    await withFailedEntry(
      page,
      { initialRuntimeReload: true },
      async ({ probeHeld, releaseProbe }) => {
        await afterWake(page.waitForNavigation({ waitUntil: "commit" }), served);
        await probeHeld;
        const nav = page.waitForNavigation({ waitUntil: "commit" });
        releaseProbe();
        await nav;
        await waitUntilReady(page);
      },
    );
    await expect(page.locator("#town")).toHaveValue("Paris");
    await expect(page.locator("#who")).toHaveValue("Ada");
  });

  await test.step("page hidden after stay prompt writes newer value to checkpoint", async () => {
    const page = await openPage(await browser.newPage(), served.baseUrl);
    await page.locator("#who").fill("Ada");
    await blurActive(page);
    await restartUnderAnotherRuntime(page, served);
    await expect(page.locator("#who")).toHaveValue("Ada");
    await page.locator("#who").click();
    await page.locator("#who").fill("Grace");
    await blurActive(page);
    page.on("dialog", (dialog) => void dialog.dismiss());
    await page.evaluate(() => {
      addEventListener("beforeunload", (event) => {
        event.preventDefault();
        event.returnValue = "";
      });
    });
    const unroute = await answerAsAnotherRuntime(page);
    try {
      await afterWake(page.waitForEvent("dialog"), served, "Again.");
    } finally {
      await unroute();
    }
    await setVisibility(page, "hidden");
    expect((await checkpoint.call("carriedValues", page))["who"]).toBe("Grace");
  });
});

test("key typed while a value-only recovery reload starts ends thread arrival", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Restarted",
      `<h1>Form</h1><p id="first">The first finding.</p><p><label>Name <input id="who" autocomplete="off"></label></p><p id="second">The second finding.</p>${HELD_WIDGET}`,
    ),
    {
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          id: "one",
          text: "Why first?",
          anchor: { element: "first" },
        },
        {
          kind: "comment",
          author: "user",
          revision: 1,
          id: "two",
          text: "Why second?",
          anchor: { element: "second" },
        },
      ],
    },
  );
  await openPage(page, served.baseUrl);
  await withFailedEntry(
    page,
    { holdSecondWidget: true },
    async ({ probeHeld, releaseProbe, moduleHeld, releaseModule }) => {
      await page.goto(`${served.baseUrl}&thread=one`, { waitUntil: "commit" });
      await probeHeld;
      await page.locator("#first").click();
      await Promise.all([
        page.waitForNavigation({ waitUntil: "commit" }),
        Promise.resolve().then(releaseProbe),
      ]);
      await moduleHeld;
      await expect(page.locator("#first")).toBeVisible();
      await page.keyboard.press("Shift");
      releaseModule();
      await waitUntilReady(page);
    },
  );
  const threadOne = page.locator(
    `${PANEL_THREAD}[data-lf-thread="one"], .lf-margin-preview .lf-page-thread[data-lf-thread="one"]`,
  );
  await expect(threadOne).toHaveCount(0);
  await page.keyboard.press("t");
  await expect(threadOne).toBeFocused();
});

test("tab reloads into a page made again in its place keeping unsent drafts", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { lifetime: "persistent" });
  await served.publish(2, LONG_PAGE, "second");
  await openPage(page, served.baseUrl);
  const typed = "Words not sent yet.";
  await writeField(await pageComment(page), typed);
  expect((await storedDrafts(page))["general"]?.text).toBe(typed);
  const passage = "On this passage, not sent either.";
  await page.locator("#p3").click({ clickCount: 3 });
  await page.locator(".lf-response-control").click();
  await writeField(page.locator(".lf-anchored-comment-box-draft leaf-text"), passage);

  await runMakeAgain(
    page,
    served,
    isolatedSession.env,
    () => blurActive(page),
    async () => {
      await expect(await pageComment(page)).toHaveJSProperty("value", typed);
      await page.locator('[data-lf-margin-for="p3"] .lf-margin-marker').click();
      const box = page.locator(".lf-anchored-comment-box-draft leaf-text");
      await expect(box).toHaveJSProperty("value", passage);
      await sending(page, "the kept comment", () => box.press("ControlOrMeta+Enter"));
      expect(
        (await eventsOf(served, "comment")).map((e) => [e["text"], e["revision"]]),
      ).toEqual([[passage, 1]]);
    },
  );
});

test("reply sent before reload onto a page made again lands as a rev 1 comment", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, {
    lifetime: "persistent",
    events: [
      {
        kind: "comment",
        author: "user",
        revision: 1,
        id: "old",
        text: "Why?",
        anchor: { element: "p3" },
      },
    ],
  });
  await served.publish(2, LONG_PAGE, "second");
  await openPage(page, served.baseUrl);
  await page.locator('[data-lf-margin-for="p3"] .lf-margin-marker').click();
  const box = page.locator(
    '.lf-page-thread[data-lf-thread="old"] .lf-thread-reply leaf-text',
  );
  await writeField(box, "Because of the third count.");
  const readSaid = async () =>
    (await served.readEvents())
      .filter((e) => e["author"] === "user" && "text" in e)
      .map((e) => [e.kind, e["revision"], e["text"]]);

  await runMakeAgain(
    page,
    served,
    isolatedSession.env,
    async () => {
      await box.press("ControlOrMeta+Enter");
      await expect.poll(async () => (await readSaid()).length).toBeGreaterThan(0);
      await blurActive(page);
    },
    async () => {
      expect(await readSaid()).toEqual([["comment", 1, "Because of the third count."]]);
      expect(
        await page.evaluate(() => fetch("/api/drafts").then((r) => r.text())),
      ).not.toContain("third count");
    },
  );
});

test(
  "reload keeps focused control and lands at reading place when control disappears",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await test.step("keeps focused checkbox and clears prose highlight across Leaf reload", async () => {
      const { served } = await openLive(
        page,
        serve,
        '<h1>Rehearsal</h1><p id="result">The backfill copied 310 million rows.</p>' +
          '<p><label>Checked <input id="tick" type="checkbox"></label></p>',
      );
      await page.evaluate(() => {
        const words = document.querySelector("#result")!.firstChild!;
        getSelection()!.setBaseAndExtent(words, 4, words, 12);
        (document.querySelector("#tick") as HTMLElement).focus();
      });
      await expect(page.locator("#tick")).toBeFocused();
      expect(await page.evaluate(() => getSelection()?.toString())).toBe("backfill");
      await restartUnderAnotherRuntime(page, served);
      await expect(page.locator("#tick")).toBeFocused();
      expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toBe("");
    });

    await test.step("reload into revision dropping focused checkbox lands at reading place", async () => {
      const notes = filler("Rehearsal note");
      const revision = (tick: string, mark: string) =>
        leafPage(
          "Restarted",
          `<h1>Rehearsal</h1><p><a id="top" href="#top">Top</a></p>${notes}<p id="near">The backfill copied 310 million rows.</p>${tick}<p><a id="next" href="#next">Next</a></p>${notes}`,
          { head: `<script type="module">window.mark = "${mark}";</script>` },
        );
      const served = await serve(
        revision(
          '<p><label>Checked <input id="tick" type="checkbox"></label></p>',
          "first",
        ),
      );
      await openPage(page, served.baseUrl);
      const tick = page.locator("#tick");
      await tick.scrollIntoViewIfNeeded();
      await tick.focus();
      await expect(tick).toBeFocused();
      const origin = await timeOrigin(page);
      await saveSource(served, page, revision("", "second"));
      await page.waitForFunction((before) => performance.timeOrigin !== before, origin);
      await waitUntilReady(page);
      await expect(tick).toHaveCount(0);
      await page.keyboard.press("Tab");
      await expect(page.locator("#next")).toBeFocused();
    });
  },
);

const isApi = (at: string) => at.startsWith("/api/");

test("values ride two reloads by Leaf while a page script loads and the user scrolls away", async ({
  page,
  serve,
}) => {
  const { served } = await openLive(
    page,
    serve,
    '<h1>Form</h1><form autocomplete="off"><p><label>Name <input id="who"></label></p>' +
      '<label><input type="radio" name="pace" id="slow"> slow</label>' +
      '<label><input type="radio" name="pace" checked> steady</label></form>' +
      '<script src="page/held.js"></script>',
    { files: { "page/held.js": "" } },
  );
  await page.locator("#who").fill("Ada");
  await page.locator("#slow").check();
  await blurActive(page);
  const scripts = await holdMatching(page, () => true, "**/held.js");
  let next: Promise<void> | undefined;
  await reloadTwice(
    page,
    served,
    isApi,
    async () => {
      await scripts.next();
      expect(await startupReadiness.call("anchoringIsReady", page)).toBe(false);
      await scrollAway(page);
      next = scripts.next().then((route) => route.continue());
    },
    "Leaf",
  );
  await next;
  await scripts.release();
  await expect(page.locator("#who")).toHaveValue("Ada");
  await expect(page.locator("#slow")).toBeChecked();
});

for (const by of ["Leaf", "the user"] as const)
  test(`a carried value rides a step Back before Leaf starts and a reload by ${by}`, async ({
    page,
    serve,
  }) => {
    const { served } = await openLive(page, serve, NAME_AND_TOWN);
    await page.locator("#who").fill("Ada");
    await blurActive(page);
    await page.waitForFunction(() => navigation.transition === null);
    await page.evaluate(() => {
      location.hash = "#later";
    });
    await page.waitForFunction(() => navigation.transition === null);
    await reloadTwice(
      page,
      served,
      (at) => at.endsWith("/leaf.js"),
      async () => {
        const stood = await page.evaluate(() => navigation.currentEntry!.index);
        await page.evaluate(() => history.back());
        await page.waitForFunction(
          (from) => navigation.currentEntry!.index === from - 1,
          stood,
          { polling: 100 },
        );
      },
      by,
    );
    await expect(page.locator("#who")).toHaveValue("Ada");
    expect(new URL(page.url()).hash).toBe("");
  });

test("a reload the user asks for after moving on returns where they went", async ({
  page,
  serve,
}) => {
  const { served } = await openLive(
    page,
    serve,
    '<h1>Rehearsal</h1><p><input id="who" aria-label="Name"></p>' + RESULT,
    { events: [ROWS] },
  );
  const who = page.locator("#who");
  await who.fill("Ada");
  const marker = page.locator('[data-lf-margin-for="result"] .lf-margin-marker');
  await marker.click();
  const reply = page.locator(`${ROWS_CARD} .lf-thread-reply leaf-text`);
  await writeField(reply, "Hold");
  await page.keyboard.press("Escape");
  await reloadTwice(
    page,
    served,
    isApi,
    async () => {
      await startupReadiness.waitFor("anchoringIsReady", page);
      await scrollAway(page);
      await who.fill("Grace");
    },
    "the user",
  );
  // The browser keeps no value of its own on this reload, and the value the first
  // reload carried is not put back over the one typed since.
  await expect(who).not.toHaveValue("Ada");
  await expect(who).toBeFocused();
  await expect(page).not.toHaveURL(/thread=/);
  await expect(reply).toHaveCount(0);
  await marker.click();
  await expect(reply).toHaveJSProperty("value", "Hold");
});

for (const view of ["card", "panel"] as const)
  test(`a reload into another runtime waits for the ${view}'s reply box to be left and keeps the user's place`, async ({
    page,
    serve,
  }) => {
    const rows = Array.from({ length: 40 }, (_, n) => `row ${n}`).join("\n");
    const served = await serve(
      leafPage(
        "Restarted",
        `<h1>Rehearsal</h1>${RESULT}<details id="why"><summary>Why</summary><p>No errors.</p></details>` +
          `<pre id="trace" style="height: 4lh; overflow: auto">${rows}</pre>`,
      ),
      { events: [ROWS] },
    );
    // The card's page stands at a version's own address, the panel's at the live one.
    await openPage(page, view === "card" ? served.url : served.baseUrl);
    await page.locator("#why > summary").click();
    const trace = page.locator("#trace");
    await trace.evaluate((box) => {
      box.scrollTop = 100;
    });
    let thread = page.locator(ROWS_CARD);
    let reply = thread.locator(".lf-thread-reply leaf-text");
    if (view === "card")
      await page.locator('[data-lf-margin-for="result"] .lf-margin-marker').click();
    else {
      thread = await openPanelThread(page, "rows");
      reply = panelField(page);
    }
    await writeField(reply, "Hello there world");
    const origin = await timeOrigin(page);
    await withDeferredRuntimeReload(
      page,
      served,
      async () => {
        expect(await timeOrigin(page)).toBe(origin);
        await expect(reply).toBeFocused();
      },
      () => Promise.all([page.waitForNavigation(), page.keyboard.press("Escape")]),
    );
    // No reload keeps a scrolled box's offset, the maintainer's pick.
    const kept = async () => {
      await expect(page.locator("#why")).toHaveJSProperty("open", true);
      await expect(trace).toHaveJSProperty("scrollTop", 0);
    };
    await expect(thread).toBeVisible();
    await expect(reply).toHaveJSProperty("value", "Hello there world");
    await kept();
    await reloadReady(page);
    await kept();
  });

test(
  "a page that starts after an early error takes typing once it draws",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await page.addInitScript(EARLY_THROW);
    const served = await serve(
      leafPage(
        "Restarted",
        `${EVERY_EDITABLE}<script>document.title = "Ran";</script>`,
      ),
    );
    // The held load is the page's first. WebKit gives a reload the module its document
    // preloaded without a request, so a route sees nothing to hold.
    await holdRoutes(page, "**/vendor/effect-ui.js", async (held) => {
      await page.goto(served.baseUrl, { waitUntil: "commit" });
      await held;
      await expect(page.locator("#town")).toBeDisabled();
      await expect(page.locator("#notes")).toHaveJSProperty("isContentEditable", false);
    });
    await waitUntilReady(page);
    await expect(page).toHaveTitle("Ran");
    await typeEverywhere(page);
    await reloadReady(page);
    await expect(page.locator("#town")).toHaveValue("Paris");
    await expectDraft(page, TYPED_KEPT);
    drainBrowserErrors(page, "thrown early", "Script error.");
  },
);

for (const by of ["the user", "Leaf"] as const)
  test(
    `a reload by ${by} puts back an id field and moves other words to the page draft once`,
    { tag: by === "the user" ? "@firefox" : [] },
    async ({ page, serve }) => {
      const { served } = await openLive(page, serve, EVERY_EDITABLE);
      await typeEverywhere(page);
      if (by === "Leaf") await restartUnderAnotherRuntime(page, served);
      else await reloadReady(page);
      await expect(page.locator("#town")).toHaveValue("Paris");
      await expect(page.locator('[name="who"]')).toHaveValue("");
      await expect(page.locator("#notes p")).toHaveText(["Notes", "Two"]);
      await expectDraft(page, TYPED_KEPT);
      await reloadReady(page);
      await expectDraft(page, TYPED_KEPT);
    },
  );

test("a reload by the user while Leaf's waits on a page script carries every word on", async ({
  page,
  serve,
}) => {
  const { served } = await openLive(
    page,
    serve,
    `${EVERY_EDITABLE}<script src="page/held.js"></script>`,
    { files: { "page/held.js": "" } },
  );
  await typeEverywhere(page);
  const unroute = await answerAsAnotherRuntime(page);
  const scripts = await holdMatching(page, () => true, "**/held.js");
  await afterWake(page.waitForNavigation({ waitUntil: "commit" }), served);
  await scripts.next();
  await expect(page.locator("#town")).toHaveValue("Paris");
  await page.locator("#town").click();
  await page.reload({ waitUntil: "commit" });
  await (await scripts.next()).continue();
  await waitUntilReady(page);
  await scripts.release();
  await unroute();
  await expect(page.locator("#town")).toHaveValue("Paris");
  await expectDraft(page, TYPED_KEPT);
});

test("runtime reloads defer while typing, flush sends and picks, and restore panel lists", async ({
  browser,
  page,
  serve,
}) => {
  await test.step("words typed in panel box defer reload and carry unasked on Escape", async () => {
    const served = await serve(leafPage("Restarted", "<h1>Rehearsal</h1>"));
    const fresh = await openPage(await browser.newPage(), served.baseUrl);
    const prompts: string[] = [];
    fresh.on("dialog", (d) => {
      prompts.push(d.type());
      void d.dismiss();
    });
    const field = panelField(fresh);
    await writeField(field, "Hello");
    const origin = await timeOrigin(fresh);
    const unroute = await answerAsAnotherRuntime(fresh);
    try {
      await Promise.all([
        fresh.waitForResponse((res) => res.url().endsWith("/api/draft")),
        fresh.keyboard.insertText(" world"),
      ]);
      expect(await timeOrigin(fresh)).toBe(origin);
      await expect(field).toBeFocused();
      await expectDraft(fresh, "Hello world");
      await Promise.all([fresh.waitForNavigation(), fresh.keyboard.press("Escape")]);
      await waitUntilReady(fresh);
    } finally {
      await unroute();
    }
    expect(prompts).toEqual([]);
    expect(await timeOrigin(fresh)).not.toBe(origin);
    await expectDraft(fresh, "Hello world");
  });

  await test.step("runtime reload defers in authored input and restores value and scroll on blur", async () => {
    const notes = filler("Paragraph");
    const { served } = await openLive(
      page,
      serve,
      `<h1>Deferred</h1>${notes}<p><label>Note <input id="note" autocomplete="off"></label></p><p id="after">After.</p>${notes}`,
    );
    const note = page.locator("#note");
    await note.scrollIntoViewIfNeeded();
    await note.click();
    await page.keyboard.type("draft ");
    await expect(note).toBeFocused();
    const scrollBefore = await page.evaluate(() => scrollY);
    const origin = await timeOrigin(page);
    await withDeferredRuntimeReload(
      page,
      served,
      async () => {
        await page.keyboard.type("kept");
        expect(await timeOrigin(page)).toBe(origin);
        await expect(note).toHaveValue("draft kept");
      },
      () => Promise.all([page.waitForNavigation(), page.locator("#after").click()]),
    );
    expect(await timeOrigin(page)).not.toBe(origin);
    await expect(note).toHaveValue("draft kept");
    expect(
      Math.abs((await page.evaluate(() => scrollY)) - scrollBefore),
    ).toBeLessThanOrEqual(40);
  });

  await test.step("comment sent while runtime reload is deferred reaches the log before reload", async () => {
    const { served } = await openLive(
      page,
      serve,
      '<h1>Deferred submit</h1><p id="body">The rollout paused at step two.</p>',
    );
    const field = await pageComment(page);
    await writeField(field, "Keep these words");
    await expect(field).toBeFocused();
    const origin = await timeOrigin(page);
    await withDeferredRuntimeReload(
      page,
      served,
      async () => {
        await page.keyboard.type(" across reload");
        expect(await timeOrigin(page)).toBe(origin);
        await expect(field).toHaveJSProperty("value", "Keep these words across reload");
      },
      () =>
        Promise.all([
          page.waitForEvent("load"),
          page.keyboard.press("ControlOrMeta+Enter"),
        ]),
    );
    expect(await timeOrigin(page)).not.toBe(origin);
    await expect(await pageComment(page)).toHaveJSProperty("value", "");
    expect((await eventsOf(served, "comment")).map((e) => e["text"])).toEqual([
      "Wake.",
      "Keep these words across reload",
    ]);
  });

  await test.step("queued picks made as server restarts all reach the log before reload", async () => {
    const served = await serve(QUESTION_PAGE);
    await openPage(page, served.baseUrl);
    const pickHeld = Promise.withResolvers<void>();
    const releasePick = Promise.withResolvers<void>();
    const eventRoute = await page.route("**/api/event", async (route) => {
      pickHeld.resolve();
      await releasePick.promise;
      await route.continue().catch(() => {});
    });
    try {
      await page.locator("#br-cedar").click();
      await page.locator("#tl-clamp").click();
      await pickHeld.promise;
      await withDeferredRuntimeReload(
        page,
        served,
        async () => {},
        async () => {
          const load = page.waitForEvent("load");
          releasePick.resolve();
          await load;
        },
      );
    } finally {
      releasePick.resolve();
      await eventRoute.dispose().catch(() => {});
    }
    expect(
      (await eventsOf(served, "action")).map(
        (e) => (e["detail"] as { value: string[] }).value,
      ),
    ).toEqual([["br-cedar"], ["tl-clamp"]]);
  });

  const listServed = await serve(
    leafPage(
      "Restarted",
      '<h1>Rehearsal</h1><p id="result">The backfill copied 310 million rows.</p>',
    ),
    {
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          id: "rows",
          text: "Which rows?",
          anchor: { element: "result" },
        },
      ],
    },
  );
  for (const view of ["threads", "work-list"] as const) {
    await test.step(`runtime reload keeps panel ${view} list open and focused`, async () => {
      await openPage(page, listServed.baseUrl);
      let on: Locator;
      if (view === "threads") {
        await openThreads(page);
        on = page.locator(`${panelView("threads")} .lf-fp-thread[data-lf-key]`).first();
      } else {
        await openQuestions(page);
        on = page.locator(panelView("work-list"));
      }
      await on.focus();
      await expect(on).toBeFocused();
      const key = await on.getAttribute("data-lf-key");
      await restartUnderAnotherRuntime(page, listServed);
      await expect(page.locator(PANEL)).toHaveAttribute("data-lf-open", view);
      const focused = page.locator(
        `${panelView(view)} :focus, ${panelView(view)}:focus`,
      );
      await expect(focused).toHaveCount(1);
      expect(await focused.getAttribute("data-lf-key")).toBe(key);
    });
  }
});

test("drafts typed after server restart keep saving even when the last save drops", async ({
  page,
  serve,
}) => {
  for (const lastAnswer of ["heard", "lost"] as const) {
    await test.step(`last answer ${lastAnswer}`, async () => {
      await openLive(page, serve, "<h1>Rehearsal</h1>");
      const field = panelField(page);
      await writeField(field, "Hello");
      expect((await storedDrafts(page))["general"]?.text).toBe("Hello");
      let typed = "Hello";
      let unroute: () => Promise<void>;
      if (lastAnswer === "lost") {
        let heldRoute: Route | null = null;
        const caught = Promise.withResolvers<void>();
        const draftRoute = await page.route("**/api/draft", async (route) => {
          heldRoute = route;
          caught.resolve();
        });
        typed += ",";
        await page.keyboard.insertText(",");
        await caught.promise;
        await draftRoute.dispose();
        unroute = await answerAsAnotherRuntime(page);
        expect(
          ((await (await heldRoute!.fetch()).json()) as { written?: boolean }).written,
        ).toBe(true);
        await refuse(heldRoute!);
      } else {
        unroute = await answerAsAnotherRuntime(page);
      }
      try {
        const origin = new URL(page.url()).origin;
        for (const letter of " rehearsal") {
          typed += letter;
          await page.keyboard.insertText(letter);
          await expect
            .poll(async () => {
              const res = await page.request.get(`${origin}/api/drafts`);
              try {
                return (
                  (await res.json()) as { drafts: Record<string, { text?: string }> }
                ).drafts["general"]?.text;
              } finally {
                await res.dispose();
              }
            })
            .toBe(typed);
        }
        await expect(field).toBeFocused();
      } finally {
        await unroute();
      }
    });
  }
});

test("page leave prompts hold runtime reloads, keep typing live, and restore Leaf beforeunload guard", async ({
  browser,
  serve,
}) => {
  await test.step("page returnValue prompt keeps page taking typing after Stay", async () => {
    const served = await serve(
      leafPage(
        "Restarted",
        `${NAME_AND_TOWN}<script>addEventListener('beforeunload', (event) => { event.returnValue = 'Leave?'; });</script>`,
      ),
    );
    const page = await openPage(await browser.newPage(), served.baseUrl);
    const who = page.locator("#who");
    await who.fill("Ada");
    await blurActive(page);
    page.on("dialog", (d) => void d.dismiss());
    const unroute = await answerAsAnotherRuntime(page);
    try {
      await afterWake(page.waitForEvent("dialog"), served);
    } finally {
      await unroute();
    }
    await typeIntoWho(page, (await who.boundingBox())!, " Lovelace");
    await expect(who).toHaveValue("Ada Lovelace");
  });

  await test.step("staying at page prompt restores Leaf beforeunload guard for unsaved words", async () => {
    const served = await serve(leafPage("Restarted", "<h1>Rehearsal</h1>"));
    const page = await openPage(await browser.newPage(), served.baseUrl);
    const prompts: string[] = [];
    page.on("dialog", (d) => {
      prompts.push(d.type());
      void d.dismiss();
    });
    await page.evaluate(() => {
      const ownPrompt = (event: BeforeUnloadEvent) => {
        event.preventDefault();
        event.returnValue = "";
      };
      Object.assign(window, { ownPrompt });
      addEventListener("beforeunload", ownPrompt);
    });
    const field = panelField(page);
    await writeField(field, "Hello");
    const unroute = await answerAsAnotherRuntime(page);
    try {
      await Promise.all([
        page.waitForResponse((res) => res.url().endsWith("/api/draft")),
        page.keyboard.insertText(" world"),
      ]);
      await Promise.all([page.waitForEvent("dialog"), page.keyboard.press("Escape")]);
    } finally {
      await unroute();
    }
    await page.evaluate(() => {
      const win = window as Window & { ownPrompt?: EventListener };
      if (win.ownPrompt) removeEventListener("beforeunload", win.ownPrompt);
    });
    await page.route("**/api/draft", refuse);
    await Promise.all([
      page.waitForEvent("requestfailed"),
      writeField(field, "Hello world!"),
    ]);
    await page.waitForFunction(
      () => !dispatchEvent(new Event("beforeunload", { cancelable: true })),
    );
    await Promise.all([
      page.waitForEvent("dialog"),
      page.evaluate(() => location.reload()),
    ]);
    expect(prompts).toEqual(["beforeunload", "beforeunload"]);
    await expectDraft(page, "Hello world!");
  });
});

test(
  "firefox departure reports none of the widget loads it aborts",
  { tag: "@firefox" },
  async ({ browser, browserName, serve }) => {
    test.skip(
      browserName !== "firefox",
      "Firefox-specific abort-on-departure behavior",
    );
    const served = await serve(
      leafPage(
        "Departing",
        '<lf-group id="ship-q" label="When?"><lf-options id="ship"><lf-option id="now">Now</lf-option><lf-option id="later">Later</lf-option></lf-options></lf-group>',
      ),
    );
    const page = await browser.newPage();
    for (const pattern of ["**/widgets/lf-options.js", "**/elsewhere"])
      await page.route(pattern, () => {});
    await Promise.all([
      page.waitForRequest("**/widgets/lf-options.js"),
      page.goto(served.url, { waitUntil: "commit" }),
    ]);
    await page.waitForFunction(() =>
      [...document.querySelectorAll<HTMLLinkElement>("link[rel=stylesheet]")].every(
        (l) => Boolean(l.sheet),
      ),
    );
    await Promise.all([
      page.waitForEvent("requestfailed", (req) =>
        req.url().endsWith("/widgets/lf-options.js"),
      ),
      page.evaluate(() => {
        location.href = "elsewhere";
      }),
    ]);
    await page.evaluate(
      () => new Promise<void>((done) => setTimeout(() => setTimeout(done))),
    );
    expect(
      await page.evaluate(
        () => document.documentElement.dataset["lfStartupError"] ?? null,
      ),
    ).toBeNull();
    expect(await eventsOf(served, "error")).toEqual([]);
  },
);

const SAFARI_18 = `
delete window.navigation;
delete Document.prototype.caretPositionFromPoint;
for (const { prototype } of [CSSStyleDeclaration, window.CSSStyleProperties].filter(Boolean))
  for (const name of ["anchorName", "anchorScope", "positionAnchor", "positionArea"])
    delete prototype[name];
const composed = Selection.prototype.getComposedRanges;
Selection.prototype.getComposedRanges = function (...roots) {
  if (roots.some((root) => !(root instanceof ShadowRoot))) throw new TypeError("Type error");
  return composed.call(this, { shadowRoots: roots });
};
`;

test(
  "older Safari (18) answers, comments, hears back, and reloads cleanly",
  { tag: "@webkit" },
  async ({ browser, browserName, serve }) => {
    test.skip(browserName !== "webkit", "Safari 18 compatibility check runs on WebKit");
    const served = await serve(QUESTION_PAGE);
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    await page.addInitScript(SAFARI_18);
    await page.goto(served.url, { waitUntil: "load" });
    await waitUntilReady(page);
    expect(
      await page.evaluate(() =>
        [
          (window as Window & { navigation?: unknown }).navigation,
          (document as Document & { caretPositionFromPoint?: unknown })
            .caretPositionFromPoint,
          (
            getComputedStyle(document.body) as CSSStyleDeclaration & {
              positionAnchor?: unknown;
            }
          ).positionAnchor,
        ].map((had) => typeof had),
      ),
    ).toEqual(["undefined", "undefined", "undefined"]);

    const heater = page.locator("#job-heater");
    await sending(page, "the answer", () => heater.locator(".lf-pick").click());
    await expect(heater).toHaveAttribute("selected", "");
    await sending(page, "the comment", async () => {
      await writeField(await pageComment(page), "Does the heater need a socket?");
      await page.keyboard.press("Enter");
    });
    const [comment] = await eventsOf(served, "comment");
    expect(comment).toBeDefined();
    await served.appendEvent({
      kind: "reply",
      author: "agent",
      agent: "Codex",
      parent: comment!["id"],
      text: "It runs off the panel.",
    });
    await told(page);
    await expect(page.getByText("It runs off the panel.").first()).toBeVisible();

    await page.reload({ waitUntil: "load" });
    await waitUntilReady(page);
    await expect(heater).toHaveAttribute("selected", "");
    await page.keyboard.press("?");
    await expect(page.locator(".lf-command-reference")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-command-reference")).toBeHidden();
  },
);
