/** Where an open margin thread card stands beside its target, and how it holds still
 *  through news, presses, reflows and scrolls, panes included. */
import type { Locator, Page } from "playwright/test";
import type * as MarginCardPlacement from "../../../in_page/margin_card_placement.ts";
import { PANEL_THREAD, textField, threadRow } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE, QUESTION_PAGE } from "../../harness/pages.ts";
import {
  leafPage,
  LONG_PAGE,
  runLeaf,
  type ServeFixture,
} from "../../harness/serve.ts";
import {
  marginsLaidOut,
  openPage,
  panelSettled,
  pressDraftControl,
  previewParts,
  rendered,
  resized,
  scrollSettled,
  select,
  sending,
  told,
} from "../../harness/waits.ts";
import { PANEL } from "../navigation/helpers.ts";
import {
  appendAgentReply,
  appendComment,
  cardAtRest,
  markerFor,
} from "../threads/support.ts";
import { expectKeyFaces } from "../widgets/helpers.ts";
import {
  ACTION_ON_QUESTION,
  claimPage,
  COMMENT_ON_QUESTION,
  commentOn,
  expectBoxNear,
  expectNear,
  LONG_THREAD_ROOT,
  marginCardInPage,
  openNewPage,
  PARAGRAPH_ON_QUESTION,
  readFixturePage,
} from "./helpers.ts";

const marginCardPlacement = inPage<typeof MarginCardPlacement>(
  "tests/in_page/margin_card_placement.js",
);

const PICK_UNDER_A_CARD = leafPage(
  "Pick under a card",
  `
<h1 id="title">Pick under a card</h1>
<lf-group id="ask" label="What should a phone's one-row banner hold?">
  <h3 id="ask-h">What should a phone's one-row banner hold?</h3>
  <lf-options id="choice">
    <lf-option id="row" label="Status in words"><strong>Status in words</strong> The status keeps its words
    on the row, cut short with an ellipsis where the sentence runs long.</lf-option>
    <lf-option id="two" label="Keep two rows"><strong>Keep two rows</strong> The status keeps its
    sentence.</lf-option>
  </lf-options>
  <lf-options id="other-choice">
    <lf-option id="other-a" label="Keep as is">Keep as is.</lf-option>
  </lf-options>
</lf-group>
`,
);

const LEAVING_PANEL_PAGE = leafPage(
  "words high in a full column",
  '<h1>Moving the library</h1><div style="height: 200px"></div>' +
    "<p id='words'>Six thousand items stay behind, because nobody has borrowed them " +
    "in nine years and the county store has agreed to take them. " +
    "The rest move in March. ".repeat(6) +
    "</p>" +
    "<p>The lease on the building ends in April.</p>".repeat(60),
);

const QUOTED_ON_QUESTION = {
  ...COMMENT_ON_QUESTION,
  anchor: { element: "sec-mounts", quote: "one came down in January" },
};

const PANE_FILLER = Array.from(
  { length: 12 },
  (_, i) => `<p>Filler paragraph ${i} about the release.</p>`,
).join("");

const PANE_PAGE = leafPage(
  "Release pane",
  `<div><h1>Release</h1><lf-pane id="evidence" label="Evidence"><div id="pane-body">${PANE_FILLER}<section id="pane-sec"><h2>Rollout</h2><p>One.</p><p>Two.</p><p>Three.</p><p>Four.</p></section>${PANE_FILLER}</div></lf-pane>${PANE_FILLER}</div>`,
  {
    head: "<style>#pane-body { height: 420px; overflow: auto; }</style>",
    layout: null,
  },
);

const PAINT_CLIPPED_PANE_PAGE = leafPage(
  "Release pane",
  `<div><h1>Release</h1><div id="paint-clip"><lf-pane id="evidence" label="Evidence"><div id="pane-body">${PANE_FILLER}<section id="pane-sec"><h2>Rollout</h2><p>One.</p><p>Two.</p><p>Three.</p><p>Four.</p></section>${PANE_FILLER}</div></lf-pane></div>${PANE_FILLER}${PANE_FILLER}</div>`,
  {
    head: "<style>#pane-body { height: 420px; overflow: auto; }\n#paint-clip { contain: paint; height: 400px; }</style>",
    layout: null,
  },
);

const NESTED_PANE_PAGE = leafPage(
  "Nested panes",
  `<div><h1>Release</h1><lf-pane id="evidence" label="Evidence"><div id="pane-body">${PANE_FILLER}<div id="inner" data-bound="start" style="height: 700px">${PANE_FILLER}<section id="pane-sec"><h2>Rollout</h2><p>One.</p><p>Two.</p><p>Three.</p><p>Four.</p></section>${PANE_FILLER}${PANE_FILLER}</div>${PANE_FILLER}</div></lf-pane></div>`,
  {
    head: "<style>#pane-body { height: 300px; overflow: auto; }</style>",
    layout: null,
  },
);

const readWordsRight = (page: Page) =>
  page.evaluate(() => document.querySelector("main h1")!.getBoundingClientRect().right);

const readCutTop = (card: Locator) =>
  card.evaluate((el) =>
    Number.parseFloat(
      (el as HTMLElement).style.getPropertyValue("--lf-cut-top") || "0",
    ),
  );

const readCutEdge = (card: Locator) =>
  card.evaluate(
    (el) =>
      el.getBoundingClientRect().top +
      Number.parseFloat((el as HTMLElement).style.getPropertyValue("--lf-cut-top")),
  );

const boxJson = (loc: Locator) =>
  loc.evaluate(
    (node) => node.getBoundingClientRect().toJSON() as { top: number; bottom: number },
  );

const showOnPage = (page: Page) =>
  page
    .locator(PANEL)
    .getByRole("button", { name: "Show on page", exact: true })
    .click();

const readPaneCard = (page: Page, footId = "pane-body") =>
  page.evaluate(
    (id) => ({
      card: document.querySelector(".lf-margin-preview")!.getBoundingClientRect().top,
      bottom: document.getElementById("pane-sec")!.getBoundingClientRect().bottom,
      foot: document.getElementById(id)!.getBoundingClientRect().bottom,
    }),
    footId,
  );

const cardWrites = (writes: readonly ScrollWrite[]) =>
  writes.filter((w) => w.target.some((s) => s.includes("lf-margin-preview")));

async function startWorking(
  pageDir: string,
  env: NodeJS.ProcessEnv,
  line: string,
  subject: string,
) {
  const out = await runLeaf(
    ["task", "create", pageDir, subject, "--title", line.slice(0, 80)],
    env,
  );
  const { id } = JSON.parse(out.trim().split("\n").at(-1)!) as { id: string };
  await runLeaf(["task", "status", pageDir, id, "running", "--text", line], env);
}

interface ScrollWrite {
  readonly type: string;
  readonly attribute?: string;
  readonly target: readonly string[];
}

interface WriteWatchWindow extends Window {
  lfWrites?: ScrollWrite[] | null;
  lfWriteStep?: number | null;
}

async function scrollWrites(
  page: Page,
  steps: readonly number[],
  scrollerId?: string,
): Promise<ScrollWrite[]> {
  await page.mouse.move(2, 300);
  await rendered(page);
  await page.evaluate(() => {
    const win = window as WriteWatchWindow;
    win.lfWrites = [];
    win.lfWriteStep = null;
  });
  const readTop = () =>
    page.evaluate(
      (id) =>
        (id ? document.getElementById(id)! : document.scrollingElement!).scrollTop,
      scrollerId,
    );
  const start = await readTop();
  for (const [index, step] of steps.entries()) {
    await page.evaluate(
      ([i, dy, id]: readonly [number, number, string | undefined]) => {
        (window as WriteWatchWindow).lfWriteStep = i;
        (id ? document.getElementById(id)! : document.scrollingElement!).scrollBy(
          0,
          dy,
        );
      },
      [index, step, scrollerId] as const,
    );
    await rendered(page);
  }
  // Firefox keeps a scroll offset in 1/60 px, so a fractional start comes back off
  // in the fifth decimal.
  expect(await readTop(), "the scroll did not go where its steps lead").toBeCloseTo(
    start + steps.reduce((a, b) => a + b, 0),
    2,
  );
  return page.evaluate(() => {
    const win = window as WriteWatchWindow;
    const writes = win.lfWrites ?? [];
    win.lfWrites = null;
    return writes;
  });
}

