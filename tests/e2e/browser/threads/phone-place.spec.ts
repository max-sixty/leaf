/** Where a thread in the panel stands on a phone: at the end of the window its words
 *  aren't in, with the keyboard up and without it. */
import type { Browser, Locator, Page } from "playwright/test";
import {
  appendAgentReply,
  appendComment,
  appendUserReply,
  openSent,
  pasteImage,
  selectionField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import {
  leafPage,
  LONG_PAGE,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import {
  openPage,
  PANEL,
  panelControl,
  panelSettled,
  rendered,
  scrollSettled,
  sending,
  told,
} from "../../harness/waits.ts";
import { exampleMediaBytes } from "../../harness/session.ts";
import { drainBrowserErrors } from "../../harness/watches.ts";
import { OVERLAID_KEYBOARD } from "../on-screen-keyboard.ts";
import { swipe } from "../controls/touch.ts";
import { byEvent, panelThread } from "./support.ts";

const HEIGHT = 844;
const KEYBOARD = 340;
const REPLY = `${PANEL} .lf-thread-reply leaf-text`;
const CLOSE = ".lf-fp-head .lf-fp-close";

async function openPhone(browser: Browser, url: string): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: 390, height: HEIGHT },
    hasTouch: true,
    isMobile: true,
  });
  await page.addInitScript(OVERLAID_KEYBOARD);
  return openPage(page, url);
}

/** Serve a long page with a thread on the first words of each paragraph named, its
 *  answer longer than a phone shows. */
async function serveThreads(
  serve: ServeFixture,
  ids: readonly string[],
): Promise<{ served: ServedPage; roots: Readonly<Record<string, string>> }> {
  const served = await serve(LONG_PAGE);
  const roots: Record<string, string> = {};
  for (const id of ids) {
    roots[id] = await appendComment(served, `About ${id}`, {
      anchor: { element: id, quote: `Paragraph ${id.slice(1)}.` },
    });
    await appendAgentReply(served, roots[id]!, "The reports read it. ".repeat(80));
  }
  return { served, roots };
}

const cover = async (page: Page, height: number, pan = 0) => {
  await page.evaluate(
    ([by, panned]) =>
      (window as Window & { __cover?: (by: number, pan: number) => void }).__cover!(
        by,
        panned,
      ),
    [height, pan] as const,
  );
  await rendered(page);
};

type Edges = { readonly top: number; readonly bottom: number };

/** Where the panel, its head line's Close, its field and `about`, or its first words,
 *  stand, and how far the page has scrolled. */
const standing = (about: Locator) =>
  about.evaluate((subject) => {
    const edges = (node: Element | Range | null) => {
      const { top, bottom } = node!.getBoundingClientRect();
      return { top, bottom };
    };
    const text = subject.firstChild;
    const words = document.createRange();
    if (text instanceof Text) {
      words.setStart(text, 0);
      words.setEnd(text, text.data.indexOf(".") + 1);
    }
    return {
      card: edges(document.querySelector(".lf-fp-card")),
      close: edges(document.querySelector(".lf-fp-head .lf-fp-close")),
      field: edges(document.querySelector(".lf-fp-field leaf-text")),
      words: edges(text ? words : subject),
      scrolled: Math.round(scrollY),
    };
  });
type Standing = Awaited<ReturnType<typeof standing>>;

/** The thread stands at `end` of what shows of the window, its head line and field in
 *  view, and covers none of its words. */
function expectStands(
  at: Standing,
  end: "top" | "foot",
  shown: Edges = { top: 0, bottom: HEIGHT },
) {
  const said = JSON.stringify(at);
  expect(
    end === "top" ? at.card.top - shown.top : shown.bottom - at.card.bottom,
    said,
  ).toBe(14);
  expect(at.close.top, said).toBeGreaterThanOrEqual(shown.top);
  expect(at.field.bottom, said).toBeLessThanOrEqual(shown.bottom);
  if (end === "top") expect(at.words.top, said).toBeGreaterThanOrEqual(at.card.bottom);
  else expect(at.words.bottom, said).toBeLessThanOrEqual(at.card.top);
}

const expectInView = ({ words }: Standing) => {
  expect(words.top).toBeGreaterThanOrEqual(0);
  expect(words.bottom).toBeLessThanOrEqual(HEIGHT + 1);
};

const threadOpens = async (page: Page, root: string) => {
  await expect(panelThread(page, root)).toBeVisible();
  await panelSettled(page, true, "thread");
  await scrollSettled(page);
};

// Each thread's paragraph, where its words stand in the window, and the end its thread
// takes there and in the half of the window a keyboard leaves.
const SPOTS = [
  ["p5", 170, "foot", "foot"],
  ["p10", 340, "foot", "top"],
  ["p20", 480, "top", "top"],
  ["p25", 620, "top", "top"],
] as const;

/** Raise the keyboard by `height`: over the page, or as in Fleet, whose frame ends above
 *  it. */
const KEYBOARDS = {
  "covers the page": cover,
  "shortens the window": async (page: Page, height: number) => {
    await page.setViewportSize({ width: 390, height: HEIGHT - height });
    await rendered(page);
  },
} as const;
const KEYBOARD_WAYS = ["covers the page", "shortens the window"] as const;

