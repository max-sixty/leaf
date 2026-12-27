/** Initial presentation, durable embedding, About metadata, multi-tab SSE sharing,
 *  idle clock quiescence, clock paint isolation, reader snapshots, and late shadow errors. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import type * as RenderStartup from "../../in_page/render_startup.ts";
import { ticked } from "../browser/projection/helpers.ts";
import {
  KERNEL_PROTOCOL,
  serveDataProjection,
  setVisibility,
  widgetFixture,
} from "../browser/startup/helpers.ts";
import { pageComment, selectWords, writeField } from "../harness/actions.ts";
import { expect, test as base } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import {
  leafPage,
  LONG_PAGE,
  runLeaf,
  type ServeFixture,
  startServer,
} from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import {
  contentFrameOf,
  openPage,
  panelControl,
  panelView,
  readTraffic,
  sending,
  told,
  waitUntilReady,
} from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";
import { prepareFixture } from "./fixtures-helper.ts";

const renderStartup = inPage<typeof RenderStartup>("tests/in_page/render_startup.js");

const FEATURE_GALLERY = path.join(
  REPO_ROOT,
  "examples",
  "developer",
  "feature-gallery.html",
);

type PreparedServe = ServeFixture & {
  servePrepared(source: string): Promise<{ readonly baseUrl: string }>;
};

/** Extend `serve` so temporary servers for prepared fixtures stop AFTER `watchedBrowser`
 *  drains layout-shift watches (leaving `page` open until teardown). */
const test = base.extend<{ serve: PreparedServe }>({
  serve: async ({ isolatedSession: session, serve }, use) => {
    const extraStops: Array<() => Promise<void>> = [];
    let count = 0;
    const extended: PreparedServe = Object.assign(serve, {
      async servePrepared(source: string) {
        const pageDir = path.join(session.dir, `prepared-${count++}`);
        prepareFixture(source, pageDir, session.env, { cwd: session.dir });
        const started = await startServer(pageDir, session.env, "temporary");
        extraStops.push(started.stop);
        return started;
      },
    });
    try {
      await use(extended);
    } finally {
      for (const stop of extraStops.slice().reverse()) await stop();
    }
  },
});

interface IdleWindow extends Window {
  idleDeliveries?: number;
  idleMutations?: number;
  idleObserver?: MutationObserver;
}

test.describe("layout-shift watched", () => {
  test.use({ watchShifts: true });

  test("the gallery embeds an ordinary stamped page", async ({ page, serve }) => {
    const server = await serve.servePrepared(FEATURE_GALLERY);
    await openPage(page, `${server.baseUrl}#bg-durable-embedding`);
    await expect(page.locator("#bg-durable-embedding")).toBeInViewport();
    await page.locator("#bg-durable-frame-open").click();
    const frame = await contentFrameOf(page.locator("#bg-durable-frame"));
    await waitUntilReady(frame);
    expect(new URL(frame.url()).pathname.endsWith("/versions/v2.html")).toBe(true);
    await expect(frame.locator("#bg-choice-ask h3")).toHaveText(
      "Which map should the sample team carry?",
    );
    await frame.locator(".lf-fp-icon").click();
    await frame
      .locator(".lf-fp-controls .lf-fp-filters button")
      .filter({ hasText: "Threads" })
      .click();
    await expect(frame.locator(panelView("threads"))).toBeVisible();
    await frame.goto(frame.url(), { waitUntil: "load" });
    await waitUntilReady(frame);
    expect(new URL(frame.url()).pathname.endsWith("/versions/v2.html")).toBe(true);
    await expect(frame.locator("#bg-choice-ask h3")).toHaveText(
      "Which map should the sample team carry?",
    );
  });
});

