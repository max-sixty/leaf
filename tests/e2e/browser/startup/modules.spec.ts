/** Which modules a page fetches and when: widget modules its markup uses, lazy
 *  renderers, and startup that proceeds while the registry waits. */
import type { BrowserContext, CDPSession, ConsoleMessage, Page } from "playwright/test";
import type * as ThreadsInPanel from "../../../../dev/in_page/threads_in_panel.ts";
import type * as Focus from "../../../in_page/focus.ts";
import {
  openDevtools,
  openPanelThread,
  openThreads,
  PANEL_THREAD,
  panelField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { TYPED_PARTS_PAGE } from "../../harness/pages.ts";
import { leafPage, LONG_PAGE, patchManifest, runLeaf } from "../../harness/serve.ts";
import {
  holdRoutes,
  openPage,
  panelView,
  refuse,
  roundTrip,
  select,
  told,
  waitUntilReady,
  wordBox,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { pagePath, readiness } from "./helpers.ts";

test.use({ watchShifts: false });

interface GateWindow extends Window {
  lfRegistryBlocked?: boolean;
  lfReleaseRegistry?: () => void;
  apiImportedBeforeBoot?: boolean;
}

const focus = inPage<typeof Focus>("tests/in_page/focus.js");
const threadsInPanel = inPage<typeof ThreadsInPanel>("dev/in_page/threads_in_panel.js");
const FAILED_IMPORT = "dynamically imported module";

const hunk = (s: number, w: string, n: string) =>
  `@@ -${s},5 +${s},5 @@\n def line_${s}():\n-    return ${w}\n+    return ${n}\n     # first tail\n     # second tail\n     # third tail\n`;

const MULTI_HUNK_PATCH =
  "diff --git a/app/handlers.py b/app/handlers.py\n--- a/app/handlers.py\n+++ b/app/handlers.py\n" +
  hunk(1, '"old first"', '"new first"') +
  hunk(40, '"old second"', '"new second"') +
  "diff --git a/app/routes.py b/app/routes.py\n--- a/app/routes.py\n+++ b/app/routes.py\n" +
  hunk(200, '"old route"', '"new route"') +
  "diff --git a/old.py b/new.py\nsimilarity index 100%\nrename from old.py\nrename to new.py\n";

function trackAsked(context: BrowserContext): string[] {
  const paths: string[] = [];
  context.on("request", (req) => {
    paths.push(pagePath(req.url()).replace(/^\/revisions\/[0-9a-f]+|^\/[0-9a-f]+/, ""));
  });
  return paths;
}

async function expectFailedImport(page: Page, action: () => Promise<void>) {
  const [err] = await Promise.all([
    page.waitForEvent("pageerror"),
    page.waitForEvent("console", {
      predicate: (m: ConsoleMessage) =>
        m.text().startsWith("leaf: ") && m.text().includes(FAILED_IMPORT),
    }),
    action(),
  ]);
  expect(err.message).toContain(FAILED_IMPORT);
  await consumeBrowserErrors(page, FAILED_IMPORT);
}

test("startup continues while the registry fetch is held", async ({ page, serve }) => {
  const sentence =
    "The version stamp never lands, so migration 0041 replays on every deploy.";
  const served = await serve(
    leafPage(
      "journey",
      `<h1 id="t">Journey</h1><p id="intro">${sentence}</p>` +
        '<lf-draft id="draft-ops"><pre>Run the migration before deploying.\nIt is online.</pre></lf-draft>' +
        '<lf-code id="gate-code"><pre>Build feeders\nTwo classic models.</pre></lf-code>' +
        '<h2 id="notes">Notes</h2><p id="p-filler">Filler.</p>',
    ),
    {
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "About this bit.",
          anchor: { element: "intro", quote: sentence },
        },
      ],
    },
  );

  await page.addInitScript(`
    const nativeFetch = window.fetch.bind(window);
    window.lfRegistryGate = new Promise((r) => { window.lfReleaseRegistry = r; });
    window.fetch = async (...args) => {
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      if (new URL(url, location.href).pathname.endsWith("/registry.json")) {
        window.lfRegistryBlocked = true;
        return window.lfRegistryGate.then(() => nativeFetch(...args));
      }
      return nativeFetch(...args);
    };
  `);
  await page.goto(served.url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as GateWindow).lfRegistryBlocked === true);
  await expect(page.locator("body")).not.toHaveAttribute("data-lf-presented", "1");
  await expect(page.locator("template#lf-source")).toHaveCount(1);
  await expect(page.locator("body > main")).toBeVisible();
  await expect(page.locator(".lf-floating-panel")).toHaveCount(0);
  await expect(page.locator("#gate-code .lf-code-line")).toHaveCount(0);
  await expect(page.locator("#draft-ops .lf-draft-body")).toHaveCount(0);

  await page.evaluate(() => (window as GateWindow).lfReleaseRegistry?.());
  await waitUntilReady(page);
  await expect(page.locator("template#lf-source")).toHaveCount(0);
  await expect(page.locator("body > main")).toBeVisible();

  const rows = page.locator(`${panelView("threads")} .lf-fp-thread`);
  await openThreads(page);
  await expect(rows).toHaveCount(1);
  await writeField(panelField(page), "General comment after startup");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.locator(".lf-live")).toHaveText("Message added");
  await openThreads(page);
  await expect(rows).toHaveCount(2);
  await expect(page.locator("#gate-code .lf-code-line")).toHaveCount(2);
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
  await expect(page.locator("body")).toHaveAttribute("data-lf-presented", "1");

  const code = page.locator("#gate-code");
  const [first, last] = await Promise.all([
    wordBox(code, "Build"),
    wordBox(code, "feeders"),
  ]);
  await select(
    page,
    [first.x + 1, first.y + first.height / 2],
    [last.right - 1, last.y + last.height / 2],
  );
  await expect(page.locator(".lf-response-control")).toBeVisible();
  await page.locator(".lf-response-control").click();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "Still anchored?",
  );
  await page.keyboard.press("ControlOrMeta+Enter");

  await openThreads(page);
  await expect(rows).toHaveCount(3);
  await threadsInPanel.call("choose", page);
  await rows.filter({ hasText: "Still anchored?" }).click();
  await expect(page.locator(`${PANEL_THREAD} .lf-thread-quote`)).toBeVisible();
  await expect(
    page.locator(`${PANEL_THREAD} .lf-thread-quote-head`),
  ).not.toHaveAttribute("data-lf-detached", "");
});

