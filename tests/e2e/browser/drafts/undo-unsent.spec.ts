/** ⌘Z over what the page is still sending: each press takes back the user's newest gesture
 *  that still stands and draws it in the press, whatever the server has answered, and no
 *  order of answers, refusals, reloads or other tabs loses the user's words or brings
 *  back what they took back. */
import type { Page, Route } from "playwright/test";
import {
  openPanelThread,
  openThreads,
  pageComment,
  panelField,
  reviseSource,
  selectWords,
  textField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import {
  draftControl,
  holdMatching,
  openPage,
  panelView,
  pressDraftControl,
  rendered,
  roundTrip,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  httpErrorConsole,
  takeBrowserErrors,
} from "../../harness/watches.ts";
import {
  appendAgentReply,
  appendComment,
  marginCard,
  openMarginCard,
  PANEL_REPLY,
  panelThread,
} from "../threads/support.ts";
import {
  BOX,
  draftTexts,
  expectPanelSays,
  fieldPress,
  press,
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
const CONTROLS = ".lf-fp-thread-controls";
// The messages the user isn't taking back.
const STANDING = ".lf-msg:not([data-lf-withdrawing])";
const undo = (page: Page) => page.keyboard.press("ControlOrMeta+z");

// The page with one thread open in the panel, whose comment is the user's.
async function openThreadOn(page: Page, serve: ServeFixture) {
  const served = await serve(PAGE);
  const root = appendComment(served, ASKED, { anchor: { element: "keep" } });
  await openPage(page, served.baseUrl);
  const thread = await openPanelThread(page, root);
  await press(page, "Escape");
  return { served, root, thread, reply: page.locator(PANEL_REPLY) };
}
async function sendReply(page: Page, words: string) {
  await writeField(page.locator(PANEL_REPLY), words);
  await press(page, "Enter");
}
async function sendComment(page: Page, words: string) {
  await selectWords(page, "#keep");
  await press(page, "c");
  await expect(page.locator(BOX)).toBeFocused();
  await page.keyboard.type(words);
  await press(page, "Enter");
}
async function sendEdit(page: Page, words: string) {
  const message = page.locator(".lf-msg").first();
  await message.getByRole("button", { name: "Edit message", exact: true }).click();
  await writeField(message.locator(".lf-msg-editor leaf-text"), words);
  await press(page, "Enter");
}
// Every event the page sends, held until `release`.
const holdSends = (page: Page) => holdMatching(page, () => true);
// What each of the user's undos took back, by its kind.
async function taken(served: ServedPage) {
  const events = await served.readEvents();
  return events
    .filter(({ kind }) => kind === "undo")
    .map(({ undoes }) => events.find(({ id }) => id === undoes)?.kind);
}
// The page once the log has answered everything it sent.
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

  await press(page, "Escape", "Escape", "Escape");
  await sendComment(page, "Seven is a lot.");
  await roundTrip(page);
  await press(page, "Escape", "Escape");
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
  "undo takes a reply back as its comment's answer arrives, and keeps its words",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const served = await serve(PAGE);
    await openPage(page, served.baseUrl);
    await writeField(await pageComment(page), ASKED);
    const held = await holdSends(page);
    await press(page, "Enter");
    const comment = await held.next();
    const reply = page.locator(PANEL_REPLY);
    await writeField(reply, "Make it five.");
    // The page takes in the comment's answer in a later frame, which stands off here
    // until the press has come.
    const frames = await page.evaluateHandle(() => {
      const asked: FrameRequestCallback[] = [];
      const real = window.requestAnimationFrame;
      window.requestAnimationFrame = (callback) => asked.push(callback);
      return () => {
        window.requestAnimationFrame = real;
        for (const callback of asked) real(callback);
      };
    });
    await press(page, "Enter");
    await comment.continue();
    const sent = await held.next();
    await undo(page);
    await frames.evaluate((go) => go());
    await expect(reply).toHaveJSProperty("value", "Make it five.");
    await sent.continue();
    await held.release();
    await answered(page, served, ["reply"]);
    await expect(reply).toHaveJSProperty("value", "Make it five.");
    expect(await draftTexts(page)).toEqual(["Make it five."]);
  },
);

