/** Real-browser cross-tab smokes: cookie-jar key refusal and recovery via new tab, and
 *  a focused `<lf-draft>` editor surviving another tab's undo. Superseded move undo and
 *  pinned cross-version undo live in `tests/runtime/outbox-undo.test.mjs`. */
import fs from "node:fs";
import {
  PANEL_THREAD,
  pageComment,
  setVisibility,
  undo,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { UNDO_PAGE } from "../../harness/pages.ts";
import {
  draftControl,
  openPage,
  panelMenu,
  pressDraftControl,
  readTraffic,
  roundTrip,
  told,
} from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  drainBrowserErrors,
  httpErrorConsole,
} from "../../harness/watches.ts";
import { heardDraftSettled } from "../drafts/helpers.ts";
import { INLINE_PAGE } from "../navigation/helpers.ts";
import { actions } from "./helpers.ts";

test.use({ watchShifts: false });

test("a tab whose key is refused keeps its comment and pick, and sends them once a new link lets it in", async ({
  page,
  serve,
}) => {
  const served = await serve(INLINE_PAGE);
  await openPage(page, served.url);
  await page.context().clearCookies();
  // Clearing the jar ends no stream already open, as a restarted server would.
  await setVisibility(page, "hidden", "visible");
  const refused = () =>
    page.waitForResponse(
      (response) => response.url().includes("/api/event") && response.status() === 401,
    );

  const pick = page.locator("#opt-a .lf-pick");
  const pickRefused = refused();
  await pick.click();
  await pickRefused;
  const words = "Words the server never read";
  const field = await pageComment(page);
  await writeField(field, words);
  await field.press("ControlOrMeta+Enter");
  // The outbox sends the same gesture again rather than dropping it.
  await refused();

  const lost = "Lost access — open the agent’s link in a new tab";
  const icon = page.locator(".lf-fp-icon");
  await expect(icon).toHaveAttribute("aria-label", new RegExp(` · ${lost}$`));
  await expect(page.locator(PANEL_THREAD)).toContainText(words);
  await expect((await panelMenu(page)).locator(".lf-fp-state")).toHaveText(lost);
  await icon.click();
  await expect(pick).toHaveAttribute("aria-checked", "true");
  expect((await readTraffic(page)).pending).toHaveLength(2);
  const comments = async () =>
    (await served.readEvents())
      .filter((event) => event.kind === "comment")
      .map((event) => event["text"]);
  expect(await comments()).toEqual([]);

  // Opening the printed link gives the browser its key back, and the tab sends both.
  await openPage(await page.context().newPage(), served.url);
  await roundTrip(page);
  expect(await comments()).toEqual([words]);
  expect((await actions(served)).map((event) => event["detail"])).toEqual([
    { value: ["opt-a"] },
  ]);
  await expect(pick).toHaveAttribute("aria-checked", "true");
  await expect(icon).not.toHaveAttribute("aria-label", /Lost access/);
  await consumeBrowserErrors(
    page,
    httpErrorConsole(401),
    "Leaf interaction log rejected",
  );
});

test("a tab whose page was deleted says so, and gives back the words a send was refused with", async ({
  page,
  serve,
}) => {
  const served = await serve(INLINE_PAGE);
  await openPage(page, served.url);
  // Moved rather than removed, since the server writes there as the folder empties.
  fs.renameSync(served.pageDir, `${served.pageDir}-gone`);
  const icon = page.locator(".lf-fp-icon");
  await expect(icon).toHaveAttribute("aria-label", / · Page deleted — /);

  const words = "Words for no page";
  const field = await pageComment(page);
  await writeField(field, words);
  const refused = page.locator(".lf-fp-field .lf-compose-error");
  await field.press("ControlOrMeta+Enter");
  await expect(refused).toContainText("the page was deleted");
  await expect(field).toHaveJSProperty("value", words);
  // The page goes on saying so once its server has ended.
  await page.route("**/api/**", (route) => route.abort());
  // The first press uncovers the words, and the next sends them.
  await field.press("ControlOrMeta+Enter");
  await expect(refused).toBeHidden();
  await field.press("ControlOrMeta+Enter");
  await expect(refused).toContainText("the page was deleted");
  await expect(field).toHaveJSProperty("value", words);
  const pick = page.locator("#opt-a .lf-pick");
  await pick.click();
  await expect(pick).toHaveAttribute("aria-checked", "false");
  await expect(icon).toHaveAttribute("aria-label", / · Page deleted — /);
  // The page goes on asking, so close it before reading what those requests logged.
  await page.close();
  drainBrowserErrors(
    page,
    httpErrorConsole(410),
    { chromiumOnly: true, text: "Failed to load resource: net::" },
    "Leaf interaction log rejected",
  );
});

test("another tab's undo reaches a draft under its open editor, which keeps its words", async ({
  browser,
  serve,
}) => {
  const served = await serve(UNDO_PAGE);
  const one = await openPage(await browser.newPage(), served.url);
  const two = await openPage(await browser.newPage(), served.url);
  const body = "lf-draft .lf-draft-body";
  const authored = await one.locator(body).innerText();

  await draftControl(one, "edit", "note-cli").click();
  await writeField(one.locator("lf-draft leaf-text"), "Rewritten.");
  await one.keyboard.press("ControlOrMeta+Enter");
  await roundTrip(one);
  await expect(two.locator(body)).toHaveText("Rewritten.");
  // An editor opened before the tab hears the edit settle would close as it does.
  await heardDraftSettled(two, "widget:edit:note-cli");

  await draftControl(two, "edit", "note-cli").click();
  const editor = two.locator("lf-draft leaf-text");
  await expect(editor).toBeFocused();
  await undo(one);
  await expect(one.locator(body)).toHaveText(authored);

  await told(two);
  await expect(two.locator(body)).toHaveText(authored);
  await expect(editor).toHaveJSProperty("value", "Rewritten.");
  await expect(editor).toBeFocused();
  await pressDraftControl(two, "cancel", "note-cli");
  await expect(editor).toHaveCount(0);
  expect(await two.locator(body).innerText()).toBe(authored);
});
