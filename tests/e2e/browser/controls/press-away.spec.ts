/** A press away from a surface puts it away: one begun and completed outside it, as the
 *  platform judges its own light dismissal (dom/press.js, `onPressAway`). Every surface
 *  that goes on a press elsewhere is held to that one press, so a drag between it and the
 *  page leaves it standing, a finger's tap away and a mouse's click away both put it away,
 *  a finger scrolling the page does not, and Escape, its keyboard route, puts it away too.
 *  A touch that closes one of Leaf's menus does only that (dom/layer-stack.js,
 *  `closesMenu`). */
import type { Page } from "playwright/test";
import type * as ControlsPressAway from "../../../in_page/controls_press_away.ts";
import type * as DraftsReplySessions from "../../../in_page/drafts_reply_sessions.ts";
import {
  centre,
  dispatchTouch,
  openDevtools,
  openQuestions,
  postUserEvent,
  selectWords,
  storedDrafts,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { FOLDING_PAGE, PANEL_PAGE } from "../../harness/pages.ts";
import { leafPage, LONG_PAGE, runLeaf } from "../../harness/serve.ts";
import {
  contentFrameOf,
  goToVersions,
  openPage,
  panelControl,
  panelMenu,
  panelSettled,
  panelView,
  select,
  told,
  wordPoint,
} from "../../harness/waits.ts";
import { appendAgentReply } from "../threads/support.ts";
import { pageWidgets } from "../widgets/helpers.ts";

const controlsPressAway = inPage<typeof ControlsPressAway>(
  "tests/in_page/controls_press_away.js",
);
const draftsReplySessions = inPage<typeof DraftsReplySessions>(
  "tests/in_page/drafts_reply_sessions.js",
);

async function tap(page: Page, at: readonly [number, number]): Promise<void> {
  const cdp = await openDevtools(page);
  try {
    await dispatchTouch(cdp, "touchStart", [at]);
    await dispatchTouch(cdp, "touchEnd", []);
  } finally {
    await cdp.detach();
  }
}

async function swipe(
  page: Page,
  start: readonly [number, number],
  end: readonly [number, number],
): Promise<void> {
  // By the times its touches carry, the finger rests a second before lifting so the
  // page stops where the finger left it however fast the runner sends the events.
  const cdp = await openDevtools(page);
  const began = Date.now() / 1000;
  try {
    await dispatchTouch(cdp, "touchStart", [start], began);
    for (let step = 1; step <= 8; step += 1) {
      const at: readonly [number, number] = [
        start[0] + ((end[0] - start[0]) * step) / 8,
        start[1] + ((end[1] - start[1]) * step) / 8,
      ];
      await dispatchTouch(cdp, "touchMove", [at], began + step / 50);
    }
    await dispatchTouch(cdp, "touchEnd", [], began + 1.2);
  } finally {
    await cdp.detach();
  }
}

test("a press away puts the panel's view away", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  const outside = await centre(page.locator("h1"));
  await openQuestions(page);
  await panelSettled(page, true, "work-list");
  const view = page.locator(".lf-fp-view");

  // A drag that ends in the view, as a selection overshooting into it does, began on
  // the page but did not end there.
  await select(page, outside, await centre(view));
  await panelSettled(page, true, "work-list");
  await select(page, await centre(view), outside);
  await panelSettled(page, true, "work-list");
  await swipe(page, outside, [outside[0], outside[1] + 200]);
  await panelSettled(page, true, "work-list");

  await tap(page, outside);
  await panelSettled(page, false);

  await openQuestions(page);
  await panelSettled(page, true, "work-list");
  await page.mouse.click(outside[0], outside[1]);
  await panelSettled(page, false);

  await openQuestions(page);
  await panelSettled(page, true, "work-list");
  await page.keyboard.press("Escape");
  await panelSettled(page, false);
});