test(
  "undo takes a comment back before the log answers, with its thread",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const served = await serve(PAGE);
    await openPage(page, served.baseUrl);
    const held = await holdSends(page);
    const threads = page.locator(`${panelView("threads")} .lf-fp-thread`);
    await sendComment(page, "Why seven?");
    await openThreads(page);
    await expect(threads).toContainText("Why seven?");
    await undo(page);
    await expect(threads).toHaveCount(0);
    await held.release();
    await answered(page, served, ["comment"]);
    await expect(threads).toHaveCount(0);
    expect(await draftTexts(page)).toEqual(["Why seven?"]);
    await press(page, "g", "i");
    await expect(page.locator(BOX)).toBeFocused();
    await expect(page.locator(BOX)).toHaveJSProperty("value", "Why seven?");
  },
);

test(
  "undo takes an edit back before the log answers",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const { served, thread } = await openThreadOn(page, serve);
    const held = await holdSends(page);
    await sendEdit(page, "Is five years right?");
    await expect(thread).toContainText("Is five years right?");
    await undo(page);
    await expect(thread.locator(".lf-msg").first()).toContainText(ASKED);
    await held.release();
    await answered(page, served, ["edit"]);
    await expect(thread.locator(".lf-msg").first()).toContainText(ASKED);
    await expect(thread).not.toContainText("edited");
    expect(await draftTexts(page)).toEqual(["Is five years right?"]);
  },
);

for (const gesture of ["resolve", "reopen"] as const)
  test(
    `undo takes a ${gesture} back before the log answers, and leaves the user in the thread`,
    EVERY_ENGINE,
    async ({ page, serve }) => {
      const { served, root } = await openThreadOn(page, serve);
      const controls = page.locator(CONTROLS);
      if (gesture === "reopen") {
        await sending(page, "the resolution", () =>
          controls.locator(".lf-resolve").click(),
        );
        await openPanelThread(page, root);
        await press(page, "Escape");
      }
      const held = await holdSends(page);
      await controls
        .locator(gesture === "reopen" ? ".lf-reopen" : ".lf-resolve")
        .click();
      // Reopening puts the user in the reply box, which keeps ⌘Z for its typing.
      if (gesture === "reopen") await press(page, "Escape");
      await undo(page);
      const back = controls.locator(
        gesture === "reopen" ? ".lf-reopen" : ".lf-resolve",
      );
      await expect(panelThread(page, root)).toBeVisible();
      await expect(back).toBeVisible();
      await held.release();
      await answered(page, served, [gesture]);
      await expect(panelThread(page, root)).toBeVisible();
      await expect(back).toBeVisible();
    },
  );

test(
  "two quick undos take a resolve still being sent, then the reply before it",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const { served, root, thread, reply } = await openThreadOn(page, serve);
    await sending(page, "the reply", () => sendReply(page, "Make it five."));
    const held = await holdSends(page);
    await page.locator(`${CONTROLS} .lf-resolve`).click();
    await undo(page);
    await undo(page);
    await expect(panelThread(page, root)).toBeVisible();
    await held.release();
    await answered(page, served, ["resolve", "reply"]);
    await expect(page.locator(`${CONTROLS} .lf-resolve`)).toBeVisible();
    await expect(thread.locator(".lf-msg")).toHaveCount(1);
    await expect(reply).toHaveJSProperty("value", "Make it five.");
  },
);

test(
  "two quick undos take two replies the log holds, past a message read between them",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const { served, root, thread, reply } = await openThreadOn(page, serve);
    await sending(page, "the first reply", () => sendReply(page, "Make it five."));
    appendAgentReply(served, root, "Noted.");
    served.nudge();
    await expect
      .poll(async () => (await served.readEvents()).at(-1)?.kind, {
        message: "the page never marked the agent's message read",
      })
      .toBe("read");
    await sending(page, "the second reply", () => sendReply(page, "Or six."));
    const held = await holdSends(page);
    await undo(page);
    await undo(page);
    await expect(thread.locator(STANDING)).toHaveCount(2);
    await expect(reply).toHaveJSProperty("value", "Make it five.\n\nOr six.");
    await held.release();
    await answered(page, served, ["reply", "reply"]);
    await expect(thread.locator(".lf-msg")).toHaveCount(2);
    await expect(thread.locator(".lf-msg").last()).toContainText("Noted.");
    await expect(reply).toHaveJSProperty("value", "Make it five.\n\nOr six.");
  },
);

