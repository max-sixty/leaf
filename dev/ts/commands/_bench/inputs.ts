/**
 * User and agent input drivers (`INPUTS`) and per-pass page session helpers for
 * `leaf-dev bench`.
 */
import fs from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Path } from "effect";
import type * as Playwright from "playwright-core";
import { DATA_SOURCE_RECORD, sourceFilePath } from "../../../../server/source/data.ts";
import { blurActive } from "../../../leaf_dev/in_page/browser_probes.ts";
import type * as LayoutPassesMod from "../../../leaf_dev/in_page/layout_passes.ts";
import type * as RaisedErrorsMod from "../../../leaf_dev/in_page/raised_errors.ts";
import { armEnvironment } from "../../lib/arms.ts";
import {
  goToThreads,
  inPage,
  openMenu,
  panelView,
  rendered,
  waitUntilReady,
} from "../../lib/browser.ts";
import { decodeDeliveryJsonSync, userError } from "../../lib/cli.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import type { ServedPage } from "../../lib/visits.ts";
import { documentText, WORD } from "./pages.ts";
import { epochMs } from "./traffic.ts";

// How long any one wait may take: a superlinear path can hold the main thread for
// seconds per input on a large page, which is what this measures rather than a
// failure.
export const DEADLINE_MS = 300_000;
// How long the page's ledger must stay quiet before a paint window closes.
const SETTLE_MS = 250;
// A notch of a mouse wheel, which Chromium and Firefox here both scroll 100 px.
const NOTCH = 100;
// How far the pointer moves at each step of a hover, about a line of the page's text.
const LINE = 24;
// A wheel or a hover takes RUN steps one way and then as many back, so it stays
// among the same few rows or stops at every size, the smallest page's included.
const RUN = 4;
const ways = (run: number): ReadonlyArray<number> => [
  ...Array<number>(run).fill(1),
  ...Array<number>(run).fill(-1),
];
const WAYS = ways(RUN);
// Tab takes three stops each way, from the first option through the own-words field to
// its Dictate button. A fourth reaches Done, and Shift+Tab from Done skips Dictate,
// which shows only while the field has focus, so each round would end a stop further
// back and soon leave the question (`tab-across` reads that cost).
const TAB_WAYS = ways(3);

const THREAD_TEXT =
  "Bench thread.\n\n" +
  Array.from(
    { length: 20 },
    (_, line) => `Earlier conversation paragraph ${line + 1}.`,
  ).join("\n\n");

// What the inputs on `sideDocuments`' pages need: its tab list and first document,
// bound to a source, by the ids the page gives them, which the inputs find the other
// tabs and documents by.
const DOCUMENTS = "#docs #d0[source]";
const BENCH_GLOSS = "#bench-gloss";
// A suggestion's Accept in the margin. Deciding takes it away, so the first on the page
// is the first suggestion still undecided.
const ACCEPT = "[data-lf-margin-entry-key=accept]";
const BENCH_DIAL = "#bench-dial";
const FILM_PLAY = "lf-sort-film .sort-play, lf-merge-film .film-play";
// A row of the margin, which a page whose Page Map lists anything holds.
const MARGIN_ROW = "[data-lf-margin-for]";
// The paragraphs after a section's first, which no thread quotes.
const SECOND_PROSE = "section[id] > p + p";
// A recording's timeline where it draws one: a recording with no recorded points hides it.
const SHOWN_RULER =
  "lf-trace[data-lf-rendered] .lf-trace-timeline:not([hidden]) .lf-trace-ruler";

const MENU_ROWS = [
  ".lf-fp-icon",
  ".lf-fp-controls .lf-fp-filters > button:first-child",
  '.lf-fp-item[data-lf-row="group:annotate"]',
  '.lf-fp-item[data-lf-row="command:capture.area.open"]',
] as const;

const PANEL_THREAD = panelView("thread");
const ERRORS = panelView("errors");

const layoutPasses = inPage<typeof LayoutPassesMod>(
  "dev/leaf_dev/in_page/layout_passes.js",
);
const raisedErrors = inPage<typeof RaisedErrorsMod>(
  "dev/leaf_dev/in_page/raised_errors.js",
);

const effectPath = Effect.runSync(Path.Path.pipe(Effect.provide(BunServices.layer)));

const dataPublicationPath = (pageDir: string, source: string): string =>
  DATA_SOURCE_RECORD.file(sourceFilePath(pageDir, source, effectPath), effectPath);

/** Structural view of `window.__leafBench` injected by `dev/leaf_dev/in_page/painted.js`. */
interface LeafBenchGlobal {
  arm(
    goals: ReadonlyArray<{
      readonly name: string;
      readonly fact: string;
      readonly arg: unknown;
    }>,
  ): Promise<void>;
  watch(): {
    readonly goals: ReadonlyArray<{
      readonly name: string;
      readonly at: number | null;
      readonly attempt?: string;
    }>;
  } | null;
  met(fact: string, arg?: unknown): boolean;
  disarm(): void;
  input(): number | null;
  frames(): unknown;
  revision(): number;
  quiet(): boolean;
  traffic(): {
    readonly install: string;
    readonly sends: number;
    readonly asked: number;
  };
}

declare global {
  interface Window {
    readonly __leafBench: LeafBenchGlobal;
  }
}

interface LeafEntryScript {
  readonly lfReadiness?: (
    held: { readonly reading: string; readonly taken: number } | null,
    through?: string,
  ) => string | null;
}

const tripsEndedFn = (): boolean => {
  const entry = document.querySelector("script[data-lf-entry]") as
    | (HTMLScriptElement & LeafEntryScript)
    | null;
  const ready =
    entry?.lfReadiness != null && entry.lfReadiness(null, undefined) === null;
  return ready && window.__leafBench.quiet();
};

const metFactFn = ([fact, arg]: readonly [string, unknown]): boolean => {
  return window.__leafBench.met(fact, arg);
};

const referenceOpenFn = (): boolean =>
  Boolean(document.querySelector(".lf-command-reference[open]"));

export interface BenchPage {
  readonly served: ServedPage;
  readonly directory: string;
  thread: string;
  task: string;
  serial(): string;
  claim(): Promise<void>;
  leaf(...args: ReadonlyArray<string>): Promise<string>;
  delivery(): Promise<ReturnType<typeof decodeDeliveryJsonSync>>;
  written(args: ReadonlyArray<string>, file?: string): Promise<number>;
}

/**
 * Create a bench page session handle: runs arm `leaf` commands as a live Claude Code
 * session tied to this process's PID so the page reads its agent as active.
 */
