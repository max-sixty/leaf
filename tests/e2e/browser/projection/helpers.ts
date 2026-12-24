/** Shared helpers, page fixtures, and CLI wrappers for projection browser specs. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { expect, type Locator, type Page } from "playwright/test";
import type * as Clock from "../../../../dev/leaf_dev/in_page/clock.ts";
import type * as PanelSeat from "../../../../dev/leaf_dev/in_page/panel_seat.ts";
import type * as Keyboard from "../../../in_page/keyboard.ts";
import type * as Landing from "../../../in_page/landing.ts";
import type * as QuestionCounts from "../../../in_page/question_counts.ts";
import { postUserEvent } from "../../harness/actions.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, runLeaf, type ServeFixture } from "../../harness/serve.ts";
import { PROBE_POLL_MS, REPO_ROOT } from "../../harness/session.ts";
import {
  availableCommands,
  closePanelMenu,
  draftControl,
  panelMenu,
  panelSettled,
  panelTab,
  panelView,
  rendered,
  sending,
} from "../../harness/waits.ts";

const clockInPage = inPage<typeof Clock>("dev/leaf_dev/in_page/clock.js");
const keyboardInPage = inPage<typeof Keyboard>("tests/in_page/keyboard.js");
const landingInPage = inPage<typeof Landing>("tests/in_page/landing.js");
const panelSeatInPage = inPage<typeof PanelSeat>("dev/leaf_dev/in_page/panel_seat.js");
const questionCountsInPage = inPage<typeof QuestionCounts>(
  "tests/in_page/question_counts.js",
);

export const EXAMPLE_PACKAGES: readonly string[] = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "examples", "layer.json"), "utf8"),
) as string[];

export const DEFAULT_SERVE_PACKAGES: readonly string[] = [
  ...EXAMPLE_PACKAGES,
  "./tests/fixtures/packages/work",
];

export const WIDGET_FIXTURES = path.join(REPO_ROOT, "tests", "fixtures", "widgets");

/** Write a dictionary of relative files into a fresh directory inside `sessionDir`
 *  for `serve(..., { pageFilesDir })`. */
export function writePageFiles(
  sessionDir: string,
  files: Readonly<Record<string, string>>,
  prefix: string = "page-files",
): string {
  const dir = fs.mkdtempSync(path.join(sessionDir, `${prefix}-`));
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(dir, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, "utf8");
  }
  return dir;
}

