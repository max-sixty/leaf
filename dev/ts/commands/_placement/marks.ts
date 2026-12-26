/**
 * Put each of Leaf's marks on a catalogue of boxes in the holders pages put them in,
 * and write a gallery of where each mark stands.
 *
 *   dev/leaf-dev placement marks [--case NAME]... [--browser ENGINE] [--base[=REF]]
 */
import fs from "node:fs";
import path from "node:path";
import { Console, Effect } from "effect";
import { Command, Flag } from "effect/cli";
import type * as Playwright from "playwright-core";
import { tryPlaywright } from "../../../../server/render/probes.ts";
import { userError } from "../../lib/cli.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import {
  allocateRunDir,
  armEntries,
  type Arms,
  baseFlag,
  type BrowserDom,
  browserFlag,
  capitalize,
  chooseArms,
  type DomEl,
  type Engine,
  escapeHtml,
  formatErrorTrace,
  frame,
  galleryPage,
  launchEngine,
  loadPage,
  media,
  openPngEditor,
  openTab,
  type PngEditor,
  type Rect,
  said,
  serveArmPage,
  shot,
  takeScreenshot,
  WINDOWS,
} from "./harness.ts";
import type { Box } from "./pin-cases.ts";

const OUT = path.join(REPO_ROOT, ".tmp", "marks");
const REPORT = path.join(OUT, "report");
const WINDOW = WINDOWS.macbook;
const SCALE = 2;

type MarkKind = "aim" | "comment" | "focus" | "tab";
type LayoutName = "column" | "workspace" | "pane";

const CONTENT: ReadonlyArray<MarkKind> = ["aim", "comment", "focus"];
const CONTROL: ReadonlyArray<MarkKind> = ["aim", "tab"];
const MARKS: Readonly<Record<MarkKind, string>> = {
  aim: "Alt aim",
  comment: "Comment",
  focus: "Focus after Escape",
  tab: "Keyboard focus",
};

const FILLER = "<p>More of the holder's content.</p>".repeat(6);
const TABLE =
  "<table{id}><thead><tr><th>Kind</th><th>Where its marks stand</th></tr></thead><tbody>" +
  "<tr><td>Region</td><td>Outside its edge</td></tr>" +
  "<tr><td>Control</td><td>Outside, a control's gap off</td></tr></tbody></table>";
const PATCH = `<pre>\ndiff --git a/one.py b/one.py\n--- a/one.py\n+++ a/one.py\n@@ -1,1 +1,1 @@\n-old\n+new\ndiff --git a/two.py b/two.py\n--- a/two.py\n+++ a/two.py\n@@ -1,1 +1,1 @@\n-old\n+new\n</pre>`;

export const LAYOUTS: Readonly<Record<LayoutName, readonly [string, string, string]>> =
  {
    column: ["layout-column", "{}", "<style>:root { --lf-col: 26rem; }</style>"],
    workspace: [
      "layout-workspace",
      "<header><h1>Mark cases</h1></header>\n<div>{}</div>",
      "<style>main.layout-workspace { inline-size: 32rem; }</style>",
    ],
    pane: [
      "layout-workspace",
      '<header><h1>Mark cases</h1></header>\n<lf-pane id="cases" label="Cases"><div>{}</div></lf-pane>',
      "<style>main.layout-workspace { inline-size: 32rem; }</style>",
    ],
  };

const BOUNDED = `<div data-bound="start" style="--lf-bound: 11rem">{}${FILLER}</div>`;
export interface Holder {
  readonly title: string;
  readonly markup: string;
  readonly layout: LayoutName;
}
export const HOLDERS: Readonly<Record<string, Holder>> = {
  column: { title: "the reading column", markup: "<div>{}</div>", layout: "column" },
  bounded: { title: "a bounded block", markup: BOUNDED, layout: "column" },
  short: {
    title: "a bounded block shorter than its bound",
    markup: '<div data-bound="end">{}</div>',
    layout: "column",
  },
  scroller: {
    title: "a sideways scroll box the page made",
    markup: '<div style="overflow-x: auto">{}</div>',
    layout: "column",
  },
  classed: {
    title: "a sideways scroll box with lf-scroll",
    markup: '<div class="lf-scroll" style="overflow-x: auto">{}</div>',
    layout: "column",
  },
  board: { title: "a board", markup: "{}", layout: "column" },
  workspace: { title: "a workspace's body", markup: "{}", layout: "workspace" },
  "workspace-bounded": {
    title: "a bounded block in a workspace's body",
    markup: BOUNDED,
    layout: "workspace",
  },
  pane: { title: "a pane's body", markup: "{}", layout: "pane" },
  "pane-bounded": {
    title: "a bounded block in a pane's body",
    markup: BOUNDED,
    layout: "pane",
  },
};