export const createBenchPage = (served: ServedPage): BenchPage => {
  let serialCounter = 0;
  const session = {
    CLAUDE_CODE_SESSION_ID: `leaf-bench-${crypto.randomUUID()}`,
    CLAUDE_PID: String(process.pid),
  };

  const start = (args: ReadonlyArray<string>) => {
    const proc = Bun.spawn([path.join(served.arm, "bin", "leaf"), ...args], {
      cwd: REPO_ROOT,
      env: armEnvironment({ XDG_STATE_HOME: served.state, ...session }),
      stdout: "pipe",
      stderr: "pipe",
    });
    return Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
  };

  const leaf = async (...args: ReadonlyArray<string>): Promise<string> => {
    const [code, stdout, stderr] = await start(args);
    if (code !== 0) {
      throw userError(`leaf ${args.join(" ")} exited ${code}:\n${stdout}${stderr}`);
    }
    return stdout;
  };

  const written = async (
    args: ReadonlyArray<string>,
    file?: string,
  ): Promise<number> => {
    const target = file ?? path.join(served.directory, "events.jsonl");
    const before = fs.statSync(target, { bigint: true }).mtimeNs;
    let exited = false;
    const ran = start(args).finally(() => (exited = true));
    let changed = before;
    while (true) {
      changed = fs.statSync(target, { bigint: true }).mtimeNs;
      if (changed !== before || exited) break;
      await Bun.sleep(0.5);
    }
    const [code, stdout, stderr] = await ran;
    if (code !== 0 || changed === before) {
      throw userError(
        `leaf ${args.join(" ")} exited ${code}, ` +
          `${changed === before ? "unchanged" : "changed"} ${path.basename(target)}:\n` +
          `${stdout}${stderr}`,
      );
    }
    return Number(changed) / 1e6;
  };

  return {
    served,
    directory: served.directory,
    thread: "",
    task: "",
    serial: () => String(++serialCounter).padStart(3, "0"),
    claim: async () => {
      await leaf("page", "claim", served.directory);
    },
    leaf,
    delivery: async () => decodeDeliveryJsonSync(await leaf("wait", served.directory)),
    written,
  };
};

export interface Tab {
  readonly page: Playwright.Page;
  readonly bench: BenchPage;
  sample: number;
  words: string;
  target: Record<string, unknown>;
  quiet(ms: number): Promise<void>;
}

export const createTab = (page: Playwright.Page, bench: BenchPage): Tab => ({
  page,
  bench,
  sample: 0,
  words: "",
  target: {},
  quiet: async (ms: number) => {
    if (ms > 0) await page.waitForTimeout(ms);
  },
});

export type Goals = Record<string, readonly [fact: string, arg: unknown]>;

/**
 * An input a user or agent makes on a page:
 * - `ready` brings the page to its starting state outside the measured window and
 *   returns painted goals; `act` performs the input and returns epoch ms for an agent
 *   write (or void for a gesture timed from its input event).
 * - `each`: when true, `ready`/`leave` wrap every sample in its own window; when false,
 *   they run once around all `count` samples plus a 600 ms quiet tail.
 * - `needs`: CSS selector the page must hold to run this input (else reported missing).
 * - `agent`: an agent write reaching the page through the server's reading.
 * - `whole`: result depends on the whole page (e.g. revision, page search, page map),
 *   so counts may grow linearly (`SUPERLINEAR`) instead of being `held` (`GROWING`).
 */
export interface Input {
  readonly act: (tab: Tab) => Promise<number | void>;
  readonly count: number;
  readonly ready: (tab: Tab) => Promise<Goals>;
  readonly leave: (tab: Tab) => Promise<void>;
  readonly each: boolean;
  readonly paints: boolean;
  readonly after: number;
  readonly needs: string;
  readonly agent: boolean;
  readonly whole: boolean;
}

const makeInput = (
  act: Input["act"],
  options: Partial<Omit<Input, "act">> = {},
): Input => ({
  count: 1,
  ready: async () => ({}),
  leave: async () => undefined,
  each: true,
  paints: false,
  after: 0,
  needs: "",
  agent: false,
  whole: false,
  ...options,
  act,
});

const key =
  (name: string) =>
  (tab: Tab): Promise<void> =>
    tab.page.keyboard.press(name);
const escape = key("Escape");

/** Poll a page reading until it is truthy, across a reload that may interrupt it. */
export async function until<A>(
  page: Playwright.Page,
  fn: () => A | null | undefined | false,
  what: string,
): Promise<A>;
export async function until<A, Arg>(
  page: Playwright.Page,
  fn: (arg: Arg) => A | null | undefined | false,
  what: string,
  arg: Arg,
): Promise<A>;
export async function until<A, Arg>(
  page: Playwright.Page,
  fn: (arg: Arg) => A | null | undefined | false,
  what: string,
  arg?: Arg,
): Promise<A> {
  const deadline = performance.now() + DEADLINE_MS;
  let failure: unknown = null;
  while (true) {
    try {
      const value =
        arg === undefined
          ? await page.evaluate(fn as () => A | null | undefined | false)
          : await page.evaluate(
              fn as (a: unknown) => A | null | undefined | false,
              arg,
            );
      if (value) return value;
    } catch (error) {
      failure = error; // Usually the document was replaced mid-read.
    }
    if (performance.now() > deadline) {
      const msg = failure instanceof Error ? failure.message : String(failure ?? "");
      const last = failure !== null ? ` (last read failed: ${msg})` : "";
      throw userError(`${page.url()}: ${what} within the deadline${last}`);
    }
    await Bun.sleep(20);
  }
}

/**
 * Wait until the page is ready, then until every trip its ledger counts has ended
 * and stayed ended for `SETTLE_MS`.
 */
export const ended = async (page: Playwright.Page): Promise<void> => {
  await waitUntilReady(page);
  const deadline = performance.now() + DEADLINE_MS;
  while (performance.now() < deadline) {
    await until(page, tripsEndedFn, "the page's trips never ended");
    await Bun.sleep(SETTLE_MS);
    if (await page.evaluate(tripsEndedFn)) return;
  }
  throw userError(`${page.url()}: the page's trips never stayed ended`);
};

/** Wait until the page has taken in what its server now holds. */
export const told = async (page: Playwright.Page): Promise<void> => {
  const origin = new URL(page.url()).origin;
  const resp = await page.request.get(`${origin}/api/state`);
  const state = (await resp.json()) as {
    readonly reading: string;
    readonly taken: number;
  };
  await waitUntilReady(page, state, { through: "state" });
  await ended(page);
};

const unfocusPage = async (page: Playwright.Page): Promise<void> => {
  await page.evaluate(blurActive);
};

const aimAtPress =
  (selector: string) =>
  async (tab: Tab): Promise<Goals> => {
    const target = tab.page.locator(selector).first();
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    if (box === null) throw userError(`missing bounding box for ${selector}`);
    await tab.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await tab.quiet(600);
    return {};
  };

const aimAtOption = async (tab: Tab): Promise<Goals> => {
  await aimAtPress("lf-option")(tab);
  return { shown: ["delivered", { kind: "action" }] };
};

const aimAtAccept = async (tab: Tab): Promise<Goals> => {
  const owner = await tab.page
    .locator(ACCEPT)
    .first()
    .getAttribute("data-lf-margin-entry-owner");
  await aimAtPress(ACCEPT)(tab);
  const undo = `[data-lf-margin-entry-owner="${owner}"][data-lf-margin-entry-key=undo]`;
  return {
    painted: ["shows", [undo, ""]],
    shown: ["delivered", { kind: "action" }],
  };
};

