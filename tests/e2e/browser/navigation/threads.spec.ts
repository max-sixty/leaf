/** Walking threads with `t`, the Threads panel's keyboard, thread cards' focus and
 *  names, and resolving with `r`. */
import type { Locator, Page } from "playwright/test";
import type * as ThreadsInPanel from "../../../../dev/leaf_dev/in_page/threads_in_panel.ts";
import type * as Landing from "../../../in_page/landing.ts";
import type * as NavigationThreads from "../../../in_page/navigation_threads.ts";
import type * as Revealing from "../../../in_page/revealing.ts";
import {
  openDevtools,
  openPanelThread,
  openQuestions,
  openThreads,
  PANEL_THREAD,
  pageComment,
  panelField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  HELD_WIDGET,
  HELD_WIDGET_MODULE,
  NOTED_PAGE,
  PANEL_PAGE,
} from "../../harness/pages.ts";
import { ringFaults, ringsDrawn } from "../../harness/rings.ts";
import {
  leafPage,
  LONG_PAGE,
  runLeaf,
  type ServeFixture,
  type ServedPage,
} from "../../harness/serve.ts";
import { PROBE_POLL_MS } from "../../harness/session.ts";
import {
  allowClipboard,
  availableCommands,
  copiedText,
  holdMatching,
  openPage,
  panelMenu,
  panelSettled,
  panelView,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  told,
  waitUntilReady,
  wordPoint,
} from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  drainBrowserErrors,
  httpErrorConsole,
} from "../../harness/watches.ts";
import {
  anchoredEvents,
  composeWith,
  fieldPress,
  heardDraft,
  press,
  storedDraftText,
  writeDraftElsewhere,
} from "../drafts/helpers.ts";
import { openPageMap, overlappedWords } from "../margin/helpers.ts";
import {
  appendAgentReply,
  appendComment,
  byEvent,
  expectClose,
  marginCard,
  markerFor,
  panelThread,
  SEATED_QUESTION_PAGE,
  waitNavIdle,
  widgetFiles,
} from "../threads/support.ts";
import { QUESTION_WITH_CONTEXT_PAGE } from "../widgets/helpers.ts";
import {
  commentNote,
  expectWalkPosition,
  INLINE_PAGE,
  READING_REGIONS_PAGE,
} from "./helpers.ts";

test.use({ watchShifts: false });

const revealing = inPage<typeof Revealing>("tests/in_page/revealing.js");
const landing = inPage<typeof Landing>("tests/in_page/landing.js");
const navigationThreads = inPage<typeof NavigationThreads>(
  "tests/in_page/navigation_threads.js",
);
const threadsInPanel = inPage<typeof ThreadsInPanel>(
  "dev/leaf_dev/in_page/threads_in_panel.js",
);

const TWO_THREADS: readonly (readonly [string, string])[] = [
  ["p", "bold text"],
  ["p2", "neighbouring block"],
];
const MARGIN_THREAD = ".lf-margin-preview .lf-page-thread";

interface TripWindow extends Window {
  lfAfterPress?: {
    page: number;
    rail: number;
    local: number;
    localXFits: boolean;
  } | null;
  lfPageTrip?: number[];
}

const scrollYOf = (page: Page) => page.evaluate(() => scrollY);
const historyLen = (page: Page) => page.evaluate(() => history.length);
const filler = (n: number, text = "Reading context") =>
  Array.from({ length: n }, (_, i) => `<p>${text} ${i}.</p>`).join("");

async function openAnchored(
  page: Page,
  serve: ServeFixture,
  html: string,
  anchors: readonly (readonly [string | null, string])[],
) {
  const served = await serve(html, { events: anchoredEvents(anchors) });
  await openPage(page, served.url);
  return served;
}

function threadUrl(url: string, name: string, fragment = ""): string {
  const parsed = new URL(url);
  parsed.searchParams.append("thread", name);
  parsed.hash = fragment ? `#${fragment}` : "";
  return parsed.href;
}

async function commentIds(served: ServedPage): Promise<string[]> {
  return (await served.readEvents())
    .filter((e) => e.kind === "comment")
    .map((e) => String(e["id"]));
}

const linkedThread = (page: Page, name: string) =>
  page.locator(
    `:is(.lf-page-thread:not([data-lf-kind], .lf-fp-view *), .lf-fp-view)[data-lf-thread="${name}"]`,
  );

async function serveReplyThread(serve: ServeFixture) {
  const served = await serve(LONG_PAGE);
  const root = appendComment(served, "Where does this end?");
  const reply = appendAgentReply(served, root, "At the last paragraph.").id;
  return { served, root, reply };
}

async function footOf(locator: Locator): Promise<number> {
  const box = (await locator.boundingBox())!;
  return box.y + box.height;
}

async function wordsBehindThePanel(page: Page, serve: ServeFixture) {
  const ctx = filler(40);
  const words =
    "The passage to review runs on for several lines of the column. ".repeat(5);
  await openAnchored(
    page,
    serve,
    leafPage(
      "Behind the panel",
      `<h1>Behind the panel</h1>${ctx}<p id="passage">${words}</p>${ctx}`,
    ),
    [["passage", words.trim()]],
  );
  await resized(page, 1440, 900);
  const passage = page.locator("#passage");
  const panel = page.locator(".lf-floating-panel .lf-fp-card");
  const panelY = (await panel.boundingBox())!.y;
  await passage.evaluate((node, top) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const [line] = range.getClientRects();
    if (line) scrollBy({ top: line.bottom - top + 2, behavior: "instant" });
  }, panelY);
  await rendered(page);
  expect(await footOf(passage)).toBeGreaterThan(panelY);
  return { passage, panel };
}

function serveThreadPage(serve: ServeFixture, held = false): Promise<ServedPage> {
  const ctx = filler(40);
  return serve(
    leafPage(
      "Thread links",
      '<h1 id="start">Thread links</h1>' +
        '<a href="?thread=general1">Open the page discussion</a>' +
        '<input aria-label="Your notes">' +
        `${ctx}<p id="target">The distant passage.</p>` +
        `<a href="#start">Back to the heading</a>${ctx}` +
        (held ? HELD_WIDGET : ""),
    ),
    {
      events: [
        {
          kind: "comment",
          id: "anchor01",
          author: "user",
          revision: 1,
          anchor: { element: "target" },
          text: "About the distant passage.",
        },
        {
          kind: "comment",
          id: "general1",
          author: "user",
          revision: 1,
          text: "About the whole page.",
        },
      ],
    },
  );
}

for (const [reader, width, box] of [
  ["panel", 390, panelView("thread")],
  ["margin card", 1280, ".lf-margin-preview .lf-thread-transcript"],
] as const) {
  test(`a link to a message taller than its ${reader} opens it at its start`, async ({
    page,
    serve,
  }) => {
    const reply = (id: string, author: "agent" | "user", text: string) => ({
      kind: "reply" as const,
      id,
      parent: "asked001",
      author,
      revision: 1,
      text,
    });
    const served = await serve(
      leafPage(
        "Message links",
        '<h1>Message links</h1><p id="asked">What it is about.</p><a href="?thread=long0001">The long answer</a>',
      ),
      {
        events: [
          {
            kind: "comment",
            id: "asked001",
            author: "user",
            revision: 1,
            text: "Why?",
            anchor: { element: "asked" },
          },
          reply("long0001", "agent", "The long answer.\n\n".repeat(60)),
          reply("thanks01", "user", "Thank you."),
          reply("later001", "agent", "A later answer."),
        ],
      },
    );
    await resized(page, width, 844);
    await openPage(page, served.url);
    await page.getByRole("link", { name: "The long answer" }).click();
    const view = page.locator(box);
    const message = view.locator('.lf-msg[data-lf-message="long0001"]');
    await expect(message).toBeFocused();
    await scrollSettled(page, box);
    const from = async () => {
      const [shown, at] = await Promise.all([
        view.boundingBox(),
        message.boundingBox(),
      ]);
      expect(at!.height).toBeGreaterThan(shown!.height);
      return at!.y - shown!.y;
    };
    expect(await from()).toBeGreaterThanOrEqual(0);
    expect(await from()).toBeLessThan(40);

    // Gone to again from partway down it, the message leaves the user there.
    await view.evaluate((scroller) => scroller.scrollBy(0, 300));
    await scrollSettled(page, box);
    const reading = await from();
    expect(reading).toBeLessThan(-200);
    await page.evaluate(() => (location.hash = "#thread=long0001"));
    await rendered(page);
    await scrollSettled(page, box);
    expect(await from()).toBe(reading);
  });
}

for (const returnRoute of ["walk", "passage"] as const) {
  test(`a thread trip takes over an outgoing trip before its first frame (${returnRoute})`, async ({
    page,
    serve,
  }) => {
    const served = await openAnchored(page, serve, LONG_PAGE, [
      ["p3", "Paragraph 3."],
      ["p41", "Paragraph 41."],
    ]);
    const [nearby] = await commentIds(served);
    const card = page.locator(`.lf-margin-preview [data-lf-thread="${nearby}"]`);
    await page.keyboard.press("t");
    await expect(card).toBeFocused();
    await navigationThreads.call("returnBeforeLanding", page, returnRoute);
    await page.keyboard.press("t");
    await navigationThreads.waitFor("returnSubject", page, { polling: PROBE_POLL_MS });
    await expect(card).toBeFocused();
    await scrollSettled(page);
    const before = (await navigationThreads.call("returnSubject", page))!;
    const vh = page.viewportSize()!.height;
    expect(before.top).toBeGreaterThanOrEqual(0);
    expect(before.bottom).toBeGreaterThan(before.top);
    expect(before.bottom).toBeLessThanOrEqual(vh);
    const target = (await page.locator("#p3").boundingBox())!;
    expect(target.y).toBeGreaterThanOrEqual(0);
    expect(target.y + target.height).toBeLessThanOrEqual(vh);
    await expect(page.locator(".lf-margin-preview")).toBeInViewport();
  });
}

test("the thread panel and a page thread carry names", async ({ page, serve }) => {
  await openPage(page, (await serve(READING_REGIONS_PAGE)).url);
  await press(page, "g", "Shift+t");
  const region = page.getByRole("region", { name: "Leaf", exact: true });
  await expect(region.locator(panelView("threads"))).toBeFocused();
  await expect(region.locator(".lf-fp-title")).toHaveText("Threads");
  await press(page, "Escape", "/");
  await page.keyboard.type("Left start");
  await press(page, "Enter", "c");
  await page.keyboard.type("Is this landmark stable?");
  await page.keyboard.press("Enter");
  await expect(page.locator(".lf-page-thread")).toHaveAccessibleName(
    "Thread, Is this landmark stable?",
  );
});

test("Tab as a thread moves in keeps the focused button in view", async ({
  page,
  serve,
}) => {
  await openAnchored(page, serve, LONG_PAGE, [["p41", "Paragraph 41."]]);
  await page.keyboard.press("t");
  await page.waitForFunction(
    () => document.querySelector("#p7")!.getBoundingClientRect().top < 0,
  );
  await page.keyboard.press("Tab");
  const button = page.getByRole("button", { name: "Open in panel" });
  await expect(button).toBeFocused();
  await scrollSettled(page);
  await expect(button).toBeInViewport();
});

