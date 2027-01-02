/** Threads a widget seats inline (`ThreadCards` in `/runtime/leaf.js`): fallback when
 *  a seat retires, an outlet a script moves or takes away, late seat mounting, unaddressed
 *  widgets, moving a datum seat while composing, and widget comment buttons / ThreadMark. */
import type { Locator, Page } from "playwright/test";
import type * as DraftsReplySessions from "../../../in_page/drafts_reply_sessions.ts";
import type * as StartupThreadSurfaces from "../../../in_page/startup_thread_surfaces.ts";
import type * as ThreadReading from "../../../in_page/thread_reading.ts";
import {
  commentNote,
  openPanelThread,
  panelField,
  storedDraftText,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { mediaPath, solidSvg } from "../../harness/pages.ts";
import { tokenColor } from "../../harness/rings.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import {
  openPage,
  rendered,
  resized,
  roundTrip,
  sending,
  told,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { widgetFixture } from "../../harness/widget-fixture.ts";
import { altClick, lastComment } from "../aim/helpers.ts";
import { expectPreviewWords } from "./helpers.ts";

test.use({ watchShifts: false });

interface WatchWin extends Window {
  lfPlace?: (el: Element) => string[];
  lfWordsJudged?: () => Promise<void>;
}

const draftsReplySessions = inPage<typeof DraftsReplySessions>(
  "tests/in_page/drafts_reply_sessions.js",
);
const startupThreadSurfaces = inPage<typeof StartupThreadSurfaces>(
  "tests/in_page/startup_thread_surfaces.js",
);
const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");

const BEFORE_SVG = solidSvg(320, 200, "#d2dceb");
const AFTER_SVG = solidSvg(320, 200, "#ebd7cd");
const BEFORE_SRC = mediaPath(BEFORE_SVG);
const AFTER_SRC = mediaPath(AFTER_SVG);
const SHOT_FILES: Readonly<Record<string, string>> = {
  [BEFORE_SRC]: BEFORE_SVG,
  [AFTER_SRC]: AFTER_SVG,
};

const SEAT_ROOTS = [1, 2, 3].map((i) => i.toString(16).padStart(32, "0"));
const SEAT_FILES = {
  "page/registry.json": JSON.stringify({
    "lf-test-surface": {
      description: "A project-supplied thread seat.",
      attributes: { properties: { source: { type: "string" } }, required: ["id"] },
      content: "empty",
      inputs: {
        rows: { contract: "text-document", source: "source", property: "value" },
      },
      example: '<lf-test-surface id="surface-example"></lf-test-surface>',
    },
  }),
  "page/widgets/lf-test-surface.js": widgetFixture("thread-surface"),
};
const SEAT_EVENTS = [
  ...(
    [
      [SEAT_ROOTS[0]!, "broken", "first"],
      [SEAT_ROOTS[1]!, "broken", "second"],
      [SEAT_ROOTS[2]!, "healthy", "first"],
    ] as const
  ).map(([id, element, item]) => ({
    id,
    kind: "comment" as const,
    author: "user" as const,
    revision: 1,
    text: `Discuss ${element} ${item}`,
    anchor: { element, item },
  })),
  {
    id: "surface-reply",
    kind: "reply" as const,
    author: "agent" as const,
    parent: SEAT_ROOTS[0]!,
    revision: 1,
    text: "The first datum deserves a closer look.",
  },
];
const SEAT_HTML = leafPage(
  "Seat isolation",
  '<h1>Seat isolation</h1><lf-test-surface id="broken"></lf-test-surface><lf-test-surface id="healthy"></lf-test-surface>',
);

const isEditing = (page: Page) =>
  draftsReplySessions.call("replyEditing", page, SEAT_ROOTS[0]!);
const judgeWords = (page: Page) =>
  page.evaluate(() => (window as WatchWin).lfWordsJudged?.());
const visibleFieldValues = (page: Page) =>
  page
    .locator("leaf-text:visible")
    .evaluateAll((fields) => fields.map((f) => (f as HTMLInputElement).value));

async function openSeatPage(page: Page, serve: ServeFixture) {
  const served = await serve(SEAT_HTML, { files: SEAT_FILES, events: SEAT_EVENTS });
  await openPage(page, served.baseUrl);
  const broken = page.locator("#broken");
  await expect(broken.locator(".lf-page-thread")).toHaveCount(2);
  await expect(page.locator("#healthy .lf-page-thread")).toContainText(
    "Discuss healthy first",
  );
  return { served, broken };
}

for (const { failure, activation } of [
  { failure: "disconnect" as const, activation: "pointer" as const },
  { failure: "hidden" as const, activation: "pointer" as const },
  { failure: "hidden" as const, activation: "keyboard" as const },
]) {
  test(`retired thread seat returns threads to core fallback (${failure}, ${activation})`, async ({
    page,
    serve,
  }) => {
    const { served, broken } = await openSeatPage(page, serve);
    const brokenHandle = await broken.elementHandle();
    const priorOutlets = await broken.locator(".test-outlet").elementHandles();
    const healthy = page.locator("#healthy .lf-page-thread");
    const markers = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]');
    await expect(markers).toHaveCount(0);

    const input = broken.locator(".lf-page-thread leaf-text").first();
    await writeField(input, "Keep this unsent reply.");
    expect(await isEditing(page)).toBe(true);
    const retiredPlace = await input.evaluate((field) =>
      (window as WatchWin).lfPlace!(field),
    );

    const trigger = broken.locator(".lf-react-trigger");
    if (activation === "pointer") {
      await input.press("Escape");
      expect(await isEditing(page)).toBe(false);
      await trigger.click();
    } else {
      await trigger.focus();
      await page.keyboard.press("Enter");
    }
    await expect(broken.locator(".lf-react-strip .lf-react-palette")).toHaveCount(1);
    expect(await isEditing(page)).toBe(activation !== "pointer");
    expect(await storedDraftText(page, `reply:${SEAT_ROOTS[0]!}`)).toBe(
      "Keep this unsent reply.",
    );

    await broken.evaluate((widget: Element & { seated?: boolean }, phase: string) => {
      if (phase === "disconnect") widget.remove();
      else widget.seated = false;
    }, failure);
    await rendered(page);
    await judgeWords(page);

    if (activation === "pointer" && failure === "disconnect") {
      expect(await isEditing(page)).toBe(false);
      expect(
        await consumeBrowserErrors(page, {
          code: "words-left-screen",
          words: "Keep this unsent reply.",
          place: retiredPlace,
        }),
      ).toHaveLength(1);
    } else if (activation === "pointer") {
      expect(await isEditing(page)).toBe(false);
    } else {
      expect(await isEditing(page)).toBe(true);
      expect(await visibleFieldValues(page)).toContain("Keep this unsent reply.");
      await page.keyboard.press("Escape");
    }
    expect(await storedDraftText(page, `reply:${SEAT_ROOTS[0]!}`)).toBe(
      "Keep this unsent reply.",
    );
    if (failure !== "disconnect")
      await expect(broken.locator(".lf-page-thread")).toHaveCount(0);

    await served.appendEvent({
      kind: "reply",
      author: "agent",
      parent: SEAT_ROOTS[2]!,
      revision: 1,
      text: "The healthy thread still updates.",
    });
    await told(page);
    await expect(
      healthy.getByRole("button", { name: "1 new", exact: true }),
    ).toBeVisible();
    expect(
      await brokenHandle!.evaluate((w) => w.querySelectorAll(".lf-page-thread").length),
    ).toBe(0);
    for (const outlet of priorOutlets) {
      expect(await outlet.evaluate((node) => node.isConnected)).toBe(false);
    }

    await page.keyboard.press("1");
    await page.keyboard.press("c");
    const expectedFocus =
      failure === "disconnect" || activation === "keyboard"
        ? page.locator('.lf-fp-field leaf-text[name="comment"]')
        : page.locator(
            `.lf-margin-preview .lf-page-thread[data-lf-thread="${SEAT_ROOTS[0]!}"] leaf-text`,
          );
    await expect(expectedFocus).toBeFocused();
    await roundTrip(page);
    expect((await served.readEvents()).filter((e) => Boolean(e["emoji"]))).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(panelField(page)).not.toBeFocused();
    const noView = page.locator(".lf-floating-panel[data-lf-open]");
    await expect(noView).toHaveCount(0);

    let fallback: Locator;
    let reply: Locator;
    if (failure === "disconnect") {
      await expect(markers).toHaveCount(0);
      fallback = await openPanelThread(page, SEAT_ROOTS[0]!);
      reply = panelField(page);
    } else {
      await expect(markers).toHaveCount(2);
      await (await commentNote(page, "#broken")).press("Enter");
      fallback = page.locator(
        `.lf-margin-preview .lf-page-thread[data-lf-thread="${SEAT_ROOTS[0]!}"]`,
      );
      reply = fallback.locator("leaf-text");
      await expect(noView).toHaveCount(0);
    }
    await expect(fallback).toBeVisible();
    await expect(fallback).toContainText("Discuss broken");
    await expect(reply).toHaveJSProperty("value", "Keep this unsent reply.");

    if (failure !== "disconnect") {
      await page.keyboard.press("Escape");
      await broken.evaluate((widget: Element & { seated?: boolean }) => {
        widget.seated = true;
      });
      await served.appendEvent({
        kind: "reply",
        author: "agent",
        parent: SEAT_ROOTS[2]!,
        revision: 1,
        text: "A later reading retries the repaired seat.",
      });
      await told(page);
      await expectPreviewWords(
        healthy.getByRole("button", { name: "2 new", exact: true }),
        "2 new replies",
      );
      await expect(broken.locator(".lf-page-thread")).toHaveCount(2);
      await expect(
        broken.locator(".lf-page-thread leaf-text").first(),
      ).toHaveJSProperty("value", "Keep this unsent reply.");
      await expect(markers).toHaveCount(0);
    }
  });
}

