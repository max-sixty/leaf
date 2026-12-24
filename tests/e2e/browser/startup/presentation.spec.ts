/** How a page dresses what it shows: immediate reading, top-layer surfaces, panel
 *  rest preference, external link marks, reduced motion, reading regions, scroller
 *  edge marks, reader color scheme, and declarative shadow roots. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Browser, Locator, Page } from "playwright/test";
import type * as StartupPresentation from "../../../in_page/startup_presentation.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  holdRoutes,
  openPage,
  refuse,
  rendered,
  scrollSettled,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import {
  HELD_WIDGET,
  HELD_WIDGET_MODULE,
  hideAndShow,
  widgetFixture,
  withContext,
  withPage,
} from "./helpers.ts";

test.use({ watchShifts: false });

const PANEL = ".lf-floating-panel";
const startupPresentation = inPage<typeof StartupPresentation>(
  "tests/in_page/startup_presentation.js",
);

const expectAfterContent = (locator: Locator, expected: string) =>
  expect
    .poll(() => locator.evaluate((el) => getComputedStyle(el, "::after").content))
    .toBe(expected);

async function expectEdges(
  locator: Locator,
  state: {
    readonly scrolls?: boolean;
    readonly before?: boolean;
    readonly after?: boolean;
  },
) {
  if (state.scrolls !== undefined) {
    if (state.scrolls) await expect(locator).toHaveAttribute("data-lf-scrolls", /.*/);
    else await expect(locator).not.toHaveAttribute("data-lf-scrolls", /.*/);
  }
  for (const [attr, shown] of [
    ["data-lf-more-before", state.before],
    ["data-lf-more-after", state.after],
  ] as const) {
    if (shown === true) await expect(locator).toHaveAttribute(attr, "");
    else if (shown === false) await expect(locator).not.toHaveAttribute(attr, "");
  }
}

function widgetFiles(
  specs: readonly (readonly [string, string, Readonly<Record<string, unknown>>?])[],
): Record<string, string> {
  const registry: Record<string, unknown> = {};
  const files: Record<string, string> = {};
  for (const [tag, fixture, extra] of specs) {
    registry[tag] = {
      description: `Test widget ${tag}.`,
      attributes: { properties: {}, required: ["id"] },
      content: "empty",
      ...extra,
    };
    files[`page/widgets/${tag}.js`] = widgetFixture(`${fixture}.js`);
  }
  files["page/registry.json"] = JSON.stringify(registry);
  return files;
}

async function overPlainHttp(browser: Browser, localUrl: string) {
  const host = os.hostname().toLowerCase();
  const context = await browser.newContext();
  await context.route(`http://${host}:*/**`, async (route) => {
    try {
      const response = await route.fetch({
        url: route.request().url().replace(host, "127.0.0.1"),
      });
      await route.fulfill({ response });
    } catch {
      await refuse(route);
    }
  });
  return { context, url: localUrl.replace("127.0.0.1", host), host };
}

test("document is readable before presentation at its authored position across viewports", async ({
  browser,
  serve,
}) => {
  const served = await serve(leafPage("Startup", `<h1>Startup</h1>${HELD_WIDGET}`));
  for (const [width, hasTouch] of [
    [390, true],
    [740, true],
    [800, false],
    [1724, false],
  ] as const) {
    await test.step(`viewport ${width}px touch=${String(hasTouch)}`, () =>
      withContext(
        browser,
        { viewport: { width, height: 900 }, hasTouch },
        async (ctx) => {
          const page = await ctx.newPage();
          let initial: { x: number; y: number; width: number; height: number } | null =
            null;
          await holdRoutes(page, HELD_WIDGET_MODULE, async (held) => {
            await page.goto(served.url, { waitUntil: "commit" });
            await held;
            await expect(page.locator("h1")).toBeVisible();
            initial = await page.locator("body > main").boundingBox();
          });
          await waitUntilReady(page);
          const presented = (await page.locator("body > main").boundingBox())!;
          const bodyBox = (await page.locator("body").boundingBox())!;
          for (const key of ["x", "y", "width"] as const) {
            expect(Math.abs(presented[key] - initial![key])).toBeLessThanOrEqual(1);
          }
          await expect(page.locator(PANEL)).toHaveCount(1);
          await expect(page.locator("h1")).toBeVisible();
          expect(Math.abs(presented.y)).toBeLessThanOrEqual(1);
          expect(Math.abs(bodyBox.height - 900)).toBeLessThanOrEqual(1);
        },
      ));
  }
});

test("native popover and modal opened before modules stay above leaf", async ({
  browser,
  serve,
}) => {
  const head =
    "<style>#early {position:fixed; inset:0; margin:0; width:100vw; height:100vh;" +
    " max-width:none; max-height:none; background:rgb(200 20 20); border:0}</style>";
  for (const [kind, markup] of [
    [
      "popover",
      '<button id="open" popovertarget="early">Open menu</button>' +
        '<div id="early" popover><button popovertarget="early" popovertargetaction="hide">Close surface</button></div>',
    ],
    [
      "modal",
      '<button id="open" commandfor="early" command="show-modal">Open dialog</button>' +
        '<dialog id="early"><button commandfor="early" command="close">Close surface</button></dialog>',
    ],
  ] as const) {
    await test.step(kind, async () => {
      const served = await serve(
        leafPage("Early native surface", markup + HELD_WIDGET, { head }),
      );
      await withContext(
        browser,
        { viewport: { width: 1440, height: 900 } },
        async (ctx) => {
          const page = await ctx.newPage();
          await holdRoutes(page, HELD_WIDGET_MODULE, async (held) => {
            await page.goto(served.url, { waitUntil: "commit" });
            await held;
            await page.locator("#open").waitFor({ state: "visible" });
            await page.locator("#open").click();
            await expect(page.locator("#early")).toBeVisible();
          });
          await waitUntilReady(page);
          expect(
            await startupPresentation.call("standsOverPanel", page.locator("#early")),
          ).toBe(true);
          await page.getByRole("button", { name: "Close surface" }).click();
          await expect(page.locator("#early")).not.toBeVisible();
          await expect(page.locator(PANEL)).toBeVisible();
        },
      );
    });
  }
});

