/** The anchored comment box's contents and recovery: the smallest message, pasted
 *  pictures and uploads, what Return and Shift+Return do, and Resume writing. */
import crypto from "node:crypto";
import { type Browser, devices, type Locator, type Page } from "playwright/test";
import type * as DraftsAnchoredCommentBox from "../../../in_page/drafts_anchored_comment_box.ts";
import type * as Focus from "../../../in_page/focus.ts";
import {
  anchoredComment,
  dispatchPaste,
  draftsOnServer,
  EDITOR_ROOTS,
  type EditorRootsWindow,
  openDevtools,
  openThreads,
  pageComment,
  panelField,
  pasteImage,
  pressKeys,
  selectionField,
  selectWords,
  storedDrafts,
  storedDraftText,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { QUESTION_PAGE } from "../../harness/pages.ts";
import { tokenColor } from "../../harness/rings.ts";
import { leafPage, LONG_PAGE, type ServeFixture } from "../../harness/serve.ts";
import {
  allowClipboard,
  availableCommands,
  compose,
  draftControl,
  expectPanelSays,
  holdMatching,
  openPage,
  PANEL,
  panelMenu,
  panelSettled,
  pressDraftControl,
  refuse,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  waitUntilReady,
} from "../../harness/waits.ts";
import { SEATED_QUESTION_PAGE } from "../threads/support.ts";
import {
  BOX,
  callOnActiveShadow,
  chooseCommentTarget,
  clearOfThePanel,
  composeWith,
  fieldPress,
  openSeatBox,
  pendingText,
  readCaret,
  SAMPLE_PNG,
  setCaret,
  solidPng,
  writeDraftElsewhere,
} from "./helpers.ts";

test.use({ watchShifts: false });

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const draftsAnchoredCommentBox = inPage<typeof DraftsAnchoredCommentBox>(
  "tests/in_page/drafts_anchored_comment_box.js",
);

const DESKTOP_CONTEXT = { viewport: { width: 1280, height: 720 } } as const;
const SAMPLE_PNG_HASH = crypto
  .createHash("sha256")
  .update(SAMPLE_PNG)
  .digest("hex")
  .slice(0, 16);

interface UploadFocusWindow extends EditorRootsWindow {
  uploadFocus?: Element | null;
  __said?: string[];
  clipboardBeforePasteTest?: ClipboardItems;
  pasteTestPicture?: Blob;
}

function glyphActionFace(control: Locator) {
  return control.evaluate((el) => {
    const face = getComputedStyle(el);
    const disc = getComputedStyle(el, "::before");
    return {
      press: face.backgroundColor,
      glyph: face.color,
      disc: disc.backgroundColor,
    };
  });
}

async function pictureUploading(page: Page, serve: ServeFixture) {
  const served = await serve(LONG_PAGE);
  const held = await holdMatching(page, () => true, "**/api/media");
  await openPage(page, served.url);
  await compose(page, "#p3");
  const box = page.locator(BOX);
  await dispatchPaste(box, SAMPLE_PNG);
  const uploadRoute = await held.next();
  return { box, held, uploadRoute };
}

async function captureFocusAndScroll(page: Page): Promise<number> {
  return page.evaluate(() => {
    (window as UploadFocusWindow).uploadFocus = document.activeElement;
    return scrollY;
  });
}

async function expectSameFocusAndScroll(page: Page, before: number): Promise<void> {
  expect(await page.evaluate(() => scrollY)).toBe(before);
  expect(
    await page.evaluate(
      () => document.activeElement === (window as UploadFocusWindow).uploadFocus,
    ),
  ).toBe(true);
}

async function suggest(page: Page): Promise<void> {
  const box = page.locator(".lf-anchored-comment-box");
  await box.getByRole("button", { name: "Other responses", exact: true }).click();
  await box.getByRole("button", { name: "Suggest", exact: true }).click();
  await expect(box.locator(BOX)).toBeFocused();
}

async function serveRemovedBox(browser: Browser, serve: ServeFixture) {
  const edited =
    '<lf-draft id="editable"><pre>Initial words</pre></lf-draft>' +
    "<p>The rest of the page.</p>";
  const source = leafPage("Removed box", `<h1 id="top">Removed box</h1>${edited}`);
  const served = await serve(source);
  const context = await browser.newContext(DESKTOP_CONTEXT);
  const first = await openPage(await context.newPage(), served.baseUrl);
  await writeField(await pageComment(first), "A page-wide thought.");
  await first.keyboard.press("Escape");
  await first.locator('#editable [data-lf-draft-action="edit"]').click();
  await writeField(first.locator("#editable .lf-draft-edit"), "An unsent edit.");
  await storedDrafts(first);
  await served.publish(
    2,
    source.replace(edited, "<p>The rest of the page.</p>"),
    "cut",
  );
  const next = await openPage(await context.newPage(), served.baseUrl);
  await expect(next.locator("#editable")).toHaveCount(0);
  return next;
}

test.describe("single-space message content with shift watch", () => {
  test.use({ watchShifts: true });

  test("a single space is message content in every comment box", async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE, { comments: 1 });
    await openPage(page, served.url);
    for (const boxKind of ["reply", "general", "anchored-comment-box"] as const) {
      let surface: Locator;
      if (boxKind === "anchored-comment-box") {
        await selectWords(page, "#p0");
        await expect(page.locator(BOX)).toBeVisible();
        await page.keyboard.press("c");
        surface = page.locator(".lf-anchored-comment-box-draft");
      } else if (boxKind === "general") {
        await pageComment(page);
        surface = page.locator(".lf-fp-field");
      } else {
        await openThreads(page);
        await page.locator(".lf-fp-thread").first().click();
        await panelSettled(page, true, "thread");
        surface = page.locator(".lf-fp-field");
      }
      const field = surface.locator("leaf-text");
      const send = surface.locator(".lf-compose-submit");
      await writeField(field, " ");
      await expect(send).toHaveAttribute("aria-disabled", "false");
      await expect(send).toHaveCSS("color", await tokenColor(page, "--lf-ok-ink"));
      if (boxKind !== "anchored-comment-box") {
        await sending(page, `the ${boxKind} message`, () =>
          field.press("ControlOrMeta+Enter"),
        );
      } else {
        const face = await glyphActionFace(send);
        expect(face.press).toBe("rgba(0, 0, 0, 0)");
        expect(face.disc).toBe("rgba(0, 0, 0, 0)");
        await send.hover();
        const hovered = await glyphActionFace(send);
        expect(hovered.press).toBe("rgba(0, 0, 0, 0)");
        expect(hovered.disc).toBe(await tokenColor(page, "--lf-ok-tint"));
        await sending(page, `the ${boxKind} message`, () => send.click());
      }
      const messages = (await served.readEvents()).filter(
        (event) => event.kind === "comment" || event.kind === "reply",
      );
      expect(messages.at(-1)!["text"]).toBe(" ");
    }
  });
});

