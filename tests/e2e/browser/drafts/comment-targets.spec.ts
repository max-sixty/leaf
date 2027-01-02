/** Which passage an unsent comment belongs to as the user selects, retargets, revisits
 *  or moves to another location, and where Threads, Margin, and Page Map list it. */
import type { Page } from "playwright/test";
import type * as DraftsCommentTargets from "../../../in_page/drafts_comment_targets.ts";
import {
  blurActive,
  openDevtools,
  openPanelThread,
  painted,
  pressKeys,
  selectionField,
  selectionText,
  selectWords,
  storedDrafts,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { HELD_WIDGET, HELD_WIDGET_MODULE, TARGETS_PAGE } from "../../harness/pages.ts";
import { tokenColor } from "../../harness/rings.ts";
import { leafPage, LONG_PAGE, type ServeFixture } from "../../harness/serve.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";
import {
  compose,
  draftControl,
  expectPanelSays,
  holdRoutes,
  openPage,
  rendered,
  resized,
  select,
  sending,
  told,
  waitUntilReady,
  wordBox,
} from "../../harness/waits.ts";
import {
  anchoredEvents,
  BOX,
  chooseCommentTarget,
  composeWith,
  heardDraft,
  withContext,
} from "./helpers.ts";
import { attachmentBoxes } from "./probes.ts";

interface TargetsWindow extends Window {
  heldSelectionEditor?: Element;
  heldFrames?: unknown[];
  holdFrames?: boolean;
  releaseFrames?: () => void;
}
type SubjectEl = HTMLElement & { show(words: string, key?: string): void };

test.use({ watchShifts: false });

const draftsCommentTargets = inPage<typeof DraftsCommentTargets>(
  "tests/in_page/drafts_comment_targets.js",
);
const DRAFT_SUBJECT_WIDGET = widgetFixture("draft-subject");
const DRAFT_SUBJECT_REGISTRY = JSON.stringify({
  "lf-draft-subject": {
    description: "A datum whose words can change.",
    attributes: {
      properties: { source: { type: "string" }, identified: { type: "boolean" } },
      required: ["id"],
    },
    content: "empty",
    inputs: {
      words: { contract: "text-document", source: "source", property: "value" },
    },
    example: '<lf-draft-subject id="example"></lf-draft-subject>',
  },
});

async function goToLink(page: Page, target: string) {
  await page.keyboard.press("g");
  const chip = page.locator(
    `.lf-go-to-hints .lf-go-to-hint[data-lf-hint-code][data-lf-go-to-kind="Link"][data-lf-go-to-target="${target}"]`,
  );
  await expect(chip).toHaveCount(1);
  await page.keyboard.type((await chip.getAttribute("data-lf-hint-code"))!);
}

const serveDatumSubject = (serve: ServeFixture, identified = false) =>
  serve(
    leafPage(
      "Datum draft",
      `<lf-draft-subject id="subject"${identified ? " identified" : ""}></lf-draft-subject>`,
    ),
    {
      files: {
        "page/registry.json": DRAFT_SUBJECT_REGISTRY,
        "page/widgets/lf-draft-subject.js": DRAFT_SUBJECT_WIDGET,
      },
    },
  );

test("completed page selection opens an empty comment without taking focus", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Selection gestures",
      '<p id="earlier">Earlier subject.</p><div style="height: 6rem"></div>' +
        '<p id="later">A later passage keeps native selection.</p>' +
        '<p id="later-box" class="lf-scroll" style="height:72px;overflow:auto">' +
        `A later boxed passage keeps native selection.<br>${"Another line of evidence.<br>".repeat(40)}</p>`,
    ),
  );
  await openPage(page, served.url);
  const field = page.locator(BOX);
  const earlier = page.locator("#earlier");
  for (const [gesture, later] of [
    ["mouse", "#later"],
    ["mouse-in-scroller", "#later-box"],
    ["keyboard", "#later"],
  ] as const) {
    await earlier.click({ modifiers: ["Alt"] });
    await writeField(field, "Words about the earlier subject");
    if (gesture.startsWith("mouse")) {
      const line = await page.locator(later).evaluate((p) => {
        const r = document.createRange();
        r.selectNodeContents(p);
        const { x, y, width, height } = r.getClientRects()[0]!;
        return { x, width, midY: y + height / 2 };
      });
      await select(page, [line.x + 2, line.midY], [line.x + line.width - 2, line.midY]);
      if (gesture === "mouse-in-scroller")
        await expect(page.locator(later)).toBeFocused();
    } else {
      await page.locator(later).click();
      await page.keyboard.press("ControlOrMeta+a");
    }
    await rendered(page);
    expect(await selectionText(page), gesture).toBeTruthy();
    await expect(field).toBeVisible();
    await expect(field).not.toBeFocused();
    await expect(field).toHaveJSProperty("value", "");
    await page.keyboard.press("c");
    await expect(field).toBeFocused();
    await page.keyboard.press("Escape");
    await earlier.click({ modifiers: ["Alt"] });
    await expect(field).toHaveJSProperty("value", "Words about the earlier subject");
    await page.keyboard.press("Escape");
  }
});

