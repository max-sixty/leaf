/** The panel's Threads list and Page Map: layout geometry of row ends and hover preview
 *  dismissal. Pure unread/title/stalled-heading rules live in `tests/runtime/`. */
import {
  appendAgentReply,
  appendComment,
  pressKeys,
  threadRow,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { openPage, resized } from "../../harness/waits.ts";

test.use({ watchShifts: false });

test("thread rows align Your turn beside the title and Page Map previews unread threads", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const answered = await appendComment(served, "Why forty?", {
    anchor: { element: "how-cap" },
  });
  const titled = await appendComment(
    served,
    "I moved the practice exercise before lunch.",
    {
      author: "agent",
      anchor: { element: "h-how" },
    },
  );

  await served.appendEvent({
    kind: "thread_title",
    author: "agent",
    agent: "Codex",
    thread: titled,
    title: "Workshop room photo",
  });
  const q = await appendAgentReply(served, titled, "Does the room photo show enough?", {
    responds: titled,
    question: true,
  });
  await appendAgentReply(
    served,
    titled,
    "Added the room number; the photo question stays open.",
    { responds: q.id },
  );
  await appendAgentReply(served, answered, "Forty is what the slowest device holds.", {
    responds: answered,
  });

  await openPage(page, served.url);
  await resized(page, 1440, 900);

  await test.step("titled question row places Your turn beside and after the title", async () => {
    const row = await threadRow(page, titled);
    await expect(row.locator(".lf-fp-label")).toHaveText("Workshop room photo");
    await expect(row.locator(".lf-row-end")).toHaveText("Your turn");
    expect(
      await row.evaluate((el) => {
        const l = el.querySelector(".lf-fp-label")!.getBoundingClientRect();
        const v = el.querySelector(".lf-row-end")!.getBoundingClientRect();
        return {
          beside: Math.abs(l.top + l.height / 2 - (v.top + v.height / 2)) < 2,
          after: l.right <= v.left,
        };
      }),
    ).toEqual({ beside: true, after: true });
  });

  await test.step("Page Map marks and previews an unread thread as Threads does", async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+P");
    const map = page.getByRole("dialog", { name: "Page Map", exact: true });
    const row = map.getByRole("button", { name: "Open thread: Why forty?, New" });
    await page.keyboard.type("unread");
    await expect(map.locator(".lf-page-map-action:visible")).toHaveCount(1);
    await expect(row.locator(".lf-unread-dot")).toBeVisible();
    await expect(row.locator(".lf-row-end")).toHaveCount(0);
    await row.hover();
    await expect(map.locator(".lf-preview-face")).toContainText(
      "Forty is what the slowest device holds.",
    );
    // The preview goes, then the words, then the dialog.
    await pressKeys(page, "Escape", "Escape", "Escape");
    await expect(map).toBeHidden();
  });
});