test("a caret moving in a comment field moves what keys read of it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Caret", '<h1>Caret</h1>\n<p id="first">A paragraph.</p>'),
  );
  await openPage(page, served.url);
  const field = page.locator(BOX);
  await page.locator("#first").click({ modifiers: ["Alt"] });
  await writeField(field, "abc def");
  await draftsAnchoredCommentBox.call("countCaretReads", field);
  const typed = await draftsAnchoredCommentBox.call("caretReads", page);
  await page.keyboard.press("ArrowLeft");
  const stepped = await draftsAnchoredCommentBox.call("caretReads", page);
  await page.keyboard.press("Home");
  const finalReads = await draftsAnchoredCommentBox.call("caretReads", page);
  expect(typed).toBeLessThan(stepped);
  expect(stepped).toBeLessThan(finalReads);
});

test(
  "words typed over formatted words replace them",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    await page.addInitScript(EDITOR_ROOTS);
    await openPage(page, served.url);
    const box = await pageComment(page);
    await page.keyboard.type("aa **bold** zz");
    const handle = await box.elementHandle();
    try {
      await page.waitForFunction(
        (el) =>
          Boolean(
            (window as UploadFocusWindow).editorRoots
              ?.get(el!)
              ?.querySelector(".cm-content strong"),
          ),
        handle,
      );
    } finally {
      await handle?.dispose();
    }
    const puts = [
      (text: string) => page.keyboard.type(text),
      (text: string) => page.keyboard.insertText(text),
    ];
    const selections: readonly (readonly string[])[] = [
      ["ControlOrMeta+a"],
      ["End", ...Array.from({ length: 5 }, () => "Shift+ArrowLeft")],
    ];
    for (const put of puts) {
      for (const keys of selections) {
        await pressKeys(page, ...keys);
        await put("Q");
        await expect(box).toHaveJSProperty(
          "value",
          keys.length === 1 ? "Q" : "aa **boldQ",
        );
        await page.keyboard.press("ControlOrMeta+z");
        await expect(box).toHaveJSProperty("value", "aa **bold** zz");
      }
    }
  },
);

test("a draft the chrome stands down says so and keeps an address", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const kept = "Half a sentence, and then the panel.";

  expect("writing.resume" in (await availableCommands(page))).toBe(false);

  await composeWith(page, "#p3", kept);
  expect(await pendingText(page)).not.toBe("");

  const putAway = async (gesture: () => Promise<unknown>) => {
    await gesture();
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
    expect(await pendingText(page)).toBe("");
    await expectPanelSays(page, "Draft kept");
    const resume = fieldPress(page);
    await expect(resume.locator(".lf-compose-press-word")).toHaveText("Resume writing");
    await expect(resume.locator("kbd")).toHaveText(["g", "i"]);
    expect("writing.resume" in (await availableCommands(page))).toBe(true);
    return resume;
  };

  const cameBack = async () => {
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
    await expect(page.locator(BOX)).toBeFocused();
    await expect(page.locator(BOX)).toHaveJSProperty("value", kept);
    expect(await pendingText(page)).not.toBe("");
  };

  await (await putAway(() => openThreads(page))).click();
  await cameBack();
  await putAway(() => page.keyboard.press("Escape"));
  await pressKeys(page, "g", "i");
  await cameBack();
  // Sent, the words are no longer kept, though the new thread's reply box is a place
  // to write in.
  await sending(page, "the resumed comment", () => page.keyboard.press("Enter"));
  await expectPanelSays(page, "Draft kept", false);
});

test("picture paste belongs to the anchored comment box, not the shared text field", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Paste ownership",
      '<h1>Paste ownership</h1><p id="passage">Comment on this passage.</p>' +
        '<lf-draft id="text-only"><pre>Keep WORD tail</pre></lf-draft>',
    ),
  );
  await openPage(page, served.url);
  await allowClipboard(page.context());
  await page.evaluate(async (encoded) => {
    const win = window as UploadFocusWindow;
    win.clipboardBeforePasteTest = await navigator.clipboard.read();
    const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    win.pasteTestPicture = new Blob([bytes], { type: "image/png" });
  }, SAMPLE_PNG.toString("base64"));

  const paste = async (box: Locator, text: string | null, picture: boolean) => {
    await box.focus();
    await setCaret(box, 5, 9);
    await page.evaluate(
      async ([words, includePicture]: readonly [string | null, boolean]) => {
        const payload: Record<string, Blob> = {};
        if (words !== null) {
          payload["text/plain"] = new Blob([words], { type: "text/plain" });
        }
        if (includePicture) {
          payload["image/png"] = (window as UploadFocusWindow).pasteTestPicture!;
        }
        await navigator.clipboard.write([new ClipboardItem(payload)]);
      },
      [text, picture] as const,
    );
    await page.keyboard.press("ControlOrMeta+v");
  };

  try {
    await draftControl(page, "edit", "text-only").click();
    const editor = page.locator("#text-only leaf-text");
    for (const [text, picture, expected] of [
      ["Pasted words", false, "Keep Pasted words tail"],
      ["Pasted words", true, "Keep Pasted words tail"],
      [null, true, "Keep  tail"],
    ] as const) {
      await writeField(editor, "Keep WORD tail");
      await paste(editor, text, picture);
      await expect(editor).toHaveJSProperty("value", expected);
    }
    await pressDraftControl(page, "cancel", "text-only");

    await compose(page, "#passage");
    const anchoredBox = page.locator(BOX);
    await writeField(anchoredBox, "Keep WORD tail");
    const uploaded = page.waitForResponse((response) =>
      response.url().endsWith("/api/media"),
    );
    await paste(anchoredBox, "Pasted words", true);
    await uploaded;
    await expect(page.locator(".lf-compose-media img")).toHaveCount(1);
    await expect(anchoredBox).toHaveJSProperty("value", "Keep WORD tail");

    await page.keyboard.press("Escape");
    await draftControl(page, "edit", "text-only").click();
    await writeField(editor, "A later document edit");
    await pressDraftControl(page, "cancel", "text-only");
    await compose(page, "#passage");
    await page.getByRole("button", { name: "Remove image", exact: true }).click();
    await expect(page.locator(".lf-compose-media img")).toHaveCount(0);
    await page.locator("h1").click();
    await pressKeys(page, "g", "i");
    await expect(anchoredBox).toBeFocused();
    await expect(anchoredBox).toHaveJSProperty("value", "Keep WORD tail");
  } finally {
    await page.evaluate(async () => {
      const previous = (window as UploadFocusWindow).clipboardBeforePasteTest ?? [];
      if (previous.length) await navigator.clipboard.write(previous);
      else await navigator.clipboard.writeText("");
    });
  }
});

