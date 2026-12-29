/** Rewriting a message the user sent: opening by keyboard or control, inline
 *  geometry across surfaces, saving exact words, pictures, and refused/overtaken edits. */
import fs from "node:fs";
import path from "node:path";
import {
  type Browser,
  type BrowserContext,
  devices,
  firefox,
  type Locator,
  type Page,
} from "playwright/test";
import {
  appendAgentReply,
  appendComment,
  appendUserReply,
  dispatchPaste,
  drawOver,
  EDITOR_ROOTS,
  type EditorRootsWindow,
  openPanelThread,
  PANEL_THREAD,
  storedDrafts,
  storedDraftText,
  textField,
  threadRow,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { parseRgb, samplePng } from "../../harness/rings.ts";
import {
  leafPage,
  LONG_PAGE,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  expectNear,
  expectPanelSays,
  holdMatching,
  holdRoutes,
  oneFrame,
  openPage,
  panelControl,
  panelSettled,
  panelView,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { answerAsAnotherRuntime } from "../startup/helpers.ts";
import {
  consumeBrowserErrors,
  httpErrorConsole,
  withLaunchedWatchedBrowser,
} from "../../harness/watches.ts";
import { readCaret } from "../drafts/helpers.ts";
import { OVERLAID_KEYBOARD } from "../on-screen-keyboard.ts";
import {
  appendEdit,
  byEvent,
  exampleMediaBytes,
  LANDING_WORDS,
  marginCard,
  markerFor,
  PANEL_NEWS,
  PANEL_REPLY,
  panelThread,
  readFirstLine,
  THREAD_DIFF_PAGE,
} from "./support.ts";

test.use({ watchShifts: false });

const { defaultBrowserType: _webkitType, ...IPHONE_15 } = devices["iPhone 15"];

const PICTURE = "![Attached image](/media/051bee487bfb5d13.png)";
const PICTURED =
  "Fit the north bracket first.  The south one hangs from it, and its " +
  "two bolts take the weight of the shelf once both brackets stand level.\n\n" +
  "##\n\n" +
  `Tighten   both bolts after.\n\n${PICTURE}`;

const LISTED =
  "Ready?  Three checks before the bracket goes up:\n\n" +
  "- the wall  takes a plug\n" +
  "- the level `reads  0` true\n" +
  "- both bolts are to hand\n\n" +
  "Then fit   the north one first.";

const LONG_THREAD_PAGE = leafPage(
  "Long thread",
  `<h1 id="title">Long thread</h1>
<p>The open questions follow.</p>
<section id="open"><h2>What this leaves open</h2>
<p>Two layers close onto the control that opened them rather than the page.</p>
</section>`,
);

const LONG_THREAD_EVENTS = [
  {
    kind: "comment",
    author: "user" as const,
    revision: 1,
    text: "What should we do about these, and why are they hard to follow?",
    anchor: { element: "open" },
    id: "a".repeat(32),
    ts: "2026-09-18T18:29:21-07:00",
  },
  {
    kind: "reply",
    author: "agent" as const,
    agent: "Claude",
    parent: "a".repeat(32),
    responds: "a".repeat(32),
    revision: 1,
    text: Array.from(
      { length: 12 },
      (_, i) =>
        `${i + 1}. A layer the mouse opened closes to the page, so the Escape that follows a click lands where the user was reading rather than on the button they pressed.`,
    ).join("\n\n"),
    id: "b".repeat(32),
    ts: "2026-09-18T18:34:26-07:00",
  },
  {
    kind: "reply",
    author: "user" as const,
    parent: "a".repeat(32),
    revision: 1,
    text: "Start with the first two.",
    id: "c".repeat(32),
    ts: "2026-09-18T18:42:22-07:00",
  },
] as const;

type RewriteSurface = "panel" | "seat" | "card" | "feed" | "shelf";

async function ringGaps(page: Page, target: Locator): Promise<string[]> {
  const ring = await target.evaluate((el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const out =
      Number.parseFloat(s.outlineOffset) + Number.parseFloat(s.outlineWidth) / 2;
    return {
      color: s.outlineColor,
      left: r.left - out,
      right: r.right + out,
      top: r.top - out,
      bottom: r.bottom + out,
    };
  });
  const x = (ring.left + ring.right) / 2;
  const y = (ring.top + ring.bottom) / 2;
  const color = parseRgb(ring.color);
  const sides = [
    ["left", ring.left, y],
    ["right", ring.right, y],
    ["top", x, ring.top],
    ["bottom", x, ring.bottom],
  ] as const;
  const gaps: string[] = [];
  for (const [side, px, py] of sides) {
    const shot = await page.screenshot({
      clip: { x: px - 0.5, y: py - 0.5, width: 1, height: 1 },
    });
    const { pixels } = await samplePng(page, shot, [[0, 0]]);
    const seen = pixels[0]!;
    if (
      Math.max(
        Math.abs(seen[0] - color[0]),
        Math.abs(seen[1] - color[1]),
        Math.abs(seen[2] - color[2]),
      ) > 40
    ) {
      gaps.push(side);
    }
  }
  return gaps;
}

function feedPage(serve: ServeFixture) {
  const companion = path.join(
    REPO_ROOT,
    "examples",
    "developer",
    "feature-gallery.page",
  );
  const registry = JSON.parse(
    fs.readFileSync(path.join(companion, "registry.json"), "utf8"),
  ) as Record<string, unknown>;
  return serve(
    leafPage(
      "Package reader",
      '<h1>Package reader</h1><p id="cd-q">The bracket notes.</p>' +
        '<lf-conversation-workspace id="workspace"></lf-conversation-workspace>',
      { head: '<style>@import url("/page/theme.css");</style>' },
    ),
    {
      files: {
        "page/registry.json": JSON.stringify({
          "lf-conversation-workspace": registry["lf-conversation-workspace"],
        }),
        "page/widgets/lf-conversation-workspace.js": fs.readFileSync(
          path.join(companion, "widgets", "lf-conversation-workspace.js"),
          "utf8",
        ),
        "page/theme.css": fs.readFileSync(path.join(companion, "theme.css"), "utf8"),
      },
    },
  );
}

interface SurfaceOptions {
  readonly size?: readonly [number, number];
  readonly resolved?: boolean;
  readonly thanks?: boolean;
  readonly text?: string;
  readonly initScript?: string;
  readonly context?: BrowserContext;
  readonly sent?: string;
}

async function openRewriteSurface(
  browser: Browser,
  serve: ServeFixture,
  surface: RewriteSurface,
  options: SurfaceOptions = {},
): Promise<{
  readonly served: ServedPage;
  readonly page: Page;
  readonly thread: Locator;
  readonly message: Locator;
  readonly mine: string;
}> {
  const {
    size = [1400, 900],
    resolved = false,
    thanks = false,
    text = "Fit the north bracket.",
    initScript,
    context,
    sent,
  } = options;
  const served =
    surface === "card"
      ? await serve(PANEL_PAGE)
      : surface === "feed" || surface === "shelf"
        ? await feedPage(serve)
        : await serve(THREAD_DIFF_PAGE);
  const anchor = surface === "card" ? "how-store" : "cd-q";
  for (const [, name] of text.matchAll(/\/media\/([\w.]+)/g)) {
    const mediaDir = path.join(served.pageDir, "media");
    fs.mkdirSync(mediaDir, { recursive: true });
    fs.writeFileSync(path.join(mediaDir, name!), exampleMediaBytes(name!));
  }
  const mine = await appendComment(served, text, {
    ...(surface === "panel" ? {} : { anchor: { element: anchor } }),
    ...(sent === undefined ? {} : { ts: sent }),
  });
  const answer = await served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Indexer",
    session: "worker-1",
    parent: mine,
    responds: mine,
    revision: 1,
    text: "Fitted.",
  });
  if (thanks) {
    await appendUserReply(served, answer.id, "Thanks.");
  }
  if (resolved) {
    await served.appendEvent({ kind: "resolve", author: "user", thread: mine });
  }
  const ctx = context ?? (await browser.newContext());
  if (initScript) await ctx.addInitScript(initScript);
  const page = await openPage(await ctx.newPage(), served.url);
  await resized(page, size[0], size[1]);

  let thread: Locator;
  let message: Locator;
  if (surface === "panel") {
    thread = await openPanelThread(page, mine);
    message = thread.locator(`.lf-msg[data-lf-event="${mine}"]`);
  } else if (surface === "seat") {
    thread = page.locator("#cd-q .lf-page-thread").first();
    message = thread.locator(`.lf-msg[data-lf-event="${mine}"]`);
  } else if (surface === "feed") {
    thread = page.locator("#workspace");
    await thread.getByRole("button", { name: "Feed", exact: true }).click();
    message = thread.locator(`.lf-primary-part .lf-msg[data-lf-event="${mine}"]`);
  } else if (surface === "shelf") {
    thread = page.locator("#workspace");
    message = thread.locator(`.lf-msg[data-lf-event="${mine}"]`);
  } else {
    await markerFor(page, anchor).click();
    thread = page.locator(".lf-margin-preview");
    message = thread.locator(`.lf-msg[data-lf-event="${mine}"]`);
  }
  await expect(message).toBeVisible();
  await rendered(page);
  return { served, page, thread, message, mine };
}

async function replyRow(page: Page, thread: Locator): Promise<Locator> {
  if (await thread.evaluate((node) => node.matches(".lf-fp-view"))) {
    return page.locator(".lf-fp-field .lf-thread-reply");
  }
  return thread.locator(".lf-thread-reply");
}

function readWordBoxes(message: Locator) {
  return message.evaluate((el) => {
    const host = el.querySelector(".lf-msg-editor leaf-text");
    const words = host
      ? (window as EditorRootsWindow).editorRoots
          ?.get(host)
          ?.querySelector(".cm-content")
      : el.querySelector(".lf-msg-text");
    if (!words) throw new Error("missing message words");
    const walker = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
    const boxes: [string, number, number, number][] = [];
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest(".lf-md-unseen, .lf-md-mark")) continue;
      for (const match of (node as Text).data.matchAll(/\S+/g)) {
        const word = match[0];
        const index = match.index!;
        range.setStart(node, index);
        range.setEnd(node, index + word.length);
        const { left, top, right } = range.getBoundingClientRect();
        boxes.push([word, left, top, right]);
      }
    }
    return boxes;
  });
}

async function messageAsDrawn(thread: Locator, message: Locator) {
  const picture = message.locator("img");
  await picture.evaluate((img) => (img as HTMLImageElement).decode());
  return {
    head: (await message.locator(".lf-msg-head").boundingBox())!,
    says: await message.locator(".lf-msg-meta").innerText(),
    words: await readWordBoxes(message),
    picture: (await picture.boundingBox())!,
    answer: (await thread
      .locator(".lf-msg[data-lf-author=agent]")
      .first()
      .boundingBox())!.y,
    height: (await message.boundingBox())!.height,
  };
}

async function openPanelRewrite(page: Page, serve: ServeFixture) {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, `Opening turn. ${LANDING_WORDS.repeat(3)}`);
  await served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Indexer",
    parent: root,
    text: `An answer. ${LANDING_WORDS.repeat(4)}`,
  });
  await appendUserReply(
    served,
    root,
    `Then we need to never do things like that. ${LANDING_WORDS}`,
  );
  await openPage(page, served.url);
  await resized(page, 1200, 700);
  const view = await openPanelThread(page, root);
  await page.locator(PANEL_REPLY).focus();
  await page.keyboard.press("ArrowUp");
  const field = view.locator(".lf-msg-editor .lf-compose-field");
  await expect(field.locator("leaf-text")).toBeFocused();
  return { served, view, root, field };
}

async function openLongThread(page: Page, serve: ServeFixture, height = 900) {
  const served = await serve(LONG_THREAD_PAGE, { events: LONG_THREAD_EVENTS });
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resized(page, 1440, height);
  await markerFor(page, "open").click();
  const preview = page.locator(".lf-margin-preview");
  await expect(preview).toBeVisible();
  const transcript = preview.locator(".lf-thread-transcript");
  const room = await transcript.evaluate(
    (list) => list.scrollHeight - list.clientHeight,
  );
  expect(room).toBeGreaterThan(300);
  await transcript.hover();
  const handle = await transcript.elementHandle();
  try {
    await page.waitForFunction(
      ([list, max]: readonly [Element, number]) => list.scrollTop >= max - 1,
      [handle!, room] as const,
    );
    await page.mouse.wheel(0, -Math.floor(room / 2));
    await page.waitForFunction(
      ([list, max]: readonly [Element, number]) => list.scrollTop < max - 100,
      [handle!, room] as const,
    );
  } finally {
    await handle?.dispose();
  }
  await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");
  return { served, preview, transcript };
}

async function openPanelThreadByTap(page: Page, root: string): Promise<Locator> {
  await rendered(page);
  const host = page.locator(".lf-floating-panel");
  const icon = page.locator(".lf-fp-icon");
  if ((await host.getAttribute("data-lf-open")) === null) {
    await icon.tap();
    if ((await host.getAttribute("data-lf-open")) === null) await icon.tap();
  }
  const tab = page
    .locator(".lf-fp-controls .lf-fp-filters button")
    .filter({ hasText: "Threads" });
  if ((await host.getAttribute("data-lf-open")) !== "threads") await tab.tap();
  await page.locator(panelView("threads")).waitFor();
  await panelSettled(page, true, "threads");
  await page
    .locator(`${panelView("threads")} .lf-fp-thread[data-lf-key="${root}"]`)
    .tap();
  const view = panelThread(page, root);
  await expect(view).toBeVisible();
  await panelSettled(page, true, "thread");
  await scrollSettled(page);
  return view;
}

