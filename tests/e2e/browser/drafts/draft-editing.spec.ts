/** Editing an `lf-draft` in place: opening it, caret and selection, exact Markdown
 *  source, saving and its controls, Enter, and comparing versions. */
import fs from "node:fs";
import path from "node:path";
import {
  type Browser,
  chromium,
  devices,
  type Locator,
  type Page,
} from "playwright/test";
import type * as CopyOutcomes from "../../../in_page/copy_outcomes.ts";
import type * as DraftDrawing from "../../../in_page/draft_drawing.ts";
import type * as Gestures from "../../../in_page/gestures.ts";
import type * as Posts from "../../../in_page/posts.ts";
import type * as VersionPicker from "../../../in_page/version_picker.ts";
import {
  openPanelThread,
  pageComment,
  panelField,
  undo,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { DRAFT_TEXT, JOURNEY_V1, JOURNEY_V2 } from "../../harness/pages.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import { exampleMediaDir } from "../../harness/session.ts";
import { changeBar } from "../../harness/change-bars.ts";
import {
  allowClipboard,
  availableCommands,
  compareWith,
  copiedText,
  draftControl,
  heldFrames,
  holdMatching,
  holdRoutes,
  openPage,
  pressDraftControl,
  refuse,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
  wordPoint,
} from "../../harness/waits.ts";
import {
  consumeBrowserErrors,
  httpErrorConsole,
  takeBrowserErrors,
  withLaunchedWatchedBrowser,
} from "../../harness/watches.ts";
import { expectNear } from "../margin/helpers.ts";
import { holdSelection } from "../navigation/helpers.ts";
import { appendComment } from "../threads/support.ts";
import { boxOf, HOLD_MOTION } from "../widgets/helpers.ts";
import {
  expectErrorWaitsInMenu,
  expectPanelSays,
  fieldPress,
  heardDraft,
  MARGIN_EDITOR_ROOTS,
  postDraftEdit,
  press,
  readCaret,
  setCaret,
  storedDraftText,
  tellOfEdits,
  untilDraftSettled,
} from "./helpers.ts";
import {
  caretTruthfulProbe,
  draftBoxes,
  draftBoxParityDiffs,
  movedGlyphs,
} from "./probes.ts";

test.use({ watchShifts: false });

const copyOutcomes = inPage<typeof CopyOutcomes>("tests/in_page/copy_outcomes.js");
const draftDrawing = inPage<typeof DraftDrawing>("tests/in_page/draft_drawing.js");
const gestures = inPage<typeof Gestures>("tests/in_page/gestures.js");
const posts = inPage<typeof Posts>("tests/in_page/posts.js");
const versionPicker = inPage<typeof VersionPicker>("tests/in_page/version_picker.js");

const CHROME_ROOT = "body > div.lf-chrome";
const PICTURE_NAME = "051bee487bfb5d13.png";
const MOBILE = {
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
};

interface DraftWindow extends Window {
  marginEditorRoots?: WeakMap<Element, ShadowRoot>;
  __lfHeld?: Animation[];
  __open?: boolean;
  observedS?: KeyboardEvent[];
}
type RectTuple = readonly [number, number, number, number];
interface DrawnSnapshot {
  readonly height: number;
  readonly boxes: Readonly<Record<string, RectTuple>>;
}

const escapeHtml = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function indexOfExact(haystack: string, needle: string): number {
  const at = haystack.indexOf(needle);
  expect(at, `expected ${JSON.stringify(needle)} in source`).toBeGreaterThanOrEqual(0);
  return at;
}

const fieldValue = (f: Locator) =>
  f.evaluate((el) => (el as HTMLTextAreaElement).value);
const caretPos = (f: Locator) =>
  f.evaluate((el) => (el as HTMLTextAreaElement).selectionStart);
const expectVal = (ed: Locator, val: string) =>
  expect(ed).toHaveJSProperty("value", val);
const openLatest = (page: Page) => versionPicker.call("openLatest", page);
const oneDraft = (title: string, id: string, pre: string, extra = "") =>
  `<h1>${title}</h1><lf-draft id="${id}"><pre>${pre}</pre></lf-draft>${extra}`;

async function openEdit(page: Page, id: string): Promise<Locator> {
  await draftControl(page, "edit", id).click();
  const editor = page.locator(`#${id} leaf-text`);
  await expect(editor).toBeFocused();
  return editor;
}

async function openWithRoots(page: Page, url: string): Promise<Page> {
  await page.addInitScript(MARGIN_EDITOR_ROOTS);
  return openPage(page, url);
}

async function serveDraft(
  serve: ServeFixture,
  page: Page,
  title: string,
  body: string,
  opts?: {
    readonly roots?: boolean;
    readonly head?: string;
    readonly serveOpts?: Parameters<ServeFixture>[1];
  },
): Promise<ServedPage> {
  const served = await serve(
    leafPage(title, body, opts?.head ? { head: opts.head } : undefined),
    opts?.serveOpts,
  );
  await (opts?.roots ? openWithRoots(page, served.url) : openPage(page, served.url));
  return served;
}

async function mobilePage(browser: Browser, url: string): Promise<Page> {
  return openPage(await browser.newPage(MOBILE), url);
}

function expectTupleNear(
  actual: readonly number[],
  expected: readonly number[],
  tol: number,
  label: string,
) {
  expect(actual.length, label).toBe(expected.length);
  for (let i = 0; i < expected.length; i += 1) {
    expectNear(actual[i]!, expected[i]!, tol, `${label}[${i}]`);
  }
}

function expectDrawnNear(
  actual: DrawnSnapshot,
  expected: DrawnSnapshot,
  tol: number,
  opts?: {
    readonly heightTol?: number;
    readonly keys?: readonly string[];
    readonly prefixLen?: number;
  },
) {
  const keys = opts?.keys ?? Object.keys(expected.boxes);
  const slice = opts?.prefixLen ?? 4;
  for (const key of keys) {
    const exp = expected.boxes[key];
    const act = actual.boxes[key];
    expect(exp, `missing expected drawn word ${key}`).toBeDefined();
    expect(act, `missing actual drawn word ${key}`).toBeDefined();
    expectTupleNear(act!.slice(0, slice), exp!.slice(0, slice), tol, key);
  }
  if (!opts?.keys)
    expectNear(actual.height, expected.height, opts?.heightTol ?? tol, "height");
}

async function modClick(page: Page, x: number, y: number): Promise<void> {
  await page.keyboard.down("ControlOrMeta");
  try {
    await page.mouse.click(x, y);
  } finally {
    await page.keyboard.up("ControlOrMeta");
  }
}

async function composeIme(page: Page, words: string): Promise<void> {
  if (page.context().browser()?.browserType().name() === "chromium") {
    const session = await page.context().newCDPSession(page);
    try {
      const end = { selectionStart: words.length, selectionEnd: words.length };
      await session.send("Input.imeSetComposition", { text: words, ...end });
      await session.send("Input.insertText", { text: words });
    } finally {
      await session.detach();
    }
  } else {
    await page.keyboard.insertText(words);
  }
}

async function waitPicturesComplete(page: Page, draftId: string, requireAny = false) {
  await page.waitForFunction(
    ([id, needOne]: readonly [string, boolean]) => {
      const ed = document.querySelector(`#${id} leaf-text`);
      const root = ed ? (window as DraftWindow).marginEditorRoots?.get(ed) : undefined;
      if (!root) return false;
      const pics = [...root.querySelectorAll<HTMLImageElement>("img.lf-md-picture")];
      return (!needOne || pics.length > 0) && pics.every((img) => img.complete);
    },
    [draftId, requireAny] as const,
  );
}

function draftAsDrawn(
  draft: Locator,
  words: readonly string[],
): Promise<DrawnSnapshot> {
  return draft.evaluate(
    (el, targetWords: readonly string[]) => {
      const box = el.getBoundingClientRect();
      const editor = el.querySelector("leaf-text");
      const root = editor
        ? (window as DraftWindow).marginEditorRoots?.get(editor)
        : el.querySelector(".lf-draft-body");
      if (!root) throw new Error("missing draft root");
      const at = (node: Element | Range): RectTuple => {
        const r = node.getBoundingClientRect();
        return [r.left - box.left, r.top - box.top, r.width, r.height];
      };
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const boxes: Record<string, RectTuple> = {};
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (
          node.parentElement?.closest(
            ".lf-md-unseen, .lf-md-mark, code[data-lf-formula]",
          )
        )
          continue;
        const text = node.nodeValue ?? "";
        for (const word of targetWords) {
          const i = text.indexOf(word);
          if (i < 0 || word in boxes) continue;
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          boxes[word] = at(range);
        }
      }
      const picture = root.querySelector("img:not(.cm-widgetBuffer)");
      if (picture) boxes["picture"] = at(picture);
      return { height: box.height, boxes };
    },
    [...words],
  );
}

const actionValues = async (served: ServedPage) =>
  (await served.readEvents())
    .filter((e) => e["kind"] === "action")
    .map((e) => (e["detail"] as { value?: unknown } | undefined)?.value);

const DRAFT_BLOCKS = `# Workshop

The morning starts at nine. Read the [setup guide](https://example.com/setup) first.

Two paragraphs stand a \` gap \` apart.

- one  **bold** item
- a second with \`inline\`

\`\`\`
leaf page init ./workshop
\`\`\`

    pnpm install --frozen-lockfile

> ### Quoted
>
> Practice beats theory.
>
## Heading two

![Room layout](/media/${PICTURE_NAME})

| Room   | Chairs |
| ------ | -----: |
| \`hall\` |     40 |
| Annex  |     12 |

Tables seat four.`;

const STACKED = `> ![Room layout](/media/${PICTURE_NAME})
> - quoted item
> - another item
- outer item
>     ledger total

# Heading over ink
    indented ink

Closing words.`;

const NESTED = `Opening words.

- outer item
  - nested item
  - deeper item
- next item

1. Step one

       indented words

2. Finish two

> > Deep quote
> > runs on

Closing words.`;

const UNDRAWN = `Over the definition.

[guide]: https://example.com/guide
After the [definition][guide].

-\x20
  Beneath a bare marker.

> One quoted paragraph.
>
> Another quoted paragraph.

## Spaced by the page
Close under its heading.`;

const NAMED_PICTURES = `![Room layout][room]

![Room
layout](/media/${PICTURE_NAME})

[room]: /media/${PICTURE_NAME}`;

const LINES = `# A heading long enough to wrap in this box breaks its lines where the field opening over it does

18 Fennel Street
  Leeds LS2 7EW

Dear Mr Dunmore,
Here is the invitation in \`inline code\`.

- An item of two lines
  keeps its marker

> Two lines
> quoted here

Many thanks,
K. Haddad`;

const EDGES: readonly (readonly [string, string, readonly string[]])[] = [
  ["trailing blank lines", "Alpha\n\n\n", ["Alpha"]],
  ["a heading over a last line", "# Go\n", ["Go"]],
  [
    "a definition the field wraps",
    "Para one.\n\n[ref]: https://example.com/a/long/path/that/wraps/at/a/narrow/width/again/and/again\nAfter the [definition][ref].",
    ["Para", "After"],
  ],
  ["an item holding a definition", "- [link]: /x\n\n- second item", ["second"]],
  ["a table", "| Step | Owner |\n| --- | --- |\n| Freeze | Ana |", ["Owner", "Ana"]],
  ["no words", "", []],
];

const GLYPH_PARITY_DRAFT = `Opening anchor line.

##

External links: [P](https://example.com)., [sparkjoy](https://github.com/max-sixty/sparkjoy), which continues, and https://example.com/T. end.

Kerning: T[o](#sec) [replay](#sec), ~~stray~~, V\\., and y\\, end.

Entities: doesn&rsquo;t, sparkjoy&rsquo;s, T&rsquo;s, V&rsquo;s, &ldquo;A&rdquo;, end.

Edge links: [![alt](/p.png)](https://example.com), tail and empty:[](https://example.com)tail.

[ Spaces](#sec) that open a link, [ here](#sec) and [ ](#sec), end.

Code spaces: a \` \` here, \` b\` next, \`c  d\` then \`e \` end, and \`one
two\` over two lines, \`
three
\` over three.

Trailing anchor line.`;

const CELLS = `| Step | Owner | Day |
| --- | --- | --- |
| Thaw | Bo | noon \\| |
| Melt | Cy |  |
| Freeze | Ana | Monday |`;

const COPIED_DRAFT = leafPage(
  "Copied draft",
  oneDraft("Copied draft", "note", "Saved words."),
);

const PRICE_EMAIL = `Hi all,

Prices go up on 1 February.

Wages are up 22%. We open late on Sundays.

We have put in a training board.

Jo`;
const BOARD = "We have put in a training board.\n\n";
const emailPage = (words: string) =>
  leafPage("Email", oneDraft("Email", "email", words));

async function editEmail(page: Page, before: string): Promise<Locator> {
  const editor = await openEdit(page, "email");
  await setCaret(editor, indexOfExact(PRICE_EMAIL, before) + before.length);
  return editor;
}

const HIDING_PLACES: Readonly<Record<string, readonly [string, string]>> = {
  "a wrapped line": ["We moved^\nand it helped.", " it now"],
  "a wrapped line, two spaces typed": ["We moved.^\nAnd it helped.", "  It did"],
  "a wrapped line ending in a space": ["We moved^ \nand it helped.", " it now"],
  "above an empty last line": ["Alpha.\n\n^\n", "one two"],
  "an item's wrapped line": ["- We moved^\n  and it helped.", " it now"],
  "an item's start": ["- ^We moved.", "now it "],
  "a quote's wrapped line": ["> We moved^\n> and it helped.", " it now"],
  "a quote's start": ["> ^We moved.", "now it "],
  "a break of two spaces": ["We moved^  \nand it helped.", " it now"],
  "a backslash ending its line": ["We moved^\\\nand it helped.", " it now"],
  "a double space": ["We^  moved.", " it now"],
  "a heading": ["# We^\n\nmoved.", " it now"],
  "an underlined heading": ["We^\nmoved\n---", " it now"],
  "a code span": ["We `moved^` it.", " it now"],
  "a wrapped code span": ["We `moved^\nit`.", " it now"],
  "bold words": ["We **moved^\nit**.", " it now"],
  "a link's words": ["We [moved^\nit](https://a.example).", " it now"],
  "code in an item": ["- We\n  ```\n  moved^\n  ```", " it now"],
  "a head's cell": ["| We^ | it |\n| - | - |\n| moved | it |", " it now"],
  "a cell": ["| a | b |\n| - | - |\n| We^ | it |", " it now"],
  "a cell's start": ["| a | b |\n| - | - |\n| We | ^it |", "now it "],
  "a last cell": ["| a | b |\n| - | - |\n| We | it^ |", " it now"],
  "an empty cell": ["| a | b |\n| - | - |\n| We | ^ |", "it now"],
  "a row left open": ["| a | b |\n| - | - |\n| We | it^", " it now"],
};

const FORMULAS_DRAFT = `## Threshold with $\`\\alpha\`$

Asking it to estimate $\`\\beta\`$ alongside that threshold gives it a clear anchor, while $\`2^\\beta\`$ and $\`\\frac{a}{b}\`$, keep their place.

Paragraph with **bold $\`\\gamma\`$**, *italic $\`\\delta\`$*, and [link $\`\\epsilon\`$](https://example.com/e) end.

> Quoted $\`\\theta\`$ before display:
>
> \`\`\`math
> E = mc^2
> \`\`\`
>
> After quote math.

- List item with $\`\\lambda\`$
- \`\`\`math
  a^2 + b^2 = c^2
  \`\`\`
- Next list item after display math.

| Metric | Formula |
| --- | --- |
| Rate | $\`\\mu = 0.25\`$ |

Multiline $\`x +
y\`$ span.

\`\`\`math
a_1 + a_2 + a_3 + a_4 + a_5 + a_6 + a_7 + a_8 + a_9 + a_{10} + a_{11} + a_{12} + a_{13} + a_{14} + a_{15} + a_{16}
\`\`\`

Closing plain paragraph.`;

const BROKEN_FORMULAS_DRAFT = `Broken inline $\`\\frac{a}{\`$ stays code.

\`\`\`math
\\frac{a}{
\`\`\`

After broken display math.`;

test("double-clicking selects prose and Edit carries selection in place", async ({
  page,
  serve,
}) => {
  const served = await serve(JOURNEY_V1);
  await openPage(page, served.url);
  const metrics = (sel: string) =>
    page.evaluate((sub: string) => {
      const el = document.querySelector(`#draft-ops ${sub}`)!;
      const s = getComputedStyle(el);
      const b = el.getBoundingClientRect();
      return [
        b.x + Number.parseFloat(s.paddingLeft) + Number.parseFloat(s.borderLeftWidth),
        b.y + Number.parseFloat(s.paddingTop) + Number.parseFloat(s.borderTopWidth),
        b.width,
        b.height,
      ];
    }, sel);
  const read = await metrics(".lf-draft-body");
  const host = await boxOf(page.locator("#draft-ops"));
  const band = { x: host.x - 4, y: host.y - 4, width: host.width / 2, height: 4 };
  const inside = { x: host.x, y: host.y, width: 40, height: 40 };
  const outsideBefore = await page.screenshot({ clip: band });
  const insideBefore = await page.screenshot({ clip: inside });

  const spot = await wordPoint(page.locator("#draft-ops .lf-draft-body"), "migration");
  await page.mouse.dblclick(spot.x, spot.y);
  const editor = page.locator("#draft-ops leaf-text");
  await expect(editor).toHaveCount(0);
  expect(await page.evaluate(() => (getSelection()?.toString() ?? "").trim())).toBe(
    "migration",
  );
  await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();

  const pencil = draftControl(page, "edit", "draft-ops");
  await pencil.click();
  await expect(editor).toBeFocused();
  expect(await page.screenshot({ clip: band })).toEqual(outsideBefore);
  expect(await page.screenshot({ clip: inside })).not.toEqual(insideBefore);
  expect(await metrics("leaf-text")).toEqual(read);
  expect(await boxOf(page.locator("#draft-ops"))).toEqual(host);
  expect(
    await page.evaluate(() => {
      const sel = getSelection();
      const body = document.querySelector("#draft-ops .lf-draft-body");
      return Boolean(sel && sel.rangeCount > 0 && body && sel.containsNode(body, true));
    }),
  ).toBe(false);
  expect(
    await editor.evaluate((el) => {
      const t = el as HTMLTextAreaElement;
      return t.value.slice(t.selectionStart, t.selectionEnd);
    }),
  ).toBe("migration");

  await page.keyboard.press("Escape");
  await expect(page.locator("#draft-ops")).toBeFocused();
  await expect(pencil).toHaveAttribute("aria-expanded", "false");
  expect(await boxOf(page.locator("#draft-ops"))).toEqual(host);

  await draftControl(page, "edit", "draft-ops").click();
  await expect(editor).toBeVisible();
  await page.emulateMedia({ media: "print" });
  expect(await page.locator("#draft-ops").innerText()).toBe(DRAFT_TEXT);
  await page.emulateMedia({ media: "screen" });
});