/** Build a solid-colour RGB PNG in memory without external dependencies. */
export function solidPng(
  width: number,
  height: number,
  rgb: readonly [number, number, number],
): Buffer {
  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y += 1) {
    const offset = y * rowSize;
    raw[offset] = 0;
    for (let x = 0; x < width; x += 1) {
      const px = offset + 1 + x * 3;
      raw[px] = rgb[0];
      raw[px + 1] = rgb[1];
      raw[px + 2] = rgb[2];
    }
  }
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (const byte of buf) {
      c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (tag: string, data: Buffer): Buffer => {
    const type = Buffer.from(tag, "ascii");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([type, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Add a binary media file via `leaf page media` and return its `/media/...` path. */
export async function addMedia(
  pageDir: string,
  bytes: Buffer,
  filename: string,
  sessionDir: string,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const source = path.join(sessionDir, filename);
  fs.writeFileSync(source, bytes);
  const stdout = await runLeaf(["page", "media", pageDir, source], env);
  const parsed = JSON.parse(stdout) as { files: readonly { path: string }[] };
  const added = parsed.files[0]?.path;
  if (!added) throw new Error(`leaf page media returned no path: ${stdout}`);
  return added;
}

/** Store a JSON or raw text value for a page data source via `leaf data set` and
 *  return its revision string. */
export async function setData(
  pageDir: string,
  source: string,
  value: unknown,
  env: NodeJS.ProcessEnv,
  options?: { readonly raw?: boolean },
): Promise<string> {
  const raw = options?.raw ?? typeof value === "string";
  const text = raw ? String(value) : JSON.stringify(value);
  const args = ["data", "set", pageDir, source];
  if (raw) args.push("--raw");
  args.push("--text", text);
  const stdout = await runLeaf(args, env);
  const parsed = JSON.parse(stdout) as { revision?: string };
  if (!parsed.revision) {
    throw new Error(`leaf data set returned no revision: ${stdout}`);
  }
  return parsed.revision;
}

/** Create a custom test package under `sessionDir` and return its `REPO_ROOT`-relative
 *  path suitable for `serve(..., { packages })`. */
export async function createCustomPackage(
  sessionDir: string,
  env: NodeJS.ProcessEnv,
  setup: (pkgDir: string) => void,
  name: string = "pkg",
): Promise<string> {
  const pkgDir = fs.mkdtempSync(path.join(sessionDir, `${name}-`));
  await runLeaf(["package", "init", pkgDir], env);
  setup(pkgDir);
  return path.relative(REPO_ROOT, pkgDir);
}

/** Add a starter wrapper element declaration, CSS frame rule, and optional module
 *  to `pkgDir`. */
export function addTestWidget(
  pkgDir: string,
  tag: string,
  options?: { readonly upgrade?: boolean },
): Record<string, unknown> {
  const upgrade = options?.upgrade ?? false;
  const name = tag.replace(/^lf-/, "");
  const declaration: Record<string, unknown> = {
    description:
      `A dedicated block for ${name.replaceAll("-", " ")} content. Use ` +
      "it to keep one technical point with its supporting evidence or rationale. " +
      "Give the block a stable id.",
    attributes: {
      type: "object",
      properties: {},
      required: ["id"],
      additionalProperties: false,
    },
    ...(upgrade ? { verbatim: true } : {}),
    example: `<${tag} id="${name}"><p>The retry budget is three attempts before manual review.</p></${tag}>`,
    content: "markup",
  };
  const registryPath = path.join(pkgDir, "registry.json");
  const registry = JSON.parse(fs.readFileSync(registryPath, "utf8")) as Record<
    string,
    unknown
  >;
  registry[tag] = declaration;
  fs.writeFileSync(registryPath, JSON.stringify(registry, null, 2), "utf8");
  fs.appendFileSync(
    path.join(pkgDir, "defaults.css"),
    `\n${tag} {\n` +
      "  display: block;\n" +
      "  margin: var(--lf-sp-3) 0;\n" +
      "  padding: var(--lf-sp-3);\n" +
      "  border: 1px solid var(--lf-rule);\n" +
      "  border-radius: var(--lf-r);\n" +
      "  background: var(--lf-card);\n" +
      "  --lf-block-frame: 1;\n" +
      "}\n",
    "utf8",
  );
  if (upgrade) {
    const widgetsDir = path.join(pkgDir, "widgets");
    fs.mkdirSync(widgetsDir, { recursive: true });
    fs.copyFileSync(
      path.join(WIDGET_FIXTURES, "authored-wrapper.js"),
      path.join(widgetsDir, `${tag}.js`),
    );
  }
  return declaration;
}

/** Touch `events.jsonl` so the live page observes changed file stamps and asks for
 *  fresh state without modifying log contents. */
export function nudge(pageDir: string): void {
  const target = path.join(pageDir, "events.jsonl");
  const now = new Date();
  fs.utimesSync(target, now, now);
}

/** Replace the contents of a `leaf-text` or `<textarea>` the way user typing does. */
export async function writeText(box: Locator, text: string): Promise<void> {
  await expect(box).toBeVisible();
  await box.focus();
  await box.evaluate((el) => {
    (el as HTMLTextAreaElement & { select(): void }).select();
  });
  const isFirefox = box.page().context().browser()?.browserType().name() === "firefox";
  const hasValue = await box.evaluate((el) =>
    Boolean((el as HTMLTextAreaElement & { value: string }).value),
  );
  if ((!text || isFirefox) && hasValue) {
    await box.page().keyboard.press("Delete");
  }
  if (text) {
    await box.page().keyboard.insertText(text);
  }
}

/** Triple-click the start of the first rendered text line inside `selector`. */
export async function selectWords(page: Page, selector: string): Promise<void> {
  const locator = page.locator(selector);
  await locator.scrollIntoViewIfNeeded();
  const [x, y] = await locator.evaluate((element): [number, number] => {
    const range = element.ownerDocument.createRange();
    range.selectNodeContents(element);
    const [line] = range.getClientRects();
    const box = element.getBoundingClientRect();
    if (!line) return [box.width / 2, box.height / 2];
    return [
      line.left + Math.min(24, line.width / 2) - box.left,
      line.top + line.height / 2 - box.top,
    ];
  });
  await locator.click({ clickCount: 3, position: { x, y } });
}

/** Take back the newest undoable user gesture once ⌘Z is offered. */
export async function undo(page: Page): Promise<void> {
  await keyboardInPage.waitFor("undoOffered", page, [true], {
    polling: PROBE_POLL_MS,
  });
  await sending(page, "the withdrawal", () => page.keyboard.press("ControlOrMeta+z"));
}

/** Wait for the runtime's shared clock to tick once. */
export async function ticked(page: Page): Promise<void> {
  await clockInPage.call("awaitTick", page);
  await clockInPage.waitFor("hasTicked", page, { polling: PROBE_POLL_MS });
}

/** Focus the floating panel's page-comment box after closing any open panel view and
 *  unfolding from the Leaf icon mark. */
export async function pageComment(page: Page): Promise<Locator> {
  const host = page.locator(".lf-floating-panel");
  if ((await host.getAttribute("data-lf-open")) !== null) {
    await page.locator(".lf-fp-close").click();
    await expect(host).not.toHaveAttribute("data-lf-open", /.+/);
  }
  if ((await host.getAttribute("data-lf-rest")) === "mark") {
    await page.locator("body").press(".");
    await expect(host).toHaveAttribute("data-lf-rest", "row");
  }
  await panelSettled(page, false);
  const box = page.locator('.lf-fp-field leaf-text[name="comment"]');
  await box.click();
  await expect(box).toBeFocused();
  return box;
}

/** Open the floating panel's Threads view by pointer. */
export async function openThreads(page: Page): Promise<Locator> {
  const host = page.locator(".lf-floating-panel");
  if ((await host.getAttribute("data-lf-open")) !== "threads") {
    const back = page.getByRole("button", { name: "Back to Threads" });
    if ((await back.count()) > 0) {
      await back.click();
    } else {
      const tab = await panelTab(page, "Threads");
      if ((await host.getAttribute("data-lf-open")) !== "threads") {
        await tab.click();
      }
    }
  }
  const view = page.locator(panelView("threads"));
  await view.waitFor();
  await panelSettled(page, true, "threads");
  return view;
}

/** Open the floating panel's Questions view by pointer. */
export async function openQuestions(page: Page): Promise<Locator> {
  const host = page.locator(".lf-floating-panel");
  const tab = await panelTab(page, "Questions");
  if (
    (await host.getAttribute("data-lf-open")) !== "work-list" ||
    (await tab.getAttribute("aria-pressed")) !== "true"
  ) {
    await tab.click();
  }
  const view = page.locator(panelView("work-list"));
  await view.waitFor();
  await panelSettled(page, true, "work-list");
  return view;
}

/** Open Versions through `g V` and return its settled view. */
export async function goToVersions(page: Page): Promise<Locator> {
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+V");
  await panelSettled(page, true, "versions");
  return page.locator(panelView("versions"));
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

/** Compare against a specific version number (or the previous version if omitted). */
export async function compareWithVersion(page: Page, version?: number): Promise<void> {
  const versions = await goToVersions(page);
  const press =
    version === undefined
      ? versions.locator(".lf-fp-compare").first()
      : versions.getByRole("button", {
          name: new RegExp(`\\b(?:Compare with|Hide changes since) v${version}( |,|$)`),
        });
  await press.click();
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

/** Move pointer onto a draft toolbar control so it accepts presses, then click it. */
export async function pressDraftControl(
  page: Page,
  key: "edit" | "save" | "cancel" | "retry",
  draftId: string,
): Promise<void> {
  const control = draftControl(page, key, draftId);
  await control.scrollIntoViewIfNeeded();
  const box = await control.boundingBox();
  if (!box) throw new Error(`draft control ${key} on ${draftId} has no bounding box`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator(`lf-draft[id="${draftId}"] .lf-draft-tools`)).toHaveCSS(
    "pointer-events",
    "auto",
  );
  await control.click();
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

/** Wait until the floating panel's passing-words seat includes (or excludes) `words`. */
export async function expectPanelSays(
  page: Page,
  words: string,
  says: boolean = true,
): Promise<void> {
  await panelSeatInPage.waitFor("says", page, [words, says], {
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

/** Resolve a theme CSS custom property colour token to its computed RGB string. */
export function tokenColour(page: Page, name: string): Promise<string> {
  return page.evaluate((token: string) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${token})`;
    document.body.append(probe);
    const seen = getComputedStyle(probe).color;
    probe.remove();
    return seen;
  }, name);
}

const UNCLAIMED_SESSION_KEY = crypto
  .createHash("sha256")
  .update("")
  .digest("hex")
  .slice(0, 8);

/** Answer a user comment on an unclaimed page via `leaf thread reply` so the reply
 *  carries `responds` and clears the thread's owed answer. */
export async function answerComment(
  pageDir: string,
  commentId: string,
  text: string,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  const ref = `${commentId}:${UNCLAIMED_SESSION_KEY}:${encodeURI(pageDir)}`;
  await runLeaf(["thread", "reply", ref, "--done", "--text", text], env);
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

/** Leaf's `leaf-text` group matching accessible `name`. */
export function textField(
  scope: Page | Locator,
  name: string | RegExp,
  options?: { readonly exact?: boolean },
): Locator {
  return scope
    .getByRole("group", {
      name,
      ...(options?.exact !== undefined ? { exact: options.exact } : {}),
    })
    .and(scope.locator("leaf-text"));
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
  .replace('<h1 id="live-title">Live second</h1>', '<h1 id="live-title">Live third</h1>')
  .replace("<style>#live-reading { --live-cut: 2; }</style>\n", "");

export const REPLY_HOST_PAGE = leafPage(
  "reply",
  `
<h1 id="h">Session store</h1>
<p id="intro">Redis, with a signed-cookie fallback for reads.</p>
`,
);

export const SUGGESTION_PAGE = leafPage(
  "suggestions",
  `
<h1 id="h">Feeder notes</h1>
<p id="replace">The camera survey found two dead zones.
  <lf-suggestion id="sug-refill">
    <lf-old>Refill every feeder each morning.</lf-old>
    <lf-new>Refill a feeder when its camera shows it half-empty.</lf-new>
  </lf-suggestion></p>
<p id="insert">Seed mix stays through the migration.
  <lf-suggestion id="sug-thistle">
    <lf-new>Switch the north feeder to thistle in autumn.</lf-new>
  </lf-suggestion></p>
<lf-board id="feeders">
  <lf-column id="col-todo" label="To do">
    <lf-card id="card-heater" label="Heated perch">      <strong>Heated perch</strong> <lf-suggestion id="sug-in-card">
        <lf-old>Wire the south feeder.</lf-old>
        <lf-new>Wire the south feeder to the porch circuit.</lf-new>
      </lf-suggestion></lf-card>
  </lf-column>
  <lf-column id="col-done" label="Done"></lf-column>
</lf-board>
`,
);

export const QUESTIONS_PAGE = leafPage(
  "questions",
  `
<h1 id="h">What is still open</h1>
<lf-group id="live-question-decision" label="Where should sessions live?"><h2 id="live-question-decision-h">Where should sessions live?</h2>
<lf-options id="live-question">
  <lf-option id="lq-keep" label="Keep the store"><strong>Keep the store</strong> Sessions stay where they are.</lf-option>
  <lf-option id="lq-token" label="Signed tokens"><strong>Signed tokens</strong> No store at all.</lf-option>
</lf-options></lf-group>
<lf-suggestion id="sug-refill">
  <lf-old><p id="refill-was">Refill every feeder each morning.</p></lf-old>
  <lf-new><p id="refill-now">Refill a feeder when its camera says so.</p></lf-new>
</lf-suggestion>
<lf-test-tasks id="plan">
  <lf-test-task id="t-mounts" status="done"><strong>Replace the mounts</strong></lf-test-task>
  <lf-test-task id="t-baffles" status="review" owner="finch"><strong>Fit squirrel baffles</strong>
    <lf-group id="t-baffles-decision" label="Are the baffles ready?"><h2 id="t-baffles-decision-h">Are the baffles ready?</h2>
      <lf-options id="t-baffles-review">
        <lf-option id="t-baffles-approve" label="Approve"><strong>Approve</strong></lf-option>
        <lf-option id="t-baffles-revise" label="Request changes"><strong>Request changes</strong></lf-option>
      </lf-options>
    </lf-group>
  </lf-test-task>
  <lf-test-task id="t-bath" status="blocked"><strong>Heat the bird bath</strong>
    <lf-group id="t-bath-decision" label="How should the bath proceed?"><h2 id="t-bath-decision-h">How should the bath proceed?</h2>
      <lf-options id="t-bath-choice">
        <lf-option id="t-bath-wait" label="Wait for the transformer"><strong>Wait for the transformer</strong></lf-option>
        <lf-option id="t-bath-skip" label="Leave it unheated"><strong>Leave it unheated</strong></lf-option>
      </lf-options>
    </lf-group>
  </lf-test-task>
  <lf-test-task id="t-camera" status="active"><strong>Mount the camera</strong></lf-test-task>
</lf-test-tasks>
<lf-group id="honored-decision" label="Which gate design?"><h2 id="honored-decision-h">Which gate design?</h2>
<lf-options id="honored">
  <lf-option id="hon-tiers" label="Two-tier gates"><strong>Two-tier gates</strong></lf-option>
  <lf-option id="hon-one" label="One gate"><strong>One gate</strong></lf-option>
</lf-options></lf-group>
<section id="retired-decision"><h2>Which cookie policy?</h2>
<lf-options id="retired" settled>
  <lf-option id="ret-lax" label="Lax cookie"><strong>Lax cookie</strong></lf-option>
</lf-options></section>
<ol id="rail">
  <li id="m-survey"><small>done</small> <strong>Survey the sites</strong></li>
  <li id="m-build"><small>active</small> <strong>Build the feeders</strong></li>
  <li id="m-install"><small>blocked</small> <strong>Install and watch</strong></li>
</ol>
<lf-sample id="spec" label="a decision">
  <lf-options id="spec-opts">
    <lf-option id="spec-paper" label="Paper maps"><strong>Paper maps</strong></lf-option>
  </lf-options>
</lf-sample>
`,
);

export const QUESTIONS_IN_ORDER = [
  "live-question-decision",
  "sug-refill",
  "t-baffles-decision",
  "t-bath-decision",
] as const;

export async function serveQuestions(serve: ServeFixture) {
  const served = await serve(QUESTIONS_PAGE);
  await postUserEvent(served.baseUrl, {
    kind: "action",
    revision: 1,
    widget: "honored",
    verb: "choose",
    detail: { value: ["hon-tiers"] },
    answered: true,
  });
  return served;
}