for (const keyboard of KEYBOARD_WAYS)
  test(
    `a phone's thread opens at the end its words aren't in, and answers from there as the keyboard ${keyboard}`,
    { tag: "@webkit" },
    async ({ browser, serve }) => {
      const { served, roots } = await serveThreads(
        serve,
        SPOTS.map(([id]) => id),
      );
      const page = await openPhone(browser, served.url);
      const raise = (height: number) => KEYBOARDS[keyboard](page, height);
      for (const [id, y, opens, types] of SPOTS)
        await test.step(`${id} at ${y}`, async () => {
          const about = page.locator(`#${id}`);
          await about.evaluate(
            (node, aim) => scrollBy(0, node.getBoundingClientRect().top - aim),
            y,
          );
          await rendered(page);
          const scrolled = await page.evaluate(() => Math.round(scrollY));
          const { x, y: top } = (await about.boundingBox())!;
          await page.touchscreen.tap(x + 30, top + 12);
          await threadOpens(page, roots[id]!);
          expectStands(await standing(about), opens);

          await page.locator(REPLY).tap();
          await raise(KEYBOARD);
          const left = { top: 0, bottom: HEIGHT - KEYBOARD };
          for (const reply of ["Yes. ", "A reply long enough to wrap. ".repeat(14)]) {
            await page.keyboard.insertText(reply);
            await rendered(page);
            const typing = await standing(about);
            expectStands(typing, types, left);
            // The thread has all the room there is once the keyboard hides its words.
            if (keyboard === "covers the page" && typing.words.top >= left.bottom)
              expect(typing.card.bottom).toBe(left.bottom - 14);
          }
          // Safari can pan the window up behind the keyboard.
          if (keyboard === "covers the page") {
            await cover(page, KEYBOARD, 100);
            expectStands(await standing(about), types, {
              top: 100,
              bottom: left.bottom + 100,
            });
          }
          // Android's Back puts the keyboard away with the caret still in the reply.
          await raise(0);
          const after = await standing(about);
          expectStands(after, opens);
          expect(after.scrolled).toBe(scrolled);
          await page.locator(CLOSE).tap();
          await panelSettled(page, false);
        });
      // The panel goes with the window a keyboard pans, and moves nothing itself.
      drainBrowserErrors(page, { code: "moved-without-input" });
    },
  );

test(
  "a phone's thread opened from afar brings its words in clear of it",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const { served, roots } = await serveThreads(serve, ["p4", "p30", "p59"]);
    // The page's last words come no higher, so their thread stands over the top.
    const linkTo = (root: string) =>
      `${served.baseUrl}${served.baseUrl.includes("?") ? "&" : "?"}thread=${root}`;
    const page = await openPhone(browser, linkTo(roots["p59"]!));
    for (const [id, end] of [
      ["p59", "top"],
      ["p30", "foot"],
    ] as const)
      await test.step(`${id} from a link`, async () => {
        await openPage(page, linkTo(roots[id]!));
        await threadOpens(page, roots[id]!);
        const at = await standing(page.locator(`#${id}`));
        expectStands(at, end);
        expectInView(at);
      });

    for (const [id, end] of [
      ["p59", "top"],
      ["p4", "foot"],
      ["p59", "top"],
    ] as const)
      await test.step(`${id} from the list`, async () => {
        await page.getByRole("button", { name: "Back to Threads" }).tap();
        await panelSettled(page, true, "threads");
        await page.locator(`.lf-fp-thread[data-lf-key="${roots[id]!}"]`).tap();
        await threadOpens(page, roots[id]!);
        const at = await standing(page.locator(`#${id}`));
        expectStands(at, end);
        expectInView(at);
      });

    // Words in view already move the page nowhere.
    await page.locator(CLOSE).tap();
    await panelSettled(page, false);
    const p4 = page.locator("#p4");
    await p4.evaluate((node) =>
      scrollBy(0, node.getBoundingClientRect().top - innerHeight + 200),
    );
    await rendered(page);
    const scrolled = await page.evaluate(() => Math.round(scrollY));
    await page.locator(".lf-fp-icon").tap();
    await panelSettled(page, true, "threads");
    await page.locator(`.lf-fp-thread[data-lf-key="${roots["p4"]!}"]`).tap();
    await threadOpens(page, roots["p4"]!);
    const at = await standing(p4);
    expectStands(at, "top");
    expect(at.scrolled).toBe(scrolled);

    // A walk glides to the next words, and its thread stands clear of where they land.
    for (const [id, end] of [
      ["p30", "foot"],
      ["p59", "top"],
    ] as const)
      await test.step(`${id} by a walk`, async () => {
        await page.keyboard.press("t");
        await threadOpens(page, roots[id]!);
        const landed = await standing(page.locator(`#${id}`));
        expectStands(landed, end);
        expectInView(landed);
      });
  },
);