const aimAtUndo = async (tab: Tab): Promise<Goals> => {
  const owner = await tab.page
    .locator(ACCEPT)
    .first()
    .getAttribute("data-lf-margin-entry-owner");
  await tab.page.locator(ACCEPT).first().click();
  await ended(tab.page);
  const entry = `[data-lf-margin-entry-owner="${owner}"][data-lf-margin-entry-key=`;
  await aimAtPress(`${entry}undo]`)(tab);
  return {
    painted: ["shows", [`${entry}accept]`, ""]],
    shown: ["delivered", { kind: "undo" }],
  };
};

const press = async (tab: Tab): Promise<void> => {
  await tab.page.mouse.down();
  await tab.page.mouse.up();
};

const aimAtShot = async (tab: Tab): Promise<Goals> => {
  const comparison = tab.page.locator("lf-shot .lf-shotcomparison").first();
  await comparison.scrollIntoViewIfNeeded();
  const box = await comparison.boundingBox();
  if (box === null) throw userError("missing bounding box for lf-shot comparison");
  await tab.page.mouse.move(box.x + box.width / 4, box.y + box.height / 2);
  await tab.quiet(600);
  return {};
};

const enterField = async (tab: Tab): Promise<Goals> => {
  const field = tab.page.locator(".lf-fp-field").first();
  if (!(await field.isVisible())) {
    await tab.page.locator(".lf-fp-icon").first().click();
  }
  await field.click();
  await tab.quiet(600);
  return {};
};

const typeLetter = async (tab: Tab): Promise<void> => {
  const ch = "abcdefghijklmnopqrstuvwxyz"[tab.sample % 26]!;
  await tab.page.keyboard.type(ch);
};

const openEditor = async (tab: Tab): Promise<Goals> => {
  await tab.page
    .locator("lf-draft .lf-markdown-body p")
    .first()
    .click({ modifiers: ["ControlOrMeta"] });
  await tab.page.locator("lf-draft .lf-draft-edit").first().waitFor();
  await tab.quiet(600);
  return {};
};

const openFileEditor = async (tab: Tab): Promise<Goals> => {
  const editor = tab.page
    .locator("lf-file-editor .cm-content[aria-readonly=false]")
    .first();
  await editor.click();
  await tab.page.keyboard.press("ControlOrMeta+End");
  await tab.quiet(600);
  return {};
};

const aimAtDepth = async (tab: Tab): Promise<Goals> => {
  const skim = tab.sample % 2 === 0;
  const depth = skim ? "skim" : "read";
  await aimAtPress(`${BENCH_DIAL} .lf-dial-depth[value="${depth}"]`)(tab);
  const shown = skim ? ".lf-dial-more" : ".detail";
  return { painted: ["shows", [`#dial-section-1 ${shown}`, ""]] };
};

const FIRST_OPTION = ".lf-pick";

const focusOption = async (tab: Tab): Promise<Goals> => {
  await tab.page.locator(FIRST_OPTION).first().focus();
  await tab.quiet(600);
  return {};
};

// A walk that ends anywhere but where it began has left the stops it was to measure.
const backAtOption = async (tab: Tab): Promise<void> => {
  const back = await tab.page.evaluate(
    (selector) => document.activeElement === document.querySelector(selector),
    FIRST_OPTION,
  );
  if (!back)
    throw userError(`${tab.page.url()}: the Tab walk ended off its first option`);
};

const tabStep = async (tab: Tab): Promise<void> => {
  const way = TAB_WAYS[tab.sample % TAB_WAYS.length]!;
  await tab.page.keyboard.press(way > 0 ? "Tab" : "Shift+Tab");
};

// The listing's own stop, from which one Tab crosses every row to the stop after it.
const focusListing = async (tab: Tab): Promise<Goals> => {
  await tab.page.locator("lf-text-document .lf-text-document-source").first().focus();
  await tab.quiet(600);
  return {};
};

const walkStep = async (tab: Tab): Promise<void> => {
  const way = WAYS[tab.sample % WAYS.length]!;
  await tab.page.keyboard.press(way > 0 ? "q" : "Shift+q");
};

const halfway = async (tab: Tab): Promise<Goals> => {
  const [x, y] = await tab.page.evaluate((band: number): readonly [number, number] => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
    const cx = innerWidth / 2;
    const cy = innerHeight / 2;
    const scrollerRoot = document.scrollingElement!;
    const setHalfway = (scroller: Element) => {
      scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight - band) / 2;
    };
    setHalfway(scrollerRoot);
    let under: Element | null = document.elementFromPoint(cx, cy);
    while (
      under !== null &&
      under !== scrollerRoot &&
      !(
        under.scrollHeight > under.clientHeight &&
        /auto|scroll/.test(getComputedStyle(under).overflowY)
      )
    ) {
      under = under.parentElement;
    }
    if (under !== null && under !== scrollerRoot) setHalfway(under);
    return [cx, cy];
  }, RUN * NOTCH);
  tab.target = { x, y };
  await tab.page.mouse.move(x, y);
  await tab.quiet(600);
  return {};
};

const wheelStep = async (tab: Tab): Promise<void> => {
  await tab.page.mouse.wheel(0, NOTCH * WAYS[tab.sample % WAYS.length]!);
};

const chipsHalfway =
  (key: string, layer: string) =>
  async (tab: Tab): Promise<Goals> => {
    await halfway(tab);
    await unfocusPage(tab.page);
    await tab.page.keyboard.press(key);
    await until(
      tab.page,
      (sel: string) =>
        [...document.querySelectorAll(`${sel} .lf-chip-seat`)].some((seat) =>
          seat.checkVisibility(),
        ),
      `${layer} never drew a chip`,
      layer,
    );
    await tab.quiet(600);
    return {};
  };

const announceLayout = async (tab: Tab): Promise<Goals> => {
  await halfway(tab);
  await layoutPasses.call("layOut", tab.page);
  await layoutPasses.waitFor("passesCounted", tab.page, { timeout: DEADLINE_MS });
  return {};
};

const wheelIntoStaleBand = async (tab: Tab): Promise<void> => {
  const viewport = tab.page.viewportSize();
  if (viewport === null) throw userError("page has no viewport size");
  await tab.page.mouse.wheel(0, 2 * viewport.height);
};

const writeWords = async (tab: Tab): Promise<number> => {
  const started = epochMs();
  await tab.page.evaluate(
    ([selector, sample]: readonly [string, number]) => {
      const paragraphs = document.querySelectorAll(selector);
      const prose = paragraphs[paragraphs.length >> 1]!;
      (prose.firstChild as Text).data = `, ${sample} events, with a `;
    },
    [SECOND_PROSE, tab.sample] as const,
  );
  return started;
};

const hoverStep = async (tab: Tab): Promise<void> => {
  const lines = WAYS.slice(0, (tab.sample % WAYS.length) + 1).reduce(
    (a, b) => a + b,
    0,
  );
  await tab.page.mouse.move(
    tab.target["x"] as number,
    (tab.target["y"] as number) + LINE * lines,
  );
};

