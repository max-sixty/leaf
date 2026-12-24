/** How the log and a new version's markup combine: restated widgets, user overrides,
 *  what the diff marks, and the decision a thread follows. */
import type { Page } from "playwright/test";
import type * as Anchors from "../../../in_page/anchors.ts";
import type * as Focus from "../../../in_page/focus.ts";
import type * as Gestures from "../../../in_page/gestures.ts";
import {
  centre,
  openPanelThread,
  openThreads,
  undo,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import { PROBE_POLL_MS } from "../../harness/session.ts";
import {
  closePanelMenu,
  compareWith,
  holdRoutes,
  openPage,
  panelMenu,
  panelSettled,
  panelView,
  pressDraftControl,
  roundTrip,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { expectPreviewWords } from "./helpers.ts";

test.use({ watchShifts: false });

const anchors = inPage<typeof Anchors>("tests/in_page/anchors.js");
const focus = inPage<typeof Focus>("tests/in_page/focus.js");
const gestures = inPage<typeof Gestures>("tests/in_page/gestures.js");

const SENTENCE =
  "The version stamp never lands, so migration 0041 replays on every deploy.";
const DRAFT_TEXT = "Run the migration before deploying.\nIt is online.";
const DRAFT_EDITED = "Run the migration before deploying. It takes about a minute.";
const CARD =
  '<lf-card id="card-x" label="Guard the session delete"><strong>Guard the session delete</strong> One line.</lf-card>';

const journeyPage = (before: string, after: string) =>
  leafPage(
    "journey",
    `<h1 id="t">Journey</h1>${before}<lf-board id="board"><lf-column id="col-todo" label="Todo">${CARD}</lf-column>` +
      `<lf-column id="col-done" label="Done"></lf-column></lf-board>` +
      `<lf-draft id="draft-ops"><pre>${DRAFT_TEXT}</pre></lf-draft><h2 id="notes">Notes</h2>${after}`,
  );

const PASSAGE = `<p id="intro">${SENTENCE}</p>`;
const JOURNEY_V1 = journeyPage(PASSAGE, "<p id='p-filler'>Filler.</p>");
const JOURNEY_V2 = journeyPage("<p id='p-filler'>Filler.</p>", PASSAGE);
const draftSays = (html: string, text: string, attrs = "") =>
  html.replace(
    `<lf-draft id="draft-ops"><pre>${DRAFT_TEXT}</pre>`,
    `<lf-draft id="draft-ops"${attrs}><pre>${text}</pre>`,
  );
const cardDone = (html: string) =>
  html.replace(
    `<lf-column id="col-todo" label="Todo">${CARD}</lf-column><lf-column id="col-done" label="Done"></lf-column>`,
    `<lf-column id="col-todo" label="Todo"></lf-column><lf-column id="col-done" label="Done">${CARD}</lf-column>`,
  );

const SUGGEST_BLOCK =
  '<lf-suggestion id="sug-fix" resolves="c1"><lf-old><p id="old-claim">It is not online.</p></lf-old>' +
  "<lf-new><p>It takes a minute of downtime.</p></lf-new></lf-suggestion>";

async function startCardDrag(page: Page, steps: number) {
  const [gx, gy] = await centre(page.locator("#card-x .lf-grip"));
  const [dx, dy] = await centre(page.locator("#col-done"));
  await page.mouse.move(gx, gy);
  await page.mouse.down();
  await page.mouse.move(dx, dy, { steps });
}

async function expectResolved(page: Page, threadId: string, resolved = true) {
  await openThreads(page);
  const row = `${panelView("threads")} .lf-fp-thread[data-lf-key="${threadId}"]`;
  if (resolved) {
    const heading = page.locator(`${panelView("threads")} .lf-fp-settled`);
    if ((await heading.getAttribute("aria-expanded")) !== "true") await heading.click();
    await expect(page.locator(`${row}[data-lf-resolved]`)).toHaveCount(1);
  } else {
    await expect(page.locator(`${row}:not([data-lf-resolved])`)).toHaveCount(1);
  }
}

test("restating a widget is how a version takes the pen back", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(JOURNEY_V1);
  await runLeaf(["page", "claim", served.pageDir], isolatedSession.env);
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "draft-ops",
    verb: "edit",
    detail: { value: DRAFT_EDITED },
    answered: true,
  });
  await openPage(page, served.baseUrl);

  await expect(page.locator("#draft-ops .lf-draft-body")).toHaveText(DRAFT_EDITED);
  await expect(page.locator("#draft-ops[data-lf-user-override='1']")).toHaveCount(1);
  await expect(page.locator("#draft-ops[data-lf-restated]")).toHaveCount(0);
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+p");
  await expect(page.getByRole("button", { name: /^Show Queued for / })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Show Rewritten/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  const corrected = "Run the migration after deploying — it needs the new column.";
  await served.publish(
    2,
    draftSays(JOURNEY_V2, corrected, " restated"),
    "0041 needs the column; rewrote the draft",
  );
  await waitForRevision(page, 2);
  await expect(page.locator("#draft-ops .lf-draft-body")).toHaveText(corrected);
  await expect(page.locator("#draft-ops[data-lf-restated='1']")).toHaveCount(1);
  await expect(page.locator("#draft-ops[data-lf-user-override]")).toHaveCount(0);

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+p");
  await expect(page.getByRole("button", { name: /^Show Rewritten/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Show Queued for / })).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(
    await page
      .locator("#draft-ops")
      .evaluate((el) => getComputedStyle(el).outlineStyle),
  ).toBe("none");
  expect(await page.locator("#draft-ops").ariaSnapshot()).toContain(
    "rewritten since the decision",
  );
});

