/** Resolving and reopening threads: the immediate response to the press, refusals,
 *  where focus goes, and resolutions made elsewhere. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import {
  appendAgentReply,
  appendComment,
  expectOpenThreads,
  openPanelThread,
  PANEL_THREAD,
  undo,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE, QUESTION_PAGE } from "../../harness/pages.ts";
import { leafPage, LONG_PAGE, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  holdMatching,
  openPage,
  PANEL,
  panelSettled,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  told,
} from "../../harness/waits.ts";
import {
  cardAtRest,
  PANEL_NEWS,
  PANEL_REPLY,
  panelThread,
  SEAT,
  SEATED_QUESTION_PAGE,
  VERDICT_FILES,
} from "./support.ts";

test.use({ watchShifts: false });

const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");
const FILLER = Array.from(
  { length: 30 },
  (_, i) => `<p id='f${i}'>Filler ${i}. ${"Words. ".repeat(30)}</p>`,
).join("");

const ATTACHED_THREAD_PAGE = leafPage(
  "an element and its thread",
  '<h1>Cache review</h1><p id="passage" tabindex="0">The budget note covers latency budgets for the cache.</p>' +
    '<lf-group id="cache-ask" label="Which cache should we keep?"><h2 id="cache-ask-h">Which cache should we keep?</h2>' +
    '<lf-options id="cache"><lf-option id="cache-disk">Keep the disk cache</lf-option>' +
    '<lf-option id="cache-memory">Keep the memory cache</lf-option></lf-options></lf-group>',
);

const REFUSE_JSON = { ok: false, final: true, error: "Please retry." };
const btn = (scope: Page | Locator, name: string, includeHidden = false) =>
  scope.getByRole("button", { name, exact: true, includeHidden });
const panelSettle = (p: Page) =>
  p.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)");
const commentMarker = (p: Page) =>
  p.locator('.lf-margin-marker[data-lf-kinds="comment"]');

async function letGoWithNothingInCardPlace(page: Page): Promise<void> {
  await page.waitForFunction(() => document.activeElement === document.body);
  await expect(page.locator(".lf-anchored-comment-box[data-lf-rest]")).toHaveCount(0);
}

const isFocusIn = (loc: Locator) =>
  loc.evaluate((node) => {
    let active: Element | null = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    for (let at: Node | null = active; at;) {
      if (at === node) return true;
      at = at.parentNode ?? (at instanceof ShadowRoot ? at.host : null);
    }
    return false;
  });
const expectFocusIn = (loc: Locator) => expect.poll(() => isFocusIn(loc)).toBe(true);

async function verdictPage(serve: ServeFixture, title: string, extra = "") {
  const served = await serve(
    leafPage(
      title,
      '<h1>Review the plan</h1><lf-group id="proposal-q" label="Share a visit?">' +
        `<lf-verdict id="proposal">Should these jobs share a visit?</lf-verdict></lf-group>${extra}`,
    ),
    { files: VERDICT_FILES },
  );
  const root = await appendComment(served, "Please combine the jobs.", {
    anchor: { element: "proposal" },
  });
  return { served, root };
}

const WAYS_BACK = ["landing", "seen", "notice", "refusal", "away"] as const;
type WayBack = (typeof WAYS_BACK)[number];
type Gesture = "resolve" | "reopen";
const REOPENED_IN_THE_BOX = new Set<WayBack>(["landing", "notice"]);

interface SettlementSurface {
  enter(): Promise<void>;
  settle(): Promise<void>;
  aside(): Promise<void>;
  away(): Promise<void>;
  returned(): Promise<void>;
  readonly unreachable: ReadonlySet<WayBack>;
}

async function anchoredLongPage(serve: ServeFixture, gesture: Gesture) {
  const served = await serve(LONG_PAGE);
  const root = await appendComment(served, "About this bit.", {
    anchor: { element: "p55", quote: "Paragraph 55." },
  });
  if (gesture === "reopen") {
    await served.appendEvent({ kind: "resolve", author: "user", thread: root });
  }
  return { served, root };
}

async function cardSurface(
  page: Page,
  serve: ServeFixture,
  gesture: Gesture,
): Promise<SettlementSurface> {
  const { served, root } = await anchoredLongPage(serve, gesture);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const card = page.locator(
    `.lf-margin-thread .lf-page-thread[data-lf-thread="${root}"]`,
  );
  const passage = page.locator("#p55");
  return {
    async enter() {
      if (!((await card.count()) > 0 && (await isFocusIn(card)))) {
        await page.keyboard.press("Shift+t");
      }
      await expect(card).toBeFocused();
      await expect(passage).toBeInViewport();
      await scrollSettled(page);
    },
    settle: () => page.keyboard.press("r"),
    aside: () => page.locator("#p54").click(),
    async away() {
      await page.keyboard.press("Home");
      await scrollSettled(page);
      await expect(passage).not.toBeInViewport();
    },
    async returned() {
      await expect(card).toBeFocused();
      await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
    },
    unreachable: new Set(),
  };
}

async function panelSurface(
  page: Page,
  serve: ServeFixture,
  gesture: Gesture,
): Promise<SettlementSurface> {
  const { served, root } = await anchoredLongPage(serve, gesture);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const view = panelThread(page, root);
  return {
    enter: async () => (await openPanelThread(page, root)).focus(),
    settle: () => page.keyboard.press(gesture === "reopen" ? "Shift+r" : "r"),
    async aside() {
      await page.locator("#p55").scrollIntoViewIfNeeded();
      await page.locator("#p54").click();
    },
    async away() {
      await page.locator(".lf-fp-close").click();
      await panelSettled(page, false);
      await page.locator("h1").first().click();
      await expect(page.locator("#p55")).not.toBeInViewport();
    },
    async returned() {
      await expect(view).toBeVisible();
      await expectFocusIn(view);
      await expect(page.locator(".lf-margin-preview")).toBeHidden();
    },
    unreachable: gesture === "reopen" ? REOPENED_IN_THE_BOX : new Set(),
  };
}

async function seatSurface(
  page: Page,
  serve: ServeFixture,
  gesture: Gesture,
): Promise<SettlementSurface> {
  const served = await serve(
    SEATED_QUESTION_PAGE.replace("</main>", `${FILLER}</main>`),
  );
  const root = await appendComment(served, "These jobs can share one visit.", {
    anchor: { element: "jobs" },
  });
  if (gesture === "reopen") {
    await served.appendEvent({ kind: "resolve", author: "user", thread: root });
  }
  await openPage(page, served.url);
  await resized(page, 1920, 900);
  const seat = page.locator(`#jobs ${SEAT}`);
  const seated = seat.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
  const reopen = btn(seated, "Reopen");
  return {
    async enter() {
      if (gesture === "resolve") {
        if (!(await isFocusIn(seated))) await page.keyboard.press("Shift+t");
        await expect(seated).toBeFocused();
      } else if (!(await reopen.isVisible())) {
        await seat.locator(".lf-resolved-summary").click();
      }
    },
    settle: () => (gesture === "resolve" ? page.keyboard.press("r") : reopen.click()),
    aside: () => page.locator("#h").click(),
    async away() {
      await page.locator("#f20").click();
      await page.keyboard.press("End");
      await page.waitForFunction(() => scrollY > 1500);
      await scrollSettled(page);
      await expect(seat).not.toBeInViewport();
    },
    async returned() {
      await expectFocusIn(gesture === "resolve" ? seated : seat);
      await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
      await expect(page.locator(".lf-margin-preview")).toBeHidden();
    },
    unreachable: gesture === "reopen" ? REOPENED_IN_THE_BOX : new Set(),
  };
}

async function readerSurface(
  page: Page,
  serve: ServeFixture,
  gesture: Gesture,
): Promise<SettlementSurface> {
  const companion = path.join(
    REPO_ROOT,
    "examples",
    "developer",
    "feature-gallery.page",
  );
  const reg = JSON.parse(
    fs.readFileSync(path.join(companion, "registry.json"), "utf8"),
  ) as Record<string, unknown>;
  const served = await serve(
    leafPage(
      "Package reader",
      `<h1>Package reader</h1><p id="notes">Announcement notes</p>${FILLER}` +
        '<lf-conversation-workspace id="workspace"></lf-conversation-workspace>',
      { head: '<style>@import url("/page/theme.css");</style>' },
    ),
    {
      files: {
        "page/registry.json": JSON.stringify({
          "lf-conversation-workspace": reg["lf-conversation-workspace"],
        }),
        "page/widgets/lf-conversation-workspace.js": fs.readFileSync(
          path.join(companion, "widgets", "lf-conversation-workspace.js"),
          "utf8",
        ),
        "page/theme.css": fs.readFileSync(path.join(companion, "theme.css"), "utf8"),
      },
      events: [
        {
          id: "channel-question",
          kind: "comment",
          author: "agent",
          revision: 1,
          text:
            'Which channel?\n\n<lf-group id="channel-ask" label="Channel">\n' +
            '<h3 id="channel-ask-h">Channel</h3><lf-options id="channel-options">' +
            '<lf-option id="email">Email</lf-option><lf-option id="chat">Chat</lf-option></lf-options></lf-group>',
        },
        {
          id: "opening",
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Keep it concise.",
        },
        {
          id: "answer",
          kind: "reply",
          author: "agent",
          revision: 1,
          parent: "opening",
          text: "One paragraph.",
        },
      ],
    },
  );
  if (gesture === "reopen") {
    await served.appendEvent({ kind: "resolve", author: "user", thread: "opening" });
  }
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const workspace = page.locator("#workspace");
  await btn(workspace, "Keep it concise.").click();
  const thread = workspace.locator('.lf-page-thread[data-lf-thread="opening"]');
  await expect(thread).toBeVisible();
  return {
    enter: async () => {},
    async settle() {
      await btn(thread, gesture === "resolve" ? "Resolve thread" : "Reopen").focus();
      await page.keyboard.press("Enter");
    },
    aside: () => workspace.locator("h4").first().click(),
    async away() {
      await page.locator("h1").first().click();
      await page.keyboard.press("Home");
      await page.waitForFunction(() => scrollY === 0);
      await scrollSettled(page);
      await expect(workspace).not.toBeInViewport();
    },
    async returned() {
      if (gesture === "resolve")
        await expect(thread).not.toHaveAttribute("data-lf-resolved", "");
      else await expect(thread).toHaveAttribute("data-lf-resolved", "");
      await expectFocusIn(thread);
      await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
    },
    unreachable:
      gesture === "reopen" ? REOPENED_IN_THE_BOX : new Set<WayBack>(["notice"]),
  };
}

test("inline settlement retains focus when its controls are replaced", async ({
  page,
  serve,
}) => {
  const { served, root } = await verdictPage(
    serve,
    "Inline settlement",
    '<label>Another thought <input id="later"></label>',
  );
  await openPage(page, served.url);
  const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
  const destination = thread.locator("leaf-text");
  await expect(destination).toHaveCount(1);
  await btn(thread, "Resolve thread").focus();
  await page.keyboard.press("Enter");
  await roundTrip(page);
  const summary = page.locator("#proposal .lf-resolved-summary");
  await expect(summary).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(btn(thread, "Reopen")).toBeVisible();
  await btn(thread, "Reopen").click();
  await roundTrip(page);
  await expect(destination).toBeFocused();

  const held = await holdMatching(page, () => true);
  try {
    for (const [action, optimistic] of [
      ["Resolve thread", "Reopen"],
      ["Reopen", "Resolve thread"],
    ] as const) {
      if (action === "Reopen") await summary.click();
      await btn(thread, action).click();
      const route = await held.next();
      await expect(btn(thread, optimistic, true)).toBeAttached();
      await page.locator("#later").fill("Keep my later focus here.");
      await route.continue();
      await roundTrip(page);
      await expect(page.locator("#later")).toBeFocused();
    }
  } finally {
    await held.release();
  }
});

test("a thread resolved among others folds into the closed Resolved section at once", async ({
  page,
  serve,
}) => {
  const served = await serve(SEATED_QUESTION_PAGE);
  const comment = (text: string) =>
    appendComment(served, text, { anchor: { element: "jobs" } });
  await comment("Check the earlier job's timing.");
  const root = await comment("These jobs can share one visit.");
  await comment("Check the later job's timing.");
  await served.appendEvent({
    kind: "resolve",
    author: "user",
    thread: await comment("The access arrangements are settled."),
  });
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const thread = page.locator(`#jobs .lf-page-thread[data-lf-thread="${root}"]`);
  const fold = page.locator("#jobs details.lf-resolved-threads");
  const summary = fold.locator("> .lf-resolved-summary");
  const resolve = async () => {
    await btn(thread, "Resolve thread").focus();
    await page.keyboard.press("Enter");
    await expect(
      fold.locator(`> .lf-page-thread[data-lf-thread="${root}"][data-lf-resolved]`),
    ).toHaveCount(1);
    await expect(thread).toBeHidden();
    await expect(summary).toBeFocused();
    await expect(summary).toContainText("Resolved · 2 · ");
    await expect(summary).toContainText("These jobs can share one visit");
  };

  const held = await holdMatching(page, () => true);
  try {
    await resolve();
    await (await held.next()).fulfill({ json: REFUSE_JSON });
    await expectFocusIn(thread);
    await expect(btn(thread, "Resolve thread")).toBeEnabled();
  } finally {
    await held.release();
  }

  await sending(page, "the resolution", resolve);
  await expectOpenThreads(page, 2);
  await undo(page);
  await expect(btn(thread, "Resolve thread")).toBeVisible();
  await expectFocusIn(thread);
});

test("a thread resolved while the user writes folds onto its summary", async ({
  page,
  serve,
}) => {
  const { served, root } = await verdictPage(serve, "Settled while writing");
  await openPage(page, served.url);
  const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
  await thread.locator("leaf-text").click();
  await page.keyboard.type("Thinking it over");
  await served.appendEvent({
    kind: "resolve",
    author: "agent",
    agent: "Claude",
    thread: root,
  });
  await told(page);
  await thread.locator(".lf-thread-news").click();
  await expect(thread.getByRole("button", { name: "Reopen" })).toBeVisible();
  await page.keyboard.press("Escape");
  const summary = page.locator("#proposal .lf-resolved-summary");
  await expect(summary).toBeFocused();
  await served.appendEvent({ kind: "reopen", author: "user", thread: root });
  await told(page);
  await expect(summary).toHaveCount(0);
  await expect(thread).toBeFocused();
});

test("resolve acknowledges the press and recovers a refusal", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  const root = await appendComment(
    served,
    "Check whether these jobs can share one visit.",
    {
      anchor: { element: "bracket" },
    },
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await commentMarker(page).click();
  let thread = page.locator(".lf-margin-thread");
  let resolve = btn(thread, "Resolve thread");
  await expect(resolve).toBeVisible();
  await resolve.scrollIntoViewIfNeeded();
  const entries = await page.evaluate(() => history.length);
  const held = await holdMatching(page, () => true);
  try {
    await resolve.click();
    const first = await held.next();
    await expectOpenThreads(page, 0);
    await expect(thread.getByRole("button", { name: "Resolve thread" })).toHaveCount(0);
    await letGoWithNothingInCardPlace(page);
    expect((await served.readEvents()).some((e) => e.kind === "resolve")).toBe(false);

    await first.fulfill({ json: REFUSE_JSON });
    await expectOpenThreads(page, 1);
    thread = page.locator(".lf-margin-thread");
    await expect(thread.locator(".lf-page-thread")).toBeFocused();
    expect(await page.evaluate(() => history.length)).toBe(entries);
    resolve = btn(thread, "Resolve thread");
    await expect(resolve).toBeEnabled();
    await expect(resolve).not.toHaveAttribute("aria-keyshortcuts", /.*x.*/);
    await resolve.focus();
    await page.keyboard.press("Enter");
    const second = await held.next();
    await expectOpenThreads(page, 0);
    await second.continue();
  } finally {
    await held.release();
  }
  await roundTrip(page);
  expect(
    (await served.readEvents())
      .filter((e) => e.kind === "resolve")
      .map((e) => e["thread"]),
  ).toEqual([root]);
  await expect(page.locator(PANEL)).not.toHaveAttribute("data-lf-open", /./);
  await letGoWithNothingInCardPlace(page);
});