test("moved and removed thread outlets preserve unsent replies", async ({
  browser,
  page,
  serve,
}) => {
  const { served, broken } = await openSeatPage(page, serve);
  const firstInput = broken.locator(".lf-page-thread leaf-text").first();
  await writeField(firstInput, "Keep this unsent reply.");
  await broken.locator(".lf-react-trigger").first().click();
  await startupThreadSurfaces.call("moveOutlets", broken);
  await rendered(page);
  await judgeWords(page);
  expect(await isEditing(page)).toBe(true);
  expect(await visibleFieldValues(page)).toContain("Keep this unsent reply.");
  expect(await storedDraftText(page, `reply:${SEAT_ROOTS[0]!}`)).toBe(
    "Keep this unsent reply.",
  );

  const secondPage = await browser.newPage();
  await openPage(secondPage, served.baseUrl);
  const secondBroken = secondPage.locator("#broken");
  await expect(secondBroken.locator(".lf-page-thread")).toHaveCount(2);
  const secondInput = secondBroken.locator(".lf-page-thread leaf-text").first();
  await writeField(secondInput, "Keep this unsent reply.");
  await secondInput.press("Escape");
  const place = await secondInput.evaluate((field) =>
    (window as WatchWin).lfPlace!(field),
  );
  await startupThreadSurfaces.call("removeOutlets", secondBroken);
  await rendered(secondPage);
  await judgeWords(secondPage);
  expect(
    await consumeBrowserErrors(secondPage, {
      code: "words-left-screen",
      words: "Keep this unsent reply.",
      place,
    }),
  ).toHaveLength(1);
  const fallback = await openPanelThread(secondPage, SEAT_ROOTS[0]!);
  await expect(fallback).toContainText("Discuss broken");
  await expect(panelField(secondPage)).toHaveJSProperty(
    "value",
    "Keep this unsent reply.",
  );
});