test("a rewrite of a comment just sent is the reply box", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await page.addInitScript(EDITOR_ROOTS);
  await openPage(page, served.url);
  await resized(page, 1200, 900);
  await page.locator("#p1").click({ modifiers: ["Alt"] });
  const composeField = page.locator(".lf-response-control");
  await composeField.click();
  await writeField(
    composeField,
    "Shorten this paragraph and keep its example, since the example is what " +
      "readers remember once the rest of the section has gone by them.",
  );
  await sending(page, "the comment to rewrite", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await roundTrip(page);

  const card = page.locator(".lf-margin-preview");
  const message = card.locator(".lf-msg").first();
  const words = message.locator(".lf-msg-text");
  await rendered(page);
  await card.evaluate((el) =>
    Promise.all(
      el
        .getAnimations({ subtree: true })
        .filter((a) => !(a instanceof CSSAnimation))
        .map((a) => a.finished),
    ),
  );
  const beforeMsg = (await message.boundingBox())!;
  const firstLine = await readFirstLine(words);

  await message.locator(".lf-msg-edit").focus();
  await oneFrame(page);
  expect(await ringGaps(page, message.locator(".lf-msg-edit"))).toEqual([]);

  await message.locator(".lf-msg-edit").click();
  const editor = message.locator(".lf-msg-editor");
  await expect(editor.locator("leaf-text")).toBeFocused();
  await rendered(page);
  const field = editor.locator(".lf-compose-field");
  const reply = card.locator(".lf-thread-reply .lf-compose-field");
  const box = (await field.boundingBox())!;
  const replyBox = (await reply.boundingBox())!;
  const padding = await card
    .locator(".lf-margin-preview-card")
    .evaluate((face) => Number.parseFloat(getComputedStyle(face).paddingInlineStart));
  expectNear(box.x - replyBox.x, padding, 0.5);
  expectNear(replyBox.x + replyBox.width - box.x - box.width, padding, 0.5);

  const opened = (await message.boundingBox())!;
  expectNear(opened.y, beforeMsg.y, 0.5);
  expectNear(opened.height, beforeMsg.height, 0.5);
  const editingLine = await readFirstLine(editor.locator("leaf-text"));
  expectNear(editingLine[0], firstLine[0], 0.5);
  expectNear(editingLine[1], firstLine[1], 0.5);
  await rendered(page);
  expect(await ringGaps(page, field)).toEqual([]);

  const save = message.getByRole("button", { name: "Save", exact: true });
  await save.focus();
  await oneFrame(page);
  expect(await ringGaps(page, save)).toEqual([]);
});

test(
  "a rewrite at the foot of a card that scrolls keeps its whole ring",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(PANEL_PAGE);
    const root = await appendComment(
      served,
      `Opening turn. ${LANDING_WORDS.repeat(3)}`,
      {
        anchor: { element: "how-store" },
      },
    );
    await served.appendEvent({
      kind: "reply",
      author: "agent",
      agent: "Indexer",
      parent: root,
      text: `An answer. ${LANDING_WORDS.repeat(12)}`,
    });
    await appendUserReply(served, root, "And keep the example.");

    await openPage(page, served.url);
    await resized(page, 1200, 600);
    await markerFor(page, "how-store").click();
    const card = page.locator(".lf-margin-preview");
    await textField(card, { name: "Reply", exact: true }).click();
    await page.keyboard.press("ArrowUp");
    const field = card.locator(".lf-msg-editor .lf-compose-field");
    await expect(field.locator("leaf-text")).toBeFocused();
    const transcript = card.locator(".lf-thread-transcript");
    expect(
      await transcript.evaluate((box) => box.scrollHeight > box.clientHeight),
    ).toBe(true);
    await transcript.evaluate((box) => {
      const end = box.scrollHeight - box.clientHeight;
      if (box.scrollTop < end) box.scrollTop = end;
    });
    await rendered(page);
    expect(await ringGaps(page, field)).toEqual([]);
  },
);

test("the keyboard walks up through the user's messages to rewrite one", async ({
  page,
  serve,
}) => {
  const served = await serve(THREAD_DIFF_PAGE);
  const first = await appendComment(served, "Fit the north bracket.", {
    id: "rewritten",
  });
  const long = Array.from(
    { length: 12 },
    () => "The steel pair held through the frost of February.",
  ).join(" ");
  const mine: string[] = [];
  for (let turn = 0; turn < 3; turn += 1) {
    const answer = await served.appendEvent({
      kind: "reply",
      author: "agent",
      agent: "Indexer",
      session: "worker-1",
      parent: first,
      responds: mine.at(-1) ?? first,
      text: long,
    });
    const said = await appendUserReply(served, answer.id, `And ${turn}.`);
    mine.push(said.id);
  }

  await openPage(page, served.url);
  await resized(page, 1400, 600);
  const thread = await openPanelThread(page, first);
  await expect(thread.locator(".lf-msg-edit").first()).toHaveAttribute(
    "tabindex",
    "-1",
  );

  const msg = (name: string) => thread.locator(`.lf-msg[data-lf-event="${name}"]`);
  const rewrite = (name: string) => msg(name).locator(".lf-msg-editor leaf-text");
  const reply = page.locator(PANEL_REPLY);
  await reply.focus();
  await page.keyboard.press("ArrowUp");

  await test.step("each message opens in view", async () => {
    const lastMine = mine.at(-1)!;
    await expect(rewrite(lastMine)).toBeFocused();
    await page.keyboard.down("ArrowUp");
    await page.keyboard.down("ArrowUp");
    await page.keyboard.up("ArrowUp");
    await expect(rewrite(lastMine)).toBeFocused();
    await expect(rewrite(lastMine)).toHaveJSProperty("selectionStart", 0);

    for (const name of [...mine.slice().reverse(), first]) {
      const editor = rewrite(name);
      await expect(editor).toBeFocused();
      await rendered(page);
      const seen = await editor.evaluate((n) => {
        const b = n.getBoundingClientRect();
        let at = document.elementFromPoint(b.left + 4, b.top + 8);
        while (at?.shadowRoot) {
          const inner = at.shadowRoot.elementFromPoint(b.left + 4, b.top + 8);
          if (!inner || inner === at) break;
          at = inner;
        }
        return (
          n === at ||
          n.contains(at) ||
          Boolean(n.shadowRoot?.contains(at)) ||
          [at?.localName, at?.className, b.top, b.bottom].join(" ")
        );
      });
      expect(seen, name).toBe(true);
      await page.keyboard.press("Home");
      await page.keyboard.press("ArrowUp");
    }
    await expect(thread.locator(".lf-msg-editor")).toHaveCount(1);
    await expect(rewrite(first)).toHaveJSProperty("value", "Fit the north bracket.");
  });

  await test.step("changed words are not walked past", async () => {
    await reply.focus();
    await page.keyboard.press("ArrowUp");
    const editor = rewrite(mine.at(-1)!);
    await expect(editor).toBeFocused();
    await page.keyboard.type(" A careful addition.");
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.press("ArrowUp");
    await expect(editor).toBeFocused();
    await expect(msg(first).locator(".lf-msg-editor")).toHaveCount(0);
    await msg(first).locator(".lf-msg-text").dblclick();
    await expect(rewrite(first)).toBeFocused();
    await expect(editor).toHaveJSProperty("value", "And 2. A careful addition.");
  });
});

for (const surface of ["panel", "seat", "card", "feed"] as const) {
  test(`a rewrite is the reply box where the words stood (${surface})`, async ({
    browser,
    serve,
  }) => {
    const { page, thread, message, mine } = await openRewriteSurface(
      browser,
      serve,
      surface,
      { initScript: EDITOR_ROOTS },
    );
    const row = await replyRow(page, thread);
    const reply = row.locator("leaf-text").first();
    await reply.click();
    await rendered(page);
    const words = message.locator(".lf-msg-text");
    const firstLine = await readFirstLine(words);
    const rest = {
      message: (await message.boundingBox())!,
      reply: (await reply.boundingBox())!,
    };
    const assertUnmoved = async () => {
      const now = {
        message: (await message.boundingBox())!,
        reply: (await reply.boundingBox())!,
      };
      expectNear(now.message.y, rest.message.y, 0.5);
      expectNear(now.message.height, rest.message.height, 0.5);
      expectNear(now.reply.y, rest.reply.y, 0.5);
      expectNear(now.reply.height, rest.reply.height, 0.5);
    };

    await page.keyboard.press("ArrowUp");
    const editor = message.locator(".lf-msg-editor leaf-text");
    await expect(editor).toBeFocused();
    await rendered(page);
    const editingLine = await readFirstLine(editor);
    expectNear(editingLine[0], firstLine[0], 0.5);
    expectNear(editingLine[1], firstLine[1], 0.5);
    await assertUnmoved();

    const field = (await message
      .locator(".lf-msg-editor leaf-composition-field > .lf-compose-field")
      .boundingBox())!;
    const replyField = (await row.locator(".lf-compose-field").boundingBox())!;
    const padding =
      surface === "seat" || surface === "card"
        ? await thread.evaluate((node) =>
            Number.parseFloat(
              getComputedStyle(node).getPropertyValue("--lf-thread-pad"),
            ),
          )
        : 0;
    if (surface === "panel" || surface === "seat" || surface === "card") {
      expectNear(field.height, replyField.height - 2 * padding, 0.5);
    }
    if (surface === "seat" || surface === "card") {
      expectNear(field.x - replyField.x, padding, 0.5);
    }

    const head = (await message.locator(".lf-msg-head").boundingBox())!;
    for (const name of ["Discard", "Save"] as const) {
      const control = message.getByRole("button", { name, exact: true });
      const box = (await control.boundingBox())!;
      const middle = box.y + box.height / 2;
      expect(middle).toBeGreaterThanOrEqual(head.y - 1);
      expect(middle).toBeLessThanOrEqual(head.y + head.height + 1);
      await control.click({ trial: true });
    }

    await page.keyboard.press("Escape");
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await expect(reply).toBeFocused();
    await rendered(page);
    await assertUnmoved();

    await page.keyboard.press("ArrowUp");
    await page.keyboard.type("Z");
    await expect(editor).toHaveJSProperty("value", "Fit the north bracket.Z");
    await page.keyboard.press("Escape");
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await expect(message.locator(".lf-msg-kept")).toHaveText("unsaved edit");
    await expect(message.locator(".lf-msg-edit")).toBeFocused();

    await message.locator(".lf-msg-edit").click();
    await expect(editor).toHaveJSProperty("value", "Fit the north bracket.Z");
    await message.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await expect(message.locator(".lf-msg-kept")).toHaveCount(0);
    await rendered(page);
    await assertUnmoved();

    await words.dblclick();
    await expect(editor).toBeFocused();
    await page.keyboard.type("Y");
    await expect(editor).toHaveJSProperty("value", "Fit the north bracket.Y");
    await message.getByRole("button", { name: "Save", exact: true }).focus();
    await page.keyboard.press("Escape");
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await expect(message.locator(".lf-msg-kept")).toHaveText("unsaved edit");
    await expect(thread).toBeVisible();
    await expect(message.locator(".lf-msg-edit")).toBeFocused();

    await words.dblclick();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Fit the bracket.");
    await page.keyboard.press("Enter");
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await expect(words).toHaveText("Fit the bracket.");
    const landed =
      surface === "card"
        ? thread.locator(".lf-page-thread")
        : surface === "feed"
          ? thread.locator(".lf-primary-part", {
              has: page.locator(`.lf-msg[data-lf-event="${mine}"]`),
            })
          : thread;
    await expect(landed).toBeFocused();
    await roundTrip(page);
    await rendered(page);
    await assertUnmoved();

    await page.keyboard.press("c");
    await expect(reply).toBeFocused();

    await writeField(reply, "My unfinished reply.");
    await message.getByRole("button", { name: "Edit message", exact: true }).click();
    await expect(editor).toBeFocused();
    await expect(reply).toHaveJSProperty("value", "My unfinished reply.");
    await page.keyboard.press("Escape");
    await expect(message.locator(".lf-msg-edit")).toBeFocused();
    await expect(reply).toHaveJSProperty("value", "My unfinished reply.");
  });
}

// Safari on a Mac gives a pressed button no focus, and focuses the nearest box around it
// that takes focus instead, here the thread Save lands the user on too.
test(
  "a press on Save that focuses the thread leaves the user on the thread",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    const { page, thread, message } = await openRewriteSurface(browser, serve, "card");
    const words = message.locator(".lf-msg-text");
    await words.dblclick();
    await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
    await page.keyboard.type(" Twice.");
    const save = message.getByRole("button", { name: "Save", exact: true });
    await save.evaluate((button) =>
      button.addEventListener(
        "mousedown",
        (press) => {
          press.preventDefault();
          button.parentElement!.closest<HTMLElement>("[tabindex]")!.focus();
        },
        { once: true },
      ),
    );
    const landed = thread.locator(".lf-page-thread");
    await sending(page, "the edit", () => save.click());
    await expect(words).toHaveText("Fit the north bracket. Twice.");
    await expect(landed).toBeFocused();
  },
);

