/** Everyday browser contracts for shared chrome. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { panelTabButton } from "../harness/panel.ts";
import { type Browser, devices, type Locator, type Page } from "playwright/test";
import type * as ChromeContracts from "../../in_page/chrome_contracts.ts";
import type * as Landing from "../../in_page/landing.ts";
import type * as WidgetPreparation from "../../in_page/widget_preparation.ts";
import {
  appendAgentReply,
  appendComment,
  dispatchTouch,
  openDevtools,
  openPanelThread,
  openQuestions,
  openThreads,
  pageComment,
  pressKeys,
  saveSource,
  selectionField,
  setVisibility,
  textField,
  undo,
  writeField,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { NOTED_PAGE } from "../harness/pages.ts";
import { leafPage, LONG_PAGE, runLeaf, type ServeFixture } from "../harness/serve.ts";
import {
  evaluateProbe,
  expectDesignMode,
  expectNear,
  expectPanelSays,
  holdRoutes,
  openPage,
  PANEL,
  panelControl,
  panelSettled,
  panelView,
  rendered,
  resized,
  scrollSettled,
  select,
  sending,
  told,
  waitForRevision,
} from "../harness/waits.ts";
import { drainBrowserErrors } from "../harness/watches.ts";
import { lineKey, solidPng } from "./drafts/helpers.ts";
import { KEPT_IN_VIEW } from "./navigation/helpers.ts";
import { OVERLAID_KEYBOARD } from "./on-screen-keyboard.ts";

const chromeContracts = inPage<typeof ChromeContracts>(
  "tests/in_page/chrome_contracts.js",
);
const landing = inPage<typeof Landing>("tests/in_page/landing.js");
const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);

const { defaultBrowserType: _iphoneEngine, ...IPHONE_15 } = devices["iPhone 15"];
const CHROME_ROOT = "body > div.lf-chrome";
const ROW_START = process.platform === "darwin" ? "Meta+ArrowLeft" : "Home";
const ROW_END = process.platform === "darwin" ? "Meta+ArrowRight" : "End";

const ONE_QUESTION =
  '<lf-group id="go-decision" label="Ship it?"><h2 id="go-decision-h">Ship it?</h2>' +
  '<lf-options id="go"><lf-option id="go-yes" label="Yes"><strong>Yes</strong></lf-option>' +
  '<lf-option id="go-no" label="No"><strong>No</strong></lf-option></lf-options></lf-group>';

const WIDE_PAGE = leafPage(
  "wide page",
  '<div id="body"><h1 id="t">Wide page</h1>' +
    Array.from(
      { length: 40 },
      (_, i) => `<p id="p${i}">Paragraph ${i}. ${"Filler. ".repeat(40)}</p>`,
    ).join("") +
    '</div><aside id="side"><section id="rail"><h2>Rail</h2><p>Counts beside the body.</p></section></aside>',
  { head: KEPT_IN_VIEW, layout: null },
);

const PHONE_PAGE = leafPage(
  "phone",
  `<h1 id="t">Phone</h1><p id="p1">Paragraph one. ${"Filler. ".repeat(40)}</p>`,
);

const PHONE_READING_PAGE = leafPage(
  "phone reading",
  '<h1 id="t">Phone</h1>' +
    '<aside style="font-size: 13px"><lf-draft id="note"><pre>A draft set in the sidenote\'s type.</pre></lf-draft></aside>' +
    Array.from(
      { length: 12 },
      (_, n) =>
        `<p id="p${n}">Paragraph ${n}. ${"Filler words for the reading column. ".repeat(8)}</p>`,
    ).join("") +
    '<p><label>Owner <input id="own-field" style="font-size: 13px"></label>' +
    ' <label>Team <input id="plain-field"></label></p>',
);

const AWAITING_PAGE = leafPage(
  "awaiting",
  '<h1 id="t">Awaiting</h1><p id="p1">One paragraph.</p>' +
    '<script type="module">\nawait customElements.whenDefined("x-later");\nwindow.__awaitedDefinition = true;\n</script>\n' +
    '<script>\ncustomElements.define("x-later", class extends HTMLElement {});\nwindow.__laterRan = true;\n</script>',
);

const LISTING_PAGE = leafPage(
  "listing",
  '<h1 id="t">Listing</h1><x-listing id="listing"></x-listing><details id="folded"><summary>More</summary></details>' +
    '<script type="module">\nimport { highlightCode } from "/runtime/leaf.js";\n' +
    'const block = (id) => { const code = document.createElement("code"); code.className = "language-python"; ' +
    'code.textContent = "def load(path):\\n    return path\\n"; const pre = Object.assign(document.createElement("pre"), { id }); ' +
    "pre.append(code); return pre; };\n" +
    'for (const [parent, id] of [[document.getElementById("listing"), "in-element"], [document.body, "in-body"], [document.getElementById("folded"), "in-fold"]]) {\n' +
    "  const pre = block(id); parent.append(pre); highlightCode(pre);\n}\n</script>",
);

const KEEP_ROOTS = `(() => {
  const attach = Element.prototype.attachShadow;
  const roots = (window.__lfRoots = new WeakMap());
  Element.prototype.attachShadow = function (init) {
    const root = attach.call(this, init);
    roots.set(this, root);
    return root;
  };
})()`;

const MARKDOWN =
  "Words, `inline code`, **strong**, *emphasis*, ~~struck~~ and a" +
  " [link](https://example.com/).\n\n> A quoted line\n\n## A heading\n\n" +
  "```\nfenced(code)\n```\n\nend";

const FACES: Readonly<Record<string, readonly [string, string]>> = {
  "inline code": ["p code", "code"],
  strong: ["strong", "strong"],
  emphasis: ["em", "em"],
  strikethrough: ["s", "s"],
  link: ["a", ".lf-md-link"],
  quote: ["blockquote", ".lf-md-quote"],
  heading: ["h2", ".lf-md-heading"],
  "code block": ["pre", ".lf-md-code-block"],
};

const FACE = [
  "font-family",
  "font-style",
  "font-weight",
  "color",
  "background-color",
  "padding-left",
  "border-top-left-radius",
  "border-left-width",
  "border-left-style",
  "border-left-color",
  "text-decoration-line",
  "text-decoration-color",
  "text-underline-offset",
] as const;

const NESTED =
  "> alpha\n> > beta\n> gamma\n\n> ```\n> delta\n> ```\n\n" +
  "> ```\n> zeta\nomega\n\n> - kappa\n> - lambda";

const SPELLED =
  "alpha &amp; bravo &copy; charlie\ndelta\\\necho\n---\n   foxtrot\n" +
  "> golf\n>    hotel\n\n- lima\n  ***\n  mike\n- november\n\noscar\n\n" +
  "```\n\tpapa\n```\n\n- [ ] india\n- [x] juliet\n- kilo";

interface ChromeTestWindow extends Window {
  __lfFavicon?: Element | null;
  __lfRoots?: WeakMap<Element, ShadowRoot>;
  __cover?: (height: number, panned?: number) => void;
  __pinch?: (scale: number) => void;
  __releaseLate?: boolean;
  __revealed?: string;
  __laterRan?: boolean;
  __awaitedDefinition?: boolean;
  pageRuns?: number;
}

interface WordPlacement {
  x: number;
  y: number;
  rules: number[];
  items: number;
}

interface CdpDomNode {
  nodeId: number;
  attributes?: string[];
  children?: CdpDomNode[];
  shadowRoots?: CdpDomNode[];
}

function inlinePng(rgb: readonly [number, number, number]) {
  const bytes = solidPng(8, 8, rgb);
  const name = `${crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 16)}.png`;
  return { bytes, file: `media/${name}`, path: `/media/${name}` };
}

/** Count elements restyled in each Chromium `UpdateLayoutTree` trace pass while `act` runs. */
async function restyleCounts(
  page: Page,
  act: () => Promise<unknown>,
): Promise<number[]> {
  const cdp = await openDevtools(page);
  const counts: number[] = [];
  const done = Promise.withResolvers<void>();
  cdp.on(
    "Tracing.dataCollected",
    (data: { value: { name?: string; args?: { elementCount?: number } }[] }) => {
      for (const e of data.value) {
        if (e.name === "UpdateLayoutTree") counts.push(e.args?.elementCount ?? 0);
      }
    },
  );
  cdp.on("Tracing.tracingComplete", () => done.resolve());
  try {
    await cdp.send("Tracing.start", {
      traceConfig: {
        includedCategories: ["devtools.timeline"],
        excludedCategories: ["*"],
      },
      transferMode: "ReportEvents",
    });
    await act();
    await cdp.send("Tracing.end");
    await done.promise;
  } finally {
    await cdp.detach().catch(() => {});
  }
  return counts;
}

async function maxRestyled(page: Page, move: () => Promise<unknown>): Promise<number> {
  const counts = await restyleCounts(page, async () => {
    await move();
    await rendered(page);
  });
  expect(sumCounts(counts), "the move must restyle something").toBeGreaterThan(0);
  return Math.max(...counts);
}

const sumCounts = (counts: readonly number[]) => counts.reduce((a, b) => a + b, 0);

async function openSixHundredParagraphs(
  page: Page,
  serve: ServeFixture,
  title: string,
) {
  const paragraphs = Array.from(
    { length: 600 },
    (_, i) => `<p id="p${i}">Paragraph ${i} of the page.</p>`,
  ).join("");
  await openPage(
    page,
    (await serve(leafPage(title, `<h1>Page</h1>${paragraphs}`))).url,
  );
  const root = page.locator("html");
  const whole = await maxRestyled(page, () =>
    root.evaluate((html) => html.style.setProperty("--lf-test-probe", "1")),
  );
  return { root, whole };
}

async function openIphoneWithKeyboard(
  browser: Browser,
  url: string,
  size: { width: number; height: number } = { width: 402, height: 714 },
): Promise<Page> {
  const page = await browser.newPage(IPHONE_15);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "platform", { get: () => "iPhone" }),
  );
  await page.addInitScript(OVERLAID_KEYBOARD);
  await openPage(page, url);
  await page.setViewportSize(size);
  return page;
}

async function openKeepRootsDraft(page: Page, serve: ServeFixture): Promise<Locator> {
  await page.addInitScript(KEEP_ROOTS);
  await openPage(page, (await serve(LONG_PAGE)).url);
  return pageComment(page);
}

/** Read caret bottom, the clip's room past the caret and past the line's end (`hang`), a
 *  space's width, and caret/text ink inside a closed `leaf-text` shadow root. */
function readCaretMetrics(field: Locator): Promise<{
  readonly bottom: number;
  readonly room: number;
  readonly hang: number;
  readonly space: number;
  readonly ink: readonly [string, string];
}> {
  return field.evaluate((box) => {
    const root = (window as ChromeTestWindow).__lfRoots!.get(box)!;
    const sel = document.getSelection()! as Selection & {
      getComposedRanges(opts: { shadowRoots: ShadowRoot[] }): StaticRange[];
    };
    let { startContainer: at, startOffset: offset } = sel.getComposedRanges({
      shadowRoots: [root],
    })[0]!;
    while (at.nodeType === Node.ELEMENT_NODE && offset > 0) {
      at = at.childNodes[offset - 1]!;
      offset =
        at.nodeType === Node.TEXT_NODE ? (at as Text).length : at.childNodes.length;
    }
    const caret = document.createRange();
    caret.setStart(at, offset);
    const rect = caret.getBoundingClientRect();
    let clip = Infinity;
    for (let node = at.parentElement; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      const right = node.getBoundingClientRect().right;
      if (style.overflowX === "clip") {
        clip = Math.min(clip, right + (parseFloat(style.overflowClipMargin) || 0));
      }
      const inset = /^inset\(([^)]+)\)$/.exec(style.clipPath);
      if (inset) {
        const sides = inset[1]!.trim().split(/\s+/).map(parseFloat);
        clip = Math.min(clip, right - (sides[1] ?? sides[0]!));
      }
    }
    const holder = (at.nodeType === Node.TEXT_NODE ? at.parentElement : at) as Element;
    const ruler = document.createElement("canvas").getContext("2d")!;
    ruler.font = getComputedStyle(holder).font;
    return {
      bottom: rect.bottom,
      room: clip - rect.right,
      hang: clip - holder.closest(".cm-line")!.getBoundingClientRect().right,
      space: ruler.measureText(" ").width,
      ink: [
        getComputedStyle(holder).caretColor,
        getComputedStyle(holder.closest(".cm-content")!).color,
      ] as const,
    };
  });
}

function readStill(field: Locator): Promise<number[]> {
  return field.evaluate((box) => {
    const { top, height } = box.getBoundingClientRect();
    const lines = [
      ...(window as ChromeTestWindow).__lfRoots!.get(box)!.querySelectorAll(".cm-line"),
    ];
    return [height, ...lines.map((line) => line.getBoundingClientRect().top - top)];
  });
}

function readWordsAndRules(
  locator: Locator,
  words: readonly string[],
  inShadowContent: boolean,
): Promise<Record<string, WordPlacement>> {
  return locator.evaluate(
    (node, [wanted, shadow]: readonly [readonly string[], boolean]) => {
      const root = shadow
        ? (window as ChromeTestWindow)
            .__lfRoots!.get(node)!
            .querySelector(".cm-content")!
        : node;
      const style = getComputedStyle(root);
      const origin =
        root.getBoundingClientRect().left +
        parseFloat(style.borderLeftWidth) +
        parseFloat(style.paddingLeft);
      const top = root.getBoundingClientRect().top;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const found: Record<string, WordPlacement> = {};
      for (let current = walker.nextNode(); current; current = walker.nextNode()) {
        const text = current as Text;
        if (text.parentElement?.closest(".lf-md-unseen")) continue;
        for (const word of wanted) {
          const at = text.data.indexOf(word);
          if (at < 0 || word in found) continue;
          const range = document.createRange();
          range.setStart(text, at);
          range.setEnd(text, at + word.length);
          const r = range.getBoundingClientRect();
          const rules: number[] = [];
          let items = 0;
          for (let el = text.parentElement; el && el !== root; el = el.parentElement) {
            const s = getComputedStyle(el);
            if (parseFloat(s.borderLeftWidth) > 0) {
              rules.push(Math.round(el.getBoundingClientRect().left - origin));
            }
            if (s.display === "list-item") items += 1;
          }
          found[word] = {
            x: Math.round(r.left - origin),
            y: r.top - top,
            rules,
            items,
          };
        }
      }
      return found;
    },
    [words, inShadowContent] as const,
  );
}

function readShownWords(locator: Locator, inShadowContent: boolean): Promise<string> {
  return locator.evaluate((node, shadow: boolean) => {
    const root = shadow
      ? (window as ChromeTestWindow).__lfRoots!.get(node)!.querySelector(".cm-content")!
      : node;
    const words: string[] = [];
    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    );
    for (let current = walker.nextNode(); current; current = walker.nextNode()) {
      if (current.nodeType === Node.ELEMENT_NODE) {
        const input = current as HTMLInputElement;
        if (input.type === "checkbox") words.push(input.checked ? "[done]" : "[open]");
        continue;
      }
      if (!(current as Text).parentElement?.closest(".lf-md-unseen")) {
        words.push((current as Text).data);
      }
    }
    return words.join(" ").split(/\s+/).filter(Boolean).join(" ");
  }, inShadowContent);
}

function expectListClose(
  actual: readonly number[],
  expected: readonly number[],
  tolerance: number,
  detail?: unknown,
): void {
  expect(actual.length, JSON.stringify(detail)).toBe(expected.length);
  for (let i = 0; i < actual.length; i += 1) {
    expect(
      Math.abs(actual[i]! - expected[i]!),
      JSON.stringify(detail),
    ).toBeLessThanOrEqual(tolerance);
  }
}

function expectPlacementsMatch(
  draft: Record<string, WordPlacement>,
  sent: Record<string, WordPlacement>,
  words: readonly string[],
): void {
  const steps = (r: Record<string, WordPlacement>) =>
    words.slice(1).map((w, i) => Math.round(r[w]!.y - r[words[i]!]!.y));
  expectListClose(steps(draft), steps(sent), 1, {
    draft: steps(draft),
    sent: steps(sent),
  });
  const stripY = (r: Record<string, WordPlacement>) =>
    Object.fromEntries(
      Object.entries(r).map(([k, { x, rules, items }]) => [k, { x, rules, items }]),
    );
  expect(stripY(draft)).toEqual(stripY(sent));
}

test("another thread's reply keeps the selected thread in place", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const other = await appendComment(served, "An earlier thread.");
  const selected = await appendComment(served, "The selected thread.");
  for (let i = 0; i < 14; i += 1) {
    await appendAgentReply(served, selected, `Selected answer ${i}. `.repeat(5));
  }
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const view = await openPanelThread(page, selected);
  const lastSelected = view.locator(".lf-msg").last();
  await lastSelected.scrollIntoViewIfNeeded();
  await rendered(page);
  const before = await lastSelected.evaluate((el) => el.getBoundingClientRect().top);

  await appendAgentReply(served, other, "This belongs to the other thread. ".repeat(5));
  await told(page);
  await rendered(page);
  await expect(view).toBeVisible();
  expectNear(
    await lastSelected.evaluate((el) => el.getBoundingClientRect().top),
    before,
    2,
  );
});

test("live revision retains the runtime favicon", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.baseUrl);
  await page.evaluate(() => {
    (window as ChromeTestWindow).__lfFavicon = document.querySelector("link[rel=icon]");
  });
  await saveSource(
    served,
    page,
    LONG_PAGE.replace("<title>long</title>", "<title>second</title>"),
  );
  await expect(page).toHaveTitle("second");
  expect(
    await page.evaluate(
      () =>
        (window as ChromeTestWindow).__lfFavicon ===
        document.querySelector("link[rel=icon][data-lf-runtime]"),
    ),
  ).toBe(true);
});

test("a revised title stands alone once nothing waits on the user", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Live keys first", ONE_QUESTION));
  await openPage(page, served.baseUrl);
  await expect(page).toHaveTitle("(1) Live keys first");
  await saveSource(served, page, leafPage("Retitled", ONE_QUESTION));
  await expect(page).toHaveTitle("(1) Retitled");
  expect(await chromeContracts.call("pageName", page)).toBe("Retitled");
  await page.locator("#go-no .lf-pick").click();
  await expect(page.locator("#go-no")).toHaveAttribute("selected", "");
  await expect(page).toHaveTitle("Retitled");
});