test("form whose fields share DOM property names takes comments", async ({
  page,
  serve,
}) => {
  const fields = ["id", "title", "children", "attributes", "name"]
    .map((n) => `<label>${n} <input name="${n}"></label>`)
    .join("");
  const served = await serve(
    leafPage(
      "Ticket form",
      `<form id="ticket"><h2>New ticket</h2>${fields}` +
        `<button type="button" onclick="this.textContent = 'Added'">Add</button></form>` +
        '<p id="after">Tickets land in the triage queue.</p>',
    ),
  );
  await openPage(page, served.url);
  await page.locator("#ticket").click({ modifiers: ["Alt"], position: { x: 2, y: 2 } });
  await sending(page, "comment on ticket", async () => {
    await writeField(page.locator(BOX), "About ticket");
    await page.keyboard.press("ControlOrMeta+Enter");
  });
  await page.locator("#after").click({ modifiers: ["Alt"] });
  await sending(page, "comment on after", async () => {
    await writeField(page.locator(BOX), "About after");
    await page.keyboard.press("ControlOrMeta+Enter");
  });
  expect(
    (await served.readEvents())
      .filter((e) => e.kind === "comment")
      .map((e) => [(e["anchor"] as { element: string }).element, e["text"]]),
  ).toEqual([
    ["ticket", "About ticket"],
    ["after", "About after"],
  ]);
  await page.locator("#ticket button").click();
  await expect(page.locator("#ticket button")).toHaveText("Added");
});

test("words selected in a label open comment while another control has focus", async ({
  page,
  serve,
}) => {
  const opt = (id: string) =>
    `<label><input type="radio" name="plan"> List <small id="${id}">One row for every file.</small></label>`;
  const served = await serve(
    leafPage(
      "Words in a label",
      `<p><button id="elsewhere" type="button">Refresh</button></p><p>${opt("plain")}</p>` +
        `<div class="lf-scroll" style="height:72px;overflow:auto">${opt("boxed")}${"<br>Another line.".repeat(40)}</div>`,
    ),
  );
  await openPage(page, served.url);
  const box = page.locator(".lf-anchored-comment-box");
  for (const [label, gesture, words] of [
    ["plain", "drag", "row for every"],
    ["plain", "double-click", "row"],
    ["boxed", "drag", "row for every"],
  ] as const) {
    await page.locator("#elsewhere").click();
    await expect(page.locator("#elsewhere")).toBeFocused();
    const row = await wordBox(page.locator(`#${label}`), "row");
    const every = await wordBox(page.locator(`#${label}`), "every");
    const ry = row.y + row.height / 2;
    if (gesture === "drag") {
      await select(
        page,
        [row.x + 1, ry],
        [every.right - 1, every.y + every.height / 2],
      );
    } else {
      await page.mouse.dblclick((row.x + row.right) / 2, ry);
    }
    await expect(box).toHaveAttribute("aria-label", `Respond to “${words}”`);
    await page.keyboard.press("Escape");
  }
});