export interface MarkCase {
  readonly name: string;
  readonly holder: keyof typeof HOLDERS;
  readonly says: string;
  readonly markup: string;
  readonly marks: ReadonlyArray<MarkKind>;
  readonly target?: string;
}
const selectorOf = (item: MarkCase) => item.target ?? `#${item.name}`;
const mc = (
  name: string,
  holder: keyof typeof HOLDERS,
  says: string,
  markup: string,
  marks: ReadonlyArray<MarkKind> = CONTENT,
  target?: string,
): MarkCase => ({
  name,
  holder,
  says,
  markup,
  marks,
  ...(target !== undefined ? { target } : {}),
});

export const CASES: ReadonlyArray<MarkCase> = [
  mc(
    "column-paragraph",
    "column",
    "A paragraph",
    "<p{id}>A paragraph in the reading column, which nothing clips.</p>",
  ),
  mc(
    "column-item",
    "column",
    "A list item beside its marker",
    "<ul><li{id}>A list item beside its marker.</li><li>Another item.</li></ul>",
  ),
  mc(
    "column-link",
    "column",
    "A link opening a line",
    '<p><a{id} href="#column-link">A link that opens a line</a> in a paragraph.</p>',
    CONTROL,
  ),
  mc(
    "bounded-paragraph",
    "bounded",
    "A paragraph",
    "<p{id}>A paragraph in a bounded block, which fills the block's width as any paragraph does.</p>",
  ),
  mc(
    "bounded-heading",
    "bounded",
    "A heading",
    "<h3{id}>A heading in a bounded block</h3>",
  ),
  mc(
    "bounded-item",
    "bounded",
    "A list item beside its marker",
    "<ul><li{id}>A list item in a bounded block, long enough to reach the block's far side and wrap.</li><li>Another item.</li></ul>",
  ),
  mc(
    "bounded-link",
    "bounded",
    "A link opening a line",
    '<p><a{id} href="#bounded-link">A link that opens a line</a> in the block.</p>',
    CONTROL,
  ),
  mc("bounded-table", "bounded", "A table", TABLE),
  mc(
    "bounded-code",
    "bounded",
    "A code block",
    "<pre{id}><code>uv run leaf-dev placement marks --base</code></pre>",
  ),
  mc(
    "bounded-button",
    "bounded",
    "A button opening a line",
    '<p><button{id} type="button">A button</button> beside its words.</p>',
    CONTROL,
  ),
  mc(
    "bounded-option",
    "bounded",
    "An option row",
    '<lf-group id="bounded-option-group" label="Which map?"><lf-options id="bounded-option-choice"><lf-option{id}>Street map</lf-option><lf-option id="bounded-option-b">Trail map</lf-option></lf-options></lf-group>',
    CONTROL,
  ),
  mc(
    "bounded-filter",
    "bounded",
    "A diff's file filter, a search field",
    `<lf-diff{id}>${PATCH}</lf-diff>`,
    ["tab"],
    "#bounded-filter .lf-search-field",
  ),
  mc(
    "short-last",
    "short",
    "Its last line",
    "<p>The first line of a short log.</p><p{id}>Its last line.</p>",
  ),
  mc("scroller-table", "scroller", "A table filling the box", TABLE),
  mc(
    "scroller-wide",
    "scroller",
    "A table wider than the box",
    TABLE.replace("<table{id}>", '<table{id} style="inline-size: 1400px">'),
  ),
  mc(
    "scroller-paragraph",
    "scroller",
    "A paragraph",
    "<p{id}>A paragraph in a box that scrolls across.</p>",
  ),
  mc("classed-table", "classed", "A table filling the box", TABLE),
  mc(
    "board-column",
    "board",
    "The first column",
    '<lf-board id="board-column-board"><lf-column{id} label="Ready"><lf-card id="board-column-card" label="A card"><strong>A card</strong></lf-card></lf-column><lf-column id="board-column-later" label="Later"></lf-column></lf-board>',
  ),
  mc(
    "board-card",
    "board",
    "A card in the first column",
    '<lf-board id="board-card-board"><lf-column id="board-card-ready" label="Ready"><lf-card{id} label="A card"><strong>A card</strong> standing first in its column.</lf-card></lf-column><lf-column id="board-card-later" label="Later"></lf-column></lf-board>',
  ),
  mc(
    "workspace-paragraph",
    "workspace",
    "A paragraph",
    "<p{id}>A paragraph in a workspace's body, which scrolls on its own.</p>",
  ),
  mc(
    "workspace-bounded-paragraph",
    "workspace-bounded",
    "A paragraph",
    "<p{id}>A paragraph opening a bounded block in a workspace's body.</p>",
  ),
  mc(
    "pane-paragraph",
    "pane",
    "A paragraph",
    "<p{id}>A paragraph in a pane's body, which scrolls on its own.</p>",
  ),
  mc(
    "pane-bounded-paragraph",
    "pane-bounded",
    "A paragraph",
    "<p{id}>A paragraph opening a bounded block in a pane's body.</p>",
  ),
];