for (const [inPane, formatted, label] of [
  [false, true, "document-markdown"],
  [true, false, "pane-plain"],
] as const) {
  test(`opening a visible line in a long draft preserves the reading position (${label})`, async ({
    page,
    serve,
  }) => {
    const text = formatted
      ? [
          ...Array.from(
            { length: 7 },
            (_, idx) =>
              `## Section ${idx + 1}: Calibration and cost\n\n` +
              `Paragraph ${idx + 1} runs across several wrapped lines so its real height differs from a single-line estimate, holding **bold phrases** and \`inline_token_${idx + 1}\` whose wrapping must stay stable when opening.\n\n` +
              `- First bullet ${idx + 1} wrapping onto a second line at reading width with a clear explanation.\n` +
              `- Second bullet ${idx + 1} ending cleanly.\n\n` +
              "> A quoted note explaining how the threshold behaves across long sessions where context accumulates over many turns.\n\n" +
              `\`\`\`python\nvalue_${idx + 1} = score(tokens, threshold=0.${idx + 1})\n\`\`\``,
          ),
          "## Closing section\n\nLine 30: The **release note** remains `editable` across the transition.\n\nFinal trailing paragraph after the closing section.",
        ].join("\n\n")
      : Array.from(
          { length: 60 },
          (_, i) => `Line ${i}: The release note remains editable.`,
        ).join("\n");
    const draftHtml = `<lf-draft id="long-draft"><pre>${escapeHtml(text)}</pre></lf-draft>`;
    const body = inPane
      ? `<header><h1>Release notes</h1></header><lf-pane id="reading" label="Notes">${draftHtml}</lf-pane>`
      : `<h1>Release notes</h1>${draftHtml}<p>Following words.</p>`;
    const served = await serve(
      leafPage("Long draft", body, { layout: inPane ? "workspace" : "column" }),
    );
    await openWithRoots(page, served.url);
    await resized(page, 800, 900);

    const longDraft = page.locator("#long-draft");
    const longBody = longDraft.locator(".lf-draft-body");
    await longDraft.evaluate(
      (el, y: number) => {
        (el.closest("lf-pane") ? el : document.scrollingElement!).scrollTop +=
          y - innerHeight / 2;
      },
      (await wordPoint(longBody, "Line 30:")).y,
    );
    await scrollSettled(page);
    const point = await wordPoint(longBody, "Line 30:");
    expect(point.y).toBeGreaterThan(60);
    expect(point.y).toBeLessThan(850);

    const reading = () =>
      page.evaluate(() => ({
        page: document.scrollingElement!.scrollTop,
        draft: document.querySelector("#long-draft")!.scrollTop,
        top: document.querySelector("#long-draft")!.getBoundingClientRect().top,
      }));
    const before = await reading();
    const toolsBox = await boxOf(longDraft.locator(".lf-draft-tools"));
    expect(toolsBox.y).toBeGreaterThanOrEqual(0);
    expect(toolsBox.y).toBeLessThan(120);
    if (!inPane) {
      expect(before.top).toBeLessThan(0);
      expect(toolsBox.y).toBeGreaterThan(before.top);
    }

    const editor = await openEdit(page, "long-draft");
    expect(await reading()).toEqual(before);
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
    expect(await reading()).toEqual(before);

    const words = formatted ? ["Line 30:", "Final"] : ["Line 30:"];
    const shown = await draftAsDrawn(longDraft, words);
    await modClick(page, point.x, point.y);
    await expect(editor).toBeFocused();
    await rendered(page);
    expect(await reading()).toEqual(before);
    expectDrawnNear(await draftAsDrawn(longDraft, words), shown, 0.01);
    const offset = await caretPos(editor);
    const line30 = indexOfExact(text, "Line 30:");
    expect(offset).toBeGreaterThanOrEqual(line30);
    expect(offset).toBeLessThanOrEqual(line30 + 8);
    await expectVal(editor, text);
  });
}

test("a draft edits where it reads", async ({ page, serve }) => {
  const pictureBytes = fs.readFileSync(path.join(exampleMediaDir(), PICTURE_NAME));
  await serveDraft(
    serve,
    page,
    "Draft faces",
    `<h1>Draft faces</h1><lf-draft id="faces"><pre>${DRAFT_BLOCKS}</pre></lf-draft>` +
      `<lf-draft id="named"><pre>${NAMED_PICTURES}</pre></lf-draft>` +
      `<lf-draft id="lines"><pre>${LINES}</pre></lf-draft>` +
      `<lf-draft id="stacked"><pre>${STACKED}</pre></lf-draft>` +
      `<lf-draft id="nested"><pre>${NESTED}</pre></lf-draft>` +
      `<lf-draft id="undrawn"><pre>${UNDRAWN}</pre></lf-draft>`,
    {
      roots: true,
      head: "<style>blockquote p + p { margin-top: 2em } li > p { margin-block: 0.2em } h2 + p { margin-top: 0 }</style>",
      serveOpts: { files: { [`media/${PICTURE_NAME}`]: pictureBytes } },
    },
  );

  await test.step("a draft of every block", async () => {
    const draft = page.locator("#faces");
    const words = [
      "Workshop",
      "morning",
      "guide",
      "first",
      "Two",
      "apart",
      "bold",
      "inline",
      "leaf",
      "pnpm",
      "Quoted",
      "Practice",
      "Heading",
      "Chairs",
      "hall",
      "Annex",
      "Tables",
    ];
    await draft
      .locator(".lf-draft-body img")
      .evaluate((img) => (img as HTMLImageElement).decode());
    const shown = await draftAsDrawn(draft, words);
    await openEdit(page, "faces");
    await waitPicturesComplete(page, "faces", true);
    await rendered(page);
    const editing = await draftAsDrawn(draft, words);
    expectDrawnNear(editing, shown, 0.01);

    let box = await boxOf(draft);
    await page.mouse.click(
      box.x + editing.boxes["leaf"]![0] + 2,
      box.y + editing.boxes["leaf"]![1] + 5,
    );
    await rendered(page);
    expectDrawnNear(await draftAsDrawn(draft, words), editing, 0.01, {
      keys: ["Tables"],
    });

    await page.mouse.click(
      box.x + editing.boxes["picture"]![0] + 20,
      box.y + editing.boxes["picture"]![1] + 20,
    );
    await rendered(page);
    const opened = await draftAsDrawn(draft, words);
    expect(opened.boxes["picture"]!.slice(2)).toEqual(
      editing.boxes["picture"]!.slice(2),
    );
    expect(opened.boxes["picture"]![1]).toBeGreaterThan(editing.boxes["picture"]![1]);

    await draft.evaluate(
      (el, y: number) => scrollBy(0, el.getBoundingClientRect().top + y - 200),
      opened.boxes["Annex"]![1],
    );
    box = await boxOf(draft);
    await page.mouse.click(
      box.x + opened.boxes["Annex"]![0] + 2,
      box.y + opened.boxes["Annex"]![1] + 5,
    );
    await expect(draft.locator("leaf-text")).toBeFocused();
    await rendered(page);
    expect(
      await draft.evaluate(
        (el) =>
          (window as DraftWindow)
            .marginEditorRoots!.get(el.querySelector("leaf-text")!)!
            .querySelectorAll(".lf-md-pipe.lf-md-mark").length,
      ),
    ).toBeGreaterThan(0);
    expectDrawnNear(await draftAsDrawn(draft, words), editing, 0.01, {
      keys: ["Chairs", "hall", "Annex", "Tables"],
    });

    const lastLineTop = () =>
      draft.evaluate(
        (el) =>
          [
            ...(window as DraftWindow)
              .marginEditorRoots!.get(el.querySelector("leaf-text")!)!
              .querySelectorAll(".cm-line"),
          ]
            .at(-1)!
            .getBoundingClientRect().top,
      );
    await press(page, "ControlOrMeta+End", "Enter", "Enter");
    await rendered(page);
    const before = await lastLineTop();
    await page.keyboard.type("N");
    await rendered(page);
    expectNear(await lastLineTop(), before, 0.5, "new paragraph top");
    await page.keyboard.press("Escape");
  });

  await test.step("a picture a reference names", async () => {
    const named = await openEdit(page, "named");
    await rendered(page);
    const pictures = await named.evaluate((field) =>
      [
        ...(window as DraftWindow)
          .marginEditorRoots!.get(field)!
          .querySelectorAll<HTMLImageElement>("img.lf-md-picture"),
      ].map((img) => [img.getAttribute("src"), img.alt] as const),
    );
    expect(pictures).toHaveLength(1);
    expect(pictures[0]![0]).toBeTruthy();
    expect(pictures[0]![1]).toBe("Room layout");
    await page.keyboard.press("Escape");
  });

  for (const [draftId, words] of [
    ["stacked", ["quoted", "another", "outer", "ledger", "Heading", "indented"]],
    ["nested", ["outer", "deeper", "next", "Step", "indented", "Deep", "Closing"]],
    ["undrawn", ["Over", "After", "Beneath", "One", "Another", "Close"]],
  ] as const) {
    await test.step(`a draft whose boxes nest (${draftId})`, async () => {
      const draft = page.locator(`#${draftId}`);
      await draft
        .locator(".lf-draft-body img")
        .evaluateAll((imgs) =>
          Promise.all(imgs.map((img) => (img as HTMLImageElement).decode())),
        );
      const shown = await draftAsDrawn(draft, words);
      await openEdit(page, draftId);
      await waitPicturesComplete(page, draftId);
      await rendered(page);
      expectDrawnNear(await draftAsDrawn(draft, words), shown, 0.01);
      await page.keyboard.press("Escape");
    });
  }

  await test.step("a draft typed as lines", async () => {
    const draft = page.locator("#lines");
    const words = [
      "Fennel",
      "Leeds",
      "Dear",
      "invitation",
      "marker",
      "quoted",
      "thanks",
      "Haddad",
      "enough",
      "wrap",
      "breaks",
      "opening",
    ];
    const shown = await draftAsDrawn(draft, words);
    expect(shown.boxes["Fennel"]![1]).toBeLessThan(shown.boxes["Leeds"]![1]);
    expect(shown.boxes["Leeds"]![1]).toBeLessThan(shown.boxes["Dear"]![1]);
    expect(shown.boxes["Haddad"]![1]).toBeGreaterThan(shown.boxes["thanks"]![1]);
    expect(shown.boxes["Leeds"]![0]).toBeGreaterThan(shown.boxes["Dear"]![0] + 5);
    await openEdit(page, "lines");
    await rendered(page);
    expectDrawnNear(await draftAsDrawn(draft, words), shown, 0.01);
  });
});

test("a link whose mark ends past the line wraps as the prose does", async ({
  page,
  serve,
}) => {
  await serveDraft(
    serve,
    page,
    "Draft link mark",
    '<h1>Draft link mark</h1><lf-draft id="ending"><pre>Read on at https://foo.net/a/bravo tail</pre></lf-draft>' +
      '<lf-draft id="entity"><pre>See [&amp;amp;](https://e.com) end</pre></lf-draft>',
    { roots: true },
  );
  const draft = page.locator("#ending");
  await draft.evaluate((el) => {
    const body = el.querySelector(".lf-draft-body")!;
    const link = body.querySelector("a")!;
    const words = document.createRange();
    words.selectNodeContents(link);
    const end = [...words.getClientRects()].at(-1)!.right;
    const mark = link.getBoundingClientRect().right - end;
    const over = body.getBoundingClientRect().right - (end + mark / 2);
    (el as HTMLElement).style.width = `${el.getBoundingClientRect().width - over}px`;
  });
  const words = ["Read", "https", "bravo", "tail"];
  const shown = await draftAsDrawn(draft, words);
  expect(shown.boxes["bravo"]![1]).toBeGreaterThan(shown.boxes["Read"]![1]);
  await openEdit(page, "ending");
  await rendered(page);
  expectDrawnNear(await draftAsDrawn(draft, words), shown, 0.01);
  await page.keyboard.press("Escape");

  const entity = page.locator("#entity");
  const entityShown = await draftAsDrawn(entity, ["See", "end"]);
  const entityEditor = await openEdit(page, "entity");
  await rendered(page);
  await setCaret(entityEditor, 0);
  await rendered(page);
  expectDrawnNear(await draftAsDrawn(entity, ["See", "end"]), entityShown, 0.02, {
    keys: ["end"],
  });
});

test(
  "opening a draft keeps every glyph and punctuation in place",
  { tag: "@firefox" },
  async ({ context, serve }) => {
    const served = await serve(
      leafPage(
        "Draft glyph parity",
        "<h1>Draft glyph parity</h1>" +
          `<lf-draft id="parity"><pre>${escapeHtml(GLYPH_PARITY_DRAFT)}</pre></lf-draft>` +
          '<lf-draft id="bare-slash"><pre> \n- line\\\n  </pre></lf-draft>' +
          '<lf-draft id="broken-bold"><pre>&gt; - item **bol\\\n&gt;   d words** end</pre></lf-draft>',
      ),
    );
    const picture = fs.readFileSync(path.join(exampleMediaDir(), PICTURE_NAME));
    await context.route("**/p.png", (route) =>
      route.fulfill({ body: picture, contentType: "image/png" }),
    );
    const page = await openWithRoots(await context.newPage(), served.url);

    for (const draftId of ["bare-slash", "broken-bold", "parity"] as const) {
      const draft = page.locator(`#${draftId}`);
      await draft
        .locator(".lf-draft-body img")
        .evaluateAll((imgs) =>
          Promise.all(imgs.map((img) => (img as HTMLImageElement).decode())),
        );
      await rendered(page);
      const drawn = await draftDrawing.call("drawnGlyphs", draft);
      const savedBoxes = await draftBoxes(draft);

      await draft.hover();
      const editor = await openEdit(page, draftId);
      await waitPicturesComplete(page, draftId);
      await rendered(page);
      const reopenedEnd = await draftDrawing.call("drawnGlyphs", draft);
      const openedBoxes = await draftBoxes(draft);
      await setCaret(editor, 0);
      await rendered(page);
      const reopenedStart = await draftDrawing.call("drawnGlyphs", draft);

      expect(drawn.glyphs.length).toBeGreaterThan(0);
      expect(movedGlyphs(drawn, reopenedEnd, reopenedStart)).toEqual([]);
      expect(
        draftBoxParityDiffs(savedBoxes, openedBoxes, {
          checkHeight: draftId !== "bare-slash",
        }),
      ).toEqual([]);
      if (draftId !== "parity") {
        await page.keyboard.press("Escape");
        await rendered(page);
      }
    }

    const draft = page.locator("#parity");
    const editor = draft.locator("leaf-text");
    const markCount = () =>
      draft.evaluate(
        (d) =>
          (window as DraftWindow)
            .marginEditorRoots!.get(d.querySelector("leaf-text")!)!
            .querySelectorAll('[part="lf-external-mark"]').length,
      );
    const marksAway = await markCount();
    const editorValue = await fieldValue(editor);
    await setCaret(editor, indexOfExact(editorValue, "sparkjoy") + 7);
    await rendered(page);
    expect(await markCount()).toBe(marksAway);
    expect(await caretTruthfulProbe(page, draft)).toBeNull();
    for (const token of ["sparkjoy", "https://example.com/T"] as const) {
      await setCaret(editor, indexOfExact(editorValue, token) + token.length);
      await rendered(page);
      expect(await markCount()).toBe(marksAway - 1);
      expect(await caretTruthfulProbe(page, draft)).toBeNull();
    }
    await setCaret(editor, 0);
    await rendered(page);
    expect(await markCount()).toBe(marksAway);
    await page.keyboard.press("Escape");
  },
);

test("a wide draft on a ui page edits where it reads", async ({ page, serve }) => {
  const source = `${LINES}\n\n## Section two\n\n### Section three\n\n#### Subheading four\n\nClosing line under subheading.`;
  await serveDraft(
    serve,
    page,
    "UI draft",
    `<h1 id="page-h1">UI draft</h1><h4 id="page-h4">Page subheading</h4><lf-draft id="wide-ui" data-width="wide"><pre>${source}</pre></lf-draft>`,
    { roots: true, serveOpts: { packages: ["ui"], reading: false } },
  );
  const draft = page.locator("#wide-ui");
  const measure = await page.evaluate(() =>
    Number.parseFloat(
      getComputedStyle(document.querySelector("#page-h1")!).maxInlineSize,
    ),
  );
  expect((await boxOf(draft)).width).toBeGreaterThan(measure);
  const weights = await page.evaluate(() => {
    const cs = (s: string) => getComputedStyle(document.querySelector(s)!);
    return {
      pageH1: cs("#page-h1").fontWeight,
      pageH4Line: Number.parseFloat(cs("#page-h4").lineHeight),
      draftH1: cs("#wide-ui .lf-draft-body h1").fontWeight,
      draftH4: cs("#wide-ui .lf-draft-body h4").fontWeight,
      draftH4Line: Number.parseFloat(cs("#wide-ui .lf-draft-body h4").lineHeight),
      draftPLine: Number.parseFloat(cs("#wide-ui .lf-draft-body p").lineHeight),
    };
  });
  expect(weights.pageH1).toBe("600");
  expect(weights.pageH4Line).toBeLessThan(weights.draftPLine);
  expect(weights.draftH1).toBe("700");
  expect(weights.draftH4).toBe("700");
  expectNear(weights.draftH4Line, weights.draftPLine, 0.01, "draftH4Line");

  const words = ["enough", "Section", "Subheading", "Closing"];
  const shown = await draftAsDrawn(draft, words);
  expect(Object.keys(shown.boxes)).toEqual(expect.arrayContaining(words));
  await openEdit(page, "wide-ui");
  await rendered(page);
  expectDrawnNear(await draftAsDrawn(draft, words), shown, 1, { heightTol: 0.01 });
});

test(
  "opening a draft moves nothing after it",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await serveDraft(
      serve,
      page,
      "Draft edges",
      "<h1>Draft edges</h1>" +
        EDGES.map(
          ([, src], n) =>
            `<lf-draft id="e${n}"><pre>${escapeHtml(src)}</pre></lf-draft><p id="after-e${n}">Below the draft.</p>`,
        ).join(""),
      { roots: true },
    );
    await page.setViewportSize({ width: 340, height: 900 });
    const belowTop = (draft: Locator, id: string) =>
      draft.evaluate(
        (el, tid: string) =>
          document.getElementById(tid)!.getBoundingClientRect().top -
          el.getBoundingClientRect().top,
        id,
      );
    for (let n = 0; n < EDGES.length; n += 1) {
      const [name, , words] = EDGES[n]!;
      const draft = page.locator(`#e${n}`);
      await draft.scrollIntoViewIfNeeded();
      await rendered(page);
      const shown = await draftAsDrawn(draft, words);
      const after = await belowTop(draft, `after-e${n}`);
      const editor = await openEdit(page, `e${n}`);
      await rendered(page);
      expectDrawnNear(await draftAsDrawn(draft, words), shown, 1, {
        keys: words,
        prefixLen: 2,
      });
      expectNear(await belowTop(draft, `after-e${n}`), after, 1, name);
      await page.keyboard.press("Escape");
      await expect(editor).toHaveCount(0);
    }
  },
);