test("panel rest follows the reader across host pages, renews cookies, and falls back to storage", async ({
  browser,
  serve,
}) => {
  const first = await serve(
    leafPage("First", "<h1>First</h1><p>Body.</p>", { layout: "column" }),
  );
  const second = await serve(
    leafPage("Second", "<h1>Second</h1><p>Body.</p>", { layout: "column" }),
  );
  expect(new URL(first.url).port).not.toBe(new URL(second.url).port);

  for (const address of ["loopback", "plain http"] as const) {
    await test.step(`follows reader over ${address}`, async () => {
      const plain =
        address === "plain http" ? await overPlainHttp(browser, first.url) : null;
      const context =
        plain?.context ??
        (await browser.newContext({ viewport: { width: 1200, height: 900 } }));
      try {
        const firstUrl = plain?.url ?? first.url;
        const secondUrl = plain
          ? second.url.replace("127.0.0.1", plain.host)
          : second.url;
        const here = await openPage(await context.newPage(), firstUrl);
        await here.locator("body").focus();
        await here.keyboard.press(".");
        await expect(here.locator(PANEL)).toHaveAttribute("data-lf-rest", "mark");
        const there = await openPage(await context.newPage(), secondUrl);
        await expect(there.locator(PANEL)).toHaveAttribute("data-lf-rest", "mark");
        await there.locator("body").focus();
        await there.keyboard.press(".");
        await expect(there.locator(PANEL)).toHaveAttribute("data-lf-rest", "row");
        await hideAndShow(here);
        await expect(here.locator(PANEL)).toHaveAttribute("data-lf-rest", "row");
        expect([
          ...new Set(
            (await context.cookies()).filter((c) => !c.httpOnly).map((c) => c.name),
          ),
        ]).toEqual(["lf-chrome-rest"]);
        await here.close();
        await there.close();
      } finally {
        await context.close();
      }
    });
  }

  await test.step("opening a page renews the reader cookie", () =>
    withContext(browser, { viewport: { width: 1200, height: 900 } }, async (ctx) => {
      const page = await openPage(await ctx.newPage(), first.url);
      await page.evaluate(() => {
        document.cookie = `lf-chrome-rest=${encodeURIComponent(JSON.stringify("mark"))}; Path=/`;
      });
      await page.reload();
      await waitUntilReady(page);
      await expect(page.locator(PANEL)).toHaveAttribute("data-lf-rest", "mark");
      const kept = (await ctx.cookies()).filter((c) => c.name === "lf-chrome-rest");
      expect(kept).toHaveLength(1);
      expect(kept[0]!.expires).toBeGreaterThan(0);
    }));

  await test.step("cookie-less page keeps rest through reload via web storage", () =>
    withPage(
      browser,
      first.url,
      async (page) => {
        await page.locator("body").focus();
        await page.keyboard.press(".");
        await expect(page.locator(PANEL)).toHaveAttribute("data-lf-rest", "mark");
        await page.reload();
        await waitUntilReady(page);
        await expect(page.locator(PANEL)).toHaveAttribute("data-lf-rest", "mark");
      },
      {
        initScript:
          "Object.defineProperty(Document.prototype, 'cookie', { configurable: true, get() { return ''; }, set() {} });",
      },
    ));
});

test("column starts as row while other layouts start folded until chosen", async ({
  browser,
  serve,
}) => {
  const cases: readonly [string, string | null, "row" | "mark", boolean][] = [
    [
      leafPage("Workspace arrival", "<h1>Workspace</h1><p>Body.</p>", {
        layout: "workspace",
      }),
      "workspace",
      "mark",
      true,
    ],
    [
      leafPage(
        "Mixed views arrival",
        '<header><h1>Mixed</h1></header><lf-tabs id="views">' +
          '<lf-tab id="doc" label="Doc"><article class="layout-column"><p>Column view.</p></article></lf-tab>' +
          '<lf-tab id="app" label="App"><div class="layout-workspace"><p>Workspace view.</p></div></lf-tab></lf-tabs>',
        { layout: null },
      ),
      "column workspace",
      "mark",
      false,
    ],
    [
      leafPage("Custom arrival", "<h1>Custom</h1><p>Body.</p>", { layout: null }),
      null,
      "mark",
      false,
    ],
    [
      leafPage("Document arrival", "<h1>Document</h1><p>Body.</p>", {
        layout: "column",
      }),
      "column",
      "row",
      false,
    ],
  ];
  for (const [html, layoutAttr, rest, persistUnfold] of cases) {
    const served = await serve(html);
    await withPage(browser, served.url, async (page) => {
      if (layoutAttr === null) {
        expect(await page.locator("html").getAttribute("data-lf-layout")).toBeNull();
      } else {
        await expect(page.locator("html")).toHaveAttribute(
          "data-lf-layout",
          layoutAttr,
        );
      }
      await expect(page.locator(PANEL)).toHaveAttribute("data-lf-rest", rest);
      if (persistUnfold) {
        await page.locator("body").focus();
        await page.keyboard.press(".");
        await expect(page.locator(PANEL)).toHaveAttribute("data-lf-rest", "row");
        await page.reload({ waitUntil: "load" });
        await waitUntilReady(page);
        await expect(page.locator(PANEL)).toHaveAttribute("data-lf-rest", "row");
      }
    });
  }
});

