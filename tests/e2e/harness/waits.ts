/** Page readiness, rendering, traffic round-trip, scroll settle, and panel/UI
 *  interaction waits ported from `render_probes.py`, `render_harness.py`, and
 *  `dev/leaf_dev/browser.py`. */
import fs from "node:fs";
import path from "node:path";
import type * as Checks from "/runtime/check-api.js";
import {
  type APIResponse,
  type BrowserContext,
  expect,
  type Frame,
  type Locator,
  type Page,
  type Request,
  type Route,
} from "playwright/test";
import type * as LayoutPasses from "../../../dev/leaf_dev/in_page/layout_passes.ts";
import type * as PanelSeat from "../../../dev/leaf_dev/in_page/panel_seat.ts";
import type * as CopyOutcomes from "../../in_page/copy_outcomes.ts";
import type * as Keyboard from "../../in_page/keyboard.ts";
import type * as Landing from "../../in_page/landing.ts";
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

const layoutPassesInPage = inPage<typeof LayoutPasses>(
  "dev/leaf_dev/in_page/layout_passes.js",
);
const copyOutcomesInPage = inPage<typeof CopyOutcomes>(
  "tests/in_page/copy_outcomes.js",
);
const keyboardInPage = inPage<typeof Keyboard>("tests/in_page/keyboard.js");
const landingInPage = inPage<typeof Landing>("tests/in_page/landing.js");
const panelMotionInPage = inPage<typeof PanelMotion>("tests/in_page/panel_motion.js");
const panelSeatInPage = inPage<typeof PanelSeat>("dev/leaf_dev/in_page/panel_seat.js");

export const PREVIEW = ".lf-preview";
const PREVIEW_LINES = `${PREVIEW} :is(.lf-preview-word, .lf-preview-detail)`;

export const REST_MS = 600;
const LEAVE_MS = 300;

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
export async function oneFrame(target: ReadyTarget): Promise<void> {
  const asked = await requestFrame(target);
  const handle = await target.waitForFunction(
    (frame: number) => globalThis.__leafRenderDriver.framePresented(frame),
    asked,
    { polling: PROBE_POLL_MS, timeout: SERVED_TIMEOUT_MS },
  );
  await handle.dispose();
}

/** Wait until the runtime has rendered every update queued by input so far
 *  (`render_probes.py:rendered`). By default every fact in `renderingState()` must be
 *  settled; pass `facts` to select specific facts, such as `["updatesSettled"]` while
 *  holding a preparation open. */