test("a title a page script writes stands behind the count", async ({
  page,
  serve,
}) => {
  const served = await serve(leafPage("Live keys first", ONE_QUESTION));
  await openPage(page, served.baseUrl);
  await expect(page).toHaveTitle("(1) Live keys first");
  await page.evaluate(() => {
    document.title = "Scripted";
  });
  await expect(page).toHaveTitle("(1) Scripted");
  expect(await chromeContracts.call("pageName", page)).toBe("Scripted");
  await page.evaluate(() => {
    document.title += " *";
  });
  await expect(page).toHaveTitle("(1) Scripted *");
  await page.locator("#go-no .lf-pick").click();
  await expect(page.locator("#go-no")).toHaveAttribute("selected", "");
  await expect(page).toHaveTitle("Scripted *");
  for (const title of ["One", "Two", "One"]) {
    await page.evaluate((t) => {
      document.title = t;
    }, title);
  }
  await undo(page);
  await expect(page.locator("#go-no")).not.toHaveAttribute("selected", "");
  await expect(page).toHaveTitle("(1) One");
  expect(await chromeContracts.call("pageName", page)).toBe("One");
  await page.evaluate(() => {
    document.title = "One";
  });
  await expect(page).toHaveTitle("(1) One");
});

for (const scheme of ["light", "dark"] as const) {
  test(`a margin reply stands on its card's face (${scheme})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    await appendComment(served, "Keep the first paragraph.", {
      anchor: { element: "p0" },
    });
    const page = await openPage(
      await browser.newPage({ colorScheme: scheme }),
      served.url,
    );
    await resized(page, 1440, 900);
    await page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click();
    const preview = page.locator(".lf-margin-preview");
    const face = preview.locator(".lf-margin-preview-card");
    const thread = preview.locator(".lf-page-thread");
    const surround = thread.locator(".lf-thread-reply");
    const reply = textField(preview, { name: "Reply", exact: true });
    await expect(reply).toBeVisible();

    for (const state of ["resting", "editing", "outside"] as const) {
      if (state === "editing") {
        await reply.click();
        await expect(reply).toBeFocused();
      } else if (state === "outside") {
        await preview.getByRole("button", { name: "Close thread card" }).focus();
      }
      const alpha = await face.evaluate((node) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const paint = canvas.getContext("2d")!;
        paint.fillStyle = getComputedStyle(node).backgroundColor;
        paint.fillRect(0, 0, 1, 1);
        return paint.getImageData(0, 0, 1, 1).data[3];
      });
      expect(alpha, `${scheme}/${state}`).toBe(255);
      for (const part of [thread, surround]) {
        await expect(part).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      }
    }
  });
}

test("a compact comment keeps no room for Send under a mouse", async ({
  page,
  serve,
}) => {
  await openPage(
    page,
    (
      await serve(
        leafPage("Compact comment", '<p id="passage">A passage to comment on.</p>'),
      )
    ).url,
  );
  await resized(page, 346, 900);
  await page.locator("#passage").click({ modifiers: ["Alt"] });
  const field = page.locator(".lf-response-control");
  await expect(field).toBeFocused();
  const restingBox = async () => {
    await rendered(page);
    await expect
      .poll(() => evaluateProbe<boolean>(page, "restingIn", ".lf-anchored-comment-box"))
      .toBe(true);
    return (await field.boundingBox())!;
  };
  await page.keyboard.insertText("this is a nice feature; is it in leaf, or you");
  const before = await restingBox();
  await page.keyboard.press("Space");
  const after = await restingBox();
  expectNear(after.height, before.height, 1);
  expectNear(after.y, before.y, 1);
  const insets = await field.evaluate((el) => {
    const s = getComputedStyle(el);
    return [
      parseFloat(s.borderInlineStartWidth) + parseFloat(s.paddingInlineStart),
      parseFloat(s.borderInlineEndWidth) +
        parseFloat(s.paddingInlineEnd) +
        (parseFloat(s.getPropertyValue("--lf-field-end-room")) || 0),
    ] as const;
  });
  expectNear(insets[1], insets[0], 0.1);
});

test("entering and leaving a floating comment box restyles only the chrome", async ({
  page,
  serve,
}) => {
  const { root, whole } = await openSixHundredParagraphs(
    page,
    serve,
    "Floating editor",
  );
  await page.locator("#p1").click({ modifiers: ["Alt"] });
  const field = page.locator(".lf-response-control");
  await expect(field).toBeFocused();
  await expect(root).toHaveAttribute("data-lf-floating-editor", "");
  const leaving = await maxRestyled(page, () => page.keyboard.press("Tab"));
  await expect(field).not.toBeFocused();
  await expect(root).not.toHaveAttribute("data-lf-floating-editor", "");
  const entering = await maxRestyled(page, () => field.click());
  await expect(root).toHaveAttribute("data-lf-floating-editor", "");
  expect(
    Math.max(leaving, entering),
    JSON.stringify({ leaving, entering, whole }),
  ).toBeLessThan(whole / 4);
});

test("opening and closing page search restyles only the chrome", async ({
  page,
  serve,
}) => {
  const { whole } = await openSixHundredParagraphs(page, serve, "Search");
  const field = page.getByRole("searchbox", { name: "Search page text" });
  const opening = await maxRestyled(page, () => page.keyboard.press("/"));
  await expect(field).toBeFocused();
  const closing = await maxRestyled(page, () => page.keyboard.press("Escape"));
  await expect(field).toBeHidden();
  expect(
    Math.max(opening, closing),
    JSON.stringify({ opening, closing, whole }),
  ).toBeLessThan(whole / 4);
});

test("hiding and showing annotations restyles only the chrome", async ({
  page,
  serve,
}) => {
  const { whole } = await openSixHundredParagraphs(page, serve, "Notes");
  const chrome = page.locator(CHROME_ROOT);
  await page.keyboard.press("g");
  const hiding = await maxRestyled(page, () => page.keyboard.press("Shift+H"));
  await expect(chrome).toHaveAttribute("data-lf-annotations-hidden", "");
  await page.keyboard.press("g");
  const showing = await maxRestyled(page, () => page.keyboard.press("Shift+H"));
  await expect(chrome).not.toHaveAttribute("data-lf-annotations-hidden", "");
  expect(
    Math.max(hiding, showing),
    JSON.stringify({ hiding, showing, whole }),
  ).toBeLessThan(whole / 4);
});

test("a page mode restyles only what the pointer is over", async ({ page, serve }) => {
  const paragraphs = Array.from(
    { length: 600 },
    (_, i) => `<p>Paragraph ${i} of the section.</p>`,
  ).join("");
  await openPage(
    page,
    (
      await serve(
        leafPage(
          "Arming",
          `<style>html { touch-action: auto !important; }</style><h1>Page</h1><section id="section">${paragraphs}</section>`,
        ),
      )
    ).url,
  );
  const root = page.locator("html");
  const aimed = page.locator("[data-lf-aimed]");
  const whole = await maxRestyled(page, () =>
    root.evaluate((html) => html.style.setProperty("--lf-test-probe", "1")),
  );
  const words = page.locator("#section p").nth(3);
  const box = (await words.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);

  const moves: Record<string, number> = {};
  moves["alt down"] = await maxRestyled(page, () => page.keyboard.down("Alt"));
  await expect(aimed).toHaveId("section");
  await expect(words).toHaveCSS("cursor", "pointer");
  moves["alt up"] = await maxRestyled(page, () => page.keyboard.up("Alt"));
  await expect(aimed).toHaveCount(0);
  moves["picker open"] = await maxRestyled(page, () => page.keyboard.press("s"));
  moves["picker aim"] = await maxRestyled(page, () =>
    page.mouse.move(box.x + 21, box.y + box.height / 2),
  );
  await expect(aimed).toHaveId("section");
  moves["picker close"] = await maxRestyled(page, () => page.keyboard.press("Escape"));
  moves["design mode in"] = await maxRestyled(page, () => page.keyboard.press("l"));
  await expectDesignMode(page);
  moves["design mode out"] = await maxRestyled(page, () =>
    page.keyboard.press("Escape"),
  );
  await expectDesignMode(page, false);
  moves["draw mode in"] = await maxRestyled(page, () => page.keyboard.press("w"));
  await expect(words).toHaveCSS("cursor", "crosshair");
  moves["draw mode out"] = await maxRestyled(page, () => page.keyboard.press("Escape"));
  await expect(root).not.toHaveAttribute("data-lf-draw-mode", "");

  const capture = await panelControl(page, "command:capture.area.open");
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await capture.focus();
  // Capture area has no key, so its press in the Leaf menu also closes the menu, whose
  // own elements restyle in the same pass as the mode's.
  const menu = await capture.evaluate(
    (el) => el.closest(".lf-floating-panel")!.querySelectorAll("*").length,
  );
  const captureIn = await maxRestyled(page, () => page.keyboard.press("Enter"));
  await expect(root).toHaveAttribute("data-lf-capture-area", "");
  await expect(words).toHaveCSS("cursor", "crosshair");
  moves["capture area out"] = await maxRestyled(page, () =>
    page.keyboard.press("Escape"),
  );
  await expect(root).not.toHaveAttribute("data-lf-capture-area", "");
  const counts = JSON.stringify({ ...moves, captureIn, menu, whole });
  expect(Math.max(...Object.values(moves)), counts).toBeLessThan(whole / 4);
  expect(captureIn, counts).toBeLessThan(whole / 4 + menu);
});

test.describe("restyle scaling without shift cameras", () => {
  test.use({ watchShifts: false });

  test("holding Alt over an article restyles none of the sections in it", async ({
    page,
    serve,
  }) => {
    const restyled = async (sections: number) => {
      const body =
        '<article id="doc"><h1>Sections</h1><p>Words standing in the article itself.</p>' +
        Array.from(
          { length: sections },
          (_, i) =>
            `<section id="s${i + 1}"><h2>Section ${i + 1}</h2><p>Some words about section ${i + 1}.</p></section>`,
        ).join("") +
        "</article>";
      await openPage(page, (await serve(leafPage("Sections", body))).url);
      const aimed = page.locator("[data-lf-aimed]");
      const box = (await page.locator("#doc > p").boundingBox())!;
      await page.mouse.move(box.x + 20, box.y + box.height / 2);
      await rendered(page);
      const down = await restyleCounts(page, async () => {
        await page.keyboard.down("Alt");
        await rendered(page);
      });
      await expect(aimed).toHaveId("doc");
      const up = await restyleCounts(page, async () => {
        await page.keyboard.up("Alt");
        await rendered(page);
      });
      await expect(aimed).toHaveCount(0);
      return { down: sumCounts(down), up: sumCounts(up) };
    };

    const short = await restyled(8);
    const long = await restyled(48);
    expect(long.down - short.down, JSON.stringify({ short, long })).toBeLessThan(10);
    expect(long.up - short.up, JSON.stringify({ short, long })).toBeLessThan(10);
  });

  test("a focus move near a long page's end restyles what focus marks", async ({
    page,
    serve,
  }) => {
    const restyled = async (sections: number) => {
      const body =
        "<h1>Sections</h1>" +
        Array.from(
          { length: sections },
          (_, i) =>
            `<section id="s${i + 1}"><h2>Section ${i + 1}</h2><p>Some words about section ${i + 1}.</p>` +
            `<p>More words with a <a id="a${i + 1}" href="#s1">link</a>.</p></section>`,
        ).join("");
      await openPage(page, (await serve(leafPage("Sections", body))).url);
      await page.locator(`#a${sections}`).focus();
      await rendered(page);
      const counts = await restyleCounts(page, async () => {
        await page.keyboard.press("Shift+Tab");
        await rendered(page);
      });
      await expect(page.locator(`#a${sections - 1}`)).toBeFocused();
      return sumCounts(counts);
    };

    const short = await restyled(8);
    const long = await restyled(48);
    expect(long - short, JSON.stringify({ short, long })).toBeLessThan(10);
  });

  test("entering the column or Go-to restyles no cell or link it passes", async ({
    page,
    serve,
  }) => {
    const restyled = async (rows: number) => {
      const names = Array.from(
        { length: rows },
        (_, r) =>
          `<tr><th scope="row"><code>name-${r}</code></th><td>${r} days</td>` +
          `<td>Words about <a href="#rows">row ${r}</a>.</td></tr>`,
      ).join("");
      await openPage(
        page,
        (
          await serve(
            leafPage(
              "Table",
              '<h1>Table</h1><p><a id="first" href="#rows">A link</a>.</p>' +
                `<table id="rows"><thead><tr><th>Name</th><th>Age</th><th>Notes</th></tr></thead><tbody>${names}</tbody></table>`,
            ),
          )
        ).url,
      );
      const entering = await restyleCounts(page, async () => {
        await page.locator("#first").focus();
        await rendered(page);
      });
      await expect(page.locator("main:focus-within")).toHaveCount(1);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await expect(page.locator("main:focus-within")).toHaveCount(0);
      await rendered(page);
      const arming = await restyleCounts(page, async () => {
        await page.keyboard.press("g");
        await rendered(page);
      });
      await expect(page.locator("body")).toHaveAttribute("data-lf-go-to-active", "");
      return { entering: sumCounts(entering), goTo: sumCounts(arming) };
    };

    const short = await restyled(20);
    const long = await restyled(120);
    expect(
      long.entering - short.entering,
      JSON.stringify({ short, long }),
    ).toBeLessThan(10);
    expect(long.goTo - short.goTo, JSON.stringify({ short, long })).toBeLessThan(10);
  });

  // The margin's rows are siblings, and Chromium restyles every child of a parent it has
  // evaluated an `:nth-child()` for; focus marks every ancestor of where it lands. Neither
  // may reach the rest of the page.
  test("sending a comment and resolving it restyle only what they change", async ({
    page,
    serve,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const restyled = async (sections: number) => {
      const body = Array.from(
        { length: sections },
        (_, i) =>
          `<section id="s${i + 1}"><h2>Section ${i + 1}</h2><p id="p${i + 1}">Some words about section ${i + 1}.</p>` +
          `<lf-group id="q${i + 1}" label="Question ${i + 1}"><h3 id="q${i + 1}-h">Question ${i + 1}</h3><lf-options id="o${i + 1}">` +
          `<lf-option id="o${i + 1}-1">One</lf-option><lf-option id="o${i + 1}-2">Two</lf-option></lf-options></lf-group></section>`,
      ).join("");
      await openPage(
        page,
        (await serve(leafPage("Questions", `<article>${body}</article>`))).url,
      );
      await page.locator("#p1").evaluate((el) => {
        getSelection()!.setBaseAndExtent(el.firstChild!, 0, el.firstChild!, 10);
      });
      await page.keyboard.press("c");
      await writeField(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "Why this section?",
      );
      await rendered(page);
      const resolve = page.locator(".lf-margin-preview .lf-resolve");
      const counts = { send: 0, resolve: 0 };
      // A read of the send's own news would draw the thread a second time.
      await holdRoutes(page, "**/api/state*", async () => {
        counts.send = sumCounts(
          await restyleCounts(page, async () => {
            await sending(page, "the comment", () =>
              page.keyboard.press("ControlOrMeta+Enter"),
            );
            await expect(resolve).toBeVisible();
            await rendered(page);
          }),
        );
        counts.resolve = sumCounts(
          await restyleCounts(page, async () => {
            await sending(page, "the resolve", () => resolve.click());
            await rendered(page);
            await page.keyboard.press("Tab");
            await rendered(page);
          }),
        );
      });
      await expect(page.locator("#o1-1 .lf-pick")).toBeFocused();
      return counts;
    };

    const short = await restyled(4);
    const long = await restyled(24);
    expect(long.send - short.send, JSON.stringify({ short, long })).toBeLessThan(10);
    expect(long.resolve - short.resolve, JSON.stringify({ short, long })).toBeLessThan(
      10,
    );
  });
});

const BANDED_PAGE = leafPage(
  "Bands",
  Array.from(
    { length: 12 },
    (_, i) =>
      `<section id="band-${i}" style="min-height: 420px"><h2>Location ${i}</h2><p>Body ${i}</p></section>`,
  ).join(""),
);

test("a list's band names the group passing under it and stands clear of the row walked to", async ({
  page,
  serve,
}) => {
  const served = await serve(BANDED_PAGE, {
    events: Array.from({ length: 12 }, (_, i) => ({
      kind: "comment",
      author: "user" as const,
      revision: 1,
      text: `Band note ${i}`,
      anchor: { element: `band-${i}` },
    })),
  });
  await openPage(page, served.url);
  await resized(page, 1000, 480);
  const lists = [
    {
      name: "Threads",
      open: () => openThreads(page),
      list: panelView("threads"),
      row: ".lf-fp-thread",
    },
    {
      name: "Page Map",
      open: async () => {
        await page.keyboard.press("g");
        await page.keyboard.press("Shift+p");
      },
      list: ".lf-page-map-list",
      row: ".lf-page-map-action",
    },
    {
      name: "command reference",
      open: () => page.keyboard.press("?"),
      list: ".lf-command-reference-results",
      row: ".lf-command-reference-row",
    },
  ];
  for (const { name, open, list: selector, row } of lists) {
    await test.step(name, async () => {
      await open();
      const list = page.locator(selector);
      await expect(list).toBeVisible();
      await list.evaluate((el) => {
        el.scrollTop = 160;
      });
      await rendered(page);
      const stands = await list.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const band = (el.getRootNode() as Document | ShadowRoot)
          .elementFromPoint(box.left + box.width / 2, box.top + 2)
          ?.closest(".lf-rows-head")
          ?.getBoundingClientRect();
        return band
          ? {
              top: band.top - box.top,
              left: band.left - box.left,
              right: band.right - (box.left + el.clientWidth),
            }
          : null;
      });
      expect(stands, "no band stands at the top of the scrolled list").not.toBeNull();
      expectNear(stands!.top, 0, 1);
      expectNear(stands!.left, 0, 1);
      expectNear(stands!.right, 0, 1);

      // Up from a row the window shows, past the list's top, to the first.
      await list.locator(row).nth(3).focus();
      for (let step = 0; step < 3; step += 1) {
        await page.keyboard.press("ArrowUp");
        await rendered(page);
        const under = await list.evaluate((el) => {
          const root = el.getRootNode() as Document | ShadowRoot;
          const at = root.activeElement!;
          const { left, top, width } = at.getBoundingClientRect();
          const band = root
            .elementFromPoint(left + width / 2, top + 1)
            ?.closest(".lf-rows-head");
          return band ? `${at.textContent} under ${band.textContent}` : null;
        });
        expect(under).toBeNull();
      }
      for (let step = 0; step < 3; step += 1) await page.keyboard.press("Escape");
      await expect(list).toBeHidden();
      await panelSettled(page, false);
    });
  }
});

