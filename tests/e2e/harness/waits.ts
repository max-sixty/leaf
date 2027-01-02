/** Traffic round-trip, layout and panel/UI interaction waits, beside the readiness
 *  driver's own (`server/render/readiness.ts`) as these specs call them. */
import path from "node:path";
import type * as Checks from "/runtime/check-api.js";
import {
  type APIResponse,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  expect,
  type Frame,
  type Locator,
  type Page,
  type Request,
  type Route,
} from "playwright/test";
import type { ServedState } from "../../../browser/types/contract.ts";
import type * as LayoutPasses from "../../../dev/in_page/layout_passes.ts";
import type * as PanelStatus from "../../../dev/in_page/panel_status.ts";
import type * as CopyOutcomes from "../../in_page/copy_outcomes.ts";
import type * as Keyboard from "../../in_page/keyboard.ts";
import type * as Landing from "../../in_page/landing.ts";
import type * as PanelMotion from "../../in_page/panel_motion.ts";
import * as readiness from "../../../server/render/readiness.ts";
import {
  evaluateProbe,
  type HeldServerState,
  oneFrame,
  type ProbeTarget,
  type ReadinessOptions,
} from "../../../server/render/readiness.ts";
import { inPage, readStrippedTs } from "./in-page.ts";
import {
  openMenu,
  openPanel,
  PANEL,
  PANEL_ICON,
  panelTabButton,
  panelView,
  scrollSettled,
} from "./panel.ts";
import {
  HANDOVER_DEADLINE_MS,
  PROBE_POLL_MS,
  REPO_ROOT,
  SERVED_TIMEOUT_MS,
} from "./session.ts";
import { confirmingResizeNotices } from "./watches.ts";

export { evaluateProbe, oneFrame, PANEL, panelTabButton, panelView, scrollSettled };

const READ_TRAFFIC_SOURCE = readStrippedTs(
  path.join(REPO_ROOT, "tests", "in_page", "traffic.ts"),
).trim();

const layoutPassesInPage = inPage<typeof LayoutPasses>("dev/in_page/layout_passes.js");
const copyOutcomesInPage = inPage<typeof CopyOutcomes>(
  "tests/in_page/copy_outcomes.js",
);
const keyboardInPage = inPage<typeof Keyboard>("tests/in_page/keyboard.js");
const landingInPage = inPage<typeof Landing>("tests/in_page/landing.js");
const panelMotionInPage = inPage<typeof PanelMotion>("tests/in_page/panel_motion.js");
const panelSeatInPage = inPage<typeof PanelStatus>("dev/in_page/panel_status.js");

export const PREVIEW = ".lf-preview";
const PREVIEW_LINES = `${PREVIEW} :is(.lf-preview-word, .lf-preview-detail)`;

export const REST_MS = 600;
const LEAVE_MS = 300;

interface WatchGlobals extends Window {
  lfInputRenderingOpen?: () => boolean;
  lfShiftsConnected?: () => Promise<void> | void;
}

export const rendered = (
  target: ProbeTarget,
  facts?: readonly string[],
): Promise<void> => readiness.rendered(target, { facts });

export const waitUntilReady = (
  target: ProbeTarget,
  held?: HeldServerState | null,
  options?: Pick<ReadinessOptions, "timeoutMs" | "through">,
): Promise<void> =>
  readiness.waitUntilReady(target, held, {
    timeoutMs: options?.timeoutMs,
    through: options?.through ?? (held ? "state" : undefined),
  });

/** Wait until `page` has taken in everything the server now holds.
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
    const body = (await answer.json()) as ServedState;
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

/** Take the signal from `page`, now and in each document it loads: a fetch of an address
 *  holding `under` fails as it does with no network. The returned function brings the
 *  signal back. The page's own `fetch` fails, since a route can't keep an event from the
 *  server as its page closes: the browser then lets go of what the route was still to
 *  refuse, and a `keepalive` request, as Leaf's events are, outlives the page. */