for (const [label, fromBelow] of [
  ["down", false],
  ["up", true],
] as const) {
  test(`an offscreen thread card arrives with its anchor (${label})`, async ({
    page,
    serve,
  }) => {
    const ctx = filler(40);
    await openAnchored(
      page,
      serve,
      leafPage(
        "Thread arrival",
        `<h1>Thread arrival</h1>${ctx}<p id="destination">The distant passage to review.</p>${ctx}`,
      ),
      [["destination", "The distant passage"]],
    );
    await resized(page, 1440, 900);
    await page.evaluate(
      (below) =>
        scrollTo({
          top: below ? document.scrollingElement!.scrollHeight : 0,
          behavior: "instant",
        }),
      fromBelow,
    );
    await rendered(page);
    await page.keyboard.press("t");
    await expect(page.locator(MARGIN_THREAD)).toBeFocused();
    await scrollSettled(page);
    await expect(page.locator("#destination")).toBeInViewport();
    await expect(page.locator(".lf-margin-preview")).toBeInViewport();

    const targetTop = await page
      .locator("#destination")
      .evaluate((node) => node.getBoundingClientRect().top + scrollY);
    const positions = [-300, 100, 450, 800, 1200].map((top) => targetTop - top);
    const outward: {
      box: readonly [number, number, number, number];
      plane: string | undefined;
      scroll: number;
    }[] = [];
    for (const [returning, stops] of [
      [false, positions],
      [true, [...positions].reverse()],
    ] as const) {
      for (const position of stops) {
        await page.evaluate((top) => scrollTo({ top, behavior: "instant" }), position);
        await rendered(page);
        const reading = await page.locator(".lf-margin-preview").evaluate((node) => {
          const box = node.getBoundingClientRect();
          return {
            box: [box.x, box.y, box.width, box.height] as const,
            plane: (node as HTMLElement).dataset["lfPlane"],
            scroll: scrollY,
          };
        });
        if (returning) {
          const prev = outward.pop()!;
          expect(reading.scroll).toBe(prev.scroll);
          for (let i = 0; i < 4; i += 1)
            expectClose(reading.box[i]!, prev.box[i]!, 0.5);
          expect(reading.plane).toBe(prev.plane);
        } else {
          outward.push(reading);
        }
      }
      if (!returning) {
        expect(new Set(outward.map((r) => r.plane))).toEqual(
          new Set(["page", "window"]),
        );
      }
    }
    await expect(page.locator(MARGIN_THREAD)).toBeFocused();
  });
}

test("t brings words running behind the panel clear of it", async ({ page, serve }) => {
  const { passage, panel } = await wordsBehindThePanel(page, serve);
  await page.keyboard.press("t");
  await expect(page.locator(MARGIN_THREAD)).toBeFocused();
  await scrollSettled(page);
  expect(await footOf(passage)).toBeLessThanOrEqual((await panel.boundingBox())!.y);
});

test("a press on words running behind the panel leaves the page still", async ({
  page,
  serve,
}) => {
  const { passage } = await wordsBehindThePanel(page, serve);
  const card = page.locator(MARGIN_THREAD);
  const stood = await scrollYOf(page);
  const point = await wordPoint(passage, "passage");
  await page.mouse.click(point.x, point.y);
  await expect(card).toBeVisible();
  await scrollSettled(page);
  expect(await scrollYOf(page)).toBe(stood);
  await page.locator(".lf-margin-preview-close").click();
  await expect(card).toBeHidden();
  await markerFor(page, "passage").click();
  await expect(card).toBeVisible();
  await scrollSettled(page);
  expect(await scrollYOf(page)).toBe(stood);
});

for (const [activation, surface] of [
  ["click", "margin"],
  ["Enter", "panel"],
] as const) {
  test(`a reply link moves the thread walk to its destination (${activation}, ${surface})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "a reply reference",
        `<h1>Reference navigation</h1>
<p id="source">The original passage has a discussion.</p>
<p id="source-next">The next discussion before following the reference.</p>
<div style="height: 1600px"></div>
<h2 id="arrival">The linked conclusion</h2>
<p id="destination-next">The next discussion after the conclusion.</p>
<div style="height: 900px"></div>`,
      ),
      {
        events: anchoredEvents([
          ["source", "original passage"],
          ["source-next", "next discussion before"],
          ["destination-next", "next discussion after"],
        ]),
      },
    );
    const roots = await commentIds(served);
    appendAgentReply(
      served,
      roots[0]!,
      "Consider this reference.\n\n[Read the conclusion](#arrival).",
    );
    await openPage(page, served.url);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await resized(page, 1600, 900);
    let source: Locator;
    if (surface === "panel") {
      source = await openPanelThread(page, roots[0]!);
    } else {
      await page.keyboard.press("t");
      source = marginCard(page, roots[0]!);
      await expect(source).toBeFocused();
    }

    const message = source.locator(".lf-msg[data-lf-author=agent]");
    await message.getByText("Consider this reference.", { exact: true }).click();
    expect(
      await message.evaluate((el) => el.contains(getSelection()?.focusNode ?? null)),
    ).toBe(true);
    const link = message.getByRole("link", { name: "Read the conclusion" });
    if (activation === "click") {
      await link.click();
    } else {
      for (let i = 0; i < 20; i += 1) {
        await page.keyboard.press("Tab");
        await rendered(page);
        if (await link.evaluate((el) => el.matches(":focus"))) break;
      }
      await expect(link).toBeFocused();
      expect(await link.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
      await page.keyboard.press("Enter");
    }
    await page.waitForURL(/#arrival$/);
    await expect(page.locator("#arrival")).toBeFocused();
    await expect(page.locator("#arrival")).toBeInViewport();
    await page.goBack();
    if (surface === "margin") {
      await navigationThreads.waitFor("walkGoesOnFrom", page, ["source"], {
        polling: PROBE_POLL_MS,
      });
    } else {
      await expect(link).toBeFocused();
    }
    await page.goForward();
    await expect(page.locator("#arrival")).toBeFocused();
    await page.keyboard.press("t");
    await expect(
      surface === "panel" ? panelThread(page, roots[2]!) : marginCard(page, roots[2]!),
    ).toBeFocused();
  });
}

for (const surface of ["panel", "margin"] as const) {
  test(`a tap on a reply link to a missing section says why (${surface})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = appendComment(served, "Where did it go?", {
      anchor: { element: "how-cap" },
    });
    appendAgentReply(
      served,
      root,
      "It moved; [see the old section](#removed-section).",
    );
    const page = await openPage(
      await browser.newPage(
        surface === "panel"
          ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
          : { viewport: { width: 1440, height: 900 }, hasTouch: true },
      ),
      served.url,
    );
    let view: Locator;
    if (surface === "panel") {
      view = await openPanelThread(page, root);
    } else {
      await page.keyboard.press("t");
      view = marginCard(page, root);
      await expect(view).toBeFocused();
    }
    const link = view.getByRole("link", { name: "see the old section" });
    await expect(link).toHaveAttribute("aria-disabled", "true");
    await expect(link).toHaveCSS("text-decoration-style", "dashed");
    await link.tap({ force: true });
    await expect(panelField(page)).toHaveAttribute("data-lf-says", "error");
    await expect(panelField(page)).toHaveAttribute(
      "placeholder",
      "§ removed-section isn't in the version shown",
    );
    expect(page.url().endsWith("#removed-section")).toBe(false);
  });
}

for (const [label, shadow] of [
  ["light", false],
  ["shadow", true],
] as const) {
  test(`the thread walk starts at a fresh fragment reading (${label})`, async ({
    page,
    serve,
  }) => {
    const destination = shadow
      ? '<lf-shadow-reading id="destination">The linked destination begins here.</lf-shadow-reading>'
      : '<h2 id="destination">The linked destination begins here.</h2>';
    const files = shadow
      ? widgetFiles(
          "lf-shadow-reading",
          {
            description: "A dedicated block for shadow reading content.",
            attributes: {
              type: "object",
              properties: {},
              required: ["id"],
              additionalProperties: false,
            },
            verbatim: true,
            shadow: true,
            example:
              '<lf-shadow-reading id="shadow-reading"><p>Sample.</p></lf-shadow-reading>',
            content: "markup",
          },
          "shadow-reading.js",
        )
      : undefined;
    const served = await serve(
      leafPage(
        "a fresh fragment reading",
        `<h1>Reference navigation</h1>
<p id="source">The source discussion is before the destination.</p>
<div style="height: 1600px"></div>
${destination}
<p id="later">The next discussion is after the destination.</p>
<div style="height: 900px"></div>`,
        { head: "<style>lf-shadow-reading {display: block}</style>" },
      ),
      {
        events: anchoredEvents([
          ["source", "source discussion"],
          ["later", "next discussion"],
        ]),
        ...(files ? { files } : {}),
      },
    );
    const roots = await commentIds(served);
    await openPage(page, `${served.url}#destination`);
    await expect(page.locator("#destination")).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.activeElement === document.body && getSelection()!.isCollapsed,
      ),
    ).toBe(true);
    expect(await navigationThreads.call("readingInShadow", page)).toBe(shadow);
    await page.keyboard.press("t");
    await expect(marginCard(page, roots[1]!)).toBeFocused();
  });
}

test("the thread walk opens the thread on the passage the caret is in", async ({
  page,
  serve,
}) => {
  const served = await openAnchored(
    page,
    serve,
    leafPage(
      "a caret on a thread",
      `<h1>Caret walk</h1>
<p id="before">The earlier discussion comes first.</p>
<p id="here">The caret stands in this discussion.</p>
<p id="after">The later discussion comes last.</p>`,
    ),
    [
      ["before", "earlier discussion"],
      ["here", "caret stands"],
      ["after", "later discussion"],
    ],
  );
  const roots = await commentIds(served);
  for (const [key, passage, root] of [
    ["t", "#here", roots[1]!],
    ["Shift+t", "#after", roots[2]!],
  ] as const) {
    await test.step(`key=${key}`, async () => {
      await page.evaluate(
        (sel) => getSelection()!.collapse(document.querySelector(sel)!.firstChild!, 30),
        passage,
      );
      await page.keyboard.press(key);
      await expect(marginCard(page, root)).toBeFocused();
    });
    await page.keyboard.press("Escape");
  }
});

test(
  "a caret in an age is where the thread walk starts",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await openAnchored(
      page,
      serve,
      leafPage(
        "a caret in an age",
        `<h1>Caret walk</h1>
<p id="before">The earlier discussion comes first.</p>
<p id="here">The import ran <lf-age datetime="2026-11-20T02:10:00Z">20 Nov</lf-age>,
which this discussion is about.</p>
<p id="after">The later discussion comes last.</p>`,
      ),
      [
        ["before", "earlier discussion"],
        ["here", "this discussion"],
        ["after", "later discussion"],
      ],
    );
    const roots = await commentIds(served);
    expect(
      await page.evaluate(() => {
        const age = document.querySelector("#here lf-age")!;
        const words = age.previousSibling as Text;
        const sel = getSelection()! as Selection & {
          getComposedRanges(opts: { shadowRoots: ShadowRoot[] }): StaticRange[];
        };
        sel.collapse(words, words.length);
        sel.modify("move", "forward", "character");
        sel.modify("move", "forward", "character");
        const [caret] = sel.getComposedRanges({ shadowRoots: [age.shadowRoot!] });
        return caret?.startContainer.getRootNode() === age.shadowRoot;
      }),
    ).toBe(true);
    await page.keyboard.press("t");
    await expect(marginCard(page, roots[1]!)).toBeFocused();
  },
);

