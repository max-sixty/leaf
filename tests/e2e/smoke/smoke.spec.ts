/** The real-browser smoke gate that every pull request and scheduled run keeps. */
import fs from "node:fs";
import path from "node:path";
import { EDITOR_ROOTS, undo } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { readStrippedTs } from "../harness/in-page.ts";
import { PANEL_PAGE } from "../harness/pages.ts";
import { leafPage } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import {
  draftControl,
  holdMatching,
  openPage,
  pressDraftControl,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
} from "../harness/waits.ts";
import { renderRevision } from "../browser/check/helpers.ts";
import {
  caretTruthfulProbe,
  draftBoxes,
  draftBoxParityDiffs,
} from "../browser/drafts/probes.ts";
import { claimPage } from "../browser/margin/helpers.ts";
import { expectQuestionsAnswered } from "../browser/projection/helpers.ts";

test("a shipped page passes the real-browser gate", async ({
  watchedBrowser,
  serve,
}) => {
  const served = await serve.authored("ship-review");
  const { findings, complete } = await renderRevision(
    watchedBrowser.unwatched,
    served.url,
  );
  expect(complete, JSON.stringify(findings)).toBe(true);
  expect(findings.filter((f) => f.severity === "error")).toEqual([]);
});

test("a page opens on the runtime's separate modules, as a checkout serves it", async ({
  page,
  serve,
}) => {
  const files = new Set<string>();
  await page.route(/\/(leaf|runtime\/.+)\.js(on)?$/, (route) => {
    const file = /\/((leaf|runtime\/.+)\.js(on)?)$/.exec(route.request().url())![1]!;
    // When `dist/kernel` is built, the server's HTML emits `modulepreload` hints for
    // joined chunks that unjoined `leaf.js` never imports; pass those straight through.
    if (/^runtime\/bundle-[^/]+\.js$/.test(file)) return route.continue();
    files.add(file);
    const target = path.join(REPO_ROOT, "browser", file);
    if (fs.existsSync(target)) return route.fulfill({ path: target });
    return route.fulfill({
      contentType: "text/javascript",
      body: readStrippedTs(`${target.slice(0, -3)}.ts`),
    });
  });
  await openPage(page, (await serve.authored("ship-review")).url);
  await expectQuestionsAnswered(page, "1/3");
  expect(files).toContain("runtime/document-root.js");
});

