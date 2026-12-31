/** The comment box and its card follow what they are about as it scrolls: in every frame
 *  Chrome draws, through scaled and nested scrollers, and during a placement's solve. */
import { firefox, type Locator, type Page } from "playwright/test";
import type * as Landing from "../../../in_page/landing.ts";
import {
  appendAgentReply,
  commentOn,
  readEdges,
  textField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { regionsSideBySide } from "../../harness/pages.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import {
  expectNear,
  type HeldMotionWindow,
  holdMotion,
  marginsLaidOut,
  openNewPage,
  openPage,
  paneScrollBehavior,
  releaseMotion,
  rendered,
  resized,
  scrollSettled,
  sending,
  told,
  waitUntilReady,
  wordBox,
} from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  scrollWrites,
  withLaunchedWatchedBrowser,
} from "../../harness/watches.ts";
import { readCaret } from "../drafts/helpers.ts";
import {
  assertFollowsInEveryFrame,
  cardWrites,
  compositorFrames,
  FOLLOWER_MARK,
  markedFrames,
  rowFor,
  SUBJECT_MARK,
} from "../margin/helpers.ts";
import { cardAtRest } from "../threads/support.ts";
import {
  BOX,
  boxEdges,
  CARD,
  commentOnWords,
  dragWords,
  FIELD,
  firstSlot,
  placement,
  pointAt,
  reopenCard,
  sendFromBox,
  standAt,
  wheelBy,
} from "./helpers.ts";

const landing = inPage<typeof Landing>("tests/in_page/landing.js");

const boundsOf = async (locator: Locator) => (await locator.boundingBox())!;

/** Rows enough to scroll any pane. */
const FINDINGS = Array.from(
  { length: 60 },
  (_, n) => `<p>Finding ${n}: the export wrote tenant ${n} to its archive.</p>`,
).join("");

const PASSAGE = '<p id="paint-target">The export keeps each tenant in an archive.</p>';
const MARKS = `<style>
  #paint-target { background: ${SUBJECT_MARK}; }
  ${BOX} { outline: 8px solid ${FOLLOWER_MARK} !important; }
</style>`;
const tall = (height: number) => `<div style="height:${height}px"></div>`;

interface WheelReturn {
  readonly route: "target" | "selection";
  readonly source: string;
  readonly size: readonly [number, number];
  readonly wheel: number;
  readonly scroller: string | null;
  readonly side: "top" | "right" | "bottom";
  /** Where the pointer wheels, off the box, which stands outside its pane. */
  readonly pointer: (words: { x: number; y: number }) => readonly [number, number];
}

// Each scrolling arrangement once; the two routes alternate between them, since both hand
// the same attachment to the same follower.
const RETURNS: Readonly<Record<string, WheelReturn>> = {
  document: {
    route: "target",
    source: leafPage(
      "Compositor attachment",
      `<h1 id="title">Comments follow the passage</h1>${tall(650)}${PASSAGE}${tall(1800)}`,
      { head: MARKS },
    ),
    size: [900, 600],
    wheel: 1500,
    scroller: null,
    side: "top",
    pointer: () => [100, 350],
  },
  pane: {
    route: "selection",
    source: leafPage(
      "Compositor attachment in a pane",
      '<header><h1 id="title">Comments follow the passage</h1></header>' +
        '<div id="paint-split"><lf-pane id="paint-pane" label="Findings"><div>' +
        `${tall(180)}${PASSAGE}${tall(1600)}</div></lf-pane>` +
        '<lf-pane id="other-pane" label="Notes"><div><p>Notes.</p></div></lf-pane></div>',
      { head: MARKS + regionsSideBySide("paint-split"), layout: "workspace" },
    ),
    size: [1440, 600],
    wheel: 1200,
    scroller: "#paint-pane > div",
    side: "bottom",
    pointer: ({ y }) => [120, y - 40],
  },
  combined: {
    route: "selection",
    source: leafPage(
      "Attachment through both scrolling ancestors",
      `<h1 id="title">Comments follow the passage</h1>${tall(650)}` +
        `<lf-pane id="paint-pane" label="Findings"><div>${tall(100)}${PASSAGE}${tall(1800)}` +
        `</div></lf-pane>${tall(2200)}`,
      {
        // A thick outer marker tells the target from pointed-state paint.
        head: `${MARKS}<style>
          #paint-target { outline: 24px solid ${SUBJECT_MARK} !important; outline-offset: 0 !important; }
          #paint-pane { width: 450px; height: 500px; display: flex; flex-direction: column; }
          #paint-pane > div { overflow: auto; flex: 1; min-height: 0; }
        </style>`,
      },
    ),
    size: [900, 700],
    wheel: 1200,
    scroller: "#paint-pane > div",
    side: "bottom",
    pointer: () => [120, 100],
  },
  code: {
    route: "target",
    source: leafPage(
      "Pointed rows own their attachment",
      '<h1>Comments follow the code row</h1><lf-code id="paint-code"><pre>' +
        Array.from({ length: 64 }, (_, i) => `row_${i + 1} = ${i + 1}`).join("\n") +
        `</pre></lf-code>${tall(800)}`,
      {
        head: `${MARKS}<style>
          #paint-code { display: block; width: 420px; }
          #paint-code .lf-code-source { height: 240px; max-height: 240px; overflow: auto; }
          #paint-code .lf-code-line[data-lf-line="6"] { background: ${SUBJECT_MARK} !important; }
        </style>`,
      },
    ),
    size: [1200, 700],
    wheel: 900,
    scroller: "#paint-code .lf-code-source",
    side: "right",
    pointer: ({ x, y }) => [x + 50, y + 35],
  },
  content: {
    route: "selection",
    source: leafPage(
      "Quoted text owns its inner scroll coordinate",
      '<h1>Comments follow the actual words</h1><p id="paint-target">' +
        "The export keeps each tenant in an archive.<br>" +
        "<span>More lines in this reading region.<br></span>".repeat(50) +
        `</p>${tall(1800)}`,
      {
        head: `${MARKS}<style>
          #paint-target { height: 72px; overflow: auto; background: none; }
          #paint-target::first-line { background: ${SUBJECT_MARK}; }
        </style>`,
      },
    ),
    size: [1000, 700],
    wheel: 1000,
    scroller: "#paint-target",
    side: "bottom",
    pointer: ({ x, y }) => [x + 50, y + 35],
  },
};

