/**
 * Put each of Leaf's marks on a catalog of boxes in the holders pages put them in,
 * and write a gallery of where each mark stands.
 *
 *   dev/leaf-dev placement marks [--case NAME]... [--browser ENGINE] [--base[=REF]]
 */
import fs from "node:fs";
import path from "node:path";
import { Console, Effect, Option } from "effect";
import { Command, Flag } from "effect/cli";
import type * as Playwright from "playwright-core";
import { firstLine } from "../../../../server/render/probes.ts";
import { escapeHtml } from "../../../../server/source/html.ts";
import {
  armEntries,
  type Arms,
  chooseArms,
  optionalBaseFlag as baseFlag,
} from "../../lib/arms.ts";
import {
  browserProbes,
  type Engine,
  inPage,
  launchEngine,
  loadPage,
  openTab,
  takeScreenshot,
  WINDOWS,
} from "../../lib/browser.ts";
import { runDirectory, tryAsync, userError } from "../../lib/cli.ts";
import type * as MarkReadingMod from "../../../in_page/mark_reading.ts";
import { galleryPage, media, shot } from "../../lib/gallery.ts";
import {
  type CanvasRect,
  type ImageEditor,
  openImageEditor,
} from "../../lib/images.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { serveArmSource } from "../../lib/visits.ts";
import { browserFlag, capitalize, captureOutcome, frame } from "./harness.ts";
import type { Box } from "./pin-cases.ts";

const REPORT = path.join(REPO_ROOT, ".tmp", "marks", "report");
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
const ruledRow = (id: string, padding: string, words: string) =>
  `<li${id} style="margin: 0; border-bottom: 1px solid var(--lf-rule); padding: ${padding}">${words}</li>`;
const PATCH = `<pre>\ndiff --git a/one.py b/one.py\n--- a/one.py\n+++ b/one.py\n@@ -1,1 +1,1 @@\n-old\n+new\ndiff --git a/two.py b/two.py\n--- a/two.py\n+++ b/two.py\n@@ -1,1 +1,1 @@\n-old\n+new\n</pre>`;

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

