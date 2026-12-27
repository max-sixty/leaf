/** Boards: the column each card announces, keyboard moves that keep the card in view,
 *  grips, narrow and phone layouts, releasing a detached board, and cards that show a
 *  section's answer. */
import type { Locator, Page, Request, Route } from "playwright/test";
import type * as Gestures from "../../../in_page/gestures.ts";
import { centre, undo, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { BOARD_PAGE } from "../../harness/pages.ts";
import { samplePng } from "../../harness/rings.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import {
  heldFrames,
  observeLiveRegion,
  openPage,
  PREVIEW,
  putPreviewAway,
  rendered,
  resized,
  scrollSettled,
  sending,
  tabOnto,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { expectNear } from "../margin/helpers.ts";
import { SQUEEZED_BOARD_PAGE } from "../navigation/helpers.ts";
import { boxOf, rep } from "./helpers.ts";

test.use({ watchShifts: false });

const gesturesInPage = inPage<typeof Gestures>("tests/in_page/gestures.js");

interface BoardWindow extends Window {
  heldBoard?: Element;
  __lfMovedBoard?: Element;
  __lfPointer?: number;
  pressed?: PointerEvent;
}

const perchCard = (i: number) =>
  `<lf-card id="sq-card-${i}" label="Perch ${i}">    <strong>Perch ${i}</strong> The warden has documented every reading she takes at dawn.</lf-card>`;

const TALL_BOARD_PAGE = leafPage(
  "tall board",
  `<h1 id="t">Sprint</h1><lf-board id="crowd"><lf-column id="sq-col-0" label="Lane 0">${rep(8, perchCard)}</lf-column></lf-board>`,
);

const GRIPPED_CARD_PAGE = leafPage(
  "Gripped card",
  '<h1 id="t">Release triage</h1><lf-board id="gripped">' +
    '<lf-column id="col-a" label="Fix in 2.4.1">' +
    '<lf-card id="card-a" label="Webhook retries ignore the Retry-After header">      <strong>Webhook retries ignore the Retry-After header</strong> Three partners rate limit us during their own deploys, and we back off on a fixed schedule that ignores what they asked for.</lf-card>' +
    '</lf-column><lf-column id="col-b" label="Defer">' +
    '<lf-card id="plain" label="Plain"><strong>Plain</strong> The importer is wired.</lf-card>' +
    '<lf-card id="element" label="Element"><strong>Element</strong> The <em>importer</em> is wired.</lf-card>' +
    '<lf-card id="paragraph" label="Paragraph"><strong>Paragraph</strong> <p>The importer is wired.</p></lf-card>' +
    '</lf-column><lf-column id="col-c" label="Repro"></lf-column></lf-board>',
  // Justified, so each full line ends where the card lets it rather than at a word.
  { head: "<style>#card-a { text-align: justify; }</style>" },
);

const GRIPPED_BLOCK_CARD_PAGE = leafPage(
  "Gripped block card",
  '<h1 id="t">Release triage</h1><lf-board id="gripped">' +
    '<lf-column id="col-a" label="Fix in 2.4.1">' +
    '<lf-card id="card-a" label="Retries ignore Retry-After">      <strong>Retries ignore Retry-After</strong> ' +
    '<pre id="card-a-code">retry(after=fixed(30))</pre>' +
    '<p id="card-a-note">Three partners rate limit us during their own deploys.</p></lf-card>' +
    "</lf-column></lf-board>",
);

const INBOX_PAGE = leafPage(
  "inbox",
  `<h1 id="t">Reports</h1><lf-board id="triage"><lf-column id="inbox" label="Inbox">${rep(
    30,
    (i) =>
      `<lf-card id="report-${i}" label="Report ${i}"${i === 22 ? ' for="answer"' : ""}><strong>Report ${i}</strong> The warden heard it at dawn, and again before the rain.</lf-card>`,
  )}</lf-column><lf-column id="later" label="Later" value="later"></lf-column></lf-board>` +
    '<lf-group id="asked" label="Report 22"><h2 id="asked-h">Report 22</h2>' +
    '<lf-options id="answer"><lf-option id="answer-now" value="now">Now</lf-option>' +
    '<lf-option id="answer-later" value="later">Later</lf-option></lf-options></lf-group>',
);

const ANSWERS_BOARD_PAGE = leafPage(
  "proposals",
  '<h1 id="t">Proposals</h1>' +
    '<lf-group id="rail-section" label="Keep the rail beside the text">' +
    '<h2 id="rail-section-h">Keep the rail beside the text</h2><lf-options id="rail">' +
    '<lf-option id="rail-next" value="next">Next</lf-option>' +
    '<lf-option id="rail-later" value="later" selected>Later</lf-option>' +
    '</lf-options></lf-group><lf-board id="plan">' +
    '<lf-column id="col-open" label="Undecided"></lf-column>' +
    '<lf-column id="col-next" label="Next" value="next"></lf-column>' +
    '<lf-column id="col-later" label="Later" value="later">' +
    '<lf-card id="card-rail" label="Keep the rail" for="rail"><strong>Keep the rail</strong></lf-card>' +
    "</lf-column></lf-board>",
);

const TWO_BOARDS_PAGE = leafPage(
  "two boards",
  '<h1 id="t">Two sprints</h1><lf-board id="a"><lf-column id="a-todo" label="Todo">' +
    '<lf-card id="card-a" label="Heated perch"><strong>Heated perch</strong></lf-card>' +
    '</lf-column><lf-column id="a-done" label="Done"></lf-column></lf-board>' +
    '<lf-board id="b"><lf-column id="b-todo" label="Todo">' +
    '<lf-card id="card-b" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>' +
    '</lf-column><lf-column id="b-done" label="Done"></lf-column></lf-board>',
);

// Width at which the eight-column board exceeds 640px and scrolls sideways.
const SIDEWAYS = 720;

async function actionEvents(served: ServedPage) {
  return (await served.readEvents()).filter((e) => e.kind === "action");
}

async function actionPicks(served: ServedPage) {
  return (await actionEvents(served)).map((e) => [e["widget"], e["verb"], e["detail"]]);
}

async function dragGrip(
  page: Page,
  card: string,
  target: string | readonly [number, number],
  steps = 5,
): Promise<void> {
  const [gx, gy] = await centre(page.locator(`${card} .lf-grip`));
  const [tx, ty] =
    typeof target === "string" ? await centre(page.locator(target)) : target;
  await page.mouse.move(gx, gy);
  await page.mouse.down();
  await page.mouse.move(tx, ty, { steps });
}

async function keyMove(
  page: Page,
  card: string,
  ...keys: readonly string[]
): Promise<void> {
  await page.locator(`${card} .lf-grip`).focus();
  for (const key of keys) await page.keyboard.press(key);
}

function fulfillRefused(route: Route) {
  const { attempt } = route.request().postDataJSON() as { attempt: unknown };
  return route.fulfill({
    status: 400,
    json: { ok: false, attempt, error: "refused", final: true },
  });
}

function withPager(source: string, pagerOptions: string, multiple = false): string {
  return source
    .replace(
      '<lf-board id="plan">',
      `<lf-group id="pager-section" label="Page the on-call">` +
        `<h2 id="pager-section-h">Page the on-call</h2>` +
        `<lf-options id="pager"${multiple ? " multiple" : ""}>${pagerOptions}` +
        `</lf-options></lf-group><lf-board id="plan">`,
    )
    .replace(
      '<lf-column id="col-open" label="Undecided"></lf-column>',
      '<lf-column id="col-open" label="Undecided">' +
        '<lf-card id="card-pager" label="Page the on-call" for="pager">' +
        "<strong>Page the on-call</strong></lf-card></lf-column>",
    );
}

function readSlots(column: Locator, y: number) {
  return column.evaluate((col, pointerY) => {
    const cards = [...col.querySelectorAll(":scope > lf-card:not(.lf-inhand)")];
    const before = cards.findIndex((card) => card.matches(".lf-lands-before"));
    const inHand = col.querySelector<HTMLElement>(".lf-inhand");
    const lfHand = inHand?.dataset["lfHand"] ?? "";
    const last = cards.at(-1);
    return {
      line: last?.matches(".lf-lands-after") ? cards.length : before,
      words: Number(/, (\d+) of/.exec(lfHand)?.[1]) - 1,
      pointer: cards.filter((card) => {
        const { top, height } = card.getBoundingClientRect();
        return top + height / 2 < pointerY;
      }).length,
    };
  }, y);
}

// Measure the pseudo-element box painted beside the pointer and whether it wraps.
function readHand(card: Locator) {
  return card.evaluate((el) => {
    const drawn = getComputedStyle(el, "::after");
    const box = document.createElement("div");
    for (const name of [
      "position",
      "inset",
      "translate",
      "width",
      "height",
      "box-sizing",
    ]) {
      box.style.setProperty(name, drawn.getPropertyValue(name));
    }
    el.append(box);
    const { right, bottom, height } = box.getBoundingClientRect();
    box.remove();
    const inset = Number.parseFloat(drawn.paddingInlineEnd);
    return {
      right: right - inset,
      bottom,
      wraps: height > 2 * Number.parseFloat(drawn.lineHeight),
    };
  });
}

// Synthetic touch drag on a grip, either moving immediately or after a 200ms rest.
function touchDragGrip(grip: Locator, rests: boolean) {
  return grip.evaluate(async (el, shouldRest) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    const at = { clientX: x + width / 2, clientY: y + height / 2 };
    const send = (type: string, dy = 0) =>
      el.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          composed: true,
          cancelable: true,
          pointerId: 7,
          pointerType: "touch",
          isPrimary: true,
          button: type === "pointermove" ? -1 : 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: at.clientX,
          clientY: at.clientY + dy,
        }),
      );
    send("pointerdown");
    const start = performance.now();
    while (shouldRest && performance.now() - start < 200) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    for (let dy = 10; dy <= 60; dy += 10) send("pointermove", dy);
  }, rests);
}