for (const leave of [false, true] as const) {
  test(`image upload completion preserves the reader's focus and scroll (leave=${leave})`, async ({
    page,
    serve,
  }) => {
    const { box, held, uploadRoute } = await pictureUploading(page, serve);
    await expect(box).toHaveAttribute("aria-busy", "true");
    await expect(box).toBeFocused();
    if (leave) {
      await page.keyboard.press("Tab");
      await expect(box).not.toBeFocused();
      await page.mouse.move(100, 500);
      await page.mouse.wheel(0, 1000);
      await page.waitForFunction(() => scrollY > 800);
      await scrollSettled(page);
    }
    const before = await captureFocusAndScroll(page);
    await uploadRoute.continue();
    await held.release();
    await expect(box).not.toHaveAttribute("aria-busy", "true");
    await expect(page.locator(".lf-compose-media img")).toHaveCount(1);
    await expectSameFocusAndScroll(page, before);
  });
}

test("the page settles only once the uploaded picture stands in the shelf", async ({
  page,
  serve,
}) => {
  const { held, uploadRoute } = await pictureUploading(page, serve);
  const uploaded = page.waitForResponse(
    (response) => response.request() === uploadRoute.request(),
  );
  await uploadRoute.continue();
  await uploaded;
  await held.release();
  await rendered(page);
  // One-time reads right after rendered(): upload belongs to paste rendering.
  const shelf = page.locator(".lf-compose-media img");
  expect(await shelf.count()).toBe(1);
  expect(await shelf.getAttribute("src")).toContain("/media/");
});

test("a picture that finishes uploading joins the words typed since its paste", async ({
  page,
  serve,
}) => {
  const { box, held, uploadRoute } = await pictureUploading(page, serve);
  await expect(box).toBeFocused();
  await page.keyboard.type("Ely");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await uploadRoute.continue();
  await held.release();
  await expect(box).not.toHaveAttribute("aria-busy", "true");
  await expect(page.locator(".lf-compose-media img")).toHaveCount(1);
  await page.keyboard.type("ar");
  await expect(box).toHaveJSProperty("value", "Early");
});

/** `t` on from a draft closes its box; the picture joins the draft, which `t` finds
 *  again with it. */
test("a picture still uploading joins a draft the thread walk passed", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, {
    events: [anchoredComment("p1", "Paragraph 1.")],
  });
  const held = await holdMatching(page, () => true, "**/api/media");
  await openPage(page, served.url);
  await composeWith(page, "#p3", "Kept");
  await dispatchPaste(page.locator(BOX), SAMPLE_PNG);
  const uploadRoute = await held.next();
  const draft = page.locator("#lf-anchored-comment-box-draft .lf-compose-field");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.locator("h1").click();
  await page.keyboard.press("t");
  await page.keyboard.press("t");
  await expect(draft).toBeFocused();
  await page.keyboard.press("t");
  await expect(page.locator(".lf-margin-preview .lf-page-thread")).toBeFocused();
  await expect(draft).toHaveCount(0);
  await uploadRoute.continue();
  await held.release();
  await expect
    .poll(
      async () =>
        Object.values(await draftsOnServer(page)).some((kept) =>
          kept?.text?.includes("![Attached image]"),
        ),
      { message: "the picture never reached its draft" },
    )
    .toBe(true);
  await page.keyboard.press("t");
  await expect(draft).toBeFocused();
  await expect(page.locator(".lf-compose-media img")).toHaveCount(1);
});

test("pictures uploading for two passages each join their own comment", async ({
  page,
  serve,
}) => {
  const { box, held, uploadRoute: firstRoute } = await pictureUploading(page, serve);
  await composeWith(page, "#p1", "Instead");
  await dispatchPaste(box, solidPng(40, 30, [64, 128, 255]));
  const secondRoute = await held.next();
  const shelf = page.locator(".lf-compose-media img");
  await secondRoute.continue();
  await expect(box).not.toHaveAttribute("aria-busy", "true");
  await expect(shelf).toHaveCount(1);
  const seconds = (await shelf.getAttribute("src"))!;
  await firstRoute.continue();
  await held.release();

  let stored: string[] = [];
  await expect
    .poll(
      async () => {
        stored = Object.values(await draftsOnServer(page)).map((d) => d?.text ?? "");
        return stored.filter((text) => text.includes("![Attached image]")).length;
      },
      { message: "a picture never reached its draft" },
    )
    .toBe(2);
  expect(stored.map((text) => text.split("![")[0]!.trim()).sort()).toEqual([
    "",
    "Instead",
  ]);
  await expect(shelf).toHaveCount(1);
  await expect(shelf).toHaveAttribute("src", seconds);
  await compose(page, "#p3");
  await expect(shelf).toHaveCount(1);
  await expect(shelf).not.toHaveAttribute("src", seconds);
  await expect(box).toHaveJSProperty("value", "");
});

