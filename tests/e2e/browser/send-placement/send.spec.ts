/** How Send turns the comment box into its card: the growth out of the field, the words'
 *  line breaks, the page scrolling in the same task, and a phone's thread. */
import type { Page } from "playwright/test";
import { selectionField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { regionsSideBySide } from "../../harness/pages.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  holdMatching,
  paneScrollBehavior,
  panelSettled,
  rendered,
  sending,
} from "../../harness/waits.ts";
import { expectNear, openNewPage, readEdges } from "../margin/helpers.ts";
import { holdMotion } from "../threads/support.ts";
import {
  BOX,
  boxEdges,
  CARD,
  commentOnWords,
  FIELD,
  linesOf,
  openSized,
  PAGE,
  placement,
  pointAt,
  sendFromBox,
} from "./helpers.ts";

type HeldMotion = Window & { __lfHeld: Animation[] };

test("a sent card grows inside its reading region", async ({ browser, serve }) => {
  const served = await serve(
    leafPage(
      "Growth in a pane",
      '<div id="grow-split"><lf-pane id="grow-pane" label="Findings"><div>' +
        '<div style="height:180px"></div>' +
        '<p id="grow-target">The export keeps each tenant in an archive.</p>' +
        '<div style="height:1600px"></div></div></lf-pane>' +
        '<lf-pane id="grow-notes" label="Notes"><div><p>Notes.</p></div></lf-pane></div>',
      { head: regionsSideBySide("grow-split"), layout: "workspace" },
    ),
  );
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 1440, height: 600 },
  });
  await paneScrollBehavior(page.locator("#grow-pane"), "bounded");
  await commentOnWords(page.locator("#grow-target"), "The export keeps each");
  await page.keyboard.insertText("Keep the growth inside the pane.");
  await rendered(page);
  // The region cuts the card by its clip path. Read each edge the cut gives while the card
  // grows and once it rests.
  const cuts = await page.evaluateHandle((selector) => {
    const read = () => {
      const card = document.querySelector(selector);
      const face = card?.querySelector(".lf-margin-preview-card");
      if (!card || !face) return null;
      const [edges = ""] = getComputedStyle(card).clipPath.split("round");
      const [top, right = top, bottom = top, left = right] = (
        edges.match(/-?[\d.]+/g) ?? []
      ).map(Number);
      return {
        growing: face.getAnimations().length > 0,
        cut: [top, right, bottom, left],
      };
    };
    const growing: (number | undefined)[][] = [];
    let frame = 0;
    const sample = () => {
      const now = read();
      if (now?.growing) growing.push(now.cut);
      frame = requestAnimationFrame(sample);
    };
    frame = requestAnimationFrame(sample);
    return {
      finish: () => {
        cancelAnimationFrame(frame);
        return { growing, rest: read()!.cut };
      },
    };
  }, CARD);
  await sending(page, "comment", () => page.keyboard.press("Enter"));
  await expect(page.locator(CARD)).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator(`${CARD} .lf-margin-preview-card`)
        .evaluate((face) => face.getAnimations().length),
    )
    .toBe(0);
  const { growing, rest } = await cuts.evaluate(({ finish }) => finish());
  const detail = JSON.stringify({ growing, rest });
  expect(rest, detail).not.toContain(undefined);
  expect(Math.max(...(rest as number[])), detail).toBeGreaterThan(-48);
  expect(growing.length, "Send grows the card out of the box").toBeGreaterThan(0);
  expect(
    growing.filter((cut) => cut.some((edge, i) => !(edge! >= rest[i]! - 0.5))),
    detail,
  ).toEqual([]);
});

