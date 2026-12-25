/** Shared fixtures, event builders, and probes for `tests/e2e/browser/navigation/`. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright/test";
import type * as WalkWords from "../../../in_page/walk_words.ts";
import { openPanelThread } from "../../harness/actions.ts";
import { expect } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { mediaPath, regionsSideBySide, solidSvg } from "../../harness/pages.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import { PROBE_POLL_MS, REPO_ROOT, SERVED_TIMEOUT_MS } from "../../harness/session.ts";
import {
  addressCode,
  evaluateProbe,
  panelSettled,
  panelView,
  rendered,
  scrollSettled,
} from "../../harness/waits.ts";

export const PANEL = ".lf-floating-panel";

const walkWords = inPage<typeof WalkWords>("tests/in_page/walk_words.js");

export const KEPT_IN_VIEW = `<style>
main { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2rem; align-items: start; }
main > header { grid-column: 1 / -1; }
@media screen and (width >= 50rem) {
  main { grid-template-columns: minmax(0, 1fr) 18rem; }
  main > aside { position: sticky; top: 1rem; max-block-size: calc(100dvh - 2rem); overflow: auto; }
}
</style>`;

export const WT_MERGE_HTML = fs.readFileSync(
  path.join(REPO_ROOT, "examples", "wt-merge.html"),
  "utf8",
);
export const WT_MERGE_OPTIONS = {
  packages: JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "examples", "wt-merge.layer.json"), "utf8"),
  ) as readonly string[],
  reading: false,
  pageFilesDir: path.join(REPO_ROOT, "examples", "wt-merge.page"),
} as const;

const VENDOR_BUILD_SVG = solidSvg(120, 80, "#d2dceb");
const VENDOR_BUILD_PATH = mediaPath(VENDOR_BUILD_SVG);
const SHIP_REVIEW_HTML = fs.readFileSync(
  path.join(REPO_ROOT, "examples", "ship-review.html"),
  "utf8",
);
const SHIP_REVIEW_LOG = fs
  .readFileSync(path.join(REPO_ROOT, "examples", "ship-review.jsonl"), "utf8")
  .replaceAll("/media/051bee487bfb5d13.png", VENDOR_BUILD_PATH)
  .trim()
  .split("\n")
  .map(
    (line) =>
      JSON.parse(line) as {
        kind: string;
        author: "user" | "agent" | "page";
        id?: string;
        [key: string]: unknown;
      },
  );
const SHIP_REVIEW_FILES: Readonly<Record<string, string>> = {
  [VENDOR_BUILD_PATH.slice(1)]: VENDOR_BUILD_SVG,
};

/** Serve the ship-review example with its log. */
export async function serveShipReview(serve: ServeFixture): Promise<ServedPage> {
  const served = await serve(SHIP_REVIEW_HTML, { files: SHIP_REVIEW_FILES });
  const admittedIds = new Map<string, string>();
  for (const record of SHIP_REVIEW_LOG) {
    if (record.kind === "action") {
      const { id: origId, author: _author, ts: _ts, ...payload } = record;
      const admitted = await served.postEvent(payload);
      if (origId) admittedIds.set(origId, admitted.id);
      continue;
    }
    const next: Record<string, unknown> = { ...record };
    if (record.kind === "resolve") next["attention"] = false;
    if (typeof record["responds"] === "string") {
      next["responds"] = admittedIds.get(record["responds"]) ?? record["responds"];
    }
    if (typeof record["item"] === "string") {
      next["item"] = admittedIds.get(record["item"]) ?? record["item"];
    }
    if (Array.isArray(record["events"])) {
      next["events"] = record["events"].map((id: unknown) =>
        typeof id === "string" ? (admittedIds.get(id) ?? id) : id,
      );
    }
    served.appendEvent(
      next as {
        kind: string;
        author: "user" | "agent" | "page";
        [key: string]: unknown;
      },
    );
  }
  return served;
}

export const READING_REGIONS_PAGE = leafPage(
  "reading region navigation",
  `
  <header><h1>Reading workspace</h1></header>
  <div id="reading-split">
    <lf-pane id="left-reading" label="Left reading">
      <header><button id="left-head">Left header</button></header>
      <div>
        <p id="left-start">Left start with enough words to preserve this landmark.</p>
        <div style="height: 260px"></div>
        <p id="left-landmark">The current left reading has a stable semantic landmark.</p>
        <div style="height: 800px"></div>
        <p id="left-end">Left end</p>
      </div>
      <footer><button id="left-foot">Left footer</button></footer>
    </lf-pane>
    <lf-pane id="right-reading" label="Right reading">
      <header><button id="right-head">Right header</button></header>
      <div>
        <p id="right-start">Right start with enough words to preserve this landmark.</p>
        <div style="height: 320px"></div>
        <p id="right-landmark">The current right reading has a stable semantic landmark.</p>
        <div style="height: 740px"></div>
        <p id="right-end"><button id="right-subject">Right subject</button></p>
      </div>
    </lf-pane>
  </div>
`,
  { head: regionsSideBySide("reading-split"), layout: "workspace" },
);