for (const surface of ["panel", "seat", "card", "feed", "shelf"] as const) {
  test(`a rewrite keeps the message as it stood (${surface})`, async ({
    browser,
    serve,
  }) => {
    const { page, thread, message } = await openRewriteSurface(
      browser,
      serve,
      surface,
      { text: PICTURED, initScript: EDITOR_ROOTS },
    );
    const shown = await messageAsDrawn(thread, message);
    expect(new Set(shown.words.map(([, , top]) => top)).size).toBeGreaterThanOrEqual(2);
    // A route turns off the browser's cache, and Chromium 161 then fetches a picture
    // it already shows again for the editor that takes its place.
    await page.unrouteAll();
    await message.locator(".lf-msg-text").dblclick();
    await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
    await rendered(page);
    const editing = await messageAsDrawn(thread, message);
    expect(editing.says).toBe(shown.says);
    for (const part of ["head", "picture"] as const) {
      for (const side of ["x", "y", "width", "height"] as const) {
        if (
          part === "head" &&
          side === "width" &&
          (surface === "card" || surface === "seat" || surface === "shelf")
        ) {
          continue;
        }
        expect(editing[part][side], `${part}.${side}`).toBe(shown[part][side]);
      }
    }
    expect(editing.answer).toBe(shown.answer);
    expect(editing.height).toBe(shown.height);
    expect(editing.words).toEqual(shown.words);
    await expect(
      message.getByRole("button", { name: "Remove image", exact: true }),
    ).toBeAttached();
    await page.keyboard.press("Escape");
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await rendered(page);
    expect(await readWordBoxes(message)).toEqual(shown.words);
  });
}

for (const scale of ["1.5", "2"] as const) {
  test(
    `a rewrite keeps its words where a scaled screen drew them (${scale})`,
    { tag: "@firefox" },
    async ({ browserName, cpuThrottle, launchOptions, serve }) => {
      test.skip(
        browserName !== "firefox",
        "exercises Firefox device-pixel layout snapping via layout.css.devPixelsPerPx",
      );
      const served = await serve(THREAD_DIFF_PAGE);
      const mine = await appendComment(served, LISTED);
      await served.appendEvent({
        kind: "reply",
        author: "agent",
        agent: "Indexer",
        session: "worker-1",
        parent: mine,
        responds: mine,
        revision: 1,
        text: "Fitted.",
      });
      await withLaunchedWatchedBrowser(
        () =>
          firefox.launch({
            ...launchOptions,
            firefoxUserPrefs: {
              ...launchOptions.firefoxUserPrefs,
              "layout.css.devPixelsPerPx": scale,
            },
          }),
        { watchShifts: false, cpuThrottle },
        async (watched) => {
          const context = await watched.newContext();
          await context.addInitScript(EDITOR_ROOTS);
          const page = await openPage(await context.newPage(), served.url);
          await resized(page, 1400, 900);
          const thread = await openPanelThread(page, mine);
          const message = thread.locator(`.lf-msg[data-lf-event="${mine}"]`);
          await expect(message).toBeVisible();
          await rendered(page);

          const shown = await readWordBoxes(message);
          expect(new Set(shown.map(([, , top]) => top)).size).toBeGreaterThanOrEqual(5);
          await message.locator(".lf-msg-text").dblclick();
          const editor = message.locator(".lf-msg-editor leaf-text");
          await expect(editor).toBeFocused();
          await expect(editor).toHaveJSProperty("value", LISTED);
          await rendered(page);
          expect(await readWordBoxes(message)).toEqual(shown);
          await page.keyboard.press("Escape");
          await expect(editor).toHaveCount(0);
          await rendered(page);
          expect(await readWordBoxes(message)).toEqual(shown);
        },
      );
    },
  );
}

test("a package feed keeps a rewrite where a card would", async ({
  browser,
  serve,
}) => {
  const {
    page,
    thread: workspace,
    message,
  } = await openRewriteSurface(browser, serve, "feed");
  const feed = workspace.getByRole("button", { name: "Feed", exact: true });
  const outlets = workspace.locator(".reader > div");
  await expect(outlets).toHaveCount(3);
  for (const outlet of await outlets.all()) {
    await expect(outlet.locator(".lf-primary-part")).toHaveCount(1);
  }
  await expect(
    workspace.locator(".lf-msg[data-lf-author=agent] .lf-msg-edit"),
  ).toHaveCount(0);

  const editor = message.locator(".lf-msg-editor leaf-text");
  await message.locator(".lf-msg-text").dblclick();
  await expect(editor).toBeFocused();
  await page.keyboard.type(" Or the east.");
  await page.goto(page.url());
  await waitUntilReady(page);
  await feed.click();
  await expect(message.locator(".lf-msg-kept")).toHaveText("unsaved edit");
  await page.locator("body").focus();
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveJSProperty("value", "Fit the north bracket. Or the east.");
  await expect(feed).toHaveAttribute("aria-pressed", "true");
  await message.getByRole("button", { name: "Discard" }).click();
  await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
  await expect(message.locator(".lf-msg-kept")).toHaveCount(0);
  await expect(message.locator(".lf-msg-text")).toHaveText("Fit the north bracket.");
});

test("a rewrite opened on held words starts from the words as they stand", async ({
  browser,
  serve,
}) => {
  const {
    served,
    page,
    thread: workspace,
    message,
    mine,
  } = await openRewriteSurface(browser, serve, "feed");
  const words = message.locator(".lf-msg-text");
  const other = await appendEdit(served, mine, "Fit the west bracket.", "user");
  await roundTrip(page);
  await expect(workspace.locator(".lf-primary-news").first()).toHaveText("1 new");
  await expect(words).toHaveText("Fit the north bracket.");

  await words.dblclick();
  const editor = message.locator(".lf-msg-editor leaf-text");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveJSProperty("value", "Fit the west bracket.");
  await page.keyboard.type(" Twice.");
  await page.keyboard.press("Enter");
  await expect(words).toHaveText("Fit the west bracket. Twice.");
  await roundTrip(page);
  const edits = (await served.readEvents()).filter((e) => e.kind === "edit");
  expect(edits.map((e) => [e["text"], e["base"]])).toEqual([
    ["Fit the west bracket.", mine],
    ["Fit the west bracket. Twice.", other.id],
  ]);
});

test(
  "the last message of a long card stays in sight as a longer correction is saved",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const { transcript } = await openLongThread(page, serve);
    const message = transcript.locator(".lf-msg[data-lf-author=user]").last();
    await message.getByRole("button", { name: "Edit message", exact: true }).click();
    const editor = message.locator(".lf-msg-editor leaf-text");
    await expect(editor).toBeFocused();
    await writeField(editor, "Start with the first two, then the rest. ".repeat(12));
    await transcript.evaluate((list) => (list.scrollTop = list.scrollHeight));
    await rendered(page);
    await sending(page, "the edit", () =>
      message.getByRole("button", { name: "Save" }).click(),
    );
    const words = message.locator(".lf-msg-text");
    await expect(words).toContainText("then the rest");
    await rendered(page);
    const said = (await words.boundingBox())!;
    const shown = (await transcript.boundingBox())!;
    expect(said.y + said.height).toBeLessThanOrEqual(shown.y + shown.height + 1);
  },
);

test("one unchanged rewrite stands open in a thread across its readers", async ({
  browser,
  serve,
}) => {
  const {
    page,
    thread: workspace,
    message,
    mine,
  } = await openRewriteSurface(browser, serve, "feed", {
    size: [1408, 900],
    thanks: true,
  });
  const marker = markerFor(page, "cd-q");
  const rewriteInFeed = async () => {
    await message.locator(".lf-msg-text").dblclick();
    await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
    await marker.click();
  };

  await test.step("the same message", async () => {
    await rewriteInFeed();
    const card = page.locator(`.lf-margin-preview .lf-msg[data-lf-event="${mine}"]`);
    await card.locator(".lf-msg-text").dblclick();
    await expect(card.locator(".lf-msg-editor leaf-text")).toBeFocused();
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await expect(message.locator(".lf-msg-text")).toHaveText("Fit the north bracket.");
  });

  await test.step("another message", async () => {
    await rewriteInFeed();
    const said = page
      .locator(".lf-margin-preview .lf-msg[data-lf-author=user]")
      .filter({ hasText: "Thanks." });
    const thanksId = await said.getAttribute("data-lf-event");
    const thanks = page.locator(
      `.lf-margin-preview .lf-msg[data-lf-event="${thanksId}"]`,
    );
    await thanks.locator(".lf-msg-text").dblclick();
    await expect(thanks.locator(".lf-msg-editor leaf-text")).toBeFocused();
    await expect(workspace.locator(".lf-msg-editor")).toHaveCount(0);
    await expect(message.locator(".lf-msg-text")).toHaveText("Fit the north bracket.");
  });

  await test.step("changed words follow when the card closes", async () => {
    const preview = page.locator(".lf-margin-preview");
    const card = preview.locator(`.lf-msg[data-lf-event="${mine}"]`);
    const close = preview.locator(".lf-margin-preview-close");
    await card.locator(".lf-msg-text").dblclick();
    await expect(card.locator(".lf-msg-editor leaf-text")).toBeFocused();
    await close.click();
    await expect(preview).toBeHidden();
    await expect(card).toHaveCount(0);
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);

    await marker.click();
    await card.locator(".lf-msg-text").dblclick();
    await expect(card.locator(".lf-msg-editor leaf-text")).toBeFocused();
    await page.keyboard.type(" Changed.");
    await close.click();
    await expect(preview).toBeHidden();
    await expect(card).toHaveCount(0);
    await expect(message.locator(".lf-msg-editor leaf-text")).toHaveJSProperty(
      "value",
      "Fit the north bracket. Changed.",
    );
    await message.getByRole("button", { name: "Discard" }).click();
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
  });
});

test(
  "a discarded rewrite comes back",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    const { served, page, message } = await openRewriteSurface(browser, serve, "panel");
    const editor = message.locator(".lf-msg-editor leaf-text");
    const edit = message.locator(".lf-msg-edit");
    const reply = page.locator(PANEL_REPLY);
    const rewritten = "  Fit both brackets and keep the longer explanation.\x20\x20";

    const edits = async () =>
      (await served.readEvents())
        .filter((e) => e.kind === "edit")
        .map((e) => e["text"]);

    const assertComesBack = async () => {
      await expect(editor).toBeFocused();
      await expect(editor).toHaveJSProperty("value", rewritten);
      await expect(editor).toHaveJSProperty("selectionStart", rewritten.length);
      await expectPanelSays(
        page,
        "Undone: discarded an edit of “Fit the north bracket.”",
      );
      expect(await edits()).toEqual([]);
    };

    await message.locator(".lf-msg-text").dblclick();
    await writeField(editor, rewritten);
    await message.getByRole("button", { name: "Discard" }).click();
    await expect(editor).toHaveCount(0);
    await expect(message.locator(".lf-msg-text")).toHaveText("Fit the north bracket.");
    await expect(edit).toBeFocused();
    await expectPanelSays(page, "Edit discarded · Undo");
    await page.keyboard.press("ControlOrMeta+z");
    await assertComesBack();

    await message.getByRole("button", { name: "Discard" }).click();
    await expect(edit).toBeFocused();
    await edit.click();
    await expect(editor).toBeFocused();
    await expect(editor).toHaveJSProperty("value", "Fit the north bracket.");
    await page.keyboard.press("ControlOrMeta+z");
    await assertComesBack();
    await message.getByRole("button", { name: "Discard" }).click();
    await expect(edit).toBeFocused();

    await reply.focus();
    await page.keyboard.press("ArrowUp");
    await writeField(editor, rewritten);
    await message.getByRole("button", { name: "Discard" }).click();
    await expect(editor).toHaveCount(0);
    await expect(reply).toBeFocused();
    await expectPanelSays(page, "Edit discarded · Undo", false);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(editor).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expectPanelSays(page, "Edit discarded · Undo");
    await page.keyboard.press("ControlOrMeta+z");
    await assertComesBack();
    await message.getByRole("button", { name: "Save", exact: true }).click();
    await roundTrip(page);
    await expect(editor).toHaveCount(0);
    expect(await edits()).toEqual([rewritten]);
  },
);

