/** A draft whose words are also in a file on disk: what the user saves on the page is what
 *  the file holds, and the page says so where it can't be. */
import fs from "node:fs";
import path from "node:path";
import { pressKeys, undo } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import {
  draftControl,
  openPage,
  pressDraftControl,
  sending,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";

test("a draft bound to a file writes each save and undo to it, and refuses one over words it never showed", async ({
  isolatedSession: ses,
  page,
  serve,
}) => {
  const replies = ["r12", "r13", "r14", "r15"];
  const words = (id: string) => `Thanks for ${id}.\n\nI'd merge it once CI passes.`;
  const file = (id: string) => path.join(ses.dir, "replies", `${id}.md`);
  const read = (id: string) => fs.readFileSync(file(id), "utf8");
  fs.mkdirSync(path.join(ses.dir, "replies"));
  for (const id of replies) fs.writeFileSync(file(id), `${words(id)}\n`);
  const { baseUrl, pageDir } = await serve(
    leafPage(
      "Replies",
      replies
        .map(
          (id) =>
            `<h2 id="h-${id}">${id}</h2><lf-draft id="${id}"><pre>${words(id)}</pre></lf-draft>`,
        )
        .join(""),
    ),
  );
  for (const id of replies)
    await runLeaf(["file", "bind", pageDir, id, file(id)], ses.env);
  await openPage(page, baseUrl);

  const retype = async (id: string, text: string) => {
    await pressDraftControl(page, "edit", id);
    await pressKeys(page, "ControlOrMeta+a");
    await page.keyboard.insertText(text);
  };
  for (const id of replies) {
    await retype(id, `Nice work on ${id}!`);
    await sending(page, "the edit", () => pressDraftControl(page, "save", id));
  }
  expect(replies.map(read)).toEqual(replies.map((id) => `Nice work on ${id}!\n`));

  await undo(page);
  expect(read("r15")).toBe(`${words("r15")}\n`);

  fs.writeFileSync(file("r12"), "Words of somebody else's.\n");
  await retype("r12", "My last word.");
  await pressDraftControl(page, "save", "r12");
  await expect(page.locator("#r12 leaf-text")).toHaveJSProperty(
    "value",
    "My last word.",
  );
  await expect(draftControl(page, "save", "r12")).toBeVisible();
  await expect(page.getByText(/r12\.md has other words/).first()).toBeVisible();
  expect(read("r12")).toBe("Words of somebody else's.\n");
  await consumeBrowserErrors(page, httpErrorConsole(400));
});