export const INLINE_PAGE = leafPage(
  "inline",
  `<h1 id="t">Inline</h1>
<lf-group id="opts-decision" label="How should sessions work?"><h2 id="opts-decision-h">How should sessions work?</h2>
<lf-options id="opts">
  <lf-option id="opt-a" label="Keep the store"><strong>Keep the store</strong> Sessions stay where they are,
  which costs a replica and buys revocation for free.</lf-option>
  <lf-option id="opt-b" label="Signed tokens"><strong>Signed tokens</strong> No store at all, until revocation
  quietly puts one back.</lf-option>
</lf-options></lf-group>
<p id="p">A paragraph carrying <strong>bold text</strong> and <em>emphasis</em> inside it,
so that a selection across the middle of it lands in more than one text node.</p>
<p id="p2">A neighbouring block, so a selection reaching across the boundary between
them has a break in what the user sees and none in what the document holds.</p>
<figure id="fig"><svg viewBox="0 0 120 40" width="120" height="40" role="img"
aria-label="sample"><rect x="2" y="2" width="116" height="36" fill="none"
stroke="currentColor"></rect></svg><figcaption>A sample, for element anchors.</figcaption></figure>`,
);

export function userComment(
  text: string,
  anchor?: Readonly<Record<string, unknown>>,
  extra?: Readonly<Record<string, unknown>>,
) {
  return {
    kind: "comment",
    author: "user" as const,
    revision: 1,
    text,
    ...(anchor !== undefined ? { anchor } : {}),
    ...extra,
  };
}

export function anchoredComment(element: string, quote: string, id?: string) {
  return userComment(
    "About this bit.",
    { element, quote },
    id === undefined ? undefined : { id },
  );
}

export function walkPosition(page: Page): Promise<string | null> {
  return walkWords.call("position", page);
}

export async function expectWalkPosition(
  page: Page,
  text: string | null,
): Promise<void> {
  await walkWords.waitFor("positionIs", page, [text], { polling: PROBE_POLL_MS });
}

/** Assert each badge shows its expected `data-lf-key-face` (or none when `""`). */
export async function expectKeyFaces(
  badges: Locator,
  ...keys: readonly string[]
): Promise<void> {
  await expect(badges).toHaveCount(keys.length);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    if (key) {
      await expect(badges.nth(i)).toHaveAttribute("data-lf-key-face", key);
    } else {
      await expect(badges.nth(i)).not.toHaveAttribute("data-lf-key-face", /.*/);
    }
  }
}

/** Render the known edge, finish finite motion, then render its ending. */
export async function pageAtRest(page: Page): Promise<void> {
  await rendered(page);
  await expect.poll(() => evaluateProbe<boolean>(page, "pageSettled")).toBe(true);
  await rendered(page);
}

export async function goToPassage(page: Page, threadId: string): Promise<void> {
  await openPanelThread(page, threadId);
  await page
    .locator(".lf-fp-head")
    .getByRole("button", { name: "Show on page" })
    .click();
}

/** Wheel the document until `target`'s top edge lands within 2px of `goal` and settles. */
export async function wheelTo(
  page: Page,
  target: Locator,
  goal: number,
): Promise<void> {
  await page.mouse.wheel(0, (await target.boundingBox())!.y - goal);
  const handle = await target.elementHandle();
  try {
    await page.waitForFunction(
      ([el, y]: readonly [Element, number]) =>
        Math.abs(el.getBoundingClientRect().top - y) < 2,
      [handle!, goal] as const,
    );
  } finally {
    await handle?.dispose();
  }
  await scrollSettled(page);
}

export async function commentNote(page: Page, holder: string): Promise<Locator> {
  let index = -1;
  await expect
    .poll(async () => {
      index = await page.evaluate((sel: string) => {
        const root = document.querySelector(sel);
        const els = root ? [root, ...root.querySelectorAll("*")] : [];
        const first = els
          .flatMap((el) => [...(el.ariaDetailsElements ?? [])])
          .find((n) => n.matches(".lf-mark-note"));
        return first
          ? [...document.querySelectorAll(".lf-mark-note")].indexOf(first)
          : -1;
      }, holder);
      return index;
    })
    .toBeGreaterThanOrEqual(0);
  return page.locator(".lf-mark-note").nth(index);
}

/** Generated go-to hints painted in their transient layer. */
export const CHIPS = ".lf-go-to-hints .lf-go-to-hint[data-lf-hint-code]";
export const ROUTE_CHIPS = `${CHIPS}:not([data-lf-go-to-kind="Control"]):not([data-lf-go-to-kind="Field"])`;