test(
  "a phone's thread opened from afar shows whole, and its words stay in sight through a reply",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_PAGE);
    const page = await openPhone(browser, served.url);
    for (const [id, answer] of [
      ["p30", "It is."],
      ["p45", "The reports read it. ".repeat(24)],
    ] as const) {
      const root = await appendComment(served, `About ${id}`, {
        anchor: { element: id, quote: `Paragraph ${id.slice(1)}.` },
      });
      await appendAgentReply(served, root, answer);
      await told(page);
      await page.locator(".lf-fp-icon").tap();
      await panelSettled(page, true, "threads");
      await page.locator(`.lf-fp-thread[data-lf-key="${root}"]`).tap();
      await threadOpens(page, root);
      const about = page.locator(`#${id}`);
      const landed = await standing(about);
      expectStands(landed, "foot");
      expectInView(landed);
      const view = page.locator(".lf-fp-view");
      expect(
        await view.evaluate((node) => node.scrollHeight - node.clientHeight),
      ).toBeLessThanOrEqual(1);

      await page.locator(REPLY).tap();
      await cover(page, KEYBOARD);
      const typing = await standing(about);
      expectStands(typing, "foot", { top: 0, bottom: HEIGHT - KEYBOARD });
      expectInView(typing);
      await cover(page, 0);
      await page.locator(CLOSE).tap();
      await panelSettled(page, false);
    }
  },
);

test(
  "a walk to words inside a box that scrolls leaves a phone's thread clear of them",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const entries = Array.from(
      { length: 40 },
      (_, at) => `<p id="e${at}">Entry ${at}. The vent opened.</p>`,
    );
    const served = await serve(
      leafPage(
        "The log",
        `<h1>The log</h1>${"<p>Before the log.</p>".repeat(4)}<div id="log" data-scrollable="start" style="--lf-scroll-height: 18rem">${entries.join("")}</div>${"<p>After the log.</p>".repeat(30)}`,
      ),
    );
    const root = await appendComment(served, "About the entry", {
      anchor: { element: "e30", quote: "Entry 30." },
    });
    await appendAgentReply(served, root, "The reports read it. ".repeat(40));
    const page = await openPhone(browser, served.url);
    await page.keyboard.press("t");
    await threadOpens(page, root);
    const at = await standing(page.locator("#e30"));
    expectStands(at, at.words.top < HEIGHT / 2 ? "foot" : "top");
    expectInView(at);
  },
);

const lines = (count: number, line: string) => `${line}\n`.repeat(count);
const CUT_PAGE = leafPage(
  "Readings",
  `<h1>Readings</h1>${"<p>Before the readings.</p>".repeat(20)}
<p id="lead">The door reads lowest.</p>${"<p>Between them.</p>".repeat(9)}
<pre id="short"><code>${lines(12, "read(hour, sensor='door')")}</code></pre>
${"<p>Between them.</p>".repeat(20)}
<p id="next">The bed reads highest.</p>${"<p>Between them.</p>".repeat(9)}
<pre id="tall"><code>${lines(30, "read(hour, sensor='bed')")}</code></pre>
${"<p>After the readings.</p>".repeat(20)}`,
);

test(
  "a phone's thread covers none of the start of something long, wherever it stood",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(CUT_PAGE);
    const roots: Record<string, string> = {};
    for (const id of ["lead", "short", "next", "tall"]) {
      roots[id] = await appendComment(served, `About ${id}`, {
        anchor: { element: id },
      });
      await appendAgentReply(served, roots[id]!, "The reports read it. ".repeat(80));
    }
    const page = await openPhone(browser, served.url);
    const stand = async (id: string, top: number) => {
      await page
        .locator(`#${id}`)
        .evaluate((node, y) => scrollBy(0, node.getBoundingClientRect().top - y), top);
      await rendered(page);
    };
    const fromList = async (id: string) => {
      await page.locator(".lf-fp-icon").tap();
      await panelSettled(page, true, "threads");
      await page.locator(`.lf-fp-thread[data-lf-key="${roots[id]!}"]`).tap();
    };
    /** The thread open on `id` covers none of its start, and shows some of the answer. */
    const clears = async (id: string) => {
      await threadOpens(page, roots[id]!);
      const card = (await page.locator(".lf-fp-card").boundingBox())!;
      const { y: start } = (await page.locator(`#${id}`).boundingBox())!;
      const said = JSON.stringify({ card, start });
      expect(start, said).toBeGreaterThanOrEqual(0);
      expect(start, said).toBeLessThan(HEIGHT);
      expect
        .soft(start + 24 <= card.y || start >= card.y + card.height, said)
        .toBe(true);
      expect.soft(card.height, said).toBeGreaterThan(300);
      await page.locator(CLOSE).tap();
      await panelSettled(page, false);
    };
    // Midway down, the short one leaves neither end room for more than a line or two of
    // the answer. The window's foot cuts the others.
    for (const [id, top] of [
      ["short", 280],
      ["short", HEIGHT - 150],
      ["tall", HEIGHT - 150],
    ] as const)
      await test.step(`${id} at ${top}, from the list`, async () => {
        await stand(id, top);
        await fromList(id);
        await clears(id);
      });
    for (const [before, id] of [
      ["lead", "short"],
      ["next", "tall"],
    ] as const)
      await test.step(`${id} by Resolve on the thread before it`, async () => {
        await fromList(before);
        await threadOpens(page, roots[before]!);
        await stand(id, HEIGHT - 150);
        await page.locator(PANEL).getByRole("button", { name: "Resolve" }).tap();
        await clears(id);
      });
  },
);