test("overlay and widget imports start without waiting on earlier boot fetches", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "parallel-boot",
      '<h1 id="t">Boot</h1><lf-code id="c"><pre>x</pre></lf-code>',
    ),
  );
  const overlayAsked = Promise.withResolvers<void>();
  const widgetAsked = Promise.withResolvers<void>();
  page.on("request", (req) => {
    const pathname = pagePath(req.url());
    if (pathname.endsWith("/runtime/annotations/annotation-overlay/index.js")) {
      overlayAsked.resolve();
    }
    if (pathname.endsWith("/widgets/lf-code.js")) {
      widgetAsked.resolve();
    }
  });
  await holdRoutes(page, "**/annotation-overlay/index.js", async (overlayHeld) => {
    await holdRoutes(page, "**/registry.json", async (registryHeld) => {
      await page.goto(served.url, { waitUntil: "domcontentloaded" });
      await registryHeld;
      await overlayAsked.promise;
    });
    await overlayHeld;
    await widgetAsked.promise;
  });
  await waitUntilReady(page);
  await expect(page.locator("#c .lf-code-line")).toHaveCount(1);
});

test("a page loads only the widget modules its markup uses, and loads a reply's widget on arrival", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const served = await serve.authored("triage-board");
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const asked = trackAsked(context);
  const page = await context.newPage();
  await openPage(page, served.url);

  expect(asked.filter((p) => p.startsWith("/widgets/lf-")).sort()).toEqual([
    "/widgets/lf-activity.js",
    "/widgets/lf-board.js",
    "/widgets/lf-card.js",
  ]);
  expect(asked.filter((p) => p.includes("pierre-diffs") || p.includes("pele"))).toEqual(
    [],
  );
  expect(asked.filter((p) => p === "/theme.css")).toHaveLength(1);
  expect(asked).not.toContain("/shadow.css");
  expect(asked.filter((p) => p === "/registry.json")).toHaveLength(1);
  await expect(page.locator("lf-board[data-lf-rendered]")).toHaveCount(1);
  expect(asked).not.toContain("/widgets/lf-options.js");

  const root = await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Which store should we write up?",
  });
  await runLeaf(
    [
      "thread",
      "reply",
      served.pageDir,
      root.id,
      "--text",
      'Depends what you want to keep:\n\n<lf-group id="store-decision" label="Which store?">\n' +
        '<h3 id="store-decision-h">Which store?</h3><lf-options id="store-pick">' +
        '<lf-option id="store-redis" label="Redis"><strong>Redis</strong></lf-option>' +
        '<lf-option id="store-cookie" label="A signed cookie"><strong>A signed cookie</strong>' +
        "</lf-option></lf-options></lf-group>",
    ],
    isolatedSession.env,
  );
  await told(page);
  expect(asked).toContain("/widgets/lf-options.js");
  const options = (await openPanelThread(page, root.id)).locator(
    "lf-options#store-pick",
  );
  await expect(options).toBeVisible();
  await expect(options.locator('lf-option [data-lf-offer="checkbox"]')).toHaveCount(2);
});