for (const [label, makeSurface, gesture] of [
  ["card_surface", cardSurface, "resolve"],
  ["panel_surface", panelSurface, "resolve"],
  ["panel_surface", panelSurface, "reopen"],
  ["seat_surface", seatSurface, "resolve"],
  ["seat_surface", seatSurface, "reopen"],
  ["reader_surface", readerSurface, "resolve"],
  ["reader_surface", readerSurface, "reopen"],
] as const) {
  test(`every way back from a settlement returns the user where they made it (${label} ${gesture})`, async ({
    page,
    serve,
  }) => {
    const s = await makeSurface(page, serve, gesture);
    const before = await threadReading.call("openThreadCount", page);
    expect(before).not.toBeNull();
    const after = gesture === "resolve" ? before! - 1 : before! + 1;

    for (const way of WAYS_BACK) {
      if (s.unreachable.has(way)) continue;
      await test.step(way, async () => {
        await s.enter();
        if (way === "refusal") {
          const held = await holdMatching(page, () => true);
          try {
            await s.settle();
            await (await held.next()).fulfill({ json: REFUSE_JSON });
          } finally {
            await held.release();
          }
        } else {
          await sending(page, `the ${gesture}`, () => s.settle());
          await expectOpenThreads(page, after);
          if (way === "seen") await s.aside();
          else if (way === "away") await s.away();
          if (way === "notice") {
            await sending(page, "the notice's Undo", () =>
              page.locator(".lf-fp-field .lf-compose-press").click(),
            );
          } else {
            await undo(page);
          }
        }
        await roundTrip(page);
        await expectOpenThreads(page, before!);
        await s.returned();
      });
    }
  });
}

