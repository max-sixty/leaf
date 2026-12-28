/** Whole-page journey readings: stillness at rest, scrolling, surface round-trips,
 *  resize continuity, typed boxes, unshown context keys, held scrollers, syntax contrast,
 *  axe accessibility, Tab stops and their rings, cascade order, coarse-pointer aims, print styling, arrival
 *  transitions, and reader state. */
import fs from "node:fs";
import path from "node:path";
import axe from "axe-core";
import { diffArrays } from "diff";
import {
  type Browser,
  type CDPSession,
  type ElementHandle,
  expect,
  type Frame,
  type Locator,
  type Page,
} from "playwright/test";
import type * as FocusRings from "../../../dev/leaf_dev/in_page/focus_rings.ts";
import type * as Aims from "../../in_page/aims.ts";
import type * as Focus from "../../in_page/focus.ts";
import type * as Keyboard from "../../in_page/keyboard.ts";
import type * as Reader from "../../in_page/reader.ts";
import type * as RenderCheck from "../../in_page/render_check.ts";
import type * as RenderControls from "../../in_page/render_controls.ts";
import type * as RenderedWords from "../../in_page/rendered_words.ts";
import type * as Rest from "../../in_page/rest.ts";
import type * as RestoreCases from "../../in_page/restore_cases.ts";
import type * as ThreadReading from "../../in_page/thread_reading.ts";
import type * as WidgetAudit from "../../in_page/widget_audit.ts";
import { startNearWorkProbe, waitUntilReadyProbe } from "../browser/check/helpers.ts";
import { pageAtRest } from "../browser/navigation/helpers.ts";
import { openDevtools } from "../harness/actions.ts";
import { inPage } from "../harness/in-page.ts";
import { ringsDrawn } from "../harness/rings.ts";
import { REPO_ROOT, SERVED_TIMEOUT_MS } from "../harness/session.ts";
import {
  evaluateProbe,
  oneFrame,
  openPage,
  rendered,
  resized,
  scrollSettled,
  waitUntilReady,
} from "../harness/waits.ts";
import {
  clearResizeNotices,
  confirmingResizeNotices,
  ignoringResizeNotices,
} from "../harness/watches.ts";

const aimsInPage = inPage<typeof Aims>("tests/in_page/aims.js");
const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");
const focusRingsInPage = inPage<typeof FocusRings>(
  "dev/leaf_dev/in_page/focus_rings.js",
);
const keyboardInPage = inPage<typeof Keyboard>("tests/in_page/keyboard.js");
const readerInPage = inPage<typeof Reader>("tests/in_page/reader.js");
const renderCheckInPage = inPage<typeof RenderCheck>("tests/in_page/render_check.js");
const renderControlsInPage = inPage<typeof RenderControls>(
  "tests/in_page/render_controls.js",
);
const renderedWords = inPage<typeof RenderedWords>("tests/in_page/rendered_words.js");
const restInPage = inPage<typeof Rest>("tests/in_page/rest.js");
const restoreCasesInPage = inPage<typeof RestoreCases>(
  "tests/in_page/restore_cases.js",
);
const threadReadingInPage = inPage<typeof ThreadReading>(
  "tests/in_page/thread_reading.js",
);
const widgetAudit = inPage<typeof WidgetAudit>("tests/in_page/widget_audit.js");

const RENDER_VIEWPORT = { width: 1280, height: 720 };
const WINDOW_ERRORS_SOURCE = path.join(
  REPO_ROOT,
  "server",
  "render",
  "render-probes",
  "init.js",
);

/** From the widest window the corpus is read at down to a phone's, crossing every
 *  breakpoint between them. */
export const RESIZE_PATH = [1200, 1040, 880, 720, 560, 440] as const;

const WIDGET_NAME_RE = new RegExp(
  `^${
    (
      JSON.parse(
        fs.readFileSync(
          path.join(REPO_ROOT, "browser", "runtime", "kernel-registry.json"),
          "utf8",
        ),
      ) as { $names: { widget: string } }
    ).$names.widget
  }$`,
  "u",
);

function ownTags(packageDir: string): string[] {
  const registryPath = path.join(packageDir, "registry.json");
  if (!fs.existsSync(registryPath)) return [];
  const raw = JSON.parse(fs.readFileSync(registryPath, "utf8")) as Record<
    string,
    unknown
  >;
  return Object.keys(raw).filter((key) => WIDGET_NAME_RE.test(key));
}

/** Every widget tag declared by the base layer or a bundled package. */
export const BUNDLED_WIDGET_TAGS: ReadonlySet<string> = new Set(
  [
    path.join(REPO_ROOT, "browser"),
    ...fs
      .readdirSync(path.join(REPO_ROOT, "packages"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(REPO_ROOT, "packages", entry.name))
      .sort(),
  ].flatMap(ownTags),
);

function placed(steps: readonly string[] | null | undefined): string {
  return steps == null ? "a node since removed" : steps.join(" in ");
}

/** Open the page at `url` with reduced motion and a fixed wall-clock date. */
export async function stillPage(
  browser: Browser,
  url: string,
  width = 1200,
): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    reducedMotion: "reduce",
  });
  await context.clock.setFixedTime(Date.now());
  return openPage(await context.newPage(), url);
}

async function isLeafFrame(frame: Frame): Promise<boolean> {
  return frame.evaluate(() =>
    Boolean(
      document.querySelector<HTMLScriptElement>("script[data-lf-entry]")?.lfReadiness,
    ),
  );
}

const REST_SECONDS = 5;

/** Prepare a `stillPage` and its Leaf frames for a reading: rendered, focus released,
 *  pointer off controls, and arrival notices retired. */
async function leftAlone(page: Page): Promise<void> {
  const prepareChildren = async (parent: Frame): Promise<void> => {
    for (const frame of parent.childFrames()) {
      if (await isLeafFrame(frame)) {
        await waitUntilReady(frame);
        const element = await frame.frameElement();
        try {
          if (await element.evaluate((el) => (el as Element).checkVisibility())) {
            await rendered(frame);
          }
        } finally {
          await element.dispose();
        }
      }
      await prepareChildren(frame);
    }
  };

  await rendered(page);
  await prepareChildren(page.mainFrame());
  await focusInPage.call("releaseFocus", page);
  await page.mouse.move(2, 300);
  const deadline = Date.now() + SERVED_TIMEOUT_MS;
  const notice =
    ".lf-floating-panel :is([data-lf-says='notice'], .lf-fp-peek[data-lf-shown])";
  while (true) {
    let anyNotice = false;
    for (const frame of page.frames()) {
      if ((await frame.locator(notice).count()) > 0) {
        anyNotice = true;
        break;
      }
    }
    if (!anyNotice) break;
    if (Date.now() >= deadline) {
      throw new Error("the arrival notice never retired");
    }
    await page.clock.runFor(100);
  }
  await rendered(page);
}

interface WriteRecord {
  readonly type: string;
  readonly attribute?: string | null;
  readonly target: readonly string[] | null;
  readonly key?: string;
  readonly step?: number | null;
}

/** Where a finding stands: nothing for the page's own document, else the frame's path.
 *  Firefox reports "" for a frame that has not yet committed a navigation. */
