/** What a thread stands on and how its card shows it: passage links, marks on widgets in
 *  an agent's reply, armed cursors, and quotes of words the page has since rewritten. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as LeafCommands from "../../../in_page/leaf_commands.ts";
import type * as ThreadsInPanel from "../../../../dev/in_page/threads_in_panel.ts";
import type * as Focus from "../../../in_page/focus.ts";
import type * as ThreadsTargets from "../../../in_page/threads_targets.ts";
import {
  appendAgentReply,
  appendComment,
  cursorAt,
  openPanelThread,
  selectionField,
  selectWords,
  threadRow,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import {
  expectNear,
  openPage,
  panelSettled,
  rendered,
  resized,
  sending,
  told,
  waitForRevision,
} from "../../harness/waits.ts";
import { altClick, lastComment, openCompactComment } from "../aim/helpers.ts";
import {
  marginCard,
  markerFor,
  optionsGroup,
  panelThread,
  serveMonthItems,
} from "./support.ts";
import { widgetFiles } from "../../harness/widget-fixture.ts";

test.use({ watchShifts: false });

async function seedReply(
  served: ServedPage,
  markup: string,
  anchorId: string,
): Promise<void> {
  await appendComment(served, "Which store?", { id: "tv-decisioned" });
  await served.appendEvent({
    kind: "reply",
    author: "agent",
    parent: "tv-decisioned",
    revision: 1,
    text: `Depends what you want to keep:\n\n${markup}`,
  });
  await appendComment(served, "Redis, and say why in the patch.", {
    id: "tv-on-it",
    anchor: { element: anchorId },
  });
}

async function openFromThreads(page: Page, root: string): Promise<Locator> {
  await (await threadRow(page, root)).click();
  const view = panelThread(page, root);
  const margin = marginCard(page, root);
  await expect(view.or(margin).filter({ visible: true }).first()).toBeVisible();
  await rendered(page);
  if ((await view.filter({ visible: true }).count()) > 0) {
    await panelSettled(page, true, "thread");
    return view;
  }
  return margin;
}

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const leafCommands = inPage<typeof LeafCommands>("tests/in_page/leaf_commands.js");
const threadsInPanel = inPage<typeof ThreadsInPanel>("dev/in_page/threads_in_panel.js");
const threadsTargets = inPage<typeof ThreadsTargets>(
  "tests/in_page/threads_targets.js",
);

const REPLY_TRAVEL_PAGE = leafPage(
  "travel",
  `<h1 id='tv-h'>Session store</h1>${Array.from({ length: 40 }, (_, n) => `<p id='tv-p${n}'>Paragraph ${n}. ${"Words enough to wrap the column. ".repeat(8)}</p>`).join("")}`,
);

const ARMED_PAGE = leafPage(
  "Armed cursors",
  '<section id="items"><p id="item">Words in an item.</p><p id="marked">Words in a marked item.</p>' +
    '<p id="stops">A marked item holding <span id="stop" tabindex="0">a tab stop</span> beside its words.</p>' +
    '<p id="passage">Words around <span class="quoted">a marked passage</span> in an item.</p>' +
    '<p id="drafted">Words a draft will stand on.</p><p id="helped">Words in an item that states its own cursor.</p>' +
    '<p id="links"><a id="link" href="#items">A link in an item</a></p>' +
    '<p id="pictured"><img id="picture" alt="A teal square" width="40" height="40" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2240%22 height=%2240%22%3E%3Crect width=%2240%22 height=%2240%22 fill=%22teal%22/%3E%3C/svg%3E"></p></section>',
  { head: "<style>#items #helped { cursor: help; }</style>" },
);

const ARMED_CURSORS: Readonly<Record<string, readonly [string, string, string]>> = {
  "words in an item": ["auto", "pointer", "pointer"],
  "beside the column": ["auto", "auto", "auto"],
  "words in a marked item": ["auto", "pointer", "pointer"],
  "a tab stop in a marked item": ["pointer", "pointer", "pointer"],
  "a marked passage": ["pointer", "pointer", "pointer"],
  "a link in an item": ["pointer", "pointer", "pointer"],
  "an item that states its own cursor": ["help", "pointer", "pointer"],
  "a picture that opens larger": ["zoom-in", "pointer", "pointer"],
};

interface QuoteSubjectWindow extends Window {
  quoteSubject?: { show(label: string, body: string): void };
}

const isOverflowing = (el: Locator) =>
  el.evaluate((n) => n.scrollHeight > n.clientHeight);
const isWhole = (el: Locator) =>
  el.evaluate((n) => n.scrollHeight <= n.clientHeight + 1);

async function withAlt<T>(page: Page, body: () => Promise<T>): Promise<T> {
  await page.keyboard.down("Alt");
  try {
    return await body();
  } finally {
    await page.keyboard.up("Alt");
  }
}

async function commentSelected(
  page: Page,
  passage: string,
  text: string,
  touch = false,
): Promise<void> {
  await selectWords(page, passage);
  if (touch) await selectionField(page).tap();
  await writeField(page.locator(".lf-anchored-comment-box-draft leaf-text"), text);
  await sending(page, "passage comment", () =>
    page.locator(".lf-anchored-comment-box-draft button.lf-compose-submit").click(),
  );
  await told(page);
}

test("marks in tabs, armed buttons, and controls over marked words keep their press behavior", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Targets and controls",
      '<lf-tabs id="views"><lf-tab id="first" label="First"><p id="inside">Commented words in the first tab.</p></lf-tab><lf-tab id="second" label="Second">Other words.</lf-tab></lf-tabs>' +
        '<p><button id="act">Act</button> <button id="twin">Twin</button></p>' +
        '<lf-group id="cache-q" label="Which cache should the importer use?"><h2>Which cache should the importer use?</h2>' +
        '<p id="words">Both hold a day of results.</p>' +
        '<p>Only a <lf-gloss id="durable">durable store<span popover>It survives a restart.</span></lf-gloss> keeps them.</p>' +
        '<p><label><input type="checkbox" id="wal-on"> Turn on the <lf-gloss id="wal">WAL<span popover>A log before it lands.</span></lf-gloss></label></p>' +
        '<lf-options id="cache"><lf-option id="cache-memory" label="In memory"><strong>In memory</strong> Nothing new.</lf-option>' +
        '<lf-option id="cache-redis" label="Redis"><strong>Redis</strong> One more service.</lf-option></lf-options></lf-group>',
    ),
  );
  await appendComment(served, "About this.", {
    id: "inside-thread",
    anchor: { element: "inside", quote: "Commented words" },
  });
  await appendComment(served, "About button.", {
    id: "act-thread",
    anchor: { element: "act" },
  });
  for (const quote of [
    "Redis",
    "durable store",
    "WAL",
    "Both hold a day of results.",
  ]) {
    await appendComment(served, `About ${quote}?`, {
      anchor: { element: "cache-q", quote },
    });
  }
  await openPage(page, served.url);
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) >= 5);

  await test.step("a press a widget takes opens no thread marked over it", async () => {
    const card = page.locator(".lf-margin-preview");
    await page.locator("#cache-redis strong").click();
    await expect(page.locator("#cache-redis .lf-pick")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.locator("#wal").click();
    await expect(page.locator("#wal [aria-expanded]")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(page.locator("#wal-on")).not.toBeChecked();
    const walLabel = page.locator("label:has(#wal-on)");
    await walLabel.click({
      position: { x: 30, y: (await walLabel.boundingBox())!.height / 2 },
    });
    await expect(page.locator("#wal-on")).toBeChecked();
    await page.locator("#durable").click();
    await expect(page.locator("#durable [aria-expanded]")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await rendered(page);
    await expect(card).toBeHidden();

    const words = page.locator("#words");
    await words.click({
      position: { x: 12, y: (await words.boundingBox())!.height / 2 },
    });
    await expect(card.locator("leaf-text")).toBeFocused();
    await card.getByRole("button", { name: "Close thread card", exact: true }).click();
    await expect(card).toBeHidden();
  });

  await test.step("an armed button keeps its cursor whether or not a thread marks it", async () => {
    await expect(page.locator('[data-lf-margin-for="act"]')).toHaveCount(1);
    const armed: Record<string, string> = {};
    for (const id of ["twin", "act"] as const) {
      await page.locator(`#${id}`).hover();
      armed[id] = await withAlt(page, async () => {
        await expect(page.locator("[data-lf-aimed]")).toHaveId(id);
        return page.locator(`#${id}`).evaluate((el) => getComputedStyle(el).cursor);
      });
    }
    expect(armed["act"]).toBe(armed["twin"]);
  });

  await test.step("a thread mark inside a tab panel opens on press", async () => {
    await expect(page.locator("#first")).toHaveAttribute("tabindex", "0");
    const passage = page.locator("#inside");
    await passage.scrollIntoViewIfNeeded();
    const at = await page.evaluate(() => {
      const inside = document.getElementById("inside")!;
      for (const range of CSS.highlights.get("lf-mark") ?? []) {
        if (!inside.contains(range.startContainer)) continue;
        const r = (range as Range).getClientRects()[0]!;
        return [r.left + r.width / 2, r.top + r.height / 2] as const;
      }
      throw new Error("no lf-mark range inside #inside");
    });
    await page.mouse.move(at[0], at[1]);
    await expect(passage).toHaveCSS("cursor", "pointer");
    await page.mouse.click(at[0], at[1]);
    await expect(marginCard(page, "inside-thread")).toBeVisible();
  });
});

test("a thread on words a widget renders in shadow DOM stands where the widget does", async ({
  page,
  serve,
}) => {
  const served = await serve(
    PANEL_PAGE.replace(
      /<lf-diff id="how-patch">[\s\S]*?<\/lf-diff>/,
      '<lf-words-tree id="how-patch"></lf-words-tree>',
    ),
    {
      files: widgetFiles(
        "lf-words-tree",
        {
          description: "A project-supplied tree.",
          attributes: { properties: {}, required: ["id"] },
          content: "empty",
          shadow: true,
          example: '<lf-words-tree id="example"></lf-words-tree>',
        },
        "shadow-word",
      ),
    },
  );
  const lede = await appendComment(served, "Six weeks reads long.", {
    anchor: { element: "lede" },
  });
  const patch = await appendComment(served, "Twelve is arbitrary.", {
    anchor: { element: "how-patch", quote: "lf-words-tree" },
  });
  const both = await appendComment(served, "Answer this one first.", {
    anchor: { element: "merge-both" },
  });

  await openPage(page, served.url);
  expect(
    await page.evaluate(() => {
      const root = document.getElementById("how-patch")?.shadowRoot;
      return (
        Boolean(root) &&
        [...(CSS.highlights.get("lf-mark") ?? [])].some((r) =>
          root!.contains(r.startContainer),
        )
      );
    }),
  ).toBe(true);
  for (const thread of [lede, patch, both]) {
    await page.keyboard.press("t");
    await expect(
      page.locator(`.lf-page-thread[data-lf-thread="${thread}"]`),
    ).toBeFocused();
  }
});

test(
  "an armed page shows each place the cursor its press keeps",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(ARMED_PAGE);
    for (const [id, anchor] of [
      ["on-marked", { element: "marked" }],
      ["on-stops", { element: "stops", quote: "holding a tab stop beside" }],
      ["on-passage", { element: "passage", quote: "a marked passage" }],
    ] as const) {
      await appendComment(served, "About this.", { id, anchor });
    }
    await seedReply(
      served,
      optionsGroup(
        "tv-decision-region",
        "Which store should I write up?",
        "tv-decision",
        [["tv-redis", "Redis"]],
      ),
      "tv-decision-region",
    );
    await openPage(page, served.url);
    await resized(page, 1280, 900);
    await rendered(page);

    const mid = async (sel: string, x?: number): Promise<readonly [number, number]> => {
      const b = (await page.locator(sel).first().boundingBox())!;
      return [b.x + (x ?? b.width / 2), b.y + b.height / 2];
    };
    const itemMid = await mid("#item", 20);
    const places: Record<string, readonly [number, number]> = {
      "words in an item": itemMid,
      "beside the column": [40, itemMid[1]],
      "words in a marked item": await mid("#marked", 20),
      "a tab stop in a marked item": await mid("#stop"),
      "a marked passage": await mid("#passage .quoted"),
      "a link in an item": await mid("#link"),
      "an item that states its own cursor": await mid("#helped", 20),
      "a picture that opens larger": await mid("#picture"),
    };
    const seen = async (pt: readonly [number, number]) => {
      await page.mouse.move(pt[0], pt[1]);
      await rendered(page);
      return cursorAt(page, pt[0], pt[1]);
    };
    const legend = page.locator(".lf-legend-box");
    const found: Record<string, string[]> = {};
    for (const [name, pt] of Object.entries(places)) found[name] = [await seen(pt)];
    for (const [name, pt] of Object.entries(places)) {
      await page.mouse.move(pt[0], pt[1]);
      found[name]!.push(await withAlt(page, () => seen(pt)));
    }
    await focusInPage.call("releaseFocus", page);
    await page.keyboard.press("l");
    await expect(legend.first()).toBeAttached();
    for (const [name, pt] of Object.entries(places)) found[name]!.push(await seen(pt));
    await page.keyboard.press("l");
    await expect(legend).toHaveCount(0);
    expect(found).toEqual(ARMED_CURSORS);

    const drafted = await mid("#drafted", 20);
    await page.mouse.move(drafted[0], drafted[1]);
    await withAlt(page, () => page.mouse.click(drafted[0], drafted[1]));
    await expect(page.locator("#drafted")).toHaveAttribute(
      "data-lf-mark",
      /\bpending\b/,
    );
    expect([await seen(drafted), await withAlt(page, () => seen(drafted))]).toEqual([
      "auto",
      "pointer",
    ]);
    await page.keyboard.press("Escape");

    await openPanelThread(page, "tv-decisioned");
    await rendered(page);
    await expect(page.locator(".lf-fp-view #tv-decision-region")).toBeVisible();
    const heading = await mid(".lf-fp-view #tv-decision-region h3", 20);
    const chrome = [await seen(heading), await withAlt(page, () => seen(heading))];
    await focusInPage.call("releaseFocus", page);
    await page.keyboard.press("l");
    await expect(legend.first()).toBeAttached();
    chrome.push(await seen(heading));
    expect(chrome).toEqual(["auto", "auto", "auto"]);
  },
);

test("a boxless widget in a reply still shows the parts it paints", async ({
  page,
  serve,
}) => {
  const served = await serve(
    REPLY_TRAVEL_PAGE.replace(
      "</head>",
      "<style>.lf-chrome lf-options { display: contents }</style>\n</head>",
    ),
  );
  await seedReply(
    served,
    '<lf-options id="tv-decision"><lf-option id="tv-redis" selected>Redis</lf-option></lf-options>',
    "tv-decision",
  );
  await openPage(page, served.url);
  await resized(page, 1280, 900);
  await openPanelThread(page, "tv-decisioned");
  const drawn = await threadsTargets.call(
    "drawing",
    page.locator(".lf-fp-view #tv-decision"),
  );
  expect(drawn.height).toBe(0);
  expect(drawn.parts.length).toBeGreaterThan(0);
});

test("thread heads name rewrites and the heading hierarchy over their words", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Release notes",
      '<p id="lede">Read this first.</p><p id="p-swap">The wall is <lf-suggestion id="swap"><lf-old>red</lf-old><lf-new>blue</lf-new></lf-suggestion> now.</p>' +
        '<h1 id="title">Release plan</h1><h2 id="first">Staging</h2><p id="staging">Staging takes a day.</p>' +
        '<h2 id="rollout">Rollout</h2><h3 id="canary">Canary hosts</h3><p id="hosts">Two hosts take the first build.</p>',
    ),
  );
  const onSwap = await appendComment(served, "Neither.", {
    anchor: { element: "swap" },
  });
  const onWords = await appendComment(served, "Which hosts?", {
    anchor: { element: "hosts", quote: "Two hosts" },
  });
  const onLede = await appendComment(served, "Is this needed?", {
    anchor: { element: "lede", quote: "Read this" },
  });
  const onHeading = await appendComment(served, "Rename this?", {
    anchor: { element: "rollout" },
  });

  await page.clock.install();
  await openPage(page, served.url);
  await expect(
    (await openFromThreads(page, onSwap)).locator(".lf-quote-label"),
  ).toHaveText("§ rewrite · red → blue");
  await threadsInPanel.call("choose", page);
  for (const [thread, label] of [
    [onWords, "Release plan › Rollout › Canary hosts"],
    [onLede, "Release notes"],
  ] as const) {
    const head = (await openFromThreads(page, thread)).locator(".lf-thread-quote-head");
    await expect(head.locator(".lf-quote-label")).toHaveText(label);
    await expect(head).not.toHaveAttribute("title", /.*/);
  }
  const head = (await openFromThreads(page, onHeading)).locator(
    ".lf-thread-quote-head",
  );
  await expect(head.locator(".lf-quote-label")).toHaveText("§ heading · Rollout");
  await expect(head).not.toHaveAttribute("title", /.*/);
  await expect(head.locator(".lf-quote-label")).toHaveAttribute(
    "title",
    "Release plan",
  );
});