for (const [label, through] of [
  ["closed", null],
  ["another-passage", "#p1"],
] as const) {
  test(`a box opened again while its picture uploads is as it was (${label})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    await openPage(page, served.url);
    await composeWith(page, "#p3", "Kept");
    const box = page.locator(BOX);
    const held = await holdMatching(page, () => true, "**/api/media");
    await dispatchPaste(box, SAMPLE_PNG);
    const uploadRoute = await held.next();
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-anchored-comment-box-draft")).toHaveCount(0);
    if (through) await compose(page, through);
    await compose(page, "#p3");
    await expect(box).toHaveJSProperty("value", "Kept");
    await expect(box).toHaveAttribute("aria-busy", "true");
    // The editor undoes words together only when they come within half a second of each
    // other, and a slow machine takes longer to land the picture between them.
    await page.clock.setFixedTime(Date.now());
    await page.keyboard.insertText(" early");
    await expect(box).toHaveJSProperty("value", "Kept early");
    await uploadRoute.continue();
    await held.release();
    const shelf = page.locator(".lf-compose-media img");
    await expect(shelf).toHaveCount(1);
    await expect(box).not.toHaveAttribute("aria-busy", "true");
    await page.keyboard.insertText(" words");
    await expect(box).toHaveJSProperty("value", "Kept early words");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(box).toHaveJSProperty("value", "Kept");
    await expect(shelf).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(shelf).toHaveCount(0);
    await expect(box).toHaveJSProperty("value", "Kept");
  });
}

test("a picture landing in a closed box is a draft that opens again", async ({
  page,
  serve,
}) => {
  const { box, held, uploadRoute } = await pictureUploading(page, serve);
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toHaveCount(0);
  await uploadRoute.continue();
  await held.release();
  await expect(page.locator('.lf-margin-face[data-lf-kinds="draft"]')).toHaveCount(1);
  await openThreads(page);
  const row = page.locator(".lf-fp-draft");
  await expect(row).toHaveCount(1);
  await expect(row).not.toContainText("The page");
  await row.click();
  const shelf = page.locator(".lf-anchored-comment-box .lf-compose-media img");
  await expect(shelf).toHaveCount(1);
  await expect(box).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(shelf).toHaveCount(0);
  await pressKeys(page, "g", "i");
  await expect(shelf).toHaveCount(1);
  await storedDrafts(page);
  await page.reload();
  await waitUntilReady(page);
  await expect(shelf).toHaveCount(1);
});

test("a new comment on a passage undoes nothing of the one sent", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const box = page.locator(BOX);
  await chooseCommentTarget(page, "#p3");
  await writeField(box, "Taken out");
  await pressKeys(page, "ControlOrMeta+a", "Backspace");
  await pasteImage(box, SAMPLE_PNG);
  await sending(page, "the comment", () => page.keyboard.press("Enter"));
  await chooseCommentTarget(page, "#p3");
  await pressKeys(page, "ControlOrMeta+z", "ControlOrMeta+z", "End");
  await page.keyboard.type("x");
  await expect(box).toHaveJSProperty("value", "x");
  await expect(page.locator(".lf-compose-media img")).toHaveCount(0);
});

test("a pasted image is a whole draft and leaves with the send that took it", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const imageMarkdown = `![Attached image](/media/${SAMPLE_PNG_HASH}.40x30.png)`;
  await compose(page, "#p3");
  await pasteImage(page.locator(BOX), SAMPLE_PNG);
  const shelf = page.locator(".lf-anchored-comment-box-draft .lf-compose-media");
  await expect(shelf.locator("img")).toBeVisible();

  await openThreads(page);
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
  await expectPanelSays(page, "Draft kept");
  expect("writing.resume" in (await availableCommands(page))).toBe(true);
  await pressKeys(page, "g", "i");
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  await expect(page.locator(BOX)).toHaveJSProperty("value", "");
  await expect(shelf.locator("img")).toBeVisible();

  await page.evaluate(() => {
    const el = document.querySelector(".lf-live")!;
    const win = window as UploadFocusWindow;
    win.__said = [];
    new MutationObserver(() => {
      win.__said!.push(el.textContent ?? "");
    }).observe(el, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  await sending(page, "the image-only comment", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
  expect((await served.readEvents()).at(-1)!["text"]).toBe(imageMarkdown);
  const said = await page.evaluate(() => (window as UploadFocusWindow).__said ?? []);
  expect(said.filter((words) => words.includes("Draft kept"))).toEqual([]);
  await expectPanelSays(page, "Draft kept", false);

  const typed = "A second comment, and no image with it.";
  await composeWith(page, "#p5", typed);
  await expect(shelf).toBeHidden();
  await sending(page, "the second comment", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  expect((await served.readEvents()).at(-1)!["text"]).toBe(typed);
});

for (const leave of ["comment", "escape", "press away", "other words"] as const) {
  test(`a suggestion nobody changed leaves the passage free for a comment (${leave})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    await openPage(page, served.url);
    const field = page.locator(BOX);
    const p3Words = ((await page.locator("#p3").textContent()) ?? "").trim();
    expect(p3Words).not.toBe("");

    await compose(page, "#p3");
    await suggest(page);
    await expect(field).toHaveJSProperty("value", p3Words);

    if (leave === "comment") {
      await page.keyboard.press("Tab");
      await expect(page.locator(".lf-anchored-comment-box-suggest")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(field).toHaveAttribute("placeholder", /^Comment/);
      expect(await field.evaluate((el) => (el as HTMLTextAreaElement).value)).toBe("");
      await expect(field).toBeFocused();
      await page.keyboard.press("Escape");
    } else if (leave === "escape") {
      await page.keyboard.press("Escape");
    } else if (leave === "press away") {
      await page.locator("h1").first().click();
    } else {
      await selectWords(page, "#p5");
      await expect(field).toHaveAttribute("placeholder", /^Comment/);
      await page.keyboard.press("Escape");
    }
    await expect(field).toBeHidden();

    await compose(page, "#p3");
    expect(await field.evaluate((el) => (el as HTMLTextAreaElement).value)).toBe("");
    await expect(field).toHaveAttribute("placeholder", /^Comment/);
    await expect(
      page
        .locator(".lf-anchored-comment-box")
        .getByRole("button", { name: "Other responses", exact: true }),
    ).toBeVisible();
    expect((await page.locator(".lf-live").textContent()) ?? "").not.toContain(
      "Draft kept",
    );
  });
}

test("a suggestion holding the user's words is kept", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const field = page.locator(BOX);
  await compose(page, "#p3");
  await suggest(page);
  await page.keyboard.press("End");
  await page.keyboard.type(" And more.");
  const changed = await field.evaluate((el) => (el as HTMLTextAreaElement).value);
  await page.keyboard.press("Escape");
  await expectPanelSays(page, "Draft kept");

  await composeWith(page, "#p5", "Written as a comment");
  await page.keyboard.press("Tab");
  await expect(page.locator(".lf-anchored-comment-box-suggest")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(field).toBeHidden();

  for (const [passage, words] of [
    ["#p3", changed],
    ["#p5", "Written as a comment"],
  ] as const) {
    await compose(page, passage);
    await expect(field).toHaveJSProperty("value", words);
    await expect(field).toHaveAttribute("placeholder", /^Replacement text/);
  }
});