export async function rendered(
  target: ReadyTarget,
  facts?: readonly string[],
): Promise<void> {
  const asked = await requestFrame(target);
  const handle = await target.waitForFunction(
    ([frame, selected]: readonly [number, readonly string[] | null]) => {
      if (!globalThis.__leafRenderDriver.framePresented(frame)) return false;
      const state = globalThis.__leafRenderDriver.renderingState() as Readonly<
        Record<string, boolean>
      >;
      const settled = selected
        ? selected.every((fact) => Boolean(state[fact]))
        : Object.values(state).every(Boolean);
      const win = window as WatchGlobals;
      return settled && (!win.lfInputRenderingOpen || !win.lfInputRenderingOpen());
    },
    [asked, facts ?? null] as const,
    { polling: PROBE_POLL_MS, timeout: SERVED_TIMEOUT_MS },
  );
  await handle.dispose();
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

interface HeldState {
  readonly reading: string;
  readonly taken: number;
}

/** Wait until the page states every readiness stage (`render_probes.py:wait_until_ready`),
 *  or through the `state` stage when a held `/api/state` reading is supplied. */
export async function waitUntilReady(
  target: ReadyTarget,
  held?: HeldState,
): Promise<void> {
  const timeoutMs = HANDOVER_DEADLINE_MS;
  const state = held ?? null;
  const through = held ? "state" : undefined;
  const progress = new HandoverProgress();
  let standing: Standing | null = null;
  let stallsAt = Date.now() + timeoutMs;
  let left = timeoutMs;

  while (left > 0) {
    try {
      const handle = await target.waitForFunction(
        ({
          last,
          expected,
          throughStage,
        }: {
          last: Standing | null;
          expected: HeldState | null;
          throughStage: string | undefined;
        }): Standing | false => {
          const entry = document.querySelector<HTMLScriptElement>(
            "script[data-lf-entry]",
          );
          let now: Standing;
          if (!entry?.lfReadiness) {
            now = ["started", 0];
          } else {
            const stage = entry.lfReadiness(expected, throughStage);
            now =
              stage === null || stage === undefined
                ? "ready"
                : [stage, entry.lfArrivalsOutstanding?.() ?? 0];
          }
          return JSON.stringify(now) !== JSON.stringify(last) ? now : false;
        },
        { last: standing, expected: state, throughStage: through },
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
      ({
        expected,
        throughStage,
      }: {
        expected: HeldState | null;
        throughStage: string | undefined;
      }) => {
        const entry = document.querySelector<HTMLScriptElement>(
          "script[data-lf-entry]",
        );
        if (!entry?.lfReadiness) return "started";
        return entry.lfReadiness(expected, throughStage) ?? "ready";
      },
      { expected: state, throughStage: through },
      { timeout: STAGE_READ_MS },
    );
    stage = (await handle.jsonValue()) as string;
    await handle.dispose();
  } catch {
    stage = "answering";
  }

  if (stage === "ready") return;
  const words =
    stage === "state" && state
      ? `the runtime never applied the state the server held (reading ${state.reading})`
      : (UNREADY_MESSAGES[stage] ?? `page unready at stage ${stage}`);
  throw new PageNotReadyError(stage, `${words}: no progress in ${timeoutMs}ms`);
}

/** Wait until `page` has taken in everything the server now holds (`render_harness.py:told`).
 *  Reads `/api/state` through `page.request` so page routes and the traffic watcher do
 *  not see the probe. */
export async function told(page: Page): Promise<void> {
  const settled = await page.waitForFunction(() => {
    const win = window as WatchGlobals;
    return !win.lfInputRenderingOpen || !win.lfInputRenderingOpen();
  });
  await settled.dispose();
  const origin = new URL(page.url()).origin;
  const answer = await page.request.get(`${origin}/api/state`);
  try {
    if (!answer.ok()) {
      throw new Error(`the server would not say what it holds: ${answer.status()}`);
    }
    const body = (await answer.json()) as HeldState;
    await waitUntilReady(page, { reading: body.reading, taken: body.taken });
  } finally {
    await answer.dispose();
  }
}

/** Wait until a live tab has installed and applied immutable `revision`. */
export async function waitForRevision(page: Page, revision: number): Promise<void> {
  await expect(page.locator("meta[name=lf-revision][data-lf-runtime]")).toHaveAttribute(
    "content",
    String(revision),
  );
  await told(page);
}

/** Announce a layout change and wait for the margin's own placement delivery. */
export async function marginsLaidOut(page: Page): Promise<void> {
  await layoutPassesInPage.call("layOut", page);
  await layoutPassesInPage.waitFor("passesCounted", page, {
    timeout: SERVED_TIMEOUT_MS,
  });
}

/** Resize `page` and wait for its resize listeners and next rendering update. */
export async function resized(
  page: Page,
  width: number,
  height: number,
): Promise<void> {
  const current = page.viewportSize();
  if (current && current.width === width && current.height === height) return;
  const pending = await page.evaluateHandle(() => ({
    done: new Promise<void>((resolve) => {
      addEventListener("resize", () => resolve(), { once: true });
    }),
  }));
  try {
    await page.setViewportSize({ width, height });
    await pending.evaluate((wait) => wait.done);
  } finally {
    await pending.dispose();
  }
  await oneFrame(page);
}

/** Abort a request without adding console noise (`tests/AGENTS.md`, "Test-made noise"). */
export function refuse(route: Route): Promise<void> {
  return route.abort("aborted");
}

/** Hold matching routes on `page` while `body` runs. Resolves `held` on the first
 *  matching request so callers can deterministically await interception, then releases
 *  every held route and disposes only this handler on exit (leaving `/__lf_in_page/` and
 *  outer routes intact). */
export async function holdRoutes(
  page: Page,
  pattern: string,
  body: (held: Promise<void>) => Promise<void>,
): Promise<void> {
  const firstMatch = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const disposable = await page.route(pattern, async (route) => {
    firstMatch.resolve();
    await release.promise;
    await route.continue().catch(() => {});
  });
  try {
    await body(firstMatch.promise);
  } finally {
    release.resolve();
    if (!page.isClosed()) {
      await disposable.dispose().catch(() => {});
    }
  }
}

interface HeldFetchWindow extends Window {
  lfHeldFetch?: {
    readonly seen: PromiseWithResolvers<void>;
    readonly release: PromiseWithResolvers<void>;
    readonly fetch: typeof fetch;
  };
}

/** Hold the page's `fetch` calls whose URL ends with `suffix` while `body` runs, the
 *  way `holdRoutes` holds routes, but inside the page. A page route turns on the
 *  browser's request interception, under which Chromium 161 refetches an image it has
 *  already decoded rather than drawing it at once, so a test of what a picture draws
 *  when its upload ends holds the upload here. Removing a route doesn't turn it off,
 *  since adding any route also routes `/__lf_in_page/` for the page's life (watches.ts). */
export async function holdFetches(
  page: Page,
  suffix: string,
  body: (held: Promise<void>) => Promise<void>,
): Promise<void> {
  await page.evaluate((suffix) => {
    const win = window as HeldFetchWindow;
    const hold = {
      seen: Promise.withResolvers<void>(),
      release: Promise.withResolvers<void>(),
      fetch: window.fetch,
    };
    win.lfHeldFetch = hold;
    window.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.endsWith(suffix)) return hold.fetch.call(window, input, init);
      hold.seen.resolve();
      return hold.release.promise.then(() => hold.fetch.call(window, input, init));
    };
  }, suffix);
  const held = page.evaluate(
    () => (window as HeldFetchWindow).lfHeldFetch?.seen.promise,
  );
  try {
    await body(held);
  } finally {
    if (!page.isClosed()) {
      await page.evaluate(() => {
        const win = window as HeldFetchWindow;
        const hold = win.lfHeldFetch;
        if (!hold) return;
        window.fetch = hold.fetch;
        delete win.lfHeldFetch;
        hold.release.resolve();
      });
    }
  }
}