test("a walk to an inline draft shows the same subject with reduced motion", async ({
  page,
  serve,
}) => {
  await openPage(
    page,
    (
      await serve(
        leafPage(
          "Draft",
          '<h1>Review</h1><div style="height:2500px"></div>' +
            '<lf-diff id="patch"><pre>diff --git a/app.py b/app.py\n' +
            "--- /dev/null\n+++ b/app.py\n@@ -0,0 +1 @@\n+print(True)\n" +
            '</pre></lf-diff><div style="height:2500px"></div>',
        ),
      )
    ).url,
  );
  await page.locator(".lf-diff-file-comment").click();
  const draft = page.locator("lf-diff .lf-anchored-comment-box");
  await writeField(draft.locator("leaf-text"), "About this file");
  await page.keyboard.press("Escape");

  const walk = async (preference: "no-preference" | "reduce") => {
    await page.emulateMedia({ reducedMotion: preference });
    await page.locator("h1").click();
    await scrollSettled(page);
    await page.keyboard.press("t");
    const box = draft.locator(".lf-compose-field");
    await expect(box).toBeFocused();
    await scrollSettled(page);
    await expect(box).toBeInViewport();
    return (await page.locator("#patch").boundingBox())!.y;
  };

  const top = await walk("no-preference");
  await page.keyboard.press("Escape");
  expectClose(await walk("reduce"), top, 2);
});

for (const enters of ["c", "Enter"] as const) {
  test(`the thread walk stops at each unsent comment (${enters})`, async ({
    page,
    serve,
  }) => {
    await openAnchored(
      page,
      serve,
      leafPage(
        "drafts in the walk",
        `<h1>Drafts in the walk</h1>
<p id="first">The first paragraph takes a comment on the whole of it.</p>
<p id="second">The second paragraph holds the open thread and a comment on a passage.</p>`,
      ),
      [["second", "open thread"]],
    );
    const field = page.locator(".lf-response-control");
    const box = page.locator("#lf-anchored-comment-box-draft .lf-compose-field");
    await page.locator("#first").click({ modifiers: ["Alt"] });
    await writeField(field, "About the first.");
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      const text = document.getElementById("second")!.firstChild as Text;
      const at = text.data.indexOf("a passage");
      getSelection()!.setBaseAndExtent(text, at, text, at + "a passage".length);
    });
    await page.keyboard.press("c");
    await writeField(field, "About the passage.");
    await page.keyboard.press("Escape");
    await page.locator("h1").click();

    await page.keyboard.press("t");
    await expect(box).toBeFocused();
    await expect(field).toHaveJSProperty("value", "About the first.");
    await expectWalkPosition(page, "1 of 3 threads and drafts");
    await page.keyboard.press("t");
    await expect(page.locator(MARGIN_THREAD)).toBeFocused();
    await expect(page.locator(".lf-anchored-comment-box-draft")).toHaveCount(0);
    await page.keyboard.press("t");
    await expect(box).toBeFocused();
    await expect(field).toHaveJSProperty("value", "About the passage.");
    await expectWalkPosition(page, "3 of 3 threads and drafts");
    const key = box.locator(":scope > .lf-compose-key");
    await expect(key).toHaveText("c");
    await expect(key).toBeVisible();
    expect(
      await box.evaluate((el) => [
        getComputedStyle(el).outlineStyle,
        getComputedStyle(el, "::after").outlineStyle,
      ]),
    ).toEqual(["none", "none"]);
    await page.keyboard.press(enters);
    await expect(key).toBeHidden();
    await expect(field).toBeFocused();
    expect(
      await box.evaluate((el) => getComputedStyle(el, "::after").outlineStyle),
    ).toBe("solid");
    await expect(field).toHaveJSProperty("value", "About the passage.");
    await expect(field).toHaveJSProperty("selectionStart", "About the passage.".length);
  });
}

test("a thread stop says c in a reply box holding words", async ({ page, serve }) => {
  await openAnchored(
    page,
    serve,
    leafPage(
      "a reply draft",
      '<h1>A reply draft</h1><p id="said">The thread on this paragraph waits.</p>',
    ),
    [["said", "thread on this paragraph"]],
  );
  const card = page.locator(MARGIN_THREAD);
  const reply = card.locator("leaf-text");
  const key = card.locator(".lf-compose-field > .lf-compose-key");
  await page.locator("h1").click();
  await page.keyboard.press("t");
  await expect(card).toBeFocused();
  await expect(key).toBeHidden();
  await page.keyboard.press("c");
  await writeField(reply, "Left unsent.");
  await page.keyboard.press("Escape");
  await page.locator("h1").click();

  await page.keyboard.press("t");
  await expect(card).toBeFocused();
  await expect(key).toHaveText("c");
  await expect(key).toBeVisible();
  const frame = (await card.locator(".lf-compose-field").boundingBox())!;
  const send = (await card.locator(".lf-compose-submit").boundingBox())!;
  const at = (await key.boundingBox())!;
  expect(frame.x).toBeLessThan(at.x);
  expect(at.x + at.width).toBeLessThanOrEqual(send.x + 0.5);
  expect(Math.abs(at.y + at.height / 2 - (send.y + send.height / 2))).toBeLessThan(1);
  await page.keyboard.press("c");
  await expect(reply).toBeFocused();
  await expect(reply).toHaveJSProperty("selectionStart", "Left unsent.".length);
  await expect(key).toBeHidden();
});

test("the thread walk reaches a resolved thread holding an unsent reply", async ({
  page,
  serve,
}) => {
  await openAnchored(
    page,
    serve,
    leafPage(
      "a resolved thread with a reply",
      '<h1>Resolved</h1><p id="said">The thread on this paragraph is resolved.</p>',
    ),
    [["said", "thread on this paragraph"]],
  );
  await markerFor(page, "said").click();
  await writeField(page.locator(`${MARGIN_THREAD} leaf-text`), "A reply left unsent.");
  await page.locator(".lf-margin-preview .lf-resolve").click();
  await page.locator("h1").click();

  await page.keyboard.press("t");
  await expect(page.locator(MARGIN_THREAD)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("leaf-text:focus")).toHaveJSProperty(
    "value",
    "A reply left unsent.",
  );
});

test("the thread walk reaches drafts without a page box", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "drafts without a box",
      '<h1>Drafts without a box</h1><p id="first">First paragraph on the page.</p>' +
        '<p id="second">Second paragraph on the page.</p>',
    ),
  );
  await openPage(page, served.url);
  await writeDraftElsewhere(page, "reply:gone-thread", "Orphaned reply words.");
  await heardDraft(page, "reply:gone-thread", "Orphaned reply words.");

  const orphanRow = page.locator('.lf-fp-draft[data-lf-draft="reply:gone-thread"]');
  const threadsView = page.locator(panelView("threads"));
  await page.keyboard.press("t");
  await expect(threadsView).toBeVisible();
  await expect(orphanRow).toBeFocused();
  await expect(orphanRow).toContainText("Orphaned reply words.");
  await expect(orphanRow).toContainText("Thread gone");
  await expectWalkPosition(page, "Draft 1 of 1");

  await page.keyboard.press("t");
  await expect(orphanRow).toBeFocused();
  expect(await storedDraftText(page, "reply:gone-thread")).toBe(
    "Orphaned reply words.",
  );

  await page.keyboard.press("Escape");
  await expect(threadsView).toBeHidden();
  expect(await storedDraftText(page, "reply:gone-thread")).toBe(
    "Orphaned reply words.",
  );

  await press(page, "t");
  await expect(orphanRow).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(threadsView).toBeHidden();
  await expect(panelField(page)).toBeFocused();
  await expect(panelField(page)).toHaveJSProperty("value", "Orphaned reply words.");

  await page.keyboard.press("ControlOrMeta+Shift+s");
  await expect(panelField(page)).toHaveJSProperty("value", "");
  const firstId = appendComment(served, "First discussion.", {
    anchor: { element: "first", quote: "First paragraph" },
  });
  const secondId = appendComment(served, "Second discussion.", {
    anchor: { element: "second", quote: "Second paragraph" },
  });
  await expect(await commentNote(page, "#second")).toBeVisible();

  const firstCard = marginCard(page, firstId);
  const secondCard = marginCard(page, secondId);
  const savedRow = page.locator('.lf-fp-draft[data-lf-draft^="page:"]');
  await page.keyboard.press("t");
  await expect(firstCard).toBeFocused();
  await page.keyboard.press("t");
  await expect(secondCard).toBeFocused();
  await page.keyboard.press("t");
  await expect(secondCard).toBeHidden();
  await expect(threadsView).toBeVisible();
  await expect(savedRow).toBeFocused();
  await expectWalkPosition(page, "3 of 3 threads and drafts");

  await page.goBack();
  await expect(secondCard).toBeFocused();
  await page.goForward();
  await expect(secondCard).toBeHidden();
  await expect(threadsView).toBeVisible();
  await expect(savedRow).toBeFocused();

  await writeDraftElsewhere(page, "reply:joined-later", "Joined while open.");
  await heardDraft(page, "reply:joined-later", "Joined while open.");
  await expect(page.locator(".lf-fp-joined")).toBeVisible();
  await expect(page.locator(".lf-fp-draft")).toHaveCount(1);

  await page.keyboard.press("t");
  await expect(threadsView).toBeVisible();
  await expect(
    page.locator('.lf-fp-draft[data-lf-draft="reply:joined-later"]'),
  ).toBeFocused();
  await expectWalkPosition(page, "4 of 4 threads and drafts");

  await page.keyboard.press("t");
  await expect(threadsView).toBeHidden();
  await expect(firstCard).toBeFocused();
  await expectWalkPosition(page, "1 of 4 threads and drafts");
});

test("a step off a draft that the user gives up closes nothing later", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("A step given up", '<h1>A step given up</h1><p id="first">First.</p>'),
  );
  const thread = appendComment(served, "About it.", { anchor: { element: "first" } });
  await openPage(page, served.url);
  await writeDraftElsewhere(page, "reply:gone-thread", "Orphaned reply words.");
  await heardDraft(page, "reply:gone-thread", "Orphaned reply words.");
  const threadsView = page.locator(panelView("threads"));
  await page.keyboard.press("Shift+t");
  await expect(page.locator(".lf-fp-draft")).toBeFocused();
  await revealing.call("holdRevealOf", page.locator("#first"));
  await page.keyboard.press("t");
  await revealing.waitFor("revealStarted", page);
  await page.keyboard.press("Escape");
  await expect(threadsView).toBeHidden();
  await revealing.call("releaseReveal", page);
  await revealing.waitFor("revealSettled", page);

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+t");
  await expect(threadsView).toBeVisible();
  await page.keyboard.press("t");
  await expect(marginCard(page, thread)).toBeFocused();
  await expect(threadsView).toBeVisible();
});