test(
  "a page's rules for its body leave the chrome as it was",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const styled = LONG_PAGE.replace(
      "</head>",
      "<style>body { position: relative; top: 24px; left: 16px; text-align: center;" +
        " text-indent: 3em; text-shadow: 1px 1px red; letter-spacing: 0.2em; }" +
        " body > :last-child { border: 6px solid red; margin: 3rem; }</style></head>",
    );
    expect(styled).not.toBe(LONG_PAGE);
    const chrome = async (source: string) => {
      const served = await serve(source);
      await appendComment(served, "Beside its paragraph.", {
        anchor: { element: "p2" },
      });
      await openPage(page, served.url);
      await expect(
        page.locator('[data-lf-margin-for="p2"] .lf-margin-marker'),
      ).toBeVisible();
      return page.evaluate(() => {
        const box = (at: string) => document.querySelector(at)!.getBoundingClientRect();
        const placeholder = ".lf-floating-panel .lf-compose-placeholder-words";
        const marker = box('[data-lf-margin-for="p2"] .lf-margin-marker');
        const paragraph = box("#p2");
        const words = box(placeholder);
        const face = getComputedStyle(document.querySelector(placeholder)!);
        return {
          marker: [marker.left - paragraph.left, marker.top - paragraph.top].map(
            Math.round,
          ),
          words: [words.x - paragraph.left, words.y, words.width].map(Math.round),
          face: [face.textAlign, face.textIndent, face.textShadow, face.letterSpacing],
        };
      });
    };
    expect(await chrome(styled)).toEqual(await chrome(LONG_PAGE));
  },
);

test(
  "a scrolling draft shows the caret's row with the padding beside it",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await openPage(page, (await serve(LONG_PAGE)).url);
    const field = await pageComment(page);
    await writeField(
      field,
      Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n"),
    );
    await rendered(page);
    const hidden = () =>
      field.evaluate((box) => ({
        above: box.scrollTop,
        below: box.scrollHeight - box.clientHeight - box.scrollTop,
      }));
    expect((await hidden()).above).toBeGreaterThan(40);
    for (const key of ["Shift+Enter", "w"]) {
      await page.keyboard.press(key);
      await rendered(page);
      expect((await hidden()).below, key).toBeLessThan(1);
    }
    await page.keyboard.press("ControlOrMeta+Home");
    await rendered(page);
    expect((await hidden()).above).toBeLessThan(1);
  },
);

/** The words of the draft in `field`, row by row as it draws them, with where each row
 *  stands in the box. */
const wordRows = (field: Locator) =>
  field.evaluate((box) => {
    const content = (window as ChromeTestWindow)
      .__lfRoots!.get(box)!
      .querySelector(".cm-content")!;
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    const rows: { top: number; words: string[] }[] = [];
    const { top: edge } = box.getBoundingClientRect();
    for (let node = walker.nextNode() as Text | null; node;) {
      for (const word of node.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        const top = Math.round(range.getClientRects()[0]!.top - edge);
        const row = rows.find((r) => Math.abs(r.top - top) < 4);
        if (row) row.words.push(word[0]);
        else rows.push({ top, words: [word[0]] });
      }
      node = walker.nextNode() as Text | null;
    }
    return rows;
  });

test(
  "a space or a new line at a draft's end moves no word above it",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const field = await openKeepRootsDraft(page, serve);
    const words =
      "great, let's go with the more square form. I don't have a strong view of which one is better, and the other parts of this thread can wait until later".split(
        " ",
      );
    for (let end = 6; end <= 20; end += 1) {
      const draft = words.slice(0, end).join(" ");
      await writeField(field, draft);
      const rows = await wordRows(field);
      expect(rows.flatMap((row) => row.words)).toEqual(words.slice(0, end));
      await page.keyboard.press("Space");
      expect(await wordRows(field), draft).toEqual(rows);
    }

    await writeField(field, words.join(" "));
    await panelSettled(page, false);
    const full = await wordRows(field);
    expect(full.length).toBeGreaterThan(1);
    await page.keyboard.press("Shift+Enter");
    await panelSettled(page, false);
    const opened = await wordRows(field);
    const openedBox = await field.boundingBox();
    expect(opened.map((row) => row.words)).toEqual(full.map((row) => row.words));
    await page.keyboard.type("S");
    await panelSettled(page, false);
    expect((await wordRows(field)).slice(0, full.length)).toEqual(opened);
    expect(await field.boundingBox()).toEqual(openedBox);
  },
);

test("a message wears the same type on its card as in the panel", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const id = await appendComment(served, "Which detail should we keep?", {
    anchor: { element: "p0" },
  });
  await appendAgentReply(
    served,
    id,
    "**Keep the evidence.** Explain how it was measured.",
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const faces = (thread: Locator) =>
    thread.locator(".lf-msg").evaluateAll((messages) =>
      messages.map((message) =>
        [".lf-msg-body", ":scope > .lf-msg-head b", ".lf-msg-meta"].map((part) => {
          const node = message.querySelector(part);
          if (!node) return null;
          const s = getComputedStyle(node);
          return [s.fontFamily, s.fontSize, s.fontWeight, s.lineHeight, s.color];
        }),
      ),
    );
  await page.locator('[data-lf-margin-for="p0"] .lf-margin-marker').click();
  const card = page.locator(".lf-margin-preview .lf-page-thread");
  await expect(card.locator(".lf-msg")).toHaveCount(2);
  const anchored = await faces(card);
  expect(anchored.flat().filter(Boolean).length).toBeGreaterThanOrEqual(4);
  expect(await faces(await openPanelThread(page, id))).toEqual(anchored);
});

test(
  "writing in a comment box over the window foot moves no words",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const deepBand = LONG_PAGE.replace(
      "</head>",
      "<style>:root { --lf-landing-room: 40px; }</style></head>",
    );
    expect(deepBand).not.toBe(LONG_PAGE);
    await page.addInitScript(KEEP_ROOTS);
    await openPage(page, (await serve(deepBand)).url);
    await resized(page, 1512, 860);
    const words = page.locator("#p40");
    await words.evaluate((n) => scrollBy(0, n.getBoundingClientRect().top - 740));
    await rendered(page);
    await words.click({ modifiers: ["Alt"], position: { x: 40, y: 8 } });
    const field = page.locator(".lf-response-control");
    await expect(field).toBeFocused();
    await rendered(page);
    const scrolled = await page.evaluate(() => scrollY);
    await page.keyboard.type("Fine");
    await rendered(page);
    expect(await page.evaluate(() => scrollY)).toBe(scrolled);
    const { bottom } = await readCaretMetrics(field);
    expect(bottom).toBeGreaterThan((await landing.call("band", page)).bottom);
  },
);

for (const surface of ["anchored-comment-box", "card", "panel"] as const) {
  test(
    `a press in a box the chrome holds leaves the page still (${surface})`,
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const served = await serve(LONG_PAGE);
      if (surface === "card") {
        await appendComment(served, "A thread on the page's middle.", {
          anchor: { element: "p40" },
        });
      }
      await openPage(page, served.url);
      const words = page.locator("#p40");
      await words.evaluate((n) => scrollBy(0, n.getBoundingClientRect().top - 300));
      await rendered(page);
      let box: Locator;
      if (surface === "anchored-comment-box") {
        await words.click({ modifiers: ["Alt"], position: { x: 40, y: 8 } });
        box = page.locator(".lf-response-control");
      } else if (surface === "card") {
        await page.locator('[data-lf-margin-for="p40"] .lf-margin-marker').click();
        box = page.locator(".lf-margin-preview .lf-thread-reply leaf-text");
      } else {
        box = await pageComment(page);
      }
      await writeField(box, "Words to press among, then drift a pixel.");
      await rendered(page);
      const scrolled = await page.evaluate(() => scrollY);
      expect(scrolled).toBeGreaterThan(await page.evaluate(() => innerHeight));
      const at = (await box.boundingBox())!;
      const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 1, y);
      // A timer the page sets after the drift runs after every interval of a shorter or
      // equal delay that the drift's handler set (HTML, "timer initialisation steps"),
      // as CodeMirror's drag scroll is.
      expect(
        await page.evaluate(
          () => new Promise<number>((done) => setTimeout(() => done(scrollY), 250)),
        ),
      ).toBe(scrolled);
      // Dragged on to the window's foot, the selection still scrolls nothing.
      await page.mouse.move(x + 1, (await page.evaluate(() => innerHeight)) - 2);
      const afterFoot = await page.evaluate(
        () => new Promise<number>((done) => setTimeout(() => done(scrollY), 250)),
      );
      await page.mouse.up();
      expect(afterFoot).toBe(scrolled);
    },
  );
}

test(
  "more room for a draft at the page's end leaves the page still",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await page.addInitScript(KEEP_ROOTS);
    await openPage(page, (await serve(LONG_PAGE)).url);
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await rendered(page);
    const box = await pageComment(page);
    await writeField(
      box,
      "A draft long enough to wrap over several lines of the field. ".repeat(6),
    );
    await rendered(page);
    const scrolled = await page.evaluate(() => scrollY);
    const contentHeight = () =>
      box.evaluate(
        (el) =>
          (
            (window as ChromeTestWindow)
              .__lfRoots!.get(el)!
              .querySelector(".cm-content") as HTMLElement
          ).offsetHeight,
      );
    const tall = await contentHeight();
    await page.getByRole("button", { name: "Widen panel", exact: true }).click();
    await panelSettled(page, false);
    await rendered(page);
    expect(await contentHeight()).toBeLessThan(tall);
    expect(await page.evaluate(() => scrollY)).toBe(scrolled);
  },
);

test(
  "a caret is drawn at a line's end and after a list bullet",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await page.addInitScript(KEEP_ROOTS);
    await openPage(
      page,
      (
        await serve(
          leafPage("Compact comment", '<p id="passage">A passage to comment on.</p>'),
        )
      ).url,
    );
    await resized(page, 1440, 900);
    await page.locator("#passage").click({ modifiers: ["Alt"] });
    const field = page.locator(".lf-response-control");
    await expect(field).toBeFocused();

    await test.step("a caret at a line's end paints inside the field", async () => {
      const box = page.locator(".lf-anchored-comment-box .lf-compose-field");
      const least = (await box.boundingBox())!;
      await page.keyboard.insertText(
        "it's not really a feed as much as a list? I see a feed as a stream of" +
          " things that keep arriving while a list is something you work down",
      );
      await rendered(page);
      const wrapped = (await box.boundingBox())!;
      const firstLine = await field.evaluate((el) => {
        const line = (window as ChromeTestWindow)
          .__lfRoots!.get(el)!
          .querySelector(".cm-line")!;
        const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        const word = document.createRange();
        const words: string[] = [];
        let top: number | null = null;
        for (let text = texts.nextNode(); text; text = texts.nextNode()) {
          for (const match of (text as Text).data.matchAll(/\S+/g)) {
            word.setStart(text, match.index);
            word.setEnd(text, match.index + match[0].length);
            top ??= word.getBoundingClientRect().top;
            if (word.getBoundingClientRect().top > top + 1) return words.join(" ");
            words.push(match[0]);
          }
        }
        return null;
      });
      expect(firstLine).toBeTruthy();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.insertText(firstLine!);
      await page.waitForFunction(
        (h) =>
          document
            .querySelector(".lf-anchored-comment-box .lf-compose-field")!
            .getBoundingClientRect().height < h,
        least.height + 0.5,
      );
      const oneLine = (await box.boundingBox())!;
      expect(oneLine.width).toBeGreaterThan(least.width);
      expect(oneLine.width).toBeLessThanOrEqual(wrapped.width);
      await page.keyboard.press("Shift+Enter");
      await rendered(page);
      await page.keyboard.press("Backspace");
      await rendered(page);
      const { room, hang, space } = await readCaretMetrics(field);
      expect(room).toBeGreaterThanOrEqual(1);
      // Firefox paints the caret after a space that hangs past a full line, though a
      // range there reads as standing at the line's end, so this reads the room itself.
      expect(hang, "room for a space and the caret").toBeGreaterThanOrEqual(space + 1);
    });

    await test.step("the caret after a list bullet is drawn", async () => {
      await pressKeys(page, "ControlOrMeta+a", "Backspace");
      await expect(field).toHaveJSProperty("value", "");
      await page.keyboard.type("- one");
      await page.keyboard.press("Shift+Enter");
      await expect(field).toHaveJSProperty("value", "- one\n- ");
      await rendered(page);
      let [caret, words] = (await readCaretMetrics(field)).ink;
      expect(caret).toBe(words);
      await pressKeys(page, "ArrowLeft", "ArrowRight");
      await rendered(page);
      [caret, words] = (await readCaretMetrics(field)).ink;
      expect(caret).toBe(words);
    });
  },
);

// A rewrite keeps the least room at its lines' end of any comment box.
test(
  "a table too wide for a rewrite doesn't scroll it sideways",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(leafPage("Wide table", "<p>A passage.</p>"));
    const thread = await appendComment(served, "A few words.");
    await openPage(page, served.url);
    const view = await openPanelThread(page, thread);
    await view.locator(".lf-msg-text").dblclick();
    const rewrite = view.locator(".lf-msg-editor leaf-text");
    await expect(rewrite).toBeFocused();
    const row = `| ${Array(9).fill("internationalization").join(" | ")} |`;
    await writeField(rewrite, `${row}\n${"|---".repeat(9)}|\n${row}`);
    await rendered(page);
    expect(await rewrite.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  },
);

for (const [touch, threadCount] of [
  [false, 1],
  [true, 2],
] as const) {
  test(`page thread dismiss and resolve share the metadata row (touch=${touch}, threads=${threadCount})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    for (let i = 0; i < threadCount; i += 1) {
      await appendComment(served, `Comment ${i}.`, { anchor: { element: "p0" } });
    }
    const page = await openPage(
      await browser.newPage({
        viewport: { width: 1000, height: 844 },
        isMobile: touch,
        hasTouch: touch,
      }),
      served.url,
    );
    await page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').first().click();
    const preview = page.locator(".lf-margin-preview:not([hidden])");
    const resolve = preview.getByRole("button", { name: "Resolve thread" });
    const dismiss = preview.getByRole("button", { name: "Close thread card" });
    await expect(resolve).toBeVisible();
    await expect(dismiss).toBeVisible();
    expect(
      await dismiss.evaluate(
        (button) => button.closest(".lf-margin-thread-controls") !== null,
      ),
    ).toBe(true);
    const centers = await preview.evaluate((el) =>
      [".lf-margin-preview-expand", ".lf-resolve", ".lf-margin-preview-close"].map(
        (sel) => {
          const r = el.querySelector(sel)!.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        },
      ),
    );
    for (const c of centers) expectNear(c.y, centers[0]!.y, 1);
    expect(centers[0]!.x).toBeLessThan(centers[1]!.x);
    expect(centers[1]!.x).toBeLessThan(centers[2]!.x);
    if (threadCount === 2) {
      const row = await preview.evaluate((el) => {
        const actions = el.querySelector(".lf-margin-thread-controls")!;
        const box = (sel: string) => el.querySelector(sel)!.getBoundingClientRect();
        const mid = (sel: string) => {
          const r = box(sel);
          return r.y + r.height / 2;
        };
        return {
          nav: mid(".lf-margin-preview-nav"),
          actions: mid(".lf-thread-meta-actions"),
          rowBottom: actions.getBoundingClientRect().bottom,
          headTop: box(".lf-thread-transcript .lf-msg-head").top,
          navRight: box(".lf-margin-preview-nav").right,
          resolveLeft: box(".lf-resolve").left,
          overflow: actions.scrollWidth - actions.clientWidth,
        };
      });
      expectNear(row.nav, row.actions, 1);
      expect(row.headTop).toBeGreaterThanOrEqual(row.rowBottom - 0.5);
      expect(row.navRight).toBeLessThan(row.resolveLeft);
      expect(row.overflow).toBe(0);
    }
    await dismiss.focus();
    await resized(page, 1100, 844);
    await expect(dismiss).toBeFocused();
    await resolve.focus();
    await page.keyboard.press("Tab");
    await expect(dismiss).toBeFocused();
  });
}

test(
  "a phone comment field keeps its passage clear",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const page = await openPage(
      await browser.newPage(IPHONE_15),
      (await serve(PHONE_READING_PAGE)).url,
    );
    const sizes = await page.evaluate(() => {
      const found: Record<string, number> = {};
      const walk = (root: Document | ShadowRoot) => {
        for (const node of root.querySelectorAll("*")) {
          if (
            node.matches(
              "input:not([type=checkbox], [type=radio]), textarea, leaf-text, select",
            ) &&
            node.id !== "own-field"
          ) {
            const owner = (node.getRootNode() as ShadowRoot).host ?? node;
            const name = `${owner.localName}.${owner.className || ""}`;
            found[name] = Math.min(
              found[name] ?? Infinity,
              parseFloat(getComputedStyle(node).fontSize),
            );
          }
          if (node.shadowRoot) walk(node.shadowRoot);
        }
      };
      walk(document);
      return found;
    });
    expect(Object.keys(sizes).some((name) => name.includes("lf-fp-search"))).toBe(true);
    expect(Math.min(...Object.values(sizes))).toBeGreaterThanOrEqual(16);
    expect(
      await page
        .locator("#own-field")
        .evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
    ).toBe(13);

    const note = page.locator("#note");
    const shown = await note
      .locator(".lf-draft-body")
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    await note.locator(".lf-draft-body").tap();
    const editing = await note
      .locator(".lf-draft-edit")
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(shown).toBe(editing);
    expect(shown).toBeGreaterThanOrEqual(16);
    await page.keyboard.press("Escape");
    await expect(note).toBeFocused();

    await page.locator("#p6").evaluate((paragraph) => {
      document.scrollingElement!.scrollTop +=
        paragraph.getBoundingClientRect().bottom - (innerHeight - 20);
      const text = paragraph.firstChild!;
      getSelection()!.setBaseAndExtent(text, 0, text, "Paragraph 6".length);
    });
    await expect(page.locator(".lf-response-control")).toBeHidden();
    const comment = selectionField(page);
    const box = (await comment.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeLessThan(await page.evaluate(() => innerHeight));
    const beforeScroll = await page.evaluate(() => scrollY);
    await comment.tap();
    await expect(page.locator(".lf-response-control")).toBeFocused();
    const placed = await page.evaluate(() => {
      const bar = document
        .querySelector(".lf-anchored-comment-box")!
        .getBoundingClientRect();
      const words = document.createRange();
      const p6 = document.getElementById("p6")!;
      words.setStart(p6.firstChild!, 0);
      words.setEnd(p6.firstChild!, "Paragraph 6".length);
      const r = words.getBoundingClientRect();
      return {
        barTop: bar.top,
        barBottom: bar.bottom,
        wordsTop: r.top,
        wordsBottom: r.bottom,
      };
    });
    expect(await page.evaluate(() => scrollY)).toBe(beforeScroll);
    expect(
      placed.barBottom <= placed.wordsTop || placed.wordsBottom <= placed.barTop,
      JSON.stringify(placed),
    ).toBe(true);
    expect(placed.barTop).toBeGreaterThanOrEqual(0);
    expect(placed.barBottom).toBeLessThanOrEqual(
      await page.evaluate(() => innerHeight),
    );
  },
);

test("a module that awaits what comes later neither waits forever nor holds the page", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(AWAITING_PAGE)).url);
  await page.waitForFunction(() => {
    const win = window as ChromeTestWindow;
    return Boolean(win.__laterRan && win.__awaitedDefinition);
  });
});

test("code a page script writes and dresses is boxed and colored", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(LISTING_PAGE)).url);
  await page.waitForFunction(() =>
    ["in-element", "in-body", "in-fold"].every((id) => {
      const code = document.querySelector(`#${id} code`);
      let colored = 0;
      for (const [name, highlight] of CSS.highlights) {
        if (!name.startsWith("lf-syntax-")) continue;
        for (const range of highlight) {
          if (code?.contains(range.startContainer)) colored += 1;
        }
      }
      return code?.querySelectorAll("[data-lf-pre-line]").length === 2 && colored > 0;
    }),
  );
});

