/** How wide the comment box and the card its comment becomes stand: slim until a message
 *  stands taller than it is wide, widening away from the edge they stand by, and keeping
 *  one width through Send. */
import type { Locator, Page } from "playwright/test";
import { writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { regionsSideBySide } from "../../harness/pages.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import {
  paneScrollBehavior,
  rendered,
  resized,
  sending,
  told,
} from "../../harness/waits.ts";
import { type Edges, expectNear, openNewPage, readEdges } from "../margin/helpers.ts";
import { appendAgentReply } from "../threads/support.ts";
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
  reopenCard,
  sendFromBox,
  typeInBox,
  wheelBy,
  widthOf,
} from "./helpers.ts";

/** An answer that stands taller than it is wide in a card at its least width. */
const LONG_ANSWER =
  "The plan pins the runner to one image so every step builds alike. ".repeat(9);

/** One line, wider than the box's least width and narrower than the measure. */
const WIDENING = "Pin the runner to one image so every step builds alike.";

/** A paragraph at the window's right edge, with room for the box only left of it. */
const EDGE_PAGE = leafPage(
  "At the edge",
  '<p id="first" style="position: fixed; top: 160px; right: 24px; width: 360px">' +
    "A short paragraph at the window's edge, with room to comment only left of it.</p>",
);

/** Open the comment box on words in PAGE's long paragraph. */
async function commentOnLong(page: Page): Promise<void> {
  await commentOnWords(page.locator("#long"), "replace the Actions");
  await expect(page.locator(BOX)).toHaveAttribute("data-lf-placement", /./);
}

const cardEdges = (page: Page): Promise<Edges> => readEdges(page.locator(CARD));

/** The widest a box or card stands (`--lf-thread-card`), in pixels. */
const measureOf = (page: Page): Promise<number> =>
  page.evaluate(() =>
    parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--lf-thread-card"),
    ),
  );

/** Require `a` and `b` to stand between the same left and right edges. */
function expectSameSides(a: Edges, b: Edges): void {
  expectNear(a.left, b.left, 0.5, { a, b });
  expectNear(a.right, b.right, 0.5, { a, b });
}

/** The id of the newest comment on the log. */
async function newestComment(served: ServedPage): Promise<string> {
  const comment = (await served.readEvents()).findLast(
    ({ kind }) => kind === "comment",
  );
  if (!comment) throw new Error("the log holds no comment");
  return String(comment["id"]);
}

test("a box and its card stay slim until a message stands taller than wide", async ({
  browser,
  serve,
}) => {
  const served = await serve(PAGE);
  const page = await openSized(browser, served, 1200, 900);
  await commentOnLong(page);
  const frame = await typeInBox(page, "Keep the runner fixed.");
  expectNear(widthOf(frame), await placement.call("cardMinimum", page), 0.5);
  const sent = await sendFromBox(page);
  expectSameSides(sent, frame);

  const card = page.locator(CARD);
  const root = await newestComment(served);
  // A short answer and progress steps keep the width, however long an earlier step that
  // folds away.
  appendAgentReply(served, root, "Checking which runner the plan pins.");
  const step = { responds: root, ephemeral: true };
  appendAgentReply(
    served,
    root,
    "Reading every workflow that checks out the runner, and each job it runs. ".repeat(
      9,
    ),
    step,
  );
  appendAgentReply(served, root, "Reading the plan's last step.", step);
  await told(page);
  await expect(card.locator(".lf-thread-working-words")).toHaveText(
    "Reading the plan's last step",
  );
  await rendered(page);
  expectSameSides(await cardEdges(page), sent);

  appendAgentReply(served, root, LONG_ANSWER);
  await told(page);
  await expect(card.locator(".lf-msg")).toHaveCount(3);
  await rendered(page);
  const wide = await cardEdges(page);
  expectNear(wide.left, sent.left, 0.5, { sent, wide });
  expect(wide.right).toBeGreaterThan(sent.right + 1);
  expectSameSides(await reopenCard(page), wide);
});