test("resume writing does not steal go-to hint addresses", async ({ page, serve }) => {
  const source = leafPage(
    "Resume targets",
    '<h1 id="heading">Resume targets</h1>' +
      Array.from(
        { length: 30 },
        (_, index) => `<p><a id="link${index}" href="#heading">Jump ${index}</a></p>`,
      ).join(""),
  );
  const served = await serve(source);
  await openPage(page, served.url);
  await writeField(await pageComment(page), "A page-wide draft");
  await page.keyboard.press("Escape");
  await expect(panelField(page)).not.toBeFocused();
  await page.keyboard.press("g");
  await expect(page.locator(".lf-go-to-hint[data-lf-hint-code]").first()).toBeVisible();
  const labels = await page
    .locator(".lf-go-to-hint[data-lf-hint-code]")
    .evaluateAll((els) =>
      els.map((el) => (el as HTMLElement).dataset["lfHintCode"] ?? ""),
    );
  expect(labels.length).toBeGreaterThan(0);
  expect(labels.every((label) => !label.includes("i"))).toBe(true);
  await page.keyboard.press("i");
  const box = page.locator('.lf-fp-field leaf-text[name="comment"]');
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", "A page-wide draft");
});

test("resume writing returns to half a comment put away before another was sent", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const field = page.locator(BOX);
  await composeWith(page, "#p3", "The caption runs");
  await pressKeys(page, "Escape", "Escape");
  await expectPanelSays(page, "Draft kept");

  await composeWith(page, "#p5", "This line is good.");
  const held = await holdMatching(page, () => true);
  await pressKeys(page, "Enter");
  await expect(field).toHaveCount(0);
  for (const answered of [false, true]) {
    if (answered) {
      await held.release();
      await roundTrip(page);
    }
    await pressKeys(page, "Escape", "Escape", "g", "i");
    await expect(field).toBeFocused();
    await expect(field).toHaveJSProperty("value", "The caption runs");
  }
  await page.keyboard.type(" too long.");
  await sending(page, "the comment", () => pressKeys(page, "Enter"));
  expect(
    (await served.readEvents())
      .filter(({ kind }) => kind === "comment" || kind === "reply")
      .map((event) => [
        event.kind,
        event["text"],
        (event["anchor"] as { element?: string } | undefined)?.element,
      ]),
  ).toEqual([
    ["comment", "This line is good.", "p5"],
    ["comment", "The caption runs too long.", "p3"],
  ]);
});

test("resume writing keeps to the comment on its way while no other words wait", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await composeWith(page, "#p5", "This line is good.");
  const held = await holdMatching(page, () => true);
  await pressKeys(page, "Enter");
  await pressKeys(page, "Escape", "Escape", "g", "i");
  const reply = page.locator("leaf-text:focus");
  await expect(reply).toHaveAttribute("aria-label", /Reply/);
  await expect(reply).toHaveJSProperty("value", "");
  await held.release();
  await roundTrip(page);
});

test("resume writing is available as a touch action in the menu", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName === "firefox", "Playwright's Firefox emulates no mobile touch");
  const served = await serve(LONG_PAGE);
  const touch = await openPage(
    await browser.newPage({
      isMobile: true,
      hasTouch: true,
      viewport: { width: 390, height: 844 },
    }),
    served.url,
  );
  const general = await pageComment(touch);
  await writeField(general, "A touch draft");
  await touch.keyboard.press("Escape");
  await expect(general).not.toBeFocused();
  const nav = await panelMenu(touch);
  await nav.locator('.lf-fp-item[data-lf-row="command:writing.resume"]').click();
  await expect(general).toBeFocused();
  await expect(general).toHaveJSProperty("value", "A touch draft");
});

test(
  "delete on an iPhone takes back a return",
  { tag: "@webkit" },
  async ({ browser, browserName, serve }) => {
    test.skip(browserName === "firefox", "Playwright's Firefox emulates no phone");
    const served = await serve(LONG_PAGE);
    const { defaultBrowserType: _, ...iphoneOptions } = devices["iPhone 15"];
    const page = await openPage(await browser.newPage(iphoneOptions), served.url);
    const field = await pageComment(page);
    await page.keyboard.type("Ask Tom first");
    await page.keyboard.press("Enter");
    await expect(field).toHaveJSProperty("value", "Ask Tom first\n");
    await page.keyboard.press("Backspace");
    await expect(field).toHaveJSProperty("value", "Ask Tom first");
    await page.keyboard.type(".");
    await expect(field).toHaveJSProperty("value", "Ask Tom first.");
  },
);

for (const press of ["the words", "the label"] as const)
  test(
    `words written first go along to what the user then selects on a phone, by a tap on ${press}`,
    { tag: "@webkit" },
    async ({ browser, browserName, serve }) => {
      test.skip(browserName === "firefox", "Playwright's Firefox emulates no phone");
      const served = await serve(
        leafPage("Foot", '<h1>Foot</h1><p id="p">The peas are ready to go out.</p>'),
      );
      const page = await openPage(
        await browser.newPage({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        }),
        served.url,
      );
      const words = page.locator('.lf-fp-field leaf-text[name="comment"]');
      await words.tap();
      await page.keyboard.type("Are they?");
      await page.evaluate(() => {
        (document.activeElement as HTMLElement).blur();
        const text = document.querySelector("#p")!.firstChild!;
        getSelection()!.setBaseAndExtent(text, 4, text, 8);
      });
      const label = page.locator(".lf-fp-mode");
      await expect(label).toHaveText("Selection");
      await (press === "the words" ? words : label).tap();
      const box = page.locator(".lf-anchored-comment-box");
      await expect(box.locator("leaf-text")).toBeFocused();
      await expect(box.locator("leaf-text")).toHaveJSProperty("value", "Are they?");
      await expect(box.locator(".lf-comment-about-place")).toHaveText("“peas”");
      await box.getByRole("button", { name: "Comment on the page instead" }).tap();
      await expect(box).toBeHidden();
      await expect(words).toBeFocused();
      await expect(words).toHaveJSProperty("value", "Are they?");
    },
  );