for (const [region, given] of Object.entries(RETURNS)) {
  const { route, source, size, wheel, scroller, side, pointer } = given;
  test(`a wheel's return attaches the comment box in the first visible frame (${region}, ${route})`, async ({
    browser,
    browserName,
    serve,
  }) => {
    // Chrome 159 leaves the box out of the first frame that shows its words again, as it
    // does any box placed by CSS anchoring on a plain page with no Leaf code, and the
    // regions it does so in differ by platform (#6539). These cases fail again once Chrome draws that frame.
    const dropped =
      browserName === "chromium" &&
      Number.parseInt(browser.version()) >= 159 &&
      ["document", "code", ...(process.platform === "darwin" ? ["pane"] : [])].includes(
        region,
      );
    const page = await openNewPage(browser, (await serve(source)).url, {
      viewport: { width: size[0], height: size[1] },
    });
    const target = page.locator(
      region === "code"
        ? '#paint-code .lf-code-line[data-lf-line="6"]'
        : "#paint-target",
    );
    const standAt = async (node: Locator, top: number) => {
      await node.evaluate(
        (el, top) => scrollTo(0, el.getBoundingClientRect().top + scrollY - top),
        top,
      );
      await rendered(page);
    };
    if (region === "document") await standAt(target, 400);
    if (region === "pane" || region === "combined") {
      await paneScrollBehavior(page.locator("#paint-pane"), "bounded");
    }
    if (region === "combined") await standAt(page.locator("#paint-pane"), 100);
    if (route === "target") {
      await target.click({ modifiers: ["Alt"], position: { x: 30, y: 10 } });
    } else {
      await commentOnWords(target, "The export keeps each");
    }
    // Short enough to fit the room shown beside the passage: typing never scrolls a region
    // to make more, so a longer draft would slide over the passage instead.
    const field = page.locator(FIELD);
    const words = "Keep these words while the page leaves. ".repeat(2);
    await writeField(field, words);
    await expect(field).toHaveJSProperty("value", words);
    await rendered(page);

    // The passage's own box, the box's height, side and gap give the attachment to expect,
    // independently of the return.
    const box = page.locator(BOX);
    const block = await boundsOf(target);
    const passage =
      region === "content"
        ? await wordBox(target, "The export keeps each tenant in an archive.")
        : block;
    const { y: stood, height } = await boundsOf(box);
    const headLine = (await firstSlot(page)) - stood;
    await expect(box).toHaveAttribute("data-lf-placement", `${side}-start`);
    const top = {
      top: passage.y - 16 - height,
      right: passage.y - 8 - headLine,
      bottom: block.y + block.height + 16,
    }[side];
    expectNear(stood, top, 1, { passage, stood });
    const outset =
      region === "combined"
        ? 24 *
          (await target.evaluate(
            (node) =>
              node.getBoundingClientRect().width / (node as HTMLElement).offsetWidth,
          ))
        : 0;
    const subjectTop = passage.y - outset;
    const offset = top - 8 - subjectTop;

    const frames = await compositorFrames(page, async () => {
      if (region === "combined") {
        await page.mouse.move(880, 650);
        await wheelBy(page, null, 350);
      }
      await page.mouse.move(...pointer(passage));
      await wheelBy(page, scroller, wheel);
      await rendered(page);
      // The box followed the passage out of view. This screenshot can settle outgoing
      // layout but cannot erase a later returning frame.
      const [outgoing] = await markedFrames(page, [
        (await page.screenshot()).toString("base64"),
      ]);
      expect(outgoing!.subject).toBeNull();
      if (region === "code") {
        test.fail(
          dropped,
          "#6539: code editor currently parks at the block top instead of leaving the window",
        );
      }
      expect(
        outgoing!.follower,
        "The editor parked in the window instead of following",
      ).toBeNull();
      if (region === "combined") {
        // Returning the document alone does not reveal the pane's subject.
        await page.mouse.move(880, 650);
        await wheelBy(page, null, -350);
        await page.mouse.move(120, 350);
      }
      await wheelBy(page, scroller, -wheel);
    });
    const detail = JSON.stringify({ offset, subjectTop, frames });
    const left = frames.findIndex(({ subject }) => subject === null);
    const returned = frames.slice(left).filter(({ subject }) => subject !== null);
    expect(left, detail).toBeGreaterThanOrEqual(0);
    expect(returned.length, detail).toBeGreaterThan(0);
    // Chrome downsamples a trace's pictures, so two of their pixels allow the antialiased
    // edges.
    const tolerance = 2 * Math.max(...frames.map(({ scale }) => scale));
    const attached = ({ subject, follower }: (typeof frames)[number]) =>
      follower !== null && Math.abs(follower - subject! - offset) <= tolerance;
    const final = frames.at(-1)!;
    expect(final.subject, detail).not.toBeNull();
    expectNear(final.subject!, subjectTop, tolerance, frames);
    expect(attached(final), detail).toBe(true);
    test.fail(
      dropped,
      "#6539: Chrome drops an anchored box from the first returned frame",
    );
    expect(
      returned.filter((frame) => !attached(frame)),
      detail,
    ).toEqual([]);

    await expect(field).toHaveJSProperty("value", words);
    if (region !== "combined") return;
    await field.click();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    const caret = await readCaret(field);
    // Over the box, which stands outside the pane, a wheel scrolls the page.
    await page.mouse.move(120, 350);
    await wheelBy(page, null, wheel);
    const away = await boundsOf(field);
    expect(away.y + away.height).toBeLessThan(0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("g");
    await page.keyboard.press("i");
    await waitUntilReady(page);
    await expect(field).toBeFocused();
    await expect(field).toHaveJSProperty("value", words);
    expect(await readCaret(field)).toEqual(caret);
    await expect(field).toBeInViewport({ ratio: 1 });
    await expect(target).toBeInViewport({ ratio: 1 });
  });
}

// Each consumer once per posture, the rotated transform shared between them. A sent card
// also has its placement renewed, which starts from the plain follow.
for (const [consumer, posture, transform] of [
  ["editor", "beside", "scale(.8)"],
  ["thread", "beside", "scale(.8) rotate(10deg)"],
  ["editor", "across", "scale(.8) rotate(10deg)"],
  ["reopened", "across", "scale(.8)"],
] as const) {
  test(`a quote's surface follows its scaled inner scroll (${consumer} ${posture} the words, ${transform})`, async ({
    browser,
    serve,
  }) => {
    const across = posture === "across";
    const served = await serve(
      leafPage(
        "Attachment to words inside a scaled scroller",
        '<h1>Review selected words</h1><div id="scaled"><p id="quote">' +
          "First reading line.<br>Second reading line.<br>" +
          "The export keeps each tenant in an archive.<br>" +
          "<span>More lines in this reading region, with a long unwrapped reading line.<br></span>".repeat(
            50,
          ) +
          (across
            ? `<span>${"A long unwrapped reading line. ".repeat(20)}</span>`
            : "") +
          `</p></div>${tall(1200)}`,
        {
          head:
            `<style>#scaled{transform:${transform};transform-origin:left top}` +
            `#quote{height:150px;width:${across ? 1000 : 420}px;` +
            "max-width:none;max-inline-size:none;overflow:auto;white-space:nowrap}</style>",
        },
      ),
    );
    const page = await openNewPage(browser, served.url, {
      viewport: { width: 1200, height: across ? 900 : 700 },
    });
    const quote = page.locator("#quote");
    const wordsAt = () => wordBox(quote, "The export k");
    await dragWords(quote, "The export k");
    await page.keyboard.press("c");
    const field = page.locator(FIELD);
    await expect(field).toBeFocused();
    await page.keyboard.insertText("Words about this quote");
    await rendered(page);
    const editing = consumer === "editor";
    const editor = editing ? await field.elementHandle() : null;
    if (!editing) {
      await page.keyboard.press("Enter");
      await rendered(page);
      if (consumer === "reopened") {
        await expect(page.locator(`${CARD} .lf-page-thread`)).toBeFocused();
        await reopenCard(page);
      }
    }
    const surface = page.locator(editing ? BOX : CARD);
    await expect(surface).toBeVisible();
    const before = { surface: await boundsOf(surface), words: await wordsAt() };
    const stands = await boundsOf(quote);
    if (across) expect(before.surface.y).toBeGreaterThanOrEqual(stands.y);
    else expect(before.surface.x).toBeGreaterThan(before.words.right);
    const overQuote = async () => {
      const box = await boundsOf(quote);
      await page.mouse.move(box.x + 100, box.y + 80);
    };
    await overQuote();
    await page.mouse.wheel(20, 20);
    await page.waitForFunction(() => document.querySelector("#quote")!.scrollTop > 0);
    await scrollSettled(page, "#quote");
    await rendered(page);
    if (!editing) {
      // A layout delivery may renew placement after native scrolling. It keeps the same
      // attachment in every frame rather than publishing a second origin.
      const sampler = await page.evaluateHandle((selector) => {
        const node = document.querySelector("#quote")!;
        const range = document.createRange();
        range.setStart(node.childNodes[4]!, 0);
        range.setEnd(node.childNodes[4]!, 12);
        const frames: { x: number; y: number }[] = [];
        let frame = 0;
        const sample = () => {
          const words = range.getBoundingClientRect();
          const card = document.querySelector(selector)!.getBoundingClientRect();
          frames.push({ x: card.left - words.left, y: card.top - words.top });
          frame = requestAnimationFrame(sample);
        };
        sample();
        return {
          finish: () => {
            cancelAnimationFrame(frame);
            return frames;
          },
        };
      }, CARD);
      await marginsLaidOut(page);
      await rendered(page);
      const frames = await sampler.evaluate(({ finish }) => finish());
      expect(frames.length).toBeGreaterThan(1);
      for (const { x, y } of frames) {
        expectNear(x, frames[0]!.x, 1, frames);
        expectNear(y, frames[0]!.y, 1, frames);
      }
    }
    const after = { surface: await boundsOf(surface), words: await wordsAt() };
    for (const axis of ["x", "y"] as const) {
      expectNear(
        after.surface[axis] - before.surface[axis],
        after.words[axis] - before.words[axis],
        1,
        { before, after },
      );
    }
    if (!editing) {
      // The card's own controls still take presses.
      const reply = textField(surface, { name: "Reply", exact: true });
      await reply.click();
      await expect(reply).toBeFocused();
      return;
    }

    // Typing renews the box's placement after native motion, and its growing frame keeps
    // the quoted line.
    await expect(field).toBeFocused();
    await page.keyboard.insertText(
      "\nAnother line.\nA third line.\nA fourth line.\nA fifth line.",
    );
    await rendered(page);
    const grown = await boundsOf(surface);
    expect(grown.height).toBeGreaterThan(after.surface.height + 10);
    expectNear(grown.x, after.surface.x, 1, { after, grown });
    expectNear(grown.y, after.surface.y, 1, { after, grown });

    // Resizes keep the one native editor, its words and its caret.
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    const draft = async () => ({
      value: await field.evaluate((el) => (el as HTMLTextAreaElement).value),
      caret: await readCaret(field),
    });
    const sameEditor = () => field.evaluate((node, was) => node === was, editor);
    const wrote = await draft();
    await resized(page, 1100, 700);
    await expect(field).toBeFocused();
    expect(await draft()).toEqual(wrote);
    expect(await sameEditor()).toBe(true);
    await page.keyboard.insertText("\nAnother line about the export.\nOne more line.");
    await rendered(page);
    const more = await draft();
    await resized(page, 1200, 700);
    expect(await draft()).toEqual(more);
    expect(await sameEditor()).toBe(true);

    await overQuote();
    await wheelBy(page, "#quote", 500);
    expect((await readEdges(quote)).top).toBeGreaterThan(
      await wordsAt().then(({ y, height }) => y + height),
    );
    await page.keyboard.press("Escape");
    await page.keyboard.press("g");
    await page.keyboard.press("i");
    await expect(field).toBeFocused();
    // Resume writing reveals the quoted words themselves, and the editor whole.
    await expect(async () => {
      const [words, room, box] = [
        await wordsAt(),
        await readEdges(quote),
        await readEdges(field),
      ];
      expect(words.y).toBeGreaterThanOrEqual(room.top - 0.5);
      expect(words.y + words.height).toBeLessThanOrEqual(room.bottom + 0.5);
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.bottom).toBeLessThanOrEqual(700);
    }).toPass();
    expect(await draft()).toEqual(more);
  });
}

