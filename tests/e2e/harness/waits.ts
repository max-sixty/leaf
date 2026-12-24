/** Page readiness, rendering, traffic round-trip, scroll settle, and panel/UI
 *  interaction waits ported from `render_probes.py`, `render_harness.py`, and
 *  `dev/leaf_dev/browser.py`. */
import fs from "node:fs";
import path from "node:path";
import type * as Checks from "/runtime/check-api.js";
import { expect, type Frame, type Locator, type Page } from "playwright/test";
import type * as Keyboard from "../../in_page/keyboard.ts";
import type * as PanelMotion from "../../in_page/panel_motion.ts";
import { inPage } from "./in-page.ts";
import {
  HANDOVER_DEADLINE_MS,
  PROBE_POLL_MS,
  REPO_ROOT,
  SERVED_TIMEOUT_MS,
} from "./session.ts";
import {
  confirmingResizeNotices,
  DRIVER_SOURCE_PATH,
  installRenderDriver,
  type WatchedBrowser,
} from "./watches.ts";

const READ_TRAFFIC_SOURCE = fs
  .readFileSync(path.join(REPO_ROOT, "tests", "in_page", "traffic.js"), "utf8")
  .trim();
const DRIVER_SOURCE = fs.readFileSync(DRIVER_SOURCE_PATH, "utf8");

const STAGE_READ_MS = 5_000;
const DOCUMENT_REPLACED = "Execution context was destroyed";
const SCROLL_STILL_FRAMES = 3;

const UNREADY_MESSAGES: Readonly<Record<string, string>> = {
  answering: "the page stopped answering",
  started: "the runtime never started",
  upgraded: "the widget layer never finished upgrading",
  state: "the runtime never applied the state the server held",
  presented: "the runtime never presented the page after applying its current state",
  arrived: "work the page deferred past presentation never landed",
  rendering: "the page's rendering never settled",
};

const keyboardInPage = inPage<typeof Keyboard>("tests/in_page/keyboard.js");
const panelMotionInPage = inPage<typeof PanelMotion>("tests/in_page/panel_motion.js");

interface WatchGlobals extends Window {
  lfInputRenderingOpen?: () => boolean;
  lfShiftsConnected?: () => Promise<void> | void;
  __lfScrollStill?: { at: number; frames: number };
}

type ReadyTarget = Page | Frame;

function ownerPage(target: ReadyTarget): Page {
  return "mainFrame" in target ? target : target.page();
}

async function ensureRenderDriver(target: ReadyTarget): Promise<void> {
  await installRenderDriver(ownerPage(target));
  const present = await target.evaluate(() => Boolean(globalThis.__leafRenderDriver));
  if (!present) {
    await target.evaluate(DRIVER_SOURCE);
  }
}

async function requestFrame(target: ReadyTarget): Promise<number> {
  const first = await target.evaluate(
    () => globalThis.__leafRenderDriver?.requestFrame() ?? null,
  );
  if (first !== null) return first;
  await ensureRenderDriver(target);
  const second = await target.evaluate(
    () => globalThis.__leafRenderDriver?.requestFrame() ?? null,
  );
  if (second === null) {
    throw new Error("render-probe driver failed to install");
  }
  return second;
}

/** Wait until one full rendering update (layout + ResizeObserver + IntersectionObserver)
 *  has run since the call (`render_probes.py:one_frame`). */
async function oneFrame(target: ReadyTarget): Promise<void> {
  const asked = await requestFrame(target);
  await target.waitForFunction(
    (frame: number) => globalThis.__leafRenderDriver.framePresented(frame),
    asked,
    { polling: PROBE_POLL_MS, timeout: SERVED_TIMEOUT_MS },
  );
}

/** Wait until the runtime has rendered every update queued by input so far
 *  (`render_probes.py:rendered`). */
export async function rendered(target: ReadyTarget): Promise<void> {
  const asked = await requestFrame(target);
  await target.waitForFunction(
    (frame: number) => {
      if (!globalThis.__leafRenderDriver.framePresented(frame)) return false;
      const state = globalThis.__leafRenderDriver.renderingState();
      const record = state as Readonly<Record<string, boolean>>;
      const win = window as WatchGlobals;
      return (
        Object.values(record).every(Boolean) &&
        (!win.lfInputRenderingOpen || !win.lfInputRenderingOpen())
      );
    },
    asked,
    { polling: PROBE_POLL_MS, timeout: SERVED_TIMEOUT_MS },
  );
}

class PageNotReadyError extends Error {
  readonly stage: string;

  constructor(stage: string, message: string) {
    super(message);
    this.name = "PageNotReadyError";
    this.stage = stage;
  }
}

class HandoverProgress {
  private readonly fewest = new Map<string, number>();