test("a press away folds a pin's unfolded actions", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName !== "chromium", "isMobile touch context is Chromium-only");
  const served = await serve(FOLDING_PAGE);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await openPage(await context.newPage(), served.url);
  const row = page.locator('.lf-margin-cluster[data-lf-margin-for="s"]');
  const toggle = row.locator(".lf-margin-more");
  const accept = row.locator("[data-lf-margin-entry-key=accept]");
  const outside = await centre(page.locator("h1"));

  await toggle.tap();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  // A press on the page takes focus out of the pin, which folds it as leaving it by
  // any route does, so only a drag out of it can show the press alone.
  await select(page, await centre(accept), outside);
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await tap(page, outside);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");

  await toggle.tap();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.mouse.click(outside[0], outside[1]);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");

  // Arriving by Tab unfolds the pin onto Accept.
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press("Tab");
    if (await row.evaluate((el) => el.contains(document.activeElement))) break;
  }
  await expect(accept).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});

test("a press away ends a reply's composition", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = await postUserEvent(served.baseUrl, {
    kind: "comment",
    revision: 1,
    text: "About this bit.",
    anchor: { element: "p3", quote: "Paragraph 3." },
  });
  await openPage(page, served.url);

  await page.keyboard.press("t");
  const thread = page.locator(
    `.lf-margin-preview .lf-page-thread[data-lf-thread="${root.id}"]`,
  );
  await page.keyboard.press("c");
  const field = thread.locator("leaf-text");
  await expect(field).toBeFocused();
  await writeField(field, "A reply still being written.");

  // A resolved thread draws its reply box only while the reply's composition lasts.
  await runLeaf(["thread", "resolve", served.pageDir, root.id], isolatedSession.env);
  await told(page);
  await expect(field).toBeVisible();

  // The passage the card is about keeps the card, so a press there is away from the
  // reply alone.
  const passage = page.locator("#p3");
  await select(page, await centre(field), await centre(passage));
  await expect(field).toBeVisible();
  await tap(page, await centre(passage));

  // The press ends the reply's composition. The resolved thread still stands while it
  // holds the unsent words, so its card stays beside the passage until a press away
  // from the card puts it away.
  expect(await draftsReplySessions.call("replyEditing", page, root.id)).toBe(false);
  await expect(field).not.toBeFocused();
  await expect(field).toHaveJSProperty("value", "A reply still being written.");

  await tap(page, await centre(page.locator("#p4")));
  await expect(field).toBeHidden();
  expect((await storedDrafts(page))[`reply:${root.id}`]?.text).toBe(
    "A reply still being written.",
  );
});

const MENUS_PAGE = leafPage(
  "Plan",
  `<h1 id="h">Plan</h1>
<lf-group id="q"><h2 id="q-h">Which way?</h2><lf-options id="ways">
<lf-option id="yes" label="Yes">Yes, go</lf-option>
<lf-option id="no" label="No">No, wait</lf-option></lf-options></lf-group>
<p id="passage">A commented passage that says something here.</p>
<p><input id="field" type="text"></p>
<p><button id="own-open" popovertarget="own">Own</button></p>
<div id="own" popover="auto" style="inset: auto auto 10px 10px; margin: 0">Own words</div>
<lf-filter id="reading" by="Kind"><p data-kind="a">Notes</p>
<p data-kind="b">Logs</p></lf-filter>
<lf-more id="more"></lf-more>
<div style="height: 1500px"></div>`,
);
// A widget whose menu a plain button opens.
const MORE = pageWidgets(
  {
    "lf-more": {
      description: "A menu.",
      attributes: { properties: {}, required: ["id"] },
      content: "empty",
    },
  },
  {
    "lf-more.js": `
import { Html, Schema } from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
export default defineWidget("lf-more", Html.component({
  name: "More",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        h.button.attrs({ type: "button", popovertarget: "more-menu" }).children("More"),
        h.div
          .attrs({
            id: "more-menu",
            popover: "auto",
            style: "inset: auto auto 10px 10px; margin: 0",
          })
          .children("A widget's words"),
      ),
    ),
}));
`,
  },
);
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true };