test("a field opened as the page appears takes every letter", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, {
    events: [
      {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "About this bit.",
        anchor: { element: "p3", quote: "Paragraph 3." },
      },
    ],
  });

  // The scripts a slow connection delivers after the page has shown.
  await page.addInitScript(() => {
    performance.setResourceTimingBufferSize(5000);
    new MutationObserver((_, watch) => {
      if (!document.querySelector("[data-lf-presented]")) return;
      performance.mark("presented");
      watch.disconnect();
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
  await openPage(page, served.url);
  const late = await page.evaluate(() => {
    const presented = performance.getEntriesByName("presented")[0]!.startTime;
    return performance
      .getEntriesByType("resource")
      .filter(
        ({ name, startTime }) =>
          startTime >= presented && new URL(name).pathname.endsWith(".js"),
      )
      .map(({ name }) => name);
  });
  expect(late).not.toEqual([]);

  const typesInto = async (aim: (slow: Page) => Promise<void>) => {
    const slow = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const released = Promise.withResolvers<void>();
    await slow.route(
      (url) => late.includes(url.href),
      async (route) => {
        await released.promise;
        await route.continue().catch(() => {});
      },
    );
    await slow.goto(served.url);
    await slow.locator("[data-lf-presented]").first().waitFor();
    await aim(slow);
    await slow.keyboard.press("c");
    await slow.keyboard.type("Which of these?");
    await expect(slow.locator("leaf-text:focus")).toHaveJSProperty(
      "value",
      "Which of these?",
    );
    released.resolve();
  };
  await typesInto(async (slow) => {
    const { x, y } = (await slow.locator("#p5").boundingBox())!;
    await select(slow, [x + 4, y + 6], [x + 150, y + 6]);
  });
  await typesInto((slow) => slow.keyboard.press("t"));
  await typesInto(async () => {});
});

test("comment boxes keep their drafts on reload", async ({ browser, serve }) => {
  const served = await serve(LONG_PAGE);

  // Comment boxes mount their fields on first open and keep both page and anchored drafts across reload.
  const draftPage = await browser.newPage();
  await openPage(draftPage, served.url);
  const cardBox = draftPage.locator('.lf-fp-field leaf-text[name="comment"]');
  const anchoredField = draftPage.locator("#lf-anchored-comment-box-draft leaf-text");
  await expect(anchoredField).toHaveCount(0);

  await draftPage.keyboard.press("c");
  await draftPage.keyboard.type("Words for the page");
  await expect(cardBox).toBeFocused();
  await expect(cardBox).toHaveJSProperty("value", "Words for the page");
  await draftPage.keyboard.press("Escape");

  const p10 = (await draftPage.locator("#p10").boundingBox())!;
  await select(draftPage, [p10.x + 4, p10.y + 6], [p10.x + 150, p10.y + 6]);
  await draftPage.keyboard.press("c");
  await expect(anchoredField).toBeFocused();
  await draftPage.keyboard.type("Words for the passage");
  await expect(anchoredField).toHaveJSProperty("value", "Words for the passage");

  await draftPage.reload();
  await waitUntilReady(draftPage);
  await expect(anchoredField).toHaveJSProperty("value", "Words for the passage");
  await expect(cardBox).toHaveJSProperty("value", "Words for the page");
});

test("diagrams load one renderer bundle when they draw", async ({ browser, serve }) => {
  const served = await serve(TYPED_PARTS_PAGE);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const asked = trackAsked(context);
  const page = await context.newPage();
  await openPage(page, served.url);
  await expect(page.locator("lf-diagram svg")).toHaveCount(6);
  expect(asked.filter((p) => p.includes("pele"))).toEqual(["/vendor/pele.esm.js"]);
});

test(
  "words typed while the editor loads are its first words",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    const field = page.locator('.lf-fp-field leaf-text[name="comment"]');
    await holdRoutes(page, "**/vendor/codemirror.esm.js", async (held) => {
      await page.goto(served.url, { waitUntil: "domcontentloaded" });
      await held;
      await expect.poll(() => readiness(page)).toBe("arrived");

      await page.keyboard.press("c");
      await expect(field).toBeFocused();
      await page.keyboard.type("Typed early");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.type(" and");
      await page.keyboard.press("Shift+Enter");
      await expect(field).toHaveJSProperty("value", "Typed ear and\nly");
      await expect(field).toHaveJSProperty("selectionStart", "Typed ear and\n".length);
      await page.keyboard.press("Shift+ArrowRight");
      await expect(field).toHaveJSProperty("selectionEnd", "Typed ear and\nl".length);
      await expect(field).toHaveJSProperty("selectionDirection", "forward");
      await page.keyboard.press("Shift+ArrowLeft");
      await expect(field).toHaveJSProperty("selectionDirection", "none");
    });

    await waitUntilReady(page);
    await expect(field).toBeFocused();
    await page.keyboard.type("k");
    await expect(field).toHaveJSProperty("value", "Typed ear and\nkly");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(field).toHaveJSProperty("value", "Typed ear and\nly");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(field).toHaveJSProperty("value", "");
  },
);

test("a kept draft and an input method reach the editor as it loads", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const field = page.locator('.lf-fp-field leaf-text[name="comment"]');
  await page.keyboard.press("c");
  await page.keyboard.type("Kept");
  await expect(field).toHaveJSProperty("value", "Kept");

  let ime!: CDPSession;
  await holdRoutes(page, "**/vendor/codemirror.esm.js", async (held) => {
    await page.reload();
    await held;
    await expect.poll(() => readiness(page)).toBe("arrived");
    await expect(field).toBeFocused();
    await page.keyboard.type(" words");
    await expect(field).toHaveJSProperty("value", "Kept words");
    await field.evaluate((el) => (el as HTMLInputElement).setSelectionRange(0, 4));
    await page.keyboard.type("Held");
    await expect(field).toHaveJSProperty("value", "Held words");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await expect(field).toHaveJSProperty("value", "");

    ime = await openDevtools(page);
    await ime.send("Input.imeSetComposition", {
      text: "にほ",
      selectionStart: 2,
      selectionEnd: 2,
    });
  });

  await waitUntilReady(page);
  await ime.send("Input.insertText", { text: "日本" });
  await expect(field).toHaveJSProperty("value", "日本");
  await expect(field).toBeFocused();
});