test.describe("startup, metadata, presence, and clock isolation", () => {
  test.use({ watchShifts: false });

  test("about names the leaf that serves the page and a preview's checkout", async ({
    browser,
    isolatedSession: session,
    serve,
  }) => {
    const preview = {
      format: "leaf-preview/13",
      example: "triage-board",
      checkout: "fb77",
      interaction: "user",
      started: "2026-08-31T12:00:00+00:00",
      input: { source: "triage-board", authored: "test" },
    };
    const versionOut = await runLeaf(["--version"], session.env);
    const match = /^leaf ([0-9a-f]{12})\+?, committed ([^\s,]+)/m.exec(versionOut);
    expect(match).not.toBeNull();
    const [, commit, committed] = match!;
    const row = "dt:text-is('Preview') + dd";

    const withPreview = await serve(leafPage("Preview", "<h1>Preview</h1>"), {
      files: { "preview@13.json": JSON.stringify(preview) },
    });
    const page = await openPage(await browser.newPage(), withPreview.url);
    await (await panelControl(page, "about")).click();
    const about = page.getByRole("dialog", { name: "About this page", exact: true });
    await expect(about.locator(row)).toHaveText("triage-board, fb77, user");
    const committedDate = await page.evaluate(
      (at: string) => new Date(at).toLocaleDateString("en-GB", { dateStyle: "medium" }),
      committed!,
    );
    await expect(about.locator("pre")).toContainText(
      `Leaf ${commit}, ${committedDate}, protocol ${KERNEL_PROTOCOL}\n`,
    );
    await page.close();

    const ordinaryServed = await serve(leafPage("Ordinary", "<h1>Ordinary</h1>"));
    const ordinary = await openPage(await browser.newPage(), ordinaryServed.url);
    await (await panelControl(ordinary, "about")).click();
    const ordinaryAbout = ordinary.getByRole("dialog", {
      name: "About this page",
      exact: true,
    });
    await expect(ordinaryAbout.locator("pre")).toContainText(commit!);
    await expect(ordinaryAbout.locator(row)).toHaveCount(0);
  });

  test("more than six live documents share an origin without stalling", async ({
    browser,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    const context = await browser.newContext();
    try {
      const pages: Page[] = [];
      for (let i = 0; i < 8; i += 1) {
        if (pages.length > 0) {
          await setVisibility(pages.at(-1)!, "hidden");
        }
        pages.push(await openPage(await context.newPage(), served.baseUrl));
      }
      let last = pages.at(-1)!;
      await writeField(await pageComment(last), "All eight views are live.");
      await sending(last, "the eighth view's comment", () =>
        last.locator(".lf-fp-field .lf-compose-submit").click(),
      );
      expect(
        (await served.readEvents()).some(
          (event) => event["text"] === "All eight views are live.",
        ),
      ).toBe(true);

      fs.writeFileSync(
        path.join(served.pageDir, "index.html"),
        LONG_PAGE.replace(">Long<", ">Updated across tabs<"),
        "utf8",
      );
      for (const tab of pages) {
        await setVisibility(last, "hidden");
        await setVisibility(tab, "visible");
        await told(tab);
        await expect(tab.locator("#t")).toHaveText("Updated across tabs");
        last = tab;
      }
    } finally {
      await context.close();
    }
  });

  test("an idle page keeps its DOM and data subscriptions at rest", async ({
    page,
    serve,
  }) => {
    const { served } = await serveDataProjection(serve);
    await openPage(page, served.url);
    await ticked(page);
    await page.evaluate(async () => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      const feed = document.querySelector("lf-feed") as HTMLElement & {
        show: (snapshot: unknown) => unknown;
      };
      const show = feed.show;
      const win = window as IdleWindow;
      win.idleDeliveries = 0;
      feed.show = function (snapshot: unknown) {
        win.idleDeliveries = (win.idleDeliveries ?? 0) + 1;
        return show.call(this, snapshot);
      };
      win.idleMutations = 0;
      win.idleObserver = new MutationObserver((records) => {
        win.idleMutations = (win.idleMutations ?? 0) + records.length;
      });
      win.idleObserver.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
    });
    await ticked(page);
    await ticked(page);
    expect(
      await page.evaluate(() => {
        const win = window as IdleWindow;
        win.idleObserver?.disconnect();
        return { mutations: win.idleMutations, deliveries: win.idleDeliveries };
      }),
    ).toEqual({ mutations: 0, deliveries: 0 });
  });

  test("failed clock paints do not starve other widgets or restart polling", async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    await openPage(page, served.url);
    await renderStartup.call("drawClockPaints", page);
    await ticked(page);
    expect(await renderStartup.call("healthyDrew", page)).toBe(1);
    await told(page); // Error reports legitimately change the log and cause one state read.
    await ticked(page);
    const asked = (await readTraffic(page)).asked;
    await renderStartup.call("moveClockShows", page, 2);
    await ticked(page);
    await ticked(page);
    expect(await renderStartup.call("healthyDrew", page)).toBe(2);
    expect((await readTraffic(page)).asked).toBe(asked);

    await consumeBrowserErrors(page, "read broke", "paint broke", "async broke");
    const errors = (await served.readEvents())
      .filter((event) => event.kind === "error")
      .map((event) => String(event["text"]));
    expect(
      new Set(
        errors.map((text) => {
          const firstLine = text.split("\n")[0] ?? "";
          const idx = firstLine.lastIndexOf(": ");
          return idx === -1 ? firstLine : firstLine.slice(idx + 2);
        }),
      ),
    ).toEqual(new Set(["read broke", "paint broke", "async broke"]));
    expect(errors.every((text) => text.includes("\n"))).toBe(true);
  });

  test("reader snapshot follows human tabs without changing the page", async ({
    browser,
    isolatedSession: session,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "View observation",
        '<h1 id="view-heading">Service capacity</h1><p id="body">Current reading.</p>',
      ),
    );
    interface ReaderSnapshot {
      readonly viewport: { readonly width: number; readonly height: number };
      readonly color_scheme: string;
      readonly user_agent: string;
      readonly viewed: number;
    }
    const readReader = (): ReaderSnapshot | null => {
      const file = fs
        .readdirSync(served.pageDir)
        .find((name) => name.startsWith("reader@") && name.endsWith(".json"));
      return file
        ? (JSON.parse(
            fs.readFileSync(path.join(served.pageDir, file), "utf8"),
          ) as ReaderSnapshot)
        : null;
    };

    const context = await browser.newContext({
      viewport: { width: 1024, height: 768 },
    });
    const first = await openPage(await context.newPage(), served.url);
    await expect
      .poll(readReader, {
        message: "the human tab never reported its reader snapshot",
      })
      .not.toBeNull();
    const seen = readReader()!;
    expect(seen.viewport).toEqual({ width: 1024, height: 768 });
    expect(seen.color_scheme).toBe("light");
    expect(seen.user_agent).toBeTruthy();
    expect(typeof seen.viewed).toBe("number");

    const freshness = async () => {
      const res = await first.request.get(`${new URL(first.url()).origin}/api/state`);
      try {
        return ((await res.json()) as { reading: string }).reading;
      } finally {
        await res.dispose();
      }
    };
    const fresh = await freshness();
    const asked = (await readTraffic(first)).asked;

    await first.setViewportSize({ width: 600, height: 720 });
    await first.emulateMedia({ colorScheme: "dark" });
    await expect
      .poll(
        () => {
          const rec = readReader();
          return (
            rec !== null &&
            rec.viewport.width === 600 &&
            rec.viewport.height === 720 &&
            rec.color_scheme === "dark"
          );
        },
        { message: "resizing and changing scheme did not update reader.json" },
      )
      .toBe(true);
    const changed = readReader()!;
    expect(changed.viewed).toBeGreaterThanOrEqual(seen.viewed);
    expect(await freshness()).toBe(fresh);
    expect((await readTraffic(first)).asked).toBe(asked);

    const state = JSON.parse(
      await runLeaf(["page", "state", served.pageDir], session.env),
    ) as { viewed: number };
    expect(state.viewed).toBe(changed.viewed);
  });

  test("bad shadow words after upgrade keep the page usable", async ({
    browser,
    serve,
  }) => {
    const entry = {
      description: "Late shadow words.",
      attributes: { properties: {}, required: ["id"] },
      content: "empty",
      shadow: true,
      example: '<lf-probe id="probe"></lf-probe>',
    };
    const served = await serve(
      leafPage("Late shadow", '<h1>Late shadow</h1><lf-probe id="probe"></lf-probe>'),
      {
        files: {
          "page/registry.json": JSON.stringify({ "lf-probe": entry }),
          "page/widgets/lf-probe.js": widgetFixture("inner-shadow-stage.js"),
        },
      },
    );

    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    await page.goto(served.url, { waitUntil: "load" });
    await expect(page.locator("body")).toHaveAttribute("data-lf-upgraded", "1");
    await renderStartup.call(
      "readBareStagedWords",
      page.locator("lf-probe [data-stage]"),
    );
    expect(
      await page.evaluate(() =>
        document.documentElement.hasAttribute("data-lf-interactive"),
      ),
    ).toBe(true);
    await expect(
      page.getByRole("status").filter({ hasText: "Leaf couldn't start" }),
    ).toHaveCount(0);
    await consumeBrowserErrors(page, "staged bare text");
    await expect(page.locator("body")).toHaveAttribute("data-lf-presented", "1");

    await selectWords(page, "h1");
    await page.keyboard.press("c");
    const box = await pageComment(page);
    await writeField(box, "Still usable.");
    await expect(box).toHaveJSProperty("value", "Still usable.");
  });
});