test("whole-item anchoring survives rewording and short retained references offer no disclosure", async ({
  browser,
  serve,
}) => {
  await test.step("triple-click on a list item anchors to that item across a rewording revision", async () => {
    const item =
      '<li id="item-54"><strong>#54 A faster line.</strong> Nine idle messages.</li>';
    const source = leafPage(
      "open items",
      `<ul id="open-items"><li id="item-53"><strong>#53 Earlier.</strong> Stays.</li>${item}<li id="item-59"><strong>#59 Later.</strong></li></ul>`,
    );
    const served = await serve(source);
    const page = await openPage(await browser.newPage(), served.baseUrl);
    await commentSelected(page, "#item-54", "sure, check this out");
    const root = (await served.readEvents()).find((e) => e.kind === "comment")!;
    expect((root["anchor"] as { element?: string }).element).toBe("item-54");
    await served.publish(
      2,
      source.replace(item, '<li id="item-54"><strong>#54 Why six forks.</strong></li>'),
      "Reworded #54",
    );
    await waitForRevision(page, 2);
    expect(
      (await served.readEvents()).flatMap((e) =>
        Object.values((e["moved"] as Record<string, unknown> | undefined) ?? {}),
      ),
    ).toEqual([{ element: "item-54" }]);
  });

  await test.step("retained references with nothing hidden offer no disclosure", async () => {
    const source = leafPage(
      "Short retained reference",
      '<h1 id="title">Plan</h1><p id="plan-quoted">Manual review first.</p><p id="plan-whole">Manual review second.</p>',
    );
    const served = await serve(source);
    const quotedRoot = await appendComment(served, "Still apply?", {
      anchor: { element: "plan-quoted", quote: "Manual review first." },
    });
    const wholeRoot = await appendComment(served, "Whole section apply?", {
      anchor: { element: "plan-whole" },
    });
    const page = await openPage(await browser.newPage(), served.baseUrl);
    await served.publish(
      2,
      source
        .replace(
          '<p id="plan-quoted">Manual review first.</p>',
          '<p id="new-plan-quoted">Automatic review.</p>',
        )
        .replace(
          '<p id="plan-whole">Manual review second.</p>',
          '<p id="new-plan-whole">Automatic review two.</p>',
        ),
      "Replaced the plans",
    );
    await waitForRevision(page, 2);
    for (const root of [quotedRoot, wholeRoot]) {
      const card = await openFromThreads(page, root);
      await expect(card.locator(".lf-thread-quote-head")).toBeVisible();
      await expect(card.locator(".lf-quote-label").getByRole("button")).toHaveCount(0);
    }
  });
});