export const markFixture = (
  cases: ReadonlyArray<MarkCase>,
  layout: LayoutName,
): string => {
  const [classes, around, style] = LAYOUTS[layout];
  const joined = cases
    .map(
      (c) =>
        `<section id="case-${c.name}" tabindex="-1"><h2 style="margin-block-end: 32px">${escapeHtml(c.name)}</h2>\n` +
        `${HOLDERS[c.holder]!.markup.replace("{}", c.markup.replaceAll("{id}", ` id="${c.name}"`))}\n</section>`,
    )
    .join("\n");
  return galleryPage(
    "Mark cases",
    "Boxes in the holders pages put them in, for leaf-dev placement marks.",
    around.replace(
      "{}",
      layout === "column" ? `<h1>Mark cases</h1>\n${joined}` : joined,
    ),
    { head: style, layout: classes },
  );
};

interface MarkSides {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}
interface MarkReading {
  readonly box: Box;
  readonly focused: string | null;
  readonly flush: boolean;
  readonly carrier: string | null;
  readonly offset?: string | null;
  readonly mark?: Box;
  readonly clip?: string | null;
  readonly cut?: MarkSides;
  readonly over?: MarkSides;
}
export interface MarkRecord {
  readonly case: string;
  readonly mark: MarkKind;
  readonly arm: "base" | "head";
  readonly reading?: MarkReading;
  readonly spill?: number;
  readonly holder?: Box;
  readonly shot?: string;
  readonly failed?: string;
  readonly traceback?: string;
}