test(
  "keys go to a table row's own words",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await serveDraft(serve, page, "Cells", oneDraft("Cells", "cells", "Words."));
    for (const [name, open] of [
      ["draft", () => openEdit(page, "cells")],
      ["comment", () => pageComment(page)],
    ] as const) {
      await test.step(name, async () => {
        const field = await open();
        await writeField(field, CELLS);
        let held = CELLS;
        const stands = async (cell: string, typed: string) => {
          expect(held).toContain(cell);
          held = held.replace(cell, typed);
          expect(await fieldValue(field)).toBe(held);
        };

        await page.keyboard.press("End");
        await page.keyboard.type(" at noon");
        await stands("| Monday |", "| Monday at noon |");
        await page.keyboard.press("Space");
        await composeIme(page, "正午");
        await stands("| Monday at noon |", "| Monday at noon 正午 |");

        await page.keyboard.press("End");
        const last = await caretPos(field);
        await page.keyboard.press("Home");
        const stops = [await caretPos(field)];
        while (stops.at(-1)! < last) {
          await page.keyboard.press("ArrowRight");
          stops.push(await caretPos(field));
          expect(stops.at(-1)!).toBeGreaterThan(stops.at(-2)!);
        }
        await press(page, "ArrowUp", "End");
        await page.keyboard.type("by then");
        await stands("| Cy |  |", "| Cy | by then |");
        await press(page, "ArrowUp", "End");
        await page.keyboard.type(" or so");
        await stands("noon \\| |", "noon \\| or so |");

        for (const lead of ["", "> ", "- "] as const) {
          const rest = lead.replace("-", " ");
          held = lead + CELLS.replaceAll("\n", `\n${rest}`);
          await writeField(field, held);
          await page.keyboard.press("End");
          await page.keyboard.type(" at noon");
          await stands("| Monday |", "| Monday at noon |");
          await page.keyboard.press("Home");
          await page.keyboard.type("Deep ");
          await stands("| Freeze |", "| Deep Freeze |");
          held += `\n${rest}`;
          await writeField(field, held);
          await page.keyboard.press("End");
          expect(await caretPos(field)).toBe(held.length);
          expect(await fieldValue(field)).toBe(held);
        }
      });
    }
  },
);

test("a new bullet moves the rows below once", async ({ page, serve }) => {
  await serveDraft(
    serve,
    page,
    "New bullet",
    oneDraft(
      "New bullet",
      "list",
      "- outer item\n  - nested item\n- next item\n\nClosing words.",
    ),
    { roots: true },
  );
  const draft = page.locator("#list");
  const editor = await openEdit(page, "list");
  await press(page, "ControlOrMeta+Home", "ArrowDown", "End");
  await rendered(page);
  const below = async () => {
    const drawn = await draftAsDrawn(draft, ["next", "Closing"]);
    return [drawn.boxes["next"]![1], drawn.boxes["Closing"]![1]] as const;
  };
  const before = await below();
  await page.keyboard.press("Enter");
  await rendered(page);
  await expectVal(
    editor,
    "- outer item\n  - nested item\n  - \n- next item\n\nClosing words.",
  );
  const opened = await below();
  expect(opened[0] - before[0]).toBeGreaterThan(20);
  expect(opened[1] - before[1]).toBeGreaterThan(20);
  await page.keyboard.type("n");
  await rendered(page);
  expectTupleNear(await below(), opened, 0.01, "below after first letter");
});

test("a draft shows each blank line as its body does", async ({ page, serve }) => {
  const served = await serveDraft(
    serve,
    page,
    "Blank lines",
    oneDraft(
      "Blank lines",
      "typed",
      "Alpha.\n\nBravo.",
      '<lf-draft id="written"><pre>Alpha.\n\n\n\nBravo.</pre></lf-draft>',
    ),
    { roots: true },
  );
  const draft = page.locator("#typed");
  const words = ["Alpha", "Bravo", "Charlie", "two"];
  const editor = await openEdit(page, "typed");
  await rendered(page);
  const opened = await draftAsDrawn(draft, words);
  await setCaret(editor, 6);
  await editor.press("Enter");
  await editor.press("Enter");
  await rendered(page);
  let returned = await draftAsDrawn(draft, words);
  expect(returned.boxes["Bravo"]![1]).toBeGreaterThan(
    opened.boxes["Bravo"]![1] + opened.boxes["Alpha"]![3] / 2,
  );
  await page.keyboard.insertText("Charlie.");
  await rendered(page);
  expectNear(
    (await draftAsDrawn(draft, words)).boxes["Bravo"]![1],
    returned.boxes["Bravo"]![1],
    1,
  );
  await expectVal(editor, "Alpha.\n\nCharlie.\n\nBravo.");
  await editor.press("Enter");
  await editor.press("Enter");
  await rendered(page);
  returned = await draftAsDrawn(draft, words);
  await page.keyboard.insertText("D");
  await rendered(page);
  expectNear(
    (await draftAsDrawn(draft, words)).boxes["Bravo"]![1],
    returned.boxes["Bravo"]![1],
    1,
  );

  const source = "Alpha.\n\n\n\nBravo.\n\n```\none\n\n\ntwo\n```";
  await writeField(editor, source);
  await pressDraftControl(page, "save", "typed");
  await roundTrip(page);
  await expect(editor).toHaveCount(0);
  const shown = await draftAsDrawn(draft, words);
  await openEdit(page, "typed");
  await rendered(page);
  await expectVal(editor, source);
  expectDrawnNear(await draftAsDrawn(draft, words), shown, 1, {
    keys: ["Alpha", "Bravo", "two"],
  });
  await page.keyboard.press("Escape");

  const written = await openEdit(page, "written");
  await pressDraftControl(page, "save", "written");
  await expect(written).toHaveCount(0);
  expect(await actionValues(served)).toEqual([source]);
});

test(
  "IME selection and blank-line caret truthfulness",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await serveDraft(
      serve,
      page,
      "Draft IME and list blank lines",
      "<h1>Draft IME and list blank lines</h1>" +
        '<lf-draft id="inline"><pre>Some **bold** words</pre></lf-draft>' +
        '<lf-draft id="loose"><pre>\n\n- \n- Bring a mug\n\n\n- Meet in the hall</pre></lf-draft>' +
        '<lf-draft id="tight"><pre>- Alpha\n- Bravo</pre></lf-draft>',
      { roots: true },
    );
    const inline = await openEdit(page, "inline");
    await rendered(page);
    for (const via of ["insert", "type"] as const) {
      await setCaret(inline, 2, 16);
      if (via === "insert") await page.keyboard.insertText("Z");
      else await page.keyboard.type("Z");
      await rendered(page);
      expect(await fieldValue(inline)).toBe("SoZrds");
      await page.keyboard.press("ControlOrMeta+z");
      await rendered(page);
      expect(await fieldValue(inline)).toBe("Some **bold** words");
    }
    await page.keyboard.press("Escape");

    const measure = (locator: Locator) =>
      locator.evaluate((el) =>
        [
          ...(window as DraftWindow)
            .marginEditorRoots!.get(el)!
            .querySelectorAll(".cm-line"),
        ].map((line) => ({
          text: line.textContent,
          left: Math.round(line.getBoundingClientRect().left),
          inItem: Boolean(line.closest(".lf-md-item")),
        })),
      );
    const loose = await openEdit(page, "loose");
    await rendered(page);
    const rows = await measure(loose);
    expect(rows).toHaveLength(6);
    const plainLeft = rows[0]!.left;
    expect(rows[2]!.left).toBeGreaterThan(plainLeft + 10);
    for (const idx of [3, 4] as const) {
      expect(rows[idx]!.inItem).toBe(false);
      expectNear(rows[idx]!.left, plainLeft, 1, `loose row ${idx}`);
    }
    await setCaret(loose, 18);
    await rendered(page);
    expect(await caretTruthfulProbe(page, page.locator("#loose"))).toBeNull();
    await page.keyboard.press("Escape");

    const tight = await openEdit(page, "tight");
    await rendered(page);
    await setCaret(tight, 7);
    await page.keyboard.press("Shift+Enter");
    await rendered(page);
    const cont = await measure(tight);
    expect(cont[1]!.inItem).toBe(true);
    expectNear(cont[1]!.left, cont[0]!.left, 1, "continuation row");
    expect(await caretTruthfulProbe(page, page.locator("#tight"))).toBeNull();
    await press(page, "Enter", "Enter");
    await rendered(page);
    const exited = await measure(tight);
    expect(exited[2]!.inItem).toBe(false);
    expectNear(exited[2]!.left, plainLeft, 1, "exited row");
    expect(await caretTruthfulProbe(page, page.locator("#tight"))).toBeNull();
  },
);

test(
  "a caret before a code chip stands where the next letter lands",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const source = "Rate `alpha` next.\n\n`beta` opens this line.";
    await serveDraft(
      serve,
      page,
      "Draft chip edge",
      oneDraft("Draft chip edge", "chips", source),
      { roots: true },
    );
    const field = await openEdit(page, "chips");
    await rendered(page);
    for (const token of ["`alpha`", "`beta`"] as const) {
      await setCaret(field, indexOfExact(source, token));
      await rendered(page);
      expect(await caretTruthfulProbe(page, page.locator("#chips")), token).toBeNull();
    }
    await page.keyboard.press("Escape");
  },
);

test(
  "arrow keys visit every blank line of a draft",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const source = "Alpha\n\nBravo\n\n\nCharlie\n\n\n\nDelta";
    await serveDraft(serve, page, "Draft gaps", oneDraft("Draft gaps", "gaps", source));
    const field = await openEdit(page, "gaps");
    await rendered(page);
    await page.keyboard.press("ControlOrMeta+End");
    const last = source.split("\n").length - 1;
    const visited: number[] = [];
    for (let i = 0; i < last; i += 1) {
      await page.keyboard.press("ArrowUp");
      visited.push(
        await field.evaluate((f) => {
          const t = f as HTMLTextAreaElement;
          return t.value.slice(0, t.selectionStart).split("\n").length - 1;
        }),
      );
    }
    expect(visited).toEqual(Array.from({ length: last }, (_, i) => last - 1 - i));
  },
);

test(
  "keys at the edge of a draft's words act on what it shows",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await serveDraft(
      serve,
      page,
      "Keys at the edge",
      "<h1>Keys at the edge</h1>" +
        '<lf-draft id="heading"><pre># Title here\n\nBody.</pre></lf-draft>' +
        '<lf-draft id="bold"><pre>Some **bold words** here.</pre></lf-draft>' +
        '<lf-draft id="quote"><pre>Before.\n\n&gt; Quoted here.\n\nAfter.</pre></lf-draft>' +
        '<lf-draft id="gap"><pre>Alpha one two.\n\nBravo three four.</pre></lf-draft>',
    );
    await page.setViewportSize({ width: 900, height: 1000 });

    let editor = await openEdit(page, "heading");
    await setCaret(editor, 6);
    await page.keyboard.press("Home");
    await page.keyboard.insertText("My ");
    await expectVal(editor, "# My Title here\n\nBody.");
    await page.keyboard.press("Escape");

    const spot = await wordPoint(page.locator("#bold .lf-draft-body"), "bold");
    editor = await openEdit(page, "bold");
    await rendered(page);
    await page.mouse.dblclick(spot.x, spot.y);
    await page.keyboard.insertText("Big");
    await expectVal(editor, "Some **Big words** here.");
    await page.keyboard.press("Escape");

    await page.evaluate((text: string) => {
      const s = document.createElement("textarea");
      s.id = "scratch";
      s.value = text;
      document.body.append(s);
      s.focus();
      s.select();
    }, "First.\n\nSecond.");
    await page.keyboard.press("ControlOrMeta+c");
    await page.evaluate(() => document.getElementById("scratch")?.remove());
    editor = await openEdit(page, "quote");
    await setCaret(editor, 23);
    await page.keyboard.press("ControlOrMeta+v");
    await expectVal(editor, "Before.\n\n> Quoted here.First.\n> \n> Second.\n\nAfter.");
    await page.keyboard.press("Escape");

    const paragraphs = page.locator("#gap .lf-draft-body p");
    const above = await boxOf(paragraphs.nth(0));
    const below = await boxOf(paragraphs.nth(1));
    editor = await openEdit(page, "gap");
    await rendered(page);
    await page.mouse.click(above.x + 60, (above.y + above.height + below.y) / 2);
    await page.keyboard.type("Zed");
    await expectVal(editor, "Alpha one two.\nZed\nBravo three four.");
    await page.keyboard.press("Escape");
  },
);

test(
  "End on a row stops before a code span the next row opens",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const words = Array.from(
      { length: 24 },
      (_, i) => `word${i + 1} \`${"x".repeat(i + 1)}\``,
    ).join(" ");
    await serveDraft(serve, page, "End", oneDraft("End", "spans", words), {
      roots: true,
    });
    await page.setViewportSize({ width: 900, height: 1000 });
    const editor = await openEdit(page, "spans");
    await rendered(page);
    const opens = await editor.evaluate(async (field) => {
      const { EditorView } = await import("/vendor/codemirror.esm.js");
      const view = EditorView.findFromDOM(
        (window as DraftWindow)
          .marginEditorRoots!.get(field)!
          .querySelector<HTMLElement>(".cm-editor")!,
      )!;
      const text = view.state.doc.toString();
      const out: number[] = [];
      for (const match of text.matchAll(/ `/g)) {
        const before = view.coordsAtPos(match.index - 1, 1);
        const first = view.coordsAtPos(match.index + 2, 1);
        if (before && first && first.top >= before.bottom - 2)
          out.push(match.index + 1);
      }
      return out;
    });
    expect(opens.length).toBeGreaterThanOrEqual(3);
    for (const tick of opens) {
      await setCaret(editor, tick - 3);
      await page.keyboard.press("End");
      await rendered(page);
      expect(await caretPos(editor)).toBe(tick);
      await page.keyboard.type("Z");
      expect((await fieldValue(editor)).startsWith(`${words.slice(0, tick)}Z\``)).toBe(
        true,
      );
      await page.keyboard.press("ControlOrMeta+z");
      await expectVal(editor, words);
    }
  },
);

test("a draft uses shared editing and saves exact Markdown source", async ({
  page,
  serve,
}) => {
  const text =
    "A **bold invitation**, `literal code`, and [a link](https://example.com). "
      .repeat(3)
      .trim();
  const served = await serveDraft(
    serve,
    page,
    "Draft source",
    oneDraft(
      "Draft source",
      "source",
      text,
      '<lf-sample id="quoted"><lf-draft id="exhibit"><pre>Read-only source.</pre></lf-draft></lf-sample>',
    ),
  );
  await resized(page, 390, 844);
  const draft = page.locator("#source");
  const point = await wordPoint(draft.locator(".lf-draft-body"), "literal");
  await expect(draft.locator(".lf-draft-body strong")).toHaveCount(3);
  await expect(draft.locator(".lf-draft-body code")).toHaveCount(3);
  await expect(
    draft.locator('.lf-draft-body a[href="https://example.com"]'),
  ).toHaveCount(3);

  await modClick(page, point.x, point.y);
  const editor = draft.locator("leaf-text");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveAttribute("aria-label", "Edit the draft");
  const caret = await caretPos(editor);
  const at = indexOfExact(text, "literal code");
  expect(caret).toBeGreaterThanOrEqual(at);
  expect(caret).toBeLessThanOrEqual(at + "literal code".length);

  await page.keyboard.insertText("changed ");
  await expectVal(editor, `${text.slice(0, caret)}changed ${text.slice(caret)}`);
  await page.keyboard.press("ControlOrMeta+z");
  await expectVal(editor, text);
  await writeField(editor, "Discard **this**.");
  await pressDraftControl(page, "cancel", "source");
  await expect(draft.locator(".lf-draft-body strong")).toHaveCount(3);

  await draftControl(page, "edit", "source").click();
  await expectVal(editor, text);
  const saved = "Keep **this** and `that` exactly.\nA second line.";
  await writeField(editor, saved);
  await pressDraftControl(page, "save", "source");
  await roundTrip(page);
  await expect(editor).toHaveCount(0);
  await expect(draft.locator(".lf-draft-body strong")).toHaveText("this");
  await expect(draft.locator(".lf-draft-body code")).toHaveText("that");
  expect((await draft.locator(".lf-draft-body").innerText()).split("\n")).toEqual([
    "Keep this and that exactly.",
    "A second line.",
  ]);
  expect(await actionValues(served)).toEqual([saved]);

  await page.locator("#exhibit .lf-draft-body").click({ modifiers: ["ControlOrMeta"] });
  await expect(page.locator("#exhibit leaf-text")).toHaveCount(0);
  await expect(page.locator("#exhibit .lf-draft-body")).toHaveText("Read-only source.");
});

test("a press away from an open draft saves it", async ({ page, serve }) => {
  const served = await serveDraft(
    serve,
    page,
    "Draft notes",
    '<h1>Draft notes</h1><section id="landing"><h2>Landing the branches</h2>' +
      '<lf-draft id="q9-note"><pre>\n</pre></lf-draft></section><p id="elsewhere">Something else on the page.</p>',
  );
  await resized(page, 390, 844);
  const editor = await openEdit(page, "q9-note");
  await writeField(editor, "Only the pointer one.");
  await pressDraftControl(page, "cancel", "q9-note");
  await expect(editor).toHaveCount(0);

  await openEdit(page, "q9-note");
  await writeField(editor, "Land the pointer branch first.");
  await page.locator("#elsewhere").click();
  await roundTrip(page);
  await expect(editor).toHaveCount(0);
  await expect(page.locator("#q9-note .lf-draft-body")).toHaveText(
    "Land the pointer branch first.",
    { useInnerText: true },
  );
  expect(await actionValues(served)).toEqual(["Land the pointer branch first."]);
  await expect(page.locator(".lf-live")).toHaveText("Edited “Landing the branches”");
});

test(
  "a tap on a link away from a draft saves it as the click arrives",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const served = await serve(
      leafPage(
        "walk",
        '<h1 id="t">Walk</h1><lf-draft id="note"><pre>We meet at nine.</pre></lf-draft>' +
          '<p>Read the <a id="link" href="#kit">kit list</a>.</p>' +
          '<div style="height: 900px"></div><h2 id="kit">Kit list</h2>',
      ),
    );
    const { defaultBrowserType: _, ...iphoneOptions } = devices["iPhone 15"];
    const page = await openPage(await browser.newPage(iphoneOptions), served.baseUrl);
    const draft = page.locator("#note");
    await draft.getByRole("button", { name: "Edit" }).tap();
    const editor = draft.locator("leaf-text");
    await expect(editor).toBeFocused();
    await page.keyboard.insertText("Bring lunch. ");
    await page.evaluate(() => {
      addEventListener(
        "mousemove",
        () => {
          (window as DraftWindow).__open = Boolean(
            document.querySelector("#note leaf-text"),
          );
        },
        { capture: true, once: true },
      );
    });
    await sending(page, "the edit", () => page.locator("#link").tap());
    expect(await page.evaluate(() => (window as DraftWindow).__open)).toBe(true);
    await expect(editor).toHaveCount(0);
    await page.waitForURL(/#kit$/);
  },
);

test(
  "the tick over a phone's keyboard saves a draft that a press in it or a frame leaves",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    const served = await serve(
      leafPage(
        "Draft notes",
        '<h1>Draft notes</h1><lf-draft id="note"><pre>We meet at nine.</pre></lf-draft>' +
          '<iframe title="Map" srcdoc="<input aria-label=Search>"></iframe>',
      ),
    );
    const page = await openPage(await browser.newPage({ hasTouch: true }), served.url);
    const editor = await openEdit(page, "note");
    await writeField(editor, "We meet at ten.");
    // Safari gives a pressed mark no focus and takes it from the editor all the same.
    const discard = draftControl(page, "cancel", "note");
    await discard.evaluate((mark) =>
      mark.addEventListener("mousedown", (event) => {
        event.preventDefault();
        document.querySelector<HTMLElement>("#note leaf-text")!.blur();
      }),
    );
    await discard.hover();
    await page.mouse.down();
    await page.evaluate(() => new Promise((done) => setTimeout(done)));
    await page.mouse.up();
    await expect(editor).toHaveCount(0);

    await openEdit(page, "note");
    await writeField(editor, "We meet at eleven.");
    const search = page.frameLocator("iframe").getByLabel("Search");
    await search.tap();
    await expect(search).toBeFocused();
    await roundTrip(page);
    await expectVal(editor, "We meet at eleven.");
    expect(await actionValues(served)).toEqual([]);

    await writeField(editor, "We meet at noon.");
    // The tick blurs the field and sends the page nothing else, so the words watch
    // reports words that no press put away.
    await sending(page, "the edit", () =>
      editor.evaluate((field) => (field as HTMLElement).blur()),
    );
    await expect(editor).toHaveCount(0);
    expect(await actionValues(served)).toEqual(["We meet at noon."]);
    await consumeBrowserErrors(page, {
      code: "words-left-screen",
      words: "We meet at noon.",
    });
  },
);