for (const { name, removed, touch } of [
  { name: "detached-keyboard", removed: true, touch: false },
  { name: "rewritten-keyboard", removed: false, touch: false },
  { name: "detached-touch", removed: true, touch: true },
] as const) {
  test(`original quoted words remain readable after the page rewrites them (${name})`, async ({
    browser,
    browserName,
    serve,
  }) => {
    test.skip(
      touch && browserName === "firefox",
      "Playwright Firefox emulates no mobile touch",
    );
    const old =
      "The earlier plan keeps the conversation beside the selected passage. ".repeat(
        12,
      ) + "FINAL IMPORTANT WORDS: manual review before release.";
    const section = `<section id="plan"><h2>Earlier plan</h2><p id="passage">${old}</p></section>`;
    const source = leafPage(
      "Retained quotation",
      `<h1 id="title">Release plan</h1>${section}`,
    );
    const served = await serve(source);
    const ctx = await browser.newContext({
      viewport: touch ? { width: 390, height: 844 } : { width: 1200, height: 900 },
      hasTouch: touch,
      isMobile: touch,
    });
    const page = await openPage(await ctx.newPage(), served.baseUrl);
    await commentSelected(page, "#passage", "Please revisit this earlier plan.", touch);
    const root = (await served.readEvents()).find((e) => e.kind === "comment")!;
    const replacement = source.replace(
      section,
      `<section id="${removed ? "current" : "plan"}"><h2>Current plan</h2><p${removed ? "" : ' id="passage"'}>The revised plan uses automatic review.</p></section>`,
    );

    if (removed) {
      fs.writeFileSync(path.join(served.pageDir, "index.html"), replacement, "utf8");
      await served.run([
        "thread",
        "reply",
        served.pageDir,
        String(root["id"]),
        "--detach",
        "--done",
        "--text",
        "The earlier plan has been removed.",
      ]);
    } else {
      await served.publish(2, replacement, "Rewrote the plan");
    }

    await waitForRevision(page, 2);
    await threadsInPanel.call("choose", page);
    const card = await openFromThreads(page, String(root["id"]));
    const quote = card.locator(".lf-thread-quote");
    await expect(quote).toContainText("FINAL IMPORTANT WORDS");
    if (!removed) await expect(card.locator(".lf-anchor-status")).toHaveText("Changed");
    await expect(quote).not.toHaveAttribute("role", "button");
    expect(await isOverflowing(quote)).toBe(true);
    const disclosure = card.locator(".lf-quote-label").getByRole("button");
    await expect(disclosure).toBeVisible();
    const before = (await disclosure.boundingBox())!;

    if (touch) {
      expect(
        await disclosure.evaluate((press) => {
          const box = press.getBoundingClientRect();
          const x = box.left + box.width / 2;
          const y = box.top + box.height / 2;
          return [-21.5, 21.5].every((by) => {
            const at = document.elementFromPoint(x, y + by);
            return at === press || (at !== null && press.contains(at));
          });
        }),
      ).toBe(true);
      await disclosure.tap();
    } else {
      await disclosure.focus();
      await page.keyboard.press("Enter");
    }
    const expectStaysOpen = async () => {
      await expect(disclosure).toHaveAttribute("aria-expanded", "true");
      expect(await isWhole(quote)).toBe(true);
    };
    await expectStaysOpen();
    const after = (await disclosure.boundingBox())!;
    expectNear(after.x, before.x, 1);
    expectNear(after.y, before.y, 1);

    await appendAgentReply(
      served,
      String(root["id"]),
      "I am checking the review requirement.",
    );
    await told(page);
    await expectStaysOpen();

    await served.publish(
      removed ? 2 : 3,
      replacement.replace("</main>", '<p id="extra">Unrelated note.</p></main>'),
      "Added a separate note",
    );
    await waitForRevision(page, 3);
    await expectStaysOpen();

    if (touch) await disclosure.tap();
    else await disclosure.click();
    await expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(await isOverflowing(quote)).toBe(true);
  });
}