test(
  "a touch that closes a menu presses nothing under it",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    const served = await serve(MENUS_PAGE, { files: MORE });
    const root = await postUserEvent(served.baseUrl, {
      kind: "comment",
      revision: 1,
      text: "About this.",
      anchor: { element: "passage", quote: "commented passage" },
    });
    appendAgentReply(served, root.id, "A reply to react to.");
    const context = await browser.newContext(PHONE);
    const page = await openPage(await context.newPage(), served.url);
    const option = page.locator("#yes");
    const field = page.locator("#field");
    const tapped = async (target: typeof option) =>
      page.touchscreen.tap(...(await centre(target)));

    const trigger = page.locator(".lf-filter-trigger");
    const filter = page.locator(".lf-filter-menu");
    const card = page.locator(".lf-page-thread:visible");
    const react = card.locator(".lf-react-trigger");
    const reactions = page.locator(".lf-react-palette");
    const more = page.locator("#more button");
    const menus = [
      {
        name: "a widget's menu",
        under: "#yes",
        open: () => trigger.tap(),
        shown: filter,
        close: () => trigger.tap(),
      },
      {
        name: "a thread's reactions",
        under: "#no",
        open: async () => {
          if (!(await card.count()))
            await page.locator("#passage").tap({ position: { x: 60, y: 10 } });
          await react.tap();
        },
        shown: reactions,
        close: () => react.tap(),
      },
      {
        name: "the Leaf menu",
        under: "#yes",
        open: () => panelMenu(page),
        shown: page.locator('[data-lf-open="menu"] .lf-fp-view'),
        close: () => page.locator(".lf-fp-close").tap(),
      },
      {
        name: "a widget's menu opened by a plain button",
        under: "#no",
        open: () => more.tap(),
        shown: page.locator("#more-menu"),
        close: () => more.tap(),
      },
      {
        name: "Versions",
        under: "#yes",
        open: async () => (await panelControl(page, "versions")).tap(),
        shown: page.locator(panelView("versions")),
        close: () => page.locator(".lf-fp-close").tap(),
      },
    ];
    for (const { name, under, open, shown, close } of menus)
      await test.step(name, async () => {
        await open();
        await expect(shown).toBeVisible();
        await close();
        await expect(shown).toBeHidden();

        const answer = page.locator(under);
        const choice = answer.getByRole("checkbox");
        await open();
        await expect(shown).toBeVisible();
        await tapped(answer);
        await expect(shown).toBeHidden();
        await expect(choice).not.toBeChecked();
        // A first tap that had answered would leave this one taking the answer back.
        await tapped(answer);
        await expect(choice).toBeChecked();
      });

    await test.step("a text field keeps its focus from the touch", async () => {
      await trigger.tap();
      await expect(filter).toBeVisible();
      await tapped(field);
      await expect(filter).toBeHidden();
      await expect(field).not.toBeFocused();
      await tapped(field);
      await expect(field).toBeFocused();
    });

    await test.step("a touch in a menu picks its item", async () => {
      await trigger.tap();
      await filter.getByRole("checkbox", { name: /a/ }).tap();
      await expect(page.getByText("1 of 2")).toBeVisible();
      await expect(filter).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(filter).toBeHidden();
    });

    await test.step("a thread's card outlives its menu", async () => {
      await page.locator("#passage").tap({ position: { x: 60, y: 10 } });
      await react.tap();
      await expect(reactions).toBeVisible();
      await tapped(option);
      await expect(reactions).toBeHidden();
      await expect(card).toBeVisible();
    });
    await context.close();
  },
);

