/** The reply box as its words come and go: it is sized for the words it holds whatever
 *  last changed them, from a first line that stays put. Words arrive by typing, paste
 *  and an input method here, from another tab, and back from a refused send. */
import type { BrowserContext, Page } from "playwright/test";
import type * as ThreadResponseContinuity from "../../../in_page/thread_response_continuity.ts";
import {
  appendAgentReply,
  appendComment,
  EDITOR_ROOTS,
  openDevtools,
  openPanelThread,
  storedDraft,
  storedDraftText,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import {
  allowClipboard,
  expectNear,
  holdMatching,
  openPage,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  told,
} from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  drainBrowserErrors,
  httpErrorConsole,
} from "../../harness/watches.ts";
import { heardDraft, lineKey, writeDraftElsewhere } from "../drafts/helpers.ts";
import {
  markerFor,
  readFirstLine,
  SEATED_QUESTION_PAGE,
  seatPatch,
} from "./support.ts";
import { shiftsJudged } from "./shifts.ts";

const continuity = inPage<typeof ThreadResponseContinuity>(
  "tests/in_page/thread_response_continuity.js",
);

// Chromium edits through EditContext there, whose input may bring no `beforeinput`.
const ANDROID = {
  userAgent:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36",
  isMobile: true,
  hasTouch: true,
};
const TALL = "First line\n\n\n\n";
const SEAT_REPLY = "#jobs .lf-page-thread leaf-text";

/** A thread on a seated question. Room below lets the page scroll up by an agent reply
 *  drawn above the box being written in, which holds the box still. */
async function seatedThread(serve: ServeFixture) {
  const served = await serve(
    SEATED_QUESTION_PAGE.replace(
      "</main>",
      `<p>${"Further context. ".repeat(600)}</p></main>`,
    ),
  );
  const root = await appendComment(served, "Keep the review clear.", {
    anchor: { element: "jobs" },
  });
  return { served, root };
}

async function openReply(context: BrowserContext, served: ServedPage) {
  const page = await context.newPage();
  await page.addInitScript(EDITOR_ROOTS);
  await openPage(page, served.url);
  return { page, editor: page.locator(SEAT_REPLY) };
}

const pose = async (editor: ReturnType<Page["locator"]>) => {
  const { y, height } = (await editor.boundingBox())!;
  const [, firstLine] = await readFirstLine(editor);
  const natural = await editor.evaluate(
    (el) => (el as HTMLElement & { naturalBlockSize: number }).naturalBlockSize,
  );
  return { top: y, height, firstLine, whole: height + 0.5 >= natural, natural };
};

for (const platform of ["desktop", "android"] as const)
  test(`a reply that shed lines as the window widened is sized by the next edit (${platform})`, async ({
    browser,
    serve,
  }) => {
    const { served, root } = await seatedThread(serve);
    const context = await browser.newContext({
      viewport: { width: 560, height: 1100 },
      reducedMotion: "reduce",
      ...(platform === "android" ? ANDROID : {}),
    });
    const { page, editor } = await openReply(context, served);
    // A seated card's box is at most a margin card wide, so widening sheds only a sixth
    // of the narrow box's lines: two or more of a draft this long in any fonts.
    const draft = "A stable native draft that wraps at the narrow width. ".repeat(16);

    const edits: Record<string, () => Promise<string>> = {
      async types() {
        await page.keyboard.type("!");
        return `${draft}!`;
      },
      async pastes() {
        // As a context menu pastes, with no key press or `beforeinput` before it.
        await allowClipboard(context);
        await page.evaluate(() => navigator.clipboard.writeText("!"));
        const cdp = await openDevtools(page);
        await cdp.send("Input.dispatchKeyEvent", {
          type: "char",
          key: "Unidentified",
          commands: ["Paste"],
        });
        return `${draft}!`;
      },
      async replaces() {
        await editor.evaluate((el) => (el as HTMLTextAreaElement).select());
        await page.keyboard.insertText("Short replacement");
        return "Short replacement";
      },
      async inserts() {
        await continuity.call("hearEditsThrough", editor);
        await page.keyboard.insertText("\n\n\nMore");
        return `${draft}\n\n\nMore`;
      },
    };
    for (const edit of platform === "android"
      ? ["inserts"]
      : ["types", "pastes", "replaces"])
      await test.step(edit, async () => {
        await resized(page, 560, 1100);
        await writeField(editor, draft);
        // News of the thread draws it again, holding the box at the height it has.
        await served.appendEvent({
          kind: "thread_title",
          author: "agent",
          thread: root,
          title: `Release review, then one who ${edit}`,
        });
        await told(page);
        await rendered(page);
        const narrow = await pose(editor);
        await resized(page, 1600, 1100);
        const before = await pose(editor);
        expect(before.height).toBeLessThan(narrow.height - 20);

        const value = await edits[edit]!();
        await expect(editor).toHaveJSProperty("value", value);
        await expect(editor).toBeFocused();
        await rendered(page);
        const after = await pose(editor);
        expectNear(after.top, before.top, 0.5);
        expectNear(after.height, after.natural, 0.5);
        if (edit === "inserts") {
          expect(after.height).toBeGreaterThan(before.height);
          expect(await continuity.call("editsHeard", page)).toEqual([
            "before-edit",
            "input",
          ]);
        } else if (edit === "replaces")
          expect(after.height).toBeLessThan(before.height - 50);
        else expectNear(after.height, before.height, 0.5);
      });
  });

