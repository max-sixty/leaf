/** Live-sample arrival accounting, held growth, lazy near-viewport loading,
 *  look-away presentation, reset readiness, and cross-origin Antigravity sidecar
 *  clipboard delegation. */
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { Frame, Page, Route } from "playwright/test";
import type * as CopyOutcomes from "../../../in_page/copy_outcomes.ts";
import type * as StartupHosting from "../../../in_page/startup_hosting.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  allowClipboard,
  contentFrameOf,
  openPage,
  rendered,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";

test.use({ watchShifts: false });

const SAMPLE_DOCUMENT = /\/api\/samples\/([^/]+)\/$/;
const SAMPLE_REGISTRY = /\/api\/samples\/[^/]+\/revisions\/[^/]+\/registry\.json$/;

const copyOutcomes = inPage<typeof CopyOutcomes>("tests/in_page/copy_outcomes.js");
const startupHosting = inPage<typeof StartupHosting>(
  "tests/in_page/startup_hosting.js",
);

const liveSample = (id: string, attrs = "", content = "<p>Practice</p>") =>
  `<lf-sample id="${id}"${attrs}><template id="${id}-source" data-sample>${content}</template></lf-sample>`;

const NESTED =
  '<h1>Containing page</h1><lf-sample id="outer" window>' +
  '<template id="outer-source" data-sample><h1>Outer</h1>' +
  '<a href="about:blank" id="leave">Leave</a>' +
  '<lf-sample id="inner" window><template id="inner-source" data-sample>' +
  "<p>Inner</p></template></lf-sample></template></lf-sample>";

const CHART =
  '<lf-chart id="line" data-height="120"><pre>' +
  '{ariaLabel: "A rising line", marks: [Plot.lineY([1, 3, 2, 4])]}' +
  "</pre></lf-chart>";

const readiness = (target: Page | Frame): Promise<string | null> =>
  target.evaluate(() => {
    const entry = document.querySelector<HTMLScriptElement>("script[data-lf-entry]");
    return entry?.lfReadiness
      ? (entry.lfReadiness(null, undefined) ?? null)
      : "started";
  });

test("a sample counts each document its frame loads", async ({ page, serve }) => {
  const served = await serve(leafPage("Sample arrival", NESTED));
  const unanswered: Route[] = [];
  const passing: string[] = [];

  // The outer sample's document proceeds; the inner sample's waits.
  await page.route(SAMPLE_DOCUMENT, (route) => {
    const url = route.request().url();
    if (passing.length === 0 || passing.includes(url)) {
      passing.push(url);
      return route.continue();
    }
    unanswered.push(route);
  });
  await page.goto(served.url, { waitUntil: "commit" });
  await expect.poll(() => unanswered.length).toBeGreaterThanOrEqual(1);
  await expect(page.locator("#outer")).toHaveAttribute("data-lf-load-state", "ready");
  const child = page.locator("#outer iframe").contentFrame();
  await expect(child.locator("body")).toHaveAttribute("data-lf-presented", "1");
  expect(await readiness(page)).toBe("arrived");

  await child.locator("#leave").click();
  await waitUntilReady(page);

  await page.unroute(SAMPLE_DOCUMENT);
  const admissions: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "HEAD") admissions.push(req.url());
  });

  const held: Route[] = [];
  await page.route(SAMPLE_DOCUMENT, (route) => {
    held.push(route);
  });
  await page.locator("#outer").getByRole("button", { name: "Reset" }).click();
  await expect.poll(() => admissions.length).toBeGreaterThanOrEqual(1);
  expect(await readiness(page)).toBe("arrived");

  await page.unroute(SAMPLE_DOCUMENT);
  for (const route of held) await route.continue();
  await waitUntilReady(page);
});