for (const draft of ["", "And the image too"]) {
  test(`a shorter progress step moves nothing in the card (${draft ? "typed" : "empty"} reply)`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(PAGE);
    const page = await openSized(browser, served, 1200, 900);
    await commentOnLong(page);
    await page.keyboard.insertText("Keep the runner fixed.");
    await sending(page, "the comment", () => page.keyboard.press("Enter"));
    const card = page.locator(CARD);
    const root = await newestComment(served);
    const standing = async (step: string) => {
      appendAgentReply(served, root, step, { responds: root, ephemeral: true });
      await told(page);
      await expect(card.locator(".lf-thread-working-words")).toHaveText(
        step.replace(/\.$/, ""),
      );
      await rendered(page);
      return {
        message: await readEdges(card.locator(".lf-msg-text")),
        reply: await readEdges(card.locator(".lf-thread-reply")),
      };
    };
    const first = await standing("Reading the workflows.");
    if (draft) {
      await card.locator(".lf-thread-reply leaf-text").click();
      await page.keyboard.type(draft);
    }
    const grown = await standing(
      "Reading the workflow templates to see which jobs check out the runner, and " +
        "what the plan changes about each one.",
    );
    expect(grown.reply.top - grown.message.bottom).toBeGreaterThan(
      first.reply.top - first.message.bottom + 1,
    );
    expect(await standing("Checking how the plan pins the runner image.")).toEqual(
      grown,
    );
  });
}

test("a long answer waits to widen a card while its reply is written", async ({
  browser,
  serve,
}) => {
  // The card over a passage holds its foot, so news shows at once while the user writes.
  // Paragraphs above let the page scroll the passage most of the way down the window, so
  // the card rises for the answer below the window's top.
  const filler =
    "<p>A paragraph above the passage, so the page can scroll it down.</p>".repeat(20);
  const served = await serve(PAGE.replace('<p id="long">', `${filler}<p id="long">`));
  const page = await openSized(browser, served, 1024, 1000);
  await page
    .locator("#long")
    .evaluate((el) =>
      scrollTo(0, el.getBoundingClientRect().top + scrollY - innerHeight * 0.85),
    );
  await rendered(page);
  expect(
    await page
      .locator("#long")
      .evaluate((el) => el.getBoundingClientRect().top > innerHeight * 0.8),
  ).toBe(true);
  await commentOnLong(page);
  await expect(page.locator(BOX)).toHaveAttribute("data-lf-placement", "top-start");
  await page.keyboard.insertText("Keep the runner fixed.");
  const sent = await sendFromBox(page);
  expectNear(widthOf(sent), await placement.call("cardMinimum", page), 0.5);

  const card = page.locator(CARD);
  await card.locator('leaf-text[name="reply"]').click();
  await page.keyboard.insertText("Which image?");
  appendAgentReply(served, await newestComment(served), LONG_ANSWER);
  await told(page);
  await expect(card.locator(".lf-msg")).toHaveCount(2);
  await rendered(page);
  expectSameSides(await cardEdges(page), sent);

  await sending(page, "reply", () => page.keyboard.press("Enter"));
  await expect(card.locator(".lf-msg")).toHaveCount(3);
  await rendered(page);
  const wide = await cardEdges(page);
  expectNear(wide.left, sent.left, 0.5, { sent, wide });
  expect(wide.right).toBeGreaterThan(sent.right + 1);
});