test("user overrides identify state that differs from authored inputs", async ({
  page,
  serve,
}) => {
  const served = await serve(JOURNEY_V1);
  await openPage(page, served.baseUrl);

  await startCardDrag(page, 15);
  await page.mouse.up();
  await expect(page.locator("#card-x[data-lf-user-override]")).toHaveCount(1);

  const draft = page.locator("#draft-ops");
  await draft.locator('[data-lf-draft-action="edit"]').click();
  await writeField(draft.locator("leaf-text"), DRAFT_EDITED);
  await pressDraftControl(page, "save", "draft-ops");
  await expect(page.locator("#draft-ops[data-lf-user-override]")).toHaveCount(1);
  await roundTrip(page);

  await served.publish(2, JOURNEY_V2, "revise unrelated prose");
  await waitForRevision(page, 2);
  await expect(page.locator("#card-x[data-lf-user-override]")).toHaveCount(1);
  await expect(page.locator("#draft-ops[data-lf-user-override]")).toHaveCount(1);

  await served.publish(
    3,
    cardDone(draftSays(JOURNEY_V2, DRAFT_EDITED)),
    "honors the move and the edit",
  );
  await waitForRevision(page, 3);
  await waitUntilReady(page);
  await expect(page.locator("[data-lf-user-override]")).toHaveCount(0);

  await compareWith(page);
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+V");
  await panelSettled(page, true, "versions");
  await expect(
    page.locator(`${panelView("versions")} .lf-fp-compare[aria-pressed="true"]`),
  ).toHaveCount(1);
  await closePanelMenu(page);
  expect(
    await page.evaluate(() =>
      document.getElementById("card-x")!.hasAttribute("data-lf-ins-block"),
    ),
  ).toBe(false);
});

