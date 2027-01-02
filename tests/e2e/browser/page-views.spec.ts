/** The window of the page's views, and Place and Life in it, read from the page's real revisions. */
import type { Locator, Page } from "playwright/test";
import type * as PageViews from "../../in_page/page_views.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage, type ServedPage } from "../harness/serve.ts";
import { holdRoutes, openPage, panelControl, refuse } from "../harness/waits.ts";

const ENGINES = { tag: ["@firefox", "@webkit"] };
const pageViews = inPage<typeof PageViews>("tests/in_page/page_views.js");

const ferry = (boats: string, more = "") =>
  leafPage(
    "Ferry",
    `<h1 id="title">Ferry</h1><p id="boats">${boats}</p>` +
      `<p id="fares">A return ticket costs nine pounds.</p>${more}`,
  );
const SEVEN = "The first boat leaves at seven every morning.";
const EIGHT = "The first boat leaves at eight every morning.";

const viewsOf = (page: Page) =>
  page.getByRole("dialog", { name: "This page", exact: true });

async function openView(
  page: Page,
  how: "click" | "Enter" = "click",
  view: "Place" | "Life" = "Place",
) {
  await (await panelControl(page, "about")).click();
  const way = page
    .getByRole("dialog", { name: "About this page", exact: true })
    .getByRole("button", { name: view, exact: true });
  if (how === "click") await way.click();
  else await way.press(how);
  await expect(viewsOf(page)).toBeVisible();
  return viewsOf(page);
}

const CUT = "Dogs travel free on the open deck.";
/** A point of the window that stands on a stripe of Life, `depth` of the way down the chart
 *  in one of its `columns`. */
async function stripePoint(
  window: Locator,
  { column, columns, depth }: { column: number; columns: number; depth: number },
) {
  const stripes = await window.locator(".lf-life-stripes").boundingBox();
  const wide = Math.min(120, stripes!.width / columns);
  return {
    x: stripes!.x + (column + 0.5) * wide,
    y: stripes!.y + depth * stripes!.height,
  };
}

/** A page rewritten once, with a comment in hand. */
async function rewritten(served: ServedPage) {
  const { id } = await served.postEvent({
    kind: "comment",
    text: "Nobody is up at seven",
    revision: 1,
    anchor: { element: "boats", quote: "seven", prefix: "", suffix: "" },
  });
  await served.appendEvent({
    kind: "task_status",
    author: "agent",
    item: id,
    state: "running",
  });
  await served.publish(2, ferry(EIGHT), "Moved the first boat");
}

test(
  "a part's story says how its words changed and why, and leads to the thread and the page",
  ENGINES,
  async ({ page, serve }) => {
    const served = await serve(ferry(SEVEN));
    await rewritten(served);
    await openPage(page, served.baseUrl);
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));

    const window = await openView(page, "Enter");
    await expect(window).toContainText("1 of 3 parts rewritten, in 2 revisions");
    const story = window.getByRole("region", { name: "Its story" });
    const part = (name: string) => window.getByRole("button", { name, exact: true });

    await test.step("the most rewritten part's story shows first, as a redline", async () => {
      await expect(part(EIGHT)).toHaveAttribute("aria-pressed", "true");
      await expect(story.locator("del")).toHaveText("seven");
      await expect(story.locator("ins")).toHaveText("eight");
      await expect(story).toContainText("During “Nobody is up at seven”");
      await expect(story.getByRole("link").first()).toHaveAttribute(
        "href",
        /revisions\/r2-[0-9a-f]{16}\.html\?pin$/,
      );
    });

    await test.step("the arrows walk the parts, and Escape puts the user back", async () => {
      await part(EIGHT).press("ArrowDown");
      await expect(part("A return ticket costs nine pounds.")).toBeFocused();
      await expect(story).toContainText("Never rewritten");
      await page.keyboard.press("Home");
      await expect(part("Ferry")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(window).toHaveCount(0);
      await expect(page.locator(".lf-fp-icon")).toBeFocused();
    });

    await test.step("the comment in hand opens its thread", async () => {
      await openView(page);
      await story.getByRole("link", { name: "Nobody is up at seven" }).click();
      await expect(window).toHaveCount(0);
      await expect(page).toHaveURL(/[?&]thread=/);
    });

    await test.step("Show on page lands on the part", async () => {
      await openView(page);
      await story.getByRole("button", { name: "Show on page", exact: true }).click();
      await expect(window).toHaveCount(0);
      await expect(page.locator("#boats")).toBeInViewport();
    });
  },
);

