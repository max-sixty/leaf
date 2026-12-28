/**
 * User and agent input drivers (`INPUTS`) and per-pass page session helpers for
 * `leaf-dev bench`.
 */
import fs from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Path } from "effect";
import type * as Playwright from "playwright-core";
import { errorMessage } from "../../../../server/platform/refusals.ts";
import { DATA_SOURCE_RECORD, sourceFilePath } from "../../../../server/source/data.ts";
import { blurActive } from "../../../leaf_dev/in_page/browser_probes.ts";
import type * as LayoutPassesMod from "../../../leaf_dev/in_page/layout_passes.ts";
import type * as RaisedErrorsMod from "../../../leaf_dev/in_page/raised_errors.ts";
import { armEnvironment } from "../../lib/arms.ts";
import {
  goToThreads,
  inPage,
  openMenu,
  PANEL,
  panelView,
  rendered,
  waitUntilReady,
} from "../../lib/browser.ts";
import { decodeDeliveryJsonSync, userError } from "../../lib/cli.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import type { ServedPage } from "../../lib/visits.ts";
import { documentText, WORD } from "./pages.ts";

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

const PAGE_MAP = ".lf-page-map-dialog[open]";
const REFERENCE = ".lf-command-reference[open]";
const FIRST_OPTION = ".lf-pick";

const layoutPasses = inPage<typeof LayoutPassesMod>(
  "dev/leaf_dev/in_page/layout_passes.js",
);
const raisedErrors = inPage<typeof RaisedErrorsMod>(
  "dev/leaf_dev/in_page/raised_errors.js",
);

const effectPath = Effect.runSync(Path.Path.pipe(Effect.provide(BunServices.layer)));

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

const tripsEndedFn = (): boolean => {
  const entry = document.querySelector<
    HTMLElement & { readonly lfReadiness?: (held: null) => string | null }
  >("script[data-lf-entry]");
  return entry?.lfReadiness?.(null) === null && window.__leafBench.quiet();
};

/** What an input's `ready` finds on the page for its `act` to use. */
interface Target {
  x: number;
  y: number;
  width: number;
  centres: ReadonlyArray<readonly [x: number, y: number]>;
  prefix: string;
  ref: string;
  id: string;
  run: number;
  source: string;
  value: string;
}

export type Tab = ReturnType<typeof createTab>;

/**
 * `page` showing `served`, with the arm's `leaf` commands run as a live Claude Code
 * session tied to this process's PID, so the page reads its agent as active.
 */
