/** Meaningful news from successfully presented server readings, heard in the live
 *  region and shown by the icon. */
import { panelField } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { PANEL_PAGE } from "../harness/pages.ts";
import { observeLiveRegion, openPage, told } from "../harness/waits.ts";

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

test("a new agent comment is announced without moving focus", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  const toggle = page.locator(".lf-fp-icon");
  await toggle.focus();
  await expect(toggle).toBeFocused();
  await expect(panelField(page)).not.toHaveAttribute("data-lf-says", "notice");

  await served.run([
    "thread",
    "create",
    served.pageDir,
    "--title",
    "Agent note",
    "--text",
    "A new page-wide agent note.",
  ]);
  await told(page);
  await expect(page.locator(".lf-live")).toHaveText(
    /^Claude: A new page-wide agent note\./,
  );
  await expect(panelField(page)).not.toHaveAttribute(
    "placeholder",
    /page-wide agent note/,
  );
  await expect(toggle).toBeFocused();
});

test("a failed answer is heard and counted on the leaf", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  const root = await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "Please run this request.",
  });
  await openPage(page, served.url);
  await expect(panelField(page)).not.toHaveAttribute("data-lf-says", "notice");

  await served.failAnswer(root.id);
  await told(page);
  await expect(page.locator(".lf-live")).toHaveText("Not answered");
  await expect(page.locator(".lf-fp-icon .lf-fp-badge")).toHaveText("1");
  await expect(panelField(page)).not.toHaveAttribute("data-lf-says", "notice");
});

test("an edited agent message is heard as an edit", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  await page.keyboard.press("g");

  const original = await served.leafJson<{ id: string }>([
    "thread",
    "create",
    served.pageDir,
    "--title",
    "Note",
    "--text",
    "Initial note.",
  ]);
  await told(page);
  await served.run([
    "thread",
    "edit",
    served.pageDir,
    original.id,
    "--text",
    "Current note.",
  ]);
  await told(page);

  await expect(page.locator(".lf-live")).toHaveText(/^Claude, edited: Current note\./);
  await page.keyboard.press("Escape");
  await expect(panelField(page)).not.toHaveAttribute("placeholder", /Current note/);
});

test("initial history and repeated stage readings are quiet", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await served.postEvent({
    kind: "comment",
    revision: 1,
    text: "What changed?",
  });
  await served.run([
    "thread",
    "reply",
    served.pageDir,
    root.id,
    "--text",
    "The initial historical answer.",
  ]);
  await openPage(page, served.url);
  const history = /The initial historical answer/;
  await expect(panelField(page)).not.toHaveAttribute("placeholder", history);

  // A fresh accepted status reading must not rediscover historical content. The
  // history was news on the first reading, so the live region already holds it; what
  // the region says after that is the status's own announcement alone.
  const liveChanges = await observeLiveRegion(page);
  await served.run(["page", "claim", served.pageDir]);
  await served.run([
    "task",
    "create",
    served.pageDir,
    "page",
    "--title",
    "Checking",
    "--status",
    "running",
    "--text",
    "Checking",
  ]);
  await told(page);
  await expect(panelField(page)).not.toHaveAttribute("placeholder", history);
  await expect(page.locator(".lf-live")).toHaveText(/^Checking/);
  expect((await liveChanges()).filter((words) => history.test(words))).toEqual([]);
});

test("the agent starting work is said by the status not a notice", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await served.run(["page", "claim", served.pageDir]);
  await openPage(page, served.url);

  const created = await served.leafJson<{ id: string }>([
    "task",
    "create",
    served.pageDir,
    "page",
    "--title",
    "Checking the page",
    "--status",
    "running",
    "--text",
    "Checking the page",
  ]);
  await told(page);
  await expect(panelField(page)).toHaveAttribute("data-lf-says", "status");
  await expect(panelField(page)).toHaveAttribute("placeholder", /^Checking the page/);

  await served.run([
    "task",
    "status",
    served.pageDir,
    created.id,
    "running",
    "--text",
    "Using a tool",
  ]);
  await told(page);
  await expect(panelField(page)).toHaveAttribute("data-lf-says", "status");
  await expect(panelField(page)).toHaveAttribute("placeholder", /^Using a tool/);
});