for (const hand of ["pointer", "keyboard"] as const) {
  test(`a revision waits for a held card (${hand})`, async ({ page, serve }) => {
    const served = await serve(BOARD_PAGE);
    await openPage(page, served.baseUrl);
    await page.locator("#sprint").evaluate((board) => {
      (window as BoardWindow).heldBoard = board;
    });
    if (hand === "pointer") {
      await dragGrip(page, "#card-heater", "#col-done", 8);
    } else {
      await keyMove(page, "#card-heater", "Enter", "ArrowRight");
    }
    await gesturesInPage.waitFor("dragIsHeld", page);

    await served.publish(
      2,
      BOARD_PAGE.replace(
        "<strong>Squirrel baffle</strong>",
        "<strong>Squirrel baffle, reworded</strong>",
      ),
      "reword a card",
    );
    await told(page);
    expect(
      await page.evaluate(
        () =>
          Boolean((window as BoardWindow).heldBoard?.isConnected) &&
          document
            .querySelector("meta[name=lf-revision][data-lf-runtime]")
            ?.getAttribute("content") === "1",
      ),
      "the revision replaced the board under the user's hand",
    ).toBe(true);

    if (hand === "pointer") await page.mouse.up();
    else await page.keyboard.press("Enter");
    await waitForRevision(page, 2);
    await expect(page.locator("#col-done #card-heater")).toHaveCount(1);
    await expect(page.locator("#card-baffle")).toContainText("reworded");
    const moves = (await actionEvents(served)).filter((e) => e["verb"] === "move");
    expect(
      moves.map((m) => {
        const d = m["detail"] as Record<string, unknown>;
        return [d["unit"], d["value"]];
      }),
    ).toEqual([["card-heater", "col-done"]]);
  });
}

test("a board a script moves lets go of a held card and drags again", async ({
  page,
  serve,
}) => {
  const served = await serve(BOARD_PAGE);
  await openPage(page, served.url);
  await keyMove(page, "#card-heater", "Enter", "ArrowRight");
  await gesturesInPage.waitFor("dragIsHeld", page);
  await page.evaluate(() => {
    const board = document.querySelector("lf-board")!;
    (window as BoardWindow).__lfMovedBoard = board;
    board.remove();
  });
  await page.evaluate(() => {
    document.querySelector("main")!.append((window as BoardWindow).__lfMovedBoard!);
  });
  await page.locator("#card-heater .lf-grip").focus();
  await page.keyboard.press("Escape");
  await gesturesInPage.waitFor("dragIsReleased", page);
  await expect(page.locator("#col-todo > #card-heater")).toHaveCount(1);
  await expect(page.locator(".lf-lift")).toHaveCount(0);

  await page.locator("#card-heater .lf-grip").hover();
  const [dx, dy] = await centre(page.locator("#col-done"));
  await page.mouse.down();
  await page.mouse.move(dx, dy, { steps: 15 });
  await page.mouse.up();
  await expect(page.locator("#col-done #card-heater")).toHaveCount(1);
});