// How many of the page's sends the log answers before each of the four presses.
for (const answers of [
  [0, 0, 0, 0],
  [2, 0, 1, 2],
])
  test(
    `four undos take back four gestures of different kinds, with ${answers.join(", ")} answered before each`,
    EVERY_ENGINE,
    async ({ page, serve }) => {
      const { served, root, thread, reply } = await openThreadOn(page, serve);
      const held = await holdSends(page);
      await page.locator("#pick-a").click();
      await openPanelThread(page, root);
      await sendReply(page, "Make it five.");
      await sendEdit(page, "Is six years right?");
      await page.locator(`${CONTROLS} .lf-resolve`).click();
      // What the page draws once each press returns.
      const drawn = [
        () => expect(panelThread(page, root)).toBeVisible(),
        () => expect(thread.locator(".lf-msg").first()).toContainText(ASKED),
        async () => {
          await expect(thread.locator(STANDING)).toHaveCount(1);
          await expect(reply).toHaveJSProperty("value", "Make it five.");
        },
        () => expect(page.locator("#pick-a")).not.toHaveAttribute("selected"),
      ];
      for (const [press, count] of answers.entries()) {
        for (let i = 0; i < count; i += 1) {
          const answer = page.waitForResponse("**/api/event");
          await (await held.next()).continue();
          await answer;
        }
        await undo(page);
        for (const shows of drawn.slice(0, press + 1)) await shows();
      }
      await held.release();
      await answered(page, served, ["resolve", "edit", "reply", "action"]);
      for (const shows of drawn) await shows();
      await expect(thread.locator(".lf-msg")).toHaveCount(1);
      expect((await draftTexts(page)).sort()).toEqual([
        "Is six years right?",
        "Make it five.",
      ]);
    },
  );

test(
  "words sent again before their undo is answered never stand beside the reply taken back",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const { served, thread, reply } = await openThreadOn(page, serve);
    const held = await holdSends(page);
    await sendReply(page, "Typo reply.");
    await undo(page);
    await expect(reply).toHaveJSProperty("value", "Typo reply.");
    await sendReply(page, "Fixed reply.");
    const returned = await thread.evaluateHandle((view) => {
      const seen = { typo: false };
      const look = () => {
        seen.typo ||= [...view.querySelectorAll(".lf-msg")].some((message) =>
          message.textContent.includes("Typo reply."),
        );
      };
      look();
      new MutationObserver(look).observe(view, {
        subtree: true,
        childList: true,
        characterData: true,
      });
      return seen;
    });
    await expect(thread.locator(".lf-msg").last()).toContainText("Fixed reply.");
    for (const _send of ["the reply", "its undo", "the reply sent again"]) {
      const answer = page.waitForResponse("**/api/event");
      await (await held.next()).continue();
      await answer;
      await told(page);
      await rendered(page);
    }
    await held.release();
    await answered(page, served, ["reply"]);
    await expect(thread.locator(".lf-msg")).toHaveCount(2);
    expect(await returned.evaluate(({ typo }) => typo)).toBe(false);
    expect(await draftTexts(page)).toEqual([]);
  },
);

test(
  "a reload before the server's answer keeps the words of a logged reply taken back",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const { root, served, thread, reply } = await openThreadOn(page, serve);
    await sending(page, "the reply", () => sendReply(page, "Make it five."));
    const held = await holdSends(page);
    await undo(page);
    await expect(thread.locator(STANDING)).toHaveCount(1);
    await expect(reply).toHaveJSProperty("value", "Make it five.");
    await expect(page.locator(".lf-live")).toContainText("Undone: replied");
    // The server takes the undo, and the page goes before it hears.
    await (await held.next()).fetch();
    expect(await taken(served)).toEqual(["reply"]);
    await restarting(page, () => page.reload());
    await openPanelThread(page, root);
    await expect(panelThread(page, root).locator(".lf-msg")).toHaveCount(1);
    await expect(reply).toHaveJSProperty("value", "Make it five.");
  },
);