test(
  "the history says each passage in the words the page shows",
  ENGINES,
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Words",
        "<h1>Words <em>and</em> spaces</h1><p>One<br>two<span>three</span><span>four</span>  five</p>" +
          "<ul><li>Outer <ul><li>inner</li></ul> again</li></ul><blockquote><p>Quoted</p></blockquote>" +
          "<table><tbody><tr><th>Boat</th><td><code>x</code>, y</td></tr></tbody></table>" +
          "<p>Folded <b>words</b>.</p>" +
          '<lf-draft id="note"><pre>Some *marked* text\n\n- a\n- b</pre></lf-draft>',
      ),
    );
    await openPage(page, served.baseUrl);
    const read = await page.evaluate(async () =>
      (await fetch(new URL("api/history", location.href))).text(),
    );
    const { splices } = JSON.parse(read) as {
      splices: { add: { tag: string; words: string; says?: string }[] }[];
    };
    const kept = [];
    for (const { tag, words, says } of splices.flatMap(({ add }) => add))
      if (await pageViews.call("isTextBlock", page, tag)) kept.push(says ?? words);
    expect(kept.length).toBeGreaterThan(10);
    expect(await pageViews.call("textBlocks", page)).toEqual(kept);
  },
);

test("a history that can't be read says so, and a new revision joins an open window", async ({
  page,
  serve,
}) => {
  const served = await serve(ferry(SEVEN));
  await openPage(page, served.baseUrl);
  await page.route("**/api/history", refuse);
  const window = await openView(page);
  await expect(window).toContainText("The page’s history could not be read.");
  await page.unroute("**/api/history", refuse);

  await served.publish(2, ferry(EIGHT), "Moved the first boat");
  await expect(window).toContainText("1 of 3 parts rewritten, in 2 revisions");
});

test.describe("as the page is revised under an open window", () => {
  // The map is the page's picture, so what a revision moves on the page moves there.
  test.use({ watchShifts: false });

  test(
    "a part the user picked stays picked as the page is revised around it",
    ENGINES,
    async ({ page, serve }) => {
      const body = (...blocks: string[]) => leafPage("Ferry", blocks.join(""));
      const [title, boats, fares, dogs] = [
        '<h1 id="title">Ferry</h1>',
        `<p>${SEVEN}</p>`,
        "<p>A return ticket costs nine pounds.</p>",
        '<p id="dogs">Dogs travel free.</p>',
      ] as const;
      const served = await serve(body(title, boats, fares, dogs));
      await served.postEvent({
        kind: "comment",
        text: "Is that each way?",
        revision: 1,
        anchor: { quote: "nine pounds", prefix: "", suffix: "." },
      });
      await openPage(page, served.baseUrl);
      const window = await openView(page);
      const parts = window.locator(".lf-page-view-part");
      const story = window.getByRole("region", { name: "Its story" });
      await expect(window).toContainText("None of 4 parts rewritten");

      await test.step("a comment on words with no id stands with them", async () => {
        await parts.nth(2).click();
        await expect(story).toContainText("“Is that each way?”");
      });
      await test.step("one from elsewhere joins them while the window is open", async () => {
        await served.postEvent({
          kind: "comment",
          text: "And for a child?",
          revision: 1,
          anchor: { quote: "nine pounds", prefix: "", suffix: "." },
        });
        await expect(story).toContainText("“And for a child?”");
      });
      await test.step("a part put in before it leaves it picked", async () => {
        await served.publish(
          2,
          body(title, "<p>Buy on board.</p>", boats, fares, dogs),
          "Say where to buy",
        );
        await expect(window).toContainText("None of 5 parts rewritten, in 2 revisions");
        await expect(parts).toHaveCount(5);
        await expect(story).toContainText("A return ticket costs nine pounds.");
        await expect(parts.nth(3)).toHaveAttribute("aria-pressed", "true");
      });
      await test.step("where it is cut, the most worked over part takes its place", async () => {
        await served.publish(3, body(title, `<p>${EIGHT}</p>`), "Keep the boats");
        await expect(window).toContainText("1 of 2 parts rewritten, in 3 revisions");
        await expect(story.locator("ins")).toHaveText("eight");
      });
      await test.step("a page with nothing to show says so", async () => {
        await served.publish(4, body("<div></div>"), "Clear the page");
        await expect(window).toContainText(
          "This page has nothing to show. 4 revisions",
        );
      });
    },
  );

  test(
    "Life turned away from keeps the user's place, and waits until they turn back",
    ENGINES,
    async ({ page, serve }) => {
      await page.setViewportSize({ width: 1000, height: 460 });
      const long = Array.from({ length: 60 }, (_, i) => `Boat ${i} leaves late.`);
      const served = await serve(ferry(long.join(" ")));
      await rewritten(served);
      await openPage(page, served.baseUrl);
      const window = await openView(page, "click", "Life");
      const story = window.getByRole("region", { name: "What stands there" });
      const cursor = window.locator(".lf-life-cursor");
      const marks = window.locator(".lf-life-marks .lf-page-view-said");
      await expect(window).toContainText("2 revisions, ");
      await cursor.press("ArrowDown");
      await expect(marks).toHaveCount(1);
      await story.evaluate((box) => box.scrollTo({ top: 90, behavior: "instant" }));

      const turn = (name: string) =>
        window.getByRole("tab", { name, exact: true }).click();
      await turn("Place");
      const map = window.getByRole("region", { name: "Its story" });
      await expect(map).toContainText("Nobody is up at seven");
      await served.postEvent({
        kind: "comment",
        text: "And on Sundays?",
        revision: 2,
        anchor: { element: "boats", quote: "", prefix: "", suffix: "" },
      });
      await expect(map).toContainText("And on Sundays?");
      await expect(marks).toHaveCount(1);

      await turn("Life");
      await expect(marks).toHaveCount(2);
      await expect(cursor).toHaveAttribute("aria-pressed", "true");
      expect(await story.evaluate((box) => box.scrollTop)).toBe(90);
    },
  );
});