test("a sample reached while loading holds growth the reader did not cause", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Sample gesture",
      '<h1>Containing page</h1><div style="height: 150vh"></div>' +
        liveSample(
          "practice",
          "",
          '<p id="top">Practice</p>' +
            liveSample("inner", " window", "<p>Inner</p>") +
            '<details id="more"><summary>More</summary>' +
            '<div style="height: 400px"></div></details>' +
            '<div id="room" style="height: 1200px"></div>',
        ) +
        '<p><button id="after">After the sample</button></p>' +
        '<div style="height: 300vh"></div>',
    ),
  );
  const held: Route[] = [];
  const passing = new Set<string>();
  await page.route(SAMPLE_DOCUMENT, (route) => {
    const id = SAMPLE_DOCUMENT.exec(route.request().url())?.[1];
    if (id && passing.has(id)) return route.continue();
    held.push(route);
  });

  await page.goto(served.url, { waitUntil: "commit" });
  await expect.poll(() => held.length).toBeGreaterThanOrEqual(1);
  await expect(page.locator("body")).toHaveAttribute("data-lf-presented", "1");
  expect(await readiness(page)).toBe("arrived");

  const frame = page.locator("#practice iframe");
  await frame.scrollIntoViewIfNeeded();
  const loading = (await frame.boundingBox())!.height;
  const after = await page.locator("#after").boundingBox();

  const first = held.shift()!;
  const firstMatch = SAMPLE_DOCUMENT.exec(first.request().url())!;
  passing.add(firstMatch[1]!);
  await first.continue();

  await expect(page.locator("#practice .lf-sample-status")).toHaveText("");
  await expect.poll(() => held.length).toBeGreaterThanOrEqual(1);
  expect((await frame.boundingBox())!.height).toBe(loading);
  expect(await page.locator("#after").boundingBox()).toEqual(after);

  const child = frame.contentFrame();
  const childDocument = await contentFrameOf(frame);
  const frameHeight = () => frame.evaluate((el) => el.clientHeight);
  const bodyHeight = () =>
    child
      .locator("body")
      .evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
  const growsTo = async (expected: number) => {
    await expect.poll(frameHeight).toBe(expected);
  };
  const childGrows = async (room: number) => {
    await child.locator("#room").evaluate((el: HTMLElement, px: number) => {
      el.style.height = `${px}px`;
    }, room);
    return bodyHeight();
  };
  const childGrowsUnseen = async (room: number) => {
    const before = await frameHeight();
    await childGrows(room);
    await rendered(childDocument);
    await rendered(page);
    expect(await frameHeight()).toBe(before);
  };

  await childGrowsUnseen(1400);
  // Wheel off the frame so it leaves the reader's sight and applies held growth.
  expect(
    await page.evaluate(() => !document.elementFromPoint(5, 450)?.closest("lf-sample")),
  ).toBe(true);
  await page.mouse.move(5, 450);
  await page.mouse.wheel(0, -20_000);
  await growsTo(await bodyHeight());

  await frame.scrollIntoViewIfNeeded();
  await childGrowsUnseen(1600);
  // Wheel over the frame scrolls past it and claims no growth.
  const onFrame = (await frame.boundingBox())!;
  const x = onFrame.x + 20;
  const y = Math.max(onFrame.y, 0) + 20;
  expect(
    await page.evaluate(
      ([px, py]) => document.elementFromPoint(px, py)?.localName === "iframe",
      [x, y] as const,
    ),
  ).toBe(true);
  await page.mouse.move(x, y);
  const beforeWheel = await frameHeight();
  await page.mouse.wheel(0, 40);
  await rendered(childDocument);
  await rendered(page);
  expect(await frameHeight()).toBe(beforeWheel);

  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await growsTo(await bodyHeight());
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await startupHosting.waitFor("readingIsContinuous", page);

  await page.unroute(SAMPLE_DOCUMENT);
  for (const route of held) await route.continue();
  await waitUntilReady(page);

  await childGrowsUnseen(1800);
  await child.locator("#more > summary").click();
  await expect(child.locator("#more")).toHaveAttribute("open", "");
  await growsTo(await bodyHeight());
  await growsTo(await childGrows(2000));
});