export const TARGETS_PAGE = leafPage(
  "targets",
  `
<h1 id="t">Targets</h1>
<p id="prose">A paragraph with enough words in it to select by dragging across, which
is what raises the button the key then presses.</p>
<figure id="fig"><svg viewBox="0 0 240 60" width="240" height="60" role="img"
aria-label="sample"><rect x="2" y="2" width="236" height="56" fill="none"
stroke="currentColor"></rect></svg><figcaption>A sample.</figcaption></figure>
`,
);

export const DISCLOSED_PAGE = leafPage(
  "disclosed",
  `
<h1 id="t">Disclosed</h1>
<p id="p1">A first passage, so the page reads as one rather than as two controls.</p>
<details id="dsc"><summary id="dsc-head">What the store costs</summary>
<p id="dsc-body">A replica in each region, and a read on every request that carries a
session.</p></details>
<section id="settled-decision"><h2>Should we keep it?</h2>
<lf-options id="settled" settled>
  <lf-option id="st-keep" label="Keep it" selected><strong>Keep it</strong> Decided last week.</lf-option>
  <lf-option id="st-drop" label="Drop it"><strong>Drop it</strong> The alternative.</lf-option>
</lf-options></section>
`,
);

export const WHERE_I_STAND_PAGE = leafPage(
  "where i stand",
  `
<h1 id="t">Current location</h1>
<p id="p1">A first passage, with a <a href="https://example.invalid/spec">link into the
spec</a> so the walk has somewhere to stand that is not a decision.</p>
<lf-group id="shape-decision" label="Which material?"><h2>Which material?</h2>
<lf-options id="shape">
  <lf-option id="sh-steel" label="Steel"><strong>Steel</strong> Galvanised, and the
  <a href="https://example.invalid/steel">spec for it</a> is short.</lf-option>
  <lf-option id="sh-cedar" label="Cedar"><strong>Cedar</strong> Cheap; needs sealing.</lf-option>
</lf-options></lf-group>
<section id="settled-decision"><h2>Should we keep it?</h2>
<lf-options id="settled" settled>
  <lf-option id="st-keep" label="Keep it" selected><strong>Keep it</strong> Decided last week, with the
  <a href="https://example.invalid/keep">note behind it</a>.</lf-option>
  <lf-option id="st-drop" label="Drop it"><strong>Drop it</strong> The alternative.</lf-option>
</lf-options></section>
<p id="p2">A passage carrying
<lf-suggestion id="sug-window">
  <lf-old>Refill every feeder each morning.</lf-old>
  <lf-new>Refill when the camera shows it half-empty.</lf-new>
</lf-suggestion></p>
`,
);

export const ADDRESSED_PAGE = leafPage(
  "addressed",
  `
<h1 id="t">Addressed</h1>
<p id="p1">The first passage under discussion, with words
enough for two separate remarks to land in it.</p>
<p id="refs">See <a id="lk1" href="#p1">the first passage, whose link text is long
enough that it runs past the end of one line and carries on onto the next</a>, and then
<a id="lk2" href="#p2">the second</a>.</p>
<details id="dsc"><summary id="dsc-head">What the store costs</summary>
<p id="dsc-body">A replica in each region, and a read on every request that carries a
session.</p></details>
<lf-group id="opts-decision" label="How should sessions work?"><h2 id="opts-decision-h">How should sessions work?</h2>
<lf-options id="opts">
  <lf-option id="opt-a" label="Keep the store"><strong>Keep the store</strong> Sessions stay where they are,
  which costs a replica and buys revocation for free.</lf-option>
  <lf-option id="opt-b" label="Signed tokens"><strong>Signed tokens</strong> No store at all, until revocation
  quietly puts one back.</lf-option>
</lf-options></lf-group>
<p id="p2">A short second passage.</p>
${Array.from({ length: 12 }, (_, i) => `<p id='t${i}'>Tail ${i}. ${"Words. ".repeat(20)}</p>`).join("\n")}
`,
);

export const BINDING_BADGE_PAGE = leafPage(
  "binding badges",
  `
<h1 id="h">Two questions, two forms</h1>
<lf-group id="cards-decision" label="How should the bath be heated?"><h2 id="cards-decision-h">How should the bath be heated?</h2>
<lf-options id="cards">
  <lf-option id="c-heater" label="Immersion heater"><strong>Immersion heater</strong> Drops into the basin.</lf-option>
  <lf-option id="c-cable" label="Heated cable"><strong>Heated cable</strong> A cord across the base.</lf-option>
  <lf-option id="c-hand" label="Break the ice"><strong>Break the ice</strong> Someone goes out each morning.</lf-option>
</lf-options></lf-group>
<p id="plan">The camera mount is the part nobody has costed.</p>
<lf-group id="rows-decision" label="When should it be costed?"><h2 id="rows-decision-h">When should it be costed?</h2>
<lf-options id="rows">
  <lf-option id="r-now" for="plan">Cost it now</lf-option>
  <lf-option id="r-later" for="plan">Leave it for the spring</lf-option>
</lf-options></lf-group>
`,
);