const focusTreeRow = async (tab: Tab): Promise<Goals> => {
  const trees = tab.page.locator("lf-file-tree");
  const mid = Math.floor((await trees.count()) / 2);
  await trees.nth(mid).locator('[role="treeitem"]').first().focus();
  await tab.quiet(600);
  return {};
};

const focusChart = async (tab: Tab): Promise<Goals> => {
  const charts = tab.page.locator("lf-chart[data-lf-rendered][tabindex]");
  const mid = Math.floor((await charts.count()) / 2);
  await charts.nth(mid).focus();
  await tab.quiet(600);
  return {};
};

const enterPlaygroundTitle = async (tab: Tab): Promise<Goals> => {
  await tab.page.locator('lf-playground input[name="title"]').first().click();
  await tab.quiet(600);
  return {};
};

const focusPlaygroundRange = async (tab: Tab): Promise<Goals> => {
  await tab.page.locator('lf-playground input[type="range"]').first().focus();
  await tab.quiet(600);
  return {};
};

const focusFilm = async (tab: Tab): Promise<Goals> => {
  await tab.page.locator(FILM_PLAY).first().focus();
  await tab.quiet(600);
  return {};
};

const aimAtTrace = async (tab: Tab): Promise<Goals> => {
  const timelines = tab.page.locator(`${SHOWN_RULER} >> visible=true`);
  const ruler = timelines.nth(Math.floor((await timelines.count()) / 2));
  await ruler.scrollIntoViewIfNeeded();
  const box = await ruler.boundingBox();
  if (box === null) throw userError("missing bounding box for trace ruler");
  tab.target = { x: box.x, y: box.y + box.height / 2, width: box.width };
  await tab.quiet(600);
  return {};
};

const scrubStep = async (tab: Tab): Promise<void> => {
  const stepsSum = WAYS.slice(0, (tab.sample % WAYS.length) + 1).reduce(
    (a, b) => a + b,
    0,
  );
  const at = 0.3 + 0.1 * stepsSum;
  const x =
    (tab.target["x"] as number) +
    (tab.target["width"] as number) * Math.min(0.9, Math.max(0.1, at));
  await tab.page.mouse.move(x, tab.target["y"] as number);
  await tab.page.mouse.down();
  await tab.page.mouse.up();
};

const arrowStep =
  (keys: readonly [string, string] = ["ArrowRight", "ArrowLeft"]) =>
  async (tab: Tab): Promise<void> => {
    const way = WAYS[tab.sample % WAYS.length]!;
    await tab.page.keyboard.press(way > 0 ? keys[0] : keys[1]);
  };

const holdAlt = async (tab: Tab): Promise<void> => {
  if (tab.sample % 2 !== 0) await tab.page.keyboard.up("Alt");
  else await tab.page.keyboard.down("Alt");
};

const designKey = key("l");

const drawKey = key("w");

const enterDesign = async (tab: Tab): Promise<Goals> => {
  await unfocusPage(tab.page);
  const centres = await tab.page.evaluate((): Array<readonly [number, number]> => {
    const controls = [...document.querySelectorAll("[role=tab]")].slice(0, 2);
    controls[0]!.scrollIntoView({ block: "nearest" });
    return controls.map((control) => {
      const box = control.getBoundingClientRect();
      return [box.x + box.width / 2, box.y + box.height / 2] as const;
    });
  });
  tab.target = { centres };
  await tab.page.mouse.move(centres[0]![0], centres[0]![1]);
  await designKey(tab);
  await tab.quiet(600);
  return {};
};

const inspectStep = async (tab: Tab): Promise<void> => {
  const centres = tab.target["centres"] as ReadonlyArray<readonly [number, number]>;
  const [x, y] = centres[(tab.sample + 1) % 2]!;
  await tab.page.mouse.move(x, y);
};

const openPicker = async (tab: Tab): Promise<Goals> => {
  await enterDesign(tab);
  await tab.page.keyboard.press("s");
  await tab.page.keyboard.press("Shift+Tab");
  await tab.quiet(600);
  return {};
};

const pickStep = async (tab: Tab): Promise<void> => {
  const way = WAYS[tab.sample % WAYS.length]!;
  await tab.page.keyboard.press(way > 0 ? "Shift+Tab" : "Tab");
};

const leavePicker = async (tab: Tab): Promise<void> => {
  await tab.page.keyboard.press("Escape");
  await designKey(tab);
};

const openGoTo = async (tab: Tab): Promise<Goals> => {
  await unfocusPage(tab.page);
  await tab.page.keyboard.press("g");
  const { prefix } = await until(
    tab.page,
    (): { readonly prefix: string } | null => {
      const codes = [...document.querySelectorAll<HTMLElement>(".lf-go-to-hint")]
        .filter((chip) => chip.checkVisibility({ visibilityProperty: true }))
        .map((chip) => chip.dataset["lfHintCode"] ?? "");
      return codes.length > 0
        ? { prefix: codes.find((code) => code.length > 1)?.[0] ?? "" }
        : null;
    },
    "Go-to never drew its map",
  );
  if (!prefix) {
    throw userError(
      `${tab.page.url()}: every Go-to code is one letter, so the hint input has no ` +
        "letter that narrows the map; measure it on a larger `contents` page",
    );
  }
  tab.target = { prefix };
  await tab.quiet(600);
  return {};
};

const hintLetter = async (tab: Tab): Promise<void> => {
  await tab.page.keyboard.press(
    tab.sample % 2 !== 0 ? "Escape" : (tab.target["prefix"] as string),
  );
};

const unfocus = async (tab: Tab): Promise<Goals> => {
  await unfocusPage(tab.page);
  return {};
};

const armGoTo = key("g");

const leaveAnchoredCommentBox = async (tab: Tab): Promise<void> => {
  await tab.page.keyboard.press("Escape");
  await tab.page.keyboard.press("Escape");
};

const centreFn = (selector: string): readonly [number, number] | null => {
  const node = document.querySelector(selector);
  if (!node?.checkVisibility()) return null;
  const box = node.getBoundingClientRect();
  return [box.x + box.width / 2, box.y + box.height / 2];
};

const openAnnotations = async (tab: Tab): Promise<Goals> => {
  await halfway(tab);
  const doors = MENU_ROWS.slice(0, -1);
  const row = MENU_ROWS.at(-1)!;
  if (!(await tab.page.locator(".lf-fp-field").first().isVisible())) {
    await tab.page.keyboard.press(".");
  }
  for (const door of doors) {
    const [x, y] = await until(tab.page, centreFn, `${door} never showed`, door);
    await tab.page.mouse.click(x, y);
  }
  tab.target["row"] = await until(tab.page, centreFn, "Capture area never showed", row);
  await tab.quiet(600);
  return {};
};

const captureToggle = async (tab: Tab): Promise<void> => {
  if (tab.sample % 2 !== 0) {
    await tab.page.keyboard.press("Escape");
  } else {
    const [x, y] = tab.target["row"] as readonly [number, number];
    await tab.page.mouse.click(x, y);
  }
};