test(
  "an answer in the user's words comes back to its field in the press, once",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const served = await serve(PAGE);
    await openPage(page, served.baseUrl);
    const form = page.locator("#pick .lf-options-write");
    const field = textField(form, { name: "Something else", exact: true });
    await writeField(field, "Ship half");
    await sending(page, "the answer", () => press(page, "Enter"));
    const own = page.locator("#pick lf-option[data-lf-gen]");
    await expect(own).toHaveCount(1);
    const held = await holdSends(page);
    await undo(page);
    await expect(own).toHaveCount(0);
    await expect(field).toHaveJSProperty("value", "Ship half");
    await field.focus();
    await press(page, "ControlOrMeta+End");
    await page.keyboard.type(" on Friday");
    await held.release();
    await answered(page, served, ["action"]);
    await expect(field).toHaveJSProperty("value", "Ship half on Friday");
    expect(await draftTexts(page)).toEqual(["Ship half on Friday"]);
  },
);

test(
  "three undos take a pick, the reply under it and the edit under that, all but the pick logged",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const { served, thread, reply } = await openThreadOn(page, serve);
    await sending(page, "the edit", () => sendEdit(page, "Is six years right?"));
    await sending(page, "the reply", () => sendReply(page, "Make it five."));
    const held = await holdSends(page);
    await page.locator("#pick-a").click();
    await undo(page);
    await undo(page);
    await undo(page);
    await expect(page.locator("#pick-a")).not.toHaveAttribute("selected");
    await expect(thread.locator(STANDING)).toHaveCount(1);
    await expect(thread.locator(STANDING)).toContainText(ASKED);
    await expect(thread.locator(".lf-edited")).toHaveCount(0);
    await expect(reply).toHaveJSProperty("value", "Make it five.");
    await held.release();
    await answered(page, served, ["action", "reply", "edit"]);
    await expect(thread.locator(".lf-msg")).toHaveCount(1);
  },
);

test(
  "a rewrite taken back while it is sent is kept as an unsaved edit in the press",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const { thread } = await openThreadOn(page, serve);
    const held = await holdSends(page);
    await sendEdit(page, "Is five years right?");
    await undo(page);
    await expect(thread.locator(".lf-msg-kept")).toHaveText("unsaved edit");
    await held.release();
  },
);

test(
  "a reply the agent answered is marked in the press that takes it back, then Deleted",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const { served, thread, reply } = await openThreadOn(page, serve);
    await sending(page, "the reply", () => sendReply(page, "Make it five."));
    const { id } = (await served.readEvents()).findLast(
      ({ kind }) => kind === "reply",
    )!;
    appendAgentReply(served, String(id), "Five it is.");
    await expect(thread.locator(".lf-msg")).toHaveCount(3);
    const held = await holdSends(page);
    await undo(page);
    const back = thread.locator(".lf-msg").nth(1);
    await expect(back).toHaveAttribute("data-lf-withdrawing", "");
    await expect(reply).toHaveJSProperty("value", "Make it five.");
    await held.release();
    await answered(page, served, ["reply"]);
    await expect(back.locator(".lf-msg-deleted")).toHaveText("Deleted");
    await expect(thread.locator(".lf-msg")).toHaveCount(3);
  },
);

test(
  "a thread another tab resolves stays resolved while a reply in it is taken back",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const { served, root, reply } = await openThreadOn(page, serve);
    const held = await holdSends(page);
    await sendReply(page, "Make it five.");
    await undo(page);
    await expect(reply).toHaveJSProperty("value", "Make it five.");
    await (await held.next()).continue();
    await held.next();
    await served.postEvent({ kind: "resolve", thread: root });
    await told(page);
    await expect(page.locator(`${CONTROLS} .lf-reopen`)).toBeVisible();
  },
);