test("double-click isolation, exact whitespace save, and Mod+s save", async ({
  browser,
  serve,
}) => {
  const { served, page, thread, message } = await openRewriteSurface(
    browser,
    serve,
    "panel",
    { text: "Fit it:\n\n```\nnorth\n```", thanks: true },
  );
  const reply = thread
    .locator(".lf-msg[data-lf-author=user]")
    .filter({ hasText: "Thanks." });
  const replyId = await reply.getAttribute("data-lf-event");
  const second = thread.locator(`.lf-msg[data-lf-event="${replyId}"]`);

  await test.step("double-clicking code Copy or message time does not open rewrite", async () => {
    await message.locator("pre").hover();
    const copy = page.locator(".lf-code-copy");
    await expect(copy).toBeVisible();
    await copy.dblclick();
    await rendered(page);
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await message.locator(".lf-msg-head time").dblclick();
    await rendered(page);
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await message.locator(".lf-msg-text p").dblclick();
    await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
    await page.keyboard.press("Escape");
  });

  await test.step("unchanged Enter sends nothing; trailing space saves", async () => {
    const editor = second.locator(".lf-msg-editor leaf-text");
    await second.locator(".lf-msg-text").dblclick();
    await expect(editor).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(second.locator(".lf-msg-editor")).toHaveCount(0);

    await second.locator(".lf-msg-text").dblclick();
    await expect(editor).toBeFocused();
    await page.keyboard.type(" ");
    await page.keyboard.press("Enter");
    await expect(second.locator(".lf-msg-editor")).toHaveCount(0);
    await roundTrip(page);
    const edits = (await served.readEvents()).filter((e) => e.kind === "edit");
    expect(edits.map((e) => e["text"])).toEqual(["Thanks.\x20"]);
  });

  await test.step("Mod+s saves and advertises shortcuts in ARIA", async () => {
    const editor = second.locator(".lf-msg-editor leaf-text");
    await second.locator(".lf-msg-text").dblclick();
    await expect(editor).toBeFocused();
    await expect(editor).toHaveAttribute(
      "aria-keyshortcuts",
      "Enter Meta+Enter Control+Enter Meta+s Control+s Escape",
    );
    await writeField(editor, "Fit the south bracket instead.");
    await sending(page, "the Mod+s message rewrite", () =>
      page.keyboard.press("ControlOrMeta+s"),
    );
    await expect(editor).toHaveCount(0);
    await expect(second.locator(".lf-msg-text")).toHaveText(
      "Fit the south bracket instead.",
    );
  });
});

test("a rewrite under a finger keeps its message head", async ({ browser, serve }) => {
  const served = await serve(THREAD_DIFF_PAGE);
  const first = await appendComment(served, "Fit the north bracket.", {
    id: "rewritten",
  });
  const answer = await served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Indexer",
    session: "worker-1",
    parent: first,
    responds: first,
    text: "Fitted.",
  });
  const second = await appendUserReply(served, answer.id, "Thanks.");
  const page = await openPage(
    await browser.newPage({
      isMobile: true,
      hasTouch: true,
      viewport: { width: 390, height: 844 },
    }),
    served.url,
  );
  const thread = await openPanelThread(page, first);
  const message = thread.locator(`.lf-msg[data-lf-event="${second.id}"]`);
  await expect(message).toBeVisible();
  await rendered(page);
  const head = message.locator(".lf-msg-head");
  const rest = (await head.boundingBox())!;
  await message.locator(".lf-msg-edit").tap();
  await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
  await rendered(page);
  const now = (await head.boundingBox())!;
  expectNear(now.height, rest.height, 0.5);
  for (const name of ["Discard", "Save"] as const) {
    const box = (await message
      .getByRole("button", { name, exact: true })
      .boundingBox())!;
    const mid = box.y + box.height / 2;
    expect(mid).toBeGreaterThanOrEqual(now.y - 1);
    expect(mid).toBeLessThanOrEqual(now.y + now.height + 1);
  }
});

for (const opened of ["", " begun as its thread opened"])
  test(
    `a press on Save finds a rewrite${opened} where it was as an answer waits below`,
    { tag: "@webkit" },
    async ({ page, serve }) => {
      const served = await serve(PANEL_PAGE);
      const mine = await appendComment(served, "Fit the north bracket.");
      await openPage(page, served.url);
      const thread = page.locator(`${PANEL_THREAD}[data-lf-thread="${mine}"]`);
      const message = thread.locator(`.lf-msg[data-lf-event="${mine}"]`);
      const edit = message.locator(".lf-msg-edit");
      const card = page.locator(".lf-fp-card");
      if (opened) {
        const row = await threadRow(page, mine);
        await panelSettled(page, true, "threads");
        await page.evaluate(() =>
          document.documentElement.style.setProperty("--lf-motion-box-resize", "2s"),
        );
        const begun = card.evaluate(
          (box, selector) =>
            new Promise<void>((begin) => {
              const watch = () => {
                const button = box.querySelector<HTMLElement>(selector);
                if (!button || !box.getAnimations().length) {
                  requestAnimationFrame(watch);
                  return;
                }
                button.click();
                begin();
              };
              watch();
            }),
          `.lf-msg[data-lf-event="${mine}"] .lf-msg-edit`,
        );
        await row.click();
        await begun;
      } else {
        await openPanelThread(page, mine);
        await edit.click();
      }
      await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
      await panelSettled(page, true, "thread");
      await page.keyboard.type(" And the south one.");
      await rendered(page);
      const height = async () => (await thread.boundingBox())!.height;
      const held = await height();
      await served.appendEvent({
        kind: "reply",
        author: "agent",
        agent: "Indexer",
        session: "worker-1",
        parent: mine,
        responds: mine,
        revision: 1,
        text: "Both brackets are fitted.\n\nThe bolts are in too.",
      });
      await expect(thread.getByText("The bolts are in too.")).toBeAttached();
      await rendered(page);
      expectNear(await height(), held, 0.5);
      const words = message.locator(".lf-msg-editor leaf-text");
      const covered = await words.evaluate((field) => {
        const { left, right, bottom } = field.getBoundingClientRect();
        const over = document.elementFromPoint((left + right) / 2, bottom - 2);
        return !field.contains(over);
      });
      expect(covered, "New reply stands over the words").toBe(false);

      const save = message.getByRole("button", { name: "Save", exact: true });
      const box = (await save.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await rendered(page);
      expectNear((await save.boundingBox())!.y, box.y, 0.5);
      await sending(page, "the rewrite", () => page.mouse.up());
      await expect(message.locator(".lf-msg-text")).toHaveText(
        "Fit the north bracket. And the south one.",
      );
      await expect.poll(height).toBeGreaterThan(held + 20);
    },
  );

test("an answer leaves a message where it stands while the user rewrites it", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const mine = await appendComment(served, "Fit the north bracket.");
  await appendAgentReply(served, mine, "It is up, and level.");
  await openPage(page, served.url);
  const thread = await openPanelThread(page, mine);
  const message = byEvent(thread, mine);
  await message.locator(".lf-msg-edit").click();
  const words = message.locator(".lf-msg-editor leaf-text");
  await expect(words).toBeFocused();
  await page.keyboard.type(" And the south one");
  await rendered(page);
  const before = (await words.boundingBox())!;

  await appendAgentReply(served, mine, "Both of its bolts are in too.");
  await told(page);
  await expect(thread.locator(".lf-new-reply")).toBeAttached();
  await rendered(page);
  const after = (await words.boundingBox())!;
  expectNear(after.x, before.x, 0.5);
  expectNear(after.y, before.y, 0.5);

  await page.keyboard.type(".");
  await sending(page, "the rewrite", () =>
    message.getByRole("button", { name: "Save", exact: true }).click(),
  );
  await expect(message.locator(".lf-msg-text")).toHaveText(
    "Fit the north bracket. And the south one.",
  );
});

for (const [opened, ended] of [
  ["Edit", "Save"],
  ["Edit", "Discard"],
  ["↑", "Discard"],
] as const)
  test(`an answer waits in a margin card until the user ends a rewrite opened with ${opened} by ${ended}`, async ({
    page,
    serve,
  }) => {
    const served = await serve(THREAD_DIFF_PAGE);
    const mine = await appendComment(served, "Short comment.", {
      anchor: { element: "cd-lede", quote: "south pair" },
    });
    await openPage(page, served.url);
    await markerFor(page, "cd-lede").click();
    const thread = marginCard(page, mine);
    const message = byEvent(thread, mine);
    if (opened === "Edit") await message.locator(".lf-msg-edit").click();
    else {
      await thread.locator(".lf-thread-reply leaf-text").click();
      await page.keyboard.press("ArrowUp");
    }
    const words = message.locator(".lf-msg-editor leaf-text");
    await expect(words).toBeFocused();
    await page.keyboard.type(" Is it up?");
    const end = message.getByRole("button", { name: ended, exact: true });
    await end.focus();
    await rendered(page);
    const stood = async () => {
      const [box, button] = [await words.boundingBox(), await end.boundingBox()];
      return [box!.x, box!.y, button!.x, button!.y];
    };
    const before = await stood();

    const answer = (
      await appendAgentReply(
        served,
        mine,
        Array.from(
          { length: 14 },
          (_, i) => `Paragraph ${i + 1} goes on about the bracket and its bolts.`,
        ).join("\n\n"),
      )
    ).id;
    await told(page);
    await rendered(page);
    for (const [at, now] of (await stood()).entries())
      expectNear(now, before[at]!, 0.5);
    await expect(thread.getByRole("button", { name: "1 new" })).toBeVisible();

    await end.click();
    await rendered(page);
    expect(await byEvent(thread, answer).isVisible()).toBe(true);
    await expect(message.locator(".lf-msg-text")).toHaveText(
      ended === "Save" ? "Short comment. Is it up?" : "Short comment.",
    );
  });