const aimAtTitle = async (tab: Tab): Promise<Goals> => {
  const title = tab.page.locator("h1").first();
  await title.scrollIntoViewIfNeeded();
  const box = await title.boundingBox();
  if (box === null) throw userError("missing bounding box for h1");
  await tab.page.mouse.move(box.x + 8, box.y + box.height / 2);
  await tab.quiet(600);
  return {};
};

const tripleClick = async (tab: Tab): Promise<void> => {
  for (const clickCount of [1, 2, 3]) {
    await tab.page.mouse.down({ clickCount });
    await tab.page.mouse.up({ clickCount });
    await rendered(tab.page);
  }
};

const writeComment = async (tab: Tab, nth = 0): Promise<Goals> => {
  tab.words = `Bench comment ${tab.bench.serial()}.`;
  await tab.page.evaluate(() => getSelection()?.removeAllRanges());
  await until(
    tab.page,
    () => !document.querySelector(".lf-response-control")?.checkVisibility(),
    "the earlier selection's comment control never went",
  );
  const [x, y] = await tab.page.evaluate((idx: number): readonly [number, number] => {
    const title = document.querySelector("h1")!;
    const passage =
      [...document.querySelectorAll("p")].filter(
        (p) =>
          Boolean(
            title.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING,
          ) &&
          !p.closest("[contenteditable]") &&
          p.checkVisibility(),
      )[idx] ?? title;
    passage.scrollIntoView({ block: "nearest" });
    const box = passage.getBoundingClientRect();
    return [box.x, box.y];
  }, nth);
  await tab.page.mouse.move(x + 2, y + 10);
  await tab.page.mouse.down();
  await tab.page.mouse.move(x + 200, y + 10, { steps: 8 });
  await tab.page.mouse.up();
  await until(
    tab.page,
    () => (CSS.highlights.get("lf-pending")?.size ?? 0) > 0,
    "the selection was never marked",
  );
  await tab.page.locator(".lf-response-control").click();
  await tab.page.locator(".lf-anchored-comment-box-draft leaf-text").focus();
  await tab.page.keyboard.insertText(tab.words);
  return {
    painted: ["message", tab.words],
    shown: ["delivered", { kind: "comment" }],
  };
};

const openDraft = async (tab: Tab): Promise<Goals> => {
  await writeComment(tab, 2);
  await tab.page.keyboard.insertText(" Its words fill the least width ");
  await tab.quiet(600);
  return {};
};

const emptyDraft = async (tab: Tab): Promise<Goals> => {
  const editor = tab.page.locator(".lf-anchored-comment-box-draft leaf-text");
  if (!(await editor.first().isVisible())) {
    await writeComment(tab, 2);
  }
  await editor.first().focus();
  await tab.page.keyboard.press("ControlOrMeta+a");
  await tab.page.keyboard.press("Backspace");
  await until(
    tab.page,
    () => document.activeElement?.closest(".lf-anchored-comment-box-draft") != null,
    "the empty comment box never took the caret",
  );
  await tab.quiet(600);
  return {};
};

const dropDraft = async (tab: Tab): Promise<void> => {
  await tab.page.keyboard.press("ControlOrMeta+a");
  await tab.page.keyboard.press("Backspace");
  await tab.page.keyboard.press("Escape");
};

const aimAtLine = async (tab: Tab): Promise<Goals> => {
  await tab.page.mouse.move(4, 4);
  const control = tab.page
    .locator("#patch .lf-diff-line-comment")
    .nth(2 + 3 * tab.sample);
  await control.scrollIntoViewIfNeeded();
  const box = await control.boundingBox();
  if (box === null)
    throw userError("missing bounding box for diff line comment control");
  await tab.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await tab.quiet(600);
  return { painted: ["anchoredCommentBox", "patch"] };
};

const putAwayLineBox = async (tab: Tab): Promise<void> => {
  await tab.page.keyboard.press("Escape");
  await until(
    tab.page,
    () => !document.getElementById("patch")?.querySelector(".lf-anchored-comment-box"),
    "the diff's comment box never closed",
  );
};

const send = key("ControlOrMeta+Enter");

const aimAtResolve = async (tab: Tab): Promise<Goals> => {
  for (let i = 0; i < 2; i++) await tab.page.keyboard.press("Escape");
  await tab.page.mouse.move(4, 4);
  await ended(tab.page);
  await writeComment(tab, 1);
  await send(tab);
  const resolve = tab.page.locator(".lf-margin-preview .lf-resolve");
  await resolve.waitFor({ state: "visible" });
  await ended(tab.page);
  const box = await resolve.boundingBox();
  if (box === null) throw userError("missing bounding box for resolve control");
  await tab.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await tab.quiet(400);
  return {
    painted: ["messageLeft", tab.words],
    shown: ["delivered", { kind: "resolve" }],
  };
};

const liftCard = async (tab: Tab): Promise<Goals> => {
  const found = await tab.page.evaluate((): readonly [string, string] | null => {
    for (const card of document.querySelectorAll("lf-card")) {
      const left = card.parentElement?.previousElementSibling;
      if (left?.matches("lf-column")) return [card.id, left.id];
    }
    return null;
  });
  if (found === null) {
    throw userError("no card on the page has a column left of it");
  }
  const [card, to] = found;
  await tab.page.locator(`#${card} .lf-grip`).focus();
  await tab.page.keyboard.press("Enter");
  await tab.page.keyboard.press("ArrowLeft");
  return {
    painted: ["card", { card, to }],
    shown: ["delivered", { kind: "action", unit: card }],
  };
};

const dropCard = key("Enter");

const isSelectorVisibleFn = (selector: string): boolean =>
  Boolean(document.querySelector(selector)?.checkVisibility());

const askAgent = async (tab: Tab): Promise<Goals> => {
  if (!tab.bench.thread) {
    const created = await tab.bench.leaf(
      "thread",
      "create",
      "--title",
      "Bench thread",
      tab.bench.directory,
      "--text",
      THREAD_TEXT,
    );
    tab.bench.thread = (JSON.parse(created) as { readonly id: string }).id;
    await told(tab.page);
  }
  const serial = tab.bench.serial();
  const question = `Bench question ${serial}.`;
  tab.words = `Bench reply ${serial}.`;
  const message = `${PANEL_THREAD}[data-lf-thread="${tab.bench.thread}"] .lf-msg`;
  if (!(await tab.page.evaluate(isSelectorVisibleFn, message))) {
    await goToThreads(tab.page);
    await tab.page.locator(`.lf-fp-thread[data-lf-key="${tab.bench.thread}"]`).click();
    await until(
      tab.page,
      isSelectorVisibleFn,
      "the agent thread never opened",
      message,
    );
  }
  await tab.page.locator(".lf-fp-field leaf-text").focus();
  await tab.page.keyboard.insertText(question);
  await tab.page.keyboard.press("ControlOrMeta+Enter");
  await until(
    tab.page,
    ([selector, words]: readonly [string, string]) =>
      [...document.querySelectorAll(selector)].some(
        (node) => (node.textContent ?? "").includes(words) && node.checkVisibility(),
      ),
    "the user's turn never showed",
    [message, question] as const,
  );
  const delivery = await tab.bench.delivery();
  const matched = delivery.batches
    .flatMap((batch) => batch.events)
    .find((event) => event.text === question);
  if (!matched?.answer?.ref) {
    throw userError(`delivery lacked question ${JSON.stringify(question)}`);
  }
  tab.target = { ref: matched.answer.ref };
  await ended(tab.page);
  return { painted: ["message", tab.words] };
};