for (const place of ["seat", "margin"] as const)
  test(`lines taken off a reply shorten it from its foot after news (${place})`, async ({
    browser,
    serve,
  }) => {
    let served: ServedPage;
    let root: string;
    if (place === "seat") ({ served, root } = await seatedThread(serve));
    else {
      served = await serve(
        leafPage(
          "Reply editing",
          '<h1 id="h">Review the release</h1><p id="plan">Keep the order visible.</p>',
        ),
      );
      root = await appendComment(served, "Keep the review clear.", {
        anchor: { element: "plan" },
      });
    }
    const page = await openPage(
      await browser.newPage({ viewport: { width: 1920, height: 900 } }),
      served.url,
    );
    if (place === "margin") await markerFor(page, "plan").click();
    const editor = page.locator(
      place === "seat" ? SEAT_REPLY : ".lf-margin-preview .lf-page-thread leaf-text",
    );
    await writeField(editor, TALL);
    await rendered(page);
    if (place === "seat") await appendAgentReply(served, root, "The release is ready.");
    else
      await served.appendEvent({
        kind: "thread_title",
        author: "agent",
        thread: root,
        title: "Release review",
      });
    await told(page);
    await rendered(page);
    const before = (await editor.boundingBox())!;
    for (let line = 0; line < 4; line += 1) {
      await page.keyboard.press("Backspace");
      await rendered(page);
      expectNear((await editor.boundingBox())!.y, before.y, 0.5);
    }
    expect((await editor.boundingBox())!.height).toBeLessThan(before.height - 50);
    await expect(editor).toHaveJSProperty("value", "First line");
    await expect(editor).toBeFocused();
  });

for (const composing of [false, true])
  test(`words from another tab size the reply from its top${composing ? " while an input method composes" : ""}`, async ({
    browser,
    serve,
  }) => {
    const { served, root } = await seatedThread(serve);
    const context = await browser.newContext({
      viewport: { width: 1920, height: 900 },
      reducedMotion: "reduce",
      ...(composing ? ANDROID : {}),
    });
    const { page, editor } = await openReply(context, served);
    await writeField(editor, TALL);
    await rendered(page);
    await appendAgentReply(served, root, "The release is ready.");
    await told(page);
    await rendered(page);
    await continuity.call("hearEditsAt", editor);
    const { page: other, editor: otherEditor } = await openReply(context, served);
    await page.bringToFront();
    await editor.focus();
    if (composing) {
      await editor.evaluate((el) => (el as HTMLTextAreaElement).select());
      const cdp = await openDevtools(page);
      await cdp.send("Input.imeSetComposition", {
        text: "Composing",
        selectionStart: 9,
        selectionEnd: 9,
      });
      await expect(editor).toHaveJSProperty("value", "Composing");
      // Two tabs writing one draft keep the first write, so the other writes over these
      // words only once it has heard them.
      await heardDraft(other, `reply:${root}`, "Composing");
      await rendered(page);
      await continuity.call("editsHeard", page);
    }

    const mirrors = async (words: string) => {
      const resting = await pose(editor);
      // The server refuses the other tab's words while this tab's are on their way.
      await storedDraft(page, `reply:${root}`);
      await writeDraftElsewhere(other, `reply:${root}`, words);
      await expect(editor).toHaveJSProperty("value", words);
      await expect(editor).toBeFocused();
      await rendered(page);
      const mirrored = await pose(editor);
      expectNear(mirrored.top, resting.top, 0.5);
      expectNear(mirrored.firstLine, resting.firstLine, 0.5);
      expect(mirrored.whole).toBe(true);
      expect(await continuity.call("editsHeard", page)).toEqual([]);
      return mirrored.height - resting.height;
    };
    const shrank = await mirrors("First line");
    if (!composing) expect(shrank).toBeLessThan(-50);

    // The words are the other tab's, so an undo here takes back only what was typed here.
    const { y } = (await editor.boundingBox())!;
    if (composing) await page.keyboard.insertText("!");
    else await page.keyboard.type("!");
    await rendered(page);
    await expect(editor).toHaveJSProperty("value", "First line!");
    expectNear((await editor.boundingBox())!.y, y, 0.5);
    for (let undo = 0; undo < 2; undo += 1) {
      await page.keyboard.press("ControlOrMeta+z");
      await expect(editor).toHaveJSProperty("value", "First line");
    }

    await continuity.call("editsHeard", page);
    const longer = `First line\n${"Another line\n".repeat(6)}${"Wrap this passage at the editor's measure. ".repeat(5)}`;
    expect(await mirrors(longer)).toBeGreaterThan(50);
    await expect(otherEditor).toHaveJSProperty("value", longer);

    // What stands under the thread moves with the foot of the reply, in both tabs.
    for (const tab of [page, other]) {
      await shiftsJudged(tab);
      drainBrowserErrors(tab, { code: "moved-without-input" });
    }
  });