test(
  "a tap on the walk's pips in a phone's reply box writes there",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const { served, roots } = await serveThreads(serve, ["p5", "p10", "p20"]);
    const page = await openPhone(browser, served.url);
    await page.locator(".lf-fp-icon").tap();
    await panelSettled(page, true, "threads");
    await page.locator(`.lf-fp-thread[data-lf-key="${roots["p5"]!}"]`).tap();
    await threadOpens(page, roots["p5"]!);
    const { x, y, width, height } = (await page
      .locator(`${PANEL} .lf-stop`)
      .last()
      .boundingBox())!;
    await page.touchscreen.tap(x + width / 2, y + height / 2);
    await expect(page.locator(REPLY)).toBeFocused();
    await expect(panelThread(page, roots["p5"]!)).toBeVisible();
  },
);

test(
  "a comment written over a phone's keyboard opens its thread for the whole window",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_PAGE);
    const page = await openPhone(browser, served.url);
    const about = page.locator("#p10");
    // In the lower half of what the keyboard leaves, and the upper half of the window.
    await about.evaluate((node) => {
      scrollBy(0, node.getBoundingClientRect().top - 330);
      const text = node.firstChild!;
      getSelection()!.setBaseAndExtent(text, 0, text, "Paragraph 10.".length);
    });
    await selectionField(page).tap();
    const box = page.locator(".lf-anchored-comment-box");
    await expect(box.locator("leaf-text")).toBeFocused();
    // Safari has the window moved up behind the keyboard until the keyboard has gone.
    await cover(page, KEYBOARD, KEYBOARD);
    await page.keyboard.insertText("Is this one right?");
    await sending(page, "the comment", () =>
      box.getByRole("button", { name: "Comment", exact: true }).tap(),
    );
    await rendered(page);
    await cover(page, 0);
    await openSent(page);
    await panelSettled(page, true, "thread");
    expectStands(await standing(about), "foot");
  },
);

test("the thread of a comment just sent from a phone opens with its reply box", async ({
  browser,
  serve,
}) => {
  const page = await openPhone(browser, (await serve(LONG_PAGE)).url);
  await page.locator("#p10").evaluate((node) => {
    const text = node.firstChild!;
    getSelection()!.setBaseAndExtent(text, 0, text, "Paragraph 10.".length);
  });
  await selectionField(page).tap();
  await page.keyboard.insertText("Is this one right?");
  await sending(page, "the comment", () =>
    page
      .locator(".lf-anchored-comment-box")
      .getByRole("button", { name: "Comment", exact: true })
      .tap(),
  );
  await openSent(page);
  await expect(page.locator('.lf-fp-field leaf-text[name="reply"]')).toHaveAttribute(
    "placeholder",
    "Reply…",
  );
});

test(
  "a phone's comment leaves the page in view, and the field names it and then its answer",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_PAGE);
    const page = await openPhone(browser, served.url);
    const says = page.locator('.lf-fp-field leaf-text[data-lf-says="notice"]');
    await page.locator("#p10").evaluate((node) => {
      const text = node.firstChild!;
      getSelection()!.setBaseAndExtent(text, 0, text, "Paragraph 10.".length);
    });
    await selectionField(page).tap();
    await page.keyboard.insertText("Is this one right?");
    await sending(page, "the comment", () =>
      page
        .locator(".lf-anchored-comment-box")
        .getByRole("button", { name: "Comment", exact: true })
        .tap(),
    );
    await expect(says).toHaveAttribute(
      "placeholder",
      "Sent “Is this one right?” · Open",
    );
    await panelSettled(page, false);

    const { id: root } = (await served.readEvents()).find(
      ({ kind }) => kind === "comment",
    )!;
    await appendAgentReply(served, root as string, "It is.");
    await told(page);
    await expect(says).toHaveAttribute(
      "placeholder",
      "Answered “Is this one right?” · Open",
    );
    await panelSettled(page, false);
    await page
      .locator(".lf-fp-field")
      .getByRole("button", { name: "Open", exact: true })
      .tap();
    await threadOpens(page, root as string);
  },
);

const CHART_PAGE = leafPage(
  "The walk",
  `<h1>The walk</h1>${"<p>Before the chart.</p>".repeat(12)}<lf-chart id="climb" data-height="200"><pre>{
  ariaLabel: "Climb by day",
  marks: [Plot.dot([{day: 1, climb: 120}, {day: 2, climb: 60}, {day: 3, climb: 210}], {x: "day", y: "climb", r: 8})],
}</pre></lf-chart>${"<p>After the chart.</p>".repeat(20)}`,
);

test(
  "a comment sent on part of a phone's chart is answered clear of the part",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(CHART_PAGE);
    const page = await openPhone(browser, served.url);
    const dot = page.locator("#climb [data-lf-plot=dot] circle").nth(1);
    await (await panelControl(page, "command:select.mode.open")).tap();
    await panelSettled(page, false);
    await dot.evaluate((node) =>
      scrollBy(0, node.getBoundingClientRect().top - innerHeight + 260),
    );
    await rendered(page);
    const { x, y, width, height } = (await dot.boundingBox())!;
    await page.touchscreen.tap(x + width / 2, y + height / 2);
    const box = page.locator(".lf-anchored-comment-box");
    await writeField(box.locator("leaf-text"), "Was it flat?");
    await rendered(page);
    const scrolled = await page.evaluate(() => Math.round(scrollY));
    await sending(page, "the comment", () =>
      box.getByRole("button", { name: "Comment", exact: true }).tap(),
    );
    const { id: root } = (await served.readEvents()).find(
      ({ kind }) => kind === "comment",
    )!;
    await openSent(page);
    await threadOpens(page, root as string);

    // The answer grows the thread down as far as the part, and the reply stays under it.
    await appendAgentReply(
      served,
      root as string,
      "It was, past the lake. ".repeat(60),
    );
    await told(page);
    await panelSettled(page, true, "thread");
    const at = await standing(dot);
    expectStands(at, "top");
    expectInView(at);
    expect(at.scrolled).toBe(scrolled);
    // The empty reply box moves down by the answer's height.
    drainBrowserErrors(page, { code: "moved-without-input" });
  },
);