function frameLabel(page: Page, frame: Frame): string {
  if (frame === page.mainFrame()) return "";
  const url = frame.url();
  return ` in ${URL.canParse(url) ? new URL(url).pathname : "a frame with no address"}`;
}

/** What the page does while nobody touches it, in its own document and each frame it
 *  holds: writes, requested frames, focus moves, and endless animations. */
export async function atRest(page: Page): Promise<string[]> {
  await leftAlone(page);
  const frames = page.frames();
  for (const frame of frames) {
    await restInPage.call("arm", frame);
  }
  await page.clock.runFor(REST_SECONDS * 1000);
  const findings: string[] = [];
  for (const frame of frames) {
    const reading = await restInPage.call("read", frame);
    const where = frameLabel(page, frame);
    const writes = Array.isArray(reading.writes)
      ? (reading.writes as WriteRecord[])
      : [];
    const places = new Set(
      writes.map((w) => `${w.type} ${w.attribute ?? ""} on ${placed(w.target)}`),
    );
    for (const place of [...places].sort()) {
      findings.push(`${place} written at rest${where}`);
    }
    for (const [site, n] of Object.entries(reading.frames ?? {})) {
      findings.push(`a frame asked for ${site} ran ${n} times at rest${where}`);
    }
    if (reading.focus) {
      findings.push(`the focus moved ${reading.focus} times at rest${where}`);
    }
    for (const animation of reading.endless) {
      findings.push(`${animation} runs without end${where}`);
    }
  }
  return findings;
}

function splitLines(text: string): string[] {
  return text === "" ? [] : text.split(/\r?\n/);
}

/** Accessible content, controls, and their rendered boxes, plus focus and caret. */
export async function readerState(page: Page): Promise<string[]> {
  const focused = page.locator(":focus");
  const native = await readerInPage.call("browserState", page);
  const rootLines = splitLines(
    await page.locator(":root").ariaSnapshot({ boxes: true }),
  );
  const focusedSnapshot =
    (await focused.count()) > 0
      ? await focused.last().ariaSnapshot({ boxes: true })
      : "none";
  return [
    ...rootLines,
    `focus: ${focusedSnapshot}`,
    ...native.fields.map((field) => `field: ${JSON.stringify(field)}`),
    ...native.stops.map((stop) => `keyboard stop: ${JSON.stringify(stop)}`),
  ];
}

/** Differences between two `readerState` readings. */
function stateChanges(before: readonly string[], after: readonly string[]): string[] {
  return diffArrays([...before], [...after]).flatMap((part) =>
    part.added
      ? part.value.map((line) => `+${line}`)
      : part.removed
        ? part.value.map((line) => `-${line}`)
        : [],
  );
}

/** Read one named metric from a Chromium CDP metrics map, throwing if absent so a
 *  renamed or omitted metric never silently reads as zero. */
export function readMetric(
  metrics: Readonly<Record<string, number>>,
  name: string,
): number {
  const value = metrics[name];
  if (value === undefined) {
    throw new Error(`Chromium Performance.getMetrics omitted ${name}`);
  }
  return value;
}

/** Read Chromium's renderer performance metrics via CDP while `body` runs. */
export async function withChromiumMetrics<T>(
  page: Page,
  body: (read: () => Promise<Record<string, number>>) => Promise<T>,
): Promise<T> {
  const cdp = await openDevtools(page);
  await cdp.send("Performance.enable");
  const read = async (): Promise<Record<string, number>> => {
    const { metrics } = await cdp.send("Performance.getMetrics");
    return Object.fromEntries(metrics.map((m) => [m.name, m.value]));
  };
  try {
    return await body(read);
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/** DOM node and event-listener counts after a full GC (Chromium CDP). */
async function liveCounts(
  page: Page,
): Promise<{ readonly nodes: number; readonly "event listeners": number }> {
  return withChromiumMetrics(page, async (read) => {
    await page.requestGC();
    const counts = await read();
    return {
      nodes: readMetric(counts, "Nodes"),
      "event listeners": readMetric(counts, "JSEventListeners"),
    };
  });
}

/** The page's longest vertical scroller — the one a reader spends the scroll in. */
async function readingScroller(page: Page): Promise<ElementHandle<Element>> {
  const handle = await page.evaluateHandle(() => {
    const el = [
      ...(document.scrollingElement ? [document.scrollingElement] : []),
      ...document.querySelectorAll("*"),
    ]
      .filter(
        (node) =>
          node === document.scrollingElement ||
          /auto|scroll/.test(getComputedStyle(node).overflowY),
      )
      .sort(
        (a, b) => b.scrollHeight - b.clientHeight - (a.scrollHeight - a.clientHeight),
      )[0];
    if (!el) throw new Error("page holds no reading scroller");
    return el;
  });
  return handle;
}

const SCROLL_PASS = [...Array<number>(8).fill(30), ...Array<number>(8).fill(-30)];

async function scrollWrites(
  page: Page,
  scroller: ElementHandle<Element>,
  steps: readonly number[],
): Promise<WriteRecord[]> {
  await page.mouse.move(2, 300);
  await rendered(page);
  await page.evaluate(() => {
    Object.assign(window, { lfWrites: [], lfWriteStep: null });
  });
  const start = await scroller.evaluate((el) => el.scrollTop);
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]!;
    await scroller.evaluate(
      (el, [idx, delta]) => {
        Object.assign(window, { lfWriteStep: idx });
        el.scrollBy(0, delta);
      },
      [index, step] as const,
    );
    await rendered(page);
  }
  const end = await scroller.evaluate((el) => el.scrollTop);
  // Firefox keeps a scroll offset in 1/60 px, so a fractional start comes back off
  // in the fifth decimal.
  expect(end, "the scroll did not go where its steps lead").toBeCloseTo(
    start + steps.reduce((a, b) => a + b, 0),
    2,
  );
  return page.evaluate(() => {
    const win = window as Window & { lfWrites?: WriteRecord[] | null };
    const found = win.lfWrites ?? [];
    win.lfWrites = null;
    return found;
  });
}

function scrollFollowers(writes: readonly WriteRecord[], frames: number): string[] {
  const places = new Map<string, WriteRecord[]>();
  for (const w of writes) {
    const key = w.key ?? `${w.type}:${w.attribute ?? ""}:${placed(w.target)}`;
    const group = places.get(key) ?? [];
    group.push(w);
    places.set(key, group);
  }
  const found: string[] = [];
  for (const written of places.values()) {
    const first = written[0]!;
    const what = `${first.type} ${first.attribute ?? ""} on ${placed(first.target)}`;
    const steps = new Set(written.map((w) => w.step));
    if (steps.size > Math.max(2, frames / 3)) {
      found.push(`${what} follows the scroll, written on ${steps.size} steps`);
    }
  }
  return found;
}