const CARD_FILES = {
  "page/registry.json": JSON.stringify({
    "lf-test-card": {
      description: "A card that seats the threads about it.",
      attributes: { properties: {} },
      example: '<lf-test-card id="card-example">A card.</lf-test-card>',
    },
  }),
  "page/widgets/lf-test-card.js": widgetFixture("commentable-card"),
};
test("a thread surface without an id reports its failure", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Cards",
      '<h1 id="title">Cards</h1><lf-test-card id="named">A card with an id.</lf-test-card><lf-test-card>A card without one.</lf-test-card>',
    ),
    {
      files: CARD_FILES,
    },
  );
  await openPage(page, served.url);

  const said =
    "<lf-test-card> failed: a widget that shows threads needs an id on each element, and this one has none";
  let logged: string[] = [];
  await expect
    .poll(async () => {
      logged = (await served.readEvents())
        .filter((e) => e.kind === "error")
        .map((e) => String(e["text"] ?? ""));
      return logged.length;
    })
    .toBeGreaterThan(0);
  await consumeBrowserErrors(page, said);
  expect(logged).toHaveLength(1);
  expect(logged[0]!.startsWith(said)).toBe(true);
  await expect(page.locator("lf-test-card:not([id]) .lf-test-comment")).toBeHidden();
  await page.locator("#named .lf-test-comment").click();
  await expect(
    page.locator("#named .lf-test-threads .lf-response-control"),
  ).toBeFocused();
});

test("a component that mounts its seat after it draws seats its threads", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Seats",
      '<h1 id="title">Seats</h1><lf-test-seat id="seat"></lf-test-seat>',
    ),
    {
      files: {
        "page/registry.json": JSON.stringify({
          "lf-test-seat": {
            description: "A seat that offers its threads an outlet once ready.",
            attributes: { properties: {}, required: ["id"] },
            content: "empty",
            example: '<lf-test-seat id="seat-example"></lf-test-seat>',
          },
        }),
        "page/widgets/lf-test-seat.js": widgetFixture("late-thread-seat"),
      },
      events: [
        {
          id: SEAT_ROOTS[0]!,
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Seat this thread here.",
          anchor: { element: "seat" },
        },
      ],
    },
  );
  await openPage(page, served.baseUrl);
  const outlet = page.locator("#seat .test-outlet");
  const markers = page.locator('.lf-margin-marker[data-lf-kinds~="comment"]');
  await expect(markers).toHaveCount(1);
  await expect(outlet.locator(".lf-page-thread")).toHaveCount(0);

  await page.evaluate(() => {
    (document.querySelector("#seat") as Element & { seated: boolean }).seated = true;
  });
  await expect(outlet.locator(".lf-page-thread")).toContainText(
    "Seat this thread here.",
  );
  await expect(markers).toHaveCount(0);
});