for (const heard of [false, true])
  test(
    `two tabs taking the same reply back give its words back once${heard ? ", the second after it hears the first" : ""}`,
    EVERY_ENGINE,
    async ({ page, serve }) => {
      const { served, root, reply } = await openThreadOn(page, serve);
      await sending(page, "the reply", () => sendReply(page, "Make it five."));
      const other = await page.context().newPage();
      await openPage(other, served.baseUrl);
      await openPanelThread(other, root);
      await press(other, "Escape");
      const there = other.locator(PANEL_REPLY);
      const held = [await holdSends(page), await holdSends(other)];
      await undo(page);
      if (heard) await expect(there).toHaveJSProperty("value", "Make it five.");
      await undo(other);
      await expect(there).toHaveJSProperty("value", "Make it five.");
      for (const each of held) await each.release();
      await answered(page, served, ["reply"]);
      await roundTrip(other);
      await expect(reply).toHaveJSProperty("value", "Make it five.");
      await expect(there).toHaveJSProperty("value", "Make it five.");
      expect(await draftTexts(page)).toEqual(["Make it five."]);
      expect(await draftTexts(other)).toEqual(["Make it five."]);
      for (const tab of [page, other]) takeBrowserErrors(tab);
    },
  );

test(
  "words typed around an undo still being sent stay beside the ones it gives back",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const { served, reply } = await openThreadOn(page, serve);
    const held = await holdSends(page);
    await sendReply(page, "Make it five.");
    await writeField(reply, "Or six.");
    await press(page, "Escape");
    await undo(page);
    await expect(reply).toHaveJSProperty("value", "Make it five.\n\nOr six.");
    await reply.focus();
    await press(page, "ControlOrMeta+End");
    await page.keyboard.type(" Or ten.");
    const all = "Make it five.\n\nOr six. Or ten.";
    await expect(reply).toHaveJSProperty("value", all);
    await held.release();
    await answered(page, served, ["reply"]);
    await expect(reply).toHaveJSProperty("value", all);
    expect(await draftTexts(page)).toEqual([all]);
  },
);

test(
  "the log refusing a reply already taken back leaves its words in the box once",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const { served, thread, reply } = await openThreadOn(page, serve);
    await sending(page, "the first reply", () => sendReply(page, "Make it five."));
    const held = await holdSends(page);
    await sendReply(page, "Or six.");
    await undo(page);
    await refuseWith(await held.next());
    await held.release();
    await roundTrip(page);
    await rendered(page);
    await expect(reply).toHaveJSProperty("value", "Or six.");
    expect(await draftTexts(page)).toEqual(["Or six."]);
    await expect(thread.locator(".lf-msg")).toHaveCount(2);
    expect(await taken(served)).toEqual([]);
  },
);

for (const [says, before, typed, left] of [
  ["", "", "", ""],
  [" and the words typed since", "", " Or six.", "Make it five. Or six."],
  [" and the words the box held before", "Or six.", "", "Or six."],
] as const)
  test(
    `the log refusing an undo leaves the reply standing${says}`,
    EVERY_ENGINE,
    async ({ page, serve }) => {
      const { served, thread, reply } = await openThreadOn(page, serve);
      const held = await holdSends(page);
      await sendReply(page, "Make it five.");
      if (before) {
        await writeField(reply, before);
        await press(page, "Escape");
      }
      await undo(page);
      const back = before ? `Make it five.\n\n${before}` : "Make it five.";
      await expect(reply).toHaveJSProperty("value", back);
      if (typed) {
        await reply.focus();
        await press(page, "ControlOrMeta+End");
        await page.keyboard.type(typed);
      }
      await (await held.next()).continue();
      await refuseWith(await held.next());
      await held.release();
      await roundTrip(page);
      await expect(thread.locator(".lf-msg")).toHaveCount(2);
      await expect(reply).toHaveJSProperty("value", left);
      expect(await taken(served)).toEqual([]);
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
  "a comment edited on another device stands over an undo made offline",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const served = await serve(PAGE);
    await openPage(page, served.baseUrl);
    await sending(page, "the comment", () => sendComment(page, "Make it five."));
    const { id } = (await served.readEvents()).find(({ kind }) => kind === "comment")!;
    const held = await holdSends(page);
    await undo(page);
    await expect.poll(() => draftTexts(page)).toEqual(["Make it five."]);
    await served.postEvent({
      kind: "edit",
      message: id,
      base: id,
      text: "Make it six.",
    });
    await held.release();
    await roundTrip(page);
    await told(page);
    expect(await taken(served)).toEqual([]);
    expect(await draftTexts(page)).toEqual([]);
    const thread = await openPanelThread(page, String(id));
    await expect(thread.locator(".lf-msg-text")).toHaveText("Make it six.");
    await consumeBrowserErrors(page, httpErrorConsole(400));
  },
);

