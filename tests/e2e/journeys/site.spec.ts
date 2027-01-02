/** Published site journeys: product routes, public catalog, layout parity, live
 *  published examples, runtime recovery, cross-tab session activation, and opaque
 *  sample storage isolation. Kept in one spec file so parallel workers build the site once. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Route } from "playwright/test";
import type * as ThreadsInPanel from "../../../dev/in_page/threads_in_panel.ts";
import type * as SitePage from "../../in_page/site.ts";
import type * as ThreadReading from "../../in_page/thread_reading.ts";
import { renderRevision } from "../browser/check/helpers.ts";
import { expectQuestionsAnswered } from "../browser/projection/helpers.ts";
import {
  expandResolvedThreads,
  expectOpenThreads,
  openThreads,
  pageComment,
  PANEL_THREAD,
  setVisibility,
  writeField,
} from "../harness/actions.ts";
import { inPage } from "../harness/in-page.ts";
import { authenticatedUrl, runLeaf } from "../harness/serve.ts";
import { exampleMediaDir, REPO_ROOT, SERVED_TIMEOUT_MS } from "../harness/session.ts";
import { changeBars } from "../harness/change-bars.ts";
import {
  closePanelMenu,
  compareWith,
  contentFrameOf,
  evaluateProbe,
  holdRoutes,
  openPage,
  panelMenu,
  panelVersions,
  panelSettled,
  panelTab,
  panelView,
  rendered,
  resized,
  rootOverflow,
  select,
  sending,
  waitUntilReady,
} from "../harness/waits.ts";
import {
  consumeBrowserErrors,
  drainBrowserErrors,
  takeBrowserErrors,
} from "../harness/watches.ts";
import { expect, failedLoad, siteTest as test } from "./site-helpers.ts";
import { pressSampleControl } from "../browser/sample-reading-helpers.ts";

test.use({ watchShifts: false });

const sitePage = inPage<typeof SitePage>("tests/in_page/site.js");
const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");
const threadsInPanel = inPage<typeof ThreadsInPanel>("dev/in_page/threads_in_panel.js");

const CHROME_ROOT = "body > div.lf-chrome";
const CORPUS_PATH = path.join(REPO_ROOT, "examples", "corpus.html");
const FEATURE_GALLERY = path.join(
  REPO_ROOT,
  "examples",
  "developer",
  "feature-gallery.html",
);
const PAPER = {
  light: "rgb(250, 249, 245)",
  dark: "rgb(25, 24, 21)",
} as const;
const PHONE = { width: 390, height: 844 } as const;

const FIRST_ANSWER_RE =
  /(<script[^>]*data-lf-initial-state[^>]*>)([\s\S]*?)(<\/script>)/;

const COUNT_PROBES = `
window.__lfProbes = {asked: 0, handled: 0};
const nativeFetch = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  if (!String(input).includes("registry.json") || init.cache !== "no-store")
    return nativeFetch(input, init);
  window.__lfProbes.asked += 1;
  const headers = new Headers(init.headers);
  headers.set("Leaf-Test-Probe", "1");
  const answer = nativeFetch(input, {...init, headers});
  const handled = () => queueMicrotask(() => { window.__lfProbes.handled += 1; });
  answer.then(handled, handled);
  return answer;
};
`;

interface ProbeWindow extends Window {
  __originalDocument?: boolean;
  __lfProbes?: { asked: number; handled: number };
  __sessionChannel?: BroadcastChannel;
  __activationBarrier?: boolean;
  __sessionBroadcasts?: unknown[];
}

function authoredSourcesIn(directories: readonly string[]): string[] {
  const found: string[] = [];
  for (const dir of directories) {
    const fullDir = path.join(REPO_ROOT, dir);
    if (!fs.existsSync(fullDir)) continue;
    for (const name of fs.readdirSync(fullDir).sort()) {
      if (!name.endsWith(".html")) continue;
      const full = path.join(fullDir, name);
      if (full !== CORPUS_PATH && fs.statSync(full).isFile()) found.push(full);
    }
  }
  return found;
}

const productSources = () => authoredSourcesIn(["docs"]);

function authoredExamples(): string[] {
  const authored = authoredSourcesIn(["examples"]);
  expect(authored.length, "no authored examples to publish").toBeGreaterThan(0);
  return authored;
}

function publishedPages(): string[] {
  const pages = authoredSourcesIn(["examples", path.join("examples", "developer")]);
  expect(pages, "the core feature gallery is missing").toContain(FEATURE_GALLERY);
  return pages;
}

function framedRootExamples(): string[] {
  const framed = authoredExamples()
    .filter((file) =>
      /<main\b[^>]*\bclass="[^"]*\blayout-workspace\b/.test(
        fs.readFileSync(file, "utf8"),
      ),
    )
    .map((file) => path.basename(file, ".html"))
    .sort();
  expect(
    framed.length,
    "the corpus published no framed-root example to check",
  ).toBeGreaterThan(0);
  return framed;
}

function exampleVersionCount(source: string): number {
  const versionsDir = path.join(path.dirname(source), "versions");
  const stem = path.basename(source, ".html");
  if (!fs.existsSync(versionsDir)) return 1;
  const priors = fs
    .readdirSync(versionsDir)
    .filter((name) => new RegExp(`^${stem}\\.v[1-9][0-9]*\\.html$`).test(name));
  return priors.length + 1;
}

function readPageEvents(pageDir: string): Array<Record<string, unknown>> {
  return fs
    .readFileSync(path.join(pageDir, "events.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function versionRevisionsMap(
  events: ReadonlyArray<Record<string, unknown>>,
): Map<number, number> {
  const map = new Map<number, number>();
  for (const event of events) {
    if (event["kind"] === "version") {
      map.set(Number(event["version"]), Number(event["revision"]));
    }
  }
  return map;
}

function rewriteFirstAnswer(
  document: string,
  transform: (json: string) => string,
): string {
  const match = FIRST_ANSWER_RE.exec(document);
  if (!match) throw new Error("the document carries no state answer");
  const start = match.index + match[1]!.length;
  const end = start + match[2]!.length;
  return document.slice(0, start) + transform(match[2]!) + document.slice(end);
}

async function edgeDocument(route: Route, release?: string): Promise<void> {
  const response = await route.fetch();
  let document = rewriteFirstAnswer(await response.text(), (raw) => {
    const answer = JSON.parse(raw) as { headers: Record<string, string> };
    answer.headers["Leaf-Session"] = "passive";
    if (release !== undefined) answer.headers["Leaf-Release"] = release;
    return JSON.stringify(answer).replaceAll("<", "\\u003c");
  });
  if (release !== undefined) {
    const named = document.replace(
      /data-lf-release="[^"]+"/,
      `data-lf-release="${release}"`,
    );
    if (named === document) {
      throw new Error("the release control changed no declaration");
    }
    document = named;
  }
  await route.fulfill({ response, body: document });
}

async function saidNews(
  route: Route,
  reading: string,
  headers: Readonly<Record<string, string>>,
): Promise<void> {
  const parsed = new URL(route.request().url());
  const draftsUrl = new URL(parsed.pathname.replace(/stream$/, "drafts"), parsed.origin)
    .href;
  const answer = await route.fetch({ url: draftsUrl });
  const drafts = (await answer.json()) as {
    readonly store: unknown;
    readonly version: unknown;
  };
  const data = JSON.stringify({
    reading,
    drafts: { store: drafts.store, version: drafts.version },
  });
  const baseHeaders: Record<string, string> = {};
  for (const [name, value] of Object.entries(answer.headers())) {
    if (name !== "content-length" && name !== "content-type") {
      baseHeaders[name] = value;
    }
  }
  await route.fulfill({
    headers: { ...baseHeaders, ...headers },
    contentType: "text/event-stream",
    body: `event: freshness\ndata: ${data}\n\n`,
  });
}

async function navigateReady(page: Page, url: string): Promise<void> {
  await page.goto(url, { waitUntil: "load" });
  await waitUntilReady(page);
}

async function expectShowing(page: Page, version: number): Promise<void> {
  await expect(
    (await panelMenu(page)).locator('.lf-fp-item[data-lf-row="versions"]'),
  ).toContainText(`v${version}`);
  await closePanelMenu(page);
}

async function readOpenThreadCount(page: Page): Promise<number> {
  let held: number | null = null;
  await expect
    .poll(
      async () => {
        held = await threadReading.call("openThreadCount", page);
        return held !== null;
      },
      { message: "the page's saved threads never arrived", timeout: SERVED_TIMEOUT_MS },
    )
    .toBe(true);
  return held!;
}

async function sampleAddress(frame: Locator): Promise<string> {
  const src = (await frame.getAttribute("src")) ?? "\0";
  return src.split("#", 1)[0]!;
}

/** The title and first h1 an authored source carries, as the browser parses them. */
const wordsOf = (page: Page, source: string) =>
  page.evaluate((html) => {
    const parsed = new DOMParser().parseFromString(html, "text/html");
    const h1 = parsed.querySelector("h1")?.textContent ?? "";
    return { title: parsed.title, h1: h1.replace(/\s+/g, " ").trim() };
  }, source);