/** Scrolling writes to the DOM only where the scroll crossed a state boundary. */
export async function scrollFindings(page: Page): Promise<string[]> {
  const scroller = await readingScroller(page);
  try {
    const reach = await scroller.evaluate((s) => s.scrollHeight - s.clientHeight);
    const down = SCROLL_PASS.filter((step) => step > 0).reduce((a, b) => a + b, 0);
    if (reach < 1.5 * down) return [];
    await scroller.evaluate((s, total) => {
      s.scrollTop = Math.round(total / 3);
    }, reach);
    await rendered(page);
    await scrollWrites(page, scroller, SCROLL_PASS);
    return scrollFollowers(
      await scrollWrites(page, scroller, SCROLL_PASS),
      SCROLL_PASS.length,
    );
  } finally {
    await scroller.dispose();
  }
}

/** Whether the page's reading holds an open thread. */
export async function hasOpenThread(page: Page): Promise<boolean> {
  return ((await threadReadingInPage.call("openThreadCount", page)) ?? 0) > 0;
}

const leftToLeaf =
  (key: string, command: string) =>
  async (page: Page): Promise<boolean> => {
    if (await page.evaluate(() => document.activeElement === document.body)) {
      return true;
    }
    const commands = await keyboardInPage.call("availableCommands", page);
    return commands[command]?.includes(key) ?? false;
  };

const SURFACES: readonly {
  readonly name: string;
  readonly keys: readonly string[];
  readonly door?: (page: Page) => Promise<boolean>;
  readonly shown?: (page: Page) => Promise<boolean>;
}[] = [
  { name: "anchored comment box", keys: ["c"] },
  { name: "select mode", keys: ["s"], door: leftToLeaf("s", "select.mode.open") },
  { name: "page search", keys: ["/"] },
  { name: "go-to", keys: ["g"] },
  {
    name: "thread card",
    keys: ["t"],
    door: hasOpenThread,
    shown: async (page) =>
      (await renderCheckInPage.call("focusInThread", page)) !== null,
  },
  { name: "threads view", keys: ["g", "Shift+t"] },
  { name: "questions view", keys: ["g", "Shift+q"] },
  { name: "page map", keys: ["g", "Shift+p"] },
  { name: "versions menu", keys: ["g", "Shift+v"] },
  { name: "draw mode", keys: ["w"], door: leftToLeaf("w", "draw.mode.enter") },
  { name: "design mode", keys: ["l"], door: leftToLeaf("l", "design.mode.enter") },
  { name: "command reference", keys: ["?"] },
];

const UNWIND = 3;
// Three trips after the first: two flaked in CI when a surface's late build added a
// single cached node on trip 2 and stopped, whereas a leak climbs on every trip.
const LEAK_TRIPS = 3;

/** Opening every page-level surface and closing it again leaves the page unchanged,
 *  and with `leaks: true` leaves no monotonically climbing node or listener counts. */
export async function surfaceFindings(
  page: Page,
  options?: { readonly leaks?: boolean },
): Promise<string[]> {
  const leaks = options?.leaks ?? false;
  await leftAlone(page);

  const press = async (keys: readonly string[]) => {
    for (const key of keys) {
      await page.keyboard.press(key);
      await rendered(page);
    }
  };

  const unwind = async () => {
    for (let i = 0; i < UNWIND; i += 1) {
      await page.keyboard.press("Escape");
      await rendered(page);
    }
    return readerState(page);
  };

  const roundTo = async (home: string | null, keys: readonly string[]) => {
    // A page that shows a thread's subject only once asked draws the thread in the panel
    // on one press and on the page on the next, so a full round is twice the threads.
    const limit = home
      ? 2 * ((await threadReadingInPage.call("openThreadCount", page)) ?? 0) + 1
      : 1;
    for (let i = 0; i < limit; i += 1) {
      await press(keys);
      const opened = await renderCheckInPage.call("focusedThread", page);
      const state = await unwind();
      if (home === null || opened === home) return state;
    }
    throw new Error(`${keys.join("+")} never came back to thread ${home}`);
  };

  const settledState = async (reading: readonly string[]) => {
    // Any trip can be the one that shows a thread whole, which reads it.
    const stable = reading.map((line) =>
      line.replace(/(?:, | · )\d+ unread threads?/, ""),
    );
    const liveLines = splitLines(
      await page.locator(".lf-live").ariaSnapshot({ boxes: true }),
    );
    for (const line of liveLines) {
      const idx = stable.findIndex((kept) => kept.trim() === line.trim());
      if (idx !== -1) stable.splice(idx, 1);
    }
    return stable;
  };

  const findings: string[] = [];
  let left = await readerState(page);
  for (const surface of SURFACES) {
    if (surface.door && !(await surface.door(page))) continue;
    await press(surface.keys);
    // On some pages the words Leaf speaks, a moment after a surface opens, are all this
    // reading sees of it.
    const closed = JSON.stringify(left);
    const opened =
      (await expect
        .poll(async () => JSON.stringify(await readerState(page)) !== closed)
        .toBe(true)
        .then(
          () => true,
          () => false,
        )) && (surface.shown ? await surface.shown(page) : true);
    let home = await renderCheckInPage.call("focusedThread", page);
    left = await unwind();
    let first = await settledState(left);
    if (!opened) {
      findings.push(`${surface.keys.join("+")} opened no ${surface.name}`);
      continue;
    }
    const trips: Array<Record<string, number>> = leaks ? [await liveCounts(page)] : [];
    if (home) {
      await press(surface.keys);
      home = await renderCheckInPage.call("focusedThread", page);
      await unwind();
      left = await roundTo(home, surface.keys);
      first = await settledState(left);
    }
    const rounds = leaks ? LEAK_TRIPS : 1;
    for (let i = 0; i < rounds; i += 1) {
      left = await roundTo(home, surface.keys);
      if (leaks) trips.push(await liveCounts(page));
      const changes = stateChanges(first, await settledState(left));
      if (changes.length > 0) {
        findings.push(
          `the ${surface.name} closed again leaving\n${changes.slice(0, 12).join("\n")}`,
        );
        break;
      }
    }
    if (trips.length === LEAK_TRIPS + 1) {
      for (const what of Object.keys(trips[0]!)) {
        const held = trips.map((trip) => trip[what]!);
        const climbing = held.slice(1).every((later, i) => later > held[i]!);
        if (climbing) {
          findings.push(
            `the ${surface.name} leaks ${what}: [${held.join(", ")}] after each round trip`,
          );
        }
      }
    }
  }
  return findings;
}

/** Resizing across `widths` and back returns the same accessible state and scroll
 *  positions at every width. */
export async function resizeFindings(
  page: Page,
  widths: readonly number[],
): Promise<string[]> {
  expect(page.viewportSize()?.width).toBe(widths[0]);

  const atWidth = async (width: number) => {
    await resized(page, width, 900);
    await rendered(page);
    await renderCheckInPage.call("scrollToStart", page);
    await rendered(page);
    const positions = await renderCheckInPage.call("scrollPositions", page);
    const sorted = Object.fromEntries(
      Object.entries(positions).sort(([a], [b]) => a.localeCompare(b)),
    );
    return [
      ...(await readerState(page)),
      `scroll positions: ${JSON.stringify(sorted)}`,
    ];
  };

  await leftAlone(page);
  await startNearWorkProbe(page);
  // A sample can hold its child's growth while visible; this warmup trip releases any
  // held height so the baseline and return trip compare settled layouts at each width.
  await resized(page, widths.at(-1)!, 900);
  await resized(page, widths[0]!, 900);
  const said = new Map<number, string[]>();
  for (const width of widths) {
    said.set(width, await atWidth(width));
  }
  for (const width of widths.slice(0, -1).reverse()) {
    const changes = stateChanges(said.get(width)!, await atWidth(width));
    if (changes.length > 0) {
      await resized(page, widths[0]!, 900);
      return [
        `opened at ${widths[0]}px, taken to ${widths.at(-1)}px and back to ${width}px:\n` +
          changes.slice(0, 12).join("\n"),
      ];
    }
  }
  return [];
}