for (const logged of [false, true])
  test(
    `a reload keeps the words of a reply being taken back (${logged ? "logged" : "unsent"})`,
    EVERY_ENGINE,
    async ({ page, serve }) => {
      const { root } = await openThreadOn(page, serve);
      const held = await holdSends(page);
      await sendReply(page, "Make it five.");
      await undo(page);
      if (logged) {
        await (await held.next()).continue();
        await held.next();
      }
      await restarting(page, () => page.reload());
      const said = page.locator(
        '.lf-fp-peek[data-lf-shown][data-lf-kind="error"], .lf-fp-field:has(leaf-text[data-lf-says="error"])',
      );
      if (logged)
        await expect(said).toContainText("Not undone: Replied “Make it five.”");
      else await expect(said).toHaveCount(0);
      await openPanelThread(page, root);
      await expect(page.locator(PANEL_REPLY)).toHaveJSProperty(
        "value",
        "Make it five.",
      );
      await expect(panelThread(page, root).locator(".lf-msg")).toHaveCount(
        logged ? 2 : 1,
      );
    },
  );

const VAN =
  '<lf-playground id="van" label="Which van?"><form><label>' +
  '<input type="checkbox" name="lift"> Tail lift</label>' +
  "<button>Book it</button></form></lf-playground>";
for (const [act, control, lands, named] of [
  ["pick", "#pick-b", "the act", "Not undone: Chose “Hold it”"],
  ["pick", "#pick-b", "the act and its undo", null],
  ["pick", "#pick-b", "neither", null],
  ["setting", "#van input", "the act", "Not undone: Changed “Which van?”"],
] as const)
  test(
    `a reload over a ${act} being taken back, where the log has ${lands}, says ${named ? "it stands" : "nothing"}`,
    EVERY_ENGINE,
    async ({ page, serve }) => {
      const served = await serve(PAGE.replace("</lf-group>", `</lf-group>${VAN}`));
      const undoLands = async () => {
        const { id } = (await served.readEvents()).findLast(
          ({ kind }) => kind === "action",
        )!;
        await served.postEvent({ kind: "undo", undoes: id, answered: false });
      };
      await openPage(page, served.baseUrl);
      const held = await holdSends(page);
      await page.locator(control).click();
      const sent = await held.next();
      await undo(page);
      await rendered(page);
      // The page never hears the answer.
      if (lands !== "neither") await sent.fetch();
      if (lands === "the act and its undo") await undoLands();
      await restarting(page, () => page.reload());
      await roundTrip(page);
      const said = page.locator(
        '.lf-fp-peek[data-lf-shown][data-lf-kind="error"], .lf-fp-field:has(leaf-text[data-lf-says="error"])',
      );
      if (named) {
        await expect(said).toContainText(named);
        expect(await taken(served)).toEqual([]);
        await undoLands();
      }
      await expect(said).toHaveCount(0);
      await held.release();
    },
  );

test(
  "another tab taking the same reply back leaves the one before it",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const { served, thread, reply } = await openThreadOn(page, serve);
    await sending(page, "the first reply", () => sendReply(page, "Make it five."));
    const held = await holdSends(page);
    await sendReply(page, "Or six.");
    const sent = await held.next();
    const answer = await sent.fetch();
    await undo(page);
    await expect(thread.locator(".lf-msg")).toHaveCount(2);
    const { id } = (await served.readEvents()).findLast(
      ({ kind }) => kind === "reply",
    )!;
    await served.postEvent({ kind: "undo", undoes: id });
    await expect.poll(() => taken(served)).toEqual(["reply"]);
    await sent.fulfill({ response: answer });
    await held.release();
    await roundTrip(page);
    await rendered(page);
    await expect(thread.locator(".lf-msg")).toHaveCount(2);
    await expect(reply).toHaveJSProperty("value", "Or six.");
    await consumeBrowserErrors(page, httpErrorConsole(400));
    const events = await served.readEvents();
    expect(
      events
        .filter(({ kind }) => kind === "undo")
        .map(({ undoes }) => events.find(({ id }) => id === undoes)?.["text"]),
    ).toEqual(["Or six."]);
  },
);

