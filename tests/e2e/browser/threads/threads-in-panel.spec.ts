/** Where a thread about a passage opens: beside its passage as a card, or in the
 *  floating panel once the user chose the panel with a card's Open in panel, until the
 *  panel's Show on page chooses cards again. */
import type { Locator, Page } from "playwright/test";
import type * as ThreadsInPanel from "../../../../dev/in_page/threads_in_panel.ts";
import type * as Focus from "../../../in_page/focus.ts";
import {
  appendAgentReply,
  appendComment,
  openPanelThread,
  openThreads,
  PANEL_THREAD,
  pressKeys,
  undo,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import {
  compose,
  marginsLaidOut,
  openPage,
  PANEL,
  panelSettled,
  panelTab,
  panelView,
  rendered,
  resized,
  scrollSettled,
  sending,
  told,
  waitUntilReady,
  wordPoint,
} from "../../harness/waits.ts";
import {
  appendEdit,
  marginCard,
  markerFor,
  PANEL_NEWS,
  PANEL_REPLY,
  panelThread,
  SEAT,
  SEAT_FILLER,
  SEAT_WORDS,
  SEATED_QUESTION_PAGE,
  summarizeThread,
  waitNavIdle,
} from "./support.ts";
import { widgetFiles } from "../../harness/widget-fixture.ts";

test.use({ watchShifts: false });

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const threadsInPanel = inPage<typeof ThreadsInPanel>("dev/in_page/threads_in_panel.js");

const FILLER = Array.from(
  { length: 40 },
  (_, n) => `<p>Filler paragraph ${n}.</p>`,
).join("");
const SECTIONS = ["near", "mid", "far"] as const;
type Section = (typeof SECTIONS)[number];

interface NavWindow extends Window {
  __beforeView?: Element | null;
  __beforeHistory?: number;
  __historyCalls?: [string, string][];
  __viewAnimations?: unknown[];
  __replacedUrls?: string[];
}

const openInPanelBtn = (p: Page) =>
  p
    .locator(".lf-margin-preview")
    .getByRole("button", { name: "Open in panel", exact: true });
const showOnPageBtn = (p: Page) =>
  p.locator(PANEL).getByRole("button", { name: "Show on page", exact: true });
const threadRowLoc = (p: Page, key: string) =>
  p.locator(`${panelView("threads")} .lf-fp-thread[data-lf-key="${key}"]`);

async function threadsPage(serve: ServeFixture) {
  const html = `<h1>Where threads open</h1>${SECTIONS.map(
    (s) => `<section id=${s}><p>The question about the ${s} section.</p></section>`,
  ).join(FILLER)}${FILLER}`;
  const served = await serve(leafPage("Where threads open", html));
  const roots = {} as Record<Section, string>;
  for (const s of SECTIONS) {
    roots[s] = await appendComment(served, `About ${s}?`, {
      anchor: { element: s, quote: `question about the ${s}` },
    });
  }
  return { served, roots };
}

const noPanelThread = (p: Page) => expect(p.locator(PANEL_THREAD)).toHaveCount(0);

async function openThreadsPage(page: Page, serve: ServeFixture, w = 1440, h = 900) {
  const { served, roots } = await threadsPage(serve);
  await openPage(page, served.url);
  await resized(page, w, h);
  return { served, roots };
}

const seatedTaskPage = (serve: ServeFixture) =>
  serve(
    leafPage(
      "seat",
      `<h1 id="h">Three jobs</h1>${SEAT_FILLER}<lf-test-plan id="hub" label="Before the frost">` +
        '<lf-test-task id="jobs" status="active" talk><strong>Which jobs are worth starting?</strong> ' +
        `The mounts came down in January.</lf-test-task></lf-test-plan>${SEAT_FILLER}`,
    ),
  );

async function leaveHalfWritten(page: Page): Promise<void> {
  await compose(page, "p:text-is('Filler paragraph 5.') >> nth=0");
  await writeField(page.locator(".lf-response-control"), "Half a comment");
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-response-control")).toHaveCount(0);
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await scrollSettled(page);
  await page.locator("h1").click();
}

test("Open in panel and Show on page choose where threads open across reload", async ({
  page,
  serve,
}) => {
  const { roots } = await openThreadsPage(page, serve);
  const cards = page.locator(".lf-margin-preview");
  const card = (s: Section) => marginCard(page, roots[s]);
  const view = (s: Section) => panelThread(page, roots[s]);

  await page.keyboard.press("t");
  await expect(card("near")).toBeFocused();
  await openInPanelBtn(page).click();
  await expect(view("near")).toBeFocused();
  await expect(cards).toBeHidden();

  await page.keyboard.press("t");
  await expect(view("mid")).toBeFocused();
  await expect(cards).toBeHidden();
  await scrollSettled(page);
  const words = page.locator("#mid p");
  await expect(words).toBeInViewport();
  const [wb, vb] = [(await words.boundingBox())!, (await view("mid").boundingBox())!];
  expect(wb.y + wb.height).toBeLessThanOrEqual(vb.y);

  await page.locator("#far").scrollIntoViewIfNeeded();
  await scrollSettled(page);
  const before = await page.evaluate(() => scrollY);
  const pt = await wordPoint(page.locator("#far p"), "question");
  await page.mouse.click(pt.x, pt.y);
  await expect(view("far")).toBeVisible();
  await expect(cards).toBeHidden();
  await scrollSettled(page);
  expect(await page.evaluate(() => scrollY)).toBe(before);

  await pressKeys(page, "Escape", "Escape");
  await openThreads(page);
  await threadRowLoc(page, roots.near).click();
  await expect(view("near")).toBeVisible();
  await expect(cards).toBeHidden();

  await page.reload();
  await waitUntilReady(page);
  await expect(page.locator(PANEL_REPLY)).toBeFocused();
  await pressKeys(page, "Escape", "t");
  await expect(page.locator(PANEL_THREAD)).toBeFocused();
  await expect(cards).toBeHidden();

  const shown = await page.locator(PANEL_THREAD).getAttribute("data-lf-thread");
  expect(shown).toBeTruthy();
  await showOnPageBtn(page).click();
  await expect(marginCard(page, shown!)).toBeVisible();
  await noPanelThread(page);
  await page.keyboard.press("t");
  await expect(cards.locator(".lf-page-thread")).toBeFocused();
  const walked = await cards.locator(".lf-page-thread").getAttribute("data-lf-thread");
  expect(walked).toBeTruthy();
  expect(walked).not.toBe(shown);

  await page.keyboard.press("p");
  await expect(panelThread(page, walked!)).toBeFocused();
  await expect(cards).toBeHidden();
  await page.keyboard.press("p");
  await expect(marginCard(page, walked!)).toBeFocused();
  await noPanelThread(page);
});

test("a narrow window puts threads in the panel and keeps the choice", async ({
  page,
  serve,
}) => {
  const { roots } = await openThreadsPage(page, serve, 600, 900);
  const view = (s: Section) => panelThread(page, roots[s]);
  await page.keyboard.press("t");
  await expect(view("near")).toBeFocused();
  await showOnPageBtn(page).click();
  await expect(view("near")).toBeVisible();
  await page.keyboard.press("Escape");
  await noPanelThread(page);
  await resized(page, 1440, 900);
  await page.keyboard.press("t");
  await expect(marginCard(page, roots.near)).toBeFocused();

  await openInPanelBtn(page).click();
  await expect(view("near")).toBeVisible();
  await resized(page, 600, 900);
  await showOnPageBtn(page).click();
  await expect(view("near")).toBeVisible();
  await page.keyboard.press("t");
  await expect(view("mid")).toBeFocused();
  await resized(page, 1440, 900);
  await expect(view("mid")).toBeVisible();
  await expect(page.locator(".lf-margin-preview")).toBeHidden();
});

test("resuming a reply the panel holds for a narrow window leaves it owed back", async ({
  page,
  serve,
}) => {
  const { roots } = await openThreadsPage(page, serve, 600, 900);
  await page.keyboard.press("t");
  await expect(panelThread(page, roots.near)).toBeFocused();
  const reply = page.locator(PANEL_REPLY);
  await writeField(reply, "Half a thought");
  await page.keyboard.press("Escape");
  await expect(reply).not.toBeFocused();
  await pressKeys(page, "g", "i");
  await expect(reply).toBeFocused();
  await focusInPage.call("releaseFocus", page);
  await resized(page, 1440, 900);
  await expect(
    marginCard(page, roots.near).locator(".lf-thread-reply leaf-text"),
  ).toHaveJSProperty("value", "Half a thought");
  await noPanelThread(page);
});

test("a walk into the panel draws the widget part its thread is on", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Items",
      "<h1>Items</h1><div style='height:1200px'></div>" +
        "<lf-items id='items'></lf-items><div style='height:1600px'></div>",
    ),
    {
      files: widgetFiles(
        "lf-items",
        {
          description: "Items drawn one at a time, each part addressed by item/part.",
          attributes: { properties: {}, required: ["id"] },
          content: "empty",
          example: '<lf-items id="items"></lf-items>',
        },
        "reveal-items",
      ),
    },
  );
  const root = await appendComment(served, "About item b?", {
    anchor: { element: "items", item: "b/2" },
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await threadsInPanel.call("choose", page);
  await page.keyboard.press("t");
  await expect(panelThread(page, root)).toBeFocused();
  await expect(page.locator('#items [data-item="b"][data-part="2"]')).toHaveCount(1);
});