async function assertHeadLineWithNews(
  serve: ServeFixture,
  open: (url: string) => Promise<Page>,
  options: { readonly finger: boolean; readonly title?: string },
) {
  const served = await serve(PANEL_PAGE);
  const root = served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "Keep the logo where it is",
    anchor: { element: "h-how" },
    ts: new Date(Date.now() - 51 * 24 * 60 * 60 * 1000).toISOString(),
  }).id;
  if (options.title) {
    served.appendEvent({
      kind: "thread_title",
      author: "agent",
      thread: root,
      title: options.title,
    });
  }
  const first = appendAgentReply(served, root, "The status line can drop one.");
  if (options.title) {
    appendComment(served, "Make the banner quieter", { anchor: { element: "h-how" } });
  }
  const page = await open(served.url);

  await page.locator(".lf-margin-marker").first().click();
  const preview = page.locator(".lf-margin-preview");
  await expect(preview.getByText("Keep the logo where it is")).toBeVisible();
  await textField(preview, { name: "Reply", exact: true }).click();
  await page.keyboard.type("Also check the dark scheme");
  await rendered(page);

  served.appendEvent({
    kind: "edit",
    author: "agent",
    agent: "Codex",
    session: "playwright-summary",
    message: first.id,
    text: "The status line can drop one weight.",
  });
  appendAgentReply(served, root, "And the banner can keep its own.");
  await told(page);

  const line = preview.locator(".lf-margin-thread-controls");
  const notice = line.locator(".lf-thread-news");
  expect((await previewParts(notice)).join(" ")).toMatch(/1 new reply/);
  await expect(notice).toHaveText("2 new");
  await rendered(page);
  expect(
    await notice.evaluate((node) => {
      const words = node.querySelector(":scope > span")!;
      return words.scrollWidth <= words.clientWidth;
    }),
  ).toBe(true);

  if (options.title) {
    const title = preview.locator(".lf-margin-thread-title");
    await expect(title).toHaveText(options.title);
    expect(await title.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(
      true,
    );
    await expect(title).toHaveCSS("text-overflow", "ellipsis");
    const [tBox, nBox] = [(await title.boundingBox())!, (await notice.boundingBox())!];
    expect(tBox.x + tBox.width).toBeLessThanOrEqual(nBox.x + 0.5);
  }

  const stands = await line.evaluate((lineEl) => {
    const box = (n: Element) => n.getBoundingClientRect();
    const presses = [...lineEl.querySelectorAll(".lf-thread-meta-actions button")];
    const thread = lineEl.closest(".lf-page-thread")!;
    return {
      left: box(lineEl).left,
      right: box(lineEl).right,
      bottom: box(lineEl).bottom,
      notice: box(lineEl.querySelector(".lf-thread-news")!).left,
      end: box(presses.at(-1)!).right,
      head: box(thread.querySelector(".lf-thread-transcript .lf-msg-head")!).top,
      edit: box(
        thread.querySelector(
          ".lf-thread-transcript .lf-msg-head .lf-msg-controls > .lf-msg-edit svg",
        )!,
      ).left,
      time: box(thread.querySelector(".lf-thread-transcript .lf-msg-head time")!).right,
    };
  });
  expect(stands.left).toBeLessThanOrEqual(stands.notice);
  expect(stands.end).toBeLessThanOrEqual(stands.right + 0.5);
  expect(stands.bottom).toBeLessThanOrEqual(stands.head + 0.5);
  if (options.finger) expect(stands.time).toBeLessThanOrEqual(stands.edit + 0.5);

  const card = preview.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
  const times = await card.evaluate((node) =>
    [...node.querySelectorAll(".lf-msg-head")]
      .filter((head) => head.checkVisibility() && head.querySelector("time"))
      .map((head) => {
        const time = head.querySelector("time")!;
        const box = time.getBoundingClientRect();
        const shown = [...time.children].filter(
          (p) => p.getBoundingClientRect().top < box.bottom - 0.5,
        );
        return {
          whole:
            time.scrollWidth <= time.clientWidth &&
            shown.every((p) => p.scrollWidth <= p.clientWidth) &&
            box.right <= time.parentElement!.getBoundingClientRect().right + 0.5 &&
            box.right <= head.getBoundingClientRect().right + 0.5,
        };
      }),
  );
  expect(times.length).toBeGreaterThan(0);
  expect(times[0]!.whole, JSON.stringify(times)).toBe(true);
  const name = card.locator(".lf-msg-head").first().locator("b");
  await expect(name).toHaveText("Me");
  expect(await name.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
}

test.describe("margin card placement", () => {
  test.use({ watchShifts: false });

  test("a margin card clears its row without sacrificing message width", async ({
    page,
    serve,
  }) => {
    const served = await serve(QUESTION_PAGE, { events: [PARAGRAPH_ON_QUESTION] });
    await openPage(page, served.url);
    const preview = page.locator(".lf-margin-preview");

    for (const width of [1440, 2400]) {
      await test.step(`width=${width}`, async () => {
        await resized(page, width, 900);
        await page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click();
        await expect(preview).toHaveAttribute("data-lf-thread-placement", /.+/);
        await rendered(page);
        const geometry = await page.evaluate(() => {
          const controls = document
            .querySelector('[data-lf-kinds="comment"]')!
            .closest("[data-lf-margin-for]")!
            .getBoundingClientRect();
          const card = document.querySelector(".lf-margin-preview")!;
          const box = card.getBoundingClientRect();
          return {
            controlsRight: controls.right,
            cardLeft: box.left,
            cardRight: box.right,
            viewport: innerWidth,
            preferred: Number.parseFloat(
              getComputedStyle(card).getPropertyValue("--lf-thread-card"),
            ),
            minimum: Number.parseFloat(
              getComputedStyle(card).getPropertyValue("--lf-thread-card-min"),
            ),
          };
        });
        const gap = await marginCardPlacement.call("gapRightOf", page, "bracket");
        const past =
          geometry.viewport - 8 - (geometry.controlsRight + gap) >= geometry.preferred;
        expect(past, JSON.stringify({ ...geometry, gap })).toBe(width === 2400);
        const expectedLeft =
          (past ? geometry.controlsRight : await readWordsRight(page)) + gap;
        expectNear(geometry.cardLeft, expectedLeft, 0.5, { ...geometry, gap });
        expectNear(
          geometry.cardRight,
          Math.min(geometry.viewport - 8, geometry.cardLeft + geometry.minimum),
          0.5,
          { ...geometry, gap },
        );
        await preview.locator(".lf-margin-preview-close").click();
        await expect(preview).toBeHidden();
      });
    }
  });

  test("a card on a widget stands its gap past the ring round its decision", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Decision ring",
        `<h1 id="title">Decision ring</h1>
<lf-group id="ask" label="Which banner?" style="padding: 2px">
  <lf-options id="choice">
    <lf-option id="row" label="Status in words">Status in words.</lf-option>
    <lf-option id="two" label="Keep two rows">Keep two rows.</lf-option>
  </lf-options>
</lf-group>`,
      ),
      { events: [commentOn("choice", "Does the banner wrap?")] },
    );
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await markerFor(page, "choice").click();
    await expect(page.locator(".lf-margin-preview")).toHaveAttribute(
      "data-lf-thread-placement",
      /.+/,
    );
    await rendered(page);
    const clear = await page.evaluate(() => {
      const ask = document.getElementById("ask")!;
      const room = Number.parseFloat(
        getComputedStyle(ask).getPropertyValue("--lf-band-room"),
      );
      const box = ask.getBoundingClientRect();
      const card = document
        .querySelector(".lf-margin-preview")!
        .getBoundingClientRect();
      return Math.max(
        card.left - (box.right + room),
        box.left - room - card.right,
        card.top - (box.bottom + room),
        box.top - room - card.bottom,
      );
    });
    expectNear(clear, 8, 0.5);
  });

  test("work on a pick under an open card leaves the card where it stands", async ({
    isolatedSession,
    leafHost,
    page,
    serve,
  }) => {
    const served = await serve(PICK_UNDER_A_CARD, {
      events: [{ ...LONG_THREAD_ROOT, anchor: { element: "row" } }],
    });
    await claimPage(served.pageDir, isolatedSession.env, leafHost);
    await openPage(page, served.url);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await resized(page, 1400, 900);
    const thread = page.locator('[data-lf-margin-for="row"]');
    await thread.locator(".lf-margin-marker").click();
    const preview = page.locator(".lf-margin-preview");
    await expect(preview).toBeVisible();
    await rendered(page);
    const [card, row] = [await boxJson(preview), await boxJson(thread)];
    await sending(page, "the pick", () =>
      page.locator("#row").click({ position: { x: 20, y: 10 } }),
    );
    await startWorking(
      served.pageDir,
      isolatedSession.env,
      "Drawing the row",
      "choice",
    );
    await told(page);
    await expect(markerFor(page, "choice")).toHaveAttribute("aria-label", /^On it\b/);
    for (let i = 0; i < 2; i += 1) {
      await rendered(page);
      expect(await boxJson(preview)).toEqual(card);
      expect(await boxJson(thread)).toEqual(row);
      await marginsLaidOut(page);
    }
  });

  test("a row arriving takes the room below the markers already seated", async ({
    isolatedSession,
    leafHost,
    page,
    serve,
  }) => {
    const served = await serve(PICK_UNDER_A_CARD, {
      events: [{ ...LONG_THREAD_ROOT, anchor: { element: "row" } }],
    });
    await claimPage(served.pageDir, isolatedSession.env, leafHost);
    await openPage(page, served.url);
    await resized(page, 1400, 900);
    await rendered(page);
    const thread = page.locator('[data-lf-margin-for="row"]');
    const row = await boxJson(thread);
    await sending(page, "the pick", () =>
      page.locator("#two").click({ position: { x: 20, y: 10 } }),
    );
    await startWorking(
      served.pageDir,
      isolatedSession.env,
      "Keeping two rows",
      "choice",
    );
    await told(page);
    const work = page.locator('[data-lf-margin-for="choice"]');
    await expect(work.locator(".lf-margin-marker")).toHaveAttribute(
      "aria-label",
      /^On it\b/,
    );
    await rendered(page);
    expect(await boxJson(thread)).toEqual(row);
    const stands = await boxJson(work);
    expect(stands.top).toBeGreaterThanOrEqual(row.bottom);
    await work.locator(".lf-margin-marker").hover();
    await marginsLaidOut(page);
    await rendered(page);
    expect(await boxJson(thread)).toEqual(row);
    expect(await boxJson(work)).toEqual(stands);
  });

  test("a card head line cuts its title beside a whole notice and holds presses and time", async ({
    page,
    serve,
  }) => {
    await assertHeadLineWithNews(
      serve,
      async (url) => {
        await openPage(page, url);
        await resized(page, 1200, 900);
        return page;
      },
      {
        finger: false,
        title: "The banner's weight against the status line and the logo",
      },
    );
  });

  test("a touch card head line holds a whole notice and keeps Edit clear of time", async ({
    browser,
    serve,
  }) => {
    await assertHeadLineWithNews(
      serve,
      (url) =>
        openNewPage(browser, url, {
          viewport: { width: 1408, height: 844 },
          hasTouch: true,
          isMobile: true,
        }),
      { finger: true },
    );
  });

  test("crossing between desktop and small screen moves thread, caret, and draft cleanly", async ({
    browser,
    serve,
  }) => {
    const serveCommented = () =>
      serve(QUESTION_PAGE, { events: [ACTION_ON_QUESTION, COMMENT_ON_QUESTION] });

    for (const opened of ["marker", "show on page"] as const) {
      await test.step(`replying draft crosses both ways (${opened})`, async () => {
        const served = await serveCommented();
        const page = await openNewPage(browser, served.url);
        await resized(page, 1440, 900);
        const marker = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]');
        await marker.click();
        const card = page.locator(".lf-margin-preview");
        await expect(card).toBeVisible();
        if (opened === "show on page") {
          await card
            .getByRole("button", { name: "Open in panel", exact: true })
            .click();
          await expect(card).toBeHidden();
          await showOnPage(page);
          await expect(card).toBeVisible();
        }
        await textField(card, { name: "Reply", exact: true }).click();
        await page.keyboard.type("Keep the reaper");
        await page.keyboard.press("ArrowLeft");

        await resized(page, 390, 760);
        await marginsLaidOut(page);
        await expect(
          marker.locator("xpath=ancestor::*[@data-lf-margin-for][1]"),
        ).toHaveAttribute("data-lf-place", "pin");
        await expect(marker).toBeVisible();
        await expect(card).toBeHidden();
        const field = page.locator(".lf-fp-field leaf-text");
        await expect(field).toBeFocused();
        await expect(field).toHaveJSProperty("value", "Keep the reaper");
        expect(
          await field.evaluate((el) => (el as HTMLInputElement).selectionStart),
        ).toBe("Keep the reape".length);

        await resized(page, 1440, 900);
        await marginsLaidOut(page);
        await expect(field).toBeFocused();
        await expect(card).toBeHidden();
        await showOnPage(page);
        await expect(card).toBeVisible();
        await expect(page.locator(".lf-fp-view")).toHaveCount(0);
        const typed = card.locator("leaf-text");
        await expect(typed).toBeFocused();
        await expect(typed).toHaveJSProperty("value", "Keep the reaper");
        expect(
          await typed.evaluate((el) => (el as HTMLInputElement).selectionStart),
        ).toBe("Keep the reape".length);
        await page.keyboard.press("ControlOrMeta+z");
        expect(await typed.evaluate((el) => (el as HTMLInputElement).value)).not.toBe(
          "Keep the reaper",
        );
      });
    }

    await test.step("an empty opening caret crosses to the small screen", async () => {
      const served = await serveCommented();
      const page = await openNewPage(browser, served.url);
      await resized(page, 1440, 900);
      await page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click();
      const card = page.locator(".lf-margin-preview");
      await expect(textField(card, { name: "Reply", exact: true })).toBeFocused();

      await resized(page, 390, 760);
      await marginsLaidOut(page);
      await expect(card).toBeHidden();
      const field = page.locator(".lf-fp-field leaf-text");
      await expect(field).toBeFocused();
      await page.keyboard.type("r");
      await expect(field).toHaveJSProperty("value", "r");
    });

    await test.step("widening leaves a user reading in the panel and p moves to card", async () => {
      const served = await serveCommented();
      const page = await openNewPage(browser, served.url);
      await resized(page, 390, 760);
      await marginsLaidOut(page);
      await page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click();
      await page.keyboard.press("Escape");
      await expect(page.locator(".lf-fp-view")).toBeFocused();

      await resized(page, 1440, 900);
      await marginsLaidOut(page);
      const card = page.locator(".lf-margin-preview");
      await expect(page.locator(".lf-fp-view")).toBeFocused();
      await expect(card).toBeHidden();
      await page.keyboard.press("p");
      await expect(card).toBeVisible();
      await expect(card.locator(".lf-page-thread")).toBeFocused();
    });
  });

  test("reopening a resolved thread in the panel gives it back to its card", async ({
    page,
    serve,
  }) => {
    const commentId = "c-reopen";
    const served = await serve(QUESTION_PAGE, {
      events: [{ ...COMMENT_ON_QUESTION, id: commentId }],
    });
    served.appendEvent({
      kind: "resolve",
      author: "agent",
      agent: "Codex",
      thread: commentId,
    });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await marginsLaidOut(page);
    await (await threadRow(page, commentId)).click();
    const inPanel = page.locator(`${PANEL_THREAD}[data-lf-thread="${commentId}"]`);
    await expect(inPanel).toBeVisible();
    const card = page.locator(".lf-margin-preview");
    await expect(card).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-fp-view")).toBeFocused();

    await sending(page, "the reopen", () => page.keyboard.press("Shift+r"));
    expect((await served.readEvents()).at(-1)?.kind).toBe("reopen");
    await marginsLaidOut(page);
    await expect(inPanel).toBeFocused();
    await expect(card).toBeHidden();
    await showOnPage(page);
    await expect(card).toBeVisible();
    await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
  });

  test(
    "a reopened thread's card stands where a press on its words stands it",
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const root = "c-words";
      const served = await serve(LEAVING_PANEL_PAGE, {
        events: [
          {
            ...commentOn(
              "words",
              "A comment on this.",
              "nobody has borrowed them in nine years",
            ),
            id: root,
          },
        ],
      });
      appendAgentReply(served, root, "They fill 90 shelves. ".repeat(6));
      await openPage(page, served.url);
      await resized(page, 1100, 860);
      const card = page.locator(".lf-margin-preview");

      const stands = async () => {
        await expect(card).toHaveAttribute("data-lf-thread-placement", /.+/);
        await rendered(page);
        return (await card.boundingBox())!;
      };

      await markerFor(page, "words").click();
      const pressed = await stands();
      await page.keyboard.press("Escape");
      await sending(page, "the resolution", () => page.keyboard.press("r"));
      await openPage(page, `${page.url().split("?")[0]}?thread=${root}`);
      await panelSettled(page, true, "thread");
      await sending(page, "the reopening", () =>
        page.locator(PANEL).getByRole("button", { name: "Reopen" }).first().click(),
      );
      await showOnPage(page);
      await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
      expectBoxNear(await stands(), pressed, 0.5);

      await page.mouse.move(60, 500);
      await page.mouse.wheel(0, 150);
      await page.waitForFunction(() => scrollY === 150);
      await scrollSettled(page);
      const moved = await stands();
      const at = (await page.locator("#words").boundingBox())!;
      expect(moved.y).toBeGreaterThanOrEqual(at.y + at.height);
    },
  );

  test(
    "Show on page lands a passage far below where a walk lands it",
    { tag: "@firefox" },
    async ({ browserName, page, serve }) => {
      const served = await serve(
        LEAVING_PANEL_PAGE.replace("height: 200px", "height: 1400px"),
        {
          events: [
            commentOn(
              "words",
              "A comment on this.",
              "nobody has borrowed them in nine years",
            ),
          ],
        },
      );
      await openPage(page, served.url);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await resized(page, 1100, 860);
      const card = page.locator(".lf-margin-preview");

      const landed = async (): Promise<readonly [number, number]> => {
        await expect(card).toHaveAttribute("data-lf-thread-placement", /.+/);
        await expect(card.locator(".lf-page-thread")).toBeFocused();
        await rendered(page);
        return [await page.evaluate(() => scrollY), (await card.boundingBox())!.y];
      };

      await page.keyboard.press("t");
      const walked = await landed();
      await card.getByRole("button", { name: "Open in panel" }).click();
      await expect(page.locator(PANEL_THREAD)).toBeVisible();
      await page.mouse.move(60, 300);
      // Chromium's wheel animation keeps draining past scrollY === 0 until scrollend;
      // Firefox's synthetic wheel settles at scrollY === 0 without firing scrollend.
      if (browserName === "chromium") {
        await page.evaluate(() => {
          (window as Window & { __lfWheelEnd?: Promise<void> }).__lfWheelEnd =
            new Promise((resolve) =>
              document.addEventListener("scrollend", () => resolve(), { once: true }),
            );
        });
      }
      await page.mouse.wheel(0, -3000);
      await page.waitForFunction(() => scrollY === 0);
      if (browserName === "chromium") {
        await page.evaluate(
          () => (window as Window & { __lfWheelEnd?: Promise<void> }).__lfWheelEnd,
        );
      }
      await showOnPage(page);
      await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
      const shown = await landed();
      expectNear(shown[0], walked[0], 1, { walked, shown });
      expectNear(shown[1], walked[1], 1, { walked, shown });
    },
  );

  test("a reflow that moves a marker carries its open card", async ({
    page,
    serve,
  }) => {
    const served = await serve(QUESTION_PAGE, { events: [COMMENT_ON_QUESTION] });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const marker = page.locator('.lf-margin-marker[data-lf-kinds="comment"]');
    await marker.evaluate((node) =>
      node.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    await marker.click();
    await expect(page.locator(".lf-margin-preview")).toBeVisible();

    const readPlacement = async () => {
      const words = await readWordsRight(page);
      return page.evaluate((w) => {
        const m = document
          .querySelector('.lf-margin-marker[data-lf-kinds="comment"]')!
          .closest("[data-lf-margin-for]")!
          .getBoundingClientRect();
        const c = document.querySelector(".lf-margin-preview")!.getBoundingClientRect();
        return { marker: m.top, clear: c.left >= w + 7.5, cardTop: c.top };
      }, words);
    };

    const before = await readPlacement();
    expect(before.clear, JSON.stringify(before)).toBe(true);
    await page.evaluate(() => {
      document.getElementById("sec-mounts")!.style.paddingBottom = "48px";
    });
    await page.waitForFunction(
      (was) =>
        document
          .querySelector('.lf-margin-marker[data-lf-kinds="comment"]')!
          .getBoundingClientRect().top >
        was + 40,
      before.marker,
    );
    await marginsLaidOut(page);
    const after = await readPlacement();
    expect(after.marker).toBeGreaterThan(before.marker + 40);
    expect(after.clear, JSON.stringify(after)).toBe(true);
    expectNear(after.cardTop - before.cardTop, after.marker - before.marker, 0.5);
  });

  test("a card under a containing block stands beside its cluster", async ({
    browser,
    serve,
  }) => {
    const served = await serve(QUESTION_PAGE, { events: [PARAGRAPH_ON_QUESTION] });
    for (const transform of ["translate(30px, 40px)", "scale(0.25)"] as const) {
      await test.step(transform, async () => {
        const page = await openNewPage(browser, served.url);
        await resized(page, 1920, 900);
        const marker = page.locator('.lf-margin-marker[data-lf-kinds="comment"]');
        await marker.evaluate((node) =>
          node.scrollIntoView({ block: "center", behavior: "instant" }),
        );
        await marker.click();
        await expect(page.locator(".lf-margin-preview")).toHaveAttribute(
          "data-lf-thread-placement",
          "right",
        );
        const readOffset = () =>
          page.evaluate(() => {
            const card = document
              .querySelector(".lf-margin-preview")!
              .getBoundingClientRect();
            const controls = document
              .querySelector('.lf-margin-marker[data-lf-kinds="comment"]')!
              .closest("[data-lf-margin-for]")!
              .getBoundingClientRect();
            return {
              left: card.left - controls.left,
              top: card.top - controls.top,
              width: card.width,
            };
          });
        const before = await readOffset();
        await page.evaluate((t) => {
          const card = document.querySelector(".lf-margin-preview")!;
          const block = document.createElement("div");
          block.style.cssText = "position: fixed; inset: 0; pointer-events: none";
          block.style.transform = t;
          card.before(block);
          block.append(card);
        }, transform);
        await page.evaluate(() => dispatchEvent(new Event("resize")));
        await rendered(page);
        const after = await readOffset();
        const expected =
          transform === "scale(0.25)"
            ? {
                ...before,
                width:
                  (await page.evaluate(() =>
                    Number.parseFloat(
                      getComputedStyle(document.documentElement).getPropertyValue(
                        "--lf-thread-card-min",
                      ),
                    ),
                  )) * 0.25,
              }
            : before;
        for (const k of ["left", "top", "width"] as const) {
          expectNear(after[k], expected[k], 0.5, { k, expected, after });
        }
      });
    }
  });

  test("a focused thread covers the page's choice hints", async ({ page, serve }) => {
    const { html, events } = readFixturePage("thread-choice-hints");
    const served = await serve(html, { events });
    await openPage(page, served.url);
    await resized(page, 1100, 900);
    await page
      .locator("#heating-decision > .lf-group-controls > .lf-group-comment")
      .focus();
    await page.keyboard.press("Enter");
    const card = page.locator(".lf-margin-preview .lf-page-thread");
    await expect(card).toBeFocused();
    await rendered(page);

    const digit = page.locator("#immersion .lf-key-badge");
    await expectKeyFaces(digit, "1");
    const face = (await digit.boundingBox())!;
    const grip = (await page
      .locator(".lf-margin-preview .lf-surface-grip")
      .boundingBox())!;
    const [x, y] = [grip.x + grip.width / 2, grip.y + 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + face.x - grip.x - 40, y + face.y - grip.y - 20, {
      steps: 8,
    });
    await page.mouse.up();
    await expect(card).toBeFocused();
    await expectKeyFaces(digit, "1");
    await rendered(page);

    const paint = await digit.evaluate((el) => {
      const preview = document.querySelector(".lf-margin-preview")!;
      const box = el.getBoundingClientRect();
      const frame = preview.getBoundingClientRect();
      const left = Math.max(box.left, frame.left);
      const right = Math.min(box.right, frame.right);
      const top = Math.max(box.top, frame.top);
      const bottom = Math.min(box.bottom, frame.bottom);
      if (right - left < 2 || bottom - top < 2) return { overlaps: false };
      (el as HTMLElement).style.pointerEvents = "auto";
      const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      (el as HTMLElement).style.removeProperty("pointer-events");
      return { overlaps: true, covered: preview.contains(hit) };
    });
    expect(paint).toEqual({ overlaps: true, covered: true });
    await expect(card.locator(".lf-compose-placeholder > .lf-key-badge")).toHaveText(
      "c",
    );
    await page.keyboard.press("c");
    await expect(card.locator("leaf-text")).toBeFocused();
  });

  test("scrolling a page-plane card or anchored comment box writes nothing to its placement", async ({
    page,
    serve,
  }) => {
    const served = await serve(QUESTION_PAGE, {
      events: [COMMENT_ON_QUESTION, QUOTED_ON_QUESTION],
    });
    await openPage(page, served.url);
    await resized(page, 1440, 600);

    await test.step("margin card scroll only updates rail tabindex", async () => {
      const marker = markerFor(page, "bracket");
      await marker.evaluate((node) =>
        node.scrollIntoView({ block: "center", behavior: "instant" }),
      );
      await marker.click();
      const card = page.locator(".lf-margin-preview");
      await expect(card).toHaveAttribute("data-lf-plane", "page");
      const readOffset = () =>
        page.evaluate(
          () =>
            document.querySelector(".lf-margin-preview")!.getBoundingClientRect().top -
            document
              .querySelector('[data-lf-margin-for="bracket"]')!
              .getBoundingClientRect().top,
        );
      const before = await readOffset();
      const writes = await scrollWrites(page, [-20, -20, 20, 20, 20]);
      expect(
        writes.every(
          (change) =>
            change.type === "attributes" &&
            change.attribute === "tabindex" &&
            change.target.every((step) => step.includes(".lf-margin-marker.")),
        ),
        JSON.stringify(writes),
      ).toBe(true);
      expectNear(await readOffset(), before, 0.5);
      await card.locator(".lf-margin-preview-close").click();
      await expect(card).toBeHidden();
    });

    await test.step("anchored comment box scroll writes nothing", async () => {
      const words = page.locator("#heater-p");
      await words.evaluate((node) =>
        node.scrollIntoView({ block: "center", behavior: "instant" }),
      );
      const box = (await words.boundingBox())!;
      await select(page, [box.x + 2, box.y + 10], [box.x + 120, box.y + 10]);
      const bar = page.locator(".lf-anchored-comment-box");
      await expect(bar).toBeVisible();
      await expect(bar).toHaveAttribute("data-lf-plane", "page");
      const readOffset = () =>
        page.evaluate(
          () =>
            document.querySelector(".lf-anchored-comment-box")!.getBoundingClientRect()
              .top - document.querySelector("#heater-p")!.getBoundingClientRect().top,
        );
      const before = await readOffset();
      expect(await scrollWrites(page, [-20, -20, 20, 20, 20])).toEqual([]);
      expectNear(await readOffset(), before, 0.5);
    });
  });

  test("news while a card's row is scrolled away leaves the card open", async ({
    page,
    serve,
  }) => {
    const rows = Array.from(
      { length: 30 },
      (_, n) => `<p id="row-${n}">The export wrote tenant ${n} to its archive.</p>`,
    ).join("");
    const root = "c-row2";
    const served = await serve(
      leafPage(
        "Scrolled away",
        "<p>The export copies each tenant into its own archive.</p>".repeat(3) +
          `<div id="log" data-bound="start" style="--lf-bound: 10rem">${rows}</div>`,
      ),
      { events: [{ ...commentOn("row-2", "Why did tenant 2 retry?"), id: root }] },
    );
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await markerFor(page, "row-2").click();
    const card = page.locator(".lf-margin-preview");
    await expect(card).toBeVisible();
    await rendered(page);
    const log = (await page.locator("#log").boundingBox())!;
    await page.mouse.move(log.x + 40, log.y + log.height / 2);
    await page.mouse.wheel(0, 400);
    await scrollSettled(page, "#log");
    await rendered(page);
    expect(
      await page.evaluate(
        () =>
          document
            .querySelector('[data-lf-margin-for="row-2"]')!
            .getBoundingClientRect().bottom <=
          document.getElementById("log")!.getBoundingClientRect().top,
      ),
    ).toBe(true);
    appendAgentReply(served, root, "Its first copy missed rows taken late.");
    await told(page);
    await rendered(page);
    await page.mouse.wheel(0, -400);
    await scrollSettled(page, "#log");
    await rendered(page);
    await expect(card).toBeVisible();
    await expect(card).toContainText("missed rows taken late");
  });

  test(
    "Tab reaching a card the page carried away brings it back",
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const served = await serve(LONG_PAGE, {
        events: [commentOn("p2", "Does this paragraph need a source?")],
      });
      await openPage(page, served.url);
      await resized(page, 1440, 900);
      await page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click();
      const card = page.locator(".lf-margin-preview");
      await expect(card.locator("leaf-text")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(card.locator(".lf-page-thread")).toBeFocused();
      await page.mouse.move(700, 450);
      for (let i = 0; i < 4; i += 1) await page.mouse.wheel(0, 800);
      await page.waitForFunction(() => scrollY > 2000);
      await scrollSettled(page);
      await rendered(page);
      await expect(card).not.toBeInViewport();

      const controlInCard = () =>
        page.evaluate(() => {
          let at: Element | null = document.activeElement;
          while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
          return at?.closest(".lf-margin-preview") ? at.outerHTML : null;
        });

      for (let i = 0; i < 6; i += 1) {
        await page.keyboard.press("Shift+Tab");
        if (await controlInCard()) break;
      }
      await expect(card).toBeInViewport();
      await scrollSettled(page);
      await rendered(page);
      const reached = await controlInCard();
      expect(reached).toBeTruthy();
      await page.keyboard.press("Shift+Tab");
      await rendered(page);
      const next = await controlInCard();
      expect(next).toBeTruthy();
      expect(next).not.toBe(reached);
    },
  );

  test("a card beside an element scrolled past its top waits at the window's top", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      QUESTION_PAGE.replace(
        "</main>",
        '<div style="height: 800px" aria-hidden="true"></div></main>',
      ),
      {
        events: [
          { ...COMMENT_ON_QUESTION, anchor: { element: "sec-mounts" } },
          { ...COMMENT_ON_QUESTION, anchor: { element: "bracket" } },
        ],
      },
    );
    await openPage(page, served.url);
    await resized(page, 1440, 600);
    const card = page.locator(".lf-margin-preview");

    for (const target of ["sec-mounts", "bracket"] as const) {
      await test.step(target, async () => {
        const marker = markerFor(page, target);
        await marker.evaluate((node) =>
          node.scrollIntoView({ block: "center", behavior: "instant" }),
        );
        await marker.click();
        await expect(card).toHaveAttribute("data-lf-thread-placement", "right");

        const read = async () => ({
          ...(await page.evaluate((id) => {
            const box = document.getElementById(id)!.getBoundingClientRect();
            return {
              card: document
                .querySelector(".lf-margin-preview")!
                .getBoundingClientRect().top,
              top: box.top,
              bottom: box.bottom,
            };
          }, target)),
          window: (await marginCardInPage.call("roomBeside", card)).top,
        });
        const scrollBy = async (by: number) => {
          await page.mouse.wheel(0, by);
          await scrollSettled(page);
          await rendered(page);
          return read();
        };

        let at = await read();
        expect(at.bottom - at.top, JSON.stringify(at)).toBeGreaterThan(60);
        at = await scrollBy(at.top - at.window + 20);
        await expect(card).toHaveAttribute("data-lf-plane", "window");
        expectNear(at.card, at.window, 0.5, at);
        expect(await scrollWrites(page, [5, 5, -5, 5])).toEqual([]);
        at = await read();
        expectNear(at.card, at.window, 0.5, at);
        at = await scrollBy(at.bottom - at.window + 20);
        expect(at.bottom, JSON.stringify(at)).toBeLessThan(at.window);
        await expect(card).toHaveAttribute("data-lf-plane", "page");
        expectNear(at.card, at.bottom, 0.5, at);

        await card.locator(".lf-margin-preview-close").click();
        await expect(card).toBeHidden();
      });
    }
  });

  test("a card a pane's edge holds stays put as the pane scrolls", async ({
    browser,
    serve,
  }) => {
    for (const [label, source, foot] of [
      ["pane-body", PANE_PAGE, "pane-body"],
      ["paint-clip", PAINT_CLIPPED_PANE_PAGE, "paint-clip"],
    ] as const) {
      await test.step(label, async () => {
        const served = await serve(source, {
          events: [{ ...COMMENT_ON_QUESTION, anchor: { element: "pane-sec" } }],
        });
        const page = await openNewPage(browser, served.url);
        await resized(page, 1440, 900);
        await page.evaluate(() =>
          document.getElementById("pane-sec")!.scrollIntoView(),
        );
        await markerFor(page, "pane-sec").click();
        const card = page.locator(".lf-margin-preview");
        await expect(card).toHaveAttribute("data-lf-thread-placement", "below");
        const at = await readPaneCard(page, foot);
        await page.evaluate(
          (by) => document.getElementById("pane-body")!.scrollBy(0, by),
          at.bottom - at.foot + 60,
        );
        await rendered(page);
        await expect(card).toHaveAttribute("data-lf-plane", "region");

        let before = await readPaneCard(page, foot);
        expect(
          cardWrites(await scrollWrites(page, [5, 5, -5, 5], "pane-body")),
        ).toEqual([]);
        expectNear((await readPaneCard(page, foot)).card, before.card, 0.5);

        before = await readPaneCard(page, foot);
        expect(cardWrites(await scrollWrites(page, [5, 5, -5, 5]))).toEqual([]);
        await expect(card).toHaveAttribute("data-lf-thread-placement", "below");
        const after = await readPaneCard(page, foot);
        expectNear(after.card - after.foot, before.card - before.foot, 0.5);
      });
    }
  });

  test("in nested panes, target marks ride each pane scroll and a clipped card holds in the outer pane's plane", async ({
    page,
    serve,
  }) => {
    const served = await serve(NESTED_PANE_PAGE, {
      events: [{ ...COMMENT_ON_QUESTION, anchor: { element: "pane-sec" } }],
    });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    await page.evaluate(() => {
      const pane = document.getElementById("pane-body")!;
      const inner = document.getElementById("inner")!;
      const box = (n: Element) => n.getBoundingClientRect();
      pane.scrollTop += box(inner).top - box(pane).top - 10;
      const sec = document.getElementById("pane-sec")!;
      inner.scrollTop += box(sec).top - box(inner).top - 20;
    });
    await rendered(page);
    const marker = markerFor(page, "pane-sec");
    await marker.click();
    const card = page.locator(".lf-margin-preview");
    await expect(card).toHaveAttribute("data-lf-thread-placement", "below");

    await test.step("marks on the target ride both inner and outer pane scrolls without writes", async () => {
      const target = page.locator("#pane-sec");
      for (const [pattern, stand] of [
        [/\bhere\b/, async () => {}],
        [/\bhover\b/, () => marker.focus()],
      ] as const) {
        await stand();
        await expect(target).toHaveAttribute("data-lf-mark", pattern);
        for (const scroller of ["inner", "pane-body"] as const) {
          const writes = await scrollWrites(page, [5, 5, -5, 5], scroller);
          expect(
            writes.filter((w) => w.target.some((s) => s.includes("#pane-sec"))),
            `${pattern} in ${scroller}`,
          ).toEqual([]);
          await expect(target).toHaveAttribute("data-lf-mark", pattern);
        }
      }
    });

    await test.step("outer pane's edge holds the clipped card in region plane without writes", async () => {
      const at = await readPaneCard(page);
      await page.evaluate(
        (by) => document.getElementById("inner")!.scrollBy(0, by),
        at.bottom - at.foot + 60,
      );
      await rendered(page);
      await expect(card).toHaveAttribute("data-lf-plane", "region");
      const before = await readPaneCard(page);
      expect(cardWrites(await scrollWrites(page, [5, 5, -5, 5], "pane-body"))).toEqual(
        [],
      );
      expectNear((await readPaneCard(page)).card, before.card, 0.5);
    });
  });

  test("a comment in a table cell leaves the rest of its row in view", async ({
    browser,
    serve,
  }) => {
    const says =
      "It asks first and removes nothing without a yes, for guests as for dishes.";
    const paragraphs = `<p>${says}</p><p>${says}</p>`;
    const names = ["remove", "export", "refuse"] as const;

    for (const cell of ["words", "paragraphs", "spans"] as const) {
      await test.step(cell, async () => {
        const last: Record<string, string> =
          cell === "spans"
            ? { remove: `<td rowspan="3">${paragraphs}</td>` }
            : Object.fromEntries(
                names.map((name) => [
                  name,
                  `<td>${cell === "words" ? says : paragraphs}</td>`,
                ]),
              );
        const rows = names
          .map(
            (name) =>
              `<tr id="row-${name}"><th scope="row" style="min-width: 16rem">` +
              `${name[0]!.toUpperCase()}${name.slice(1)}</th><td>done</td>${last[name] ?? ""}</tr>`,
          )
          .join("");
        const served = await serve(
          leafPage(
            "Table",
            `<h1>Three jobs</h1><table id="jobs" data-width="wide">${rows}</table>`,
          ),
        );
        const page = await openNewPage(browser, served.url);
        await resized(page, 1280, 800);
        const row = page.locator(cell === "spans" ? "#row-remove" : "#row-refuse");
        const held = row.locator("td").last();
        const wordsLoc =
          cell === "words"
            ? held
            : cell === "paragraphs"
              ? held.locator("p").first()
              : held.locator("p").last();
        const words = (await wordsLoc.boundingBox())!;
        const boxes = [(await row.boundingBox())!, (await held.boundingBox())!];
        const top = Math.min(...boxes.map((b) => b.y));
        const foot = Math.max(...boxes.map((b) => b.y + b.height));
        await select(
          page,
          [words.x + 200, words.y + 10],
          [words.x + 320, words.y + 10],
        );

        const clearOfRow = async (surface: Locator) => {
          await expect(surface).toBeVisible();
          await rendered(page);
          const box = (await surface.boundingBox())!;
          expect(
            box.y >= foot || box.y + box.height <= top,
            JSON.stringify({ box, top, foot }),
          ).toBe(true);
        };

        await clearOfRow(page.locator(".lf-anchored-comment-box"));
        await page.keyboard.press("c");
        await page.keyboard.type("Does it ask twice?");
        await page.keyboard.press("Enter");
        await clearOfRow(page.locator(".lf-margin-preview"));
      });
    }
  });

  test("a thread card on a bounded block or its first row stays uncut", async ({
    page,
    serve,
  }) => {
    const rows = Array.from(
      { length: 25 },
      (_, n) =>
        `<p id="row-${n}" style="margin-top:0">Export row ${n}: archive copied.</p>`,
    ).join("");
    const longDoc = Array.from(
      { length: 18 },
      (_, n) => `Paragraph ${n}: detailed markdown preview text to overflow the bound.`,
    ).join("\n\n");
    const longReply =
      "Detailed reply so the card is tall enough to span above the block. ".repeat(18);
    const pair = (id: string, element: string, text: string) => [
      {
        kind: "comment",
        author: "user" as const,
        revision: 1,
        id,
        text,
        anchor: { element },
      },
      {
        kind: "reply",
        author: "agent" as const,
        agent: "Test",
        revision: 1,
        parent: id,
        text: longReply,
      },
    ];
    const served = await serve(
      leafPage(
        "Bounded block card clipping",
        "<p>Lead paragraph one.</p>".repeat(4) +
          `<div id="log" data-bound="start" style="--lf-bound: 10rem; padding: 0">${rows}</div>` +
          `<lf-text-document id="doc" label="notes.md" preview="markdown"><pre>### Heading\n\n${longDoc}</pre></lf-text-document>`,
      ),
      {
        events: [
          ...pair("c-log", "log", "Comment on log itself"),
          ...pair("c-row0", "row-0", "Comment on first row"),
          ...pair("c-doc", "doc--preview", "Comment on preview tab itself"),
        ],
      },
    );
    await openPage(page, served.url);
    const card = page.locator(".lf-margin-preview");
    const close = card.locator(".lf-margin-preview-close");

    for (const targetId of ["log", "doc--preview"] as const) {
      expect(
        await page.evaluate(
          (id) =>
            Boolean(
              document
                .querySelector(`[data-lf-margin-for="${id}"]`)
                ?.closest(".lf-margin-lane"),
            ),
          targetId,
        ),
        targetId,
      ).toBe(false);
    }

    const scrollTargetTo520 = async (id: string) => {
      await page.evaluate((targetId) => {
        window.scrollBy(
          0,
          document.getElementById(targetId)!.getBoundingClientRect().top - 520,
        );
      }, id);
      await marginsLaidOut(page);
    };

    const openUncut = async (targetId: string, label = targetId) => {
      await markerFor(page, targetId).click();
      await expect(card).toBeVisible();
      await rendered(page);
      expect(await readCutTop(card), label).toBeLessThanOrEqual(0);
    };

    for (const width of [800, 1440]) {
      await resized(page, width, 900);
      for (const targetId of ["log", "row-0", "doc--preview"] as const) {
        await scrollTargetTo520(targetId);
        await openUncut(targetId, `${width} ${targetId}`);
        await close.click();
        await expect(card).toBeHidden();
      }
    }

    await scrollTargetTo520("log");
    await openUncut("log");
    await page.evaluate(() => {
      document.getElementById("log")!.scrollTop = 120;
    });
    await scrollSettled(page, "#log");
    await rendered(page);
    expect(await readCutTop(card)).toBeLessThanOrEqual(0);
    await close.click();
    await expect(card).toBeHidden();

    await page.evaluate(() => {
      document.getElementById("log")!.scrollTop = 0;
    });
    await scrollSettled(page, "#log");
    await rendered(page);
    await openUncut("row-0");
    await page.evaluate(() => {
      document.getElementById("log")!.scrollTop = 60;
    });
    await scrollSettled(page, "#log");
    await rendered(page);
    await expect.poll(() => readCutTop(card)).toBeGreaterThan(5);
    expectNear(
      await readCutEdge(card),
      (await page.locator("#log").boundingBox())!.y,
      0.5,
    );
  });

  test("a card on a playground top bar control uses the window height", async ({
    page,
    serve,
  }) => {
    const extraLenses = Array.from(
      { length: 12 },
      (_, n) =>
        `<fieldset id="extra-${n}"><legend>Axis ${n}</legend>` +
        `<label><input type="radio" name="axis-${n}" value="a" checked> Alpha</label>` +
        `<label><input type="radio" name="axis-${n}" value="b"> Beta</label></fieldset>`,
    ).join("");
    const served = await serve(
      leafPage(
        "Toolbar card height",
        '<div style="height: 280px"></div>' +
          '<lf-group id="bar-q" label="Pick a bar layout">' +
          '<lf-playground id="bar-pg" data-width="available" controls="top"><form>' +
          '<fieldset id="bar-scenario"><legend>Scenario</legend>' +
          '<label><input type="radio" name="scen" value="ab" checked> In-place A/B</label>' +
          '<label><input type="radio" name="scen" value="multi"> Small multiples</label></fieldset>' +
          extraLenses +
          "<fieldset><legend>Look</legend>" +
          '<label><input type="radio" name="look" value="caps" checked> Capsules</label>' +
          '<label><input type="radio" name="look" value="tracks"> Tracks</label></fieldset>' +
          "<button>Use these settings</button></form>" +
          '<div style="height: 600px"><p>Stage preview.</p></div>' +
          '<output name="summary">Use <output for="look"></output>.</output>' +
          "</lf-playground></lf-group>",
        { head: "<style>#bar-pg > form { max-block-size: 160px; }</style>" },
      ),
      {
        events: [
          {
            kind: "comment",
            author: "user",
            revision: 1,
            id: "c-toolbar",
            text: "Why does this toolbar control open such a short thread card?",
            anchor: { element: "bar-scenario" },
          },
          {
            kind: "reply",
            author: "agent",
            agent: "Claude",
            parent: "c-toolbar",
            revision: 1,
            text: Array.from(
              { length: 8 },
              () =>
                "A widget scrolling box inside the page's flow takes the window's " +
                "height rather than capping the card at the toolbar's box.",
            ).join(" "),
          },
        ],
      },
    );
    await openPage(page, served.url);
    await resized(page, 964, 900);
    await markerFor(page, "bar-scenario").click();
    const card = page.locator(".lf-margin-preview");
    await expect(card).toBeVisible();
    await rendered(page);

    const barBox = (await page.locator("#bar-pg > form").boundingBox())!;
    expect((await card.boundingBox())!.height).toBeGreaterThan(barBox.height + 80);
    expect(
      await card
        .locator(".lf-thread-transcript")
        .evaluate((el) => el.scrollHeight > el.clientHeight + 1),
    ).toBe(false);
    expect(await readCutTop(card)).toBeLessThanOrEqual(0);

    await page.evaluate(() => {
      document.querySelector("#bar-pg > form")!.scrollTop = 120;
    });
    await scrollSettled(page, "#bar-pg > form");
    await rendered(page);
    await expect.poll(() => readCutTop(card)).toBeGreaterThan(5);
    expectNear(await readCutEdge(card), barBox.y, 1);
  });

  test("a card in a workspace side tab stays clear of the tab strip", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Side-tab workspace",
        '<header><h1>Alerts</h1></header><lf-tabs id="queue" list="side">' +
          '<lf-tab id="item-a" label="Canary check"><div style="height: 220px"></div>' +
          '<div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px">' +
          '<p id="col-a">Three consecutive probes.</p>' +
          '<p id="col-b">Mute for five minutes after each deploy.</p>' +
          '<p id="col-c">Keep paging on one failed probe.</p></div></lf-tab>' +
          '<lf-tab id="item-b" label="Checkout latency"><p>Second item.</p></lf-tab></lf-tabs>',
        { layout: "workspace" },
      ),
      {
        events: [
          {
            kind: "comment",
            author: "agent",
            agent: "Agent",
            revision: 1,
            text: Array.from(
              { length: 6 },
              () =>
                "Should the old cluster stay warm for a whole week, or would three " +
                "days do? A week covers the slowest batch jobs, which run on Sundays.",
            ).join(" "),
            anchor: { element: "col-b" },
          },
        ],
      },
    );
    await openPage(page, served.url);
    await resized(page, 1000, 700);
    await markerFor(page, "col-b").click();
    const card = page.locator(".lf-margin-preview");
    await expect(card).toBeVisible();
    await rendered(page);

    const stripBox = (await page.locator("#queue .lf-tabstrip").boundingBox())!;
    const tabBox = (await page.locator("#item-a").boundingBox())!;
    const cardBox = (await card.boundingBox())!;
    expect(cardBox.x).toBeGreaterThanOrEqual(stripBox.x + stripBox.width);
    expect(cardBox.x).toBeGreaterThanOrEqual(tabBox.x - 1);
  });

  test("a comment or card in a pane's header or footer stays in its pane", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Pane chrome placement",
        '<header><h1>Patch review</h1></header><div id="ws-grid">' +
          '<lf-pane id="code-pane" label="Code"><div id="code-body"><pre>return object_id</pre></div></lf-pane>' +
          '<lf-pane id="review-pane" label="Review">' +
          '<header><lf-group id="rev-head" label="Summary"><h2 id="rev-head-title">Checks</h2><p>22s budget.</p></lf-group></header>' +
          `<div id="rev-body">${PANE_FILLER}${PANE_FILLER}</div>` +
          '<footer><lf-group id="rev-foot" label="Decision"><h3 id="rev-foot-title">Review decision</h3><p>Recommend ship.</p></lf-group></footer>' +
          "</lf-pane></div>",
        {
          head: "<style>#ws-grid { display: grid; grid-template-columns: minmax(0, 1fr) 21.25rem; }</style>",
          layout: "workspace",
        },
      ),
      {
        events: [
          {
            kind: "comment",
            author: "user",
            revision: 1,
            id: "c-foot",
            text: "Should we require tenant_id?",
            anchor: { element: "rev-foot" },
          },
        ],
      },
    );
    await openPage(page, served.url);
    await resized(page, 1280, 800);

    const pane = (await page.locator("#review-pane").boundingBox())!;
    const footer = (await page.locator("#review-pane > footer").boundingBox())!;
    const bar = page.locator(".lf-anchored-comment-box");
    const card = page.locator(".lf-margin-preview");

    const expectInPane = (box: { x: number; width: number }) => {
      expect(box.x, JSON.stringify({ box, pane })).toBeGreaterThanOrEqual(pane.x);
      expect(box.x + box.width, JSON.stringify({ box, pane })).toBeLessThanOrEqual(
        pane.x + pane.width,
      );
    };

    await page.locator("#rev-foot-title").click({ modifiers: ["Alt"] });
    await expect(bar).toHaveAttribute("data-lf-placement", "top-start");
    const footBar = (await bar.boundingBox())!;
    expectInPane(footBar);
    expect(footBar.y + footBar.height).toBeLessThanOrEqual(footer.y + 1);
    await page.evaluate(() => {
      document.getElementById("rev-body")!.scrollTop = 300;
    });
    await scrollSettled(page, "#rev-body");
    await rendered(page);
    expectBoxNear((await bar.boundingBox())!, footBar, 0.5);
    await page.keyboard.press("Escape");
    await rendered(page);

    await page.locator("#rev-head-title").click({ modifiers: ["Alt"] });
    await expect(bar).toHaveAttribute("data-lf-placement", "bottom-start");
    expectInPane((await bar.boundingBox())!);
    await page.keyboard.press("Escape");
    await rendered(page);

    await page.locator("#rev-foot > .lf-group-controls > .lf-group-comment").click();
    await expect(card).toHaveAttribute("data-lf-thread-placement", "above");
    const footCard = (await card.boundingBox())!;
    expectInPane(footCard);
    expect(footCard.y + footCard.height).toBeLessThanOrEqual(footer.y + 1);
    const maxCut = await card.evaluate((el) =>
      Math.max(
        ...["top", "right", "bottom", "left"].map((e) =>
          Number.parseFloat(
            (el as HTMLElement).style.getPropertyValue(`--lf-cut-${e}`) || "0",
          ),
        ),
      ),
    );
    expect(maxCut).toBeLessThanOrEqual(0);
  });
});