export async function loseSignal(
  page: Page,
  under: string = "/api/",
): Promise<() => Promise<void>> {
  const lose = (under: string) => {
    const win = window as SignalWindow;
    const fetch = window.fetch;
    win.lfSignalBack = () => (window.fetch = fetch);
    window.fetch = (input, init) =>
      new Request(input, init).url.includes(under)
        ? Promise.reject(new TypeError("no signal"))
        : fetch.call(window, input, init);
  };
  const later = await page.addInitScript(lose, under);
  await page.evaluate(lose, under);
  return async () => {
    await later.dispose();
    await page.evaluate(() => (window as SignalWindow).lfSignalBack?.());
  };
}

interface SignalWindow extends Window {
  lfSignalBack?: () => void;
}

/** Fetch a held state read, or a held event with the state its answer carries, as a
 *  whole reading, where the page's own request asks for a patch against the reading it
 *  holds (`leaf-state-key`). `postData` replaces the request's body. */
export async function fetchWholeState<T = ServedState>(
  route: Route,
  postData?: string,
): Promise<{ response: APIResponse; body: T }> {
  const headers = { ...route.request().headers() };
  delete headers["leaf-state-key"];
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
  const disposable = await page.route(pattern, async (route) => {
    if (!match(route.request())) {
      await route.continue();
      return;
    }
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

/** Let a test read the clipboard. Firefox allows it through `FIREFOX_PREFS` and rejects
 *  the others' permission names, and WebKit has none for writing. */
export async function allowClipboard(context: BrowserContext): Promise<void> {
  const engine = context.browser()?.browserType().name();
  if (engine === "firefox") return;
  await context.grantPermissions(
    engine === "webkit" ? ["clipboard-read"] : ["clipboard-read", "clipboard-write"],
  );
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

/** Open a watched page in a fresh context kept alive until test teardown drains watches. */
export async function openNewPage(
  browser: Browser,
  url: string,
  options?: BrowserContextOptions,
): Promise<Page> {
  return openPage(await browser.newPage(options), url);
}

/** Open a watched touch/phone page (default 390×844) in a fresh context. */
export async function openTouchPage(
  browser: Browser,
  url: string,
  options?: {
    readonly width?: number;
    readonly height?: number;
    readonly isMobile?: boolean;
  },
): Promise<Page> {
  const page = await browser.newPage({
    viewport: { width: options?.width ?? 390, height: options?.height ?? 844 },
    hasTouch: true,
    ...(options?.isMobile ? { isMobile: true } : {}),
  });
  return openPage(page, url);
}

interface TrafficReading extends Checks.TrafficLedger {
  readonly painted: string | null;
  readonly answered: boolean;
  readonly heardBack: boolean;
  readonly words: string;
}

const EVAL_TRAFFIC = `(${READ_TRAFFIC_SOURCE.replace(/;$/, "")})()`;

export async function readTraffic(target: ProbeTarget): Promise<TrafficReading> {
  return (await target.evaluate(EVAL_TRAFFIC)) as TrafficReading;
}

async function waitTraffic(
  target: ProbeTarget,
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
export async function roundTrip(target: ProbeTarget): Promise<void> {
  await waitTraffic(target, (traffic) => traffic.heardBack, "heard back what it sent");
}

/** Run `action`, waiting for its event to enter the wire and complete its round trip. */
export async function sending<T>(
  target: ProbeTarget,
  what: string,
  action: () => Promise<T>,
): Promise<T> {
  const before = (await readTraffic(target)).sends;
  const result = await action();
  await waitTraffic(target, (traffic) => traffic.sends > before, `sent ${what}`);
  await roundTrip(target);
  return result;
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

/** Open the tabbed floating panel if closed and return the tab button `name` once the
 *  panel has settled. While the opening motion runs, the tab already stands at its final
 *  box but the growing card still clips it, so a press there lands on the page beneath. */
export async function panelTab(
  page: Page,
  name: "Menu" | "Questions" | "Tasks" | "Threads",
  options?: PressOptions,
): Promise<Locator> {
  await openPanel(page, (control) => pressPanelTarget(page, control, options));
  await panelSettled(page);
  return panelTabButton(page, name);
}

/** Open the Leaf menu by pointer (or touch tap) and return its view once settled. */
export async function panelMenu(page: Page, options?: PressOptions): Promise<Locator> {
  const menu = await openMenu(page, (control) =>
    pressPanelTarget(page, control, options),
  );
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

/** Open Versions over the Leaf menu and return its settled view. */
export async function panelVersions(
  page: Page,
  options?: PressOptions,
): Promise<Locator> {
  const row = await panelControl(page, "versions", options);
  // A short window's menu scrolls to it.
  await row.scrollIntoViewIfNeeded();
  await pressVisible(page, row, options);
  await panelSettled(page, true, "versions");
  return page.locator(panelView("versions"));
}

/** Open the Leaf menu and return its visible control `key`, a row or a tool. */
export async function panelControl(
  page: Page,
  key: string,
  options?: PressOptions,
): Promise<Locator> {
  const menu = await panelMenu(page, options);
  const control = menu.locator(`.lf-fp-item[data-lf-row="${key}"]`);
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
  await pressVisible(page, page.locator(PANEL_ICON));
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

/** Mark what changed since `version`, or since the previous version, through Versions,
 *  and put the list away. */
export async function compareWith(page: Page, version?: number): Promise<void> {
  const versions = await goToVersions(page);
  const press =
    version === undefined
      ? versions.locator(".lf-fp-compare").first()
      : versions.getByRole("button", {
          name: new RegExp(`\\b(?:Compare with|Hide changes since) v${version}( |,|$)`),
        });
  await press.click();
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+V");
  await panelSettled(page, false);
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

/** Advance a page whose fake clock is installed (`page.clock.install()`) past tooltip
 *  open/leave delays and wait for pending repaints before and after. */
export async function dwelt(page: Page): Promise<void> {
  await rendered(page);
  await page.clock.runFor(REST_MS + LEAVE_MS);
  await rendered(page);
}

/** The key that steps to the next control. Under Playwright, WebKit on a Mac leaves
 *  buttons out of Tab's order, and Option+Tab reaches every control. */
export const nextControl = (browserName: string): string =>
  browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";

/** Step onto `target` with Tab/Shift+Tab so keyboard focus modality and tooltips fire
 *  in every engine. */
export async function tabOnto(target: Locator): Promise<void> {
  const page = target.page();
  const forward = nextControl(page.context().browser()?.browserType().name() ?? "");
  const backward = `Shift+${forward}`;
  await target.focus();
  await landingInPage.call("landOn", target);
  let back = forward;
  await page.keyboard.press(backward);
  if (await page.evaluate(() => document.activeElement === document.body)) {
    await target.focus();
    back = backward;
    await page.keyboard.press(forward);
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
  await rendered(page);
  await expect(target).toBeFocused();
}

/** The document a reload that Leaf makes brings. Leaf marks the page's address just before
 *  it asks for one, which a bare `waitForNavigation` takes for the reload itself. */
export const reloadedByLeaf = (
  page: Page,
  waitUntil: "commit" | "load" = "load",
): Promise<unknown> =>
  page.waitForNavigation({
    url: (at) => !at.searchParams.has("_leaf-reload"),
    waitUntil,
  });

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

/** How far the page scrolls sideways, as the render check reads it (`rootOverflow`
 *  in `server/render/render-probes/layout.ts`). */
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
      changes.push((live.textContent ?? "").trim());
    }).observe(live, { childList: true, characterData: true, subtree: true });
  });
  return () =>
    page.evaluate(() => (window as LiveRegionWindow).__lfLiveRegionChanges ?? []);
}

/** Assert `|actual - expected| <= tolerance`. */
export function expectNear(
  actual: number,
  expected: number,
  tolerance: number,
  detail?: unknown,
): void {
  const msg =
    detail === undefined
      ? `${actual} vs ${expected}`
      : typeof detail === "string"
        ? detail
        : JSON.stringify(detail);
  expect(Math.abs(actual - expected), msg).toBeLessThanOrEqual(tolerance);
}

/** Assert each numeric field of `expected` matches `actual` within `tolerance`. */
export function expectNearObject<T extends { [K in keyof T]: number }>(
  actual: T,
  expected: T,
  tolerance = 1,
): void {
  for (const key of Object.keys(expected) as (keyof T)[]) {
    expectNear(actual[key], expected[key], tolerance, { key, expected, actual });
  }
}

/** Assert `actual` and `expected` have the same length and each element matches within `tolerance`. */
export function expectNearArray(
  actual: readonly number[],
  expected: readonly number[],
  tolerance: number,
  detail?: unknown,
): void {
  expect(actual.length, detail === undefined ? undefined : String(detail)).toBe(
    expected.length,
  );
  for (let i = 0; i < expected.length; i += 1) {
    expectNear(
      actual[i]!,
      expected[i]!,
      tolerance,
      typeof detail === "string" ? `${detail}[${i}]` : (detail ?? { actual, expected }),
    );
  }
}

/** Pause every finite document-timeline `Element.animate` motion at t=0 and record it
 *  on `window.__lfHeld` (dropping finished motions) so tests can inspect or step it. */
export const HOLD_MOTION = `(() => {
  window.__lfHeld = [];
  if (!window.__lfAnimate) window.__lfAnimate = Element.prototype.animate;
  const inner = window.__lfAnimate;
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

export interface HeldMotionWindow extends Window {
  __lfHeld?: Animation[];
  __lfAnimate?: typeof Element.prototype.animate;
}

export const holdMotion = (page: Page): Promise<void> => page.evaluate(HOLD_MOTION);

export const releaseMotion = (
  page: Page,
  mode: "play" | "finish" = "play",
): Promise<void> =>
  page.evaluate((action) => {
    const win = window as HeldMotionWindow;
    if (win.__lfAnimate) {
      Element.prototype.animate = win.__lfAnimate;
      delete win.__lfAnimate;
    }
    for (const animation of win.__lfHeld?.splice(0) ?? []) {
      if (action === "finish") {
        if (animation.playState !== "idle") animation.finish();
      } else {
        animation.play();
      }
    }
  }, mode);

/** Wait past the browser's double-click window so a later click starts a fresh press. */
export async function pastADoublePress(page: Page): Promise<void> {
  const at = await page.evaluate(() => performance.now());
  const handle = await page.waitForFunction(
    (started: number) => performance.now() - started > 700,
    at,
  );
  await handle.dispose();
}

/** Wait until either a `lf-pending` CSS highlight or `[data-lf-mark~=pending]` stands. */
export async function waitForPendingMark(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      (CSS.highlights.get("lf-pending")?.size ?? 0) > 0 ||
      document.querySelector("[data-lf-mark~=pending]") !== null,
  );
}

/** Assert whether Design mode's legend boxes are attached. */
export async function expectDesignMode(page: Page, on = true): Promise<void> {
  const legend = page.locator(".lf-legend-box");
  if (on) await expect(legend.first()).toBeAttached();
  else await expect(legend).toHaveCount(0);
}

/** Assert each badge's `data-lf-key-face` matches `keys` (empty string = absent). */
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

/** Assert the floating panel icon's unread-news dot state. */
export async function expectNews(target: Page | Frame, news = true): Promise<void> {
  const dot = target.locator(".lf-fp-news-dot");
  if (news) await expect(dot).toHaveAttribute("data-lf-shown", "");
  else await expect(dot).not.toHaveAttribute("data-lf-shown", "");
}
