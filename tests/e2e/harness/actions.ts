/** Shared HTTP event admission, panel navigation, and CDP touch helpers for
 *  Playwright browser specs. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import {
  type Browser,
  type BrowserContext,
  type CDPSession,
  expect,
  type Frame,
  type FrameLocator,
  type Locator,
  type Page,
  test,
} from "playwright/test";
import type {
  ServedDraft,
  ServedDraftsResponse,
  ServedState,
} from "../../../browser/types/contract.ts";
import type * as Clock from "../../../dev/in_page/clock.ts";
import type * as ThreadsInPanel from "../../../dev/in_page/threads_in_panel.ts";
import type * as Keyboard from "../../in_page/keyboard.ts";
import type * as TabDrafts from "../../in_page/tab_drafts.ts";
import type * as ThreadReading from "../../in_page/thread_reading.ts";
import { inPage } from "./in-page.ts";
import { PANEL, panelTabButton } from "./panel.ts";
import { authenticatedUrl, type ServedPage } from "./serve.ts";
import { PROBE_POLL_MS } from "./session.ts";
import {
  allowClipboard,
  goToVersions,
  oneFrame,
  panelControl,
  panelSettled,
  panelTab,
  panelView,
  pressVisible,
  refuse,
  scrollSettled,
  sending,
  told,
} from "./waits.ts";

export const PANEL_THREAD = panelView("thread");

const clockInPage = inPage<typeof Clock>("dev/in_page/clock.js");
const keyboardInPage = inPage<typeof Keyboard>("tests/in_page/keyboard.js");
const tabDraftsInPage = inPage<typeof TabDrafts>("tests/in_page/tab_drafts.js");
const threadReading = inPage<typeof ThreadReading>("tests/in_page/thread_reading.js");
const threadsInPanel = inPage<typeof ThreadsInPanel>("dev/in_page/threads_in_panel.js");

/** Write `html` to `served.pageDir/index.html` and wait for `page` to adopt it. */
export async function saveSource(
  served: { readonly pageDir: string },
  page: Page,
  html: string,
): Promise<void> {
  fs.writeFileSync(path.join(served.pageDir, "index.html"), html, "utf8");
  await told(page);
}

/** Write `html` to `served.pageDir/index.html`, trigger server activation through
 *  `GET /api/state`, verify no activation error, and return the active revision. */
export async function reviseSource(
  served: { readonly pageDir: string; readonly baseUrl: string },
  html: string,
): Promise<number> {
  fs.writeFileSync(path.join(served.pageDir, "index.html"), html, "utf8");
  const response = await fetch(authenticatedUrl(served.baseUrl, "api/state"));
  if (!response.ok) throw new Error(`GET /api/state failed (${response.status})`);
  const body = (await response.json()) as ServedState;
  if (body.source_error) {
    throw new Error(`activating revised source failed: ${body.source_error}`);
  }
  if (body.active === null) {
    throw new Error(
      `GET /api/state returned no active revision: ${JSON.stringify(body)}`,
    );
  }
  return body.active.revision;
}

/** Open a plain-HTTP context addressing `localUrl` by the machine's non-loopback
 *  hostname (routing back to `127.0.0.1`), where the browser treats the origin as
 *  non-secure (`window.isSecureContext === false`). */
export async function overPlainHttp(
  browser: Browser,
  localUrl: string,
): Promise<{
  readonly context: BrowserContext;
  readonly host: string;
  readonly url: string;
}> {
  const host = os.hostname().toLowerCase();
  const context = await browser.newContext();
  await context.route(`http://${host}:*/**`, async (route) => {
    try {
      const response = await route.fetch({
        url: route.request().url().replace(host, "127.0.0.1"),
      });
      await route.fulfill({ response });
    } catch {
      await refuse(route);
    }
  });
  return { context, host, url: localUrl.replace("127.0.0.1", host) };
}

/** The editor standing in the floating panel's field (page comment or thread reply). */
export function panelField(page: Page): Locator {
  return page.locator(".lf-fp-field leaf-text");
}

/** The anchored selection-comment editor inside the floating panel's field. */
export function selectionField(page: Page): Locator {
  return page.locator(
    '.lf-fp-field leaf-text[name="comment"][data-lf-says="selection"]',
  );
}

