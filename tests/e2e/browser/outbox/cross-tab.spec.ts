/** What one tab keeps and shows as another tab, or a server that refuses its key, changes
 *  what the log says of its gestures. */
import {
  PANEL_THREAD,
  pageComment,
  setVisibility,
  undo,
  undoOffered,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { BOARD_PAGE, UNDO_PAGE } from "../../harness/pages.ts";
import {
  draftControl,
  openPage,
  panelMenu,
  pressDraftControl,
  readTraffic,
  roundTrip,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { REPLAYED_PAGE } from "../aim/helpers.ts";
import { cutOff, heardDraftSettled } from "../drafts/helpers.ts";
import { INLINE_PAGE } from "../navigation/helpers.ts";
import { actions, cardsIn, moveCard } from "./helpers.ts";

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

  const lost = "Lost access — open the agent's link in a new tab";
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

test("undoing a move another tab has moved past leaves the later move in every tab", async ({
  browser,
  serve,
}) => {
  const served = await serve(BOARD_PAGE);
  const open = async () => openPage(await browser.newPage(), served.url);
  const [stale, mover] = [await open(), await open()];
  await moveCard(stale, "card-baffle", "ArrowRight");
  await roundTrip(stale);
  await expect(mover.locator("#col-done #card-baffle")).toHaveCount(1);

  // The first tab hears no more, so its undo names the move it knows about.
  const cut = await cutOff(stale);
  // Above its neighbour: neither where the first move put it nor where the author did,
  // so restoring either one shows.
  await mover.locator("#card-baffle .lf-grip").focus();
  for (const key of ["Enter", "ArrowLeft", "ArrowUp", "Enter"])
    await mover.keyboard.press(key);
  await roundTrip(mover);
  const inForce = ["card-baffle", "card-heater"];
  expect(await cardsIn(mover, "col-todo")).toEqual(inForce);
  // This tab reads the later move from the log rather than making it.
  const heard = await open();
  expect(await cardsIn(heard, "col-todo")).toEqual(inForce);

  await undoOffered(stale);
  const taken = stale.waitForResponse("**/api/event");
  await stale.keyboard.press("ControlOrMeta+z");
  expect((await taken).ok()).toBe(true);
  cut.restore();
  for (const tab of [heard, mover, stale]) {
    await told(tab);
    await expect.poll(() => cardsIn(tab, "col-todo")).toEqual(inForce);
  }
  expect((await served.readEvents()).at(-1)!.kind).toBe("undo");
  expect(await cardsIn(await open(), "col-todo")).toEqual(inForce);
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

test("a tab on a later version hears an undo made on the version before", async ({
  browser,
  serve,
}) => {
  const served = await serve(REPLAYED_PAGE);
  const pinned = await openPage(await browser.newPage(), `${served.url}&pin`);
  const movedOn = await openPage(await browser.newPage(), served.baseUrl);
  const picked = movedOn.locator("lf-option[selected]");

  await pinned.locator("#opt-shim").click();
  await roundTrip(pinned);
  await expect(picked).toHaveAttribute("id", "opt-shim");
  await served.publish(2, REPLAYED_PAGE, "unchanged");
  await waitForRevision(movedOn, 2);
  await expect(movedOn).not.toHaveURL(/\/versions\//);
  await expect(pinned).toHaveURL(/v1/);
  await expect(picked).toHaveAttribute("id", "opt-shim");

  await undo(pinned);
  await told(movedOn);
  await expect(picked).toHaveCount(0);
});