// --- Published product pages & examples ---

for (const name of ["index", "how-it-works", "internals"] as const) {
  test(`published product page ${name} passes the render gate`, async ({
    builtSite,
    isolatedSession,
    leafHost,
    watchedBrowser,
  }) => {
    const productDir = path.join(builtSite, "_leaf", "pages", name);
    const server = await leafHost.serve(productDir, isolatedSession.env);
    try {
      const url = authenticatedUrl(server.baseUrl, "versions/v1.html");
      const { findings } = await renderRevision(watchedBrowser.unwatched, url);
      expect(findings, findings.map((finding) => finding.text).join("\n")).toEqual([]);
    } finally {
      await server.stop();
    }
  });
}

// A figure caption in the product docs draws its title on a line of its own above its
// text, so page search finds the title's last word and the text's first apart.
for (const [stem, words] of [
  ["extending", "window The workspace"],
  ["internals", "there The quote"],
] as const) {
  test(`page search reads a docs caption's title apart from its text on ${stem}`, async ({
    browser,
    hostedSite,
  }) => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    await navigateReady(page, `${hostedSite.origin}/${stem}/`);
    await page.keyboard.press("/");
    await page.getByRole("searchbox", { name: "Search page text" }).fill(words);
    await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 1");
  });
}

test("the data-structures tables read on a phone without sideways scroll", async ({
  browser,
  hostedSite,
}) => {
  const page = await browser.newPage({
    viewport: { width: 640, height: PHONE.height },
  });
  await navigateReady(page, `${hostedSite.origin}/data-structures/`);
  for (const width of [640, 600, 360] as const) {
    await test.step(`width ${width}px`, async () => {
      await resized(page, width, PHONE.height);
      const scrolling = await page.evaluate(() =>
        [...document.querySelectorAll("table")]
          .filter((table) => table.scrollWidth - table.clientWidth > 1)
          .map((table) => table.closest("section")?.id ?? ""),
      );
      expect(scrolling).toEqual([]);
    });
  }
});

test("published example has the normal Leaf layout with site routes", async ({
  browser,
  hostedSite,
  serve,
}) => {
  const local = await serve.authored("wt-merge");
  const normal = await openPage(await browser.newPage(), local.url);
  const published = await openPage(
    await browser.newPage(),
    `${hostedSite.origin}/examples/wt-merge/`,
  );

  const readLayout = () =>
    Object.fromEntries(
      [
        ".lf-floating-panel",
        "body > main",
        "body > main h1",
        "#lede",
        "lf-merge-film",
      ].map((selector) => {
        const node = document.querySelector(selector)!;
        const box = node.getBoundingClientRect();
        const routes = document.querySelector("body > .example-nav");
        const phone = innerWidth < 704;
        const above =
          phone && node.closest("main") && routes
            ? routes.getBoundingClientRect().height
            : 0;
        const style = getComputedStyle(node);
        return [
          selector,
          {
            // In a wide window this workspace's blocks start below the routes and fill
            // what is left of its height.
            box: (phone
              ? [box.x, box.y - above, box.width, box.height]
              : [box.x, box.width]
            ).map((px) => px.toFixed(2)),
            padding: style.padding,
            font: style.fontFamily,
          },
        ];
      }),
    );

  for (const width of [390, 1200] as const) {
    for (const page of [normal, published]) {
      await resized(page, width, 900);
      await rendered(page);
    }
    expect(await published.evaluate(readLayout)).toEqual(
      await normal.evaluate(readLayout),
    );
    const routes = published.locator("body > .example-nav");
    await expect(routes.locator("a:visible")).toHaveText(["leaf", "Examples"]);
    const routesBox = (await routes.boundingBox())!;
    const title = (await published.locator("body > main h1").boundingBox())!;
    expect(title.y).toBeGreaterThanOrEqual(routesBox.y + routesBox.height);
  }
});