/** Open the comment a phone just sent from the page, which its panel's field names. */
export async function openSent(page: Page): Promise<void> {
  const field = page.locator(".lf-fp-field");
  await expect(field.locator('leaf-text[data-lf-says="notice"]')).toHaveAttribute(
    "placeholder",
    /^Sent “/,
  );
  await field.getByRole("button", { name: "Open", exact: true }).tap();
}

/** Replace a text field's value the way typing would, supporting `leaf-text`'s
 *  closed shadow root in both Chromium and Firefox. */
export async function writeField(box: Locator, text: string): Promise<void> {
  await expect(box).toBeVisible();
  await box.focus();
  await box.evaluate((el) => {
    (el as HTMLInputElement & { select(): void }).select();
  });
  await oneFrame(box.page());
  // Firefox's driver inserts words as an IME composition, and the field commits a
  // replacement in two steps, so clear any standing value before inserting text.
  const isFirefox = box.page().context().browser()?.browserType().name() === "firefox";
  const hasValue = await box.evaluate((el) => Boolean((el as HTMLInputElement).value));
  if ((!text || isFirefox) && hasValue) {
    await box.page().keyboard.press("Delete");
  }
  if (text) {
    await box.page().keyboard.insertText(text);
  }
}

type PressOptions = { readonly touch?: boolean };

const press = (control: Locator, opts?: PressOptions) =>
  opts?.touch ? control.tap() : control.click();

export async function openThreads(page: Page, opts?: PressOptions): Promise<void> {
  const host = page.locator(PANEL);
  if ((await host.getAttribute("data-lf-open")) === "threads") return;
  const back = page.getByRole("button", { name: "Back to Threads" });
  if ((await back.count()) > 0) {
    await press(back, opts);
  } else {
    const tab = await panelTab(page, "Threads", opts);
    if ((await host.getAttribute("data-lf-open")) !== "threads") {
      await press(tab, opts);
    }
  }
  await page.locator(panelView("threads")).waitFor();
  await panelSettled(page, true, "threads");
}

/** Open the floating panel's Questions view by pointer and return its settled view. */
export async function openQuestions(page: Page): Promise<Locator> {
  const tab = await panelTab(page, "Questions");
  const host = page.locator(PANEL);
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

/** Return thread `key`'s row in the panel's Threads view, opening Threads and
 *  unfolding Resolved where needed. */
export async function threadRow(
  page: Page,
  key: string,
  opts?: PressOptions,
): Promise<Locator> {
  const held = await threadReading.call("threadRow", page, key);
  const rowKey = held?.key ?? key;
  const resolved = held?.resolved ?? false;
  await openThreads(page, opts);
  const row = page.locator(
    `${panelView("threads")} .lf-fp-thread[data-lf-key="${rowKey}"]`,
  );
  if (resolved && (await row.count()) === 0) {
    await expandResolvedThreads(page, opts);
    await panelSettled(page, true, "threads");
  }
  return row;
}

/** Open `threadId` in the floating panel as a reader finds it through Threads, and
 *  return its settled view. */
export async function openPanelThread(
  page: Page,
  threadId: string,
  opts?: PressOptions,
): Promise<Locator> {
  const view = page.locator(`${PANEL_THREAD}[data-lf-thread="${threadId}"]`);
  if ((await view.count()) > 0) return view;

  let rowInfo: { anchored: boolean } | null = null;
  await expect
    .poll(
      async () => {
        rowInfo = await threadReading.call("threadRow", page, threadId);
        return rowInfo !== null;
      },
      { message: `the page holds no thread ${threadId}` },
    )
    .toBe(true);
  if (rowInfo!.anchored) await threadsInPanel.call("choose", page);
  await press(await threadRow(page, threadId, opts), opts);
  await expect(view).toBeVisible();
  await panelSettled(page, true, "thread");
  await scrollSettled(page);
  return view;
}

/** Focus the floating panel's page-comment box after closing any open panel view and
 *  unfolding from the icon mark. */
export async function pageComment(page: Page): Promise<Locator> {
  const host = page.locator(PANEL);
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

/** Triple-click the start of the first rendered text line inside `selector` (or its `nth` match). */
export async function selectWords(
  page: Page,
  selector: string,
  nth?: number,
): Promise<void> {
  const locator =
    nth === undefined ? page.locator(selector) : page.locator(selector).nth(nth);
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

/** Center coordinates of `locator`'s current bounding box. */
export async function center(locator: Locator): Promise<readonly [number, number]> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("locator has no bounding box");
  return [box.x + box.width / 2, box.y + box.height / 2];
}

/** Open a Chromium DevTools session on `page`, skipping on non-Chromium engines so
 *  earlier engine-independent assertions still run on Firefox. */
export async function openDevtools(page: Page): Promise<CDPSession> {
  test.skip(
    page.context().browser()?.browserType().name() !== "chromium",
    "reads Chromium's DevTools protocol",
  );
  return page.context().newCDPSession(page);
}

/** Leaf's text field (`leaf-text`) inside `scope`, optionally matched by role options. */
export function textField(
  scope: Page | Locator | FrameLocator,
  options?: Parameters<Page["getByRole"]>[1],
): Locator {
  return scope.getByRole("group", options).and(scope.locator("leaf-text"));
}

/** Paste a solid PNG from the clipboard via keyboard shortcut, as a user pastes a picture. */
export async function pastePngFromClipboard(
  page: Page,
  width: number,
  height: number,
): Promise<void> {
  await allowClipboard(page.context());
  await page.evaluate(
    async ([w, h]: readonly [number, number]) => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("missing 2d canvas context");
      ctx.fillStyle = "rgb(255, 128, 64)";
      ctx.fillRect(0, 0, w, h);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (png) => (png ? resolve(png) : reject(new Error("canvas.toBlob failed"))),
          "image/png",
        );
      });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    },
    [width, height] as const,
  );
  await page.keyboard.press("ControlOrMeta+v");
}

