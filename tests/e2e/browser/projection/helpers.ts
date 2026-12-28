/** Shared helpers, page fixtures, and CLI wrappers for projection browser specs. */
import fs from "node:fs";
import path from "node:path";
import { expect, type Frame, type Locator, type Page } from "playwright/test";
import type * as Clock from "../../../../dev/leaf_dev/in_page/clock.ts";
import type * as Landing from "../../../in_page/landing.ts";
import type * as QuestionCounts from "../../../in_page/question_counts.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import { PROBE_POLL_MS, REPO_ROOT } from "../../harness/session.ts";
import {
  availableCommands,
  closePanelMenu,
  goToVersions,
  panelMenu,
  panelSettled,
  panelView,
  rendered,
} from "../../harness/waits.ts";

export { saveSource } from "../../harness/actions.ts";
export { expectPanelSays } from "../../harness/waits.ts";

const clockInPage = inPage<typeof Clock>("dev/leaf_dev/in_page/clock.js");
const landingInPage = inPage<typeof Landing>("tests/in_page/landing.js");
const questionCountsInPage = inPage<typeof QuestionCounts>(
  "tests/in_page/question_counts.js",
);

/** The compiled module of a widget in `tests/fixtures/widgets/`. */
export function widgetFixture(name: string): string {
  const file = path.join(REPO_ROOT, "tests", "fixtures", "widgets", `${name}.js`);
  return fs.readFileSync(file, "utf8");
}

/** Wait for the runtime's shared clock to tick once. */
export async function ticked(target: Page | Frame): Promise<void> {
  await clockInPage.call("awaitTick", target);
  await clockInPage.waitFor("hasTicked", target, { polling: PROBE_POLL_MS });
}

/** Open Versions through Menu -> Versions and return its settled view. */
export async function openVersionsMenu(page: Page): Promise<Locator> {
  const menu = await panelMenu(page);
  await menu.locator('.lf-fp-item[data-lf-row="versions"]').click();
  const versions = page.locator(panelView("versions"));
  await versions.waitFor();
  await panelSettled(page, true, "versions");
  return versions;
}

/** Open the latest revision from Versions by keyboard (`g V Home Enter`). */
export async function openLatestByKeys(page: Page): Promise<void> {
  await goToVersions(page);
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
}

/** Visible "Open latest" button inside the floating panel. */
export function latestPress(page: Page): Locator {
  return page
    .locator(".lf-floating-panel .lf-compose-press")
    .filter({ hasText: "Open latest", visible: true });
}

/** Locate a suggestion's margin entry control (`accept`, `reject`, `undo`). */
export function suggestionControl(
  scope: Page | Locator,
  suggestionId: string,
  key?: string,
  options?: { readonly visible?: boolean },
): Locator {
  const owner = `suggestion:${suggestionId}`;
  const keyPart = key ? `[data-lf-margin-entry-key="${key}"]` : "";
  const visPart = options?.visible === false ? "" : ":visible";
  return scope.locator(`[data-lf-margin-entry-owner="${owner}"]${keyPart}${visPart}`);
}

/** Open a suggestion's folded margin cluster if needed and return the visible button. */
export async function unfoldedButton(control: Locator): Promise<Locator> {
  if (await control.isVisible()) return control;
  const cluster = control.locator("xpath=ancestor::*[@data-lf-margin-for][1]");
  const more = cluster.locator(":scope > .lf-margin-more");
  if (await more.isVisible()) {
    await more.click();
  }
  const options = cluster.locator(":scope > .lf-margin-options");
  await expect(options).toBeVisible();
  const name = await control.getAttribute("aria-label");
  if (!name) throw new Error("control has no aria-label");
  return options.getByRole("button", { name, exact: true });
}

/** Wait until the page's widget question reading holds `answered` (`"answered/total"`). */
export async function expectQuestionsAnswered(
  page: Page,
  answered: string,
): Promise<void> {
  await questionCountsInPage.waitFor("holdsAnswered", page, [answered], {
    polling: PROBE_POLL_MS,
  });
}