test("projected external link wears the mark its href earns", async ({
  page,
  serve,
}) => {
  const registry = {
    "lf-feed": {
      description: "A project-supplied live feed.",
      attributes: {
        properties: { source: { type: "string" } },
        required: ["id", "source"],
      },
      content: "empty",
      inputs: {
        rows: { contract: "deployment-rows", source: "source", property: "value" },
      },
      example: '<lf-feed id="feed-example" source="deployments"></lf-feed>',
    },
    $data: {
      contracts: {
        "deployment-rows": {
          description: "Current deployment status rows.",
          schema: {
            type: "array",
            items: {
              type: "object",
              properties: {
                key: { type: "string", minLength: 1 },
                value: { type: "string" },
              },
              required: ["key", "value"],
              additionalProperties: false,
            },
          },
        },
      },
    },
  };
  const served = await serve(
    leafPage(
      "data projection",
      '<h1 id="title">Deployments</h1><p id="lede">Live status follows.</p><lf-feed id="deployments" source="deployments"></lf-feed>',
    ),
    {
      files: {
        "page/registry.json": JSON.stringify(registry),
        "page/widgets/lf-feed.js": widgetFixture("projected-feed-links.js"),
      },
    },
  );
  await served.setData("deployments", [
    { key: "api", value: "Ready" },
    { key: "worker", value: "Ready" },
  ]);

  await openPage(page, served.baseUrl);
  const links = page.locator('#deployments a[href="https://example.com/status"]');
  await expect(links).toHaveCount(2);
  await expect(links.first()).toHaveAttribute("data-lf-external", "");
  await expect(links.first()).toHaveAttribute("target", "_self");
  await expect(links.first()).toHaveAttribute("rel", "author");

  const api = page.locator('[data-lf-datum="api"] a');
  await served.setData("deployments", [
    { key: "api", value: "Running" },
    { key: "worker", value: "Ready" },
  ]);
  await expect(api).toHaveAttribute("href", "#title");
  await expect(api).not.toHaveAttribute("data-lf-external", "");
  await api.evaluate((link) => {
    (link as HTMLAnchorElement).href = "https://example.com/again";
  });
  await expect(api).toHaveAttribute("data-lf-external", "");
  await expect(api).toHaveAttribute("target", "_self");

  await page.evaluate(() => {
    const imgLink = Object.assign(document.createElement("a"), {
      id: "dyn-img-external",
      href: "https://example.com/logo",
      innerHTML:
        '<img alt="Logo" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">',
    });
    const iconText = Object.assign(document.createElement("a"), {
      id: "dyn-icon-label",
      href: "https://example.com/docs",
      innerHTML: '<svg width="12" height="12"></svg> Docs',
    });
    document.querySelector("#deployments")!.append(imgLink, iconText);
  });
  await expect(page.locator("#dyn-icon-label")).toHaveAttribute("data-lf-external", "");
  await expect(page.locator("#dyn-img-external")).not.toHaveAttribute(
    "data-lf-external",
    "",
  );
});

test("authors external link takes its mark from the theme", async ({
  browser,
  serve,
}) => {
  const source = leafPage(
    "outside",
    '<h1>Outside</h1><p>Read <a id="words" href="https://example.com/">the guide</a> ' +
      '<a id="picture" href="https://example.com/"><svg width="16" height="16"></svg></a></p>' +
      '<lf-draft id="draft"><pre>Read [the guide](https://example.com/)</pre></lf-draft>',
  );
  for (const [packages, reading, content] of [
    [[], false, "none"],
    [["ui"], false, '""'],
    [[], true, '""'],
  ] as const) {
    const served = await serve(source, { packages, reading });
    await withPage(browser, served.url, async (page) => {
      await expect(page.locator("#words")).toHaveAttribute("target", "_blank");
      await expectAfterContent(page.locator("#words"), content);
      await page.evaluate(() => {
        const drawn = document.createElement("div");
        drawn.dataset["lfGen"] = "";
        drawn.innerHTML =
          '<p data-lf-authored><a id="held" href="https://example.com/">the guide</a></p>';
        document.querySelector("main")!.append(drawn);
      });
      await expect(page.locator("#held")).toHaveAttribute("data-lf-external", "");
      await expectAfterContent(page.locator("#held"), content);
      await expectAfterContent(page.locator("#draft a"), '""');
      await expectAfterContent(page.locator("#picture"), "none");
    });
  }
});