test("resolving one of two threads leaves the user in the card", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  for (const text of [
    "Check whether these jobs can share one visit.",
    "And whether the second visit needs a permit.",
  ]) {
    await appendComment(served, text, { anchor: { element: "bracket" } });
  }
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await commentMarker(page).click();
  const card = page.locator(".lf-margin-preview");
  const resolve = btn(card, "Resolve thread");
  await expect(resolve).toBeVisible();
  await resolve.focus();
  await sending(page, "the resolve", () => page.keyboard.press("Enter"));
  await expectOpenThreads(page, 1);
  await expect(card).toBeVisible();
  await expect(resolve).toBeVisible();
  const focus = await page.evaluate(() => ({
    inCard: Boolean(
      document.getElementById("lf-margin-preview")?.contains(document.activeElement),
    ),
    on: document.activeElement?.outerHTML.slice(0, 80),
  }));
  expect(focus.inCard, JSON.stringify(focus)).toBe(true);
});

test("resolve in a card moves on to the next thread at its passage", async ({
  page,
  serve,
}) => {
  const said = [
    "First: can these jobs share one visit?",
    "Second: does the second visit need a permit?",
    "Third: who holds the keys?",
  ] as const;
  const served = await serve(QUESTION_PAGE);
  for (const text of said)
    await appendComment(served, text, { anchor: { element: "bracket" } });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const card = page.locator(".lf-margin-preview");
  const pos = card.locator(".lf-margin-preview-position");
  const thread = card.locator(".lf-page-thread");
  await commentMarker(page).focus();
  await page.keyboard.press("Enter");
  await expect(thread).toBeFocused();
  await card.getByRole("button", { name: "Next thread" }).focus();
  await page.keyboard.press("Enter");
  await expect(pos).toHaveText("2 of 3");
  await expect(thread).toBeFocused();
  await scrollSettled(page);
  const scrolled = await page.evaluate(() => scrollY);

  await sending(page, "the resolve", () => page.keyboard.press("r"));
  await expect(pos).toHaveText("2 of 2");
  await expect(card).toContainText(said[2]);
  await expect(thread).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(scrolled);

  await undo(page);
  await expect(pos).toHaveText("2 of 3");
  await expect(card).toContainText(said[1]);
  await expect(thread).toBeFocused();

  await card.getByRole("button", { name: "Next thread" }).click();
  await expect(pos).toHaveText("3 of 3");
  await sending(page, "the second resolve", () => btn(card, "Resolve thread").click());
  await expect(pos).toHaveText("2 of 2");
  await expect(card).toContainText(said[1]);
  await expect(thread).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(scrolled);
});