test("foreign state draws beside a live drag", async ({ page, serve }) => {
  const draftStart = JOURNEY_V1.indexOf('<lf-draft id="draft-ops">');
  const draftEnd = JOURNEY_V1.indexOf("</lf-draft>", draftStart) + "</lf-draft>".length;
  const boardStart = JOURNEY_V1.indexOf('<lf-board id="board">');
  const served = await serve(
    JOURNEY_V1.slice(0, boardStart) +
      JOURNEY_V1.slice(draftStart, draftEnd) +
      "\n" +
      JOURNEY_V1.slice(boardStart, draftStart) +
      JOURNEY_V1.slice(draftEnd),
  );
  await openPage(page, served.url);

  await startCardDrag(page, 8);
  await gestures.waitFor("dragIsHeld", page, { polling: PROBE_POLL_MS });
  const beforeHeight = (await page.locator("#draft-ops").boundingBox())!.height;

  const foreign = Array.from(
    { length: 6 },
    (_, n) => `Foreign paragraph ${n} held beside the drag.`,
  ).join("\n\n");
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "draft-ops",
    verb: "edit",
    detail: { value: foreign },
    answered: true,
  });
  await told(page);
  await expect(page.locator("#draft-ops .lf-draft-body")).toContainText(
    "Foreign paragraph 5",
  );
  expect(await gestures.call("dragIsHeld", page)).toBe(true);
  expect((await page.locator("#draft-ops").boundingBox())!.height).toBeGreaterThan(
    beforeHeight + 50,
  );

  const [nx, ny] = await centre(page.locator("#col-done"));
  await page.mouse.move(nx, ny);
  await expect(page.locator("#col-done.lf-lands-in")).toHaveCount(1);
  await sending(page, "the card's move", () => page.mouse.up());
  await expect(page.locator("#col-done #card-x")).toHaveCount(1);
  const moves = (await served.readEvents())
    .filter((e) => e.kind === "action" && e["verb"] === "move")
    .map((m) => {
      const detail = m["detail"] as { unit?: string; value?: string };
      return [detail.unit, detail.value];
    });
  expect(moves).toEqual([["card-x", "col-done"]]);
});

test("the diff marks relocated, reworded, reordered, and kept-revision cards and refuses another runtime", async ({
  browser,
  page,
  serve,
}) => {
  const movedCard =
    '<lf-card id="card-move" label="Guard the session delete"><strong>Guard the session delete</strong> One line.' +
    '<p id="card-move-note">A nested aside.</p></lf-card>';
  const wordsCard = (tail: string) =>
    `<lf-card id="card-words" label="Guard the session delete"><strong>Guard the session delete</strong> ${tail}</lf-card>`;
  const card = (name: string) =>
    `<lf-card id="card-${name}" label="${name.toUpperCase()}"><strong>${name.toUpperCase()}</strong></lf-card>`;
  const build = (
    movedToDone: boolean,
    tail: string,
    order: readonly string[],
    note = "First note.",
  ) =>
    leafPage(
      "Card diffs",
      `<h1>Card diffs</h1><lf-board id="board-move"><lf-column id="col-todo" label="Todo">${movedToDone ? "" : movedCard}</lf-column>` +
        `<lf-column id="col-done" label="Done">${movedToDone ? movedCard : ""}</lf-column></lf-board>` +
        `<lf-board id="board-order"><lf-column id="col-list" label="List">${wordsCard(tail)}${order.map(card).join("")}</lf-column></lf-board>`,
    ).replace("</body>", `<footer><p id="note">${note}</p></footer></body>`);

  const served = await serve(build(false, "One line for now.", ["x", "y", "z"]));
  await openPage(page, served.baseUrl);
  await served.publish(
    2,
    build(true, "One line for good.", ["y", "z", "x"]),
    "relocated, reworded, and reordered cards",
  );
  await waitForRevision(page, 2);

  expect(
    (
      await anchors.call("resolved", page, {
        element: "card-words",
        quote: "session delete One line",
      })
    )?.passage,
  ).toBe(true);
  await compareWith(page);
  for (const id of ["card-move", "card-words", "card-x"]) {
    await expect(page.locator(`#${id}`)).toHaveAttribute("data-lf-ins-block", "");
  }
  for (const untouched of ["card-move-note", "card-y", "card-z", "note"]) {
    expect(
      await page.evaluate(
        (id) => document.getElementById(id)!.hasAttribute("data-lf-ins-block"),
        untouched,
      ),
    ).toBe(false);
  }
  await compareWith(page);

  // A third revision keeping v2's cards while changing the footer still marks those earlier widget changes against v1.
  await served.publish(
    3,
    build(true, "One line for good.", ["y", "z", "x"], "Second note."),
    "a note",
  );
  await waitForRevision(page, 3);
  await compareWith(page, 1);
  const marked = page.locator(
    "body > main [data-lf-ins-block], body > footer [data-lf-ins-block]",
  );
  await expect(marked).toHaveCount(4);
  expect(await marked.evaluateAll((blocks) => blocks.map((b) => b.id))).toEqual([
    "card-move",
    "card-words",
    "card-x",
    "note",
  ]);

  // Comparing against a version served under a different Leaf-Runtime refuses the diff and surfaces an error.
  const otherTab = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await openPage(otherTab, served.versionUrl(2));
  await otherTab.route("**/api/view*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "Leaf-Runtime": "0123456789abcdef" },
    });
  });
  await holdRoutes(otherTab, "**/registry.json", async (asked) => {
    await compareWith(otherTab);
    await expect(otherTab.locator(".lf-fp-field leaf-text")).toHaveAttribute(
      "placeholder",
      /v1 not loaded/,
    );
    await asked;
    await (
      await panelMenu(otherTab)
    )
      .locator('.lf-fp-item[data-lf-row="errors"]')
      .click();
    await expect(
      otherTab.locator(`${panelView("errors")} .lf-fp-error-words b`, {
        hasText: "v1 not loaded",
      }),
    ).toHaveCount(1);
    await expect(otherTab.locator("main [data-lf-ins-block]")).toHaveCount(0);
  });
});