test("script region moves reload without leaving duplicate nodes", async ({
  page,
  serve,
}) => {
  const script =
    '<script id="page-behavior" type="module">window.pageRuns = (window.pageRuns || 0) + 1;</script>';
  const source = leafPage("Script lifetime", '<p id="words">Original words.</p>');
  const main = source.replace("</main>", `${script}</main>`);
  const tail = source.replace("</body>", `${script}</body>`);
  const served = await serve(source.replace("</head>", `${script}</head>`));
  await openPage(page, served.baseUrl);
  let origin = await page.evaluate(() => performance.timeOrigin);
  for (const [revision, html, reloads] of [
    [2, main, true],
    [3, main.replace(script, `<div>${script}</div>`), false],
    [4, tail, false],
    [5, tail.replace("Original words.", "Revised words."), false],
  ] as const) {
    await served.publish(revision, html, "Revise script placement or prose");
    await waitForRevision(page, revision);
    const nextOrigin = await page.evaluate(() => performance.timeOrigin);
    expect(nextOrigin !== origin, `revision ${revision}`).toBe(reloads);
    origin = nextOrigin;
    await expect(page.locator("#page-behavior")).toHaveCount(1);
    expect(await page.evaluate(() => (window as ChromeTestWindow).pageRuns)).toBe(1);
  }
  await expect(page.locator("#words")).toHaveText("Revised words.");
});

for (const mode of ["overlay", "page"] as const) {
  test(`the delivered stylesheets read exactly as their files do (${mode})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      LONG_PAGE.replace("<body>", `<body data-annotations="${mode}">`),
    );
    await openPage(page, served.url);
    const entryAttr = await page.evaluate(
      () =>
        (document.querySelector("script[data-lf-entry]") as HTMLElement).dataset[
          "lfEntry"
        ]!,
    );
    const layer = new URL(entryAttr, page.url()).href;
    const files: Record<string, string> = {};
    const names =
      mode === "overlay"
        ? ["chrome", "marks", "annotation-chrome"]
        : ["chrome", "marks"];
    for (const name of names) {
      const dir = name.startsWith("annotation-")
        ? "runtime/annotations/annotation-overlay"
        : "runtime";
      const answer = await page.request.get(new URL(`${dir}/${name}.css`, layer).href);
      expect(answer.ok(), String(answer.status())).toBe(true);
      files[name] = await answer.text();
    }
    const restyle = await page.request.get(new URL("chrome.css", layer).href);
    expect(restyle.ok(), String(restyle.status())).toBe(true);
    files["chrome"] += await restyle.text();

    const readings = await chromeContracts.call("deliveredSheets", page, files);
    expect(readings.adopted).toBe(true);
    expect(readings.stageAdoptsMarks).toBe(true);
    expect(readings.annotationSheets).toBe(mode === "overlay" ? 1 : 0);
    for (const [name, reading] of Object.entries(readings.sheets)) {
      expect(reading.delivered.length, name).toBeGreaterThan(0);
      expect(reading.delivered, name).toEqual(reading.file);
    }

    const sheetEntries = await page
      .locator("script[data-lf-runtime][data-lf-preload-urls]")
      .evaluate((el) => JSON.parse(el.textContent || "[]") as [string, string][]);
    expect(
      sheetEntries.filter(([kind]) => kind !== "registry").map(([sheet]) => sheet),
    ).toEqual(
      mode === "overlay" ? ["chrome", "marks", "annotations"] : ["chrome", "marks"],
    );
    expect(await page.locator("style[data-lf-annotation-theme]").count()).toBe(
      mode === "overlay" ? 1 : 0,
    );

    const mark = await page.request.get(new URL("icon.svg", layer).href);
    expect(mark.ok(), String(mark.status())).toBe(true);
  });
}

test("message Markdown reads a link scheme as the attribute resolves it", async ({
  page,
  serve,
}) => {
  const png = inlinePng([255, 0, 0]);
  const served = await serve(LONG_PAGE, { files: { [png.file]: png.bytes } });
  const root = await appendComment(
    served,
    "[press me](javascript&#58;window.leaked=true)" +
      " ![blocked *image*](javascript&#58;window.leaked=true)" +
      " beside [the page](https://example.com/?a=1&amp;b=2)" +
      " and <https://example.com/?a=1&amp;b=2>" +
      ' and ![Q&amp;A *chart* with [details](https://example.com/)](/chart.png "Sales &amp; revenue")' +
      ` and ![A **media** chart](${png.path})`,
    { anchor: { element: "p0" } },
  );
  await page.route("**/chart.png", (route) =>
    route.fulfill({ contentType: "image/png", body: png.bytes }),
  );
  await openPage(page, served.url);
  const prose = (await openPanelThread(page, root)).locator(".lf-msg-text").first();
  await expect(prose).toContainText("press me blocked image beside the page");
  expect(
    await prose.evaluate((node) =>
      [...node.querySelectorAll("a")].map((link) => link.href),
    ),
  ).toEqual(["https://example.com/?a=1&b=2", "https://example.com/?a=1&amp;b=2"]);
  await expect(prose.locator("img")).toHaveCount(2);
  await expect(prose.locator("img").first()).toHaveAttribute(
    "alt",
    "Q&A chart with details",
  );
  await expect(prose.locator("img").first()).toHaveAttribute(
    "title",
    "Sales & revenue",
  );

  const mediaButton = prose.getByRole("button", {
    name: "View image: A media chart",
    exact: true,
  });
  await expect(mediaButton.locator("img")).toHaveAttribute("alt", "A media chart");
  await mediaButton.focus();
  await page.keyboard.press("Enter");
  const viewer = page.getByRole("dialog", { name: "Image viewer" });
  await expect(viewer).toBeVisible();
  await expect(viewer.locator("img")).toHaveAttribute("alt", "A media chart");
  await page.keyboard.press("Escape");
  await expect(mediaButton).toBeFocused();
});

test("words in a threaded page element stay selectable beside threads", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const root = await appendComment(served, "Discuss this paragraph.", {
    anchor: { element: "p0" },
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await openPanelThread(page, root);
  const paragraph = page.locator("#p0");
  const rect = (await paragraph.boundingBox())!;
  await select(
    page,
    [rect.x + 2, rect.y + 8],
    [rect.x + Math.min(rect.width - 2, 250), rect.y + 8],
  );
  const selected = await page.evaluate(() => getSelection()!.toString());
  expect(selected.trim().length).toBeGreaterThan(0);
  expect(await paragraph.innerText()).toContain(selected);
  await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
  await page.keyboard.press("c");
  await expect(page.locator(".lf-anchored-comment-box-draft leaf-text")).toBeFocused();
  await expect(page.locator("#lf-anchored-comment-box-quote")).toContainText(selected);
});

for (const [label, surface, width, html] of [
  ["threads-column", "threads", 900, LONG_PAGE],
  ["threads-wide-page", "threads", 1440, WIDE_PAGE],
  [
    "question",
    "work-list",
    1440,
    LONG_PAGE.replace("</main>", `${ONE_QUESTION}</main>`),
  ],
] as const) {
  test(`an auxiliary surface stands over the page and moves none of it (${label})`, async ({
    page,
    serve,
  }) => {
    await openPage(page, (await serve(html, { comments: 2 })).url);
    await resized(page, width, 640);
    await page.evaluate(() => {
      document.scrollingElement!.scrollTop = 900;
    });
    const readShape = () =>
      page.evaluate(() => {
        const main = document.querySelector("body > main")!.getBoundingClientRect();
        const rail = document.querySelector("#rail")?.getBoundingClientRect();
        return [
          main.left,
          main.width,
          rail ? rail.left : -1,
          document.scrollingElement!.scrollTop,
          document.documentElement.scrollHeight,
          document.body.clientWidth,
        ];
      });
    const before = await readShape();
    if (surface === "work-list") await openQuestions(page);
    else await openThreads(page);
    await expect(page.locator(panelView(surface))).toBeVisible();
    expectListClose(await readShape(), before, 0.5);
    await page.locator(".lf-fp-close").click();
    await panelSettled(page, false);
    expectListClose(await readShape(), before, 0.5);
  });
}

test("a dialog a script closes stays closed", async ({ page, serve }) => {
  const png = inlinePng([255, 0, 0]);
  const served = await serve(
    leafPage(
      "Scripted close",
      `<h2>A</h2><p>Body words.</p><h2>B</h2><a id="image" href="${png.path}"><img src="${png.path}" alt="Image"></a>`,
    ),
    { files: { [png.file]: png.bytes } },
  );
  await openPage(page, served.url);
  await resized(page, 390, 760);

  const closes = async (dialog: Locator, selector: string) => {
    await expect(dialog).toBeVisible();
    await page.evaluate(
      (sel) => (document.querySelector(sel) as HTMLDialogElement).close(),
      selector,
    );
    await expect(dialog).toHaveCount(0);
  };

  await page.locator("body").focus();
  await page.keyboard.press("?");
  await closes(
    page.getByRole("dialog", { name: "Keyboard shortcuts" }),
    "#lf-command-reference",
  );
  await pressKeys(page, "g", "Shift+p");
  await closes(
    page.getByRole("dialog", { name: "Page Map", exact: true }),
    ".lf-page-map-dialog",
  );
  await page.locator("#image").click();
  await closes(page.getByRole("dialog", { name: "Image viewer" }), "#lf-media-viewer");
});

test("every dialog Leaf opens over the page stands and fades alike", async ({
  page,
  serve,
}) => {
  const served = await serve(NOTED_PAGE, { comments: 1 });
  await openPage(page, served.url);
  await resized(page, 1280, 800);
  const frameOf = async (name: string, open: () => Promise<void>) => {
    await open();
    const dialog = page.getByRole("dialog", { name, exact: true });
    await expect(dialog).toBeVisible();
    const frame = await dialog.evaluate((el) => {
      const { x, y, width } = el.getBoundingClientRect();
      const { backgroundColor, padding, border, boxShadow, transitionProperty } =
        getComputedStyle(el);
      const title = el.querySelector(".lf-dialog-title")!.getBoundingClientRect();
      return {
        ...{ x, y, width, title: [title.x, title.y] },
        ...{ backgroundColor, padding, border, boxShadow, transitionProperty },
      };
    });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    return frame;
  };
  const map = await frameOf("Page Map", () => pressKeys(page, "g", "Shift+p"));
  expect(map.transitionProperty).toContain("opacity");
  expect(await frameOf("Keyboard shortcuts", () => pressKeys(page, "?"))).toEqual(map);
  expect(
    await frameOf("About this page", async () =>
      (await panelControl(page, "about")).click(),
    ),
  ).toEqual(map);
});

test("the page paints beneath Leaf and rises only through the top layer", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(LONG_PAGE)).url);
  await resized(page, 1440, 900);
  await openThreads(page);
  const panel = page.locator(".lf-floating-panel");
  const drawnAt = (over: string) =>
    panel.evaluate((box, sel) => {
      const r = box.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit === document.querySelector(sel)
        ? "page"
        : box.contains(hit)
          ? "leaf"
          : hit?.localName;
    }, over);

  await page.evaluate(() => {
    const overlay = document.createElement("header");
    document.querySelector("main")!.after(overlay);
    overlay.id = "page-overlay";
    overlay.style.cssText =
      "position: fixed; inset: 0; z-index: 2147483647; background: rgb(255 0 0 / 0.3);";
  });
  const overlay = page.locator("#page-overlay");
  expect(await drawnAt("#page-overlay")).toBe("leaf");
  expect(await chromeContracts.call("stackLevel", overlay)).toBeLessThan(
    await chromeContracts.call("stackLevel", panel),
  );
  await overlay.evaluate((el) => el.remove());

  await page.evaluate(() => {
    const dialog = document
      .querySelector("main")!
      .appendChild(document.createElement("dialog"));
    dialog.id = "page-dialog";
    dialog.style.cssText =
      "width: 100vw; height: 100vh; max-width: none; max-height: none;";
    dialog.showModal();
  });
  const dialog = page.locator("#page-dialog");
  expect(await drawnAt("#page-dialog")).toBe("page");
  expect(await chromeContracts.call("stackLevel", dialog)).toBeGreaterThan(
    await chromeContracts.call("stackLevel", panel),
  );
  await dialog.evaluate((el) => (el as HTMLDialogElement).close());
});

test("a Page Map update keeps the row the user was on", async ({ page, serve }) => {
  const fixture = leafPage(
    "Page Map place",
    Array.from({ length: 30 }, (_, i) => `<p id="place-${i}">Target ${i}</p>`).join(""),
  );
  await openPage(page, (await serve(fixture)).url);
  await resized(page, 1280, 600);
  await chromeContracts.call(
    "offerActions",
    page,
    Object.fromEntries(
      Array.from({ length: 29 }, (_, i) => [`place-${i}`, `Action ${i}`]),
    ),
  );
  await chromeContracts.call("offerMoving", page, "Moving action", "place-29");
  await pressKeys(page, "g", "Shift+p");
  const dialog = page.getByRole("dialog", { name: "Page Map", exact: true });
  await expect(dialog).toBeVisible();
  const row = dialog.getByRole("button", { name: "Action 15", exact: true });
  await row.evaluate((node) => node.scrollIntoView({ block: "center" }));
  const top = await row.evaluate((node) => node.getBoundingClientRect().top);
  const room = await dialog
    .locator(".lf-page-map-list")
    .evaluate((list) => list.scrollHeight - list.clientHeight - list.scrollTop);
  const grown = await dialog
    .getByRole("button", { name: "Moving action", exact: true })
    .evaluate(
      (node) => node.closest(".lf-page-map-group")!.getBoundingClientRect().height,
    );
  expect(room).toBeGreaterThan(grown);

  await chromeContracts.call("offerMoving", page, "Moving action", "place-0");
  await expect(dialog.locator(".lf-page-map-action-label-word").first()).toHaveText(
    "Moving action",
  );
  expectNear(await row.evaluate((node) => node.getBoundingClientRect().top), top, 1);
});

for (const aim of ["focus", "pointer"] as const) {
  test(
    `a thread joining Page Map above the row the user is on leaves it still (${aim})`,
    { tag: aim === "focus" ? "@firefox" : [] },
    async ({ page, serve }) => {
      const fixture = leafPage(
        "Page Map focus",
        Array.from(
          { length: 30 },
          (_, i) => `<p id="place-${i}">Target ${i} of the plan.</p>`,
        ).join(""),
      );
      const served = await serve(fixture);
      for (let i = 0; i < 30; i += 1) {
        if (i !== 14) {
          await appendComment(served, `Question ${String(i).padStart(2, "0")}?`, {
            anchor: { element: `place-${i}` },
            author: "agent",
          });
        }
      }
      await openPage(page, served.url);
      await resized(page, 1280, 600);
      await pressKeys(page, "g", "Shift+p");
      const dialog = page.getByRole("dialog", {
        name: "Page Map",
        exact: true,
      });
      await expect(dialog).toBeVisible();
      const rows = dialog.locator(".lf-page-map-action");
      const row = rows.filter({ hasText: "Question 15?" });
      await row.evaluate((node) => node.scrollIntoView({ block: "center" }));
      const held = aim === "focus" ? row : dialog.getByRole("searchbox");
      await held.focus();
      if (aim === "pointer") await row.hover();
      expect(
        await rows
          .filter({ hasText: "Question 13?" })
          .evaluate(
            (node) =>
              node.getBoundingClientRect().top >
              node.closest(".lf-page-map-list")!.getBoundingClientRect().top,
          ),
      ).toBe(true);
      const top = await row.evaluate((node) => node.getBoundingClientRect().top);

      await appendComment(served, "Question 14?", {
        anchor: { element: "place-14" },
        author: "agent",
      });
      await told(page);
      await expect(rows.filter({ hasText: "Question 14?" })).toHaveCount(1);
      await rendered(page);
      await expect(held).toBeFocused();
      expectNear(
        await row.evaluate((node) => node.getBoundingClientRect().top),
        top,
        1,
      );
    },
  );
}

test("a gesture's frame unsettles the rendering until it lands", async ({
  page,
  serve,
}) => {
  await openPage(
    page,
    (await serve(leafPage("Settled", '<h1 id="h">Settled</h1><p id="p">Words.</p>')))
      .url,
  );
  const toggle = page.locator(".lf-fp-icon");
  await toggle.hover();
  await rendered(page);
  expect(await widgetPreparation.call("renderingSettled", page)).toBe(true);
  await chromeContracts.call("readOnNextClick", page);
  await toggle.click();
  expect(await chromeContracts.call("settledOnClick", page)).toBe(false);
  await rendered(page);
  await expect(page.locator(panelView("threads"))).toBeVisible();
});

test("interrupted background notice keeps the newer version", async ({
  page,
  serve,
}) => {
  await openPage(
    page,
    (await serve(leafPage("Notice order", "<h1>Notice order</h1>"))).url,
  );
  await chromeContracts.call("notify", page, [
    ["Updated to v3", true],
    ["Updated to v4", true],
    ["Saved", false],
  ]);
  await expectPanelSays(page, "Saved");
  await expectPanelSays(page, "Updated to v4");
});

for (const viewport of [null, "width=device-width, initial-scale=1"] as const) {
  test(
    `a phone starts the page and comments on a selection (viewport=${viewport ?? "default"})`,
    { tag: "@webkit" },
    async ({ browser, serve }) => {
      const source = viewport
        ? PHONE_PAGE.replace(
            "<head>",
            `<head><meta name="viewport" content="${viewport}">`,
          )
        : PHONE_PAGE;
      const served = await serve(source);
      const page = await openPage(await browser.newPage(IPHONE_15), served.url);
      expect(await page.evaluate(() => innerWidth)).toBe(page.viewportSize()!.width);
      const metas = page.locator('meta[name="viewport"]');
      await expect(metas).toHaveCount(1);
      await expect(metas).toHaveAttribute(
        "content",
        viewport ?? "width=device-width, initial-scale=1, viewport-fit=cover",
      );
      await page.locator("#p1").evaluate((paragraph) => {
        const text = paragraph.firstChild!;
        getSelection()!.setBaseAndExtent(text, 0, text, "Paragraph one".length);
      });
      const field = page.locator(".lf-response-control");
      await expect(field).toBeHidden();
      const comment = selectionField(page);
      await expect(comment).toHaveAttribute(
        "placeholder",
        "Comment on “Paragraph one”",
      );
      await expect(page.locator(PANEL)).not.toHaveAttribute("data-lf-open", /.+/);
      await expect(page.locator(".lf-fp-icon")).toBeVisible();
      const box = (await comment.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(
        await page.evaluate(() => innerWidth),
      );
      await comment.tap();
      await expect(page.locator(PANEL)).not.toHaveAttribute("data-lf-open", /.+/);
      await expect(field).toBeFocused();
      await writeField(field, "From a phone");
      await sending(page, "the comment", () =>
        page
          .locator(".lf-anchored-comment-box")
          .getByRole("button", { name: "Comment", exact: true })
          .tap(),
      );
      const comments = (await served.readEvents()).filter((e) => e.kind === "comment");
      expect(comments).toHaveLength(1);
      expect(comments[0]!["text"]).toBe("From a phone");
      expect((comments[0]!["anchor"] as { quote?: string }).quote).toBe(
        "Paragraph one",
      );
    },
  );
}

for (const [keyboard, cases] of [
  [
    "shortens the window",
    [
      [250, 0],
      [285, 0],
      [300, 0],
      [420, 0],
    ],
  ],
  [
    "stands over the page",
    [
      [250, 0],
      [285, 0],
      [300, 0],
      [420, 0],
      [250, 300],
    ],
  ],
] as const) {
  test(
    `a keyboard leaves every line of the commented words in view (${keyboard})`,
    { tag: "@webkit" },
    async ({ browser, serve }) => {
      const page = await browser.newPage(IPHONE_15);
      await page.addInitScript(OVERLAID_KEYBOARD);
      for (const [top, panned] of cases) {
        await test.step(`top=${top}, panned=${panned}`, async () => {
          const served = await serve(
            leafPage(
              "Two lines",
              `<h1>Two lines</h1><p id="words" style="position: absolute; top: ${1000 + top}px; ` +
                'inset-inline: 16px; margin: 0">The kiln held its heat through the night, ' +
                'so the second firing started warm.</p><div style="height: 3000px"></div>',
            ),
          );
          await page.setViewportSize({ width: 402, height: 714 });
          await openPage(page, served.url);
          await rendered(page);
          await page.evaluate(() => scrollTo(0, 1000));
          await rendered(page);
          const words = page.locator("#words");
          expect((await words.boundingBox())!.y).toBe(top);
          await words.evaluate((node) => getSelection()!.selectAllChildren(node));
          await selectionField(page).tap();
          const field = page.locator(".lf-anchored-comment-box leaf-text");
          await expect(field).toBeFocused();
          if (keyboard === "shortens the window") {
            await page.setViewportSize({ width: 402, height: 367 });
          } else {
            await page.evaluate((delta) => {
              scrollBy(0, delta);
              (window as ChromeTestWindow).__cover!(347);
            }, panned);
          }
          const readLines = () =>
            page.evaluate(() => {
              const range = document.createRange();
              range.selectNodeContents(document.querySelector("#words")!);
              return [...range.getClientRects()].map(({ x, y, width, height }) => ({
                foot: y + height,
                reached:
                  document.elementFromPoint(x + width / 2, y + height / 2)?.id ===
                  "words",
              }));
            });
          await expect
            .poll(async () =>
              (await readLines()).every((l) => l.reached && l.foot <= 367),
            )
            .toBe(true);
          await rendered(page);
          const stood = await readLines();
          expect(stood).toHaveLength(2);
          expect(stood.every((l) => l.reached && l.foot <= 367)).toBe(true);
          const box = (await field.boundingBox())!;
          expect(box.y).toBeGreaterThanOrEqual(0);
          expect(box.y + box.height).toBeLessThanOrEqual(367);
        });
      }
    },
  );
}