test("a long quote of replaced data has a local reading", async ({ page, serve }) => {
  const old = "The earlier deployment required a manual review before rollout. ".repeat(
    12,
  );
  const served = await serve(
    leafPage(
      "Earlier data quotation",
      '<h1 id="title">Deployment review</h1><lf-text-document id="source" source="document"></lf-text-document>',
    ),
  );
  await served.setData("document", old);
  await openPage(page, served.baseUrl);
  await commentSelected(
    page,
    "#source .lf-text-document-run > *",
    "Does the manual review still apply?",
  );
  await served.setData("document", "The deployment now uses automatic review.");
  await told(page);

  const root = (await served.readEvents()).find((e) => e.kind === "comment")!;
  const card = await openFromThreads(page, String(root["id"]));
  const quote = card.locator(".lf-thread-quote");
  await expect(card.locator(".lf-thread-quote-head")).toHaveAttribute(
    "data-lf-detached",
    "",
  );
  expect(await isOverflowing(quote)).toBe(true);
  const disclosure = card.locator(".lf-quote-label").getByRole("button");
  await expect(disclosure).toBeVisible();
  const compact = (await card.boundingBox())!.height;
  const compactQuote = (await quote.boundingBox())!.height;

  await disclosure.click();
  expect(await isWhole(quote)).toBe(true);
  await rendered(page);
  expect((await quote.boundingBox())!.height).toBeGreaterThan(compactQuote);
  expectNear((await card.boundingBox())!.height, compact, 0.5);
  expect(await isOverflowing(card)).toBe(true);

  await disclosure.click();
  await rendered(page);
  expectNear((await card.boundingBox())!.height, compact, 0.5);
  expect(await isOverflowing(quote)).toBe(true);
});