const agentReply = (tab: Tab): Promise<number> =>
  tab.bench.written([
    "thread",
    "reply",
    tab.target["ref"] as string,
    "--done",
    "--text",
    tab.words,
  ]);

const nameSeatedReply = async (tab: Tab): Promise<Goals> => {
  const reply = tab.page.locator(
    '#seat-1 .lf-diff-rows [data-lf-thread="c0"] .lf-thread-reply leaf-text',
  );
  if (!(await reply.evaluate((box) => box.matches(":focus-within")))) {
    await reply.click();
  }
  tab.words = `Bench seated reply ${tab.bench.serial()}.`;
  return { painted: ["seated", tab.words] };
};

const agentSeatedReply = (tab: Tab): Promise<number> =>
  tab.bench.written([
    "thread",
    "reply",
    tab.bench.directory,
    "c0",
    "--text",
    tab.words,
  ]);

const nameStatus = async (tab: Tab): Promise<Goals> => {
  if (!tab.bench.task) {
    const created = await tab.bench.leaf(
      "task",
      "create",
      tab.bench.directory,
      "page",
      "--title",
      "Bench task",
    );
    tab.bench.task = (JSON.parse(created) as { readonly id: string }).id;
    await told(tab.page);
  }
  tab.words = `Bench status ${tab.bench.serial()}`;
  return { painted: ["status", tab.words] };
};

const agentStatus = (tab: Tab): Promise<number> =>
  tab.bench.written([
    "task",
    "status",
    tab.bench.directory,
    tab.bench.task,
    "running",
    "--text",
    tab.words,
  ]);

const nameRevision = async (tab: Tab): Promise<Goals> => {
  tab.words = `Bench revision ${tab.bench.serial()}.`;
  const id = `bench-revision-${tab.words.split(" ").at(-1)!.replace(/\.$/, "")}`;
  tab.target = { id };
  const revision = (await tab.page.evaluate(() => window.__leafBench.revision())) + 1;
  return {
    painted: ["revision", { revision, id, words: tab.words }],
  };
};

const agentRevision = async (tab: Tab): Promise<number> => {
  const source = path.join(tab.bench.directory, "index.html");
  const markup = fs.readFileSync(source, "utf8");
  const paragraph = `<p id="${tab.target["id"] as string}">${tab.words}</p>`;
  fs.writeFileSync(source, markup.replace("</h1>", `</h1>${paragraph}`), "utf8");
  return Number(fs.statSync(source, { bigint: true }).mtimeNs) / 1e6;
};

const agentStamp = async (tab: Tab): Promise<number> => {
  const saved = await agentRevision(tab);
  await tab.bench.leaf("page", "stamp", tab.bench.directory, "--text", tab.words);
  return saved;
};

const firstLine = (d: number): string => `#d${d} .lf-text-document-run > div`;

const tabControlCentreFn = (panel: string): readonly [number, number] => {
  const control = document.querySelector(`[role=tab][aria-controls="${panel}"]`)!;
  control.scrollIntoView({ block: "nearest" });
  const box = control.getBoundingClientRect();
  return [box.x + box.width / 2, box.y + box.height / 2];
};

const aimAtTab = async (tab: Tab): Promise<Goals> => {
  const d = tab.sample + 1;
  const [x, y] = await tab.page.evaluate(tabControlCentreFn, `t${d}`);
  await tab.page.mouse.move(x, y);
  await tab.quiet(600);
  return { painted: ["shows", [firstLine(d), ""]] };
};

const openTabs = async (tab: Tab): Promise<Goals> => {
  if (await tab.page.evaluate(metFactFn, ["searching", undefined] as const)) {
    await tab.page.keyboard.press("Escape");
  }
  const count = await tab.page.evaluate(
    () => document.querySelectorAll("#docs [role=tab]").length,
  );
  for (let d = 1; d < count; d++) {
    const [x, y] = await tab.page.evaluate(tabControlCentreFn, `t${d}`);
    await tab.page.mouse.click(x, y);
    await until(
      tab.page,
      (docIdx: number): boolean => {
        const row = document.querySelector(`#d${docIdx} .lf-text-document-run > div`);
        if (!row?.checkVisibility()) return false;
        for (const [name, highlight] of CSS.highlights) {
          if (name.startsWith("lf-token-")) {
            for (const range of highlight) {
              if (range.startContainer === row.firstChild) return true;
            }
          }
        }
        return false;
      },
      "an opened tab's lines were never coloured",
      d,
    );
  }
  await ended(tab.page);
  await halfway(tab);
  tab.target["run"] = await tab.page.evaluate(
    ([x, y]: readonly [number, number]) =>
      document
        .elementFromPoint(x, y)!
        .closest(".lf-text-document-run")!
        .getBoundingClientRect().height,
    [tab.target["x"] as number, tab.target["y"] as number] as const,
  );
  return {};
};

const runStep = async (tab: Tab): Promise<void> => {
  await tab.page.mouse.wheel(
    0,
    (tab.target["run"] as number) * WAYS[tab.sample % WAYS.length]!,
  );
};

const nameChange = async (tab: Tab): Promise<Goals> => {
  const d = await tab.page.evaluate(() =>
    Number(
      document
        .querySelector('#docs [role=tab][aria-selected="true"]')!
        .getAttribute("aria-controls")!
        .slice(1),
    ),
  );
  tab.words = `# Bench change ${tab.bench.serial()}`;
  const valuePath = path.join(path.dirname(tab.bench.directory), `s${d}.json`);
  fs.writeFileSync(valuePath, JSON.stringify(documentText(d, tab.words)), "utf8");
  tab.target = { source: `s${d}`, value: valuePath };
  return { painted: ["shows", [firstLine(d), tab.words]] };
};

const agentData = (tab: Tab): Promise<number> => {
  const source = tab.target["source"] as string;
  return tab.bench.written(
    [
      "data",
      "set",
      tab.bench.directory,
      source,
      "--file",
      tab.target["value"] as string,
    ],
    dataPublicationPath(tab.bench.directory, source),
  );
};

const aimAtSearch = async (tab: Tab): Promise<Goals> => {
  await unfocusPage(tab.page);
  await tab.quiet(400);
  return { painted: ["searching", null] };
};

const openSearch = key("/");

const emptySearch = async (tab: Tab): Promise<Goals> => {
  if (!(await tab.page.evaluate(metFactFn, ["searching", undefined] as const))) {
    await aimAtSearch(tab);
    await openSearch(tab);
    await until(tab.page, metFactFn, "search never opened", [
      "searching",
      undefined,
    ] as const);
  }
  await tab.page.keyboard.press("ControlOrMeta+a");
  await tab.page.keyboard.press("Backspace");
  await tab.quiet(600);
  return { painted: ["searched", WORD] };
};