test("a rendered continuation click edits the exact source position", async ({
  page,
  serve,
}) => {
  const sources = [
    "- first\n\tcontinued **target**",
    "1. first\n\tcontinued **target**",
  ];
  await serveDraft(
    serve,
    page,
    "Continuation carets",
    "<h1>Continuation carets</h1>" +
      sources
        .map((s, i) => `<lf-draft id="continuation-${i}"><pre>${s}</pre></lf-draft>`)
        .join(""),
  );
  for (let i = 0; i < sources.length; i += 1) {
    const source = sources[i]!;
    const draft = page.locator(`#continuation-${i}`);
    const point = await draft.locator(".lf-draft-body strong").evaluate((strong) => {
      const node = strong.firstChild!;
      const range = new Range();
      range.setStart(node, 2);
      range.setEnd(node, 3);
      const b = range.getBoundingClientRect();
      const x = b.x + 0.01;
      const y = b.y + b.height / 2;
      const caret = (
        document as Document & {
          caretPositionFromPoint(px: number, py: number): { offset: number } | null;
        }
      ).caretPositionFromPoint(x, y);
      if (!caret) throw new Error("caretPositionFromPoint returned null");
      return { x, y, offset: caret.offset };
    });
    await modClick(page, point.x, point.y);
    const editor = draft.locator("leaf-text");
    await expect(editor).toBeFocused();
    const at = indexOfExact(source, "target") + point.offset;
    await expect(editor).toHaveJSProperty("selectionStart", at);
    await page.keyboard.insertText("here");
    await expectVal(editor, `${source.slice(0, at)}here${source.slice(at)}`);
    await pressDraftControl(page, "cancel", `continuation-${i}`);
  }
});

test("a draft's digits open, save and discard it, and stay text in its editor", async ({
  page,
  serve,
}) => {
  const served = await serveDraft(
    serve,
    page,
    "Draft in an Ask",
    '<h1>Release note</h1><lf-group id="note-decision" label="How should the note read?">' +
      '<h2 id="note-decision-h">How should the note read?</h2>' +
      '<lf-draft id="note" required><pre>Keep **this** source editable.</pre></lf-draft></lf-group>',
  );
  const editor = page.locator("#note leaf-text");
  const tools = page.locator("#note .lf-draft-tools");
  const edit = draftControl(page, "edit", "note");
  await expect(tools).toHaveCSS("opacity", "0");

  await page.keyboard.press("q");
  await expect(page.locator("#note-decision")).toBeFocused();
  await expect(edit).toHaveAttribute("aria-keyshortcuts", "1");
  await page.keyboard.press("Tab");
  await expect(edit).toBeFocused();
  await expect(tools).toHaveCSS("opacity", "1");
  await page.keyboard.press("1");
  await expect(editor).toBeFocused();
  await expect(tools).toHaveCSS("opacity", "0");

  await writeField(editor, "Keep **these** digits: ");
  await page.keyboard.type("12");
  const saved = "Keep **these** digits: 12";
  await expectVal(editor, saved);
  await page.keyboard.press("Tab");
  await expect(draftControl(page, "save", "note")).toBeFocused();
  await page.keyboard.press("2");
  await roundTrip(page);
  await expect(editor).toHaveCount(0);
  const body = page.locator("#note .lf-draft-body");
  await expect(body).toHaveText("Keep these digits: 12");
  expect(await actionValues(served)).toEqual([saved]);

  await page.keyboard.press("1");
  await expect(editor).toBeFocused();
  await writeField(editor, "Lose these");
  await page.keyboard.press("Tab");
  await page.keyboard.press("3");
  await expect(editor).toHaveCount(0);
  await expect(body).toHaveText("Keep these digits: 12");
  expect(await actionValues(served)).toEqual([saved]);
});

test("the edit modifier arms a draft while another field holds the keys", async ({
  serve,
  watchedBrowser,
}) => {
  const served = await serve(
    leafPage(
      "Two drafts",
      oneDraft(
        "Two drafts",
        "first",
        "First notes for the release.",
        '<lf-draft id="second"><pre>Second notes.</pre></lf-draft>',
      ),
    ),
  );
  const page = await openPage(
    await watchedBrowser.newPage({ nativeFrames: true }),
    served.url,
  );
  const first = page.locator("#first");
  const spot = await wordPoint(first.locator(".lf-draft-body"), "release");
  // Hold timers so the pointer arrives over prose before the Edit click's next task runs.
  await page.clock.pauseAt(Date.now() + 1000);
  const second = await openEdit(page, "second");
  await page.mouse.move(spot.x, spot.y);
  await page.clock.resume();
  await rendered(page);
  await page.keyboard.down("ControlOrMeta");
  await expect(first).toHaveAttribute("data-lf-armed", "");
  await page.keyboard.up("ControlOrMeta");
  await expect(first).not.toHaveAttribute("data-lf-armed", "");
  await expect(second).toBeFocused();
});

test("switching tabs while typing leaves the toolbar away", async ({
  browserName,
  cpuThrottle,
  serve,
}) => {
  test.skip(
    browserName !== "chromium",
    "uses full Chromium where tabs lose OS window focus",
  );
  const served = await serve(
    leafPage(
      "Draft toolbar",
      oneDraft("Release note", "note", "Keep this source editable."),
    ),
  );
  await withLaunchedWatchedBrowser(
    () => chromium.launch({ channel: "chromium" }),
    { watchShifts: false, cpuThrottle },
    async (watched) => {
      const context = await watched.newContext({
        viewport: { width: 1200, height: 900 },
        colorScheme: "light",
      });
      const page = await context.newPage();
      await page.goto(served.url);
      await waitUntilReady(page);
      const cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
      await page.bringToFront();

      const tools = page.locator("#note .lf-draft-tools");
      const editor = await openEdit(page, "note");
      await page.keyboard.type(" Now");
      await expect(tools).toHaveCSS("opacity", "0");

      const other = await context.newPage();
      await other.bringToFront();
      await page.waitForFunction(() => !document.hasFocus(), undefined, {
        polling: 50,
      });
      await page.bringToFront();
      await page.waitForFunction(() => document.hasFocus());
      await expect(editor).toBeFocused();
      await rendered(page);
      expect(await tools.evaluate((el) => getComputedStyle(el).opacity)).toBe("0");
      expect(await tools.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe(
        "none",
      );
    },
  );
});

test("a draft the page lays out as a block keeps its height under the pointer", async ({
  page,
  serve,
}) => {
  // Away from Leaf's own grid, what the draft holds beside its words takes room in its
  // box, so taking any of it away as the pointer arrives would move the page below.
  const served = await serve(
    leafPage(
      "Steps",
      '<h1>Steps</h1><lf-draft id="note"><pre>Bake for 50 minutes.</pre></lf-draft>' +
        '<p id="below">Then eat it.</p>',
      { head: "<style>lf-draft { display: block; }</style>" },
    ),
  );
  await openPage(page, served.url);
  await page.locator("h1").hover();
  const tools = page.locator("#note .lf-draft-tools");
  await expect(tools).toHaveCSS("opacity", "0");
  const before = await boxOf(page.locator("#below"));
  await page.locator("#note").hover();
  await expect(tools).toHaveCSS("opacity", "1");
  expect(await boxOf(page.locator("#below"))).toEqual(before);
});

test("typing puts the toolbar away until the pointer moves over the draft", async ({
  page,
  serve,
}) => {
  await serveDraft(
    serve,
    page,
    "Draft toolbar",
    '<h1>Release note</h1><lf-group id="note-decision" label="How should the note read?">' +
      '<h2 id="note-decision-h">How should the note read?</h2>' +
      '<lf-draft id="note" required><pre>Keep this source editable.</pre></lf-draft></lf-group>',
  );
  const tools = page.locator("#note .lf-draft-tools");
  const editor = await openEdit(page, "note");
  await expect(tools).toHaveCSS("opacity", "1");
  const box = await boxOf(draftControl(page, "save", "note"));
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.type(" Now");
  await expect(tools).toHaveCSS("opacity", "0");
  await page.mouse.down();
  await page.mouse.up();
  await expect(editor).toBeFocused();
  await expectVal(editor, "Keep this source editable. Now");

  await rendered(page);
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 1000);
  const words = await boxOf(page.locator("#note"));
  await page.mouse.move(words.x + 30, words.y + words.height / 2);
  await page.clock.runFor(50);
  expect(await tools.evaluate((el) => getComputedStyle(el).opacity)).toBe("0");
  expect(await tools.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
  await page.clock.runFor(120);
  await page.clock.resume();
  await expect(tools).toHaveCSS("opacity", "1");
  await expect(tools).toHaveCSS("pointer-events", "auto");

  await page.keyboard.type(" Then");
  await expect(tools).toHaveCSS("opacity", "0");
  await page.keyboard.press("Tab");
  await expect(draftControl(page, "save", "note")).toBeFocused();
  await expect(tools).toHaveCSS("opacity", "1");
  await expect(tools).toHaveCSS("pointer-events", "auto");
});

test("the draft box keeps reading native and opens on Edit or modifier-click", async ({
  page,
  serve,
}) => {
  const source = "Run the migration and read [the guide](https://example.com) first.";
  await serveDraft(
    serve,
    page,
    "Draft entry",
    oneDraft(
      "Draft entry",
      "draft-ops",
      source,
      '<lf-draft id="draft-next"><pre>Follow-up notes.</pre></lf-draft>',
    ),
  );
  const draft = page.locator("#draft-ops");
  const body = draft.locator(".lf-draft-body");
  const editor = draft.locator("leaf-text");

  const spot = await wordPoint(body, "migration");
  await page.mouse.click(spot.x, spot.y);
  await expect(editor).toHaveCount(0);

  const box = await boxOf(body);
  await holdSelection(
    page,
    [box.x + 2, box.y + 8],
    [box.x + Math.min(150, box.width / 2), box.y + 8],
  );
  expect((await page.evaluate(() => getSelection()?.toString() ?? "")).trim()).not.toBe(
    "",
  );
  await page.mouse.up();
  await expect(editor).toHaveCount(0);
  await page.evaluate(() => getSelection()?.removeAllRanges());

  const pencil = draftControl(page, "edit", "draft-ops");
  await pencil.hover();
  const preview = page.locator(".lf-preview");
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("Edit");
  await expect(preview).toContainText(/Or (⌘|Ctrl)-click text/);

  await page.mouse.move(spot.x, spot.y);
  await page.keyboard.down("ControlOrMeta");
  await expect(draft).toHaveAttribute("data-lf-armed", "");
  const link = body.locator("a");
  await link.hover();
  await expect(draft).not.toHaveAttribute("data-lf-armed", "");
  await page.mouse.move(spot.x, spot.y);
  await expect(draft).toHaveAttribute("data-lf-armed", "");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(draft).not.toHaveAttribute("data-lf-armed", "");
  await page.keyboard.up("ControlOrMeta");

  await page.mouse.dblclick(spot.x, spot.y);
  await page.keyboard.down("ControlOrMeta");
  await expect(draft).not.toHaveAttribute("data-lf-armed", "");
  await page.keyboard.up("ControlOrMeta");
  await page.evaluate(() => getSelection()?.removeAllRanges());

  await page.evaluate(() =>
    document
      .querySelector("#draft-ops a")!
      .addEventListener("click", (e) => e.preventDefault()),
  );
  await link.click({ modifiers: ["ControlOrMeta"] });
  await expect(editor).toHaveCount(0);

  const wordStart = indexOfExact(source, "migration");
  const readWord = await wordPoint(body, "read");
  await page.mouse.dblclick(readWord.x, readWord.y);
  expect(await page.evaluate(() => (getSelection()?.toString() ?? "").trim())).toBe(
    "read",
  );
  await page.keyboard.down("ControlOrMeta");
  try {
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.down();
    await expect(editor).toBeFocused();
    await expect(draft).toHaveCSS("outline-style", "solid");
    await expect(draft).not.toHaveAttribute("data-lf-armed", "");
    await page.mouse.up();
  } finally {
    await page.keyboard.up("ControlOrMeta");
  }
  await expect(editor).toBeFocused();
  expect(
    await page.evaluate(() => {
      const sel = getSelection();
      const el = document.querySelector("#draft-ops .lf-draft-body");
      return Boolean(sel && sel.rangeCount > 0 && el && sel.containsNode(el, true));
    }),
  ).toBe(false);
  const caret = await readCaret(editor);
  expect(caret[0]).toBe(caret[1]);
  expect(caret[0]).toBeGreaterThanOrEqual(wordStart);
  expect(caret[0]).toBeLessThanOrEqual(wordStart + "migration".length);

  const inside = await page.evaluate(() =>
    [...document.querySelectorAll('#draft-ops [data-lf-offer=""]')]
      .filter((el) => !el.closest("button"))
      .map((el) => [el.localName, getComputedStyle(el).cursor] as const),
  );
  expect(inside.length).toBeGreaterThan(0);
  expect(inside.every(([, cursor]) => cursor !== "pointer")).toBe(true);

  await page.keyboard.press("Escape");
  await expect(draft).toBeFocused();
  await pencil.click();
  await expect(editor).toBeVisible();

  await writeField(editor, "Updated migration notes.");
  const nextDraft = page.locator("#draft-next");
  const nextEditor = nextDraft.locator("leaf-text");
  const nextSpot = await wordPoint(nextDraft.locator(".lf-draft-body"), "Follow-up");
  await page.keyboard.down("ControlOrMeta");
  try {
    await page.mouse.move(nextSpot.x, nextSpot.y);
    await page.mouse.down();
    await expect(nextEditor).toBeFocused();
    await page.mouse.up();
  } finally {
    await page.keyboard.up("ControlOrMeta");
  }
  await roundTrip(page);
  await expect(editor).toHaveCount(0);
  await expect(body).toHaveText("Updated migration notes.");
  await expect(nextEditor).toBeFocused();
});

test(
  "a refused save from a press away leaves the focus where it went",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await serveDraft(
      serve,
      page,
      "Two drafts",
      oneDraft(
        "Two drafts",
        "rn-cli",
        "CLI notes.",
        '<lf-draft id="rn-api"><pre>API notes.</pre></lf-draft>',
      ),
    );
    const firstEditor = await openEdit(page, "rn-cli");
    await writeField(firstEditor, "Changed CLI notes.");
    const held = await holdMatching(page, () => true);
    try {
      await draftControl(page, "edit", "rn-api").click();
      const route = await held.next();
      await expect(page.locator("#rn-api leaf-text")).toBeFocused();
      await route.fulfill({
        status: 400,
        json: { ok: false, final: true, error: "refused" },
      });
    } finally {
      await held.release();
    }
    await expect(draftControl(page, "retry", "rn-cli")).toHaveAccessibleName(
      /\bRetry\b/,
    );
    await expect(page.locator("#rn-api leaf-text")).toBeFocused();
    await expectPanelSays(page, "Draft kept", false);
    await consumeBrowserErrors(page, httpErrorConsole(400));
  },
);

test("Resume writing takes the error off words saved to a draft that has gone", async ({
  page,
  serve,
}) => {
  const second = '<lf-draft id="rn-api"><pre>API notes.</pre></lf-draft>';
  const notes = (more: string) =>
    leafPage("Two drafts", oneDraft("Two drafts", "rn-cli", "CLI notes.", more));
  const served = await serve(notes(second));
  await openPage(page, served.baseUrl);
  await writeField(await openEdit(page, "rn-api"), "Changed API notes.");
  await served.publish(2, notes(""), "joined");
  const row = page.locator(".lf-fp-row");
  await expect(row).toContainText("v2 is ready");
  await pressDraftControl(page, "save", "rn-api");
  await row.getByText("Open latest").click();
  await expect(page.locator("#rn-api")).toHaveCount(0);
  await waitUntilReady(page);
  await expectPanelSays(page, "Draft kept");
  // By key, since a press here would be the second of a double one on Open latest.
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  const box = panelField(page);
  await expect(box).toHaveJSProperty("value", "Changed API notes.");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+x");
  await expect(box).toHaveJSProperty("value", "");
  await expectPanelSays(page, "Draft kept", false);
  await consumeBrowserErrors(page, httpErrorConsole(400));
});

test("a cut or copy with nothing selected takes nothing", async ({
  context,
  page,
  serve,
}) => {
  await allowClipboard(context);
  const served = await serve(COPIED_DRAFT);
  await openPage(page, served.url);
  const box = await pageComment(page);
  await writeField(box, "one two");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("ControlOrMeta+x");
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+x");
  await expect(box).toHaveJSProperty("value", "one tw");
  await page.keyboard.press("ControlOrMeta+v");
  await expect(box).toHaveJSProperty("value", "one two");
});

for (const route of ["pointer", "Tab, Enter", "Tab, Space", "finger"] as const) {
  test(`a draft's copy takes the words just typed (${route})`, async ({
    browser,
    serve,
  }) => {
    const finger = route === "finger";
    const served = await serve(COPIED_DRAFT);
    const context = await browser.newContext(finger ? MOBILE : undefined);
    await allowClipboard(context);
    const page = await openPage(await context.newPage(), served.url);
    const editor = await openEdit(page, "note");
    const copy = page.locator("#note").getByRole("button", { name: "Copy draft" });
    const typed = "Saved words. Typed now\nThu 7: Dan\nSat 9: Tom";

    const got = await copiedText(copy, async () => {
      await page.keyboard.type(" Typed now\nThu 7: Dan\nSat 9: Tom");
      await expectVal(editor, typed);
      if (route === "pointer") {
        const box = await boxOf(copy);
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await expect(page.locator("#note .lf-draft-tools")).toHaveCSS(
          "pointer-events",
          "auto",
        );
        await copy.click();
      } else if (finger) {
        await copy.tap();
      } else {
        while (!(await copy.evaluate((c) => c === document.activeElement))) {
          await page.keyboard.press("Tab");
        }
        await page.keyboard.press(route === "Tab, Enter" ? "Enter" : " ");
      }
    });
    expect(got).toBe(typed);
  });
}

test("Enter on a resting draft copies its Markdown", async ({ page, serve }) => {
  const served = await serve(COPIED_DRAFT);
  await openPage(page, served.url);
  await allowClipboard(page.context());
  const draft = page.locator("#note");
  const editor = await openEdit(page, "note");
  await page.evaluate(() => navigator.clipboard.writeText("cleared"));
  await press(page, "End", "Enter");
  await page.keyboard.type("Second line.");
  await expect
    .poll(async () => {
      const value = await fieldValue(editor);
      return value.startsWith("Saved words.\n") && value.includes("\nSecond line.");
    })
    .toBe(true);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("cleared");
  await sending(page, "the escape save", () => page.keyboard.press("Escape"));
  await expect(draft).toBeFocused();
  const saved = draft.locator(".lf-draft-body");
  await expect(saved).toContainText("Second line.");
  const copy = draft.getByRole("button", { name: "Copy draft" });
  const sourceWords = await saved.getAttribute("data-lf-source-words");
  expect(sourceWords).not.toBeNull();
  expect(await copiedText(copy, () => page.keyboard.press("Enter"))).toBe(sourceWords);
});

