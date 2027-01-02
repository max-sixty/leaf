/** Real-browser smokes for sending: editor CSS/aria-busy/save-icon, package install
 *  reloads, error cover layout & paste/undo/caret, focus/scroll/highlight preservation
 *  under held sends, and custom package note-box widget. Pure refusal, held-reply,
 *  masked-send, and undo-words state-machine tests live in
 *  `tests/runtime/shared-drafts.test.mjs`. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Route } from "playwright/test";
import { deriveEventId } from "../../../../browser/runtime/shared/event-id.ts";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import {
  appendComment,
  openPanelThread,
  pageComment,
  PANEL_THREAD,
  pasteImage,
  pressKeys,
  selectWords,
  storedDraft,
  storedDrafts,
  storedDraftText,
  textField,
  undo,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { JOURNEY_V1, NOTED_PAGE, QUESTION_PAGE } from "../../harness/pages.ts";
import {
  addTestWidgetPackage,
  EXAMPLE_PACKAGES,
  leafPage,
  LONG_PAGE,
  runLeaf,
  type ServeFixture,
} from "../../harness/serve.ts";
import {
  compose,
  draftControl,
  expectPanelSays,
  holdMatching,
  openPage,
  panelSettled,
  panelView,
  pressDraftControl,
  rendered,
  roundTrip,
  sending,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { PANEL_REPLY, panelThread, seedPanelThreads } from "../threads/support.ts";
import {
  anchoredCommentBoxQuote,
  BOX,
  composeWith,
  draftTexts,
  expectErrorWaitsInMenu,
  FIELD_SEND,
  pendingText,
  readCaret,
  restarting,
  SAMPLE_PNG,
  setCaret,
  untilDraftSettled,
} from "./helpers.ts";

test.use({ watchShifts: false });

const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");

const REPEATED_PAGE = leafPage(
  "repeated",
  '<h1 id="t">Repeated</h1><lf-sample id="walls"><p>The wall is painted.</p>' +
    "<p>The wall is painted.</p></lf-sample>",
);

async function openWithHeldEvents(page: Page, url: string) {
  const held = await holdMatching(page, () => true);
  await openPage(page, url);
  return held;
}

async function refuseRoute(page: Page, route: Route): Promise<void> {
  const attempt = (route.request().postDataJSON() as { attempt: string }).attempt;
  const answered = page.waitForResponse(
    (response) => response.request() === route.request(),
  );
  await route.fulfill({
    status: 400,
    json: {
      ok: false,
      attempt,
      error: "refused before append",
      final: true,
    },
  });
  await answered;
}

async function openHeldPassageComment(
  page: Page,
  serve: ServeFixture,
  words: string,
  submitKey: "Enter" | "ControlOrMeta+Enter" = "Enter",
) {
  const served = await serve(LONG_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  await composeWith(page, "#p3", words);
  await page.keyboard.press(submitKey);
  const route = await held.next();
  return { served, held, route };
}

async function openHeldPanelReply(page: Page, serve: ServeFixture) {
  const served = await serve(LONG_PAGE);
  const root = await appendComment(served, "Which job comes first?");
  const held = await openWithHeldEvents(page, served.url);
  await openPanelThread(page, root);
  return { served, held, reply: page.locator(PANEL_REPLY) };
}

test("a draft send owns the editor until its response", async ({ page, serve }) => {
  const served = await serve(JOURNEY_V1);
  await openPage(page, served.url);
  const held = await holdMatching(
    page,
    (request) => (request.postDataJSON() as { verb?: string }).verb === "edit",
  );
  const draft = page.locator("#draft-ops");
  const sent = "The first save still owns this body.";
  await draftControl(page, "edit", "draft-ops").click();
  await writeField(draft.locator("leaf-text"), sent);
  await pressDraftControl(page, "save", "draft-ops");
  await expect(draft).toHaveAttribute("aria-busy", "true");
  expect(await storedDraftText(page, "widget:edit:draft-ops")).toBe(sent);
  await expect(draft.locator(".lf-draft-body")).toHaveText(sent);
  await expect(draft).toHaveCSS("opacity", "1");
  await expect(draft).toHaveCSS("cursor", "progress");
  expect(await draft.evaluate((node) => node.getAnimations().length)).toBe(0);

  await expect(draftControl(page, "edit", "draft-ops")).toBeDisabled();
  await draftControl(page, "edit", "draft-ops").evaluate((button) => {
    (button as HTMLButtonElement).click();
  });
  await expect(draft.locator("leaf-text")).toHaveCount(0);

  await held.release();
  await expect(draft).not.toHaveAttribute("aria-busy", "true");
  await untilDraftSettled(page, "widget:edit:draft-ops");
  const actions = (await served.readEvents()).filter(
    (event) => event.kind === "action",
  );
  expect(actions.map((event) => (event["detail"] as { value: string }).value)).toEqual([
    sent,
  ]);
  await expect(draft.locator(".lf-draft-body")).toHaveText(sent);

  await draftControl(page, "edit", "draft-ops").click();
  const editor = draft.locator("leaf-text");
  await expect(editor).toBeFocused();
  await writeField(editor, "Keep these unsent words.");
  const refusal = await page.route("**/api/event", (route) =>
    route.fulfill({
      status: 400,
      json: { ok: false, final: true, error: "refused before append" },
    }),
  );
  await pressDraftControl(page, "save", "draft-ops");
  const item = draft.locator(".lf-draft-tools");
  await expect(item.getByRole("status")).toHaveText("Not saved; edit kept");
  await expect(editor).toHaveJSProperty("value", "Keep these unsent words.");
  await expect(item.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(
    item.getByRole("button", { name: "Discard", exact: true }),
  ).toBeVisible();

  await writeField(editor, "Keep the revised unsent words.");
  await expect(item.locator(".lf-draft-status")).toBeEmpty();
  await pressDraftControl(page, "save", "draft-ops");
  await expect(item.getByRole("status")).toHaveText("Not saved; edit kept");
  await refusal.dispose();
  await item.getByRole("button", { name: "Retry", exact: true }).click();
  await roundTrip(page);
  await expect(editor).toHaveCount(0);
  await expect(draft.locator(".lf-draft-body")).toHaveText(
    "Keep the revised unsent words.",
  );
  const edits = (await served.readEvents()).filter((event) => event["verb"] === "edit");
  expect(edits.map((event) => event["detail"])).toEqual([
    { value: sent },
    { value: "Keep the revised unsent words." },
  ]);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a draft save shows a brief corner save icon on exit", async ({ page, serve }) => {
  const served = await serve(JOURNEY_V1);
  await openPage(page, served.url);
  const draft = page.locator("#draft-ops");
  const tools = draft.locator(".lf-draft-tools");
  const heading = page.locator("h1");
  const chip = draft.locator(":scope > .lf-draft-saved");
  const inline = draft.locator(".lf-draft-tools > .lf-draft-saved");

  await draftControl(page, "edit", "draft-ops").click();
  await writeField(draft.locator("leaf-text"), "Updated ops note.");
  await heading.hover();
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1_000);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(draft.locator("leaf-text")).toHaveCount(0);
  await expect(draft).toBeFocused();
  await expect(tools).toHaveCSS("opacity", "0");
  await expect(chip).toHaveAttribute("data-lf-draft-shown", "");
  await expect(chip).toBeVisible();
  await expect(chip.locator('svg[data-lf-symbol="save"]')).toHaveCount(1);
  await expect(inline).toBeHidden();

  await page.keyboard.press("Tab");
  await expect(draftControl(page, "edit", "draft-ops")).toBeFocused();
  await expect(tools).toHaveCSS("opacity", "1");
  await expect(chip).toBeHidden();
  await expect(inline).toBeVisible();
  await expect(inline.locator('svg[data-lf-symbol="save"]')).toHaveCount(1);

  await heading.click();
  await expect(tools).toHaveCSS("opacity", "0");
  await expect(chip).toBeVisible();
  await expect(inline).toBeHidden();

  await draft.hover();
  await expect(chip).toBeHidden();
  await expect(inline).toBeVisible();

  await heading.hover();
  await page.clock.runFor(1_250);
  await expect(chip).not.toHaveAttribute("data-lf-draft-shown", "");
  await expect(inline).toHaveCount(0);
  await page.clock.resume();
});