/** Narrowing an untouched page keeps its initial reading place in the window. The page
 *  is wide again afterwards. */
export async function untouchedResizeFindings(page: Page): Promise<string[]> {
  expect(page.viewportSize()?.width).toBe(RESIZE_PATH[0]);
  await rendered(page);
  if (!(await renderCheckInPage.call("notePlace", page))) return [];
  await resized(page, RESIZE_PATH.at(-1)!, 900);
  await rendered(page);
  const shown = await renderCheckInPage.call("placeShown", page);
  const said = await renderCheckInPage.call("placeWords", page);
  const scrolled = await page.evaluate(() => document.scrollingElement?.scrollTop ?? 0);
  await resized(page, RESIZE_PATH[0], 900);
  if (shown) return [];
  return [
    `opened at ${RESIZE_PATH[0]}px and scrolled by no one, narrowed to ` +
      `${RESIZE_PATH.at(-1)}px: the page scrolled to ${scrolled}px, away from its ` +
      `place (${said})`,
  ];
}

async function focusedWords(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    let at: Element | null = document.activeElement;
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    if (!at?.matches("textarea, input, [contenteditable], leaf-text")) return null;
    return (at as HTMLInputElement & { value?: string }).value ?? at.textContent ?? "";
  });
}

async function shownWords(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    const walk = (root: Document | ShadowRoot) => {
      for (const node of root.querySelectorAll("*")) {
        if (
          node.matches("textarea, input, [contenteditable], leaf-text") &&
          node.checkVisibility({ visibilityProperty: true })
        ) {
          found.push(
            (node as HTMLInputElement & { value?: string }).value ??
              node.textContent ??
              "",
          );
        }
        if (node.shadowRoot) walk(node.shadowRoot);
      }
    };
    walk(document);
    return found;
  });
}

async function intoThePage(page: Page): Promise<boolean> {
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press("Tab");
    await rendered(page);
    if (await renderCheckInPage.call("commentsOnItemHere", page)) return true;
  }
  return false;
}

interface ScrolledWindow extends Window {
  __lfScrolledFrom?: Array<[Element, number, number]>;
}

/** A box the user is typing in keeps its words and focus across scrolling every
 *  scroller to either end and back. */
export async function typedBoxFindings(page: Page): Promise<string[]> {
  const boxes: readonly {
    readonly name: string;
    readonly route: () => Promise<readonly string[] | null>;
    readonly inBox?: () => Promise<boolean>;
  }[] = [
    {
      name: "comment on an item",
      route: async () => ((await intoThePage(page)) ? ["c"] : null),
    },
    { name: "comment on the page", route: async () => ["c"] },
    {
      name: "thread card reply",
      route: async () => ((await hasOpenThread(page)) ? ["t", "c"] : null),
      inBox: async () =>
        (await renderCheckInPage.call("focusInThread", page)) === "reply",
    },
  ];

  const findings: string[] = [];
  for (const box of boxes) {
    await leftAlone(page);
    const keys = await box.route();
    if (!keys) continue;
    for (const key of keys) {
      await page.keyboard.press(key);
      await rendered(page);
    }
    if ((await focusedWords(page)) === null || (box.inBox && !(await box.inBox()))) {
      findings.push(`${keys.join("+")} put the user in no ${box.name} to type in`);
      continue;
    }
    const words = `Words for the ${box.name}`;
    await page.keyboard.type(words);
    for (const end of ["end", "start"] as const) {
      await page.evaluate((target) => {
        const scrolls = (el: Element) =>
          el === document.scrollingElement ||
          /auto|scroll/.test(getComputedStyle(el).overflow);
        const scrollers = [
          ...(document.scrollingElement ? [document.scrollingElement] : []),
          ...document.querySelectorAll("*"),
        ].filter(
          (el) =>
            scrolls(el) &&
            (el.scrollHeight > el.clientHeight + 1 ||
              el.scrollWidth > el.clientWidth + 1),
        );
        (window as ScrolledWindow).__lfScrolledFrom = scrollers.map((el) => [
          el,
          el.scrollTop,
          el.scrollLeft,
        ]);
        for (const el of scrollers) {
          el.scrollTop = target === "start" ? 0 : el.scrollHeight;
          el.scrollLeft = target === "start" ? 0 : el.scrollWidth;
        }
      }, end);
      await scrollSettled(page);
      await rendered(page);
      await page.evaluate(() => {
        for (const [el, top, left] of (window as ScrolledWindow).__lfScrolledFrom ??
          []) {
          el.scrollTop = top;
          el.scrollLeft = left;
        }
      });
      await scrollSettled(page);
      await rendered(page);
      if (!(await shownWords(page)).includes(words)) {
        findings.push(`the ${box.name} scrolled to the ${end} and back is gone`);
      } else if ((await focusedWords(page)) !== words) {
        findings.push(`the ${box.name} scrolled to the ${end} and back lost the focus`);
      }
      if (findings.length > 0) return findings;
    }
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    expect(await focusedWords(page), `the ${box.name} kept its words`).toBe("");
    for (let i = 0; i < UNWIND; i += 1) {
      await page.keyboard.press("Escape");
      await rendered(page);
    }
  }
  return findings;
}

async function forEachLeafFrame(
  page: Page,
  sourcePath: string,
  read: (frame: Frame, tags: string[], where: string) => Promise<string[]>,
): Promise<string[]> {
  const localDir = sourcePath.replace(/\.html$/, ".page");
  const tags = [...new Set([...BUNDLED_WIDGET_TAGS, ...ownTags(localDir)])].sort();
  const findings: string[] = [];
  for (const frame of page.frames()) {
    if (
      !(await frame.evaluate(() =>
        Boolean(document.querySelector("script[data-lf-entry]")),
      ))
    ) {
      continue;
    }
    const where = frameLabel(page, frame);
    findings.push(...(await read(frame, tags, where)));
  }
  return findings;
}

/** Commands in widgets declaring context keys that draw no key for them. */
export function unshownKeyFindings(page: Page, sourcePath: string): Promise<string[]> {
  return forEachLeafFrame(page, sourcePath, async (frame, tags, where) => {
    const missing = await widgetAudit.call("unshownContextKeys", frame, tags);
    return missing.map(
      (c) =>
        `<${c.tag} id=${JSON.stringify(c.id)}> ${c.command} declares context keys and ` +
        `draws no key for it${where}`,
    );
  });
}