test("resolve in a card moves on across the passages of its target", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await appendComment(served, "Is one mount enough?", {
    anchor: { element: "mounts-p" },
  });
  await appendComment(served, "Which January?", {
    anchor: { element: "mounts-p", quote: "January" },
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const card = page.locator(".lf-margin-preview");
  const thread = card.locator(".lf-page-thread");
  await page.keyboard.press("t");
  await expect(card).toContainText("Is one mount enough?");
  await expect(thread).toBeFocused();
  await scrollSettled(page);
  const scrolled = await page.evaluate(() => scrollY);

  await sending(page, "the resolve", () => page.keyboard.press("r"));
  await expect(card).toContainText("Which January?");
  await expect(thread).toBeFocused();
  expect(
    await card
      .locator(".lf-margin-preview-card")
      .evaluate((el) => getComputedStyle(el, "::after").outlineStyle),
  ).toBe("solid");
  expect(await page.evaluate(() => scrollY)).toBe(scrolled);
});

test("a card repaint keeps the user on the control they reached", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  const root = await appendComment(
    served,
    "Check whether these jobs can share one visit.",
    {
      anchor: { element: "bracket" },
    },
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.evaluate(() => {
    const insertBefore = Node.prototype.insertBefore;
    Node.prototype.insertBefore = function <T extends Node>(
      this: Node,
      node: T,
      before: Node | null,
    ): T {
      if (
        this instanceof Element &&
        this.matches(".lf-margin-preview-list") &&
        node instanceof Element &&
        node.matches(".lf-margin-thread")
      ) {
        Object.assign(window, {
          __lfDetachedThread: Boolean(node.querySelector(".lf-page-thread")),
        });
      }
      return insertBefore.call(this, node, before) as T;
    };
  });
  await commentMarker(page).click();
  expect(await page.evaluate(() => Reflect.get(window, "__lfDetachedThread"))).toBe(
    true,
  );
  const card = page.locator(".lf-margin-thread");
  const resolve = btn(card, "Resolve thread");
  await expect(resolve).toBeVisible();
  await resolve.focus();
  await expect(resolve).toBeFocused();
  await appendAgentReply(served, root, "Both jobs fit one visit.");
  await told(page);
  await expect(card).toContainText("Both jobs fit one visit.");
  await expect(resolve).toBeFocused();
  await sending(page, "the resolve the repaint could have unseated", () =>
    page.keyboard.press("Enter"),
  );
  expect(
    (await served.readEvents())
      .filter((e) => e.kind === "resolve")
      .map((e) => e["thread"]),
  ).toEqual([root]);
});

test("a settlement in flight leaves its opposite live", async ({ page, serve }) => {
  const served = await serve(SEATED_QUESTION_PAGE);
  const root = await appendComment(
    served,
    "Resolve this and change my mind before the page answers.",
    { anchor: { element: "jobs" } },
  );
  await openPage(page, served.url);
  await resized(page, 1920, 900);
  const inline = page.locator(`#jobs .lf-page-thread[data-lf-thread="${root}"]`);
  const held = await holdMatching(page, () => true);
  let resolve!: Locator;
  try {
    await btn(inline, "Resolve thread").click();
    const first = await held.next();
    await page.locator("#jobs .lf-resolved-summary").click();
    const reopen = btn(inline, "Reopen");
    await expect(reopen).toBeEnabled();
    await expect(reopen).not.toHaveAttribute("aria-busy", "true");
    await reopen.click();
    resolve = btn(inline, "Resolve thread");
    await expect(resolve).toBeEnabled();
    await expect(resolve).not.toHaveAttribute("aria-busy", "true");
    expect(held.pending).toBe(0);
    await first.continue();
    await (await held.next()).continue();
  } finally {
    await held.release();
  }
  await roundTrip(page);
  expect(
    (await served.readEvents()).filter((e) => e["thread"] === root).map((e) => e.kind),
  ).toEqual(["resolve", "reopen"]);
  await expect(resolve).toBeVisible();
});

test("taking back a resolve is the user's own gesture", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "Keep the discussion here.");
  await appendAgentReply(served, root, "An answer.");
  await openPage(page, served.url);
  await openPanelThread(page, root);
  await sending(page, "the resolve", () => panelSettle(page).click());
  await expectOpenThreads(page, 0);
  await undo(page);
  await told(page);
  await expectOpenThreads(page, 1);
  await expect(page.locator(PANEL_NEWS)).toBeHidden();
});