/** Fetch a held state read, or a held event with the state its answer carries, as a
 *  whole reading, where the page's own request asks for a patch against the reading it
 *  holds (`leaf-held-basis`). `postData` replaces the request's body. */
export async function fetchWholeState<T>(
  route: Route,
  postData?: string,
): Promise<{ response: APIResponse; body: T }> {
  const headers = { ...route.request().headers() };
  delete headers["leaf-held-basis"];
  const response = await route.fetch({
    headers,
    ...(postData === undefined ? {} : { postData }),
  });
  return { response, body: (await response.json()) as T };
}

/** Intercept matching requests on `page` in arrival order so the caller can inspect,
 *  fulfill, or release each route individually. */
export async function holdMatching(
  page: Page,
  match: (request: Request) => boolean,
  pattern: string = "**/api/event",
) {
  const queued: Route[] = [];
  const waiters: Array<(route: Route) => void> = [];
  const disposable = await page.route(pattern, (route) => {
    if (!match(route.request())) return route.continue();
    const wake = waiters.shift();
    if (wake) wake(route);
    else queued.push(route);
  });
  return {
    get pending(): number {
      return queued.length;
    },
    next(): Promise<Route> {
      const ready = queued.shift();
      return ready
        ? Promise.resolve(ready)
        : new Promise<Route>((resolve) => {
            waiters.push(resolve);
          });
    },
    async release(): Promise<void> {
      if (!page.isClosed()) await disposable.dispose().catch(() => {});
      for (const route of queued.splice(0)) {
        await route.continue().catch(() => {});
      }
    },
  };
}

/** Drag and release a real pointer selection from `start` to `end`. The start point is
 *  floored because a fractional start across a glyph caret boundary drops the selection. */
export async function select(
  page: Page,
  start: readonly [number, number],
  end: readonly [number, number],
  steps: number = 8,
): Promise<void> {
  await page.mouse.move(Math.floor(start[0]), Math.floor(start[1]));
  await page.mouse.down();
  await page.mouse.move(end[0], end[1], { steps });
  await page.mouse.up();
}