for (const touch of [false, true]) {
  test(`a comment and a reply keep their line breaks once sent (${touch ? "touch" : "mouse"})`, async ({
    browser,
    serve,
  }) => {
    const page = await openSized(browser, await serve(PAGE), 1200, 900, {
      reducedMotion: "no-preference",
      hasTouch: touch,
      isMobile: touch,
    });
    // A finger's Return starts a new line, so touch sends with the box's own button.
    await pointAt(page.locator("#step-workspace"));
    await page.keyboard.insertText(
      "This step should say which runner it targets, and whether the workspace it " +
        "leaves behind is kept for inspection once a run fails.",
    );
    await rendered(page);
    const wordsOf = async (lines: ReturnType<typeof linesOf>) =>
      (await lines).map(({ words }) => words);
    const commented = await wordsOf(linesOf(page.locator(FIELD)));
    expect(commented.length).toBeGreaterThan(1);
    if (touch) {
      await page
        .locator(BOX)
        .getByRole("button", { name: "Comment", exact: true })
        .tap();
    } else {
      await page.keyboard.press("Enter");
    }
    const card = page.locator(CARD);
    await expect(card).toHaveAttribute("data-lf-thread-placement", /./);
    await rendered(page);
    const messages = card.locator(".lf-msg[data-lf-author=user]");
    expect(await wordsOf(linesOf(messages.first().locator(".lf-msg-text")))).toEqual(
      commented,
    );

    const reply = card.locator(".lf-thread-reply leaf-text");
    await (touch ? reply.tap() : reply.click());
    await page.keyboard.insertText(
      "Name the runner in the step itself, since the manifest the supervisor reads " +
        "is written later and a reviewer reading this list cannot see it yet. Say " +
        "whether a failed run keeps its workspace for inspection, and who removes it " +
        "once the inspection is over, so the next job never starts on its leftovers.",
    );
    await rendered(page);
    const typed = await wordsOf(linesOf(reply));
    await sending(page, "reply", () =>
      touch
        ? card.locator(".lf-thread-reply .lf-compose-submit").tap()
        : page.keyboard.press("Enter"),
    );
    await expect(messages).toHaveCount(2);
    await rendered(page);
    expect(await wordsOf(linesOf(messages.last().locator(".lf-msg-text")))).toEqual(
      typed,
    );
  });
}

for (const { side, width, height, at } of [
  { side: "right", width: 1440, height: 900, at: 0.4 },
  { side: "above", width: 1024, height: 600, at: 0.75 },
]) {
  test(`Send expands the card outward from the comment field (${side})`, async ({
    browser,
    serve,
  }) => {
    const page = await openSized(browser, await serve(PAGE), width, height, {
      reducedMotion: "no-preference",
    });
    const subject = page.locator("#step-workspace");
    await subject.evaluate(
      (el, at) =>
        scrollTo(0, el.getBoundingClientRect().top + scrollY - innerHeight * at),
      at,
    );
    await rendered(page);
    await pointAt(subject);
    await page.keyboard.insertText(`Outward expand check (${side}).`);
    await rendered(page);
    const field = await readEdges(page.locator(`${BOX} .lf-compose-field`));
    const card = page.locator(CARD);
    // The messages the user sees stay inside the face, and the first one opaque and still.
    const expansion = async () => {
      const now = await placement.call("expansion", card);
      expect(now).toMatchObject({ opacity: 1, translate: "none" });
      expect(now.seenList!.top).toBeGreaterThanOrEqual(now.face.top - 0.5);
      expect(now.seenList!.bottom).toBeLessThanOrEqual(now.face.bottom + 0.5);
      return now;
    };
    const posts = await holdMatching(page, (request) => request.method() === "POST");
    let start: Awaited<ReturnType<typeof expansion>>;
    try {
      await holdMotion(page);
      await page.keyboard.press("Enter");
      const comment = await posts.next();
      await expect(card).toBeVisible();
      await rendered(page);
      await expect(card).toHaveAttribute("data-lf-thread-placement", side);
      await placement.call("noteExpansion", card);
      start = await expansion();
      expect(start.animCount).toBeGreaterThan(0);
      expect(start.duration).toBeGreaterThan(0);
      expectNear(start.face.top, field.top, 1, { field, start });
      expectNear(start.face.bottom, field.bottom, 1, { field, start });
      await comment.continue();
    } finally {
      await posts.release();
    }
    // The server's answer keeps the same motion running.
    await expect(card.locator(".lf-msg:first-child")).not.toHaveAttribute(
      "aria-busy",
      "true",
    );
    await rendered(page);
    expect((await placement.call("expansion", card)).sameAnim).toBe(true);

    await page.evaluate((ms) => {
      for (const motion of (window as unknown as HeldMotion).__lfHeld)
        motion.currentTime = ms;
    }, start.duration * 0.5);
    const mid = await expansion();
    expect(mid.face.top).toBeGreaterThan(mid.card.top + 1);
    expect(mid.face.top).toBeLessThan(field.top - 1);
    expect(mid.face.bottom).toBeGreaterThan(field.bottom + 1);
    expect(mid.face.bottom).toBeLessThan(mid.card.bottom - 1);
    expectNear(mid.bodyTop, start.bodyTop, 0.75, { start, mid });

    await page.evaluate(() => {
      for (const motion of (window as unknown as HeldMotion).__lfHeld.splice(0))
        motion.finish();
    });
    await rendered(page);
    const rest = await placement.call("expansion", card);
    expectNear(rest.face.top, rest.card.top, 1, rest);
    expectNear(rest.face.bottom, rest.card.bottom, 1, rest);
    expectNear(rest.bodyTop, start.bodyTop, 0.75, { start, rest });
    expect(rest.overflows).toBe(false);
  });
}

