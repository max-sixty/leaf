/** The words a user types in a widget whose verb keeps an answer for each row: each row's
 *  field holds its own, over a reload, a send and an undo. */
import fs from "node:fs";
import path from "node:path";
import type * as TabDrafts from "../../../in_page/tab_drafts.ts";
import { undo } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import { openPage, sending } from "../../harness/waits.ts";

const tabDrafts = inPage<typeof TabDrafts>("tests/in_page/tab_drafts.js");

const REGISTRY = {
  "lf-rows": {
    description: "Rows that each take a note.",
    attributes: { properties: { by: { type: "string" } }, required: ["id", "by"] },
    content: "members",
    verbs: {
      ask: {
        unit: "row",
        detail: {
          properties: { row: { type: "string" }, text: { type: "string" } },
          required: ["row", "text"],
        },
      },
      place: { record: { kind: "position", within: "lf-rows" }, words: true },
    },
  },
  "lf-row": {
    description: "One row.",
    attributes: { properties: {}, required: ["id"] },
    owners: ["lf-rows"],
  },
};

for (const by of ["ask", "place"])
  test(
    `each row of a widget keeps its own words, sent by ${by}`,
    {
      tag: "@firefox",
    },
    async ({ isolatedSession, page, serve }) => {
      const pageFilesDir = path.join(isolatedSession.dir, "rows");
      fs.mkdirSync(path.join(pageFilesDir, "widgets"), { recursive: true });
      fs.writeFileSync(
        path.join(pageFilesDir, "registry.json"),
        JSON.stringify(REGISTRY),
      );
      fs.copyFileSync(
        path.join(REPO_ROOT, "tests/fixtures/widgets/row-notes.js"),
        path.join(pageFilesDir, "widgets/lf-rows.js"),
      );
      const served = await serve(
        leafPage(
          "Trees",
          `<h1 id="t">Trees</h1><lf-rows id="trees" by="${by}">` +
            '<lf-row id="oak"><p>Oak</p></lf-row><lf-row id="elm"><p>Elm</p></lf-row>' +
            "</lf-rows>",
        ),
        { pageFilesDir },
      );
      await openPage(page, served.url);
      const oak = page.locator('[data-row="oak"] leaf-text');
      const elm = page.locator('[data-row="elm"] leaf-text');
      const holds = async (oakWords: string, elmWords: string) => {
        await expect(oak).toHaveJSProperty("value", oakWords);
        await expect(elm).toHaveJSProperty("value", elmWords);
      };

      await oak.click();
      await page.keyboard.type("Prune it");
      await elm.click();
      await page.keyboard.type("Fell it");
      await holds("Prune it", "Fell it");
      await tabDrafts.waitFor("allSent", page);
      await page.reload();
      await openPage(page, served.url);
      await holds("Prune it", "Fell it");

      await oak.click();
      await sending(page, "the note", () => page.keyboard.press("Enter"));
      await holds("", "Fell it");
      const [sent] = (await served.readEvents()).filter(
        ({ kind }) => kind === "action",
      );
      expect(sent?.["verb"]).toBe(by);

      // In the box the send emptied, ⌘Z takes the send back.
      await undo(page);
      await holds("Prune it", "Fell it");

      // And from the page, in the tab as it stands after a reload.
      await oak.click();
      await sending(page, "the note again", () => page.keyboard.press("Enter"));
      await holds("", "Fell it");
      await page.reload();
      await openPage(page, served.url);
      await undo(page);
      await holds("Prune it", "Fell it");
    },
  );