const QUOTE_SUBJECT = widgetFiles(
  "lf-quote-subject",
  {
    description: "A named subject whose wording changes.",
    attributes: {
      properties: {
        "data-words": { type: "string" },
        source: { type: "string" },
      },
      required: ["id"],
    },
    content: "empty",
    inputs: {
      words: { contract: "text-document", source: "source", property: "value" },
    },
    example: '<lf-quote-subject id="example"></lf-quote-subject>',
  },
  "quote-subject",
);

test("the agent opens a thread on an item the page drew, and it follows the item", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "A drawn subject",
      `<h1 id="title">Release review</h1><lf-quote-subject id="subject" data-words="A human reviews each release."></lf-quote-subject>`,
    ),
    { files: QUOTE_SUBJECT },
  );
  const leaf = (...args: string[]) => served.leafJson<Record<string, unknown>>(args);
  expect(await leaf("page", "state", served.pageDir, "subject")).toMatchObject({
    findings: [
      {
        text: expect.stringContaining(`\`leaf page check ${served.pageDir} --render\``),
      },
    ],
  });
  await leaf("page", "check", served.pageDir, "--render");
  expect(await leaf("page", "state", served.pageDir, "subject")).toMatchObject({
    widget: { parts: [{ id: "plan", label: "Old plan" }] },
  });
  const { id, anchor } = await leaf(
    ...["thread", "create", served.pageDir, "--title", "Reviewers", "--text", "Who?"],
    ...["--element", "subject", "--part", "plan"],
  );
  expect(anchor).toEqual({ element: "subject", item: "plan", identity: "plan" });

  await openPage(page, served.baseUrl);
  const card = await openFromThreads(page, String(id));
  const label = card.locator(".lf-quote-label");
  await expect(label).toContainText("Old plan");
  await page.evaluate(() =>
    (window as QuoteSubjectWindow).quoteSubject!.show("Current plan", "None does."),
  );
  await expect(label).toContainText("Current plan");
  expect(await threadsTargets.call("anchorReading", page, String(id))).toEqual({
    kind: "element",
    exact: true,
    status: "exact",
  });
});