test("a sample starts its page as it nears the window", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Samples far down",
      '<h1>Containing page</h1><div style="height: 400vh"></div>' +
        liveSample("far", "", '<p>Far</p><div style="height: 700px"></div>') +
        '<details id="fold"><summary>More</summary>' +
        liveSample("folded") +
        '</details><div style="height: 400vh"></div>' +
        liveSample("last"),
    ),
  );
  const allocated: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().endsWith("/api/samples")) {
      const body = req.postDataJSON() as { template?: string } | null;
      if (body?.template) allocated.push(body.template);
    }
  });

  await page.goto(served.url);
  await waitUntilReady(page);
  expect(allocated).toEqual([]);
  await expect(page.locator("#last")).toHaveAttribute("data-lf-load-state", "idle");

  const far = page.locator("#far iframe");
  // Half a window below the window's foot.
  await page.evaluate(() => {
    scrollBy(
      0,
      document.querySelector("#far iframe")!.getBoundingClientRect().top -
        1.5 * innerHeight,
    );
  });
  await expect(page.locator("#far")).toHaveAttribute("data-lf-load-state", "ready");
  expect(allocated).toEqual(["far-source"]);
  const drawn = await far
    .contentFrame()
    .locator("body")
    .evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
  expect(drawn).toBeGreaterThan(700);
  await far.scrollIntoViewIfNeeded();
  expect(await far.evaluate((el) => el.clientHeight)).toBe(drawn);

  await page.locator("#fold > summary").click();
  await expect(page.locator("#folded")).toHaveAttribute("data-lf-load-state", "ready");
  expect(allocated).toEqual(["far-source", "folded-source"]);
});

test("a reader who looks away from a sample they were shown lets the page go on", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Charts",
      "<h1>Charts</h1>" +
        liveSample("first", "", CHART) +
        '<div id="middle" style="height: 400vh"></div>' +
        liveSample("jumped", "", CHART) +
        '<div style="height: 400vh"></div>',
    ),
  );
  const held: Route[] = [];
  await page.route(SAMPLE_REGISTRY, (route) => {
    held.push(route);
  });
  await page.goto(served.url, { waitUntil: "commit" });
  await expect.poll(() => held.length).toBeGreaterThanOrEqual(1);
  await page.locator("#jumped").evaluate((el) => el.scrollIntoView());
  await expect.poll(() => held.length).toBeGreaterThanOrEqual(2);
  await page.locator("#middle").evaluate((el) => el.scrollIntoView());
  await expect(page.locator("body")).toHaveAttribute("data-lf-presented", "1");
  await rendered(page);
  await page.unroute(SAMPLE_REGISTRY);
  for (const route of held) await route.continue();
});

test("a reset sample has drawn its new page once the page reads arrived", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Sample reset", `<h1>Containing page</h1>${liveSample("practice")}`),
  );
  await openPage(page, served.url);

  const allocated: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().endsWith("/api/samples")) {
      allocated.push(req.url());
    }
  });
  const sample = page.locator("#practice");
  await sample.getByRole("button", { name: "Reset" }).click();
  await waitUntilReady(page);

  const drawn = await sample.evaluate((el) => [
    el.querySelector(".lf-sample-action")?.getAttribute("aria-disabled") ?? null,
    el.querySelector(".lf-sample-status")?.textContent ?? null,
  ]);
  expect(allocated).toHaveLength(1);
  expect(drawn).toEqual([null, ""]);
});