test("a board says which column each card is in", async ({ page, serve }) => {
  const served = await serve(BOARD_PAGE);
  await openPage(page, served.url);
  const board = page.locator("#sprint");

  expect(await board.ariaSnapshot()).toBe(
    '- list "Todo":\n' +
      "  - listitem:\n" +
      "    - 'button \"Move: Heated perch — Todo\"'\n" +
      "    - strong: Heated perch\n" +
      "  - listitem:\n" +
      "    - 'button \"Move: Squirrel baffle — Todo\"'\n" +
      "    - strong: Squirrel baffle\n" +
      '- list "Done"',
  );

  await tabOnto(board.getByRole("button", { name: "Move: Squirrel baffle — Todo" }));
  await page.keyboard.press("Enter");
  await expect(page.locator(".lf-live")).toHaveText(
    "Squirrel baffle grabbed — Todo, position 2 of 2 — " +
      "ArrowUp Move it up, ArrowDown Move it down, " +
      "ArrowLeft Move it to the previous column, " +
      "ArrowRight Move it to the next column, " +
      "Enter or Space drop, Escape cancel the move",
  );
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.locator("#col-done #card-baffle")).toHaveCount(1);
  await expect(
    board.getByRole("button", { name: "Move: Squirrel baffle — Done", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#card-baffle .lf-quiet")).toHaveText("my change");
  await putPreviewAway(page);

  expect(await board.ariaSnapshot()).toBe(
    '- list "Todo":\n' +
      "  - listitem:\n" +
      "    - 'button \"Move: Heated perch — Todo\"'\n" +
      "    - strong: Heated perch\n" +
      '- list "Done":\n' +
      "  - listitem:\n" +
      "    - text: my change\n" +
      "    - 'button \"Move: Squirrel baffle — Done\"'\n" +
      "    - strong: Squirrel baffle",
  );
});

for (const { id, axis, source, key, steps, width } of [
  {
    id: "columns",
    axis: "column",
    source: SQUEEZED_BOARD_PAGE,
    key: "ArrowRight",
    steps: 4,
    width: SIDEWAYS,
  },
  {
    id: "rows",
    axis: "row",
    source: TALL_BOARD_PAGE,
    key: "ArrowDown",
    steps: 7,
    width: 390,
  },
  {
    id: "stacked",
    axis: "stacked",
    source: SQUEEZED_BOARD_PAGE,
    key: "ArrowRight",
    steps: 4,
    width: 390,
  },
] as const) {
  test(`a keyboard move keeps the card in view (${id})`, async ({ page, serve }) => {
    const served = await serve(source);
    await openPage(page, served.url);
    await resized(page, width, 500);
    const board = page.locator("#crowd");
    const grip = page.locator("#sq-card-0 .lf-grip");

    if (axis === "column") {
      expect(
        await board.evaluate((el) => el.scrollWidth > el.clientWidth),
        "the board fits, so the keyboard move has no hidden column to reveal",
      ).toBe(true);
    } else if (axis === "row") {
      expect(
        await page
          .locator("#sq-card-7")
          .evaluate((el) => el.getBoundingClientRect().bottom > innerHeight),
        "the lane fits, so the row move has no hidden destination to reveal",
      ).toBe(true);
    } else {
      expect(
        await board.evaluate((el) => {
          const [first, second] = [...el.querySelectorAll("lf-column")].map((c) =>
            c.getBoundingClientRect(),
          );
          const col4 = el.querySelector("#sq-col-4")!.getBoundingClientRect();
          return second!.top >= first!.bottom && col4.top > innerHeight;
        }),
        "the board is not stacked past the window, so the move reveals nothing",
      ).toBe(true);
    }

    const waitForPlacement = async (column: number, row: number) => {
      const check = ([col, r, ax]: readonly [number, number, string]) => {
        const b = document.querySelector("#crowd")!;
        const card = b.querySelector("#sq-card-0")!;
        const cards = [...card.parentElement!.querySelectorAll(":scope > lf-card")];
        const outer = b.getBoundingClientRect();
        const inner = card.getBoundingClientRect();
        const visible =
          ax === "column"
            ? inner.left >= outer.left - 1 && inner.right <= outer.right + 1
            : inner.top >= -1 && inner.bottom <= innerHeight + 1;
        return (
          card.parentElement!.id === `sq-col-${col}` &&
          cards.indexOf(card) === r &&
          visible
        );
      };
      const where = [column, row, axis] as const;
      await page.waitForFunction(check, where);
      if (axis === "column") await scrollSettled(page, "#crowd", "x");
      else await scrollSettled(page);
      await page.waitForFunction(check, where);
    };

    await grip.focus();
    await page.keyboard.press("Enter");
    for (let step = 1; step <= steps; step += 1) {
      await page.keyboard.press(key);
      await waitForPlacement(axis !== "row" ? step : 0, axis === "row" ? step : 0);
    }

    await page.keyboard.press("Escape");
    await waitForPlacement(0, 0);
    await expect(page.locator("#sq-col-0 > #sq-card-0")).toHaveCount(1);
    await expect(grip).toBeFocused();
  });
}

test("a sideways board keeps a card's words whole", async ({
  browserName,
  page,
  serve,
}) => {
  const served = await serve(SQUEEZED_BOARD_PAGE);
  await openPage(page, served.url);

  await test.step("at its floor it scrolls rather than breaking a word", async () => {
    const measured = await page.evaluate(() => {
      const board = document.getElementById("crowd")!;
      const columns = [...board.querySelectorAll("lf-column")];
      const range = document.createRange();
      const broken: string[] = [];
      for (const card of board.querySelectorAll("lf-card")) {
        const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (const m of (node.textContent ?? "").matchAll(/[^\s]+/g)) {
            if (!/^[A-Za-z]+[.,;:]?$/.test(m[0])) continue;
            range.setStart(node, m.index!);
            range.setEnd(node, m.index! + m[0].length);
            const rects = [...range.getClientRects()];
            if (new Set(rects.map((r) => Math.round(r.top))).size > 1) {
              broken.push(m[0]);
            }
          }
        }
      }
      const card = board.querySelector("lf-card")!;
      const style = getComputedStyle(card);
      const box = card.getBoundingClientRect();
      const measure =
        box.width -
        Number.parseFloat(style.paddingLeft) -
        Number.parseFloat(style.paddingRight) -
        Number.parseFloat(style.borderLeftWidth) -
        Number.parseFloat(style.borderRightWidth);
      return {
        broken,
        scrolls: board.scrollWidth - board.clientWidth,
        widths: columns.map((c) => c.getBoundingClientRect().width),
        measure,
        titleMeasure:
          measure - Number.parseFloat(getComputedStyle(card, "::before").width),
      };
    });
    expect(measured.scrolls).toBeGreaterThan(1);
    expect(new Set(measured.widths).size).toBe(1);
    expect(measured.titleMeasure).toBeGreaterThanOrEqual(136 - 1);
    expect(measured.broken).toEqual([]);
  });

  await test.step("Tab onto a grip reveals its whole card", async () => {
    await resized(page, SIDEWAYS, 500);
    expect(
      await page.locator("#crowd").evaluate((el) => el.scrollWidth > el.clientWidth),
      "the board fits, so Tab has no hidden card to reveal",
    ).toBe(true);
    expect(
      await page.evaluate(() => {
        const board = document.querySelector("#crowd")!;
        const before = board.scrollLeft;
        document
          .querySelector<HTMLElement>("#sq-card-5 .lf-grip")!
          .focus({ preventScroll: true });
        return board.scrollLeft === before;
      }),
    ).toBe(true);

    await page.locator("#sq-card-0 .lf-grip").focus();
    const whole = () => {
      const card = document.activeElement!.closest("lf-card")!;
      const outer = card.closest("lf-board")!.getBoundingClientRect();
      const inner = card.getBoundingClientRect();
      return inner.left >= outer.left - 1 && inner.right <= outer.right + 1;
    };
    for (let i = 1; i < 4; i += 1) {
      await page.keyboard.press("Tab");
      await expect(page.locator(`#sq-card-${i} .lf-grip`)).toBeFocused();
      await page.waitForFunction(whole);
    }

    await page.keyboard.press("Enter");
    const card = page.locator("#sq-card-3");
    await expect(card).toHaveClass(/\blf-lift\b/);
    const border = await card.evaluate((el) => getComputedStyle(el).borderTopColor);
    const rest = await page
      .locator("#sq-card-2")
      .evaluate((el) => getComputedStyle(el).borderTopColor);
    expect(border).not.toBe(rest);
    await page.keyboard.press("Escape");
  });

  await test.step("dragging a card to the edge auto-scrolls the sideways board", async () => {
    const board = page.locator("#crowd");
    await board.evaluate((el) => {
      el.scrollLeft = 0;
    });
    const box = await boxOf(board);
    const [, gy] = await centre(page.locator("#sq-card-0 .lf-grip"));
    await dragGrip(page, "#sq-card-0", [box.x + box.width - 8, gy]);
    await page.waitForFunction(() => document.querySelector("#crowd")!.scrollLeft > 0);
    await page.keyboard.press("Escape");
    await page.mouse.up();
  });

  if (browserName === "firefox") {
    // Effect-TS/effect#12041 (#10213): Effect UI places its popup during scroll.
    await consumeBrowserErrors(page, "scroll-linked positioning effect");
  }
});

test("on a stacked board a vertical step past a column's end enters the next", async ({
  page,
  serve,
}) => {
  const served = await serve(SQUEEZED_BOARD_PAGE);
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resized(page, 390, 500);
  const card = page.locator("#sq-card-0");
  const grip = card.locator(".lf-grip");

  const placed = async (column: number, row: number) => {
    await expect(page.locator(`#sq-col-${column} > #sq-card-0`)).toHaveCount(1);
    expect(
      await card.evaluate((el) =>
        [...el.parentElement!.querySelectorAll(":scope > lf-card")].indexOf(el),
      ),
    ).toBe(row);
  };

  await grip.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await placed(1, 0);
  await page.keyboard.press("ArrowDown");
  await placed(1, 1);
  await page.keyboard.press("ArrowDown");
  await placed(2, 0);
  await page.keyboard.press("ArrowUp");
  await placed(1, 1);
  await page.keyboard.press("ArrowUp");
  await placed(1, 0);
  await page.keyboard.press("ArrowUp");
  await placed(0, 0);
  await page.keyboard.press("ArrowUp");
  await placed(0, 0);
  await page.keyboard.press("Escape");
  await placed(0, 0);
  await expect(grip).toBeFocused();

  await resized(page, SIDEWAYS, 500);
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await placed(0, 0);
  await page.keyboard.press("Escape");
  await placed(0, 0);
});

test("cancelling a keyboard move stops its scroll", async ({ page, serve }) => {
  const served = await serve(TALL_BOARD_PAGE);
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await resized(page, 390, 500);
  const card = page.locator("#sq-card-0");
  const grip = card.locator(".lf-grip");

  await grip.focus();
  await page.keyboard.press("Enter");
  for (let i = 0; i < 7; i += 1) await page.keyboard.press("ArrowDown");
  await expect(page.locator("#sq-col-0 > #sq-card-0")).toHaveCount(1);
  expect(
    await card.evaluate((el) =>
      [...el.parentElement!.querySelectorAll(":scope > lf-card")].indexOf(el),
    ),
  ).toBe(7);

  await page.waitForFunction(() => scrollY > 0);
  await page.keyboard.press("Escape");
  await scrollSettled(page);
  const reading = await card.evaluate((el) => {
    const cards = [...el.parentElement!.querySelectorAll(":scope > lf-card")];
    const box = el.getBoundingClientRect();
    return {
      index: cards.indexOf(el),
      top: box.top,
      bottom: box.bottom,
      viewport: innerHeight,
    };
  });
  expect(reading.index).toBe(0);
  expect(reading.top).toBeGreaterThanOrEqual(-1);
  expect(reading.bottom).toBeLessThanOrEqual(reading.viewport + 1);
  await expect(grip).toBeFocused();
});

for (const cancel of ["Escape", "pointercancel"] as const) {
  test(`cancelling a pointer drag restores the card without a move (${cancel})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(BOARD_PAGE);
    await openPage(page, served.url);
    await page.clock.install();
    const posts: Request[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/event")) posts.push(request);
    });
    await page.evaluate(() => {
      addEventListener("pointerdown", (e) => {
        (window as BoardWindow).__lfPointer = e.pointerId;
      });
    });

    await dragGrip(page, "#card-heater", "#col-done", 15);
    await expect(page.locator("#col-done.lf-lands-in")).toHaveCount(1);

    await page.clock.runFor(3000);
    await expect(page.locator(PREVIEW)).toHaveCount(0);
    if (cancel === "Escape") {
      await page.keyboard.press("Escape");
    } else {
      await page.evaluate(() => {
        document.querySelector("#card-heater .lf-grip")!.dispatchEvent(
          new PointerEvent("pointercancel", {
            pointerId: (window as BoardWindow).__lfPointer!,
            isPrimary: true,
            bubbles: true,
          }),
        );
      });
    }
    await expect(page.locator(".lf-lift, .lf-inhand, .lf-lands-in")).toHaveCount(0);
    await page.mouse.up();
    await expect(page.locator("#col-todo #card-heater")).toHaveCount(1);
    await page.reload();
    await expect(page.locator("#col-todo #card-heater")).toHaveCount(1);
    expect(posts).toHaveLength(0);
  });
}

test("focus leaving a grabbed grip puts the card back", async ({ page, serve }) => {
  const served = await serve(BOARD_PAGE);
  await openPage(page, served.url);
  const posts: Request[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/event")) posts.push(request);
  });
  await keyMove(page, "#card-heater", "Enter", "ArrowRight");
  await expect(page.locator("#col-done > #card-heater")).toHaveCount(1);

  await page.keyboard.press("Tab");
  await expect(page.locator("#col-todo > #card-heater")).toHaveCount(1);
  await expect(page.locator(".lf-live")).toHaveText("Heated perch — move cancelled");
  await gesturesInPage.waitFor("dragIsReleased", page);
  await expect(page.locator(".lf-lift")).toHaveCount(0);
  expect(posts).toHaveLength(0);
});

test(
  "a card lands where the line says whatever moved under the pointer",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const source = TALL_BOARD_PAGE.replace(
      "<lf-board",
      '<p id="above">Above</p><lf-board',
    );
    const served = await serve(source);
    await openPage(page, served.url);
    await resized(page, 390, 500);
    const column = page.locator("#sq-col-0");

    const cases = [
      {
        what: "the page scrolls",
        style: "",
        grows: false,
        move: async () => {
          // macOS WebKit holds a lone wheel's page scroll while the button is down; the
          // board reacts to the scroll however it came.
          await page.evaluate(() => scrollBy(0, 260));
          await scrollSettled(page);
        },
      },
      {
        what: "the column scrolls",
        style: "max-block-size: 380px; overflow-y: auto",
        grows: false,
        move: async () => {
          await page.mouse.wheel(0, 160);
          await page.waitForFunction(
            () => document.querySelector("#sq-col-0")!.scrollTop > 0,
          );
          await scrollSettled(page, "#sq-col-0");
        },
      },
      {
        what: "the page grows above the board",
        style: "",
        grows: true,
        move: async () => {
          await page.locator("#above").evaluate((p) => {
            (p as HTMLElement).style.blockSize = "140px";
          });
        },
      },
    ] as const;

    const y = 420;
    for (const { what, style, grows, move } of cases) {
      await test.step(what, async () => {
        await page.evaluate(() => scrollTo(0, 0));
        await column.evaluate((el, css) => {
          (el as HTMLElement).style.cssText = css;
        }, style);
        const card = (await column.locator("lf-card").first().getAttribute("id"))!;
        const [x, start] = await centre(page.locator(`#${card} .lf-grip`));
        await page.mouse.move(x, start);
        await page.mouse.down();
        await page.mouse.move(x, y, { steps: 8 });
        await expect(page.locator(".lf-lands-before, .lf-lands-after")).toHaveCount(1);
        const before = await readSlots(column, y);
        await move();
        await rendered(page);
        const now = await readSlots(column, y);
        await sending(page, "the drop", () => page.mouse.up());
        expect(now.pointer, JSON.stringify({ before, now })).not.toBe(before.pointer);
        const under = grows ? before : now;
        expect(now.line, JSON.stringify({ before, now })).toBe(under.pointer);
        expect(now.words, JSON.stringify({ before, now })).toBe(under.pointer);
        await expect(column.locator("lf-card").nth(now.line)).toHaveId(card);
      });
    }
  },
);