/** Boxes in widgets holding their own height and scrolling inside it. */
export function heldScrollerFindings(
  page: Page,
  sourcePath: string,
): Promise<string[]> {
  return forEachLeafFrame(page, sourcePath, async (frame, tags, where) => {
    const held = await widgetAudit.call("heldScrollers", frame, tags);
    return held.map(
      (b) =>
        `<${b.tag} id=${JSON.stringify(b.id)}> ${b.at} holds ${b.height}px and ` +
        `scrolls inside it${where}`,
    );
  });
}

type Scheme = "light" | "dark";
const SCHEMES: readonly Scheme[] = ["light", "dark"];

async function forEachScheme(
  page: Page,
  visit: (scheme: Scheme) => Promise<void>,
  schemes: readonly Scheme[] = SCHEMES,
): Promise<void> {
  for (const scheme of schemes) {
    await page.emulateMedia({ colorScheme: scheme });
    await evaluateProbe(page, "finishMoving");
    await visit(scheme);
  }
}

/** Code tokens painted too faint to read, per colour scheme. */
export async function unreadSyntax(page: Page): Promise<string[]> {
  const findings: string[] = [];
  await forEachScheme(page, async (scheme) => {
    for (const { style, ratio } of await renderedWords.call("unreadSyntax", page)) {
      findings.push(
        `[${scheme}] code styled ${JSON.stringify(style)} reads at ${ratio}:1 against its block`,
      );
    }
  });
  return findings;
}

interface AxeCheck {
  readonly relatedNodes: Array<{ readonly target: Array<string | string[]> }>;
}

interface AxeNode {
  readonly target: Array<string | string[]>;
  readonly failureSummary?: string;
  readonly any: AxeCheck[];
  readonly all: AxeCheck[];
  readonly none: AxeCheck[];
}

interface AxeViolation {
  readonly id: string;
  readonly impact?: string;
  readonly help: string;
  readonly nodes: AxeNode[];
}

function axeSelector(selector: string | string[]): string {
  return typeof selector === "string" ? selector : selector.join(" >>> ");
}

async function accessibleDocuments(page: Page): Promise<Frame[]> {
  const docs: Frame[] = [];
  const walk = async (frame: Frame): Promise<void> => {
    docs.push(frame);
    for (const child of frame.childFrames()) {
      const element = await child.frameElement();
      try {
        const exposed =
          (await element.isVisible()) &&
          (await element.evaluate((el) => {
            for (
              let current: Element | null = el as Element;
              current;
              current =
                (current.getRootNode() as ShadowRoot | (Document & { host?: Element }))
                  .host ?? null
            ) {
              if (current.closest('[aria-hidden="true"], [inert]')) return false;
            }
            return true;
          }));
        if (exposed) await walk(child);
      } finally {
        await element.dispose();
      }
    }
  };
  await walk(page.mainFrame());
  return docs;
}

async function axeBoxes(frame: Frame, node: AxeNode): Promise<string> {
  const related = new Map<string, string | string[]>();
  for (const check of [...node.any, ...node.all, ...node.none]) {
    for (const rel of check.relatedNodes) {
      for (const sel of rel.target) {
        related.set(axeSelector(sel), sel);
      }
    }
  }
  const lines: string[] = [];
  for (const [label, selectors] of [
    ["at", node.target],
    ["beside", [...related.values()]],
  ] as const) {
    for (const sel of selectors) {
      const box = await frame.evaluate((selector: string | string[]) => {
        let root: ParentNode = document;
        let last: Element | null = null;
        const hops = Array.isArray(selector) ? selector : [selector];
        for (const hop of hops) {
          const found = root.querySelector(hop);
          if (!found) return null;
          last = found;
          root = found.shadowRoot ?? found;
        }
        if (!last) return null;
        const r = last.getBoundingClientRect();
        return [r.left, r.top, r.width, r.height] as const;
      }, sel);
      const where = box
        ? `${box[0].toFixed(1)},${box[1].toFixed(1)} ${box[2].toFixed(1)}x${box[3].toFixed(1)}px`
        : "not found";
      lines.push(`    ${label} ${axeSelector(sel)}: ${where}`);
    }
  }
  return lines.join("\n");
}

/** Serious/critical WCAG A/AA violations in each of `schemes`, with the reading
 *  scroller reset to its top. */
export async function axeFindings(
  page: Page,
  skippedRules: readonly string[] = [],
  schemes: readonly Scheme[] = SCHEMES,
): Promise<string[]> {
  const scroller = await readingScroller(page);
  try {
    await scroller.evaluate((s) => {
      s.scrollTop = 0;
    });
  } finally {
    await scroller.dispose();
  }
  await rendered(page);
  // `scrollable-region-focusable` checks for static `tabindex` or focusable
  // descendants (targeting Safari) rather than native keyboard-focusable scrollers
  // under Leaf's Chrome 132 floor (`browser/browser-support.md`,
  // `browser/runtime/dom/reach.ts`).
  const disabled = new Set(["scrollable-region-focusable", ...skippedRules]);
  const rules = Object.fromEntries(
    [...disabled].map((rule) => [rule, { enabled: false }]),
  );
  const findings: string[] = [];
  await forEachScheme(
    page,
    async (scheme) => {
      const violations: Array<
        AxeViolation & { readonly document: string; readonly boxes: string[] }
      > = [];
      for (const frame of await accessibleDocuments(page)) {
        await frame.evaluate((src) => {
          if (!("axe" in window)) (0, eval)(src);
        }, axe.source);
        const result = await frame.evaluate(async (ruleConfig) => {
          const { axe } = window as unknown as {
            axe: { run: (options: unknown) => Promise<{ violations: AxeViolation[] }> };
          };
          return axe.run({
            runOnly: {
              type: "tag",
              values: [
                "wcag2a",
                "wcag2aa",
                "wcag21a",
                "wcag21aa",
                "wcag22a",
                "wcag22aa",
              ],
            },
            resultTypes: ["violations"],
            iframes: false,
            rules: ruleConfig,
          });
        }, rules);
        for (const violation of result.violations) {
          if (violation.impact !== "serious" && violation.impact !== "critical")
            continue;
          const boxes: string[] = [];
          for (const node of violation.nodes) {
            boxes.push(await axeBoxes(frame, node));
          }
          violations.push({ ...violation, document: frame.url(), boxes });
        }
      }
      if (violations.length > 0) {
        const report = violations
          .map(
            (v) =>
              `${v.document}: ${v.id} (${v.impact}): ${v.help}\n` +
              v.nodes
                .map(
                  (node, idx) =>
                    `  ${node.target.map(axeSelector).join(", ")}: ${node.failureSummary ?? ""}\n${v.boxes[idx]}`,
                )
                .join("\n"),
          )
          .join("\n\n");
        findings.push(`[${scheme}] ${report}`);
      }
    },
    schemes,
  );
  return findings;
}

/** Every stop of the page's Tab order that shows nothing of where the keyboard is, and
 *  every ring a stop leaves cut or covered. A ring lit across several stops is named
 *  once. */