/** Wait until Mod+Z would, or with `offered` false wouldn't, run Undo where the user is. */
export async function undoOffered(page: Page, offered: boolean = true): Promise<void> {
  await keyboardInPage.waitFor("undoOffered", page, [offered]);
}

/** Take the last gesture back once Mod+Z is offered where the user stands. */
export async function undo(page: Page): Promise<void> {
  await undoOffered(page);
  await sending(page, "the withdrawal", () => page.keyboard.press("ControlOrMeta+z"));
}

/** Read `/api/drafts` directly from the server without waiting for this tab's pending
 *  writes to drain (use `storedDrafts` / `storedDraft` for settled reads). */
export async function draftsOnServer(
  page: Page,
): Promise<Readonly<Record<string, ServedDraft | undefined>>> {
  const origin = new URL(page.url()).origin;
  const response = await page.request.get(`${origin}/api/drafts`);
  try {
    if (!response.ok()) {
      throw new Error(
        `the server would not say what drafts it holds: ${response.status()}`,
      );
    }
    const body = (await response.json()) as ServedDraftsResponse;
    return body.drafts;
  } finally {
    await response.dispose();
  }
}

/** Wait until this tab has sent all pending drafts, then read `/api/drafts` from the server. */
export async function storedDrafts(
  page: Page,
): Promise<Readonly<Record<string, ServedDraft | undefined>>> {
  await tabDraftsInPage.waitFor("allSent", page);
  return draftsOnServer(page);
}

export async function storedDraft(
  page: Page,
  context: string,
): Promise<ServedDraft | null> {
  return (await storedDrafts(page))[context] ?? null;
}

export const storedDraftText = async (
  page: Page,
  context: string,
): Promise<string | null> => (await storedDraft(page, context))?.text ?? null;

/** Dispatch one real Chromium CDP touch event with zero or more touch points. */
export async function dispatchTouch(
  cdp: CDPSession,
  type: "touchStart" | "touchMove" | "touchEnd",
  points: readonly (readonly [number, number])[],
  timestamp?: number,
): Promise<void> {
  await cdp.send("Input.dispatchTouchEvent", {
    type,
    touchPoints: points.map(([x, y]) => ({ x, y })),
    ...(timestamp !== undefined ? { timestamp } : {}),
  });
}

/** Expand the Resolved section inside the open Threads panel view if collapsed. */
export async function expandResolvedThreads(
  page: Page,
  opts?: PressOptions,
): Promise<void> {
  const heading = page.locator(`${panelView("threads")} .lf-fp-settled`);
  if ((await heading.getAttribute("aria-expanded")) !== "true") {
    await press(heading, opts);
  }
}

/** Poll until `holder` (and its descendants) carry `count` distinct `.lf-mark-note`
 *  aria-details entries. */