// A save is a send, so the answer comes into view (reply-landing.ts, `landAnswer`).
for (const [ended, shows] of [
  ["Save", "comes into view"],
  ["Discard", "waits behind New reply"],
] as const)
  test(`an answer that came below a rewrite ${shows} after ${ended}`, async ({
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = await appendComment(served, "Fit the north bracket.");
    await appendAgentReply(
      served,
      root,
      Array.from({ length: 30 }, (_, i) => `Step ${i + 1} is done.`).join("\n\n"),
    );
    const mine = (await appendUserReply(served, root, "Now the south one.")).id;
    await openPage(page, served.url);
    const thread = await openPanelThread(page, root);
    const message = byEvent(thread, mine);
    await message.locator(".lf-msg-edit").click();
    await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
    await page.keyboard.type(" And its bolts.");
    await appendAgentReply(
      served,
      mine,
      "Both brackets are fitted.\n\nThe bolts are in too.",
    );
    await told(page);
    await rendered(page);
    await message.getByRole("button", { name: ended, exact: true }).click();
    await roundTrip(page);
    const next = thread.locator(".lf-new-reply");
    const answer = thread.getByText("Both brackets are fitted.");
    if (ended === "Discard") {
      await expect(next).toBeInViewport({ ratio: 1 });
      await expect(answer).not.toBeInViewport();
      await next.click();
    }
    await expect(answer).toBeInViewport({ ratio: 1 });
    await expect(next).toHaveCount(0);
  });

test(
  "a press on Resolve finds it where it was as an answer waits in a margin card",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(THREAD_DIFF_PAGE);
    const mine = await appendComment(served, "Short comment.", {
      anchor: { element: "cd-lede", quote: "south pair" },
    });
    await openPage(page, served.url);
    await markerFor(page, "cd-lede").click();
    const thread = marginCard(page, mine);
    await thread.locator(".lf-thread-reply leaf-text").click();
    await page.keyboard.type("Is the south pair next?");
    await served.appendEvent({
      kind: "reply",
      author: "agent",
      agent: "Indexer",
      session: "worker-1",
      parent: mine,
      responds: mine,
      revision: 1,
      text: Array.from(
        { length: 12 },
        (_, i) => `Paragraph ${i + 1} goes on about the bracket and its bolts.`,
      ).join("\n\n"),
    });
    await expect(thread.getByText("Paragraph 12")).toBeAttached();
    await rendered(page);

    const resolve = thread.locator(".lf-resolve");
    const box = (await resolve.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await rendered(page);
    const pressed = (await resolve.boundingBox())!;
    expectNear(pressed.x, box.x, 0.5);
    expectNear(pressed.y, box.y, 0.5);
    await sending(page, "the resolution", () => page.mouse.up());
  },
);

test("a card's message controls cover its head", async ({ browser, serve }) => {
  const context = await browser.newContext({ hasTouch: true, isMobile: true });
  const {
    page,
    thread: card,
    message,
  } = await openRewriteSurface(browser, serve, "card", {
    size: [1440, 844],
    context,
    sent: "2025-09-24T10:44:00+00:00",
  });
  // From the keyboard: Edit and Save share a place, so taps this close together would be
  // one double tap.
  await message.locator(".lf-msg-edit").press("Enter");
  await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
  await page.keyboard.type(" Then the south one.");
  await sending(page, "the first rewrite", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  await expect(message.locator(".lf-edited")).toBeVisible();
  const head = message.locator(".lf-msg-head");
  await rendered(page);
  const words = await readFirstLine(head);

  await message.locator(".lf-msg-edit").tap();
  await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
  await rendered(page);
  const headNow = await readFirstLine(head);
  expectNear(headNow[0], words[0], 0.5);
  expectNear(headNow[1], words[1], 0.5);
  const resolve = card.getByRole("button", { name: "Resolve thread", exact: true });
  await expect(resolve).toBeHidden();

  const pair = await message.evaluate((el) => {
    const h = el.querySelector(":scope > .lf-msg-head")!.getBoundingClientRect();
    const controls = [...el.querySelectorAll(".lf-msg-edit-actions > button")].map(
      (b) => b.getBoundingClientRect(),
    );
    const textBoxes: { left: number; right: number; says: string }[] = [];
    const walk = document.createTreeWalker(
      el.querySelector(":scope > .lf-msg-head")!,
      NodeFilter.SHOW_TEXT,
    );
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(t);
      for (const r of range.getClientRects()) {
        if (r.width) {
          textBoxes.push({
            left: r.left,
            right: r.right,
            says: (t as Text).data.trim(),
          });
        }
      }
    }
    const left = controls[0]!.left;
    const right = controls.at(-1)!.right;
    return {
      box: { x: left, y: h.top, width: right - left, height: h.height },
      under: textBoxes.filter((w) => w.right > left && w.left < right),
    };
  });
  expect(pair.under.length).toBeGreaterThan(0);
  const shown = await page.screenshot({ clip: pair.box });
  await head.evaluate((el) => {
    el.querySelectorAll(
      ":scope > :not(.lf-msg-control-room), :scope > :not(.lf-msg-control-room) *",
    ).forEach((node) =>
      (node as HTMLElement).style.setProperty("color", "transparent", "important"),
    );
  });
  await oneFrame(page);
  const after = await page.screenshot({ clip: pair.box });
  expect(after.equals(shown)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(resolve).toBeVisible();
});

test(
  "a card's edit tapped in Firefox opens its rewrite",
  { tag: "@firefox" },
  async ({ browser, serve }) => {
    const context = await browser.newContext({ hasTouch: true });
    const { thread: card, message } = await openRewriteSurface(browser, serve, "card", {
      size: [1440, 844],
      context,
    });
    await message.locator(".lf-msg-edit").tap();
    await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
    await expect(card).toBeVisible();
  },
);

for (const previous of ["reply-after-empty-anchored-comment-box", "drawing"] as const) {
  test(`a discarded rewrite hands Resume writing back (${previous})`, async ({
    browser,
    serve,
  }) => {
    const { page, message, mine } = await openRewriteSurface(browser, serve, "panel");
    const reply = page.locator(PANEL_REPLY);
    let resume: Locator;
    if (previous === "drawing") {
      await page.keyboard.press("Escape");
      await drawOver(page, page.locator("#cd-q"));
      resume = page.locator(".lf-response-control");
      await expect(resume).toBeFocused();
      await expect(page.locator(".lf-drawing-pending")).toHaveCount(1);
      await page.keyboard.press("Escape");
    } else {
      resume = reply;
      await reply.click();
      await page.keyboard.type("A reply in progress");
      await page.keyboard.press("Escape");
      await page.locator("#cd-lede").click({ modifiers: ["Alt"] });
      const field = page.locator(".lf-response-control");
      await field.click();
      await page.keyboard.type("x");
      await page.keyboard.press("Backspace");
      await expect(field).toHaveJSProperty("value", "");
      await page.keyboard.press("Escape");
      await page.keyboard.press("g");
      await page.keyboard.press("i");
      await expect(reply).toBeFocused();
      await page.keyboard.press("Escape");
    }
    await openPanelThread(page, mine);
    await message.locator(".lf-msg-text").dblclick();
    await page.keyboard.type(" and more");
    await message.getByRole("button", { name: "Discard" }).click();
    await expect(message.locator(".lf-msg-edit")).toBeFocused();
    await page.keyboard.press("Escape");
    await page.keyboard.press("g");
    await page.keyboard.press("i");
    await expect(resume).toBeFocused();
    await expect(resume).toHaveJSProperty(
      "value",
      previous === "drawing" ? "" : "A reply in progress",
    );
    if (previous === "drawing") {
      await expect(page.locator(".lf-drawing-pending")).toHaveCount(1);
    }
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
  });
}

test("edit restores saved caret for a kept rewrite after reload", async ({
  browser,
  serve,
}) => {
  const { page, message, mine } = await openRewriteSurface(browser, serve, "panel");
  const original = await message.locator(".lf-msg-text").innerText();
  await message.locator(".lf-msg-edit").click();
  let editor = message.locator(".lf-msg-editor leaf-text");
  await expect(editor).toBeFocused();
  expect(await readCaret(editor)).toEqual([original.length, original.length]);

  await page.keyboard.type(" edited");
  const updated = `${original} edited`;
  for (let i = 0; i < 4; i += 1) await page.keyboard.press("ArrowLeft");
  const savedAt = updated.length - 4;
  expect(await readCaret(editor)).toEqual([savedAt, savedAt]);
  await page.keyboard.press("Escape");
  await expect.poll(() => storedDraftText(page, `rewrite:${mine}`)).toBe(updated);

  await page.reload();
  await waitUntilReady(page);
  await openPanelThread(page, mine);
  const reopened = page.locator(`.lf-msg[data-lf-event="${mine}"]`);
  await reopened.locator(".lf-msg-edit").click();
  editor = reopened.locator(".lf-msg-editor leaf-text");
  await expect(editor).toBeFocused();
  expect(await readCaret(editor)).toEqual([savedAt, savedAt]);
  await page.keyboard.type("Z");
  await expect(editor).toHaveJSProperty(
    "value",
    `${updated.slice(0, savedAt)}Z${updated.slice(savedAt)}`,
  );

  await reopened.getByRole("button", { name: "Discard" }).click();
  await expect(reopened.locator(".lf-msg-edit")).toBeFocused();
  await reopened.locator(".lf-msg-edit").click();
  await expect(editor).toBeFocused();
  expect(await readCaret(editor)).toEqual([original.length, original.length]);
});

test("drawing-only draft and earlier caret survive reload", async ({
  browser,
  serve,
}) => {
  const { page, mine } = await openRewriteSurface(browser, serve, "panel");
  const reply = page.locator(PANEL_REPLY);
  await reply.click();
  await page.keyboard.type("Earlier reply");
  for (let i = 0; i < 5; i += 1) await page.keyboard.press("ArrowLeft");
  expect(await readCaret(reply)).toEqual([8, 8]);
  await expect.poll(() => storedDraftText(page, `reply:${mine}`)).toBe("Earlier reply");
  await page.keyboard.press("Escape");

  await drawOver(page, page.locator("#cd-q"));
  await expect(page.locator(".lf-drawing-pending")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect
    .poll(async () =>
      Object.values(await storedDrafts(page)).some((entry) =>
        Boolean(
          (entry as { payload?: { drawing?: unknown } } | undefined)?.payload?.drawing,
        ),
      ),
    )
    .toBe(true);

  await page.reload();
  await waitUntilReady(page);
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(page.locator(".lf-response-control")).toBeFocused();
  await expect(page.locator(".lf-drawing-pending")).toHaveCount(1);

  await page.keyboard.press("Escape");
  await openPanelThread(page, mine);
  await expect(reply).toHaveJSProperty("value", "Earlier reply");
  expect(await readCaret(reply)).toEqual([8, 8]);
});

test("a long rewrite keeps its caret in view", async ({ page, serve }) => {
  const served = await serve(THREAD_DIFF_PAGE);
  const long = Array.from(
    { length: 30 },
    (_, n) => `Paragraph ${n}: the steel pair held through the frost of February.`,
  ).join("\n\n");
  const inFlow = await appendComment(served, long, { anchor: { element: "cd-q" } });
  const inPanel = await appendComment(served, long);
  await openPage(page, served.url);
  await resized(page, 1400, 900);

  await test.step("typing in the page's flow", async () => {
    const thread = page.locator("#cd-q .lf-page-thread").first();
    const reply = thread.locator(".lf-thread-reply leaf-text").first();
    await reply.scrollIntoViewIfNeeded();
    await reply.click();
    const message = thread.locator(`.lf-msg[data-lf-event="${inFlow}"]`);
    const height = (await message.boundingBox())!.height;
    await page.keyboard.press("ArrowUp");
    const editor = message.locator(".lf-msg-editor leaf-text");
    await expect(editor).toBeFocused();
    await rendered(page);
    expectNear((await message.boundingBox())!.height, height, 0.5);
    const before = await page.evaluate(() => document.scrollingElement!.scrollTop);
    await page.keyboard.type("Z");
    await rendered(page);
    const after = await page.evaluate(() => document.scrollingElement!.scrollTop);
    expect(Math.abs(after - before)).toBeLessThan(30);
  });

  await test.step("opening in the panel", async () => {
    const thread = await openPanelThread(page, inPanel);
    await page.locator(PANEL_REPLY).focus();
    const message = thread.locator(`.lf-msg[data-lf-event="${inPanel}"]`);
    const height = (await message.boundingBox())!.height;
    await page.keyboard.press("ArrowUp");
    const editor = message.locator(".lf-msg-editor leaf-text");
    await expect(editor).toBeFocused();
    await rendered(page);
    expectNear((await message.boundingBox())!.height, height, 0.5);
    const [lastTop, lastBottom, listTop, listFoot] = await editor.evaluate((n) => {
      const box = n.getBoundingClientRect();
      const line = Number.parseFloat(getComputedStyle(n).lineHeight);
      const list = document
        .querySelector('.lf-fp-view[data-lf-route="thread"]')!
        .getBoundingClientRect();
      const reply = document
        .querySelector(".lf-fp-field .lf-thread-reply")!
        .getBoundingClientRect();
      return [
        box.bottom - line,
        box.bottom,
        list.top,
        Math.min(list.bottom, reply.top),
      ] as const;
    });
    expect(lastTop).toBeGreaterThanOrEqual(listTop);
    expect(lastBottom).toBeLessThanOrEqual(listFoot + 1);
  });
});

test("a rewrite growing at its end in the panel keeps its frame in view", async ({
  page,
  serve,
}) => {
  const { view, field } = await openPanelRewrite(page, serve);
  const assertShowsFrame = async () => {
    await rendered(page);
    const stands = await field.evaluate((el) => {
      const v = el.closest(".lf-fp-view")!;
      return {
        frame: el.getBoundingClientRect().bottom,
        foot: v.getBoundingClientRect().bottom,
        more: v.hasAttribute("data-lf-more-below"),
      };
    });
    expect(stands.frame).toBeLessThanOrEqual(stands.foot);
    expect(stands.more).toBe(false);
  };

  for (let line = 0; line < 4; line += 1) {
    await page.keyboard.press("Shift+Enter");
    await assertShowsFrame();
    await page.keyboard.type(`Line ${line} of the words added at the end.`);
    await assertShowsFrame();
  }
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("ArrowUp");
  await view.evaluate((v) => {
    v.scrollTop -= 40;
  });
  await rendered(page);
  const scrolled = await view.evaluate((v) => v.scrollTop);
  await page.keyboard.type("x");
  await rendered(page);
  expect(await view.evaluate((v) => v.scrollTop)).toBe(scrolled);
});

test("a rewrite growing over New reply stands clear of it", async ({ page, serve }) => {
  const { served, view, root, field } = await openPanelRewrite(page, serve);
  await served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Indexer",
    parent: root,
    text: `A long answer. ${LANDING_WORDS.repeat(12)}`,
  });
  await told(page);
  const newReply = view.locator(".lf-awaited");
  await expect(newReply).toBeVisible();
  for (let line = 0; line < 4; line += 1) {
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type(`Line ${line} of the words added at the end.`);
    await rendered(page);
    const frame = await field.evaluate((el) => el.getBoundingClientRect().bottom);
    const foot = await newReply.evaluate((el) => el.getBoundingClientRect().top);
    expect(frame, `line ${line}`).toBeLessThanOrEqual(foot);
  }
  await expect(field.locator("leaf-text")).toBeFocused();
});

test("opening a rewrite after a shortened message leaves no gap", async ({
  page,
  serve,
}) => {
  const served = await serve(THREAD_DIFF_PAGE);
  const mine = await appendComment(served, "Fit the north bracket.", {
    anchor: { element: "cd-q" },
  });
  const long = Array.from(
    { length: 12 },
    () => "The steel pair held through the frost of February.",
  ).join(" ");
  const agents = [];
  for (let i = 0; i < 3; i += 1) {
    agents.push(
      await served.appendEvent({
        kind: "reply",
        author: "agent",
        agent: "Indexer",
        session: "worker-1",
        parent: mine,
        responds: mine,
        text: long,
      }),
    );
  }
  await appendUserReply(served, agents[2]!.id, "Thanks.");

  await openPage(page, served.url);
  await resized(page, 1400, 1000);
  const thread = page.locator("#cd-q .lf-page-thread").first();
  const reply = thread.locator(".lf-thread-reply leaf-text").first();
  await reply.scrollIntoViewIfNeeded();
  await reply.click();
  await rendered(page);

  const readReplyGap = () =>
    thread.evaluate((node) => {
      const transcript = node.querySelector(".lf-thread-transcript")!;
      const row = node.querySelector(".lf-thread-reply")!;
      return (
        row.getBoundingClientRect().top - transcript.getBoundingClientRect().bottom
      );
    });

  const restingGap = await readReplyGap();
  const beforeReplyY = (await reply.boundingBox())!.y;
  await served.appendEvent({
    kind: "edit",
    author: "agent",
    agent: "Indexer",
    session: "worker-1",
    message: agents[1]!.id,
    text: "Short.",
  });
  await told(page);
  await expect(
    thread.locator(`.lf-msg[data-lf-event="${agents[1]!.id}"] .lf-msg-text`),
  ).toHaveText("Short.");
  await expect(thread.locator(".lf-thread-news")).toHaveCount(0);
  await rendered(page);
  expectNear((await reply.boundingBox())!.y, beforeReplyY, 1);
  expectNear(await readReplyGap(), restingGap, 0.5);

  await reply.click();
  await rendered(page);
  const latest = thread.locator(".lf-msg").last();
  const held = (await latest.boundingBox())!;
  await page.keyboard.press("ArrowUp");
  await expect(latest.locator(".lf-msg-editor leaf-text")).toBeFocused();
  await rendered(page);
  expectNear((await latest.boundingBox())!.y, held.y, 0.5);
  await page.keyboard.press("Escape");
  await rendered(page);
  expectNear((await latest.boundingBox())!.y, held.y, 0.5);
});

test("undoing a tall rewrite in a margin card collapses the card", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "Why this cap?", {
    anchor: { element: "how-cap" },
  });
  await openPage(page, served.url);
  await resized(page, 1400, 900);
  await markerFor(page, "how-cap").click();
  const card = page.locator(".lf-margin-preview");
  const opening = card.locator(`.lf-msg[data-lf-message="${root}"]`);
  await expect(opening).toBeVisible();
  await rendered(page);
  const restingHeight = (await card.boundingBox())!.height;

  await opening.hover();
  await opening.locator(".lf-msg-edit").click();
  const editor = opening.locator(".lf-msg-editor leaf-text");
  await expect(editor).toBeVisible();
  await writeField(editor, "Line 1\n\nLine 2\n\nLine 3\n\nLine 4");
  await sending(page, "the tall edit", () => page.keyboard.press("Enter"));
  await expect(opening.locator(".lf-msg-editor")).toHaveCount(0);
  await rendered(page);
  expect((await card.boundingBox())!.height).toBeGreaterThan(restingHeight + 40);

  await sending(page, "undoing the tall edit", () =>
    page.keyboard.press("ControlOrMeta+z"),
  );
  await expect(opening.locator(".lf-msg-text")).toHaveText("Why this cap?");
  await rendered(page);
  expectNear((await card.boundingBox())!.height, restingHeight, 0.5);
});