// Surveyed by `shift_watch.js` (`watchShifts: true`, matching `@pytest.mark.watch_shifts`).
test("a quoted thread card stays put when its draft opens for editing", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Draft beside card",
      `<h1 id="title">Draft beside card</h1>
<lf-draft id="prose"><pre>Opening paragraph that sets the scene for the essay below.

The regression came from cache drag across six months of shared incremental builds.</pre></lf-draft>`,
    ),
    {
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          id: "c-drag",
          text: "Name the slowdown plainly.",
          anchor: { element: "prose", quote: "cache drag" },
        },
      ],
    },
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const card = page.locator(".lf-margin-preview");
  await markerFor(page, "prose").click();
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("data-lf-thread-placement", "right");
  await rendered(page);

  const draftBox = (await page.locator("#prose").boundingBox())!;
  const before = (await card.boundingBox())!;
  expect(before.x).toBeGreaterThan(draftBox.x + draftBox.width);

  await pressDraftControl(page, "edit", "prose");
  await expect(page.locator("#prose leaf-text")).toBeVisible();
  await rendered(page);
  const whileOpen = (await card.boundingBox())!;
  for (const k of ["x", "y", "width"] as const) expectNear(whileOpen[k], before[k], 1);

  await page.keyboard.press("Escape");
  await expect(page.locator("#prose .lf-draft-body")).toBeVisible();
  await rendered(page);
  const afterClose = (await card.boundingBox())!;
  for (const k of ["x", "y", "width"] as const) expectNear(afterClose[k], before[k], 1);
});