test("moving a datum seat keeps the active anchored comment box focus and caret", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Seat handoff",
      '<h1>Seat handoff</h1><lf-test-seat id="seat"></lf-test-seat>',
    ),
    {
      files: {
        "page/registry.json": JSON.stringify({
          "lf-test-seat": {
            description: "An exact datum seat.",
            attributes: {
              properties: { source: { type: "string" } },
              required: ["id"],
            },
            content: "empty",
            inputs: {
              rows: { contract: "text-document", source: "source", property: "value" },
            },
            example: '<lf-test-seat id="seat"></lf-test-seat>',
          },
        }),
        "page/widgets/lf-test-seat.js": widgetFixture("moving-thread-seat"),
      },
      events: [
        {
          id: SEAT_ROOTS[0]!,
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Widget thread",
          anchor: { element: "seat", item: "row" },
        },
      ],
    },
  );
  await openPage(page, served.url);
  await expect(page.locator("[data-seat=a] .lf-page-thread")).toHaveCount(1);

  await page.locator("#seat .open-compose").click();
  const editor = page.locator(".lf-response-control");
  await expect(editor).toBeFocused();
  await writeField(editor, "Keep this typing place.");
  await editor.press("ArrowLeft");
  await editor.press("Shift+ArrowLeft");
  const readSel = () =>
    editor.evaluate((el) => {
      const f = el as HTMLInputElement;
      return [f.selectionStart, f.selectionEnd, f.selectionDirection];
    });
  const before = await readSel();
  const boxSeat = () =>
    page.evaluate(
      () =>
        document
          .querySelector(".lf-anchored-comment-box")
          ?.closest<HTMLElement>("[data-seat]")?.dataset["seat"],
    );
  expect(await boxSeat()).toBe("a");

  await page.evaluate(() => {
    (document.querySelector("#seat") as Element & { side: string }).side = "b";
  });
  await expect(page.locator("[data-seat=b] .lf-page-thread")).toHaveCount(1);
  await expect(page.locator("[data-seat=a] .lf-page-thread")).toHaveCount(0);
  await expect(editor).toBeFocused();
  expect(await readSel()).toEqual(before);
  expect(await boxSeat()).toBe("b");
  await expect(page.locator("[data-seat=b] [data-lf-thread-surface]")).toHaveCount(1);
  await expect(page.locator("[data-seat=a] [data-lf-thread-surface]")).toHaveCount(0);
});

test("over a group that fills a workspace, its comment button stands at the end of what it holds", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Shadows",
      '<h1>Shadows</h1><lf-group id="ask" style="padding: 24px"><h2>How strong?</h2><p>Soft.</p></lf-group>',
      { layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  const group = (await page.locator("#ask").boundingBox())!;
  const button = (await page.locator("#ask .lf-group-comment").boundingBox())!;
  expect(group.width).toBeGreaterThan(1000);
  const gap = group.x + group.width - button.x - button.width;
  expect(gap).toBeGreaterThan(24);
  expect(gap).toBeLessThan(34);
});

test("a group's comment button stands clear of its answers when the page hides its heading", async ({
  page,
  serve,
}) => {
  const answers = (id: string) =>
    `<lf-options id="${id}-a"><lf-option id="${id}-oak">Oak</lf-option><lf-option id="${id}-ash">Ash</lf-option></lf-options>`;
  const served = await serve(
    leafPage(
      "Hidden headings",
      '<h1>Hidden headings</h1><lf-group id="sr"><hgroup><h2 class="sr">Which tree?</h2><p>Both stand.</p></hgroup>' +
        `${answers("sr")}</lf-group><lf-group id="gone"><h2 hidden>Which plank?</h2>` +
        `${answers("gone")}</lf-group><lf-group id="narrow"><h2 class="narrow">Which nail?</h2>` +
        `${answers("narrow")}</lf-group><lf-tabs id="tabs"><lf-tab id="now" label="Now"><p>Now.</p></lf-tab>` +
        `<lf-tab id="later" label="Later"><lf-group id="tabbed"><h2 hidden>Which screw?</h2>${answers("tabbed")}</lf-group></lf-tab></lf-tabs>`,
      {
        head:
          "<style>.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%) }" +
          "@media (width < 600px) { .narrow { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%) } }</style>",
      },
    ),
  );
  await openPage(page, served.url);
  const button = (id: string) => page.locator(`#${id} .lf-group-comment`);
  await expect(button("narrow")).toBeVisible();
  await page.getByRole("tab", { name: "Later" }).click();
  for (const id of ["sr", "gone", "tabbed"]) {
    await expect(button(id)).toHaveCount(0);
    await page.locator(`#${id}-oak .lf-pick`).click();
    await expect(page.locator(`#${id}-oak`)).toHaveAttribute("selected", "");
  }
  // A heading hidden at some widths alone takes its button with it, and brings it back.
  await resized(page, 390, 800);
  await expect(button("narrow")).toHaveCount(0);
  await resized(page, 1100, 800);
  await expect(button("narrow")).toBeVisible();
});

