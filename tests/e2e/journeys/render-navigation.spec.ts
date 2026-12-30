/** The feature gallery's journeys through its tabs and the core surfaces, and the PR
 *  walkthrough's contents taking its reader into the review at each width. */
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as MarginRefresh from "../../in_page/margin_refresh.ts";
import {
  expandResolvedThreads,
  openPanelThread,
  openQuestions,
  openThreads,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { REPO_ROOT } from "../harness/session.ts";
import {
  marginsLaidOut,
  openPage,
  panelControl,
  panelSettled,
  panelView,
  resized,
  scrollSettled,
  tabOnto,
} from "../harness/waits.ts";

const marginRefresh = inPage<typeof MarginRefresh>("tests/in_page/margin_refresh.js");

const FEATURE_GALLERY = path.join(
  REPO_ROOT,
  "examples",
  "developer",
  "feature-gallery.html",
);

// The gallery sections a preview may name, and the page tab each opens.
const GALLERY_DESTINATIONS = {
  "bg-core-surfaces": "Decisions",
  "bg-thread-states": "Threads",
  "bg-panel-views": "Threads",
  "bg-quoted-and-visual": "Page & layout",
  "bg-external-data": "Data & work",
  "bg-interactions": "Interactions",
};
const OVERVIEW_THREAD = "72e031c5bf0d485ba9054628e09869d4";
const PHOTO_THREAD = "2be2443f0bb6cc49fc86b52f340e6073";
const RESOLVED_THREAD = "bab3cdfcfb8c02aacbb27da731de947a";

const galleryTab = (page: Page, name: string): Locator =>
  page.locator("#bg-gallery-tabs").getByRole("tab", { name });

async function goTo(page: Page, key: string): Promise<void> {
  await page.keyboard.press("g");
  await page.keyboard.press(`Shift+${key}`);
}

// One page carries every step, because opening the gallery, watched for shifts, is the
// suite's most expensive page open. Each surface's own tests hold how it behaves.
test("the feature gallery exercises its core journeys", async ({ page, serve }) => {
  // Every step on one page takes longer than one test's default time on a loaded runner.
  test.slow();
  const served = await serve.authored(FEATURE_GALLERY);
  const pageMap = page.getByRole("dialog", { name: "Page outline", exact: true });

  await test.step("a fragment opens the tab holding its section, as each would", async () => {
    await openPage(page, `${served.baseUrl}#bg-external-data`);
    await expect(galleryTab(page, "Data & work")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.locator(":target")).toHaveAttribute("id", "bg-external-data");
    await expect(page.locator("#bg-external-data")).toBeInViewport();
    expect(
      await page.evaluate(
        (ids) =>
          Object.fromEntries(
            ids.map((id) => {
              const panel = document
                .querySelector(`section#${id}`)
                ?.closest("#bg-gallery-tabs lf-tab");
              const tab = document.querySelector(
                `#bg-gallery-tabs [role="tab"][aria-controls="${panel?.id}"]`,
              );
              return [id, tab?.textContent?.trim()];
            }),
          ),
        Object.keys(GALLERY_DESTINATIONS),
      ),
    ).toEqual(GALLERY_DESTINATIONS);
  });

  await test.step("the contents name the title and each authored section once", async () => {
    const targets = await page
      .getByRole("navigation", { name: "On this page" })
      .getByRole("link", { includeHidden: true })
      .evaluateAll((links) =>
        links.map((link) => {
          const href = link.getAttribute("href")!;
          const target = document.getElementById(decodeURIComponent(href.slice(1)));
          const generated = target?.dataset["lfGen"] === "1";
          return { href, tag: generated ? "generated" : target?.localName };
        }),
      );
    expect(targets[0]).toEqual({ href: "#bg-title", tag: "hgroup" });
    expect(new Set(targets.slice(1).map(({ tag }) => tag))).toEqual(
      new Set(["section"]),
    );
    expect(new Set(targets.map(({ href }) => href)).size).toBe(targets.length);
  });

  await test.step("a captured source supplies a following view under its label", async () => {
    const live = page.locator("#bg-source-live");
    await expect(live.locator("code")).toHaveText(/covered terrace/);
    await expect(live.locator("figcaption")).toHaveText(
      "feature-gallery-source.toml · lines 1–4",
    );
    const changed =
      '[route]\nname = "river path"\ndistance_km = 2.1\nstatus = "updated"\n';
    await served.setData("gallery-source", changed);
    await expect(live.locator("code")).toHaveText(changed);
  });

  await test.step("a refresh restates nothing in the margin's many kinds of row", async () => {
    await resized(page, 1440, 900);
    await marginsLaidOut(page);
    expect(await page.locator(".lf-margin-cluster").count()).toBeGreaterThanOrEqual(10);
    const refresh = await marginRefresh.call("refreshesRestateNothing", page, 5);
    expect(refresh.unchanged).toEqual([]);
    expect(refresh.outside).toBe(0);
    expect(refresh.pageBoxes).toBeGreaterThan(0);
  });

  await test.step("a margin entry stands in the Page Map as a labeled row", async () => {
    await galleryTab(page, "Page & layout").click();
    const entry = page
      .locator('[data-lf-margin-for="bg-margin-controls-samples"]')
      .getByRole("button", { name: "Inspect projection", exact: true });
    await expect(entry).toBeVisible();
    await entry.focus();
    await expect(entry).toHaveAttribute(
      "title",
      "Inspect projection · Compact face · full row",
    );
    await goTo(page, "p");
    const row = pageMap.getByRole("button", {
      name: "Inspect projection, Compact face · full row",
      exact: true,
    });
    await expect(row.locator(".lf-page-map-action-label-word")).toHaveText(
      "Inspect projection…",
    );
    await expect(row.locator(".lf-page-map-action-context")).toHaveText(
      "Compact face · full row",
    );
    await row.click();
    await expect(pageMap).toBeHidden();
    await expect(entry).toHaveAttribute("aria-expanded", "true");
    await expect(
      page.locator(
        "#bg-margin-controls-samples .margin-entry-gallery-projection-result",
      ),
    ).toBeVisible();
  });

  await test.step("g H hides a wide figure's pin and leaves the rail", async () => {
    await marginsLaidOut(page);
    const pin = page.locator(
      '.lf-margin-cluster[data-lf-margin-for="bg-margin-layer-table"]',
    );
    await expect(pin).toHaveAttribute("data-lf-place", "pin");
    const rail = page
      .locator('.lf-margin-cluster[data-lf-place="rail"]:visible')
      .first();
    await expect(rail).toBeVisible();
    await page.keyboard.press("Escape");
    await goTo(page, "h");
    await expect(pin).toBeHidden();
    await expect(rail).toBeVisible();
    await goTo(page, "h");
    await expect(pin).toBeVisible();
  });

  await test.step("a board without a rail keeps its width and quiet receipts", async () => {
    const sample = page.locator("#bg-margin-layer-status");
    // The reader scrolls to the sample, whose page starts as it nears the window.
    await page.mouse.move(5, 450);
    await page.mouse.wheel(0, (await sample.boundingBox())!.y - 100);
    await expect(sample).toBeInViewport();
    const child = sample.frameLocator("iframe");
    const status = child.locator(
      '.lf-margin-entry:is([data-lf-kinds="sent"], [data-lf-kinds="waiting"])',
    );
    await expect(child.locator(".lf-fp-icon")).toBeVisible();
    await expect(status).toBeHidden();
    for (const width of [720, 390]) {
      await resized(page, width, 900);
      await sample.scrollIntoViewIfNeeded();
      await expect(status).toBeHidden();
      expect(
        await child
          .locator("lf-board")
          .evaluate((board) => board.scrollWidth - board.clientWidth),
      ).toBeLessThanOrEqual(0);
    }
  });

  await test.step("Questions, its reading, Threads and media show the gallery's own", async () => {
    await resized(page, 1600, 900);
    await expect(page.locator(".lf-fp-icon")).toHaveAttribute(
      "aria-label",
      /^Threads · .+ · \S/,
    );
    await openQuestions(page);
    const question = page
      .locator(".lf-fp-work-item")
      .filter({ hasText: "Which map should the sample team carry?" });
    await expect(question).toHaveAttribute("data-lf-key", "widget:bg-choice");
    await page.locator(".lf-fp-close").click();
    await panelSettled(page, false);

    await galleryTab(page, "Decisions").click();
    await page.locator("#bg-question-api > summary").click();
    await page
      .getByRole("button", { name: "Read current question", exact: true })
      .click();
    expect(
      JSON.parse(await page.locator("#bg-question-reading").innerText()),
    ).toMatchObject({
      id: "widget:bg-choice",
      source: { id: "bg-choice" },
      prompt: { target: "bg-choice-ask" },
      state: "waiting",
      next_actor: "user",
    });

    await galleryTab(page, "Threads").click();
    await openThreads(page);
    await expandResolvedThreads(page);
    await expect(
      page.locator(`${panelView("threads")} .lf-fp-thread[data-lf-resolved]`).first(),
    ).toBeVisible();
    const media = await openPanelThread(page, PHOTO_THREAD);
    await media.locator(".lf-message-media").click();
    const viewer = page.getByRole("dialog", { name: "Image viewer" });
    await expect(viewer.locator("img")).toHaveAttribute(
      "src",
      /\/media\/051bee487bfb5d13\.png$/,
    );
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await page.keyboard.press("Escape");
    await panelSettled(page, false);
  });

  await test.step("presets open threads in a sample's panel, and Reset keeps the last", async () => {
    const frame = page.frameLocator("#bg-panel-sample iframe");
    const shown = frame.locator(panelView("thread"));
    const preset = (view: string) =>
      page.locator(`#bg-panel-presets [data-view="${view}"]`);
    await expect(shown).toHaveCount(0);
    await preset("overview").click();
    await expect(shown).toHaveAttribute("data-lf-thread", OVERVIEW_THREAD);
    await page.keyboard.press("Tab");
    await expect(preset("you")).toBeFocused();
    await page.keyboard.press("Space");
    await expect(shown).toHaveAttribute("data-lf-thread", PHOTO_THREAD);
    await expect(preset("you")).toBeFocused();

    for (const [view, thread, title] of [
      ["you", PHOTO_THREAD, "Workshop room photo"],
      ["summary", "9ee465bb3f9c1fa309ea9cb1767fa365", "Afternoon workshop"],
      ["progress", "bg-progress-question", "Schedule checks"],
      // A thread no title is coming to.
      ["overview", OVERVIEW_THREAD, "Untitled"],
      ["resolved", RESOLVED_THREAD, "Projector map"],
    ] as const) {
      await preset(view).click();
      await expect(shown).toHaveAttribute("data-lf-thread", thread);
      await expect(frame.locator(".lf-fp-title")).toHaveText(title);
    }
    const sample = page.locator("#bg-panel-sample");
    await sample.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(sample).toHaveAttribute("data-lf-load-state", "ready");
    await expect(shown).toHaveAttribute("data-lf-thread", RESOLVED_THREAD);

    // Of two views one press asks for, the last stands: the preset's own.
    await preset("summary").evaluate((button, thread) => {
      const ask = () =>
        document.querySelector("#bg-panel-sample")!.dispatchEvent(
          new CommandEvent("command", {
            command: "--show-thread",
            source: Object.assign(document.createElement("button"), {
              value: `panel:${thread}`,
            }),
          }),
        );
      button.addEventListener("click", ask, { capture: true, once: true });
    }, OVERVIEW_THREAD);
    await preset("summary").click();
    await expect(frame.locator(".lf-fp-title")).toHaveText("Afternoon workshop");
  });

  await test.step("Versions lists its earlier version", async () => {
    await (await panelControl(page, "versions")).click();
    await expect(
      page.locator(".lf-fp-version").filter({ hasText: "v1" }),
    ).toBeVisible();
    await page.locator(".lf-fp-icon").click();
    await panelSettled(page, false);
  });

  await test.step("a phone opens on the first section and still has the Page Map", async () => {
    await resized(page, 390, 900);
    await page.evaluate(() => scrollTo(0, 0));
    await expect(page.locator("#bg-sidebar")).toBeHidden();
    await expect(page.locator("#bg-view-threads > section").first()).toBeInViewport();
    await goTo(page, "p");
    await expect(pageMap).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pageMap).toBeHidden();
  });
});

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  test.describe(`at ${width} wide`, () => {
    test.use({ watchShifts: false });

    test(`the PR walkthrough's contents start the review at ${width} wide`, async ({
      browser,
      browserName,
      serve,
    }) => {
      const phone = width < 500;
      const served = await serve.authored("pr-walkthrough");
      const context = await browser.newContext({
        viewport: { width, height },
        hasTouch: phone,
        // Firefox has no mobile emulation.
        ...(browserName === "firefox" ? {} : { isMobile: phone }),
      });
      const page = await openPage(await context.newPage(), served.url);
      const contents = page.locator("#pr-contents");
      const link = (name: string) => contents.getByRole("link", { name, exact: true });
      const first = link("How it works");
      // On a phone the contents are a disclosure in the flow, ahead of the article.
      const openContents = async () => {
        const summary = contents.locator("summary");
        const open = contents.locator("details[open]");
        if ((await summary.isVisible()) && (await open.count()) === 0)
          await summary.click();
        await expect(first).toBeInViewport();
      };
      /** The section `id` is where the reader stands, its heading clear of the top, and
       *  a wide window still shows the contents. */
      const landedOn = async (id: string) => {
        await expect(page).toHaveURL(new RegExp(`#${id}$`));
        const heading = page.locator(`#${id} > h2`);
        await expect(heading).toBeInViewport();
        await scrollSettled(page);
        expect((await heading.boundingBox())!.y).toBeGreaterThanOrEqual(0);
        if (!phone) await expect(first).toBeInViewport();
      };

      await openContents();
      if (phone)
        expect((await contents.boundingBox())!.y).toBeLessThan(
          (await page.locator("#pr-body").boundingBox())!.y,
        );
      // The spine's labels show once the pointer enters it.
      else await contents.hover();
      await link("Where the changes are").click();
      await landedOn("pr-change-surface");

      await openPage(page, served.url);
      await openContents();
      const invariants = link("Two tests and the temporary index");
      await tabOnto(invariants);
      await page.keyboard.press("Enter");
      await landedOn("pr-invariants");
    });
  });
}
