/** Shared widget-fixture and layout helpers for widget browser specs. */
import { expect, type Locator, type Page } from "playwright/test";
import { leafPage } from "../../harness/serve.ts";
import { closePanelMenu, panelMenu } from "../../harness/waits.ts";

export { widgetFixture } from "../startup/helpers.ts";

export function pageWidgets(
  registry: Readonly<Record<string, unknown>>,
  widgets: Readonly<Record<string, string>>,
): Record<string, string> {
  return {
    "page/registry.json": JSON.stringify(registry, null, 2),
    ...Object.fromEntries(
      Object.entries(widgets).map(([file, code]) => [`page/widgets/${file}`, code]),
    ),
  };
}

export async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("locator has no bounding box");
  return box;
}

/** Pause every finite document-timeline `Element.animate` motion at t=0 and record it
 *  on `window.__lfHeld` (dropping finished motions) so tests can inspect or step it. */
export const HOLD_MOTION = `(() => {
  window.__lfHeld = [];
  const inner = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    const motion = inner.apply(this, args);
    if (
      motion.timeline !== document.timeline ||
      motion.effect?.getComputedTiming().endTime === Infinity
    ) return motion;
    motion.pause();
    motion.currentTime = 0;
    window.__lfHeld.push(motion);
    motion.finished.then(() => {
      const at = window.__lfHeld.indexOf(motion);
      if (at >= 0) window.__lfHeld.splice(at, 1);
    }, () => {});
    return motion;
  };
})();`;

export async function displayed(page: Page): Promise<void> {
  const handle = await page.waitForFunction(() =>
    performance
      .getEntriesByType("paint")
      .some((entry) => entry.name === "first-contentful-paint"),
  );
  await handle.dispose();
}

export const rep = (n: number, fn: (i: number) => string, sep = ""): string =>
  Array.from({ length: n }, (_, i) => fn(i)).join(sep);

export const nextControl = (browserName: string): string =>
  browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";

/** Verify the Leaf menu's Accept all row count (0 means absent), then close the menu. */
export async function expectAcceptAll(page: Page, count: number): Promise<void> {
  const menu = await panelMenu(page);
  const row = menu.locator('.lf-fp-item[data-lf-row="blanket:accept"]');
  if (count > 0) {
    await expect(row).toBeEnabled();
    await expect(row).toContainText(`Accept all (${count})`);
  } else {
    await expect(row).toHaveCount(0);
  }
  await closePanelMenu(page);
}

/** Verify each key badge's `data-lf-key-face` matches `keys` (empty string = absent). */
export async function expectKeyFaces(
  badges: Locator,
  ...keys: readonly string[]
): Promise<void> {
  await expect(badges).toHaveCount(keys.length);
  for (const [i, key] of keys.entries()) {
    if (key) {
      await expect(badges.nth(i)).toHaveAttribute("data-lf-key-face", key);
    } else {
      await expect(badges.nth(i)).not.toHaveAttribute("data-lf-key-face", /.*/);
    }
  }
}

export const QUESTION_WITH_CONTEXT_PAGE = leafPage(
  "ask with context",
  `
<h1 id="h">A decision with context</h1>
${Array.from(
  { length: 8 },
  (_, i) => `<p id="lead-${i}">Earlier finding ${i}. ${"Background. ".repeat(18)}</p>`,
).join("")}
<lf-group id="storage-decision" label="What should a full store do?">
  <h2 id="storage-heading">What should a full store do?</h2>
  <p id="storage-context-1">The beta never reached the cap, so this is the first
  user's experience of it. The observed reopen rate favors eviction.</p>
  <p id="storage-context-2">The options are useful only after that premise is in view;
  arriving straight at them starts in the middle of the question.</p>
  <lf-options id="storage-options">
    <lf-option id="storage-evict" label="Drop the oldest documents">    <strong>Drop the oldest documents</strong> Editing continues and the server keeps the work.
    <em>My take: use this limit.</em></lf-option>
    <lf-option id="storage-stop" label="Pause offline editing">    <strong>Pause offline editing</strong> Nothing leaves, but the editor becomes read-only.</lf-option>
  </lf-options>
</lf-group>
${Array.from(
  { length: 8 },
  (_, i) => `<p id="tail-${i}">Later finding ${i}. ${"Background. ".repeat(18)}</p>`,
).join("")}
`,
);