test(
  "a mouse press, and a touch away from the page's own popover, go through",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    const served = await serve(MENUS_PAGE, { files: MORE });
    const context = await browser.newContext(PHONE);
    const page = await openPage(await context.newPage(), served.url);
    const option = page.locator("#yes");
    const choice = option.getByRole("checkbox");
    const filter = page.locator(".lf-filter-menu");

    const own = page.locator("#own");
    await page.locator("#own-open").tap();
    await expect(own).toBeVisible();
    await page.touchscreen.tap(...(await centre(option)));
    await expect(own).toBeHidden();
    await expect(choice).toBeChecked();

    // The mouse comes second, since a finger's second tap within a second picks nothing.
    await page.locator(".lf-filter-trigger").tap();
    await expect(filter).toBeVisible();
    await page.mouse.click(...(await centre(option)));
    await expect(filter).toBeHidden();
    await expect(choice).not.toBeChecked();
    await context.close();
  },
);

test("a swipe beside an open menu scrolls the page", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName !== "chromium", "touch input through Chromium's protocol");
  const served = await serve(MENUS_PAGE, { files: MORE });
  const context = await browser.newContext({ ...PHONE, isMobile: true });
  const page = await openPage(await context.newPage(), served.url);
  await page.locator(".lf-filter-trigger").tap();
  await expect(page.locator(".lf-filter-menu")).toBeVisible();
  const [x, y] = await centre(page.locator("#yes"));
  await swipe(page, [x, y], [x, y - 150]);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(50);
  await expect(page.locator("#yes").getByRole("checkbox")).not.toBeChecked();
  await context.close();
});

test(
  "a touch that closes a menu leaves a field of Leaf's unfocused",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    const served = await serve(MENUS_PAGE, { files: MORE });
    const context = await browser.newContext(PHONE);
    const page = await openPage(await context.newPage(), served.url);
    const filter = page.locator(".lf-filter-menu");
    for (const field of [
      page.locator("#ways leaf-text"),
      page.locator(".lf-fp-field leaf-text"),
    ]) {
      await page.locator(".lf-filter-trigger").tap();
      await expect(filter).toBeVisible();
      await page.touchscreen.tap(...(await centre(field)));
      await expect(filter).toBeHidden();
      await expect(field).not.toBeFocused();
      await page.touchscreen.tap(...(await centre(field)));
      await expect(field).toBeFocused();
    }
    await context.close();
  },
);

test(
  "a touch that folds a pin's actions presses nothing under it",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    const served = await serve(
      FOLDING_PAGE.replace(
        "</h1>",
        '</h1><p><label><input id="agree" type="checkbox"> Agree</label></p>',
      ),
    );
    const context = await browser.newContext(PHONE);
    const page = await openPage(await context.newPage(), served.url);
    const toggle = page.locator(
      '.lf-margin-cluster[data-lf-margin-for="s"] .lf-margin-more',
    );
    const agree = page.locator("#agree");
    const seat = await toggle.boundingBox();
    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await page.touchscreen.tap(...(await centre(agree)));
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(agree).not.toBeChecked();
    await expect.poll(() => toggle.boundingBox()).toEqual(seat);
    await page.touchscreen.tap(...(await centre(agree)));
    await expect(agree).toBeChecked();
    await context.close();
  },
);

test(
  "a touch that closes the words a playground sends presses nothing under it",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    const served = await serve(
      leafPage(
        "Kitchen",
        '<p><label><input id="agree" type="checkbox"> Agree</label></p>' +
          '<lf-group id="ask"><h2>Which kitchen?</h2><lf-playground id="kitchen" controls="top">' +
          '<form><label>Tap <input name="tap" value="Brass"></label><footer><button>Send</button>' +
          '<output name="summary">Fit <output for="tap"></output>.</output></footer></form>' +
          "</lf-playground></lf-group>",
      ),
    );
    const context = await browser.newContext(PHONE);
    const page = await openPage(await context.newPage(), served.url);
    const agree = page.locator("#agree");
    const words = page.locator(".lf-playground-said");
    await page.getByRole("button", { name: /^What .* gets$/ }).tap();
    await expect(words).toBeVisible();
    await page.touchscreen.tap(...(await centre(agree)));
    await expect(words).toBeHidden();
    await expect(agree).not.toBeChecked();
    await page.touchscreen.tap(...(await centre(agree)));
    await expect(agree).toBeChecked();
    await context.close();
  },
);

