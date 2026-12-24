/** Where navigation leaves the user: a comparison result's comment destination,
 *  thread navigation after resizing an open reply, and a link into what a widget folds away. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import { openPage, openPanelThread, resized, scrollSettled } from "../harness/waits.ts";

test.use({ watchShifts: false });

const COMPARISON_PAGE = fs.readFileSync(
  path.join(
    REPO_ROOT,
    "tests",
    "fixtures",
    "pages",
    "current-proposed-comparison.html",
  ),
  "utf8",
);
const COMPARISON_EVENTS = fs
  .readFileSync(
    path.join(
      REPO_ROOT,
      "tests",
      "fixtures",
      "pages",
      "current-proposed-comparison.jsonl",
    ),
    "utf8",
  )
  .split("\n")
  .filter((line) => line.trim().length > 0)
  .map((line) => JSON.parse(line) as Readonly<Record<string, unknown>>);

const HELD_FOLD = {
  "page/registry.json": JSON.stringify({
    "lf-held-fold": {
      description: "Folds its children and draws them once the page lets it.",
      attributes: { properties: {}, required: ["id"] },
      content: "markup",
      example: '<lf-held-fold id="example"><p>Folded.</p></lf-held-fold>',
    },
  }),
  "page/widgets/lf-held-fold.js": fs.readFileSync(
    path.join(REPO_ROOT, "tests", "fixtures", "widgets", "held-fold.js"),
    "utf8",
  ),
};

const WORKSHOP_THREADS_PAGE = leafPage(
  "workshop threads",
  `
<h1 id="title">Workshop agenda</h1>
<p id="p-lunch">The workshop schedule leaves lunch open.</p>
<p id="p-agenda">The sample agenda has room for one more topic.</p>
${Array.from(
  { length: 24 },
  (_, i) => `<p id='after-${i}'>Paragraph ${i}. ${"Filler. ".repeat(30)}</p>`,
).join("\n")}
`,
);

const LUNCH_THREAD = "72e031c5bf0d485ba9054628e09869d4";
const PHOTO_THREAD = "2be2443f0bb6cc49fc86b52f340e6073";
const PHOTO_QUESTION = "99c0fe07394842658a16eaeb73300ca8";
const WORKSHOP_THREAD_EVENTS = [
  {
    kind: "comment",
    author: "agent" as const,
    agent: "Codex",
    revision: 1,
    id: LUNCH_THREAD,
    anchor: { element: "p-lunch" },
    text: "Is lunch provided, or should attendees make their own plans?",
    ts: "2026-09-02T00:12:33-07:00",
  },
  {
    kind: "comment",
    author: "agent" as const,
    agent: "Codex",
    revision: 1,
    id: PHOTO_THREAD,
    anchor: { element: "p-agenda" },
    text: "I moved the practice exercise before lunch.",
    ts: "2026-09-02T00:12:33-07:00",
  },
  {
    kind: "thread_title",
    author: "agent" as const,
    agent: "Codex",
    thread: PHOTO_THREAD,
    title: "Workshop room photo",
    ts: "2026-09-02T00:12:33-07:00",
  },
  {
    kind: "reply",
    author: "agent" as const,
    agent: "Codex",
    parent: PHOTO_THREAD,
    responds: PHOTO_THREAD,
    id: PHOTO_QUESTION,
    text: "Does the room photo show enough, or should I reshoot it wider?",
    question: true,
    ts: "2026-09-02T00:12:55-07:00",
  },
  {
    kind: "reply",
    author: "agent" as const,
    agent: "Codex",
    parent: PHOTO_THREAD,
    responds: PHOTO_QUESTION,
    text: "I also added the room number to the agenda. The image question above still needs your answer.",
    ts: "2026-09-02T00:12:56-07:00",
  },
];

interface FoldWindow extends Window {
  __landedOver?: boolean;
  __drawFold?: () => void;
}

async function paneScrollBehavior(
  pane: Locator,
  behavior: "bounded" | "flow",
): Promise<void> {
  await expect
    .poll(() =>
      pane.evaluate((node) => {
        const body = [...node.children].find((c) => !c.matches("header, footer"));
        if (!body) return null;
        return /auto|scroll/.test(getComputedStyle(body).overflowY)
          ? "bounded"
          : "flow";
      }),
    )
    .toBe(behavior);
}

async function expectCommentNotes(
  page: Page,
  holder: string,
  count: number,
): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate((sel) => {
        const root = document.querySelector(sel);
        const named = root ? [root, ...root.querySelectorAll("*")] : [];
        return [
          ...new Set(
            named.flatMap(
              (el) =>
                (el as Element & { ariaDetailsElements?: Element[] | null })
                  .ariaDetailsElements ?? [],
            ),
          ),
        ].filter((note) => note.matches(".lf-mark-note")).length;
      }, holder),
    )
    .toBe(count);
}

async function goToPassage(page: Page, threadId: string): Promise<void> {
  await openPanelThread(page, threadId);
  await page
    .locator(".lf-fp-head")
    .getByRole("button", { name: "Show on page" })
    .click();
}

test("each comparison result keeps its own comment destination", async ({
  page,
  serve,
}) => {
  const served = await serve(COMPARISON_PAGE, {
    events: [
      {
        kind: "comment",
        author: "user",
        revision: 1,
        id: "cmp-current",
        text: "About this bit.",
        anchor: {
          element: "comparison-current-behavior",
          quote: "starts its own credential refresh",
        },
      },
      {
        kind: "comment",
        author: "user",
        revision: 1,
        id: "cmp-proposed",
        text: "About this bit.",
        anchor: {
          element: "comparison-proposed-behavior",
          quote: "Other calls in that tab wait for it",
        },
      },
    ],
  });
  // Admit the fixture's recorded choice through `/api/event` so the server derives its
  // `meaning` and `facts` just as `prepare_page` did for the Python fixture.
  const handover = await page.request.get(served.url);
  try {
    expect(handover.ok()).toBe(true);
  } finally {
    await handover.dispose();
  }
  const origin = new URL(served.url).origin;
  for (const event of COMPARISON_EVENTS) {
    const admitted = await page.request.post(`${origin}/api/event`, {
      headers: { Origin: origin },
      data: event,
    });
    try {
      expect(admitted.ok(), await admitted.text()).toBe(true);
    } finally {
      await admitted.dispose();
    }
  }
  await openPage(page, served.url);
  await resized(page, 1600, 700);
  await paneScrollBehavior(page.locator("#comparison-current"), "bounded");

  const current = page.locator("#comparison-current > :not(header, footer)");
  const proposed = page.locator("#comparison-proposed > :not(header, footer)");
  await expect(page.locator(".lf-mark-note")).toHaveCount(2);
  await expectCommentNotes(page, "#comparison-current", 1);
  await expectCommentNotes(page, "#comparison-proposed", 1);

  const initialScrolls = await page.evaluate(() => {
    const panes = ["comparison-current", "comparison-proposed"].map((id) => {
      const pane = document.querySelector<HTMLElement>(`#${id} > :not(header, footer)`);
      if (!pane) throw new Error(`missing pane body for ${id}`);
      return pane;
    });
    for (const pane of panes) pane.scrollTop = pane.scrollHeight;
    return panes.map((pane) => pane.scrollTop);
  });
  expect(Math.min(...initialScrolls)).toBeGreaterThan(0);

  await goToPassage(page, "cmp-current");
  await expect(page.locator("#comparison-current-behavior")).toBeInViewport();
  await scrollSettled(page, "#comparison-current > :not(header, footer)");
  const currentAfterCurrent = await current.evaluate((el) => el.scrollTop);
  const proposedAfterCurrent = await proposed.evaluate((el) => el.scrollTop);
  expect(currentAfterCurrent).toBeLessThan(initialScrolls[0]!);
  expect(proposedAfterCurrent).toBe(initialScrolls[1]);

  await goToPassage(page, "cmp-proposed");
  await expect(page.locator("#comparison-proposed-behavior")).toBeInViewport();
  await scrollSettled(page, "#comparison-proposed > :not(header, footer)");
  expect(await proposed.evaluate((el) => el.scrollTop)).toBeLessThan(
    proposedAfterCurrent,
  );
  expect(await current.evaluate((el) => el.scrollTop)).toBe(currentAfterCurrent);
});

test("thread navigation lands after resizing an open reply", async ({
  page,
  serve,
}) => {
  const served = await serve(WORKSHOP_THREADS_PAGE, {
    events: WORKSHOP_THREAD_EVENTS,
  });
  await openPage(page, served.baseUrl);
  await resized(page, 1280, 720);

  const card = page.locator(".lf-margin-preview");
  const thread = card.getByRole("group", {
    name: "Thread, Is lunch provided",
    exact: false,
  });
  // The walk reaches the lunch thread wherever the walk's order puts it.
  for (let i = 0; i < 3; i += 1) {
    await page.keyboard.press("t");
    await scrollSettled(page);
    if (
      (await thread.count()) > 0 &&
      (await thread.evaluate((el) => el === document.activeElement))
    ) {
      break;
    }
  }
  await expect(thread).toBeFocused();

  await page.keyboard.press("t");
  await expect(
    card.getByRole("group", { name: "Thread, Workshop room photo" }),
  ).toBeFocused();
  await scrollSettled(page);

  await page.keyboard.press("Enter");
  const cardReply = page
    .getByRole("group", { name: "Reply", exact: true })
    .and(page.locator("leaf-text"));
  await expect(cardReply).toBeFocused();

  await resized(page, 390, 844);
  await scrollSettled(page);
  await expect(card).toBeHidden();
  const reply = page.locator(".lf-fp-field leaf-text");
  await expect(reply).toBeFocused();

  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+t");
  const view = page.locator(".lf-fp-view");
  await expect(view).toBeFocused();
  await expect(view).toContainText("Is lunch provided");
  await page.keyboard.press("c");
  await expect(reply).toBeFocused();
  await scrollSettled(page);
  await expect(reply).toBeInViewport({ ratio: 1 });
});

test("a link into a widget's fold lands once the widget has drawn it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Folded",
      '<h1 id="top">Folded</h1>' +
        '<p><a id="to-target" href="#target">The folded words</a></p>' +
        '<div style="height:1600px"></div>' +
        '<lf-held-fold id="fold"><p id="target">The folded words.</p>' +
        "</lf-held-fold>" +
        '<div style="height:1600px"></div>',
    ),
    {
      files: HELD_FOLD,
    },
  );
  await openPage(page, served.baseUrl);

  // Whether the widget's drawing still stood above the place as travel landed there.
  await page.evaluate(() => {
    document.addEventListener("focusin", (event) => {
      if ((event.target as Element | null)?.id === "target") {
        (window as FoldWindow).__landedOver =
          document.querySelector("#fold [data-stand-in]") !== null;
      }
    });
  });

  await page.click("#to-target");
  await expect
    .poll(() =>
      page.evaluate(() => typeof (window as FoldWindow).__drawFold === "function"),
    )
    .toBe(true);
  await page.evaluate(() => {
    (window as FoldWindow).__drawFold?.();
  });

  const target = page.locator("#target");
  await expect(target).toBeFocused();
  expect(await page.evaluate(() => (window as FoldWindow).__landedOver)).toBe(false);
  await scrollSettled(page);
  await expect(target).toBeInViewport();
});