export async function tabStopFindings(page: Page): Promise<{
  readonly unseen: string[];
  readonly ringsNotWhole: string[];
}> {
  await focusRingsInPage.call("startSweep", page);
  await focusInPage.call("releaseFocus", page);
  const unseen: string[] = [];
  const ringsNotWhole: string[] = [];
  const faulted = new Set<string>();
  const faults = async () =>
    (await ringsDrawn(page)).filter((ring) => ring.fault && !faulted.has(ring.who));
  let outside = 0;
  for (let presses = 0; presses < 400; presses += 1) {
    await page.keyboard.press("Tab");
    await rendered(page);
    const [stop, lost] = await renderControlsInPage.call("walkedStop", page);
    if (stop === "seen") {
      await focusInPage.call("releaseFocus", page);
      return { unseen, ringsNotWhole };
    }
    if (stop === "empty") {
      outside += 1;
      if (outside > 2) {
        unseen.push("Tab never entered the page");
        return { unseen, ringsNotWhole };
      }
      continue;
    }
    outside = 0;
    if (lost) {
      unseen.push(`nothing shows the keyboard on ${lost}`);
    }
    // What the runtime moves in answer to the scroll Tab made can trail the landing.
    if ((await faults()).length === 0) continue;
    await pageAtRest(page);
    for (const ring of await faults()) {
      faulted.add(ring.who);
      ringsNotWhole.push(ring.fault!);
    }
  }
  unseen.push("the Tab order never came round");
  return { unseen, ringsNotWhole };
}

const ORDER_SENSITIVE = [
  "display",
  "visibility",
  "position",
  "zIndex",
  "width",
  "height",
  "minWidth",
  "minHeight",
  "color",
  "backgroundColor",
  "borderTopColor",
  "borderTopWidth",
  "borderTopStyle",
  "borderTopLeftRadius",
  "boxShadow",
  "outlineColor",
  "outlineWidth",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "lineHeight",
  "letterSpacing",
  "textAlign",
  "paddingTop",
  "paddingLeft",
  "opacity",
  "cursor",
  "resize",
] as const;

interface AdoptedWindow extends Window {
  __lfAdopted?: { readonly sheets: CSSStyleSheet[]; readonly style: HTMLStyleElement };
}

/** Verify adopted runtime sheets win by selector specificity rather than sheet order. */
export async function adoptedSheetFindings(page: Page): Promise<string[]> {
  await page.evaluate(() => {
    for (const anim of document.getAnimations()) anim.pause();
  });
  const readFaces = () =>
    page.evaluate((properties: readonly string[]) => {
      const faces: Record<string, string[]> = {};
      const counted = new Map<string, number>();
      for (const element of document.querySelectorAll("body *")) {
        const stem = `${element.tagName.toLowerCase()}.${element.getAttribute("class") ?? ""}`;
        const nth = (counted.get(stem) ?? 0) + 1;
        counted.set(stem, nth);
        const computed = getComputedStyle(element) as unknown as Record<string, string>;
        faces[`${stem}#${nth}`] = properties.map((name) => computed[name] ?? "");
      }
      return faces;
    }, ORDER_SENSITIVE);

  const adopted = await readFaces();
  const rules = await page.evaluate(async () => {
    const cssRules = document.adoptedStyleSheets.flatMap((sheet) => [
      ...sheet.cssRules,
    ]);
    const order = [...document.styleSheets]
      .map((sheet) => sheet.cssRules[0])
      .find((rule) => rule instanceof CSSLayerStatementRule);
    const style = document.createElement("style");
    style.textContent = [order, ...cssRules]
      .filter((rule): rule is CSSRule => Boolean(rule))
      .map((rule) => rule.cssText)
      .join("\n");
    (window as AdoptedWindow).__lfAdopted = {
      sheets: [...document.adoptedStyleSheets],
      style,
    };
    document.head.prepend(style);
    document.adoptedStyleSheets = [];
    await new Promise<void>((settled) =>
      requestAnimationFrame(() => requestAnimationFrame(() => settled())),
    );
    return {
      adopted: cssRules.length,
      linked: (style.sheet?.cssRules.length ?? 1) - 1,
    };
  });
  expect(
    rules.adopted > 0 && rules.adopted === rules.linked,
    `${rules.adopted} adopted rules became ${rules.linked} linked ones`,
  ).toBe(true);
  const linked = await readFaces();
  const restoredCount = await page.evaluate(async () => {
    const held = (window as AdoptedWindow).__lfAdopted!;
    held.style.remove();
    document.adoptedStyleSheets = held.sheets;
    await new Promise<void>((settled) =>
      requestAnimationFrame(() => requestAnimationFrame(() => settled())),
    );
    return document.adoptedStyleSheets.length;
  });
  expect(restoredCount, "the sheets were not put back").toBeGreaterThan(0);
  const restored = await readFaces();

  const adoptedKeys = Object.keys(adopted);
  expect(
    adoptedKeys.length,
    `only ${adoptedKeys.length} elements read from the corpus`,
  ).toBeGreaterThan(1000);
  const decided: string[] = [];
  for (const key of adoptedKeys) {
    const before = adopted[key];
    const during = linked[key];
    const after = restored[key];
    if (!before || !during || !after) continue;
    const moved: string[] = [];
    for (let i = 0; i < ORDER_SENSITIVE.length; i += 1) {
      if (before[i] !== during[i] && after[i] === before[i]) {
        moved.push(`${ORDER_SENSITIVE[i]} ${before[i]} -> ${during[i]}`);
      }
    }
    if (moved.length > 0) decided.push(`${key}: ${moved.join(", ")}`);
  }
  if (decided.length === 0) return [];
  return [
    `${decided.length} of ${adoptedKeys.length} elements are drawn by the adopted sheet's` +
      ` position rather than by its selectors:\n${decided.sort().slice(0, 20).join("\n")}`,
  ];
}

/** Read the layer's canonical aim-floor selector list from the live page's stylesheets. */
async function aimSelectors(page: Page): Promise<string> {
  const matched = await page.evaluate(() => {
    const selectors = new Set<string>();
    const norm = (value: string) => value.replace(/\s+/g, " ").trim();
    const walk = (rules: CSSRuleList) => {
      for (const rule of rules) {
        if (
          rule instanceof CSSStyleRule &&
          rule.style.length === 2 &&
          norm(rule.style.minWidth) === "var(--lf-aim-floor)" &&
          norm(rule.style.minHeight) === "var(--lf-face-floor, var(--lf-aim-floor))"
        ) {
          selectors.add(rule.selectorText);
        }
        if ("cssRules" in rule) walk((rule as CSSGroupingRule).cssRules);
      }
    };
    for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
      try {
        walk(sheet.cssRules);
      } catch {
        // Cross-origin sheets hold no Leaf rules.
      }
    }
    return [...selectors];
  });
  expect(matched, `${matched.length} rules state the aim floor`).toHaveLength(1);
  return matched[0]!;
}