test("reduced motion reaches declared shadow stages", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  const base = {
    description: "A package motion control.",
    attributes: { properties: { deep: { type: "boolean" } }, required: ["id"] },
    content: "empty",
  };
  const registry = {
    "lf-motion-light": {
      ...base,
      example: '<lf-motion-light id="light-example"></lf-motion-light>',
    },
    "lf-motion-shadow": {
      ...base,
      shadow: true,
      example: '<lf-motion-shadow id="shadow-example" deep></lf-motion-shadow>',
    },
  };
  const pkgDir = path.join(isolatedSession.dir, "motion-pkg");
  fs.mkdirSync(path.join(pkgDir, "widgets"), { recursive: true });
  fs.writeFileSync(path.join(pkgDir, "registry.json"), JSON.stringify(registry));
  fs.writeFileSync(
    path.join(pkgDir, "widget-shadow.css"),
    `lf-motion-light .pulse, :host(lf-motion-shadow) .pulse { animation: package-pulse 30s linear infinite; }
lf-motion-light .pulse::before, :host(lf-motion-shadow) .pulse::before { content: 'Activity'; animation: package-pulse 30s linear infinite; }
@keyframes package-pulse { from { opacity: .25; } to { opacity: 1; } }
lf-motion-light button, :host(lf-motion-shadow) button { transition: background-color 30s linear; background-color: rgb(10, 20, 30); }
lf-motion-light button.chosen, :host(lf-motion-shadow) button.chosen { background-color: rgb(40, 50, 60); }`,
  );
  const motion = widgetFixture("package-motion.js");
  for (const tag of Object.keys(registry)) {
    fs.writeFileSync(path.join(pkgDir, "widgets", `${tag}.js`), motion);
  }
  const served = await serve(
    leafPage(
      "Package motion",
      '<h1>Package motion</h1><lf-motion-light id="light"></lf-motion-light><lf-motion-shadow id="shadow" deep></lf-motion-shadow>',
    ),
    { packages: [pkgDir] },
  );

  const expectRunning = async (page: Page, toggleButton: boolean) => {
    for (const tree of ["light", "shadow"]) {
      const pulse = page.locator(`#${tree} .pulse`);
      await expect(pulse).toHaveCSS("animation-iteration-count", "infinite");
      expect(
        await pulse.evaluate((n) => n.getAnimations({ subtree: true }).length),
      ).toBe(2);
      const button = page.locator(`#${tree} button`);
      await expect(button).toHaveCSS("transition-duration", "30s");
      if (toggleButton) {
        await button.click();
        expect(await button.evaluate((n) => n.getAnimations().length)).toBe(1);
        await button.click();
      }
    }
  };

  for (const initialMotion of ["no-preference", "reduce"] as const) {
    await test.step(`initial reducedMotion=${initialMotion}`, () =>
      withPage(
        browser,
        served.url,
        async (page) => {
          if (initialMotion === "no-preference") {
            await expectRunning(page, true);
            await page.emulateMedia({ reducedMotion: "reduce" });
          }
          for (const tree of ["light", "shadow"]) {
            const pulse = page.locator(`#${tree} .pulse`);
            const button = page.locator(`#${tree} button`);
            await button.click();
            expect(
              await button.evaluate((n) => ({
                transition: getComputedStyle(n).transitionProperty,
                colour: getComputedStyle(n).backgroundColor,
                animations: n.getAnimations().length,
              })),
            ).toEqual({ transition: "none", colour: "rgb(40, 50, 60)", animations: 0 });
            await expect(pulse).toHaveCSS("animation-iteration-count", "1");
            await page.waitForFunction((id) => {
              const host = document.getElementById(id)!;
              const el = (host.shadowRoot ?? host).querySelector(
                ".pulse",
              ) as Element & {
                ends: unknown[];
              };
              return el.ends.length === 2;
            }, tree);
            expect(
              await pulse.evaluate((n) => n.getAnimations({ subtree: true }).length),
            ).toBe(0);
          }
          await page.emulateMedia({ reducedMotion: "no-preference" });
          await expectRunning(page, false);
        },
        { reducedMotion: initialMotion },
      ));
  }
});

test("settled and shadow links wear the external mark across revisions", async ({
  page,
  serve,
}) => {
  const authored = leafPage(
    "late links",
    '<h1>Late links</h1><lf-settled-link id="settled"></lf-settled-link><lf-shadow-link id="shadow"></lf-shadow-link>',
  );
  const served = await serve(authored, {
    reading: false,
    files: widgetFiles([
      [
        "lf-settled-link",
        "settled-link",
        { example: '<lf-settled-link id="settled"></lf-settled-link>' },
      ],
      [
        "lf-shadow-link",
        "shadow-link",
        { shadow: true, example: '<lf-shadow-link id="shadow"></lf-shadow-link>' },
      ],
    ]),
  });

  await openPage(page, served.baseUrl);
  await page.getByRole("button", { name: "Show shadow link" }).click();
  for (const [link, name] of [
    [page.locator("#settled-link"), "settled destination"],
    [page.locator("#shadow-link"), "shadow destination"],
  ] as const) {
    await expect(link).toHaveAccessibleName(name);
    await expect(link).toHaveAttribute("data-lf-external", "");
    await expectAfterContent(link, '""');
  }
  expect(
    await page.locator("#shadow-link").evaluate((link) => {
      const host = (link.getRootNode() as ShadowRoot).host as HTMLElement;
      const text = link.firstChild as Text;
      const last = document.createRange();
      last.setStart(text, text.length - 1);
      last.setEnd(text, text.length);
      host.style.display = "block";
      const apart: number[] = [];
      for (let width = 120; width <= 300; width += 1) {
        host.style.width = `${width}px`;
        const word = last.getBoundingClientRect();
        const mark = [...link.getClientRects()].at(-1)!;
        if (Math.abs(mark.top - word.top) > word.height / 2) apart.push(width);
      }
      const em = Number.parseFloat(getComputedStyle(link).fontSize);
      const width =
        [...link.getClientRects()].at(-1)!.right - last.getBoundingClientRect().right;
      return {
        drawn: getComputedStyle(link, "::after").maskImage !== "none",
        em: Math.round((width / em) * 10) / 10,
        apart,
      };
    }),
  ).toEqual({ drawn: true, em: 1, apart: [] });

  await served.publish(2, authored.replace("Late links", "Later links"), "later");
  await waitForRevision(page, 2);
  await expect(page.locator("#settled-link")).toHaveAttribute("data-lf-external", "");
  await expect(page.locator("#settled-link")).toHaveAccessibleName(
    "settled destination",
  );
});

