/** Send's corner under a mouse: a comment box's words run the whole line, and Send stands
 *  in the corner they leave free (`response.css`; `text-field.ts`, `:state(corner-taken)`;
 *  `records/field-frame.ts`, `data-lf-send-pointed` and `data-lf-send-armed`). Under a
 *  finger, Send takes a row of its own once they reach it (`:state(actions-reached)`).
 *  Also what every box does alike: where its actions stand, and how a long draft
 *  scrolls. */
import type { Locator, Page } from "playwright/test";
import {
  EDITOR_ROOTS,
  type EditorRootsWindow,
  textField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { QUESTION_PAGE } from "../../harness/pages.ts";
import { expectNear, openPage, rendered, sending } from "../../harness/waits.ts";
import {
  COMMENT_ON_QUESTION,
  LONG_THREAD_PAGE,
  LONG_THREAD_ROOT,
} from "../margin/helpers.ts";
import { FAKE_RECOGNITION } from "./helpers.ts";

// How long the pointer rests on Send before it takes a press (`DWELL` in
// `browser/runtime/lib/hover-dwell.ts`).
const SEND_DWELL = 150;

// Each fade Send starts is kept as whether the words held its corner then.
const RECORD_SEND_FADES = `(() => {
  window.__lfSendFades = [];
  addEventListener('transitionrun', event => {
    const send = event.target;
    if (!(send instanceof Element) || !send.matches('.lf-compose-submit') || event.propertyName !== 'opacity') return;
    const words = send.parentElement.querySelector(':scope > leaf-text');
    window.__lfSendFades.push(words.matches(':state(corner-taken)'));
  }, true);
})()`;

interface SendCornerWindow extends EditorRootsWindow {
  __lfSendFades?: boolean[];
}

interface CornerReading {
  readonly taken: boolean;
  readonly shown: boolean;
  readonly presses: boolean;
  readonly middle: readonly [number, number];
  readonly disc: number;
  readonly line: number;
  readonly rowEnd: number;
  readonly rowMiddle: number;
  readonly sendStart: number;
  readonly value: string;
}

// Send as the user meets it, beside the last row of the field's words: whether it shows,
// whether a press at its middle reaches it, the size of its disc, and where that row
// stands and where its last glyph ends. A space at a row's end hangs past the line, so
// it says nothing about where the line lets words run.
function readCorner(field: Locator): Promise<CornerReading> {
  return field.evaluate((el) => {
    const send = el.querySelector<HTMLElement>(":scope > .lf-compose-submit")!;
    const words = el.querySelector<HTMLTextAreaElement>(":scope > leaf-text")!;
    const box = send.getBoundingClientRect();
    const middle: readonly [number, number] = [
      box.left + box.width / 2,
      box.top + box.height / 2,
    ];
    const lines = (window as SendCornerWindow).editorRoots
      ?.get(words)
      ?.querySelectorAll(".cm-line");
    const lastLine = lines?.[lines.length - 1];
    if (!lastLine) throw new Error("missing .cm-line in leaf-text shadow root");
    const text = document.createRange();
    text.selectNodeContents(lastLine);
    const walk = document.createTreeWalker(lastLine, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const glyph = (node as Text).data.search(/\S\s*$/);
      if (glyph >= 0) text.setEnd(node, glyph + 1);
    }
    const row = [...text.getClientRects()].filter((rect) => rect.width).at(-1);
    return {
      taken: words.matches(":state(corner-taken)"),
      shown: getComputedStyle(send).opacity === "1",
      presses: send.contains(document.elementFromPoint(middle[0], middle[1])),
      middle,
      disc: Number.parseFloat(getComputedStyle(send, "::before").blockSize),
      line: Number.parseFloat(getComputedStyle(words).lineHeight),
      rowEnd: row?.right ?? 0,
      rowMiddle: row ? (row.top + row.bottom) / 2 : 0,
      sendStart: box.left,
      value: words.value,
    };
  });
}

const SENTENCE =
  "Name the runner in the step itself, since the manifest the supervisor reads is " +
  "written later and a reviewer reading this list cannot see it yet";

async function openCardReply(page: Page): Promise<Locator> {
  await page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click();
  const card = page.locator(".lf-margin-preview");
  await textField(card, { name: "Reply", exact: true }).click();
  return card.locator(".lf-thread-reply .lf-compose-field");
}

async function openPanelField(page: Page): Promise<Locator> {
  await page.locator(".lf-fp-field leaf-text").click();
  return page.locator(".lf-fp-field .lf-compose-field");
}

/** Type the sentence a character at a time until the last row's words run into Send's
 *  column (or `room` pixels before it), and return the reading there. */
async function typeToTheCorner(
  page: Page,
  field: Locator,
  room = 0,
): Promise<CornerReading> {
  for (const character of SENTENCE.repeat(3)) {
    await page.keyboard.type(character);
    await rendered(page);
    const reading = await readCorner(field);
    if (reading.rowEnd > reading.sendStart - room) return reading;
  }
  throw new Error("three sentences never ran the words into Send's column");
}

async function arrive(page: Page, at: readonly [number, number]): Promise<void> {
  await page.mouse.move(at[0] - 120, at[1]);
  await page.mouse.move(at[0], at[1], { steps: 3 });
}

async function settled(page: Page, field: Locator): Promise<void> {
  await rendered(page);
  await expect
    .poll(() => field.evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(0);
}

for (const commentBox of ["card", "panel"] as const) {
  test(`send leaves the corner to the words and takes a press after a rest (${commentBox})`, async ({
    page,
    serve,
  }) => {
    // The words run under Send's column, and Send stands in the corner until the row
    // beside it reaches it, leaving at once and fading back as the row leaves it free.
    // Then a press there is the words': a quick press places the caret, so a click on
    // the last letters never sends. Pointing at the corner shows Send over the words at
    // once, in a square no taller than the row, and it takes a press once the pointer
    // has rested there; typing puts it away again.
    const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
    await page.addInitScript(EDITOR_ROOTS);
    await page.addInitScript(RECORD_SEND_FADES);
    await openPage(page, served.url);
    const field =
      commentBox === "card" ? await openCardReply(page) : await openPanelField(page);

    await page.keyboard.type("Short");
    await rendered(page);
    const free = await readCorner(field);
    expect(free.shown && free.presses, JSON.stringify(free)).toBe(true);

    const taken = await typeToTheCorner(page, field);
    expect(taken.taken && !taken.shown && !taken.presses, JSON.stringify(taken)).toBe(
      true,
    );

    // The row leaves the corner free again, the words and the caret after them, and
    // Send fades back into it.
    let erased = 0;
    while ((await readCorner(field)).taken) {
      await page.keyboard.press("Backspace");
      await rendered(page);
      erased += 1;
    }
    await page.waitForFunction(() =>
      Boolean((window as SendCornerWindow).__lfSendFades?.includes(false)),
    );
    await page.keyboard.type(taken.value.slice(-erased));
    await rendered(page);
    expect((await readCorner(field)).taken).toBe(true);

    // A quick press: the pointer arrives and presses just short of the rest that arms
    // Send, on a paused clock, however slowly the driver delivers the moves.
    await page.keyboard.press("ControlOrMeta+Home");
    await page.clock.install();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
    await arrive(page, taken.middle);
    await page.clock.runFor(SEND_DWELL - 1);
    const pointed = await readCorner(field);
    expect(pointed.shown && !pointed.presses, JSON.stringify(pointed)).toBe(true);
    await page.mouse.down();
    await page.mouse.up();
    await page.keyboard.type("Z");
    const placed = await readCorner(field);
    expect(placed.value.indexOf("Z"), placed.value).toBeGreaterThanOrEqual(
      placed.value.length - 4,
    );
    expect(placed.shown, "typing left Send over the words").toBe(false);

    // A rest: Send shows on arrival, and takes a press once the pointer has stayed.
    await arrive(page, taken.middle);
    await page.clock.runFor(SEND_DWELL);
    const rested = await readCorner(field);
    expect(rested.shown && rested.presses, JSON.stringify(rested)).toBe(true);
    expect(rested.disc, JSON.stringify(rested)).toBeLessThanOrEqual(rested.line);
    expect(
      Math.abs(rested.middle[1] - rested.rowMiddle),
      JSON.stringify(rested),
    ).toBeLessThanOrEqual(1);
    await page.clock.resume();
    await sending(page, "the draft", async () => {
      await page.mouse.down();
      await page.mouse.up();
    });
    await expect(field.locator(":scope > leaf-text")).toHaveJSProperty("value", "");
    // Only the corner coming free fades Send in: it leaves the words, and shows over
    // them for the pointer, at once.
    const fades = await page.evaluate(
      () => (window as SendCornerWindow).__lfSendFades ?? [],
    );
    expect(fades).not.toContain(true);
  });
}

/** Where the symbol in the field's corner ends its drawing and stands on its line, and
 *  where the field lets its words end. */
function readSymbol(field: Locator, press: string) {
  return field.evaluate((el, selector) => {
    const symbol = el
      .querySelector(`:scope > ${selector} svg`)!
      .getBoundingClientRect();
    const words = el.querySelector(":scope > leaf-text")!;
    const { borderRightWidth, lineHeight, paddingBottom, paddingRight } =
      getComputedStyle(words);
    return {
      // Each symbol keeps 3px of its box clear on either side (controls.css).
      end: symbol.right - 3,
      middle: (symbol.top + symbol.bottom) / 2,
      wordsEnd:
        words.getBoundingClientRect().right -
        Number.parseFloat(borderRightWidth) -
        Number.parseFloat(paddingRight),
      lineMiddle:
        words.getBoundingClientRect().bottom -
        Number.parseFloat(paddingBottom) -
        Number.parseFloat(lineHeight) / 2,
    };
  }, press);
}

test("every box ends its last line, and scrolls a long draft, the same way", async ({
  page,
  serve,
}) => {
  // Every box states only its words' padding, and one rule stands its actions by them
  // (`response.css`, `.lf-compose-field`), so the first word swaps the microphone for
  // Send in place, in a card, a widget and the floating panel alike.
  const served = await serve(QUESTION_PAGE, { events: [COMMENT_ON_QUESTION] });
  await page.addInitScript(FAKE_RECOGNITION);
  await openPage(page, served.url);
  await page.locator('[data-lf-margin-for="bracket"] .lf-margin-marker').click();
  for (const box of [
    ".lf-margin-preview .lf-thread-reply",
    "#jobs .lf-options-write",
    ".lf-fp-field",
    ".lf-anchored-comment-box",
  ]) {
    if (box === ".lf-anchored-comment-box")
      await page.locator("#mounts-p").click({ modifiers: ["Alt"] });
    const field = page.locator(`${box} .lf-compose-field`);
    await field.locator(":scope > leaf-text").click();
    await expect(field.locator(":scope > .lf-compose-dictate")).toBeVisible();
    const microphone = await readSymbol(field, ".lf-compose-dictate");
    await page.keyboard.type("Short");
    await rendered(page);
    const send = await readSymbol(field, ".lf-compose-submit");
    expectNear(send.end, send.wordsEnd, 0.5, { box, send });
    expectNear(send.middle, send.lineMiddle, 0.5, { box, send });
    expectNear(microphone.end, send.end, 0.5, { box, microphone, send });
    expectNear(microphone.middle, send.middle, 0.5, { box, microphone, send });
    // A long draft stops the box at half the window, or for a floating comment box at its
    // room, and fades out at each edge it runs past.
    await page.keyboard.insertText("\nOne more line.".repeat(80));
    const words = field.locator(":scope > leaf-text");
    await words.evaluate((el) =>
      el.scrollTo(0, (el.scrollHeight - el.clientHeight) / 2),
    );
    await expect(words).toHaveCSS(
      "mask-image",
      "linear-gradient(rgba(0, 0, 0, 0), rgb(0, 0, 0) 16px, " +
        "rgb(0, 0, 0) calc(100% - 16px), rgba(0, 0, 0, 0))",
    );
    if (box !== ".lf-anchored-comment-box")
      expectNear(
        (await words.boundingBox())!.height,
        page.viewportSize()!.height / 2,
        1,
      );
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Delete");
    await expect(field).not.toHaveAttribute("data-lf-words");
  }
});

test("a box's key gives way to words that reach it", async ({ page, serve }) => {
  // A reply box holding words says the key that enters it just before Send, on Send's
  // line, while the words' last row leaves that room free, and the key gives way once
  // the row reaches it, as Send gives way to words that reach Send (`response.css`,
  // `.lf-compose-key`; `text-field.ts`, `:state(key-corner-taken)`). Send keeps its own
  // corner: words that reach the key alone leave Send standing.
  const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
  await page.addInitScript(EDITOR_ROOTS);
  await openPage(page, served.url);
  const card = page.locator(".lf-margin-preview .lf-page-thread");
  const field = await openCardReply(page);
  const key = field.locator(":scope > .lf-compose-key");
  const words = field.locator(":scope > leaf-text");

  const standOnTheCard = async () => {
    await page.locator("#title").click();
    await page.keyboard.press("t");
    await expect(card).toBeFocused();
    await expect(key).toHaveText("c");
    await rendered(page);
    return key.evaluate((el) => getComputedStyle(el).opacity);
  };

  await page.keyboard.type("Short");
  expect(await standOnTheCard()).toBe("1");

  await words.click();
  await page.keyboard.press("ControlOrMeta+End");
  // The key's room before Send's corner, as the field reads it.
  const room = await words.evaluate((w) => {
    const s = getComputedStyle(w);
    return (
      Number.parseFloat(s.getPropertyValue("--lf-field-key-corner")) -
      Number.parseFloat(s.getPropertyValue("--lf-field-corner"))
    );
  });
  expect(room).toBeGreaterThan(0);

  const reading = await typeToTheCorner(page, field, room);
  expect(reading.rowEnd, JSON.stringify(reading)).toBeLessThan(reading.sendStart);
  expect(await standOnTheCard()).toBe("0");
  expect(await words.evaluate((w) => w.matches(":state(key-corner-taken)"))).toBe(true);
  expect((await readCorner(field)).shown).toBe(true);
});

for (const marker of ["", "- "] as const) {
  test(`send follows the corner when an edit adds or removes a line (${marker ? "list" : "plain"})`, async ({
    page,
    serve,
  }) => {
    // A line the user starts after the panel's last row frees the corner, and joining
    // it back with Backspace fills it again. The panel's field grows and shrinks at its
    // top in one frame; once Send's fade settles, Send shows beside the free corner and
    // stays away from the words that reach it. A list item's words alone reach the
    // corner, not the box its lines stand in, which is as wide as the field.
    const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
    await page.addInitScript(EDITOR_ROOTS);
    await openPage(page, served.url);
    const field = await openPanelField(page);
    await page.keyboard.type(`${marker}A line above.`);
    await page.keyboard.press("Shift+Enter");
    await typeToTheCorner(page, field);

    await page.keyboard.press("Shift+Enter");
    await settled(page, field);
    const split = await readCorner(field);
    expect(split.shown && split.presses, JSON.stringify(split)).toBe(true);

    // The line break, and the marker the new line began with.
    for (let taken = 0; taken <= marker.length; taken++)
      await page.keyboard.press("Backspace");
    await settled(page, field);
    const joined = await readCorner(field);
    expect(joined.rowEnd, JSON.stringify(joined)).toBeGreaterThan(joined.sendStart);
    expect(!joined.shown && !joined.presses, JSON.stringify(joined)).toBe(true);
  });
}

test(
  "under a finger the words run the whole line, and Send stands clear of them",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_THREAD_PAGE, { events: [LONG_THREAD_ROOT] });
    const page = await browser.newPage({
      hasTouch: true,
      viewport: { width: 402, height: 626 },
    });
    await page.addInitScript(EDITOR_ROOTS);
    await openPage(page, served.url);
    await page.locator(".lf-fp-field leaf-text").tap();
    const field = page.locator(".lf-fp-field .lf-compose-field");
    const words = field.locator(":scope > leaf-text");
    // The field's height, whether Send has a row of its own, and how far the foot of what
    // shows of the words stands over Send's middle.
    const read = async () => ({
      ...(await readCorner(field)),
      ...(await words.evaluate((el) => {
        const { borderBottomWidth } = getComputedStyle(el);
        const { bottom, height } = el.getBoundingClientRect();
        const send = el.parentElement!.querySelector(".lf-compose-submit")!;
        const at = send.getBoundingClientRect();
        return {
          own: el.matches(":state(actions-reached)"),
          height,
          over:
            (at.top + at.bottom) / 2 - (bottom - Number.parseFloat(borderBottomWidth)),
        };
      })),
    });

    await page.keyboard.type("Short");
    await rendered(page);
    const beside = await read();
    expect(beside.own).toBe(false);
    expectNear(beside.middle[1], beside.rowMiddle, 1, beside);

    // The last row reaches Send, which moves to a row of its own, and the words go on past
    // where it stood. The line they wrap onto takes that row's place.
    await typeToTheCorner(page, field);
    const reached = await read();
    expect(reached.own, JSON.stringify(reached)).toBe(true);
    expect(reached.presses).toBe(true);
    expectNear(reached.height, beside.height + beside.line, 1, { beside, reached });
    expectNear(reached.middle[1], reached.rowMiddle + reached.line, 1, reached);
    let widest = reached.rowEnd;
    for (const character of SENTENCE) {
      await page.keyboard.type(character);
      await rendered(page);
      const now = await read();
      expectNear(now.height, reached.height, 1, { now, reached });
      widest = Math.max(widest, now.rowEnd);
      if (!now.own) break;
    }
    const wrapped = await read();
    expect(wrapped.own, JSON.stringify(wrapped)).toBe(false);
    expect(widest).toBeGreaterThan(reached.middle[0]);
    expectNear(wrapped.middle[1], wrapped.rowMiddle, 1, wrapped);

    // In a box at its full height too, the row goes once the words no longer need it.
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Delete");
    await page.keyboard.insertText("A");
    while (!(await read()).own) {
      await page.keyboard.insertText("\nA");
      await rendered(page);
    }
    for (let taken = 0; taken < 2; taken++) await page.keyboard.press("Backspace");
    await rendered(page);
    const full = await read();
    expect(full.own, JSON.stringify(full)).toBe(false);
    const filled = await typeToTheCorner(page, field);
    expect((await read()).own).toBe(true);
    for (let typed = full.value.length; typed < filled.value.length; typed++)
      await page.keyboard.press("Backspace");
    await rendered(page);
    expect(await read()).toEqual(full);

    // A draft longer than its box scrolls over Send's row, never under Send.
    await page.keyboard.insertText("\nOne more line.".repeat(80));
    for (const part of [0, 0.5, 1]) {
      await words.evaluate(
        (el, at) => el.scrollTo(0, (el.scrollHeight - el.clientHeight) * at),
        part,
      );
      await rendered(page);
      const long = await read();
      expect(long.own && long.presses, JSON.stringify(long)).toBe(true);
      expectNear(long.over, long.line / 2, 1, long);
    }
  },
);