test("a version lands once the card holding an unsent reply closes", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = await appendComment(served, "Why this cap?", {
    anchor: { element: "how-cap" },
  });
  await openPage(page, served.baseUrl);
  await resized(page, 1400, 900);
  const marker = markerFor(page, "how-cap");
  await marker.click();
  const card = page.locator(".lf-margin-preview");
  const reply = card.locator('leaf-text[name="reply"]');
  await writeField(reply, "Unsent words.");
  const opening = card.locator(`.lf-msg[data-lf-message="${root}"]`);
  await opening.locator(".lf-msg-text").dblclick();
  await writeField(opening.locator(".lf-msg-editor leaf-text"), "Why this cap now?");
  await sending(page, "the rewrite", () => page.keyboard.press("Enter"));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();

  await served.publish(
    2,
    PANEL_PAGE.replace("</main>", "<p>New.</p></main>"),
    "add a line",
  );
  await waitForRevision(page, 2);
  await marker.click();
  await expect(reply).toHaveJSProperty("value", "Unsent words.");
});

test("a second rewrite lands over a first still sending", async ({ page, serve }) => {
  const served = await serve(THREAD_DIFF_PAGE);
  const mine = await appendComment(served, "Fit the north bracket.", {
    id: "rewritten",
  });
  await openPage(page, served.url);
  await resized(page, 1200, 900);
  const thread = await openPanelThread(page, mine);
  const message = thread.locator(`.lf-msg[data-lf-event="${mine}"]`);

  let heldFirst = false;
  const held = await holdMatching(page, (req) => {
    if (req.method() === "POST" && !heldFirst) {
      heldFirst = true;
      return true;
    }
    return false;
  });
  try {
    const editor = message.locator(".lf-msg-editor leaf-text");
    await message.locator(".lf-msg-text").dblclick();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("First.");
    await page.keyboard.press("Enter");
    const firstRoute = await held.next();
    await expect(message.locator(".lf-msg-text")).toHaveText("First.");

    await message.locator(".lf-msg-text").dblclick();
    await expect(editor).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Second.");
    await page.keyboard.press("Enter");

    await firstRoute.continue();
    await roundTrip(page);
    const edits = (await served.readEvents()).filter((e) => e.kind === "edit");
    expect(edits.map((e) => [e["text"], e["base"]])).toEqual([
      ["First.", mine],
      ["Second.", edits[0]!["id"]],
    ]);
    await expect(message.locator(".lf-msg-kept")).toHaveCount(0);
  } finally {
    await held.release();
  }
});

test("a second rewrite over a refused first goes with it", async ({ page, serve }) => {
  const served = await serve(THREAD_DIFF_PAGE);
  const mine = await appendComment(served, "Fit the north bracket.", {
    id: "rewritten",
  });
  await openPage(page, served.url);
  await resized(page, 1200, 900);
  const thread = await openPanelThread(page, mine);
  const message = thread.locator(`.lf-msg[data-lf-event="${mine}"]`);

  const later: Record<string, unknown>[] = [];
  let sawFirst = false;
  const held = await holdMatching(page, (req) => {
    if (req.method() !== "POST") return false;
    if (!sawFirst) {
      sawFirst = true;
      return true;
    }
    later.push((req.postDataJSON() ?? {}) as Record<string, unknown>);
    return false;
  });
  try {
    const editor = message.locator(".lf-msg-editor leaf-text");
    await message.locator(".lf-msg-text").dblclick();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("First.");
    await page.keyboard.press("Enter");
    const firstRoute = await held.next();

    await message.locator(".lf-msg-text").dblclick();
    await expect(editor).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Second.");
    await page.keyboard.press("Enter");

    await message.locator(".lf-msg-text").dblclick();
    await expect(editor).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Third.");
    await page.keyboard.press("Enter");

    const attempt = (firstRoute.request().postDataJSON() as { attempt?: string } | null)
      ?.attempt;
    const responseDone = page.waitForResponse((res) =>
      res.url().includes("/api/event"),
    );
    await firstRoute.fulfill({
      status: 400,
      json: {
        ok: false,
        attempt,
        error: "refused before append",
        final: true,
      },
    });
    await responseDone;
    await roundTrip(page);
    expect(later.filter((e) => e["kind"] === "edit")).toEqual([]);
    expect((await served.readEvents()).filter((e) => e.kind === "edit")).toEqual([]);
    await expect(editor).toBeFocused();
    await expect(editor).toHaveJSProperty("value", "Third.");
    expect(await storedDraftText(page, `rewrite:${mine}`)).toBe("Third.");
    await page.keyboard.press("Escape");
    await expect(message.locator(".lf-msg-text")).toHaveText("Fit the north bracket.");
    await consumeBrowserErrors(page, httpErrorConsole(400));
  } finally {
    await held.release();
  }
});

test("a card at the window's foot grows back to how it stood", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const heldText =
    "/dispatch\n\nI think this makes sense, but we need to think about " +
    "how to change our Todos first, to handle a tree structure.\n\nLay out " +
    "options for our ontology.\n\nAlso, look first at how we can complete " +
    "any existing clean-ups, given recent changes, as a precursor to " +
    "embarking on adding this\n\nThen after that we can come back to this " +
    "session and look at changing our implementation";
  const line =
    "The steel pair held through the frost of February, and the bracket with it.";
  const long = Array.from({ length: 9 }, () => line).join("\n\n");
  const threadAt = {
    p30: await appendComment(served, heldText, { anchor: { element: "p30" } }),
    p40: await appendComment(served, long, { anchor: { element: "p40" } }),
  };

  await page.addInitScript(EDITOR_ROOTS);
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resized(page, 1512, 860);
  const card = page.locator(".lf-margin-preview");

  const openAtFoot = async (anchor: "p30" | "p40") => {
    await page
      .locator(`#${anchor}`)
      .evaluate((n) => n.scrollIntoView({ block: "end" }));
    await rendered(page);
    await markerFor(page, anchor).click();
    const message = card.locator(`.lf-msg[data-lf-event="${threadAt[anchor]}"]`);
    const words = message.locator(".lf-msg-text");
    await expect(message).toBeVisible();
    await rendered(page);
    await expect(card).toHaveAttribute("data-lf-plane", "window");

    const standing = async () => {
      const editor = message.locator(".lf-msg-editor leaf-text");
      const hasEditor = (await editor.count()) > 0;
      return {
        scroll: await page.evaluate(() => scrollY),
        card: (await card.boundingBox())!,
        words: await readFirstLine(hasEditor ? editor : words),
        scrolls: await card
          .locator(".lf-thread-transcript")
          .evaluate((t) => t.scrollHeight > t.clientHeight),
      };
    };
    const stood = await standing();
    expect(stood.scrolls).toBe(false);

    const asItStood = async () => {
      const now = await standing();
      expect(now.scroll).toBe(stood.scroll);
      expectNear(now.card.y, stood.card.y, 0.5);
      expectNear(now.card.height, stood.card.height, 0.5);
      expectNear(now.words[1], stood.words[1], 0.5);
      expect(now.scrolls).toBe(false);
    };
    return { message, words, asItStood };
  };

  await test.step("a rewrite its field holds whole", async () => {
    const { message, words, asItStood } = await openAtFoot("p30");
    const editor = message.locator(".lf-msg-editor leaf-text");
    const readColumn = (loc: Locator) =>
      loc.evaluate((n) => {
        const r = n.getBoundingClientRect();
        const s = getComputedStyle(n);
        return [
          r.left +
            Number.parseFloat(s.paddingLeft) +
            Number.parseFloat(s.borderLeftWidth),
          r.right -
            Number.parseFloat(s.paddingRight) -
            Number.parseFloat(s.borderRightWidth),
        ] as const;
      });
    const textColumn = await readColumn(words);
    await words.dblclick();
    await expect(editor).toBeFocused();
    await rendered(page);
    const editorColumn = await readColumn(editor);
    expectNear(editorColumn[0], textColumn[0], 0.5);
    expectNear(editorColumn[1], textColumn[1], 0.5);
    await asItStood();

    await page.keyboard.press("Enter");
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await rendered(page);
    await asItStood();

    await words.dblclick();
    await expect(editor).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Short.");
    await rendered(page);
    await page.keyboard.press("Escape");
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await rendered(page);
    await asItStood();
  });

  await test.step("a rewrite taller than half the window", async () => {
    const { message, words, asItStood } = await openAtFoot("p40");
    expect((await words.boundingBox())!.height).toBeGreaterThan(860 / 2);
    const editor = message.locator(".lf-msg-editor leaf-text");
    await words.dblclick();
    await expect(editor).toBeFocused();
    await rendered(page);
    await asItStood();
    await page.keyboard.press("Enter");
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await rendered(page);
    await asItStood();

    await words.dblclick();
    await expect(editor).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Short.");
    await page.keyboard.press("Enter");
    await expect(words).toHaveText("Short.");
    await rendered(page);

    await words.dblclick();
    await expect(editor).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(long);
    await rendered(page);
    await page.keyboard.press("Enter");
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await rendered(page);
    await asItStood();
  });
});

test("saving one of two open rewrites leaves no gap", async ({ page, serve }) => {
  const served = await serve(THREAD_DIFF_PAGE);
  const first = await appendComment(served, "Fit the north bracket.", {
    anchor: { element: "cd-q" },
  });
  const answer = await served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Indexer",
    session: "worker-1",
    parent: first,
    responds: first,
    text: "Fitted.",
  });
  const long = Array.from(
    { length: 4 },
    () => "The steel pair held through the frost of February.",
  ).join(" ");
  const second = await appendUserReply(served, answer.id, long);

  await openPage(page, served.url);
  await resized(page, 1400, 900);
  const thread = page.locator("#cd-q .lf-page-thread").first();
  const earlier = thread.locator(`.lf-msg[data-lf-event="${first}"]`);
  const latest = thread.locator(`.lf-msg[data-lf-event="${second.id}"]`);
  const reply = thread.locator(".lf-thread-reply leaf-text").first();
  await earlier.scrollIntoViewIfNeeded();
  await earlier.locator(".lf-msg-text").dblclick();
  await page.keyboard.type(" And the east.");
  await latest.locator(".lf-msg-text").dblclick();
  await expect(latest.locator(".lf-msg-editor leaf-text")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Short.");
  await rendered(page);
  const typedReplyY = (await reply.boundingBox())!.y;
  const typedHeight = (await latest.boundingBox())!.height;
  await page.keyboard.press("Enter");
  await expect(latest.locator(".lf-msg-text")).toHaveText("Short.");
  await roundTrip(page);
  await rendered(page);
  const givenBack = (await latest.boundingBox())!.height - typedHeight;
  expectNear((await reply.boundingBox())!.y, typedReplyY + givenBack, 0.5);
  await expect(earlier.locator(".lf-msg-editor leaf-text")).toHaveJSProperty(
    "value",
    "Fit the north bracket. And the east.",
  );
});