test(
  "a phone's thread keeps its end through an edit, a reply and an answer",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const { served, roots } = await serveThreads(serve, ["p20"]);
    const root = roots["p20"]!;
    const { id: mine } = await appendUserReply(served, root, "And the south one?");
    const page = await openPhone(browser, served.url);
    const about = page.locator("#p20");
    await about.evaluate((node) => scrollBy(0, node.getBoundingClientRect().top - 480));
    await rendered(page);
    await page.touchscreen.tap(60, 492);
    await threadOpens(page, root);
    const { scrolled } = await standing(about);
    const left = { top: 0, bottom: HEIGHT - KEYBOARD };
    const holds = async (shown?: Edges) => {
      await rendered(page);
      const at = await standing(about);
      expectStands(at, "top", shown);
      expect(at.scrolled).toBe(scrolled);
    };

    const message = byEvent(panelThread(page, root), mine);
    await message.getByRole("button", { name: "Edit message", exact: true }).tap();
    const editor = message.locator(".lf-msg-editor leaf-text");
    await expect(editor).toBeFocused();
    await cover(page, KEYBOARD);
    await page.keyboard.insertText("Or the one beside it? ".repeat(3));
    await holds(left);
    await expect(message.getByRole("button", { name: "Save" })).toBeInViewport();
    await sending(page, "the edit", () =>
      message.getByRole("button", { name: "Save" }).tap(),
    );
    await cover(page, 0);
    await holds();

    await page.locator(REPLY).tap();
    await cover(page, KEYBOARD);
    for (let line = 0; line < 3; line += 1) {
      await page.keyboard.insertText("Another line of the reply, which wraps. ");
      await holds(left);
    }
    await sending(page, "the reply", () =>
      page.locator(`${PANEL} .lf-fp-field .lf-compose-submit`).tap(),
    );
    await cover(page, 0);
    await appendAgentReply(served, root, "And the answer. ".repeat(20));
    await told(page);
    await panelSettled(page, true, "thread");
    await holds();
  },
);

test(
  "a question being answered stays beside its reply as the phone is turned and turned back",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_PAGE);
    const root = await appendComment(served, "We measured this on Sunday. ".repeat(3), {
      anchor: { element: "p5", quote: "Paragraph 5." },
    });
    await appendAgentReply(served, root, "Was that before the move, or after it?");
    const page = await openPhone(browser, served.url);
    const about = page.locator("#p5");
    await about.evaluate((node) => scrollBy(0, node.getBoundingClientRect().top - 170));
    await rendered(page);
    await page.touchscreen.tap(60, 182);
    await threadOpens(page, root);
    await page.locator(REPLY).tap();
    await cover(page, KEYBOARD);
    await page.keyboard.type("Before");
    const question = panelThread(page, root).locator(".lf-msg-text").last();
    for (const [width, height, keyboard] of [
      [HEIGHT, 390, 190],
      [390, HEIGHT, KEYBOARD],
    ] as const) {
      await page.setViewportSize({ width, height });
      await cover(page, keyboard);
      const asked = (await question.boundingBox())!;
      const { close, field } = await standing(about);
      expect(asked.y + asked.height).toBeGreaterThan(close.bottom);
      expect(asked.y + asked.height).toBeLessThanOrEqual(field.top + 1);
    }

    // Read from its start sideways, it stays there through a turn in which it fits whole.
    const sideways = { width: HEIGHT, height: 390 };
    await cover(page, 0);
    await page.setViewportSize(sideways);
    await rendered(page);
    await page.getByRole("button", { name: "Go to the first message" }).tap();
    await scrollSettled(page, ".lf-fp-view");
    const view = page.locator('.lf-fp-view[data-lf-route="thread"]');
    await expect.poll(() => view.evaluate((node) => node.scrollTop)).toBe(0);
    for (const viewport of [{ width: 390, height: HEIGHT }, sideways]) {
      await page.setViewportSize(viewport);
      await rendered(page);
    }
    const [top, beyond] = await view.evaluate((node) => [
      node.scrollTop,
      node.scrollHeight - node.clientHeight,
    ]);
    expect(beyond).toBeGreaterThan(0);
    expect(top).toBe(0);
  },
);