test("the thread walk reaches a page draft hidden by a folded panel", async ({
  page,
  serve,
}) => {
  await openPage(
    page,
    (
      await serve(
        leafPage(
          "folded page draft",
          '<h1>Folded draft</h1><p id="body">A paragraph on the page.</p>',
        ),
      )
    ).url,
  );
  const panel = page.locator(".lf-floating-panel");
  const field = panelField(page);
  const frame = panel.locator(".lf-fp-box .lf-compose-field");

  await page.keyboard.press("c");
  await writeField(field, "Hidden page note.");
  await press(page, "Escape", ".");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");

  await page.keyboard.press("t");
  await expect(panel).toHaveAttribute("data-lf-rest", "row");
  await expect(frame).toBeFocused();
  await expect(field).toHaveJSProperty("value", "Hidden page note.");
  await page.keyboard.press("t");
  await expect(frame).toBeFocused();
  await expect(field).toHaveJSProperty("value", "Hidden page note.");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");
  await page.keyboard.press("t");
  await expect(panel).toHaveAttribute("data-lf-rest", "row");
  await expect(frame).toBeFocused();
  await page.keyboard.press("c");
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("selectionStart", "Hidden page note.".length);

  await page.locator("#body").click({ modifiers: ["Alt"] });
  await writeField(page.locator(".lf-response-control"), "Open thread.");
  await sending(page, "the comment", () => page.keyboard.press("ControlOrMeta+Enter"));
  const card = page.locator(MARGIN_THREAD);
  await expect(card).toBeFocused();
  await press(page, "Escape");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");

  await page.keyboard.press("t");
  await expect(card).toBeFocused();
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");
  await page.keyboard.press("t");
  await expect(card).toBeHidden();
  await expect(panel).toHaveAttribute("data-lf-rest", "row");
  await expect(frame).toBeFocused();
  await page.keyboard.press("t");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");
  await expect(card).toBeFocused();

  await resized(page, 390, 844);
  await expect(page.locator(PANEL_THREAD)).toBeVisible();
  await page.keyboard.press("t");
  await expect(page.locator(PANEL_THREAD)).toBeHidden();
  await expect(frame).toBeFocused();
  await page.keyboard.press("t");
  await expect(page.locator(PANEL_THREAD)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAttribute("data-lf-rest", "mark");

  await resized(page, 1280, 800);
  await page.keyboard.press("t");
  await expect(card).toBeFocused();
  await page.keyboard.press("t");
  await expect(frame).toBeFocused();
  await page.keyboard.press("t");
  await expect(card).toBeFocused();
  await page.goBack();
  await expect(card).toBeHidden();
  await expect(panel).toHaveAttribute("data-lf-rest", "row");
  await expect(frame).toBeFocused();
  await page.goForward();
  await expect(card).toBeFocused();
});

test("the thread walk reaches a thread in view ahead of the first paragraph", async ({
  page,
  serve,
}) => {
  const served = await openAnchored(
    page,
    serve,
    leafPage(
      "a thread on options alone",
      `<lf-group id="ask" label="Which route?"><lf-options id="routes">
  <lf-option id="routes-left">Take the left route</lf-option>
  <lf-option id="routes-right">Take the right route</lf-option>
</lf-options></lf-group>
<p id="later">The later discussion follows the question.</p>`,
    ),
    [
      ["routes-left", "left route"],
      ["later", "later discussion"],
    ],
  );
  const [first] = await commentIds(served);
  await page.keyboard.press("t");
  await expect(marginCard(page, first!)).toBeFocused();
});

test("thread walks start at the selected tab's panel", async ({ page, serve }) => {
  const names = ["First", "Second", "Third"] as const;
  const served = await openAnchored(
    page,
    serve,
    leafPage(
      "Discussions in tabs",
      '<h1>Discussions</h1><section id="wrap"><p>Intro words</p>' +
        '<lf-tabs id="tabs" list="side">' +
        names
          .map(
            (n) =>
              `<lf-tab id="panel-${n.toLowerCase()}" label="${n}"><p id="${n}">${n} discussion</p></lf-tab>`,
          )
          .join("") +
        "</lf-tabs></section>",
    ),
    [["wrap", "Intro words"], ...names.map((n) => [n, `${n} discussion`] as const)],
  );
  const roots = await commentIds(served);
  for (const key of ["t", "Shift+t"] as const) {
    await test.step(`key=${key}`, async () => {
      await page.getByRole("tab", { name: "Second", exact: true }).click();
      await page.keyboard.press(key);
      await expect(marginCard(page, roots[2]!)).toBeFocused();
    });
    await page.keyboard.press("Escape");
  }
});

test("a thread walk starts one page trip and reveals its nested passage", async ({
  page,
  serve,
}) => {
  await openAnchored(
    page,
    serve,
    leafPage(
      "one thread navigation step",
      `<h1>One thread navigation step</h1>${filler(32, "Reading context before the passage, line")}
<div id="local">${filler(16, "Local context line")}
  <pre id="rail" style="white-space: pre"><code>${"prefix ".repeat(80)}Far-side passage to review.</code></pre>
</div>${filler(20, "Reading context after the passage, line")}`,
      {
        head: "<style>#local { max-height: 240px; overflow-y: auto; overflow-x: clip; }</style>",
      },
    ),
    [["local", "Far-side passage"]],
  );
  await page.evaluate(() => {
    const win = window as TripWindow;
    document.scrollingElement!.scrollTo({ top: 0, behavior: "instant" });
    document.querySelector("#rail")!.scrollLeft = 0;
    win.lfAfterPress = null;
    win.lfPageTrip = [];
    document.addEventListener("scroll", () => win.lfPageTrip!.push(scrollY));
    window.addEventListener(
      "keydown",
      () =>
        requestAnimationFrame(() => {
          const local = document.querySelector("#local")!;
          win.lfAfterPress = {
            page: document.scrollingElement!.scrollTop,
            rail: document.querySelector("#rail")!.scrollLeft,
            local: local.scrollTop,
            localXFits: local.scrollWidth <= local.clientWidth,
          };
        }),
      { capture: true, once: true },
    );
  });

  await page.keyboard.press("t");
  await page.waitForFunction(() => (window as TripWindow).lfAfterPress !== null);
  const immediate = (await page.evaluate(() => (window as TripWindow).lfAfterPress))!;
  expect(immediate.rail).toBeGreaterThan(0);
  expect(immediate.local).toBeGreaterThan(0);
  expect(immediate.localXFits).toBe(true);
  const band = await landing.call("band", page);
  await page.waitForFunction(({ top, bottom }) => {
    const [range] = [...(CSS.highlights.get("lf-mark-lit") ?? [])];
    if (!range) return false;
    const rect = (range as Range).getBoundingClientRect();
    return Math.abs((rect.top + rect.bottom) / 2 - (top + bottom) / 2) < 2;
  }, band);
  await scrollSettled(page);
  const trip = (await page.evaluate(() => (window as TripWindow).lfPageTrip))!;
  expect(trip.length).toBeGreaterThan(0);
  expect(trip.at(-1)!).toBeGreaterThan(immediate.page);
  expect(trip).toEqual([...trip].sort((a, b) => a - b));
  await expect(page.locator(MARGIN_THREAD)).toBeFocused();
});

const CARD_ROUTES: Readonly<Record<string, readonly [readonly string[], boolean]>> = {
  walk: [["t"], true],
  "walk, close the card": [["t", "Escape"], false],
  "walk on, close the card": [["t", "t", "Escape"], false],
  "walk, Tab within the card": [["t", "Tab"], true],
  "walk, go to the page": [["t", "g", "p"], true],
  "reply, back to the thread": [["t", "c", "Escape"], true],
  "arrive at the mark": [["@mark"], true],
  "arrive at the mark, step back": [["@mark", "Escape"], true],
  "press the marker, back to the thread": [["@marker", "Escape"], true],
};

test("c lands where its badge is and in the card on screen", async ({
  page,
  serve,
}) => {
  await openAnchored(page, serve, INLINE_PAGE, TWO_THREADS);
  await page.setViewportSize({ width: 1600, height: 900 });
  const badged = page.locator("leaf-text[placeholder$=' c']");
  const card = page.locator(".lf-margin-preview");

  for (const [name, [route, cardOpen]] of Object.entries(CARD_ROUTES)) {
    await test.step(name, async () => {
      for (const step of route) {
        if (step === "@mark") {
          await page.keyboard.press("Tab");
          await (await commentNote(page, "#p")).focus();
        } else if (step === "@marker") {
          await page
            .locator('.lf-margin-marker[data-lf-kinds="comment"]')
            .first()
            .click();
          await page.mouse.move(0, 0);
        } else {
          await page.keyboard.press(step);
        }
        await rendered(page);
      }

      if (cardOpen) {
        await expect(card).toBeVisible();
        await expect(badged).toHaveCount(1);
        const box = (await badged.elementHandle())!;
        expect(
          await box.evaluate((el) => Boolean(el.closest(".lf-margin-preview"))),
        ).toBe(true);
        await expect(
          badged.locator(".lf-compose-placeholder > .lf-key-badge"),
        ).toBeVisible();
        await page.keyboard.press("c");
        await rendered(page);
        expect(await box.evaluate((el) => el === document.activeElement)).toBe(true);
      } else {
        await expect(card).toBeHidden();
        await expect(badged).toHaveCount(0);
        await page.keyboard.press("c");
        await rendered(page);
        await expect(
          page.locator('.lf-fp-field leaf-text[name="comment"]'),
        ).toBeFocused();
      }
    });
    await press(page, "Escape", "Escape");
    await expect(card).toBeHidden();
  }
});

for (const width of [1200, 600] as const) {
  test(`g T lands on Threads from a page thread (width=${width})`, async ({
    page,
    serve,
  }) => {
    await openAnchored(page, serve, INLINE_PAGE, TWO_THREADS);
    await resized(page, width, 844);
    const threads = page.locator(panelView("threads"));
    for (const fromThread of [false, true]) {
      let stoodIn: string | null = null;
      if (fromThread) {
        await press(page, "t", "t");
        const loc = page.locator(`${PANEL_THREAD}, ${MARGIN_THREAD}`);
        await expect(loc).toBeFocused();
        stoodIn = await loc.getAttribute("data-lf-thread");
      }
      await press(page, "g", "Shift+t");
      await expect(
        fromThread
          ? threads.locator(`.lf-fp-thread[data-lf-key="${stoodIn}"]`)
          : threads.locator(".lf-fp-thread").first(),
      ).toBeFocused();
      await page.keyboard.press("Escape");
      await panelSettled(page, false);
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(
        true,
      );
    }

    await press(page, "g", "Shift+t");
    await expect(threads).toBeVisible();
    await press(page, "g", "Shift+t");
    await panelSettled(page, false);
  });
}

test("a thread walk shows one thread at a time", async ({ page, serve }) => {
  const served = await serve(INLINE_PAGE);
  const first = appendComment(served, "About the bold text.", {
    anchor: { element: "p", quote: "bold text" },
  });
  const second = appendComment(served, "About the neighbour.", {
    anchor: { element: "p2", quote: "neighbouring block" },
  });
  const general = appendComment(served, "About the whole page.");
  await openPage(page, served.url);
  const view = await openPanelThread(page, general);
  await page.keyboard.press("Escape");
  await expect(view).toBeFocused();

  await page.keyboard.press("t");
  await expect(marginCard(page, first)).toBeFocused();
  await expect(page.locator(PANEL_THREAD)).toHaveCount(0);

  await page.keyboard.press("t");
  await expect(marginCard(page, second)).toBeFocused();
  await page.keyboard.press("t");
  await expect(panelThread(page, general)).toBeFocused();
  await expect(page.locator(".lf-margin-preview")).toBeHidden();
});

test("Next thread stands during a multi-stop walk and clears while typing", async ({
  page,
  serve,
}) => {
  await openAnchored(page, serve, LONG_PAGE, [
    ["p1", "Paragraph 1."],
    ["p3", "Paragraph 3."],
  ]);
  const pressRow = fieldPress(page);
  await expect(pressRow).toHaveCount(0);

  await page.keyboard.press("t");
  const thread = page.locator(MARGIN_THREAD);
  await expect(thread).toBeFocused();
  await expect(pressRow.locator(".lf-compose-press-word")).toHaveText("Next thread");
  await expect(pressRow.locator("kbd")).toHaveText("t");

  await page.keyboard.press("c");
  const box = thread.locator("leaf-text");
  await expect(box).toBeFocused();
  await expect(pressRow).toHaveCount(0);

  await writeField(box, "Noted.");
  await sending(page, "the reply", () => page.keyboard.press("ControlOrMeta+Enter"));
  await expect(thread).toBeFocused();
  await expect(pressRow.locator(".lf-compose-press-word")).toHaveText("Next thread");
  await expect(pressRow.locator("kbd")).toHaveText("t");

  await page.keyboard.press("c");
  await expect(box).toBeFocused();
  await expect(pressRow).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(thread).toBeFocused();
  await expect(pressRow.locator(".lf-compose-press-word")).toHaveText("Next thread");
  await expect(pressRow.locator("kbd")).toHaveText("t");

  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-margin-preview")).toBeHidden();
  await page.locator("h1").click();
  await expect(pressRow).toHaveCount(0);
});

test("an inline thread rings its card for keyboard focus", async ({ page, serve }) => {
  await openAnchored(page, serve, INLINE_PAGE, [["p", "bold text"]]);
  const thread = page.locator(MARGIN_THREAD);
  const preview = page.locator(".lf-margin-preview");
  const face = preview.locator(".lf-margin-preview-card");
  const readPaint = () =>
    face.evaluate((el) => {
      const s = getComputedStyle(el);
      const ring = getComputedStyle(el, "::after");
      return {
        outline: ring.outlineStyle,
        offset: ring.outlineOffset,
        background: s.backgroundColor,
        shadow: s.boxShadow,
      };
    });

  await page.locator('.lf-margin-marker[data-lf-kinds="comment"]').first().click();
  await expect(preview.locator("leaf-text")).toBeFocused();
  await page.mouse.move(0, 0);
  const pointer = await readPaint();
  expect(pointer.outline).toBe("none");
  let drawn = await ringsDrawn(page);
  expect(drawn.map((ring) => ring.who.includes("lf-compose-field"))).toEqual([true]);
  expect(ringFaults(drawn, "the thread opened by pointer")).toEqual([]);

  await page.keyboard.press("Escape");
  await expect(thread).toBeFocused();
  await press(page, "Escape", "t");
  await expect(thread).toBeFocused();
  const current = await readPaint();
  expect(current.outline).toBe("solid");
  expect(current.offset).toBe("-2px");
  expect(current.background).toBe(pointer.background);
  drawn = await ringsDrawn(page);
  expect(drawn.some((ring) => ring.sample)).toBe(true);
  expect(ringFaults(drawn, "the thread reached by keyboard")).toEqual([]);

  await page.keyboard.press("Enter");
  const reply = thread.locator("leaf-text");
  await expect(reply).toBeFocused();
  const writing = await readPaint();
  expect(writing.outline).toBe("none");
  expect(writing.background).toBe(pointer.background);
  drawn = await ringsDrawn(page);
  expect(drawn).toHaveLength(1);
  expect(drawn[0]!.who).toContain("lf-compose-field");
  expect(drawn[0]!.sample).toBe(true);
  expect(ringFaults(drawn, "the focused reply box")).toEqual([]);

  await thread.click({ position: { x: 3, y: 3 } });
  await expect(thread).toBeFocused();
  expect((await readPaint()).outline).toBe("none");
  expect((await ringsDrawn(page)).some((ring) => ring.sample)).toBe(false);
  await reply.click();
  await expect(reply).toBeFocused();
  const pointerReply = await ringsDrawn(page);
  expect(pointerReply).toHaveLength(1);
  expect([
    pointerReply[0]!.who,
    pointerReply[0]!.pseudo,
    pointerReply[0]!.carrier,
    pointerReply[0]!.sample,
  ]).toEqual([drawn[0]!.who, drawn[0]!.pseudo, drawn[0]!.carrier, true]);
  expect(ringFaults(pointerReply, "the reply box focused by pointer")).toEqual([]);
});

test("a walk lands on a thread in its seat in view", async ({ page, serve }) => {
  const fillers = Array.from(
    { length: 8 },
    (_, i) => `<p id="f${i}">${"Words. ".repeat(120)}</p>`,
  ).join("");
  const served = await serve(
    SEATED_QUESTION_PAGE.replace("</main>", `${fillers}</main>`),
  );
  const roots = Array.from({ length: 6 }, (_, n) =>
    appendComment(
      served,
      `Thread ${n}. ${"These jobs can share one visit. ".repeat(4)}`,
      { anchor: { element: "jobs" } },
    ),
  );
  await openPage(page, served.url);
  await resized(page, 1280, 600);
  await page.locator("#f6").click();
  await page.keyboard.press("End");
  await page.waitForFunction(() => scrollY > 1500);
  await scrollSettled(page);
  await page.keyboard.press("Shift+t");
  const last = page.locator(`#jobs .lf-page-thread[data-lf-thread="${roots.at(-1)}"]`);
  await expect(last).toBeFocused();
  await scrollSettled(page);
  await expect(last).toBeInViewport();
  await expect(page.locator(".lf-margin-preview")).toBeHidden();
});

test("forced colors keep inline thread focus visible", async ({ browser, serve }) => {
  const served = await serve(SEATED_QUESTION_PAGE);
  const root = appendComment(served, "Which job should come first?", {
    anchor: { element: "jobs" },
  });
  const page = await openPage(
    await browser.newPage({ forcedColors: "active" }),
    served.url,
  );
  const thread = page.locator(`#jobs .lf-page-thread[data-lf-thread="${root}"]`);

  const reply = thread.locator("leaf-text");
  await reply.click();
  await expect(reply).toBeFocused();
  expect(await thread.evaluate((el) => el.matches(":focus-within"))).toBe(true);
  expect(
    await thread.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        style: s.outlineStyle,
        width: s.outlineWidth,
        offset: s.outlineOffset,
        shadow: s.boxShadow,
      };
    }),
  ).toEqual({ style: "solid", width: "1px", offset: "0px", shadow: "none" });
  expect(
    await thread.locator(".lf-compose-field").evaluate((el) => {
      const s = getComputedStyle(el, "::after");
      return [s.outlineStyle, s.outlineWidth];
    }),
  ).toEqual(["solid", "2px"]);
});

