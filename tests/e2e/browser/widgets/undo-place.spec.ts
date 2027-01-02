/** Where Undo puts the user for a widget that keeps an answer for each of many rows, and
 *  whom it tells once the agent has written an answer into the data the rows draw or the
 *  widget's markup. */
import type { Locator, Page } from "playwright/test";
import {
  appendComment,
  marginControl,
  openPanelThread,
  saveSource,
  undo,
} from "../../harness/actions.ts";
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
    const minutes = (open: number) =>
      leafPage(
        "Minutes",
        '<h1 id="t">Minutes</h1>' +
          Array.from(
            { length: count },
            (_, at) =>
              `<p id="line-${at}">Item ${at}: the hall ${at < open ? `<lf-suggestion id="change-${at}"><lf-old>was</lf-old><lf-new>is ${at}</lf-new></lf-suggestion>` : `is ${at}`} booked.</p>`,
          ).join(""),
      );
    const served = await serve(minutes(count));
    const root = await appendComment(served, "Who booked it?", {
      anchor: { element: "t" },
    });
    await openPage(page, served.baseUrl);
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
      `Undone: Accepted ${count} suggested changes`,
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

    // The agent writes in the last two, and the user resolves a thread and reopens it.
    await acceptAll();
    await expect(accepted).toHaveCount(count);
    await saveSource(served, page, minutes(count - 2));
    await expect(accepted).toHaveCount(count - 2);
    await openPanelThread(page, root);
    const controls = page.locator(".lf-fp-thread-controls");
    await sending(page, "the resolution", () =>
      controls.locator(".lf-resolve").click(),
    );
    await undo(page);
    await expect(controls.locator(".lf-resolve")).toBeVisible();
    await page.keyboard.press("Escape");
    await undo(page);
    await expect(accepted).toHaveCount(0);
    await expect(page.locator(".lf-live")).toContainText(
      `Undone: Accepted ${count - 2} suggested changes`,
    );
  },
);

// Scrolls only as far as takes the field out of view, so that no scroll is still running
// against the page's end when Undo makes its own.
const scrollFrom = async (gone: Locator, way: "down" | "up") => {
  const page = gone.page();
  const { y, height } = (await gone.boundingBox())!;
  const room = page.viewportSize()!.height;
  await page.mouse.wheel(0, way === "down" ? y + height + 40 : y - room - 40);
  await expect(gone).not.toBeInViewport();
  await scrollSettled(page);
};

test(
  "undoing a setting of a long form names the setting and goes to it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Changes",
        '<h1 id="t">Changes</h1><lf-playground id="changes" label="Which changes go in?"><form>' +
          Array.from(
            { length: 40 },
            (_, at) =>
              `<p><label><input type="checkbox" name="c${at}"> Cut line ${at} <small>It repeats another</small></label></p>`,
          ).join("") +
          `<fieldset id="tone"><legend>Tone</legend><label><input type="radio" name="tone" value="plain" checked> Plain</label><label><input type="radio" name="tone" value="warm"> Warm</label></fieldset>
<label id="length" for="words">Words, <output for="words">200</output> <input type="range" name="words" id="words" min="100" max="300" value="200"></label>
<label for="note">Note</label> <input id="note" name="note">
<button id="all" commandfor="changes" command="--set" value="c0=true&amp;c1=true&amp;tone=warm">All</button>
<button>Use these</button></form></lf-playground>`,
      ),
    );
    await openPage(page, served.url);
    const says = page.locator(".lf-live");
    const box = page.getByRole("checkbox", { name: /Cut line 2\b/ });

    await sending(page, "the tick", () => box.click());
    await scrollFrom(box, "down");
    await undo(page);
    await expect(says).toContainText("Undone: Changed “Cut line 2”");
    await expect(box).not.toBeChecked();
    await expect(box).toBeInViewport();

    await sending(page, "the tone", () => page.getByLabel("Warm").click());
    await scrollFrom(page.getByLabel("Warm"), "up");
    await undo(page);
    await expect(says).toContainText("Undone: Changed “Tone”");
    await expect(page.getByLabel("Plain")).toBeInViewport();

    await sending(page, "the length", () => page.locator("#words").press("ArrowRight"));
    await page.getByLabel("Note").fill("Check the names");
    await sending(page, "the note", () => page.getByLabel("Note").blur());
    await scrollFrom(page.locator("#words"), "up");
    await undo(page);
    await expect(says).toContainText("Undone: Changed “Note”");
    await expect(page.getByLabel("Note")).toBeInViewport();
    // The walk goes on from the field, whose own ⌘Z would undo its typing.
    await undo(page);
    await expect(says).toContainText("Undone: Changed “Words, 2");
    await expect(page.locator("#words")).toBeInViewport();

    await sending(page, "the preset", () => page.locator("#all").click());
    await undo(page);
    await expect(says).toContainText("Undone: Changed “Cut line 0” and 2 more");
    await expect(page.getByLabel("Plain")).toBeChecked();
  },
);

test(
  "undoing one of several boxes that share a name names that box and goes to it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const box = (says: string, more = "") =>
      `<p><label><input type="checkbox" name="topic" value="${says}"${more}> ${says}</label></p>`;
    const gap = '<div style="height: 1500px"></div>';
    const served = await serve(
      leafPage(
        "Topics",
        `<h1 id="t">Topics</h1><lf-playground id="topics" label="Which topics?">${box("Stray", ' form="" checked')}<form><button type="reset">Start over</button>${box("Art")}${gap}${box("Biology")}${gap}${box("Chess")}<button>Use these</button></form></lf-playground>
<script type="module">document.querySelector('form [value="Chess"]').checked = true;</script>`,
      ),
    );
    await openPage(page, served.url);
    const says = page.locator(".lf-live");
    const [art, biology] = [page.getByLabel("Art"), page.getByLabel("Biology")];
    await expect(page.getByLabel("Chess")).toBeChecked();
    await sending(page, "Art", () => art.click());
    await sending(page, "Biology", () => biology.click());
    await scrollFrom(biology, "down");
    await undo(page);
    await expect(says).toContainText("Undone: Changed “Biology”");
    await expect(biology).not.toBeChecked();
    await expect(biology).toBeInViewport();
    await scrollFrom(biology, "down");
    await undo(page);
    await expect(says).toContainText("Undone: Changed “Art” just now");
    await expect(art).toBeInViewport();

    await sending(page, "Art", () => art.click());
    await sending(page, "Biology", () => biology.click());
    await sending(page, "the reset", () =>
      page.getByRole("button", { name: "Start over" }).click(),
    );
    await scrollFrom(art, "down");
    await undo(page);
    await expect(says).toContainText("Undone: Changed “Art” and 1 more");
    await expect(art).toBeChecked();
    await expect(biology).toBeChecked();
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