test.describe("resolved thread rewrites without layout shifts", () => {
  test.use({ watchShifts: true });

  test("a rewrite saved in a resolved thread goes with its thread", async ({
    browser,
    serve,
  }) => {
    const {
      page,
      thread: view,
      message,
    } = await openRewriteSurface(browser, serve, "panel", { resolved: true });
    const settle = page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)");
    await expect(settle).toHaveAccessibleName("Reopen");
    const reply = page.locator(PANEL_REPLY);

    const held = await holdMatching(page, (req) => req.method() === "POST");
    try {
      await message.locator(".lf-msg-text").dblclick();
      await page.keyboard.press("End");
      await page.keyboard.type(" Now.");
      await page.keyboard.press("Enter");
      const route = await held.next();
      await expect(settle).toHaveAccessibleName("Resolve thread");
      await expect(view).toBeFocused();
      await route.continue();
      await roundTrip(page);
      await expect(message.locator(".lf-msg-text")).toHaveText(
        "Fit the north bracket. Now.",
      );
      await expect(view).toBeFocused();
      await expect(reply).toBeVisible();
    } finally {
      await held.release();
    }
  });

  test("a refused rewrite puts the resolved thread back", async ({
    browser,
    serve,
  }) => {
    const { page, thread, message } = await openRewriteSurface(
      browser,
      serve,
      "panel",
      { resolved: true },
    );
    const settle = page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)");
    const held = await holdMatching(page, (req) => req.method() === "POST");
    try {
      await message.locator(".lf-msg-text").dblclick();
      await page.keyboard.press("End");
      await page.keyboard.type(" Now.");
      await page.keyboard.press("Enter");
      const route = await held.next();
      await expect(settle).toHaveAccessibleName("Resolve thread");
      await rendered(page);
      await route.fulfill({
        json: { ok: false, final: true, error: "Please retry." },
      });
      await roundTrip(page);
      const box = message.locator(".lf-msg-editor");
      await expect(box.locator("leaf-text")).toBeFocused();
      await expect(box).toContainText("Edit not saved — Please retry.");
      // An open rewrite takes the resolution from the view's head, and Expand its place
      // (response.css), as the user's own opening does.
      await consumeBrowserErrors(page, (problem) =>
        JSON.stringify(problem).includes("lf-fp-head-expand"),
      );
      await page.keyboard.press("Escape");
      await expect(message.locator(".lf-msg-kept")).toHaveText("unsaved edit");
      await expect(settle).toHaveAccessibleName("Reopen");
      await expect(thread).toBeVisible();
    } finally {
      await held.release();
    }
  });
});

test("a rewrite's late picture leaves a transcript the user scrolled away", async ({
  page,
  serve,
}) => {
  const { preview: card, transcript } = await openLongThread(page, serve);
  const held = await holdMatching(page, () => true, "**/api/media");
  try {
    const root = card.locator(".lf-msg").first();
    await root.locator(".lf-msg-edit").click();
    const editor = root.locator(".lf-msg-editor leaf-text");
    await expect(editor).toBeFocused();
    await dispatchPaste(editor, exampleMediaBytes("051bee487bfb5d13.png"));
    const upload = await held.next();

    await transcript.hover();
    await page.mouse.wheel(0, 4000);
    const handle = await transcript.elementHandle();
    try {
      await page.waitForFunction(
        (list: Element) => list.scrollHeight - list.clientHeight - list.scrollTop <= 1,
        handle!,
      );
    } finally {
      await handle?.dispose();
    }
    await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");
    await upload.continue();
    await expect(editor).not.toHaveAttribute("aria-busy", "true");
    await expect(root.locator(".lf-msg-editor .lf-compose-media-item")).toHaveCount(1);
    await rendered(page);
    expect(
      await transcript.evaluate(
        (list) => list.scrollHeight - list.clientHeight - list.scrollTop,
      ),
    ).toBeLessThanOrEqual(1);
  } finally {
    await held.release();
  }
});

test("a rewrite's picture comes into view as it arrives", async ({ page, serve }) => {
  const { preview: card, transcript } = await openLongThread(page, serve, 480);
  const root = card.locator(".lf-msg").first();
  await root.locator(".lf-msg-edit").click();
  const editor = root.locator(".lf-msg-editor leaf-text");
  await expect(editor).toBeFocused();
  await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");
  const pixels = exampleMediaBytes("051bee487bfb5d13.png");
  // The paste is the user's newest input, as Mod+V's keydown makes it.
  await page.keyboard.down("ControlOrMeta");
  await dispatchPaste(editor, pixels, 3);
  await page.keyboard.up("ControlOrMeta");
  const pictures = root.locator(".lf-msg-editor .lf-compose-media-item");
  await expect(pictures).toHaveCount(3);
  // Each picture is drawn afresh as its upload lands.
  await expect(editor).not.toHaveAttribute("aria-busy", "true");
  await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");
  const shown = (await transcript.boundingBox())!;
  const newest = (await pictures.last().boundingBox())!;
  expect(newest.y + newest.height).toBeLessThanOrEqual(shown.y + shown.height + 1);
});

test("Save in the head waits for a picture the rewrite is uploading", async ({
  browser,
  serve,
}) => {
  const { served, page, message } = await openRewriteSurface(browser, serve, "panel");
  await message.locator(".lf-msg-text").dblclick();
  const editor = message.locator(".lf-msg-editor leaf-text");
  await expect(editor).toBeFocused();
  await writeField(editor, "Fit the south bracket instead.");

  const held = await holdMatching(page, () => true, "**/api/media");
  try {
    await dispatchPaste(editor, exampleMediaBytes("051bee487bfb5d13.png"));
    const upload = await held.next();
    const beforeCount = (await served.readEvents()).length;
    const save = message.locator(".lf-msg-edit-save");
    await expect(save).toHaveAttribute("aria-disabled", "false");
    await save.click();
    await expect(save).toHaveAttribute("aria-busy", "true");
    await expect(editor).toHaveCount(1);
    expect((await served.readEvents()).length).toBe(beforeCount);

    await sending(page, "the rewrite saved with its picture", () => upload.continue());
    await expect(editor).toHaveCount(0);
    await consumeBrowserErrors(page, { code: "words-left-screen" });
    const edit = (await served.readEvents()).at(-1)!;
    expect(String(edit["text"])).toMatch(/^Fit the south bracket instead\./);
    expect(String(edit["text"])).toContain("![");
  } finally {
    await held.release();
  }
});

test("a picture landing after its rewrite closed keeps the message's words", async ({
  browser,
  serve,
}) => {
  const { served, page, message, mine } = await openRewriteSurface(
    browser,
    serve,
    "panel",
  );
  await message.locator(".lf-msg-text").dblclick();
  const editor = message.locator(".lf-msg-editor leaf-text");
  await expect(editor).toBeFocused();

  const held = await holdMatching(page, () => true, "**/api/media");
  try {
    await dispatchPaste(editor, exampleMediaBytes("051bee487bfb5d13.png"));
    const upload = await held.next();
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
    const done = page.waitForResponse((res) => res.url().endsWith("/api/media"));
    await upload.continue();
    await done;
    await rendered(page);
  } finally {
    await held.release();
  }

  await appendEdit(served, mine, "Fit the west bracket.", "user");
  await roundTrip(page);
  await page.locator(PANEL_NEWS).filter({ hasText: "1 new" }).click();
  await expect(message.locator(".lf-msg-text")).toHaveText("Fit the west bracket.");
  await message.locator(".lf-msg-text").dblclick();
  await expect(editor).toHaveJSProperty("value", "Fit the north bracket.");
  await expect(message.locator(".lf-msg-editor .lf-compose-media-item")).toHaveCount(1);
  await expectPanelSays(
    page,
    "This message changed since this edit began. It now says: “Fit the west bracket.”",
  );
});

test(
  "undo on a phone reopens a thread resolved after a discarded rewrite",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(LONG_PAGE);
    const root = await appendComment(served, "Is seven years right?");
    const page = await openPage(await browser.newPage(IPHONE_15), served.url);
    const thread = await openPanelThreadByTap(page, root);
    const message = thread.locator(".lf-msg").first();
    await message.getByRole("button", { name: "Edit message" }).tap();
    await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
    await page.keyboard.type("Or eight? ");
    await message.getByRole("button", { name: "Discard" }).tap();
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await sending(page, "the resolution", () =>
      page.getByRole("button", { name: "Resolve thread" }).tap(),
    );
    await sending(page, "the withdrawal", async () => {
      await (await panelControl(page, "command:history.undo")).tap();
    });
    await expect(thread).toBeVisible();
    await expect(page.getByRole("button", { name: "Resolve thread" })).toBeVisible();
  },
);