test("Enter on a code block in a draft copies that code", async ({ page, serve }) => {
  await serveDraft(
    serve,
    page,
    "Draft with code",
    oneDraft("Draft with code", "note", "Run this:\n\n```\nprint(1)\n```\n"),
  );
  await allowClipboard(page.context());
  const block = page.locator("#note .lf-draft-body pre");
  await expect(block).toHaveAttribute("tabindex", "0");
  await block.focus();
  const copy = page.getByRole("button", { name: "Copy code", exact: true });
  expect((await copiedText(copy, () => page.keyboard.press("Enter"))).trim()).toBe(
    "print(1)",
  );
});

test(
  "first draft save and refusal keep the local editor controls",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await serveDraft(
      serve,
      page,
      "First draft refusal",
      oneDraft(
        "First draft refusal",
        "first-draft",
        "Original words.",
        '<p id="following">The following passage stays where the reader found it.</p>',
      ),
    );
    const draft = page.locator("#first-draft");
    const editor = await openEdit(page, "first-draft");
    await writeField(editor, "Changed words.");
    expect(await gestures.call("dragIsReleased", page)).toBe(true);
    const before = await boxOf(page.locator("#following"));
    const held = await holdMatching(page, () => true);
    try {
      await pressDraftControl(page, "save", "first-draft");
      const route = await held.next();
      await expect(draft.locator(".lf-draft-body")).toHaveText("Changed words.");
      await expect(draft).toBeFocused();
      await route.fulfill({
        status: 400,
        json: { ok: false, final: true, error: "refused first edit" },
      });
    } finally {
      await held.release();
    }
    await expectVal(editor, "Changed words.");
    await expect(editor).toBeFocused();
    await expect(draft.locator(".lf-draft-body")).toHaveText("Original words.");
    await expect(draftControl(page, "retry", "first-draft")).toHaveAccessibleName(
      /\bRetry\b/,
    );
    await expect(draftControl(page, "cancel", "first-draft")).toBeVisible();
    expect(await boxOf(page.locator("#following"))).toEqual(before);
    await expectErrorWaitsInMenu(page, "Not saved — refused first edit");
    await consumeBrowserErrors(page, httpErrorConsole(400));
  },
);

test("a save taken back before the server refuses it leaves no failed save", async ({
  page,
  serve,
}) => {
  await serveDraft(
    serve,
    page,
    "Taken back",
    oneDraft("Taken back", "taken", "Original words."),
  );
  const draft = page.locator("#taken");
  const editor = await openEdit(page, "taken");
  await writeField(editor, "Changed words.");
  const held = await holdMatching(page, () => true);
  try {
    await pressDraftControl(page, "save", "taken");
    const route = await held.next();
    await expect(draft.locator(".lf-draft-body")).toHaveText("Changed words.");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(draft.locator(".lf-draft-body")).toHaveText("Original words.");
    await writeField(await openEdit(page, "taken"), "Other words.");
    await route.fulfill({
      status: 400,
      json: { ok: false, final: true, error: "refused first edit" },
    });
  } finally {
    await held.release();
  }
  await consumeBrowserErrors(page, httpErrorConsole(400));
  await rendered(page);
  await expect(draftControl(page, "save", "taken")).toHaveAccessibleName("Save");
  await expectVal(editor, "Other words.");
  await expect(page.getByText(/Not saved/)).toHaveCount(0);
});

test("a save whose undo is refused stands", async ({ page, serve }) => {
  await serveDraft(
    serve,
    page,
    "Still saved",
    oneDraft("Still saved", "saved", "Original words."),
  );
  const draft = page.locator("#saved");
  await writeField(await openEdit(page, "saved"), "Changed words.");
  const held = await holdMatching(page, () => true);
  try {
    await pressDraftControl(page, "save", "saved");
    const save = await held.next();
    await expect(draft.locator(".lf-draft-body")).toHaveText("Changed words.");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(draft.locator(".lf-draft-body")).toHaveText("Original words.");
    await save.continue();
    await (
      await held.next()
    ).fulfill({
      status: 400,
      json: { ok: false, final: true, error: "refused undo" },
    });
  } finally {
    await held.release();
  }
  await consumeBrowserErrors(page, httpErrorConsole(400));
  await expect(draft.locator(".lf-draft-body")).toHaveText("Changed words.");
  await expectVal(await openEdit(page, "saved"), "Changed words.");
  await expect(draftControl(page, "save", "saved")).toHaveAccessibleName("Save");
});

test("draft controls survive hiding annotations and Escape saves", async ({
  context,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Local draft controls",
      oneDraft("Local draft controls", "local", "Saved **source**."),
    ),
  );
  await allowClipboard(context);
  const page = await openPage(await context.newPage(), served.url);
  const draft = page.locator("#local");
  await press(page, "g", "Shift+H");
  await expect(page.locator(CHROME_ROOT)).toHaveAttribute(
    "data-lf-annotations-hidden",
    "",
  );
  const editor = await openEdit(page, "local");
  await writeField(editor, "Unsent `source`.");
  await page.keyboard.press("Tab");
  await expect(draftControl(page, "save", "local")).toBeFocused();
  await expect(draftControl(page, "save", "local")).toBeVisible();
  await expect(draftControl(page, "cancel", "local")).toHaveAccessibleName("Discard");
  await expect(draft.locator("[data-lf-draft-action]:visible")).toHaveCount(2);
  const copy = draft.getByRole("button", { name: "Copy draft" });
  expect(await copiedText(copy)).toBe("Unsent `source`.");
  await draftControl(page, "save", "local").focus();
  await sending(page, "the escape save", () => page.keyboard.press("Escape"));
  await expect(editor).toHaveCount(0);
  await expect(draft).toBeFocused();
  await expect(draft.locator(".lf-draft-body")).toHaveText("Unsent source.");

  await openEdit(page, "local");
  await expectVal(editor, "Unsent `source`.");
  await writeField(editor, "Changed again.");
  await pressDraftControl(page, "cancel", "local");
  await expect(draft).toBeFocused();
  await openEdit(page, "local");
  await expectVal(editor, "Unsent `source`.");
  await page.keyboard.press("Escape");
  await expect(draft).toBeFocused();
  expect(await copiedText(copy)).toBe("Unsent `source`.");
  await expect(editor).toHaveCount(0);
  expect(await actionValues(served)).toEqual(["Unsent `source`."]);
});

test("a discarded draft edit comes back", async ({ page, serve }) => {
  const served = await serveDraft(
    serve,
    page,
    "Discarded draft",
    oneDraft(
      "Discarded draft",
      "note",
      "Saved words.",
      '<lf-draft id="other"><pre>Other words.</pre></lf-draft>',
    ),
  );
  const typed = "Words typed, then thrown away.";
  const editor = await openEdit(page, "note");
  await writeField(editor, typed);
  await pressDraftControl(page, "cancel", "note");
  await expect(editor).toHaveCount(0);
  await expect(page.locator("#note .lf-draft-body")).toHaveText("Saved words.");
  await expectPanelSays(page, "Edit discarded");
  const btn = fieldPress(page);
  await expect(btn.locator(".lf-compose-press-word")).toHaveText("Undo");
  await expect(btn.locator("kbd")).toHaveText(/^(⌘z|Ctrl\+z)$/);
  await btn.click();
  await expect(editor).toBeFocused();
  await expectVal(editor, typed);
  await expectPanelSays(page, "Undone: discarded an edit of the draft");
  await expectPanelSays(page, "Edit discarded", false);

  await pressDraftControl(page, "cancel", "note");
  await expect(editor).toHaveCount(0);
  await expect(page.locator("#note")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toBeFocused();
  await expectVal(editor, typed);
  expect(await actionValues(served)).toEqual([]);

  await pressDraftControl(page, "cancel", "note");
  await openEdit(page, "note");
  await expectVal(editor, "Saved words.");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toBeFocused();
  await expectVal(editor, typed);

  await pressDraftControl(page, "cancel", "note");
  await openEdit(page, "note");
  await page.keyboard.type(" Fresh");
  await page.keyboard.press("ControlOrMeta+z");
  await expectVal(editor, "Saved words.");
  await pressDraftControl(page, "cancel", "note");
  await expect(editor).toHaveCount(0);

  const other = await openEdit(page, "other");
  await writeField(other, "Other words, saved.");
  await sending(page, "the save", () => pressDraftControl(page, "save", "other"));
  await expect(page.locator("#other .lf-draft-body")).toHaveText("Other words, saved.");
  await draftControl(page, "edit", "note").focus();
  await undo(page);
  await expect(page.locator("#other .lf-draft-body")).toHaveText("Other words.");
  await expect(editor).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toBeFocused();
  await expectVal(editor, typed);

  await pressDraftControl(page, "cancel", "note");
  await openEdit(page, "other");
  await writeField(other, "Second discarded edit.");
  await pressDraftControl(page, "cancel", "other");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(other).toBeFocused();
  await expectVal(other, "Second discarded edit.");
  await writeField(other, "Other words.");
  await page.keyboard.press("Escape");
  await expect(other).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toBeFocused();
  await expectVal(editor, typed);

  await writeField(editor, "Saved words.");
  await pressDraftControl(page, "cancel", "note");
  await expect(editor).toHaveCount(0);
  expect(await availableCommands(page)).not.toHaveProperty(["history.undo"]);
});

test("a reopened draft undoes the typing its saved words came from", async ({
  page,
  serve,
}) => {
  const source = (heading: string, mark: string, words: string) =>
    leafPage(
      "Undo across openings",
      `<h1>${heading}</h1><lf-draft id="note"${mark}><pre>${words}</pre></lf-draft><p>Something else on the page.</p>`,
    );
  const served = await serve(source("Notes", "", "First words."));
  await openPage(page, served.baseUrl);
  const shown = page.locator("#note .lf-draft-body");

  const editor = await openEdit(page, "note");
  await writeField(editor, "Second words.");
  await pressDraftControl(page, "save", "note");
  await roundTrip(page);
  await expect(editor).toHaveCount(0);

  await served.publish(
    2,
    source("Revised notes", "", "First words."),
    "Revise the heading",
  );
  await told(page);
  await openLatest(page);
  await waitForRevision(page, 2);
  await expect(shown).toHaveText("Second words.");

  const box = await boxOf(shown);
  await modClick(page, box.x + 1, box.y + box.height / 2);
  await expect(editor).toBeFocused();
  expect(await caretPos(editor)).toBe(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expectVal(editor, "First words.");
  await pressDraftControl(page, "save", "note");
  await roundTrip(page);
  await expect(shown).toHaveText("First words.");
  expect(await actionValues(served)).toEqual(["Second words.", "First words."]);

  await tellOfEdits(page, served);
  await served.publish(
    3,
    source("Revised notes", " restated", "Words the agent wrote."),
    "Restate the note",
  );
  await told(page);
  await openLatest(page);
  await waitForRevision(page, 3);
  await expect(shown).toHaveText("Words the agent wrote.");
  await openEdit(page, "note");
  for (const chord of ["ControlOrMeta+z", "ControlOrMeta+Shift+z"] as const) {
    await page.keyboard.press(chord);
    await expectVal(editor, "Words the agent wrote.");
  }
});

test("saved words survive a later revision that still marks the draft", async ({
  page,
  serve,
}) => {
  const source = (heading: string, mark: string, words: string) =>
    leafPage(
      "Notice",
      `<h1>${heading}</h1><lf-draft id="note"${mark}><pre>${words}</pre></lf-draft>`,
    );
  const served = await serve(source("Notice", "", "Rent rises."));
  await openPage(page, served.baseUrl);
  const shown = page.locator("#note .lf-draft-body");

  const save = async (words: string) => {
    const editor = await openEdit(page, "note");
    await writeField(editor, words);
    await pressDraftControl(page, "save", "note");
    await roundTrip(page);
    await expect(shown).toHaveText(words);
    await tellOfEdits(page, served);
  };

  await save("Rent rises by five.");
  await served.publish(
    2,
    source("Notice", " restated", "Rent rises by ten."),
    "Revise the notice",
  );
  await waitForRevision(page, 2);
  await expect(shown).toHaveText("Rent rises by ten.");
  await save("Rent stays as it is.");
  await served.publish(
    3,
    source("Notice to tenants", " restated", "Rent rises by ten."),
    "Revise the notice",
  );
  await waitForRevision(page, 3);
  await expect(page.locator("h1")).toHaveText("Notice to tenants");
  await expect(shown).toHaveText("Rent stays as it is.");
});

test("saved words stand over a rewrite by an agent that hasn't read them, until they are undone", async ({
  page,
  serve,
}) => {
  const source = (mark: string, words: string) =>
    leafPage(
      "Notice",
      `<h1>Notice</h1><lf-draft id="note"${mark}><pre>${words}</pre></lf-draft>`,
    );
  const served = await serve(source("", "Rent rises."));
  await openPage(page, served.baseUrl);
  const shown = page.locator("#note .lf-draft-body");
  const editor = await openEdit(page, "note");
  await writeField(editor, "Rent rises by five.");
  await pressDraftControl(page, "save", "note");
  await roundTrip(page);

  await served.publish(
    2,
    source(" restated", "Rent rises by ten."),
    "Revise the notice",
  );
  await waitForRevision(page, 2);
  await expect(shown).toHaveText("Rent rises by five.");
  await undo(page);
  await expect(shown).toHaveText("Rent rises by ten.");
});

test("a save holds the user's words and a version's changes", async ({
  page,
  serve,
}) => {
  const served = await serve(emailPage(PRICE_EMAIL));
  await openPage(page, served.baseUrl);
  const editor = await editEmail(page, "We open la");
  await page.keyboard.type("XX");
  const own = PRICE_EMAIL.replace("late", "laXXte");
  await expectVal(editor, own);
  const revised = `${PRICE_EMAIL.replace(BOARD, "")}\n\nAsk us anything.`;
  await served.publish(2, emailPage(revised), "Board out");
  await waitForRevision(page, 2);
  await expectVal(editor, own);
  await page.keyboard.type("YY");
  await expectVal(editor, own.replace("XX", "XXYY"));
  await roundTrip(page);
  await page.reload();
  await waitUntilReady(page);
  await pressDraftControl(page, "save", "email");
  await roundTrip(page);
  expect(await actionValues(served)).toEqual([revised.replace("late", "laXXYYte")]);
});

test("a change to one paragraph keeps the others", async ({ page, serve }) => {
  const served = await serve(emailPage(PRICE_EMAIL));
  await openPage(page, served.baseUrl);
  const words = page.locator("#email .lf-draft-body p");
  const below = (await words.elementHandles()).slice(2, 5);
  expect(below).toHaveLength(3);
  const said = await Promise.all(below.map((p) => p.innerText()));
  await served.publish(
    2,
    emailPage(PRICE_EMAIL.replace("1 February", "**1 February**")),
    "Date in bold",
  );
  await waitForRevision(page, 2);
  await expect(words.locator("strong")).toHaveText("1 February");
  expect(
    await Promise.all(
      below.map((p) =>
        p.evaluate((el) => el.isConnected && (el as HTMLElement).innerText),
      ),
    ),
  ).toEqual(said);
});

test("a save tints the paragraphs a version changed", async ({ page, serve }) => {
  const served = await serve(emailPage(PRICE_EMAIL));
  await openPage(page, served.baseUrl);
  await editEmail(page, "Jo");
  await page.keyboard.type(" and Mel");
  await served.publish(
    2,
    emailPage(PRICE_EMAIL.replace("1 February", "1 March")),
    "March",
  );
  await waitForRevision(page, 2);
  await page.evaluate(HOLD_MOTION);
  const tinted = () =>
    page.evaluate(() =>
      ((window as DraftWindow).__lfHeld ?? [])
        .splice(0)
        .map(({ effect }) => effect as KeyframeEffect | null)
        .filter(
          (e): e is KeyframeEffect =>
            e !== null && e.getKeyframes().some((f) => "backgroundColor" in f),
        )
        .map((e) => e.target?.textContent ?? null),
    );
  await page.keyboard.press("Escape");
  await roundTrip(page);
  await expect(page.locator("#email .lf-draft-body")).toContainText("1 March");
  expect(await tinted()).toEqual(["Prices go up on 1 March."]);

  await openEdit(page, "email");
  await page.keyboard.type(" and Ann");
  await page.keyboard.press("Escape");
  await roundTrip(page);
  await expect(page.locator("#email .lf-draft-body")).toContainText(
    "Jo and Mel and Ann",
  );
  expect(await tinted()).toEqual([]);
});

test("a save puts back nothing the user undid", async ({ page, serve }) => {
  const served = await serve(emailPage(PRICE_EMAIL));
  await openPage(page, served.baseUrl);
  const editor = await editEmail(page, "a training");
  await page.keyboard.type("x");
  await served.publish(2, emailPage(PRICE_EMAIL.replace(BOARD, "")), "Board out");
  await waitForRevision(page, 2);
  await page.keyboard.press("ControlOrMeta+z");
  await expectVal(editor, PRICE_EMAIL);
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await roundTrip(page);
  await expect(page.locator("#email .lf-draft-body")).not.toContainText(
    "training board",
  );
  expect(await actionValues(served)).toEqual([]);
});

test("an undone save waits for Resume writing across a reload", async ({
  context,
  serve,
}) => {
  const served = await serve(emailPage("Open Monday."));
  const page = await openPage(await context.newPage(), served.url);
  const shown = page.locator("#email .lf-draft-body");
  const editor = await openEdit(page, "email");
  await writeField(editor, "Open Tuesday.");
  await sending(page, "the save", () => page.locator("h1").click());
  await expect(shown).toHaveText("Open Tuesday.");
  await undo(page);
  await expect(shown).toHaveText("Open Monday.");

  await page.reload();
  await waitUntilReady(page);
  const second = await openPage(await context.newPage(), served.url);
  for (const tab of [page, second]) {
    await expect(tab.locator("#email .lf-draft-body")).toHaveText("Open Monday.");
    await expect(tab.locator("#email leaf-text")).toHaveCount(0);
    await tab.locator("h1").click();
    await roundTrip(tab);
  }

  for (const leave of [
    () => page.locator("h1").click(),
    () => page.keyboard.press("Escape"),
    () => pressDraftControl(page, "save", "email"),
    () => pressDraftControl(page, "cancel", "email"),
  ]) {
    await openEdit(page, "email");
    await expectVal(editor, "Open Monday.");
    await leave();
    await expect(editor).toHaveCount(0);
    await expect(shown).toHaveText("Open Monday.");
    await roundTrip(page);
  }
  expect(await actionValues(served)).toEqual(["Open Tuesday."]);

  await press(page, "g", "i");
  await expectVal(editor, "Open Tuesday.");
  await page.reload();
  await waitUntilReady(page);
  await expectVal(editor, "Open Tuesday.");
  await sending(page, "the save", () => pressDraftControl(page, "save", "email"));
  expect(await actionValues(served)).toEqual(["Open Tuesday.", "Open Tuesday."]);
});

test("undone words stay out of the next edit", async ({ page, serve }) => {
  const served = await serve(emailPage("Open Monday."));
  await openPage(page, served.url);
  const editor = await openEdit(page, "email");
  await writeField(editor, "Open Monday. Bring a coat.");
  await sending(page, "the save", () => page.locator("h1").click());
  await undo(page);
  await expect(page.locator("#email .lf-draft-body")).toHaveText("Open Monday.");
  await openEdit(page, "email");
  await expectVal(editor, "Open Monday.");
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" Ask for Mel.");
  await sending(page, "the save", () => page.locator("h1").click());
  expect((await actionValues(served)).slice(1)).toEqual(["Open Monday. Ask for Mel."]);
});

test("undone words typed again are saved", async ({ page, serve }) => {
  const served = await serve(emailPage("Open Monday"));
  await openPage(page, served.url);
  const shown = page.locator("#email .lf-draft-body");
  for (let pass = 0; pass < 2; pass += 1) {
    await expect(shown).toHaveText("Open Monday");
    await openEdit(page, "email");
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(".");
    await sending(page, "the save", () => pressDraftControl(page, "save", "email"));
    await expect(shown).toHaveText("Open Monday.");
    if (pass === 0) await undo(page);
  }
  expect(await actionValues(served)).toEqual(["Open Monday.", "Open Monday."]);
});

test("an undone edit saved again keeps what a version added", async ({
  page,
  serve,
}) => {
  const served = await serve(emailPage(PRICE_EMAIL));
  await openPage(page, served.baseUrl);
  const own = PRICE_EMAIL.replace("late", "till six").replace(BOARD, "");
  const editor = await openEdit(page, "email");
  await writeField(editor, own);
  await sending(page, "the save", () => page.locator("h1").click());
  await undo(page);
  await served.publish(2, emailPage(`Ask us anything.\n\n${PRICE_EMAIL}`), "Ask us");
  await waitForRevision(page, 2);
  await page.reload();
  await waitUntilReady(page);
  await expect(editor).toHaveCount(0);
  await press(page, "g", "i");
  await expectVal(editor, own);
  await page.keyboard.type(" and Mel");
  await sending(page, "the save", () => page.locator("h1").click());
  expect((await actionValues(served)).slice(1)).toEqual([
    `Ask us anything.\n\n${own} and Mel`,
  ]);
});

for (const [label, typed] of [
  ["saved", ""],
  ["typed on", " Bring a coat."],
] as const) {
  test(`two undone saves leave the newest words once (${label})`, async ({
    context,
    serve,
  }) => {
    const served = await serve(emailPage("Open Monday."));
    const page = await openPage(await context.newPage(), served.baseUrl);
    for (const words of ["Open Tuesday.", "Open Wednesday."]) {
      const editor = await openEdit(page, "email");
      await writeField(editor, words);
      await sending(page, "the save", () => page.locator("h1").click());
    }
    if (typed) {
      await openEdit(page, "email");
      await page.keyboard.type(typed);
      await roundTrip(page);
    }
    const other = await openPage(await context.newPage(), served.baseUrl);
    await undo(other);
    await undo(other);
    // Simulate closing both tabs and reopening the page later in the same browser profile.
    await page.close();
    await other.close();

    const reopened = await openPage(await context.newPage(), served.baseUrl);
    const editor = reopened.locator("#email leaf-text");
    await expect(reopened.locator("#email .lf-draft-body")).toHaveText("Open Monday.");
    await expect(editor).toHaveCount(typed ? 1 : 0);
    if (!typed) {
      await reopened.locator("h1").click();
      await roundTrip(reopened);
      expect(await actionValues(served)).toHaveLength(2);
      await press(reopened, "g", "i");
    }
    const newest = `Open Wednesday.${typed}`;
    await expectVal(editor, newest);
    await sending(reopened, "the save", () =>
      pressDraftControl(reopened, "save", "email"),
    );
    expect((await actionValues(served)).slice(2)).toEqual([newest]);
  });
}

test("words kept from an earlier visit wait until the user types or saves", async ({
  context,
  serve,
}) => {
  const served = await serve(emailPage("Open Monday."));
  const first = await openPage(await context.newPage(), served.baseUrl);
  await writeField(await openEdit(first, "email"), "Open Tuesday, and");
  await roundTrip(first);
  // Simulate closing the tab mid-sentence before the agent stamps a revision.
  await first.close();
  await served.publish(2, emailPage("Open Monday at nine."), "Tighten");

  const page = await openPage(await context.newPage(), served.baseUrl);
  const editor = page.locator("#email leaf-text");
  await expectVal(editor, "Open Tuesday, and");
  await page.locator("h1").click();
  await editor.focus();
  await page.keyboard.press("Tab");
  await expect(editor).not.toBeFocused();
  await page.locator("h1").click();
  await roundTrip(page);
  await expectVal(editor, "Open Tuesday, and");

  await editor.focus();
  await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(page.locator("#email .lf-draft-body")).toHaveText(
    "Open Monday at nine.",
  );
  await roundTrip(page);
  expect(await actionValues(served)).toEqual([]);

  await openEdit(page, "email");
  await expectVal(editor, "Open Tuesday, and");
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" Friday.");
  await sending(page, "the save", () => page.locator("h1").click());
  expect(await actionValues(served)).toEqual(["Open Tuesday, and Friday."]);
});