test("an unavailable lazy editor module degrades cleanly", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_PAGE, {
    events: [
      {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "About this bit.",
        anchor: { element: "p3", quote: "Paragraph 3." },
      },
    ],
  });

  const editorPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await editorPage.route("**/vendor/codemirror.esm.js", refuse);
  await editorPage.goto(served.url, { waitUntil: "load" });
  await waitUntilReady(editorPage);
  await focus.call("releaseFocus", editorPage);

  const field = editorPage.locator('.lf-fp-field leaf-text[name="comment"]');
  await expectFailedImport(editorPage, () => editorPage.keyboard.press("c"));
  await expect(field).toBeFocused();
  await editorPage.keyboard.type("Written");
  await editorPage.keyboard.press("Shift+Enter");
  await editorPage.keyboard.type("plain");
  await expect(field).toHaveJSProperty("value", "Written\nplain");
  await expectFailedImport(editorPage, () => editorPage.keyboard.press("Enter"));
  await expect(editorPage.locator(".lf-live")).toHaveText("Message added");
});

test("a page with a diff loads the renderer when it draws lines", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "manifest",
      '<h1 id="t">Review</h1><lf-diff id="patch" source="review-patch" collapsed></lf-diff>',
    ),
  );
  await served.setData(
    "review-patch",
    await patchManifest(MULTI_HUNK_PATCH, isolatedSession.env),
  );

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const asked = trackAsked(context);
  const page = await context.newPage();
  await openPage(page, served.url);

  expect(asked).toContain("/widgets/lf-diff.js");
  expect(asked.filter((p) => p.includes("pierre-diffs"))).toEqual([]);
  const diff = page.locator("lf-diff#patch");
  await expect(diff).toHaveAttribute("data-lf-rendered", "");
  const files = diff.locator("details > summary");
  await expect(files.first()).toBeVisible();
  await expect(diff.locator(".lf-diff-metadata")).toContainText("old.py → new.py");
  expect(asked).toContain("/vendor/pierre-parser.esm.js");
  expect(asked).not.toContain("/shadow.css");

  await files.first().click();
  await expect(diff.locator("[data-line]").first()).toBeVisible();
  expect(asked.filter((p) => p.includes("pierre-diffs"))).toEqual([
    "/vendor/pierre-diffs.esm.js",
  ]);
  await expect(diff.locator(".lf-error")).toHaveCount(0);
});