test("widget comment buttons, headingless groups, and targeted compose stay clear and accurate", async ({
  page,
  serve,
}) => {
  const longProse = "Long prose reaching past the toolbar. ".repeat(4);
  const served = await serve(
    leafPage(
      "Comment buttons",
      `<h1>Comment buttons</h1>
      <lf-group id="ship-q"><h2>Ship the fix after checking every recording, focus return, and long heading wrap?</h2>
        <p id="ship-p1">Both recordings preserve focus.</p><p id="ship-p2">The regression test covers Escape and outside presses.</p><pre>${"x".repeat(120)}</pre></lf-group>
      <lf-group id="avail-q"><h2>Available-width group</h2><div data-width="available">Full width strip.</div></lf-group>
      <lf-group id="compact-q"><h2 class="compact">Compact heading</h2><p class="compact-body">${longProse}</p></lf-group>
      <lf-group id="padded-q"><h2 class="compact compact-padded">Padded compact heading</h2><p class="compact-body">Body below a bordered compact heading.</p></lf-group>
      <lf-group id="compact-hg"><hgroup><h4 class="compact">Compact hgroup</h4></hgroup><p class="compact-body">${longProse}</p></lf-group>
      <lf-group id="tall-q"><h2 class="tall">Tall heading</h2><p>Body below a heading taller than the button.</p></lf-group>
      <lf-group id="tall-hg"><hgroup><p>Eyebrow</p><h2>Multi-line hgroup</h2></hgroup><p>Body with default top margin.</p></lf-group>
      <lf-group id="empty-hg" label="Eyebrow only"><hgroup><p class="compact">Eyebrow without heading</p></hgroup><p class="compact-body">No controls without a heading descendant.</p></lf-group>
      <lf-group id="outer-g" label="Outer group"><lf-group id="inner-g"><h2>Inner group</h2><p>Inner body.</p></lf-group></lf-group>
      <lf-group id="code-g" label="Code group"><pre><code>const x = 1;</code></pre></lf-group>
      <lf-group id="hg-g" label="Short label"><hgroup><p>issue #423 · Rhea</p><h2>Close the report?</h2></hgroup><p>Body.</p></lf-group>
      <lf-shot id="shot-compare" before="${BEFORE_SRC}" after="${AFTER_SRC}" alt="the rail"></lf-shot>`,
      {
        head:
          "<style>.compact{margin:0;font-size:.84rem;line-height:1.2}" +
          ".compact-padded{padding-block:4px;border-bottom:1px solid var(--lf-rule)}" +
          ".compact-body{margin:0;font-size:.74rem;line-height:1.32}" +
          ".tall{margin:0;font-size:2.4rem;line-height:1.4}</style>",
      },
    ),
    { files: SHOT_FILES },
  );
  await openPage(page, served.url);

  const editor = page.locator(".lf-response-control");
  const composingSection = async () =>
    (await threadReading.call("composingAbout", page))?.element ?? null;
  const groupBtn = page.locator("#ship-q > .lf-group-controls > .lf-group-comment");
  await expect(groupBtn).toBeVisible();
  await expect(groupBtn).toHaveCSS("opacity", "1");

  const geom = await page.evaluate(() => {
    const h2 = document.querySelector("#ship-q > h2")!;
    const btn = document.querySelector(
      "#ship-q > .lf-group-controls > .lf-group-comment",
    )!;
    const range = document.createRange();
    range.selectNodeContents(h2);
    const b = btn.getBoundingClientRect();
    const g = document.getElementById("avail-q")!;
    const ah2 = g.querySelector("h2")!.getBoundingClientRect();
    const ab = g.querySelector(".lf-group-comment")!.getBoundingClientRect();
    return {
      h2Right: h2.getBoundingClientRect().right,
      btn: { left: b.left, right: b.right, top: b.top, bottom: b.bottom },
      lines: [...range.getClientRects()].map((r) => ({
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
      })),
      avail: {
        h2Left: ah2.left,
        h2Right: ah2.right,
        btnLeft: ab.left,
        btnRight: ab.right,
      },
    };
  });
  expect(geom.btn.right).toBeLessThanOrEqual(geom.h2Right + 1);
  for (const l of geom.lines) {
    expect(
      l.left < geom.btn.right &&
        geom.btn.left < l.right &&
        l.top < geom.btn.bottom &&
        geom.btn.top < l.bottom,
    ).toBe(false);
  }
  await page.locator("#ship-q > h2").hover();
  await expect(
    page.getByRole("button", { name: "Copy link to section" }),
  ).toBeVisible();
  const afterHover = (await groupBtn.boundingBox())!;
  expect(
    Math.abs(afterHover.x + afterHover.width - geom.btn.right),
  ).toBeLessThanOrEqual(1);
  expect(Math.abs(afterHover.y - geom.btn.top)).toBeLessThanOrEqual(1);
  expect(geom.avail.btnLeft).toBeGreaterThan(geom.avail.h2Left);
  expect(geom.avail.btnRight).toBeLessThanOrEqual(geom.avail.h2Right + 1);

  for (const [btn, expectedId] of [
    [groupBtn, "ship-q"],
    [page.locator("#shot-compare .lf-shot-comment"), "shot-compare"],
    [page.locator("#hg-g > .lf-group-controls > .lf-group-comment"), "hg-g"],
  ] as const) {
    await expect(btn).toBeVisible();
    await btn.click();
    await expect(editor).toBeFocused();
    expect(await composingSection()).toBe(expectedId);
    await editor.press("Escape");
    await expect(editor).toBeHidden();
  }

  await page.evaluate(() => {
    const range = document.createRange();
    range.setStart(document.getElementById("ship-p1")!.firstChild!, 5);
    range.setEnd(document.getElementById("ship-p2")!.firstChild!, 14);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
  });
  await page.keyboard.press("c");
  await expect(editor).toBeFocused();
  const about = await threadReading.call("composingAbout", page);
  expect(about?.element).toBe("ship-q");
  expect(about?.detached).toBe(false);
  expect(about?.quote).toContain("recordings");
  expect(about?.quote).toContain("regression");
  await editor.press("Escape");

  const clearance = await page.evaluate(() => {
    const rect = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    const firstLine = (el: Element) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      return [...r.getClientRects()].find((x) => x.width > 0 && x.height > 0)!;
    };
    const read = (id: string) => {
      const h = document.getElementById(id)!.firstElementChild!;
      const hr = h.getBoundingClientRect();
      const p = h.nextElementSibling!;
      const br = document
        .querySelector(`#${id} > .lf-group-controls`)
        ?.getBoundingClientRect();
      return {
        hTop: hr.top,
        hBottom: hr.bottom,
        pTop: p.getBoundingClientRect().top,
        pLineRight: firstLine(p).right,
        bar: br ? { top: br.top, bottom: br.bottom, left: br.left } : null,
      };
    };
    const hl = firstLine(document.querySelector("#compact-q > h2")!);
    const tallH2 = document.querySelector("#tall-q > h2")!;
    return {
      compact: read("compact-q"),
      compactHg: read("compact-hg"),
      compactLineMid: (hl.top + hl.bottom) / 2,
      paddedHeight: rect("#padded-q > h2").height,
      emptyHasBar: document.querySelector("#empty-hg > .lf-group-controls") !== null,
      emptyHeight: rect("#empty-hg > hgroup").height,
      tallH2Height: tallH2.getBoundingClientRect().height,
      tallH2Line: parseFloat(getComputedStyle(tallH2).lineHeight),
      tallH2Floor: parseFloat(getComputedStyle(tallH2).minBlockSize),
      tallHgGap: rect("#tall-hg > p").top - rect("#tall-hg hgroup > h2").bottom,
    };
  });
  for (const item of [clearance.compact, clearance.compactHg]) {
    expect(item.bar).not.toBeNull();
    expect(item.pLineRight).toBeGreaterThan(item.bar!.left);
    expect(item.bar!.top).toBeGreaterThanOrEqual(item.hTop - 0.5);
    expect(item.bar!.bottom).toBeLessThanOrEqual(
      Math.min(item.hBottom, item.pTop) + 0.5,
    );
  }
  const barMid = (clearance.compact.bar!.top + clearance.compact.bar!.bottom) / 2;
  expect(Math.abs(barMid - clearance.compactLineMid)).toBeLessThanOrEqual(1.5);
  expect(
    Math.abs(
      clearance.paddedHeight - (clearance.compact.hBottom - clearance.compact.hTop),
    ),
  ).toBeLessThanOrEqual(0.5);
  expect(clearance.tallH2Line).toBeGreaterThan(clearance.tallH2Floor);
  expect(Math.abs(clearance.tallH2Height - clearance.tallH2Line)).toBeLessThanOrEqual(
    0.5,
  );
  expect(Math.abs(clearance.tallHgGap - 13)).toBeLessThanOrEqual(0.5);
  expect(clearance.emptyHasBar).toBe(false);
  expect(clearance.emptyHeight).toBeLessThan(22);

  const isUnobstructed = (btn: Locator) =>
    btn.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit === el || el.contains(hit);
    });
  await expect(page.locator("#outer-g > .lf-group-controls")).toHaveCount(0);
  const innerBtn = page.locator("#inner-g > .lf-group-controls > .lf-group-comment");
  await expect(innerBtn).toBeVisible();
  await innerBtn.scrollIntoViewIfNeeded();
  expect(await isUnobstructed(innerBtn)).toBe(true);
  await innerBtn.click();
  await expect(editor).toBeFocused();
  expect(await composingSection()).toBe("inner-g");
  await editor.press("Escape");

  await expect(page.locator("#code-g > .lf-group-controls")).toHaveCount(0);
  await page.locator("#code-g pre").hover();
  const copyBtn = page.getByRole("button", { name: "Copy code" });
  await expect(copyBtn).toBeVisible();
  expect(await isUnobstructed(copyBtn)).toBe(true);
});