test("a drag past an edge keeps scrolling", async ({
  browser,
  browserName,
  page,
  serve,
}) => {
  const hold = async (
    target: Page,
    card: string,
    x: number,
    y: number,
    read: (arg: number) => boolean,
    arg: number,
  ) => {
    await dragGrip(target, `#${card}`, [x, y], 8);
    await target.waitForFunction(read, arg);
    await target.keyboard.press("Escape");
    await target.mouse.up();
  };

  const squeezed = await serve(SQUEEZED_BOARD_PAGE);
  await openPage(page, squeezed.url);
  const board = await boxOf(page.locator("#crowd"));
  const width = page.viewportSize()!.width;
  expect(board.x + board.width).toBeLessThan(width - 1);
  const [, y] = await centre(page.locator("#sq-card-0 .lf-grip"));
  await test.step("beside the board", async () => {
    await hold(
      page,
      "sq-card-0",
      width - 1,
      y,
      (min: number) => document.querySelector("#crowd")!.scrollLeft > min,
      40,
    );
  });

  // Playwright's Firefox releases the button once the pointer leaves the window.
  if (browserName === "firefox") return;

  const tall = await serve(TALL_BOARD_PAGE);
  const tallPage = await browser.newPage();
  await openPage(tallPage, tall.url);
  await resized(tallPage, 900, 400);
  await test.step("above the window", async () => {
    await tallPage.locator("#sq-card-7").scrollIntoViewIfNeeded();
    await scrollSettled(tallPage);
    const before = await tallPage.evaluate(() => scrollY);
    expect(before).toBeGreaterThan(60);
    await hold(
      tallPage,
      "sq-card-7",
      300,
      -30,
      (limit: number) => scrollY < limit,
      before - 40,
    );
  });
});

test("the words at the pointer show past a scrolling board's side", async ({
  page,
  serve,
}) => {
  const served = await serve(SQUEEZED_BOARD_PAGE);
  await openPage(page, served.url);
  const board = page.locator("#crowd");
  await expect(board).not.toHaveCSS("mask-image", "none");
  await dragGrip(page, "#sq-card-0", "#sq-card-1", 4);
  await expect(page.locator("#sq-card-0.lf-inhand")).toHaveCount(1);
  await expect(board).toHaveCSS("mask-image", "none");
  await page.keyboard.press("Escape");
  await page.mouse.up();
});

test("a narrow column's place reads on one line", async ({ page, serve }) => {
  const served = await serve(
    SQUEEZED_BOARD_PAGE.replaceAll('label="Lane', 'label="Reading lane'),
  );
  await openPage(page, served.url);
  const held = page.locator("#sq-card-0");
  await dragGrip(page, "#sq-card-0", "#sq-card-2", 4);
  await expect(held).toHaveAttribute("data-lf-hand", /Reading lane 2, . of 2/);
  expect((await readHand(held)).wraps).toBe(false);
  await page.keyboard.press("Escape");
  await page.mouse.up();
});

test("the icon leaves a held card's place readable", async ({ browser, serve }) => {
  const served = await serve(TALL_BOARD_PAGE);
  const page = await browser.newPage({
    viewport: { width: 390, height: 500 },
    hasTouch: true,
  });
  await openPage(page, served.url);
  const held = page.locator("#sq-card-0");
  const [x] = await centre(held.locator(".lf-grip"));
  await dragGrip(page, "#sq-card-0", [x + 24, 490], 8);
  await expect(held).toHaveAttribute("data-lf-hand", /Lane 0, /);
  const words = await readHand(held);
  const icon = await boxOf(page.locator(".lf-fp-icon"));
  expect(words.bottom).toBeGreaterThan(icon.y);
  expect(words.right).toBeLessThanOrEqual(icon.x);
  await page.keyboard.press("Escape");
  await page.mouse.up();
});

test("a mouse on a card's words selects them", async ({ page, serve }) => {
  const served = await serve(BOARD_PAGE);
  await openPage(page, served.url);
  const words = await boxOf(page.locator("#card-heater strong"));
  await page.mouse.move(words.x + 1, words.y + words.height / 2);
  await page.mouse.down();
  await page.mouse.move(words.x + 60, words.y + words.height / 2, { steps: 6 });
  expect(await page.evaluate(() => getSelection()!.toString().length)).toBeGreaterThan(
    3,
  );
  await expect(page.locator(".lf-lift")).toHaveCount(0);
  await expect(page.locator("#sprint")).not.toHaveAttribute("style", /hand/);
  await page.mouse.up();

  await dragGrip(page, "#card-heater", "#col-done");
  await sending(page, "the drop", () => page.mouse.up());
  await expect(page.locator("#col-done > #card-heater")).toHaveCount(1);
});