test("a row pointed in a scrolling pane keeps its card in the pane", async ({
  browser,
  serve,
}) => {
  // The rows have no ids, so ⌥-click comments on the whole pane, at that row.
  const served = await serve(
    leafPage(
      "Stacked panes",
      '<div id="stack"><lf-pane id="summary" label="Summary"><div>' +
        "<p>What the reader should take from the findings.</p>".repeat(12) +
        `</div></lf-pane><lf-pane id="findings" label="Findings"><div>${FINDINGS}</div></lf-pane></div>`,
      {
        head: "<style>#stack{display:grid;grid-template-rows:360px 1fr}</style>",
        layout: "workspace",
      },
    ),
  );
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 1440, height: 900 },
  });
  const pane = page.locator("#findings");
  await paneScrollBehavior(pane, "bounded");
  const rows = pane.locator(":scope > div");
  await rows.evaluate((el) => (el.scrollTop = 300));
  await pane
    .locator("p")
    .nth(20)
    .click({ modifiers: ["Alt"], position: { x: 40, y: 8 } });
  await writeField(page.locator(FIELD), "Why this row?");
  await sending(page, "comment", () => page.keyboard.press("Enter"));
  const card = page.locator(CARD);
  await expect(card).toBeVisible();
  await rows.evaluate((el) => (el.scrollTop += 600));
  await rendered(page);
  expect((await boundsOf(card)).y).toBeGreaterThanOrEqual(
    (await boundsOf(rows)).y - 0.5,
  );
});