const searchWord = async (tab: Tab): Promise<void> => {
  await tab.page.keyboard.insertText(WORD);
};

const putAwayMap = async (tab: Tab): Promise<void> => {
  if (
    await tab.page.evaluate(() =>
      Boolean(document.querySelector(".lf-page-map-dialog[open]")),
    )
  ) {
    await tab.page.keyboard.press("Escape");
  }
};

const aimAtMap = async (tab: Tab): Promise<Goals> => {
  await putAwayMap(tab);
  await unfocusPage(tab.page);
  await tab.quiet(400);
  return {};
};

const openMap = async (tab: Tab): Promise<void> => {
  await tab.page.keyboard.press("g");
  await rendered(tab.page);
  await tab.page.keyboard.press("Shift+P");
};

const putAwayReference = async (tab: Tab): Promise<void> => {
  if (await tab.page.evaluate(referenceOpenFn)) {
    await tab.page.keyboard.press("Escape");
  }
};

const aimAtReference = async (tab: Tab): Promise<Goals> => {
  await putAwayReference(tab);
  await unfocusPage(tab.page);
  await tab.quiet(400);
  return { painted: ["shows", [".lf-command-reference", "Threads"]] };
};

const openReference = key("?");

const enterReference = async (tab: Tab): Promise<Goals> => {
  if (!(await tab.page.evaluate(referenceOpenFn))) {
    await unfocusPage(tab.page);
    await openReference(tab);
    await until(tab.page, referenceOpenFn, "the command reference never opened");
  }
  await tab.page.locator(".lf-command-reference-search input").focus();
  await tab.page.keyboard.press("ControlOrMeta+a");
  await tab.page.keyboard.press("Backspace");
  await tab.quiet(600);
  return {};
};

const putAwayPanel = async (tab: Tab): Promise<void> => {
  for (let i = 0; i < 3; i++) {
    const open = await tab.page.evaluate(() =>
      Boolean(
        document.querySelector("leaf-floating-panel")?.hasAttribute("data-lf-open"),
      ),
    );
    if (open) await tab.page.keyboard.press("Escape");
  }
};

const aimAtErrors = async (tab: Tab): Promise<Goals> => {
  await putAwayPanel(tab);
  await raisedErrors.call("raiseAll", tab.page, [
    "Bench error 1",
    "Bench error 2",
    "Bench error 3",
  ]);
  await openMenu(tab.page);
  await aimAtPress('.lf-fp-item[data-lf-row="errors"]')(tab);
  return { painted: ["shows", [ERRORS, "Bench error 3"]] };
};

const dismissErrors = async (tab: Tab): Promise<void> => {
  await tab.page.locator(ERRORS).getByRole("button", { name: "Dismiss all" }).click();
  await putAwayPanel(tab);
};

const aimAtVersions = async (tab: Tab): Promise<Goals> => {
  await putAwayPanel(tab);
  await openMenu(tab.page);
  await aimAtPress('.lf-fp-item[data-lf-row="versions"]')(tab);
  return { painted: ["shows", [panelView("versions"), "Showing"]] };
};