test("a swipe that starts on a grip moves nothing", async ({ page, serve }) => {
  const served = await serve(TALL_BOARD_PAGE);
  await openPage(page, served.url);
  const grip = page.locator("#sq-card-0 .lf-grip");
  await touchDragGrip(grip, false);
  await rendered(page);
  await expect(page.locator(".lf-lift")).toHaveCount(0);
  await expect(grip).not.toBeFocused();
  await grip.dispatchEvent("pointerup", {
    pointerId: 7,
    pointerType: "touch",
    isPrimary: true,
  });

  await touchDragGrip(grip, true);
  const held = page.locator("#sq-card-0.lf-inhand");
  await expect(held).toHaveCount(1);
  const words = await readHand(held);
  const second = { pointerId: 8, pointerType: "touch", buttons: 1, clientX: 5 };
  await page.locator("#sq-card-3").dispatchEvent("pointerdown", second);
  await page.locator("#sq-card-3").dispatchEvent("pointermove", second);
  await rendered(page);
  await expect(held).toHaveCount(1);
  expect(await readHand(held)).toEqual(words);
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-lift")).toHaveCount(0);
});

test("a card's title clears its grip and its prose starts under it", async ({
  page,
  serve,
}) => {
  const served = await serve(GRIPPED_CARD_PAGE);
  await openPage(page, served.url);

  await test.step("only the title clears the grip", async () => {
    const measured = await page.locator("#card-a").evaluate((card) => {
      const grip = card.querySelector(".lf-grip")!.getBoundingClientRect();
      const range = document.createRange();
      const lines: Array<{
        title: boolean;
        top: number;
        bottom: number;
        right: number;
      }> = [];
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (
          node.parentElement?.closest(".lf-grip") ||
          !(node.textContent ?? "").trim()
        ) {
          continue;
        }
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) {
          lines.push({
            title: Boolean(node.parentElement?.matches("strong")),
            top: r.top,
            bottom: r.bottom,
            right: r.right,
          });
        }
      }
      const beside = (l: { top: number; bottom: number }) =>
        l.top < grip.bottom && l.bottom > grip.top;
      return {
        under: lines.filter((l) => beside(l) && l.right > grip.left).length,
        titleBeside: lines.some((l) => l.title && beside(l)),
        prose: lines
          .filter((l) => !l.title && !beside(l))
          .slice(0, -1)
          .map((l) => Math.round(l.right - grip.left)),
      };
    });
    expect(measured.titleBeside).toBe(true);
    expect(measured.under).toBe(0);
    expect(measured.prose.length).toBeGreaterThan(0);
    expect(measured.prose.every((d) => d > 0)).toBe(true);
  });

  await test.step("the prose starts under its title in every shape", async () => {
    const gaps = await page.evaluate(() =>
      Object.fromEntries(
        ["plain", "element", "paragraph"].map((id) => {
          const card = document.getElementById(id)!;
          const title = card.querySelector("strong")!;
          const walk = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
          walk.currentNode = title.lastChild!;
          let text = walk.nextNode() as Text | null;
          while (text && !text.data.trim()) text = walk.nextNode() as Text | null;
          const range = document.createRange();
          range.selectNodeContents(text!);
          return [
            id,
            range.getClientRects()[0]!.top - title.getBoundingClientRect().bottom,
          ];
        }),
      ),
    );
    for (const shape of ["element", "paragraph"] as const) {
      expectNear(gaps[shape]!, gaps["plain"]!, 1, JSON.stringify(gaps));
    }
  });
});

test("a grip taller than its title leaves the blocks under it their width", async ({
  browser,
  serve,
}) => {
  const served = await serve(GRIPPED_BLOCK_CARD_PAGE);
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await openPage(page, served.url);
  const measured = await page.locator("#card-a").evaluate((card) => {
    const grip = card.querySelector(".lf-grip")!.getBoundingClientRect();
    const s = getComputedStyle(card);
    const box = card.getBoundingClientRect();
    const content =
      box.width -
      Number.parseFloat(s.paddingLeft) -
      Number.parseFloat(s.paddingRight) -
      Number.parseFloat(s.borderLeftWidth) -
      Number.parseFloat(s.borderRightWidth);
    const title = card.querySelector("strong")!.getBoundingClientRect();
    const blocks = ["#card-a-code", "#card-a-note"].map((id) =>
      card.querySelector(id)!.getBoundingClientRect(),
    );
    const under = (b: DOMRect) =>
      b.top < grip.bottom && b.bottom > grip.top && b.right > grip.left;
    return {
      grip: Math.round(grip.height),
      title: Math.round(title.height),
      widths: blocks.map((b) => Math.round(content - b.width)),
      under: blocks.filter(under).length,
    };
  });
  expect(measured.grip).toBeGreaterThan(measured.title);
  expect(measured.widths).toEqual([0, 0]);
  expect(measured.under).toBe(0);
});

test("a phone board stacks its columns and moves a card by its destination buttons", async ({
  browser,
  serve,
}) => {
  const served = await serve(SQUEEZED_BOARD_PAGE);
  const page = await browser.newPage({
    viewport: { width: 390, height: 900 },
    hasTouch: true,
  });
  await openPage(page, served.url);
  const columnsOf = (board: Locator) =>
    board.evaluate((el) => ({
      board: el.getBoundingClientRect().toJSON() as { left: number; right: number },
      columns: [...el.querySelectorAll("lf-column")].map(
        (c) =>
          c.getBoundingClientRect().toJSON() as {
            left: number;
            right: number;
            top: number;
            bottom: number;
            height: number;
          },
      ),
      scrolls: el.scrollWidth > el.clientWidth,
    }));

  const measured = await columnsOf(page.locator("#crowd"));
  expect(measured.columns).toHaveLength(8);
  for (const column of measured.columns) {
    expectNear(column.left, measured.board.left, 1);
    expectNear(column.right, measured.board.right, 1);
  }
  for (let i = 0; i + 1 < measured.columns.length; i += 1) {
    expect(measured.columns[i]!.bottom).toBeLessThanOrEqual(
      measured.columns[i + 1]!.top,
    );
  }
  expect(measured.scrolls).toBe(false);

  const card = page.locator("#sq-card-0");
  await expect(card.locator(".lf-grip")).toBeVisible();
  const toLane1 = card.getByRole("button", { name: "Move Perch 0 to Lane 1" });
  await expect(toLane1).toBeVisible();
  await sending(page, "the phone category move", () => toLane1.tap());
  await expect(page.locator("#sq-col-1 > #sq-card-0")).toHaveCount(1);

  const after = await columnsOf(page.locator("#crowd"));
  const [emptied, filled] = after.columns;
  expect(emptied!.height).toBeLessThan(filled!.height);
  expect(emptied!.bottom).toBeLessThanOrEqual(filled!.top);

  const toLane0 = card.getByRole("button", { name: "Move Perch 0 to Lane 0" });
  await expect(toLane0).toBeVisible();
  await sending(page, "the phone return move", () => toLane0.tap());
  await expect(page.locator("#sq-col-0 > #sq-card-0")).toHaveCount(1);
});

test(
  "a tapped move leaves the user at the next card",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(INBOX_PAGE);
    const page = await browser.newPage({
      viewport: { width: 390, height: 900 },
      hasTouch: true,
    });
    await openPage(page, served.url);
    await page.locator("#report-1 .lf-grip").tap();
    await expect(page.locator("#report-1 .lf-grip")).toBeFocused();
    await page.locator("#report-10").evaluate((card) => card.scrollIntoView());
    for (const i of [10, 11]) {
      if (i === 11) await page.locator("#report-11 .lf-grip").tap();
      const button = page.getByRole("button", { name: `Move Report ${i} to Later` });
      await sending(page, "the tapped move", () => button.tap());
      await expect(page.locator(`#later > #report-${i}`)).toHaveCount(1);
      await scrollSettled(page);
      await expect(page.locator(`#report-${i + 1}`)).toBeInViewport({ ratio: 0.99 });
    }
    await page.getByRole("button", { name: "Move Report 12 to Later" }).focus();
    await sending(page, "the pressed move", () => page.keyboard.press("Enter"));
    await expect(page.locator("#later > #report-12")).toBeInViewport({ ratio: 0.99 });
    await expect(page.locator("#report-12 .lf-grip")).toBeFocused();
  },
);

test("keys after a press on a grip take the view along", async ({ page, serve }) => {
  const served = await serve(INBOX_PAGE);
  await openPage(page, served.url);
  for (const i of [1, 2]) await page.locator(`#report-${i} .lf-grip`).click();
  await page.keyboard.press("Enter");
  for (let i = 0; i < 14; i += 1) await page.keyboard.press("ArrowDown");
  await scrollSettled(page);
  await expect(page.locator("#report-2")).toBeInViewport({ ratio: 0.99 });
  await sending(page, "the drop", () => page.keyboard.press("Enter"));
  await expect(page.locator("#inbox > lf-card").nth(16)).toHaveId("report-2");
});