test("reading regions read scroll behavior from stylesheet and announce shifts", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Reading regions",
      '<lf-pane id="outer-host" label="Outer"><header><button id="pane-heading">Pane heading</button></header>' +
        `<div id="outer-body"><lf-pane id="preview-host" label="Preview"><div id="preview-body">${"<p>Preview body</p>".repeat(20)}</div></lf-pane>${"<p>Outer body</p>".repeat(20)}</div></lf-pane>`,
      {
        head:
          "<style>.held #outer-body { height: 280px; overflow: auto; }" +
          ".held #preview-body { height: 120px; overflow: auto; }" +
          ".held.preview-flows #preview-body { height: auto; overflow: visible; }</style>",
      },
    ),
  );
  await openPage(page, served.url);
  const readings = await startupPresentation.call(
    "regionTransitions",
    page.locator("#outer-host"),
  );
  const outer = "lf-region:outer-host:body";
  const preview = "lf-region:preview-host:body";
  expect([readings.outerId, readings.previewId]).toEqual([outer, preview]);
  expect(readings.flow).toEqual({
    outer: "document",
    preview: "document",
    scroll_behavior: "flow",
  });
  expect(readings.held).toEqual({
    outer: "outer-body",
    preview: "preview-body",
    scroll_behavior: "bounded",
    focusRegion: outer,
  });
  expect(readings.previewFlows).toEqual({
    preview: "outer-body",
    scroll_behavior: "flow",
  });
  expect(readings.shifts).toEqual([
    [
      [outer, "document", "outer-body"],
      [preview, "document", "preview-body"],
    ],
    [[preview, "preview-body", "outer-body"]],
  ]);
  expect(readings.hiddenBounds).toBeNull();
  expect(readings.kept).toBe(true);
  const thisDocument = /^lf-region:[\d.]+:\d+$/;
  expect(readings.twinId).toMatch(thisDocument);
  expect(readings.stagedIds).toEqual(["lf-region:first:list", "lf-region:second:list"]);
  expect(readings.messageId).toMatch(thisDocument);
  expect(readings.messageRegions).toBe(2);
  expect(readings.phases).toEqual([
    ["before", false],
    ["before", true],
    ["after", false],
  ]);
});

test("pane, section, and widget reading regions track moves and layout revisions", async ({
  page,
  serve,
}) => {
  await test.step("pane registers its body across moves and revisions", async () => {
    const source = (body: string) =>
      leafPage(
        "a pane that moves",
        `<h1>Moving pane</h1><lf-pane id="moving-pane" label="Moving pane"><header>Heading</header><div id="${body}"><input value="Authored"></div></lf-pane>`,
      );
    const served = await serve(source("first-body"));
    await openPage(page, served.baseUrl);
    const first = await startupPresentation.call(
      "regionBody",
      page,
      "lf-region:moving-pane:body",
    );
    await served.publish(2, source("second-body"), "replace the pane's body");
    await waitForRevision(page, 2);
    const replaced = await startupPresentation.call(
      "regionBody",
      page,
      "lf-region:moving-pane:body",
    );
    expect([first, replaced]).toEqual(["first-body", "second-body"]);
    expect(
      await startupPresentation.call("paneMoved", page.locator("#moving-pane")),
    ).toEqual({
      retired: true,
      restored: "second-body",
      value: "User draft",
      label: "Moving pane",
      unwrapped: true,
    });
  });

  await test.step("ending a section region keeps typed shadow words", async () => {
    const source = (layout: "workspace" | "column") =>
      leafPage(
        "Shadow words",
        '<section id="notes"><template shadowrootmode="open"><input aria-label="Notes"></template><p>Notes</p></section><section id="other"><p>Other</p></section>',
        { layout },
      );
    const served = await serve(source("workspace"));
    await openPage(page, served.baseUrl);
    const region = "lf-region:notes:layout";
    expect(await startupPresentation.call("regionBody", page, region)).toBe("notes");
    await page.getByRole("textbox", { name: "Notes" }).fill("Typed words");
    await served.publish(2, source("column"), "make the page a column");
    await waitForRevision(page, 2);
    expect(await startupPresentation.call("regionBody", page, region)).toBeNull();
    await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue(
      "Typed words",
    );
  });

  await test.step("widget follows layout region gained and lost on revision", async () => {
    const source = (layout: "workspace" | "column") =>
      leafPage(
        "Moving widget",
        '<lf-code id="snippet"><pre><code>print("kept")</code></pre></lf-code><section id="other"><p>Other</p></section>',
        { layout },
      );
    const served = await serve(source("column"));
    await openPage(page, served.baseUrl);
    const reading = async () => ({
      region: await startupPresentation.call(
        "regionBody",
        page,
        "lf-region:snippet:layout",
      ),
      layout:
        (await page.locator("#snippet").getAttribute("data-lf-scroll")) === "layout",
    });
    expect(await reading()).toEqual({ region: null, layout: false });
    await served.publish(2, source("workspace"), "make the page a workspace");
    await waitForRevision(page, 2);
    expect(await reading()).toEqual({ region: "snippet", layout: true });
    await served.publish(3, source("column"), "make the page a column again");
    await waitForRevision(page, 3);
    expect(await reading()).toEqual({ region: null, layout: false });
  });
});