  moved(stage: string, left: number): boolean {
    const prev = this.fewest.get(stage);
    if (prev !== undefined && left >= prev) return false;
    this.fewest.set(stage, left);
    return true;
  }
}

type Standing = "ready" | readonly [stage: string, arrivalsLeft: number];

/** Wait until the page states every readiness stage (`render_probes.py:wait_until_ready`). */
export async function waitUntilReady(
  target: ReadyTarget,
  timeoutMs: number = HANDOVER_DEADLINE_MS,
): Promise<void> {
  const progress = new HandoverProgress();
  let standing: Standing | null = null;
  let stallsAt = Date.now() + timeoutMs;
  let left = timeoutMs;

  while (left > 0) {
    try {
      const handle = await target.waitForFunction(
        (last: Standing | null): Standing | false => {
          const entry = document.querySelector<HTMLScriptElement>(
            "script[data-lf-entry]",
          );
          let now: Standing;
          if (!entry?.lfReadiness) {
            now = ["started", 0];
          } else {
            const stage = entry.lfReadiness(null);
            now =
              stage === null || stage === undefined
                ? "ready"
                : [stage, entry.lfArrivalsOutstanding?.() ?? 0];
          }
          return JSON.stringify(now) !== JSON.stringify(last) ? now : false;
        },
        standing,
        { polling: PROBE_POLL_MS, timeout: left },
      );
      standing = (await handle.jsonValue()) as Standing;
      await handle.dispose();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes(DOCUMENT_REPLACED)) {
        standing = null;
        left = Math.round(stallsAt - Date.now());
        continue;
      }
      if (message.includes("Timeout")) break;
      throw err;
    }

    if (standing === "ready") return;
    if (progress.moved(standing[0], standing[1])) {
      stallsAt = Date.now() + timeoutMs;
      left = timeoutMs;
    } else {
      left = Math.round(stallsAt - Date.now());
    }
  }

  let stage = "answering";
  try {
    const handle = await target.waitForFunction(
      () => {
        const entry = document.querySelector<HTMLScriptElement>(
          "script[data-lf-entry]",
        );
        if (!entry?.lfReadiness) return "started";
        return entry.lfReadiness(null) ?? "ready";
      },
      undefined,
      { timeout: STAGE_READ_MS },
    );
    stage = (await handle.jsonValue()) as string;
    await handle.dispose();
  } catch {
    stage = "answering";
  }

  if (stage === "ready") return;
  const words = UNREADY_MESSAGES[stage] ?? `page unready at stage ${stage}`;
  throw new PageNotReadyError(stage, `${words}: no progress in ${timeoutMs}ms`);
}

/** Open a watched Leaf page at `url` and wait until it states readiness. */
export async function openPage(
  watchedBrowser: WatchedBrowser,
  url: string,
): Promise<Page> {
  const page = await watchedBrowser.newPage({
    viewport: { width: 1200, height: 900 },
    colorScheme: "light",
  });
  await confirmingResizeNotices(page, async () => {
    await page.goto(url, {
      waitUntil: "load",
      timeout: HANDOVER_DEADLINE_MS,
    });
    await waitUntilReady(page);
    await page.evaluate(() => (window as WatchGlobals).lfShiftsConnected?.());
    await oneFrame(page);
  });
  return page;
}

interface TrafficReading extends Checks.TrafficLedger {
  readonly painted: string | null;
  readonly answered: boolean;
  readonly heardBack: boolean;
  readonly words: string;
}

const EVAL_TRAFFIC = `(${READ_TRAFFIC_SOURCE.replace(/;$/, "")})()`;

async function readTraffic(target: ReadyTarget): Promise<TrafficReading> {
  return (await target.evaluate(EVAL_TRAFFIC)) as TrafficReading;
}

async function waitTraffic(
  target: ReadyTarget,
  predicate: (reading: TrafficReading) => boolean,
  wanted: string,
): Promise<void> {
  let began: string | null = null;
  const deadline = Date.now() + SERVED_TIMEOUT_MS;
  while (true) {
    const reading = await readTraffic(target);
    if (began === null) began = reading.words;
    if (predicate(reading)) return;
    const remaining = Math.round(deadline - Date.now());
    if (remaining <= 0) {
      throw new Error(
        `the page never ${wanted}: the wait began on ${began} and gave up on ${reading.words}`,
      );
    }
    try {
      await target.waitForFunction(
        `was => { const read = ${READ_TRAFFIC_SOURCE.replace(/;$/, "")}; return read().painted !== was; }`,
        reading.painted,
        { timeout: remaining },
      );
    } catch {
      // Loop re-reads traffic and checks deadline.
    }
  }
}

/** Wait for every sent event on `page` to return and finish applying its reading. */
export async function roundTrip(target: ReadyTarget): Promise<void> {
  await waitTraffic(target, (traffic) => traffic.heardBack, "heard back what it sent");
}