test("a resolved thread can be reopened", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE, { comments: 18 });
  const comment = String(
    (await served.readEvents()).find((e) => e.kind === "comment")!["id"],
  );
  await openPage(page, served.url);
  await openPanelThread(page, comment);
  const settle = panelSettle(page);
  await sending(page, "the resolve", () => settle.click());
  await expectOpenThreads(page, 17);
  const view = await openPanelThread(page, comment);
  await expect(settle).toHaveAccessibleName("Reopen");
  await sending(page, "the reopen", () => settle.click());
  await expect(view).toBeVisible();
  await expect(settle).toHaveAccessibleName("Resolve thread");
  const reply = page.locator(PANEL_REPLY);
  await expect(reply).toBeFocused();
  await page.keyboard.type("Back to this.");
  await expect(reply).toHaveJSProperty("value", "Back to this.");
  await expectOpenThreads(page, 18);
  expect((await served.readEvents()).at(-1)?.kind).toBe("reopen");
});

async function openResolvedLong(page: Page, serve: ServeFixture) {
  const served = await serve(LONG_PAGE, { comments: 1 });
  const root = String(
    (await served.readEvents()).find((e) => e.kind === "comment")!["id"],
  );
  await served.appendEvent({ kind: "resolve", author: "user", thread: root });
  await openPage(page, served.url);
  await expectOpenThreads(page, 0);
  return { served, root };
}