test(
  "an icon the page seats puts the menu away by its own press",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    const served = await serve(
      leafPage(
        "Seated",
        '<header style="display: flex; justify-content: flex-end; padding: 8px 12px">' +
          "<lf-icon></lf-icon></header>" +
          '<main style="min-height: 1500px"><h1>Seated</h1></main>',
      ),
    );
    const context = await browser.newContext(PHONE);
    const page = await openPage(await context.newPage(), served.url);
    const icon = page.locator("lf-icon .lf-fp-icon");
    await page.evaluate(() => {
      const heard: string[] = [];
      Object.assign(window, { heard });
      document
        .querySelector("lf-icon")!
        .addEventListener("click", () => heard.push("click"));
    });
    await panelMenu(page);
    await page.evaluate(() =>
      (window as unknown as { heard: string[] }).heard.splice(0),
    );
    await page.touchscreen.tap(...(await centre(icon)));
    await panelSettled(page, false);
    expect(
      await page.evaluate(() => (window as unknown as { heard: string[] }).heard),
    ).toEqual(["click"]);
    await page.touchscreen.tap(...(await centre(icon)));
    await panelSettled(page, true, "threads");
    await context.close();
  },
);

test.describe("under a page mode", () => {
  test.use({ hasTouch: true });

  const WORDS = leafPage(
    "Words",
    '<p id="one">The first line.</p><p id="two">The second line.</p>',
    { head: "<style>p { margin-block: 60px }</style>" },
  );
  // Threads, which the icon opens on the way to the menu, would end the mode.
  const menuOver = async (page: Page) => {
    await goToVersions(page);
    await page.keyboard.press("Escape");
    await panelSettled(page, true, "menu");
    return page.locator(panelView("menu"));
  };
  const said = async (page: Page) => {
    await page.evaluate(() => {
      const said: string[] = [];
      Object.assign(window, { said });
      new MutationObserver((records) => {
        for (const { addedNodes } of records)
          for (const node of addedNodes) said.push(node.textContent ?? "");
      }).observe(document.querySelector(".lf-live[aria-live]")!, { childList: true });
    });
    return () => page.evaluate(() => (window as unknown as { said: string[] }).said);
  };
  const stroke = async (page: Page, id: string) => {
    const [x, y] = await centre(page.locator(id));
    await page.mouse.move(x - 40, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 8, { steps: 4 });
    await page.mouse.up();
  };

  test(
    "a touch that closes a menu draws nothing in Draw mode",
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      await openPage(page, (await serve(WORDS)).url);
      const marks = page.locator(".lf-drawing-mark");
      const mode = page.locator("html[data-lf-draw-mode]");
      const word = await wordPoint(page.locator("#one"), "first");
      await page.mouse.dblclick(word.x, word.y);
      await page.keyboard.press("w");
      const heard = await said(page);
      const responses = page.locator(".lf-response-options");
      const menus = [
        { open: () => page.keyboard.press("e"), shown: responses },
        { open: () => menuOver(page), shown: page.locator(panelView("menu")) },
      ];
      for (const { open, shown } of menus) {
        await open();
        await expect(shown).toBeVisible();
        await page.touchscreen.tap(...(await centre(page.locator("#two"))));
        await expect(shown).toBeHidden();
        await expect(mode).toHaveCount(1);
        await expect(marks).toHaveCount(0);
        await page.evaluate(() => (document.activeElement as HTMLElement).blur());
      }
      expect((await heard()).filter((words) => /stroke/i.test(words))).toEqual([]);
      await stroke(page, "#two");
      await expect(marks).toHaveCount(1);
    },
  );

  test(
    "a quick second touch acts in Design mode",
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      await openPage(page, (await serve(WORDS)).url);
      await page.keyboard.press("l");
      await expect(page.locator(".lf-fp-mode")).toHaveText("Design");
      const menu = await menuOver(page);
      const at = await centre(page.locator("#one"));
      const box = page.locator(".lf-anchored-comment-box");
      await page.touchscreen.tap(...at);
      await page.touchscreen.tap(...at);
      await expect(menu).toBeHidden();
      await expect(box).toBeVisible();
    },
  );

  test("a quick second touch beside the marked match is the page's", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Match",
        '<p id="line">A needle<input id="agree" type="checkbox" style="margin: 0"></p>' +
          '<lf-more id="more"></lf-more>',
      ),
      { files: MORE },
    );
    await openPage(page, served.url);
    await page.keyboard.press("/");
    await page.getByRole("searchbox", { name: "Search page text" }).fill("needle");
    await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 1");
    await page.locator("#more button").tap();
    const menu = page.locator("#more-menu");
    await expect(menu).toBeVisible();
    const agree = (await page.locator("#agree").boundingBox())!;
    const y = agree.y + agree.height / 2;
    await page.touchscreen.tap(agree.x - 4, y);
    await page.touchscreen.tap(agree.x + 5, y);
    await expect(menu).toBeHidden();
    await expect(page.locator("#agree")).toBeChecked();
  });
});