const BOUNDED = `<div data-scrollable="start" style="--lf-scroll-height: 11rem">{}${FILLER}</div>`;
export interface Holder {
  readonly title: string;
  readonly markup: string;
  readonly layout: LayoutName;
}
export const HOLDERS: Readonly<Record<string, Holder>> = {
  column: { title: "the reading column", markup: "<div>{}</div>", layout: "column" },
  bounded: { title: "a scrollable block", markup: BOUNDED, layout: "column" },
  short: {
    title: "a scrollable block shorter than its bound",
    markup: '<div data-scrollable="end">{}</div>',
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
    title: "a scrollable block in a workspace's body",
    markup: BOUNDED,
    layout: "workspace",
  },
  pane: { title: "a pane's body", markup: "{}", layout: "pane" },
  "pane-bounded": {
    title: "a scrollable block in a pane's body",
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
    "column-row",
    "column",
    "A row of a ruled list",
    `<ul style="list-style: none; padding: 0">${ruledRow("", "10px", "The row above.")}${ruledRow("{id}", "10px", "A row whose words stand in from its edge.")}${ruledRow("", "10px", "The row below.")}</ul>`,
  ),
  mc(
    "column-flat-row",
    "column",
    "A row of a ruled list whose words start at its edge",
    `<ul style="list-style: none; padding: 0">${ruledRow("", "10px 0", "The row above.")}${ruledRow("{id}", "10px 0", "A row whose words start at its edge.")}${ruledRow("", "10px 0", "The row below.")}</ul>`,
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
    "<p{id}>A paragraph in a scrollable block, which fills the block's width as any paragraph does.</p>",
  ),
  mc(
    "bounded-heading",
    "bounded",
    "A heading",
    "<h3{id}>A heading in a scrollable block</h3>",
  ),
  mc(
    "bounded-item",
    "bounded",
    "A list item beside its marker",
    "<ul><li{id}>A list item in a scrollable block, long enough to reach the block's far side and wrap.</li><li>Another item.</li></ul>",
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
    "<pre{id}><code>dev/leaf-dev placement marks --base</code></pre>",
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
    "<p{id}>A paragraph opening a scrollable block in a workspace's body.</p>",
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
    "<p{id}>A paragraph opening a scrollable block in a pane's body.</p>",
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

const waitOn = (
  page: Playwright.Page,
  selector: string,
  attr: string,
  present = true,
) =>
  page
    .locator(`${selector}[${attr}]`)
    .waitFor({ state: present ? "attached" : "detached" });

const aimAt = async (page: Playwright.Page, sel: string) => {
  const where = await page.locator(sel).boundingBox();
  if (!where) throw new Error(`no bounding box for ${sel}`);
  await page.mouse.move(where.x + 14, where.y + 9);
  await page.keyboard.down("Alt");
  await page.mouse.move(where.x + 16, where.y + 10);
  await waitOn(page, sel, "data-lf-aimed");
};

const markReading = inPage<typeof MarkReadingMod>("dev/in_page/mark_reading.js");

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
    yield* tryAsync(async () => {
      await markReading.call("scrollCenterInstant", holder);
      await browserProbes.call("twoFrames", page);
    });
    for (const mark of item.marks) {
      const outcome = yield* captureOutcome(
        tryAsync(async () => {
          const sel = selectorOf(item),
            rootSel = sel.split(" ")[0]!;
          if (mark === "aim") {
            await aimAt(page, sel);
          } else if (mark === "comment") {
            await aimAt(page, sel);
            await page.mouse.down();
            await page.mouse.up();
            await page.keyboard.up("Alt");
            await waitOn(page, sel, "data-lf-mark");
          } else if (mark === "focus") {
            await page.keyboard.press("Escape");
            await page
              .locator(`${rootSel}[data-lf-mark="focus"]`)
              .waitFor({ state: "attached" });
          } else {
            await section.focus();
            const target = page.locator(sel);
            let reached = false;
            for (let i = 0; i < 12 && !reached; i++) {
              await page.keyboard.press("Tab");
              reached = await markReading.call("isFocusWithin", target);
            }
            if (!reached) throw new Error(`Tab never reached ${sel}`);
          }
          await browserProbes.call("twoFrames", page);
          const reading: MarkReading = await markReading.call(
            "readMark",
            page.locator(sel),
            mark,
          );
          const spill = await markReading.call("scrollSpill", section);
          const holderBox: Box = await markReading.call("elementBox", holder);
          const shotPath = path.join(outDir, `${item.name}-${mark}-${arm}.png`);
          fs.writeFileSync(shotPath, await takeScreenshot(page));
          if (mark !== "comment") {
            if (mark === "aim") await page.keyboard.up("Alt");
            await page.mouse.move(0, 0);
            await browserProbes.call("blurActive", page);
            await waitOn(page, rootSel, "data-lf-aimed", false);
            await browserProbes.call("twoFrames", page);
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
        }),
      );
      if (outcome.ok) seen.push(outcome.value);
      else {
        yield* Effect.ignore(
          tryAsync(async () => {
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
          failed: outcome.message,
          traceback: outcome.trace,
        });
      }
    }
  }
  return seen;
});

export const cropBox = (records: ReadonlyArray<MarkRecord>): CanvasRect => {
  const ok = records.filter(
    (r): r is MarkRecord & { readonly reading: MarkReading; readonly holder: Box } =>
      r.reading !== undefined && r.holder !== undefined,
  );
  const [left, initialTop, right, initialBottom] = frame(
    ok.map((r) => r.holder),
    16,
    WINDOW.size[0],
    WINDOW.size[1],
  );
  let top = initialTop;
  let bottom = initialBottom;
  if (bottom - top > 260) {
    const oldTop = top;
    top = Math.max(top, Math.min(...ok.map((r) => r.reading.box.top)) - 36);
    bottom = Math.min(
      bottom,
      Math.max(Math.max(...ok.map((r) => r.reading.box.bottom)) + 36, oldTop + 120),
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
  editPng: ImageEditor,
  reportDir: string = REPORT,
) {
  const mediaDir = path.join(reportDir, "media");
  fs.rmSync(mediaDir, { recursive: true, force: true });
  fs.mkdirSync(mediaDir, { recursive: true });
  const armList = armEntries(arms);
  const byKey = new Map(
    records.map((r) => [`${r.case}\0${r.mark}\0${r.arm}`, r] as const),
  );
  const crops = new Map<string, CanvasRect>();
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
      "Where Leaf stands each of its marks on a catalog of boxes, in the holders pages put them in.",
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
    const { outDir, scratch } = yield* runDirectory(REPO_ROOT, "marks");
    const arms = yield* chooseArms(Option.getOrUndefined(base), scratch);
    const browser = yield* launchEngine(engine);
    const { edit: editPng } = yield* openImageEditor(browser);
    const records: Array<MarkRecord> = [];
    for (const layout of Object.keys(LAYOUTS) as ReadonlyArray<LayoutName>) {
      const onLayout = selected.filter((c) => HOLDERS[c.holder]!.layout === layout);
      if (onLayout.length === 0) continue;
      const htmlSource = markFixture(onLayout, layout);
      const fixturePath = path.join(outDir, `cases-${layout}.html`);
      fs.writeFileSync(fixturePath, htmlSource, "utf8");
      for (const [armName, arm] of armEntries(arms)) {
        const armRecords = yield* Effect.scoped(
          Effect.gen(function* () {
            const served = yield* serveArmSource(
              arm.directory,
              fixturePath,
              path.join(scratch, `${layout}-${armName}`),
            );
            const page = yield* openTab(browser, WINDOW, {
              scale: SCALE,
            });
            yield* tryAsync(() => loadPage(page, served.address));
            return yield* visitMarks(page, onLayout, outDir, armName);
          }),
        ).pipe(
          Effect.mapError((e) =>
            e._tag === "UserError"
              ? e
              : userError(`${armName}: ${layout}: ${firstLine(e)}`, e),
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
    yield* Console.log(`dev/leaf-dev preview --source ${pagePath} --slot marks --user`);
    if (records.some((r) => r.failed !== undefined))
      return yield* userError("a mark failed; see its line in readings.jsonl");
  }, Effect.scoped),
).pipe(
  Command.withShortDescription(
    "Put each mark on each case of CASES and write a gallery of where it stands.",
  ),
  Command.withDescription(
    "Put Leaf's aim, comment, focus, and keyboard-focus marks on a catalog of boxes and write a gallery to .tmp/marks/report/marks.html.",
  ),
);