const LONG_STEP =
  "Comparing the lighter weight against every banner the gallery shows, at each width " +
  "the panel takes, before and after the change.";

/** Open the card of a thread on `element` with the agent at work on it, in a window too
 *  narrow to seat the card beside its words. */
async function openWorkingCard(
  page: Page,
  serve: ServeFixture,
  element: string,
  scrollToEnd = false,
) {
  const served = await serve(PANEL_PAGE);
  const root = served.appendEvent(commentOn(element, "Make the banner quieter")).id;
  const says = async (text: string, ephemeral = true) => {
    await served.postReply({ parent: root, responds: root }, text, { ephemeral });
    if (page.url() !== "about:blank") await told(page);
  };
  await says("Reading the banner's styles.");
  await openPage(page, served.url);
  await resized(page, 1000, 900);
  if (scrollToEnd)
    await page.evaluate(() => scrollTo(0, document.scrollingElement!.scrollHeight));
  const marker = markerFor(page, element);
  await marker.click();
  const card = page.locator(".lf-margin-preview");
  const working = card.locator(".lf-thread-working-words");
  const box = card.locator(".lf-thread-reply leaf-text");
  await expect(working).toHaveText("Reading the banner's styles");
  await expect(box).toBeFocused();
  await cardAtRest(page);
  return { card, working, box, marker, says };
}