test(
  "a comment on a picture that names no part stands in its widget's seat",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const picture = `<img src="${BEFORE_SRC}" alt="" width="200">`;
    const served = await serve(
      leafPage(
        "Pictures",
        `<h1>Pictures</h1>
        <lf-shot id="pair" view="pixels" before="${BEFORE_SRC}" after="${AFTER_SRC}" alt="rail"></lf-shot>
        <lf-group id="notes"><h2>Notes</h2><p>${picture}</p></lf-group>
        <lf-test-card id="card">${picture}</lf-test-card>`,
      ),
      { files: { ...SHOT_FILES, ...CARD_FILES } },
    );
    await openPage(page, served.url);
    for (const [id, pressed, mark] of [
      ["pair", ".lf-shotpixels", ".lf-shot-comment"],
      ["notes", "img", ".lf-group-comment"],
      ["card", "img", null],
    ] as const)
      await test.step(id, async () => {
        const widget = page.locator(`#${id}`);
        await altClick(widget.locator(pressed));
        await writeField(page.locator(".lf-response-control"), `About ${id}`);
        await sending(page, "comment", () =>
          page.keyboard.press("ControlOrMeta+Enter"),
        );
        const { anchor } = await lastComment(served);
        expect(anchor).toEqual({
          element: id,
          shown: { excerpt: expect.stringMatching(/^Pressed at/) },
        });
        if (mark)
          await expect(widget.locator(mark)).toHaveAttribute("data-lf-has-threads", "");
        else
          await expect(widget.locator(".lf-test-threads")).toContainText(`About ${id}`);
        await expect(page.locator(`[data-lf-margin-for="${id}"]`)).toHaveCount(0);
        await page.keyboard.press("Escape");
      });
  },
);