for (const width of [390, 1280] as const) {
  test(`an example leads to the front page and its own card at ${width}px`, async ({
    browser,
    hostedSite,
  }) => {
    const page = await browser.newPage({ viewport: { width, height: 664 } });
    const example = "/examples/course-page/";
    for (const [name, route, arrivesAt] of [
      ["leaf", "/", "h1"],
      ["Examples", "/examples/#example-course-page", `a[href="${example}"]`],
    ] as const) {
      await navigateReady(page, `${hostedSite.origin}${example}`);
      const routes = page.locator("body > .example-nav");
      await routes.getByRole("link", { name, exact: true }).click();
      await page.waitForURL(`${hostedSite.origin}${route}`);
      await waitUntilReady(page);
      await expect(page.locator(arrivesAt)).toBeInViewport();
    }
  });
}

test("every product route is a live Leaf page in both schemes and on a phone", async ({
  browser,
  hostedSite,
}) => {
  const failed: string[] = [];

  for (const documentPath of productSources()) {
    const name = path.basename(documentPath);
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    page.on("response", (response) => {
      if (response.status() >= 400) {
        failed.push(`${response.status()} ${response.url()}`);
      }
    });
    const stem = path.basename(name, ".html");
    const route = stem === "index" ? "/" : `/${stem}/`;
    await navigateReady(page, `${hostedSite.origin}${route}`);
    expect(await page.evaluate(() => document.compatMode), name).toBe("CSS1Compat");

    const source = fs.readFileSync(documentPath, "utf8");
    const words = await wordsOf(page, source);
    expect(words.title).toBeTruthy();
    expect(await page.title(), name).toBe(words.title);
    await expect(page.locator("#top h1")).toHaveText(words.h1);
    await expect(page.locator(CHROME_ROOT)).toHaveCount(1);
    await expect(page.locator("script[data-lf-server]")).toHaveCount(1);
    await expect(page.locator('link[rel="stylesheet"]')).toHaveCount(1);
    await expect(page.locator("main > .sitenote")).toHaveCount(0);
    if (source.includes("<lf-toc")) {
      expect(
        await page.locator("lf-toc a").count(),
        `${name}: the table of contents has no links`,
      ).toBeGreaterThan(0);
    }
    expect((await sitePage.call("servedClaim", page)).publication).toEqual({
      agent: "Agent",
    });
    if (name === "internals.html") {
      const diagram = page.locator("#agent-browser-architecture");
      await expect(diagram).toBeVisible();
      const width = await diagram.evaluate((el) => ({
        client: el.clientWidth,
        scroll: el.scrollWidth,
      }));
      expect(width.scroll).toBe(width.client);
    }
    for (const scheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      expect(
        await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
        `${name} (${scheme})`,
      ).toBe(PAPER[scheme]);
    }
    await resized(page, PHONE.width, PHONE.height);
    await rendered(page);
    const overflow = await rootOverflow(page);
    expect(overflow, `${name} scrolls ${overflow}px sideways on a phone`).toBe(0);
    expect(failed, `${name}: ${failed.slice(0, 3).join(", ")}`).toEqual([]);
  }
});

test("the public catalog is a visual index of full-page routes", async ({
  browser,
  builtSite,
  hostedSite,
}) => {
  const catalog = fs.readFileSync(
    path.join(REPO_ROOT, "docs", "examples.html"),
    "utf8",
  );
  const expected = new Set(
    [...catalog.matchAll(/<a\b[^>]*\bexample-link\b[^>]*>/g)].map(
      ([tag]) => /href="\/examples\/([^/"]+)\/"/.exec(tag)![1]!,
    ),
  );
  const authored = new Set(
    authoredExamples().map((source) => path.basename(source, ".html")),
  );
  const unlisted = [...authored].filter((stem) => !expected.has(stem));
  expect(
    unlisted.length,
    "the fixture has no unlisted example route to exercise",
  ).toBeGreaterThan(0);

  const previews = path.dirname(exampleMediaDir());
  const page = await browser.newPage();
  await navigateReady(page, `${hostedSite.origin}/examples/`);
  await expect(page.locator(CHROME_ROOT)).toHaveCount(1);
  const entries = page.locator(".example-catalog > li .example-link");
  expect(await entries.count()).toBe(expected.size);

  const pairs = await entries.evaluateAll((links) =>
    links.map((link) => ({
      href: link.getAttribute("href") ?? "",
      image: link.querySelector("img")?.getAttribute("src") ?? "",
    })),
  );
  const reached = new Set<string>();
  for (const pair of pairs) {
    const match = /^\/examples\/([a-z0-9-]+)\/$/.exec(pair.href);
    expect(match, JSON.stringify(pair)).not.toBeNull();
    const stem = match![1]!;
    const image = await page.request.get(new URL(pair.image, hostedSite.origin).href);
    expect(await image.body(), stem).toEqual(
      fs.readFileSync(path.join(previews, `example-${stem}.jpg`)),
    );
    reached.add(stem);
  }
  expect(reached).toEqual(expected);

  const images = entries.locator("img");
  const imageCount = await images.count();
  expect(imageCount).toBe(expected.size);
  for (let index = 0; index < imageCount; index += 1) {
    const image = images.nth(index);
    await image.scrollIntoViewIfNeeded();
    await expect(image).toBeVisible();
    expect(
      await image.evaluate((img: HTMLImageElement) => [
        img.naturalWidth,
        img.naturalHeight,
      ]),
    ).toEqual([896, 560]);
  }

  await expect(page.locator("iframe, lf-tabs")).toHaveCount(0);
  const publishedDirs = new Set(
    fs
      .readdirSync(path.join(builtSite, "examples"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  );
  expect(publishedDirs).toEqual(
    new Set(publishedPages().map((source) => path.basename(source, ".html"))),
  );
});