test("inline thread surface has room without focus reflow", async ({ page, serve }) => {
  const served = await serve(SEATED_QUESTION_PAGE);
  appendComment(served, "First job note", { anchor: { element: "jobs" } });
  const root = appendComment(served, "Which job should come first?", {
    anchor: { element: "jobs" },
  });
  await openPage(page, served.url);
  const thread = page.locator(`#jobs .lf-page-thread[data-lf-thread="${root}"]`);
  await expect(page.locator("#jobs .lf-page-thread")).toHaveCount(2);

  const sizeOf = () =>
    thread.evaluate((el) => {
      const { width, height } = el.getBoundingClientRect();
      return { width, height };
    });
  const resting = await sizeOf();
  await thread.locator("leaf-text").click();
  await expect(thread.locator("leaf-text")).toBeFocused();
  expect(await sizeOf()).toEqual(resting);

  const frame = await thread.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      padding: [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft],
      borderTop: s.borderTopWidth,
    };
  });
  expect(new Set(frame.padding).size).toBe(1);
  expect(frame.borderTop).toBe("0px");

  const apart = await thread.evaluate((el) => {
    const before = getComputedStyle(el, "::before");
    const after = getComputedStyle(el, "::after");
    return {
      gap:
        el.getBoundingClientRect().top -
        el.previousElementSibling!.getBoundingClientRect().bottom,
      frame: after.content !== "none" && after.boxShadow !== "none",
      rule: before.content,
    };
  });
  expect(apart.gap).toBeGreaterThan(0);
  expect(apart.frame).toBe(true);
  expect(apart.rule).toBe("none");

  await expect(
    thread.locator(":scope .lf-thread-meta-actions > .lf-resolve"),
  ).toHaveCSS("position", "relative");
  const p = await thread.evaluate((el) => {
    const rect = (sel: string) => el.querySelector(sel)!.getBoundingClientRect();
    const actions = rect(":scope .lf-thread-meta-actions");
    const control = rect(":scope .lf-thread-meta-actions > .lf-resolve");
    const controls = rect(
      ":scope > .lf-thread-view > .lf-thread-content > .lf-thread-controls",
    );
    const head = rect(":scope .lf-msg > .lf-msg-head");
    const bodyNode = el.querySelector(":scope .lf-msg > .lf-msg-body")!;
    return {
      actionsTop: actions.top,
      actionsBottom: actions.bottom,
      controlTop: control.top,
      controlBottom: control.bottom,
      controlsTop: controls.top,
      controlsBottom: controls.bottom,
      headTop: head.top,
      headBottom: head.bottom,
      headRight: head.right,
      controlLeft: control.left,
      controlsLeft: controls.left,
      bodyTop: bodyNode.getBoundingClientRect().top,
      bodyMargin: parseFloat(getComputedStyle(bodyNode).marginTop),
    };
  });
  expectClose(p.controlTop, p.controlsTop, 1);
  expectClose(p.actionsTop, p.controlTop, 1);
  expectClose(p.actionsBottom, p.controlBottom, 1);
  expect(p.controlBottom).toBeLessThanOrEqual(p.controlsBottom);
  expectClose(p.headTop, p.controlsTop, 1);
  expect(p.headRight).toBeLessThanOrEqual(p.controlLeft);
  expect(p.headRight).toBeLessThanOrEqual(p.controlsLeft);
  expect(await overlappedWords(page)).toEqual([]);
  expectClose(p.bodyTop - p.headBottom, p.bodyMargin, 1);

  expect(
    await thread
      .locator(":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply")
      .evaluate((row) => {
        const b = row.getBoundingClientRect();
        const c = row.closest(".lf-page-thread")!.getBoundingClientRect();
        return [b.left - c.left, c.right - b.right, c.bottom - b.bottom];
      }),
  ).toEqual([1, 1, 1]);
  const clearances = await thread.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [...el.querySelector(":scope > .lf-thread-view")!.children]
      .filter(
        (c) =>
          c.getClientRects().length > 0 &&
          getComputedStyle(c).display !== "none" &&
          !c.matches(".lf-thread-reply-box"),
      )
      .flatMap((c) => {
        const b = c.getBoundingClientRect();
        return [b.left - r.left, r.right - b.right, b.top - r.top, r.bottom - b.bottom];
      });
  });
  expect(clearances.length).toBeGreaterThan(0);
  expect(Math.min(...clearances)).toBeGreaterThanOrEqual(3);
});

test("submitting a reply reveals its new message", async ({ page, serve }) => {
  const served = await serve(PANEL_PAGE);
  const root = appendComment(served, "Where should this explanation go?");
  await openPage(page, served.url);
  await resized(page, 800, 520);
  const view = await openPanelThread(page, root);
  const box = panelField(page);

  await writeField(
    box,
    `${"First point. ".repeat(5)}\n\n${"Second point. ".repeat(4)}`,
  );
  await box.press("Enter");
  await roundTrip(page);
  const message = view.locator(".lf-msg[data-lf-author=user]").last();
  await expect(message).toContainText("Second point.");
  await expect
    .poll(async () => {
      const [band, b] = [await view.boundingBox(), await message.boundingBox()];
      return Boolean(
        band && b && b.y >= band.y - 1 && b.y + b.height <= band.y + band.height + 1,
      );
    })
    .toBe(true);
  await expect(view).toBeFocused();

  await writeField(box, "Long reply. ".repeat(200));
  await box.press("Enter");
  await roundTrip(page);
  const longMessage = view.locator(".lf-msg[data-lf-author=user]").last();
  await expect(longMessage).toContainText("Long reply.");
  await expect
    .poll(async () => {
      const [band, b] = [await view.boundingBox(), await longMessage.boundingBox()];
      return Boolean(
        band &&
        b &&
        b.height > band.height &&
        b.y + b.height <= band.y + band.height + 1 &&
        b.y + b.height > band.y,
      );
    })
    .toBe(true);
  await expect(view).toBeFocused();
});