test("a comment sent across a package install lands once", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const pkgDir = path.join(isolatedSession.dir, "ui");
  fs.mkdirSync(pkgDir, { recursive: true });
  let installCount = 0;
  const install = async () => {
    installCount += 1;
    fs.writeFileSync(
      path.join(pkgDir, "overrides.css"),
      `/* install ${installCount} */\n`,
      "utf8",
    );
    await runLeaf(["package", "install", pkgDir], isolatedSession.env);
  };
  const isComment = (request: {
    url(): string;
    postDataJSON(): { kind?: string } | null;
  }) =>
    request.url().endsWith("/api/event") && request.postDataJSON()?.kind === "comment";

  await install();
  const served = await serve(LONG_PAGE, { packages: ["ui"] });
  await openPage(page, served.baseUrl);

  const cases = [
    ["the panel", "as the user writes"],
    ["the panel", "after Send"],
    ["a passage", "as the user writes"],
    ["a passage", "after Send"],
  ] as const;

  let index = 0;
  for (const [place, installed] of cases) {
    index += 1;
    const passage = `#p${index}`;
    const openBox = async () => {
      if (place === "the panel") return pageComment(page);
      await compose(page, passage);
      return page.locator(BOX);
    };
    const words = `Written in ${place}, with the install ${installed}.`;
    const birth = await page.evaluate(() => performance.timeOrigin);
    await restarting(page, async () => {
      const box = await openBox();
      await writeField(box, words);
      await storedDrafts(page);
      const answered = page.waitForResponse((response) =>
        isComment(response.request()),
      );
      if (installed === "as the user writes") {
        await install();
        await pasteImage(box, SAMPLE_PNG);
        await page.keyboard.press("ControlOrMeta+Enter");
      } else {
        const held = await holdMatching(page, isComment);
        let route: Route | undefined;
        try {
          await page.keyboard.press("ControlOrMeta+Enter");
          route = await held.next();
          await install();
        } finally {
          await route?.continue();
          await held.release();
        }
      }
      await answered;
      await page.locator("h1").click();
      await page.waitForFunction((prev) => performance.timeOrigin !== prev, birth);
    });
    const matched = (await served.readEvents()).filter(
      (event) =>
        event.kind === "comment" && String(event["text"] ?? "").includes(words),
    );
    expect(matched).toHaveLength(1);
    const comment = matched[0]!;
    expect(String(comment["text"]).includes("/media/")).toBe(
      installed === "as the user writes",
    );
    const thread = await openPanelThread(page, String(comment["id"]));
    await expect(thread.locator(".lf-msg")).toHaveCount(1);
    await expect(thread.locator(".lf-msg")).toContainText(words);
    await expect(await openBox()).toHaveJSProperty("value", "");
    expect(await storedDrafts(page)).toEqual({});
  }
});