for (const { label, touch, words } of [
  {
    label: "browser-command-unfinished",
    touch: false,
    words: "An unfinished earlier comment",
  },
  { label: "touch-handles-empty", touch: true, words: "" },
] as const) {
  test(`observed selection offers comment without replacing the editor (${label})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Observed selection",
        '<p id="earlier">Earlier subject.</p><p id="later">A later passage keeps native selection.</p>',
      ),
    );
    await withContext(
      browser,
      async (context) => {
        const page = await context.newPage();
        const cdp = touch ? null : await openDevtools(page);
        await openPage(page, served.url);
        await page.locator("#earlier").click({ modifiers: ["Alt"] });
        const field = page.locator(BOX);
        await writeField(field, words);
        await field.evaluate((el) => {
          (window as TargetsWindow).heldSelectionEditor = el;
        });
        const action = selectionField(page);

        const selectInBrowser = async () => {
          await field.evaluate((el) => (el as HTMLElement).blur());
          if (touch) {
            await page.locator("#later").evaluate(async (p) => {
              const changed = new Promise((r) =>
                document.addEventListener("selectionchange", r, { once: true }),
              );
              getSelection()?.setBaseAndExtent(p.firstChild!, 2, p.firstChild!, 7);
              getSelection()?.extend(p.firstChild!, 15);
              await changed;
            });
          } else {
            await cdp!.send("Input.dispatchKeyEvent", {
              type: "keyDown",
              commands: ["SelectAll"],
            });
          }
          await expect(action).toBeVisible();
        };

        await selectInBrowser();
        const selected = await selectionText(page);
        expect(selected).toBeTruthy();
        await page.keyboard.press("Shift");
        await rendered(page);
        expect(
          await field.evaluate(
            (el) => el === (window as TargetsWindow).heldSelectionEditor,
          ),
        ).toBe(true);
        await expect(field).toBeVisible();
        await expect(field).toHaveJSProperty("value", words);
        expect(await selectionText(page)).toBe(selected);

        await (touch ? field.tap() : field.click());
        await rendered(page);
        await expect(field).toBeFocused();
        await expect(field).toHaveJSProperty("value", words);
        expect(await selectionText(page)).toBe("");
        // A finger's bar goes back to the passage its open box is about.
        if (touch)
          await expect(action).toHaveAttribute("placeholder", /Earlier subject/);
        else await expect(action).toBeHidden();

        await selectInBrowser();
        await (touch ? action.tap() : action.click());
        await expect(field).toBeFocused();
        await expect(field).toHaveJSProperty("value", "");
        expect(await painted(page, "lf-pending")).toBe(
          selected.replace(/\n/g, "").split(/\s+/).filter(Boolean).join(" "),
        );
        expect(await selectionText(page)).toBe("");
        await page.keyboard.press("Escape");
        await page.locator("#earlier").click({ modifiers: ["Alt"] });
        await expect(field).toHaveJSProperty("value", words);
      },
      { viewport: { width: 1200, height: 900 }, hasTouch: touch },
    );
  });
}

test("undo scopes to passage, switching keeps draft, and re-selecting keeps suggestion mode", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Two passages",
      '<h1>Noted</h1><p id="p0">Zero passage.</p><p id="p3">Third passage.</p>' +
        '<p id="p1" style="margin-top:180px">The first passage under discussion.</p>' +
        '<p id="p2" style="margin-top:180px">A second passage.</p>',
    ),
  );
  await openPage(page, served.url);
  const field = page.locator(BOX);
  const original = "These words belong to the first passage.";
  await selectWords(page, "#p1");
  await expect(field).toBeVisible();
  await expect(field).not.toBeFocused();
  await writeField(field, original);
  await selectWords(page, "#p2");
  await expect(field).toHaveJSProperty("value", "");
  await expect(field).not.toBeFocused();
  await expectPanelSays(page, "Draft kept");
  expect(
    Object.keys(await storedDrafts(page)).filter((k) => k.startsWith("comment:")),
  ).toHaveLength(1);
  await selectWords(page, "#p1");
  await expect(field).toHaveJSProperty("value", original);
  await expect(field).not.toBeFocused();

  await compose(page, "#p0");
  await page.keyboard.type("x");
  await pressKeys(page, "ArrowLeft", "End", "Backspace");
  await expect(field).toHaveJSProperty("value", "");
  await compose(page, "#p3");
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.type("y");
  await expect(field).toHaveJSProperty("value", "y");
  await page.keyboard.press("Escape");

  await selectWords(page, "#p2");
  await page.keyboard.press("c");
  await expect(field).toBeFocused();
  await page.keyboard.press("Tab");
  await page.locator(".lf-anchored-comment-box-suggest").click();
  await expect(field).toHaveAttribute("placeholder", /^Replacement text/);
  await writeField(field, "My replacement");
  await selectWords(page, "#p2");
  await rendered(page);
  await page.keyboard.press("c");
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", "My replacement");
  await expect(field).toHaveAttribute("placeholder", /^Replacement text/);
});

test("explicit target does not overwrite another tab's existing draft", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Neighboring comment targets",
      `<h1>Independent notes</h1>${Array.from({ length: 12 }, (_, i) => `<p id="p${i}" style="margin:0;line-height:16px">Paragraph ${i}.</p>`).join("")}`,
    ),
  );
  await withContext(browser, async (context) => {
    const [first, second] = [
      await openPage(await context.newPage(), served.url),
      await openPage(await context.newPage(), served.url),
    ];
    const source = "This paragraph buries the point.";
    const destination = "This later paragraph already has its own note.";
    await chooseCommentTarget(first, "#p3");
    await expect(first.locator(BOX)).toHaveAttribute("aria-label", /Paragraph 3/);
    await writeField(first.locator(BOX), source);
    await chooseCommentTarget(second, "#p9");
    await expect(second.locator(BOX)).toHaveAttribute("aria-label", /Paragraph 9/);
    await writeField(second.locator(BOX), destination);

    await first.keyboard.press("Escape");
    await expect(first.locator(".lf-anchored-comment-box-draft")).toBeHidden();
    await chooseCommentTarget(first, "#p9");
    await expect(first.locator(BOX)).toHaveJSProperty("value", destination);
    await first.keyboard.press("Escape");
    await chooseCommentTarget(first, "#p3");
    await expect(first.locator(BOX)).toHaveJSProperty("value", source);
  });
});

test("delayed draft close yields to a newer page selection", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Close focus",
      '<p id="reading">Another passage for the reader to select.</p><lf-draft id="local"><pre>Editable source.</pre></lf-draft>',
    ),
  );
  await page.addInitScript(
    "(()=>{const f=requestAnimationFrame.bind(window);window.heldFrames=[];window.holdFrames=false;" +
      "window.requestAnimationFrame=cb=>f(n=>window.holdFrames?window.heldFrames.push(cb):cb(n));" +
      "window.releaseFrames=()=>{window.holdFrames=false;const c=window.heldFrames.splice(0);f(n=>c.forEach(cb=>cb(n)))}})();",
  );
  await openPage(page, served.url);
  await draftControl(page, "edit", "local").click();
  await expect(page.locator("#local leaf-text")).toBeFocused();
  await rendered(page);
  await draftsCommentTargets.call("captureQueuedWork", page);
  await page.evaluate(() => {
    (window as TargetsWindow).holdFrames = true;
  });
  await page.keyboard.press("Escape");
  await draftsCommentTargets.call("endCapture", page);
  await expect(page.locator("#local leaf-text")).toHaveCount(0);
  await page.waitForFunction(
    () => ((window as TargetsWindow).heldFrames?.length ?? 0) > 0,
    undefined,
    { polling: 20 },
  );
  expect(await draftsCommentTargets.call("workWaiting", page)).toBeGreaterThan(0);
  const [start, end] = await page.locator("#reading").evaluate((p) =>
    [2, 24].map((at) => {
      const r = new Range();
      r.setStart(p.firstChild!, at);
      r.setEnd(p.firstChild!, at + 1);
      const b = r.getBoundingClientRect();
      return [b.left + 0.01, b.top + b.height / 2] as const;
    }),
  );
  await page.mouse.move(start![0], start![1]);
  await page.mouse.down();
  await page.mouse.move(end![0], end![1], { steps: 5 });
  await page.mouse.up();
  const selected = await selectionText(page);
  expect(selected).toBeTruthy();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );
  await page.evaluate(() => (window as TargetsWindow).releaseFrames?.());
  await draftsCommentTargets.waitFor("workDone", page, { polling: 20 });
  await rendered(page);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );
  expect(await selectionText(page)).toContain(selected);
});

test("comment follows a new keyboard location while Resume recovers earlier draft", async ({
  page,
  serve,
}) => {
  const served = await serve(
    LONG_PAGE.replace(
      "<p id='p40'>",
      '<p id="p40"><a id="later-link" href="#p41">Later item</a> ',
    ),
  );
  await openPage(page, served.url);
  await resized(page, 880, 900);

  const words = "Unfinished words that stay with the paragraph they are about.";
  await chooseCommentTarget(page, "#p3");
  const field = page.locator(BOX);
  await writeField(field, words);
  await pressKeys(page, "Home", "ArrowRight");
  await rendered(page);
  await expect(page.locator(".lf-anchored-comment-box")).toHaveAttribute(
    "data-lf-placement",
    /^bottom/,
  );

  const [bf, bt] = await attachmentBoxes(field, "#p3");
  await page.keyboard.press("Shift+Tab");
  await page.locator("#later-link").scrollIntoViewIfNeeded();
  await goToLink(page, "later-link");
  await expect(page.locator("#p3")).not.toBeInViewport();
  await expect(field).not.toBeInViewport();
  await expect(field).toHaveJSProperty("value", words);
  await expect(field).toHaveAttribute("aria-label", /Paragraph 3/);
  const [af, at] = await attachmentBoxes(field, "#p3");
  expect(Math.abs(af.x - bf.x - (at.x - bt.x))).toBeLessThanOrEqual(2);
  expect(Math.abs(af.y - bf.y - (at.y - bt.y))).toBeLessThanOrEqual(2);

  await pressKeys(page, "g", "i");
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport();
  await expect(page.locator("#p3")).toBeInViewport();
  await expect(field).toHaveJSProperty("value", words);
  await expect(field).toHaveJSProperty("selectionStart", 1);
  await expect(field).toHaveJSProperty("selectionEnd", 1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field).not.toHaveJSProperty("value", words);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(field).toHaveJSProperty("value", words);

  await pressKeys(page, "Home", "ArrowRight", "Shift+Tab");
  await page.locator("#later-link").scrollIntoViewIfNeeded();
  await goToLink(page, "later-link");
  await expect(page.locator("#p41")).toBeFocused();
  await expect(field).not.toBeInViewport();

  await page.keyboard.press("c");
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", "");
  await expect(field).toHaveAttribute("aria-label", /Paragraph 41/);
  await pressKeys(page, "Escape", "g", "i");
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", words);
  await expect(field).toHaveAttribute("aria-label", /Paragraph 3/);
  await expect(field).toHaveJSProperty("selectionStart", 1);

  await sending(page, "comment", () => page.keyboard.press("Enter"));
  expect(
    (await served.readEvents())
      .filter((e) => e.kind === "comment")
      .map((e) => [e["text"], e["anchor"]]),
  ).toEqual([[words, { element: "p3" }]]);
});

test(
  "Alt-clicking the picture a comment is being written on leaves the user writing",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(TARGETS_PAGE);
    await openPage(page, served.url);
    const field = page.locator(BOX);
    const picture = page.locator("#fig svg");
    await picture.click({ modifiers: ["Alt"], position: { x: 20, y: 20 } });
    await expect(field).toBeFocused();
    await page.keyboard.type("Is this corner");
    await picture.click({ modifiers: ["Alt"], position: { x: 200, y: 40 } });
    await page.keyboard.type(" damp?");
    await expect(field).toHaveJSProperty("value", "Is this corner damp?");
  },
);

test("Alt-clicking another passage from an open draft opens an empty draft and announces Draft kept", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const field = page.locator(BOX);
  const mark = page.locator(".lf-fp-icon");

  await chooseCommentTarget(page, "#p9");
  await writeField(field, "About the ninth paragraph.");
  await expectPanelSays(page, "Draft kept", false);

  await page.locator("#p3").scrollIntoViewIfNeeded();
  await page.locator("#p3").click({ modifiers: ["Alt"] });
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", "");
  await expect(field).toHaveAttribute("aria-label", /Paragraph 3/);
  await expectPanelSays(page, "Draft kept");
  await expect(mark).toHaveAccessibleName(/1 draft unsent/);
});

test("Threads order, icon dot count, margin draft ink, reply/rewrite face, and live Page Map", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, {
    events: anchoredEvents([["p41", "Paragraph 41."]]),
  });
  const root = String(
    (await served.readEvents()).find((e) => e.kind === "comment")!["id"],
  );
  await openPage(page, served.url);
  const field = page.locator(BOX);
  const mark = page.locator(".lf-fp-icon");
  const iconDot = mark.locator(".lf-fp-news-dot");
  const drafts = page.locator('.lf-margin-face[data-lf-kinds="draft"]');
  const ninth = "About the ninth paragraph.";
  const ninthUpdated = `${ninth} More words added later.`;

  await expect(iconDot).toBeHidden();
  await chooseCommentTarget(page, "#p9");
  await writeField(field, ninth);
  await expect(iconDot).toBeHidden();
  await expect(drafts).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expectPanelSays(page, "Draft kept");
  await expect(iconDot).toBeVisible();
  await expect(iconDot).toHaveAttribute("data-lf-drafts", "");
  await expect(mark).toHaveAccessibleName(/1 draft unsent/);
  await expect(drafts).toHaveCount(1);
  await expect(drafts).toHaveAccessibleName(/^Draft.*Paragraph 9/);

  await drafts.first().click();
  await expect(field).toBeFocused();
  await expect(mark).not.toHaveAccessibleName(/draft/);
  await field.press("End");
  await page.keyboard.type(" More words added later.");

  await page.locator("#p3").scrollIntoViewIfNeeded();
  await page.locator("#p3").click({ modifiers: ["Alt"] });
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", "");
  await expect(field).toHaveAttribute("aria-label", /Paragraph 3/);
  await expectPanelSays(page, "Draft kept");
  await expect(mark).toHaveAccessibleName(/1 draft unsent/);
  await writeField(field, "About the third.");
  await page.keyboard.press("Escape");
  await expect(mark).toHaveAccessibleName(/2 drafts unsent/);

  const p41 = page.locator('[data-lf-margin-for="p41"]');
  const thread = p41.locator(".lf-margin-marker");
  const preview = page.locator(".lf-margin-preview");
  await thread.click();
  await pressKeys(page, "Escape", "c");
  const reply = preview.locator(".lf-page-thread leaf-text");
  await expect(reply).toBeFocused();
  const replyWords = "A reply with zirconium details.";
  await writeField(reply, replyWords);
  await expect(mark).toHaveAccessibleName(/2 drafts unsent/);
  await expect(drafts).toHaveCount(2);
  await expect(p41.locator(".lf-margin-face:visible")).toHaveCount(1);
  await expect(thread).toHaveAttribute("data-lf-kinds", "comment");
  const threadDot = thread.locator(".lf-unread-dot");
  await expect(threadDot).toHaveCount(0);
  await expect(thread).not.toHaveAccessibleName(/\bDraft\b/);

  await preview.locator(".lf-msg-text").first().dblclick();
  const rewrite = preview.locator(".lf-msg-editor leaf-text");
  await expect(rewrite).toBeFocused();
  await writeField(rewrite, "Rewritten opening comment.");
  await expect(p41.locator(".lf-margin-face:visible")).toHaveCount(1);
  await preview.getByRole("button", { name: "Discard" }).click();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(mark).toHaveAccessibleName(/3 drafts unsent/);
  await expect(threadDot).toHaveAttribute("data-lf-drafts", "");
  await expect(threadDot).toHaveCSS(
    "background-color",
    await tokenColor(page, "--lf-faint"),
  );
  await expect(thread).toHaveAccessibleName(/\bDraft\b/);

  const ink = await tokenColor(page, "--lf-ink");
  const faint = await tokenColor(page, "--lf-faint");
  const draftInks = await drafts.evaluateAll((ns) =>
    ns.map((n) => getComputedStyle(n.querySelector(".lf-margin-entry-symbol")!).color),
  );
  expect(draftInks).toEqual([ink, ink]);
  for (let i = 0; i < 2; i += 1) {
    const draftDot = drafts
      .nth(i)
      .locator(".lf-badges > .lf-unread-dot[data-lf-drafts]");
    await expect(draftDot).toBeVisible();
    await expect(draftDot).toHaveCSS("background-color", faint);
  }

  const panel = page.locator(".lf-floating-panel");
  const mapList = page.locator(".lf-page-map-list");
  await blurActive(page);
  await pressKeys(page, "g", "Shift+p");
  await expect(mapList).toContainText("More words added later");
  const search = page.locator(".lf-page-map-search input");
  await expect(search).toBeFocused();
  await search.fill("Paragraph 41");
  const mapRows = mapList.locator(".lf-page-map-action:visible");
  await expect(mapRows).toHaveCount(1);
  await expect(mapRows.first()).toHaveAccessibleName(/^Open thread:/);
  await expect(mapRows.first()).toContainText("Draft");
  await pressKeys(page, "Escape", "Escape");
  await expect(page.locator(".lf-page-map-dialog")).toBeHidden();

  await mark.click();
  await expect(panel).toHaveAttribute("data-lf-open", "threads");
  const rows = page.locator(".lf-fp-draft");
  await expect(rows).toHaveCount(3);
  for (const [i, [words, about, kind]] of [
    ["About the third.", "Paragraph 3", "Comment"],
    [ninthUpdated, "Paragraph 9", "Comment"],
    [replyWords, "About this bit.", "Reply"],
  ].entries()) {
    const row = rows.nth(i);
    await expect(row.locator(".lf-row-main")).toContainText(words!);
    await expect(row.locator(".lf-fp-note")).toContainText(about!);
    await expect(row.locator(".lf-row-end")).toHaveText(kind!);
  }
  await rows.nth(1).click();
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", ninthUpdated);
  await expect(field).toHaveAttribute("aria-label", /Paragraph 9/);
  await expect(field).toHaveJSProperty("selectionStart", ninthUpdated.length);
  await expect(panel).not.toHaveAttribute("data-lf-open", "threads");
  await page.keyboard.press("Escape");

  await thread.click();
  await expect(reply).toBeFocused();
  await expect(reply).toHaveJSProperty("value", replyWords);
  await expect(threadDot).toHaveCount(0);
  await reply.press("ControlOrMeta+a");
  await reply.press("Backspace");
  await pressKeys(page, "Escape", "Escape");
  await expect(preview).toBeHidden();
  await expect(threadDot).toHaveCount(0);
  await expect(mark).toHaveAccessibleName(/2 drafts unsent/);

  await thread.click();
  await writeField(reply, replyWords);
  await pressKeys(page, "Escape", "Escape");
  await expect(preview).toBeHidden();
  await expect(mark).toHaveAccessibleName(/3 drafts unsent/);

  const view = await openPanelThread(page, root);
  await expect(mark).toHaveAccessibleName(/2 drafts unsent/);
  await page.locator(".lf-fp-exit").click();
  await expect(view).toBeHidden();
  await expect(mark).toHaveAccessibleName(/3 drafts unsent/);
});

test("unread news outranks a thread draft on its margin entry", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE, {
    events: anchoredEvents([["p9", "Paragraph 9."]]),
  });
  const root = String(
    (await served.readEvents()).find((e) => e.kind === "comment")!["id"],
  );
  await openPage(page, served.url);
  const marker = page.locator('[data-lf-margin-for="p9"] .lf-margin-marker');
  await marker.click();
  const reply = page.locator(".lf-margin-preview .lf-page-thread leaf-text");
  await expect(reply).toBeFocused();
  await writeField(reply, "Holding an unsent reply.");
  await pressKeys(page, "Escape", "Escape");
  const dot = marker.locator(".lf-unread-dot");
  const faint = await tokenColor(page, "--lf-faint");
  await expect(dot).toHaveAttribute("data-lf-drafts", "");
  await expect(dot).toHaveCSS("background-color", faint);

  await served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Codex",
    parent: root,
    responds: root,
    question: true,
    revision: 1,
    text: "Fresh question from the agent.",
  });
  await told(page);
  await expect(dot).not.toHaveAttribute("data-lf-drafts", "");
  await expect(dot).toHaveCSS("background-color", await tokenColor(page, "--lf-ok"));
  await expect(marker).toHaveAccessibleName(/Your turn · Draft/);

  await marker.click();
  await expect(page.locator(".lf-margin-preview")).toContainText(
    "Fresh question from the agent.",
  );
  await pressKeys(page, "Escape", "Escape");
  await expect(page.locator(".lf-margin-preview")).toBeHidden();
  await expect(dot).toHaveAttribute("data-lf-drafts", "");
  await expect(dot).toHaveCSS("background-color", faint);
  await blurActive(page);
  await pressKeys(page, "g", "Shift+p");
  await expect(
    page.locator(".lf-page-map-list .lf-page-map-action").first(),
  ).toContainText("Your turn · Draft");
});

test("two drafts in one paragraph stand apart and reply draft outlasts resolve", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Two passages",
      '<p id="two">The first passage stands here and the second passage stands there.</p>',
    ),
    { events: anchoredEvents([["two", "The first passage"]]) },
  );
  await openPage(page, served.url);
  const field = page.locator(BOX);
  const drafts = page.locator('.lf-margin-face[data-lf-kinds="draft"]');
  for (const words of ["first passage", "second passage"]) {
    await page.evaluate((target: string) => {
      const text = document.getElementById("two")!.firstChild as Text;
      const at = text.data.indexOf(target);
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + target.length);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
    }, words);
    await page.keyboard.press("c");
    await expect(field).toBeFocused();
    await writeField(field, `About the ${words}.`);
    await page.keyboard.press("Escape");
  }
  await expect(drafts).toHaveCount(2);
  const tops = await drafts.evaluateAll((ns) =>
    ns.map((n) => n.getBoundingClientRect().top),
  );
  expect(new Set(tops).size).toBe(2);

  await blurActive(page);
  await pressKeys(page, "t", "c");
  const reply = page.locator(".lf-margin-preview .lf-page-thread leaf-text");
  await expect(reply).toBeFocused();
  await writeField(reply, "A reply left unsent.");
  await page.locator(".lf-margin-preview .lf-resolve").click();

  // The walk goes on to its next stop, the first draft, in its box.
  await expect(field).toHaveJSProperty("value", "About the first passage.");
  await expect(page.locator(".lf-margin-preview")).toBeHidden();
  const threadMarker = page.locator('.lf-margin-face[data-lf-kinds~="comment"]');
  await expect(threadMarker).toHaveCount(1);
  await expect(threadMarker).toHaveAccessibleName(/Resolved · Draft/);
  await expect(threadMarker.locator(".lf-unread-dot")).toHaveAttribute(
    "data-lf-drafts",
    "",
  );
  await page.keyboard.press("Escape");
  await expect(drafts).toHaveCount(2);
});

test("changed datum words keep the draft anchored on that datum", async ({
  page,
  serve,
}) => {
  const served = await serveDatumSubject(serve);
  await openPage(page, served.url);
  await selectWords(page, "#subject p:first-child");
  await page.keyboard.press("c");
  const field = page.locator(BOX);
  await writeField(field, "Keep this datum's original quotation.");
  await page
    .locator("#subject")
    .evaluate((el) => (el as SubjectEl).show("Changed datum words."));
  await rendered(page);
  await expect(field).toBeFocused();
  const attachment = await page.locator(".lf-anchored-comment-box").evaluate((bar) => {
    let frame: Element | null = bar;
    while (frame && getComputedStyle(frame).positionAnchor === "auto")
      frame = frame.parentElement;
    return {
      name: frame ? getComputedStyle(frame).positionAnchor : "",
      item: getComputedStyle(document.querySelector("#subject p")!).anchorName,
    };
  });
  expect(attachment.item.split(", ")).toContain(attachment.name);
});

test("mirrored datum retarget updates dismissed box without reopening it", async ({
  browser,
  serve,
}) => {
  const served = await serveDatumSubject(serve, true);
  await withContext(browser, async (context) => {
    const first = await openPage(await context.newPage(), served.url);
    await first.locator("#subject p:first-child").click({ modifiers: ["Alt"] });
    await writeField(first.locator(BOX), "A shared identified subject.");
    await first.keyboard.press("Escape");
    await first.mouse.click(5, 600);
    await expect(first.locator(".lf-anchored-comment-box")).toBeHidden();

    const second = await openPage(await context.newPage(), served.url);
    await second.keyboard.press("Escape");
    await second
      .locator("#subject")
      .evaluate((el) => (el as SubjectEl).show("Original datum words.", "next"));
    await rendered(second);
    await second.locator("#subject p:first-child").click({ modifiers: ["Alt"] });
    const words = "This rendering is now the shared draft's subject.";
    await writeField(second.locator(BOX), words);
    const [ctx] = Object.keys(await storedDrafts(second)).filter((k) =>
      k.startsWith("comment:"),
    );
    await heardDraft(first, ctx!, words);
    await expect(first.locator(".lf-anchored-comment-box")).toBeHidden();
    await pressKeys(first, "g", "i");
    await expect(first.locator(BOX)).toHaveJSProperty("value", words);
  });
});

test("resume writing keeps editor identity, caret, and sent conversation", async ({
  page,
  serve,
}) => {
  // Resume follows actual edits across comment, reply and document editors.
  const served = await serve(
    leafPage(
      "Resume writing",
      '<h1>Resume writing</h1><p id="subject">A passage worth discussing.</p>' +
        `<lf-draft id="editable"><pre>Original page text</pre></lf-draft>${HELD_WIDGET}`,
    ),
  );
  await openPage(page, served.url);
  await composeWith(page, "#subject", "My original comment");
  const box = page.locator(BOX);
  await pressKeys(page, "Home", "ArrowRight", "ArrowRight");
  const caret = await box.evaluate((el) => (el as HTMLTextAreaElement).selectionStart);
  await page.keyboard.press("Escape");

  await page.locator('#editable [data-lf-draft-action="edit"]').click();
  await expect(page.locator("#editable .lf-draft-edit")).toBeFocused();
  // Focusing an editor is not an edit.
  await page.keyboard.press("Escape");
  await pressKeys(page, "g", "i");
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", "My original comment");
  expect(await box.evaluate((el) => (el as HTMLTextAreaElement).selectionStart)).toBe(
    caret,
  );

  // Native input still owns the letters; gi must never run inside an editor.
  await page.keyboard.type("gi");
  await expect(box).toHaveJSProperty("value", "Mygi original comment");
  await page.keyboard.press("Escape");

  // A user gesture while presentation waits supersedes automatic draft recovery.
  // It must not later steal focus and turn the page shortcut into typed letters.
  await holdRoutes(page, HELD_WIDGET_MODULE, async (held) => {
    await page.reload({ waitUntil: "commit" });
    await held;
    await expect(page.locator("#subject")).toBeVisible();
    await page.keyboard.press("Escape");
  });
  await waitUntilReady(page);
  // The anchored comment box stays shut, so its box is not on the page to hold focus.
  await expect(page.locator("leaf-text:focus")).toHaveCount(0);

  await pressKeys(page, "g", "i");
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", "Mygi original comment");
  await expect(box).toHaveJSProperty("selectionStart", caret + 2);
  await sending(page, "first comment", () => page.keyboard.press("Enter"));
  await pressKeys(page, "Escape", "g", "i");

  const reply = page.locator("leaf-text[name=reply]:focus");
  await expect(reply).toBeVisible();
  await expect(reply).toHaveJSProperty("value", "");
  await writeField(reply, "Continue this thread");
  await pressKeys(page, "Home", "ArrowRight", "Escape", "g", "i");
  await expect(reply).toHaveJSProperty("value", "Continue this thread");
  expect(await reply.evaluate((el) => (el as HTMLTextAreaElement).selectionStart)).toBe(
    1,
  );
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-margin-preview .lf-page-thread")).toBeFocused();
  // Leaving the reply keeps its card; close that layer before editing beneath it.
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-margin-preview")).toBeHidden();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
    true,
  );

  await page.locator('#editable [data-lf-draft-action="edit"]').click();
  const edit = page.locator("#editable .lf-draft-edit");
  await writeField(edit, "Rewritten page text");
  await pressKeys(page, "Home", "ArrowRight");
  // Escape and a press away both save; Tab leaves the edit open to resume.
  await page.keyboard.press("Tab");
  await expect(edit).not.toBeFocused();
  // The desktop More reference invokes the same semantic command as gi.
  await page.keyboard.press("?");
  await page.getByRole("combobox", { name: "Search commands" }).fill("Resume writing");
  await page.keyboard.press("Enter");
  await expect(edit).toBeFocused();
  await expect(edit).toHaveJSProperty("value", "Rewritten page text");
  expect(await edit.evaluate((el) => (el as HTMLTextAreaElement).selectionStart)).toBe(
    1,
  );
});