test(
  "a table's row is one part, and a part out of sight on the page is named",
  ENGINES,
  async ({ page, serve }) => {
    const rows = ["Boat", "Bus"].map(
      (by, i) =>
        `<tr><td id="by${i}">${by}</td><td id="at${i}">Runs from ${i + 6}</td></tr>`,
    );
    const lines = Array.from(
      { length: 12 },
      (_, i) => `<p id="line${i}">Line ${i}.</p>`,
    );
    const served = await serve(
      leafPage(
        "Times",
        `<table><tbody>${rows.join("")}</tbody></table>` +
          `<div style="height: 8rem; overflow: auto">${lines.join("")}</div>` +
          // As a closed fold holds its words.
          '<div style="content-visibility: hidden"><p id="folded">Folded.</p></div>',
      ),
    );
    await openPage(page, served.baseUrl);
    const window = await openView(page);
    const parts = window.locator(".lf-page-view-part");
    await expect(parts).toHaveCount(15);
    await expect(parts.nth(0)).toHaveAccessibleName("Boat Runs from 6");
    await expect(window.getByText("Line 0.", { exact: true })).toHaveCount(0);
    await expect(window.getByText("Line 11.", { exact: true })).toBeVisible();
    await expect(window.getByText("Folded.", { exact: true })).toBeVisible();
    const boxes = await parts.evaluateAll((all) =>
      all.map((part) => part.getBoundingClientRect().toJSON()),
    );
    for (const [i, box] of boxes.entries())
      if (i) expect(box.top).toBeGreaterThanOrEqual(boxes[i - 1]!.bottom - 1);
  },
);

test.describe("as the window is resized", () => {
  // The map is laid out anew once the page is.
  test.use({ watchShifts: false });

  test("the picture is drawn without a sample that is still to start, and again at a new width", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Ferry",
        `<h1 id="title">Ferry</h1><p id="boats">${SEVEN}</p><div style="height: 100vh"></div>` +
          '<lf-sample id="try" label="a try" window><template id="tried" data-sample><p>A sample of the page.</p></template></lf-sample><p>The last boat.</p>',
      ),
    );
    await holdRoutes(page, "**/api/samples/*/", async (asked) => {
      // The page is ready only once its sample is.
      await page.goto(served.baseUrl);
      await asked;
      const window = await openView(page);
      const column = window.locator(".lf-page-view-column").first();
      await expect(column).toBeVisible();

      const picture = () =>
        column.evaluate((el) => getComputedStyle(el).backgroundImage);
      const before = await picture();
      await page.setViewportSize({ width: 700, height: 720 });
      await expect.poll(picture).not.toBe(before);
    });
  });
});