test("a message corrected on a phone stays in sight as it is saved", async ({
  browser,
  serve,
}) => {
  const { served, roots } = await serveThreads(serve, ["p20"]);
  const root = roots["p20"]!;
  const { id: mine } = await appendUserReply(
    served,
    root,
    "And the south one? ".repeat(12),
  );
  const page = await openPhone(browser, served.url);
  const about = page.locator("#p20");
  await about.evaluate((node) => scrollBy(0, node.getBoundingClientRect().top - 480));
  await rendered(page);
  await page.touchscreen.tap(60, 492);
  await threadOpens(page, root);
  const message = byEvent(panelThread(page, root), mine);
  await message.getByRole("button", { name: "Edit message", exact: true }).tap();
  await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
  await page.keyboard.type("Please say. ");
  await rendered(page);
  await sending(page, "the edit", () =>
    message.getByRole("button", { name: "Save" }).tap(),
  );
  await expect(message.locator(".lf-msg-text")).toContainText("Please say.");
  await rendered(page);
  const words = (await message.locator(".lf-msg-text").boundingBox())!;
  const reply = (await page.locator(REPLY).boundingBox())!;
  expect(words.y + words.height).toBeLessThanOrEqual(reply.y);
});

for (const keyboard of KEYBOARD_WAYS)
  test(
    `a phone's thread shows an edit's Save where its words leave it little room, as the keyboard ${keyboard}`,
    { tag: "@webkit" },
    async ({ browser, serve }) => {
      const { served, roots } = await serveThreads(serve, ["p10"]);
      const root = roots["p10"]!;
      const { id: mine } = await appendUserReply(served, root, "And the south one?");
      await appendAgentReply(served, root, "The south one too. ".repeat(20));
      const page = await openPhone(browser, served.url);
      const raise = (height: number) => KEYBOARDS[keyboard](page, height);
      const about = page.locator("#p10");
      await about.evaluate((node) =>
        scrollBy(0, node.getBoundingClientRect().top - 180),
      );
      await rendered(page);
      await page.touchscreen.tap(60, 192);
      await threadOpens(page, root);
      const message = byEvent(panelThread(page, root), mine);
      await message.getByRole("button", { name: "Edit message", exact: true }).tap();
      await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
      // An iPhone's keyboard and the bar Safari draws over it.
      await raise(420);
      await page.keyboard.insertText("Or the one beside it? ");
      // Putting the keyboard away shows the words again, though the edit goes on.
      await raise(0);
      await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
      expectStands(await standing(about), "foot");
      await raise(420);
      const save = message.getByRole("button", { name: "Save" });
      const at = (await save.boundingBox())!;
      const { close, field } = await standing(about);
      expect(at.y).toBeGreaterThanOrEqual(close.bottom);
      expect(at.y + at.height).toBeLessThanOrEqual(field.top);

      await sending(page, "the edit", () => save.tap());
      // The words are in view again once the keyboard has gone.
      await raise(0);
      expectStands(await standing(about), "foot");

      // And as the user turns from an edit to a reply, with the keyboard still up.
      await message.getByRole("button", { name: "Edit message", exact: true }).tap();
      await raise(420);
      await page.locator(REPLY).tap();
      await expect(page.locator(REPLY)).toBeFocused();
      await rendered(page);
      expectStands(await standing(about), "foot", { top: 0, bottom: HEIGHT - 420 });
    },
  );

test(
  "an edit's Save stays in view as an answer arrives, with the window moved up behind the keyboard",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_PAGE);
    const root = await appendComment(served, "Say how fresh please", {
      anchor: { element: "p10", quote: "Paragraph 10." },
    });
    const page = await openPhone(browser, served.url);
    const about = page.locator("#p10");
    await about.evaluate((node) => scrollBy(0, node.getBoundingClientRect().top - 180));
    await rendered(page);
    await page.touchscreen.tap(60, 192);
    await threadOpens(page, root);
    const message = panelThread(page, root).locator(".lf-msg").first();
    await message.getByRole("button", { name: "Edit message", exact: true }).tap();
    await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
    await cover(page, KEYBOARD, KEYBOARD);
    await appendAgentReply(served, root, "The reports read it. ".repeat(12));
    await told(page);
    const save = message.getByRole("button", { name: "Save" });
    for (const words of [
      ", in weeks",
      ", or in days where that is simpler for you",
      // More than the panel shows at once.
      ", since each one is read on its own".repeat(12),
    ]) {
      await page.keyboard.insertText(words);
      await rendered(page);
      const at = (await save.boundingBox())!;
      const { close, field } = await standing(about);
      expect(at.y).toBeGreaterThanOrEqual(close.bottom);
      expect(at.y + at.height).toBeLessThanOrEqual(field.top);
    }
    // The panel goes with the window a keyboard pans, and moves nothing itself.
    drainBrowserErrors(page, { code: "moved-without-input" });
  },
);

