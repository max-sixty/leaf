/** Reactions on selected words: the anchored comment box's other responses, their keys,
 *  the thread a press opens, and the comment field the choices stand over. */
import type * as RenderReactions from "../../../in_page/render_reactions.ts";
import type * as WalkWords from "../../../in_page/walk_words.ts";
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import {
  boxOf,
  expectOpenThreads,
  openThreads,
  pageComment,
  reviseSource,
  undoOffered,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  availableCommands,
  expectNear,
  expectPanelSays,
  holdMatching,
  openPage,
  panelSettled,
  previewParts,
  putPreviewAway,
  rendered,
  resized,
  roundTrip,
  select,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { readMainColumn } from "../margin/helpers.ts";
import {
  BAR,
  button,
  focus,
  lastEvent,
  MARGIN_RESPONSES,
  painted,
  reactionOn,
  selectParagraph,
  THREAD_MARKER,
} from "./helpers.ts";

test.use({ watchShifts: false });

const reactionsInPage = inPage<typeof RenderReactions>(
  "tests/in_page/render_reactions.js",
);
const walkWords = inPage<typeof WalkWords>("tests/in_page/walk_words.js");

const EMOJI = ["👍", "❌", "🤔", "✂️", "🔎", "🎯"] as const;

const vocabulary = (emoji: readonly string[]) => ({
  files: { "page/registry.json": JSON.stringify({ $reactions: { emoji } }) },
});

/** Select `selector` and open the reactions on it with `e`. */
async function raiseReactions(page: Page, selector: string): Promise<void> {
  await selectParagraph(page, selector);
  await expect(page.locator(BAR)).toBeVisible();
  await focus.call("releaseFocus", page);
  await page.keyboard.press("e");
}

test("a late reaction in force does not move the readable column", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const column = await readMainColumn(page);
  await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    emoji: "👍",
    anchor: { element: "how-store" },
  });
  await told(page);
  await painted(page, ["how-store"]);
  expect(await readMainColumn(page)).toEqual(column);
});

test("a reaction press opens a thread and a second press takes it back", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  await selectParagraph(page, "#how-store");
  const bar = page.locator(BAR);
  const field = bar.locator(".lf-response-control");
  const reactions = bar.locator(".lf-react:visible");
  await expect(bar).toBeVisible();
  await expect(field).toBeVisible();
  await expect(field).not.toBeFocused();
  await page.keyboard.press("c");
  await expect(field).toHaveAttribute("placeholder", /^Comment… .*⏎$/);
  await expect(field).toHaveAttribute("aria-label", /^Comment/);
  await expect(button(bar, "Other responses")).toBeVisible();
  await expect(reactions).toHaveCount(0);
  await expect(field).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(bar).toBeVisible();
  await expect(field).toBeVisible();
  await expect(bar.locator(".lf-response-options")).toBeVisible();
  await expect(reactions.locator("> .lf-response-action-glyph")).toHaveText([...EMOJI]);
  await expect(reactions).toHaveCount(6);
  await expect(button(bar, "Suggest")).toBeFocused();

  const scissors = reactionOn(bar, "✂️");
  const gestures = await holdMatching(page, () => true);
  await scissors.click();
  const held = await gestures.next();
  await expect(bar).toBeHidden();
  const shown = await painted(page, ["how-store"]);
  expect(shown.washed).toContain("holdseveryedit");
  expect(shown.projected).toBe(0);

  await held.continue();
  await gestures.release();
  await roundTrip(page);
  const sent = await lastEvent(served);
  expect(sent).toMatchObject({
    kind: "comment",
    emoji: "✂️",
    anchor: {
      element: "how-store",
      quote: expect.stringContaining("holds every edit"),
    },
  });
  expect(sent).not.toHaveProperty("text");
  await expect(bar).toBeHidden();

  // The marker stands in the target's one margin item, level with its first line.
  const item = page.locator('.lf-margin-cluster[data-lf-margin-for="how-store"]');
  await expect(item).toHaveCount(1);
  await expect(item.locator(THREAD_MARKER)).toHaveCount(1);
  const paragraph = await boxOf(page.locator("#how-store"));
  const cluster = await boxOf(item);
  expect(cluster.y - paragraph.y).toBeGreaterThanOrEqual(-2);
  expect(cluster.y - paragraph.y).toBeLessThanOrEqual(6);
  expect(cluster.x).toBeGreaterThan(paragraph.x + paragraph.width);

  await expectOpenThreads(page, 1);
  await openThreads(page);
  await expect(page.locator(".lf-fp-thread")).toHaveCount(1);
  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  await expect(item).toHaveAttribute("data-lf-place", "rail");
  await item.locator(THREAD_MARKER).click();
  const card = page.locator(".lf-margin-preview");
  await expect(
    card.locator(`.lf-msg[data-lf-event="${String(sent["id"])}"] .lf-react-said`),
  ).toHaveText("✂️");
  // Escape leaves the reply for the thread, and a second takes the card down.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();

  await raiseReactions(page, "#how-store");
  await expect(item).toHaveCount(1);
  await expect(item.locator(MARGIN_RESPONSES)).toHaveCount(0);
  await expect(reactions).toHaveCount(6);
  await expect(scissors).toHaveAttribute("aria-pressed", "true");
  await expect(reactionOn(bar, "👍")).toHaveAttribute("aria-pressed", "false");
  await sending(page, "the take-back the second press makes", () => scissors.click());
  expect(await lastEvent(served)).toMatchObject({ kind: "undo", undoes: sent["id"] });
  expect(await painted(page, [])).toEqual({ washed: "", threads: [], projected: 0 });
  await expectOpenThreads(page, 0);
});