/** Verify whether the Leaf menu offers an enabled row for `key`, then close the menu. */
export async function expectPanelOffers(
  page: Page,
  key: string,
  offered: boolean = true,
): Promise<void> {
  const row = (await panelMenu(page)).locator(
    `.lf-fp-item[data-lf-row="${key}"]:not(:disabled)`,
  );
  await expect(row).toHaveCount(offered ? 1 : 0);
  await closePanelMenu(page);
}

/** Digit keys bound to commands at the user's current location (e.g. `"1–3"`). */
export async function activeDigitBindings(page: Page): Promise<string> {
  const available = await availableCommands(page);
  const digits = [
    ...new Set(
      Object.values(available)
        .flat()
        .filter((key) => key.length === 1 && key >= "1" && key <= "9"),
    ),
  ].sort();
  if (
    digits.length > 1 &&
    digits.every((d, i) => Number(d) === Number(digits[0]) + i)
  ) {
    return `${digits[0]}–${digits[digits.length - 1]}`;
  }
  return digits.join(" ");
}

/** Whitespace-flattened text painted by a CSS Custom Highlight `name`. */
export async function painted(page: Page, name: string): Promise<string> {
  const raw = await page.evaluate((highlightName: string) => {
    const h = CSS.highlights.get(highlightName);
    if (!h) return "";
    return [...h]
      .map((r) => {
        if (r instanceof Range) return r.toString();
        const live = document.createRange();
        live.setStart(r.startContainer, r.startOffset);
        live.setEnd(r.endContainer, r.endOffset);
        return live.toString();
      })
      .join("");
  }, name);
  return raw.trim().split(/\s+/).filter(Boolean).join(" ");
}

/** Invoke one named export from the served `/probes/index.js` module after waiting
 *  for the driver's module load to settle. */
export async function evaluateProbe<T = unknown>(
  page: Page,
  name: string,
  ...args: unknown[]
): Promise<T> {
  await rendered(page);
  const loaded = await page.waitForFunction(
    () => globalThis.__leafRenderDriver.load("/probes/index.js"),
    undefined,
    { polling: PROBE_POLL_MS },
  );
  await loaded.dispose();
  return page.evaluate(
    (payload: { name: string; args: unknown[] }) =>
      globalThis.__leafRenderDriver.call(payload) as T,
    { name, args },
  );
}

/** Horizontal root overflow reported by the page's render probe. */
export function rootOverflow(page: Page): Promise<number> {
  return evaluateProbe<number>(page, "rootOverflow");
}

/** Arrive on `target` via real keyboard Tab so every engine paints its focus ring. */
export async function tabOnto(target: Locator): Promise<void> {
  const page = target.page();
  await target.focus();
  await landingInPage.call("landOn", target);
  let back: "Tab" | "Shift+Tab" = "Tab";
  await page.keyboard.press("Shift+Tab");
  if (await page.evaluate(() => document.activeElement === document.body)) {
    await target.focus();
    back = "Shift+Tab";
    await page.keyboard.press("Tab");
  }
  for (let step = 0; step < 4; step += 1) {
    await page.keyboard.press(back);
    const onTarget = await target.evaluate(
      (node) => (node.getRootNode() as Document | ShadowRoot).activeElement === node,
    );
    if (onTarget) break;
  }
  await rendered(page);
  await expect(target).toBeFocused();
}

/** Return the authored page carrying a unique inline module body so the live page
 *  must reload into a fresh document to install it. */
export function executableRevision(source: string, mark: string): string {
  return source.replace(
    "</head>",
    `<script type="module">window.__leafRevisionMark = "${mark}";</script></head>`,
  );
}

export const LIVE_READING =
  "The user is halfway through this account of the cutover and its evidence.";