for (const [label, folded] of [
  ["row", false],
  ["folded", true],
] as const) {
  test(
    `typing beside the panel keeps a phone's page still (${label})`,
    { tag: "@webkit" },
    async ({ browser, browserName, serve }) => {
      test.skip(browserName === "firefox", "Playwright's Firefox emulates no phone");
      const words =
        "Leaf keeps the page still while a person reads and writes on it. ".repeat(4);
      const source = leafPage(
        "Foot",
        Array.from({ length: 30 }, (_, n) => `<p id="p-${n}">${words}</p>`).join(""),
      );
      const served = await serve(source);
      const page = await openPage(
        await browser.newPage({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        }),
        served.url,
      );
      const panel = page.locator(PANEL);
      if (folded) {
        await page.keyboard.press(".");
        await expect(panel).toHaveAttribute("data-lf-rest", "mark");
      }
      await page.evaluate(() => {
        const text = document.querySelector("#p-12")!.firstChild!;
        const range = document.createRange();
        range.setStart(text, 0);
        range.setEnd(text, 14);
        scrollBy({
          top: range.getBoundingClientRect().bottom - innerHeight + 8,
          behavior: "instant",
        });
      });
      await rendered(page);
      await scrollSettled(page);
      await page.evaluate(() => {
        const text = document.querySelector("#p-12")!.firstChild!;
        getSelection()!.setBaseAndExtent(text, 0, text, 14);
      });
      if (folded) {
        await page.keyboard.press("c");
      } else {
        await selectionField(page).tap();
      }
      const field = page.locator(".lf-anchored-comment-box leaf-text");
      await expect(field).toBeFocused();
      await rendered(page);
      // The box opens partly under the row, which folds to its icon rather than stand
      // over the field the user types in (panel/keys.ts, `giveWay`).
      await expect(panel).toHaveAttribute("data-lf-rest", "mark");
      const opened = await page.evaluate(() => scrollY);
      await page.keyboard.type("W");
      await rendered(page);
      await scrollSettled(page);
      expect((await page.evaluate(() => scrollY)) - opened).toBe(0);
      await page.keyboard.type("hy does this line hold so many words here");
      await rendered(page);
      await scrollSettled(page);
      const after = (await page.evaluate(() => scrollY)) - opened;
      expect(after).toBeGreaterThanOrEqual(0);
      expect(after).toBeLessThanOrEqual(70);
      await expect(panel).toHaveAttribute("data-lf-rest", "mark");
      await expect(field).toBeFocused();
    },
  );
}

for (const hiddenTab of [false, true] as const) {
  test(`resume writing reveals page editor from a covering panel and keeps Back (hiddenTab=${hiddenTab})`, async ({
    page,
    serve,
  }) => {
    const writing =
      '<details id="fold" open><summary>Editable content</summary>' +
      '<lf-draft id="editable"><pre>Initial words</pre></lf-draft></details>';
    const reading =
      '<div style="height:2200px"></div><h2 id="elsewhere">Elsewhere</h2>' +
      "<p>Keep this reading position.</p>";
    const body = hiddenTab
      ? `<lf-tabs id="views"><lf-tab id="writing-view" label="Writing">${writing}<div style="height:3300px"></div></lf-tab>` +
        `<lf-tab id="reading-view" label="Reading">${reading}</lf-tab></lf-tabs>`
      : writing + reading;
    const served = await serve(
      leafPage("Resume travel", `<h1 id="top">Resume travel</h1>${body}`),
    );
    await openPage(page, served.url);
    await page.locator('#editable [data-lf-draft-action="edit"]').click();
    const edit = page.locator("#editable .lf-draft-edit");
    await writeField(edit, "Last edit");
    await pressKeys(page, "Home", "ArrowRight");
    await page.locator("#fold > summary").focus();
    await page.keyboard.press("Enter");
    if (hiddenTab) {
      await page.getByRole("tab", { name: "Reading", exact: true }).focus();
      await page.keyboard.press("Enter");
    }
    await resized(page, 390, 844);
    // A key ends the hold on the fold just pressed, which would undo a script's scroll.
    await page.keyboard.press("Shift");
    await page.locator("#elsewhere").scrollIntoViewIfNeeded();
    await scrollSettled(page);
    await expect(page.locator("#elsewhere")).toBeInViewport();
    const sourceEntry = await page.evaluate(
      () => window.navigation?.currentEntry?.key ?? null,
    );
    expect(sourceEntry).toBeTruthy();
    await pressKeys(page, "g", "Shift+t");
    await expect(page.locator(PANEL)).toHaveAttribute("data-lf-open", "threads");
    await pressKeys(page, "g", "i");
    if (hiddenTab) {
      await expect(page.locator("#writing-view")).toBeVisible();
      const firstView = await draftsAnchoredCommentBox.call(
        "againstBand",
        page.locator("#editable"),
      );
      expect(firstView.top).toBeGreaterThanOrEqual(firstView.low);
      expect(firstView.bottom).toBeLessThanOrEqual(firstView.high);
    }
    await expect(edit).toBeFocused();
    expect(await clearOfThePanel(page, edit)).toBe(true);
    await expect(edit).toHaveJSProperty("value", "Last edit");
    expect((await readCaret(edit))[0]).toBe(1);
    await page.goBack();
    await scrollSettled(page);
    await expect(page.locator("#elsewhere")).toBeInViewport();
    const returnedEntry = await page.evaluate(
      () => window.navigation?.currentEntry?.key ?? null,
    );
    expect(returnedEntry).toBeTruthy();
    expect(returnedEntry).toBe(sourceEntry);

    await pressKeys(page, "g", "i");
    await expect(edit).toBeFocused();
    await edit.press("ControlOrMeta+a");
    await edit.press("Backspace");
    await page.locator("#fold > summary").focus();
    if (hiddenTab) {
      await page.getByRole("tab", { name: "Reading", exact: true }).focus();
      await page.keyboard.press("Enter");
    }
    await page.locator("#elsewhere").scrollIntoViewIfNeeded();
    await pressKeys(page, "g", "i");
    await expect(edit).toBeFocused();
    await expect(edit).toHaveJSProperty("value", "");
  });
}