test("a card stays in a pane whose rows all show", async ({ browser, serve }) => {
  // A workspace pane scrolls its rows whether or not they overflow it yet.
  const served = await serve(
    leafPage(
      "Short pane",
      `<div id="split"><lf-pane id="findings" label="Findings"><div>${FINDINGS}</div></lf-pane>` +
        '<lf-pane id="notes" label="Notes"><div><p>Notes open the pane.</p>' +
        '<p id="note">The export keeps each tenant in an archive of its own.</p></div></lf-pane></div>',
      { head: regionsSideBySide("split"), layout: "workspace" },
    ),
  );
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 1440, height: 900 },
  });
  const notes = page.locator("#notes");
  await paneScrollBehavior(notes, "bounded");
  await commentOnWords(page.locator("#note"), "The export keeps each");
  await writeField(page.locator(FIELD), "Why these words?");
  await sending(page, "comment", () => page.keyboard.press("Enter"));
  await expect(page.locator(CARD)).toBeVisible();
  await rendered(page);
  const [card, pane] = [await readEdges(page.locator(CARD)), await readEdges(notes)];
  expect(card.left).toBeGreaterThanOrEqual(pane.left - 0.5);
  expect(card.right).toBeLessThanOrEqual(pane.right + 0.5);
  expect(card.top).toBeGreaterThanOrEqual(pane.top - 0.5);
  expect(card.bottom).toBeLessThanOrEqual(pane.bottom + 0.5);
});