async function underAFinger<T>(page: Page, body: () => Promise<T>): Promise<T> {
  const cdp = await openDevtools(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  try {
    expect(
      await page.evaluate(() => matchMedia("(pointer: coarse)").matches),
      "the touch emulation never reached Leaf's coarse-pointer rules",
    ).toBe(true);
    return await body();
  } finally {
    await cdp
      .send("Emulation.setTouchEmulationEnabled", { enabled: false })
      .catch(() => {});
    await cdp.detach().catch(() => {});
  }
}

async function readShortAims(page: Page, everyTab: boolean): Promise<string[]> {
  const short = new Map<string, string[]>();
  let seen = 0;
  const selectors = await aimSelectors(page);

  const read = async (roots: Locator, where: string) => {
    const measured = await aimsInPage.all("flooredAims", roots, {
      selectors,
      deadline: SERVED_TIMEOUT_MS,
    });
    expect(measured.floor, `a finger asked for ${measured.floor}px`).toBe(44);
    seen += measured.seen;
    for (const found of measured.short) {
      const list = short.get(found) ?? [];
      list.push(where);
      short.set(found, list);
    }
  };

  await underAFinger(page, async () => {
    await read(page.locator(":root"), "first");
    const opened: string[] = [];
    while (everyTab) {
      const tab = await page.evaluate((seenTabs: readonly string[]) => {
        const tabs = [...document.querySelectorAll('[role="tab"]')];
        const next = tabs.findLast(
          (t) =>
            !t.closest(".lf-chrome") &&
            !t.closest("[hidden]") &&
            t.checkVisibility() &&
            !seenTabs.includes(t.getAttribute("aria-controls") ?? ""),
        );
        return next?.getAttribute("aria-controls") ?? null;
      }, opened);
      if (tab === null) break;
      opened.push(tab);

      const opening = async (away = false) => {
        await page.evaluate(
          ([id, goAway]) => {
            const target = [
              ...document.querySelectorAll<HTMLElement>('[role="tab"]'),
            ].find((t) => t.getAttribute("aria-controls") === id)!;
            const strip = target.parentElement!.closest(".lf-tabstrip")!;
            const siblings = [...strip.querySelectorAll<HTMLElement>('[role="tab"]')];
            (goAway ? siblings.find((other) => other !== target)! : target).click();
          },
          [tab, away] as const,
        );
        await rendered(page);
      };

      await confirmingResizeNotices(
        page,
        () => opening(false),
        async () => {
          await opening(true);
          clearResizeNotices(page);
          await opening(false);
        },
      );
      await read(page.locator(`[id="${tab}"], body > div.lf-chrome`), tab);
    }
  });
  expect(seen, `only ${seen} aims stood on the corpus`).toBeGreaterThan(30);
  if (short.size === 0) return [];
  return [
    `${short.size} aims are smaller than 44px under a finger, of ${seen} read:\n` +
      [...short.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(
          ([found, tabs]) =>
            `${found} (open on ${[...new Set(tabs.slice(0, 3))].join(", ")})`,
        )
        .join("\n"),
  ];
}

export const shortAimFindings = (page: Page) => readShortAims(page, false);
export const shortAimFindingsInEveryTab = (page: Page) => readShortAims(page, true);

/** Print styling takes pressable affordances off controls and opens shut disclosures. */
export async function pressablePaperFindings(page: Page): Promise<string[]> {
  await page.locator('[role="tab"][aria-controls="corpus-command-hub"]').click();
  await expect(page.locator("#corpus-command-hub")).toBeVisible();

  const readOffers = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("[data-lf-offer]")]
        .filter((n) => n.checkVisibility() && n.getBoundingClientRect().width > 0)
        .map((n) => {
          const s = getComputedStyle(n);
          return {
            what: (
              (typeof n.className === "string" ? n.className : n.tagName) || n.tagName
            )
              .trim()
              .split(/\s+/)[0]!,
            said: n.hasAttribute("data-lf-said"),
            pressable: [
              s.cursor === "pointer" && "a pointer hand",
              s.backgroundColor !== "rgba(0, 0, 0, 0)" && "a filled ground",
              parseFloat(s.borderTopLeftRadius) > 0 && "a rounded corner",
              parseFloat(s.borderTopWidth) > 0 && "a border",
              s.textDecorationLine.includes("underline") && "an underline",
              s.display === "list-item" && s.listStyleType !== "none" && "a marker",
            ].filter((x): x is string => Boolean(x)),
          };
        }),
    );

  const readDisclosures = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("details")]
        .filter((d) => !d.closest(".lf-chrome"))
        .map((d) => {
          const shown = (parent: Element): boolean =>
            [...parent.children]
              .filter(
                (c) =>
                  !c.matches("summary, script, style, template, .lf-ui") &&
                  !(c as HTMLElement).hidden,
              )
              .every((c) =>
                getComputedStyle(c).display === "contents"
                  ? shown(c)
                  : c.checkVisibility(),
              );
          return {
            open: d.open,
            displayed: d.checkVisibility(),
            summary: (d.querySelector("summary")?.textContent ?? "")
              .trim()
              .slice(0, 40),
            shown: shown(d),
          };
        }),
    );

  const onScreen = await readOffers();
  expect(
    onScreen.filter((offer) => offer.pressable.length > 0).length,
    `the page draws almost nothing as pressable on screen: ${JSON.stringify(onScreen)}`,
  ).toBeGreaterThan(20);
  const shut = (await readDisclosures()).filter((d) => !d.open);
  expect(
    shut.length,
    `the corpus has no shut disclosures to print: ${JSON.stringify(shut)}`,
  ).toBeGreaterThanOrEqual(3);
  expect(
    shut.some((d) => d.displayed && d.shown),
    `the page shows what its shut disclosures hold before print: ${JSON.stringify(shut)}`,
  ).toBe(false);

  // Entering print media in Chromium keeps some boxes' frame trim at its screen value
  // until the runtime's next root style write during observer delivery, raising one
  // ResizeObserver loop notice; set loop notices aside for this round trip.
  const { printed, onPaper } = await ignoringResizeNotices(page, async () => {
    await page.emulateMedia({ media: "print" });
    await oneFrame(page);
    const offers = await readOffers();
    const disclosures = (await readDisclosures()).filter((d) => d.displayed && !d.open);
    await page.emulateMedia({ media: "screen" });
    await oneFrame(page);
    return { printed: offers, onPaper: disclosures };
  });

  expect(
    printed.length,
    `paper kept ${printed.length} injected controls, too few to judge`,
  ).toBeGreaterThanOrEqual(10);
  expect(onPaper.length, "no shut disclosure printed").toBeGreaterThan(0);

  const dressed = printed
    .filter((offer) => offer.pressable.length > 0)
    .map((offer) => `${offer.what} still draws ${offer.pressable.join(", ")}`);
  const findings: string[] = [];
  if (dressed.length > 0) {
    findings.push(
      `${dressed.length} of the ${printed.length} controls paper kept still promise ` +
        `a press nothing on a sheet can answer:\n  ${dressed.join("\n  ")}`,
    );
  }
  const stubs = onPaper.filter((d) => !d.shown);
  if (stubs.length > 0) {
    findings.push(
      `a shut disclosure printed as a summary and a stub, with no press on the ` +
        `sheet to open it: ${JSON.stringify(stubs)}`,
    );
  }
  return findings;
}