test("ship-review questions are directly answerable", async ({ page, serve }) => {
  const served = await serve.authored("ship-review");
  await openPage(page, served.url);

  await expectQuestionsAnswered(page, "1/3");
  await expect(page.locator("#off-workaround-review .lf-pick")).toHaveCount(2);
  await expect(page.locator("#off-workaround-review .lf-pick").first()).toBeVisible();
  await expect(page.locator("#off-workaround-approve .lf-pick")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.locator("#off-workaround-review .lf-pick").first().click();
  await expectQuestionsAnswered(page, "0/3");
  await undo(page);
  await expectQuestionsAnswered(page, "1/3");
});

for (const [width, height] of [
  [1200, 520],
  [1000, 429],
] as const) {
  for (const priorTurns of [1, 5]) {
    test(`a sent margin reply shows its words while delivery is pending (${width}x${height}, ${priorTurns} prior turns)`, async ({
      page,
      serve,
      isolatedSession,
    }) => {
      // Sending reveals the new turn, including when its POST cannot complete.
      // The editor is outside the margin transcript's scrollport; reusing its former
      // scroll offset after adding a turn leaves only metadata above the editor, with
      // the words clipped below the transcript's foot.
      const history =
        "The current keyboard API forwards the widget commands at the question. " +
        "Numbers stay active while you read the question or operate the widget, " +
        "and disappear while typing or after moving outside that scope. ";
      const served = await serve(PANEL_PAGE);
      await claimPage(served, isolatedSession.env);
      const root = (
        await served.appendEvent({
          kind: "comment",
          author: "user",
          revision: 1,
          text: `Opening turn. ${history}`,
          anchor: { element: "how-store" },
        })
      ).id;
      for (let turn = 0; turn < priorTurns; turn += 1) {
        await served.appendEvent({
          kind: "reply",
          author: "agent",
          parent: root,
          text: `Turn ${turn}. ${history}`,
        });
      }
      await openPage(page, served.url);
      await resized(page, width, height);
      await page.locator('[data-lf-margin-for="how-store"] .lf-margin-marker').click();
      const card = page.locator(
        `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
      );
      await rendered(page);
      // The card opens on its first unread message, the first of the agent's turns.
      await expect(card.locator(".lf-msg", { hasText: "Turn 0." })).toBeInViewport();
      const reply = card.locator("leaf-text");
      await expect(reply).toBeFocused();
      const words = "The sent reply must be readable above the reply box.";
      await page.keyboard.type(words);
      const held = await holdMatching(page, () => true);
      await page.keyboard.press("ControlOrMeta+Enter");
      const route = await held.next();
      const latest = card.locator(".lf-msg[data-lf-author=user]").last();
      await expect(latest.locator(".lf-msg-sending")).toHaveText(/^Queued for /);
      const body = latest.locator(".lf-msg-body");
      await expect(body).toHaveText(words);
      // Allow subpixel rounding at the transcript's scroll edge.
      await expect(body).toBeInViewport({ ratio: 0.99 });
      await route.continue();
      await held.release();
    });
  }
}

for (const how of ["key", "pointer"] as const) {
  test(`a pending reply keeps the transcript end when card fitting reduces room (${how})`, async ({
    page,
    serve,
    isolatedSession,
  }) => {
    // A reply sent by key or by Send shows its words at the transcript's end while its
    // delivery is held, in the card of a page with no margin beside its words. Card
    // fitting can take room from the transcript after Send, leaving the scroll
    // destination short of the moved end and hiding the reply's body.
    const source = leafPage(
      "Margin reply",
      "<div><h1>Reply beside a passage</h1>" +
        '<section id="candidate"><h2>Candidate</h2>' +
        "<p>Review this candidate and reply beside its passage.</p>" +
        '<div style="height:600px"></div></section></div>',
      { layout: null },
    );
    const served = await serve(source);
    await claimPage(served, isolatedSession.env);
    const root = (
      await served.appendEvent({
        kind: "comment",
        author: "user",
        revision: 1,
        text: "the keybinding hints look bad? and are always there even when not active?",
        anchor: { element: "candidate" },
      })
    ).id;
    await served.appendEvent({
      kind: "reply",
      author: "agent",
      parent: root,
      text:
        "I removed the prototype’s manually painted option digits. The candidate " +
        "now uses the runtime’s bottom shortcut bar: its numeric hints appear at " +
        "the question or widget, and disappear while typing or outside that scope. " +
        "I checked those transitions and native digit entry in the browser. Shared " +
        "inline badges remain part of the proposed keyboard API; they need the " +
        "same reachability reading as dispatch.",
    });
    await openPage(page, served.url);
    await resized(page, 1000, 536);
    await page.locator('[data-lf-margin-for="candidate"] .lf-margin-marker').click();
    const card = page.locator(
      `.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`,
    );
    await expect(card.locator("leaf-text")).toBeFocused();
    const words = "Please scroll down to show this reply.";
    await page.keyboard.type(words);
    const held = await holdMatching(
      page,
      (req) => (req.postDataJSON() as { kind?: string } | null)?.kind === "reply",
    );
    if (how === "key") {
      await page.keyboard.press("ControlOrMeta+Enter");
    } else {
      await card.locator(".lf-thread-send").click();
    }
    const route = await held.next();
    const latest = card.locator(".lf-msg[data-lf-author=user]").last();
    await expect(latest.locator(".lf-msg-sending")).toHaveText(/^Queued for /);
    await rendered(page);
    await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");
    await expect(latest.locator(".lf-msg-body")).toHaveText(words);
    await expect(latest.locator(".lf-msg-body")).toBeInViewport({ ratio: 0.99 });
    await route.continue();
    await held.release();
  });
}

test("reading keys follow a submitted comment's viewport", async ({ page, serve }) => {
  // A long submitted comment opens its card at the lines the editor showed. Reading
  // keys move that card's transcript before and after delivery, and closing it
  // releases the region before another comment opens a card.
  const source = leafPage(
    "Read a submitted comment",
    '<h1>Read a submitted comment</h1><p id="topic">A passage to discuss.</p>' +
      '<div style="height:900px"></div>',
  );
  const served = await serve(source);
  await openPage(page, served.url);
  await resized(page, 1000, 700);
  const words = Array.from(
    { length: 30 },
    (_, line) =>
      `Line ${String(line).padStart(2, "0")}: A long comment stays readable after submission.`,
  ).join("\n");
  const held = await holdMatching(
    page,
    (req) => (req.postDataJSON() as { kind?: string } | null)?.kind === "comment",
  );
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page
      .locator("#topic")
      .click({ modifiers: ["Alt"], position: { x: 40, y: 10 } });
    await expect(page.locator(".lf-response-control")).toBeFocused();
    await page.keyboard.insertText(words);
    await rendered(page);
    await page.keyboard.press("ControlOrMeta+Enter");
    const route = await held.next();
    const message = page.locator(".lf-margin-preview .lf-msg").first();
    const body = page.locator(".lf-margin-preview .lf-thread-transcript");
    await expect(message).toContainText("Line 29:");
    await expect(message).toHaveAttribute("aria-busy", "true");
    const pendingEventId = await message.getAttribute("data-lf-event");
    expect(pendingEventId).toMatch(/^[0-9a-f]{16}$/);
    await rendered(page);
    const before = await body.evaluate((el) => el.scrollTop);
    expect(
      before,
      "The submitted comment must start at its last lines",
    ).toBeGreaterThan(0);
    for (let step = 0; step < 15; step += 1) {
      await page.keyboard.press("Tab");
      if (await body.evaluate((el) => document.activeElement === el)) break;
    }
    await expect(body).toBeFocused();
    await page.keyboard.press("u");
    await page.waitForFunction(
      (b: number) =>
        (document.querySelector(".lf-margin-preview .lf-thread-transcript")
          ?.scrollTop ?? b) < b,
      before,
    );
    await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");
    const after = await body.evaluate((el) => el.scrollTop);
    expect(after).toBeLessThan(before);
    await route.continue();
    await expect(message).not.toHaveAttribute("aria-busy", "true");
    await expect(message).toHaveAttribute("data-lf-event", pendingEventId!);
    await rendered(page);
    expect(
      Math.abs((await body.evaluate((el) => el.scrollTop)) - after),
    ).toBeLessThanOrEqual(1);
    await page.keyboard.press("d");
    await page.waitForFunction(
      (a: number) =>
        (document.querySelector(".lf-margin-preview .lf-thread-transcript")
          ?.scrollTop ?? a) > a,
      after,
    );
    await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");
    await page
      .locator(".lf-margin-preview")
      .getByRole("button", { name: "Close thread card" })
      .click();
    await expect(page.locator(".lf-margin-preview")).toBeHidden();
  }
  await held.release();
});

test("a draft builds from empty with truthful caret, focus, and box parity", async ({
  page,
  serve,
}) => {
  // Smoke gate for `lf-draft`: building a multi-block draft from empty with syntax
  // keys keeps the caret truthful on headings, line breaks, and blank lines after
  // lists and quotes; Tab reaches Save; and reopening the saved draft matches prose
  // quote/item boxes and total height.
  const served = await serve(
    leafPage(
      "Draft smoke",
      '<h1>Draft smoke</h1><lf-draft id="notes"><pre></pre></lf-draft>',
    ),
  );
  await page.addInitScript(EDITOR_ROOTS);
  await openPage(page, served.url);
  const draft = page.locator("#notes");
  const editor = draft.locator("leaf-text");

  await draftControl(page, "edit", "notes").click();
  await expect(editor).toBeFocused();
  await rendered(page);

  // Build heading, paragraph with bold + hard break, bullet list (then exit onto a blank
  // line), and a blockquote (then exit the same way), asserting caret truthfulness.
  await page.keyboard.type("# Plan");
  await page.keyboard.press("Enter");
  await rendered(page);
  expect(await caretTruthfulProbe(page, draft)).toBeNull();

  await page.keyboard.type("Some **bold** words");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("tight line");
  await page.keyboard.press("Enter");
  await rendered(page);
  expect(await caretTruthfulProbe(page, draft)).toBeNull();

  await page.keyboard.type("- first");
  await page.keyboard.press("Enter");
  await page.keyboard.type("second");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await rendered(page);
  // Blank line after exiting a list stands at the plain margin with a truthful caret.
  expect(await caretTruthfulProbe(page, draft)).toBeNull();

  await page.keyboard.type("> quoted");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("more");
  await rendered(page);
  await expect(editor).toBeFocused();
  expect(await caretTruthfulProbe(page, draft)).toBeNull();

  await page.keyboard.press("Tab");
  await expect(draftControl(page, "save", "notes")).toBeFocused();

  // Save and verify rendered structure plus box parity on reopening.
  await pressDraftControl(page, "save", "notes");
  await roundTrip(page);
  await expect(editor).toHaveCount(0);
  const body = draft.locator(".lf-draft-body");
  await expect(body.locator("h1")).toHaveText("Plan");
  await expect(body.locator("strong")).toHaveText("bold");
  await expect(body.locator("br")).toHaveCount(1);
  await expect(body.locator("li")).toHaveCount(2);
  await expect(body.locator("blockquote")).toHaveCount(1);

  const savedBoxes = await draftBoxes(draft);
  await draftControl(page, "edit", "notes").click();
  await expect(editor).toBeFocused();
  await rendered(page);
  const openedBoxes = await draftBoxes(draft);
  expect(draftBoxParityDiffs(savedBoxes, openedBoxes)).toEqual([]);
});