const readMarkFn = (target: DomEl, kind: MarkKind): MarkReading => {
  const g = globalThis as unknown as BrowserDom;
  const up = (el: DomEl): DomEl | null =>
    el.assignedSlot ??
    el.parentElement ??
    (el.getRootNode() instanceof g.ShadowRoot ? (el.getRootNode().host ?? null) : null);
  let start: DomEl | null = target;
  if (kind === "tab") {
    start = g.document.activeElement;
    while (start?.shadowRoot?.activeElement) start = start.shadowRoot.activeElement;
  }
  const px = (v: string) => Number.parseFloat(v) || 0;
  const sides = (v: string): readonly [number, number, number, number] => {
    const a = v.split(" ").map(px);
    return [a[0]!, a[1] ?? a[0]!, a[2] ?? a[0]!, a[3] ?? a[1] ?? a[0]!];
  };
  let carrier: DomEl | null = null;
  let style: ReturnType<BrowserDom["getComputedStyle"]> | null = null;
  for (let at = start; at; at = up(at)) {
    const s = g.getComputedStyle(at);
    if (
      (s.outlineStyle !== "none" && px(s.outlineWidth) > 0) ||
      s.borderImageSource !== "none"
    ) {
      carrier = at;
      style = s;
      break;
    }
    if (kind !== "tab") break;
  }
  const name = (el: DomEl) =>
    el.localName +
    (el.id ? `#${el.id}` : "") +
    (el.getAttribute("part") ? `::part(${el.getAttribute("part")})` : "");
  const r = (carrier ?? target).getBoundingClientRect();
  const box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  const base = {
    box,
    focused: start && start !== target ? name(start) : null,
    flush: target.hasAttribute("data-lf-flush"),
  };
  if (!carrier || !style) return { ...base, carrier: null };
  const byBorder = style.borderImageSource !== "none";
  const [t, ri, b, l] = byBorder
    ? sides(style.borderImageOutset)
    : Array<number>(4).fill(px(style.outlineOffset) + px(style.outlineWidth));
  const outer = {
    left: box.left - l!,
    top: box.top - t!,
    right: box.right + ri!,
    bottom: box.bottom + b!,
  };
  const band = byBorder ? sides(style.borderImageWidth)[0] : px(style.outlineWidth);
  const inner = {
    left: outer.left + band,
    top: outer.top + band,
    right: outer.right - band,
    bottom: outer.bottom - band,
  };
  let clip: DomEl | null = null;
  const cut = { left: 0, top: 0, right: 0, bottom: 0 };
  for (
    let at = up(carrier);
    at && at !== g.document.documentElement && at !== g.document.body;
    at = up(at)
  ) {
    const s = g.getComputedStyle(at);
    if (s.overflowX === "visible" && s.overflowY === "visible") continue;
    const ar = at.getBoundingClientRect();
    const ax = s.overflowX === "auto" || s.overflowX === "scroll",
      ay = s.overflowY === "auto" || s.overflowY === "scroll";
    const left = ar.left + at.clientLeft - (ax ? at.scrollLeft : 0),
      top = ar.top + at.clientTop - (ay ? at.scrollTop : 0);
    const right = left + (ax ? at.scrollWidth : at.clientWidth),
      bottom = top + (ay ? at.scrollHeight : at.clientHeight);
    const here = {
      left: s.overflowX !== "visible" ? Math.max(0, left - outer.left) : 0,
      right: s.overflowX !== "visible" ? Math.max(0, outer.right - right) : 0,
      top: s.overflowY !== "visible" ? Math.max(0, top - outer.top) : 0,
      bottom: s.overflowY !== "visible" ? Math.max(0, outer.bottom - bottom) : 0,
    };
    if (
      !clip ||
      (Object.values(here).some((a) => a >= 0.5) &&
        !Object.values(cut).some((a) => a >= 0.5))
    )
      clip = at;
    for (const side of ["left", "top", "right", "bottom"] as const)
      cut[side] = Math.max(cut[side], here[side]);
  }
  const words = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  const walker = g.document.createTreeWalker(carrier, g.NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (!text.data.trim()) continue;
    const range = g.document.createRange();
    range.selectNodeContents(text);
    for (const wr of range.getClientRects()) {
      if (!wr.width || !wr.height) continue;
      words.left = Math.min(words.left, wr.left);
      words.top = Math.min(words.top, wr.top);
      words.right = Math.max(words.right, wr.right);
      words.bottom = Math.max(words.bottom, wr.bottom);
    }
  }
  const over =
    words.left < Infinity
      ? {
          left: Math.max(0, inner.left - words.left),
          right: Math.max(0, words.right - inner.right),
          top: Math.max(0, inner.top - words.top),
          bottom: Math.max(0, words.bottom - inner.bottom),
        }
      : { left: 0, top: 0, right: 0, bottom: 0 };
  return {
    ...base,
    carrier: name(carrier),
    offset: byBorder ? null : style.outlineOffset,
    mark: outer,
    clip: clip ? name(clip) : null,
    cut,
    over,
  };
};

const waitAttrFn = (
  el: DomEl,
  { attr, present }: { readonly attr: string; readonly present: boolean },
) =>
  new Promise<void>((done, failed) => {
    const g = globalThis as unknown as BrowserDom;
    const started = g.performance.now();
    const check = () => {
      if (el.hasAttribute(attr) === present) return done();
      if (g.performance.now() - started > 5000)
        return failed(new Error(`${attr} never ${present ? "came" : "went"}`));
      g.requestAnimationFrame(check);
    };
    check();
  });

const twoFrames = (page: Playwright.Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        const g = globalThis as unknown as BrowserDom;
        g.requestAnimationFrame(() => g.requestAnimationFrame(() => done()));
      }),
  );

const waitOn = (
  page: Playwright.Page,
  selector: string,
  attr: string,
  present = true,
) => page.locator(selector).evaluate(waitAttrFn as never, { attr, present });

const aimAt = async (page: Playwright.Page, sel: string) => {
  const where = await page.locator(sel).boundingBox();
  if (!where) throw new Error(`no bounding box for ${sel}`);
  await page.mouse.move(where.x + 14, where.y + 9);
  await page.keyboard.down("Alt");
  await page.mouse.move(where.x + 16, where.y + 10);
  await waitOn(page, sel, "data-lf-aimed");
};