/** Run `action`, waiting for its event to enter the wire and complete its round trip. */
export async function sending<T>(
  target: ReadyTarget,
  what: string,
  action: () => Promise<T>,
): Promise<T> {
  const before = (await readTraffic(target)).sends;
  const result = await action();
  await waitTraffic(target, (traffic) => traffic.sends > before, `sent ${what}`);
  await roundTrip(target);
  return result;
}

/** Wait until `scroller` (default: document) holds one scroll position for 3 frames. */
export async function scrollSettled(
  page: Page,
  scroller: string | null = null,
  axis: "x" | "y" = "y",
): Promise<void> {
  await page.evaluate(() => {
    delete (window as WatchGlobals).__lfScrollStill;
  });
  try {
    await page.waitForFunction(
      ([selector, dir, frames]: [string | null, "x" | "y", number]) => {
        const box = selector
          ? document.querySelector(selector)
          : document.scrollingElement;
        if (!box) return false;
        const at = dir === "x" ? box.scrollLeft : box.scrollTop;
        const win = window as WatchGlobals;
        const held = win.__lfScrollStill;
        win.__lfScrollStill =
          held && held.at === at ? { at, frames: held.frames + 1 } : { at, frames: 0 };
        return win.__lfScrollStill.frames >= frames;
      },
      [scroller, axis, SCROLL_STILL_FRAMES] as [string | null, "x" | "y", number],
      { timeout: SERVED_TIMEOUT_MS },
    );
  } catch {
    const where = scroller ?? "the document";
    const held = await page.evaluate(
      () => (window as WatchGlobals).__lfScrollStill ?? null,
    );
    throw new Error(
      `${where} never held one position for ${SCROLL_STILL_FRAMES} frames: gave up on ${JSON.stringify(held)}`,
    );
  }
}

const PANEL = ".lf-floating-panel";
const LEAF_ICON = ".lf-fp-leaf";

export function panelView(name: string): string {
  return `.lf-fp-view[data-lf-route="${name}"]`;
}

export function draftControl(
  scope: Page | Frame | Locator,
  key: "edit" | "save" | "cancel" | "retry",
  draftId: string,
  options?: { readonly visible?: boolean },
): Locator {
  const action = key === "retry" ? "save" : key;
  const visible = options?.visible ?? true;
  return scope.locator(
    `lf-draft[id="${draftId}"] [data-lf-draft-action="${action}"]${visible ? ":visible" : ""}`,
  );
}

/** Return commands available where focus stands after pending repaints settle. */
export async function availableCommands(page: Page): Promise<Record<string, string[]>> {
  await rendered(page);
  return keyboardInPage.call("availableCommands", page);
}

async function panelSettled(
  page: Page,
  open: boolean = true,
  view: string | null = null,
): Promise<void> {
  const handle = await panelMotionInPage.waitFor("settled", page, [open, view], {
    polling: PROBE_POLL_MS,
  });
  await handle.dispose();
}

async function pressVisible(page: Page, control: Locator): Promise<void> {
  await expect(control).toBeInViewport();
  const box = await control.boundingBox();
  if (!box) throw new Error("control has no bounding box");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** Mark what changed since the previous version through the Leaf menu's Versions list. */
export async function compareWith(page: Page): Promise<void> {
  const host = page.locator(PANEL);
  const leaf = page.locator(LEAF_ICON);
  if ((await host.getAttribute("data-lf-rest")) === "mark") {
    await pressVisible(page, leaf);
    await expect(host).toHaveAttribute("data-lf-rest", "row");
  }
  const onView = /^(menu|on-list|threads)$/;
  if (!onView.test((await host.getAttribute("data-lf-open")) ?? "")) {
    await pressVisible(page, leaf);
    await expect(host).toHaveAttribute("data-lf-open", onView);
  }
  if ((await host.getAttribute("data-lf-open")) !== "menu") {
    await panelSettled(page);
    await pressVisible(
      page,
      page.locator(".lf-fp-controls .lf-fp-filters button").filter({ hasText: "Menu" }),
    );
  }
  await panelSettled(page, true, "menu");
  const menu = page.locator(panelView("menu"));
  await pressVisible(page, menu.locator('.lf-fp-item[data-lf-row="versions"]'));
  await panelSettled(page, true, "versions");
  await page.locator(panelView("versions")).locator(".lf-fp-compare").first().click();
}

/** Open the anchored comment box on a passage as a user does (triple-click + `c`). */
export async function compose(page: Page, passage: string): Promise<void> {
  const target = page.locator(passage);
  await target.scrollIntoViewIfNeeded();
  await target.click({ clickCount: 3 });
  await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
  await expect(page.locator(".lf-response-control:focus")).toHaveCount(0);
  await page.keyboard.press("c");
  await expect(page.locator(".lf-response-control")).toBeFocused();
}