test("the thread follows the decision that still stands", async ({ page, serve }) => {
  const served = await serve(
    JOURNEY_V1.replace('<h2 id="notes">', `${SUGGEST_BLOCK}<h2 id="notes">`),
    {
      events: [
        {
          kind: "comment",
          id: "c1",
          author: "user",
          revision: 1,
          text: "does this take downtime?",
        },
      ],
    },
  );
  await openPage(page, served.url);

  await page.getByRole("button", { name: /^Accept the suggested change/ }).click();
  await expectResolved(page, "c1");

  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "sug-fix",
    verb: "decide",
    detail: { outcome: "reject" },
    answered: true,
  });
  await told(page);
  await expect(page.locator("#sug-fix")).toHaveAttribute("data-lf-state", "reject");

  const row = page.locator(`${panelView("threads")} .lf-fp-thread[data-lf-key="c1"]`);
  await expect(row).not.toHaveAttribute("data-lf-resolved", "");
  const notice = page.locator(".lf-fp-joined .lf-thread-news");
  await expectPreviewWords(notice, "1 thread reopened");
  await notice.click();
  await expectResolved(page, "c1", false);

  await openPanelThread(page, "c1");
  await expect(
    page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)"),
  ).toHaveAccessibleName("Resolve thread");

  await focus.call("releaseFocus", page);
  await undo(page);
  await expect(page.locator("#sug-fix")).toHaveAttribute("data-lf-state", "accept");
  await expect(
    page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)"),
  ).toHaveAccessibleName("Reopen");

  await page.locator(".lf-fp-close").click();
  await panelSettled(page, false);
  await expectResolved(page, "c1");

  const history = (await served.readEvents())
    .filter((e) => ["action", "undo", "resolve", "reopen"].includes(e.kind))
    .map((e) =>
      e.kind === "action" ? (e["detail"] as { outcome?: string }).outcome : e.kind,
    );
  expect(history).toEqual(["accept", "reject", "undo"]);
});