// Every input, in the order a pass takes them. Those that open the panel's views or
// add threads and tasks come after those on the page's own content, and `select` comes
// after any revision (which the runtime holds back while a user selection stands beside
// what it changes). Design mode, Draw mode and Capture area run before any input adds a
// mark or opens a tab. Inputs that open tabs follow inputs on the first shown document,
// and page search runs before `browse` since each tab `browse` opens keeps its syntax
// colour for every later input.
export const INPUTS: Readonly<Record<string, Input>> = {
  click: makeInput(press, {
    count: 4,
    ready: aimAtOption,
    each: false,
    paints: true,
    after: 400,
    needs: "lf-option",
  }),
  "flip-shot": makeInput(press, {
    count: 12,
    ready: aimAtShot,
    each: false,
    after: 80,
    needs: "lf-shot .lf-shotcomparison",
  }),
  key: makeInput(typeLetter, {
    count: 20,
    ready: enterField,
    leave: putAwayPanel,
    each: false,
    after: 60,
  }),
  leave: makeInput(escape, {
    count: 4,
    ready: enterField,
    leave: putAwayPanel,
    after: 200,
  }),
  edit: makeInput(typeLetter, {
    count: 20,
    ready: openEditor,
    leave: escape,
    each: false,
    after: 60,
    needs: "lf-draft",
  }),
  "file-key": makeInput(typeLetter, {
    count: 20,
    ready: openFileEditor,
    each: false,
    after: 60,
    needs: "lf-file-editor",
  }),
  tab: makeInput(tabStep, {
    count: 18,
    ready: focusOption,
    leave: backAtOption,
    each: false,
    after: 100,
    needs: "lf-option",
  }),
  // The first Tab across a long listing: Chromium's search for the next stop styles and
  // lays out each run of rows it skips (`content-visibility: auto`, text-document.css),
  // so this grows with the listing. It runs before any input that scrolls the listing
  // into view, since a run drawn once is cheap to cross again.
  "tab-across": makeInput(key("Tab"), {
    ready: focusListing,
    leave: (tab) => unfocusPage(tab.page),
    after: 100,
    needs: "lf-text-document",
    whole: true,
  }),
  walk: makeInput(walkStep, {
    count: 8,
    ready: halfway,
    each: false,
    after: 300,
    needs: "lf-option",
  }),
  scroll: makeInput(wheelStep, {
    count: 32,
    ready: halfway,
    each: false,
    after: 50,
  }),
  "hint-scroll": makeInput(wheelStep, {
    count: 32,
    ready: chipsHalfway("g", ".lf-go-to-hints"),
    leave: escape,
    each: false,
    after: 50,
  }),
  "pick-scroll": makeInput(wheelStep, {
    count: 32,
    ready: chipsHalfway("s", ".lf-select-mode-hints"),
    leave: escape,
    each: false,
    after: 50,
  }),
  "wheel-after-layout": makeInput(wheelIntoStaleBand, {
    count: 8,
    ready: announceLayout,
    after: 120,
    needs: ".lf-margin-cluster",
  }),
  "chart-step": makeInput(arrowStep(), {
    count: 16,
    ready: focusChart,
    each: false,
    after: 80,
    needs: "lf-chart",
  }),
  "tree-step": makeInput(arrowStep(["ArrowDown", "ArrowUp"]), {
    count: 16,
    ready: focusTreeRow,
    each: false,
    after: 80,
    needs: "lf-file-tree",
  }),
  "tree-fold": makeInput(press, {
    count: 4,
    ready: aimAtPress('lf-file-tree [role="treeitem"][aria-expanded]'),
    each: false,
    after: 100,
    needs: "lf-file-tree",
  }),
  "prose-fold": makeInput(press, {
    count: 4,
    ready: aimAtPress("lf-prose-diff .lf-prose-diff-fold > summary"),
    each: false,
    after: 100,
    needs: "lf-prose-diff",
  }),
  "film-step": makeInput(arrowStep(), {
    count: 16,
    ready: focusFilm,
    each: false,
    after: 80,
    needs: FILM_PLAY,
  }),
  scrub: makeInput(scrubStep, {
    count: 16,
    ready: aimAtTrace,
    each: false,
    after: 80,
    needs: SHOWN_RULER,
  }),
  "playground-key": makeInput(typeLetter, {
    count: 20,
    ready: enterPlaygroundTitle,
    each: false,
    after: 60,
    needs: "lf-playground",
  }),
  "playground-step": makeInput(arrowStep(), {
    count: 16,
    ready: focusPlaygroundRange,
    each: false,
    after: 60,
    needs: "lf-playground",
  }),
  hover: makeInput(hoverStep, {
    count: 32,
    ready: halfway,
    each: false,
    after: 50,
  }),
  write: makeInput(writeWords, {
    count: 16,
    each: false,
    after: 60,
    needs: SECOND_PROSE,
  }),
  aim: makeInput(holdAlt, {
    count: 8,
    ready: halfway,
    each: false,
    after: 100,
  }),
  design: makeInput(designKey, {
    count: 2,
    ready: halfway,
    each: false,
    after: 400,
  }),
  inspect: makeInput(inspectStep, {
    count: 16,
    ready: enterDesign,
    leave: designKey,
    each: false,
    after: 50,
    needs: "[role=tab]",
  }),
  pick: makeInput(pickStep, {
    count: 16,
    ready: openPicker,
    leave: leavePicker,
    each: false,
    after: 100,
    needs: "[role=tab]",
  }),
  part: makeInput(press, {
    count: 4,
    ready: enterDesign,
    leave: leaveAnchoredCommentBox,
    after: 400,
    needs: "[role=tab]",
  }),
  hint: makeInput(hintLetter, {
    count: 16,
    ready: openGoTo,
    leave: escape,
    each: false,
    after: 100,
    needs: "lf-toc#contents",
  }),
  arm: makeInput(armGoTo, {
    count: 8,
    ready: unfocus,
    leave: escape,
    after: 400,
    needs: "lf-toc",
  }),
  draw: makeInput(drawKey, {
    count: 2,
    ready: halfway,
    each: false,
    after: 400,
  }),
  capture: makeInput(captureToggle, {
    count: 2,
    ready: openAnnotations,
    each: false,
    after: 400,
  }),
  data: makeInput(agentData, {
    count: 2,
    ready: nameChange,
    paints: true,
    after: 600,
    needs: DOCUMENTS,
    agent: true,
  }),
  revision: makeInput(agentRevision, {
    count: 2,
    ready: nameRevision,
    paints: true,
    after: 600,
    needs: "h1",
    agent: true,
    whole: true,
  }),
  stamp: makeInput(agentStamp, {
    ready: nameRevision,
    paints: true,
    after: 600,
    needs: "h1",
    agent: true,
    whole: true,
  }),
  select: makeInput(tripleClick, {
    count: 4,
    ready: aimAtTitle,
    each: false,
    after: 400,
    needs: "h1",
  }),
  map: makeInput(openMap, {
    count: 4,
    ready: aimAtMap,
    leave: putAwayMap,
    after: 400,
    needs: MARGIN_ROW,
    whole: true,
  }),
  reference: makeInput(openReference, {
    count: 4,
    ready: aimAtReference,
    leave: putAwayReference,
    after: 400,
    whole: true,
  }),
  "reference-key": makeInput(typeLetter, {
    count: 16,
    ready: enterReference,
    leave: putAwayReference,
    after: 60,
  }),
  errors: makeInput(press, {
    count: 4,
    ready: aimAtErrors,
    leave: dismissErrors,
    paints: true,
    after: 400,
  }),
  versions: makeInput(press, {
    count: 4,
    ready: aimAtVersions,
    leave: putAwayPanel,
    paints: true,
    after: 400,
  }),
  draft: makeInput(typeLetter, {
    count: 20,
    ready: openDraft,
    leave: dropDraft,
    each: false,
    after: 60,
    needs: "h1",
  }),
  "draft-start": makeInput(typeLetter, {
    count: 8,
    ready: emptyDraft,
    leave: dropDraft,
    after: 60,
    needs: "h1",
  }),
  open: makeInput(press, {
    count: 4,
    ready: aimAtLine,
    leave: putAwayLineBox,
    paints: true,
    after: 400,
    needs: "#patch",
  }),
  fold: makeInput(press, {
    count: 4,
    ready: aimAtPress("lf-call-diff .lf-call-group-summary"),
    each: false,
    after: 100,
    needs: "lf-call-diff",
  }),
  "atlas-worker": makeInput(press, {
    count: 4,
    ready: aimAtPress("lf-atlas-worker .atlas-worker-state"),
    each: false,
    after: 100,
    needs: "lf-atlas-worker",
  }),
  gloss: makeInput(press, {
    count: 4,
    ready: aimAtPress(BENCH_GLOSS),
    each: false,
    after: 100,
    needs: BENCH_GLOSS,
  }),
  decide: makeInput(press, {
    count: 4,
    ready: aimAtAccept,
    paints: true,
    after: 400,
    needs: ACCEPT,
  }),
  undo: makeInput(press, {
    count: 4,
    ready: aimAtUndo,
    paints: true,
    after: 400,
    needs: ACCEPT,
  }),
  dial: makeInput(press, {
    count: 4,
    ready: aimAtDepth,
    paints: true,
    after: 400,
    needs: BENCH_DIAL,
    whole: true,
  }),
  comment: makeInput(send, {
    ready: writeComment,
    paints: true,
    after: 400,
    needs: "h1",
  }),
  resolve: makeInput(press, {
    ready: aimAtResolve,
    paints: true,
    after: 400,
    needs: "h1",
  }),
  move: makeInput(dropCard, {
    ready: liftCard,
    paints: true,
    after: 400,
    needs: "lf-card",
  }),
  reply: makeInput(agentReply, {
    ready: askAgent,
    paints: true,
    after: 300,
    agent: true,
  }),
  "seated-reply": makeInput(agentSeatedReply, {
    ready: nameSeatedReply,
    paints: true,
    after: 300,
    agent: true,
    needs: "#seat-1",
  }),
  status: makeInput(agentStatus, {
    ready: nameStatus,
    paints: true,
    after: 300,
    agent: true,
  }),
  reveal: makeInput(press, {
    count: 2,
    ready: aimAtTab,
    paints: true,
    after: 600,
    needs: DOCUMENTS,
  }),
  search: makeInput(openSearch, {
    ready: aimAtSearch,
    after: 400,
    needs: "lf-text-document",
  }),
  matches: makeInput(searchWord, {
    ready: emptySearch,
    after: 400,
    needs: "lf-text-document, lf-toc",
    whole: true,
  }),
  browse: makeInput(runStep, {
    count: 16,
    ready: openTabs,
    each: false,
    after: 300,
    needs: DOCUMENTS,
  }),
};

/** Whether the page holds what input `name` needs, asked directly of the document. */
export const holds = async (tab: Tab, name: string): Promise<boolean> => {
  const needs = INPUTS[name]!.needs;
  if (!needs) return true;
  return tab.page.evaluate(
    (sel: string) => Boolean(document.querySelector(sel)),
    needs,
  );
};