test("an edit's Save takes its tap over a picture's × scrolled under it", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName !== "chromium", "Chromium alone takes a real touch");
  const served = await serve(LONG_PAGE);
  const root = await appendComment(served, "Like the one in this picture", {
    anchor: { element: "p10", quote: "Paragraph 10." },
  });
  await appendAgentReply(served, root, "The reports read it. ".repeat(40));
  const page = await openPhone(browser, served.url);
  const about = page.locator("#p10");
  await about.evaluate((node) => scrollBy(0, node.getBoundingClientRect().top - 180));
  await rendered(page);
  await page.touchscreen.tap(60, 192);
  await threadOpens(page, root);
  const message = panelThread(page, root).locator(".lf-msg").first();
  await message.getByRole("button", { name: "Edit message", exact: true }).tap();
  const editor = message.locator(".lf-msg-editor leaf-text");
  await expect(editor).toBeFocused();
  await cover(page, KEYBOARD);
  await pasteImage(editor, exampleMediaBytes("051bee487bfb5d13.png"));
  await rendered(page);
  // A paste the test sends is no input, so the picture's room reads as a move.
  drainBrowserErrors(page, { code: "moved-without-input" });
  const save = message.getByRole("button", { name: "Save" });
  const remove = message.locator(
    ".lf-msg-editor .lf-compose-media-item [data-lf-corner]",
  );
  const centerY = (at: { y: number; height: number } | null) => at!.y + at!.height / 2;
  const view = page.locator('.lf-fp-view[data-lf-route="thread"]');
  // The finger takes the view from the caret, and its last pixels are made exact.
  await swipe(page, [195, 400], [195, 330]);
  await scrollSettled(page, ".lf-fp-view");
  const under = centerY(await remove.boundingBox()) - centerY(await save.boundingBox());
  await view.evaluate((node, by) => node.scrollBy(0, by), under);
  await rendered(page);
  const mark = (await remove.boundingBox())!;
  const press = (await save.boundingBox())!;
  expect(Math.abs(centerY(mark) - centerY(press))).toBeLessThanOrEqual(1);
  expect(mark.x).toBeLessThan(press.x + press.width);
  expect(mark.x + mark.width).toBeGreaterThan(press.x);
  await sending(page, "the edit", () =>
    page.touchscreen.tap(
      (Math.max(mark.x, press.x) +
        Math.min(mark.x + mark.width, press.x + press.width)) /
        2,
      centerY(press),
    ),
  );
  await expect(message.locator(".lf-msg-text img, .lf-msg-media img")).toHaveCount(1);
});

test(
  "a reply on a phone stays put for an answer once the keyboard has moved its thread",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_PAGE);
    const root = await appendComment(served, "Is seven right?", {
      anchor: { element: "p10", quote: "Paragraph 10." },
    });
    const page = await openPhone(browser, served.url);
    const about = page.locator("#p10");
    await about.evaluate((node) => scrollBy(0, node.getBoundingClientRect().top - 340));
    await rendered(page);
    await page.touchscreen.tap(60, 352);
    await threadOpens(page, root);
    expectStands(await standing(about), "foot");
    await page.locator(REPLY).tap();
    await cover(page, KEYBOARD);
    await page.keyboard.insertText("Or eight?");
    await rendered(page);
    const left = { top: 0, bottom: HEIGHT - KEYBOARD };
    const typing = await standing(about);
    expectStands(typing, "top", left);
    await appendAgentReply(served, root, "Seven, by the trustees' form. ".repeat(6));
    await told(page);
    await rendered(page);
    const answered = await standing(about);
    expectStands(answered, "top", left);
    expect(answered.field).toEqual(typing.field);
  },
);

const FLEET_HEIGHT = 626;
const FLEET_KEYBOARD_HEIGHT = 275;

async function openFleetPhone(browser: Browser, url: string): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: 402, height: FLEET_HEIGHT },
    hasTouch: true,
    isMobile: true,
  });
  return openPage(page, url);
}

test(
  "on a phone, Next question lands clear of a thread widget's passage, Show on page keeps it open, and Expand toggles full headroom",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_PAGE);
    const root = await appendComment(served, "About p45", {
      anchor: { element: "p45", quote: "Paragraph 45." },
    });
    await appendAgentReply(
      served,
      root,
      `${"The reports read it. ".repeat(30)}\n\n` +
        `<lf-options id="pick-p45" label="Pick a route">` +
        `<lf-option id="keep">Keep it</lf-option>` +
        `<lf-option id="change">Change it</lf-option>` +
        `</lf-options>`,
    );
    const page = await openFleetPhone(browser, served.url);
    const about = page.locator("#p45");
    const shown = { top: 0, bottom: FLEET_HEIGHT };

    await test.step("Next question scrolls the passage to the top clear of the foot panel", async () => {
      await page.locator(`${PANEL} .lf-compose-press`).tap();
      await threadOpens(page, root);
      const at = await standing(about);
      expectStands(at, "foot", shown);
      expect(at.words.top).toBeGreaterThanOrEqual(0);
      expect(at.words.bottom).toBeLessThanOrEqual(at.card.top);
      await expect(page.locator(`${PANEL} #pick-p45`)).toBeVisible();
    });

    await test.step("Show on page keeps the thread open, moves nothing when visible, and flashes", async () => {
      const before = await page.evaluate(() => Math.round(scrollY));
      await page.locator(`${PANEL} .lf-fp-work-page`).tap();
      await expect(panelThread(page, root)).toBeVisible();
      await expect
        .poll(() => about.evaluate((el) => el.getAnimations({ subtree: true }).length))
        .toBeGreaterThan(0);
      await scrollSettled(page);
      expect(await page.evaluate(() => Math.round(scrollY))).toBe(before);
    });

    await test.step("Show on page scrolls back clear of the panel after scrolling away", async () => {
      await page.evaluate(() => scrollBy(0, -1400));
      await rendered(page);
      await expect(about).not.toBeInViewport();
      await page.locator(`${PANEL} .lf-fp-work-page`).tap();
      await threadOpens(page, root);
      const at = await standing(about);
      expectStands(at, "foot", shown);
      expect(at.words.top).toBeGreaterThanOrEqual(0);
      expect(at.words.bottom).toBeLessThanOrEqual(at.card.top);
    });

    await test.step("Expand grows the phone thread to full headroom and Show on page collapses it back", async () => {
      const before = await standing(about);
      const expand = page.locator(`${PANEL} .lf-fp-head-expand`);
      await expect(expand).toBeVisible();
      await expand.tap();
      await panelSettled(page, true, "thread");
      await expect(page.locator(`${PANEL}[data-lf-expanded]`)).toHaveCount(1);
      const expanded = await standing(about);
      expect(expanded.card.bottom - expanded.card.top).toBeGreaterThan(
        before.card.bottom - before.card.top,
      );

      await page.locator(REPLY).tap();
      await expect(page.locator(REPLY)).toBeFocused();
      await page.locator(`${PANEL} .lf-fp-work-page`).tap();
      await panelSettled(page, true, "thread");
      await expect(page.locator(`${PANEL}[data-lf-expanded]`)).toHaveCount(0);
      await expect(page.locator(REPLY)).not.toBeFocused();
      await expect(panelThread(page, root)).toBeVisible();
      const collapsed = await standing(about);
      expectStands(collapsed, "foot", shown);
    });
  },
);