const ARRIVAL_TRANSITIONS = `window.lfArrivalTransitions = [];
const lfSeenTransitions = new Set();
function lfArrivalTransition(target, pseudoElement, property) {
  if (!(target instanceof Element) || !target.closest("main")) return;
  const id = target.id ? \`#\${target.id}\` : "";
  const name = \`\${target.localName}\${id}\${pseudoElement ?? ""}\`;
  const key = \`\${name}:\${property}\`;
  if (lfSeenTransitions.has(key)) return;
  lfSeenTransitions.add(key);
  window.lfArrivalTransitions.push({ target: name, property });
}
addEventListener("transitionrun", (event) => {
  if (document.body?.hasAttribute("data-lf-presented")) return;
  lfArrivalTransition(event.target, event.pseudoElement, event.propertyName);
}, true);
new MutationObserver((_, observer) => {
  if (!document.body?.hasAttribute("data-lf-presented")) return;
  observer.disconnect();
  for (const animation of document.getAnimations())
    if (animation instanceof CSSTransition)
      lfArrivalTransition(
        animation.effect?.target,
        animation.effect?.pseudoElement,
        animation.transitionProperty,
      );
}).observe(document, {
  attributes: true,
  subtree: true,
  attributeFilter: ["data-lf-presented"],
});`;

interface ArrivalTransition {
  readonly target: string;
  readonly property: string;
}

async function arrivalTransitionFindings(
  page: Page,
  arrival: string,
): Promise<string[]> {
  const transitions = await page.evaluate(
    () =>
      (window as Window & { lfArrivalTransitions?: ArrivalTransition[] })
        .lfArrivalTransitions ?? [],
  );
  return transitions.map(
    (t) => `[${arrival}] ${t.property} transitioned on ${t.target} before presentation`,
  );
}

/** Verify arrival across a first visit and every declared user restore case. */
export async function arrivalFindings(
  browser: Browser,
  url: string,
  options?: { readonly onPage?: (page: Page) => Promise<void> },
): Promise<string[]> {
  const page = await browser.newPage({
    viewport: RENDER_VIEWPORT,
    colorScheme: "light",
  });
  try {
    if (options?.onPage) await options.onPage(page);
    await page.addInitScript(ARRIVAL_TRANSITIONS);
    const errors: string[] = [];
    const notices: string[] = [];
    page.on("console", (message) => {
      if (message.type() !== "error") return;
      const loc = message.location().url;
      if (loc.startsWith("chrome:")) return;
      errors.push(loc ? `${message.text()} — ${loc}` : message.text());
    });
    page.on("pageerror", (error) => {
      errors.push(error.stack || error.message || String(error));
    });
    await page.exposeBinding(
      "__leafWindowError",
      (_source, error: { text: string; resizeLoop: boolean }) => {
        if (error.resizeLoop) notices.push(error.text);
        else errors.push(error.text);
      },
    );
    await page.addInitScript({ path: WINDOW_ERRORS_SOURCE });

    try {
      await page.goto(url, { waitUntil: "load" });
      await waitUntilReadyProbe(page);
    } catch {
      return [
        "[arrivals] the page never came up unarranged, so nothing could be arranged — " +
          ([...errors, ...notices].join("; ") || "and no console error says why"),
      ];
    }

    const found: string[] = [...(await arrivalTransitionFindings(page, "first visit"))];
    const cases = await restoreCasesInPage.call("declared", page);
    for (const { name: restored } of cases) {
      await restoreCasesInPage.call("arrange", page, restored);
      errors.length = 0;
      notices.length = 0;
      try {
        await page.reload({ waitUntil: "load" });
        await waitUntilReadyProbe(page);
      } catch {
        found.push(
          `[${restored}] the page never finished coming up — ` +
            ([...errors, ...notices].join("; ") || "and no console error says why"),
        );
        continue;
      }
      found.push(...(await arrivalTransitionFindings(page, restored)));
      for (const err of errors) found.push(`[${restored}] console: ${err}`);
    }
    return found;
  } finally {
    await page.close().catch(() => {});
  }
}

export interface CdpAnimationStartedEvent {
  readonly animation: {
    readonly type: string;
    readonly name?: string;
    readonly source?: {
      readonly iterations?: number;
      readonly duration?: number;
      readonly backendNodeId?: number;
    };
  };
}

/** Finite settling motions reported by CDP `Animation.animationStarted`, keyed by
 *  `(type, name, duration)` with backendNodeId for failure diagnostics. */
export function motions(
  events: readonly CdpAnimationStartedEvent[],
): Map<string, number | undefined> {
  const found = new Map<string, number | undefined>();
  for (const event of events) {
    const { animation } = event;
    const source = animation.source;
    if (source?.iterations === undefined || source.iterations === null) continue;
    const key = `${animation.type} ${animation.name ?? ""} ${source.duration}ms`;
    if (!found.has(key)) found.set(key, source.backendNodeId);
  }
  return found;
}

/** Describe a CDP backendNodeId the way the rest of the suite names elements. */
export async function movedAt(
  cdp: CDPSession,
  node: number | undefined,
): Promise<string> {
  if (node === undefined) return "an element the browser did not identify";
  await cdp.send("DOM.getDocument", { depth: 1 });
  const { node: described } = await cdp.send("DOM.describeNode", {
    backendNodeId: node,
  });
  const pairs = described.attributes ?? [];
  const attributes: Record<string, string> = {};
  for (let i = 0; i < pairs.length; i += 2) {
    attributes[pairs[i]!] = pairs[i + 1]!;
  }
  const name = described.localName || described.nodeName;
  if (attributes["id"]) return `${name}#${attributes["id"]}`;
  if (attributes["class"]) return `${name}.${attributes["class"].replaceAll(" ", ".")}`;
  return name;
}

/** Open each enclosing `<lf-tab>` holding `node`, outermost first. */
export async function openViewsHolding(page: Page, node: Locator): Promise<void> {
  const owners = await node.evaluate((el) => {
    const path: Array<{ set: string; label: string }> = [];
    for (
      let tab = el.closest("lf-tab");
      tab;
      tab = tab.parentElement?.closest("lf-tab") ?? null
    ) {
      const set = tab.parentElement?.closest("lf-tabs")?.id;
      const label = tab.getAttribute("label");
      if (set && label) path.push({ set, label });
    }
    return path.reverse();
  });
  for (const owner of owners) {
    await page
      .locator(`#${owner.set}`)
      .getByRole("tab", { name: owner.label, exact: true })
      .click();
  }
}

/** Hang a `.lf-quiet` screen-reader word at the end of the first `selector` element
 *  containing `holding`, returning its locator. */
export async function plantQuietWord(
  page: Page,
  selector: string,
  holding: string,
): Promise<Locator> {
  await page.evaluate(
    ([sel, text]) => {
      const holder = [...document.querySelectorAll(sel)].find((el) =>
        (el.textContent ?? "").includes(text),
      );
      if (!holder) throw new Error(`no ${sel} holding ${text}`);
      const word = Object.assign(document.createElement("span"), {
        id: "planted-quiet",
        className: "lf-ui lf-quiet",
        textContent: "quiet word",
      });
      word.dataset["lfGen"] = "1";
      holder.append(word);
    },
    [selector, holding] as const,
  );
  return page.locator("#planted-quiet");
}