for (const place of ["a scroller at its end", "margin", "panel"] as const)
  test.describe(`a refused reply in ${place}`, () => {
    // The places below are read directly: the watch can't tell a move the refusal made
    // from one the Enter before it did.
    test.use({ watchShifts: false });

    test("comes back whole with what stands round it still, and Enter sends it again", async ({
      browser,
      serve,
    }) => {
      const tail = '<p id="tail">Review the next step here.</p>';
      const nested = place === "a scroller at its end";
      const served = await serve(
        leafPage(
          "Response continuity",
          nested
            ? '<lf-pane id="pane" label="Continuity"><div id="scroller" style="height:550px;overflow:auto"><div style="height:250px"></div>' +
                `<h1 id="h">Shipping order</h1><lf-diff id="patch"><pre>${seatPatch()}</pre></lf-diff>${tail}</div></lf-pane>`
            : `<h1 id="h">Shipping order</h1><p id="plan">Keep the release order visible.</p>${tail}`,
        ),
      );
      const root = await appendComment(served, "Keep the shipping order visible.", {
        anchor: nested
          ? { element: "patch", item: lineKey("app.py", "new", 'return "new"') }
          : { element: "plan" },
      });
      const page = await openPage(
        await browser.newPage({
          viewport: { width: 1600, height: 900 },
          reducedMotion: "reduce",
        }),
        served.url,
      );
      if (place === "margin") await markerFor(page, "plan").click();
      if (place === "panel") await openPanelThread(page, root);
      const reply = page.locator(
        {
          "a scroller at its end": "lf-diff .lf-page-thread .lf-thread-reply",
          margin: ".lf-margin-preview .lf-thread-reply",
          panel: ".lf-fp-field",
        }[place],
      );
      const editor = reply.locator("leaf-text");
      const around = () =>
        page.evaluate(() =>
          ["#tail", ".lf-margin-preview-close"].flatMap((selector) => {
            const box = document.querySelector(selector)?.getBoundingClientRect();
            return box?.height ? [[selector, box.left, box.top]] : [];
          }),
        );

      const words = "  Preserve this newer thought.\nIts spaces matter.  ";
      await writeField(editor, words);
      const held = await holdMatching(
        page,
        (request) =>
          (request.postDataJSON() as { kind?: string } | null)?.kind === "reply",
      );
      try {
        await page.keyboard.press("Enter");
        const first = await held.next();
        const { attempt } = first.request().postDataJSON() as { attempt: string };
        await rendered(page);
        if (nested) {
          await page
            .locator("#scroller")
            .evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
          await scrollSettled(page, "#scroller");
        }
        await expect(editor).toBeInViewport({ ratio: 1 });
        const before = await around();
        const replyTop = (await reply.boundingBox())!.y;
        await first.fulfill({
          status: 400,
          json: { ok: false, attempt, error: "refused before append", final: true },
        });
        await roundTrip(page);
        await consumeBrowserErrors(page, httpErrorConsole(400));
        await expect(editor).toHaveJSProperty("value", words);
        await rendered(page);
        // The refusal swaps the sent turn for the taller reply box. In a scroller at its
        // end, the engine's own scroll anchoring picks what holds: Chromium keeps the
        // scroller at its end and so the tail, Firefox keeps the reply box. Either keeps
        // in place something the user is reading or aiming at.
        const replyHeld =
          nested && Math.abs((await reply.boundingBox())!.y - replyTop) <= 0.5;
        if (!replyHeld) expect(await around()).toEqual(before);
        expect(
          await editor.evaluate(
            (el) =>
              el.getBoundingClientRect().height + 0.5 >=
              (el as HTMLElement & { naturalBlockSize: number }).naturalBlockSize,
          ),
        ).toBe(true);
        expect(await storedDraftText(page, `reply:${root}`)).toBe(words);

        // The first Enter only uncovers the words the refusal stands over, so nothing
        // is sent unseen.
        const cover = reply.locator(".lf-compose-error");
        await expect(cover).toContainText("refused before append");
        await editor.focus();
        await page.keyboard.press("Enter");
        await expect(cover).toBeHidden();
        expect(held.pending).toBe(0);
        await page.keyboard.press("Enter");
        await (await held.next()).continue();
        await roundTrip(page);
        const replies = (await served.readEvents()).filter((e) => e.kind === "reply");
        expect(replies).toHaveLength(1);
        expect(replies[0]).toMatchObject({ parent: root, text: words, attempt });
        await expect(editor).toHaveJSProperty("value", "");
      } finally {
        await held.release();
      }
    });
  });