const visitMarks = Effect.fn(function* (
  page: Playwright.Page,
  cases: ReadonlyArray<MarkCase>,
  outDir: string,
  arm: "base" | "head",
) {
  const seen: Array<MarkRecord> = [];
  for (const item of cases) {
    const section = page.locator(`#case-${item.name}`),
      holder = section.locator(":scope > :last-child");
    yield* tryPlaywright(async () => {
      await holder.evaluate(((el: DomEl) =>
        el.scrollIntoView({ block: "center", behavior: "instant" })) as never);
      await twoFrames(page);
    });
    for (const mark of item.marks) {
      const outcome = yield* Effect.gen(function* () {
        const sel = selectorOf(item),
          rootSel = sel.split(" ")[0]!;
        const { reading, spill, holderBox } = yield* tryPlaywright(async () => {
          if (mark === "aim") await aimAt(page, sel);
          else if (mark === "comment") {
            await aimAt(page, sel);
            await page.mouse.down();
            await page.mouse.up();
            await page.keyboard.up("Alt");
            await waitOn(page, sel, "data-lf-mark");
          } else if (mark === "focus") {
            await page.keyboard.press("Escape");
            await page.waitForFunction(
              (s: string) =>
                (globalThis as unknown as BrowserDom).document
                  .querySelector(s)
                  ?.getAttribute("data-lf-mark") === "focus",
              rootSel,
            );
          } else {
            await section.focus();
            const target = page.locator(sel);
            let reached = false;
            for (let i = 0; i < 12 && !reached; i++) {
              await page.keyboard.press("Tab");
              reached = await target.evaluate(((t: DomEl) => {
                let at = (globalThis as unknown as BrowserDom).document.activeElement;
                while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
                for (
                  ;
                  at;
                  at =
                    at.assignedSlot ?? at.parentElement ?? at.getRootNode().host ?? null
                )
                  if (at === t) return true;
                return false;
              }) as never);
            }
            if (!reached) throw new Error(`Tab never reached ${sel}`);
          }
          await twoFrames(page);
          const reading = (await page
            .locator(sel)
            .evaluate(readMarkFn as never, mark)) as MarkReading;
          const spill = (await section.evaluate(((el: DomEl) => {
            const g = globalThis as unknown as BrowserDom;
            for (
              let at = el.parentElement;
              at && at !== g.document.body;
              at = at.parentElement
            ) {
              const o = g.getComputedStyle(at).overflowX;
              if (o === "auto" || o === "scroll")
                return at.scrollWidth - at.clientWidth;
            }
            return 0;
          }) as never)) as number;
          const holderBox = (await holder.evaluate(((el: DomEl) => {
            const r = el.getBoundingClientRect();
            return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
          }) as never)) as Box;
          return { reading, spill, holderBox };
        });
        const shotPath = path.join(outDir, `${item.name}-${mark}-${arm}.png`);
        fs.writeFileSync(shotPath, yield* takeScreenshot(page));
        if (mark !== "comment") {
          yield* tryPlaywright(async () => {
            if (mark === "aim") await page.keyboard.up("Alt");
            await page.mouse.move(0, 0);
            await page.evaluate(() => {
              let at = (globalThis as unknown as BrowserDom).document.activeElement;
              while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
              at?.blur();
            });
            await waitOn(page, rootSel, "data-lf-aimed", false);
            await twoFrames(page);
          });
        }
        return {
          case: item.name,
          mark,
          arm,
          reading,
          spill,
          holder: holderBox,
          shot: shotPath,
        } satisfies MarkRecord;
      }).pipe(Effect.result);
      if (outcome._tag === "Success") seen.push(outcome.success);
      else {
        yield* Effect.ignore(
          tryPlaywright(async () => {
            await page.keyboard.up("Alt");
            await page.keyboard.press("Escape");
            await page.keyboard.press("Escape");
            await page.mouse.move(0, 0);
          }),
        );
        seen.push({
          case: item.name,
          mark,
          arm,
          failed: said(outcome.failure),
          traceback: formatErrorTrace(outcome.failure),
        });
      }
    }
  }
  return seen;
});