/** Expect an answer to the comment open on `served` to grow the card whole from where it
 *  stands, rather than scroll inside it. */
async function expectAnswerGrowsCard(page: Page, served: ServedPage): Promise<void> {
  const card = page.locator(CARD);
  await expect(card).toBeVisible();
  await cardAtRest(page);
  const stood = await readEdges(card);
  const root = (await served.readEvents()).findLast(({ kind }) => kind === "comment")!;
  await holdMotion(page);
  await appendAgentReply(
    served,
    String(root["id"]),
    "Because each tenant restores alone. ".repeat(12),
  );
  await told(page);
  await expect(card.locator(".lf-msg")).toHaveCount(2);
  await rendered(page);
  const start = await readEdges(card);
  for (const edge of ["left", "top", "right", "bottom"] as const)
    expectNear(start[edge], stood[edge], 0.5, { edge, start, stood });
  // The shift watch judges the step that grows the card past the window's edge on the
  // reading after it.
  for (const ms of [40, 80]) {
    await page.evaluate((at) => {
      for (const motion of (window as HeldMotionWindow).__lfHeld!)
        motion.currentTime = at;
    }, ms);
    await rendered(page);
  }
  await releaseMotion(page);
  await cardAtRest(page);
  expect(
    await card
      .locator(".lf-thread-transcript")
      .evaluate((list) => list.scrollHeight - list.clientHeight),
  ).toBeLessThanOrEqual(1);
}