const quoteEdges = (about: Locator, quote: string) =>
  about.evaluate((node, text) => {
    const first = node.firstChild;
    const start = first instanceof Text ? first.data.indexOf(text) : -1;
    if (!(first instanceof Text) || start < 0)
      throw new Error(`Quote not found in #${node.id}`);
    const range = document.createRange();
    range.setStart(first, start);
    range.setEnd(first, start + text.length);
    const { top, bottom } = range.getBoundingClientRect();
    return { top, bottom };
  }, quote);

test(
  "a short phone viewport shifts mid-window taps up and keeps the thread at the foot under a short keyboard",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_PAGE);
    const quote = `Paragraph 30. ${"Filler. ".repeat(14).trim()}`;
    const root = await appendComment(served, "About p30", {
      anchor: { element: "p30", quote },
    });
    await appendAgentReply(served, root, "The reports read it. ".repeat(80));
    const page = await openFleetPhone(browser, served.url);
    const about = page.locator("#p30");
    const shown = { top: 0, bottom: FLEET_HEIGHT };

    await test.step("tapping a mid-window passage shifts it up so the foot panel opens comfortably", async () => {
      await about.evaluate((node) =>
        scrollBy(0, node.getBoundingClientRect().top - 266),
      );
      await rendered(page);
      const { x, y } = (await about.boundingBox())!;
      await page.touchscreen.tap(x + 30, y + 12);
      await threadOpens(page, root);
      const at = await standing(about);
      expectStands(at, "foot", shown);
      expect(at.words.top).toBeLessThan(120);
      expect(at.card.bottom - at.card.top).toBeGreaterThan(360);
    });

    await test.step("under a short keyboard frame the thread stays at the foot at full height, then clears the whole quote on dismiss", async () => {
      await page.locator(REPLY).tap();
      await page.setViewportSize({ width: 402, height: FLEET_KEYBOARD_HEIGHT });
      await rendered(page);
      const typing = await standing(about);
      expect(FLEET_KEYBOARD_HEIGHT - typing.card.bottom).toBe(14);
      expect(typing.card.bottom - typing.card.top).toBeGreaterThan(180);
      await expect(page.locator(REPLY)).toBeInViewport();

      await page.setViewportSize({ width: 402, height: FLEET_HEIGHT });
      await rendered(page);
      const after = await standing(about);
      const quoted = await quoteEdges(about, quote);
      expectStands(after, "foot", shown);
      expect(quoted.bottom - quoted.top).toBeGreaterThan(40);
      expect(quoted.bottom).toBeLessThanOrEqual(after.card.top);
    });

    await test.step("typing in a static short window without a keyboard does not resize the thread to full keyboard height", async () => {
      await page.locator(CLOSE).tap();
      await panelSettled(page, false);
      await page.setViewportSize({ width: 402, height: FLEET_KEYBOARD_HEIGHT });
      await rendered(page);
      const { x, y } = (await about.boundingBox())!;
      await page.touchscreen.tap(x + 30, y + 12);
      await threadOpens(page, root);
      const opened = await standing(about);
      await page.locator(REPLY).tap();
      await rendered(page);
      const typing = await standing(about);
      expect(typing.card).toEqual(opened.card);
    });

    await test.step("replying under an overlaid keyboard clears a quote near quarter-height instead of covering it", async () => {
      await page.close();
      const safari = await openPhone(browser, served.url);
      const target = safari.locator("#p30");
      await target.evaluate((node) =>
        scrollBy(0, node.getBoundingClientRect().top - 260),
      );
      await rendered(safari);
      const { x, y } = (await target.boundingBox())!;
      await safari.touchscreen.tap(x + 30, y + 12);
      await threadOpens(safari, root);
      await safari.locator(REPLY).tap();
      await cover(safari, KEYBOARD);
      const typing = await standing(target);
      const quoted = await quoteEdges(target, quote);
      const left = { top: 0, bottom: HEIGHT - KEYBOARD };
      expectStands(typing, "top", left);
      expect(typing.card.bottom).toBeLessThanOrEqual(quoted.top);
      await safari.close();
    });
  },
);