test("ThreadMark owns widget threads without a duplicate margin pin", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "ThreadMark lifecycle",
      `<h1>ThreadMark lifecycle</h1>
      <lf-group id="notes-g"><h2>Release notes</h2><p id="notes-p">Keep the release notes concise and verifiable.</p></lf-group>
      <lf-group id="ship-q"><h2>Ship the patch?</h2><lf-options id="ship-choice">
        <lf-option id="opt-a" value="ship">Ship now</lf-option><lf-option id="opt-b" value="wait">Wait</lf-option>
      </lf-options></lf-group>
      <lf-shot id="shot-compare" before="${BEFORE_SRC}" after="${AFTER_SRC}" alt="rail"></lf-shot>`,
    ),
    { files: SHOT_FILES },
  );
  await openPage(page, served.url);

  const notesMark = page.locator("#notes-g > .lf-group-controls > .lf-group-comment");
  const shipMark = page.locator("#ship-q > .lf-group-controls > .lf-group-comment");
  const shotMark = page.locator("#shot-compare .lf-shot-comment");
  const editor = page.locator(".lf-response-control");
  const preview = page.locator("#lf-margin-preview");
  const faint = await tokenColor(page, "--lf-faint");
  const ink = await tokenColor(page, "--lf-ink");
  const accent = await tokenColor(page, "--lf-accent");

  await expect(notesMark).toHaveCSS("color", faint);
  await expect(shotMark).toHaveCSS("color", faint);
  await expect(notesMark).toHaveAttribute("aria-label", "Comment");
  await expect(notesMark).toHaveAttribute("aria-expanded", "false");
  await expect(notesMark).not.toHaveAttribute("data-lf-has-threads", "");
  await expect(page.locator('[data-lf-margin-for="notes-g"]')).toHaveCount(0);
  await expect(page.locator('[data-lf-margin-for="shot-compare"]')).toHaveCount(0);
  await expect(page.locator('[data-lf-margin-for="ship-q"]')).toHaveCount(1);

  // Opening an empty comment box expands the mark (blue border) while keeping the
  // start-a-thread bubble faint — even with the pointer still on the button — and
  // clicking the mark again toggles the box shut.
  await notesMark.click();
  await expect(editor).toBeFocused();
  await expect(notesMark).toHaveAttribute("aria-expanded", "true");
  await expect(notesMark).toHaveCSS("border-top-color", accent);
  await expect(notesMark).toHaveCSS("color", faint);
  await expect(notesMark).not.toHaveAttribute("data-lf-kinds", /./);
  await expect(notesMark.locator(".lf-badges")).toHaveCount(0);

  await notesMark.click();
  await expect(editor).not.toBeVisible();
  await expect(notesMark).toHaveAttribute("aria-expanded", "false");

  // Typing shifts the bubble into standing ink while keeping the put-away dot absent,
  // and clearing back to empty returns it to faint.
  await notesMark.click();
  await expect(editor).toBeFocused();
  await writeField(editor, "First note on release notes");
  await expect(notesMark).toHaveAttribute("data-lf-kinds", "draft");
  await expect(notesMark).toHaveAttribute("aria-expanded", "true");
  await expect(notesMark).toHaveAttribute("aria-label", "Comment, Draft");
  await expect(notesMark).toHaveCSS("color", ink);
  await expect(notesMark).toHaveCSS("border-top-color", accent);
  await expect(notesMark.locator(".lf-badges")).toHaveCount(0);
  await expect(page.locator('[data-lf-margin-for="notes-g"]')).toHaveCount(0);

  await writeField(editor, "");
  await expect(notesMark).not.toHaveAttribute("data-lf-kinds", /./);
  await expect(notesMark).toHaveCSS("color", faint);
  await expect(notesMark).toHaveAttribute("aria-expanded", "true");

  await writeField(editor, "First note on release notes");
  await editor.press("ControlOrMeta+Enter");
  await roundTrip(page);

  await expect(notesMark).toHaveAttribute("data-lf-has-threads", "");
  await expect(notesMark).not.toHaveCSS("color", faint);
  await expect(notesMark).toHaveAttribute("aria-controls", "lf-margin-preview");
  await expect(notesMark).toHaveAttribute("aria-expanded", "true");
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("First note on release notes");
  await expect(page.locator('[data-lf-margin-for="notes-g"]')).toHaveCount(0);

  await notesMark.click();
  await expect(preview).not.toBeVisible();
  await expect(notesMark).toHaveAttribute("aria-expanded", "false");
  await notesMark.click();
  await expect(preview).toBeVisible();
  await expect(notesMark).toHaveAttribute("aria-expanded", "true");
  await preview.getByRole("button", { name: "Close" }).click();
  await expect(preview).not.toBeVisible();
  await expect(notesMark).toBeFocused();
  await notesMark.click();
  await expect(preview).toBeVisible();
  await notesMark.focus();
  await page.keyboard.press("Escape");
  await expect(preview).not.toBeVisible();

  const firstThreadId = (await threadReading.call("threadsIn", page, "notes-g"))[0]?.id;
  expect(firstThreadId).toBeTruthy();
  await served.appendEvent({
    kind: "reply",
    author: "agent",
    parent: firstThreadId,
    revision: 1,
    text: "Should we include the benchmark numbers?",
    question: true,
  });
  await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "Second note on release notes",
    anchor: { element: "notes-g" },
  });
  await told(page);
  await expect(notesMark).toHaveAttribute("data-lf-turn", "user");
  await expect(notesMark.locator(".lf-badges > .lf-unread-dot")).toBeVisible();
  await expect(notesMark.locator(".lf-badges > .lf-badge-count")).toHaveText("2");
  await expect(page.locator('[data-lf-margin-for="notes-g"]')).toHaveCount(0);

  await served.appendEvent({
    kind: "comment",
    author: "agent",
    revision: 1,
    text: "Context on shipping timing",
    anchor: { element: "ship-q" },
  });
  await told(page);
  await expect(shipMark).toHaveAttribute("data-lf-has-threads", "");
  const shipRow = page.locator('[data-lf-margin-for="ship-q"]');
  await expect(shipRow).toHaveCount(1);
  await expect(shipRow.locator(".lf-margin-marker")).toHaveAttribute(
    "data-lf-kinds",
    "question",
  );
  await expect(shipRow.locator(".lf-margin-more")).not.toBeVisible();

  await served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "Word choice check",
    anchor: { element: "notes-p", quote: "concise and verifiable" },
  });
  await told(page);
  await expect(page.locator('[data-lf-margin-for="notes-p"]')).toHaveCount(1);
  await expect(page.locator('[data-lf-margin-for="notes-g"]')).toHaveCount(0);

  for (const t of (await threadReading.call("threadsIn", page, "notes-g")).filter(
    (x) => x.element === "notes-g",
  )) {
    await served.appendEvent({
      kind: "resolve",
      author: "user",
      thread: t.id,
      revision: 1,
    });
  }
  await told(page);
  await expect(notesMark).not.toHaveAttribute("data-lf-has-threads", "");
  await expect(notesMark).toHaveAttribute("aria-label", "Comment");
  await expect(notesMark.locator(".lf-badges")).toHaveCount(0);
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(notesMark).toHaveCSS("color", faint);

  await shotMark.click();
  await expect(editor).toBeFocused();
  await writeField(editor, "Draft about screenshot contrast");
  await expect(shotMark.locator(".lf-badges")).toHaveCount(0);

  // Pressing the mark toggles the open draft box shut and adds the put-away dot.
  await shotMark.click();
  await expect(editor).not.toBeVisible();
  await expect(shotMark).toHaveAttribute("aria-expanded", "false");
  await expect(shotMark).toHaveAttribute("data-lf-kinds", "draft");
  await expect(
    shotMark.locator(".lf-badges > .lf-unread-dot[data-lf-drafts]"),
  ).toBeVisible();
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(shotMark).toHaveCSS("color", ink);
  await expect(page.locator('[data-lf-margin-for="shot-compare"]')).toHaveCount(0);

  await shotMark.click();
  await expect(editor).toBeFocused();
  await expect(shotMark).toHaveAttribute("aria-expanded", "true");
  await expect(shotMark.locator(".lf-badges")).toHaveCount(0);
  expect(await storedDraftText(page, 'comment:[["element","shot-compare"]]')).toBe(
    "Draft about screenshot contrast",
  );
  await editor.press("ControlOrMeta+Enter");
  await roundTrip(page);
  await expect(shotMark).toHaveAttribute("data-lf-has-threads", "");
  await expect(page.locator('[data-lf-margin-for="shot-compare"]')).toHaveCount(0);
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("Draft about screenshot contrast");
});