export const cropBox = (records: ReadonlyArray<MarkRecord>): Rect => {
  const ok = records.filter(
    (r): r is MarkRecord & { readonly reading: MarkReading; readonly holder: Box } =>
      r.reading !== undefined && r.holder !== undefined,
  );
  let [left, top, right, bottom] = frame(
    ok.map((r) => r.holder),
    16,
    WINDOW.size[0],
    WINDOW.size[1],
  );
  if (bottom - top > 260) {
    top = Math.max(top, Math.min(...ok.map((r) => r.reading.box.top)) - 36);
    bottom = Math.min(
      bottom,
      Math.max(Math.max(...ok.map((r) => r.reading.box.bottom)) + 36, top + 120),
    );
  }
  return [Math.trunc(left), Math.trunc(top), Math.trunc(right), Math.trunc(bottom)];
};

const formatSides = (amounts?: MarkSides) =>
  amounts
    ? (["left", "right", "top", "bottom"] as const)
        .filter((s) => amounts[s] >= 0.5)
        .map((s) => `${amounts[s].toFixed(0)}px at ${s}`)
        .join(", ")
    : "";

export const markSentence = (record: MarkRecord): string => {
  if (record.failed !== undefined) return `failed: ${record.failed}`;
  if (!record.reading?.carrier) return "no mark drawn";
  const cut = formatSides(record.reading.cut),
    over = formatSides(record.reading.over);
  const out = [
    [...(cut ? [`cut ${cut}`] : []), ...(over ? [`over its words ${over}`] : [])].join(
      "; ",
    ) || "whole, clear of its words",
  ];
  if ((record.spill ?? 0) >= 1)
    out.push(`the box round it scrolls ${(record.spill ?? 0).toFixed(0)}px across`);
  return out.join("; ");
};

const STYLE = `<style>\n  .marks { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr)); gap: var(--lf-sp-4); }\n  .marks > * { margin: 0; }\n  .marks.pairs { grid-template-columns: repeat(auto-fill, minmax(min(100%, 40rem), 1fr)); }\n</style>`;

export const writeMarksReport = Effect.fn(function* (
  cases: ReadonlyArray<MarkCase>,
  records: ReadonlyArray<MarkRecord>,
  arms: Arms,
  engine: Engine,
  outDir: string,
  editPng: PngEditor,
  reportDir: string = REPORT,
) {
  const mediaDir = path.join(reportDir, "media");
  fs.rmSync(mediaDir, { recursive: true, force: true });
  fs.mkdirSync(mediaDir, { recursive: true });
  const armList = armEntries(arms);
  const byKey = new Map(
    records.map((r) => [`${r.case}\0${r.mark}\0${r.arm}`, r] as const),
  );
  const crops = new Map<string, Rect>();
  for (const item of cases) {
    const ran = records.filter((r) => r.case === item.name);
    if (ran.some((r) => r.reading && r.holder)) crops.set(item.name, cropBox(ran));
  }
  const sections: Array<string> = [];
  for (const [mark, title] of Object.entries(MARKS) as ReadonlyArray<
    readonly [MarkKind, string]
  >) {
    const tiles: Array<string> = [];
    for (const item of cases.filter((c) => c.marks.includes(mark))) {
      const images: Partial<Record<"base" | "head", string>> = {};
      for (const [armName] of armList) {
        const rec = byKey.get(`${item.name}\0${mark}\0${armName}`),
          rect = crops.get(item.name);
        if (rec?.shot && rect) {
          const cropped = yield* editPng(fs.readFileSync(rec.shot), {
            crop: rect,
            scale: SCALE,
          });
          fs.writeFileSync(
            path.join(outDir, `${item.name}-${mark}-${armName}.crop.png`),
            cropped,
          );
          images[armName] = media(mediaDir, cropped);
        }
      }
      const headRec = byKey.get(`${item.name}\0${mark}\0head`);
      const where = `${item.says} in ${HOLDERS[item.holder]!.title}`;
      const picture = images.head
        ? shot(
            `${item.name}-${mark}-shot`,
            `${where}, ${title.toLowerCase()}${headRec ? `: ${markSentence(headRec)}` : ""}`,
            images.base ?? null,
            images.head,
          )
        : "";
      const lines = armList
        .map(([armName]) => {
          const rec = byKey.get(`${item.name}\0${mark}\0${armName}`);
          return `${armList.length > 1 ? `${capitalize(armName)}: ` : ""}${rec ? escapeHtml(markSentence(rec)) : "not run"}`;
        })
        .join("<br>");
      tiles.push(
        `<figure id="${item.name}-${mark}">${picture}<figcaption><strong>${escapeHtml(where)}</strong><br>${lines}</figcaption></figure>`,
      );
    }
    if (tiles.length > 0) {
      sections.push(
        `<section id="${mark}">\n<h2>${title}</h2>\n<div class="marks${arms.base ? " pairs" : ""}" data-width="available">\n${tiles.join("\n")}\n</div>\n</section>`,
      );
    }
  }
  const commits = armList.map(([n, a]) => `${n} at ${a.commit.slice(0, 9)}`).join(", ");
  const pairs = arms.base
    ? " Each capture is a pair, the base's before this tree's; Pixels shows red where the base drew and blue where this tree draws."
    : "";
  const pagePath = path.join(reportDir, "marks.html");
  fs.writeFileSync(
    pagePath,
    galleryPage(
      "Mark placements",
      "Where Leaf stands each of its marks on a catalogue of boxes, in the holders pages put them in.",
      `<h1 id="title">Mark placements</h1>\n<p id="lede">Each capture is one of Leaf's marks on a box as ${capitalize(engine)} draws it (${commits}), with how far a clip cuts the mark and how far it runs over the box's words.${pairs} Regenerate with <code>dev/leaf-dev placement marks</code>; add a case to <code>CASES</code> in <code>dev/ts/commands/_placement/marks.ts</code>.</p>\n${sections.join("\n")}`,
      { head: STYLE },
    ),
    "utf8",
  );
  return pagePath;
});