test("the keys act on the card a drag moved", async ({ page, serve }) => {
  const source = BOARD_PAGE.replace(
    "<lf-board",
    "<button id='other'>Other</button><lf-board",
  );
  const served = await serve(source);
  await openPage(page, served.url);
  await page.locator("#other").click();
  await dragGrip(page, "#card-heater", "#col-done");
  await sending(page, "the drop", () => page.mouse.up());
  await expect(page.locator("#col-done > #card-heater .lf-grip")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#col-todo > #card-heater")).toHaveCount(1);
});

test("a drag takes over a card the keys hold", async ({ page, serve }) => {
  const served = await serve(BOARD_PAGE);
  await openPage(page, served.url);
  await keyMove(page, "#card-heater", "Enter", "ArrowRight");
  await expect(page.locator("#col-done > #card-heater")).toHaveCount(1);
  const baffle = await boxOf(page.locator("#card-baffle"));
  await dragGrip(
    page,
    "#card-heater",
    [baffle.x + baffle.width / 2, baffle.y + baffle.height - 4],
    6,
  );
  await expect(page.locator("#card-baffle.lf-lands-after")).toHaveCount(1);
  await expect(page.locator("#col-done > #card-heater.lf-inhand")).toHaveCount(1);
  await sending(page, "the drop", () => page.mouse.up());
  await expect(page.locator("#col-todo > lf-card").last()).toHaveId("card-heater");
  expect((await actionEvents(served)).map((e) => e["verb"])).toEqual(["move"]);
});

test("a finger that lifts as its card crosses drops it there", async ({
  page,
  serve,
}) => {
  const served = await serve(BOARD_PAGE);
  await openPage(page, served.url);
  const grip = page.locator("#card-heater .lf-grip");
  const [x, y] = await centre(grip);
  const [ox, oy] = await centre(page.locator("#col-done"));

  const hears = (kind: string, cx: number, cy: number) =>
    grip.dispatchEvent(kind, {
      pointerId: 77,
      isPrimary: true,
      buttons: 1,
      button: 0,
      clientX: cx,
      clientY: cy,
    });

  await hears("pointerdown", x, y);
  await hears("pointermove", x + 8, y);
  await expect(page.locator(".lf-inhand")).toHaveCount(1);
  await hears("pointermove", ox, oy);
  await expect(page.locator("#col-done.lf-lands-in")).toHaveCount(1);
  await sending(page, "the drop", () => hears("pointerup", ox, oy));
  await expect(page.locator(".lf-inhand")).toHaveCount(0);
  await expect(page.locator("#col-done > #card-heater")).toHaveCount(1);
});

test(
  "dragging a card from far down a board holds the page still",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(INBOX_PAGE);
    await openPage(page, served.url);
    await page
      .locator("#report-20")
      .evaluate((card) => card.scrollIntoView({ block: "center" }));
    await scrollSettled(page);
    const before = await page.evaluate(() => scrollY);
    await page.evaluate(() => {
      addEventListener("pointerdown", (event) => {
        (window as BoardWindow).pressed = event;
      });
    });
    const later = await boxOf(page.locator("#later"));
    await page.locator("#report-20 .lf-grip").click();
    for (const i of [20, 21, 22]) {
      const grip = page.locator(`#report-${i} .lf-grip`);
      const [x, y] = await centre(grip);
      const overLater: readonly [number, number] = [later.x + later.width / 2, y + 20];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await sending(page, "the drop", async () => {
        if (i === 21) {
          await page.mouse.move(x + 8, y);
          await expect(page.locator(".lf-inhand")).toHaveCount(1);
          await grip.evaluate((el, [clientX, clientY]) => {
            const { pointerId } = (window as BoardWindow).pressed!;
            for (const type of ["pointermove", "pointerup"]) {
              el.dispatchEvent(
                new PointerEvent(type, {
                  bubbles: true,
                  composed: true,
                  clientX,
                  clientY,
                  pointerId,
                  pointerType: "mouse",
                  isPrimary: true,
                  buttons: type === "pointerup" ? 0 : 1,
                }),
              );
            }
          }, overLater);
        } else {
          await page.mouse.move(overLater[0], overLater[1]);
          await expect(page.locator("#later.lf-lands-in")).toHaveCount(1);
          expect(
            await page
              .locator(`#report-${i}`)
              .evaluate((card) => getComputedStyle(card, "::after").content),
          ).toContain("Later, ");
          await scrollSettled(page);
          expect(await page.evaluate(() => scrollY), `card ${i}`).toBe(before);
        }
        await page.mouse.up();
      });
      await expect(page.locator(`#later > #report-${i}`)).toHaveCount(1);
      await expect(page.locator(".lf-inhand")).toHaveCount(0);
      await expect(grip).toBeFocused();
      await scrollSettled(page);
      expect(await page.evaluate(() => scrollY), `after card ${i}`).toBe(before);
    }
  },
);

test("a text box clicked straight after a drop keeps the keys", async ({
  page,
  serve,
}) => {
  const source = BOARD_PAGE.replace("<lf-board", '<input id="note" /><lf-board');
  const served = await serve(source);
  await openPage(page, served.url);
  await dragGrip(page, "#card-heater", "#col-done", 4);
  await expect(page.locator("#col-done.lf-lands-in")).toHaveCount(1);
  await sending(page, "the drop", () =>
    heldFrames(page, async () => {
      await page.mouse.up();
      await page.locator("#note").click();
      await page.keyboard.type("bring ");
    }),
  );
  await rendered(page);
  await page.keyboard.type("wellies");
  await expect(page.locator("#note")).toHaveValue("bring wellies");
});

test("a drag straight after a drop leaves the user on its own card", async ({
  page,
  serve,
}) => {
  const served = await serve(BOARD_PAGE);
  await openPage(page, served.url);
  const done = await centre(page.locator("#col-done"));
  await dragGrip(page, "#card-heater", done, 4);
  await expect(page.locator("#col-done.lf-lands-in")).toHaveCount(1);
  await sending(page, "the first drop", () =>
    heldFrames(page, async () => {
      await page.mouse.up();
      await dragGrip(page, "#card-baffle", done, 4);
      await expect(page.locator("#card-baffle.lf-inhand")).toHaveCount(1);
    }),
  );
  await rendered(page);
  await sending(page, "the second drop", () => page.mouse.up());
  await expect(page.locator("#col-done > #card-baffle .lf-grip")).toBeFocused();
});

test(
  "a grip under selected words drags its card",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(INBOX_PAGE);
    await openPage(page, served.url);
    await page.evaluate(() =>
      getSelection()!.setBaseAndExtent(
        document.querySelector("#report-1 strong")!,
        0,
        document.querySelector("#report-4 strong")!,
        1,
      ),
    );
    const [, y] = await centre(page.locator("#report-2 .lf-grip"));
    const later = await boxOf(page.locator("#later"));
    await dragGrip(page, "#report-2", [later.x + later.width / 2, y], 6);
    await sending(page, "the drop", () => page.mouse.up());
    await expect(page.locator("#later > #report-2")).toHaveCount(1);
  },
);