test("a reply in a resolved thread reopens it", async ({ page, serve }) => {
  const { served, root } = await openResolvedLong(page, serve);
  await openPanelThread(page, root);
  await expect(panelSettle(page)).toHaveAccessibleName("Reopen");
  await page.locator(PANEL_REPLY).click();
  await page.keyboard.type("One more thing.");
  await sending(page, "the reply", () => page.keyboard.press("Enter"));
  await expect(panelSettle(page)).toHaveAccessibleName("Resolve thread");
  await expectOpenThreads(page, 1);
  expect((await served.readEvents()).at(-1)?.kind).toBe("reply");
});

test("a reply in a seat's resolved thread reopens it", async ({ page, serve }) => {
  const served = await serve(SEATED_QUESTION_PAGE);
  const root = await appendComment(served, "Is the retry budget per job?", {
    anchor: { element: "jobs" },
  });
  await served.appendEvent({ kind: "resolve", author: "user", thread: root });
  await openPage(page, served.url);
  await resized(page, 1920, 900);
  await page.locator("#jobs .lf-resolved-summary").click();
  const thread = page.locator(`#jobs .lf-page-thread[data-lf-thread="${root}"]`);
  const folded = page.locator(
    `#jobs .lf-resolved-threads .lf-page-thread[data-lf-thread="${root}"]`,
  );
  const box = folded.locator(
    ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text",
  );
  await expect(box).toBeVisible();
  await expect(box).toHaveAttribute("placeholder", /^Reply to reopen/);
  await box.click();
  await page.keyboard.type("Per attempt, then.");
  await rendered(page);
  await expect(folded).toBeVisible();
  await expect(box).toBeFocused();
  await sending(page, "the reply", () => page.keyboard.press("Enter"));
  await expect(thread).not.toHaveAttribute("data-lf-resolved", "");
  await expect(folded).toHaveCount(0);
  await expect(
    thread.locator(".lf-msg", { hasText: "Per attempt, then." }),
  ).toBeVisible();
  expect((await served.readEvents()).at(-1)?.kind).toBe("reply");
});