test("every published page stands as a live page with bounded workspaces", async ({
  browser,
  servedExample,
}) => {
  // Every wait inside is bounded; the sweep grows with the corpus.
  test.setTimeout(0);
  const framed = new Set(framedRootExamples());
  const pages = publishedPages();
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });

  for (const source of pages) {
    const stem = path.basename(source, ".html");
    const { url } = servedExample(stem);
    await navigateReady(page, url);
    await expectShowing(page, exampleVersionCount(source));
    await expect(page.locator(".lf-fp-icon")).toHaveAttribute(
      "aria-label",
      / · Agent awaits$/,
    );
    if (source === FEATURE_GALLERY) {
      const samples = page.locator("#bg-interactions lf-sample");
      await expect(samples).toHaveCount(3);
      await evaluateProbe(page, "startNearWork");
      for (const sample of await samples.all()) {
        await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
      }
    }
    if (framed.has(stem)) {
      framed.delete(stem);
      await expect(page.locator("body > main.layout-workspace")).toHaveCount(1);
      await expect(page.locator("body > main .sitenote")).toHaveCount(0);
      await sitePage.waitFor("workspaceRegionsScrollAlone", page);
    }
  }
  expect([...framed], "framed examples the sweep never opened").toEqual([]);
});

test("an example paints while its patch module loads and presentation keeps the shell", async ({
  browser,
  hostedSite,
}) => {
  const url = `${hostedSite.origin}/examples/pr-walkthrough/`;
  const page = await browser.newPage({ viewport: { width: 1724, height: 900 } });
  const { h1: title } = await wordsOf(
    page,
    fs.readFileSync(path.join(REPO_ROOT, "examples", "pr-walkthrough.html"), "utf8"),
  );
  let mountedShell: { readonly x: number; readonly y: number; readonly width: number } =
    {
      x: 0,
      y: 0,
      width: 0,
    };

  await holdRoutes(page, "**/widgets/lf-diff.js", async (held) => {
    await Promise.all([held, page.goto(url, { waitUntil: "commit" })]);
    await expect(page.locator("h1")).toHaveText(title);
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator("body > main")).toHaveCSS("pointer-events", "auto");
    expect(
      await page.evaluate(() => getComputedStyle(document.body, "::after").content),
      "the waiting sheet painted while state was held",
    ).toBe("none");

    expect(await page.locator("body").getAttribute("data-lf-presented")).toBeNull();
    const box = await page.locator("body > main").boundingBox();
    expect(box).not.toBeNull();
    mountedShell = { x: box!.x, y: box!.y, width: box!.width };
    await expect(page.locator("#pr-exact-patch")).not.toHaveAttribute(
      "data-lf-rendered",
      "",
    );
    await expect(page.locator("#pr-exact-patch details")).toHaveCount(0);
  });

  await page.waitForLoadState("load");
  await expect(page.locator("#pr-exact-patch")).toHaveAttribute("data-lf-rendered", "");
  await expect(page.locator("#pr-exact-patch details").first()).toBeVisible();
  await waitUntilReady(page);
  await expect(page.locator("#pr-reviewed-request .pr-brief")).toHaveAttribute(
    "data-lf-projection",
    "",
  );
  const presented = await page.locator("body > main").boundingBox();
  expect(presented).not.toBeNull();
  for (const key of ["x", "y", "width"] as const) {
    expect(Math.abs(presented![key] - mountedShell[key])).toBeLessThanOrEqual(1);
  }
});

test("a website example keeps its version identity, comparison, history and draft", async ({
  browser,
  servedExample,
}) => {
  const { pageDir, url } = servedExample("live-progress");
  const events = readPageEvents(pageDir);
  const mappings = versionRevisionsMap(events);
  const stampTs = new Map(
    events
      .filter((e) => e.kind === "version")
      .map((e) => [e["version"] as number, e["ts"] as string]),
  );
  const versions = [...mappings.entries()]
    .sort(([a], [b]) => a - b)
    .map(([version, revision]) => ({
      version,
      revision,
      url: `/versions/v${version}.html`,
      ts: stampTs.get(version),
    }));

  const page = await openPage(await browser.newPage(), url);
  await expectShowing(page, 2);
  const current = await sitePage.call("servedVersions", page, "api/state");
  expect(current.active?.revision).toBe(mappings.get(2));
  expect(current.active?.version).toBe(2);
  expect(current.active?.url.startsWith(`/revisions/r${mappings.get(2)}-`)).toBe(true);
  expect(current.active?.label).toBe("v2");
  expect(current.versions).toEqual(versions);

  await expect((await panelVersions(page)).locator(".lf-fp-version")).toHaveCount(2);
  await closePanelMenu(page);
  await Promise.all([
    page.waitForRequest(`${url}versions/v1.html`),
    compareWith(page, 1),
  ]);
  await expect(changeBars(page)).not.toHaveCount(0);

  await (
    await panelVersions(page)
  )
    .locator(".lf-fp-version:not([data-lf-current]) > .lf-fp-item")
    .click();
  await page.waitForURL(/\/examples\/live-progress\/versions\/v1\.html(?:\?pin=)?$/);
  await waitUntilReady(page);

  await expectShowing(page, 1);
  await expect(page.locator("#lp-rail")).toHaveCount(0);
  const markup = await page.evaluate(() =>
    fetch("../versions/v1.html").then((response) => response.text()),
  );
  expect(markup).toContain('<meta name="lf-version" content="1" data-lf-runtime>');
  expect(markup).toContain(
    `<meta name="lf-revision" content="${mappings.get(1)}" data-lf-runtime>`,
  );
  const pinned = await sitePage.call("servedVersions", page, "../api/state");
  expect(pinned.versions).toEqual(versions);

  await test.step("one draft stands at every version's address", async () => {
    await navigateReady(page, url);
    await writeField(await pageComment(page), "Kept across addresses");

    await navigateReady(page, `${url}versions/v1.html`);
    await expectShowing(page, 1);
    await expect(await pageComment(page)).toHaveJSProperty(
      "value",
      "Kept across addresses",
    );
  });
});