test("r resolves the focused thread while x is unbound", async ({ page, serve }) => {
  const served = await serve(NOTED_PAGE);
  const c1 = appendComment(served, "First thought.");
  appendComment(served, "Second thought.");
  await openPage(page, served.url);

  await page.keyboard.press("?");
  await expect(page.locator(".lf-command-reference")).not.toContainText("In a thread");
  await press(page, "Escape", "t");
  const first = panelThread(page, c1);
  await expect(first).toBeFocused();
  await page.keyboard.press("?");
  await expect(
    page
      .getByRole("group", { name: "In a thread", exact: true })
      .getByText("Resolve", { exact: true }),
  ).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(first).toBeFocused();
  await page.keyboard.press("x");
  await rendered(page);
  await expect(first).toBeVisible();
  expect((await served.readEvents()).some((e) => e.kind === "resolve")).toBe(false);
  await sending(page, "the resolve", () => page.keyboard.press("r"));
  expect((await served.readEvents()).at(-1)?.kind).toBe("resolve");

  await (await openPanelThread(page, c1)).focus();
  const reopen = page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)");
  await expect(reopen).toHaveAccessibleName("Reopen");
  await expect(reopen).toHaveAttribute("aria-keyshortcuts", "Enter Space Shift+r");
  await page.keyboard.press("r");
  await rendered(page);
  expect((await served.readEvents()).at(-1)?.kind).toBe("resolve");
  await expect(reopen).toHaveAccessibleName("Reopen");
  await expect(page.locator(".lf-fp-field")).toContainText("Already resolved");
  await expect(page.locator(".lf-fp-field .lf-compose-press")).toContainText("Reopen");
  await expect(page.locator(".lf-fp-field .lf-compose-press kbd")).toHaveText("R");
  await sending(page, "the reopen", () => page.keyboard.press("Shift+r"));
  expect((await served.readEvents()).at(-1)?.kind).toBe("reopen");
  await expect(reopen).toHaveAccessibleName("Resolve thread");
  await expect(reopen).toHaveAttribute("aria-keyshortcuts", "Enter Space r");
});

test("r resolves a thread from wherever the user stands in it", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE);
  const threads = Array.from({ length: 4 }, (_, i) => {
    const root = appendComment(served, `Thought ${i}.`);
    appendAgentReply(
      served,
      root,
      `Reply ${i}, citing [a source](https://example.com/${i}).`,
    );
    return root;
  });
  await openPage(page, served.url);
  const resolved = async () =>
    (await served.readEvents())
      .filter((e) => e.kind === "resolve")
      .map((e) => String(e["thread"]));

  const view = await openPanelThread(page, threads[0]!);
  const box = panelField(page);
  await box.click();
  await page.keyboard.press("r");
  await expect(box).toHaveJSProperty("value", "r");
  await writeField(box, "");
  await page.keyboard.press("Escape");
  await expect(view).toBeFocused();

  const message = view.locator(".lf-page-thread", { hasText: "Reply 0" });
  await message.getByText("Reply 0", { exact: false }).first().click();
  await expect(message).toBeFocused();
  await sending(page, "the resolve from a message", () => page.keyboard.press("r"));
  expect(await resolved()).toEqual([threads[0]]);

  await (await openPanelThread(page, threads[1]!)).locator(".lf-msg a[href]").focus();
  await sending(page, "the resolve from a link", () => page.keyboard.press("r"));
  expect(await resolved()).toEqual(threads.slice(0, 2));

  await openPanelThread(page, threads[2]!);
  await page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").focus();
  await sending(page, "the resolve from its button", () => page.keyboard.press("r"));
  expect(await resolved()).toEqual(threads.slice(0, 3));
});

for (const name of ["anchor01", "general1"] as const) {
  test(`thread URL opens its canonical surface on arrival (${name})`, async ({
    page,
    serve,
  }) => {
    const served = await serveThreadPage(serve);
    await openPage(page, threadUrl(served.url, name));
    const thread = linkedThread(page, name);
    await expect(thread).toBeFocused();
    await expect(thread).toBeInViewport();
    await scrollSettled(page);
    if (name === "anchor01") await expect(page.locator("#target")).toBeInViewport();
    const entries = await historyLen(page);
    await page.reload();
    await waitUntilReady(page);
    await expect(thread).toBeFocused();
    expect(await historyLen(page)).toBe(entries);
    if (name === "anchor01") {
      const link = page.getByRole("link", { name: "Back to the heading" });
      await link.click();
      await expect(page.locator("#start")).toBeInViewport();
      await expect(thread).not.toBeVisible();
      await page.goBack();
      await expect(link).toBeFocused();
      await expect(thread).not.toBeVisible();
      expect(new URL(page.url()).searchParams.has("thread")).toBe(false);
    } else {
      await page.locator("#target").scrollIntoViewIfNeeded();
      await scrollSettled(page);
      const readingOffset = await scrollYOf(page);
      await page.evaluate(() => {
        location.hash = "start";
      });
      await expect(page.locator("#start")).toBeInViewport();
      await page.goBack();
      await expect(page.locator("#target")).toBeInViewport();
      expectClose(await scrollYOf(page), readingOffset, 1);
    }
  });
}

test("t after a reload goes on from the thread it reopened", async ({
  page,
  serve,
}) => {
  await openAnchored(page, serve, LONG_PAGE, [
    ["p3", "Paragraph 3."],
    ["p41", "Paragraph 41."],
  ]);
  const card = page.locator(MARGIN_THREAD);
  await page.keyboard.press("t");
  await expect(card).toBeFocused();
  const first = (await card.getAttribute("data-lf-thread")) ?? "";
  await page.keyboard.press("t");
  await expect(card).not.toHaveAttribute("data-lf-thread", first);
  const second = (await card.getAttribute("data-lf-thread")) ?? "";
  await scrollSettled(page);
  const readTo = await scrollYOf(page);
  await page.reload();
  await waitUntilReady(page);
  await expect(card).toHaveAttribute("data-lf-thread", second);
  await expect(card).toBeFocused();
  expectClose(await scrollYOf(page), readTo, 2);
  const entries = await historyLen(page);
  await page.keyboard.press("t");
  await expect(card).toHaveAttribute("data-lf-thread", first);
  await expect(card).toBeFocused();
  await waitNavIdle(page);
  expect(await historyLen(page)).toBe(entries + 1);
});

test("g b goes back to the last thread and a second press comes back", async ({
  page,
  serve,
}) => {
  await openAnchored(page, serve, INLINE_PAGE, TWO_THREADS);
  const card = page.locator(MARGIN_THREAD);
  await page.keyboard.press("t");
  await expect(card).toBeFocused();
  const first = (await card.getAttribute("data-lf-thread")) ?? "";
  expect("thread.return" in (await availableCommands(page))).toBe(false);
  await page.keyboard.press("t");
  await expect(card).not.toHaveAttribute("data-lf-thread", first);
  const second = (await card.getAttribute("data-lf-thread")) ?? "";
  for (const there of [first, second]) {
    await press(page, "g", "b");
    await expect(card).toHaveAttribute("data-lf-thread", there);
    await expect(card).toBeFocused();
  }
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).toBeFocused();
  await press(page, "g", "b");
  await expect(card).toHaveAttribute("data-lf-thread", second);
  await expect(card).toBeFocused();
  await page.reload();
  await waitUntilReady(page);
  await expect(card).toHaveAttribute("data-lf-thread", second);
  await expect(card).toBeFocused();
  await press(page, "g", "b");
  await expect(card).toHaveAttribute("data-lf-thread", first);
});

test("g b from a thread just sent goes back to the one before", async ({
  page,
  serve,
}) => {
  await openAnchored(page, serve, INLINE_PAGE, TWO_THREADS.slice(0, 1));
  const card = page.locator(MARGIN_THREAD);
  await page.keyboard.press("t");
  await expect(card).toBeFocused();
  const first = (await card.getAttribute("data-lf-thread")) ?? "";
  const box = await pageComment(page);
  await box.pressSequentially("A question about the whole page");
  await sending(page, "the page comment", () => page.keyboard.press("Enter"));
  const view = page.locator(PANEL_THREAD);
  await expect(view).toBeVisible();
  const sent = (await view.getAttribute("data-lf-thread")) ?? "";
  for (const keys of [[], ["c", "Escape"]] as const) {
    await press(page, ...keys, "g", "b");
    await expect(card).toHaveAttribute("data-lf-thread", first);
    await expect(card).toBeFocused();
    await press(page, "g", "b");
    await expect(view).toHaveAttribute("data-lf-thread", sent);
  }
});

test("Back to a hidden fragment opens the thread its entry names", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Hidden fragment",
      `<h1 id="top">Hidden fragment</h1><p id="middle">The middle.</p>${filler(40)}` +
        '<details id="more" open><summary>More</summary><p id="foot">The foot.</p></details>',
    ),
  );
  const root = appendComment(served, "About the whole page.");
  for (let n = 0; n < 3; n += 1) {
    appendAgentReply(
      served,
      root,
      `Reply ${n}. ${"More of the explanation. ".repeat(12)}`,
    );
  }
  await openPage(page, threadUrl(served.url, root, "foot"));
  const thread = panelThread(page, root);
  await expect(thread).toBeVisible();
  await page.evaluate(() => {
    location.hash = "middle";
  });
  await expect(page.locator("#middle")).toBeFocused();
  await expect(thread).toBeVisible();
  await page.evaluate(() => {
    (document.getElementById("more") as HTMLDetailsElement).open = false;
  });
  await waitNavIdle(page);
  await page.goBack();
  await expect(page.locator("#foot")).toBeVisible();
  await expect(thread).toBeVisible();
  await waitNavIdle(page);
  const parsed = new URL(page.url());
  expect(parsed.searchParams.get("thread")).toBe(root);
  expect(parsed.hash).toBe("#foot");
});