test("revisions and scripts add, rename, nest, unbound, and clip scroller edge marks", async ({
  page,
  serve,
}) => {
  const wide = '<span style="display:inline-block;width:900px">Wide</span>';

  await test.step("reach-probe and authored scroller across add, rename, remove", async () => {
    const source = (mode: string | null, authored: boolean) =>
      leafPage(
        "Scrollers",
        `<lf-reach-probe id="probe"${mode ? ` mode="${mode}"` : ""}></lf-reach-probe>` +
          `<div id="authored"${authored ? ' class="lf-scroll"' : ""} style="width:200px;white-space:nowrap">${wide}</div>`,
      );
    const served = await serve(source(null, false), {
      files: widgetFiles([
        [
          "lf-reach-probe",
          "scroller-reach-probe",
          {
            attributes: {
              properties: { mode: { enum: ["named", "unnamed"] } },
              required: ["id"],
            },
          },
        ],
      ]),
    });
    await openPage(page, served.baseUrl);
    const box = page.locator("#box");
    const authored = page.locator("#authored");
    const boxRegion = async () =>
      (await startupPresentation.call("regions", page)).find((r) => r.body === "box")
        ?.id ?? null;

    await expect(box).toHaveCount(0);
    await expectEdges(authored, { scrolls: false });

    await served.publish(2, source("unnamed", true), "add both scrollers");
    await waitForRevision(page, 2);
    for (const scroller of [box, authored]) {
      await expectEdges(scroller, { scrolls: true, after: true });
    }
    await box.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });
    await expectEdges(box, { before: true, after: false });

    await served.publish(3, source("named", false), "name one, unmark the other");
    await waitForRevision(page, 3);
    expect(await boxRegion()).toBe("lf-region:box:reader");
    await expectEdges(box, { before: true });
    await expectEdges(authored, { scrolls: false, after: false });

    await served.publish(4, source("unnamed", false), "unname the widget's box");
    await waitForRevision(page, 4);
    expect(await boxRegion()).toBeNull();
    await box.evaluate((el) => {
      el.scrollLeft = 0;
    });
    await expectEdges(box, { before: false, after: true });
  });

  await test.step("nested, clipped-by-revision, and script-unmarked scrollers", async () => {
    const innerWide = '<span style="display:inline-block;width:320px">Wide</span>';
    const source = (innerMarked: boolean, codeScrolls: boolean) =>
      leafPage(
        "Nested and clipped scrollers",
        `<div id="outer" class="lf-scroll" style="width:400px;white-space:nowrap">` +
          `<div id="revised"${innerMarked ? ' class="lf-scroll"' : ""} style="width:140px">${innerWide}</div>` +
          `<div id="scripted" style="width:140px">${innerWide}</div>${wide}</div>` +
          `<pre id="code"${codeScrolls ? ' class="lf-scroll" style="width:200px;white-space:pre"' : ' style="width:200px;white-space:pre;overflow:clip"'}>${"a long line of code ".repeat(20)}</pre>` +
          `<div id="own" class="lf-scroll" style="width:200px;overflow-x:auto;white-space:nowrap">${wide}</div>`,
      );
    const served = await serve(source(false, true));
    await openPage(page, served.baseUrl);
    const code = page.locator("#code");
    await expectEdges(page.locator("#outer"), { after: true });
    await expectEdges(code, { scrolls: true, after: true });

    await served.publish(2, source(true, false), "mark inner and clip code");
    await waitForRevision(page, 2);
    await page.evaluate(() => {
      document.getElementById("scripted")!.classList.add("lf-scroll");
      const pre = Object.assign(document.createElement("pre"), {
        id: "made",
        className: "lf-scroll",
        textContent: "a long line of code ".repeat(20),
      });
      pre.style.cssText = "width:200px;white-space:pre";
      document.querySelector("main")!.append(pre);
    });
    for (const sel of ["#revised", "#scripted", "#own", "#made"]) {
      await expectEdges(page.locator(sel), { scrolls: true, after: true });
    }
    await expectEdges(code, { scrolls: false, after: false });
    expect(await code.evaluate((el) => getComputedStyle(el).maskImage)).toBe("none");

    await page.evaluate(() => {
      document.getElementById("own")!.classList.remove("lf-scroll");
      const made = document.getElementById("made")!;
      made.classList.remove("lf-scroll");
      made.style.overflow = "clip";
    });
    for (const sel of ["#own", "#made"]) {
      await expectEdges(page.locator(sel), { scrolls: false, after: false });
    }
  });

  await test.step("bounded box marked lf-scroll keeps edges once unbounded", async () => {
    const source = (bound: boolean, marked: boolean) =>
      leafPage(
        "Bounded, then marked",
        `<div id="box"${bound ? ' data-bound="start"' : ""}${marked ? ' class="lf-scroll"' : ""} style="width:200px;white-space:nowrap"><span style="display:inline-block;width:380px">Wide</span></div>`,
      );
    const served = await serve(source(true, false));
    await openPage(page, served.baseUrl);
    await served.publish(2, source(true, true), "mark the bounded box");
    await waitForRevision(page, 2);
    await served.publish(3, source(false, true), "unbound it");
    await waitForRevision(page, 3);
    const box = page.locator("#box");
    await expect(box).not.toHaveAttribute("data-lf-bound", /.*/);
    await expectEdges(box, { scrolls: true });
    for (const [left, before, after] of [
      [0, false, true],
      [60, true, true],
      [180, true, false],
    ] as const) {
      await box.evaluate((el, x) => {
        el.scrollLeft = x;
      }, left);
      await expectEdges(box, { before, after });
    }
  });
});