// A letter whose draft holds words typed and not saved, as a reload finds it, with room
// to scroll past it.
const FOLDED_LETTER = leafPage(
  "Letter",
  `<h1>Letter</h1><details open><summary>Sign-off</summary>
  <lf-draft id="email"><pre>Yours sincerely</pre></lf-draft></details>
  <p style="margin-top: 2000px">The foot of the page.</p>`,
);
async function returnToKeptWords(page: Page, serve: ServeFixture) {
  const served = await serve(FOLDED_LETTER);
  await openPage(page, served.baseUrl);
  const editor = await openEdit(page, "email");
  await writeField(editor, "With good wishes");
  await roundTrip(page);
  await page.reload();
  await waitUntilReady(page);
  await expectVal(editor, "With good wishes");
  return { served, editor };
}
const clickAway = (page: Page) => page.mouse.click(5, 450);

test("a click away saves words kept from an earlier visit", async ({ page, serve }) => {
  const { served, editor } = await returnToKeptWords(page, serve);
  // A sliver of the box counts as in the window.
  await page.locator("#email").evaluate((box) => {
    scrollTo(0, scrollY + box.getBoundingClientRect().bottom - 4);
  });
  await scrollSettled(page);
  await sending(page, "the save", () => clickAway(page));
  await expect(editor).toHaveCount(0);
  await expect(page.locator("#email .lf-draft-body")).toHaveText("With good wishes");
  expect(await actionValues(served)).toEqual(["With good wishes"]);
});

for (const [label, hide] of [
  ["scrolled out of the window", () => scrollTo(0, 1500)],
  [
    "in a closed disclosure",
    () => void document.querySelector("details")?.removeAttribute("open"),
  ],
] as const)
  test(`a click away leaves kept words ${label} unsent`, async ({ page, serve }) => {
    const { served, editor } = await returnToKeptWords(page, serve);
    await page.evaluate(hide);
    await scrollSettled(page);
    await clickAway(page);
    await roundTrip(page);
    await expectVal(editor, "With good wishes");
    expect(await actionValues(served)).toEqual([]);
  });

test("a click away saves undone words that Resume writing brought back", async ({
  page,
  serve,
}) => {
  const served = await serve(emailPage("Open Monday."));
  await openPage(page, served.url);
  const editor = await openEdit(page, "email");
  await writeField(editor, "Open Tuesday.");
  await sending(page, "the save", () => page.locator("h1").click());
  await undo(page);
  await press(page, "g", "i");
  await expectVal(editor, "Open Tuesday.");
  await sending(page, "the save", () => page.locator("h1").click());
  await expect(editor).toHaveCount(0);
  await expect(page.locator("#email .lf-draft-body")).toHaveText("Open Tuesday.");
  expect(await actionValues(served)).toEqual(["Open Tuesday.", "Open Tuesday."]);
});

test("undoing a save offers Resume writing for the words it keeps", async ({
  page,
  serve,
}) => {
  const served = await serve(emailPage("Open Monday."));
  await openPage(page, served.url);
  const editor = page.locator("#email leaf-text");
  const word = fieldPress(page).locator(".lf-compose-press-word");
  for (const words of ["Open Tuesday.", "Open Wednesday."]) {
    await writeField(await openEdit(page, "email"), words);
    await sending(page, "the save", () => page.locator("h1").click());
  }
  // The second undo gives back no more words, and those of the first are still kept.
  for (const shown of ["Open Tuesday.", "Open Monday."]) {
    await undo(page);
    await expect(page.locator("#email .lf-draft-body")).toHaveText(shown);
    await expectPanelSays(page, "Undone: Edited the draft");
    await expect(word).toHaveText("Resume writing");
  }
  await fieldPress(page).click();
  await expect(editor).toBeFocused();
  await expectVal(editor, "Open Wednesday.");
});

test("undoing a save in its reopened editor leaves its words to Resume writing", async ({
  page,
  serve,
}) => {
  const served = await serve(emailPage("Open Monday."));
  await openPage(page, served.url);
  const editor = await openEdit(page, "email");
  await writeField(editor, "Open Tuesday.");
  await sending(page, "the save", () => page.locator("h1").click());
  await page.reload();
  await waitUntilReady(page);
  await openEdit(page, "email");
  await sending(page, "the undo", () => page.keyboard.press("ControlOrMeta+z"));
  await expect(editor).toBeFocused();
  await expectVal(editor, "Open Tuesday.");
  await page.keyboard.press("Escape");
  await expect(page.locator("#email .lf-draft-body")).toHaveText("Open Monday.");
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(editor).toBeFocused();
  await expectVal(editor, "Open Tuesday.");
});

// What each save of the letter left out of the agent's changes, for the agent to put back.
const leftOut = async (served: ServedPage) =>
  (await served.readEvents())
    .filter((e) => e["kind"] === "action")
    .map((e) => (e["detail"] as { unmerged?: unknown }).unmerged ?? []);
const COAT = "We meet at nine.\n\nBring a coat.";
const AGENTS = "We meet at ten.\n\nBring a hat.";
const saveLetter = (page: Page) =>
  sending(page, "the save", () => pressDraftControl(page, "save", "email"));

for (const [label, again] of [
  [
    "undone and taken up again",
    async (page: Page) => {
      await undo(page);
      await press(page, "g", "i");
    },
  ],
  [
    "undone, taken up again after a reload and typed on",
    async (page: Page) => {
      await undo(page);
      await page.reload();
      await waitUntilReady(page);
      await press(page, "g", "i");
      await page.keyboard.type(" Ask Mel.");
    },
  ],
  [
    "undone, saved again and undone again",
    async (page: Page) => {
      await undo(page);
      await press(page, "g", "i");
      await saveLetter(page);
      await undo(page);
      await press(page, "g", "i");
    },
  ],
  [
    "typed on and saved again",
    async (page: Page) => {
      await openEdit(page, "email");
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.type(" Ask Mel.");
    },
  ],
  [
    "undone under a box another device types on in",
    async (page: Page, other: Page) => {
      await expect(other.locator("#email .lf-draft-body")).toContainText("noon");
      await openEdit(other, "email");
      await undo(page);
      await expect(other.locator("#email .lf-draft-body")).toContainText("hat");
      await other.keyboard.press("ControlOrMeta+End");
      await other.keyboard.type(" Ask Mel.");
    },
  ],
] as const)
  test(`a save ${label} still lists the agent's changes it leaves out`, async ({
    browser,
    page,
    serve,
  }) => {
    const served = await serve(emailPage(COAT));
    await openPage(page, served.baseUrl);
    const other = await openPage(await browser.newPage(), served.baseUrl);
    await writeField(await openEdit(page, "email"), COAT.replace("nine", "noon"));
    await served.publish(2, emailPage(AGENTS), "Ten, and a hat");
    await waitForRevision(page, 2);
    await waitForRevision(other, 2);
    await saveLetter(page);
    expect((await leftOut(served))[0]).not.toEqual([]);

    await again(page, other);
    const editing = (await other.locator("#email leaf-text").count()) ? other : page;
    await saveLetter(editing);
    const said = JSON.stringify((await leftOut(served)).at(-1));
    expect(said).toContain("We meet at ten.");
    expect(said).toContain("Bring a hat.");
  });

test("a box open under another device's save lists what that save left out", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(emailPage(COAT));
  await openPage(page, served.baseUrl);
  const other = await openPage(await browser.newPage(), served.baseUrl);
  await writeField(await openEdit(page, "email"), COAT.replace("nine", "noon"));
  await heardDraft(other, "widget:edit:email", COAT.replace("nine", "noon"));
  await openEdit(other, "email");
  await served.publish(2, emailPage(AGENTS), "Ten, and a hat");
  await waitForRevision(page, 2);
  await waitForRevision(other, 2);
  await saveLetter(page);
  await expect(other.locator("#email .lf-draft-body")).toContainText("noon");
  await other.keyboard.type(" Ask Mel.");
  await saveLetter(other);
  const said = JSON.stringify((await leftOut(served)).at(-1));
  expect(said).toContain("We meet at ten.");
  expect(said).toContain("Bring a hat.");
});

for (const [label, act, saved] of [
  ["save", (page: Page) => pressDraftControl(page, "save", "email"), "Open Tuesday."],
  ["a click away", (page: Page) => page.locator("h1").click(), "Open Tuesday."],
] as const)
  test(`${label} keeps typed words another device saved and undid`, async ({
    browser,
    page,
    serve,
  }) => {
    const served = await serve(emailPage("Open Monday."));
    await openPage(page, served.baseUrl);
    const other = await openPage(await browser.newPage(), served.baseUrl);
    const editor = await openEdit(page, "email");
    await writeField(editor, saved);
    await heardDraft(other, "widget:edit:email", saved);
    await openEdit(other, "email");
    await saveLetter(other);
    await undo(other);
    await expect(page.locator("#email .lf-draft-body")).toHaveText("Open Monday.");
    await expectVal(editor, saved);
    await sending(page, "the save", () => act(page));
    await expect(editor).toHaveCount(0);
    await expect(page.locator("#email .lf-draft-body")).toHaveText(saved);
  });

for (const [label, typed] of [
  ["a cut", "One."],
  ["the same words", "One. Two. Three."],
] as const)
  test(`${label} typed offline outlasts words saved and undone meanwhile`, async ({
    browser,
    page,
    serve,
  }) => {
    const served = await serve(emailPage("One. Two."));
    await openPage(page, served.baseUrl);
    const other = await openPage(await browser.newPage(), served.baseUrl);
    await page.context().setOffline(true);
    const editor = await openEdit(page, "email");
    await writeField(editor, typed);
    await writeField(await openEdit(other, "email"), "One. Two. Three.");
    await saveLetter(other);
    await undo(other);
    await page.context().setOffline(false);
    await heardDraft(other, "widget:edit:email", typed);
    await expectVal(editor, typed);
    await saveLetter(page);
    expect(await actionValues(served)).toEqual(["One. Two. Three.", typed]);
    takeBrowserErrors(page);
    await press(other, "g", "i");
    await expectVal(other.locator("#email leaf-text"), "One. Two. Three.");
  });

test("two saves undone at once on two devices stay out of the letter unasked", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(emailPage("Open Monday."));
  await openPage(page, served.baseUrl);
  const other = await openPage(await browser.newPage(), served.baseUrl);
  for (const words of ["Open Tuesday.", "Open Tuesday. Bring a coat."]) {
    await writeField(await openEdit(other, "email"), words);
    await saveLetter(other);
  }
  const letter = page.locator("#email .lf-draft-body");
  await expect(letter).toHaveText("Open Tuesday. Bring a coat.");
  const reads = await holdMatching(other, () => true, "**/api/drafts*");
  await undo(page);
  await expect(other.locator("#email .lf-draft-body")).toHaveText("Open Tuesday.");
  await undo(other);
  await reads.release();
  await roundTrip(other);
  await page.reload();
  await waitUntilReady(page);
  await expect(letter).toHaveText("Open Monday.");
  await expect(page.locator("#email leaf-text")).toHaveCount(0);
  await page.locator("h1").click();
  await roundTrip(page);
  expect(await actionValues(served)).toHaveLength(2);
  await press(page, "g", "i");
  await expectVal(page.locator("#email leaf-text"), "Open Tuesday. Bring a coat.");
});

test("one undo shows the letter another device's save replaced", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(emailPage("Open Monday."));
  await openPage(page, served.baseUrl);
  const other = await openPage(await browser.newPage(), served.baseUrl);
  await writeField(await openEdit(page, "email"), "Open Tuesday.");
  await saveLetter(page);
  await expect(other.locator("#email .lf-draft-body")).toHaveText("Open Tuesday.");
  await writeField(await openEdit(other, "email"), "Open Wednesday.");
  await saveLetter(other);
  await expect(page.locator("#email .lf-draft-body")).toHaveText("Open Wednesday.");
  await undo(page);
  for (const device of [page, other])
    await expect(device.locator("#email .lf-draft-body")).toHaveText("Open Tuesday.");
});

test("a letter's words taken back unsent outlive their tab", async ({
  context,
  serve,
}) => {
  const served = await serve(emailPage("Open Monday."));
  const first = await openPage(await context.newPage(), served.baseUrl);
  await context.route("**/api/{event,draft}", refuse);
  await writeField(await openEdit(first, "email"), "Open Tuesday.");
  await pressDraftControl(first, "save", "email");
  const letter = first.locator("#email .lf-draft-body");
  await expect(letter).toHaveText("Open Tuesday.");
  await first.keyboard.press("ControlOrMeta+z");
  await expect(letter).toHaveText("Open Monday.");
  await first.close();
  takeBrowserErrors(first);
  await context.unroute("**/api/{event,draft}", refuse);

  const page = await openPage(await context.newPage(), served.baseUrl);
  await expect(page.locator("#email .lf-draft-body")).toHaveText("Open Monday.");
  await expect(page.locator("#email leaf-text")).toHaveCount(0);
  await press(page, "g", "i");
  await expectVal(page.locator("#email leaf-text"), "Open Tuesday.");
});

test("words of a save on its way outlast a press to edit them and their tab", async ({
  context,
  serve,
}) => {
  const served = await serve(emailPage("Open Monday."));
  const first = await openPage(await context.newPage(), served.baseUrl);
  await context.route("**/api/{event,draft}", refuse);
  await writeField(await openEdit(first, "email"), "Open Tuesday.");
  await pressDraftControl(first, "save", "email");
  const words = first.locator("#email .lf-draft-body p");
  await expect(words).toHaveText("Open Tuesday.");
  await words.click({ modifiers: ["ControlOrMeta"] });
  await rendered(first);
  await first.close();
  takeBrowserErrors(first);
  await context.unroute("**/api/{event,draft}", refuse);

  const page = await openPage(await context.newPage(), served.baseUrl);
  await expectVal(page.locator("#email leaf-text"), "Open Tuesday.");
});

for (const [label, first, typed] of [
  ["typed over them", "Open Tuesday.", "Open Friday."],
  ["that only begins alike", "No", "Not yet"],
] as const)
  test(`words another device takes back wait beside a letter ${label}`, async ({
    browser,
    page,
    serve,
  }) => {
    const served = await serve(emailPage("Open Monday."));
    await openPage(page, served.baseUrl);
    const other = await openPage(await browser.newPage(), served.baseUrl);
    const editor = await openEdit(page, "email");
    await writeField(editor, first);
    await saveLetter(page);
    await writeField(await openEdit(page, "email"), typed);
    await heardDraft(other, "widget:edit:email", typed);
    await undo(other);
    await expect(page.locator("#email .lf-draft-body")).toHaveText("Open Monday.");
    await expectVal(editor, typed);
    await saveLetter(page);
    await press(other, "g", "i");
    await expectVal(other.locator("#email leaf-text"), first);
  });

test("Resume writing opens each letter taken back on its own, newest first", async ({
  page,
  serve,
}) => {
  const served = await serve(emailPage("Open Monday."));
  await openPage(page, served.baseUrl);
  const editor = page.locator("#email leaf-text");
  for (const words of ["Open Tuesday.", "Open Friday."]) {
    await writeField(await openEdit(page, "email"), words);
    await saveLetter(page);
    await undo(page);
  }
  for (const words of ["Open Friday.", "Open Tuesday."]) {
    await press(page, "g", "i");
    await expectVal(editor, words);
    await saveLetter(page);
  }
});

