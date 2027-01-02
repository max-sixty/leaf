/** Shared layout helpers for widget browser specs. */
import { expect, type Page } from "playwright/test";
import { leafPage } from "../../harness/serve.ts";
import { closePanelMenu, panelMenu } from "../../harness/waits.ts";

/** `widgetFixture("shadow-visual")`'s registry entry. */
export const SHADOW_VISUAL_REGISTRY = {
  "lf-test-shadow-visual": {
    description:
      "A clipped shadow-root visual used to exercise Leaf's package contract.",
    attributes: { required: ["id"] },
    content: "empty",
    shadow: true,
    visual: { prefixes: ["wid"] },
    example: '<lf-test-shadow-visual id="shadow-visual"></lf-test-shadow-visual>',
  },
};

/** Wait until the page Leaf drew is on screen, past the inert copy that shows its words
 *  while the runtime loads (`startup/first-paint.spec.ts`). */
export async function displayed(page: Page): Promise<void> {
  const handle = await page.waitForFunction(
    () =>
      document.querySelector("body > main:not([inert])") &&
      performance
        .getEntriesByType("paint")
        .some((entry) => entry.name === "first-contentful-paint"),
  );
  await handle.dispose();
}

export const rep = (n: number, fn: (i: number) => string, sep = ""): string =>
  Array.from({ length: n }, (_, i) => fn(i)).join(sep);

export function cardPlaygroundPage(
  controls: "top" | "rail" = "top",
  options?: {
    readonly layout?: "column" | "workspace" | null;
    readonly lead?: string;
    readonly before?: string;
    readonly after?: string;
  },
): string {
  return leafPage(
    "card playground",
    `${options?.lead ?? ""}<style>
  #playground-card { --lf-block-frame: 1; border: 2px solid var(--lf-playground-field-accent);
    border-radius: calc(var(--lf-playground-field-radius) * 1px); padding: 24px; }
  #playground-card::before { content: var(--lf-playground-field-title); }
  #card-playground[data-lf-playground-field-compact="true"] #playground-card { padding: 8px; }
  #card-playground[data-lf-playground-field-tone="bold"] #playground-card { font-weight: 700; }
</style><lf-group id="card-playground-ask" label="How should the card look?">
<h2 id="card-playground-ask-h">How should the card look?</h2>${options?.before ?? ""}
<lf-playground id="card-playground" controls="${controls}"><form>
  <button id="preset-dense" commandfor="card-playground" command="--set" value="radius=4&amp;compact=true&amp;tone=bold">Dense</button>
  <label id="radius">Corner radius <input type="range" name="radius" min="0" max="28" value="12"></label>
  <label id="compact"><input type="checkbox" name="compact" role="switch"> Compact spacing</label>
  <fieldset id="tone"><legend>Tone</legend>
    <label id="tone-quiet"><input type="radio" name="tone" value="quiet" checked> Quiet</label>
    <label id="tone-bold"><input type="radio" name="tone" value="bold"> Bold</label>
  </fieldset>
  <label id="accent">Accent <input type="color" name="accent" value="#4f766f"></label>
  <label id="title">Title <input name="title" value="Field note" placeholder="Card title"></label>
  <button type="reset">Reset</button><button>Use these settings</button>
  <output name="summary" id="card-instruction">Use a <output for="radius"></output>px radius,
    compact spacing set to <output for="compact"></output>, a <output for="tone"></output> tone,
    <output for="accent"></output> accents, and the title <output for="title"></output>.
  </output></form>
  <article id="playground-card"><strong>Card preview</strong><p>Open until dusk.</p></article>
</lf-playground>${options?.after ?? ""}</lf-group>`,
    options?.layout !== undefined ? { layout: options.layout } : undefined,
  );
}

/** Verify the Leaf menu's Accept all row count (0 means absent), then close the menu. */
export async function expectAcceptAll(page: Page, count: number): Promise<void> {
  const menu = await panelMenu(page);
  const row = menu.locator('.lf-fp-item[data-lf-row="accept-all"]');
  if (count > 0) {
    await expect(row).toBeEnabled();
    await expect(row).toContainText(`Accept all (${count})`);
  } else {
    await expect(row).toHaveCount(0);
  }
  await closePanelMenu(page);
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
