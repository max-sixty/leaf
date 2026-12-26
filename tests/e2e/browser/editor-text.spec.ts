/** What a `text-document` editor holds for the widgets beside it, the same for a file
 *  editor and a draft: unsaved/unsent words published once typing rests for 500 ms so
 *  a bound diff redraws per pause rather than per keystroke, and kept across live
 *  revisions. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import type * as EditorText from "../../in_page/editor_text.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import { holdRoutes, openPage, pressDraftControl, told } from "../harness/waits.ts";

// The diff redraws after awaits the input watch does not track.
test.use({ watchShifts: false });

const editorText = inPage<typeof EditorText>("tests/in_page/editor_text.js");

const EARLIER = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}.\n`).join("");
const CURRENT = EARLIER.replace("Line 5.", "Line five.");

const EDITORS = [
  {
    kind: "file" as const,
    markup: '<lf-file-editor id="notes" source="notes"></lf-file-editor>',
    async edit(page: Page) {
      await page
        .locator("#notes")
        .getByRole("textbox", { name: "File contents" })
        .click();
      await page.keyboard.press("ControlOrMeta+End");
    },
  },
  {
    kind: "draft" as const,
    markup: `<lf-draft id="notes"><pre>\n${CURRENT}</pre></lf-draft>`,
    async edit(page: Page) {
      await pressDraftControl(page, "edit", "notes");
    },
  },
] as const;

for (const { kind, markup, edit } of EDITORS) {
  test(`an editor's text follows typing once it rests (${kind})`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Notes",
        `<h1>Notes</h1>${markup}<lf-diff id="changes" for="notes" before="earlier"></lf-diff>`,
      ),
    );
    const filePath = path.join(isolatedSession.dir, "notes.md");
    if (kind === "file") {
      fs.writeFileSync(filePath, CURRENT, "utf8");
      await runLeaf(
        ["file", "bind", served.pageDir, "notes", filePath],
        isolatedSession.env,
      );
    }
    await runLeaf(
      [
        "data",
        "set",
        served.pageDir,
        "earlier",
        "--text",
        JSON.stringify({ name: "notes.md", text: EARLIER }),
      ],
      isolatedSession.env,
    );

    await openPage(page, served.baseUrl);
    const rows = page.locator("#changes .lf-diff-line");
    const typed = rows.filter({ hasText: "typed" });
    await expect(rows.filter({ hasText: "Line five." })).toHaveCount(1);
    await expect(typed).toHaveCount(0);

    const exercise = async (heldSave?: Promise<void>) => {
      await edit(page);
      await page.clock.install();
      await page.clock.pauseAt(Date.now() + 1_000);
      await page.keyboard.type("typed");
      await page.clock.runFor(499);

      const held = await editorText.call("text", page, "notes");
      expect(held).not.toBeNull();
      expect(held!).not.toContain("typed");

      await page.clock.runFor(1);
      expect(await editorText.call("holds", page, "notes", "typed")).toBe(true);
      await page.clock.resume();
      await expect(typed).toHaveCount(1);

      if (heldSave) {
        await heldSave;
        expect(fs.readFileSync(filePath, "utf8")).toBe(CURRENT);
      } else {
        await expect(page.locator("#notes leaf-text")).toBeVisible();
      }
    };

    if (kind === "file") {
      await holdRoutes(page, "**/api/files/notes", exercise);
    } else {
      await exercise();
    }
  });

  test(`an editor's text keeps typing through a live revision (${kind})`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const version = (note: string) =>
      leafPage("Notes", `<h1>Notes</h1><p id="note">${note}</p>${markup}`);

    const served = await serve(version("First note."));
    if (kind === "file") {
      const filePath = path.join(isolatedSession.dir, "notes.md");
      fs.writeFileSync(filePath, CURRENT, "utf8");
      await runLeaf(
        ["file", "bind", served.pageDir, "notes", filePath],
        isolatedSession.env,
      );
    }

    await openPage(page, served.baseUrl);
    await edit(page);
    await page.keyboard.type("Typed");

    fs.writeFileSync(
      path.join(served.pageDir, "index.html"),
      version("Second note."),
      "utf8",
    );
    await told(page);
    await expect(page.locator("#note")).toHaveText("Second note.");
    await page.keyboard.type(" more");
    await editorText.waitFor("holds", page, ["notes", "Typed more"]);
  });
}