test("undo returns a seated thread where the user chose", async ({ page, serve }) => {
  const filler = Array.from(
    { length: 12 },
    (_, n) => `<p>Filler ${n}. ${"Words. ".repeat(30)}</p>`,
  ).join("");
  const served = await serve(
    SEATED_QUESTION_PAGE.replace("</main>", `${filler}</main>`),
  );
  const seated = await appendComment(served, "These jobs can share one visit.", {
    anchor: { element: "jobs" },
  });
  await appendComment(served, "Is the plan ready?");
  await openPage(page, served.url);
  await resized(page, 1920, 900);
  const view = await openPanelThread(page, seated);
  await expect(page.locator(`#jobs ${SEAT} .lf-page-thread`)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(view).toBeFocused();
  await sending(page, "the resolve", () => page.keyboard.press("r"));
  await expect(view).toHaveCount(0);
  await undo(page);
  await expect(view).toBeFocused();
});

test("a click on either switch offers its way back", async ({ page, serve }) => {
  const { roots } = await openThreadsPage(page, serve);
  const card = marginCard(page, roots.near);
  const view = panelThread(page, roots.near);
  const back = page.locator(".lf-fp-field .lf-compose-press");

  await page.keyboard.press("t");
  await expect(card).toBeFocused();
  await openInPanelBtn(page).click();
  await expect(view).toBeFocused();
  await expect(back).toContainText("Show on page");
  await back.click();
  await expect(card).toBeFocused();
  await expect(back).toContainText("Open in panel");
  await back.click();
  await expect(view).toBeFocused();

  await showOnPageBtn(page).click();
  await expect(card).toBeFocused();
  await expect(back).toContainText("Open in panel");
  await back.click();
  await expect(view).toBeFocused();
  await expect(page.locator(".lf-margin-preview")).toBeHidden();
  await page.keyboard.press("t");
  await expect(panelThread(page, roots.mid)).toBeFocused();
});

test("a press or send on words the panel opens over brings them clear", async ({
  page,
  serve,
}) => {
  const { roots } = await openThreadsPage(page, serve);
  await threadsInPanel.call("choose", page);
  const words = page.locator("#mid p");
  await words.evaluate((p) =>
    scrollBy({
      top: p.getBoundingClientRect().top - innerHeight + 90,
      behavior: "instant",
    }),
  );
  await scrollSettled(page);
  const pt = await wordPoint(words, "question");
  await page.mouse.click(pt.x, pt.y);
  const view = panelThread(page, roots.mid);
  await expect(view).toBeVisible();
  await scrollSettled(page);
  const box = (await words.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual((await view.boundingBox())!.y + 1);

  await pressKeys(page, "Escape", "Escape");
  await noPanelThread(page);
  const low = page.locator("p:text-is('Filler paragraph 10.')").first();
  await low.evaluate((p) =>
    scrollBy({
      top: p.getBoundingClientRect().top - innerHeight + 90,
      behavior: "instant",
    }),
  );
  await scrollSettled(page);
  await compose(page, "p:text-is('Filler paragraph 10.') >> nth=0");
  await writeField(page.locator(".lf-response-control"), "Low passage note");
  await sending(page, "the comment", () => page.keyboard.press("ControlOrMeta+Enter"));
  await expect(page.locator(PANEL_THREAD)).toBeVisible();
  await scrollSettled(page);
  const lowBox = (await low.boundingBox())!;
  expect(lowBox.y + lowBox.height).toBeLessThanOrEqual(
    (await page.locator(".lf-fp-card").boundingBox())!.y + 1,
  );
});

test("p moves a thread whose reply holds words the user left", async ({
  page,
  serve,
}) => {
  const { roots } = await openThreadsPage(page, serve);
  const card = marginCard(page, roots.near);
  const view = panelThread(page, roots.near);
  await page.keyboard.press("t");
  await expect(card).toBeFocused();
  const reply = card.locator(".lf-thread-reply leaf-text");
  await reply.click();
  await page.keyboard.type("Halfway through a reply");
  await page.keyboard.press("Escape");
  await expect(card).toBeFocused();

  await page.keyboard.press("p");
  await expect(view).toBeFocused();
  await page.keyboard.press("p");
  await expect(card).toBeFocused();
  await expect(reply).toHaveJSProperty("value", "Halfway through a reply");
});

test("moving a thread while writing carries words, selection, and undo history both ways", async ({
  page,
  serve,
}) => {
  const { roots } = await openThreadsPage(page, serve);
  const panelReply = page.locator(PANEL_REPLY);
  const selOf = (loc: Locator) =>
    loc.evaluate((f) => [
      (f as HTMLInputElement).selectionStart,
      (f as HTMLInputElement).selectionEnd,
    ]);
  const valOf = (loc: Locator) => loc.evaluate((f) => (f as HTMLInputElement).value);

  await test.step("Open in panel carries words, selection, and undo history from a card", async () => {
    const card = marginCard(page, roots.near);
    await page.keyboard.press("t");
    await expect(card).toBeFocused();
    await card.locator(".lf-thread-reply leaf-text").click();
    await page.keyboard.type("Halfway through a reply");
    await pressKeys(page, "Shift+ArrowLeft", "Shift+ArrowLeft", "Shift+ArrowLeft");
    await openInPanelBtn(page).click();
    await expect(panelReply).toBeFocused();
    await expect(panelReply).toHaveJSProperty("value", "Halfway through a reply");
    expect(await selOf(panelReply)).toEqual([20, 23]);
    await page.keyboard.press("ControlOrMeta+z");
    expect(await valOf(panelReply)).not.toBe("Halfway through a reply");
  });

  await test.step("Show on page carries words, selection, and undo history back to the card", async () => {
    await pressKeys(page, "Escape", "t");
    await expect(panelThread(page, roots.mid)).toBeFocused();
    await panelReply.click();
    await page.keyboard.type("Written in the panel");
    for (let i = 0; i < 5; i += 1) await page.keyboard.press("Shift+ArrowLeft");
    await showOnPageBtn(page).click();
    const reply = marginCard(page, roots.mid).locator(".lf-thread-reply leaf-text");
    await expect(reply).toHaveJSProperty("value", "Written in the panel");
    expect(await selOf(reply)).toEqual([15, 20]);
    await expect(reply).toBeFocused();
    await page.keyboard.press("ControlOrMeta+z");
    expect(await valOf(reply)).not.toBe("Written in the panel");
  });
});

test("reopening a thread on the element read moves nothing", async ({
  page,
  serve,
}) => {
  const paragraphs = Array.from(
    { length: 30 },
    (_, n) => `<p>Tall paragraph ${n}. ${"Words. ".repeat(40)}</p>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Tall section",
      `<h1>Tall section</h1>${FILLER}<section id='tall'>${paragraphs}</section>${FILLER}`,
    ),
  );
  const root = await appendComment(served, "About the tall section?", {
    anchor: { element: "tall" },
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await threadsInPanel.call("choose", page);
  await page
    .locator("#tall p")
    .nth(15)
    .evaluate((p) => p.scrollIntoView({ block: "start", behavior: "instant" }));
  await scrollSettled(page);
  const [top, entries] = await page.evaluate(() => [scrollY, history.length] as const);
  await openThreads(page);
  await threadRowLoc(page, root).click();
  await expect(panelThread(page, root)).toBeVisible();
  await scrollSettled(page);
  await waitNavIdle(page);
  expect(await page.evaluate(() => [scrollY, history.length])).toEqual([
    top,
    entries + 1,
  ]);
});

test("t on a single panel thread stays put without remounting or pushing history", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Single thread",
      `<h1>Single thread</h1>${FILLER}<section id='only'><p>The single discussed passage.</p></section>${FILLER}`,
    ),
  );
  const root = await appendComment(served, "Only question?", {
    anchor: { element: "only", quote: "single discussed passage" },
  });
  await openPage(page, served.url);
  await resized(page, 600, 996);
  const view = panelThread(page, root);
  await page.keyboard.press("t");
  await expect(view).toBeFocused();
  await scrollSettled(page);
  await waitNavIdle(page);

  await page.evaluate(() => {
    const w = window as NavWindow;
    w.__beforeView = document.querySelector(".lf-fp-view");
    w.__beforeHistory = history.length;
    w.__historyCalls = [];
    w.__viewAnimations = [];
    for (const fn of ["pushState", "replaceState"] as const) {
      const orig = history[fn].bind(history);
      history[fn] = (...args) => {
        w.__historyCalls!.push([fn, String(args[2] ?? "")]);
        return orig(...args);
      };
    }
    const origAnim = Element.prototype.animate;
    Element.prototype.animate = function (kf, opts) {
      if (this.classList?.contains("lf-fp-view")) w.__viewAnimations!.push(kf);
      return origAnim.call(this, kf, opts);
    };
  });

  await page.keyboard.press("t");
  await rendered(page);
  await expect(view).toBeFocused();
  await expect(page.locator(".lf-fp-field .lf-stops")).toHaveAttribute(
    "aria-label",
    "Thread 1 of 1",
  );
  const result = await page.evaluate(() => {
    const w = window as NavWindow;
    return {
      sameNode: document.querySelector(".lf-fp-view") === w.__beforeView,
      historyDelta: history.length - (w.__beforeHistory ?? 0),
      historyCalls: w.__historyCalls,
      viewAnimations: w.__viewAnimations,
    };
  });
  expect(result).toEqual({
    sameNode: true,
    historyDelta: 0,
    historyCalls: [],
    viewAnimations: [],
  });
});

test("t on narrow viewport switches threads directly and chains rapid presses", async ({
  page,
  serve,
}) => {
  const { roots } = await openThreadsPage(page, serve, 600, 996);
  const view = (s: Section) => panelThread(page, roots[s]);

  await page.keyboard.press("t");
  await expect(view("near")).toBeFocused();
  await scrollSettled(page);
  await page.evaluate(() => {
    const w = window as NavWindow;
    w.__replacedUrls = [];
    const orig = history.replaceState.bind(history);
    history.replaceState = (...args) => {
      w.__replacedUrls!.push(String(args[2] ?? ""));
      return orig(...args);
    };
  });
  await page.keyboard.press("t");
  await expect(view("mid")).toBeFocused();
  await scrollSettled(page);
  const replaced = await page.evaluate(() => (window as NavWindow).__replacedUrls!);
  expect(
    replaced.every((u) => u.includes("thread=")),
    JSON.stringify(replaced),
  ).toBe(true);

  await page.keyboard.press("Shift+t");
  await expect(view("near")).toBeFocused();
  await scrollSettled(page);
  await pressKeys(page, "t", "t");
  await expect(view("far")).toBeFocused();
});

test("t onto a half-written comment leaves the panel's thread", async ({
  page,
  serve,
}) => {
  const { served, roots } = await threadsPage(serve);
  await openPage(page, served.url);
  await leaveHalfWritten(page);
  await page.keyboard.press("t");
  await openInPanelBtn(page).click();
  const near = panelThread(page, roots.near);
  await expect(near).toBeFocused();
  await page.keyboard.press("c");
  await writeField(page.locator(PANEL_REPLY), "Half a reply");
  await page.keyboard.press("Escape");
  await expect(near).toBeFocused();

  await page.keyboard.press("t");
  await expect(
    page.locator(".lf-anchored-comment-box .lf-compose-field"),
  ).toBeFocused();
  await expect(page.locator(".lf-fp-view")).toHaveCount(0);
  await page.keyboard.press("c");
  await page.keyboard.type(", finished");
  await expect(page.locator(".lf-response-control")).toHaveJSProperty(
    "value",
    "Half a comment, finished",
  );
  await pressKeys(page, "Escape", "t");
  await expect(near).toBeFocused();
  await expect(page.locator(PANEL_REPLY)).toHaveJSProperty("value", "Half a reply");
});

for (const opened of [
  "from Threads",
  "by t",
  "from Questions",
  "by its words",
] as const) {
  test(`resolve in the panel goes on in the walk it was reached by, else back (${opened})`, async ({
    page,
    serve,
  }) => {
    const html = `<h1>Resolving through the page</h1>${SECTIONS.map(
      (s) => `<section id=${s}><p>The question about the ${s} section.</p></section>`,
    ).join(FILLER)}`;
    const served = await serve(leafPage("Resolving through the page", html));
    const names = ["near", "mid", "far", "near again"] as const;
    const roots = {} as Record<(typeof names)[number], string>;
    for (const name of names) {
      const sec = name.split(" ")[0]!;
      roots[name] = await appendComment(served, `About ${name}?`, {
        anchor: { element: sec, quote: `question about the ${sec}` },
        ...(name === "far" ? { author: "agent", question: true } : {}),
      });
    }
    await openPage(page, served.url);
    await leaveHalfWritten(page);
    const view = (name: (typeof names)[number]) => panelThread(page, roots[name]);
    const resolves = () => sending(page, "the resolve", () => page.keyboard.press("r"));

    if (opened === "by its words") {
      const { x, y } = await wordPoint(page.locator("#near p"), "question");
      await page.mouse.click(x, y);
      await expect(marginCard(page, roots.near)).toBeVisible();
      await page.keyboard.press("Escape");
    } else await page.keyboard.press("t");
    await openInPanelBtn(page).click();
    await expect(view("near")).toBeFocused();
    if (opened === "by its words") {
      const scrolled = await page.evaluate(() => scrollY);
      await resolves();
      await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
      expect(await page.evaluate(() => scrollY)).toBe(scrolled);
      return;
    }
    if (opened === "by t") {
      await page.keyboard.press("Shift+t");
    } else {
      await page.keyboard.press("Escape");
      await openThreads(page);
      if (opened === "from Questions") {
        await (await panelTab(page, "Questions")).click();
        await page.locator(".lf-fp-reply").click();
      } else {
        await threadRowLoc(page, roots.far).click();
      }
      await expect(page.locator(PANEL_REPLY)).toBeFocused();
      await page.keyboard.press("Escape");
    }
    await expect(view("far")).toBeFocused();

    if (opened === "from Questions") {
      // It was the one question, so there is nowhere on.
      await resolves();
      await expect(page.locator(panelView("work-list"))).toBeVisible();
      return;
    }
    for (const name of ["near", "near again"] as const) {
      await resolves();
      await expect(view(name)).toBeFocused();
    }
    // As `t` does, it stops at the comment left half written.
    await resolves();
    await expect(
      page.locator(".lf-anchored-comment-box .lf-compose-field"),
    ).toBeFocused();
    await page.keyboard.press("t");
    await expect(view("mid")).toBeFocused();
  });
}

test("general threads chain rapid t and resume after Escape", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("General threads", `<h1>General threads</h1>${FILLER}`),
  );
  const roots: string[] = [];
  for (const i of [1, 2, 3]) {
    roots.push(await appendComment(served, `General question ${i}?`));
  }
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const view = (i: number) => panelThread(page, roots[i]!);

  await page.keyboard.press("t");
  await expect(view(0)).toBeFocused();
  await pressKeys(page, "t", "t");
  await expect(view(2)).toBeFocused();

  await page.evaluate(() => scrollTo({ top: 600, behavior: "instant" }));
  await scrollSettled(page);
  await page.keyboard.press("t");
  await expect(view(0)).toBeFocused();
  await page.keyboard.press("t");
  await expect(view(1)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(view(1)).toHaveCount(0);

  const beforeScroll = await page.evaluate(() => scrollY);
  await page.evaluate(() => {
    const p = document.createElement("p");
    p.style.height = "60px";
    p.textContent = "Inserted above viewport.";
    document.querySelector("main")!.prepend(p);
  });
  await rendered(page);
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(beforeScroll);
  await page.keyboard.press("t");
  await expect(view(1)).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(view(1)).toHaveCount(0);
  await openThreads(page);
  await page.keyboard.press("Escape");
  await expect(page.locator(panelView("threads"))).toHaveCount(0);
  await page.keyboard.press("t");
  await expect(view(1)).toBeFocused();
});

test("rapid q presses chain across panel threads on narrow viewport", async ({
  page,
  serve,
}) => {
  const { served, roots } = await threadsPage(serve);
  for (const s of SECTIONS) {
    await appendAgentReply(served, roots[s], `Follow-up question on ${s}?`, {
      responds: roots[s],
      question: true,
    });
  }
  await openPage(page, served.url);
  await resized(page, 600, 996);
  await page.keyboard.press("q");
  await expect(panelThread(page, roots.near)).toBeVisible();
  await scrollSettled(page);
  await pressKeys(page, "q", "q");
  await expect(panelThread(page, roots.far)).toBeVisible();
});

test("a summary the user opened stays open across moves", async ({ page, serve }) => {
  const { served, roots } = await threadsPage(serve);
  const root = roots.near;
  const folded = [];
  for (const n of [0, 1, 2]) {
    folded.push(await appendAgentReply(served, root, `Folded ${n}.`));
  }
  await appendAgentReply(served, root, "Later.");
  await summarizeThread(
    served,
    folded[0]!.id,
    folded.at(-1)!.id,
    "The first three, in short.",
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const card = marginCard(page, root);
  const view = panelThread(page, root);
  await page.keyboard.press("t");
  await expect(card).toBeFocused();
  const fold = card.locator(".lf-summary-expand");
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await openInPanelBtn(page).click();
  await expect(view.locator(".lf-summary-expand")).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await showOnPageBtn(page).click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
});

for (const first of ["news", "scroll"] as const) {
  test(`a seat scrolled away leaves the panel holding its news (${first})`, async ({
    page,
    serve,
  }) => {
    const served = await seatedTaskPage(serve);
    const root = await appendComment(served, `Opening remark. ${SEAT_WORDS}`, {
      anchor: { element: "jobs" },
    });
    const answer = await appendAgentReply(served, root, "A short answer.");
    await openPage(page, served.url);
    await resized(page, 1920, 900);
    const seat = page.locator(`#jobs .lf-page-thread[data-lf-thread="${root}"]`);
    const view = await openPanelThread(page, root);
    await seat.scrollIntoViewIfNeeded();
    await scrollSettled(page);
    await page.locator(PANEL_REPLY).click();
    await page.keyboard.type("Half a thought");
    const words = view.locator(`[data-lf-event="${answer.id}"] .lf-msg-text`);
    await expect(words).toHaveText("A short answer.");
    const before = await words.evaluate((n) => n.getBoundingClientRect().top);

    const scrollSeatAway = async () => {
      await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
      await scrollSettled(page);
      expect(await seat.evaluate((n) => n.getBoundingClientRect().top)).toBeGreaterThan(
        900,
      );
    };
    if (first === "scroll") await scrollSeatAway();
    await appendEdit(served, answer.id, "A much longer edited answer. ".repeat(25));
    await told(page);
    if (first === "news") {
      await rendered(page);
      await expect(seat.locator(".lf-thread-news")).toBeVisible();
      await scrollSeatAway();
    }
    await rendered(page);
    await expect(seat.locator(".lf-thread-news")).toHaveCount(0);
    await expect(page.locator(PANEL_NEWS)).toBeVisible();
    await expect(words).toHaveText("A short answer.");
    expect(await words.evaluate((n) => n.getBoundingClientRect().top)).toBe(before);
    await expect(page.locator(PANEL_REPLY)).toBeFocused();
  });
}

test("an answer a seat draws out of sight leaves the panel's New reply", async ({
  page,
  serve,
}) => {
  const served = await seatedTaskPage(serve);
  const root = await appendComment(served, `Which job first? ${SEAT_WORDS}`, {
    anchor: { element: "jobs" },
  });
  for (let step = 0; step < 6; step += 1) {
    await appendAgentReply(served, root, `Step ${step}. ${SEAT_WORDS.repeat(2)}`);
  }
  await openPage(page, served.url);
  await resized(page, 1920, 900);
  const seat = page.locator(`#jobs .lf-page-thread[data-lf-thread="${root}"]`);
  const view = await openPanelThread(page, root);
  await writeField(page.locator(PANEL_REPLY), "And the frost?");
  await sending(page, "the reply", () => page.keyboard.press("ControlOrMeta+Enter"));
  await page.locator(PANEL_REPLY).click();
  await page.keyboard.type("Half a thought");
  await seat.evaluate((node) => {
    const r = document.scrollingElement!;
    const top = Number.parseFloat(getComputedStyle(r).scrollPaddingTop) || 0;
    const panel = document.querySelector(".lf-fp-card")!.getBoundingClientRect();
    const foot = node
      .querySelector(".lf-thread-transcript")!
      .getBoundingClientRect().bottom;
    r.scrollBy({ top: foot - (top + panel.top) / 2, behavior: "instant" });
  });
  await scrollSettled(page);
  const answer = await appendAgentReply(
    served,
    root,
    `The mounts come first. ${"They need the frost to lift. ".repeat(80)}`,
  );
  await told(page);
  await rendered(page);
  const pressBtn = view.locator(".lf-new-reply");
  await expect(pressBtn).toHaveText("New reply");
  await expect(seat.locator(".lf-thread-news")).toBeVisible();

  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await scrollSettled(page);
  expect(await seat.evaluate((n) => n.getBoundingClientRect().top)).toBeGreaterThan(
    900,
  );
  await expect(seat.locator(`[data-lf-event="${answer.id}"]`)).toBeAttached();
  await expect(seat.locator(".lf-thread-news")).toHaveCount(0);
  await rendered(page);
  await expect(pressBtn).toBeVisible();
  await expect(pressBtn).toHaveText("New reply");
  const [start, ground] = await view.evaluate((v, id) => {
    const nodes = [
      v.querySelector(`[data-lf-event="${id}"]`)!.firstElementChild!,
      v.querySelector(".lf-awaited")!,
    ];
    return nodes.map((n) => n.getBoundingClientRect().top) as [number, number];
  }, answer.id);
  expect(start).toBeGreaterThanOrEqual(ground);
  await expect(page.locator(PANEL_REPLY)).toBeFocused();
});

test(
  "a stacked badge on a phone opens in the panel with Leaf's thread switcher",
  { tag: "@webkit" },
  async ({ browser, browserName, serve }) => {
    const served = await serve(
      leafPage(
        "Stacked threads on a phone",
        '<h1>Sync bug</h1><p id="shared">The spinner stalls one time in 40 under load.</p>' +
          '<p id="solo">A separate note about the retry limit.</p>',
      ),
    );
    const first = await appendComment(served, "First thread.", {
      title: "Spinner frequency",
      anchor: { element: "shared", quote: "one time in 40" },
    });
    const second = await appendComment(served, "Second thread.", {
      title: "Spinner timeout",
      anchor: { element: "shared", quote: "one time in 40" },
    });
    const solo = await appendComment(served, "Only thread here.", {
      title: "Retry limit",
      anchor: { element: "solo", quote: "retry limit" },
    });

    const context = await browser.newContext({
      viewport: { width: 411, height: 806 },
      hasTouch: true,
      ...(browserName === "firefox" ? {} : { isMobile: true }),
    });
    try {
      const page = await context.newPage();
      await openPage(page, served.url);
      await marginsLaidOut(page);

      const panel = page.locator(PANEL);
      const position = panel.locator(".lf-margin-preview-position");
      const previous = panel.getByRole("button", {
        name: "Previous thread",
        exact: true,
      });
      const next = panel.getByRole("button", { name: "Next thread", exact: true });

      await test.step("portrait phone badge opens first thread with 1/2 and Next shows the second", async () => {
        const badge = markerFor(page, "shared");
        await expect(badge).toContainText("2");
        await badge.tap();

        await expect(panelThread(page, first)).toBeVisible();
        await expect(page.locator(".lf-margin-preview")).toBeHidden();
        await expect(position).toHaveText("1/2");
        await expect(previous).toBeDisabled();
        await expect(next).toBeEnabled();

        await next.tap();
        await expect(panelThread(page, second)).toBeVisible();
        await expect(position).toHaveText("2/2");
        await expect(previous).toBeEnabled();
        await expect(next).toBeDisabled();

        await previous.tap();
        await expect(panelThread(page, first)).toBeVisible();
        await expect(position).toHaveText("1/2");
        await panel.getByRole("button", { name: "Close", exact: true }).tap();
        await expect(panelThread(page, first)).toHaveCount(0);
      });

      await test.step("single-thread badge opens without a switcher", async () => {
        await markerFor(page, "solo").tap();
        await expect(panelThread(page, solo)).toBeVisible();
        await expect(panel.locator(".lf-margin-preview-nav")).toHaveCount(0);
        await panel.getByRole("button", { name: "Close", exact: true }).tap();
        await expect(panelThread(page, solo)).toHaveCount(0);
      });

      await test.step("wide window stays in the panel when stepping a thread the user put there", async () => {
        await resized(page, 1280, 800);
        await marginsLaidOut(page);

        await markerFor(page, "shared").tap();
        await expect(marginCard(page, first)).toBeVisible();
        await noPanelThread(page);
        await expect(
          page.locator(".lf-margin-preview .lf-margin-preview-position"),
        ).toHaveText("1/2");

        await openInPanelBtn(page).tap();
        await expect(panelThread(page, first)).toBeVisible();
        await expect(position).toHaveText("1/2");
        await next.tap();
        await expect(panelThread(page, second)).toBeVisible();
        await expect(page.locator(".lf-margin-preview")).toBeHidden();
        await expect(position).toHaveText("2/2");
      });
    } finally {
      await context.close();
    }
  },
);

test(
  "a thread's messages take most of a window of any height, and Expand shows where it adds some",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { served, roots } = await openThreadsPage(page, serve, 1280, 657);
    await appendAgentReply(served, roots.near, "A long answer.\n\n".repeat(30));
    await openPanelThread(page, roots.near);
    const messages = page.locator(`${PANEL} .lf-fp-view`);
    const expand = page.locator(`${PANEL} .lf-fp-head-expand`);
    // A 1280 by 800 screen at 400%, 300%, 200% and 100%, and a short window on a wide one.
    for (const [width, height, adds] of [
      [320, 164, false],
      [426, 219, false],
      [640, 328, true],
      [1280, 360, true],
      [1280, 657, true],
    ] as const) {
      await resized(page, width, height);
      await panelSettled(page, true, "thread");
      const shown = await messages.evaluate((view) => view.clientHeight);
      expect(shown / height, `${width} by ${height}`).toBeGreaterThan(0.5);
      await expect(expand).toBeVisible({ visible: adds });
    }
  },
);