test("a box widens with its words and Send keeps their lines", async ({
  browser,
  serve,
}) => {
  // Too narrow for the box beside the column, so it opens under or over its words, with
  // room to widen to the measure.
  const page = await openSized(browser, await serve(PAGE), 1000, 900);
  await commentOnLong(page);
  await rendered(page);
  const field = page.locator(FIELD);
  const minimum = await placement.call("cardMinimum", page);
  const measure = await measureOf(page);
  const empty = await boxEdges(page);
  expectNear(widthOf(empty), minimum, 0.5);

  const wider = await typeInBox(page, WIDENING);
  const lines = await linesOf(field);
  expect(lines).toHaveLength(1);
  expectNear(wider.left, empty.left, 0.5, { empty, wider });
  expect(widthOf(wider)).toBeGreaterThan(minimum + 1);
  expect(widthOf(wider)).toBeLessThan(measure - 1);
  const send = page.locator(`${BOX} .lf-compose-submit`);
  await expect(send).toHaveCSS("opacity", "1");
  await send.click({ trial: true });

  const full = await typeInBox(
    page,
    " Then a failed run leaves nothing behind for the next.",
  );
  expect((await linesOf(field)).length).toBeGreaterThan(1);
  expectNear(full.left, empty.left, 0.5, { empty, full });
  expectNear(widthOf(full), measure, 0.5);

  await page.keyboard.press("ControlOrMeta+a");
  const again = await typeInBox(page, WIDENING);
  expect(await linesOf(field)).toEqual(lines);
  expectSameSides(again, wider);
  expectNear(again.top, wider.top, 0.5, { wider, again });
  expectNear(again.bottom, wider.bottom, 0.5, { wider, again });

  expectSameSides(await sendFromBox(page), wider);
  const shown = await linesOf(page.locator(`${CARD} .lf-msg-body`).first());
  expect(shown.map(({ words }) => words)).toEqual(lines.map(({ words }) => words));
  for (const [i, line] of shown.entries()) {
    expectNear(line.width, lines[i]!.width, 0.5, { lines, shown });
    expectNear(line.height, lines[i]!.height, 0.5, { lines, shown });
  }
});

for (const posture of ["left", "under"] as const) {
  test(`a box and its card widen away from the edge they stand by (${posture})`, async ({
    browser,
    serve,
  }) => {
    const beside = posture === "left";
    const served = await serve(beside ? EDGE_PAGE : PAGE);
    const page = beside
      ? await openSized(browser, served, 1440, 900)
      : await openSized(browser, served, 1024, 600);
    const subject = page.locator(beside ? "#first" : "#step-workspace");
    await pointAt(subject);
    await expect(page.locator(BOX)).toHaveAttribute(
      "data-lf-placement",
      beside ? /^left/ : /^(top|bottom)-start/,
    );
    await expect(page.locator(`${BOX} leaf-text`)).toBeFocused();
    await rendered(page);
    const minimum = await placement.call("cardMinimum", page);
    const empty = await boxEdges(page);
    expectNear(widthOf(empty), minimum, 0.5);
    const edge = await readEdges(subject);
    if (beside) expect(empty.right).toBeLessThan(edge.left);
    else expectNear(empty.left, edge.left, 0.5, { empty, edge });

    const held = beside ? "right" : "left";
    const wider = await typeInBox(page, WIDENING);
    expectNear(wider[held], empty[held], 0.5, { empty, wider });
    expect(widthOf(wider)).toBeGreaterThan(minimum + 1);
    const sent = await sendFromBox(page);
    expectSameSides(sent, wider);

    // Taller than wide at the box's width, which its first line set past the least.
    appendAgentReply(served, await newestComment(served), LONG_ANSWER.repeat(2));
    await told(page);
    await expect(page.locator(`${CARD} .lf-msg`)).toHaveCount(2);
    await rendered(page);
    const wide = await cardEdges(page);
    expectNear(wide[held], sent[held], 0.5, { sent, wide });
    expect(widthOf(wide)).toBeGreaterThan(widthOf(sent) + 1);
  });
}

test("a box carried by its grip holds its left edge where it was dropped", async ({
  browser,
  serve,
}) => {
  const page = await openSized(browser, await serve(EDGE_PAGE), 1440, 900);
  await pointAt(page.locator("#first"));
  const editor = page.locator(`${BOX} leaf-text`);
  await expect(page.locator(BOX)).toHaveAttribute("data-lf-placement", /^left/);
  await expect(editor).toBeFocused();
  await rendered(page);
  const grip = (await page.locator(`${BOX} > .lf-surface-grip`).boundingBox())!;
  const [x, y] = [grip.x + grip.width / 2, grip.y + 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 55, y, { steps: 8 });
  await page.mouse.up();
  await expect(editor).toBeFocused();
  await rendered(page);
  const dropped = await boxEdges(page);
  const typed = await typeInBox(page, WIDENING);
  expectNear(typed.left, dropped.left, 0.5, { dropped, typed });
  expect(typed.right).toBeGreaterThan(dropped.right + 1);
});

