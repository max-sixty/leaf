/** The planet explorer (`examples/data-explorer.html`): filters by key, pointer and
 *  finger, a comment that names them, and what a revision of the page sets. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import { dispatchTouch, openDevtools, writeField } from "../harness/actions.ts";
import { enterDesignMode, legendIds } from "../browser/aim/helpers.ts";
import { expect, test } from "../harness/fixtures.ts";
import {
  expectDesignMode,
  openPage,
  rendered,
  sending,
  waitForRevision,
  waitUntilReady,
} from "../harness/waits.ts";

test.use({ watchShifts: false });

const ALL = "5,840";

const explorerOn = (page: Page) => {
  const explorer = page.locator("#planets");
  return {
    explorer,
    showing: explorer.locator(".count strong"),
    value: (name: RegExp) => explorer.getByRole("button", { name }),
  };
};

const comment = async (page: Page, words: string) => {
  const field = page.locator(".lf-anchored-comment-box-draft leaf-text");
  await expect(field).toBeFocused();
  await writeField(field, words);
  await sending(page, "the comment", () => field.press("ControlOrMeta+Enter"));
};

test("each filter counts what a press leaves, and a comment brings its filters back", async ({
  page,
  serve,
}) => {
  const served = await serve.authored("data-explorer", { log: false });
  await openPage(page, served.baseUrl);
  const { explorer, showing, value } = explorerOn(page);

  await test.step("Design mode names the page's parts, and none of the charts' bars", async () => {
    await enterDesignMode(page);
    expect(await legendIds(page)).toEqual([
      "explorer",
      "explorer-top",
      "explorer-lede",
      "planets",
      "explorer-about",
      "explorer-numbers",
    ]);
    await page.keyboard.press("Escape");
    await expectDesignMode(page, false);
  });

  await test.step("a range set by keyboard starts from Earth's own bar", async () => {
    for (const [field, steps] of [
      ["Size", 1],
      ["Sunlight", 3],
    ] as const) {
      await explorer.getByRole("listbox", { name: field }).focus();
      for (let i = 0; i < steps; i += 1) await page.keyboard.press("Shift+ArrowLeft");
    }
    await expect(showing).toHaveText("12");
    const chips = explorer.getByRole("list", { name: "Filters that are on" });
    await expect(chips).toContainText("0.8–1.25 × Earth");
    await expect(chips).toContainText("0.25–1.6 × Earth’s");
  });

  await test.step("a bar and a value leave the count they state", async () => {
    const bar = explorer
      .getByRole("listbox", { name: "Distance" })
      .getByRole("option", { name: /[1-9]\d* planets?$/ })
      .first();
    const label = (await bar.getAttribute("aria-label"))!;
    await bar.click();
    await expect(showing).toHaveText(label.split(", ").at(-1)!.split(" ")[0]!);
    await bar.click();
    await expect(showing).toHaveText("12");
    const orange = value(/^Orange/);
    const left = await orange.locator(".n").innerText();
    await orange.click();
    await expect(showing).toHaveText(left);
    await orange.click();
  });

  await test.step("a comment on the planets showing is anchored to their filters", async () => {
    await explorer
      .getByRole("button", { name: "Ask the agent about these 12" })
      .click();
    await comment(page, "Which of these could we look at from the ground?");
    await expect(page.locator(".lf-margin-preview")).toHaveAttribute(
      "data-lf-thread-placement",
      "above",
    );
  });
  const asked = (await served.readEvents()).findLast((e) => e.kind === "comment")!;
  expect(asked["anchor"]).toMatchObject({
    element: "planets",
    item: "size=0.8..1.25&light=0.25..1.6",
  });

  await test.step("an empty result offers the least change that finds a planet", async () => {
    await value(/^Like the Sun/).click();
    await expect(showing).toHaveText("0");
    await explorer.getByRole("button", { name: "Size 0.8–2 × Earth" }).click();
    await expect(showing).toHaveText("3");
    await expect(
      explorer.getByRole("rowheader", { name: "Kepler-452 b" }),
    ).toBeVisible();
    await explorer.getByRole("button", { name: "Clear all" }).click();
    await expect(showing).toHaveText(ALL);
  });

  await test.step("a reload keeps the filters, whatever the name typed holds", async () => {
    const name = explorer.getByRole("searchbox", { name: "Name" });
    await name.fill("b & size=c");
    await expect(showing).toHaveText("0");
    await page.reload();
    await waitUntilReady(page);
    await expect(name).toHaveValue("b & size=c");
  });

  await test.step("the comment's address brings its planets back", async () => {
    const address = new URL(served.baseUrl);
    address.searchParams.set("thread", String(asked["id"]));
    await page.goto(address.href);
    await waitUntilReady(page);
    await expect(showing).toHaveText("12");
  });
});

test("the address and Back keep to what the explorer shows", async ({
  page,
  serve,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const served = await serve.authored("data-explorer");
  await openPage(page, served.url);
  const { explorer, showing } = explorerOn(page);
  const callout = explorer.locator(".callout .card");
  await page.locator("#explorer-lede a").click();
  await expect(showing).toHaveText("12");
  await page.evaluate(() => (location.hash = "#planets:HD%20137010%20b"));
  await expect(callout).toBeInViewport({ ratio: 1 });
  await expect(explorer.locator(".row.picked")).toBeInViewport({ ratio: 1 });
  await page.goBack();
  await expect(callout).toHaveCount(0);
  await expect(showing).toHaveText("12");
  await explorer.getByRole("button", { name: "Clear all" }).click();
  await expect(showing).toHaveText(ALL);
  await expect.poll(() => new URL(page.url()).hash).toBe("");
});

test("the filters take a press where a commented row's marker passes behind them", async ({
  page,
  serve,
}) => {
  const served = await serve.authored("data-explorer", { log: false });
  await openPage(page, served.url);
  const { explorer, showing, value } = explorerOn(page);
  await explorer.locator(".row:not(.names)").nth(3).locator(".ask").click();
  await comment(page, "What is this one like?");
  await page.keyboard.press("Escape");

  const marker = (await page
    .getByRole("button", { name: "Thread, div · Planets" })
    .boundingBox())!;
  const number = value(/^Dimming its star/).locator(".n");
  const left = await number.innerText();
  await page.evaluate(() => scrollTo(0, 1000));
  const stuck = (await number.boundingBox())!;
  const middle = stuck.y + stuck.height / 2;
  // Scrolled until the marker's row passes behind the filter's number.
  await page.evaluate((y) => scrollTo(0, y), marker.y + marker.height / 2 - middle);
  expect((await number.boundingBox())!.y).toBe(stuck.y);
  await rendered(page);
  await page.mouse.click(marker.x + marker.width / 2, middle);
  await expect(showing).toHaveText(left);
});

test("a revision sets what the chart draws, and leaves the reader's filters", async ({
  page,
  serve,
}) => {
  const served = await serve.authored("data-explorer", { log: false });
  const html = fs.readFileSync(path.join(served.pageDir, "index.html"), "utf8");
  await openPage(page, served.baseUrl);
  const { explorer, showing, value } = explorerOn(page);
  let version = 1;
  const revise = async (attributes: string) => {
    version += 1;
    const { revision } = await served.publish(
      version,
      html.replace('source="planets"', `source="planets" ${attributes}`),
      `Set ${attributes}`,
    );
    await waitForRevision(page, revision);
  };
  // Each color on the chart, with how many dots wear it and their width.
  const dots = () =>
    explorer.locator(".plot path[class^=star]").evaluateAll((paths) =>
      paths.map((path) => {
        const { stroke, strokeWidth } = getComputedStyle(path);
        const count = path.getAttribute("d")!.split("h0").length - 1;
        return { stroke, count, width: parseFloat(strokeWidth) };
      }),
    );
  const names = explorer.locator(".plot text");

  await value(/^Red/).click();
  await expect(showing).toHaveText("570");
  const [red] = await dots();

  await test.step("color, names and size change under the reader's filter", async () => {
    await revise('color="how" dots="2" labels="size=0.8..1.25&amp;light=0.25..1.6"');
    await expect(names).toHaveCount(11);
    await expect(showing).toHaveText("570");
    // What the revision changed is tinted for a moment, the legend's dots with it.
    await explorer.evaluate((el) =>
      Promise.all(
        el
          .getAnimations({ subtree: true })
          .filter((cue) => cue.timeline === document.timeline)
          .map((cue) => cue.finished),
      ),
    );
    const legend = await explorer.locator(".facet-how .value").evaluateAll(
      (values, drawn) =>
        values.map((each) => ({
          stroke: getComputedStyle(each.querySelector(".dot")!).backgroundColor,
          count: Number(each.querySelector(".n")!.textContent),
          width: drawn,
        })),
      red!.width * 2,
    );
    expect(legend).toHaveLength(5);
    const byColor = (all: { stroke: string }[]) =>
      all.toSorted((one, other) => one.stroke.localeCompare(other.stroke));
    expect(byColor(await dots())).toEqual(byColor(legend));
  });

  await test.step("no name covers another, or Earth", async () => {
    // The twelfth goes round an orange star.
    await value(/^Orange/).click();
    await expect(names).toHaveCount(12);
    const covering = await explorer.evaluate((el) => {
      // Each name's words, without the sky around them that keeps the dots clear.
      const boxes = [...el.querySelectorAll<SVGTextElement>(".plot text")].map(
        (name) => {
          const { x, y } = name.ownerSVGElement!.getBoundingClientRect();
          const words = name.getBBox();
          return new DOMRect(x + words.x, y + words.y, words.width, words.height);
        },
      );
      boxes.push(el.querySelector(".neighbor.earth")!.getBoundingClientRect());
      return boxes.flatMap((one, at) =>
        boxes
          .slice(at + 1)
          .filter(
            (other) =>
              one.left < other.right &&
              other.left < one.right &&
              one.top < other.bottom &&
              other.top < one.bottom,
          ),
      );
    });
    expect(covering).toEqual([]);
  });

  await test.step("a revision's own filters replace the reader's until they change them", async () => {
    await revise('filters="distance=..50"');
    await expect(showing).toHaveText("187");
    // The filter ends within a bar, which shows as part of it.
    await expect(
      explorer
        .getByRole("listbox", { name: "Distance" })
        .getByRole("option", { selected: true }),
    ).toHaveCount(6);
    await value(/^Distance up to 50/).click();
    await expect(showing).toHaveText(ALL);
    await page.reload();
    await waitUntilReady(page);
    await expect(showing).toHaveText(ALL);
  });

  await test.step("a box dragged on the chart narrows whichever two ranges it draws", async () => {
    await expect(explorer.locator(".neighbor")).toHaveCount(6);
    await revise('x="distance" y="orbit"');
    await expect(explorer.locator(".axis")).toHaveText([
      "Orbit, days",
      "Distance from us, light-years",
    ]);
    await expect(explorer.locator(".neighbor")).toHaveCount(0);
    const plot = (await explorer.locator(".plot").boundingBox())!;
    await page.mouse.move(plot.x + plot.width / 4, plot.y + plot.height / 4);
    await page.mouse.down();
    await page.mouse.move(plot.x + plot.width / 2, plot.y + plot.height / 2, {
      steps: 4,
    });
    await page.mouse.up();
    await expect(value(/^(Distance|Orbit) .*[0-9]/)).toHaveCount(2);
  });
});

test("a finger filters the chart with a slanted drag, scrolls with a steep one, and zooms with two", async ({
  browser,
  serve,
}) => {
  const { url } = await serve.authored("data-explorer", { log: false });
  const onPhone = async (viewport: { width: number; height: number }) => {
    const context = await browser.newContext({
      viewport,
      hasTouch: true,
      isMobile: true,
    });
    const page = await openPage(await context.newPage(), url);
    return { context, page, cdp: await openDevtools(page), ...explorerOn(page) };
  };

  await test.step("one finger", async () => {
    const { context, page, cdp, explorer, showing } = await onPhone({
      width: 393,
      height: 664,
    });
    const chart = (await explorer.locator(".plot").boundingBox())!;
    const drag = async (across: number, down: number) => {
      const [x, y] = [chart.x + 120, chart.y + 180];
      for (let step = 0; step <= 10; step += 1)
        await dispatchTouch(cdp, step ? "touchMove" : "touchStart", [
          [x + (across * step) / 10, y + (down * step) / 10],
        ]);
      await dispatchTouch(cdp, "touchEnd", []);
    };
    await drag(90, -120);
    await expect(showing).not.toHaveText(ALL);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    for (let i = 0; i < 2; i += 1) await explorer.locator(".chip").first().click();
    await expect(showing).toHaveText(ALL);
    // A little aslant, as a thumb goes.
    await drag(30, -120);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await expect(showing).toHaveText(ALL);
    await context.close();
  });

  for (const target of [".plot", ".bars"])
    await test.step(`a second finger on ${target} turns the drag into a zoom`, async () => {
      const { context, page, cdp, explorer, showing } = await onPhone({
        width: 411,
        height: 806,
      });
      const drawn = explorer.locator(target).first();
      await drawn.scrollIntoViewIfNeeded();
      const box = (await drawn.boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await dispatchTouch(cdp, "touchStart", [[x - 25, y]]);
      await dispatchTouch(cdp, "touchMove", [[x - 55, y]]);
      await expect(showing).not.toHaveText(ALL);
      await dispatchTouch(cdp, "touchStart", [
        [x - 55, y],
        [x + 25, y],
      ]);
      for (let reach = 50; reach <= 120; reach += 10)
        await dispatchTouch(cdp, "touchMove", [
          [x - reach, y],
          [x + reach, y],
        ]);
      await dispatchTouch(cdp, "touchEnd", []);
      await expect
        .poll(() => page.evaluate(() => visualViewport!.scale))
        .toBeGreaterThan(1);
      await rendered(page);
      await expect(showing).toHaveText(ALL);
      await context.close();
    });
});