test("a card below its words takes news without moving its controls", async ({
  page,
  serve,
}) => {
  const { card, working, box, says } = await openWorkingCard(page, serve, "h-how");
  const boxesOf = (...parts: readonly Locator[]) =>
    Promise.all(parts.map(async (part) => (await part.boundingBox())!));
  const controls = ["Resolve thread", "Close thread card"].map((name) =>
    card.getByRole("button", { name, exact: true }),
  );
  const send = card.locator(".lf-compose-submit");
  const news = card.locator(".lf-margin-thread-controls .lf-thread-news");

  await page.keyboard.press("Escape");
  await rendered(page);
  const [opened, ...stood] = await boxesOf(card, ...controls);
  await says(LONG_STEP);
  await expect(working).toContainText("before and after the change");
  await cardAtRest(page);
  const [grown, ...held] = await boxesOf(card, ...controls);
  expectBoxNear(grown!, { ...opened!, height: grown!.height }, 0.5);
  expect(grown!.height).toBeGreaterThan(opened!.height);
  held.forEach((at, i) => expectBoxNear(at, stood[i]!, 0.5));

  await box.click();
  await page.keyboard.type("Also check the dark scheme");
  await rendered(page);
  const writing = await boxesOf(card, box, send, ...controls);
  await says("Measuring the contrast in both schemes, against every ground there is.");
  await expect(card.locator(".lf-thread-news")).toHaveCount(0);
  await expect(working).toContainText("before and after the change");
  await says(`One weight lighter. ${"The banner reads as chrome. ".repeat(6)}`, false);
  await expect(news).toContainText("1 new");
  expect(await news.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
  await rendered(page);
  (await boxesOf(card, box, send, ...controls)).forEach((at, i) =>
    expectBoxNear(at, writing[i]!, 0.5),
  );

  await news.click();
  await expect(card).toContainText("One weight lighter.");
  await expect(box).toHaveJSProperty("value", "Also check the dark scheme");
  await cardAtRest(page);
  const [moved, ...after] = await boxesOf(box, ...controls);
  expect(moved!.y).toBeGreaterThan(writing[1]!.y + 20);
  after.forEach((at, i) => expectBoxNear(at, writing[i + 3]!, 0.5));
});

test("a card above its words rises for news unless the user is on a message", async ({
  page,
  serve,
}) => {
  const { card, working, box, marker, says } = await openWorkingCard(
    page,
    serve,
    "m19",
    true,
  );
  await expect(card).toHaveAttribute("data-lf-thread-placement", "above");
  // Chrome reports no layout shift as unexpected within 500ms of an input, so the news
  // comes after that for the survey to see the rise.
  const pastInputGrace = async () => {
    await rendered(page);
    const since = await page.evaluate(() => performance.now());
    await page.waitForFunction((from) => performance.now() - from > 600, since);
  };
  const rises = async (step: string) => {
    await pastInputGrace();
    const [opened, writing] = [await card.boundingBox(), await box.boundingBox()];
    await says(step);
    await expect(working).toContainText(step.slice(0, 30));
    await cardAtRest(page);
    expect((await card.boundingBox())!.y).toBeLessThan(opened!.y - 10);
    expectBoxNear((await box.boundingBox())!, writing!, 0.5);
  };
  await rises(LONG_STEP);
  await page.keyboard.press("Escape");
  await expect(card.locator(".lf-page-thread")).toBeFocused();
  await rises(`Checking in both schemes. ${LONG_STEP} Then in each locale and font.`);

  // On a message, the next step waits with no notice, as progress is no unread news.
  const words = (await card.locator(".lf-msg-text").first().boundingBox())!;
  await page.mouse.click(words.x + 20, words.y + words.height - 8);
  await pastInputGrace();
  const reading = (await card.boundingBox())!;
  await says("Measuring the banner's contrast.");
  await rendered(page);
  await expect(working).toContainText("both schemes");
  await expect(card.locator(".lf-thread-news")).toHaveCount(0);
  expectBoxNear((await card.boundingBox())!, reading, 0.5);
  await card.getByRole("button", { name: "Close thread card" }).click();
  await expect(card).toBeHidden();
  await marker.click();
  await expect(working).toContainText("contrast");
});