test("the window fits a phone", { tag: "@webkit" }, async ({ page, serve }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const served = await serve(ferry(SEVEN));
  await rewritten(served);
  await openPage(page, served.baseUrl);
  const window = await openView(page);
  await expect(window.locator("del")).toBeInViewport();
  expect(
    await window.evaluate((el) =>
      [
        el,
        ...el.querySelectorAll(
          ".lf-page-views-stage, .lf-page-view, .lf-page-view-map",
        ),
      ].map((box) => box.scrollWidth - box.clientWidth),
    ),
  ).toEqual([0, 0, 0, 0]);

  await window.getByRole("tab", { name: "Life", exact: true }).click();
  await expect(window).toContainText("2 revisions, ");
  await window.locator(".lf-life-cursor").press("ArrowDown");
  await expect(window.getByRole("button", { name: "Show on page" })).toBeInViewport();
  expect(
    await window.evaluate((el) =>
      [
        el,
        ...el.querySelectorAll(
          ".lf-page-views-stage:not([hidden]), .lf-life, .lf-life .lf-page-view-story",
        ),
      ].map((box) => box.scrollWidth - box.clientWidth),
    ),
  ).toEqual([0, 0, 0, 0]);
});

/** A history of `count` revisions of one passage, each with many more words or fewer than
 *  those beside it, and a hundred at most. */
const uneven = (count: number) => {
  const passage = (n: number) => ({
    ...{ passage: 1, tag: "p", id: null },
    words: Array.from({ length: n }, (_, i) => `w${i + 1}`).join(" "),
  });
  return Array.from({ length: count }, (_, i) =>
    JSON.stringify({
      // Each is one the page shows.
      ...{ revision: 1, activation: `r1-${i}`, ts: new Date(i * 60_000).toISOString() },
      splices: [{ at: 0, drop: i ? 1 : 0, add: [passage(((i * 37) % 100) + 1)] }],
    }),
  ).join("\n");
};

test.describe("where columns meet the screen's pixels", () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  for (const count of [300, 1000])
    test(
      `Life answers for the revision it paints, of ${count}`,
      ENGINES,
      async ({ page, serve }) => {
        const served = await serve(ferry(SEVEN));
        await openPage(page, served.baseUrl);
        await page.route("**/api/history", (route) =>
          route.fulfill({ contentType: "application/x-ndjson", body: uneven(count) }),
        );
        const window = await openView(page, "click", "Life");
        await expect(window).toContainText(
          `${count.toLocaleString("en-US")} revisions, `,
        );
        const stripes = window.locator(".lf-life-stripes");
        const box = (await stripes.boundingBox())!;
        // How many words each pixel's stripe is as tall as.
        const painted = await stripes.evaluate((canvas: HTMLCanvasElement) => {
          const { width, height } = canvas;
          const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
          return Array.from({ length: width }, (_, x) => {
            let tall = 0;
            while (tall < height && data[(tall * width + x) * 4 + 3]! > 127) tall++;
            return (tall / height) * 100;
          });
        });
        const words = window.locator(".lf-life-words");
        // An engine can round where the pointer is, so each pixel is the one it says.
        await page.evaluate(() => {
          addEventListener("pointermove", ({ clientX }) => {
            document.documentElement.dataset["pointed"] = String(clientX);
          });
        });
        for (let pixel = 5; pixel < painted.length - 2; pixel += 23) {
          await page.mouse.move(box.x + (pixel + 0.5) / 2, box.y + 2);
          const at = await page.evaluate(
            () => document.documentElement.dataset["pointed"],
          );
          const tall = painted[Math.floor((Number(at) - box.x) * 2)]!;
          const said = (await words.textContent())!;
          expect(
            Math.abs(tall - said.split(" ").length),
            `at pixel ${pixel}`,
          ).toBeLessThan(2);
          // A press holds what was pointed at, and another lets it go. Each press draws
          // every rewrite of the passage, so only some of the pixels are pressed.
          for (const held of pixel % 5 ? [] : [1, 0]) {
            await page.mouse.down();
            await page.mouse.up();
            await expect(window.getByText(/^Open revision/)).toHaveCount(held);
            await expect(words).toHaveText(said);
          }
        }
      },
    );
});