export const CONTROL_LABEL_PAGE = leafPage(
  "labels",
  `
<h1 id="h">Aviary projects</h1>
<p id="lede">Two views, one page.</p>
<lf-tabs id="projects">
  <lf-tab id="tab-feeders" label="Winter feeders">
    <p id="p-feeders">Two of the four feeders are mounted; the south pair waits on brackets.</p>
  </lf-tab>
  <lf-tab id="tab-bath" label="Heated bird bath">
    <p id="p-bath">The thermostat arrived cracked and a replacement is on order.</p>
  </lf-tab>
</lf-tabs>
`,
);

export const BOARD_PAGE = leafPage(
  "board",
  `
<h1 id="h">Sprint</h1>
<lf-board id="sprint">
  <lf-column id="col-todo" label="Todo">
    <lf-card id="card-heater" label="Heated perch"><strong>Heated perch</strong></lf-card>
    <lf-card id="card-baffle" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>
  </lf-column>
  <lf-column id="col-done" label="Done"></lf-column>
</lf-board>
`,
);

export const SQUEEZED_BOARD_PAGE = leafPage(
  "squeezed board",
  `<h1 id="t">Sprint</h1><lf-board id="crowd">${Array.from(
    { length: 8 },
    (_, i) =>
      `<lf-column id="sq-col-${i}" label="Lane ${i}"><lf-card id="sq-card-${i}" label="Perch ${i}">    <strong>Perch ${i}</strong> The warden has documented every reading she takes at dawn.</lf-card></lf-column>`,
  ).join("")}</lf-board>`,
);

export async function addressCodes(
  page: Page,
  chips: string = CHIPS,
): Promise<string[]> {
  await rendered(page);
  return page
    .locator(`${chips}:visible`)
    .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset["lfHintCode"]!));
}

export async function goToAddress(
  page: Page,
  kind: string,
  target: string,
  marginEntry?: string,
): Promise<string> {
  await page.keyboard.press("g");
  const code = await addressCode(page, kind, target, marginEntry);
  await page.keyboard.type(code);
  return code;
}

export function withDeckKeys(source: string): string {
  const script = `<script>
window.deckHeard = [];
document.addEventListener('keydown', (event) => {
  window.deckHeard.push(event.key);
  event.preventDefault();
});
</script>`;
  return source.replace("</head>", `${script}\n</head>`);
}

export async function markPoint(
  page: Page,
  name: string,
  index = 0,
): Promise<readonly [number, number]> {
  const box = await page.evaluate(
    ([highlightName, i]: readonly [string, number]) => {
      const range = [...(CSS.highlights.get(highlightName) ?? [])][i] as Range;
      const rect = range.getClientRects()[0]!;
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        w: innerWidth,
        h: innerHeight,
      };
    },
    [name, index] as const,
  );
  expect(box.x >= 0 && box.x < box.w && box.y >= 0 && box.y < box.h).toBe(true);
  return [box.x, box.y];
}

export async function showDone(page: Page): Promise<void> {
  const heading = page
    .locator(panelView("work-list"))
    .locator('[data-lf-walk-key^="group:done:"]');
  if ((await heading.getAttribute("aria-expanded")) !== "true") await heading.click();
  await panelSettled(page, true, "work-list");
}

export async function holdSelection(
  page: Page,
  start: readonly [number, number],
  end: readonly [number, number],
  options?: { readonly steps?: number; readonly frameThePress?: boolean },
): Promise<void> {
  await page.mouse.move(Math.floor(start[0]), Math.floor(start[1]));
  await page.mouse.down();
  if (options?.frameThePress) await rendered(page);
  await page.mouse.move(end[0], end[1], { steps: options?.steps ?? 8 });
}

export async function expectDesignMode(page: Page, on = true): Promise<void> {
  const legend = page.locator(".lf-legend-box");
  if (on) {
    await expect(legend.first()).toBeAttached();
  } else {
    await expect(legend).toHaveCount(0);
  }
}

export async function waitUntilPresented(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const entry = document.querySelector<
        HTMLScriptElement & {
          lfReadiness?: (expected: unknown, through?: string) => string | null;
        }
      >("script[data-lf-entry]");
      return (
        Boolean(entry?.lfReadiness) && entry!.lfReadiness!(null, "presented") === null
      );
    },
    undefined,
    { polling: PROBE_POLL_MS, timeout: SERVED_TIMEOUT_MS },
  );
}