test("a late reply reopens its resolved thread", async ({ page, serve }) => {
  const { served, root } = await openResolvedLong(page, serve);
  await appendAgentReply(served, root, "This arrived after resolution.", {
    responds: root,
  });
  await told(page);
  await expectOpenThreads(page, 1);
  const view = await openPanelThread(page, root);
  await expect(view.locator(".lf-msg[data-lf-author=agent]")).toBeVisible();
  await expect(panelSettle(page)).toHaveAccessibleName("Resolve thread");
  await page.reload();
  await told(page);
  await expectOpenThreads(page, 1);
});

for (const arrival of ["walk", "focus"] as const) {
  test(`r settles the thread shown for the element the user stands on (${arrival})`, async ({
    page,
    serve,
  }) => {
    const section = arrival === "walk" ? "cache-ask" : "passage";
    const served = await serve(ATTACHED_THREAD_PAGE);
    const root = await appendComment(served, "The disk cache costs more.", {
      anchor: { element: section },
    });
    await appendAgentReply(served, root, "Noted.", { responds: root });
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const element = page.locator(`#${section}`);
    const card = page.locator(".lf-margin-preview");

    const arrive = async () => {
      if (arrival === "walk") await page.keyboard.press("q");
      else {
        await page.keyboard.press("Shift");
        await element.focus();
      }
      await expect(element).toBeFocused();
      await expect(
        card.locator(`.lf-page-thread[data-lf-thread="${root}"]`),
      ).toBeVisible();
    };

    await arrive();
    await page.locator(".lf-fp-icon").focus();
    await page.keyboard.press("r");
    await rendered(page);
    await expect(card).toBeVisible();
    expect((await served.readEvents()).at(-1)?.kind).not.toBe("resolve");
    await arrive();
    await sending(page, "the resolve", () => page.keyboard.press("r"));
    await expectOpenThreads(page, 0);
    expect((await served.readEvents()).at(-1)?.kind).toBe("resolve");
    await expect(card).toBeHidden();
    await expect(element).toBeFocused();
  });
}