for (const [label, anchor] of [
  ["about the page", undefined],
  ["passage removed", { element: "gone", quote: "Words a revision removed." }],
] as const) {
  test(`a Threads row and Resolve's move on are Back steps (${label})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    const extra = anchor ? { anchor } : undefined;
    const threads = [
      appendComment(served, "First question?", extra),
      appendComment(served, "Second question?", extra),
    ];
    await openPage(page, served.url);
    await openThreads(page);
    const view = page.locator(PANEL_THREAD);
    const rows = page.locator(".lf-fp-thread");
    await expect(rows).toHaveCount(2);
    await waitNavIdle(page);
    const entries = await historyLen(page);
    await rows.first().click();
    await expect(view).toBeVisible();
    const opened = (await view.getAttribute("data-lf-thread")) ?? "";
    expect(threads).toContain(opened);
    await waitNavIdle(page);
    expect(await historyLen(page)).toBe(entries + 1);
    await sending(page, "the resolve that moves on", () =>
      page.locator(".lf-fp-thread-controls .lf-resolve").click(),
    );
    await expect(view).not.toHaveAttribute("data-lf-thread", opened);
    await waitNavIdle(page);
    expect(await historyLen(page)).toBe(entries + 2);
    await page.goBack();
    await expect(view).toHaveAttribute("data-lf-thread", opened);
  });
}

test(
  "Back from a thread opened from Threads returns to its row",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    for (const [n, text] of [
      [1, "First question?"],
      [2, "Second question?"],
      [3, "Third?"],
    ] as const) {
      appendComment(served, text, {
        anchor: { element: `p${n}`, quote: `Paragraph ${n}.` },
      });
    }
    await openPage(page, served.url);
    await threadsInPanel.call("choose", page);
    await openThreads(page);
    const rows = page.locator(".lf-fp-thread");
    await expect(rows).toHaveCount(3);
    const pressed = rows.nth(1);
    const key = await pressed.getAttribute("data-lf-key");
    await pressed.click();
    const opened =
      (await page.locator(PANEL_THREAD).getAttribute("data-lf-thread")) ?? "";
    const thread = linkedThread(page, opened);
    await expect(thread).toBeVisible();
    await waitNavIdle(page);

    const row = page.locator(`.lf-fp-thread[data-lf-key="${key}"]`);
    for (const doReload of [true, false]) {
      if (doReload) {
        await page.reload();
        await waitUntilReady(page);
        await expect(thread).toBeVisible();
      }
      await page.goBack();
      await expect(page.locator(panelView("threads"))).toBeVisible();
      await expect(row).toBeFocused();
      await expect(thread).toBeHidden();
      await waitNavIdle(page);
      await page.goForward();
      await expect(thread).toBeVisible();
      await waitNavIdle(page);
    }

    await page.keyboard.press("Escape");
    if (await thread.isVisible()) await page.keyboard.press("Escape");
    await expect(thread).toBeHidden();
    await waitNavIdle(page);
    await page.goBack();
    await expect(page.locator(panelView("threads"))).toBeVisible();
    await expect(row).toBeFocused();
  },
);

test("following a thread URL uses native history", async ({ page, serve }) => {
  await openPage(page, (await serveThreadPage(serve)).url);
  const entries = await historyLen(page);
  await page.getByRole("link", { name: "Open the page discussion" }).click();
  await waitUntilReady(page);
  await expect(linkedThread(page, "general1")).toBeFocused();
  expect(await historyLen(page)).toBe(entries + 1);
  await page.goBack();
  await waitUntilReady(page);
  expect(page.url()).not.toContain("thread=");
  await page.goForward();
  await waitUntilReady(page);
  await expect(linkedThread(page, "general1")).toBeFocused();
  expect(await historyLen(page)).toBe(entries + 1);
});

test("a thread URL with a fragment lands there with the thread open", async ({
  page,
  serve,
}) => {
  await openPage(
    page,
    threadUrl((await serveThreadPage(serve)).url, "general1", "target"),
  );
  await expect(linkedThread(page, "general1")).toBeVisible();
  await expect(page.locator("#target")).toBeInViewport();
});

test("a message's copied link opens its thread on that message", async ({
  context,
  page,
  serve,
}) => {
  const { served, root, reply } = await serveReplyThread(serve);
  await allowClipboard(context);
  await openPage(page, threadUrl(served.url, root, "p59"));
  const thread = panelThread(page, root);
  const message = byEvent(thread, reply);
  await message.hover();
  await message.locator(".lf-msg-link").click();
  await expect(message.locator(".lf-msg-link")).toHaveAttribute(
    "data-lf-copy-status",
    "success",
  );
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  const link = new URL(copied);
  const here = new URL(page.url());
  expect(here.hash).toBe("#p59");
  expect(link.pathname).toBe(here.pathname);
  expect(link.hash).toBe("");
  expect(Object.fromEntries(link.searchParams)).toEqual({
    ...Object.fromEntries(here.searchParams),
    thread: reply,
  });
  await page.locator(".lf-fp-thread-controls .lf-resolve").focus();
  const opening = byEvent(thread, root).locator(".lf-msg-link");
  expect(await copiedText(opening, () => page.keyboard.press("y"))).toBe(
    copied.replace(reply, root),
  );

  const followed = await openPage(await context.newPage(), copied);
  await expect(byEvent(followed.locator(PANEL_THREAD), reply)).toBeFocused();
});

test("a thread's copy keys act on the message the user is in", async ({
  context,
  page,
  serve,
}) => {
  const { served, root, reply } = await serveReplyThread(serve);
  await allowClipboard(context);
  await openPage(page, threadUrl(served.url, root, "p59"));
  const thread = panelThread(page, root);
  const opening = byEvent(thread, root);
  const answer = byEvent(thread, reply);

  const checkCopy = async (
    key: string,
    expected: (text: string) => boolean,
    control: Locator,
  ) => {
    await page.evaluate(() => navigator.clipboard.writeText("cleared"));
    await page.keyboard.press(key);
    await expect(control).toHaveAttribute("data-lf-copy-status", "success");
    expect(
      expected(await page.evaluate(() => navigator.clipboard.readText())),
      key,
    ).toBe(true);
  };
  const linkTo = (id: string) => (text: string) =>
    new URL(text).searchParams.get("thread") === id;

  await page.locator(".lf-fp-thread-controls .lf-resolve").focus();
  await checkCopy(
    "ControlOrMeta+c",
    (t) => t === "At the last paragraph.",
    answer.locator(".lf-msg-copy"),
  );
  await checkCopy("y", linkTo(root), opening.locator(".lf-msg-link"));

  await page.keyboard.press("?");
  const listed = await page
    .getByRole("group", { name: "In a thread", exact: true })
    .locator("[data-lf-command]")
    .evaluateAll((rows) =>
      rows.map((row) => (row as HTMLElement).dataset["lfCommand"]),
    );
  expect(listed).toContain("message.copy");
  expect(listed.indexOf("message.copy")).toBeLessThan(listed.indexOf("message.link"));
  await page.keyboard.press("Escape");

  await opening.locator(".lf-msg-text p").first().click();
  await checkCopy(
    "ControlOrMeta+c",
    (t) => t === "Where does this end?",
    opening.locator(".lf-msg-copy"),
  );
  await answer.locator(".lf-msg-text p").first().click();
  await checkCopy("y", linkTo(reply), answer.locator(".lf-msg-link"));
});

test("a finger copies a reply's link", async ({ browser, serve }) => {
  const { served, root, reply } = await serveReplyThread(serve);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await allowClipboard(context);
  const page = await openPage(await context.newPage(), threadUrl(served.url, root));
  const message = byEvent(page.locator(PANEL_THREAD), reply);
  await expect(message.locator(".lf-msg-copy")).toBeHidden();
  await expect(
    byEvent(page.locator(PANEL_THREAD), root).locator(".lf-msg-link"),
  ).toBeHidden();
  await message.locator(".lf-msg-link").tap();
  await expect(message.locator(".lf-msg-link")).toHaveAttribute(
    "data-lf-copy-status",
    "success",
  );
  expect(
    new URL(await page.evaluate(() => navigator.clipboard.readText())).searchParams.get(
      "thread",
    ),
  ).toBe(reply);
});

test("a link to a folded message opens its fold", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  const root = appendComment(served, "Where does this end?");
  const said = Array.from(
    { length: 3 },
    (_, n) => appendAgentReply(served, root, `Step ${n}.`).id,
  );
  served.appendEvent({
    kind: "summary",
    author: "agent",
    agent: "Claude",
    thread: root,
    from: said[0],
    through: said[1],
    text: "The first two steps.",
  });
  await openPage(page, threadUrl(served.url, said[0]!));
  await expect(byEvent(page.locator(PANEL_THREAD), said[0]!)).toBeFocused();
});

for (const [label, named] of [
  ["reaction", { author: "user" as const, emoji: "👍" }],
  [
    "progress",
    { author: "agent" as const, agent: "Claude", text: "Reading.", ephemeral: true },
  ],
] as const) {
  test(`a link naming a message drawn without a row opens its thread (${label})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    const root = appendComment(served, "Where does this end?", { author: "agent" });
    const event = served.appendEvent({
      kind: "reply",
      parent: root,
      revision: 1,
      ...named,
    }).id;
    await openPage(page, threadUrl(served.url, event));
    await expect(panelThread(page, root)).toBeFocused();
  });
}

test(
  "Back and Forward show the thread each entry names",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    const root = appendComment(served, "Where does this end?");
    appendAgentReply(served, root, "See [the last paragraph](#p59).");
    await openPage(page, threadUrl(served.url, root));
    const thread = panelThread(page, root);
    await expect(thread).toBeFocused();

    const queryOf = () => Object.fromEntries(new URL(page.url()).searchParams);
    const start = await page.evaluate(() => window.navigation.currentEntry!.index);
    const link = thread.getByRole("link", { name: "the last paragraph" });
    await link.click();
    await expect(page.locator("#p59")).toBeFocused();
    await expect(thread).toBeHidden();
    await page.waitForURL((now) => !now.searchParams.has("thread"));
    const entries = await page.evaluate(() => window.navigation.entries().length);

    await page.goBack();
    await expect(link).toBeFocused();
    expect(queryOf()["thread"]).toBe(root);
    await page.waitForFunction(() => scrollY === 0);
    await page.goForward();
    await expect(thread).toBeHidden();
    await expect(page.locator("#p59")).toBeInViewport();
    expect("thread" in queryOf()).toBe(false);
    await expect(page.locator("#p59")).toBeFocused();

    await page.goBack();
    await expect(link).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(thread).toBeHidden();
    await page.waitForURL((now) => !now.searchParams.has("thread"));
    expect(await page.evaluate(() => window.navigation.entries().length)).toBe(entries);
    expect(await page.evaluate(() => window.navigation.currentEntry!.index)).toBe(
      start,
    );
  },
);

test("unknown thread URL reports the missing destination", async ({ page, serve }) => {
  await openPage(page, threadUrl((await serveThreadPage(serve)).url, "missing1"));
  await expect(page.locator(".lf-live")).toContainText("This page has no such thread");
  await expect(page.locator(".lf-page-thread")).toHaveCount(0);
});

test("a thread URL says when the threads could not be loaded", async ({
  page,
  serve,
}) => {
  const url = threadUrl((await serveThreadPage(serve)).url, "general1");
  const brokenState = { error: "RuntimeError: the page's state can't be read" };
  const failingDocument = await page.route("**/versions/v1.html*", async (route) => {
    const response = await route.fetch();
    const html = (await response.text()).replace(
      /(<script[^>]*data-lf-first-answer[^>]*>)([\s\S]*?)(<\/script>)/,
      (_, open: string, raw: string, close: string) => {
        const answer = JSON.parse(raw) as { headers: Record<string, string> };
        return `${open}${JSON.stringify({ status: 500, headers: answer.headers, body: brokenState })}${close}`;
      },
    );
    await route.fulfill({ response, body: html });
  });
  const failingState = await page.route("**/api/state*", (route) =>
    route.fulfill({ status: 500, json: brokenState }),
  );
  try {
    await page.goto(url, { waitUntil: "load" });
    await expect(page.locator(".lf-live")).toContainText("Threads couldn't be loaded");
    await consumeBrowserErrors(page, httpErrorConsole(500));
  } finally {
    await failingState.dispose();
    await failingDocument.dispose();
  }
  await waitUntilReady(page);
  drainBrowserErrors(page, httpErrorConsole(500));
});

test("a thread URL opens over an unsent comment", async ({ page, serve }) => {
  const served = await serveThreadPage(serve);
  await openPage(page, served.url);
  await composeWith(page, "#target", "Keep this unsent comment");
  await page.goto(threadUrl(served.url, "general1"));
  await waitUntilReady(page);
  await expect(linkedThread(page, "general1")).toBeFocused();
  await press(page, "g", "i");
  await expect(page.locator(".lf-response-control")).toBeFocused();
  await expect(page.locator(".lf-response-control")).toHaveJSProperty(
    "value",
    "Keep this unsent comment",
  );
});