test(
  "a keyboard leaves the row or paragraph of the commented words in view",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const firing = "The second firing started warm, so it took an hour less. ";
    const served = await serve(
      leafPage(
        "Costs",
        `<h1>Costs</h1><div style="height: 1000px"></div>
<table><tbody><tr id="row"><td><strong>Clay</strong><br><small>Two bags, fetched from the
yard on the way to the studio on Monday</small></td><td>£42</td></tr>
<tr id="tall"><td>${firing.repeat(12)}</td><td style="vertical-align: bottom"><strong>£42</strong></td></tr></tbody></table>
<p id="paragraph"><strong>Glaze</strong> is next. ${firing.repeat(2)}</p>
<p id="long"><strong>Wood</strong> is last. ${firing.repeat(30)}</p>
<div style="height: 3000px"></div>`,
      ),
    );
    const page = await browser.newPage(IPHONE_15);
    await page.setViewportSize({ width: 402, height: 714 });
    await page.addInitScript(OVERLAID_KEYBOARD);
    const foot = 367;
    // Where the words stand before the keyboard is up, and where they come to rest.
    for (const [id, top, rests] of [
      ["row", 600, "whole"],
      ["paragraph", 330, "whole"],
      ["paragraph", 200, "still"],
      ["long", 600, "high"],
      ["long", 200, "still"],
      ["tall", 320, "still"],
    ] as const)
      await test.step(`${id} at ${top}`, async () => {
        const around = page.locator(`#${id}`);
        const words = around.locator("strong");
        await openPage(page, served.url);
        await words.evaluate((node, at) => {
          scrollBy(0, node.getBoundingClientRect().top - at);
          getSelection()!.selectAllChildren(node);
        }, top);
        await rendered(page);
        await selectionField(page).tap();
        const field = page.locator(".lf-anchored-comment-box leaf-text");
        await expect(field).toBeFocused();
        await page.evaluate(() => (window as ChromeTestWindow).__cover!(347));
        await expect
          .poll(async () => {
            const box = (await field.boundingBox())!;
            const quoted = (await words.boundingBox())!;
            const all = (await around.boundingBox())!;
            return {
              clear: box.y >= 0 && box.y + box.height <= quoted.y,
              words: quoted.y + quoted.height <= foot,
              rests:
                rests === "whole"
                  ? all.y + all.height < foot + 1
                  : rests === "high"
                    ? quoted.y < 100
                    : Math.abs(quoted.y - top) < 1,
            };
          })
          .toEqual({ clear: true, words: true, rests: true });
      });
  },
);

test(
  "a keyboard leaves a question's head in view, clear of the comment box",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const glazes = (id: string, names: readonly string[]) =>
      `<lf-group id="${id}"><h2>Which glaze next?</h2><lf-options id="${id}-pick">` +
      names
        .map(
          (name) =>
            `<lf-option id="${id}-${name.toLowerCase()}" label="${name}">` +
            `<strong>${name}</strong> It has been through this kiln twice.</lf-option>`,
        )
        .join("") +
      "</lf-options></lf-group>";
    const served = await serve(
      leafPage(
        "Firing",
        '<h1>Firing</h1><div style="height: 1000px"></div>' +
          glazes("tall", ["Celadon", "Tenmoku", "Shino", "Ash"]) +
          glazes("short", ["Celadon", "Tenmoku"]) +
          `<div style="height: 330px; overflow: auto">${glazes("boxed", ["Celadon", "Shino", "Ash"])}</div>` +
          '<div style="height: 3000px"></div>',
      ),
    );
    const page = await browser.newPage(IPHONE_15);
    await page.setViewportSize({ width: 402, height: 714 });
    await page.addInitScript(OVERLAID_KEYBOARD);
    for (const [id, top] of [
      ["tall", -6],
      ["tall", 12],
      ["tall", 140],
      ["tall", 600],
      ["short", 45],
      ["short", 67],
      ["boxed", 45],
    ] as const) {
      await test.step(`${id} at ${top}`, async () => {
        const question = page.locator(`#${id}`);
        const head = question.getByRole("heading");
        await openPage(page, served.url);
        await question.evaluate(
          (node, at) => scrollTo(0, scrollY + node.getBoundingClientRect().top - at),
          top,
        );
        await rendered(page);
        await question.getByRole("button", { name: /^Comment/ }).tap();
        const field = page.locator(".lf-anchored-comment-box leaf-text");
        await expect(field).toBeFocused();
        await page.evaluate(() => (window as ChromeTestWindow).__cover!(330));
        await expect
          .poll(async () => {
            const box = (await field.boundingBox())!;
            const words = (await head.boundingBox())!;
            return box.y >= 0 && box.y + box.height <= words.y && words.y < 200;
          })
          .toBe(true);
        await rendered(page);
        const scrolls = await page.evaluate(async () => {
          let heard = 0;
          const hear = () => heard++;
          document.addEventListener("scroll", hear, true);
          for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame);
          document.removeEventListener("scroll", hear, true);
          return heard;
        });
        expect(scrolls, "once placed, the page is left alone").toBe(0);
        await expect(page.locator(".lf-writing-beacon")).toBeHidden();
      });
    }
  },
);

for (const keyboard of ["shortens the window", "stands over the page"] as const) {
  test(
    `a keyboard leaves the line a link opened in view (${keyboard})`,
    { tag: "@webkit" },
    async ({ browser, isolatedSession, serve }) => {
      const notesPath = path.join(isolatedSession.dir, "notes.txt");
      fs.writeFileSync(
        notesPath,
        Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join("\n"),
        "utf8",
      );
      const served = await serve(
        leafPage(
          "Notes",
          '<h1>Notes</h1><p><a id="jump" href="#notes-file:notes:40">line 40</a></p>' +
            '<lf-file-editor id="notes-file" source="notes"></lf-file-editor><div style="height: 1000px"></div>',
        ),
        { packages: ["file-editor"] },
      );
      await runLeaf(
        ["file", "bind", served.pageDir, "notes", notesPath],
        isolatedSession.env,
      );
      const page = await openIphoneWithKeyboard(browser, served.baseUrl);
      const editor = page.getByRole("textbox", {
        name: "File contents",
        exact: true,
      });
      await expect(editor).toHaveAttribute("aria-readonly", "false");
      await page.locator("#jump").tap();
      const line = editor.locator(".cm-activeLine");
      await expect(line).toHaveText("Line 40");
      await line.tap();
      await expect(editor).toBeFocused();
      await rendered(page);
      const before = (await line.boundingBox())!;
      expect(before.y + before.height).toBeGreaterThan(367);
      if (keyboard === "shortens the window") {
        await page.setViewportSize({ width: 402, height: 367 });
      } else {
        await page.evaluate(() => (window as ChromeTestWindow).__cover!(347));
      }
      const lineHandle = (await line.elementHandle())!;
      await page.waitForFunction((el) => {
        const { left, top, bottom } = el!.getBoundingClientRect();
        return (
          bottom <= 367 &&
          el!.contains(document.elementFromPoint(left + 20, (top + bottom) / 2))
        );
      }, lineHandle);
    },
  );
}

test(
  "a long reply leaves some of its thread in view over a phone's keyboard",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(leafPage("Long reply", "<h1>Long reply</h1>"));
    const root = await appendComment(served, "What did the trustees settle?");
    for (let turn = 0; turn < 8; turn += 1) {
      await appendAgentReply(
        served,
        root,
        `Answer ${turn}. ${"They kept the form. ".repeat(8)}`,
      );
    }
    const page = await openIphoneWithKeyboard(browser, served.url);
    await openThreads(page);
    const thread = await openPanelThread(page, root);
    const field = page.locator(`${PANEL} .lf-thread-reply leaf-text`);
    // The user has read to the end, where the last answer is.
    await page
      .locator(`${PANEL} .lf-fp-view`)
      .evaluate((view) => view.scrollTo(0, view.scrollHeight));
    await rendered(page);
    await field.tap();
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(347));
    await page.keyboard.insertText(
      Array.from({ length: 16 }, (_, n) => `Line ${n + 1} of the reply.`).join("\n"),
    );
    await rendered(page);
    const [shown, reply] = await Promise.all([
      thread.boundingBox(),
      field.boundingBox(),
    ]);
    expect(reply!.y + reply!.height).toBeLessThanOrEqual(367);
    expect(reply!.y - shown!.y).toBeGreaterThan(60);

    // Turned on its side and back, the phone leaves the window moved up behind the keyboard.
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(347, 200));
    await rendered(page);
    expect((await page.locator(PANEL).boundingBox())!.y).toBeGreaterThanOrEqual(200);
    expect(await field.boundingBox()).toMatchObject({ y: reply!.y + 200 });
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(347));

    // The keyboard's Done takes focus first, then the keyboard goes.
    await field.evaluate((node) => (node as HTMLElement).blur());
    await rendered(page);
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(0));
    await rendered(page);
    await expect(thread.getByText("Answer 7.")).toBeInViewport({ ratio: 0.9 });
    // The panel goes down with the keyboard.
    drainBrowserErrors(page, { code: "moved-without-input" });
  },
);

test(
  "turning a phone leaves a draft's caret in view",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const paragraphs = Array.from(
      { length: 12 },
      (_, i) =>
        `Paragraph ${i + 1} of the letter runs on for long enough to wrap on a phone.`,
    );
    const above = [...paragraphs, ...paragraphs].map((w) => `<p>${w}</p>`).join("");
    const served = await serve(
      leafPage(
        "Letter",
        `<h1>Letter</h1>${above}<lf-draft id="letter"><pre>${paragraphs.join("\n\n")}</pre></lf-draft><div style="height: 600px"></div>`,
        { head: "<style>html { overflow-anchor: none }</style>" },
      ),
    );
    const page = await openIphoneWithKeyboard(browser, served.baseUrl);
    await page.locator("lf-draft").getByRole("button", { name: "Edit" }).tap();
    const field = page.locator("lf-draft leaf-text");
    await expect(field).toBeFocused();
    await page.touchscreen.tap(120, 340);
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(330));
    await page.keyboard.insertText("Hello");
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(230));
    await page.setViewportSize({ width: 744, height: 402 });

    const caretClear = (foot: number) =>
      field.evaluate((node, maxBottom) => {
        const { left, top, bottom } = (node as unknown as { caretBox: DOMRect })
          .caretBox;
        return (
          bottom <= maxBottom &&
          node.contains(document.elementFromPoint(left, (top + bottom) / 2))
        );
      }, foot);
    const staysClearAbove = async (foot: number) => {
      await expect.poll(() => caretClear(foot)).toBe(true);
      for (let i = 0; i < 3; i += 1) await rendered(page);
      expect(await caretClear(foot)).toBe(true);
    };

    await staysClearAbove(172);
    await rendered(page);
    expect((await page.locator(PANEL).boundingBox())!.y).toBeGreaterThanOrEqual(402);
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(330));
    await page.setViewportSize({ width: 402, height: 714 });
    await staysClearAbove(384);
  },
);

for (const keyboard of ["shortens the window", "stands over the page"] as const) {
  test(
    `shrinking a phone viewport reveals a covered anchored comment box (${keyboard})`,
    { tag: "@webkit" },
    async ({ browser, serve }) => {
      const served = await serve(
        leafPage(
          "phone shrink",
          '<h1 id="t">Phone</h1><div style="height: 120px"></div>' +
            '<section id="mid"><h2>Middle</h2><p>Target line.</p></section><div style="height: 109px"></div>' +
            '<section id="low"><h2>Lower</h2><p>Target line.</p></section><div style="height: 900px"></div>',
        ),
      );
      const page = await openIphoneWithKeyboard(browser, served.url);
      const leave = async (height: number) => {
        if (keyboard === "shortens the window") {
          await page.setViewportSize({ width: 402, height });
        } else {
          await page.evaluate(
            (covered) => (window as ChromeTestWindow).__cover!(covered),
            714 - height,
          );
        }
        await rendered(page);
      };
      const field = page.locator(".lf-anchored-comment-box leaf-text");
      const frame = page.locator(".lf-anchored-comment-box .lf-compose-field");
      const panel = page.locator(PANEL);
      const openAnchored = async (section: string) => {
        await page.locator(`#${section} p`).evaluate((paragraph) => {
          const text = paragraph.firstChild!;
          getSelection()!.setBaseAndExtent(text, 0, text, "Target line".length);
        });
        await selectionField(page).tap();
        await expect(field).toBeFocused();
      };
      const waitEditorClear = () =>
        page.waitForFunction(() => {
          const f = document.querySelector(
            ".lf-anchored-comment-box .lf-compose-field",
          );
          const p = document.querySelector(".lf-floating-panel");
          if (!f || !p) return false;
          const fr = f.getBoundingClientRect();
          const pr = p.getBoundingClientRect();
          const hit = document.elementFromPoint(
            fr.x + fr.width / 2,
            fr.y + fr.height / 2,
          );
          return (
            fr.top >= 0 &&
            fr.bottom <= Math.min(pr.top, visualViewport!.height) &&
            Boolean(hit?.closest?.(".lf-anchored-comment-box"))
          );
        });

      await openAnchored("mid");
      const beforeFlip = (await frame.boundingBox())!;
      const panelH = (await panel.boundingBox())!.height;
      expect(beforeFlip.y + beforeFlip.height).toBeGreaterThan(367 - panelH - 14);
      await leave(367);
      await waitEditorClear();
      let words = (await page.locator("#mid p").boundingBox())!;
      expect(words.y + words.height).toBeLessThanOrEqual(
        Math.min(367, (await panel.boundingBox())!.y),
      );
      expect(await page.evaluate(() => Math.round(scrollY))).toBeLessThanOrEqual(40);

      await page.keyboard.press("Escape");
      await leave(714);
      await openAnchored("low");
      const before = (await frame.boundingBox())!;
      expect(before.y + before.height).toBeGreaterThan(367 - panelH - 14);
      await leave(367);
      await waitEditorClear();
      words = (await page.locator("#low p").boundingBox())!;
      expect(words.y).toBeGreaterThanOrEqual(0);
      expect(words.y + words.height).toBeLessThanOrEqual(
        Math.min(367, (await panel.boundingBox())!.y),
      );
      await field.click();
      await page.keyboard.type("Still reachable");
      await rendered(page);

      await page.evaluate(() => window.scrollTo(0, 900));
      await rendered(page);
      expect(await page.evaluate(() => Math.round(scrollY))).toBeGreaterThanOrEqual(
        800,
      );
      await leave(714);
      expect(await page.evaluate(() => Math.round(scrollY))).toBeGreaterThanOrEqual(
        800,
      );
      await leave(367);
      await rendered(page);
      await scrollSettled(page);
      expect(await page.evaluate(() => Math.round(scrollY))).toBeGreaterThanOrEqual(
        800,
      );
      drainBrowserErrors(page, { code: "moved-without-input" });

      await pressKeys(page, "Escape", "g", "i");
      await expect(field).toBeFocused();
      await waitEditorClear();
      await sending(page, "the comment", () =>
        page.locator(".lf-anchored-comment-box .lf-compose-submit").click(),
      );
      const comments = (await served.readEvents()).filter((e) => e.kind === "comment");
      expect(comments).toHaveLength(1);
      expect(comments[0]!["text"]).toBe("Still reachable");
    },
  );
}