test("published examples run their page script and page widget", async ({
  browser,
  servedExample,
}) => {
  const coursePage = await openPage(
    await browser.newPage(),
    servedExample("course-page").url,
  );
  const picture = coursePage.locator("#lemons");
  const printed = () =>
    picture.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const before = await printed();
  await coursePage.locator("#print-flat").click();
  await expect.poll(printed).not.toBe(before);
  await expect(coursePage.locator("#look")).toHaveAttribute(
    "data-lf-playground-field-print",
    "flat",
  );

  const explorerPage = await openPage(
    await browser.newPage(),
    servedExample("data-explorer").url,
  );
  const showing = explorerPage.locator("#planets .count strong");
  await expect(showing).toHaveText("5,840");
  await explorerPage
    .locator("#explorer-lede")
    .getByRole("link", { name: "Twelve" })
    .click();
  await expect(showing).toHaveText("12");
});

test("published typed media loads from its page", async ({ browser, hostedSite }) => {
  const page = await openPage(
    await browser.newPage(),
    `${hostedSite.origin}/examples/playwright-trace-gallery/`,
  );
  const trace = page.locator("#release-trace");
  const shown = trace.locator(".lf-trace-image img").first();
  await expect(shown).toHaveJSProperty("complete", true);
  expect(
    await shown.evaluate((img: HTMLImageElement) => img.naturalWidth),
  ).toBeGreaterThan(0);
  const sourceKey = await trace.getAttribute("source");
  expect(sourceKey).toBeTruthy();
  const data = JSON.parse(
    fs.readFileSync(
      path.join(
        REPO_ROOT,
        "examples",
        "developer",
        "playwright-trace-gallery.data.json",
      ),
      "utf8",
    ),
  ) as Record<string, { readonly images: ReadonlyArray<{ readonly url: string }> }>;
  const urls = [...new Set(data[sourceKey!]!.images.map((image) => image.url))];
  const widths = await sitePage.call("loadedWidths", page, urls);
  expect(widths.length).toBeGreaterThan(1);
  expect(
    widths.every((width) => width > 0),
    JSON.stringify(widths),
  ).toBe(true);
});

test("a shipped log opens its example on its anchored thread with live widget", async ({
  browser,
  isolatedSession,
  servedExample,
}) => {
  const { pageDir, url } = servedExample("ship-review");
  const page = await openPage(await browser.newPage(), url);
  const state = JSON.parse(
    await runLeaf(["page", "state", pageDir, "--all"], isolatedSession.env),
  ) as { readonly threads: ReadonlyArray<{ readonly resolved: boolean }> };
  const opened = state.threads.filter((thread) => !thread.resolved).length;
  const resolved = state.threads.length - opened;
  expect(opened > 0 && resolved > 0, "shipped seed must cover both thread states").toBe(
    true,
  );

  await openThreads(page);
  await expect((await panelTab(page, "Threads")).locator(".lf-fp-count")).toHaveText(
    String(opened),
  );
  await expandResolvedThreads(page);
  await panelSettled(page, true, "threads");
  await expect(
    page.locator(`${panelView("threads")} .lf-fp-thread[data-lf-resolved]`),
  ).toHaveCount(resolved);

  const row = page.locator('.lf-fp-thread[data-lf-key="7b3e0a41"]');
  await expect(row).toHaveCount(1);
  await threadsInPanel.call("choose", page);
  await row.click();
  const thread = page.locator(PANEL_THREAD);
  await expect(thread.locator(".lf-thread-quote")).toHaveText(
    "One reconnect in about 40",
  );
  expect(
    await thread.locator(".lf-thread-quote-head[data-lf-detached]").count(),
    "the shipped anchor found nothing on the page it was captured from",
  ).toBe(0);
  expect(await page.evaluate(() => [...CSS.highlights.keys()])).toContain("lf-mark");

  const item = page.locator("#off-slip");
  await expect(item).toBeVisible();
  expect(
    await item.locator("[data-lf-offer]").count(),
    "the group renders on the site with nothing to press",
  ).toBeGreaterThan(0);
});

test("shipped data opens in its package projection", async ({
  browser,
  servedExample,
}) => {
  const page = await openPage(
    await browser.newPage(),
    servedExample("orders-store").url,
  );
  const metric = page
    .locator('lf-metric[source="orders"][key="checkout_writes"]')
    .first();
  await expect(metric).toContainText("1,236");
  await expectQuestionsAnswered(page, "0/1");
  await expect(page.locator(".lf-fp-icon")).toBeVisible();
});