test("a changed datum keeps its old words open when its label changes", async ({
  page,
  serve,
}) => {
  const old = "The original requirement keeps a human review before release. ".repeat(
    12,
  );
  const served = await serve(
    leafPage(
      "Retained subject words",
      `<h1 id="title">Release review</h1><lf-quote-subject id="subject" data-words="${old}"></lf-quote-subject>`,
    ),
    {
      files: QUOTE_SUBJECT,
    },
  );
  await openPage(page, served.baseUrl);
  await commentSelected(page, "#subject p", "Does the original review still apply?");
  const comment = (await served.readEvents()).find((e) => e.kind === "comment")!;
  // The agent reads the name the user's comment box gave the datum beside its key.
  const read = await served.leafJson<{ thread: { anchor: Record<string, unknown> } }>([
    "page",
    "state",
    served.pageDir,
    String(comment["id"]),
  ]);
  expect(read.thread.anchor).toMatchObject({
    item: "plan",
    shown: { label: "Old plan" },
  });
  await page.evaluate(() =>
    (window as QuoteSubjectWindow).quoteSubject!.show(
      "Old plan",
      "The revised requirement uses automatic review.",
    ),
  );
  expect(
    await threadsTargets.call("anchorReading", page, String(comment["id"])),
  ).toEqual({ kind: "element", exact: false, status: "fallback" });

  const card = await openFromThreads(page, String(comment["id"]));
  const quote = card.locator(".lf-thread-quote");
  await expect(card.locator(".lf-anchor-status")).toHaveText("Changed");
  const disclosure = card.locator(".lf-quote-label").getByRole("button");
  await disclosure.click();
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
  await rendered(page);
  const readRoom = () =>
    quote.evaluate((el) => ({
      height: el.clientHeight,
      words: el.scrollHeight,
      whole: el.scrollHeight <= el.clientHeight + 1,
      scrolls: ["auto", "scroll"].includes(getComputedStyle(el).overflowY),
    }));
  const opened = await readRoom();
  await page.evaluate(() =>
    (window as QuoteSubjectWindow).quoteSubject!.show(
      "Current plan",
      "The revised requirement uses automatic review.",
    ),
  );
  await rendered(page);
  expect(await card.locator(".lf-quote-label").innerText()).toContain("Current plan");
  await expect(disclosure).toHaveAttribute("aria-expanded", "true");
  expect(await readRoom()).toEqual(opened);
  expect(opened.whole || opened.scrolls).toBe(true);
});