test("input during startup cancels thread URL arrival", async ({ page, serve }) => {
  const served = await serveThreadPage(serve, true);
  const held = await holdMatching(page, () => true, HELD_WIDGET_MODULE);
  try {
    await page.goto(threadUrl(served.url, "general1"), { waitUntil: "load" });
    const widgetRoute = await held.next();
    await page.getByRole("textbox", { name: "Your notes" }).fill("Keep my place");
    await widgetRoute.continue();
  } finally {
    await held.release();
  }
  await waitUntilReady(page);
  await expect(page.getByRole("textbox", { name: "Your notes" })).toBeFocused();
  await expect(page.locator('.lf-page-thread[data-lf-thread="general1"]')).toHaveCount(
    0,
  );
});

test("thread URL reveals a tab despite its generated display fragment", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Tabbed thread",
      '<h1 id="start">Tabbed thread</h1>' +
        '<lf-tabs id="views"><lf-tab id="first" label="First"><p>First view.</p>' +
        '</lf-tab><lf-tab id="second" label="Second">' +
        '<p id="target">The discussed passage.</p>' +
        '<a href="#start">Return to the heading</a></lf-tab></lf-tabs>',
    ),
    {
      events: [
        {
          kind: "comment",
          id: "anchor01",
          author: "user",
          revision: 1,
          anchor: { element: "target" },
          text: "About the second view.",
        },
        {
          kind: "reply",
          id: "answer01",
          parent: "anchor01",
          author: "agent",
          agent: "Codex",
          revision: 1,
          text: "The answer.",
        },
      ],
    },
  );
  await openPage(page, threadUrl(served.url, "answer01"));
  await expect(byEvent(linkedThread(page, "anchor01"), "answer01")).toBeFocused();
  await expect(page.locator("#target")).toBeInViewport();
  expect(await page.evaluate(() => window.navigation.entries().length)).toBe(1);
  const initialUrl = new URL(page.url());
  expect(initialUrl.hash).toBe("#second");
  expect(["answer01", "anchor01"]).toContain(initialUrl.searchParams.get("thread"));

  await page.reload();
  await waitUntilReady(page);
  await expect(linkedThread(page, "anchor01")).toBeVisible();

  await page.getByRole("tab", { name: "First", exact: true }).click();
  await expect(page.locator("#first")).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#first");
  await page.goBack();
  await waitUntilReady(page);
  await expect(page.locator("#target")).toBeVisible();
  await expect(linkedThread(page, "anchor01")).toBeHidden();
  const returnedUrl = new URL(page.url());
  expect(returnedUrl.hash).toBe("#second");
  expect(returnedUrl.searchParams.has("thread")).toBe(false);

  const headingLink = page.getByRole("link", { name: "Return to the heading" });
  const headingUrl = await headingLink.evaluate((l) => (l as HTMLAnchorElement).href);
  expect(new URL(page.url()).searchParams.has("t")).toBe(false);
  const headingTab = await openPage(await page.context().newPage(), headingUrl);
  await expect(headingTab.locator("#start")).toBeInViewport();
  await expect(linkedThread(headingTab, "anchor01")).toHaveCount(0);
});

test("g b goes back to a thread since resolved", async ({ page, serve }) => {
  await openAnchored(page, serve, INLINE_PAGE, TWO_THREADS);
  const card = page.locator(MARGIN_THREAD);
  await page.keyboard.press("t");
  await expect(card).toBeFocused();
  const first = (await card.getAttribute("data-lf-thread")) ?? "";
  await page.keyboard.press("t");
  await expect(card).not.toHaveAttribute("data-lf-thread", first);
  const second = (await card.getAttribute("data-lf-thread")) ?? "";
  await sending(page, "the resolve", () => page.keyboard.press("r"));
  await expect(page.locator(`.lf-page-thread[data-lf-thread="${second}"]`)).toHaveCount(
    0,
  );
  await press(page, "g", "b");
  await expect(page.locator(PANEL_THREAD)).toHaveAttribute("data-lf-thread", second);
  await press(page, "g", "b");
  await expect(card).toHaveAttribute("data-lf-thread", first);
  await expect(card).toBeFocused();
});

// `e` opens the reactions on what the user named, and the space that ends a word typed at
// the page rather than in a box follows it.
test(
  "a word typed with no box open sends no reaction",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(PANEL_PAGE);
    const { id: parent } = await served.appendEvent({
      kind: "comment",
      author: "user",
      revision: 1,
      text: "Why forty?",
      anchor: { element: "how-cap" },
    });
    await served.appendEvent({
      kind: "reply",
      author: "agent",
      agent: "Claude",
      parent,
      text: "Forty is what the slowest device holds.",
    });
    await openPage(page, served.url);
    // What the user sent, which opening a thread, recorded as a read, is no part of.
    const sent = async () =>
      (await served.readEvents()).filter(({ kind }) => kind !== "read").length;
    const before = await sent();
    const palette = page.locator(".lf-react-palette");
    const nothingSent = async () => {
      await expect(palette).toHaveCount(0);
      await roundTrip(page);
      expect(await sent()).toBe(before);
    };

    await test.step("the walk to a thread, then its reply's reactions", async () => {
      await page.keyboard.type("the", { delay: 40 });
      await expect(palette).toBeFocused();
      await page.keyboard.press("Space");
      await nothingSent();
    });

    await test.step("selected words' comment box", async () => {
      const word = await wordPoint(page.locator("#how-store"), "queue");
      await page.mouse.dblclick(word.x, word.y);
      await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
      await page.keyboard.press("e");
      await expect(palette).toBeFocused();
      await page.keyboard.press("Space");
      await nothingSent();
    });
  },
);

test("a card the user scrolled away stays there until they go back into it", async ({
  page,
  serve,
}) => {
  const ctx = filler(40);
  const served = await openAnchored(
    page,
    serve,
    leafPage(
      "A card away",
      `<h1>A card away</h1><p id="near">The passage to review.</p>${ctx}`,
    ),
    [["near", "The passage"]],
  );
  await resized(page, 1440, 900);
  await page.keyboard.press("t");
  await expect(page.locator(MARGIN_THREAD)).toBeFocused();
  await scrollSettled(page);
  const before = await scrollYOf(page);
  const card = page.locator(".lf-margin-preview");
  const reply = card.locator("leaf-text");
  /** Whether the whole card is in the window. */
  const shown = () =>
    card.evaluate((node) => {
      const { top, bottom } = node.getBoundingClientRect();
      return top >= 0 && bottom <= innerHeight;
    });

  await test.step("commands and news at the page's foot leave the page there", async () => {
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+g");
    await scrollSettled(page);
    const foot = await scrollYOf(page);
    expect(await shown()).toBe(false);
    await page.keyboard.press("g");
    await expect(page.locator("body")).toHaveAttribute("data-lf-go-to-active", "");
    // A key Go to has no use for takes it down.
    await page.keyboard.press("F2");
    await expect(page.locator("body")).not.toHaveAttribute("data-lf-go-to-active", "");
    const thread = (await page.locator(MARGIN_THREAD).getAttribute("data-lf-thread"))!;
    appendAgentReply(served, thread, "A turn arriving while the card is away.");
    await told(page);
    await expect(card).toContainText("A turn arriving while the card is away.");
    await page.keyboard.press("c");
    await expect(panelField(page)).toBeFocused();
    await rendered(page);
    expect(await scrollYOf(page)).toBe(foot);
    expect(await shown()).toBe(false);
    await page.keyboard.press("Escape");
  });

  /** Scroll the page until the card's Reply crosses the window's top by more than the
   *  pixel of slack that reads a card held flush at the edge as shown. */
  const cutOffReply = async () => {
    await reply.evaluate(async (box) => {
      const frame = () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
      scrollBy(0, box.getBoundingClientRect().top - 20);
      await frame();
      while (box.getBoundingClientRect().top >= -1) {
        scrollBy(0, 2);
        await frame();
      }
    });
    await rendered(page);
  };

  await test.step("c from a card half past the window's top brings it back", async () => {
    await page.evaluate((top) => scrollTo(0, top), before);
    await rendered(page);
    await card.locator(".lf-msg-body").first().click();
    await cutOffReply();
    await page.keyboard.press("c");
    await expect(reply).toBeFocused();
    await expect.poll(shown).toBe(true);
  });

  await test.step("a click into a Reply cut off there, and typing, move nothing", async () => {
    await page.keyboard.press("Escape");
    await expect(page.locator(MARGIN_THREAD)).toBeFocused();
    await cutOffReply();
    const at = (await reply.boundingBox())!;
    const held = await scrollYOf(page);
    expect(at.y + at.height).toBeGreaterThan(8);
    await page.mouse.click(at.x + at.width / 2, at.y + at.height - 6);
    await expect(reply).toBeFocused();
    await page.keyboard.type("S");
    await expect(reply).toHaveJSProperty("value", "S");
    await rendered(page);
    expect(await scrollYOf(page)).toBe(held);
    expectClose((await reply.boundingBox())!.y, at.y, 0.5);
  });
});

test("the parts of a row are read apart in every list", async ({ page, serve }) => {
  const served = await serve(QUESTION_WITH_CONTEXT_PAGE);
  appendComment(served, "Has the hall confirmed?", {
    author: "agent",
    agent: "Claude",
    title: "Booking",
    question: true,
    anchor: { element: "storage-context-1" },
  });
  const closed = appendComment(served, "Is the band paid?", { title: "The band" });
  served.appendEvent({ kind: "resolve", author: "user", thread: closed });
  await openPage(page, served.url);
  await writeDraftElsewhere(page, `reply:${closed}`, "Half a thought.");
  await heardDraft(page, `reply:${closed}`, "Half a thought.");

  const cdp = await openDevtools(page);
  /** The words a screen reader joins from `row`, with nothing between its runs. */
  const heard = async (row: Locator) => {
    await expect(row).toHaveCount(1);
    await row.evaluate((node) => node.setAttribute("data-heard", ""));
    const { nodes } = await cdp.send("Accessibility.getFullAXTree");
    const { result } = await cdp.send("Runtime.evaluate", {
      expression: "document.querySelector('[data-heard]')",
    });
    const { node } = await cdp.send("DOM.describeNode", { objectId: result.objectId! });
    await row.evaluate((el) => el.removeAttribute("data-heard"));
    const byId = new Map(nodes.map((one) => [one.nodeId, one]));
    const run = (one: (typeof nodes)[number]): string =>
      one.role?.value === "StaticText"
        ? String(one.name?.value)
        : (one.childIds ?? []).map((id) => run(byId.get(id)!)).join("");
    return run(nodes.find((one) => one.backendDOMNodeId === node.backendNodeId)!)
      .replaceAll("\u00a0", " ")
      .trim();
  };

  const menu = await panelMenu(page);
  expect(await heard(menu.locator(".lf-fp-item", { hasText: "Versions" }))).toBe(
    "Versions v1",
  );
  await openThreads(page);
  const threads = page.locator(panelView("threads"));
  expect(await heard(threads.locator(".lf-fp-thread"))).toBe("New Booking Your turn");
  expect(await heard(threads.locator(".lf-fp-draft"))).toBe(
    "Half a thought. The band Reply",
  );
  expect(await heard(threads.locator(".lf-fp-settled"))).toBe("Resolved 1");

  await page.locator("#storage-stop").click();
  const questions = await openQuestions(page);
  await questions.locator(".lf-fp-settled").click();
  expect(await heard(questions.locator(".lf-fp-work-line"))).toBe(
    "What should a full store do? Answered: Pause offline editing",
  );
  await page.keyboard.press("Escape");
  const map = await openPageMap(page);
  expect(await heard(map.locator(".lf-page-map-action", { hasText: "Booking" }))).toBe(
    "Booking Your turn",
  );
  await cdp.detach();
});
