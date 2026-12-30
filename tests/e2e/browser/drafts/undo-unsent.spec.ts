/** Real-browser smokes for ⌘Z over what the page is still sending: frame-immediate DOM
 *  withdrawal, browser offline/reload wiring, margin card revision holds, Resume writing
 *  control visibility, and native textarea undo. Pure state-machine, chaining, refusal,
 *  and multi-tab protocol cases live in `tests/runtime/outbox-undo.test.mjs`. */
import type { Page, Route } from "playwright/test";
import {
  appendComment,
  openPanelThread,
  pressKeys,
  reviseSource,
  selectWords,
  textField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import {
  draftControl,
  expectPanelSays,
  holdMatching,
  openPage,
  pressDraftControl,
  rendered,
  roundTrip,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";
import {
  marginCard,
  openMarginCard,
  PANEL_REPLY,
  panelThread,
} from "../threads/support.ts";
import {
  BOX,
  draftTexts,
  fieldPress,
  lostError,
  restarting,
  tellOfEdits,
} from "./helpers.ts";

test.use({ watchShifts: false });

const EVERY_ENGINE = { tag: ["@firefox", "@webkit"] };
const PAGE = leafPage(
  "Policy",
  "<h1>Policy</h1><p id='keep'>Logs are kept for seven years.</p>" +
    '<lf-group id="ship"><h2>Ship it now?</h2><lf-options id="pick">' +
    '<lf-option id="pick-a">Ship it</lf-option><lf-option id="pick-b">Hold it</lf-option>' +
    "</lf-options></lf-group>",
);
const ASKED = "Is seven years right?";
const undo = (page: Page) => page.keyboard.press("ControlOrMeta+z");

async function openThreadOn(page: Page, serve: ServeFixture) {
  const served = await serve(PAGE);
  const root = await appendComment(served, ASKED, { anchor: { element: "keep" } });
  await openPage(page, served.baseUrl);
  const thread = await openPanelThread(page, root);
  await pressKeys(page, "Escape");
  return { served, root, thread, reply: page.locator(PANEL_REPLY) };
}
async function sendReply(page: Page, words: string) {
  await writeField(page.locator(PANEL_REPLY), words);
  await pressKeys(page, "Enter");
}
async function sendComment(page: Page, words: string) {
  await selectWords(page, "#keep");
  await pressKeys(page, "c");
  await expect(page.locator(BOX)).toBeFocused();
  await page.keyboard.type(words);
  await pressKeys(page, "Enter");
}
const holdSends = (page: Page) => holdMatching(page, () => true);
async function taken(served: ServedPage) {
  const events = await served.readEvents();
  return events
    .filter(({ kind }) => kind === "undo")
    .map(({ undoes }) => events.find(({ id }) => id === undoes)?.kind);
}
async function answered(page: Page, served: ServedPage, undos: readonly string[]) {
  await expect.poll(() => taken(served)).toEqual(undos);
  await roundTrip(page);
  await told(page);
  await rendered(page);
}
const refuseWith = (route: Route) =>
  route.fulfill({
    status: 200,
    json: {
      ok: false,
      attempt: (route.request().postDataJSON() as { attempt: string }).attempt,
      error: "refused before append",
      final: true,
    },
  });

test("an undo offers Resume writing only for words the user can't see", async ({
  page,
  serve,
}) => {
  const { reply } = await openThreadOn(page, serve);
  const word = fieldPress(page).locator(".lf-compose-press-word", {
    hasText: "Resume writing",
  });
  await sendReply(page, "Make it five.");
  await roundTrip(page);
  await undo(page);
  await expect(reply).toHaveJSProperty("value", "Make it five.");
  await rendered(page);
  await expect(word).toHaveCount(0);

  await pressKeys(page, "Escape", "Escape", "Escape");
  await sendComment(page, "Seven is a lot.");
  await roundTrip(page);
  await pressKeys(page, "Escape", "Escape");
  await undo(page);
  await expect(word).toHaveCount(1);

  await page.locator("#pick-a").click();
  await roundTrip(page);
  await undo(page);
  await expectPanelSays(page, "Undone");
  await expect(word).toHaveCount(0);
});

test(
  "undo takes a reply back before the log answers, and nothing brings it back",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const { served, thread, reply } = await openThreadOn(page, serve);
    const held = await holdSends(page);
    await sendReply(page, "Make it five.");
    await expect(thread.locator(".lf-msg")).toHaveCount(2);
    // How many messages stand as the press's own frame begins.
    const drawn = await thread.evaluateHandle((view) => ({
      count: new Promise<number>((resolve) => {
        addEventListener(
          "keydown",
          (event) => {
            if (event.key === "z")
              requestAnimationFrame(() =>
                resolve(view.querySelectorAll(".lf-msg").length),
              );
          },
          { capture: true },
        );
      }),
    }));
    await undo(page);
    expect(await drawn.evaluate(({ count }) => count)).toBe(1);
    await expect(reply).toHaveJSProperty("value", "Make it five.");
    await held.release();
    await answered(page, served, ["reply"]);
    await expect(thread.locator(".lf-msg")).toHaveCount(1);
    await expect(reply).toHaveJSProperty("value", "Make it five.");
    expect(await draftTexts(page)).toEqual(["Make it five."]);
  },
);

test(
  "a reply taken back offline stays taken back once the connection returns",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const { served, thread, reply } = await openThreadOn(page, serve);
    await page.context().setOffline(true);
    await sendReply(page, "Make it five.");
    await undo(page);
    await expect(thread.locator(".lf-msg")).toHaveCount(1);
    await expect(reply).toHaveJSProperty("value", "Make it five.");
    await page.context().setOffline(false);
    await answered(page, served, ["reply"]);
    await expect(thread.locator(".lf-msg")).toHaveCount(1);
    await expect(reply).toHaveJSProperty("value", "Make it five.");
    takeBrowserErrors(page);
  },
);