/** Write a comment in the open box and send it. */
async function askWhy(page: Page): Promise<void> {
  await writeField(page.locator(FIELD), "Why this?");
  await sending(page, "comment", () => page.keyboard.press("Enter"));
}

for (const shown of ["at Fit", "at Fit at the window's foot", "at 100%"] as const) {
  test(`an answer grows the card on a screenshot ${shown} into the window's room`, async ({
    page,
    serve,
  }) => {
    const served = await serve.authored("release-notes");
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const shot = page.locator("#rn-console-shot");
    await shot.getByRole("radio", { name: "Slider", exact: true }).click();
    // Stand it whole where Leaf's own landing brings it, above the panel.
    const foot =
      shown === "at Fit at the window's foot"
        ? 900
        : (await landing.call("band", page)).bottom;
    await shot.evaluate(
      (el, foot) =>
        scrollBy({
          top: el.getBoundingClientRect().bottom - foot,
          behavior: "instant",
        }),
      foot,
    );
    await rendered(page);
    if (shown === "at 100%") {
      await shot.getByRole("button", { name: "Image options" }).click();
      await shot.getByRole("radio", { name: "100%", exact: true }).click();
      await page.keyboard.press("Escape");
    }
    await shot.locator(".lf-shotcomparison").click({
      modifiers: ["Alt"],
      position: { x: (await boundsOf(shot)).width / 4, y: 80 },
    });
    await askWhy(page);
    await expectAnswerGrowsCard(page, served);

    // Held in by the window's head, the card stands in the window's plane, so the page
    // scrolls under it.
    const card = page.locator(CARD);
    await expect(card).toHaveAttribute("data-lf-thread-placement", "above");
    const { top, bottom } = await readEdges(card);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(bottom).toBeLessThanOrEqual(900);
    expect(cardWrites(await scrollWrites(page, [5, 5, -5, 5]))).toEqual([]);
    expectNear((await readEdges(card)).top, top, 0.5);
  });
}