test("resume writing beside the window's side leaves the page still", async ({
  page,
  serve,
}) => {
  const prose = Array.from(
    { length: 30 },
    (_, index) =>
      `<p>Paragraph ${index} of the page, long enough to wrap across the column so ` +
      "the page reads as prose and scrolls well past the window.</p>",
  ).join("");
  const served = await serve(
    leafPage(
      "Resume beside the side",
      `${prose}<h2 id="head">The part with the draft</h2>` +
        `<p id="target">The paragraph the draft is about.</p>${prose}`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.evaluate(() => {
    scrollBy({
      top: document.querySelector("#head")!.getBoundingClientRect().top - 125,
      behavior: "instant",
    });
  });
  await page.keyboard.down("Alt");
  await page.locator("#target").click();
  await page.keyboard.up("Alt");
  const field = page.locator(BOX);
  await expect(field).toBeFocused();
  await page.keyboard.type(
    "These work, so keep them and cut the options further from them, " +
      "and the ones beside them too",
  );
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("but riff a bit more from here");
  await page.keyboard.press("Escape");
  await expect(field).toBeHidden();
  await rendered(page);
  const before = await page.evaluate(() => scrollY);
  await pressKeys(page, "g", "i");
  await expect(field).toBeFocused();
  await rendered(page);
  const reading = await page.evaluate(() => {
    const control = document.querySelector(".lf-response-control")!;
    const rect = control.getBoundingClientRect();
    const target = document.querySelector("#target")!.getBoundingClientRect();
    return {
      y: scrollY,
      gap: document.documentElement.clientWidth - rect.right,
      room: Number.parseFloat(getComputedStyle(control).scrollMarginRight),
      target: target.top > 0 && target.bottom < innerHeight,
    };
  });
  expect(reading.gap).toBeLessThan(reading.room);
  expect(reading.target).toBe(true);
  expect(reading.y).toBe(before);
});

test("resume writing opens words whose box is gone as a comment on the page", async ({
  browser,
  serve,
}) => {
  const next = await serveRemovedBox(browser, serve);
  await next.locator("body").focus();
  await pressKeys(next, "g", "i");
  const box = next.locator('.lf-fp-field leaf-text[name="comment"]');
  const joined = "A page-wide thought.\n\nAn unsent edit.";
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", joined);
  expect(await readCaret(box)).toEqual([joined.length, joined.length]);
  await expect(next.locator(".lf-live")).toHaveText(
    "Draft moved to the page’s comment box",
  );
  expect(await storedDraftText(next, "widget:edit:editable")).toBeNull();
  expect(await storedDraftText(next, "general")).toBe(joined);
});

test("words whose box is gone join what another device wrote on the page", async ({
  browser,
  serve,
}) => {
  const next = await serveRemovedBox(browser, serve);
  await next.route("**/api/drafts", refuse);
  const elsewhere = "Words another device wrote here.";
  await writeDraftElsewhere(next, "general", elsewhere);

  await next.locator("body").focus();
  await pressKeys(next, "g", "i");
  const box = next.locator('.lf-fp-field leaf-text[name="comment"]');
  const joined = `${elsewhere}\n\nA page-wide thought.\n\nAn unsent edit.`;
  await expect(box).toHaveJSProperty("value", joined);
  expect(await storedDraftText(next, "general")).toBe(joined);
  expect(await storedDraftText(next, "widget:edit:editable")).toBeNull();
});

test("resume writing returns to an answer being written", async ({ page, serve }) => {
  const served = await serve(QUESTION_PAGE);
  await openPage(page, served.url);
  const field = page.locator("#jobs .lf-options-write leaf-text");
  await writeField(field, "An answer of mine.");
  await focusInPage.call("releaseFocus", page);
  await pressKeys(page, "g", "i");
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", "An answer of mine.");
  expect(await storedDraftText(page, "general")).toBeNull();
});

test("an older version leaves words whose box is missing where they are", async ({
  browser,
  serve,
}) => {
  const edited = '<lf-draft id="editable"><pre>Initial words</pre></lf-draft>';
  const older = leafPage("Added box", '<h1 id="top">Added box</h1><p>The page.</p>');
  const served = await serve(older);
  await served.publish(2, older.replace("<p>The page.</p>", edited), "add");
  const context = await browser.newContext(DESKTOP_CONTEXT);
  const first = await openPage(await context.newPage(), served.baseUrl);
  await first.locator('#editable [data-lf-draft-action="edit"]').click();
  await writeField(first.locator("#editable .lf-draft-edit"), "An unsent edit.");
  await storedDrafts(first);
  const pinned = await openPage(await context.newPage(), `${served.versionUrl(1)}&pin`);
  await expect(pinned.locator("#editable")).toHaveCount(0);

  await pinned.locator("body").focus();
  await pressKeys(pinned, "g", "i");
  await expectPanelSays(pinned, "Draft kept; can’t be edited on this version");
  expect(await storedDraftText(pinned, "widget:edit:editable")).toBe("An unsent edit.");
  expect(await storedDraftText(pinned, "general")).toBeNull();
});

test("a kept comment opens from a pin below another in its place", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Work",
      '<h1>Work</h1><section id="work"><h2 id="everyday">Everyday work</h2>' +
        "<p>What a day holds.</p></section>",
    ),
    {
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "A comment on this.",
          anchor: { element: "work" },
        },
      ],
    },
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await composeWith(page, "#everyday", "Which days?");
  await pressKeys(page, "Escape", "Escape");
  await page.reload();
  await waitUntilReady(page);
  const pin = page.locator('[data-lf-margin-for="everyday"] .lf-margin-marker');
  await expect(pin).toBeVisible();
  await rendered(page);
  await pin.hover();
  await page.mouse.down();
  await rendered(page);
  await rendered(page);
  await page.mouse.up();
  const editor = page.locator(".lf-anchored-comment-box leaf-text");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveJSProperty("value", "Which days?");
});

for (const keyboard of ["desktop", "touch", "android"] as const) {
  test(`anchored comment box Return edits or sends according to its keyboard (${keyboard})`, async ({
    browser,
    browserName,
    serve,
  }) => {
    if (keyboard !== "desktop") {
      test.skip(
        browserName === "firefox",
        "Playwright's Firefox emulates no mobile touch",
      );
    }
    const served = await serve(LONG_PAGE);
    const page = await openPage(
      await browser.newPage({
        viewport: { width: keyboard !== "desktop" ? 360 : 1280, height: 732 },
        isMobile: keyboard !== "desktop",
        hasTouch: keyboard !== "desktop",
        ...(keyboard === "android"
          ? {
              userAgent:
                "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 " +
                "(KHTML, like Gecko) Chrome/155.0.8059.12 Mobile Safari/537.36",
            }
          : {}),
      }),
      served.url,
    );
    const editor = await pageComment(page);
    await page.keyboard.type("First sentence.");
    await editor.press(keyboard === "desktop" ? "Shift+Enter" : "Enter");
    await expect(editor).toHaveJSProperty("value", "First sentence.\n");
    await page.keyboard.type("Second sentence.");
    const exact = "First sentence.\nSecond sentence.";
    await expect(editor).toHaveJSProperty("value", exact);
    expect(
      (await served.readEvents()).filter((event) => event.kind === "comment"),
    ).toEqual([]);
    await sending(page, "the complete multiline comment", () =>
      editor.press(keyboard === "desktop" ? "Enter" : "ControlOrMeta+Enter"),
    );
    const comments = (await served.readEvents()).filter(
      (event) => event.kind === "comment",
    );
    expect(comments.map((event) => event["text"])).toEqual([exact]);
  });
}

test("letters typed on returning to a box on Android stay in order", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(
    browserName !== "chromium",
    "Android's text input (EditContext) is Chromium's",
  );
  const served = await serve(LONG_PAGE);
  const page = await openPage(
    await browser.newPage({ ...devices["Pixel 7"] }),
    served.url,
  );
  const editor = await pageComment(page);
  await page.keyboard.type("Which days?");
  await expect(editor).toHaveJSProperty("value", "Which days?");
  await editor.evaluate((box) => (box as HTMLElement).blur());
  await rendered(page);
  await editor.evaluate((box) => (box as HTMLElement).focus());
  await page.keyboard.type(" And nights?");
  await expect(editor).toHaveJSProperty("value", "Which days? And nights?");
});