// A box opened while the page scrolled the pane's words is bounded by the pane too, once
// a wider window gives the pane its own scroll.
for (const opened of ["pane", "page"] as const) {
  test(`a box widening in a pane stays in the pane after it narrows (opened while the ${opened} scrolls)`, async ({
    browser,
    serve,
  }) => {
    // The pane beside it holds no words, which its move as the notes narrow would carry
    // without input.
    const source = leafPage(
      "Comments in a pane",
      '<div id="split"><lf-pane id="notes" label="Notes"><div>' +
        '<p id="short" style="width: 125px">Short words to comment on.</p>' +
        '<div style="height: 1200px"></div></div></lf-pane>' +
        '<lf-pane id="other" label="Other"><div style="height: 400px"></div></lf-pane>' +
        "</div>",
      { head: regionsSideBySide("split", "950px 1fr"), layout: "workspace" },
    );
    const page = await openSized(
      browser,
      await serve(source),
      opened === "pane" ? 1440 : 700,
      900,
    );
    const notes = page.locator("#notes");
    await paneScrollBehavior(notes, opened === "pane" ? "bounded" : "flow");
    await pointAt(page.locator("#short"));
    await expect(page.locator(BOX)).toHaveAttribute("data-lf-placement", /./);
    await expect(page.locator(`${BOX} leaf-text`)).toBeFocused();
    await rendered(page);
    if (opened === "page") {
      await resized(page, 1440, 900);
      await paneScrollBehavior(notes, "bounded");
      await rendered(page);
    }
    const stood = await boxEdges(page);
    await page
      .locator("#split")
      .evaluate((split) => (split.style.gridTemplateColumns = "600px 1fr"));
    await rendered(page);
    expect(await boxEdges(page)).toEqual(stood);
    // One line, wider than the narrowed pane holds, narrower than the measure.
    const box = await typeInBox(
      page,
      "A first line that widens the box past what the narrowed pane holds",
    );
    const pane = await readEdges(page.locator("#notes > div"));
    expect(box.left).toBeGreaterThanOrEqual(pane.left - 0.5);
    expect(box.right).toBeLessThanOrEqual(pane.right + 0.5);
  });
}

test("a draft that scrolls in its box keeps its width as it scrolls", async ({
  browser,
  serve,
}) => {
  // The editor draws only the lines near what the box shows, so a box as wide as the
  // lines drawn would widen as the wheel brings the long first line into view.
  const page = await openSized(browser, await serve(PAGE), 1000, 900);
  await commentOnLong(page);
  const stood = await typeInBox(
    page,
    "A first line long enough to widen the box past its least width at once.\n" +
      Array.from({ length: 260 }, (_, n) => `Line ${n}`).join("\n"),
  );
  const field = page.locator(FIELD);
  const scrollTop = () => field.evaluate((el) => el.scrollTop);
  expect(await scrollTop()).toBeGreaterThan(0);
  expectNear(widthOf(stood), await measureOf(page), 0.5);
  await field.hover();
  await page.mouse.wheel(0, -100_000);
  await expect.poll(scrollTop).toBe(0);
  await rendered(page);
  await rendered(page);
  expect(await scrollTop()).toBe(0);
  const after = await boxEdges(page);
  expectSameSides(after, stood);
  expectNear(after.top, stood.top, 0.5, { stood, after });
  expectNear(after.bottom, stood.bottom, 0.5, { stood, after });
});

test("short lines keep the box slim and Send widens a tall comment's card", async ({
  browser,
  serve,
}) => {
  const page = await openSized(browser, await serve(PAGE), 1200, 900);
  await commentOnLong(page);
  const frame = await typeInBox(
    page,
    Array.from({ length: 18 }, (_, n) => `Line ${n + 1}`).join("\n"),
  );
  expectNear(widthOf(frame), await placement.call("cardMinimum", page), 0.5);
  const sent = await sendFromBox(page);
  expectNear(sent.left, frame.left, 0.5, { frame, sent });
  expect(sent.right).toBeGreaterThan(frame.right + 1);
});