test("a published example has no agent, and keeps a comment without inventing a reply", async ({
  browser,
  servedExample,
}) => {
  const { pageDir, url } = servedExample("triage-board");
  const page = await openPage(await browser.newPage(), url);
  await test.step("no agent claims the page, and /api/view answers", async () => {
    await expect(page.locator(".sitenote")).toHaveCount(0);
    expect(await page.locator(".lf-fp-icon").getAttribute("data-lf-tone")).toBe(
      "ready",
    );
    expect(await sitePage.call("servedClaim", page)).toEqual({
      publication: { agent: "Agent" },
      ownTask: false,
      sessionAlive: null,
      listening: false,
    });
    expect(
      fs
        .readdirSync(pageDir)
        .filter((name) => name.startsWith("service") && name.endsWith(".json")),
    ).toEqual([]);
    expect(await sitePage.call("viewAnswer", page)).toEqual({
      status: 200,
      revision: 1,
    });
  });

  await test.step("a comment persists across reload with no agent reply", async () => {
    const openedWith = await readOpenThreadCount(page);
    const box = await page.locator("#triage-lede").boundingBox();
    expect(box).not.toBeNull();
    await select(
      page,
      [box!.x + 4, box!.y + 8],
      [box!.x + box!.width - 40, box!.y + box!.height - 8],
    );
    const selected = await page.evaluate(() => getSelection()?.toString() ?? "");
    expect(selected.trim()).toBeTruthy();

    await expect(page.locator(".lf-response-control")).toBeVisible();
    await writeField(
      page.locator(".lf-anchored-comment-box-draft leaf-text"),
      "Can the migration fix ship first?",
    );
    await sending(page, "the anchored comment", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );

    const openWritten = async () => {
      await threadsInPanel.call("choose", page);
      await openThreads(page);
      await page
        .locator(".lf-fp-thread")
        .filter({ hasText: "Can the migration fix ship first?" })
        .click();
      return page.locator(PANEL_THREAD);
    };

    await expectOpenThreads(page, openedWith + 1);
    let thread = await openWritten();
    await expect(thread).toContainText("Can the migration fix ship first?");
    await expect(thread.locator(".lf-thread-quote")).toContainText(
      selected.trim().slice(0, 40),
    );
    await expect(thread.locator(".lf-msg[data-lf-author=agent]")).toHaveCount(0);

    await page.reload({ waitUntil: "load" });
    await waitUntilReady(page);
    thread = await openWritten();
    await expect(thread).toContainText("Can the migration fix ship first?");
    await expect(thread.locator(".lf-thread-quote")).toContainText(
      selected.trim().slice(0, 40),
    );
    await expect(thread.locator(".lf-msg[data-lf-author=agent]")).toHaveCount(0);
  });
});

test("a published page keeps a decision across a reload, and what a user leaves there to itself", async ({
  browser,
  servedExample,
}) => {
  const { url } = servedExample("heat-loss");
  const page = await openPage(await browser.newPage(), url);
  await test.step("a decision survives reload", async () => {
    await expectQuestionsAnswered(page, "0/1");
    await expect(page.locator(".lf-fp-icon")).toBeVisible();
    const readChosen = () =>
      page.evaluate(() =>
        [...document.querySelectorAll("lf-option[selected]")].map((o) => o.id),
      );

    await sending(page, "the published option pick", () =>
      page.locator("#heat-opt-floor .lf-pick").click(),
    );
    await expect(page.locator("#heat-first")).toHaveAttribute(
      "data-lf-user-override",
      "1",
    );
    expect(await readChosen()).toContain("heat-opt-floor");
    await expectQuestionsAnswered(page, "1/1");

    await page.reload({ waitUntil: "load" });
    await waitUntilReady(page);
    await expectQuestionsAnswered(page, "1/1");
    expect(await readChosen()).toContain("heat-opt-floor");
  });

  await test.step("a comment and a scroll stay on their page", async () => {
    await writeField(await pageComment(page), "Where does this go?");
    await page.locator(".lf-fp-field .lf-compose-submit").click();
    await expectOpenThreads(page, 1);

    await page.evaluate(() =>
      document.scrollingElement!.scrollTo({ top: 1500, behavior: "instant" }),
    );
    expect(
      await page.evaluate(() => document.scrollingElement!.scrollTop),
      "the document did not scroll, so the landmark under test was never written",
    ).toBeGreaterThan(0);

    const plainSource = authoredExamples().find((source) => {
      const stem = path.basename(source, ".html");
      return (
        stem !== "heat-loss" &&
        !fs.existsSync(path.join(path.dirname(source), `${stem}.jsonl`))
      );
    });
    expect(plainSource, "no logless sibling example found").toBeDefined();
    const { url: plainUrl } = servedExample(path.basename(plainSource!, ".html"));
    await navigateReady(page, plainUrl);
    await expectOpenThreads(page, 0);
    expect(
      await page.evaluate(() => document.scrollingElement!.scrollTop),
      "the second example opened at the offset left on the first",
    ).toBe(0);
  });
});

// --- Website runtime recovery, cross-tab activation, and sample isolation ---

test("a replaced private server keeps the active tab", async ({
  browser,
  servedExample,
}) => {
  const { url } = servedExample("triage-board");
  const page = await openPage(await browser.newPage(), url);
  await page.evaluate(() => {
    (window as ProbeWindow).__originalDocument = true;
  });
  const reading = (await page.locator("body").getAttribute("data-lf-reading")) ?? "";
  let replaced = false;
  const askedAgain = Promise.withResolvers<void>();

  const replacement = async (route: Route) => {
    if (replaced) {
      askedAgain.resolve();
      await route.continue();
      return;
    }
    replaced = true;
    await saidNews(route, reading, {
      "leaf-session": "active",
      "leaf-server": "replacement-private-server",
    });
  };

  await page.route("**/api/stream", replacement);
  await setVisibility(page, "hidden", "visible");
  // The page asks again once it has handled the replacement's answer.
  await askedAgain.promise;
  await page.unroute("**/api/stream", replacement);
  await waitUntilReady(page);
  expect(
    await page.evaluate(() => (window as ProbeWindow).__originalDocument === true),
  ).toBe(true);
});

test("a document on a dead release asks for one replacement", async ({
  browser,
  servedExample,
}) => {
  const { url } = servedExample("triage-board");
  const page = await browser.newPage();
  await page.clock.install();
  await page.addInitScript(COUNT_PROBES);
  const documents: string[] = [];
  const rounds: string[] = [];

  const answer = async (route: Route) => {
    const request = route.request();
    if (request.resourceType() === "document") {
      documents.push(request.url());
      await route.continue();
    } else {
      // A document also reads its registry as it opens, which asks for nothing again.
      if (documents.length > 1 && request.headers()["leaf-test-probe"]) {
        rounds.push(request.url());
      }
      await route.fulfill({ status: 404, contentType: "text/plain", body: "" });
    }
  };

  await page.route("**/leaf.js", answer);
  await page.route("**/first-paint.js", answer);
  await page.route("**/registry.json", answer);
  await page.route(url, answer);
  await page.route(`${url}?*`, answer);
  await page.goto(url, { waitUntil: "load" });

  const banner = page.getByText("Leaf couldn’t start. Reload to try again.");
  await expect(banner).toBeVisible();
  for (let i = 0; i < 3; i += 1) {
    await page.clock.runFor(1000);
  }
  expect(rounds).toEqual([]);
  expect(documents).toHaveLength(2);
  expect(documents[1]).toContain("_leaf-recovered");
  expect(await page.evaluate(() => location.href)).not.toContain("_leaf-recovered");
  await expect(banner).toBeVisible();
  const refused: Parameters<typeof consumeBrowserErrors>[1] = (problem) => {
    const failed = failedLoad(problem);
    if (!failed) return false;
    const pathname = new URL(failed).pathname;
    return /\/(leaf\.js|first-paint\.js|registry\.json)$/.test(pathname);
  };
  // Firefox can report a refused file after the page has said so, and a closed page
  // reports nothing more.
  await consumeBrowserErrors(page, refused);
  await page.close();
  drainBrowserErrors(page, refused);
});