const CASE_NAMES = CASES.map((c) => c.name) as [string, ...Array<string>];

export const marksCommand = Command.make(
  "marks",
  {
    names: Flag.Literals("case", CASE_NAMES).pipe(
      Flag.atLeast(0),
      Flag.withDescription("Run only this case; repeat for more."),
    ),
    engine: browserFlag,
    base: baseFlag,
  },
  Effect.fn(function* ({ base, engine, names }) {
    const selected =
      names.length === 0 ? CASES : CASES.filter((c) => names.includes(c.name));
    const { outDir, scratch } = yield* allocateRunDir(OUT);
    const arms = yield* chooseArms(base, scratch);
    const browser = yield* launchEngine(engine);
    const editPng = yield* openPngEditor(browser);
    const records: Array<MarkRecord> = [];
    for (const layout of Object.keys(LAYOUTS) as ReadonlyArray<LayoutName>) {
      const onLayout = selected.filter((c) => HOLDERS[c.holder]!.layout === layout);
      if (onLayout.length === 0) continue;
      const htmlSource = markFixture(onLayout, layout);
      fs.writeFileSync(path.join(outDir, `cases-${layout}.html`), htmlSource, "utf8");
      for (const [armName, arm] of armEntries(arms)) {
        const armRecords = yield* Effect.scoped(
          Effect.gen(function* () {
            const served = yield* serveArmPage(
              arm,
              htmlSource,
              path.join(scratch, `${layout}-${armName}`),
            );
            const page = yield* openTab(browser, WINDOW, {
              scheme: "light",
              scale: SCALE,
            });
            yield* loadPage(page, served.url);
            return yield* visitMarks(page, onLayout, outDir, armName);
          }),
        ).pipe(
          Effect.mapError((e) =>
            e._tag === "UserError"
              ? e
              : userError(`${armName}: ${layout}: ${said(e)}`, e),
          ),
        );
        records.push(...armRecords);
      }
    }
    fs.writeFileSync(
      path.join(outDir, "readings.jsonl"),
      records.map((r) => JSON.stringify(r)).join("\n") + (records.length ? "\n" : ""),
    );
    for (const r of records)
      yield* Console.log(`${r.case} ${r.mark} ${r.arm}: ${markSentence(r)}`);
    const pagePath = yield* writeMarksReport(
      selected,
      records,
      arms,
      engine,
      outDir,
      editPng,
    );
    yield* Console.log(pagePath);
    yield* Console.log(
      `uv run leaf-dev preview --source ${pagePath} --slot marks --user`,
    );
    if (records.some((r) => r.failed !== undefined))
      return yield* userError("a mark failed; see its line in readings.jsonl");
  }, Effect.scoped),
).pipe(
  Command.withShortDescription(
    "Put each mark on each case of CASES and write a gallery of where it stands.",
  ),
  Command.withDescription(
    "Put Leaf's aim, comment, focus, and keyboard-focus marks on a catalogue of boxes and write a gallery to .tmp/marks/report/marks.html.",
  ),
);