test("the public widget api can load before boot registers page keys", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "suggestions",
      '<h1 id="h">Feeder notes</h1><p id="replace">The camera survey found two dead zones.' +
        '<lf-suggestion id="sug-refill"><lf-old>Refill every feeder each morning.</lf-old>' +
        "<lf-new>Refill a feeder when its camera shows it half-empty.</lf-new></lf-suggestion></p>",
    ),
  );
  const context = await browser.newContext();
  let bootBody = "";
  await context.route("**/leaf.js", async (route) => {
    bootBody = await (await route.fetch()).text();
    await route.fulfill({
      contentType: "text/javascript",
      body: "import './runtime/widget-api.js';\nwindow.apiImportedBeforeBoot = true;\nawait import('./leaf-boot.js');",
    });
  });
  await context.route("**/leaf-boot.js", async (route) => {
    await context
      .pages()[0]!
      .evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    await route.fulfill({ contentType: "text/javascript", body: bootBody });
  });
  const page = await context.newPage();
  await openPage(page, served.url);
  expect(await page.evaluate(() => (window as GateWindow).apiImportedBeforeBoot)).toBe(
    true,
  );
  await page
    .locator('[data-lf-margin-for="sug-refill"] [data-lf-margin-entry-key="accept"]')
    .click();
  await roundTrip(page);
  await expect(page.locator("#sug-refill")).toHaveAttribute("data-lf-state", "accept");
});