export interface WordBox {
  readonly x: number;
  readonly right: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Bounding box of the first drawn occurrence of `word` inside `locator` (walking its
 *  open shadow root when present and skipping `<style>` text). */
export function wordBox(locator: Locator, word: string): Promise<WordBox> {
  return locator.evaluate((node, sought: string) => {
    const root = node instanceof Element ? (node.shadowRoot ?? node) : node;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let current = walker.nextNode(); current; current = walker.nextNode()) {
      const text = current as Text;
      if (text.parentElement?.localName === "style") continue;
      const start = text.data.indexOf(sought);
      if (start < 0) continue;
      range.setStart(text, start);
      range.setEnd(text, start + sought.length);
      const box = range.getBoundingClientRect();
      if (box.width) {
        return {
          x: box.left,
          right: box.right,
          y: box.top,
          width: box.width,
          height: box.height,
        };
      }
    }
    throw new Error(`no drawn ${sought}`);
  }, word);
}

/** Center coordinates of the first drawn occurrence of `word` inside `locator`. */
export async function wordPoint(
  locator: Locator,
  word: string,
): Promise<{ readonly x: number; readonly y: number }> {
  const box = await wordBox(locator, word);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Grant clipboard read/write permissions on Chromium; Firefox allows async clipboard via
 *  `FIREFOX_PREFS` and rejects Chromium's permission names. */
export async function allowClipboard(context: BrowserContext): Promise<void> {
  if (context.browser()?.browserType().name() === "chromium") {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  }
}

/** Press `control`, or run `press`, wait for `control` to hear the copy settle, and
 *  read the clipboard. */
export async function copiedText(
  control: Locator,
  press: () => Promise<void> = () => control.click(),
): Promise<string> {
  await copyOutcomesInPage.call("hear", control);
  await press();
  await copyOutcomesInPage.waitFor("count", control.page());
  return control.page().evaluate(() => navigator.clipboard.readText());
}

/** Navigate a watched `page` to `url` and wait until it states readiness. */
export async function openPage(page: Page, url: string): Promise<Page> {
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

export async function readTraffic(target: ReadyTarget): Promise<TrafficReading> {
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
      const handle = await target.waitForFunction(
        `was => { const read = ${READ_TRAFFIC_SOURCE.replace(/;$/, "")}; return read().painted !== was; }`,
        reading.painted,
        { timeout: remaining },
      );
      await handle.dispose();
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
    const handle = await page.waitForFunction(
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
    await handle.dispose();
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

const ICON = ".lf-fp-icon";
const PANEL = ".lf-floating-panel";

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

/** Press a draft's toolbar control as a pointer reaches it: hover into view so the
 *  toolbar becomes interactive, then click. */
export async function pressDraftControl(
  scope: Page | Locator,
  key: "edit" | "save" | "cancel" | "retry",
  draftId: string,
): Promise<void> {
  const page = "mainFrame" in scope ? scope : scope.page();
  const control = draftControl(scope, key, draftId);
  await control.scrollIntoViewIfNeeded();
  const box = await control.boundingBox();
  if (!box) throw new Error(`draft control ${key} for ${draftId} has no bounding box`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(scope.locator(`lf-draft[id="${draftId}"] .lf-draft-tools`)).toHaveCSS(
    "pointer-events",
    "auto",
  );
  await control.click();
}

/** Return commands available where focus stands after pending repaints settle. */
export async function availableCommands(page: Page): Promise<Record<string, string[]>> {
  await rendered(page);
  return keyboardInPage.call("availableCommands", page);
}

export async function panelSettled(
  page: Page,
  open: boolean = true,
  view: string | null = null,
): Promise<void> {
  await panelMotionInPage.waitFor("settled", page, [open, view], {
    polling: PROBE_POLL_MS,
  });
}

/** Presses with a finger rather than the mouse. Press a whole journey the same way: Chromium
 * counts taps without the mouse's clicks between them, so a tap can read as a second one. */
type PressOptions = { readonly touch?: boolean };

export async function pressVisible(
  page: Page,
  control: Locator,
  options?: PressOptions,
): Promise<void> {
  await expect(control).toBeInViewport();
  const box = await control.boundingBox();
  if (!box) throw new Error("control has no bounding box");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (options?.touch) {
    await page.touchscreen.tap(x, y);
  } else {
    await page.mouse.click(x, y);
  }
}

async function pressPanelTarget(
  page: Page,
  control: Locator,
  options?: PressOptions,
): Promise<void> {
  if ((await page.locator(PANEL).getAttribute("data-lf-open")) !== null) {
    await panelSettled(page);
    await control.scrollIntoViewIfNeeded();
  }
  await pressVisible(page, control, options);
}

/** Open the tabbed floating panel if closed and return the tab button `name`. */
export async function panelTab(
  page: Page,
  name: "Menu" | "Questions" | "Threads",
  options?: PressOptions,
): Promise<Locator> {
  await rendered(page, ["updatesSettled"]);
  const host = page.locator(PANEL);
  const open = await host.getAttribute("data-lf-open");
  if (open !== "menu" && open !== "work-list" && open !== "threads") {
    const icon = page.locator(ICON);
    await pressPanelTarget(page, icon, options);
    if ((await host.getAttribute("data-lf-open")) === null) {
      await pressPanelTarget(page, icon, options);
    }
  }
  return page
    .locator(".lf-fp-controls .lf-fp-filters button")
    .filter({ hasText: name });
}

/** Open the Leaf menu by pointer (or touch tap) and return its view once settled. */
export async function panelMenu(page: Page, options?: PressOptions): Promise<Locator> {
  const menu = page.locator(panelView("menu"));
  if ((await page.locator(PANEL).getAttribute("data-lf-open")) !== "menu") {
    const back = page
      .locator(".lf-fp-head")
      .getByRole("button", { name: "Back to Menu", exact: true });
    const target =
      (await back.count()) > 0 ? back : await panelTab(page, "Menu", options);
    await pressPanelTarget(page, target, options);
  }
  await menu.waitFor();
  await panelSettled(page, true, "menu");
  return menu;
}

/** Read the floating panel's persisted `lf-chrome-rest` cookie preference. */
export function preferredRest(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const c = document.cookie.split("; ").find((s) => s.startsWith("lf-chrome-rest="));
    return c ? (JSON.parse(decodeURIComponent(c.slice(15))) as string) : null;
  });
}

/** Open the Leaf menu (and optional submenu `at`) and return its visible control row `key`. */
export async function panelControl(
  page: Page,
  key: string,
  at?: "annotate" | "navigate",
  options?: PressOptions,
): Promise<Locator> {
  const menu = await panelMenu(page, options);
  let scope = menu;
  if (at !== undefined) {
    await pressVisible(
      page,
      menu.locator(`.lf-fp-item[data-lf-row="group:${at}"]`),
      options,
    );
    await panelSettled(page, true, "group");
    scope = page.locator(panelView("group"));
  }
  const control = scope.locator(`.lf-fp-item[data-lf-row="${key}"]`);
  await expect(control).toBeVisible();
  return control;
}

/** Wait until `pane`'s body overflows as `"bounded"` or `"flow"`. */
export async function paneScrollBehavior(
  pane: Locator,
  behavior: "bounded" | "flow",
): Promise<void> {
  await expect
    .poll(() =>
      pane.evaluate((node) => {
        const body = [...node.children].find((c) => !c.matches("header, footer"));
        if (!body) return null;
        return /auto|scroll/.test(getComputedStyle(body).overflowY)
          ? "bounded"
          : "flow";
      }),
    )
    .toBe(behavior);
}

/** Return the go-to hint code drawn for `(kind, target, marginEntry?)`. */
export async function addressCode(
  page: Page,
  kind: string,
  target: string,
  marginEntry?: string,
): Promise<string> {
  const selector = await page.evaluate(
    (pairs) =>
      ".lf-go-to-hints .lf-go-to-hint[data-lf-hint-code]" +
      pairs.map(([k, v]) => `[${k}="${CSS.escape(v)}"]`).join(""),
    [
      ["data-lf-go-to-kind", kind],
      ["data-lf-go-to-target", target],
      ...(marginEntry ? [["data-lf-go-to-margin-entry", marginEntry]] : []),
    ] as [string, string][],
  );
  const chip = page.locator(selector);
  await expect(chip).toHaveCount(1);
  const code = await chip.getAttribute("data-lf-hint-code");
  if (!code) throw new Error(`missing data-lf-hint-code on ${selector}`);
  return code;
}

/** Put the Leaf menu away by pressing the icon and wait until no view stands. */
export async function closePanelMenu(page: Page): Promise<void> {
  await pressVisible(page, page.locator(ICON));
  await panelSettled(page, false);
}

/** Wait until the floating panel's passing-words seat includes (or excludes) `words`. */
export async function expectPanelSays(
  page: Page,
  words: string,
  says = true,
): Promise<void> {
  await panelSeatInPage.waitFor("says", page, [words, says], {
    polling: PROBE_POLL_MS,
  });
}

/** Open Versions through `g V` and return its settled view. */
export async function goToVersions(page: Page): Promise<Locator> {
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+V");
  await panelSettled(page, true, "versions");
  return page.locator(panelView("versions"));
}

/** Mark what changed since `version`, or since the previous version, through Versions. */
export async function compareWith(page: Page, version?: number): Promise<void> {
  const versions = await goToVersions(page);
  const press =
    version === undefined
      ? versions.locator(".lf-fp-compare").first()
      : versions.getByRole("button", {
          name: new RegExp(`\\b(?:Compare with|Hide changes since) v${version}( |,|$)`),
        });
  await press.click();
}

/** The bars a comparison stands beside the blocks that changed, but for those in a gap
 *  where blocks were taken out. One stands while its block is near the window. */
export const changeBars = (page: Page) =>
  page.locator(".lf-change-bar:not([data-lf-gap])");

/** The bar beside the changed block whose id is `id`. */
export const changeBar = (page: Page, id: string) =>
  page.locator(`.lf-change-bar:not([data-lf-gap])[data-lf-for="${id}"]`);

/** The ids of the blocks with a bar beside them, sorted, "" for one with no id. */
export const barredIds = (page: Page) =>
  changeBars(page).evaluateAll((bars) =>
    bars.map((bar) => bar.getAttribute("data-lf-for") ?? "").sort(),
  );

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

/** Advance a page whose fake clock is installed (`page.clock.install()`) past tooltip
 *  open/leave delays and wait for pending repaints before and after. */
export async function dwelt(page: Page): Promise<void> {
  await rendered(page);
  await page.clock.runFor(REST_MS + LEAVE_MS);
  await rendered(page);
}

/** Step onto `target` with Tab/Shift+Tab so keyboard focus modality and tooltips fire
 *  in every engine. */
export async function tabOnto(target: Locator): Promise<void> {
  const page = target.page();
  await target.focus();
  await landingInPage.call("landOn", target);
  let back = "Tab";
  await page.keyboard.press("Shift+Tab");
  if (await page.evaluate(() => document.activeElement === document.body)) {
    await target.focus();
    back = "Shift+Tab";
    await page.keyboard.press("Tab");
  }
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press(back);
    if (
      await target.evaluate(
        (node) => (node.getRootNode() as Document | ShadowRoot).activeElement === node,
      )
    ) {
      break;
    }
  }
  await expect(target).toBeFocused();
}

/** Dismiss a standing tooltip/preview with Escape and wait for close-request sync. */
export async function putPreviewAway(page: Page): Promise<void> {
  const preview = page.locator(PREVIEW);
  await expect(preview).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await rendered(page);
}

/** Read a control's tooltip/preview lines via pointer hover or keyboard Tab arrival. */
export async function previewParts(
  target: Locator,
  route: "pointer" | "focus" = "pointer",
): Promise<string[]> {
  const page = target.page();
  const tip = page.locator(PREVIEW);
  if (route === "focus") {
    await tabOnto(target);
  } else {
    await page.mouse.move(2, 2);
    await target.hover();
  }
  await expect(tip).toBeVisible();
  const parts = (await page.locator(PREVIEW_LINES).allTextContents()).filter(Boolean);
  if (route === "pointer") {
    await page.mouse.move(2, 2);
    await expect(tip).toHaveCount(0);
  }
  return parts;
}

const PROBE_ROUTE = "/probes/index.js";

/** Invoke one named export from Leaf's served browser probe module
 *  (`server/render/render-probes/index.js`). */
export async function evaluateProbe<T>(
  target: ReadyTarget,
  name: string,
  ...args: readonly unknown[]
): Promise<T> {
  let loaded = await target.evaluate(
    (route: string) => globalThis.__leafRenderDriver?.load(route) ?? null,
    PROBE_ROUTE,
  );
  if (loaded === null) {
    await ensureRenderDriver(target);
    loaded = await target.evaluate(
      (route: string) => globalThis.__leafRenderDriver?.load(route) ?? null,
      PROBE_ROUTE,
    );
  }
  if (!loaded) {
    const handle = await target.waitForFunction(
      (route: string) => {
        try {
          return globalThis.__leafRenderDriver.load(route);
        } catch {
          return true;
        }
      },
      PROBE_ROUTE,
      { polling: PROBE_POLL_MS, timeout: SERVED_TIMEOUT_MS },
    );
    await handle.dispose();
    await target.evaluate(
      (route: string) => globalThis.__leafRenderDriver.load(route),
      PROBE_ROUTE,
    );
  }
  return (await target.evaluate(
    (request: { readonly name: string; args: unknown[] }) =>
      globalThis.__leafRenderDriver.call(request),
    { name, args: [...args] },
  )) as T;
}

/** How far the page scrolls sideways, as the render check reads it (`rootOverflow`
 *  in `server/render/render-probes/layout.js`). */
export function rootOverflow(page: Page): Promise<number> {
  return evaluateProbe<number>(page, "rootOverflow");
}

/** Simulate Android's back gesture (an Escape keydown bypassing page listeners so the
 *  browser's `CloseWatcher` handles it). */
export async function backGesture(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            addEventListener(
              "keydown",
              (event) => {
                if (event.key === "Escape") event.stopImmediatePropagation();
              },
              { capture: true, once: true },
            );
            resolve();
          }),
        ),
      ),
  );
  await page.keyboard.press("Escape");
}