test("a pending drop draws other choices and the next reading", async ({
  page,
  serve,
}) => {
  const source = ANSWERS_BOARD_PAGE.replace(
    '<lf-column id="col-open" label="Undecided"></lf-column>',
    '<lf-column id="col-open" label="Undecided"><lf-card id="notes" label="Notes">Notes</lf-card></lf-column>',
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  const board = page.locator("#plan");
  const held: Route[] = [];
  const holdMove = async (route: Route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    if (body["widget"] === "plan" && body["verb"] === "move") {
      held.push(route);
      return;
    }
    await route.continue();
  };

  await page.route("**/api/event", holdMove);
  await keyMove(page, "#notes", "Enter", "ArrowRight", "Enter");
  try {
    await expect(board.locator("#col-next > #notes")).toHaveCount(1);
    await expect(board.locator("#col-later > #card-rail")).toHaveCount(1);
    await page.locator("#rail-next").click();
    await expect(board.locator("#col-next > #card-rail")).toHaveCount(1);
    await expect(board.locator("#col-next > #notes")).toHaveCount(1);

    expect(held.length, "expected the board move request to be held").toBeGreaterThan(
      0,
    );
    await fulfillRefused(held.pop()!);
    await expect(board.locator("#col-open > #notes")).toHaveCount(1);
    await expect(board.locator("#col-next > #card-rail")).toHaveCount(1);
  } finally {
    for (const route of held) await fulfillRefused(route);
    await page.unroute("**/api/event", holdMove);
  }
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("another tab names a move it takes back in the board's words", async ({
  page,
  serve,
}) => {
  const served = await serve(ANSWERS_BOARD_PAGE);
  await openPage(page, served.baseUrl);
  await sending(page, "the drop", () =>
    keyMove(page, "#card-rail", "Enter", "ArrowLeft", "Enter"),
  );
  const other = await openPage(await page.context().newPage(), served.baseUrl);
  await undo(other);
  await expect(other.locator(".lf-live")).toHaveText(
    "Undone: Moved “Keep the rail” to Next just now",
  );
});

test("a section and a board answer one decision", async ({ page, serve }) => {
  const served = await serve(ANSWERS_BOARD_PAGE);
  await openPage(page, served.baseUrl);
  const stands = async (column: string, option: string | null) => {
    await expect(page.locator(`#${column} > #card-rail`)).toHaveCount(1);
    const chosen = page.locator("#rail lf-option[selected]");
    if (option) await expect(chosen).toHaveAttribute("id", option);
    else await expect(chosen).toHaveCount(0);
  };

  const drop = (key: string) => keyMove(page, "#card-rail", "Enter", key, "Enter");

  await sending(page, "the pick", () => page.locator("#rail-next").click());
  await stands("col-next", "rail-next");
  await sending(page, "the drop", () => drop("ArrowLeft"));
  await stands("col-open", null);
  expect(await actionPicks(served)).toEqual([
    ["rail", "choose", { value: ["rail-next"] }],
    ["rail", "choose", { value: [] }],
  ]);

  await page.locator("#rail-section").scrollIntoViewIfNeeded();
  const said = await observeLiveRegion(page);
  await undo(page);
  await stands("col-next", "rail-next");
  await expect
    .poll(said)
    .toContain("Undone: Moved “Keep the rail” to Undecided just now");

  await served.publish(
    2,
    ANSWERS_BOARD_PAGE.replace(
      '<lf-option id="rail-next" value="next">',
      '<lf-option id="rail-next" value="next" restated>',
    ),
    "Ask again",
  );
  await told(page);
  await stands("col-later", "rail-later");

  await page.route("**/api/event", fulfillRefused);
  await Promise.all([
    page.waitForResponse((response) => response.url().includes("/api/event")),
    drop("ArrowLeft"),
  ]);
  await stands("col-later", "rail-later");
  await page.unroute("**/api/event", fulfillRefused);
  await consumeBrowserErrors(page, httpErrorConsole(400));
  expect(await actionPicks(served)).toHaveLength(2);
});

test("a card that shows an answer leads to its question", async ({ page, serve }) => {
  const source = ANSWERS_BOARD_PAGE.replace(
    '<lf-column id="col-next" label="Next" value="next"></lf-column>',
    '<lf-column id="col-next" label="Next" value="next">' +
      '<lf-card id="card-own" label="Own link" for="rail">' +
      '<strong><a href="#t">Own link</a></strong></lf-card></lf-column>',
  ).replace("<lf-board", '<div style="height: 200vh"></div><lf-board');
  const served = await serve(source);
  await openPage(page, served.url);
  const link = page.getByRole("link", { name: "Keep the rail" });
  await link.scrollIntoViewIfNeeded();
  await expect(page.locator("#rail")).not.toBeInViewport();
  await link.click();
  await expect(page.locator("#rail")).toBeInViewport();
  await expect(page.getByRole("link", { name: "Own link" })).toHaveAttribute(
    "href",
    "#t",
  );
});

test("a card offers the columns its choice takes once the choice arrives", async ({
  page,
  serve,
}) => {
  const served = await serve(ANSWERS_BOARD_PAGE);
  await openPage(page, served.baseUrl);
  await expect(page.locator("#col-later > #card-rail")).toHaveCount(1);
  for (const [column, offered] of [
    ["col-open", true],
    ["col-next", true],
    ["col-later", false],
  ] as const) {
    await expect(
      page.locator(`#card-rail [data-lf-board-target="${column}"]`),
    ).toHaveJSProperty("hidden", !offered);
  }
});

test("a drop asks the widget whose choice the card shows", async ({ page, serve }) => {
  const source = ANSWERS_BOARD_PAGE.replace(
    '<lf-board id="plan">',
    '<lf-group id="other-section" label="Keep the other rail?">' +
      '<h2 id="other-section-h">Keep the other rail?</h2><lf-options id="other">' +
      '<lf-option id="other-next" value="next">Next</lf-option>' +
      '<lf-option id="other-later" value="later">Later</lf-option>' +
      '</lf-options></lf-group><lf-board id="plan">',
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await expect(page.locator("#col-later > #card-rail")).toHaveCount(1);

  await served.publish(
    2,
    source.replace('for="rail"', 'for="other"'),
    "rebind card shows",
  );
  await told(page);
  await expect(page.locator("#col-open > #card-rail")).toHaveCount(1);

  await sending(page, "the drop", () =>
    keyMove(page, "#card-rail", "Enter", "ArrowRight", "Enter"),
  );
  await expect(page.locator("#col-next > #card-rail")).toHaveCount(1);
  expect(await actionPicks(served)).toEqual([
    ["other", "choose", { value: ["other-next"] }],
  ]);
});

test("a card with shows never stands by a board move", async ({ page, serve }) => {
  const served = await serve(ANSWERS_BOARD_PAGE);
  await openPage(page, served.baseUrl);
  await expect(page.locator("#col-later > #card-rail")).toHaveCount(1);

  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "plan",
    verb: "move",
    detail: { unit: "card-rail", value: "col-next", rank: "i" },
  });
  await told(page);
  await expect(page.locator("#col-later > #card-rail")).toHaveCount(1);
});

test("an answer naming no one column stands with the undecided", async ({
  page,
  serve,
}) => {
  const source = withPager(
    ANSWERS_BOARD_PAGE.replace(
      '<lf-option id="rail-later" value="later" selected>Later</lf-option>',
      '<lf-option id="rail-later" value="later" selected>Later</lf-option>' +
        '<lf-option id="rail-someday" value="someday">Someday</lf-option>',
    ),
    '<lf-option id="pager-next" value="next">Next</lf-option>' +
      '<lf-option id="pager-later" value="later">Later</lf-option>',
    true,
  );
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await expect(page.locator("#col-later > #card-rail")).toHaveCount(1);
  await sending(page, "the pick", () => page.locator("#rail-someday").click());
  await expect(page.locator("#col-open > #card-rail")).toHaveCount(1);

  await sending(page, "the pick", () => page.locator("#pager-next").click());
  await expect(page.locator("#col-next > #card-pager")).toHaveCount(1);
  await sending(page, "the pick", () => page.locator("#pager-later").click());
  await expect(page.locator("#col-open > #card-pager")).toHaveCount(1);
});

test("an option without a value answers with its id", async ({ page, serve }) => {
  const source = ANSWERS_BOARD_PAGE.replace(' value="next">Next<', ">Next<")
    .replace(' value="later" selected>Later<', " selected>Later<")
    .replace('label="Next" value="next"', 'label="Next" value="rail-next"')
    .replace('label="Later" value="later"', 'label="Later" value="rail-later"')
    .replace(
      '<lf-column id="col-open" label="Undecided"></lf-column>',
      '<lf-column id="col-open" label="Undecided">' +
        '<lf-card id="card-own" label="Own" for="">' +
        "<strong>Own</strong></lf-card></lf-column>",
    );
  expect(source.split(' value="rail-').length - 1).toBe(2);
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await expect(page.locator("#col-later > #card-rail")).toHaveCount(1);

  await sending(page, "the drop", () =>
    keyMove(page, "#card-rail", "Enter", "ArrowLeft", "Enter"),
  );
  await expect(page.locator("#col-next > #card-rail")).toHaveCount(1);
  await expect(page.locator("#rail-next")).toHaveAttribute("selected", "");

  await sending(page, "the move", () =>
    keyMove(page, "#card-own", "Enter", "ArrowRight", "Enter"),
  );
  await expect(page.locator("#col-next > #card-own")).toHaveCount(1);
  expect(
    (await actionEvents(served)).map((e) => [
      e["widget"],
      e["verb"],
      (e["detail"] as Record<string, unknown>)["unit"] ?? null,
    ]),
  ).toEqual([
    ["rail", "choose", null],
    ["plan", "move", "card-own"],
  ]);
});

test("a column two options name takes no drop", async ({ page, serve }) => {
  const source = withPager(
    ANSWERS_BOARD_PAGE.replace(
      '<lf-option id="rail-next" value="next">Next</lf-option>',
      '<lf-option id="rail-next" value="next">Next</lf-option>' +
        '<lf-option id="rail-soon" value="next">Soon</lf-option>',
    ),
    '<lf-option id="pager-now" value="next">Now</lf-option>' +
      '<lf-option id="pager-soon" value="next">Soon</lf-option>' +
      '<lf-option id="pager-q3" value="later">Third quarter</lf-option>' +
      '<lf-option id="pager-q4" value="later">Fourth quarter</lf-option>',
  );
  expect(source.split(' value="next"').length - 1).toBe(5);
  expect(source).toContain('for="pager"');
  const served = await serve(source);
  await openPage(page, served.baseUrl);
  await resized(page, 1200, 1400);

  await test.step("one no other column takes", async () => {
    const pager = page.locator("#card-pager");
    await expect(page.locator("#col-open > #card-pager")).toHaveCount(1);
    await expect(pager.locator(".lf-grip")).toHaveAttribute("aria-disabled", "true");
    await expect(pager.locator(".lf-board-destinations")).toHaveJSProperty(
      "hidden",
      true,
    );

    await sending(page, "the pick", () => page.locator("#pager-now").click());
    await expect(page.locator("#col-next > #card-pager")).toHaveCount(1);
    await expect(pager.locator(".lf-grip")).toHaveAttribute("aria-disabled", "false");
    await expect(pager.locator(".lf-board-destinations")).toHaveJSProperty(
      "hidden",
      false,
    );
    await expect(pager.locator('[data-lf-board-target="col-open"]')).toHaveJSProperty(
      "hidden",
      false,
    );
    expect(await actionPicks(served)).toEqual([
      ["pager", "choose", { value: ["pager-now"] }],
    ]);
  });

  await test.step("one a column two options name", async () => {
    const card = page.locator("#card-rail");
    await expect(page.locator("#col-later > #card-rail")).toHaveCount(1);
    await expect(card.locator('[data-lf-board-target="col-open"]')).toHaveJSProperty(
      "hidden",
      false,
    );
    await expect(card.locator('[data-lf-board-target="col-next"]')).toHaveJSProperty(
      "hidden",
      true,
    );

    const [nx, ny] = await centre(page.locator("#col-next"));
    await dragGrip(page, "#card-rail", [nx, ny]);
    await expect(card).toHaveClass(/\blf-inhand\b/);
    await page.mouse.move(nx + 2, ny);
    await rendered(page);
    await expect(page.locator(".lf-lands-in")).toHaveCount(0);

    const [ox, oy] = await centre(page.locator("#col-open"));
    await page.mouse.move(ox, oy, { steps: 5 });
    await expect(page.locator("#col-open.lf-lands-in")).toHaveCount(1);
    await sending(page, "the pointer drop", () => page.mouse.up());
    await expect(page.locator("#col-open > #card-rail")).toHaveCount(1);
    await expect(page.locator("#rail lf-option[selected]")).toHaveCount(0);

    await sending(page, "the keyboard drop", () =>
      keyMove(page, "#card-rail", "Enter", "ArrowRight", "Enter"),
    );
    await expect(page.locator("#col-later > #card-rail")).toHaveCount(1);
    await sending(page, "the pick", () => page.locator("#rail-soon").click());
    await expect(page.locator("#col-next > #card-rail")).toHaveCount(1);
    expect((await actionPicks(served)).slice(1)).toEqual([
      ["rail", "choose", { value: [] }],
      ["rail", "choose", { value: ["rail-later"] }],
      ["rail", "choose", { value: ["rail-soon"] }],
    ]);
  });
});

test("a card stays in its own board", async ({ page, serve }) => {
  const served = await serve(TWO_BOARDS_PAGE);
  await openPage(page, served.baseUrl);
  const card = page.locator("#card-a");

  const [bx, by] = await centre(page.locator("#b-todo"));
  await dragGrip(page, "#card-a", [bx, by]);
  await expect(card).toHaveClass(/\blf-inhand\b/);
  await page.mouse.move(bx + 2, by);
  await rendered(page);
  await expect(page.locator(".lf-lands-in")).toHaveCount(0);

  const [ax, ay] = await centre(page.locator("#a-done"));
  await page.mouse.move(ax, ay, { steps: 5 });
  await expect(page.locator("#a-done.lf-lands-in")).toHaveCount(1);
  await sending(page, "the pointer drop", () => page.mouse.up());
  await expect(page.locator("#a-done > #card-a")).toHaveCount(1);
  await expect(page.locator("lf-board#b lf-card")).toHaveCount(1);
});

test("a column's dot leads its name on a right-to-left page", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Right to left",
      `<div dir="rtl"><h1>مراجعة</h1><lf-board id="work">
<lf-column id="next" label="التالي" tone="ok"><lf-card id="one">واحد</lf-card></lf-column>
</lf-board></div>`,
    ),
  );
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await openPage(page, served.url);
  const name = page.locator("#next > .lf-column-name");
  const words = await name.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const box = el.getBoundingClientRect();
    const text = range.getBoundingClientRect();
    return { left: text.left - box.left, right: box.right - text.right };
  });
  expect(words.right).toBeGreaterThanOrEqual(14);
  const shot = await name.screenshot();
  const { width, height } = await samplePng(page, shot, []);
  const points: [number, number][] = [];
  for (let x = Math.max(0, width - 12); x < width; x += 1) {
    for (let y = 0; y < height; y += 1) points.push([x, y]);
  }
  const { pixels } = await samplePng(page, shot, points);
  expect(pixels.some(([r, g]) => g > r + 40)).toBe(true);
});