test(
  "the panel stands on the keyboard as it changes height",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const page = await openIphoneWithKeyboard(
      browser,
      (await serve(leafPage("Phone", "<h1>Phone</h1><p>One line.</p>"))).url,
    );
    const field = page
      .locator(".lf-floating-panel leaf-text")
      .filter({ visible: true });
    const standsOn = (height: number) =>
      expect
        .poll(async () => {
          const { y, height: tall } = (await page.locator(PANEL).boundingBox())!;
          return height - y - tall;
        })
        .toBeCloseTo(gap, 0);
    const cover = (height: number) =>
      page.evaluate((by) => (window as ChromeTestWindow).__cover!(by), height);
    const rest = (await page.locator(PANEL).boundingBox())!;
    const gap = 714 - rest.y - rest.height;
    await field.tap();
    await expect(field).toBeFocused();
    // The letters, the taller emoji, and the letters again.
    for (const height of [330, 385, 330]) {
      await cover(height);
      await standsOn(714 - height);
    }
    // The height without Safari's bar over the page, as iOS 27.2 can give it.
    await cover(230);
    await rendered(page);
    await standsOn(384);
    await cover(330);
    await page.evaluate(() => (window as ChromeTestWindow).__pinch!(1.7));
    await rendered(page);
    await standsOn(384);
    await cover(230);
    await standsOn(384);
    expect(await chromeContracts.call("heightShown", page)).toBeCloseTo(384 / 1.7, 0);
    await cover(330);
    await cover(385);
    await standsOn(329);
    await cover(330);
    await standsOn(384);
    await page.evaluate(() => (window as ChromeTestWindow).__pinch!(1));
    await page.setViewportSize({ width: 874, height: 402 });
    await cover(230);
    await standsOn(172);
    await page.setViewportSize({ width: 402, height: 714 });
    await cover(330);
    await standsOn(384);
    await cover(0);
    await standsOn(714);
  },
);

test(
  "a panel over a seat the keyboard covers stands on the keyboard",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(
      leafPage(
        "Phone",
        `<h1>Phone</h1>${"<p>One line.</p>".repeat(40)}
<footer style="position: sticky; bottom: 0"><lf-icon></lf-icon></footer>`,
      ),
    );
    const root = await appendComment(served, "Which run was that?");
    for (let turn = 0; turn < 6; turn += 1)
      await appendAgentReply(
        served,
        root,
        `Turn ${turn}. ${"It ran twice. ".repeat(12)}`,
      );
    const page = await openIphoneWithKeyboard(browser, served.url);
    await openPanelThread(page, root);
    const reply = page.locator(`${PANEL} .lf-thread-reply leaf-text`);
    const seated = (await page.locator(PANEL).boundingBox())!;
    await reply.tap();
    for (const [height, width, covered] of [
      [714, 402, 330],
      [402, 874, 284],
      [714, 402, 330],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate((by) => (window as ChromeTestWindow).__cover!(by), covered);
      await expect
        .poll(async () => {
          const { y, height: tall } = (await page.locator(PANEL).boundingBox())!;
          return y >= 0 && y + tall <= height - covered;
        })
        .toBe(true);
      const { y, height: tall } = (await reply.boundingBox())!;
      expect(y + tall).toBeLessThanOrEqual(height - covered);
    }
    await reply.evaluate((node) => (node as HTMLElement).blur());
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(0));
    await expect.poll(() => page.locator(PANEL).boundingBox()).toEqual(seated);
    // The script's own blur takes the panel back to its seat.
    await rendered(page);
    drainBrowserErrors(page, { code: "moved-without-input" });
  },
);

test(
  "a page's own text box a script focused stands above the keyboard",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const words = `<p>${"The roof was felted in 2009 and patched twice since. ".repeat(3)}</p>`;
    const served = await serve(
      leafPage(
        "Roof",
        `<h1>Roof</h1>${words.repeat(12)}<textarea id="own" rows="2"></textarea>${words.repeat(12)}` +
          `<textarea id="long" rows="18"></textarea>${words.repeat(12)}`,
      ),
    );
    const page = await openIphoneWithKeyboard(browser, served.url);
    const field = page.locator("#own");
    const inSight = (foot: number) =>
      expect
        .poll(async () => {
          const { y, height } = (await field.boundingBox())!;
          return y >= 0 && y + height <= foot;
        })
        .toBe(true);
    await field.evaluate((node) => {
      scrollBy(0, node.getBoundingClientRect().top - 500);
      (node as HTMLElement).focus({ preventScroll: true });
    });
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(330));
    await inSight(384);
    await page.setViewportSize({ width: 874, height: 402 });
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(284));
    await inSight(118);

    // One too tall to show whole stays where the browser put its caret, here its last line.
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(0));
    await page.setViewportSize({ width: 402, height: 714 });
    await page.waitForFunction(() => innerWidth === 402);
    await rendered(page);
    const long = page.locator("#long");
    await long.evaluate((node) => {
      scrollBy(0, node.getBoundingClientRect().bottom - 213);
      (node as HTMLElement).focus({ preventScroll: true });
    });
    const foot = async () => {
      const { y, height } = (await long.boundingBox())!;
      return Math.round(y + height);
    };
    await rendered(page);
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(330));
    for (let frame = 0; frame < 3; frame += 1) await rendered(page);
    expect(await foot()).toBe(213);
  },
);

test(
  "a page scrolled with the keyboard up stays where the user leaves it",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const words = `<p>${"The roof was felted in 2009 and patched twice since. ".repeat(3)}</p>`;
    const served = await serve(
      leafPage(
        "Roof",
        `<h1>Roof</h1>${words.repeat(12)}<textarea id="own" rows="2"></textarea>${words.repeat(12)}`,
      ),
    );
    const page = await openIphoneWithKeyboard(browser, served.url);
    const field = page.locator("#own");
    const cover = (height: number) =>
      page.evaluate((by) => (window as ChromeTestWindow).__cover!(by), height);
    await field.tap();
    await cover(330);
    await rendered(page);
    await page.keyboard.type("Felt");
    // The user scrolls until the window's top cuts the field, and Safari's height for the
    // page wavers meanwhile, as it does on iOS 27.3.
    await field.evaluate((node) => scrollBy(0, node.getBoundingClientRect().top + 10));
    const left = await page.evaluate(() => scrollY);
    for (const height of [330 + 1 / 64, 330]) {
      await cover(height);
      await rendered(page);
    }
    expect(await page.evaluate(() => scrollY)).toBe(left);
  },
);

test(
  "a phone on its side shows the words being typed in a thread",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(leafPage("Phone", "<h1>Phone</h1><p>One line.</p>"));
    const root = await appendComment(served, "Which run was that?");
    for (let turn = 1; turn < 6; turn += 1)
      await served.appendEvent({
        kind: "reply",
        author: turn % 2 ? "agent" : "user",
        parent: root,
        text: `Turn ${turn} is here. ${"It ran twice. ".repeat(6)}`,
      });
    const page = await openIphoneWithKeyboard(browser, served.url);
    const thread = await openPanelThread(page, root);
    const turnOver = async () => {
      await page.evaluate(() => (window as ChromeTestWindow).__cover!(330));
      await rendered(page);
      await page.setViewportSize({ width: 874, height: 402 });
      await page.evaluate(() => (window as ChromeTestWindow).__cover!(284));
      await rendered(page);
      await rendered(page);
    };
    const inSight = (field: Locator) =>
      field.evaluate((node) => {
        const { left, top, bottom } = (node as unknown as { caretBox: DOMRect })
          .caretBox;
        return (
          top >= 0 &&
          bottom <= 118 &&
          node.contains(document.elementFromPoint(left, (top + bottom) / 2))
        );
      });

    const reply = page.locator(`${PANEL} .lf-thread-reply leaf-text`);
    await reply.tap();
    await writeField(reply, "Both.");
    await turnOver();
    await expect.poll(() => inSight(reply)).toBe(true);

    await page.evaluate(() => (window as ChromeTestWindow).__cover!(0));
    await page.setViewportSize({ width: 402, height: 714 });
    await writeField(reply, "");
    await reply.evaluate((node) => (node as HTMLElement).blur());
    await rendered(page);
    const message = thread.locator(".lf-msg").nth(4);
    await message.locator(".lf-msg-edit").tap();
    const rewrite = message.locator(".lf-msg-editor leaf-text");
    await expect(rewrite).toBeFocused();
    await turnOver();
    await expect.poll(() => inSight(rewrite)).toBe(true);
    await writeField(rewrite, "It ran once.");
    const save = message.locator(".lf-msg-edit-save");
    await expect(save).toBeInViewport({ ratio: 1 });
    await sending(page, "the edit", () => save.tap());
    await expect(rewrite).toHaveCount(0);
    await expect(message).toContainText("It ran once.");
  },
);

// As its keyboard rises, an iPhone scrolls the page until the element that took focus
// stands midway down what the keyboard leaves, as it stood when the tap ended, though its
// box is fixed over the page. The panel's field and the comment box's stand there until the
// next frame, a long draft pressed flat enough to fit, so the page stays; that frame draws
// each in its place, showing the same words. At the page's start, past which it scrolls no
// further up, they stand higher. A field in the page is left to Safari.
test(
  "a field over the page stands where an iPhone would scroll it",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const page = await browser.newPage(IPHONE_15);
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "platform", { get: () => "iPhone" }),
    );
    await openPage(
      page,
      (
        await serve(
          leafPage(
            "Phone",
            '<h1>Phone</h1><p>One line.</p><leaf-text id="inline"></leaf-text>' +
              '<lf-group id="roof"><h2>Which roof?</h2><lf-options id="roof-pick">' +
              '<lf-option id="roof-felt" label="Felt">Felt</lf-option></lf-options></lf-group>' +
              '<div style="height: 200vh"></div>',
          ),
        )
      ).url,
    );
    // The field's middle, its caret's height and its scroll: before a tap, as the tap
    // focuses it and in the next frame. The words' box is as tall as the draft, and the
    // caret flattens with the field.
    const tapped = async (field: Locator) => {
      const reading = await field.evaluateHandle((node) => {
        const field = node as HTMLElement & { caretBox: DOMRect };
        const read = () => {
          const box = field.getBoundingClientRect();
          const { top, bottom } = field.caretBox;
          return {
            middle: (box.top + box.bottom) / 2,
            caret: bottom - top,
            scrolled: field.scrollTop,
          };
        };
        field.blur();
        const rest = read();
        type Reading = Record<"rest" | "taken" | "drawn", typeof rest>;
        const seen = new Promise<Reading>((resolve) => {
          const focused = () => {
            const taken = read();
            requestAnimationFrame(() => resolve({ rest, taken, drawn: read() }));
          };
          field.addEventListener("focusin", focused, { once: true });
        });
        return { seen };
      });
      await field.tap();
      return reading.evaluate(({ seen }) => seen);
    };
    const middle = await page.evaluate(() => Math.floor(screen.height * 0.44) / 2);
    const panel = page
      .locator(".lf-floating-panel leaf-text")
      .filter({ visible: true });
    await panel.tap();
    await writeField(panel, "A line.");
    await rendered(page);
    expect((await tapped(panel)).taken.middle).toBeLessThan(middle / 2);
    await page.evaluate(() => scrollTo(0, 40));
    await rendered(page);
    const short = await tapped(panel);
    expect(short.rest.middle, "a field below the keyboard's top").toBeGreaterThan(
      middle * 2,
    );
    expect(short.taken.middle).toBeCloseTo(middle, 0);
    expect(short.taken.caret).toBeCloseTo(short.rest.caret, 0);
    expect(short.drawn.middle).toBeCloseTo(short.rest.middle, 0);

    await writeField(panel, `${"A line of a long draft.\n\n".repeat(40)}Its end.`);
    await rendered(page);
    const long = await tapped(panel);
    expect(
      long.rest.scrolled,
      "a draft taller than what the keyboard leaves",
    ).toBeGreaterThan(middle * 2);
    // The whole draft, which is taller than its scroll, is pressed into that room.
    expect(long.taken.caret).toBeLessThanOrEqual(
      (long.rest.caret * middle) / long.rest.scrolled,
    );
    expect(long.taken.scrolled).toBe(long.rest.scrolled);
    expect(long.drawn.middle).toBeCloseTo(long.rest.middle, 0);
    expect(long.drawn.caret).toBeCloseTo(long.rest.caret, 0);
    expect(long.drawn.scrolled).toBe(long.rest.scrolled);

    await writeField(panel, "");
    await page
      .locator("#roof")
      .getByRole("button", { name: /^Comment/ })
      .tap();
    const beside = page.locator(".lf-anchored-comment-box leaf-text");
    await expect(beside).toBeFocused();
    await writeField(beside, "A line.");
    await rendered(page);
    const comment = await tapped(beside);
    expect(comment.taken.middle).toBeCloseTo(middle, 0);
    expect(comment.drawn.middle).toBeCloseTo(comment.rest.middle, 0);

    // Focus that leaves and comes back before the frame finds the field held already.
    const [once, again] = await panel.evaluate((node) => {
      const field = node as HTMLElement;
      const refocused = () => {
        field.blur();
        field.focus();
        return field.getBoundingClientRect().top;
      };
      return [refocused(), refocused()];
    });
    expect(again).toBe(once);
    await rendered(page);
    expect(await panel.evaluate((node) => (node as HTMLElement).style.transform)).toBe(
      "",
    );

    const inline = await tapped(page.locator("#inline"));
    expect(inline.taken.middle).toBeCloseTo(inline.rest.middle, 0);
    // What the watch reads between a focus and the next frame is the held place.
    drainBrowserErrors(page, { code: "moved-without-input" });
  },
);

test(
  "coming back to an iPhone's page finds its keyboard down and a box's words kept",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(
      leafPage(
        "Phone",
        '<h1>Phone</h1><p id="p1">One line.</p><lf-draft id="note"><pre>Due.</pre></lf-draft>',
      ),
    );
    const root = await appendComment(served, "Check backups.");
    const page = await openIphoneWithKeyboard(browser, served.url);
    const cover = (height: number) =>
      page.evaluate((by) => (window as ChromeTestWindow).__cover!(by), height);
    const leaveAndReturn = async () => {
      await setVisibility(page, "hidden");
      await setVisibility(page, "visible");
    };

    // A field in the page's own flow keeps its focus: Safari's scroll shows it.
    await page.locator("#note").getByRole("button", { name: "Edit" }).tap();
    const draft = page.locator("#note leaf-text");
    await expect(draft).toBeFocused();
    await cover(330);
    await leaveAndReturn();
    await expect(draft).toBeFocused();
    await cover(0);

    const thread = await openPanelThread(page, root);
    const reply = page.locator(`${PANEL} .lf-thread-reply leaf-text`);
    await reply.tap();
    await writeField(reply, "Half a reply");
    await cover(330);
    await leaveAndReturn();
    await expect(reply).not.toBeFocused();
    await expect(thread).toBeVisible();
    await expect(reply).toHaveJSProperty("value", "Half a reply");

    // With a keyboard attached none is drawn, and they type on where they were.
    await cover(0);
    await reply.tap();
    await leaveAndReturn();
    await page.keyboard.type(", and more");
    await expect(reply).toHaveJSProperty("value", "Half a reply, and more");
  },
);

test(
  "a comment box stays in view as Safari scrolls past it for the keyboard",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const page = await openIphoneWithKeyboard(
      browser,
      (
        await serve(
          leafPage(
            "Phone",
            '<h1>Phone</h1><p id="words" style="position: absolute; top: 1650px; margin: 0">' +
              'The kiln held its heat.</p><div style="height: 4000px"></div>',
          ),
        )
      ).url,
    );
    await rendered(page);
    await page.evaluate(() => scrollTo(0, 1000));
    await rendered(page);
    const words = page.locator("#words");
    expect((await words.boundingBox())!.y).toBe(650);
    await words.evaluate((node) => getSelection()!.selectAllChildren(node));
    await selectionField(page).tap();
    const field = page.locator(".lf-anchored-comment-box leaf-text");
    await expect(field).toBeFocused();
    // As the keyboard rises Safari takes the page to the box, then back past where it was.
    await page.evaluate(() => {
      scrollBy(0, 380);
      (window as ChromeTestWindow).__cover!(330);
    });
    await rendered(page);
    await page.evaluate(() => scrollBy(0, -760));
    await expect
      .poll(async () => {
        const box = (await field.boundingBox())!;
        return box.y >= 0 && box.y + box.height <= 384;
      })
      .toBe(true);
    await expect(words).toBeInViewport();
  },
);