test("a comment keeps its measure when its passage scrolls away", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Comment width through scroll",
      '<div style="height:650px"></div>' +
        '<p id="subject">Keep the long comment with this passage.</p>' +
        '<div style="height:1800px"></div>',
    ),
  );
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 900, height: 600 },
  });
  const target = page.locator("#subject");
  await target.evaluate((node) =>
    scrollTo(0, node.getBoundingClientRect().top + scrollY - 400),
  );
  await rendered(page);
  await pointAt(target);
  await writeField(
    page.locator(FIELD),
    "Keep these words while the page leaves. ".repeat(6),
  );
  await rendered(page);
  const box = page.locator(BOX);
  await expect(box).toHaveAttribute("data-lf-plane", "page");
  const { width } = (await box.boundingBox())!;
  const from = await page.evaluate(() => scrollY);
  await wheelBy(page, null, 1500);
  await expect(box).toHaveAttribute("data-lf-plane", "page");
  const away = (await box.boundingBox())!;
  expect(away.y + away.height).toBeLessThan(0);
  expectNear(away.width, width, 1);
  await wheelBy(page, null, -1500);
  expectNear(await page.evaluate(() => scrollY), from, 2);
  await expect(box).toHaveAttribute("data-lf-plane", "page");
  expectNear((await box.boundingBox())!.width, width, 1);
});

test("a multiline comment box near a window edge anchors one edge", async ({
  browser,
  serve,
}) => {
  // A tall block 195px down the window, so the box opens over it with less than a line of
  // room above.
  const served = await serve(
    leafPage(
      "Multiline edge pin",
      '<div style="height: 1200px"></div><p id="subject" style="min-height: 750px">' +
        "Decide which edge holds still when a comment wraps.</p>" +
        '<div style="height: 1800px"></div>',
    ),
  );
  const page = await openNewPage(browser, served.url, {
    viewport: { width: 735, height: 900 },
  });
  const box = page.locator(BOX);
  const subject = page.locator("#subject");
  await subject.evaluate((node) =>
    scrollTo(0, node.getBoundingClientRect().top + scrollY - 195),
  );
  await rendered(page);
  await pointAt(subject);
  await expect(box).toHaveAttribute("data-lf-placement", /^top/);
  await expect(box).toHaveAttribute("data-lf-plane", "page");
  await writeField(page.locator(FIELD), "First line");
  await rendered(page);
  const { top } = await boxEdges(page);
  expect(top).toBeGreaterThanOrEqual(12);
  expect(top).toBeLessThanOrEqual(24);

  const field: Locator = page.locator(`${BOX} .lf-compose-field`);
  const breakLine = async () => {
    await page.keyboard.press("Shift+Enter");
    await rendered(page);
    return readEdges(field);
  };
  const line1 = await readEdges(field);
  const line2 = await breakLine();
  const line3 = await breakLine();
  expectNear(line2.top, line1.top, 0.5, { line1, line2 });
  expect(line2.bottom).toBeGreaterThan(line1.bottom + 10);
  expectNear(line3.top, line1.top, 0.5, { line1, line3 });
  expect(line3.bottom).toBeGreaterThan(line2.bottom + 10);

  // Scrolling up returns room above the subject: the box uncovers the block, and the next
  // line grows upward again.
  await wheelBy(page, null, -250);
  await expect(box).toHaveAttribute("data-lf-plane", "page");
  await rendered(page);
  expect((await boxEdges(page)).bottom).toBeLessThan((await readEdges(subject)).top);
  const before = await readEdges(field);
  const line4 = await breakLine();
  expectNear(line4.bottom, before.bottom, 0.5, { before, line4 });
  expect(line4.top).toBeLessThan(before.top - 10);

  // Send still hands the box's frame to its card.
  await page.keyboard.type("Fourth line");
  await rendered(page);
  const typed = await boxEdges(page);
  const card = await sendFromBox(page);
  expectNear(card.top, typed.top, 2, { typed, card });
});