for (const keyboard of ["shortens the window", "covers the page"])
  test(
    `a message being edited stays whole beside its Save as the keyboard ${keyboard}`,
    { tag: ["@webkit"] },
    async ({ browser, serve }) => {
      const served = await serve(PANEL_PAGE);
      const root = await appendComment(served, "Fit the north bracket.");
      const answer = () =>
        served.appendEvent({
          kind: "reply",
          author: "agent",
          parent: root,
          text: LANDING_WORDS.repeat(2),
        });
      await answer();
      const { id: mine } = await served.appendEvent({
        kind: "reply",
        author: "user",
        parent: root,
        text: "And the south one?",
      });
      for (let below = 0; below < 3; below += 1) await answer();
      const page = await browser.newPage({
        hasTouch: true,
        viewport: { width: 390, height: 714 },
      });
      await openPage(page, served.url);
      // As on a phone whose pixels aren't a whole number to a CSS pixel.
      if (keyboard === "shortens the window")
        await page.addStyleTag({
          content: ".lf-floating-panel { width: 351.43px !important }",
        });
      const thread = await openPanelThread(page, root);
      const message = thread.locator(`.lf-msg[data-lf-message="${mine}"]`);
      await message.evaluate((node) => node.scrollIntoView({ block: "start" }));
      await message.getByRole("button", { name: "Edit message", exact: true }).tap();
      await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
      const view = page.locator(".lf-floating-panel .lf-fp-view");
      const full = (await view.boundingBox())!.height;
      if (keyboard === "shortens the window")
        await page.setViewportSize({ width: 390, height: 384 });
      else
        await page.evaluate(() => {
          Object.defineProperty(visualViewport!, "height", { get: () => 484 });
          visualViewport!.dispatchEvent(new Event("resize"));
        });
      await expect
        .poll(async () => (await view.boundingBox())!.height)
        .toBeLessThan(full);
      await rendered(page);
      const room = (await view.boundingBox())!;
      const box = (await message.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(room.y);
      expect(box.y + box.height).toBeLessThanOrEqual(room.y + room.height);
    },
  );

for (const stands of ["fits its card whole", "is read back from its end"])
  test(
    `a message edited in a thread that ${stands} stays in sight as the keyboard rises`,
    { tag: ["@webkit", "@firefox"] },
    async ({ browser, serve }) => {
      const served = await serve(PANEL_PAGE);
      const root = await appendComment(served, "Fit the north bracket.", {
        anchor: { element: "how-store" },
      });
      const whole = stands === "fits its card whole";
      await appendAgentReply(served, root, LANDING_WORDS.repeat(whole ? 4 : 1));
      const mine = whole
        ? root
        : (await appendUserReply(served, root, "And the south one?")).id;
      if (!whole) await appendAgentReply(served, root, LANDING_WORDS.repeat(12));
      const page = await browser.newPage({
        hasTouch: true,
        viewport: { width: 1194, height: 834 },
      });
      await page.addInitScript(OVERLAID_KEYBOARD);
      await openPage(page, served.url);
      await markerFor(page, "how-store").tap();
      const card = marginCard(page, root);
      const message = card.locator(`.lf-msg[data-lf-message="${mine}"]`);
      const transcript = card.locator(".lf-thread-transcript");
      if (!whole)
        await message.evaluate((node) => node.scrollIntoView({ block: "end" }));
      await message.getByRole("button", { name: "Edit message", exact: true }).tap();
      await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
      const full = (await transcript.boundingBox())!.height;
      await page.evaluate(() =>
        (window as Window & { __cover?: (h: number) => void }).__cover!(420),
      );
      await expect
        .poll(async () => (await transcript.boundingBox())!.height)
        .toBeLessThan(full);
      await rendered(page);
      const room = (await transcript.boundingBox())!;
      const box = (await message.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(room.y);
      expect(box.y + box.height).toBeLessThanOrEqual(room.y + room.height);
    },
  );

test("a rewrite left empty keeps nothing, and one saved empty deletes its message until undone", async ({
  browser,
  serve,
}) => {
  const { served, page, message, mine } = await openRewriteSurface(
    browser,
    serve,
    "panel",
  );
  const words = message.locator(".lf-msg-text");
  const editor = message.locator(".lf-msg-editor leaf-text");
  const deleted = message.locator(".lf-msg-deleted");
  const reopen = async () => {
    await page.reload();
    await waitUntilReady(page);
    return openPanelThread(page, mine);
  };
  const empty = async () => {
    await expect(editor).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
  };
  const edits = async () =>
    (await served.readEvents()).filter((e) => e.kind === "edit");

  await words.dblclick();
  await empty();
  await rendered(page);
  await reopen();
  await expect(message.locator(".lf-msg-kept")).toHaveCount(0);
  await expect(editor).toHaveJSProperty("value", "Fit the north bracket.");

  await empty();
  await expect(message.locator(".lf-msg-edit-save")).toHaveAccessibleName("Delete");
  await expect(editor).toHaveAttribute("placeholder", /^Delete message/);
  await sending(page, "the deletion", () => page.keyboard.press("Enter"));
  await expect(deleted).toHaveText("Deleted");
  await expect(message.locator(".lf-msg-edit, .lf-edited")).toHaveCount(0);
  const [deletion, ...others] = await edits();
  expect([deletion!["text"], others]).toEqual(["", []]);

  await (await reopen()).focus();
  await expect(deleted).toHaveText("Deleted");
  await expect(message.locator(".lf-msg-edit")).toHaveCount(0);

  await holdRoutes(page, "**/api/event", async (held) => {
    await page.keyboard.press("ControlOrMeta+z");
    await held;
    await expect(words).toHaveText("Fit the north bracket.");
  });
  await roundTrip(page);
  await expect(deleted).toHaveCount(0);
  expect((await served.readEvents()).at(-1)).toMatchObject({
    kind: "undo",
    undoes: deletion!["id"],
  });
  await expect(words).toHaveText("Fit the north bracket.");
  await expect(message.locator(".lf-msg-edit")).toHaveCount(1);
});

test("a rewrite reads a message's pictures with its words", async ({
  browser,
  serve,
}) => {
  await test.step("unchanged, it sends nothing", async () => {
    const { served, page, message } = await openRewriteSurface(
      browser,
      serve,
      "panel",
      { text: PICTURED },
    );
    await message.locator(".lf-msg-text").dblclick();
    await expect(message.locator(".lf-msg-editor leaf-text")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await roundTrip(page);
    expect((await served.readEvents()).filter((e) => e.kind === "edit")).toEqual([]);
  });

  await test.step("with one picture taken off, it saves the other", async () => {
    const { served, page, message } = await openRewriteSurface(
      browser,
      serve,
      "panel",
      { text: `${PICTURE}\n\n${PICTURE}` },
    );
    await message.locator(".lf-msg-edit").click();
    const editor = message.locator(".lf-msg-editor leaf-text");
    await expect(editor).toBeFocused();
    await message
      .getByRole("button", { name: "Remove image, 2 of 2", exact: true })
      .click();
    await expect(editor).toBeFocused();
    await sending(page, "the rewrite", () => page.keyboard.press("Enter"));
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    const edits = (await served.readEvents()).filter((e) => e.kind === "edit");
    expect(edits.map((e) => e["text"])).toEqual([PICTURE]);
    await expect(message.locator("img")).toHaveCount(1);
  });
});

test("a rewrite of words another tab has since changed is refused, and goes over them once the user has heard", async ({
  browser,
  serve,
}) => {
  const served = await serve(THREAD_DIFF_PAGE);
  const mine = await appendComment(served, "Fit the north bracket.", {
    anchor: { element: "cd-q" },
  });
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const openTab = async () => {
    const page = await openPage(await context.newPage(), served.url);
    const message = byEvent(await openPanelThread(page, mine), mine);
    return { page, message, editor: message.locator(".lf-msg-editor leaf-text") };
  };
  const [a, b] = [await openTab(), await openTab()];
  await b.message.locator(".lf-msg-text").dblclick();
  await expect(b.editor).toBeFocused();

  await a.page.bringToFront();
  await a.message.locator(".lf-msg-text").dblclick();
  await a.page.keyboard.press("ControlOrMeta+a");
  await a.page.keyboard.type("Saved in A.");
  // The tabs share the rewrite's draft, which A's save clears. B writes once it has heard
  // both, so no late word of the draft lands between its keys. Its box keeps the words
  // it showed under the user, which the message now says.
  await expect(b.editor).toHaveJSProperty("value", "Saved in A.");
  await sending(a.page, "A's rewrite", () => a.page.keyboard.press("Enter"));
  await told(b.page);
  await expect(b.editor).toHaveJSProperty("value", "Saved in A.");

  await b.page.bringToFront();
  await b.editor.focus();
  await b.page.keyboard.press("ControlOrMeta+a");
  await b.page.keyboard.type("Saved in B.");
  await sending(b.page, "B's rewrite", () => b.page.keyboard.press("Enter"));
  await consumeBrowserErrors(b.page, httpErrorConsole(400));
  await expect(b.editor).toBeFocused();
  await expect(b.editor).toHaveJSProperty("value", "Saved in B.");
  const edits = async () =>
    (await served.readEvents()).filter((e) => e.kind === "edit");
  expect((await edits()).map((e) => e["text"])).toEqual(["Saved in A."]);

  // The user is back in it over A's words, and told of them: Enter lifts the refusal, and
  // the next writes over A's.
  await expectPanelSays(b.page, "It now says: “Saved in A.”");
  await b.page.keyboard.press("Enter");
  await expect(b.message.locator(".lf-edited")).toHaveAttribute(
    "title",
    /Before, it said: “Fit the north bracket\.”/,
  );
  await sending(b.page, "B's second rewrite", () => b.page.keyboard.press("Enter"));
  const saved = await edits();
  expect(saved.map((e) => [e["text"], e["base"]])).toEqual([
    ["Saved in A.", mine],
    ["Saved in B.", saved[0]!["id"]],
  ]);
});

test("ArrowUp edits a just-sent reply while a Leaf update waits to reload", async ({
  page,
  serve,
}) => {
  const served = await serve(THREAD_DIFF_PAGE);
  const mine = await appendComment(served, "Check the north bracket.", {
    anchor: { element: "cd-q" },
  });
  await openPage(page, served.url);
  await resized(page, 1200, 900);
  const thread = await openPanelThread(page, mine);
  const opened = await page.evaluate(() => performance.timeOrigin);
  const reply = page.locator(PANEL_REPLY);
  await reply.click();
  const restore = await answerAsAnotherRuntime(page);
  try {
    const probed = page.waitForResponse(/\/registry\.json$/);
    await writeField(reply, "First draft.");
    await probed;

    const posted = page.waitForResponse(/\/api\/event$/);
    await page.keyboard.press("Enter");
    const { event } = (await (await posted).json()) as { event: { id: string } };
    await page.keyboard.press("c");
    const sent = byEvent(thread, event.id);
    await expect(sent).toBeVisible();
    await page.keyboard.press("ArrowUp");
    const editor = sent.locator(".lf-msg-editor leaf-text");
    await expect(editor).toHaveJSProperty("value", "First draft.");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Revised draft.");
    await sending(page, "the rewrite", () => page.keyboard.press("Enter"));
    await page.keyboard.press("ControlOrMeta+z");
    await expect(sent.locator(".lf-msg-text")).toHaveText("First draft.");
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(opened);
  } finally {
    await restore();
  }
});

test("ArrowUp edits a message while sending, keeps typing across admission, and saves queued edits", async ({
  page,
  serve,
}) => {
  const served = await serve(THREAD_DIFF_PAGE);
  const mine = await appendComment(served, "Check the north bracket.", {
    anchor: { element: "cd-q" },
  });
  await openPage(page, served.url);
  await resized(page, 1200, 900);
  const thread = await openPanelThread(page, mine);
  const reply = page.locator(PANEL_REPLY);

  let holdNext = true;
  const held = await holdMatching(page, (req) => {
    if (req.method() === "POST" && holdNext) {
      holdNext = false;
      return true;
    }
    return false;
  });
  try {
    await test.step("an open rewrite keeps its focus, words, and caret across admission", async () => {
      await reply.click();
      await writeField(reply, "First draft.");
      await page.keyboard.press("Enter");
      const firstPost = await held.next();

      const pending = thread.locator('.lf-msg[data-lf-event^="pending:"]');
      await expect(pending).toBeVisible();
      await expect(pending.locator(".lf-msg-link")).toBeDisabled();
      await page.keyboard.press("c");
      await page.keyboard.press("ArrowUp");
      const editor = pending.locator(".lf-msg-editor leaf-text");
      await expect(editor).toBeFocused();
      await expect(editor).toHaveJSProperty("value", "First draft.");
      await page.keyboard.type(" Mid-edit");

      await firstPost.continue();
      await roundTrip(page);
      const [loggedReply] = (await served.readEvents()).filter(
        (event) => event.kind === "reply" && event["text"] === "First draft.",
      );
      expect(loggedReply).toBeTruthy();
      const admitted = byEvent(thread, loggedReply!.id);
      const admittedEditor = admitted.locator(".lf-msg-editor leaf-text");
      await expect(admittedEditor).toBeFocused();
      await expect(admittedEditor).toHaveJSProperty("value", "First draft. Mid-edit");
      expect(await readCaret(admittedEditor)).toEqual([
        "First draft. Mid-edit".length,
        "First draft. Mid-edit".length,
      ]);

      await page.keyboard.type("!");
      await sending(page, "the rewrite after admission", () =>
        page.keyboard.press("Enter"),
      );
      await expect(admitted.locator(".lf-msg-text")).toHaveText(
        "First draft. Mid-edit!",
      );
      await expect(admitted.locator(".lf-msg-link")).toBeEnabled();
    });

    await test.step("saving a rewrite while the message is still sending chains both in order", async () => {
      holdNext = true;
      await page.keyboard.press("c");
      await writeField(reply, "Queued original.");
      await page.keyboard.press("Enter");
      const secondPost = await held.next();

      await page.keyboard.press("c");
      await page.keyboard.press("ArrowUp");
      const pending = thread.locator('.lf-msg[data-lf-event^="pending:"]');
      const editor = pending.locator(".lf-msg-editor leaf-text");
      await expect(editor).toBeFocused();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("Queued edit.");
      await page.keyboard.press("Enter");
      await expect(pending.locator(".lf-msg-editor")).toHaveCount(0);
      await expect(pending.locator(".lf-msg-text")).toHaveText("Queued edit.");

      await secondPost.continue();
      await roundTrip(page);
      const events = await served.readEvents();
      const secondReply = events.find(
        (event) => event.kind === "reply" && event["text"] === "Queued original.",
      );
      const secondEdit = events.find(
        (event) => event.kind === "edit" && event["message"] === secondReply?.id,
      );
      expect(secondReply).toBeTruthy();
      expect(secondEdit?.["text"]).toBe("Queued edit.");
      expect(secondEdit?.["base"]).toBe(secondReply!.id);

      // Undoing the edit restores its words to the message's stable rewrite draft.
      await page.keyboard.press("ControlOrMeta+z");
      const admitted = byEvent(thread, secondReply!.id);
      await expect(admitted.locator(".lf-msg-text")).toHaveText("Queued original.");
      await expect(admitted.locator(".lf-msg-kept")).toBeVisible();
      await admitted.locator(".lf-msg-edit").click();
      await expect(admitted.locator(".lf-msg-editor leaf-text")).toHaveJSProperty(
        "value",
        "Queued edit.",
      );
    });
  } finally {
    await held.release();
  }
});

test("refusing a sending message returns its rewrite's words to the reply box and leaves no editor open", async ({
  page,
  serve,
}) => {
  const served = await serve(THREAD_DIFF_PAGE);
  await appendComment(served, "Check the north bracket.", {
    anchor: { element: "cd-q" },
  });
  await openPage(page, served.url);
  await resized(page, 1200, 900);
  const thread = page.locator("#cd-q .lf-page-thread").first();
  const reply = thread.locator('leaf-text[name="reply"]');

  const posted: Record<string, unknown>[] = [];
  let holdReply = true;
  const held = await holdMatching(page, (req) => {
    if (req.method() !== "POST") return false;
    const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
    posted.push(body);
    if (holdReply && body["kind"] === "reply") {
      holdReply = false;
      return true;
    }
    return false;
  });
  try {
    await reply.click();
    await writeField(reply, "Original reply.");
    await page.keyboard.press("Enter");
    const firstRoute = await held.next();
    const firstAttempt = (firstRoute.request().postDataJSON() as { attempt?: string })
      .attempt!;

    await page.keyboard.press("c");
    await page.keyboard.press("ArrowUp");
    const pending = thread.locator('.lf-msg[data-lf-event^="pending:"]');
    const editor = pending.locator(".lf-msg-editor leaf-text");
    await expect(editor).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Revised reply.");
    await page.keyboard.press("Enter");
    await expect(pending.locator(".lf-msg-text")).toHaveText("Revised reply.");

    const responseDone = page.waitForResponse((res) =>
      res.url().includes("/api/event"),
    );
    await firstRoute.fulfill({
      status: 400,
      json: {
        ok: false,
        attempt: firstAttempt,
        error: "refused before append",
        final: true,
      },
    });
    await responseDone;
    await roundTrip(page);

    expect(posted.filter((event) => event["kind"] === "edit")).toEqual([]);
    expect(
      (await served.readEvents()).filter(
        (event) => event.kind === "reply" || event.kind === "edit",
      ),
    ).toEqual([]);
    await expect(reply).toHaveJSProperty("value", "Revised reply.");
    await expect
      .poll(() => storedDraftText(page, `rewrite:${firstAttempt}`))
      .toBeNull();

    // Resending after an unchanged open rewrite is refused does not reopen the editor.
    holdReply = true;
    const errorCover = thread.locator(".lf-compose-error");
    await errorCover.click();
    await expect(reply).toBeFocused();
    await page.keyboard.press("Enter");
    const retryRoute = await held.next();
    const retryAttempt = (retryRoute.request().postDataJSON() as { attempt?: string })
      .attempt!;
    await page.keyboard.press("c");
    await page.keyboard.press("ArrowUp");
    await expect(
      thread.locator('.lf-msg[data-lf-event^="pending:"] .lf-msg-editor leaf-text'),
    ).toBeFocused();

    const retryDone = page.waitForResponse((res) => res.url().includes("/api/event"));
    await retryRoute.fulfill({
      status: 400,
      json: {
        ok: false,
        attempt: retryAttempt,
        error: "refused unchanged",
        final: true,
      },
    });
    await retryDone;
    await roundTrip(page);

    await errorCover.click();
    await expect(reply).toBeFocused();
    await sending(page, "the retried reply", () => page.keyboard.press("Enter"));
    await expect(thread.locator(".lf-msg-editor")).toHaveCount(0);
    await expect(thread.locator(".lf-msg-text").last()).toHaveText("Revised reply.");
    await consumeBrowserErrors(page, httpErrorConsole(400));
  } finally {
    await held.release();
  }
});