test("letters taken back stand over what the save they were begun from replaced", async ({
  page,
  serve,
}) => {
  const served = await serve(emailPage("Open Monday."));
  await openPage(page, served.baseUrl);
  await writeField(await openEdit(page, "email"), "Open Tuesday.");
  await saveLetter(page);
  for (const words of ["Open Friday.", "Open Sunday."]) {
    await writeField(await openEdit(page, "email"), words);
    await saveLetter(page);
    await undo(page);
  }
  await undo(page);
  await expect(page.locator("#email .lf-draft-body")).toHaveText("Open Monday.");
  await press(page, "g", "i");
  await expectVal(page.locator("#email leaf-text"), "Open Sunday.");
  await saveLetter(page);
  expect((await leftOut(served)).at(-1)).toEqual([]);
});

for (const [label, resume] of [
  ["its keys", (page: Page) => press(page, "g", "i")],
  ["the notice's button", (page: Page) => fieldPress(page).click()],
] as const)
  test(`typing after Resume writing by ${label} adds to the letter taken back`, async ({
    page,
    serve,
  }) => {
    const served = await serve(emailPage("Open Monday."));
    await openPage(page, served.baseUrl);
    const editor = page.locator("#email leaf-text");
    await writeField(await openEdit(page, "email"), "Dear all.\n\nOpen Tuesday.");
    await saveLetter(page);
    await undo(page);
    await resume(page);
    await expect(editor).toBeFocused();
    await page.keyboard.type(" Ask Mel.");
    await expectVal(editor, "Dear all.\n\nOpen Tuesday. Ask Mel.");
  });

for (const devices of ["one device", "two devices"] as const)
  test(`Resume writing never joins a letter taken back to an unsent one (${devices})`, async ({
    browser,
    page,
    serve,
  }) => {
    const served = await serve(emailPage("Open Monday."));
    await openPage(page, served.baseUrl);
    const writer =
      devices === "one device"
        ? page
        : await openPage(await browser.newPage(), served.baseUrl);
    const editor = page.locator("#email leaf-text");
    const letter = page.locator("#email .lf-draft-body");
    await writeField(await openEdit(page, "email"), "Open Tuesday.");
    await saveLetter(page);
    await expect(writer.locator("#email .lf-draft-body")).toHaveText("Open Tuesday.");
    await writeField(await openEdit(writer, "email"), "Open Friday.");
    await heardDraft(page, "widget:edit:email", "Open Friday.");
    if (writer === page) {
      await page.reload();
      await waitUntilReady(page);
      await editor.press("Escape");
    }
    await expect(editor).toHaveCount(0);
    await undo(page);
    await expect(letter).toHaveText("Open Monday.");
    await expectPanelSays(page, "Undone: Edited the draft");
    await expect(fieldPress(page)).toHaveCount(0);

    await press(page, "g", "i");
    await expectVal(editor, "Open Friday.");
    await saveLetter(page);
    await expect(letter).toHaveText("Open Friday.");
    await press(page, "g", "i");
    await expectVal(editor, "Open Tuesday.");
  });

test("typing in Edit leaves the words an undo took back to Resume writing", async ({
  page,
  serve,
}) => {
  const served = await serve(emailPage("Open Monday."));
  await openPage(page, served.baseUrl);
  const editor = await openEdit(page, "email");
  await writeField(editor, "Open Tuesday.");
  await saveLetter(page);
  await undo(page);
  await writeField(await openEdit(page, "email"), "Open Friday.");
  await saveLetter(page);
  await press(page, "g", "i");
  await expectVal(editor, "Open Tuesday.");
});

test("a discard taken back is saved by leaving", async ({ page, serve }) => {
  const served = await serve(emailPage("Open Monday."));
  await openPage(page, served.url);
  const editor = await openEdit(page, "email");
  await writeField(editor, "Open Tuesday.");
  await pressDraftControl(page, "cancel", "email");
  await expect(editor).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expectVal(editor, "Open Tuesday.");
  await sending(page, "the save", () => page.locator("h1").click());
  expect(await actionValues(served)).toEqual(["Open Tuesday."]);
});

test(
  "an untouched draft takes a version's words and an unsent edit saves",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(emailPage("Open Monday."));
    await openPage(page, served.baseUrl);
    const shown = page.locator("#email .lf-draft-body");
    const editor = await openEdit(page, "email");
    await served.publish(2, emailPage("Open Tuesday."), "Tuesday");
    await waitForRevision(page, 2);
    await page.locator("h1").click();
    await expect(editor).toHaveCount(0);
    await expect(shown).toHaveText("Open Tuesday.");
    await roundTrip(page);
    expect(await actionValues(served)).toEqual([]);

    await openEdit(page, "email");
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(" Bring a coat.");
    await roundTrip(page);
    await page.reload();
    await waitUntilReady(page);
    await expectVal(editor, "Open Tuesday. Bring a coat.");
    await served.publish(3, emailPage("Open Wednesday."), "Wednesday");
    await waitForRevision(page, 3);
    await pressDraftControl(page, "save", "email");
    await expect(shown).toHaveText("Open Tuesday. Bring a coat.");
    await roundTrip(page);
    expect(await actionValues(served)).toEqual(["Open Tuesday. Bring a coat."]);
  },
);

test("a save the agent's rewrite overtakes keeps the user's words", async ({
  page,
  serve,
}) => {
  const source = (mark: string, words: string) =>
    leafPage(
      "Notice",
      `<h1>Notice</h1><lf-draft id="note"${mark}><pre>${words}</pre></lf-draft>`,
    );
  const served = await serve(source("", "Rent rises."));
  await openPage(page, served.baseUrl);
  const editor = await openEdit(page, "note");
  await writeField(editor, "Rent stays as it is.");

  const refusedPromise = page.waitForResponse(
    (r) => r.url().includes("/api/event") && r.status() === 400,
  );
  await holdRoutes(page, "**/api/event", async (held) => {
    await pressDraftControl(page, "save", "note");
    await held;
    await served.publish(2, source(" restated", "Rent rises by ten."), "Rewrite");
  });
  expect(((await (await refusedPromise).json()) as { error?: string }).error).toBe(
    "The agent has rewritten this; try again on the latest version",
  );
  await waitForRevision(page, 2);
  await expectVal(editor, "Rent stays as it is.");
  await consumeBrowserErrors(page, httpErrorConsole(400));

  await draftControl(page, "retry", "note").click();
  await roundTrip(page);
  await expect(editor).toHaveCount(0);
  await expect(page.locator("#note .lf-draft-body")).toHaveText("Rent stays as it is.");
});

test(
  "a letter composed over a selection is one undo step in Firefox",
  { tag: "@firefox" },
  async ({ browserName, page, serve }) => {
    test.skip(
      browserName !== "firefox",
      "exercises Firefox's two-step IME composition over a selection",
    );
    await serveDraft(
      serve,
      page,
      "Composed",
      '<lf-draft id="note"><pre>Words.</pre></lf-draft>',
    );
    const editor = await openEdit(page, "note");
    await page.keyboard.press("End");
    await page.keyboard.type("!");
    await page.keyboard.press("ControlOrMeta+z");
    await expectVal(editor, "Words.");
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.insertText("Z");
    await expectVal(editor, "WordsZ");
    await page.keyboard.press("ControlOrMeta+z");
    await expectVal(editor, "Words.");
  },
);

test("an open edit back to the authored text survives reload", async ({
  page,
  serve,
}) => {
  await serveDraft(
    serve,
    page,
    "Walk back",
    oneDraft("Walk back", "walk", "Authored words."),
  );
  const draft = page.locator("#walk");
  await writeField(await openEdit(page, "walk"), "Saved words.");
  await pressDraftControl(page, "save", "walk");
  await roundTrip(page);
  await writeField(await openEdit(page, "walk"), "Authored words.");
  await page.reload();
  await waitUntilReady(page);
  await expectVal(draft.locator("leaf-text"), "Authored words.");
  await expect(draft.locator(".lf-draft-body")).toHaveText("Saved words.");
});

test("unsent draft restores saved caret in a new tab and save clears it", async ({
  context,
  serve,
}) => {
  const served = await serve(
    leafPage("Draft caret", oneDraft("Draft caret", "note", "Alpha beta.")),
  );
  const page = await openPage(await context.newPage(), served.url);
  const editor = await openEdit(page, "note");
  await writeField(editor, "Alpha beta gamma.");
  for (let i = 0; i < " beta gamma.".length; i += 1)
    await page.keyboard.press("ArrowLeft");
  expect(await readCaret(editor)).toEqual([5, 5]);
  await expect
    .poll(() => storedDraftText(page, "widget:edit:note"), {
      message: "the lf-draft edit never reached the server",
    })
    .toBe("Alpha beta gamma.");
  // Simulate closing the tab before opening a fresh tab in the same browser profile.
  await page.close();

  const reopened = await openPage(await context.newPage(), served.url);
  const reopenedEditor = reopened.locator("#note leaf-text");
  await expectVal(reopenedEditor, "Alpha beta gamma.");
  await expect(reopenedEditor).not.toBeFocused();
  expect(await readCaret(reopenedEditor)).toEqual([5, 5]);
  for (let i = 0; i < 10; i += 1) {
    await reopened.keyboard.press("Tab");
    if (
      await reopened.evaluate(() =>
        Boolean(document.activeElement?.matches("#note leaf-text")),
      )
    )
      break;
  }
  await expect(reopenedEditor).toBeFocused();
  await reopened.keyboard.type("Z");
  await expectVal(reopenedEditor, "AlphaZ beta gamma.");

  await pressDraftControl(reopened, "save", "note");
  await roundTrip(reopened);
  await reopened.reload();
  await waitUntilReady(reopened);
  await openEdit(reopened, "note");
  const end = "AlphaZ beta gamma.".length;
  expect(await readCaret(reopenedEditor)).toEqual([end, end]);
});

for (const [label, android] of [
  ["desktop", false],
  ["android", true],
] as const) {
  test(`document edit Enter adds a line and modified Enter saves exact source (${label})`, async ({
    browser,
    browserName,
    serve,
  }) => {
    test.skip(
      android && browserName !== "chromium",
      "Android Chrome EditContext path is Chromium-only",
    );
    const served = await serve(
      leafPage(
        "Markdown source editing",
        oneDraft("Markdown source editing", "source", "Original **source**."),
      ),
    );
    const context = await browser.newContext(
      android
        ? {
            userAgent:
              "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 " +
              "(KHTML, like Gecko) Chrome/155.0.8059.12 Mobile Safari/537.36",
          }
        : undefined,
    );
    const page = await openPage(await context.newPage(), served.url);
    const draft = page.locator("#source");
    const editor = await openEdit(page, "source");
    await writeField(editor, "First **paragraph**.");
    await editor.press("End");

    // Typed on before the page draws a frame.
    const exact = "First **paragraph**.\nSecond line.\n\n- `One`\n- Two";
    await heldFrames(page, async () => {
      for (const typed of [null, "Second line.", null, null, "- `One`", null, "Two"])
        await (typed === null
          ? editor.press("Enter")
          : page.keyboard.insertText(typed));
      await expectVal(editor, exact);
    });
    expect(await actionValues(served)).toEqual([]);
    await sending(page, "the exact source edit", () =>
      editor.press("ControlOrMeta+Enter"),
    );
    await expect(editor).toHaveCount(0);
    expect((await draft.locator(".lf-draft-body > p").innerText()).split("\n")).toEqual(
      ["First paragraph.", "Second line."],
    );
    await expect(draft.locator(".lf-draft-body strong")).toHaveText("paragraph");
    await expect(draft.locator(".lf-draft-body li")).toHaveText(["One", "Two"]);
    expect(await actionValues(served)).toEqual([exact]);
  });
}

test(
  "words typed where a space or break is hidden stay as typed",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await serveDraft(
      serve,
      page,
      "Hidden spaces",
      oneDraft("Hidden spaces", "hides", "Words."),
      { roots: true },
    );
    const draft = page.locator("#hides");
    const typesWhole = async (field: Locator) => {
      await expect(field).toBeFocused();
      for (const [name, [marked, typed]] of Object.entries(HIDING_PLACES)) {
        const parts = marked.split("^");
        expect(parts, name).toHaveLength(2);
        const [before, after] = [parts[0]!, parts[1]!];
        await writeField(field, before + after);
        await setCaret(field, before.length);
        await page.keyboard.type(typed);
        expect(await fieldValue(field), name).toBe(before + typed + after);
      }
    };

    await test.step("draft", async () => {
      const field = await openEdit(page, "hides");
      await typesWhole(field);
      const source = "We moved the cache\nand builds got faster.";
      await writeField(field, source);
      await setCaret(field, indexOfExact(source, "cache"));
      await rendered(page);
      const words = ["cache", "and", "faster"];
      const stood = await draftAsDrawn(draft, words);
      for (let i = 0; i < "cache".length; i += 1)
        await page.keyboard.press("ArrowRight");
      await rendered(page);
      expect(await draftAsDrawn(draft, words)).toEqual(stood);
      await page.keyboard.type(" for good");
      await page.keyboard.press("ControlOrMeta+z");
      expect(await fieldValue(field)).toBe(source);
      await page.keyboard.press("Space");
      await composeIme(page, "正午");
      await page.keyboard.type(" for good");
      expect(await fieldValue(field)).toBe(
        source.replace("cache", "cache 正午 for good"),
      );
      await writeField(field, source);
      await setCaret(field, indexOfExact(source, "and"));
      await page.keyboard.press("Backspace");
      expect(await fieldValue(field)).toBe(source.replace("\n", ""));
      await page.keyboard.press("Escape");
    });

    await test.step("comment", async () => {
      await typesWhole(await pageComment(page));
    });
  },
);

test("draft comparison detects format changes but not the same current edit", async ({
  page,
  serve,
}) => {
  const first = leafPage(
    "Markdown revision comparison",
    oneDraft(
      "Markdown revision comparison",
      "source",
      "Keep **these** words.",
      '<p id="following">Following passage.</p>',
    ),
  );
  const served = await serve(first);
  const second = first.replace("**these**", "*these*");
  await served.publish(2, second, "Change emphasis");
  await openPage(page, served.versionUrl(2));
  await compareWith(page);
  await expect(changeBar(page, "source")).toHaveCount(1);

  await postDraftEdit(served, "source", "Current **edit**.", 2);
  await served.publish(
    3,
    second.replace("Following passage.", "Revised following passage."),
    "Revise following prose",
  );
  await served.publish(
    4,
    second.replace("Following passage.", "Following passage, revised again."),
    "Revise following prose again",
  );
  await page.goto(served.versionUrl(4));
  await waitUntilReady(page);
  await compareWith(page, 3);
  await expect(changeBar(page, "following")).toHaveCount(1);
  await expect(changeBar(page, "source")).toHaveCount(0);
  await expect(page.locator("#source .lf-draft-body strong")).toHaveText("edit");
});

test("a first save near the foot of a draft keeps the reader's place", async ({
  browser,
  serve,
}) => {
  const paragraphs = Array.from(
    { length: 8 },
    (_, n) => `Paragraph ${n}. ${"Words ".repeat(40)}`,
  ).join("\n\n");
  const served = await serve(
    leafPage(
      "Long letter",
      oneDraft("Reply", "note", paragraphs, "<p>Check it before you send it.</p>"),
    ),
  );
  const page = await mobilePage(browser, served.url);
  await draftControl(page, "edit", "note").tap();
  await expect(page.locator("#note .lf-draft-edit")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("I'll ring you on Friday.");
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await scrollSettled(page);
  const before = await page.evaluate(() => scrollY);
  expect(before).toBeGreaterThan(0);
  await sending(page, "the first save", () => draftControl(page, "save", "note").tap());
  await expect(page.locator("#note .lf-draft-body")).toContainText(
    "ring you on Friday",
  );
  await scrollSettled(page);
  expectNear(await page.evaluate(() => scrollY), before, 2, "scrollY");
});

test("a comment's mark stays beside its words as their draft opens", async ({
  page,
  serve,
}) => {
  const paragraphs = Array.from(
    { length: 3 },
    (_, n) => `Paragraph ${n}. ${"Words ".repeat(60)}`,
  );
  paragraphs[2] += "Ring us on Friday.";
  const served = await serve(
    leafPage("Letter", oneDraft("Reply", "note", paragraphs.join("\n\n"))),
  );
  appendComment(served, "Or Monday?", {
    anchor: { element: "note", quote: "Ring us on Friday." },
  });
  await openPage(page, served.url);
  const mark = page.locator(".lf-margin-entry:visible");
  await expect(mark).toHaveCount(1);
  await scrollSettled(page);
  const before = (await boxOf(mark)).y;
  expect(before).toBeGreaterThan(
    (await boxOf(page.locator("#note .lf-draft-body p").last())).y,
  );
  await draftControl(page, "edit", "note").click();
  await expect(page.locator("#note .lf-draft-edit")).toBeFocused();
  await rendered(page);
  await expect(mark).toHaveCount(1);
  expectNear((await boxOf(mark)).y, before, 2, "mark y");
});

test("a finger's reach on a draft copies past Copy and stops short of the words", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage("Finger draft", oneDraft("Release note", "note", "Keep `this` note.")),
  );
  const page = await mobilePage(browser, served.url);

  await test.step("a press on the last line under Discard", async () => {
    await draftControl(page, "edit", "note").tap();
    const field = page.locator("#note .lf-draft-edit");
    await expect(field).toBeVisible();
    const discard = await boxOf(draftControl(page, "cancel", "note"));
    const words = await boxOf(field);
    // Mouse click is deliberate: Chrome's touch adjustment snaps tap() onto Discard/Copy.
    await page.mouse.click(discard.x + discard.width / 2, words.y + words.height - 3);
    await expect(field).toBeFocused();
    await expect(draftControl(page, "cancel", "note")).toBeVisible();
    await page.keyboard.press("Escape");
  });

  await test.step("tapping prose under touch still opens the editor", async () => {
    await page.locator("#note .lf-draft-body").tap();
    await expect(page.locator("#note .lf-draft-edit")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("#note .lf-draft-edit")).toHaveCount(0);
  });

  await test.step("a press just past Copy", async () => {
    const copy = page
      .locator("#note .lf-draft-tools")
      .getByRole("button", { name: "Copy draft" });
    await copyOutcomes.call("hear", copy);
    const [x, top, bottom] = await copy.evaluate(
      (c): readonly [number, number, number] => {
        const b = c.getBoundingClientRect();
        return [b.left + b.width / 2, b.top, b.bottom];
      },
    );
    expect(bottom - top, "the face already meets a finger's floor").toBeLessThan(44);
    // Mouse click is deliberate: Chrome's touch adjustment snaps tap() onto Copy.
    await page.mouse.click(x, top - 4);
    await copyOutcomes.waitFor("count", page);
    expect(await copyOutcomes.call("count", page)).toBe(1);
    await expect(page.locator("#note .lf-draft-edit")).toHaveCount(0);
  });
});