export const createTab = (page: Playwright.Page, served: ServedPage) => {
  let serial = 0;
  const { directory } = served;
  const env = armEnvironment({
    XDG_STATE_HOME: served.state,
    CLAUDE_CODE_SESSION_ID: `leaf-bench-${crypto.randomUUID()}`,
    CLAUDE_PID: String(process.pid),
  });

  /** Run `leaf` with `args` and return its output. */
  const leaf = async (args: ReadonlyArray<string>): Promise<string> => {
    const proc = Bun.spawn([path.join(served.arm, "bin", "leaf"), ...args], {
      cwd: REPO_ROOT,
      env,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, stdout, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    if (code !== 0) {
      throw userError(`leaf ${args.join(" ")} exited ${code}:\n${stdout}${stderr}`);
    }
    return stdout;
  };

  /** Run `leaf` with `args` and return when it wrote `file`, in epoch ms. */
  const written = async (
    args: ReadonlyArray<string>,
    file = path.join(directory, "events.jsonl"),
  ): Promise<number> => {
    const modified = () => fs.statSync(file, { bigint: true }).mtimeNs;
    const before = modified();
    const ran = leaf(args).then(() => true);
    let changed = before;
    let exited = false;
    while (changed === before && !exited) {
      exited = await Promise.race([ran, Bun.sleep(0.5).then(() => false)]);
      changed = modified();
    }
    await ran;
    if (changed === before) {
      throw userError(`leaf ${args.join(" ")} left ${path.basename(file)} unchanged`);
    }
    return Number(changed) / 1e6;
  };

  return {
    page,
    directory,
    sample: 0,
    words: "",
    thread: "",
    task: "",
    target: {} as Target,
    serial: () => String(++serial).padStart(3, "0"),
    leaf,
    written,
    quiet: (ms: number) => page.waitForTimeout(ms),
  };
};

export type Goals = Record<string, readonly [fact: string, arg: unknown]>;

/**
 * An input a user or agent makes on a page:
 * - `ready` brings the page to its starting state outside the measured window and
 *   may return painted goals; `act` performs the input and returns epoch ms for an agent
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
  readonly ready: (tab: Tab) => Promise<Goals | void>;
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
  ready: async () => undefined,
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
export const until = async <A, Arg = undefined>(
  page: Playwright.Page,
  fn: (arg: Arg) => A | null | undefined | false,
  what: string,
  arg?: Arg,
): Promise<A> => {
  const deadline = performance.now() + DEADLINE_MS;
  let failure = "";
  while (performance.now() < deadline) {
    try {
      const value = await page.evaluate(
        fn as (arg: unknown) => A | null | undefined | false,
        arg,
      );
      if (value) return value;
    } catch (error) {
      // Usually the document was replaced mid-read.
      failure = ` (last read failed: ${errorMessage(error)})`;
    }
    await Bun.sleep(20);
  }
  throw userError(`${page.url()}: ${what} within the deadline${failure}`);
};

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

const unfocus = (tab: Tab): Promise<void> => tab.page.evaluate(blurActive);

/** Whether the page holds an element `selector` names, asked directly of the document. */
const present = (tab: Tab, selector: string): Promise<boolean> =>
  tab.page.evaluate((sel) => document.querySelector(sel) !== null, selector);

const putAway =
  (selector: string) =>
  async (tab: Tab): Promise<void> => {
    if (await present(tab, selector)) await escape(tab);
  };

const middle = async (locator: Playwright.Locator): Promise<Playwright.Locator> =>
  locator.nth(Math.floor((await locator.count()) / 2));

const boxOf = async (locator: Playwright.Locator) => {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (box === null) throw userError(`missing bounding box for ${locator}`);
  return box;
};

const centreOf = async (locator: Playwright.Locator) => {
  const { x, y, width, height } = await boxOf(locator);
  return [x + width / 2, y + height / 2] as const;
};

const pointAt = async (tab: Tab, locator: Playwright.Locator): Promise<void> => {
  await tab.page.mouse.move(...(await centreOf(locator)));
  await tab.quiet(600);
};

const aimAt =
  (selector: string, goals?: Goals) =>
  async (tab: Tab): Promise<Goals | void> => {
    await pointAt(tab, tab.page.locator(selector).first());
    return goals;
  };

const focusOn =
  (find: string | ((tab: Tab) => Promise<Playwright.Locator>)) =>
  async (tab: Tab): Promise<void> => {
    const target =
      typeof find === "string" ? tab.page.locator(find).first() : await find(tab);
    await target.focus();
    await tab.quiet(600);
  };

/** Which way a walk's sample steps: `run` steps there and then as many back. */
const onward = (tab: Tab, run = RUN): boolean => tab.sample % (2 * run) < run;

/** How many steps out from its start a walk's sample ends. */
const stepsOut = (tab: Tab): number => {
  const at = tab.sample % (2 * RUN);
  return onward(tab) ? at + 1 : 2 * RUN - 1 - at;
};

const step =
  (there: string, back: string, run = RUN) =>
  (tab: Tab): Promise<void> =>
    tab.page.keyboard.press(onward(tab, run) ? there : back);
const arrow = step("ArrowRight", "ArrowLeft");

const marginEntry = async (tab: Tab): Promise<(key: string) => string> => {
  const owner = await tab.page
    .locator(ACCEPT)
    .first()
    .getAttribute("data-lf-margin-entry-owner");
  return (key) =>
    `[data-lf-margin-entry-owner="${owner}"][data-lf-margin-entry-key=${key}]`;
};

const aimAtAccept = async (tab: Tab): Promise<Goals> => {
  const entry = await marginEntry(tab);
  await aimAt(ACCEPT)(tab);
  return {
    painted: ["shows", [entry("undo"), ""]],
    shown: ["delivered", { kind: "action" }],
  };
};

const aimAtUndo = async (tab: Tab): Promise<Goals> => {
  const entry = await marginEntry(tab);
  await tab.page.locator(ACCEPT).first().click();
  await ended(tab.page);
  await aimAt(entry("undo"))(tab);
  return {
    painted: ["shows", [entry("accept"), ""]],
    shown: ["delivered", { kind: "undo" }],
  };
};

const press = async (tab: Tab): Promise<void> => {
  await tab.page.mouse.down();
  await tab.page.mouse.up();
};

const aimAtShot = async (tab: Tab): Promise<void> => {
  const comparison = tab.page.locator("lf-shot .lf-shotcomparison").first();
  const { x, y, width, height } = await boxOf(comparison);
  await tab.page.mouse.move(x + width / 4, y + height / 2);
  await tab.quiet(600);
};

const enterField = async (tab: Tab): Promise<void> => {
  const field = tab.page.locator(".lf-fp-field").first();
  if (!(await field.isVisible())) {
    await tab.page.locator(".lf-fp-icon").first().click();
  }
  await field.click();
  await tab.quiet(600);
};

const typeLetter = async (tab: Tab): Promise<void> => {
  const ch = "abcdefghijklmnopqrstuvwxyz"[tab.sample % 26]!;
  await tab.page.keyboard.type(ch);
};

const openEditor = async (tab: Tab): Promise<void> => {
  await tab.page
    .locator("lf-draft .lf-markdown-body p")
    .first()
    .click({ modifiers: ["ControlOrMeta"] });
  await tab.page.locator("lf-draft .lf-draft-edit").first().waitFor();
  await tab.quiet(600);
};

const openFileEditor = async (tab: Tab): Promise<void> => {
  const editor = tab.page
    .locator("lf-file-editor .cm-content[aria-readonly=false]")
    .first();
  await editor.click();
  await tab.page.keyboard.press("ControlOrMeta+End");
  await tab.quiet(600);
};

const aimAtDepth = async (tab: Tab): Promise<Goals> => {
  const skim = tab.sample % 2 === 0;
  const depth = skim ? "skim" : "read";
  await aimAt(`${BENCH_DIAL} .lf-dial-depth[value="${depth}"]`)(tab);
  const shown = skim ? ".lf-dial-more" : ".detail";
  return { painted: ["shows", [`#dial-section-1 ${shown}`, ""]] };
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

const halfway = async (tab: Tab): Promise<void> => {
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
  Object.assign(tab.target, { x, y });
  await tab.page.mouse.move(x, y);
  await tab.quiet(600);
};

const wheelStep = async (tab: Tab): Promise<void> => {
  await tab.page.mouse.wheel(0, onward(tab) ? NOTCH : -NOTCH);
};

const chipsHalfway =
  (key: string, layer: string) =>
  async (tab: Tab): Promise<void> => {
    await halfway(tab);
    await unfocus(tab);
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
  };

const announceLayout = async (tab: Tab): Promise<void> => {
  await halfway(tab);
  await layoutPasses.call("layOut", tab.page);
  await layoutPasses.waitFor("passesCounted", tab.page, { timeout: DEADLINE_MS });
};

const wheelIntoStaleBand = async (tab: Tab): Promise<void> => {
  const viewport = tab.page.viewportSize();
  if (viewport === null) throw userError("page has no viewport size");
  await tab.page.mouse.wheel(0, 2 * viewport.height);
};

const writeWords = (tab: Tab): Promise<void> =>
  tab.page.evaluate(
    ([selector, sample]) => {
      const paragraphs = document.querySelectorAll(selector);
      const prose = paragraphs[paragraphs.length >> 1]!;
      (prose.firstChild as Text).data = `, ${sample} events, with a `;
    },
    [SECOND_PROSE, tab.sample] as const,
  );

const hoverStep = (tab: Tab): Promise<void> =>
  tab.page.mouse.move(tab.target.x, tab.target.y + LINE * stepsOut(tab));

const aimAtTrace = async (tab: Tab): Promise<void> => {
  const ruler = await middle(tab.page.locator(`${SHOWN_RULER} >> visible=true`));
  const { x, y, width, height } = await boxOf(ruler);
  Object.assign(tab.target, { x, y: y + height / 2, width });
  await tab.quiet(600);
};

const scrubStep = async (tab: Tab): Promise<void> => {
  const { x, y, width } = tab.target;
  await tab.page.mouse.move(x + width * (0.3 + 0.1 * stepsOut(tab)), y);
  await press(tab);
};

const enterPlaygroundTitle = async (tab: Tab): Promise<void> => {
  await tab.page.locator('lf-playground input[name="title"]').first().click();
  await tab.quiet(600);
};

const holdAlt = async (tab: Tab): Promise<void> => {
  if (tab.sample % 2 !== 0) await tab.page.keyboard.up("Alt");
  else await tab.page.keyboard.down("Alt");
};

const designKey = key("l");

const enterDesign = async (tab: Tab): Promise<void> => {
  await unfocus(tab);
  const controls = tab.page.locator("[role=tab]");
  const centres = [await centreOf(controls.nth(0)), await centreOf(controls.nth(1))];
  tab.target.centres = centres;
  await tab.page.mouse.move(...centres[0]!);
  await designKey(tab);
  await tab.quiet(600);
};

const inspectStep = (tab: Tab): Promise<void> =>
  tab.page.mouse.move(...tab.target.centres[(tab.sample + 1) % 2]!);

const openPicker = async (tab: Tab): Promise<void> => {
  await enterDesign(tab);
  await tab.page.keyboard.press("s");
  await tab.page.keyboard.press("Shift+Tab");
  await tab.quiet(600);
};

const leavePicker = async (tab: Tab): Promise<void> => {
  await escape(tab);
  await designKey(tab);
};

const openGoTo = async (tab: Tab): Promise<void> => {
  await unfocus(tab);
  await tab.page.keyboard.press("g");
  const { prefix } = await until(
    tab.page,
    () => {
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
  tab.target.prefix = prefix;
  await tab.quiet(600);
};

const hintLetter = (tab: Tab): Promise<void> =>
  tab.page.keyboard.press(tab.sample % 2 !== 0 ? "Escape" : tab.target.prefix);

const leaveAnchoredCommentBox = async (tab: Tab): Promise<void> => {
  await escape(tab);
  await escape(tab);
};

const openAnnotations = async (tab: Tab): Promise<void> => {
  await halfway(tab);
  if (!(await tab.page.locator(".lf-fp-field").first().isVisible())) {
    await tab.page.keyboard.press(".");
  }
  for (const door of [
    ".lf-fp-icon",
    ".lf-fp-controls .lf-fp-filters > button:first-child",
    '.lf-fp-item[data-lf-row="group:annotate"]',
  ]) {
    await tab.page.locator(door).first().click();
  }
  const row = '.lf-fp-item[data-lf-row="command:capture.area.open"]';
  tab.target.centres = [await centreOf(tab.page.locator(row).first())];
  await tab.quiet(600);
};

const captureToggle = async (tab: Tab): Promise<void> => {
  if (tab.sample % 2 !== 0) await escape(tab);
  else await tab.page.mouse.click(...tab.target.centres[0]!);
};

const aimAtTitle = async (tab: Tab): Promise<void> => {
  const { x, y, height } = await boxOf(tab.page.locator("h1").first());
  await tab.page.mouse.move(x + 8, y + height / 2);
  await tab.quiet(600);
};

const tripleClick = async (tab: Tab): Promise<void> => {
  for (const clickCount of [1, 2, 3]) {
    await tab.page.mouse.down({ clickCount });
    await tab.page.mouse.up({ clickCount });
    await rendered(tab.page);
  }
};

const writeComment = async (tab: Tab, nth = 0): Promise<Goals> => {
  tab.words = `Bench comment ${tab.serial()}.`;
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

const openDraft = async (tab: Tab): Promise<void> => {
  await writeComment(tab, 2);
  await tab.page.keyboard.insertText(" Its words fill the least width ");
  await tab.quiet(600);
};

const clearField = async (tab: Tab): Promise<void> => {
  await tab.page.keyboard.press("ControlOrMeta+a");
  await tab.page.keyboard.press("Backspace");
};

const emptyDraft = async (tab: Tab): Promise<void> => {
  const editor = tab.page.locator(".lf-anchored-comment-box-draft leaf-text").first();
  if (!(await editor.isVisible())) await writeComment(tab, 2);
  await editor.focus();
  await clearField(tab);
  await until(
    tab.page,
    () => document.activeElement?.closest(".lf-anchored-comment-box-draft") != null,
    "the empty comment box never took the caret",
  );
  await tab.quiet(600);
};

const dropDraft = async (tab: Tab): Promise<void> => {
  await clearField(tab);
  await escape(tab);
};

const aimAtLine = async (tab: Tab): Promise<Goals> => {
  await tab.page.mouse.move(4, 4);
  const controls = tab.page.locator("#patch .lf-diff-line-comment");
  await pointAt(tab, controls.nth(2 + 3 * tab.sample));
  return { painted: ["anchoredCommentBox", "patch"] };
};

const putAwayLineBox = async (tab: Tab): Promise<void> => {
  await escape(tab);
  await until(
    tab.page,
    () => !document.getElementById("patch")?.querySelector(".lf-anchored-comment-box"),
    "the diff's comment box never closed",
  );
};

const send = key("ControlOrMeta+Enter");

const aimAtResolve = async (tab: Tab): Promise<Goals> => {
  await leaveAnchoredCommentBox(tab);
  await tab.page.mouse.move(4, 4);
  await ended(tab.page);
  await writeComment(tab, 1);
  await send(tab);
  const resolve = tab.page.locator(".lf-margin-preview .lf-resolve");
  await resolve.waitFor({ state: "visible" });
  await ended(tab.page);
  await tab.page.mouse.move(...(await centreOf(resolve)));
  // Stop short of the 600 ms tooltip rest (`pointAt`), so the click measures resolving
  // without also dismissing an open tooltip.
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

/** Run a `leaf` command that creates something and return its id. */
const created = async (tab: Tab, ...args: ReadonlyArray<string>): Promise<string> => {
  const { id } = JSON.parse(await tab.leaf(args)) as { readonly id: string };
  await told(tab.page);
  return id;
};

const askAgent = async (tab: Tab): Promise<Goals> => {
  tab.thread ||= await created(
    tab,
    "thread",
    "create",
    "--title",
    "Bench thread",
    tab.directory,
    "--text",
    THREAD_TEXT,
  );
  const serial = tab.serial();
  const question = `Bench question ${serial}.`;
  tab.words = `Bench reply ${serial}.`;
  const message = `${panelView("thread")}[data-lf-thread="${tab.thread}"] .lf-msg`;
  const latest = tab.page.locator(message).first();
  if (!(await latest.isVisible())) {
    await goToThreads(tab.page);
    await tab.page.locator(`.lf-fp-thread[data-lf-key="${tab.thread}"]`).click();
    await latest.waitFor();
  }
  await tab.page.locator(".lf-fp-field leaf-text").focus();
  await tab.page.keyboard.insertText(question);
  await send(tab);
  await until(
    tab.page,
    ([selector, words]: readonly [string, string]) =>
      [...document.querySelectorAll(selector)].some(
        (node) => (node.textContent ?? "").includes(words) && node.checkVisibility(),
      ),
    "the user's turn never showed",
    [message, question] as const,
  );
  const delivery = decodeDeliveryJsonSync(await tab.leaf(["wait", tab.directory]));
  const matched = delivery.batches
    .flatMap((batch) => batch.events)
    .find((event) => event.text === question);
  if (!matched?.answer?.ref) {
    throw userError(`delivery lacked question ${JSON.stringify(question)}`);
  }
  tab.target.ref = matched.answer.ref;
  await ended(tab.page);
  return { painted: ["message", tab.words] };
};

const agentReply = (tab: Tab): Promise<number> =>
  tab.written(["thread", "reply", tab.target.ref, "--done", "--text", tab.words]);

const nameSeatedReply = async (tab: Tab): Promise<Goals> => {
  const reply = tab.page.locator(
    '#seat-1 .lf-diff-rows [data-lf-thread="c0"] .lf-thread-reply leaf-text',
  );
  if (!(await reply.evaluate((box) => box.matches(":focus-within")))) {
    await reply.click();
  }
  tab.words = `Bench seated reply ${tab.serial()}.`;
  return { painted: ["seated", tab.words] };
};

const agentSeatedReply = (tab: Tab): Promise<number> =>
  tab.written(["thread", "reply", tab.directory, "c0", "--text", tab.words]);

const nameStatus = async (tab: Tab): Promise<Goals> => {
  tab.task ||= await created(
    tab,
    "task",
    "create",
    tab.directory,
    "page",
    "--title",
    "Bench task",
  );
  tab.words = `Bench status ${tab.serial()}`;
  return { painted: ["status", tab.words] };
};

const agentStatus = (tab: Tab): Promise<number> =>
  tab.written([
    "task",
    "status",
    tab.directory,
    tab.task,
    "running",
    "--text",
    tab.words,
  ]);

const nameRevision = async (tab: Tab): Promise<Goals> => {
  const serial = tab.serial();
  const id = `bench-revision-${serial}`;
  tab.words = `Bench revision ${serial}.`;
  tab.target.id = id;
  const revision = (await tab.page.evaluate(() => window.__leafBench.revision())) + 1;
  return {
    painted: ["revision", { revision, id, words: tab.words }],
  };
};

const agentRevision = async (tab: Tab): Promise<number> => {
  const source = path.join(tab.directory, "index.html");
  const markup = fs.readFileSync(source, "utf8");
  const paragraph = `<p id="${tab.target.id}">${tab.words}</p>`;
  fs.writeFileSync(source, markup.replace("</h1>", `</h1>${paragraph}`), "utf8");
  return Number(fs.statSync(source, { bigint: true }).mtimeNs) / 1e6;
};

const agentStamp = async (tab: Tab): Promise<number> => {
  const saved = await agentRevision(tab);
  await tab.leaf(["page", "stamp", tab.directory, "--text", tab.words]);
  return saved;
};

const firstLine = (d: number): string => `#d${d} .lf-text-document-run > div`;

const documentTab = (tab: Tab, d: number): Playwright.Locator =>
  tab.page.locator(`[role=tab][aria-controls="t${d}"]`);

const aimAtTab = async (tab: Tab): Promise<Goals> => {
  const d = tab.sample + 1;
  await pointAt(tab, documentTab(tab, d));
  return { painted: ["shows", [firstLine(d), ""]] };
};

const openTabs = async (tab: Tab): Promise<void> => {
  if (await tab.page.evaluate(searchingFn)) await escape(tab);
  const count = await tab.page.locator("#docs [role=tab]").count();
  for (let d = 1; d < count; d++) {
    await documentTab(tab, d).click();
    await until(
      tab.page,
      (line) => {
        const row = document.querySelector(line);
        return (
          row?.checkVisibility() &&
          [...CSS.highlights].some(
            ([name, highlight]) =>
              name.startsWith("lf-token-") &&
              [...highlight].some((range) => range.startContainer === row.firstChild),
          )
        );
      },
      "an opened tab's lines were never coloured",
      firstLine(d),
    );
  }
  await ended(tab.page);
  await halfway(tab);
  tab.target.run = await tab.page.evaluate(
    ({ x, y }) =>
      document
        .elementFromPoint(x, y)!
        .closest(".lf-text-document-run")!
        .getBoundingClientRect().height,
    tab.target,
  );
};

const runStep = (tab: Tab): Promise<void> =>
  tab.page.mouse.wheel(0, onward(tab) ? tab.target.run : -tab.target.run);

const nameChange = async (tab: Tab): Promise<Goals> => {
  const d = await tab.page.evaluate(() =>
    Number(
      document
        .querySelector('#docs [role=tab][aria-selected="true"]')!
        .getAttribute("aria-controls")!
        .slice(1),
    ),
  );
  tab.words = `# Bench change ${tab.serial()}`;
  const valuePath = path.join(path.dirname(tab.directory), `s${d}.json`);
  fs.writeFileSync(valuePath, JSON.stringify(documentText(d, tab.words)), "utf8");
  Object.assign(tab.target, { source: `s${d}`, value: valuePath });
  return { painted: ["shows", [firstLine(d), tab.words]] };
};

const agentData = ({ directory, target, written }: Tab): Promise<number> =>
  written(
    ["data", "set", directory, target.source, "--file", target.value],
    DATA_SOURCE_RECORD.file(
      sourceFilePath(directory, target.source, effectPath),
      effectPath,
    ),
  );

const searchingFn = (): boolean => window.__leafBench.met("searching");

const aimAtSearch = async (tab: Tab): Promise<Goals> => {
  await unfocus(tab);
  await tab.quiet(400);
  return { painted: ["searching", null] };
};

const openSearch = key("/");

const emptySearch = async (tab: Tab): Promise<Goals> => {
  if (!(await tab.page.evaluate(searchingFn))) {
    await aimAtSearch(tab);
    await openSearch(tab);
    await until(tab.page, searchingFn, "search never opened");
  }
  await clearField(tab);
  await tab.quiet(600);
  return { painted: ["searched", WORD] };
};

/** Bring the page to rest with `selector`'s dialog closed and nothing focused. */
const aimAtDialog =
  (selector: string, goals?: Goals) =>
  async (tab: Tab): Promise<Goals | void> => {
    await putAway(selector)(tab);
    await unfocus(tab);
    await tab.quiet(400);
    return goals;
  };

const openMap = async (tab: Tab): Promise<void> => {
  await tab.page.keyboard.press("g");
  await rendered(tab.page);
  await tab.page.keyboard.press("Shift+P");
};

const openReference = key("?");

const enterReference = async (tab: Tab): Promise<void> => {
  if (!(await present(tab, REFERENCE))) {
    await unfocus(tab);
    await openReference(tab);
    await tab.page.locator(REFERENCE).waitFor();
  }
  await tab.page.locator(".lf-command-reference-search input").focus();
  await clearField(tab);
  await tab.quiet(600);
};

const putAwayPanel = async (tab: Tab): Promise<void> => {
  for (let i = 0; i < 3; i++) await putAway(`${PANEL}[data-lf-open]`)(tab);
};

/** Aim at the menu's `row`, whose view then shows `words`. */
const aimAtMenuRow = async (tab: Tab, row: string, words: string): Promise<Goals> => {
  await openMenu(tab.page);
  await aimAt(`.lf-fp-item[data-lf-row="${row}"]`)(tab);
  return { painted: ["shows", [panelView(row), words]] };
};

const aimAtErrors = async (tab: Tab): Promise<Goals> => {
  await putAwayPanel(tab);
  await raisedErrors.call("raiseAll", tab.page, [
    "Bench error 1",
    "Bench error 2",
    "Bench error 3",
  ]);
  return aimAtMenuRow(tab, "errors", "Bench error 3");
};

const dismissErrors = async (tab: Tab): Promise<void> => {
  await tab.page
    .locator(panelView("errors"))
    .getByRole("button", { name: "Dismiss all" })
    .click();
  await putAwayPanel(tab);
};

const aimAtVersions = async (tab: Tab): Promise<Goals> => {
  await putAwayPanel(tab);
  return aimAtMenuRow(tab, "versions", "Showing");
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
    ready: aimAt("lf-option", { shown: ["delivered", { kind: "action" }] }),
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
  tab: makeInput(step("Tab", "Shift+Tab", 3), {
    count: 18,
    ready: focusOn(FIRST_OPTION),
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
    ready: focusOn("lf-text-document .lf-text-document-source"),
    leave: unfocus,
    after: 100,
    needs: "lf-text-document",
    whole: true,
  }),
  walk: makeInput(step("q", "Shift+q"), {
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
  "chart-step": makeInput(arrow, {
    count: 16,
    ready: focusOn((tab) =>
      middle(tab.page.locator("lf-chart[data-lf-rendered][tabindex]")),
    ),
    each: false,
    after: 80,
    needs: "lf-chart",
  }),
  "tree-step": makeInput(step("ArrowDown", "ArrowUp"), {
    count: 16,
    ready: focusOn(async (tab) =>
      (await middle(tab.page.locator("lf-file-tree")))
        .locator('[role="treeitem"]')
        .first(),
    ),
    each: false,
    after: 80,
    needs: "lf-file-tree",
  }),
  "tree-fold": makeInput(press, {
    count: 4,
    ready: aimAt('lf-file-tree [role="treeitem"][aria-expanded]'),
    each: false,
    after: 100,
    needs: "lf-file-tree",
  }),
  "prose-fold": makeInput(press, {
    count: 4,
    ready: aimAt("lf-prose-diff .lf-prose-diff-fold > summary"),
    each: false,
    after: 100,
    needs: "lf-prose-diff",
  }),
  "film-step": makeInput(arrow, {
    count: 16,
    ready: focusOn(FILM_PLAY),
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
  "playground-step": makeInput(arrow, {
    count: 16,
    ready: focusOn('lf-playground input[type="range"]'),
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
  pick: makeInput(step("Shift+Tab", "Tab"), {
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
  arm: makeInput(key("g"), {
    count: 8,
    ready: unfocus,
    leave: escape,
    after: 400,
    needs: "lf-toc",
  }),
  draw: makeInput(key("w"), {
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
    ready: aimAtDialog(PAGE_MAP),
    leave: putAway(PAGE_MAP),
    after: 400,
    needs: MARGIN_ROW,
    whole: true,
  }),
  reference: makeInput(openReference, {
    count: 4,
    ready: aimAtDialog(REFERENCE, {
      painted: ["shows", [".lf-command-reference", "Threads"]],
    }),
    leave: putAway(REFERENCE),
    after: 400,
    whole: true,
  }),
  "reference-key": makeInput(typeLetter, {
    count: 16,
    ready: enterReference,
    leave: putAway(REFERENCE),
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
    ready: aimAt("lf-call-diff .lf-call-group-summary"),
    each: false,
    after: 100,
    needs: "lf-call-diff",
  }),
  "atlas-worker": makeInput(press, {
    count: 4,
    ready: aimAt("lf-atlas-worker .atlas-worker-state"),
    each: false,
    after: 100,
    needs: "lf-atlas-worker",
  }),
  gloss: makeInput(press, {
    count: 4,
    ready: aimAt(BENCH_GLOSS),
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
  move: makeInput(key("Enter"), {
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
  matches: makeInput((tab) => tab.page.keyboard.insertText(WORD), {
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

/** Whether the page holds what input `name` needs. */
export const holds = async (tab: Tab, name: string): Promise<boolean> =>
  INPUTS[name]!.needs === "" || present(tab, INPUTS[name]!.needs);
