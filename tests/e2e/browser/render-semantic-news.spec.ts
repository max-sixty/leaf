/** Meaningful news from successfully presented server readings, heard in the live
 *  region and shown by the icon. */
import { panelField } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { PANEL_PAGE } from "../harness/pages.ts";
import { openPage, told } from "../harness/waits.ts";

test("a reply asking the user is heard whole and counted on the leaf", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "What should change?",
  });
  await openPage(page, served.url);
  const toggle = page.locator(".lf-fp-icon");
  await toggle.focus();
  await expect(toggle).toBeFocused();
  await expect(panelField(page)).not.toHaveAttribute("data-lf-says", "notice");

  await served.run([
    "thread",
    "reply",
    served.pageDir,
    root.id,
    "--text",
    "I changed the route. Does this answer your question?",
    "--question",
  ]);
  await told(page);
  // One fact: the question is the reply, not a second clause beside it.
  await expect(page.locator(".lf-live")).toHaveText(
    /^Claude: I changed the route\. Does this answer your question\?(?! ·)/,
  );
  await expect(toggle.locator(".lf-fp-badge")).toHaveText("1");
  await expect(toggle.locator(".lf-fp-news-dot")).toHaveAttribute("data-lf-shown", "");
  await expect(panelField(page)).not.toHaveAttribute("data-lf-says", "notice");
  await expect(toggle).toBeFocused();
});