test("a Send in the task that scrolls the page opens the card where the box stood", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Send in the task that scrolls",
      '<div style="height:900px"></div>' +
        '<p id="subject">Keep this comment by the passage it is about.</p>' +
        '<div style="height:1800px"></div>',
    ),
  );
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 1280, height: 800 },
  });
  const subject = page.locator("#subject");
  await subject.evaluate((node) =>
    scrollTo(0, node.getBoundingClientRect().top + scrollY - 200),
  );
  await rendered(page);
  await page.keyboard.press("/");
  await page.keyboard.insertText("the passage it is about");
  await page.keyboard.press("Enter");
  await page.locator(FIELD).click();
  await page.keyboard.insertText("Why this passage?");
  await rendered(page);
  await expect(page.locator(BOX)).toHaveAttribute("data-lf-plane", "page");
  const before = await boxEdges(page);
  const words = await readEdges(subject);
  // Enter scrolls the page, and the box's own handler sends in that same task, with no
  // frame drawn between them. Chrome reports an anchored box's old client rectangle for a
  // frame or two after a scroll, so a frame read then is off by the scroll.
  await page.evaluate(() =>
    addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Enter") scrollBy({ top: 120, behavior: "instant" });
      },
      { capture: true, once: true },
    ),
  );
  const after = await sendFromBox(page);
  const moved = await readEdges(subject);
  expectNear(moved.top, words.top - 120, 1, { words, moved });
  expectNear(after.top - moved.top, before.top - words.top, 2, {
    before,
    words,
    after,
    moved,
  });
});

test("a phone's Send keeps every line of a passage clear of its thread", async ({
  browser,
  serve,
}) => {
  const line = "<p>A line that gives the page its length.</p>";
  const served = await serve(
    leafPage(
      "Phone send",
      line.repeat(12) +
        '<p id="passage">The kiln held its heat through the night, so the second firing ' +
        "started warm and reached its peak an hour early. The glaze ran further than the " +
        "test tiles had, and three of the bowls stuck to the shelf.</p>" +
        line.repeat(12) +
        '<pre id="code" style="white-space: pre-wrap"><code>const total = ' +
        `${"checks + ".repeat(14)}0;</code></pre>` +
        line.repeat(12) +
        '<lf-text-document id="log" label="Log"><pre>10:01 started\n' +
        "10:02 the kiln door opened for a moment and the fan came on with it\n" +
        "10:03 stopped\n</pre></lf-text-document>" +
        line.repeat(24),
    ),
  );
  const page: Page = await openSized(browser, served, 390, 844, {
    hasTouch: true,
    isMobile: true,
  });
  for (const [name, words] of [
    ["passage", page.locator("#passage")],
    ["code line", page.locator("#code code")],
    ["log line", page.locator("#log").getByText("the kiln door opened")],
  ] as const) {
    await test.step(name, async () => {
      // The words' last line stands at the window's foot.
      await words.evaluate((node) =>
        scrollBy(0, node.getBoundingClientRect().bottom - innerHeight + 8),
      );
      await rendered(page);
      await words.evaluate((node) => getSelection()!.selectAllChildren(node));
      await selectionField(page).tap();
      await page.keyboard.insertText("Why this?");
      await rendered(page);
      const before = await page.evaluate(() => scrollY);
      await sending(page, "comment", () =>
        page.locator(BOX).getByRole("button", { name: "Comment", exact: true }).tap(),
      );
      await expect(page.locator(".lf-fp-messages .lf-msg")).toHaveCount(1);
      await panelSettled(page);
      const lines = await words.evaluate((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return [...range.getClientRects()].map(({ top, bottom }) => ({ top, bottom }));
      });
      const card = (await page.locator(".lf-fp-card").boundingBox())!;
      const after = await page.evaluate(() => scrollY);
      await page.keyboard.press("Escape");
      await panelSettled(page, false);
      expect(new Set(lines.map(({ top }) => Math.round(top))).size).toBeGreaterThan(1);
      expect(Math.min(...lines.map(({ top }) => top))).toBeGreaterThanOrEqual(
        card.y + card.height,
      );
      expect(Math.max(...lines.map(({ bottom }) => bottom))).toBeLessThanOrEqual(844);
      expect(after).toBe(before);
    });
  }
});