test("a reaction stays pressed on its words after an edit beside them", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.baseUrl);
  const thumb = reactionOn(page.locator(BAR), "👍");
  await raiseReactions(page, "#how-store");
  await sending(page, "the reaction", () => thumb.click());
  const sent = await lastEvent(served);
  expect(sent).toMatchObject({
    kind: "comment",
    anchor: { prefix: expect.stringContaining("works") },
  });

  await reviseSource(served, PANEL_PAGE.replace("How it works", "How it runs"));
  await waitForRevision(page, 2);
  await painted(page, ["how-store"]);
  await raiseReactions(page, "#how-store");
  await expect(thumb).toHaveAttribute("aria-pressed", "true");
  await sending(page, "the take-back", () => thumb.click());
  expect(await lastEvent(served)).toMatchObject({ kind: "undo", undoes: sent["id"] });
});

// The words stand beside the box, or, on a page that draws its own annotations, are
// offered to the panel's field.
for (const annotations of ["overlay", "page"] as const) {
  test(`e immediately opens the selection's reactions and a digit chooses (${annotations})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      annotations === "overlay"
        ? PANEL_PAGE
        : PANEL_PAGE.replace("<body>", '<body data-annotations="page">'),
    );
    await openPage(page, served.url);
    await selectParagraph(page, "#how-cap");
    await focus.call("releaseFocus", page);
    await page.keyboard.press("e");
    const bar = page.locator(BAR);
    await expect(bar.locator(".lf-response-options")).toBeVisible();
    await expect(bar.locator(".lf-react:visible")).toHaveCount(6);
    // Digits are the reactions' keys once focus is on them, which the kit's Popover
    // moves there in the frame after the options draw.
    await expect(bar.locator(".lf-react-palette")).toBeFocused();
    await sending(page, "the reaction 2 chose", () => page.keyboard.press("2"));
    expect(await lastEvent(served)).toMatchObject({
      kind: "comment",
      emoji: "❌",
      anchor: { element: "how-cap" },
    });
  });
}

test("e with a picture alone selected reacts on the focused item", async ({
  page,
  serve,
}) => {
  const picture =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='120'%3E%3Crect width='200' height='120' fill='teal'/%3E%3C/svg%3E";
  const served = await serve(
    leafPage(
      "A picture alone",
      '<h1>A picture alone</h1><p id="before">Words before it.</p>' +
        `<p id="picture"><img src="${picture}" alt="A teal field" draggable="false"></p>` +
        '<p id="after">Words after it, with <a href="#before">a link</a>.</p>',
    ),
  );
  await openPage(page, served.url);
  const box = await boxOf(page.locator("#picture img"));
  const middle = box.y + box.height / 2;
  await select(page, [box.x + box.width + 40, middle], [box.x + 4, middle]);
  await page.keyboard.press("Tab");
  await expect(page.locator("#picture img")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#after a")).toBeFocused();
  const selected = await page.evaluate(() => {
    const range = getSelection()!.getRangeAt(0);
    return [range.collapsed, range.cloneContents().textContent?.trim()];
  });
  expect(selected, "the picture alone stands selected").toEqual([false, ""]);
  await page.keyboard.press("e");
  await expect(page.locator(`${MARGIN_RESPONSES}:visible`).first()).toBeVisible();
  await sending(page, "the reaction 2 chose", () => page.keyboard.press("2"));
  expect(await lastEvent(served)).toMatchObject({
    emoji: "❌",
    anchor: { element: "after" },
  });
});

test("comment reaction digits stop at nine for a larger vocabulary", async ({
  page,
  serve,
}) => {
  const registry = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "packages/default/registry.json"), "utf8"),
  ) as { $reactions: { emoji: string[] } };
  const served = await serve(
    PANEL_PAGE,
    vocabulary([...registry.$reactions.emoji, "🍎", "🍐", "🍊", "🍋", "🍌"]),
  );
  await openPage(page, served.url);
  await selectParagraph(page, "#how-cap");
  await page.keyboard.press("c");
  await page.keyboard.press("Tab");
  const bar = page.locator(BAR);
  await expect(bar.locator(".lf-react:visible")).toHaveCount(11);
  await expect(bar.locator(".lf-response-options :focus")).toHaveCount(1);
  await sending(page, "the ninth reaction", () => page.keyboard.press("9"));
  expect(await lastEvent(served)).toMatchObject({ kind: "comment", emoji: "🍊" });
});

test("Tab opens the comment picker with individual emoji buttons", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  await selectParagraph(page, "#how-cap");
  const bar = page.locator(BAR);
  const field = bar.locator(".lf-response-control");
  const options = bar.locator(".lf-response-options");
  const suggest = button(options, "Suggest");
  await expect(bar).toBeVisible();
  await expect(field).not.toBeFocused();
  await page.keyboard.press("c");
  await page.keyboard.press("Tab");
  await expect(options).toBeVisible();
  const reactions = options.locator(".lf-react.lf-response-action:visible");
  await expect(reactions).toHaveCount(6);
  await expect(options.locator(".lf-react:visible")).toHaveCount(6);
  await expect(suggest).toBeVisible();
  await expect(field).toBeVisible();
  expect(
    await reactions.evaluateAll((els) =>
      els.map((el) => el.getAttribute("aria-label")),
    ),
  ).toEqual(EMOJI);
  await expect(suggest).toBeFocused();

  const face = (node: Element) => {
    const style = getComputedStyle(node);
    return {
      fill: style.backgroundColor,
      border: style.borderTopColor,
      outline: style.outlineStyle,
      ring: style.outlineColor,
    };
  };
  const thumb = reactionOn(options, "👍");
  await page.mouse.move(0, 0);
  const resting = await thumb.evaluate(face);
  await thumb.hover();
  expect(await thumb.evaluate(face)).not.toEqual(resting);
  await page.mouse.move(0, 0);
  for (const emoji of EMOJI) {
    await page.keyboard.press("ArrowRight");
    const focused = reactionOn(options, emoji);
    await expect(focused).toBeFocused();
    const ringed = await focused.evaluate(face);
    expect(ringed.outline).toBe("solid");
    expect(ringed.ring).not.toBe(resting.ring);
  }
  await page.keyboard.press("ArrowRight");
  await expect(suggest).toBeFocused();
  // The options stand whole around the ring, so a step says no position.
  expect(await walkWords.call("position", page)).toBeNull();
  const lines = await options
    .locator(".lf-response-control:visible, .lf-react:visible")
    .evaluateAll((els) => {
      const middles = els.map((el) => {
        const box = el.getBoundingClientRect();
        return Math.round(box.y + box.height / 2);
      });
      return new Set(middles).size;
    });
  expect(lines).toBe(1);
  await expect(options.locator(".lf-key-badge")).toHaveCount(0);
  await sending(page, "the ✂️ reaction", () => page.keyboard.press("4"));
  expect(await lastEvent(served)).toMatchObject({
    kind: "comment",
    emoji: "✂️",
    anchor: { element: "how-cap" },
  });
  await painted(page, ["how-cap"]);
  await expect(bar).toBeHidden();

  await test.step("the reference names the reaction Undo takes back", async () => {
    await undoOffered(page);
    await page.keyboard.press("?");
    const reference = page.locator(".lf-command-reference");
    await expect(reference).toBeVisible();
    const said = await previewParts(
      page.locator('.lf-command-reference-command[data-lf-command="history.undo"]'),
    );
    expect(said).toContainEqual(
      expect.stringMatching(/^Undo: ✂️ reaction on “The store is capped.*” \S/),
    );
    await page.keyboard.press("Escape");
    await expect(reference).toBeHidden();
  });

  await test.step("nothing selected leaves React no command", async () => {
    await page.keyboard.press("Escape");
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await page.mouse.move(0, 0);
    await focus.call("releaseFocus", page);
    expect(await availableCommands(page)).not.toHaveProperty(["reaction.open"]);
    await page.keyboard.press("e");
    await rendered(page);
    await expectPanelSays(page, "Select something to react to", false);
    const panel = page.locator(".lf-floating-panel");
    await expect(panel).not.toHaveAttribute("data-lf-open", /./);
    await expect(bar).toBeHidden();

    // Neither Threads nor the page comment adds an unanchored reaction target.
    await openThreads(page);
    await expect(panel.locator(".lf-react-strip")).toHaveCount(0);
    await pageComment(page);
    await expect(panel.locator(".lf-react-strip")).toHaveCount(0);
  });
});

test("e with the other responses open moves to their reactions", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  await selectParagraph(page, "#how-cap");
  const options = page.locator(`${BAR} .lf-response-options`);
  const suggest = button(options, "Suggest");
  const reactions = options.locator(".lf-react-palette");
  const first = reactionOn(options, "👍");
  await page.keyboard.press("c");
  await page.keyboard.press("Tab");
  await expect(suggest).toBeFocused();
  await page.keyboard.press("e");
  await expect(reactions).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(first).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(suggest).toBeFocused();
  await page.keyboard.press("e");
  await expect(reactions).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
  await sending(page, "the 👍 Enter pressed", () => page.keyboard.press("Enter"));
  expect(await lastEvent(served)).toMatchObject({
    kind: "comment",
    emoji: "👍",
    anchor: { element: "how-cap" },
  });
});

test("the other responses leave the box its keys and close from anywhere in it", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  await selectParagraph(page, "#how-cap");
  const bar = page.locator(BAR);
  const field = bar.locator(".lf-response-control");
  const options = bar.locator(".lf-response-options");
  await page.keyboard.press("c");
  await expect(field).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button(options, "Suggest")).toBeFocused();
  // On the ⋯ that opened them, as Shift+Tab leaves the user where Tab reaches buttons.
  await button(bar, "Other responses").focus();
  await expect(options).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();
  await expect(field).toBeFocused();

  await page.keyboard.press("Tab");
  await expect(button(options, "Suggest")).toBeFocused();
  await field.focus();
  await expect(options).toBeVisible();
  await page.keyboard.type("Why cap it?");
  await sending(page, "the comment", () => page.keyboard.press("Enter"));
  expect(await lastEvent(served)).toMatchObject({
    kind: "comment",
    text: "Why cap it?",
    anchor: { element: "how-cap" },
  });
});

test("an act on the other responses that closes them puts the user in the field", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(PANEL_PAGE)).url);
  await selectParagraph(page, "#how-cap");
  await page.keyboard.press("c");
  const field = page.locator(`${BAR} .lf-response-control`);
  const options = page.locator(`${BAR} .lf-response-options`);
  // Named Suggest, or Comment once the draft is a suggestion.
  const suggest = options.locator(".lf-anchored-comment-box-suggest");
  let words = "Not on Friday";
  await page.keyboard.type(words);
  const open = async () => {
    await page.keyboard.press("Tab");
    await expect(suggest).toBeFocused();
  };
  const typesOn = async () => {
    await expect(options).toBeHidden();
    await page.keyboard.type(" too late");
    words += " too late";
    await expect(field).toHaveJSProperty("value", words);
  };
  const back = async () => {
    await page.keyboard.press("Shift+Tab");
    await expect(suggest).not.toBeFocused();
    await expect(options).toBeVisible();
  };

  await test.step("Suggest pressed from the field", async () => {
    await open();
    await page.keyboard.press("c");
    await expect(field).toBeFocused();
    await suggest.click();
    await typesOn();
  });
  await test.step("the choice pressed by key, come back to", async () => {
    await open();
    await back();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await typesOn();
  });
  await test.step("Escape, come back to", async () => {
    await open();
    await back();
    await page.keyboard.press("Tab");
    await expect(suggest).toBeFocused();
    await putPreviewAway(page);
    await page.keyboard.press("Escape");
    await typesOn();
  });
});

test("Tab walks through the other responses and out of the box", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(PANEL_PAGE)).url);
  await selectParagraph(page, "#how-cap");
  const options = page.locator(`${BAR} .lf-response-options`);
  await page.keyboard.press("c");
  await page.keyboard.press("Tab");
  await expect(button(options, "Suggest")).toBeFocused();
  const inside = () =>
    page.evaluate(
      (bar) => document.activeElement!.closest(`${bar}, .lf-response-options`) !== null,
      BAR,
    );
  for (let step = 0; step < 12 && (await inside()); step += 1)
    await page.keyboard.press("Tab");
  await rendered(page);
  await expect(options).toBeHidden();
  expect(await inside()).toBe(false);
});

test("a focused response choice wears the layer's band", async ({ browser, serve }) => {
  // The dark scheme shows a ring stated as a literal value rather than the token.
  const page = await browser.newPage({ colorScheme: "dark" });
  await openPage(page, (await serve(PANEL_PAGE)).url);
  await selectParagraph(page, "#how-cap");
  await expect(page.locator(BAR)).toBeVisible();
  await page.keyboard.press("c");
  await page.keyboard.press("Tab");
  const suggest = button(page.locator(BAR), "Suggest").last();
  await expect(suggest).toBeFocused();
  const ring = await suggest.evaluate((node) => {
    const ink = document.createElement("span");
    ink.style.color = "var(--lf-ok)";
    node.append(ink);
    const here = getComputedStyle(ink).color;
    ink.remove();
    const band = getComputedStyle(document.documentElement)
      .getPropertyValue("--lf-focus-ring-w")
      .trim();
    const style = getComputedStyle(node);
    return {
      drawn: [style.outlineStyle, style.outlineColor, style.outlineWidth],
      stated: ["solid", here, band],
    };
  });
  expect(ring.drawn).toEqual(ring.stated);
});

for (const width of [390, 1280]) {
  test(`the suggestion picker preserves the comment draft at ${width}px`, async ({
    page,
    serve,
  }) => {
    await openPage(page, (await serve(PANEL_PAGE)).url);
    await resized(page, width, 900);
    await selectParagraph(page, "#how-cap");
    const bar = page.locator(BAR);
    const field = bar.locator(".lf-response-control");
    const options = bar.locator(".lf-response-options");
    await writeField(field, "Keep this draft");
    const original = await field.elementHandle();
    for (const label of ["Suggest", "Comment"]) {
      await field.press("Tab");
      // The picker's choice, not the field's submit, which takes the mode's name in the
      // frame after the switch.
      const choice = button(options, label);
      await expect(choice).toBeFocused();
      await choice.click();
      await expect(options).toBeHidden();
      await expect(field).toBeFocused();
      await expect(field).toHaveJSProperty("value", "Keep this draft");
      expect(await field.evaluate((node, was) => node === was, original)).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(bar).toBeHidden();
  });
}

test("the other responses keep the field when Suggest is the only one", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(PANEL_PAGE, vocabulary([]))).url);
  await selectParagraph(page, "#how-cap");
  await page.keyboard.press("c");
  const bar = page.locator(BAR);
  const field = page.locator(".lf-response-control");
  await writeField(field, "Keep this draft");
  await page.keyboard.press("Tab");
  await expect(bar.locator(".lf-response-options")).toBeVisible();
  await expect(field).toBeVisible();
  await expect(field).toHaveJSProperty("value", "Keep this draft");
  await expect(button(bar, "Suggest")).toBeFocused();
  await expect(bar.locator(".lf-react:visible")).toHaveCount(0);
  await putPreviewAway(page);
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
});

/** The field's box, and its frame's corner. `over` is how far the corner's arc reaches over the
 *  first line's opening: at the line's top edge the arc is `r - sqrt(r² - (r - y)²)` in
 *  from the side, and the first glyph starts at the border plus the padding, so a
 *  positive number says the arc is over the letter. */
const fieldBox = (node: Element) => {
  const field = node as HTMLElement;
  const words = getComputedStyle(field);
  const frame = getComputedStyle(field.closest(".lf-compose-field")!);
  const [w, h] = [field.offsetWidth, field.offsetHeight];
  const r = Math.min(parseFloat(frame.borderRadius), h / 2, w / 2);
  const y = parseFloat(frame.borderTopWidth) + parseFloat(words.paddingTop);
  const inset = parseFloat(frame.borderLeftWidth) + parseFloat(words.paddingLeft);
  const intrusion = y < r ? r - Math.sqrt(r * r - (r - y) * (r - y)) : 0;
  return {
    w,
    h,
    r,
    over: intrusion - inset,
    scrolls: field.scrollHeight > field.clientHeight + 1,
  };
};

test("the response field grows across its box", async ({ page, serve }) => {
  await openPage(page, (await serve(PANEL_PAGE)).url);
  await selectParagraph(page, "#how-store");
  const bar = page.locator(BAR);
  const field = bar.locator(".lf-response-control");
  await expect(field).toBeVisible();
  await field.click();
  const rest = await field.evaluate(fieldBox);
  expect(rest.r).toBeGreaterThan(0);
  expect(rest.over).toBeLessThan(0);

  await writeField(field, "one\ntwo\nthree\nfour\nfive");
  const tall = await field.evaluate(fieldBox);
  expect(tall.h).toBeGreaterThan(rest.h);
  expect(tall.over).toBeLessThan(0);
  expect([tall.w, tall.r]).toEqual([rest.w, rest.r]);

  const lines = (count: number) =>
    Array.from({ length: count }, (_, i) => `line ${i + 1}`).join("\n");
  // Past half the window, in room the box still has.
  await writeField(field, lines(24));
  const shown = await field.evaluate(fieldBox);
  expect(shown.h).toBeGreaterThan(tall.h);
  expect(shown.scrolls).toBe(false);

  await writeField(field, lines(79));
  await rendered(page); // The box answers the input a frame later.
  const room = await reactionsInPage.call("floatRoom", bar);
  let bounds = await boxOf(bar);
  expect((await field.evaluate(fieldBox)).scrolls).toBe(true);
  expect(bounds.y).toBeGreaterThanOrEqual(room.top);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(room.bottom);

  const paragraph =
    "This paragraph reads well, but the second sentence assumes the user already knows what the earlier decision was.";
  await writeField(field, `${paragraph} Could we link it, or restate it in a clause?`);
  await rendered(page);
  const wide = await field.evaluate(fieldBox);
  expect(wide.w).toBeGreaterThanOrEqual(rest.w);
  expect(wide.h).toBeGreaterThan(rest.h);
  expect(wide.over).toBeLessThan(0);
  expect(wide.r).toBe(rest.r);
  bounds = await boxOf(bar);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(room.right);
  await page.keyboard.press("Escape");

  await resized(page, 390, 900);
  await selectParagraph(page, "#how-cap");
  await expect(field).toBeVisible();
  await field.click();
  await writeField(field, paragraph);
  await rendered(page);
  bounds = await boxOf(bar);
  expect(bounds.x).toBeGreaterThanOrEqual(8);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(382);
  // Words take the picker's trigger out of its corner, so the field spans the bar.
  await expect(button(bar, "Other responses")).toBeHidden();
  const contentRight = await bar.evaluate(
    (node) =>
      node.getBoundingClientRect().right -
      parseFloat(getComputedStyle(node).paddingRight),
  );
  const narrow = await boxOf(field);
  expectNear(narrow.x + narrow.width, contentRight, 1);

  // A phone has no room for a card, so the draft is sent on a window that has.
  await resized(page, 1200, 900);
  await rendered(page);
  await expect(field).toBeFocused();
  await page.keyboard.press("Enter");
  const card = page.locator(".lf-margin-preview");
  await expect(card).toHaveCSS("opacity", "1");
  const message = await boxOf(card.locator(".lf-msg-body").first());
  const reply = await boxOf(card.locator(".lf-compose-field"));
  const padding = await card.evaluate((node) =>
    parseFloat(getComputedStyle(node).getPropertyValue("--lf-thread-pad")),
  );
  expectNear(message.x + message.width + padding, reply.x + reply.width, 1);
});

test("the response surface preserves a backward drag", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "backward passage",
      '<h1 id="top">Backward passage</h1><p id="para">Sentence with plenty of words to select.</p>',
    ),
  );
  await openPage(page, served.url);
  const box = await page.locator("#para").evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const { left, right, top, height } = range.getBoundingClientRect();
    return { left, right, middle: top + height / 2 };
  });
  await select(page, [box.right - 2, box.middle], [box.left + 2, box.middle], 12);
  await expect(page.locator(BAR)).toBeVisible();
  // The direction decides which end a later Shift-click extends.
  const backward = await page.evaluate(() => {
    const selection = getSelection()!;
    const range = selection.getRangeAt(0);
    return (
      selection.anchorNode === range.endContainer &&
      selection.anchorOffset === range.endOffset
    );
  });
  expect(backward).toBe(true);
});

test("Escape clears the selection and keeps its actions dismissed", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(PANEL_PAGE)).url);
  await selectParagraph(page, "#how-store");
  const bar = page.locator(BAR);
  await expect(bar).toBeVisible();
  await bar.locator("button[data-lf-offer], [data-lf-offer][tabindex]").first().focus();
  await page.keyboard.press("Escape");
  // The keyup half of the press must not raise the bar again.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(await bar.isVisible()).toBe(false);
  expect(await page.evaluate(() => getSelection()!.toString())).toBe("");
});