test("widget-drawn scrollers, bounds, and widening text mark their edges", async ({
  page,
  serve,
}) => {
  const buildPage = (line: string) =>
    leafPage(
      "Widget scrollers",
      '<lf-region-inner-bound id="p-inner"></lf-region-inner-bound>' +
        '<lf-region-own-bound id="p-own"></lf-region-own-bound>' +
        '<lf-built id="p-built"></lf-built><lf-region-widen id="p-widen"></lf-region-widen>' +
        `<pre id="code" style="width:200px;white-space:pre">${line}</pre>` +
        '<pre id="scripted" style="width:200px;white-space:pre">short</pre>' +
        '<details open><summary>Log</summary><pre id="folded" style="width:200px;white-space:pre">short</pre></details>',
    );
  const served = await serve(buildPage("short"), {
    files: widgetFiles([
      ["lf-region-inner-bound", "region-inner-bound"],
      ["lf-region-own-bound", "region-own-bound"],
      ["lf-built", "built-scroller"],
      ["lf-region-widen", "region-widen"],
    ]),
  });
  await openPage(page, served.baseUrl);

  await test.step("inner bound, own bound, and dependency-built scrollers mark edges and slots", async () => {
    for (const [sel, checkRelative] of [
      ["#inner", true],
      ["#own", true],
      ["#built", false],
    ] as const) {
      const box = page.locator(sel);
      await expect(box).toHaveAttribute("data-lf-more-after", "");
      await expect(box).toHaveAttribute("data-lf-scrolls", /.*/);
      if (checkRelative) {
        expect(await box.evaluate((el) => getComputedStyle(el).position)).toBe(
          "relative",
        );
      }
    }
    const own = page.locator("#own");
    await expect(own).not.toHaveAttribute("data-lf-more-before", "");
    await own.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });
    await expect(own).toHaveAttribute("data-lf-more-before", "");
    await expect(own).not.toHaveAttribute("data-lf-more-after", "");
  });

  await test.step("words widening scrollers mark the edge they pass", async () => {
    const [box, code, scripted, folded] = ["#box", "#code", "#scripted", "#folded"].map(
      (s) => page.locator(s),
    ) as [Locator, Locator, Locator, Locator];
    await rendered(page);
    for (const scroller of [box, code, scripted, folded]) {
      await expect(scroller).not.toHaveAttribute("data-lf-more-after", "");
    }
    await page.getByRole("button", { name: "Widen" }).click();
    await expect(box).toHaveAttribute("data-lf-more-after", "");

    await served.publish(
      2,
      buildPage("a long line of code ".repeat(30)),
      "lengthen the line",
    );
    await waitForRevision(page, 2);
    await expect(code).toHaveAttribute("data-lf-more-after", "");

    const lengthen = (pre: Element) => {
      const words = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
      let last: Text | null = null;
      while (words.nextNode()) last = words.currentNode as Text;
      last!.appendData(" and more words".repeat(30));
    };
    await scripted.evaluate(lengthen);
    await expect(scripted).toHaveAttribute("data-lf-more-after", "");
    const summary = page.getByText("Log", { exact: true });
    await summary.click();
    await folded.evaluate(lengthen);
    await rendered(page);
    await summary.click();
    await expect(folded).toHaveAttribute("data-lf-more-after", "");
  });
});

test("widget reading regions keep identity across rebound, authored child bounds, and nesting", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Widget regions",
      '<lf-region-rebound id="rebound"></lf-region-rebound>' +
        `<lf-bounds-child id="bounds"><div id="child" style="--lf-bound: 120px">${"<p>Entry</p>".repeat(40)}</div></lf-bounds-child>` +
        '<lf-region-nested id="nested"></lf-region-nested>',
    ),
    {
      files: widgetFiles([
        ["lf-region-rebound", "region-rebound"],
        [
          "lf-bounds-child",
          "bounded-authored-child",
          {
            content: "markup",
            example:
              '<lf-bounds-child id="example"><div id="x"></div></lf-bounds-child>',
          },
        ],
        ["lf-region-nested", "region-nested"],
      ]),
    },
  );
  await openPage(page, served.url);

  await test.step("rebounded and named box keeps both regions", async () => {
    const boxRegions = async () =>
      (await startupPresentation.call("regions", page))
        .filter((r) => r.body === "box")
        .map((r) => r.id)
        .sort();
    const held = [await boxRegions()];
    for (let i = 0; i < 2; i += 1) {
      await page.getByRole("button", { name: "Next" }).click();
      await rendered(page);
      held.push(await boxRegions());
    }
    await expect(page.locator("#rebound")).not.toHaveAttribute("data-lf-failed", /.*/);
    expect(held.slice(0, 2)).toEqual([["lf-region:box:bound"], []]);
    expect(held[2]).toHaveLength(2);
    expect(held[2]).toContain("lf-region:box:bound");
  });

  await test.step("bound drawn on authored child opens at end", async () => {
    expect(
      await startupPresentation.call("regionBody", page, "lf-region:child:bound"),
    ).toBe("child");
    await page.waitForFunction(() => {
      const log = document.getElementById("child")!;
      return (
        log.scrollHeight > log.clientHeight &&
        log.scrollHeight - log.scrollTop - log.clientHeight <= 2
      );
    });
  });

  await test.step("nested same-name region keeps own identity and d scrolls outer", async () => {
    const regions = (await startupPresentation.call("regions", page))
      .filter((r) => r.body === "outer" || r.body === "inner")
      .map((r) => [r.body, r.host, r.id])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(regions).toEqual([
      ["inner", "inner", "lf-region:inner:reader"],
      ["outer", "host", "lf-region:host:reader"],
    ]);
    await page.getByRole("button", { name: "Heading" }).click();
    await page.keyboard.press("d");
    await page.waitForFunction(() =>
      ["outer", "inner"].some((id) => document.getElementById(id)!.scrollTop > 0),
    );
    expect(
      await page.evaluate(() =>
        ["outer", "inner"].filter((id) => document.getElementById(id)!.scrollTop > 0),
      ),
    ).toEqual(["outer"]);
  });
});

