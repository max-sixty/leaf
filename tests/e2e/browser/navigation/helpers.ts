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
import { PROBE_POLL_MS, REPO_ROOT } from "../../harness/session.ts";
import { evaluateProbe, rendered, scrollSettled } from "../../harness/waits.ts";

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