test("hydration keeps nodes, scroll, typed words, selection, open details, and iframe after a widget", async ({
  page,
  serve,
}) => {
  const spacer = Array.from(
    { length: 40 },
    (_, i) => `<p>Spacer paragraph ${i} keeping the page tall.</p>`,
  ).join("");
  const served = await serve(
    leafPage(
      "early input",
      '<h1 id="h">Early input</h1>' +
        '<lf-group id="early-group" label="Pick one"><lf-options id="early-choice"><lf-option id="opt-a">Option A</lf-option><lf-option id="opt-b">Option B</lf-option></lf-options></lf-group>' +
        spacer +
        '<details id="early-details"><summary>Details</summary><p>Opened before boot.</p></details>' +
        '<p id="after-para">Selectable words after widget.</p>' +
        '<textarea id="early-note" aria-label="Early note"></textarea>' +
        '<iframe id="after-frame" title="Frame" src="./page/frame.html"></iframe>' +
        spacer,
    ),
    {
      files: { "page/frame.html": "<!doctype html><p>Frame body</p>" },
    },
  );
  let frameLoads = 0;
  page.on("request", (req) => {
    if (new URL(req.url()).pathname.endsWith("/page/frame.html")) frameLoads++;
  });
  await page.addInitScript(`
    const nativeFetch = window.fetch.bind(window);
    window.lfRegistryGate = new Promise((r) => { window.lfReleaseRegistry = r; });
    window.fetch = async (...args) => {
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      if (new URL(url, location.href).pathname.endsWith("/registry.json")) {
        window.lfRegistryBlocked = true;
        return window.lfRegistryGate.then(() => nativeFetch(...args));
      }
      return nativeFetch(...args);
    };
  `);
  await page.goto(served.url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as GateWindow).lfRegistryBlocked === true);
  await expect(page.locator("template#lf-source")).toHaveCount(1);

  await page.locator("#early-details > summary").click();
  await expect(page.locator("#early-details")).toHaveAttribute("open", "");
  await page.locator("#early-note").fill("Draft before boot");
  const before = await page.evaluate(() => {
    const para = document.getElementById("after-para")!;
    const note = document.getElementById("early-note")!;
    const details = document.getElementById("early-details")!;
    const frame = document.getElementById("after-frame")!;
    const range = document.createRange();
    range.setStart(para.firstChild!, 0);
    range.setEnd(para.firstChild!, "Selectable words".length);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    para.scrollIntoView({ block: "center" });
    Object.assign(window, { __ssrNodes: { para, note, details, frame } });
    return {
      scrollY: window.scrollY,
      paraTop: para.getBoundingClientRect().top,
      selection: sel.toString(),
    };
  });
  expect(before.selection).toBe("Selectable words");
  expect(before.scrollY).toBeGreaterThan(200);

  await page.evaluate(() => (window as GateWindow).lfReleaseRegistry?.());
  await waitUntilReady(page);
  await expect(page.locator("template#lf-source")).toHaveCount(0);

  const after = await page.evaluate(() => {
    const saved = (
      window as unknown as {
        __ssrNodes: {
          para: Element;
          note: HTMLTextAreaElement;
          details: HTMLDetailsElement;
          frame: Element;
        };
      }
    ).__ssrNodes;
    return {
      samePara: document.getElementById("after-para") === saved.para,
      sameNote: document.getElementById("early-note") === saved.note,
      sameDetails: document.getElementById("early-details") === saved.details,
      sameFrame: document.getElementById("after-frame") === saved.frame,
      detailsOpen: (document.getElementById("early-details") as HTMLDetailsElement)
        .open,
      noteValue: (document.getElementById("early-note") as HTMLTextAreaElement).value,
      selection: window.getSelection()?.toString() ?? "",
      paraTop: document.getElementById("after-para")!.getBoundingClientRect().top,
    };
  });
  expect(after.samePara).toBe(true);
  expect(after.sameNote).toBe(true);
  expect(after.sameDetails).toBe(true);
  expect(after.sameFrame).toBe(true);
  expect(after.detailsOpen).toBe(true);
  expect(after.noteValue).toBe("Draft before boot");
  expect(after.selection).toBe("Selectable words");
  expect(Math.abs(after.paraTop - before.paraTop)).toBeLessThan(2);
  expect(frameLoads).toBe(1);
  // Effect UI's `HtmlHydrate.ts` strips user-toggled `open` on `<details>` during
  // adoption before `document-root.ts` restores it synchronously.
  await consumeBrowserErrors(page, {
    code: "unchanged-write",
    what: "open",
    node: ["details#early-details"],
  });
});

