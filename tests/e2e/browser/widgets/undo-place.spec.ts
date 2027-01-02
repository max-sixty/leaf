/** Where Undo puts the user for a widget that keeps an answer for each of many rows, and
 *  whom it tells once the agent has written an answer into the data the rows draw or the
 *  widget's markup. */
import type { Page } from "playwright/test";
import { marginControl, saveSource, undo } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import {
  openPage,
  panelControl,
  scrollSettled,
  sending,
  waitUntilReady,
} from "../../harness/waits.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";

const REGISTRY = {
  "lf-lessons": {
    description: "Lessons that each move to another day.",
    attributes: {
      properties: { source: { type: "string" } },
      required: ["id", "source"],
    },
    content: "empty",
    inputs: { days: { contract: "days", source: "source", property: "value" } },
    verbs: {
      move: {
        unit: "lesson",
        detail: {
          properties: { lesson: { type: "string" }, day: { type: "string" } },
          required: ["lesson", "day"],
        },
      },
    },
    example: '<lf-lessons id="lessons" source="days"></lf-lessons>',
  },
  $data: {
    contracts: {
      days: {
        description: "The day of each lesson.",
        schema: { type: "array", items: { type: "object" } },
      },
    },
  },
};

const serveLessons = (serve: ServeFixture) =>
  serve(
    leafPage(
      "Lessons",
      '<h1 id="t">Lessons</h1><lf-lessons id="lessons" source="days"></lf-lessons>',
    ),
    {
      files: {
        "page/registry.json": JSON.stringify(REGISTRY),
        "page/widgets/lf-lessons.js": widgetFixture("lesson-days"),
      },
    },
  );

// The rows and widgets an undo tints, by the tint's own start.
const watchTints = (page: Page) =>
  page.evaluate(() => {
    const tinted: string[] = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const name = this.getAttribute("data-lf-item") ?? this.id;
      if (name && JSON.stringify(frames).includes("--lf-warn-tint")) tinted.push(name);
      return animate.call(this, frames, options);
    };
    Object.assign(window, { tinted });
  });
const tinted = (page: Page) =>
  page.evaluate(() => (window as { tinted?: string[] }).tinted);

test("undoing one row's answer goes to that row and marks it alone", async ({
  page,
  serve,
}) => {
  const served = await serveLessons(serve);
  await served.setData(
    "days",
    Array.from({ length: 40 }, (_, at) => ({ key: String(at + 1), day: "Monday" })),
  );
  await openPage(page, served.url);
  const row = page.locator('[data-lf-item="38"]');
  await sending(page, "the move", () => row.getByRole("button").click());
  await expect(row).toContainText("Lesson 38: Tuesday");
  await page.evaluate(() => scrollTo(0, 0));
  await scrollSettled(page);
  await expect(row).not.toBeInViewport();

  await watchTints(page);
  await undo(page);
  await expect(row).toContainText("Lesson 38: Monday");
  await expect(row).toBeInViewport();
  await expect.poll(() => tinted(page)).toEqual(["38"]);
});

test("undoing a card's move follows the card back to a column out of view", async ({
  page,
  serve,
}) => {
  const card = (at: number) =>
    `<lf-card id="card-${at}" label="Card ${at}"><strong>Card ${at}</strong></lf-card>`;
  const served = await serve(
    leafPage(
      "Reports",
      '<h1 id="t">Reports</h1><lf-board id="triage"><lf-column id="inbox" label="Inbox">' +
        Array.from({ length: 40 }, (_, at) => card(at + 1)).join("") +
        '</lf-column><lf-column id="later" label="Later"></lf-column></lf-board>',
    ),
  );
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "triage",
    verb: "move",
    detail: { unit: "card-38", value: "later", rank: "i" },
  });
  await openPage(page, served.url);
  const moved = page.locator("#card-38");
  await expect(page.locator("#later #card-38")).toBeInViewport();
  await watchTints(page);
  await undo(page);
  await expect(page.locator("#inbox #card-38")).toHaveCount(1);
  await expect(moved).toBeInViewport();
  await expect.poll(() => tinted(page)).toEqual(["card-38"]);
});