test("an answer grows the card of a pane the page scrolls", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Notes in flow",
      `<lf-pane id="notes" label="Notes"><div>${PASSAGE}${"<p>More notes on the export.</p>".repeat(4)}</div></lf-pane>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await paneScrollBehavior(page.locator("#notes"), "flow");
  await commentOnWords(page.locator("#paint-target"), "The export keeps each");
  await askWhy(page);
  await expectAnswerGrowsCard(page, served);
});

test("a card on a log row stands beside the log and leaves with its row", async ({
  browser,
  serve,
}) => {
  // The log is last, so the rows arriving move nothing below it.
  const served = await serve(
    leafPage(
      "Export log",
      "<p>The export copies each tenant into its own archive.</p>".repeat(3) +
        '<div id="log" data-scrollable="start" style="--lf-scroll-height: 10rem">' +
        '<p id="row-0">The export wrote tenant 0 to its archive.</p>' +
        '<p id="row-1">The export wrote tenant 1 to its archive.</p></div>',
    ),
  );
  const { id } = await served.postEvent(commentOn("row-1", "Why did tenant 1 retry?"));
  await appendAgentReply(served, id, "Its first copy missed four rows. ".repeat(14));
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 1440, height: 900 },
  });
  const log = page.locator("#log");
  const row = page.locator("#row-1");
  const card = page.locator(CARD);
  await rowFor(page, "row-1").locator(".lf-margin-marker").click();
  await expect(card.locator(".lf-msg")).toHaveCount(2);
  // A pointer left resting on the card opens a tooltip that the scrolls below would carry.
  await page.mouse.move(0, 0);
  await expect(page.locator(".lf-preview")).toHaveCount(0);
  await rendered(page);
  const opened = await boundsOf(card);
  await log.evaluate((el) => {
    for (let n = 2; n < 30; n += 1) {
      const line = document.createElement("p");
      line.textContent = `The export wrote tenant ${n} to its archive.`;
      el.append(line);
    }
  });
  await rendered(page);
  const [filled, bounds] = [await boundsOf(card), await boundsOf(log)];
  expect(filled.x).toBeGreaterThanOrEqual(bounds.x + bounds.width - 0.5);
  expect(filled.height).toBeGreaterThan(bounds.height);
  for (const axis of ["x", "y", "height"] as const)
    expectNear(filled[axis], opened[axis], 0.5, { opened, filled });

  // While the row stays inside the log, the log does not cut the card, even once the
  // card's head stands above the log's top.
  const cutTop = () =>
    card.evaluate((el) =>
      parseFloat((el as HTMLElement).style.getPropertyValue("--lf-cut-top") || "0"),
    );
  await log.evaluate(
    (el, over) => (el.scrollTop += over - el.getBoundingClientRect().top + 4),
    filled.y,
  );
  await scrollSettled(page, "#log");
  await rendered(page);
  expect(await cutTop()).toBeLessThanOrEqual(0);
  // Once the row crosses the log's top, the card is cut there and leaves with it.
  await log.evaluate(
    (el, foot) => (el.scrollTop += foot - el.getBoundingClientRect().top + 10),
    (await readEdges(row)).bottom,
  );
  await scrollSettled(page, "#log");
  await rendered(page);
  await expect.poll(cutTop).toBeGreaterThan(5);
  expectNear((await boundsOf(card)).y + (await cutTop()), (await boundsOf(log)).y, 0.5);
});

test("a comment box on words alone in a scroller paints in the frame they scroll", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Words alone in a scroller",
      `<h1>Comments follow the words</h1><p id="quote"><br>Export tenants.${"<br>".repeat(60)}</p>${tall(1200)}`,
      {
        head:
          `<style>#quote { height:320px; overflow:auto; color:${SUBJECT_MARK};` +
          " font: 900 72px/1 sans-serif; -webkit-text-stroke: 6px currentColor; }" +
          ` ${BOX} { outline: 8px solid ${FOLLOWER_MARK} !important; }</style>`,
      },
    ),
  );
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 1200, height: 800 },
  });
  const quote = page.locator("#quote");
  const words = await wordBox(quote, "Export tenants.");
  await commentOnWords(quote, "Exp");
  await expect(page.locator(BOX)).toHaveAttribute("data-lf-plane", "page");
  await rendered(page);
  await page.mouse.move(words.x + 60, words.y + 60);
  await assertFollowsInEveryFrame(page, "#quote");
});

// Playwright's WebKit on Linux draws an anchored box in step too, so the run that can catch
// this is `test-macos` (browser/browser-support.md, "A fixed box anchored to what scrolls,
// in WebKit").
for (const [surface, selector] of [
  ["comment box", BOX],
  ["thread card", CARD],
] as const) {
  test(
    `an open ${surface} scrolls with the page in every frame`,
    { tag: "@webkit" },
    async ({ page, serve }) => {
      const served = await serve(
        leafPage(
          "A passage down the page",
          `<h1>Work</h1>${tall(1200)}${PASSAGE}${tall(1800)}`,
          {
            head:
              `<style>#paint-target { background: ${SUBJECT_MARK}; }` +
              ` ${selector} { outline: 8px solid ${FOLLOWER_MARK} !important; }</style>`,
          },
        ),
      );
      await openPage(page, served.url);
      const target = page.locator("#paint-target");
      await standAt(target, 0.4);
      await pointAt(target);
      await expect(page.locator(FIELD)).toBeFocused();
      if (surface === "thread card") {
        await page.keyboard.insertText("Which archive?");
        await sendFromBox(page);
      }
      await expect(page.locator(selector)).toHaveAttribute("data-lf-plane", "page");
      await rendered(page);
      await page.mouse.move(20, 500);
      await assertFollowsInEveryFrame(page, ":root");
    },
  );
}