test("a page that starts after a fault takes its notice back and stops probing", async ({
  browser,
  servedExample,
}) => {
  const { url } = servedExample("triage-board");
  const page = await browser.newPage();
  await page.clock.install();
  await page.addInitScript(
    "document.addEventListener('DOMContentLoaded', () => { throw new Error('planted fault'); });",
  );
  await page.addInitScript(COUNT_PROBES);

  await page.goto(url, { waitUntil: "load" });
  const notice = page.getByText("Leaf couldn’t start. This page reloads when it can.");
  await expect(page.locator("body")).toHaveAttribute("data-lf-presented", "1");
  await expect(page.locator("html")).toHaveAttribute(
    "data-lf-startup-error",
    /planted fault/,
  );
  await expect(notice).toHaveCount(0);
  await expect(page.locator(".lf-fp-icon")).toBeVisible();

  const waitIdle = () =>
    page.waitForFunction(() => {
      const probes = (window as ProbeWindow).__lfProbes;
      return Boolean(probes && probes.asked === probes.handled);
    });
  await waitIdle();
  const before = await page.evaluate(() => (window as ProbeWindow).__lfProbes!.asked);
  for (let i = 0; i < 3; i += 1) {
    await page.clock.runFor(1000);
    await waitIdle();
  }
  expect(await page.evaluate(() => (window as ProbeWindow).__lfProbes!.asked)).toBe(
    before,
  );
  await consumeBrowserErrors(page, "planted fault");
});

test("a probe in flight leaves a page that started alone", async ({
  browser,
  servedExample,
}) => {
  const { url } = servedExample("triage-board");
  const page = await browser.newPage();
  await page.addInitScript(
    "setTimeout(() => { throw new Error('planted fault'); }, 10);",
  );
  await page.addInitScript(COUNT_PROBES);

  const documents: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "document") documents.push(request.url());
  });

  let heldRoute: Route | null = null;
  const firstProbe = Promise.withResolvers<Route>();
  await page.route("**/registry.json", async (route) => {
    if (heldRoute !== null || !("leaf-test-probe" in route.request().headers())) {
      await route.continue();
      return;
    }
    heldRoute = route;
    firstProbe.resolve(route);
  });

  await page.goto(url, { waitUntil: "domcontentloaded" });
  const held = await firstProbe.promise;
  await expect(page.locator("body")).toHaveAttribute("data-lf-upgraded", "1");

  await held.fulfill({ status: 404, contentType: "text/plain", body: "" });
  const answered = await held.request().response();
  expect(answered?.status(), "the held round's answer never landed").toBe(404);
  await page.waitForFunction(
    () => ((window as ProbeWindow).__lfProbes?.handled ?? 0) >= 1,
  );
  expect(documents).toHaveLength(1);
  await expect(
    page.getByText("Leaf couldn’t start. This page reloads when it can."),
  ).toHaveCount(0);
  takeBrowserErrors(page);
});

test("session activation reaches other tabs of the same page and release only", async ({
  browser,
  servedExample,
}) => {
  const { pageDir, url } = servedExample("triage-board");
  const { url: otherUrl } = servedExample("heat-loss");
  const context = await browser.newContext();
  await context.addInitScript(`
    window.BroadcastChannel = class extends BroadcastChannel {
      constructor(name) {
        super(name);
        if (name.startsWith('leaf-session') && !window.__sessionChannel)
          window.__sessionChannel = this;
      }
    };
  `);
  const [leader, follower, otherPage, otherRelease] = await Promise.all([
    context.newPage(),
    context.newPage(),
    context.newPage(),
    context.newPage(),
  ]);
  const pages = [leader, follower, otherPage, otherRelease] as const;
  const differentRelease = "f".repeat(64);
  const revisions = versionRevisionsMap(readPageEvents(pageDir));
  const latestVersion = Math.max(...revisions.keys());
  const versionUrl = `${url}versions/v${latestVersion}.html`;

  const addresses = [url, versionUrl, otherUrl, `${url}?other-release`] as const;
  for (let i = 0; i < pages.length; i += 1) {
    const tab = pages[i]!;
    const address = addresses[i]!;
    const isOtherRelease = tab === otherRelease;
    const passiveSession = async (route: Route) => {
      const response = await route.fetch();
      const headers: Record<string, string> = {
        ...response.headers(),
        "leaf-session": "passive",
      };
      if (isOtherRelease) headers["leaf-release"] = differentRelease;
      await route.fulfill({ response, headers });
    };
    await tab.route("**/api/state*", passiveSession);
    await tab.route("**/registry.json", passiveSession);
    await tab.route(address, (route) =>
      edgeDocument(route, isOtherRelease ? differentRelease : undefined),
    );
    await navigateReady(tab, address);
    await sitePage.call("countActivations", tab);
    await tab.evaluate(() => {
      const win = window as ProbeWindow;
      win.__activationBarrier = false;
      win.__sessionChannel!.addEventListener("message", (event: MessageEvent) => {
        if ((event.data as { activationBarrier?: boolean } | null)?.activationBarrier) {
          win.__activationBarrier = true;
        }
      });
    });
  }

  const names = await Promise.all(
    pages
      .slice(1)
      .map((tab) => tab.evaluate(() => (window as ProbeWindow).__sessionChannel!.name)),
  );
  await sitePage.call("admitActiveSession", leader, 200);
  await leader.evaluate((channelNames: string[]) => {
    const win = window as ProbeWindow;
    for (const name of new Set(channelNames)) {
      const sender =
        win.__sessionChannel!.name === name
          ? win.__sessionChannel!
          : new BroadcastChannel(name);
      sender.postMessage({ activationBarrier: true });
      if (sender !== win.__sessionChannel) sender.close();
    }
  }, names);

  for (const tab of pages.slice(1)) {
    await tab.waitForFunction(() =>
      Boolean((window as ProbeWindow).__activationBarrier),
    );
  }
  expect(
    await Promise.all(pages.map((tab) => sitePage.call("sessionActivations", tab))),
  ).toEqual([1, 1, 0, 0]);
  expect(
    await Promise.all(pages.map((tab) => sitePage.call("sessionIsActive", tab))),
  ).toEqual([true, true, false, false]);
});