test("a draft button keeps its target when pointerdown focuses it", async ({
  page,
  serve,
}) => {
  const served = await serveDraft(
    serve,
    page,
    "Stable draft",
    oneDraft("Release note", "note", "Keep `this` note."),
  );
  const draft = page.locator("#note");
  let saved = "Keep this note.";
  const readControls = () =>
    draft.locator("[data-lf-draft-action]:visible").evaluateAll((ns) =>
      ns.map((n) => ({
        action: (n as HTMLElement).dataset["lfDraftAction"],
        box: n.getBoundingClientRect().toJSON(),
      })),
    );

  for (const [action, edge] of [
    ["edit", "left"],
    ["save", "right"],
    ["cancel", "left"],
  ] as const) {
    if (action !== "edit") {
      await writeField(
        await openEdit(page, "note"),
        `Keep \`the corrected\` note before ${action}.`,
      );
    }
    await page.getByRole("heading", { name: "Release note" }).hover();
    await rendered(page);
    const button = draftControl(page, action, "note");
    const box = await boxOf(button);
    await page.mouse.move(
      box.x + (edge === "left" ? 2 : box.width - 2),
      box.y + box.height / 2,
    );
    await expect(draft.locator(".lf-draft-tools")).toHaveCSS("pointer-events", "auto");
    await rendered(page);
    const before = await readControls();
    await page.mouse.down();
    await expect(button).toBeFocused();
    await rendered(page);
    expect(await readControls(), action).toEqual(before);
    await page.mouse.up();
    if (action === "edit") {
      await expect(draft.locator("leaf-text")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(draft.locator("leaf-text")).toHaveCount(0);
    } else {
      await expect(draft.locator("leaf-text")).toHaveCount(0);
      await roundTrip(page);
    }
    if (action === "save") saved = "Keep the corrected note before save.";
    await expect(draft.locator(".lf-draft-body")).toHaveText(saved);
    await roundTrip(page);
    expect(await actionValues(served), action).toHaveLength(
      saved === "Keep this note." ? 0 : 1,
    );
  }
});

test(
  "pointer cancel returns draft room without delaying reading or focus",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const tall = Array.from(
      { length: 6 },
      (_, i) => `Paragraph ${i + 1}: Restored prose taller than one line.`,
    ).join("\n\n");
    const served = await serve(
      leafPage(
        "Cancel draft",
        '<h1>Review</h1><div style="height:1100px"></div>' +
          '<lf-draft id="copy"><pre>Original short text.</pre></lf-draft>' +
          `<p id="after">Next section</p><lf-draft id="tall"><pre>${tall}</pre></lf-draft>`,
      ),
    );
    await page.addInitScript(HOLD_MOTION);
    await openPage(page, served.url);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const draft = page.locator("#copy");
    const rest = (await boxOf(draft)).height;

    const editor = await openEdit(page, "copy");
    await editor.evaluate((e) => (e as HTMLTextAreaElement).select());
    await page.keyboard.insertText(
      Array.from({ length: 8 }, () => "A longer paragraph in the draft.").join("\n\n"),
    );
    await page.locator("#after").evaluate((p) => p.scrollIntoView({ block: "end" }));
    await scrollSettled(page);
    const before = (await boxOf(draft)).height;
    const scrollBefore = await page.evaluate(() => scrollY);
    await pressDraftControl(page, "cancel", "copy");
    await expect(editor).toHaveCount(0);
    await expect(draft.locator(".lf-draft-body")).toHaveText("Original short text.");
    await expect(draft).toBeFocused();
    expectNear((await boxOf(draft)).height, before, 1, "initial tween height");
    expectNear(await page.evaluate(() => scrollY), scrollBefore, 1, "scrollY");
    expect(await draft.evaluate((d) => getComputedStyle(d).clipPath)).toMatch(
      /^inset\(/,
    );
    await draft.evaluate((d) => {
      d.getAnimations()[0]!.currentTime = 90;
    });
    const middle = (await boxOf(draft)).height;
    expect(middle).toBeGreaterThan(rest);
    expect(middle).toBeLessThan(before);

    await openEdit(page, "copy");
    expect(await draft.evaluate((d) => d.getAnimations().length)).toBe(0);
    await page.keyboard.insertText("\n".repeat(8));
    await draftControl(page, "cancel", "copy").focus();
    await page.keyboard.press("Enter");
    await expect(editor).toHaveCount(0);
    expect(await draft.evaluate((d) => d.getAnimations().length)).toBe(0);

    const tallDraft = page.locator("#tall");
    const tallRest = (await boxOf(tallDraft)).height;
    const tallEditor = await openEdit(page, "tall");
    await writeField(tallEditor, "Short.");
    await rendered(page);
    const shortHeight = (await boxOf(tallDraft)).height;
    await pressDraftControl(page, "cancel", "tall");
    await expect(tallEditor).toHaveCount(0);
    expect(await tallDraft.evaluate((d) => getComputedStyle(d).clipPath)).toMatch(
      /^inset\(/,
    );
    await tallDraft.evaluate((d) => {
      d.getAnimations()[0]!.currentTime = 90;
    });
    const tallMiddle = (await boxOf(tallDraft)).height;
    expect(tallMiddle).toBeGreaterThan(shortHeight);
    expect(tallMiddle).toBeLessThan(tallRest);
    await tallDraft.evaluate((d) => d.getAnimations().forEach((a) => a.finish()));

    await page.emulateMedia({ reducedMotion: "reduce" });
    await openEdit(page, "copy");
    await page.keyboard.insertText("\n".repeat(8));
    await pressDraftControl(page, "cancel", "copy");
    expect(await draft.evaluate((d) => d.getAnimations().length)).toBe(0);
  },
);

test(
  "in a list item Backspace takes a character, and Tab and Shift+Tab leave the field",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await serveDraft(
      serve,
      page,
      "Draft list keys",
      '<h1>Draft</h1><button id="before-draft" type="button">Before</button>' +
        '<lf-draft id="notes"><pre>- Bring a mug\n- Meet in the hall</pre></lf-draft>',
    );
    const editor = await openEdit(page, "notes");
    await setCaret(editor, "- Bring a mug\n- ".length);
    await page.keyboard.press("Backspace");
    await expectVal(editor, "- Bring a mug\n-Meet in the hall");
    await page.keyboard.type(" ");
    await page.keyboard.press("Tab");
    await expect(draftControl(page, "save", "notes")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(editor).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.locator("#before-draft")).toBeFocused();
    await expectVal(editor, "- Bring a mug\n- Meet in the hall");
  },
);

test("Mod+s saves in an open draft and leaves the browser shortcut outside", async ({
  page,
  serve,
}) => {
  const served = await serveDraft(
    serve,
    page,
    "Draft Mod+s save",
    '<h1>Draft</h1><button id="outside" type="button">Outside</button>' +
      '<lf-draft id="note"><pre>Initial words.</pre></lf-draft>',
  );
  await page.evaluate(() => {
    const win = window as DraftWindow;
    win.observedS = [];
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key.toLowerCase() === "s") win.observedS!.push(e);
      },
      { capture: true },
    );
  });
  const lastPrevented = () =>
    page.evaluate(() => {
      const ev = (window as DraftWindow).observedS?.pop();
      return ev ? ev.defaultPrevented : null;
    });

  const draft = page.locator("#note");
  const editor = draft.locator("leaf-text");
  await page.locator("#outside").click();
  await page.keyboard.press("Meta+s");
  expect(await lastPrevented()).toBe(false);

  await page.keyboard.press("Tab");
  await expect(draftControl(page, "edit", "note")).toBeFocused();
  await page.keyboard.press("Meta+s");
  expect(await lastPrevented()).toBe(false);
  await expect(editor).toHaveCount(0);

  await page.keyboard.press("Enter");
  await expect(editor).toBeFocused();
  await writeField(editor, "Saved with Mod+s.");
  await sending(page, "the Mod+s save", () => page.keyboard.press("Meta+s"));
  expect(await lastPrevented()).toBe(true);
  await expect(editor).toHaveCount(0);
  await expect(draft).toBeFocused();
  await expect(draft.locator(".lf-draft-body")).toHaveText("Saved with Mod+s.");
  expect(await actionValues(served)).toEqual(["Saved with Mod+s."]);
});

test("a save keeps the draft where it stood as the page moves under it", async ({
  page,
  serve,
}) => {
  await serveDraft(
    serve,
    page,
    "Draft kept still",
    `<h1>Draft</h1>${"<p>Before the letter.</p>".repeat(60)}` +
      `<lf-draft id="note"><pre>${"One line of it.\n\n".repeat(20)}</pre></lf-draft>`,
  );
  const draft = page.locator("#note");
  const editor = draft.locator("leaf-text");
  await draftControl(page, "edit", "note").click();
  await writeField(editor, "A letter as short as this.\n\n".repeat(20));
  await editor.press("End");
  // Safari on an iPhone moves the page as the editor goes. This moves it as far.
  await page.evaluate(() => {
    const { removeChild } = Node.prototype;
    Node.prototype.removeChild = function <T extends Node>(child: T) {
      const gone = removeChild.call(this, child) as T;
      if (child instanceof Element && child.localName === "leaf-text")
        scrollBy({ top: -300, behavior: "instant" });
      return gone;
    };
  });
  const stood = await boxOf(draft);
  await sending(page, "the save", () => page.keyboard.press("Meta+s"));
  await expect(editor).toHaveCount(0);
  expectNear((await boxOf(draft)).y, stood.y, 1);
});

test("a drag holds the draft preview until release", async ({ page, serve }) => {
  const paragraph =
    "Context windows became much longer in [March 2026](https://claude.com/resources/articles/1m-context-ga) — should I compact when switching task?";
  const linkStart = indexOfExact(paragraph, "[March");
  const linkEnd = indexOfExact(paragraph, "ga)") + 3;
  await serveDraft(
    serve,
    page,
    "Draft highlight",
    oneDraft("Draft", "essay", escapeHtml(paragraph)),
    { roots: true },
  );
  await resized(page, 1280, 800);
  const body = page.locator("#essay .lf-draft-body");
  const longer = await wordPoint(body, "longer");
  const march = await wordPoint(body, "March");

  await modClick(page, longer.x, longer.y);
  const editor = page.locator("#essay leaf-text");
  await expect(editor).toBeFocused();
  const syntaxMarks = () =>
    editor.evaluate((el) =>
      [
        ...(window as DraftWindow)
          .marginEditorRoots!.get(el)!
          .querySelectorAll(".lf-md-mark"),
      ].map((m) => m.textContent),
    );
  const expectedMarks = ["[", "](https://claude.com/resources/articles/1m-context-ga)"];
  expect(await syntaxMarks()).toEqual([]);

  await holdSelection(page, [longer.x, longer.y], [march.x, march.y], {
    frameThePress: true,
  });
  const held = await readCaret(editor);
  expect(held[1]).toBeGreaterThan(linkStart);
  expect(held[1]).toBeLessThan(linkEnd);
  expect(await syntaxMarks()).toEqual([]);
  await page.mouse.up();
  await rendered(page);
  expect(await syntaxMarks()).toEqual(expectedMarks);
  expect(await readCaret(editor)).toEqual(held);

  await page.mouse.click(march.x, march.y);
  await rendered(page);
  expect(await syntaxMarks()).toEqual(expectedMarks);
  await page.mouse.click(march.x, march.y, { clickCount: 3 });
  await rendered(page);
  expect(await syntaxMarks()).toEqual([]);
});

test(
  "opening a draft with formulas moves nothing until the caret enters one",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await serveDraft(
      serve,
      page,
      "Draft formulas",
      `<h1>Draft formulas</h1><lf-draft id="formulas"><pre>${escapeHtml(FORMULAS_DRAFT)}</pre></lf-draft>` +
        `<lf-draft id="broken"><pre>${escapeHtml(BROKEN_FORMULAS_DRAFT)}</pre></lf-draft>`,
      { roots: true },
    );
    await resized(page, 961, 900);
    await consumeBrowserErrors(page, "Unexpected end of input");

    const draft = page.locator("#formulas");
    const words = [
      "Threshold",
      "Asking",
      "alongside",
      "place",
      "Paragraph",
      "end",
      "Quoted",
      "After",
      "List",
      "Next",
      "Metric",
      "Rate",
      "Multiline",
      "span",
      "Closing",
    ];
    const shown = await draftAsDrawn(draft, words);
    const spot = await wordPoint(draft.locator(".lf-draft-body"), "Asking");
    await modClick(page, spot.x, spot.y);
    const editor = draft.locator("leaf-text");
    await expect(editor).toBeFocused();
    await rendered(page);
    expectDrawnNear(await draftAsDrawn(draft, words), shown, 0.01);

    const readCounts = (target: Locator) =>
      target.evaluate((el) => {
        const root = (window as DraftWindow).marginEditorRoots!.get(
          el.querySelector("leaf-text")!,
        )!;
        const inlines = [...root.querySelectorAll(".lf-md-formula")];
        const displays = [...root.querySelectorAll(".lf-md-formula-block")];
        return {
          inline: inlines.length,
          display: displays.length,
          inlineMath: inlines.filter((n) => n.shadowRoot?.querySelector("math")).length,
          displayMath: displays.filter((n) =>
            n.firstElementChild?.shadowRoot?.querySelector("math"),
          ).length,
          codeLines: root.querySelectorAll(".lf-md-code-block").length,
        };
      });
    const idle = await readCounts(draft);
    expect(idle).toEqual({
      inline: 11,
      display: 3,
      inlineMath: 11,
      displayMath: 3,
      codeLines: 0,
    });

    const moveTo = async (needle: string) => {
      await setCaret(editor, indexOfExact(FORMULAS_DRAFT, needle));
      await rendered(page);
    };
    await moveTo("\\beta");
    expect(await readCounts(draft)).toMatchObject({
      inline: idle.inline - 1,
      display: idle.display,
    });
    await moveTo("a_1 + a_2");
    expect(await readCounts(draft)).toMatchObject({
      inline: idle.inline,
      display: idle.display - 1,
      codeLines: 3,
    });
    await moveTo("Closing");
    expect(await readCounts(draft)).toEqual(idle);
    expectNear((await draftAsDrawn(draft, ["Closing"])).height, shown.height, 0.01);
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);

    for (const [el, key, expected] of [
      [
        draft.locator(".lf-draft-body code.language-math").nth(1),
        "inline",
        idle.inline - 1,
      ],
      [
        draft.locator(".lf-draft-body pre code.language-math").last(),
        "display",
        idle.display - 1,
      ],
    ] as const) {
      await el.evaluate((node) => node.scrollIntoView({ block: "center" }));
      await scrollSettled(page);
      const b = await boxOf(el);
      await modClick(page, b.x + b.width / 2, b.y + b.height / 2);
      await expect(editor).toBeFocused();
      await rendered(page);
      expect((await readCounts(draft))[key]).toBe(expected);
      await page.keyboard.press("Escape");
      await expect(editor).toHaveCount(0);
    }

    const broken = page.locator("#broken");
    await broken.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await scrollSettled(page);
    const brokenWords = ["Broken", "stays", "After"];
    const brokenShown = await draftAsDrawn(broken, brokenWords);
    const brokenSpot = await wordPoint(broken.locator(".lf-draft-body"), "After");
    await modClick(page, brokenSpot.x, brokenSpot.y);
    await expect(broken.locator("leaf-text")).toBeFocused();
    await rendered(page);
    expectDrawnNear(await draftAsDrawn(broken, brokenWords), brokenShown, 0.01);
    expect(await readCounts(broken)).toMatchObject({ inline: 0, display: 0 });
    await page.keyboard.press("Escape");
  },
);

test("typing a formula in a plain draft loads Temml and typesets it", async ({
  page,
  serve,
}) => {
  await serveDraft(
    serve,
    page,
    "Plain draft",
    oneDraft("Plain", "plain", "Opening paragraph.\n\nSecond paragraph."),
    { roots: true },
  );
  const draft = page.locator("#plain");
  const editor = await openEdit(page, "plain");
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" Value $`\\beta`$ done.");
  await page.waitForFunction(() => {
    const ed = document.querySelector("#plain leaf-text");
    return Boolean(
      ed &&
      (window as DraftWindow).marginEditorRoots
        ?.get(ed)
        ?.querySelector(".lf-md-formula")
        ?.shadowRoot?.querySelector("math"),
    );
  });
  await page.keyboard.press("Escape");
  await roundTrip(page);
  await expect(editor).toHaveCount(0);

  const words = ["Opening", "Value", "done"];
  const shown = await draftAsDrawn(draft, words);
  const spot = await wordPoint(draft.locator(".lf-draft-body"), "Opening");
  await modClick(page, spot.x, spot.y);
  await expect(editor).toBeFocused();
  await rendered(page);
  expectDrawnNear(await draftAsDrawn(draft, words), shown, 0.01);
  await page.keyboard.press("Escape");
});

test("a click on a reply's draft opens it in the panel", async ({ page, serve }) => {
  // A draft an agent sends in a reply opens at a click on its words in the panel's
  // thread, as one on the page does. The message the reader draws it in is Leaf's own
  // surface, marked as generated chrome, and a draft that took that mark for a press
  // of its own would leave the click to it, so only its pencil would open it.
  const served = await serve(leafPage("Reply draft", "<h1>Reply draft</h1>"));
  const question = appendComment(served, "Could you draft the note?");
  await served.postReply(
    { responds: question },
    'Here it is:\n\n<lf-draft id="reply-draft">\n<pre>The note to send.</pre></lf-draft>',
    { done: true },
  );
  await openPage(page, served.url);
  const draft = (await openPanelThread(page, question)).locator("lf-draft");
  await draft
    .locator(".lf-draft-body")
    .getByText("The note to send.")
    .click({ modifiers: ["ControlOrMeta"] });
  await expect(draft.locator("leaf-text")).toBeFocused();
});

test("an empty draft survives reload and a live revision", async ({ page, serve }) => {
  // Empty text is a real replacement, not the absence of a saved draft. Deleting
  // the whole body must survive a live revision and reload, then arrive in the log
  // as an ordinary absolute edit.
  const served = await serve(JOURNEY_V1);
  await openPage(page, served.baseUrl);
  const draft = page.locator("#draft-ops");
  await draft.locator('[data-lf-draft-action="edit"]').click();
  await writeField(draft.locator("leaf-text"), "");
  expect(await storedDraftText(page, "widget:edit:draft-ops")).toBe("");

  await served.publish(2, JOURNEY_V2, "v2");
  await told(page);
  await waitForRevision(page, 2);
  await expect(draft.locator("leaf-text")).toBeFocused();
  await expect(draft.locator("leaf-text")).toHaveJSProperty("value", "");
  expect(page.url()).not.toContain("/versions/");

  await page.reload({ waitUntil: "load" });
  await waitUntilReady(page);
  await expect(draft.locator("leaf-text")).toBeVisible();
  await expect(draft.locator("leaf-text")).toHaveJSProperty("value", "");

  await posts.call("failAction", page, "edit");
  await pressDraftControl(page, "save", "draft-ops");
  // A 503 cannot say whether the server appended before its answer was lost. Keep
  // the one saved gesture visibly pending and its draft recoverable; reopening the
  // editor would invite a second gesture while this attempt is still retrying.
  await expect(draft).toHaveAttribute("aria-busy", "true");
  await expect(draft.locator("leaf-text")).toHaveCount(0);
  await expect(draft.locator(".lf-draft-body")).toHaveText("");
  expect(await storedDraftText(page, "widget:edit:draft-ops")).toBe("");

  await posts.call("stopFailing", page);
  await waitForRevision(page, 2);
  await expect(page.locator("#draft-ops .lf-draft-body")).toHaveText("");
  await untilDraftSettled(page, "widget:edit:draft-ops");
  const actions = (await served.readEvents()).filter((e) => e.kind === "action");
  expect(actions.at(-1)?.["verb"]).toBe("edit");
  expect(actions.at(-1)?.["detail"]).toEqual({ value: "" });
});
