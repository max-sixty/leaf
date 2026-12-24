/** Shared fixtures, event builders, and probes for `tests/e2e/browser/navigation/`. */
import type { Locator, Page } from "playwright/test";
import type * as WalkWords from "../../../in_page/walk_words.ts";
import { expect } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { PROBE_POLL_MS } from "../../harness/session.ts";

export const PANEL = ".lf-floating-panel";

const walkWords = inPage<typeof WalkWords>("tests/in_page/walk_words.js");

export const NOTED_PAGE = leafPage(
  "noted",
  `<h1 id="t">Noted</h1>
<p id="p1">The first passage under discussion, with words
enough for two separate remarks to land in it.</p>
<p id="p2">A short second passage.</p>
<figure id="fig"><svg viewBox="0 0 120 40" width="120" height="40" role="img"
aria-label="sample"><rect x="2" y="2" width="116" height="36" fill="none"
stroke="currentColor"></rect></svg><figcaption>A figure, for element anchors.</figcaption></figure>`,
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

export function walkPosition(page: Page): Promise<string | null> {
  return walkWords.call("position", page);
}

export async function expectWalkPosition(
  page: Page,
  text: string | null,
): Promise<void> {
  await walkWords.waitFor("positionIs", page, [text], { polling: PROBE_POLL_MS });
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