test("news preserves session activation without rebroadcasting", async ({
  browser,
  servedExample,
}) => {
  const { url } = servedExample("triage-board");
  const page = await browser.newPage();
  await page.addInitScript(`
    const post = BroadcastChannel.prototype.postMessage;
    window.__sessionBroadcasts = [];
    BroadcastChannel.prototype.postMessage = function(value) {
      if (this.name.startsWith('leaf-session:')) window.__sessionBroadcasts.push(value);
      return post.call(this, value);
    };
  `);

  const passive = async (route: Route) => {
    const answer = await route.fetch();
    await route.fulfill({
      response: answer,
      headers: { ...answer.headers(), "leaf-session": "passive" },
    });
  };

  let newsCount = 0;
  const active = async (route: Route) => {
    newsCount += 1;
    await saidNews(route, "a private server's reading", {
      "leaf-session": "active",
      "leaf-server": "private-server",
    });
  };

  await page.route(url, (route) => edgeDocument(route));
  await page.route("**/api/state*", passive);
  await page.route("**/registry.json", passive);
  await page.route("**/api/stream", active);
  await navigateReady(page, url);

  await sitePage.call("countActivations", page);
  await sitePage.call("admitActiveSession", page, 503);
  await page.waitForFunction(
    () => ((window as ProbeWindow).__sessionBroadcasts?.length ?? 0) === 1,
  );
  await page.waitForResponse("**/api/stream");
  await page.waitForResponse("**/api/stream");
  expect(newsCount).toBeGreaterThanOrEqual(2);
  expect(await sitePage.call("sessionActivations", page)).toBe(1);
  expect(
    await page.evaluate(() => (window as ProbeWindow).__sessionBroadcasts),
  ).toEqual([{ active: true }]);
  expect(await sitePage.call("sessionIsActive", page)).toBe(true);
});

test("a sample keeps ephemeral storage and presents uploaded media across reset", async ({
  browser,
  serve,
}) => {
  const served =
    await serve(`<!doctype html><html><head><title>Sample state</title></head><body><main>
      <lf-sample id="practice" label="practice page">
        <template id="practice-page" data-sample><p id="copy">Practice here.</p></template>
      </lf-sample>
    </main></body></html>`);
  const page = await openPage(await browser.newPage(), served.url);
  const sample = page.locator("#practice");
  const frame = sample.locator("iframe");
  expect(
    await frame.evaluate((el: HTMLIFrameElement) => el.contentDocument === null),
  ).toBe(true);

  const childFrame = await contentFrameOf(frame);
  const result = await sitePage.call("sampleKeeps", childFrame);
  expect(result.denied && result.retained && result.preferred).toBe(true);
  expect(result.shown).toBe(true);
  expect(result.path?.startsWith("/media/")).toBe(true);
  expect(result.url.startsWith(`${await sampleAddress(frame)}media/`)).toBe(true);

  await pressSampleControl(sample, "Reset");
  await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
  const resetFrame = await contentFrameOf(frame);
  expect(await sitePage.call("sampleReset", resetFrame, result.rest)).toBe(true);
});

test("a sample's contained page keeps its own storage and sends pagehide to its own server", async ({
  browser,
  serve,
}) => {
  const served =
    await serve(`<!doctype html><html><head><title>Contained sample</title></head><body><main>
      <lf-sample id="practice" label="practice page">
        <template id="practice-page" data-sample><p id="copy">Practice here.</p></template>
      </lf-sample>
    </main></body></html>`);
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await openPage(await context.newPage(), served.url);
  const sample = page.locator("#practice");
  await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
  const frame = sample.locator("iframe");
  expect(await frame.getAttribute("srcdoc")).toBeFalsy();

  const containedDocument = frame.contentFrame().locator("html");
  expect(
    await containedDocument.evaluate(
      () => document.doctype?.name === "html" && Boolean(document.scrollingElement),
    ),
  ).toBe(true);

  await page.evaluate(() => sessionStorage.setItem("lf-view", "outer reading"));
  const childFrame = await contentFrameOf(frame);
  const storage = await sitePage.call("containedStore", childFrame);
  expect(storage.liveRoot).toBe(true);
  expect(
    await containedDocument.evaluate(() => {
      try {
        return sessionStorage.length;
      } catch (error) {
        return (error as Error).name;
      }
    }),
  ).toBe("SecurityError");

  const interactionUrl = `${await sampleAddress(frame)}api/interaction`;
  const [departure] = await Promise.all([
    page.waitForResponse((response) => {
      if (response.url() !== interactionUrl) return false;
      const body = response.request().postDataJSON() as {
        readonly entries?: ReadonlyArray<{ readonly type?: string }>;
      } | null;
      return Boolean(body?.entries?.some((entry) => entry.type === "pagehide"));
    }),
    containedDocument.evaluate(() => {
      dispatchEvent(new PageTransitionEvent("pagehide"));
    }),
  ]);
  expect(departure.ok()).toBe(true);
  expect(await page.evaluate(() => sessionStorage.getItem("lf-view"))).toBe(
    "outer reading",
  );
});