for (const clipboardAllowed of [true, false] as const) {
  test(`antigravity sidecar delegates clipboard write to embedded page only (${clipboardAllowed ? "allowed" : "denied"})`, async ({
    browser,
    browserName,
    serve,
  }) => {
    test.skip(
      browserName !== "chromium",
      "Antigravity's desktop sidecar runs in Chromium and Firefox does not implement clipboard-write Permissions-Policy",
    );
    const served = await serve(
      leafPage(
        "Sidecar clipboard",
        `<h1 id="h">Sidecar clipboard</h1>
<lf-group id="demo-group" label="Demo">
  <h2 id="demo-h">Demo</h2>
  <lf-code id="demo"><pre>mode: canary</pre></lf-code>
</lf-group>
<lf-sample id="nested" label="Nested sample">
  <template id="nested-source" data-sample>
    <h1>Sample</h1><p>No clipboard access here.</p>
  </template>
</lf-sample>`,
      ),
    );
    const sidecarDir = path.join(REPO_ROOT, "sidecars", "leaf");
    const snapshot = {
      conversationId: "conv-1",
      etag: "etag-1",
      pages: [
        {
          page: served.pageDir,
          title: "Sidecar clipboard",
          url: served.baseUrl,
          embed_url: served.baseUrl,
          questions: 1,
          threads: { open: 0, unread: 0 },
          harness: "antigravity",
          claim_session: "conv-1",
          session_name: "Test",
          session_alive: true,
        },
      ],
      otherPages: [],
    };
    const staticTypes: Readonly<Record<string, readonly [string, string]>> = {
      "/": ["index.html", "text/html; charset=utf-8"],
      "/app.js": ["app.js", "application/javascript; charset=utf-8"],
      "/styles.css": ["styles.css", "text/css; charset=utf-8"],
    };

    const server = http.createServer((req, res) => {
      const pathname = (req.url ?? "/").split("?", 1)[0]!;
      if (pathname === "/api/pages") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(snapshot));
        return;
      }
      const entry = staticTypes[pathname];
      if (!entry) {
        res.writeHead(404);
        res.end();
        return;
      }
      const [filename, contentType] = entry;
      const headers: Record<string, string> = { "Content-Type": contentType };
      if (pathname === "/" && !clipboardAllowed) {
        headers["Permissions-Policy"] = "clipboard-write=()";
      }
      res.writeHead(200, headers);
      res.end(fs.readFileSync(path.join(sidecarDir, filename)));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const sidecarPort = (server.address() as AddressInfo).port;

    try {
      const context = await browser.newContext({
        viewport: { width: 1200, height: 900 },
      });
      await allowClipboard(context);
      const page = await context.newPage();
      // Load sidecar on `localhost` while Leaf runs on `127.0.0.1:<other-port>`
      // to match Chromium's cross-origin iframe boundary.
      await page.goto(`http://localhost:${sidecarPort}/?conversationId=conv-1`);
      const frameEl = page.locator("#frame");
      await expect(frameEl).toBeVisible();
      const child = await contentFrameOf(frameEl);
      await waitUntilReady(child);

      await child.evaluate(() => {
        const win = window as Window & { clipboardWrites?: string[] };
        win.clipboardWrites = [];
        const writeText = Clipboard.prototype.writeText;
        Clipboard.prototype.writeText = function (value: string) {
          win.clipboardWrites!.push(value);
          return writeText.call(this, value);
        };
      });
      const copy = child.locator("#demo").getByRole("button", { name: "Copy code" });
      await copy.focus();
      await copyOutcomes.call("hear", copy);

      const words = "mode: canary";
      if (clipboardAllowed) {
        await page.keyboard.press("Enter");
        await expect(
          child
            .getByRole("region", { name: "Leaf" })
            .getByText("Code copied", { exact: true }),
        ).toBeVisible();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(words);
      } else {
        await copy.click();
        await consumeBrowserErrors(
          page,
          "Permissions policy violation: The Clipboard API",
        );
      }
      await copyOutcomes.waitFor("count", child);
      expect(await copyOutcomes.call("labels", child)).toEqual([
        clipboardAllowed ? "Code copied" : "Unable to copy code",
      ]);
      expect(
        await child.evaluate(
          () => (window as Window & { clipboardWrites?: string[] }).clipboardWrites,
        ),
      ).toEqual([words]);
      await expect(copy).toHaveAccessibleName("Copy code");

      // Nested `<lf-sample>` inside the embedded page keeps its own isolation.
      const sample = child.locator("#nested");
      await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
      const grandchild = await contentFrameOf(sample.locator("iframe"));
      expect(
        await grandchild.evaluate(() =>
          (
            document as Document & {
              featurePolicy: { allowsFeature(name: string): boolean };
            }
          ).featurePolicy.allowsFeature("clipboard-write"),
        ),
      ).toBe(false);
      // Leave sidecar before stopping its server on the passing path so its poll
      // loop cannot fire during teardown (omitted on failure to keep screenshots).
      await page.goto("about:blank");
    } finally {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeAllConnections();
      await closed;
    }
  });
}
