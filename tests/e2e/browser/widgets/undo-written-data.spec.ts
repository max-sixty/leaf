/** Undoing an answer that the agent has since written into the data the widget draws. */
import { undo } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, sending } from "../../harness/waits.ts";
import { widgetFixture } from "../startup/helpers.ts";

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

for (const written of [true, false])
  test(
    `undoing a move ${written ? "the agent wrote into the data tells the agent" : "nothing was written over stays quiet"}`,
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const served = await serve(
        leafPage(
          "Lessons",
          '<h1 id="t">Lessons</h1><lf-lessons id="lessons" source="days"></lf-lessons>',
        ),
        {
          files: {
            "page/registry.json": JSON.stringify(REGISTRY),
            "page/widgets/lf-lessons.js": widgetFixture("lesson-days.js"),
          },
        },
      );
      await served.setData("days", [{ key: "1", day: "Monday" }]);
      await openPage(page, served.url);
      const row = page.locator('[data-lf-datum="1"]');
      await expect(row).toContainText("Lesson 1: Monday");
      await sending(page, "the move", () => row.getByRole("button").click());
      await expect(row).toContainText("Lesson 1: Tuesday");
      if (written) await served.setData("days", [{ key: "1", day: "Tuesday" }]);

      await undo(page);
      await expect(page.locator(".lf-live")).toContainText(
        written ? "Undone, and told Claude: moved it to Tuesday" : "Undone: moved it",
      );
      await expect(row).toContainText(`Lesson 1: ${written ? "Tuesday" : "Monday"}`);
      const events = await served.readEvents();
      const move = events.find(({ kind }) => kind === "action");
      const back = events.find(({ kind }) => kind === "undo");
      expect(move?.["attention"]).toBe(false);
      expect(back?.["attention"]).toBe(written);
    },
  );