test("reload keeps pre-boot scroll, typed words, and selection on a page with no widget", async ({
  page,
  serve,
}) => {
  const spacer = Array.from(
    { length: 60 },
    (_, i) => `<p>Spacer paragraph ${i} keeping the page tall.</p>`,
  ).join("");
  const served = await serve(
    leafPage(
      "reload input",
      '<h1 id="h">Reload input</h1>' +
        '<p id="para">Selectable words after reload.</p>' +
        '<textarea id="note" aria-label="Note">old words</textarea>' +
        spacer,
    ),
  );
  await openPage(page, served.url);
  await page.evaluate(() => window.scrollTo(0, 600));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(500);

  await page.addInitScript(`
    const nativeFetch = window.fetch.bind(window);
    window.lfRegistryGate = new Promise((r) => { window.lfReleaseRegistry = r; });
    window.fetch = async (...args) => {
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      if (new URL(url, location.href).pathname.endsWith("/registry.json")) {
        window.lfRegistryBlocked = true;
        return window.lfRegistryGate.then(() => nativeFetch(...args));
      }
      return nativeFetch(...args);
    };
  `);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as GateWindow).lfRegistryBlocked === true);

  await page.locator("#note").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" NEW");
  await page.mouse.move(200, 200);
  await page.mouse.wheel(0, 1500);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1400);
  await page.waitForFunction(
    () =>
      new Promise((resolve) => {
        const y = window.scrollY;
        requestAnimationFrame(() =>
          requestAnimationFrame(() => resolve(window.scrollY === y)),
        );
      }),
  );
  const before = await page.evaluate(() => {
    const para = document.getElementById("para")!;
    const range = document.createRange();
    range.setStart(para.firstChild!, 0);
    range.setEnd(para.firstChild!, "Selectable words".length);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    return {
      scrollY: window.scrollY,
      paraTop: para.getBoundingClientRect().top,
      noteValue: (document.getElementById("note") as HTMLTextAreaElement).value,
      selection: sel.toString(),
    };
  });
  expect(before.scrollY).toBeGreaterThan(1200);
  expect(before.noteValue).toBe("old words NEW");
  expect(before.selection).toBe("Selectable words");

  await page.evaluate(() => (window as GateWindow).lfReleaseRegistry?.());
  await waitUntilReady(page);
  await expect(page.locator("template#lf-source")).toHaveCount(0);

  const after = await page.evaluate(() => ({
    scrollY: window.scrollY,
    paraTop: document.getElementById("para")!.getBoundingClientRect().top,
    noteValue: (document.getElementById("note") as HTMLTextAreaElement).value,
    selection: window.getSelection()?.toString() ?? "",
  }));
  expect(after.noteValue).toBe("old words NEW");
  expect(after.selection).toBe("Selectable words");
  expect(Math.abs(after.scrollY - before.scrollY)).toBeLessThan(2);
  expect(Math.abs(after.paraTop - before.paraTop)).toBeLessThan(2);
});