test("a press away puts the anchored comment box away", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  // The empty box may rest beside the block focus lands on, where the margin has room
  // for it (`data-lf-rest`); the bar a selection opens is the one a press puts away.
  const bar = page.locator(".lf-anchored-comment-box:not([data-lf-rest])");
  const outside = await centre(page.locator("h1"));

  await selectWords(page, "#how-store");
  await expect(bar).toBeVisible();
  // Selecting the words typed in its field past its edge leaves it standing.
  await select(page, await centre(bar.locator(".lf-response-control")), outside);
  await expect(bar).toBeVisible();
  await tap(page, outside);
  await expect(bar).toBeHidden();

  await selectWords(page, "#how-store");
  await expect(bar).toBeVisible();
  await page.mouse.click(outside[0], outside[1]);
  await expect(bar).toBeHidden();

  await selectWords(page, "#how-store");
  await expect(bar).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
});

test(
  "a press survives a frame return but ends when its document loses input",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "A press across frame focus",
        `
<label>Parent editor<input id="parent-editor"></label>
<button id="handoff">Return to the preview</button>
<lf-sample id="preview" label="Preview">
  <template id="preview-document" data-sample>
    <input id="child-editor" value="Preview input">
  </template>
</lf-sample>
`,
      ),
    );
    await openPage(page, served.url);
    const handoff = page.getByRole("button", { name: "Return to the preview" });
    await controlsPressAway.call("returnToSampleOnPress", handoff, "preview");
    await controlsPressAway.call("hearPressesAway", page);

    const parent = page.getByRole("textbox", { name: "Parent editor" });
    const child = page.frameLocator("#preview iframe").locator("#child-editor");
    await child.click();
    await parent.click();
    await controlsPressAway.call("countFromNow", page);
    await handoff.click();
    const heard = await controlsPressAway.call("pressesHeard", page);
    // The window blurs as focus enters the frame, while the document keeps input, so
    // the page's input readers hear no blur and the press completes.
    expect(heard.windowBlurs).toContain(true);
    expect([heard.inputBlurs, heard.completed]).toEqual([[], 1]);

    // Losing the child document's input is a real departure, even while the parent
    // document stays active. Its held press must not complete when release arrives.
    const preview = await contentFrameOf(page.locator("#preview iframe"));
    await controlsPressAway.call("hearPressesAway", preview);
    await child.click();
    await controlsPressAway.call("countFromNow", preview);
    const [cx, cy] = await centre(child);
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await parent.focus();
    expect(await child.evaluate(() => document.hasFocus())).toBe(false);
    await page.mouse.up();
    const childHeard = await controlsPressAway.call("pressesHeard", preview);
    expect([childHeard.completed, childHeard.inputBlurs]).toEqual([0, [false]]);
  },
);