test(
  "sending a comment or a reply leaves the page where it stood",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const lines = Array.from({ length: 40 }, (_, i) => `<p id="p${i}">Line ${i}.</p>`);
    const page = await openIphoneWithKeyboard(
      browser,
      (await serve(leafPage("Phone", lines.join("")))).url,
    );
    await page.locator("#p12").evaluate((node) => {
      scrollTo(0, 200);
      getSelection()!.selectAllChildren(node);
    });
    // The keyboard can rise while the tap on the panel's field still counts as a press.
    const lifted = page.evaluate(
      () =>
        new Promise((heard) =>
          addEventListener(
            "focusin",
            () => {
              (window as ChromeTestWindow).__cover!(330);
              const panel = document.querySelector(".lf-floating-panel")!;
              // Once the next frame is drawn.
              requestAnimationFrame(() =>
                setTimeout(() => heard(panel.getBoundingClientRect().top < 384)),
              );
            },
            { once: true },
          ),
        ),
    );
    await selectionField(page).tap();
    const field = page.locator(".lf-anchored-comment-box leaf-text");
    await expect(field).toBeFocused();
    expect(await lifted).toBe(false);
    await rendered(page);
    await writeField(field, "Is this one right?");
    await rendered(page);
    const sentAt = await page.evaluate(() => scrollY);
    await page.locator(".lf-anchored-comment-box .lf-compose-submit").tap();
    await expect(field).toHaveCount(0);
    await scrollSettled(page);
    expect(await page.evaluate(() => scrollY)).toBe(sentAt);
    // Near the window's top, where the thread opens without moving the page.
    await page.evaluate(() => {
      (window as ChromeTestWindow).__cover!(0);
      scrollTo(0, 450);
    });
    await rendered(page);
    await page.locator(".lf-margin-marker").tap();
    await panelSettled(page);
    const view = page.locator(".lf-floating-panel .lf-fp-view");
    const reply = page.locator(".lf-fp-field leaf-text");
    await reply.tap();
    await expect(reply).toBeFocused();
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(330));
    await writeField(reply, "Or this one?");
    await rendered(page);
    const stood = await page.evaluate(() => scrollY);
    // The keyboard still counts as the reply goes, as it slides away.
    await page.locator(".lf-fp-field .lf-compose-submit").tap();
    await expect(view).toBeFocused();
    await scrollSettled(page);
    const at = () =>
      page.evaluate(() => {
        const box = (selector: string) =>
          document.querySelector(selector)!.getBoundingClientRect();
        return {
          scrollY,
          clear: box("#p12").bottom <= box(".lf-floating-panel").top,
        };
      });
    expect(await at()).toEqual({ scrollY: stood, clear: true });
    // A press as the keyboard goes finds the panel where it stands, though the window is
    // still growing back.
    const atPress = page.evaluate(
      () =>
        new Promise((heard) =>
          addEventListener(
            "pointerdown",
            () => {
              (window as ChromeTestWindow).__cover!(300);
              heard(document.documentElement.style.getPropertyValue("--lf-keyboard"));
            },
            { once: true },
          ),
        ),
    );
    await reply.tap();
    expect(await atPress).toBe("");
    await expect(reply).toBeFocused();
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(0));
    await rendered(page);
    expect(await at()).toEqual({ scrollY: stood, clear: true });

    // A tap moves focus to the control before its click, and finds it where it was.
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(330));
    await rendered(page);
    // By that click the keyboard is going, so what the press opens stands without it.
    const atClick = page.evaluate(
      () =>
        new Promise((heard) =>
          document.addEventListener(
            "click",
            () =>
              heard(document.documentElement.style.getPropertyValue("--lf-keyboard")),
            { capture: true, once: true },
          ),
        ),
    );
    await view.locator(".lf-msg-edit").first().tap();
    expect(await atClick).toBe("");
    const rewrite = view.locator(".lf-msg-editor leaf-text");
    await expect(rewrite).toBeFocused();

    // Save stands where Edit did, so a tap between them keeps it from being the second
    // of a double tap.
    await rewrite.tap();
    await writeField(rewrite, "Is this one wrong?");
    await rendered(page);
    await page.evaluate(() => ((window as ChromeTestWindow).__releaseLate = true));
    await view.locator(".lf-msg-edit-save").tap();
    await expect(view.locator(".lf-msg-editor")).toHaveCount(0);
    await expect(view.locator(".lf-msg").first()).toContainText("Is this one wrong?");
  },
);

test(
  "Save takes a tap at a thread's end while the keyboard is up",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(leafPage("Phone", "<h1>Phone</h1><p>One line.</p>"));
    const root = await appendComment(served, "Which run was that?");
    for (let turn = 1; turn < 8; turn += 1)
      await served.appendEvent({
        kind: "reply",
        author: turn % 2 ? "agent" : "user",
        parent: root,
        text: `Turn ${turn} is here.`,
      });
    const page = await openIphoneWithKeyboard(browser, served.url);
    const thread = await openPanelThread(page, root);
    const message = thread.locator(".lf-msg").nth(6);
    await message.locator(".lf-msg-edit").tap();
    const rewrite = message.locator(".lf-msg-editor leaf-text");
    await expect(rewrite).toBeFocused();
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(330));
    await rewrite.tap();
    await writeField(rewrite, "Another run.");
    await rendered(page);
    await thread.evaluate((node) => {
      const view = node.closest(".lf-fp-view")!;
      view.scrollTop = view.scrollHeight;
    });
    await rendered(page);
    // Focus leaves the words before the click, for no part of the panel, whose thread
    // stands where it did all the same.
    await message.locator(".lf-msg-edit-save").tap();
    await expect(message.locator(".lf-msg-editor")).toHaveCount(0);
    await expect(message).toContainText("Another run.");
  },
);

test(
  "a tap on the panel lands while the user types in it over the keyboard",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(leafPage("Phone", "<h1>Phone</h1><p>One line.</p>"));
    const root = await appendComment(served, "Which run was that?");
    const page = await openIphoneWithKeyboard(browser, served.url);
    const panel = page.locator(PANEL);
    const thread = await openPanelThread(page, root);
    await panel.locator(".lf-thread-reply leaf-text").tap();
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(330));
    await rendered(page);
    // Safari gives no button focus: a tap moves it from the box to the page's body before
    // its click.
    await page.evaluate(() =>
      addEventListener(
        "mousedown",
        (event) => {
          event.preventDefault();
          document.body.tabIndex = -1;
          document.body.focus();
        },
        { once: true },
      ),
    );
    await panel.locator(".lf-fp-back").tap();
    await expect(thread).toBeHidden();
  },
);

test(
  "the last lines of a page come out from behind the keyboard",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const lines = Array.from({ length: 30 }, (_, i) => `<p>Line ${i}.</p>`).join("");
    const draft = `<lf-draft id="last"><pre>The last words here.</pre></lf-draft>`;
    const page = await openIphoneWithKeyboard(
      browser,
      (await serve(leafPage("Phone", lines + draft))).url,
    );
    const editor = page.locator("#last leaf-text");
    await page.evaluate(() => {
      scrollTo(0, document.documentElement.scrollHeight);
      const native = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (options) {
        (window as ChromeTestWindow).__revealed = this.textContent ?? "";
        native.call(this, options);
      };
    });
    await page.locator("#last").getByRole("button", { name: "Edit" }).tap();
    await expect(editor).toBeFocused();
    await rendered(page);
    const revealed = () =>
      page.evaluate(() => (window as ChromeTestWindow).__revealed ?? null);
    // The page can scroll no further, so only the browser can pan its window to them.
    expect(await revealed()).toBeNull();
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(330));
    await expect.poll(revealed).toContain("The last words here.");
    drainBrowserErrors(page, { code: "unmoved-scroll" });
  },
);

test(
  "a phone turned on its side and back keeps the box above the keyboard",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const page = await openIphoneWithKeyboard(
      browser,
      (await serve(leafPage("Phone", "<h1>Phone</h1><p>One line.</p>"))).url,
    );
    const panel = page.locator(PANEL);
    const cover = (height: number) =>
      page.evaluate((by) => (window as ChromeTestWindow).__cover!(by), height);
    await panel.locator("leaf-text").filter({ visible: true }).tap();
    await cover(330);
    await rendered(page);
    const stood = await panel.boundingBox();
    // On its side, Safari's bars and the keyboard can leave no window at all, and Safari
    // goes on giving that height for a second once the phone is upright.
    await page.setViewportSize({ width: 750, height: 292 });
    await cover(324);
    await rendered(page);
    await page.setViewportSize({ width: 402, height: 714 });
    await cover(746);
    await rendered(page);
    await cover(330);
    await rendered(page);
    expect(await panel.boundingBox()).toEqual(stood);
  },
);

test(
  "a box stays above the keyboard at any Page Zoom",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const page = await openIphoneWithKeyboard(
      browser,
      (await serve(leafPage("Phone", "<h1>Phone</h1><p>One line.</p>"))).url,
    );
    // Safari's Page Zoom lays the page out in fewer pixels, all of them shown.
    await page.evaluate(() => {
      Object.defineProperty(VisualViewport.prototype, "scale", {
        get: () => 1.25,
      });
    });
    const field = page
      .locator(".lf-floating-panel leaf-text")
      .filter({ visible: true });
    await field.tap();
    await expect(field).toBeFocused();
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(330));
    await page.waitForFunction(
      () =>
        document.querySelector(".lf-floating-panel")!.getBoundingClientRect().bottom <=
        384,
    );
  },
);

test(
  "a box stays above the keyboard with Safari's toolbar folded",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const page = await openIphoneWithKeyboard(
      browser,
      (await serve(leafPage("Phone", "<h1>Phone</h1><p>One line.</p>"))).url,
      { width: 402, height: 754 },
    );
    await page.evaluate(() => {
      Object.defineProperty(document.documentElement, "clientHeight", {
        get: () => 714,
      });
    });
    const field = page
      .locator(".lf-floating-panel leaf-text")
      .filter({ visible: true });
    await field.tap();
    await expect(field).toBeFocused();
    await page.evaluate(() => (window as ChromeTestWindow).__cover!(370));
    await page.waitForFunction(() => {
      const { bottom } = document
        .querySelector(".lf-floating-panel")!
        .getBoundingClientRect();
      return bottom > 360 && bottom <= 384;
    });
  },
);

test(
  "a phone turned sideways with the keyboard up still shows the typed line and Send",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(PHONE_PAGE);
    const page = await openPage(
      await browser.newPage({
        hasTouch: true,
        viewport: { width: 754, height: 276 },
      }),
      served.url,
    );

    const expectInWindow = async (field: Locator) => {
      const reading = await field.evaluate((node) => {
        const lt = node as HTMLElement & { caretBox?: DOMRect };
        const cb = lt.caretBox;
        const caretHit = cb
          ? document.elementFromPoint(cb.left, (cb.top + cb.bottom) / 2)
          : null;
        const sendEl = document.querySelector(".lf-fp-field .lf-compose-submit");
        const sb = sendEl?.getBoundingClientRect();
        const sendHit = sb
          ? document.elementFromPoint(sb.left + sb.width / 2, sb.top + sb.height / 2)
          : null;
        return {
          caretTop: cb?.top ?? null,
          caretBottom: cb?.bottom ?? null,
          caretHit: Boolean(caretHit && (caretHit === lt || lt.contains(caretHit))),
          sendTop: sb?.top ?? null,
          sendBottom: sb?.bottom ?? null,
          sendHit: Boolean(
            sendHit && sendEl && (sendHit === sendEl || sendEl.contains(sendHit)),
          ),
        };
      });
      expect(reading.caretTop, JSON.stringify(reading)).toBeGreaterThanOrEqual(-0.5);
      expect(reading.caretBottom, JSON.stringify(reading)).toBeLessThanOrEqual(41.5);
      expect(reading.caretHit, JSON.stringify(reading)).toBe(true);
      expect(reading.sendTop, JSON.stringify(reading)).toBeGreaterThanOrEqual(-0.5);
      expect(reading.sendBottom, JSON.stringify(reading)).toBeLessThanOrEqual(41.5);
      expect(reading.sendHit, JSON.stringify(reading)).toBe(true);
    };

    await page.locator(".lf-fp-icon").tap();
    await page.locator(".lf-fp-tab", { hasText: "Menu" }).tap();
    await page
      .locator('.lf-fp-view .lf-fp-item[data-lf-row="command:comment.page"]')
      .tap();
    const field = page.locator('.lf-fp-field leaf-text[name="comment"]');
    await expect(field).toBeFocused();
    await panelSettled(page, false);

    await resized(page, 754, 41);
    await page.keyboard.type("Keep the retry count");
    await rendered(page);
    await expectInWindow(field);
    await sending(page, "the comment", () =>
      page.locator(".lf-fp-field .lf-compose-submit").tap(),
    );

    const reply = page.locator('.lf-fp-field leaf-text[name="reply"]');
    await expect(reply).toBeVisible();
    await reply.tap();
    await expect(reply).toBeFocused();
    await page.keyboard.type("Follow-up line");
    await rendered(page);
    await expectInWindow(reply);
    await sending(page, "the reply", () =>
      page.locator(".lf-fp-field .lf-compose-submit").tap(),
    );

    const texts = (await served.readEvents())
      .filter((e) => e.kind === "comment" || e.kind === "reply")
      .map((e) => e["text"]);
    expect(texts).toEqual(["Keep the retry count", "Follow-up line"]);
  },
);

test(
  "a panel opened in a short viewport expands when the viewport grows and holds its height across news and keyboard resizes",
  { tag: "@webkit" },
  async ({ browser, browserName, serve }) => {
    const makeQuestions = (count: number, title: (i: number) => string) =>
      Array.from(
        { length: count },
        (_, i) =>
          `<lf-group id="g${i}" label="${title(i)}"><h2>${title(i)}</h2>` +
          `<lf-options id="q${i}"><lf-option id="a${i}">Yes, go ahead</lf-option>` +
          `<lf-option id="b${i}">No, hold off</lf-option></lf-options></lf-group>`,
      ).join("");

    const longServed = await serve(
      leafPage(
        "Plan",
        `<h1>Plan</h1>${makeQuestions(30, (i) => `Decision ${i} on the staged rollout`)}`,
      ),
    );
    const shortServed = await serve(
      leafPage(
        "Short",
        `<h1>Short</h1>${makeQuestions(3, (i) => `Decision ${i}: include mobile users in the staged rollout?`)}`,
      ),
    );
    // Its line stands open on its words, which wrap.
    await shortServed.appendEvent({
      kind: "comment",
      author: "agent",
      agent: "Claude",
      revision: 1,
      text: `Which of the regions goes first? ${"Each one needs its own on-call rota before the rollout starts. ".repeat(2)}`,
      question: true,
    });

    const page = await openPage(
      await browser.newPage({
        viewport: { width: 754, height: 276 },
        hasTouch: true,
      }),
      longServed.url,
    );
    const view = page.locator(".lf-fp-view");
    const viewHeight = () => view.evaluate((el) => el.getBoundingClientRect().height);

    await test.step("turning sideways to upright expands Questions and keeps its scroll place", async () => {
      await page.locator(".lf-fp-icon").tap();
      await page.locator('.lf-fp-tab[data-lf-tab="user"]').tap();
      await panelSettled(page, true, "work-list");
      expect(await viewHeight()).toBeLessThan(180);

      if (browserName === "chromium") {
        const box = (await view.boundingBox())!;
        const [cx, startY] = [
          Math.round(box.x + box.width / 2),
          Math.round(box.y + box.height - 20),
        ];
        const cdp = await page.context().newCDPSession(page);
        try {
          await dispatchTouch(cdp, "touchStart", [[cx, startY]]);
          for (let step = 1; step <= 8; step += 1)
            await dispatchTouch(cdp, "touchMove", [[cx, startY - step * 12]]);
          await dispatchTouch(cdp, "touchEnd", []);
        } finally {
          await cdp.detach().catch(() => {});
        }
      } else {
        await view.evaluate((el) => {
          el.scrollTop = 180;
        });
      }
      await scrollSettled(page, ".lf-fp-view");
      expect(await view.evaluate((el) => el.scrollTop)).toBeGreaterThan(50);

      await resized(page, 360, 698);
      await rendered(page);
      expect(await viewHeight()).toBeGreaterThan(350);
      expect(await view.evaluate((el) => el.scrollTop)).toBeGreaterThan(50);
    });

    await test.step("width changes refit wrapped cards when rotating upright and shrink blank room when widened", async () => {
      await resized(page, 754, 276);
      await openPage(page, shortServed.url);
      await page.locator(".lf-fp-icon").tap();
      await page.locator('.lf-fp-tab[data-lf-tab="user"]').tap();
      await panelSettled(page, true, "work-list");
      expect(await viewHeight()).toBeLessThan(180);

      await resized(page, 360, 698);
      await rendered(page);
      const upright = await view.evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      }));
      expect(upright.height).toBeGreaterThan(220);
      expect(upright.scrollHeight).toBeLessThanOrEqual(upright.clientHeight + 1);

      await resized(page, 754, 698);
      await rendered(page);
      expect(await viewHeight()).toBeLessThan(upright.height - 20);
    });

    await test.step("five arriving questions and on-screen keyboard resizes keep the held height", async () => {
      await resized(page, 360, 698);
      await rendered(page);
      const stood = await viewHeight();
      // The panel stands short of its cap by more than the 1px the held-height
      // checks below allow, so the arriving questions would grow it if it didn't
      // hold its height.
      const room = await page
        .locator(".lf-fp-card")
        .evaluate(
          (el) =>
            parseFloat(getComputedStyle(el).maxHeight) -
            el.getBoundingClientRect().height,
        );
      expect(room).toBeGreaterThan(1);

      for (let i = 0; i < 5; i += 1) {
        await shortServed.appendEvent({
          kind: "comment",
          author: "agent",
          agent: "Claude",
          revision: 1,
          text: `Follow-up question ${i} that arrives while Questions is open?`,
          question: true,
        });
      }
      await told(page);
      await expect(panelTabButton(page, "Questions")).toHaveText("Questions 9");
      await rendered(page);
      expectNear(await viewHeight(), stood, 1);

      await resized(page, 360, 350);
      await rendered(page);
      expect(await viewHeight()).toBeLessThan(stood - 20);
      await resized(page, 360, 698);
      await rendered(page);
      expectNear(await viewHeight(), stood, 1);
    });
  },
);

for (const [surface, scheme] of [
  ["panel", "light"],
  ["margin", "light"],
  ["outlet", "light"],
  ["outlet", "dark"],
] as const) {
  test(`a draft wears the faces its sent message wears (${surface}, ${scheme})`, async ({
    browser,
    serve,
  }) => {
    let served;
    let anchor: Record<string, unknown>;
    if (surface === "outlet") {
      served = await serve(
        leafPage(
          "Draft faces",
          '<h1>Draft faces</h1><lf-diff id="patch" source="review-patch"></lf-diff>',
        ),
      );
      await served.setData(
        "review-patch",
        'diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-return "old"\n+return "new"\n',
      );
      anchor = {
        element: "patch",
        item: lineKey("app.py", "new", 'return "new"'),
        source: "review-patch",
      };
    } else {
      served = await serve(LONG_PAGE);
      anchor = { element: "p0" };
    }
    const rootId = await appendComment(served, MARKDOWN, { anchor });
    const page = await openPage(
      await browser.newPage({ colorScheme: scheme }),
      served.url,
    );
    let thread: Locator;
    let boxSelector: string;
    if (surface === "outlet") {
      thread = page.locator("#patch .lf-page-thread");
      boxSelector = "#patch .lf-thread-reply leaf-text";
    } else if (surface === "margin") {
      await resized(page, 1440, 900);
      await page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click();
      thread = page.locator(".lf-margin-preview .lf-page-thread");
      boxSelector = ".lf-margin-preview .lf-thread-reply leaf-text";
    } else {
      thread = await openPanelThread(page, rootId);
      boxSelector = '.lf-fp-field leaf-text[name="reply"]';
    }
    const body = thread.locator(".lf-msg-body").first();
    await expect(body.locator("blockquote")).toBeVisible();
    const flow = await body.locator("p code").evaluate((code) => {
      const words = document.createRange();
      words.selectNode(code.previousSibling!);
      return {
        words: words.getBoundingClientRect().top,
        code: code.getBoundingClientRect().top,
      };
    });
    expectNear(flow.code, flow.words, 4);

    const sent = await body.evaluate(
      (el, [faces, face]: readonly [typeof FACES, readonly string[]]) =>
        Object.fromEntries(
          Object.entries(faces).map(([name, [sel]]) => {
            const style = getComputedStyle(el.querySelector(sel)!);
            return [
              name,
              Object.fromEntries(
                [...face, "font-size"].map((p) => [p, style.getPropertyValue(p)]),
              ),
            ];
          }),
        ),
      [FACES, FACE] as const,
    );
    const sentSize = await body.evaluate((el) => getComputedStyle(el).fontSize);
    const box = page.locator(boxSelector);
    if (surface === "outlet") await box.click();
    await writeField(box, MARKDOWN);
    await box.evaluate((el) => {
      el.id = "draft-face-editor";
    });
    const draftSize = await box.evaluate((el) => getComputedStyle(el).fontSize);

    const cdp = await openDevtools(page);
    const draft: Record<string, Record<string, string | number>> = {};
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root: docRoot } = (await cdp.send("DOM.getDocument", {
      depth: -1,
      pierce: true,
    })) as { root: CdpDomNode };
    const findEditor = (node: CdpDomNode): CdpDomNode | null => {
      const attrs = node.attributes ?? [];
      for (let i = 0; i < attrs.length; i += 2) {
        if (attrs[i] === "id" && attrs[i + 1] === "draft-face-editor") return node;
      }
      for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) {
        const hit = findEditor(child);
        if (hit) return hit;
      }
      return null;
    };
    const shadowNodeId = findEditor(docRoot)!.shadowRoots![0]!.nodeId;
    for (const [name, [, selector]] of Object.entries(FACES)) {
      const { nodeId } = (await cdp.send("DOM.querySelector", {
        nodeId: shadowNodeId,
        selector,
      })) as { nodeId: number };
      expect(nodeId, `the draft draws no ${selector}`).toBeGreaterThan(0);
      const { computedStyle } = (await cdp.send("CSS.getComputedStyleForNode", {
        nodeId,
      })) as { computedStyle: readonly { name: string; value: string }[] };
      const style = Object.fromEntries(computedStyle.map((e) => [e.name, e.value]));
      draft[name] = Object.fromEntries(
        [...FACE, "font-size"].map((prop) => [prop, style[prop]!]),
      );
    }

    const px = (value: string) => parseFloat(value.replace(/px$/, ""));
    const sentNormalized: Record<
      string,
      Record<string, string | number>
    > = structuredClone(sent);
    for (const [faceMap, base] of [
      [draft, draftSize],
      [sentNormalized, sentSize],
    ] as const) {
      delete faceMap["heading"]!["font-size"];
      for (const name of Object.keys(FACES)) {
        if (name === "heading" || name === "code block") continue;
        faceMap[name]!["font-size"] =
          Math.round((px(String(faceMap[name]!["font-size"])) / px(base)) * 1000) /
          1000;
      }
    }
    expect(draft).toEqual(sentNormalized);
  });
}