test("r leaves a thread the user scrolled away from", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await appendComment(served, "Does this paragraph need a source?", {
    anchor: { element: "p2" },
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await commentMarker(page).click();
  const card = page.locator(".lf-margin-preview");
  const thread = card.locator(".lf-page-thread");
  await expect(card.locator("leaf-text")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(thread).toBeFocused();

  const scroll = async (down: boolean) => {
    await page.mouse.move(700, 450);
    await page.mouse.wheel(0, down ? 3000 : -3000);
    await page.waitForFunction((d) => (d ? scrollY > 2000 : scrollY === 0), down);
    await scrollSettled(page);
    await rendered(page);
  };

  await scroll(true);
  await expect(thread).not.toBeInViewport();
  await page.keyboard.press("r");
  await rendered(page);
  await expect(card).toBeAttached();
  await expect(card).not.toHaveAttribute("hidden", "");
  await expect(thread).not.toBeFocused();
  expect((await served.readEvents()).at(-1)?.kind).not.toBe("resolve");

  await scroll(false);
  await expect(thread).toBeInViewport();
  await sending(page, "the resolve", () => page.keyboard.press("r"));
  await expectOpenThreads(page, 0);
  await expect(card).toBeHidden();
});

// The agent asks on a passage, the user answers in the card, and the agent's last word
// and its resolve reach the page in one reading.
const LAST_WORD = "Built. One thing the plan missed is fixed too.";
async function answeredInCard(page: Page, serve: ServeFixture) {
  const served = await serve(ATTACHED_THREAD_PAGE);
  const root = await appendComment(served, "Shall I build this?", {
    author: "agent",
    anchor: { element: "passage", quote: "latency budgets" },
  });
  await openPage(page, served.url);
  await commentMarker(page).click();
  const card = page.locator(".lf-margin-preview");
  await card.locator(".lf-thread-reply leaf-text").click();
  await page.keyboard.type("Yes, build it.");
  await sending(page, "the go-ahead", () => page.keyboard.press("ControlOrMeta+Enter"));
  await expect(card).toContainText("Yes, build it.");
  return async () => {
    await appendAgentReply(served, root, LAST_WORD);
    await served.appendEvent({
      kind: "resolve",
      author: "agent",
      agent: "Codex",
      session: "playwright-summary",
      thread: root,
    });
    await told(page);
    await rendered(page);
    // A closing card still shows its words as it fades.
    await cardAtRest(page);
  };
}

test("an answer the agent resolves with stays open to read", async ({
  page,
  serve,
}) => {
  const answerAndResolve = await answeredInCard(page, serve);
  await answerAndResolve();
  const shown = page
    .locator(".lf-msg-text")
    .filter({ hasText: LAST_WORD, visible: true });
  expect(await shown.count(), "the answer is on screen").toBe(1);
});

test("an answer the agent resolves with leaves a comment being typed elsewhere alone", async ({
  page,
  serve,
}) => {
  const answerAndResolve = await answeredInCard(page, serve);
  await page.locator(".lf-margin-preview .lf-msg-text").first().click();
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+C");
  const field = page.locator('.lf-fp-field leaf-text[name="comment"]');
  await expect(field).toBeFocused();
  await page.keyboard.type("One more ");
  await expect(page.locator(".lf-margin-preview")).toContainText("Shall I build this?");
  await answerAndResolve();
  await page.keyboard.type("thing");
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", "One more thing");
});