test("a refused selection comment reopens its words while the send owns intent", async ({
  page,
  serve,
}) => {
  const words = "The selection comment the server will refuse.";
  const { held, route } = await openHeldPassageComment(page, serve, words);
  await expect(page.locator(BOX)).toBeHidden();

  await refuseRoute(page, route);
  const box = page.locator(BOX);
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", words);
  const cover = page.locator(".lf-anchored-comment-box .lf-compose-error");
  await expect(cover).toHaveText("Comment not saved — refused before append");
  await expect(page.locator(".lf-fp-icon .lf-fp-error-dot")).toBeHidden();

  await page.keyboard.press("Enter");
  await expect(cover).toBeHidden();
  await expect(box).toBeFocused();
  expect(await readCaret(box)).toEqual([words.length, words.length]);
  expect(held.pending).toBe(0);

  await page.keyboard.press("Enter");
  const retry = await held.next();
  expect((retry.request().postDataJSON() as { text: string }).text).toBe(words);
  await retry.continue();
  await held.release();
  await expectErrorWaitsInMenu(page, "Comment not saved — refused before append");
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a refused detached comment reopens beside its words", async ({ page, serve }) => {
  const served = await serve(REPEATED_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  const words = "Why this color?";
  await composeWith(page, "#walls p:nth-of-type(2)", words);
  const box = page.locator(BOX);
  const before = (await box.boundingBox())!;
  await page.keyboard.press("Enter");
  const route = await held.next();
  await expect(page.locator(panelView("thread"))).toHaveCount(1);

  await refuseRoute(page, route);
  await held.release();
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", words);
  await expect(page.locator(".lf-fp-view")).toHaveCount(0);
  const after = (await box.boundingBox())!;
  expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a refusal's error leaves with the words it stood over", async ({
  page,
  serve,
}) => {
  const words = "The selection comment the server will refuse.";
  const { held, route } = await openHeldPassageComment(page, serve, words);
  await refuseRoute(page, route);
  await held.release();

  const box = page.locator(BOX);
  const cover = page.locator(".lf-anchored-comment-box .lf-compose-error");
  const dot = page.locator(".lf-fp-icon .lf-fp-error-dot");
  await expect(cover).toHaveText("Comment not saved — refused before append");
  await expect(dot).toBeHidden();
  expect(
    await cover.evaluate((el) => {
      const wordsRect = el.firstElementChild!.getBoundingClientRect();
      const fieldRect = el.closest(".lf-compose-field")!.getBoundingClientRect();
      return wordsRect.top >= fieldRect.top && wordsRect.bottom <= fieldRect.bottom;
    }),
  ).toBe(true);

  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();
  await expect(dot).toBeVisible();
  await compose(page, "#p9");
  await expect(box).toHaveJSProperty("value", "");
  await expect(cover).toBeHidden();
  await expectErrorWaitsInMenu(page, "Comment not saved — refused before append");
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a reply under a refused parent comes back with it (sent, edited)", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const held = await holdMatching(page, () => true);
  await openPage(page, served.url);
  const parent = "The parent the server will refuse.";
  await writeField(await pageComment(page), parent);
  await page.locator(FIELD_SEND).click();
  const parentRoute = await held.next();

  const attempt = (parentRoute.request().postDataJSON() as { attempt: string }).attempt;
  const threadId = deriveEventId(attempt);
  const card = panelThread(page, threadId);
  await expect(card).toBeVisible();
  expect(await threadReading.call("threadRow", page, threadId)).not.toBeNull();
  const reply = "A reply written while the parent was in flight.";
  await writeField(page.locator(PANEL_REPLY), reply);
  await page.locator(FIELD_SEND).click();
  const box = await pageComment(page);

  await refuseRoute(page, parentRoute);
  await expect(box).toHaveJSProperty("value", parent);
  await expectPanelSays(
    page,
    "Comment not saved — refused before append. " +
      "Reply kept — it comes back once its comment is saved",
  );
  await expect(card).toHaveCount(0);
  expect(await threadReading.call("threadRow", page, threadId)).toBeNull();
  expect(await storedDraftText(page, `reply:${threadId}`)).toBeNull();
  expect((await storedDraft(page, "general"))?.held).toBe(reply);

  const cover = page.locator(".lf-fp-field .lf-compose-error");
  await expect(cover).toContainText("Comment not saved — refused before append");
  await page.keyboard.press("Escape");
  await expect(box).not.toBeFocused();
  await pressKeys(page, "g", "i");
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", parent);
  await expect(cover).toBeHidden();
  await expect(page.locator(".lf-fp-icon .lf-fp-error-dot")).toBeVisible();
  expect(await readCaret(box)).toEqual([parent.length, parent.length]);

  await page.keyboard.type(" Edited.");
  const text = `${parent} Edited.`;

  await page.keyboard.press("Enter");
  const resent = await held.next();
  expect(
    (resent.request().postDataJSON() as { attempt: string }).attempt === attempt,
  ).toBe(false);
  await resent.continue();
  await held.release();
  await roundTrip(page);
  const sent = (await served.readEvents()).find((event) => event["text"] === text)!;
  await expect(panelThread(page, String(sent["id"]))).toBeVisible();
  await expect(page.locator(PANEL_REPLY)).toHaveJSProperty("value", reply);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

for (const [label, select] of [
  ["caret", false],
  ["selection", true],
] as const) {
  test(`a refused reply comes back ahead of the words typed since (${label})`, async ({
    page,
    serve,
  }) => {
    const { held, reply } = await openHeldPanelReply(page, serve);
    await writeField(reply, "First draft");
    await page.locator(FIELD_SEND).click();
    const route = await held.next();
    await expect(reply).toHaveJSProperty("value", "");
    await writeField(reply, "First step");
    await setCaret(reply, select ? 0 : 2, select ? 5 : 2);

    await refuseRoute(page, route);
    await held.release();
    await expect(reply).toHaveJSProperty("value", "First draft\n\nFirst step");
    await page.keyboard.type("X");
    const typed = select ? "X step" : "FiXrst step";
    await expect(reply).toHaveJSProperty("value", `First draft\n\n${typed}`);
    expect(await draftTexts(page)).toEqual([`First draft\n\n${typed}`]);
    await consumeBrowserErrors(page, httpErrorConsole(400));
  });
}

test("a picture pasted over a refused reply's cover attaches", async ({
  page,
  serve,
}) => {
  const { held, reply } = await openHeldPanelReply(page, serve);
  await writeField(reply, "First draft");
  await page.locator(FIELD_SEND).click();
  const route = await held.next();
  await refuseRoute(page, route);
  await held.release();
  await expect(reply).toHaveJSProperty("value", "First draft");
  const cover = page.locator(".lf-fp-field .lf-compose-error");
  await expect(cover).toBeVisible();
  await pasteImage(reply, SAMPLE_PNG);
  await expect(cover).toBeHidden();
  await expect(page.locator(".lf-fp-field .lf-compose-media img")).toHaveCount(1);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("undo after a refused reply comes back takes back what was typed since", async ({
  page,
  serve,
}) => {
  const { held, reply } = await openHeldPanelReply(page, serve);
  await writeField(reply, "First draft");
  await page.locator(FIELD_SEND).click();
  const route = await held.next();
  await reply.click();
  await page.keyboard.type("Second thought");

  await refuseRoute(page, route);
  await held.release();
  await expect(reply).toHaveJSProperty("value", "First draft\n\nSecond thought");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(reply).toHaveJSProperty("value", "First draft\n\n");
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

for (const [subject, send] of [
  ["rewrite", "Enter"],
  ["answer", "Enter"],
  ["letter", "ControlOrMeta+Enter"],
] as const)
  test(
    `a refused ${subject} takes the user back to where they were writing`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(subject === "answer" ? QUESTION_PAGE : JOURNEY_V1);
      const said =
        subject === "rewrite"
          ? await appendComment(served, "Fit the bracket.", { id: "said" })
          : null;
      const held = await openWithHeldEvents(page, served.url);
      let box: Locator;
      if (said) {
        const message = (await openPanelThread(page, said)).locator(
          `.lf-msg[data-lf-event="${said}"]`,
        );
        await message.locator(".lf-msg-text").dblclick();
        box = message.locator("leaf-text");
      } else if (subject === "answer") {
        box = textField(page.locator("#bracket .lf-options-write"), {
          name: "Something else",
          exact: true,
        });
        await box.click();
      } else {
        await draftControl(page, "edit", "draft-ops").click();
        box = page.locator("#draft-ops leaf-text");
      }
      await expect(box).toBeFocused();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("Fit the cables");
      for (let i = 0; i < "cables".length; i++) await page.keyboard.press("ArrowLeft");
      await page.keyboard.press(send);

      await refuseRoute(page, await held.next());
      await held.release();
      await roundTrip(page);
      await expect(box).toBeFocused();
      await page.keyboard.type("2 cut ");
      await expect(box).toHaveJSProperty("value", "Fit the 2 cut cables");
      await consumeBrowserErrors(page, httpErrorConsole(400));
    },
  );

for (const sameThread of [false, true] as const) {
  test(`a held reply send leaves a later reply box focused (sameThread=${sameThread})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE, { comments: 8 });
    const ids = (await served.readEvents())
      .filter((event) => event.kind === "comment")
      .map((event) => String(event["id"]));
    const firstId = ids[0]!;
    const laterId = sameThread ? firstId : ids.at(-1)!;
    const held = await openWithHeldEvents(page, served.url);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openPanelThread(page, firstId);
    const reply = page.locator(PANEL_REPLY);
    const sent = Array.from({ length: 15 }, () => "The first reply is in flight.").join(
      "\n\n",
    );
    await writeField(reply, sent);
    await page.locator(FIELD_SEND).click();
    const firstRoute = await held.next();

    if (!sameThread) await openPanelThread(page, laterId);
    const later = page.locator(PANEL_REPLY);
    await later.click();
    const newer = "The later reply keeps the user here.\n".repeat(sameThread ? 14 : 1);
    await writeField(later, newer);
    await expect(later).toBeFocused();
    await expect(later).toBeInViewport();

    await firstRoute.continue();
    await held.release();
    await roundTrip(page);
    expect((await served.readEvents()).at(-1)!["text"]).toBe(sent);
    if (sameThread) {
      await expect(page.locator(`${PANEL_THREAD} .lf-msg`).last()).toContainText(
        "The first reply is in flight.",
      );
    }
    await expect(panelThread(page, laterId)).toBeVisible();
    await expect(later).toBeFocused();
    await expect(later).toHaveJSProperty("value", newer);
    await expect(later).toBeInViewport();
  });
}

test("a held reply send leaves the panel closed", async ({ page, serve }) => {
  const { served, held, reply } = await openHeldPanelReply(page, serve);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await writeField(reply, "Send this while I return to reading.");
  await page.locator(FIELD_SEND).click();
  const route = await held.next();

  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  const currentLocation = await page.evaluate(
    () => document.activeElement?.className ?? "",
  );
  await route.continue();
  await held.release();
  await roundTrip(page);
  expect((await served.readEvents()).at(-1)!["text"]).toBe(
    "Send this while I return to reading.",
  );
  await panelSettled(page, false);
  expect(await page.evaluate(() => document.activeElement?.className ?? "")).toBe(
    currentLocation,
  );
});

test("a held reply send preserves a later scroll", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  const [root] = await seedPanelThreads(served, 1, 0, 20);
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const view = await openPanelThread(page, root!);
  await roundTrip(page);

  const held = await holdMatching(page, () => true);
  const reply = page.locator(PANEL_REPLY);
  await writeField(reply, "A reply whose delivery is slow.");
  await page.keyboard.press("ControlOrMeta+Enter");
  const route = await held.next();
  expect((route.request().postDataJSON() as { kind: string }).kind).toBe("reply");
  await expect(view.locator(".lf-msg").last()).toContainText(
    "A reply whose delivery is slow.",
  );

  const bounds = (await view.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.wheel(0, -3500);
  await expect.poll(() => view.evaluate((el) => el.scrollTop)).toBeLessThan(1);
  await expect(view).toBeFocused();
  const opening = view.locator(".lf-msg").first();
  const before = await opening.evaluate((node) => node.getBoundingClientRect().top);

  await route.continue();
  await held.release();
  await roundTrip(page);
  await expect(reply).toHaveJSProperty("value", "");
  await expect(view.locator(".lf-msg").last()).toContainText(
    "A reply whose delivery is slow.",
  );
  const after = await opening.evaluate((node) => node.getBoundingClientRect().top);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
  await expect(view).toBeFocused();
});

test("a held comment send leaves a later reply box focused", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, { comments: 2 });
  const laterId = String(
    (await served.readEvents()).find((event) => event.kind === "comment")!["id"],
  );
  await openPage(page, served.url);
  await selectWords(page, "#p3");
  await expect(page.locator(BOX)).toBeVisible();
  await page.locator(BOX).click();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "The earlier comment in flight.",
  );

  const held = await holdMatching(page, () => true);
  await page.keyboard.press("ControlOrMeta+Enter");
  const route = await held.next();

  await openPanelThread(page, laterId);
  const later = page.locator(PANEL_REPLY);
  await later.click();
  await writeField(later, "The later reply keeps the user here.");
  await setCaret(later, 9);
  await expect(later).toBeFocused();

  await route.continue();
  await held.release();
  await roundTrip(page);
  const comments = (await served.readEvents()).filter(
    (event) => event.kind === "comment",
  );
  expect(comments.at(-1)!["text"]).toBe("The earlier comment in flight.");
  await expect(panelThread(page, laterId)).toBeVisible();
  await expect(later).toBeFocused();
  await expect(later).toHaveJSProperty("value", "The later reply keeps the user here.");
  expect((await readCaret(later))[0]).toBe(9);
});

test("a held comment send leaves the passage picked out behind it", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  await selectWords(page, "#p2");
  await expect(page.locator(BOX)).toBeVisible();
  await page.locator(BOX).click();
  await writeField(
    page.locator(".lf-anchored-comment-box-draft leaf-text"),
    "The first remark.",
  );

  await page.keyboard.press("ControlOrMeta+Enter");
  const route = await held.next();
  await expect(
    page.locator(".lf-margin-preview[data-lf-thread-placement]"),
  ).toBeVisible();

  const passage = (await page.locator("#p1").innerText())
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
  await selectWords(page, "#p1");
  await expect(page.locator(BOX)).toBeVisible();
  await expect(page.locator(BOX)).toHaveJSProperty("value", "");
  await expect(page.locator(BOX)).not.toBeFocused();

  await route.continue();
  await held.release();
  await roundTrip(page);
  expect(
    (await served.readEvents())
      .filter((event) => event.kind === "comment")
      .map((event) => event["text"]),
  ).toEqual(["The first remark."]);

  expect(await pendingText(page)).toBe(passage);
  await expect(page.locator(BOX)).not.toBeFocused();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  expect((await anchoredCommentBoxQuote(page)).replace(/^[“”]+|[“”]+$/g, "")).toBe(
    passage,
  );
});

test("a held comment send leaves a later keyboard comment open", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  const held = await openWithHeldEvents(page, served.url);
  await composeWith(page, "#p1", "The first remark.");

  await page.keyboard.press("ControlOrMeta+Enter");
  const route = await held.next();

  await page.keyboard.press("Escape");
  await expect(page.locator(BOX)).toBeHidden();
  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint")).not.toHaveCount(0);
  const targetCode = await page.evaluate(() => {
    const top = document.querySelector("#p2")!.getBoundingClientRect().top;
    const hints = [...document.querySelectorAll<HTMLElement>(".lf-select-mode-hint")];
    hints.sort(
      (a, b) =>
        Math.abs(a.getBoundingClientRect().top - top) -
        Math.abs(b.getBoundingClientRect().top - top),
    );
    return hints[0]!.dataset["lfHintCode"]!;
  });
  await page.keyboard.type(targetCode);
  await expect(page.locator(BOX)).toBeFocused();
  await expect(page.locator("#p2")).toHaveAttribute("data-lf-mark", /\bpending\b/);
  await expect(page.locator(".lf-anchored-comment-box")).toHaveAttribute(
    "aria-label",
    /^Respond to paragraph/,
  );

  await route.continue();
  await held.release();
  await roundTrip(page);

  expect(
    (await served.readEvents())
      .filter((event) => event.kind === "comment")
      .map((event) => event["text"]),
  ).toEqual(["The first remark."]);
  await expect(page.locator(BOX)).toBeFocused();
  await expect(page.locator("#p2")).toHaveAttribute("data-lf-mark", /\bpending\b/);
  await expect(page.locator(".lf-anchored-comment-box")).toHaveAttribute(
    "aria-label",
    /^Respond to paragraph/,
  );
  expect(
    (await anchoredCommentBoxQuote(page)).endsWith("A short second passage."),
  ).toBe(true);
});

test("a comment logged under an empty box on its passage leaves the box", async ({
  page,
  serve,
}) => {
  const { held, route } = await openHeldPassageComment(
    page,
    serve,
    "The first comment.",
    "ControlOrMeta+Enter",
  );
  await compose(page, "#p3");

  await route.continue();
  await held.release();
  await roundTrip(page);
  await page.keyboard.type("Next");
  const box = page.locator(".lf-anchored-comment-box-draft leaf-text");
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", "Next");
});

test("resume writing opens the shut box an undo gives words back to (rewrite)", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const words = "Words the user wrote, then took back.";
  const root = await appendComment(served, "The words first sent.", {
    anchor: { element: "p3" },
  });
  let base = root;
  for (const text of ["The first rewrite.", words]) {
    base = (
      await served.appendEvent({
        kind: "edit",
        author: "user",
        revision: 1,
        message: root,
        base,
        text,
      })
    ).id;
  }
  await openPage(page, served.url);
  await openPanelThread(page, root);
  await page.keyboard.press("Escape");
  await undo(page);
  await undo(page);
  await page.locator("body").focus();
  await pressKeys(page, "g", "i");
  const box = page.locator(".lf-msg-editor leaf-text");
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", words);
  await expect(page.getByText("changed since this edit began")).toHaveCount(0);
  await page.keyboard.type(" And more.");
  await expect(box).toHaveJSProperty("value", `${words} And more.`);
});

test(
  "a package widget's undone record waits for Resume writing, until another is saved",
  { tag: ["@firefox", "@webkit"] },
  async ({ isolatedSession, page, serve }) => {
    const pkgDir = path.join(isolatedSession.dir, "note-pkg");
    addTestWidgetPackage(pkgDir, "lf-note", {
      moduleFixture: "note-box.js",
      declaration: {
        content: "data",
        verbs: { write: { record: { kind: "body" } } },
        example: '<lf-note id="note-example"><pre>Saved words.</pre></lf-note>',
      },
    });
    const served = await serve(
      leafPage(
        "Note",
        '<h1>Note</h1><lf-note id="note"><pre>Saved words.</pre></lf-note>',
      ),
      { packages: [...EXAMPLE_PACKAGES, pkgDir] },
    );
    await openPage(page, served.url);
    const box = page.getByRole("textbox", { name: "Note" });
    const words = "Words the user wrote, then took back.";
    const save = async (text: string) => {
      await writeField(box, text);
      await sending(page, "the note", () =>
        page.getByRole("button", { name: "Save", exact: true }).click(),
      );
    };
    await save(words);
    await expect(page.locator("#note .note-saved")).toHaveText(words);
    await expect(box).toHaveJSProperty("value", "");
    await undo(page);
    await expect(page.locator("#note .note-saved")).toHaveText("Saved words.");
    await expect(box).toHaveJSProperty("value", "");
    const resume = page.locator(".lf-fp-field .lf-compose-press");
    await expect(resume).toContainText("Resume writing");
    const icon = page.locator(".lf-fp-icon");
    await expect(icon).toHaveAccessibleName(/1 draft unsent/);
    await page.reload();
    await waitUntilReady(page);
    await expect(icon).toHaveAccessibleName(/1 draft unsent/);
    await page.locator("h1").click();
    await pressKeys(page, "g", "i");
    await expect(box).toBeFocused();
    await expect(box).toHaveJSProperty("value", words);

    await save(words);
    await undo(page);
    await expect(icon).toHaveAccessibleName(/1 draft unsent/);
    await save("Other words.");
    await expect(icon).not.toHaveAccessibleName(/draft/);
    expect(await storedDrafts(page)).toEqual({});
    await page.locator("h1").click();
    await pressKeys(page, "g", "i");
    await rendered(page);
    await expect(box).toHaveJSProperty("value", "");
  },
);