test("a draft nests its blocks as its sent message does", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  const root = await appendComment(served, NESTED, { anchor: { element: "p0" } });
  await page.addInitScript(KEEP_ROOTS);
  await openPage(page, served.url);
  const view = await openPanelThread(page, root);
  const words = ["alpha", "beta", "gamma", "delta", "zeta", "omega", "kappa", "lambda"];
  const sent = await readWordsAndRules(
    view.locator(".lf-msg-text").first(),
    words,
    false,
  );
  const box = page.locator('.lf-fp-field leaf-text[name="reply"]');
  await writeField(box, NESTED);
  await rendered(page);
  expectPlacementsMatch(await readWordsAndRules(box, words, true), sent, words);
});

test("a draft draws what its message shows for the source", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  const root = await appendComment(served, SPELLED, { anchor: { element: "p0" } });
  await page.addInitScript(KEEP_ROOTS);
  await openPage(page, served.url);
  const view = await openPanelThread(page, root);
  const words =
    "alpha bravo charlie delta echo foxtrot golf hotel lima mike november oscar papa india juliet kilo".split(
      " ",
    );
  const message = view.locator(".lf-msg-text").first();
  const sent = await readWordsAndRules(message, words, false);
  // The spaces a line starts with are dropped.
  expectNear(sent["foxtrot"]!.x, sent["alpha"]!.x, 0.5);
  const sentWords = await readShownWords(message, false);
  const box = page.locator('.lf-fp-field leaf-text[name="reply"]');
  await writeField(box, SPELLED);
  await rendered(page);
  expect(await readShownWords(box, true)).toBe(sentWords);
  expectPlacementsMatch(await readWordsAndRules(box, words, true), sent, words);

  const readCenter = () =>
    box.evaluate((el) => {
      const content = (window as ChromeTestWindow)
        .__lfRoots!.get(el)!
        .querySelector(".cm-content")!;
      const r = content.querySelector("input[type=checkbox]")!.getBoundingClientRect();
      const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
      return [
        x,
        y,
        (el.getRootNode() as Document).elementFromPoint(x, y) === el,
      ] as const;
    });
  let previous: readonly [number, number, boolean] | null = null;
  let task = await readCenter();
  while (
    !previous ||
    previous[0] !== task[0] ||
    previous[1] !== task[1] ||
    previous[2] !== task[2]
  ) {
    previous = task;
    await rendered(page);
    task = await readCenter();
  }
  expect(task[2]).toBe(true);
  await page.mouse.click(task[0], task[1]);
  await expect(box).toBeFocused();
  await rendered(page);
  const brackets = SPELLED.indexOf("[ ]");
  const [caret, inputs] = await box.evaluate(
    (el) =>
      [
        (el as HTMLTextAreaElement).selectionStart,
        (window as ChromeTestWindow)
          .__lfRoots!.get(el)!
          .querySelectorAll(".cm-content input").length,
      ] as const,
  );
  expect(caret).toBeGreaterThanOrEqual(brackets);
  expect(caret).toBeLessThanOrEqual(brackets + 3);
  expect(inputs).toBe(1);
});

test(
  "arrow keys step onto a drawn rule",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const field = await openKeepRootsDraft(page, serve);
    for (const source of ["P\n\n---\n\nQ", "P\n***\nQ"]) {
      await test.step(JSON.stringify(source), async () => {
        await pressKeys(page, "ControlOrMeta+a", "Backspace");
        await expect(field).toHaveJSProperty("value", "");
        await writeField(field, source);
        await rendered(page);
        const still = await readStill(field);
        const rule = [...source].findIndex((ch) => ch === "-" || ch === "*");
        const keys = [
          ...Array.from(
            { length: source.slice(rule).split("\n").length - 1 },
            () => "ArrowUp",
          ),
          "ArrowUp",
          "ArrowDown",
        ];
        const landed: number[] = [];
        for (const key of keys) {
          await page.keyboard.press(key);
          landed.push(
            await field.evaluate((el) => (el as HTMLTextAreaElement).selectionStart),
          );
          await rendered(page);
          expectListClose(await readStill(field), still, 0.5, landed);
        }
        expect(
          landed.slice(-3).map((at) => at >= rule && at <= rule + 3),
          JSON.stringify(landed),
        ).toEqual([true, false, true]);
      });
    }
  },
);

test("arrow keys show the quote marker the caret reaches", async ({ page, serve }) => {
  const field = await openKeepRootsDraft(page, serve);
  await writeField(field, "> one\n> two\n> three");
  await page.keyboard.press("Home");
  await rendered(page);
  const still = await readStill(field);
  const readShown = () =>
    field.evaluate((el) =>
      [
        ...(window as ChromeTestWindow)
          .__lfRoots!.get(el)!
          .querySelectorAll(".cm-line"),
      ].map(
        (line) => !line.querySelector(".lf-md-quote-marker")!.matches(".lf-md-unseen"),
      ),
    );
  const seen = [await readShown()];
  for (const key of ["ArrowUp", "ArrowUp", "ArrowDown"]) {
    await page.keyboard.press(key);
    await rendered(page);
    seen.push(await readShown());
    expectListClose(await readStill(field), still, 0.5, seen);
  }
  expect(seen).toEqual([
    [false, false, true],
    [false, true, false],
    [true, false, false],
    [false, true, false],
  ]);
});

test(
  "arrow keys keep their column across a fence",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const field = await openKeepRootsDraft(page, serve);
    const source =
      "Para above the fence.\n\n```\ncode line that is long\n```\n\n" +
      "after the fence, too";
    const readCaretX = () =>
      field.evaluate((box) => {
        const el = box as HTMLTextAreaElement;
        const content = (window as ChromeTestWindow)
          .__lfRoots!.get(box)!
          .querySelector(".cm-content")!;
        const at = el.selectionStart;
        const line = el.value.slice(0, at).split("\n").length - 1;
        let col = at - el.value.lastIndexOf("\n", at - 1) - 1;
        const row = content.querySelectorAll(".cm-line")[line]!;
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        range.setStart(row, 0);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node as Text;
          if (col <= text.data.length) {
            range.setStart(text, col);
            break;
          }
          col -= text.data.length;
        }
        const rect = range.getBoundingClientRect();
        const left =
          rect.top || rect.left ? rect.left : row.getBoundingClientRect().left;
        return [
          line,
          at - el.value.lastIndexOf("\n", at - 1) - 1,
          left - content.getBoundingClientRect().left,
        ] as const;
      });

    for (const column of [0, 14] as const) {
      await test.step(`column=${column}`, async () => {
        await writeField(field, source);
        const last = source.lastIndexOf("\n") + 1;
        await field.evaluate(
          (box, at) => (box as HTMLTextAreaElement).setSelectionRange(at, at),
          last + column,
        );
        await pressKeys(
          page,
          column === 0 ? "ArrowRight" : "ArrowLeft",
          column === 0 ? "ArrowLeft" : "ArrowRight",
        );
        const [, , goal] = await readCaretX();
        await rendered(page);
        const still = await readStill(field);
        const lines = source.split("\n");
        const landed: (readonly [number, number, number])[] = [];
        for (let i = 0; i < lines.length - 1; i += 1) {
          await page.keyboard.press("ArrowUp");
          landed.push(await readCaretX());
          await rendered(page);
          expectListClose(await readStill(field), still, 0.5, landed);
        }
        expect(landed.map(([line]) => line)).toEqual(
          Array.from({ length: lines.length - 1 }, (_, i) => lines.length - 2 - i),
        );
        const reversed = lines.slice(0, -1).reverse();
        for (let i = 0; i < landed.length; i += 1) {
          const [, at, x] = landed[i]!;
          if (column === 0) expect(at).toBe(0);
          else if (reversed[i]!.length > column + 2) expectNear(x, goal, 9);
        }
      });
    }
  },
);

test(
  "line keys step by the rows a wrapped line shows",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const field = await openKeepRootsDraft(page, serve);
    await writeField(
      field,
      "The quick brown fox jumps over the lazy dog while the cat watches from the " +
        "window sill and wonders whether any of this is worth getting up for on a " +
        "Saturday afternoon in late November when the light is already going. ".repeat(
          2,
        ),
    );
    await rendered(page);
    const rows = await field.evaluate((box) => {
      const line = (window as ChromeTestWindow)
        .__lfRoots!.get(box)!
        .querySelector(".cm-line")!;
      const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      const character = document.createRange();
      const found: number[] = [];
      let top = -Infinity;
      let at = 0;
      for (let text = texts.nextNode(); text; text = texts.nextNode()) {
        const t = text as Text;
        for (let i = 0; i < t.length; i += 1) {
          character.setStart(t, i);
          character.setEnd(t, i + 1);
          const { top: y } = character.getBoundingClientRect();
          if (y > top + 1) {
            found.push(at + i);
            top = y;
          }
        }
        at += t.length;
      }
      return found;
    });
    expect(rows.length).toBeGreaterThanOrEqual(4);

    const selectRange = (a: number, h: number) =>
      field.evaluate(
        (box, [s, e]: readonly [number, number]) =>
          (box as HTMLTextAreaElement).setSelectionRange(s, e),
        [a, h] as const,
      );
    const pressed = async (keys: readonly string[]) => {
      const landed: number[] = [];
      for (const key of keys) {
        await page.keyboard.press(key);
        landed.push(
          await field.evaluate((box) => {
            const el = box as HTMLTextAreaElement;
            return el.selectionDirection === "backward"
              ? el.selectionStart
              : el.selectionEnd;
          }),
        );
      }
      return landed;
    };

    await test.step("the key to a row's start goes there and draws the caret there", async () => {
      await selectRange(rows[1]! + 5, rows[1]! + 5);
      await page.keyboard.press(ROW_END);
      await selectRange(rows[2]! + 5, rows[2]! + 5);
      expect(await pressed([ROW_START])).toEqual([rows[2]]);
      expect(
        await field.evaluate(async (box) => {
          const root = (window as ChromeTestWindow).__lfRoots!.get(
            box,
          )! as ShadowRoot & {
            getSelection?: () => Selection | null;
          };
          const sel = root.getSelection?.() ?? document.getSelection()!;
          const focus = () => [sel.focusNode, sel.focusOffset] as const;
          const before = focus();
          const heard = new Promise<void>((done) =>
            document.addEventListener("selectionchange", () => setTimeout(done), {
              once: true,
            }),
          );
          sel.modify("move", "backward", "lineboundary");
          if (focus().some((v, i) => v !== before[i])) await heard;
          return (box as HTMLTextAreaElement).selectionStart;
        }),
      ).toBe(rows[2]);
    });

    await test.step("a second press leaves the caret at its row's edge", async () => {
      await selectRange(rows[2]! + 5, rows[2]! + 5);
      expect(await pressed([ROW_START, ROW_START])).toEqual([rows[2], rows[2]]);
      await selectRange(rows[1]! + 5, rows[1]! + 5);
      const [first, second] = await pressed([ROW_END, ROW_END]);
      expect(first).toBe(second);
      expect(first!).toBeGreaterThanOrEqual(rows[2]! - 1);
      expect(first!).toBeLessThanOrEqual(rows[2]!);
    });

    await test.step("Shift+Down and Shift+Up move the selection's end a row", async () => {
      await selectRange(rows[1]!, rows[1]!);
      expect(
        await pressed(["Shift+ArrowDown", "Shift+ArrowDown", "Shift+ArrowUp"]),
      ).toEqual([rows[2], rows[3], rows[2]]);
    });

    await test.step("Shift and the key to a row's start end a selection there", async () => {
      await selectRange(rows[0]!, rows[2]! + 5);
      const start = `Shift+${ROW_START}`;
      expect(await pressed([start, start, "Shift+ArrowUp"])).toEqual([
        rows[2],
        rows[2],
        rows[1],
      ]);
    });

    await test.step("Down collapses a selection to where its highlight ended", async () => {
      await selectRange(rows[1]! + 5, rows[1]! + 5);
      await pressKeys(page, ROW_END, "Shift+ArrowLeft", "ArrowDown");
      expect(await pressed([ROW_START])).toEqual([rows[1]]);
    });

    await test.step("a second press goes on to a line's marker", async () => {
      for (const source of ["- First line", "> First line"]) {
        await writeField(field, source);
        await selectRange(8, 8);
        expect(await pressed([ROW_START, ROW_START, ROW_START]), source).toEqual([
          2, 0, 0,
        ]);
        await page.keyboard.press(ROW_END);
      }
    });
  },
);

test("a new line in an open fence starts in its code", async ({ page, serve }) => {
  const field = await openKeepRootsDraft(page, serve);
  const readLastLine = () =>
    field.evaluate((box) => {
      const lines = [
        ...(window as ChromeTestWindow)
          .__lfRoots!.get(box)!
          .querySelectorAll(".cm-line"),
      ];
      const fence = lines
        .find((line) => line.textContent?.includes("```"))!
        .getBoundingClientRect();
      const last = lines.at(-1)!;
      const r = last.getBoundingClientRect();
      const style = getComputedStyle(last);
      const words = lines.slice(-2).map((line) => {
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node as Text;
          const at = text.data.search(/\S/);
          if (text.parentElement?.closest(".lf-md-unseen") || at < 0) continue;
          const range = document.createRange();
          range.setStart(text, at);
          range.setEnd(text, at + 1);
          return range.getBoundingClientRect().left;
        }
        return null;
      });
      return {
        box: [r.left - fence.left, r.top - fence.top, r.width] as const,
        face: [style.fontFamily, style.backgroundColor] as const,
        words,
      };
    });

  for (const [name, lines] of [
    ["draft", ["```", "one", ""]],
    ["item", ["- item", "  ```", "  one", "  "]],
  ] as const) {
    await test.step(name, async () => {
      await pressKeys(page, "ControlOrMeta+a", "Backspace");
      await expect(field).toHaveJSProperty("value", "");
      for (let at = 0; at < lines.length; at += 1) {
        if (at > 0) {
          const before = await field.evaluate(
            (el) => (el as HTMLTextAreaElement).value,
          );
          await page.keyboard.press("Shift+Enter");
          const after = await field.evaluate((el) => (el as HTMLTextAreaElement).value);
          for (let i = 0; i < after.length - before.length - 1; i += 1) {
            await page.keyboard.press("Shift+ArrowLeft");
          }
        }
        await page.keyboard.type(lines[at]!);
      }
      await expect(field).toHaveJSProperty("value", lines.join("\n"));
      await rendered(page);
      const empty = await readLastLine();
      await page.keyboard.type("two");
      await expect(field).toHaveJSProperty("value", `${lines.join("\n")}two`);
      await rendered(page);
      const typed = await readLastLine();
      expectListClose(typed.box, empty.box, 0.5, { empty, typed });
      expect(typed.face).toEqual(empty.face);
      expectNear(typed.words[1]!, typed.words[0]!, 0.5);
    });
  }
});

test("typed marks end a pasted fence, and the arrows add nothing", async ({
  page,
  serve,
}) => {
  const field = await openKeepRootsDraft(page, serve);
  await page.keyboard.type("it says:");
  await pressKeys(page, "Shift+Enter", "Shift+Enter");
  await page.keyboard.type("```");
  await page.keyboard.press("Shift+Enter");
  await page.evaluate((text) => {
    addEventListener(
      "copy",
      (event) => {
        event.clipboardData!.setData("text/plain", text);
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      { capture: true, once: true },
    );
    addEventListener(
      "keydown",
      (event) => {
        event.preventDefault();
        document.execCommand("copy");
      },
      { capture: true, once: true },
    );
  }, "Read access\nRead and write");
  await pressKeys(page, "F9", "ControlOrMeta+v");
  const code = "it says:\n\n```\nRead access\nRead and write";
  await expect(field).toHaveJSProperty("value", code);
  await pressKeys(page, "ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowDown");
  await expect(field).toHaveJSProperty("value", code);
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("```");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("is it admin?");
  await expect(field).toHaveJSProperty("value", `${code}\n\`\`\`\nis it admin?`);
  await rendered(page);
  expect(
    await field.evaluate((box) =>
      [
        ...(window as ChromeTestWindow)
          .__lfRoots!.get(box)!
          .querySelectorAll(".cm-line"),
      ].map((line) => [line.textContent, line.classList.contains("lf-md-code-block")]),
    ),
  ).toEqual([
    ["it says:", false],
    ["", false],
    ["```", true],
    ["Read access", true],
    ["Read and write", true],
    ["```", true],
    ["is it admin?", false],
  ]);
});