test(
  "a reload keeps the words of a reply being taken back (logged)",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const { root } = await openThreadOn(page, serve);
    const held = await holdSends(page);
    await sendReply(page, "Make it five.");
    await undo(page);
    await (await held.next()).continue();
    await held.next();
    await restarting(page, () => page.reload());
    await expect(lostError(page)).toContainText("Undo failed: Replied “Make it five.”");
    await openPanelThread(page, root);
    await expect(page.locator(PANEL_REPLY)).toHaveJSProperty("value", "Make it five.");
    await expect(panelThread(page, root).locator(".lf-msg")).toHaveCount(2);
  },
);

// How a reply comes back unsent while the user is out of its box, in its card or past it.
for (const left of ["taken back", "refused"] as const)
  test(`a new version shows once the card of a reply ${left} has closed, and its words are kept`, async ({
    page,
    serve,
  }) => {
    const served = await serve(PAGE);
    const root = await appendComment(served, ASKED, { anchor: { element: "keep" } });
    await openPage(page, served.baseUrl);
    const card = await openMarginCard(page, root, "keep");
    const reply = textField(card, { name: "Reply", exact: true });
    const held = await holdSends(page);
    await writeField(reply, "Make it five.");
    await pressKeys(page, "Enter");
    await expect(card.locator(".lf-msg")).toHaveCount(2);
    if (left === "taken back") {
      await undo(page);
      await expect(reply).toHaveJSProperty("value", "Make it five.");
    }
    await pressKeys(page, "Escape");
    await expect(card).toBeHidden();
    if (left === "refused") await refuseWith(await held.next());
    await held.release();
    const revision = await reviseSource(served, PAGE.replace("Hold it", "Wait"));
    await waitForRevision(page, revision);
    await expect(page.locator("#pick-b")).toContainText("Wait");
    await openMarginCard(page, root, "keep");
    await expect(
      textField(marginCard(page, root), { name: "Reply", exact: true }),
    ).toHaveJSProperty("value", "Make it five.");
    expect(await draftTexts(page)).toEqual(["Make it five."]);
  });

const letter = (second: string, mark = "") =>
  leafPage(
    "Letter",
    "<h1>Letter</h1><textarea id='note' aria-label='Note'></textarea>" +
      `<lf-draft id="first"><pre>Rent rises.</pre></lf-draft>` +
      `<lf-draft id="second"${mark}><pre>${second}</pre></lf-draft>`,
  );

test(
  "undo says why it leaves an edit the agent has rewritten, and takes nothing older",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const served = await serve(letter("Call us."));
    await openPage(page, served.baseUrl);
    const shown = (id: string) => page.locator(`#${id} .lf-draft-body`);
    const save = async (id: string, words: string) => {
      await draftControl(page, "edit", id).click();
      await writeField(page.locator(`#${id} leaf-text`), words);
      await sending(page, "the save", () => pressDraftControl(page, "save", id));
      await expect(shown(id)).toHaveText(words);
    };
    await save("first", "Rent rises by five.");
    await save("second", "Call us on Monday.");
    await tellOfEdits(served);
    await waitForRevision(
      page,
      await reviseSource(served, letter("Write to us.", " invalidated")),
    );
    await expect(shown("second")).toHaveText("Write to us.");

    const said = page.locator(".lf-live");
    const why = "Undo failed: it’s too late to undo this";
    // In a field with typing to undo, the press is the browser's.
    const note = page.locator("#note");
    await note.click();
    await page.keyboard.type("Hm");
    await undo(page);
    await expect(note).toHaveValue("");
    await rendered(page);
    await expect(said).not.toContainText(why);

    await page.locator("h1").click();
    await undo(page);
    await expect(said).toContainText(why);
    await roundTrip(page);
    expect(await taken(served)).toEqual([]);
    await expect(shown("first")).toHaveText("Rent rises by five.");
    await expect(shown("second")).toHaveText("Write to us.");
  },
);