test(
  "the keyboard reaches what the user said of the page, and goes on past a revision with no words",
  ENGINES,
  async ({ page, serve }) => {
    const served = await serve(ferry(SEVEN));
    const long = { kind: "comment", text: "Too long", revision: 1 } as const;
    const { id } = await served.postEvent(long);
    await served.postEvent({ kind: "comment", text: "And dull", revision: 1 });
    await served.publish(2, leafPage("Ferry", "<div></div>"), "Clear the page");
    await openPage(page, served.baseUrl);
    const window = await openView(page, "click", "Life");
    const cursor = window.locator(".lf-life-cursor");
    const mark = window.locator(".lf-life-marks .lf-page-view-said");
    await expect(window).toContainText("2 revisions, 0 words on the page now");

    await cursor.press("ArrowLeft");
    const remarks = /^Revision 1 You said “Too long” You said “And dull”$/;
    await expect(cursor).toHaveAccessibleName(remarks);
    await page.keyboard.press("ArrowDown");
    await expect(cursor).toHaveAccessibleName(/^Revision 1: Ferry/);
    await page.keyboard.press("ArrowRight");
    await expect(cursor).toBeFocused();
    await expect(cursor).toHaveAccessibleName("Revision 2: No words on the page");

    await expect(mark).toHaveCount(1);
    const at = (await mark.boundingBox())!;
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await expect(cursor).toBeFocused();
    await expect(cursor).toHaveAccessibleName(remarks);
    await expect(window.getByRole("link", { name: "And dull" })).toBeVisible();
    // One taken back in another tab leaves the story the one that stands.
    await served.postEvent({ kind: "undo", undoes: id });
    await expect(cursor).toHaveAccessibleName("Revision 1 You said “And dull”");
    await expect(window.getByText("Too long")).toHaveCount(0);
    await expect(window.getByRole("button", { name: "Show thread" })).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await expect(cursor).toHaveAccessibleName(/^Revision 1: Ferry/);
  },
);

test(
  "Life follows a passage through its rewrites, and leads to the page, the thread and the revision",
  ENGINES,
  async ({ page, serve }) => {
    const served = await serve(ferry(SEVEN, `<p id="dogs">${CUT}</p>`));
    await rewritten(served);
    await openPage(page, served.baseUrl);
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    const window = await openView(page, "click", "Life");
    const story = window.getByRole("region", { name: "What stands there" });
    const cursor = window.locator(".lf-life-cursor");
    // Of 22 words in the first revision, the title is 1 and the boats' next 8.
    const boats = { columns: 2, depth: 5 / 22 };
    await expect(window).toContainText("2 revisions, 15 words on the page now");

    await test.step("pointing says what a passage said there and how it fared", async () => {
      const at = await stripePoint(window, { ...boats, column: 0 });
      await page.mouse.move(at.x, at.y);
      await expect(story).toContainText(SEVEN);
      await expect(story).toContainText(
        "There from the start, still on the page. Lasted 2 of 2 revisions, rewritten once.",
      );
      const later = await stripePoint(window, { ...boats, column: 1 });
      await page.mouse.move(later.x, later.y);
      await expect(story).toContainText(EIGHT);
    });

    await test.step("a press holds it, with each wording and the revision", async () => {
      const at = await stripePoint(window, { ...boats, column: 1 });
      await page.mouse.click(at.x, at.y);
      await window.getByText("This page", { exact: true }).hover();
      await expect(story.locator("del")).toHaveText("seven");
      await expect(story.locator("ins")).toHaveText("eight");
      await expect(
        story.getByRole("link", { name: "Open revision 2", exact: true }),
      ).toHaveAttribute("href", /revisions\/r2-[0-9a-f]{16}\.html\?pin$/);
    });

    await test.step("the arrows go on from there, and each step is named", async () => {
      await expect(cursor).toBeFocused();
      await page.keyboard.press("ArrowLeft");
      await expect(cursor).toBeFocused();
      await expect(cursor).toHaveAccessibleName(
        /^Revision 1: The first boat leaves at seven .*rewritten once\. You said “Nobody is up at seven”$/,
      );
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      await expect(cursor).toBeFocused();
      await expect(cursor).toHaveAccessibleName(
        /^Revision 1: Dogs travel free .* cut .* Lasted 1 of 2 revisions\.$/,
      );
      await expect(story.getByRole("button", { name: "Show on page" })).toHaveCount(0);
      await page.keyboard.press("End");
      await expect(cursor).toHaveAccessibleName(/^Revision 2: A return ticket/);
    });

    await test.step("the user's comment stands where they made it, and opens its thread", async () => {
      const mark = await window
        .locator(".lf-life-marks .lf-page-view-said")
        .boundingBox();
      await page.mouse.click(mark!.x + mark!.width / 2, mark!.y + mark!.height / 2);
      await expect(story).toContainText("Nobody is up at seven");
      await story.getByRole("button", { name: "Show thread", exact: true }).click();
      await expect(window).toHaveCount(0);
      await expect(page).toHaveURL(/[?&]thread=/);
    });

    await test.step("Show on page lands on the passage", async () => {
      await openView(page, "click", "Life");
      await cursor.press("ArrowDown");
      await story.getByRole("button", { name: "Show on page", exact: true }).click();
      await expect(window).toHaveCount(0);
      await expect(page.locator("#boats")).toBeInViewport();
    });
  },
);