export const LIVE_V1 = leafPage(
  "Live first",
  `
<h1 id="live-title">Live first</h1>
${Array.from(
  { length: 18 },
  (_, i) => `<p id="live-lead-${i}">Lead ${i}. ${"Context. ".repeat(18)}</p>`,
).join("\n")}
<p id="live-reading">${LIVE_READING}</p>
${Array.from(
  { length: 18 },
  (_, i) => `<p id="live-tail-${i}">Tail ${i}. ${"Context. ".repeat(18)}</p>`,
).join("\n")}
`,
  { head: '<meta name="description" content="first">' },
);

export const LIVE_V2 = LIVE_V1.replace(
  "<title>Live first</title>",
  "<title>Live second</title>",
)
  .replace('name="description" content="first"', 'name="description" content="second"')
  .replace('<html lang="en">', '<html lang="fr" data-live-root="second">')
  .replace(
    "<body>",
    '<body class="live-second" data-live-body="second" style="--live-body: 2">',
  )
  .replace(
    '<h1 id="live-title">Live first</h1>',
    '<h1 id="live-title">Live second</h1>' +
      Array.from(
        { length: 5 },
        (_, i) =>
          `<p id="live-new-${i}">New finding ${i}. ${"Fresh context. ".repeat(18)}</p>`,
      ).join("\n"),
  )
  .replace("</head>", "<style>#live-reading { --live-cut: 2; }</style>\n</head>");

export const LIVE_V3 = LIVE_V2.replace(
  "<title>Live second</title>",
  "<title>Live third</title>",
)
  .replace('name="description" content="second"', 'name="description" content="third"')
  .replace('<html lang="fr" data-live-root="second">', '<html lang="en">')
  .replace(
    '<body class="live-second" data-live-body="second" style="--live-body: 2">',
    "<body>",
  )
  .replace(
    '<h1 id="live-title">Live second</h1>',
    '<h1 id="live-title">Live third</h1>',
  )
  .replace("<style>#live-reading { --live-cut: 2; }</style>\n", "");

export const REPLY_HOST_PAGE = leafPage(
  "reply",
  `
<h1 id="h">Session store</h1>
<p id="intro">Redis, with a signed-cookie fallback for reads.</p>
`,
);

export const QUESTIONS_IN_ORDER = [
  "live-question-decision",
  "sug-refill",
  "t-baffles-decision",
  "t-bath-decision",
] as const;

const DRIFT_PAGE = leafPage(
  "a page still settling",
  `
<h1 id="drift-title">The feeders</h1>
<lf-drift id="drift-note" offset="120"><strong>Two greys at the north feeder</strong> They came over the fence at a run, took the sunflower hearts from the hanging tray, and were gone again before the camera on the shed had finished waking up.</lf-drift>
<p id="drift-four">They came back at four and stayed until dusk.</p>
<p id="drift-week">The baffles went up the following week.</p>
<p id="drift-seed">Nothing has been at the seed since.</p>
<p id="drift-count">The count runs again on Sunday.</p>
<p id="drift-sunday">Sunday is when the tally goes in.</p>
`,
  {
    head: "<style>lf-drift { display: block; margin: var(--lf-sp-3) 0; padding: var(--lf-sp-3); border: 1px solid var(--lf-rule); border-radius: var(--lf-r); background: var(--lf-card); }</style>",
  },
);

/** Serve the drifting note, staged as `stage` says. */
export function serveDrift(serve: ServeFixture, stage: "" | "deep" | "deep bare") {
  const flag = { type: "boolean" };
  return serve(DRIFT_PAGE.replace("<lf-drift id=", `<lf-drift ${stage} id=`), {
    files: {
      "page/registry.json": JSON.stringify({
        "lf-drift": {
          description: "A note its module moves.",
          attributes: {
            properties: {
              offset: { type: "string" },
              deep: flag,
              bare: flag,
              restated: flag,
            },
            required: ["id", "offset"],
          },
          content: "markup",
          ...(stage ? { shadow: true } : { verbatim: true }),
          verbs: {
            settle: { unit: "widget", record: { kind: "value", attr: "offset" } },
          },
        },
      }),
      "page/widgets/lf-drift.js": widgetFixture("drift"),
    },
  });
}