/** Hold `requestAnimationFrame` and `performance.now` while `body` runs, exposing a
 *  deterministic `step(frames)` stepper that advances 1/60s per frame, and restoring
 *  real frames on exit. */
export async function heldFrames<T>(
  page: Page,
  body: (step: (frames?: number) => Promise<void>) => Promise<T>,
): Promise<T> {
  await page.evaluate(() => {
    const frame = requestAnimationFrame.bind(window);
    const cancel = cancelAnimationFrame.bind(window);
    let clock = performance.now();
    const held = new Map<number, FrameRequestCallback>();
    let handle = 1e6;
    const perf = performance as Performance & { now: () => number };
    const origNow = perf.now.bind(perf);
    perf.now = () => clock;
    window.requestAnimationFrame = (callback) => {
      held.set(++handle, callback);
      return handle;
    };
    window.cancelAnimationFrame = (id) => {
      held.delete(id);
    };
    Object.assign(window, {
      __lfStepFrame: () =>
        new Promise<void>((resolve) =>
          frame(() => {
            clock += 1000 / 60;
            const due = [...held.values()];
            held.clear();
            for (const callback of due) {
              try {
                callback(clock);
              } catch (error) {
                reportError(error);
              }
            }
            resolve();
          }),
        ),
      __lfReleaseFrames: () => {
        perf.now = origNow;
        window.requestAnimationFrame = frame;
        window.cancelAnimationFrame = cancel;
        for (const callback of held.values()) frame(callback);
        held.clear();
      },
    });
  });
  try {
    return await body(async (frames: number = 1) => {
      await page.evaluate(async (count: number) => {
        const win = window as Window & { __lfStepFrame?: () => Promise<void> };
        for (let i = 0; i < count; i += 1) {
          await win.__lfStepFrame?.();
        }
      }, frames);
    });
  } finally {
    if (!page.isClosed()) {
      await page.evaluate(() => {
        const win = window as Window & { __lfReleaseFrames?: () => void };
        win.__lfReleaseFrames?.();
      });
    }
  }
}

/** The document `iframe` holds now. */
export async function contentFrameOf(iframe: Locator): Promise<Frame> {
  const handle = await iframe.elementHandle();
  try {
    const frame = await handle.contentFrame();
    if (!frame) throw new Error("iframe has no contentFrame");
    return frame;
  } finally {
    await handle.dispose();
  }
}

interface LiveRegionWindow extends Window {
  __lfLiveRegionChanges?: string[];
}

/** Record every mutation of `.lf-live` from now on and return a reader for the
 *  collected announcements. */
export async function observeLiveRegion(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const live = document.querySelector(".lf-live");
    if (!live) throw new Error("missing .lf-live");
    const changes: string[] = [];
    (window as LiveRegionWindow).__lfLiveRegionChanges = changes;
    new MutationObserver(() => {
      changes.push(live.textContent ?? "");
    }).observe(live, { childList: true, characterData: true, subtree: true });
  });
  return () =>
    page.evaluate(() => (window as LiveRegionWindow).__lfLiveRegionChanges ?? []);
}