test("an open comment box follows its words as a picture over them loads late", async ({
  page,
  serve,
}) => {
  // The page is shorter than its window, so its own size says nothing of the move.
  const served = await serve(
    leafPage("A late picture", `<h1>Work</h1><img id="late" alt="Plan">${PASSAGE}`),
  );
  await openPage(page, served.url);
  const target = page.locator("#paint-target");
  await pointAt(target);
  await expect(page.locator(FIELD)).toBeFocused();
  await rendered(page);
  const offset = async () => (await boxEdges(page)).top - (await boundsOf(target)).y;
  const before = { offset: await offset(), top: (await boundsOf(target)).y };
  await page.locator("#late").evaluate((picture: HTMLImageElement) => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="90"/>';
    picture.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    return picture.decode();
  });
  expect((await boundsOf(target)).y).toBeGreaterThan(before.top + 40);
  await expect
    .poll(async () => Math.abs((await offset()) - before.offset))
    .toBeLessThan(1);
  // The picture, which says no size of its own, moves the page.
  await consumeBrowserErrors(page, { code: "moved-without-input" });
});

test("a wheel during a placement's solve is carried exactly once", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Placement during a wheel",
      "<h1>Keep this quoted passage attached</h1>" +
        '<p id="quote" style="height:150px;width:420px;overflow:auto">' +
        "First reading line.<br>Second reading line.<br>" +
        "The export keeps each tenant in an archive.<br>" +
        `${"More lines in this reading region.<br>".repeat(50)}</p>${tall(1200)}`,
    ),
  );
  await openPage(page, served.url);
  const quote = page.locator("#quote");
  const expectAttached = async () => {
    const state = await placement.call("attached", page);
    expectNear(state.box.x, state.quote.right, 1, state);
    expectNear(state.box.y, state.quote.top, 1, state);
    return state;
  };
  // Each point the wheel can land in the solve, each scroller, and a placement already in
  // place, each at least once. Each places its own box from an unscrolled page and quote.
  for (const [source, read, existing] of [
    ["inner", "before-discovery", false],
    ["document", "before-scroll", true],
    ["inner", "after-scroll", true],
    ["document", "after-scroll", false],
  ] as const) {
    await test.step(`${source}, ${read}, ${existing ? "placed" : "new"}`, async () => {
      await placement.call("placeDuringWheel", quote, read, source, existing);
      await placement.waitFor("solveIs", page, ["entered"]);
      if (read === "before-scroll") await placement.waitFor("solveIs", page, ["read"]);
      else expect(await placement.call("solveIs", page, "read")).toBe(false);
      if (source === "inner") {
        // Clear of the box, which stands beside the words and would take the wheel.
        const box = await boundsOf(quote);
        await page.mouse.move(box.x + 380, box.y + 80);
        await wheelBy(page, "#quote", 30);
      } else {
        await page.mouse.move(100, 500);
        await wheelBy(page, null, 30);
      }
      if (existing) {
        await page.screenshot();
        await expectAttached();
      }
      await placement.call("releaseSolve", page);
      await page.screenshot();
      expect((await expectAttached()).plane).toBe("page");
    });
  }
});

test(
  "a box the window takes in keeps its far edge at a fractional zoom",
  { tag: "@firefox" },
  async ({ browserName, cpuThrottle, launchOptions, serve, watchShifts }) => {
    test.skip(
      browserName !== "firefox",
      "exercises Firefox's 110% zoom via layout.css.devPixelsPerPx",
    );
    const served = await serve(
      leafPage(
        "Beside the words",
        '<p id="subject" style="position: absolute; top: 400px; right: 24px; width: 360px">' +
          "A paragraph at the window's edge, with room to comment only left of it. ".repeat(
            8,
          ) +
          `</p>${tall(3000)}`,
      ),
    );
    await withLaunchedWatchedBrowser(
      () =>
        firefox.launch({
          ...launchOptions,
          firefoxUserPrefs: {
            ...launchOptions.firefoxUserPrefs,
            "layout.css.devPixelsPerPx": "1.1",
          },
        }),
      { watchShifts, cpuThrottle },
      async (watched) => {
        const page = await openPage(
          await watched.newPage({ viewport: { width: 1280, height: 800 } }),
          served.url,
        );
        // The window stands a fraction of a pixel wide.
        expect(await page.evaluate(() => visualViewport!.width % 1)).toBeGreaterThan(
          0.1,
        );
        const box = page.locator(BOX);
        await page.locator("#subject").click({ modifiers: ["Alt"] });
        await expect(box).toHaveAttribute("data-lf-placement", /^left/);
        await expect(box).toHaveAttribute("data-lf-plane", "page");
        await rendered(page);
        const beside = await boxEdges(page);
        await wheelBy(page, null, 500);
        await expect(box).toHaveAttribute("data-lf-plane", "window");
        await rendered(page);
        // Firefox lays out in sixtieths of a pixel, so the edge may land one of them off.
        expectNear((await boxEdges(page)).right, beside.right, 1 / 60 + 1e-9);
      },
    );
  },
);