test(
  "two undos take back a reply and the comment above it, both still being sent",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const served = await serve(PAGE);
    await openPage(page, served.baseUrl);
    const held = await holdSends(page);
    await writeField(await pageComment(page), "Why seven?");
    await press(page, "Enter");
    await sendReply(page, "Make it five.");
    await undo(page);
    await expect(page.locator(PANEL_REPLY)).toHaveJSProperty("value", "Make it five.");
    await undo(page);
    const both = "Why seven?\n\nMake it five.";
    await expect(panelField(page)).toHaveAttribute("name", "comment");
    await expect(panelField(page)).toHaveJSProperty("value", both);
    await held.release();
    await answered(page, served, ["reply", "comment"]);
    await expect(panelField(page)).toHaveJSProperty("value", both);
    expect(await draftTexts(page)).toEqual([both]);
  },
);

// What stands on the comment, and the drafts its undo leaves.
for (const [stands, drafts] of [
  ["nothing", [`${ASKED}\n\nMake it five.`]],
  ["the agent's progress", [`${ASKED}\n\nMake it five.`]],
  ["the agent's answer", [ASKED, "Make it five."]],
] as const)
  test(`a comment taken back brings the words begun under it, unless its thread stays (${stands})`, async ({
    page,
    serve,
  }) => {
    const { served, root, thread, reply } = await openThreadOn(page, serve);
    if (stands !== "nothing") {
      appendAgentReply(served, root, "Reading the policy.", {
        ephemeral: stands === "the agent's progress",
      });
      await expect(thread).toContainText("Reading the policy");
    }
    await writeField(reply, "Make it five.");
    await press(page, "Escape");
    const held = await holdSends(page);
    await undo(page);
    const kept = async () => (await draftTexts(page)).sort();
    await expect.poll(kept).toEqual(drafts);
    await held.release();
    await answered(page, served, ["comment"]);
    await expect(thread).toHaveCount(stands === "the agent's answer" ? 1 : 0);
    expect(await kept()).toEqual(drafts);
  });

test(
  "a new version arriving while an undo is on its way brings nothing back",
  EVERY_ENGINE,
  async ({ page, serve }) => {
    const { served, thread, reply } = await openThreadOn(page, serve);
    const held = await holdSends(page);
    await sendReply(page, "Make it five.");
    await undo(page);
    const revision = await reviseSource(served, PAGE.replace("Hold it", "Wait"));
    await told(page);
    await expect(thread.locator(".lf-msg")).toHaveCount(1);
    await expect(reply).toHaveJSProperty("value", "Make it five.");
    await held.release();
    await answered(page, served, ["reply"]);
    await waitForRevision(page, revision);
    await expect(page.locator("#pick-b")).toContainText("Wait");
    await expect(thread.locator(".lf-msg")).toHaveCount(1);
    await expect(reply).toHaveJSProperty("value", "Make it five.");
  },
);

// How a reply comes back unsent while the user is out of its box, in its card or past it.
for (const left of ["taken back", "refused"] as const)
  test(
    `a new version shows once the card of a reply ${left} has closed, and its words are kept`,
    EVERY_ENGINE,
    async ({ page, serve }) => {
      const served = await serve(PAGE);
      const root = appendComment(served, ASKED, { anchor: { element: "keep" } });
      await openPage(page, served.baseUrl);
      const card = await openMarginCard(page, root, "keep");
      const reply = textField(card, { name: "Reply", exact: true });
      const held = await holdSends(page);
      await writeField(reply, "Make it five.");
      await press(page, "Enter");
      await expect(card.locator(".lf-msg")).toHaveCount(2);
      if (left === "taken back") {
        await undo(page);
        await expect(reply).toHaveJSProperty("value", "Make it five.");
      }
      await press(page, "Escape");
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
    },
  );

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
    await tellOfEdits(page, served);
    await waitForRevision(
      page,
      await reviseSource(served, letter("Write to us.", " restated")),
    );
    await expect(shown("second")).toHaveText("Write to us.");

    const said = page.locator(".lf-live");
    const why = "Not undone: changed in a later version";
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