export async function expectCommentNotes(
  page: Page,
  holder: string,
  count: number,
): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate((sel) => {
        const root = document.querySelector(sel);
        const named = root ? [root, ...root.querySelectorAll("*")] : [];
        return [
          ...new Set(
            named.flatMap(
              (el) =>
                (el as Element & { ariaDetailsElements?: Element[] | null })
                  .ariaDetailsElements ?? [],
            ),
          ),
        ].filter((note) => note.matches(".lf-mark-note")).length;
      }, holder),
    )
    .toBe(count);
}

/** The accessible names of what the element `selector` names as its details, as a screen
 *  reader is given them. */
export async function accessibleDetails(
  page: Page,
  selector: string,
): Promise<string[]> {
  type AxNode = {
    name?: { value?: string };
    properties?: readonly {
      name: string;
      value?: { relatedNodes?: readonly { backendDOMNodeId: number }[] };
    }[];
  };
  const cdp = await openDevtools(page);
  try {
    const { root } = (await cdp.send("DOM.getDocument")) as {
      root: { nodeId: number };
    };
    const { nodeId } = (await cdp.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    })) as { nodeId: number };
    const axTree = (params: Record<string, unknown>) =>
      cdp.send("Accessibility.getPartialAXTree", {
        ...params,
        fetchRelatives: false,
      }) as Promise<{ nodes: readonly AxNode[] }>;
    const ids = ((await axTree({ nodeId })).nodes[0]?.properties ?? [])
      .filter((p) => p.name === "details")
      .flatMap((p) => p.value?.relatedNodes?.map((r) => r.backendDOMNodeId) ?? []);
    return Promise.all(
      ids.map(
        async (backendNodeId) =>
          (await axTree({ backendNodeId })).nodes[0]?.name?.value ?? "",
      ),
    );
  } finally {
    await cdp.detach();
  }
}

/** Wait until the page's own reading holds `count` open threads. */
export async function expectOpenThreads(page: Page, count: number): Promise<void> {
  await threadReading.waitFor("holdsOpenThreads", page, [count], {
    polling: PROBE_POLL_MS,
  });
}

/** The ✕ in the panel's row that ends the mode standing, such as Draw or Select mode. */
export const modeExit = (page: Page): Locator =>
  page.locator(".lf-fp-row > .lf-fp-exit");

