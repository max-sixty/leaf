/** Comments in a widget whose author wrote only what it shows: each lands on the row or
 *  part the user meant, and stays there. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import type { Anchor } from "../../../../browser/types/domain.ts";
import type * as Anchors from "../../../in_page/anchors.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import { openPage, sending } from "../../harness/waits.ts";
import {
  altClick,
  enterDesignMode,
  legendFor,
  openCompactComment,
} from "../aim/helpers.ts";

const anchorsInPage = inPage<typeof Anchors>("tests/in_page/anchors.js");

// Rows that change places are what the first test is about.
test.use({ watchShifts: false });

const ROWS = `
import { Html, Schema } from "/vendor/effect-ui.js";
import { InputReading, itemMarks, renderHost, widgetProps } from "/runtime/leaf.js";
export default Html.component({
  name: "Rows",
  props: Schema.Struct({ ...widgetProps, rows: Schema.optional(InputReading()) }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (root) =>
      root.children(
        h.ul.children(
          (h.props.rows?.value ?? []).map(({ id, name, jobs }) =>
            itemMarks(h.li, id, h.props.rows.origin, { label: name }).children(
              h.span.children(name + ", " + jobs + " jobs "),
              h.button.attr("type", "button").children("Star"),
            ),
          ),
        ),
        h.p.class("total").id(h.id("total")).children("Every row is open."),
      ),
    ),
});
`;
const ADA = { id: "a", name: "Ada", jobs: 1 };
const BOB = { id: "b", name: "Bob", jobs: 2 };
const CY = { id: "c", name: "Cy", jobs: 3 };

// Four cells on a canvas, as picture-parts.md builds them, above a caption that is no cell.
const CELLS = `<lf-cells id="board" tabindex="0" style="display: block; position: relative">
<canvas width="400" height="100" style="display: block"></canvas><div id="marks"></div>
<p id="caption">Four cells</p></lf-cells>
<script type="module">
  let here = "cell:0";
  let pointer;
  for (const type of ["pointermove", "pointerdown"])
    addEventListener(type, (event) => (pointer = event), true);
  document.addEventListener("lf-page-interface", () => {
    const board = document.getElementById("board");
    const cell = (id, slot = id) => {
      const n = Number(id.slice(5));
      if (!(n >= 0 && n < 4)) return null;
      const box = document.getElementById(slot) ?? document.createElement("i");
      if (!box.id) {
        box.id = slot;
        box.style = "position: absolute; pointer-events: none; top: 0; width: 100px; height: 100px";
        document.getElementById("marks").append(box);
      }
      box.style.left = n * 100 + "px";
      return { id, element: box, label: "Cell " + n };
    };
    const pointed = () => {
      const box = board.getBoundingClientRect();
      const row = Math.floor((pointer.clientY - box.y) / 100);
      return "cell:" + (row * 4 + Math.floor((pointer.clientX - box.x) / 100));
    };
    const moveTo = (id) => {
      if (!cell(id, "here")) return;
      here = id;
      board.dispatchEvent(new Event("lf-layout", { bubbles: true }));
    };
    board.onpointerdown = () => moveTo(pointed());
    board.onkeydown = ({ key }) => {
      const by = { ArrowRight: 1, ArrowLeft: -1 }[key];
      if (by) moveTo("cell:" + (Number(here.slice(5)) + by));
    };
    const at = (node) =>
      cell(node === board ? here : pointed(), node === board ? "here" : "aim");
    board.lfParts = { at, find: cell, focus: moveTo };
  });
</script>`;

async function open(page: Page, serve: ServeFixture, dir: string) {
  const pageFilesDir = path.join(dir, "unaided");
  fs.mkdirSync(path.join(pageFilesDir, "widgets"), { recursive: true });
  fs.writeFileSync(
    path.join(pageFilesDir, "registry.json"),
    JSON.stringify({
      "lf-rows": {
        description: "A list.",
        attributes: {
          properties: { "data-source": { type: "string" } },
          required: ["id"],
        },
        content: "empty",
        inputs: {
          rows: { contract: "rows", source: "data-source", property: "rows" },
        },
      },
      "lf-cells": { description: "A board.", visual: { prefixes: ["cell:"] } },
      $data: {
        contracts: { rows: { description: "Rows.", schema: { type: "array" } } },
      },
    }),
  );
  fs.writeFileSync(path.join(pageFilesDir, "widgets", "lf-rows.js"), ROWS);
  const served = await serve(
    leafPage(
      "Unaided",
      `<h1 id="t">Unaided</h1><lf-rows id="rows" data-source="rows"></lf-rows>${CELLS}`,
    ),
    { pageFilesDir },
  );
  await served.setData("rows", [ADA, BOB, CY]);
  await openPage(page, served.url);
  await expect(page.locator("#rows li")).toHaveCount(3);
  return served;
}

// What a comment written with `c`, from wherever the user now is, is about.
async function commented(page: Page, served: ServedPage, words: string) {
  await page.keyboard.press("c");
  await page.keyboard.type(words);
  await sending(page, words, () => page.keyboard.press("ControlOrMeta+Enter"));
  const sent = (await served.readEvents()).findLast(({ kind }) => kind === "comment");
  expect(sent).toMatchObject({ text: words });
  return sent!["anchor"] as Record<string, string> | undefined;
}

test(
  "a comment lands on the row the user is on and follows it through new data",
  { tag: "@firefox" },
  async ({ isolatedSession, page, serve }) => {
    const served = await open(page, serve, isolatedSession.dir);
    const row = (name: string) => page.locator("#rows li", { hasText: name });

    await test.step("focus goes with its row as the rows change places", async () => {
      await row("Ada").getByRole("button").focus();
      await page.keyboard.press("Tab");
      await served.setData("rows", [BOB, CY, ADA]);
      await expect(page.locator("#rows li").first()).toContainText("Bob");
      await expect(row("Bob").getByRole("button")).toBeFocused();
    });

    const anchor = await test.step("a comment names the row", async () => {
      await altClick(row("Cy").locator("span"));
      await openCompactComment(page, "On Cy");
      await sending(page, "On Cy", () => page.keyboard.press("Enter"));
      const at = (await served.readEvents()).at(-1)!["anchor"] as Anchor;
      expect(at).toMatchObject({ element: "rows", item: "c" });
      return at;
    });

    await test.step("the comment stays on its row as other rows change", async () => {
      await served.setData("rows", [{ ...ADA, jobs: 9 }, CY, BOB]);
      await expect(row("Ada")).toContainText("9 jobs");
      expect((await anchorsInPage.call("resolved", page, anchor))?.status).toBe(
        "exact",
      );
    });
  },
);

test("a comment on what a widget gave an id as it drew is on the widget", async ({
  isolatedSession,
  page,
  serve,
}) => {
  // The id is the drawing's, and the next one may not have it.
  const served = await open(page, serve, isolatedSession.dir);
  const total = page.locator("#rows .total");
  await expect(total).toHaveAttribute("id", /./);
  const last = async () =>
    (await served.readEvents()).findLast(({ kind }) => kind === "comment")!["anchor"];

  await altClick(total);
  await openCompactComment(page, "On it");
  await sending(page, "On it", () => page.keyboard.press("Enter"));
  expect(await last()).toEqual({ element: "rows" });

  await page.keyboard.press("Escape");
  await total.click({ clickCount: 3 });
  expect(await commented(page, served, "On its words")).toMatchObject({
    element: "rows",
    quote: "Every row is open.",
  });

  await enterDesignMode(page);
  await expect(legendFor(page, "rows")).toBeVisible();
  await expect(legendFor(page, (await total.getAttribute("id"))!)).toHaveCount(0);
});

test(
  "a press beside a picture's parts takes c off the part its keys stand on",
  { tag: "@firefox" },
  async ({ isolatedSession, page, serve }) => {
    const served = await open(page, serve, isolatedSession.dir);
    await page.locator("canvas").click({ position: { x: 250, y: 50 } });
    await page.mouse.move(900, 20);
    expect(await commented(page, served, "On the cell")).toMatchObject({
      part: "cell:2",
    });

    await page.keyboard.press("Escape");
    await page.locator("#caption").click();
    expect((await commented(page, served, "On the caption"))?.["part"]).toBeUndefined();

    await page.keyboard.press("Escape");
    await page.locator("#caption").click();
    await page.keyboard.press("ArrowRight");
    expect(await commented(page, served, "On the next cell")).toMatchObject({
      part: "cell:3",
    });

    // The keys' return to the part they stood on as the press landed is a step there.
    const cell = (n: number) =>
      page.locator("canvas").click({ position: { x: n * 100 + 50, y: 50 } });
    await page.keyboard.press("Escape");
    await cell(1);
    await page.locator("#caption").click();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowLeft");
    expect(await commented(page, served, "Back on the cell")).toMatchObject({
      part: "cell:1",
    });
    await page.keyboard.press("Escape");
    await cell(0);
    await cell(1);
    await page.keyboard.press("ArrowLeft");
    expect(await commented(page, served, "Left of the press")).toMatchObject({
      part: "cell:0",
    });
  },
);