test("a card names the item it is about while its widget doesn't draw it", async ({
  page,
  serve,
}) => {
  const served = await serveMonthItems(serve);
  await openPage(page, served.url);
  await page.getByRole("button", { name: "Pear in March" }).focus();
  await page.keyboard.press("c");
  await writeField(page.locator(".lf-response-control"), "Too early?");
  await sending(page, "the comment", () => page.keyboard.press("ControlOrMeta+Enter"));
  const [comment] = (await served.readEvents()).filter((e) => e.kind === "comment");
  const said = marginCard(page, String(comment!["id"])).locator(".lf-quote-label");
  await expect(marginCard(page, String(comment!["id"]))).toBeVisible();
  await expect(said).toBeHidden();

  await page.keyboard.press("Escape");
  await page.getByLabel("Month").fill("2");
  await page.locator("#t").click();
  await markerFor(page, "beds").first().click();
  await expect(said).toHaveText("§ Pear in March");
  await expect(said).toBeVisible();
});

test("a comment on an item keeps the words drawn when it was begun, and nothing hidden or typed", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Counts",
      '<h1 id="title">Counts</h1>' +
        '<lf-quote-subject id="subject" data-words="111"></lf-quote-subject>' +
        '<lf-draft id="note"><pre>Secret</pre></lf-draft>',
    ),
    { files: QUOTE_SUBJECT },
  );
  await openPage(page, served.url);
  const row = page.locator("#subject [data-lf-item]");
  const show = (label: string, words: string) =>
    page.evaluate(
      ([name, body]) => (window as QuoteSubjectWindow).quoteSubject!.show(name!, body!),
      [label, words],
    );
  const draw = (markup: string) =>
    row.evaluate((el, html) => (el.innerHTML = html), markup);
  const send = async () => {
    await sending(page, "the comment", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    const { anchor } = await lastComment(served);
    await page.keyboard.press("Escape");
    return anchor;
  };

  // A thread a widget starts has them too.
  await sending(page, "the widget's thread", () =>
    leafCommands.call("startThread", page, "Why?", {
      element: "subject",
      item: "plan",
    }),
  );
  expect((await lastComment(served)).anchor["shown"]).toEqual({
    label: "Old plan",
    excerpt: "111",
  });
  await page.keyboard.press("Escape");

  // A box emptied and closed begins again. One closed on words keeps what they are about.
  await altClick(row);
  await openCompactComment(page, "a");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await show("Old plan", "275");
  await altClick(row);
  await openCompactComment(page, "Is this right?");
  await page.keyboard.press("Escape");
  await show("New plan", "283");
  await altClick(row);
  await openCompactComment(page);
  expect((await send())["shown"]).toEqual({ label: "Old plan", excerpt: "275" });

  const comment = async (at: Locator) => {
    await altClick(at);
    await openCompactComment(page, "Is this right?");
    return send();
  };
  await draw(
    '<b>7 up</b> <span hidden>Secret</span><span style="display: none">Secret</span>',
  );
  await row.evaluate((el) => el.append(document.querySelector("#note")!));
  expect((await comment(row.locator("b")))["shown"]).toEqual({
    label: "New plan",
    excerpt: "7 up",
  });
  await draw('<b>Notes</b> <span contenteditable="true">My secret</span>');
  expect((await comment(row.locator("b")))["shown"]).toEqual({ label: "New plan" });
});