test("a card keeps its live sample through a cancelled, a moved and an undone drag", async ({
  page,
  serve,
}) => {
  const served = await serve(
    BOARD_PAGE.replace(
      "<strong>Heated perch</strong>",
      `<strong>Heated perch</strong>
<lf-sample id="card-sample" label="Current sample"><template data-sample id="card-sample-page">
  <h2>Painted sample</h2>
  <lf-group id="choice-ask" label="Choose a sample"><h3 id="choice-ask-h">Choose a sample</h3>
    <lf-options id="choice"><lf-option id="alpha">Alpha</lf-option><lf-option id="beta">Beta</lf-option></lf-options>
  </lf-group>
  <lf-draft id="sample-draft"><pre>Original sample draft.</pre></lf-draft>
</template></lf-sample>`,
    ),
  );
  await openPage(page, served.url);
  const live = page.frameLocator("#card-sample iframe");
  await live.locator("#beta").click();
  await live.locator('#sample-draft [data-lf-draft-action="edit"]').click();
  const editor = live.locator("#sample-draft leaf-text");
  await writeField(editor, "Edited sample draft");

  // The sample's document is the same one, holding the user's pick and unsent words.
  const frame = page.locator("#card-sample iframe");
  const first = await frame.evaluateHandle(
    (el) => (el as HTMLIFrameElement).contentDocument,
  );
  const keepsSample = async () => {
    expect(
      await frame.evaluate(
        (el, was) => (el as HTMLIFrameElement).contentDocument === was,
        first,
      ),
    ).toBe(true);
    await expect(editor).toHaveJSProperty("value", "Edited sample draft");
    await expect(live.locator("#beta")).toHaveAttribute("selected", "");
  };
  const heater = (column: string) => page.locator(`#${column} > #card-heater`);

  await keyMove(page, "#card-heater", "Space", "ArrowRight", "Escape");
  await expect(heater("col-todo")).toHaveCount(1);
  await keepsSample();

  await sending(page, "the keyboard move", () =>
    keyMove(page, "#card-heater", "Space", "ArrowRight", "Space"),
  );
  await expect(heater("col-done")).toHaveCount(1);
  await keepsSample();
  await undo(page);
  await expect(heater("col-todo")).toHaveCount(1);
  await keepsSample();

  const grip = page.locator("#card-heater .lf-grip");
  await grip.scrollIntoViewIfNeeded();
  const [x, y] = await centre(grip);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y + 35, { steps: 8 });
  await expect(page.locator("#card-heater.lf-inhand")).toHaveCount(1);
  const done = await boxOf(page.locator("#col-done"));
  await page.mouse.move(done.x + done.width / 2, done.y + 40, { steps: 15 });
  await sending(page, "the drop", () => page.mouse.up());
  await expect(heater("col-done")).toHaveCount(1);
  await keepsSample();
  await undo(page);
  await expect(heater("col-todo")).toHaveCount(1);
  await keepsSample();
});