test(
  "Accept all is one step of Undo, less a change taken back by itself",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const count = 6;
    const served = await serve(
      leafPage(
        "Minutes",
        '<h1 id="t">Minutes</h1>' +
          Array.from(
            { length: count },
            (_, at) =>
              `<p id="line-${at}">Item ${at}: the hall <lf-suggestion id="change-${at}"><lf-old>was</lf-old><lf-new>is ${at}</lf-new></lf-suggestion> booked.</p>`,
          ).join(""),
      ),
    );
    await openPage(page, served.url);
    const accepted = page.locator('lf-suggestion[data-lf-state="accept"]');
    const acceptAll = async () =>
      sending(page, "the answers", async () =>
        (await panelControl(page, "accept-all")).click(),
      );
    const logged = async (kind: string) =>
      (await served.readEvents()).filter((event) => event.kind === kind);

    await acceptAll();
    await expect(accepted).toHaveCount(count);
    const says = (await logged("action")).map((event) => event["summary"]);
    expect(new Set(says).size).toBe(count);
    expect(says[0]).toBe("Accepted suggested change: is 0");
    await undo(page);
    await expect(accepted).toHaveCount(0);
    await expect(page.locator(".lf-live")).toContainText(
      "Undone: Accepted all suggested changes",
    );
    await expect.poll(async () => (await logged("undo")).length).toBe(count);

    // A change taken back by itself leaves the act, which the tab knows after a reload.
    await acceptAll();
    await expect.poll(async () => (await logged("action")).length).toBe(2 * count);
    await marginControl(page, "suggestion:change-3", "undo").click();
    await sending(page, "one answer", () =>
      marginControl(page, "suggestion:change-3", "reject").click(),
    );
    await page.reload();
    await waitUntilReady(page);
    await undo(page);
    await expect(accepted).toHaveCount(count - 1);
    await expect(page.locator('[data-lf-state="reject"]')).toHaveCount(0);
    await undo(page);
    await expect(accepted).toHaveCount(0);
  },
);

for (const written of [true, false])
  test(`undoing a quiet move ${written ? "the agent wrote into the data" : "nothing was written over"} wakes nobody`, async ({
    page,
    serve,
  }) => {
    const served = await serveLessons(serve);
    await served.setData("days", [{ key: "1", day: "Monday" }]);
    await openPage(page, served.url);
    const row = page.locator('[data-lf-item="1"]');
    await expect(row).toContainText("Lesson 1: Monday");
    await sending(page, "the move", () => row.getByRole("button").click());
    await expect(row).toContainText("Lesson 1: Tuesday");
    if (written) {
      // The second lesson shows when the page draws the write.
      await served.setData("days", [
        { key: "1", day: "Tuesday" },
        { key: "2", day: "Friday" },
      ]);
      await expect(page.locator('[data-lf-item="2"]')).toBeVisible();
    }

    await undo(page);
    await expect(page.locator(".lf-live")).toContainText("Undone: moved it to Tuesday");
    await expect(row).toContainText(`Lesson 1: ${written ? "Tuesday" : "Monday"}`);
    const events = await served.readEvents();
    const move = events.find(({ kind }) => kind === "action");
    const back = events.find(({ kind }) => kind === "undo");
    expect(move?.["attention"]).toBe(false);
    expect(back?.["attention"]).toBe(false);
  });

for (const written of [true, false])
  test(`undoing a card's move ${written ? "the agent wrote into the page tells the agent" : "the agent only wrote beside stays quiet"}`, async ({
    page,
    serve,
  }) => {
    const card = '<lf-card id="soup" label="Soup"><strong>Soup</strong></lf-card>';
    const menu = (monday: string, tuesday: string, first = "Monday") =>
      leafPage(
        "Menu",
        `<h1 id="t">Menu</h1><lf-board id="menu"><lf-column id="mon" label="${first}">${monday}</lf-column><lf-column id="tue" label="Tuesday">${tuesday}</lf-column></lf-board>`,
      );
    const served = await serve(menu(card, ""));
    await served.postEvent({
      kind: "action",
      revision: 1,
      widget: "menu",
      verb: "move",
      detail: { unit: "soup", value: "tue", rank: "i" },
    });
    await openPage(page, served.baseUrl);
    await expect(page.locator("#tue #soup")).toBeVisible();
    // A version that holds the move or doesn't, then one that changes only a label.
    const later = (first: string) =>
      written ? menu("", card, first) : menu(card, "", first);
    await saveSource(served, page, later("Monday"));
    await saveSource(served, page, later("Mon"));

    await undo(page);
    await expect(page.locator(".lf-live")).toContainText(
      written ? "Undone, and told Claude: " : "Undone: ",
    );
    await expect(page.locator(written ? "#tue #soup" : "#mon #soup")).toBeVisible();
    const back = (await served.readEvents()).find(({ kind }) => kind === "undo");
    expect(back?.["attention"]).toBe(written);
  });