test("a placeholder keeps its label whole and off its actions", async ({
  browser,
  serve,
}) => {
  const served = await serve(SEATED_QUESTION_PAGE);
  const page = await openPage(
    await browser.newPage({ viewport: { width: 430, height: 700 } }),
    served.url,
  );
  const { box } = await openSeatBox(page, "#jobs");
  const shown = await box.locator(".lf-compose-placeholder").evaluate((hint) => {
    const boxRect = hint.getBoundingClientRect();
    const parts = [...hint.children].filter(
      (part) =>
        part.checkVisibility() && part.getBoundingClientRect().top < boxRect.bottom,
    );
    const actions = [...hint.closest(".lf-compose-field")!.children].filter(
      (node) =>
        node.matches("button") && node.checkVisibility({ opacityProperty: true }),
    );
    const overlaps = (a: DOMRect, b: DOMRect) =>
      a.left < b.right &&
      Math.min(a.right, boxRect.right) > b.left &&
      a.top < b.bottom &&
      a.bottom > b.top;
    return {
      parts: parts.map((part) => (part.textContent ?? "").replace(/\s+/g, " ").trim()),
      shortened: [...hint.querySelectorAll(".lf-compose-placeholder-words")].some(
        (words) => words.scrollWidth > words.clientWidth + 0.5,
      ),
      covers: parts.flatMap((part) =>
        actions
          .filter((action) =>
            overlaps(part.getBoundingClientRect(), action.getBoundingClientRect()),
          )
          .map((action) => action.getAttribute("aria-label")),
      ),
    };
  });
  expect(shown.shortened).toBe(false);
  expect(shown.parts.at(-1)).toBe("⏎");
  expect(shown.covers).toEqual([]);
});

test("markdown decoration keeps source editable", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const field = await pageComment(page);
  const source = "> - # Heading\n\n````\n```\nbody\n````\n\n**end**";
  await writeField(field, source);
  await expect(field).toHaveJSProperty("value", source);
  const cdp = await openDevtools(page);

  interface LineReading {
    readonly text: string;
    readonly heading: boolean;
    readonly syntax: string[];
    readonly shown: string[];
    readonly strong: string | undefined;
    readonly listed: boolean;
    readonly cells: string[];
  }

  const reading = (): Promise<LineReading[]> =>
    callOnActiveShadow<LineReading[]>(
      cdp,
      `function() {
        return [...this.querySelectorAll('.cm-line')].map(line => ({
          text: line.textContent,
          heading: line.classList.contains('lf-md-heading'),
          syntax: [...line.querySelectorAll('.lf-md-mark, .lf-md-unseen')].map(m => m.textContent),
          shown: [...line.querySelectorAll('.lf-md-mark')].map(m => m.textContent),
          strong: line.querySelector('strong')?.textContent,
          listed: getComputedStyle(line.closest('.lf-md-item') ?? line).display === 'list-item',
          cells: [...line.querySelectorAll(':scope > .lf-md-cell, :scope.lf-md-shows-source .lf-md-row-source')].map(c => c.textContent),
        }));
      }`,
    );

  try {
    let lines = await reading();
    expect(lines[0]!.heading && lines[0]!.text.includes("Heading")).toBe(true);
    expect(lines[3]!.text).toBe("```");
    expect(lines[3]!.syntax).toEqual([]);
    expect(lines[2]!.syntax).toEqual(["````"]);
    expect(lines[5]!.syntax).toEqual(["````"]);
    expect(lines.at(-1)!.strong).toBe("**end**");

    await pressKeys(page, "ControlOrMeta+Home", "ArrowRight");
    await page.keyboard.insertText("x");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(field).toHaveJSProperty("value", source);
    expect((await reading())[0]!.heading).toBe(true);

    await writeField(field, "- First");
    await field.press("Shift+Enter");
    await expect(field).toHaveJSProperty("value", "- First\n- ");
    lines = await reading();
    expect(lines).toHaveLength(2);
    expect(lines.every((line) => line.listed && line.shown.length === 0)).toBe(true);
    await field.press("ArrowLeft");
    expect((await reading()).at(-1)!.shown).toEqual(["- "]);
    await field.press("Shift+ArrowLeft");
    await page.keyboard.type("*");
    await expect(field).toHaveJSProperty("value", "- First\n* ");
    expect((await reading()).at(-1)!.shown).toEqual(["* "]);
    await field.press("ArrowRight");
    expect((await reading()).at(-1)!.listed).toBe(true);
    await page.keyboard.type("Carts");
    await expect(field).toHaveJSProperty("value", "- First\n* Carts");
    expect((await reading()).at(-1)!.listed).toBe(true);
    await field.press("ArrowLeft");
    await field.press("Backspace");
    await expect(field).toHaveJSProperty("value", "- First\n* Cars");
    await field.press("ControlOrMeta+z");
    await expect(field).toHaveJSProperty("value", "- First\n* Carts");

    await writeField(field, "| a | b |\n| - | - |\n| x | y |");
    await field.press("Shift+Enter");
    expect((await reading())[2]!.cells).toEqual(["| x", "| y"]);
    await page.keyboard.type("z");
    expect((await reading()).at(-1)!.cells).toEqual(["z"]);
  } finally {
    await cdp.detach();
  }
});

test("a long draft reopens where the user was in it", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE, { comments: 1 });
  await openPage(page, served.url);
  await resized(page, 1280, 700);
  await selectWords(page, "#p0");
  const field = page.locator(`.lf-anchored-comment-box ${BOX}`);
  await expect(field).toBeVisible();
  await page.keyboard.press("c");
  await expect(field).toBeFocused();
  await page.keyboard.insertText(
    Array.from({ length: 60 }, (_, n) => `Line ${n} of the draft.`).join("\n"),
  );
  await pressKeys(page, "ArrowUp", "ArrowUp", "ArrowUp");
  await scrollSettled(page);
  await rendered(page);
  const readStands = () =>
    field.evaluate((el) => {
      const ta = el as HTMLTextAreaElement;
      return [ta.selectionStart, ta.scrollTop, ta.value] as const;
    });
  const left = await readStands();
  expect(left[1]).toBeGreaterThan(0);

  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
  await pressKeys(page, "g", "i");
  await expect(field).toBeFocused();
  await scrollSettled(page);
  await rendered(page);
  expect(await readStands()).toEqual(left);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field).toHaveJSProperty("value", "");
});