/** The code of Select mode's hint standing nearest `selector`'s upper-left corner. */
export function hintCodeAt(page: Page, selector: string): Promise<string> {
  return page.evaluate((sel: string) => {
    const target = document.querySelector(sel)?.getBoundingClientRect();
    if (!target) throw new Error(`missing target ${sel}`);
    const nearest = [
      ...document.querySelectorAll<HTMLElement>(".lf-select-mode-hint"),
    ].sort((a, b) => {
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      return (
        Math.hypot(ar.left - target.left, ar.top - target.top) -
        Math.hypot(br.left - target.left, br.top - target.top)
      );
    })[0];
    const code = nearest?.dataset["lfHintCode"];
    if (!code) throw new Error("missing nearest hint code");
    return code;
  }, selector);
}

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator} has no bounding box`);
  return box;
}

export const readEdges = (locator: Locator): Promise<Edges> =>
  locator.evaluate((el) => el.getBoundingClientRect().toJSON() as Edges);

export const rectsMeet = (a: Edges, b: Edges): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

export function userComment(
  text: string,
  anchor?: Readonly<Record<string, unknown>>,
  extra?: Readonly<Record<string, unknown>>,
) {
  return {
    kind: "comment" as const,
    author: "user" as const,
    revision: 1,
    text,
    ...(anchor !== undefined ? { anchor } : {}),
    ...extra,
  };
}

export const commentOn = (
  element: string,
  text = "A comment on this.",
  quote?: string,
) => userComment(text, quote ? { element, quote } : { element });

export const anchoredComment = (element: string, quote: string, id?: string) =>
  userComment(
    "About this bit.",
    { element, quote },
    id === undefined ? undefined : { id },
  );

export async function appendComment(
  served: ServedPage,
  text: string,
  extra?: Readonly<Record<string, unknown>>,
): Promise<string> {
  const author = extra?.["author"] === "agent" ? "agent" : "user";
  return (
    await served.appendEvent({
      kind: "comment",
      author,
      ...(author === "agent" ? { agent: "Claude" } : {}),
      revision: 1,
      text,
      ...extra,
    })
  ).id;
}

export const appendUserReply = (
  served: ServedPage,
  parent: string,
  text: string,
  extra?: Readonly<Record<string, unknown>>,
) =>
  served.appendEvent({
    kind: "reply",
    author: "user",
    parent,
    revision: 1,
    text,
    ...extra,
  });

export function appendAgentReply(
  served: ServedPage,
  parent: string,
  text: string,
  extra?: Readonly<Record<string, unknown>> & { readonly markup?: string },
) {
  const { markup, ...rest } = extra ?? {};
  return served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Claude",
    parent,
    revision: 1,
    text: markup ? `${text}\n\n${markup}` : text,
    ...rest,
  });
}

export const EXPORT_BUNDLE_RE =
  /(?<=<script type="application\/gzip" data-lf-export>)[^<]*(?=<\/script>)/;

/** Decode the gzipped JSON bundle embedded in a `--runtime` exported page. */
export function exportBundle<T = { document: string }>(exportedHtml: string): T {
  const packed = EXPORT_BUNDLE_RE.exec(exportedHtml);
  expect(packed?.[0]).toBeTruthy();
  return JSON.parse(
    zlib.gunzipSync(Buffer.from(packed![0], "base64")).toString("utf8"),
  ) as T;
}

/** Wait for the runtime's shared clock to tick once. */
export async function ticked(target: Page | Frame): Promise<void> {
  await clockInPage.call("awaitTick", target);
  await clockInPage.waitFor("hasTicked", target, { polling: PROBE_POLL_MS });
}

export const blurActive = (page: Page): Promise<void> =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());

export async function pressKeys(page: Page, ...keys: readonly string[]): Promise<void> {
  for (const key of keys) await page.keyboard.press(key);
}

export const selectionText = (page: Page): Promise<string> =>
  page.evaluate(() => getSelection()?.toString() ?? "");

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

/** Init script capturing every `leaf-text` closed shadow root in `window.editorRoots`. */
export const EDITOR_ROOTS = `
window.editorRoots = new WeakMap();
const __lfAttachShadow = Element.prototype.attachShadow;
Element.prototype.attachShadow = function(options) {
  const root = __lfAttachShadow.call(this, options);
  if (this.localName === 'leaf-text') window.editorRoots.set(this, root);
  return root;
};`;

export interface EditorRootsWindow extends Window {
  editorRoots?: WeakMap<Element, ShadowRoot>;
}

/** Transition `document.visibilityState` through each state in `states`, dispatching
 *  `visibilitychange` after each. */
export const setVisibility = (
  page: Page,
  ...states: readonly ("hidden" | "visible")[]
): Promise<void> =>
  page.evaluate((values) => {
    for (const value of values) {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => value,
      });
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    }
  }, states);

export async function dispatchPaste(
  field: Locator,
  png: Uint8Array,
  count = 1,
): Promise<void> {
  await field.evaluate(
    (target, { encoded, n }: { encoded: string; n: number }) => {
      const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
      const transfer = new DataTransfer();
      for (let i = 0; i < n; i += 1) {
        transfer.items.add(new File([bytes], `pasted-${i}.png`, { type: "image/png" }));
      }
      const paste = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(paste, "clipboardData", { value: transfer });
      target.dispatchEvent(paste);
    },
    { encoded: Buffer.from(png).toString("base64"), n: count },
  );
}

export async function pasteImage(
  field: Locator,
  png: Uint8Array,
  count = 1,
): Promise<void> {
  const done = field
    .page()
    .waitForResponse((response) => response.url().endsWith("/api/media"));
  await dispatchPaste(field, png, count);
  await done;
  await expect(field).not.toHaveAttribute("aria-busy", "true");
}

/** Computed CSS `cursor` at `(x, y)`, piercing open shadow roots. */
export const cursorAt = (page: Page, x: number, y: number): Promise<string> =>
  page.evaluate(
    ([px, py]) => {
      let at: Element | null = document.elementFromPoint(px, py);
      while (at?.shadowRoot) {
        const inner = at.shadowRoot.elementFromPoint(px, py);
        if (!inner || inner === at) break;
        at = inner;
      }
      if (!at) throw new Error(`no element at (${px}, ${py})`);
      return getComputedStyle(at).cursor;
    },
    [x, y] as const,
  );

export type Point = readonly [number, number];

export const DEFAULT_STROKE: readonly [Point, Point, Point] = [
  [0.22, 0.62],
  [0.5, 0.25],
  [0.78, 0.62],
];

/** Enter Draw mode at the stroke's start, then draw `points` (fractional coords) across `target`. */
export async function drawOver(
  page: Page,
  target: Locator,
  points: readonly Point[] = DEFAULT_STROKE,
  steps = 8,
): Promise<Point> {
  await target.scrollIntoViewIfNeeded();
  const box = await boxOf(target);
  const pts = points.map(
    ([fx, fy]) =>
      [
        Math.round(box.x + box.width * fx),
        Math.round(box.y + box.height * fy),
      ] as const,
  );
  const [start, ...rest] = pts;
  await page.mouse.move(...start!);
  await page.keyboard.press("w");
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  expect(await cursorAt(page, ...start!)).toBe("crosshair");
  await expect(page.locator("[data-lf-aimed]")).toHaveCount(0);
  await page.mouse.down();
  for (const pt of rest) await page.mouse.move(...pt, { steps });
  await page.mouse.up();
  return start!;
}

/** Enter the screenshot tool through the Leaf menu and wait for it to dim the page and
 *  for the panel to fold to its row. */
export async function openCaptureArea(page: Page, nested = false): Promise<Locator> {
  if (nested) {
    await goToVersions(page);
    await page.keyboard.press("Escape");
  }
  await pressVisible(page, await panelControl(page, "command:capture.area.open"));
  const surface = page.getByRole("region", { name: "Capture area", exact: true });
  await expect(surface).toBeVisible();
  await expect(surface.locator(".lf-region-selection")).toBeHidden();
  await panelSettled(page, false);
  return surface;
}

/** Center coordinates of CSS Custom Highlight `name` at `index`, asserting it is on screen. */
export async function markPoint(page: Page, name: string, index = 0): Promise<Point> {
  const box = await page.evaluate(
    ([highlightName, at]: readonly [string, number]) => {
      const range = [...(CSS.highlights.get(highlightName) ?? [])][at] as
        | Range
        | undefined;
      if (!range) throw new Error(`missing highlight ${highlightName}[${at}]`);
      const rect = range.getClientRects()[0];
      if (!rect) throw new Error(`empty highlight rect ${highlightName}[${at}]`);
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        w: innerWidth,
        h: innerHeight,
      };
    },
    [name, index] as const,
  );
  expect(
    box.x >= 0 && box.x < box.w && box.y >= 0 && box.y < box.h,
    `the ${name} mark at index ${index} is offscreen at (${box.x}, ${box.y})`,
  ).toBe(true);
  return [box.x, box.y];
}

/** Turn the open work lists to Tasks, where an answer the agent owes work on stands. */
export async function showTasks(page: Page): Promise<void> {
  await panelTabButton(page, "Tasks").click();
  await panelSettled(page, true, "work-list");
}

/** Turn the open work lists to `tab`, unfold its Done, and return the lines there. */
export async function showDone(
  page: Page,
  tab: "Questions" | "Tasks" = "Tasks",
): Promise<Locator> {
  const view = page.locator(panelView("work-list"));
  await panelTabButton(page, tab).click();
  const done = '[data-lf-walk-key="group:done"]';
  const heading = view.locator(done);
  if ((await heading.getAttribute("aria-expanded")) !== "true") await heading.click();
  await panelSettled(page, true, "work-list");
  return view.locator(`.lf-rows-head:has(> ${done}) ~ .lf-fp-work-item`);
}

/** Locate the first `.lf-mark-note` referenced by `aria-details` on or inside `holder`. */
export async function commentNote(page: Page, holder: string): Promise<Locator> {
  let index = -1;
  await expect
    .poll(async () => {
      index = await page.evaluate((sel: string) => {
        const root = document.querySelector(sel);
        const els = root ? [root, ...root.querySelectorAll("*")] : [];
        const first = els
          .flatMap(
            (el) =>
              (el as Element & { ariaDetailsElements?: Element[] | null })
                .ariaDetailsElements ?? [],
          )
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

/** Locate a margin entry control by owner (`suggestion:<id>`, etc.) and optional key. */
export function marginControl(
  scope: Page | Frame | Locator,
  owner: string,
  key?: string,
  options?: { readonly visible?: boolean },
): Locator {
  const base = `[data-lf-margin-entry-owner="${owner}"]`;
  const sel = key === undefined ? base : `${base}[data-lf-margin-entry-key="${key}"]`;
  return scope.locator(`${sel}${options?.visible === false ? "" : ":visible"}`);
}