test("widget reading-region subjects clear and restore scroll position on shared boxes", async ({
  page,
  serve,
}) => {
  await test.step("omitting subject clears it and returning restores it", async () => {
    const served = await serve(
      leafPage("Subjects", '<lf-region-subjects id="probe"></lf-region-subjects>'),
      { files: widgetFiles([["lf-region-subjects", "region-subjects"]]) },
    );
    await openPage(page, served.url);
    const shown: (string | null)[] = [];
    for (const text of ["Subject A", "No subject", "Subject A"]) {
      await expect(page.locator("#reader")).toHaveText(text);
      await rendered(page);
      shown.push(
        (await startupPresentation.call("regions", page)).find(
          (r) => r.body === "reader",
        )!.subject,
      );
      await page.getByRole("button", { name: "Switch" }).click();
    }
    expect(shown).toEqual(["a", null, "a"]);
  });

  await test.step("subject regains its scroll position on a shared bounded box", async () => {
    const served = await serve(
      leafPage("Shared", '<lf-region-shared-box id="probe"></lf-region-shared-box>'),
      { files: widgetFiles([["lf-region-shared-box", "region-shared-box"]]) },
    );
    await openPage(page, served.url);
    await startupPresentation.waitFor("holdsRegion", page, ["lf-region:reader:bound"]);
    const reader = page.locator("#reader");
    const toggle = page.getByRole("button", { name: "Switch" });
    await toggle.click();
    await expect(reader).toContainText("Row 0 of subject A");
    await rendered(page);
    for (const amount of [550, 950]) {
      const before = await reader.evaluate((box) => box.scrollTop);
      await reader.hover();
      await page.mouse.wheel(0, amount);
      await page.waitForFunction(
        (prev) => document.querySelector("#reader")!.scrollTop > prev,
        before,
      );
      await scrollSettled(page, "#reader");
      await toggle.click();
      await rendered(page);
    }
    await expect(reader).toContainText("Row 0 of subject A");
    expect(
      Math.abs((await reader.evaluate((box) => box.scrollTop)) - 550),
    ).toBeLessThanOrEqual(1);
  });
});

test("reader snapshot records the document forced color scheme", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage("Forced scheme", '<h1 id="heading">A dark document</h1>', {
      head: "<style>:root { color-scheme: only dark; }</style>",
    }),
  );
  await withPage(
    browser,
    served.url,
    async () => {
      await expect
        .poll(() => {
          const name = fs
            .readdirSync(served.pageDir)
            .find((file) => /^reader@\d+\.json$/.test(file));
          if (!name) return null;
          return (
            JSON.parse(fs.readFileSync(path.join(served.pageDir, name), "utf8")) as {
              color_scheme?: string;
            }
          ).color_scheme;
        })
        .toBe("dark");
    },
    { colorScheme: "light" },
  );
});

const DECLARED_ROOTS = leafPage(
  "Declared roots",
  '<h1>Declared roots</h1><x-card id="card"><template shadowrootmode="open"><b>Shade</b> <slot></slot>' +
    '<x-card><template shadowrootmode="open"><i>Nested</i></template></x-card></template>light</x-card>' +
    '<x-own id="own"><template shadowrootmode="open">Declared</template></x-own>',
  {
    head: `<script>customElements.define("x-own", class extends HTMLElement {
  constructor() { super(); const d = this.shadowRoot?.textContent; this.attachShadow({ mode: "open" }).innerHTML = \`<b>Built over \${d}</b>\`; }
});</script>`,
  },
);

test(
  "custom element shows its declared shadow root across revisions",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(DECLARED_ROOTS);
    await openPage(page, served.baseUrl);
    const card = page.locator("#card");
    await expect(card.getByText("Shade")).toBeVisible();
    await expect(card.getByText("Nested")).toBeVisible();
    await expect(card.locator("template")).toHaveCount(0);
    await expect(page.locator("#own")).toHaveText("Built over Declared");

    fs.writeFileSync(
      path.join(served.pageDir, "index.html"),
      DECLARED_ROOTS.replace("Shade", "Awning").replace("Declared<", "Revised<"),
      "utf8",
    );
    await told(page);
    await expect(card.getByText("Awning")).toBeVisible();
    await expect(page.locator("#own")).toContainText("Built over");
    await expect(page.locator("#own > template")).toHaveCount(0);
  },
);
