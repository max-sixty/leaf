/** Health-watch contracts for "The page holds still under the user's aim"
 *  (`shift_watch.js` and `input_work_watch.js`): minimal sufficient contrasts
 *  (planted failure + allowed neighbor) for every rule in the shift watch. */
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  Frame,
  Locator,
  Page,
} from "playwright/test";
import type * as DiffHolds from "../../in_page/diff_holds.ts";
import type * as RenderShiftWatch from "../../in_page/render_shift_watch.ts";
import type * as WidgetPreparation from "../../in_page/widget_preparation.ts";
import { openDevtools } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { REPO_ROOT, SERVED_TIMEOUT_MS } from "../harness/session.ts";
import { holdMatching, openPage, rendered, resized } from "../harness/waits.ts";
import {
  consumeBrowserErrors,
  createWatchedBrowser,
  judgeWatches,
  takeBrowserErrors,
  type WatchedBrowser,
} from "../harness/watches.ts";

const renderShiftWatch = inPage<typeof RenderShiftWatch>(
  "tests/in_page/render_shift_watch.js",
);
const widgetPreparation = inPage<typeof WidgetPreparation>(
  "tests/in_page/widget_preparation.js",
);
const diffHolds = inPage<typeof DiffHolds>("tests/in_page/diff_holds.js");
const WATCH_PLATFORM_SOURCE = fs.readFileSync(
  path.join(REPO_ROOT, "tests", "watch_platform.js"),
  "utf8",
);
const INPUT_WORK_WATCH_SOURCE = fs.readFileSync(
  path.join(REPO_ROOT, "tests", "input_work_watch.js"),
  "utf8",
);
const ALL_ENGINES = { tag: ["@firefox", "@webkit"] };
const FIELD_DOC =
  '<!doctype html><body style="margin:0"><div id="above"></div><textarea id="field" rows="1" style="display:block"></textarea></body>';

interface WatchProblem {
  readonly code: string;
  readonly at: string;
  readonly values: Readonly<Record<string, unknown>>;
}
interface EvidenceTerm {
  readonly branch: string;
  readonly owner: readonly string[];
  readonly axis: "left" | "top";
  readonly amount: number;
}
interface AnchorEnd {
  readonly node: readonly string[];
  readonly anchored: { readonly left: boolean; readonly top: boolean };
  readonly rect: { readonly top: number } | null;
}
interface ShiftEvidence {
  readonly kind: string;
  readonly comparisons: readonly {
    readonly observed: { readonly left: number; readonly top: number };
    readonly scroll_credit: { readonly left: number; readonly top: number };
    readonly animation_credit: { readonly left: number; readonly top: number };
    readonly residual: { readonly left: number; readonly top: number };
    readonly page_scroll: {
      readonly before: { readonly left: number; readonly top: number } | null;
      readonly after: { readonly left: number; readonly top: number } | null;
    };
    readonly anchor: {
      readonly before: AnchorEnd | null;
      readonly after: AnchorEnd | null;
    };
    readonly scroll_terms: readonly EvidenceTerm[];
    readonly animation_terms: readonly EvidenceTerm[];
    readonly size_propagation: readonly {
      readonly rejection?: { readonly reason: string };
    }[];
  }[];
}
interface ShiftWindow extends Window {
  lfShiftsJudged?: () => Promise<void>;
  lfInputRenderingOpen?: () => boolean;
  lfWatchPlatform?: { frame: (cb: FrameRequestCallback) => number };
  lfInputWork?: { current: () => { event: Event; node: Node | null } | null };
  __heldFrames?: {
    paintNative: () => Promise<void>;
    release: () => void;
    judged?: boolean;
  };
}

const dataUrl = (html: string) => `data:text/html,${encodeURIComponent(html)}`;
const escapeAttr = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );
const waitClosed = (page: Page) =>
  page.waitForFunction("!(window.lfInputRenderingOpen?.())");
const waitFrames = (page: Page, count = 2) =>
  page.evaluate(
    (n) =>
      new Promise<void>((done) => {
        const next = () => (--n ? requestAnimationFrame(next) : done());
        requestAnimationFrame(next);
      }),
    count,
  );
const paint = async (page: Page) => {
  await waitFrames(page, 2);
  await page.screenshot();
};
const openDoc = async (page: Page, html: string) => {
  await page.goto(dataUrl(html));
  await paint(page);
};
const requireBox = async (locator: Locator) => {
  const box = await locator.boundingBox();
  if (!box) throw new Error("expected locator to have a bounding box");
  return box;
};

async function updatesRendered(page: Page): Promise<void> {
  const asked = await page.evaluate(() => globalThis.__leafRenderDriver.requestFrame());
  await page.waitForFunction(
    (frame: number) => {
      const w = window as ShiftWindow;
      return (
        globalThis.__leafRenderDriver.framePresented(frame) &&
        (globalThis.__leafRenderDriver.renderingState() as Record<string, boolean>)[
          "updatesSettled"
        ] === true &&
        (!w.lfInputRenderingOpen || !w.lfInputRenderingOpen())
      );
    },
    asked,
    { polling: 10, timeout: SERVED_TIMEOUT_MS },
  );
}

async function expectClean(page: Page): Promise<void> {
  await judgeWatches(page);
  expect(takeBrowserErrors(page)).toEqual([]);
}

function stepPage(
  browser: Browser,
  title: string,
  run: (page: Page) => Promise<void>,
  options?: BrowserContextOptions,
): Promise<void> {
  return test.step(title, async () => {
    const page = await browser.newPage(options);
    try {
      await run(page);
      await expectClean(page);
    } finally {
      await page.context().close();
    }
  });
}

/** Register a clock or init script on the raw context BEFORE `shift_watch.js` runs. */
function stepBeforeWatch(
  watchedBrowser: WatchedBrowser,
  title: string,
  beforeWatch: (ctx: BrowserContext) => Promise<unknown>,
  run: (page: Page) => Promise<void>,
  options?: BrowserContextOptions,
): Promise<void> {
  return test.step(title, async () => {
    const raw = watchedBrowser.unwatched;
    const primed = {
      browserType: () => raw.browserType(),
      newContext: async (opts?: BrowserContextOptions) => {
        const ctx = await raw.newContext(opts);
        await beforeWatch(ctx);
        return ctx;
      },
    } as unknown as Browser;
    const watched = createWatchedBrowser(primed, {
      watchShifts: true,
      cpuThrottle: null,
    });
    let failed = false;
    try {
      const page = await watched.newPage(options);
      await run(page);
      await expectClean(page);
    } catch (err) {
      failed = true;
      throw err;
    } finally {
      await watched.finish({ drainWatches: !failed });
    }
  });
}

async function withHeldHealthFrames(
  target: Page | Frame,
  run: () => Promise<void>,
): Promise<void> {
  await target.evaluate(() => {
    const w = window as ShiftWindow;
    const orig = w.lfWatchPlatform!.frame;
    const held: FrameRequestCallback[] = [];
    w.lfWatchPlatform!.frame = (cb) => held.push(cb);
    w.__heldFrames = {
      paintNative: () => new Promise<void>((done) => orig(() => orig(() => done()))),
      release: () => {
        w.lfWatchPlatform!.frame = orig;
        for (const cb of held.splice(0)) orig(cb);
      },
    };
  });
  try {
    await run();
  } finally {
    await target.evaluate(() => (window as ShiftWindow).__heldFrames?.release());
  }
}

function placeStepMatches(actual: string, expected: string): boolean {
  const [aName, ...aClasses] = actual.split(".");
  const [eName, ...eClasses] = expected.split(".");
  if (aName !== eName) return false;
  const set = new Set(aClasses);
  return eClasses.every((c) => set.has(c));
}

const within = (node: unknown, place: string) =>
  Array.isArray(node) &&
  node.some((step) => typeof step === "string" && placeStepMatches(step, place));

const movedWithin =
  (place: string, by?: readonly [number, number]) =>
  (p: WatchProblem): boolean =>
    p.code === "moved-without-input" &&
    within(p.values["node"], place) &&
    (by === undefined ||
      (Array.isArray(p.values["by"]) &&
        p.values["by"][0] === by[0] &&
        p.values["by"][1] === by[1]));

const namesMove = (
  errors: readonly WatchProblem[],
  node: string,
  typingIn?: string,
): boolean =>
  typingIn
    ? errors.some(
        (e) =>
          e.code === "typing-moved" &&
          Array.isArray(e.values["field"]) &&
          e.values["field"].length === 1 &&
          placeStepMatches(String(e.values["field"][0]), typingIn) &&
          Array.isArray(e.values["node"]) &&
          e.values["node"].length === 1 &&
          placeStepMatches(String(e.values["node"][0]), node),
      )
    : errors.some(movedWithin(node));

async function expectMoved(
  page: Page,
  place: string,
  by?: readonly [number, number],
): Promise<WatchProblem[]> {
  await judgeWatches(page);
  return consumeBrowserErrors(page, movedWithin(place, by));
}

async function expectNamedMove(page: Page, place: string): Promise<void> {
  await judgeWatches(page);
  expect(
    namesMove(await consumeBrowserErrors(page, { code: "moved-without-input" }), place),
  ).toBe(true);
}

async function expectTypingMoved(
  page: Page,
  node: string,
  field = node,
): Promise<WatchProblem[]> {
  await judgeWatches(page);
  return consumeBrowserErrors(page, {
    code: "typing-moved",
    field: [field],
    node: [node],
  });
}

function assertShiftEvidence(problem: WatchProblem): ShiftEvidence {
  const evidence = problem.values["evidence"] as ShiftEvidence;
  expect(evidence.comparisons.length).toBeGreaterThan(0);
  for (const c of evidence.comparisons) {
    for (const axis of ["left", "top"] as const) {
      for (const kind of ["scroll", "animation"] as const) {
        const terms = c[`${kind}_terms`];
        for (const t of terms) {
          expect(t.branch).toBeTruthy();
          expect(t.owner.length).toBeGreaterThan(0);
        }
        expect(
          terms.filter((t) => t.axis === axis).reduce((s, t) => s + t.amount, 0),
        ).toBeCloseTo(c[`${kind}_credit`][axis], 4);
      }
      expect(c.residual[axis]).toBeCloseTo(
        c.observed[axis] - c.scroll_credit[axis] - c.animation_credit[axis],
        4,
      );
    }
  }
  return evidence;
}

// ============================================================================
// 1. Core passive detection, multi-frame runs, visibility & 5-source cap
// ============================================================================

test("an uncredited move names the page's scroll and the anchor it stands by", async ({
  page,
}) => {
  await openDoc(
    page,
    `<!doctype html><body style="margin:0"><div style="height:2000px">
    <div id="target" style="anchor-name:--target;margin-top:300px;width:70px;height:30px">T</div></div>
    <button id="portal" style="position:fixed;position-anchor:--target;left:100px;--y:10px;top:calc(anchor(top) + var(--y))">Portal</button></body>`,
  );
  await page.evaluate("scrollTo(0, 120)");
  await paint(page);
  await page.evaluate(`portal.style.setProperty("--y", "50px")`);
  await paint(page);
  await judgeWatches(page);
  const errors = takeBrowserErrors(page);
  const moved = errors.find(movedWithin("button#portal", [0, 40]));
  expect(moved).toBeDefined();
  const [c] = assertShiftEvidence(moved!).comparisons;
  expect(c!.page_scroll).toEqual({
    before: { left: 0, top: 120 },
    after: { left: 0, top: 120 },
  });
  for (const end of [c!.anchor.before, c!.anchor.after]) {
    expect(within(end!.node, "div#target")).toBe(true);
    expect(end!.anchored.top).toBe(true);
    expect(end!.rect!.top).toBe(180);
  }
});

test(
  "core findings work across engines without layout-shift entries and verify evidence",
  ALL_ENGINES,
  async ({ page }) => {
    await openDoc(
      page,
      `<!doctype html><body style="margin:0">
      <div id="pane" style="height:120px;overflow-y:auto"><div style="height:60px"></div><button id="aim" type="button">Press</button><div style="height:400px"></div></div>
      <div style="height:120px;overflow:hidden"><textarea id="grow" rows="1" style="display:block"></textarea></div>
      <div style="height:120px;overflow:hidden"><div id="above-field"></div><textarea id="field" rows="1" style="display:block"></textarea></div>
      <div style="height:120px;overflow:hidden"><div id="above-passive"></div><p id="passive">Words</p></div>
      <script>
        aim.addEventListener("click", () => { pane.scrollTop = 40; });
        grow.addEventListener("beforeinput", () => { grow.rows = 4; });
        field.addEventListener("beforeinput", () => { document.getElementById("above-field").style.height = "40px"; });
      </script></body>`,
    );
    await page.locator("#grow").fill("a");
    await waitClosed(page);
    await expectClean(page);

    await page.locator("#aim").click();
    await waitClosed(page);
    await page.locator("#field").fill("a");
    await waitClosed(page);
    await page.evaluate("document.getElementById('above-passive').style.height='50px'");
    await judgeWatches(page);
    const errors = takeBrowserErrors(page);
    expect(errors).toHaveLength(3);
    expect(
      errors.some(
        (e) =>
          e.code === "gesture-scrolled" &&
          within(e.values["node"], "button#aim") &&
          Array.isArray(e.values["by"]) &&
          e.values["by"][1] === -40,
      ),
    ).toBe(true);
    const ev = assertShiftEvidence(errors.find((e) => e.code === "typing-moved")!);
    expect(ev.kind).toBe("typing");
    expect(ev.comparisons[0]!.observed).toEqual({ left: 0, top: 40 });
    expect(ev.comparisons[0]!.residual).toEqual({ left: 0, top: 40 });
    expect(errors.some(movedWithin("p#passive", [0, 50]))).toBe(true);
  },
);

test("multi-frame sub-pixel and transform motion fails without input and passes on press", async ({
  browser,
}) => {
  const STEPPED = `<!doctype html><body style="margin:0"><div id="box" style="height:24px"></div><p id="below">Words</p>
    <button id="press" style="position:absolute;top:0;left:300px">Press</button>
    <script>
      window.run=(k)=>new Promise((done)=>{
        const [t,kf]=k==="slides"?[below,[{translate:"0 0"},{translate:"0 16px"}]]:[box,[{height:"24px"},{height:"40px"}]];
        const a=t.animate(kf,{duration:16,fill:"forwards"});a.pause();let at=0;
        const next=()=>{at=Math.min(16,at+0.5);a.currentTime=at;requestAnimationFrame(at<16?next:done);};requestAnimationFrame(next);
      });
      press.addEventListener("click",()=>{window.pressed=run("grows");});
    </script></body>`;
  for (const kind of ["grows", "slides", "press"] as const) {
    await stepPage(browser, kind, async (page) => {
      await openDoc(page, STEPPED);
      if (kind === "press") {
        await page.locator("#press").click();
        await page.evaluate("window.pressed");
      } else {
        await page.evaluate(`window.run(${JSON.stringify(kind)})`);
        await expectMoved(page, "p#below");
      }
    });
  }
});

test("landmark identity, visibility, clipping, and modal dialog boundaries", async ({
  browser,
  serve,
}) => {
  await stepPage(
    browser,
    "unpainted roundtrip, replaced label, decorative media, reinserted control, and clip-path",
    async (page) => {
      await openDoc(
        page,
        `<!doctype html><body style="margin:0"><style>#file{display:block;width:240px;height:30px;text-align:left;font:16px monospace;white-space:nowrap}</style>
        <button id="file"><span id="stem">importer.</span><span id="ext">py</span></button>
        <div aria-hidden="true"><svg id="deco" style="position:absolute;left:10px;top:40px;width:40px;height:20px"><rect width="40" height="20" fill="blue"/></svg></div>
        <svg id="pic" style="position:absolute;left:10px;top:70px;width:40px;height:20px"><rect width="40" height="20" fill="blue"/></svg>
        <button id="rt" style="position:absolute;left:10px;top:100px">RT</button>
        <div id="above" style="height:130px"></div><div id="seat"><button id="notice">1 new</button></div>
        <div style="display:contents;overflow:auto;padding:10%"><button id="boxless">Boxless</button></div>
        <p id="hidden-clip" style="clip-path:inset(50%)">Hidden</p><p id="shown-clip" style="clip-path:none">Shown</p></body>`,
      );
      await page.evaluate(`(()=>{
        const orig=rt.getBoundingClientRect;
        rt.getBoundingClientRect=function(){rt.getBoundingClientRect=orig;rt.style.left="30px";const r=orig.call(rt);rt.style.left="10px";return r;};
        stem.firstChild.data="reader.";deco.style.left="30px";
      })()`);
      await paint(page);
      await expectClean(page);

      await page.evaluate(
        `window.__n=notice;notice.remove();above.style.height="150px"`,
      );
      await paint(page);
      await page.evaluate("seat.append(window.__n)");
      await paint(page);
      await judgeWatches(page);
      const first = takeBrowserErrors(page);
      expect(namesMove(first, "button#boxless")).toBe(true);
      expect(namesMove(first, "p#shown-clip")).toBe(true);
      for (const id of [
        "span#ext",
        "svg#deco",
        "button#rt",
        "button#notice",
        "p#hidden-clip",
      ])
        expect(namesMove(first, id)).toBe(false);

      await page.evaluate("ext.style.marginLeft='20px';pic.style.left='30px'");
      await paint(page);
      await judgeWatches(page);
      const second = takeBrowserErrors(page);
      expect(namesMove(second, "span#ext") && namesMove(second, "svg#pic")).toBe(true);
    },
  );

  const served = await serve(
    leafPage(
      "Modals",
      `<button id="bg" style="position:absolute;left:10px;top:10px">Bg</button>
      <dialog id="first"><button id="older" style="position:absolute;left:10px;top:10px">First</button></dialog>
      <dialog id="second"><button id="modal-top" style="position:absolute;left:10px;top:10px">Second</button></dialog>`,
    ),
  );
  await stepPage(browser, "showModal exposes only top modal controls", async (page) => {
    await openPage(page, served.url);
    await page.evaluate("first.showModal();second.showModal()");
    await paint(page);
    await page.evaluate("bg.style.left='30px';older.style.left='30px'");
    await paint(page);
    await expectClean(page);
    await page.evaluate("document.getElementById('modal-top').style.left='30px'");
    await paint(page);
    await expectMoved(page, "button#modal-top");
  });
});

/** Boxes that clip a moved field, or don't: the case's outer and inner styles, the
 *  field's own, whether a press at the field's corner hits it, whether it paints there,
 *  and how far to move it. */
const CLIPPING_CASES: Readonly<
  Record<string, readonly [string, string, string, boolean, boolean, number]>
> = {
  "viewport-fixed": [
    "width:100px;height:100px;overflow:hidden",
    "",
    "position:fixed;left:200px;top:200px",
    true,
    true,
    20,
  ],
  transformed: [
    "width:100px;height:100px;overflow:hidden;transform:translateX(0)",
    "",
    "position:fixed;left:200px;top:200px",
    false,
    false,
    20,
  ],
  transparent: [
    "width:100px;height:100px;overflow:hidden;opacity:0",
    "",
    "position:fixed;left:200px;top:200px",
    true,
    false,
    20,
  ],
  "absolute-outer": [
    "position:relative;width:500px;height:400px",
    "width:100px;height:100px;overflow:hidden",
    "position:absolute;left:200px;top:200px",
    true,
    true,
    20,
  ],
  "absolute-inner": [
    "position:relative;width:500px;height:400px",
    "position:relative;width:100px;height:100px;overflow:hidden",
    "position:absolute;left:200px;top:200px",
    false,
    false,
    20,
  ],
  scaled: [
    "width:100px;height:100px;overflow:hidden;transform:scale(2);transform-origin:0 0",
    "",
    "position:fixed;left:75px;top:20px",
    true,
    true,
    3,
  ],
  "paint-contained": [
    "width:100px;height:100px;contain:paint",
    "",
    "position:fixed;left:200px;top:200px",
    false,
    false,
    20,
  ],
  "content-visibility": [
    "width:100px;height:100px;content-visibility:auto",
    "",
    "position:fixed;left:200px;top:200px",
    false,
    false,
    20,
  ],
  "visible-y": [
    "position:relative;width:100px;height:100px;overflow-x:clip;overflow-y:visible",
    "",
    "position:absolute;left:20px;top:200px",
    true,
    true,
    20,
  ],
  "zero-height-x": [
    "position:relative;width:100px;height:0;overflow-x:clip;overflow-y:visible",
    "",
    "position:absolute;left:20px;top:200px",
    true,
    true,
    20,
  ],
};

test("a moved control is reported where it paints and passed where a box clips it", async ({
  browserName,
  page,
  serve,
}) => {
  test.skip(browserName !== "chromium", "Only Chrome records native layout shifts");
  const cases = Object.entries(CLIPPING_CASES);
  // Each case is shown alone, so none stands under another's point or clip. The red box
  // moves with each, so Chrome records a layout shift even where the field paints none.
  const served = await serve(
    leafPage(
      "Native clipping",
      cases
        .map(
          ([name, [outer, inner, field]]) =>
            `<div id="case-${name}" hidden><div style="${outer}"><div style="${inner}">` +
            `<textarea id="field-${name}" style="${field};width:14px;height:20px"></textarea></div></div></div>`,
        )
        .join("") +
        '<div id="evidence" style="position:absolute;left:10px;top:400px;width:300px;height:30px;background:red"></div>',
      { layout: null },
    ),
  );
  await openPage(page, served.url);
  for (const [name, [, , , hit, painted, delta]] of cases) {
    await test.step(name, async () => {
      const show = (hidden: boolean) =>
        page.locator(`#case-${name}`).evaluate((node, value) => {
          (node as HTMLElement).hidden = value;
        }, hidden);
      await show(false);
      await paint(page);
      const field = page.locator(`#field-${name}`);
      expect(await renderShiftWatch.call("clipping", field)).toEqual({
        hit,
        shown: hit,
        opacity: painted || !hit,
      });
      const before = await requireBox(field);
      await field.evaluate((node, by) => {
        node.style.marginLeft = `${by}px`;
        const evidence = document.getElementById("evidence")!;
        evidence.style.marginLeft =
          evidence.style.marginLeft === "40px" ? "0px" : "40px";
      }, delta);
      await paint(page);
      await judgeWatches(page);
      const errors = takeBrowserErrors(page);
      const scale = name === "scaled" ? 2 : 1;
      expect((await requireBox(field)).x - before.x).toBe(delta * scale);
      if (painted) expect(namesMove(errors, `textarea#field-${name}`)).toBe(true);
      else expect(errors).toEqual([]);
      await show(true);
      await paint(page);
      await expectClean(page);
    });
  }
});

test("a jump owns the fit of the sample page it brings near, and a script's scroll doesn't", async ({
  page,
  serve,
}) => {
  const sample = (id: string, after: string) =>
    `<lf-sample id="${id}"><template id="${id}-source" data-sample><p>Practice</p><div style="height: 100px"></div></template></lf-sample>` +
    `<p><button id="${after}">After the sample</button></p>`;
  const served = await serve(
    leafPage(
      "Fit on arrival",
      '<p><a id="jump" href="#far">Jump to the sample</a></p><div style="height: 400vh"></div>' +
        `${sample("far", "after")}<div style="height: 400vh"></div>${sample("scripted", "later")}<div style="height: 100vh"></div>`,
    ),
  );
  await openPage(page, served.url);
  const fitted = async (id: string) => {
    await page.waitForFunction((at) => {
      const host = document.getElementById(at)!;
      const frame = host.querySelector("iframe");
      return (
        host.getAttribute("data-lf-load-state") === "ready" && frame!.clientHeight < 300
      );
    }, id);
    await rendered(page);
  };
  await page.locator("#jump").click();
  await fitted("far");
  await expectClean(page);

  await page.locator("#scripted").evaluate((node) => {
    node.scrollIntoView({ block: "start", behavior: "instant" });
  });
  await fitted("scripted");
  await expectNamedMove(page, "button#later");
});

test("Chrome 5-source layout-shift cap cannot hide an omitted control or closed-shadow violation", async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Chrome 5-source layout-shift cap");
  const CAPPED = Array.from(
    { length: 6 },
    (_, n) =>
      `<div data-lf-reflow="text" style="display:flex;width:360px;height:30px"><b>You</b><span style="display:flex;gap:8px;margin-left:8px"><time>just now</time><span id="r${n}" style="width:150px">Sent</span></span></div>`,
  ).join("");
  for (const mode of ["clean", "moved_then_removed", "closed_shadow"] as const) {
    await stepPage(
      browser,
      mode,
      async (page) => {
        const extra =
          mode === "closed_shadow"
            ? `<div id="outer" data-lf-reflow="text" style="width:400px;height:80px"><div id="host" style="width:240px;height:40px"></div></div>`
            : `<button id="action" style="position:absolute;left:400px;top:220px;font-size:8px;width:40px;height:12px">Act</button>`;
        await page.goto(
          dataUrl(
            `<!doctype html><body class="lf-chrome" style="margin:0;font:12px monospace">${CAPPED}${extra}</body>`,
          ),
        );
        if (mode === "closed_shadow") {
          await page.evaluate(
            `window.__root=host.attachShadow({mode:"closed"});__root.innerHTML='<div data-lf-runtime data-lf-reflow="controls" style="width:240px;height:40px;display:flex;gap:8px"><span id="hint">Short</span><button id="action">More</button></div>'`,
          );
        }
        await waitFrames(page);
        await page.evaluate(`(()=>{
          window.__sources=[];
          new PerformanceObserver((l)=>{for(const e of l.getEntries()){__sources.push(e.sources.length);if(${JSON.stringify(mode)}==="moved_then_removed")document.getElementById("action")?.remove();}}).observe({type:"layout-shift"});
          if(${JSON.stringify(mode)}==="moved_then_removed")action.style.left="406px";
          if(${JSON.stringify(mode)}==="closed_shadow")__root.getElementById("hint").textContent="A longer hint";
          for(const age of document.querySelectorAll("time"))age.textContent="1m ago";
        })()`);
        await judgeWatches(page);
        expect(await page.evaluate("window.__sources")).toEqual([5]);
        if (mode !== "clean")
          await consumeBrowserErrors(page, { code: "moved-without-input" });
      },
      { viewport: { width: 1400, height: 900 } },
    );
  }
});

test(
  "a resize owns its layout where the window's width was read before it",
  { tag: "@webkit" },
  async ({ browser }) => {
    await stepPage(browser, "innerWidth ahead of layout", async (page) => {
      await page.setViewportSize({ width: 393, height: 700 });
      await openDoc(
        page,
        `<!doctype html><body style="margin:0"><div style="display:flex;justify-content:flex-end"><b id="words">Auto-saves</b></div></body>`,
      );
      await page.evaluate(
        "Object.defineProperty(window,'innerWidth',{configurable:true,get:()=>402})",
      );
      await paint(page);
      await waitClosed(page);
      await page.setViewportSize({ width: 402, height: 700 });
      await page.waitForFunction("document.documentElement.clientWidth===402");
      await paint(page);
      await waitClosed(page);
      await expectClean(page);
      await page.evaluate("words.style.marginRight='20px'");
      await expectMoved(page, "b#words");
    });
  },
);

// ============================================================================
// 2. Typing protection (carrier rebase, same-frame edits, scroll/slide, EditContext)
// ============================================================================

test("typing allows own growth, same-frame edits, and inert carrier rebase while rejecting painted/append/post-typing moves", async ({
  browser,
  browserName,
}) => {
  for (const [label, holder, expected] of [
    ["compensated inert carrier passes", "inert", null],
    ["painted carrier rebase fails", "painted", "div#carrier"],
    ["declared-region carrier rebase fails", "region", "div#carrier"],
  ] as const) {
    await stepPage(browser, label, async (page) => {
      const declared = holder === "region" ? 'data-lf-reflow="controls"' : "";
      const painted = holder === "painted" ? "background:white;border:1px solid" : "";
      await openDoc(
        page,
        `<!doctype html><body style="margin:0"><div id="carrier" ${declared} style="position:relative;width:300px;height:100px;${painted}">
        <div id="inside" style="position:relative"><textarea id="field" rows="1"></textarea></div></div>
        <script>field.addEventListener("beforeinput",()=>{carrier.style.left="20px";inside.style.left="-20px";});</script></body>`,
      );
      await page.locator("#field").fill("a");
      await paint(page);
      if (expected) await expectTypingMoved(page, expected, "textarea#field");
    });
  }

  await stepPage(
    browser,
    "past-viewport growth passes; append-region carry and post-typing shift fail",
    async (page) => {
      await openDoc(
        page,
        `<!doctype html><body style="margin:0">
        <div style="position:fixed;bottom:0;right:-300px;width:400px;box-shadow:-60px 0 40px black"><textarea id="edge" rows="1"></textarea></div>
        <div id="above"></div><div data-lf-runtime style="width:360px;height:200px;overflow:auto">
          <div id="source" data-lf-reflow="append"><p style="margin:0;height:40px">Reading.</p></div>
          <textarea id="field" rows="1"></textarea></div>
        <script>
          edge.addEventListener("beforeinput",()=>{edge.rows+=2;});
          field.addEventListener("beforeinput",()=>{const p=Object.assign(document.createElement("p"),{textContent:"New"});p.style.cssText="margin:0;height:40px";source.append(p);});
        </script></body>`,
      );
      await page.locator("#edge").fill("a");
      await waitFrames(page, 3);
      await expectClean(page);
      await page.locator("#field").fill("a");
      await expectTypingMoved(page, "textarea#field");
      await waitFrames(page, 3);
      await page.evaluate("above.style.height='40px'");
      await expectNamedMove(page, "textarea#field");
    },
  );

  if (browserName === "chromium") {
    await stepPage(
      browser,
      "two edits in one frame read from last painted pose",
      async (page) => {
        await openDoc(
          page,
          `<!doctype html><body style="margin:0"><div id="card" style="position:fixed;bottom:200px"><textarea id="field" style="display:block;height:40px"></textarea></div>
          <script>const tall=card.offsetHeight;field.addEventListener("input",()=>{field.style.height=field.offsetHeight+20+"px";});
            new ResizeObserver(()=>{card.style.bottom=200-(card.offsetHeight-tall)+"px";}).observe(card);</script></body>`,
        );
        await page.locator("#field").focus();
        await paint(page);
        const cdp = await openDevtools(page);
        await cdp.send("Input.dispatchKeyEvent", {
          type: "rawKeyDown",
          key: "Enter",
          commands: ["insertNewline", "insertNewline"],
        });
        await expect(page.locator("#field")).toHaveValue("\n\n");
        await expectClean(page);
        await page.evaluate("card.style.bottom='80px'");
        await expectMoved(page, "textarea#field");
      },
    );
  }
});

test("typing credits sticky/slotted scroll, active slide-in, and delayed-frame origin camera while catching local carry", async ({
  browser,
  browserName,
}) => {
  for (const carry of [false, true]) {
    await stepPage(browser, `sticky slotted scroll carry=${carry}`, async (page) => {
      await page.goto(
        dataUrl(
          `<!doctype html><body style="margin:0"><div id="host"><section slot="r"><div style="height:150px"></div>
          <header style="position:sticky;top:0;height:50px"><textarea id="field" style="position:relative;top:0;display:block" rows="1"></textarea></header>
          <div style="height:700px">Reading</div></section></div>
          <p id="evidence" style="position:absolute;left:10px;top:400px">Painted</p>
          <script>const r=host.attachShadow({mode:"open"});r.innerHTML='<div id="s" style="height:300px;overflow:auto;width:400px"><slot name="r"></slot></div>';
            window.__s=r.getElementById("s");field.addEventListener("beforeinput",()=>{__s.scrollTop+=6;evidence.style.left="30px";${carry ? 'field.style.top="20px";' : ""}});</script></body>`,
        ),
      );
      await page.evaluate("__s.scrollTop=170");
      await page.screenshot();
      await page.locator("#field").fill("a");
      await page.screenshot();
      if (carry) {
        const errors = await expectTypingMoved(page, "textarea#field");
        expect(
          assertShiftEvidence(errors[0]!).comparisons.some((c) =>
            c.scroll_terms.some(
              (t) => t.branch === "sticky_scroll" && t.axis === "top",
            ),
          ),
        ).toBe(true);
      }
    });
  }

  await stepPage(browser, "typing into a holder still sliding in", async (page) => {
    await openDoc(
      page,
      `<!doctype html><body style="margin:0"><button id="slide-btn">Open</button>
      <div id="foot" style="position:fixed;bottom:0;right:20px;width:200px"><textarea id="field" rows="1"></textarea></div>
      <script>document.getElementById("slide-btn").addEventListener("click",()=>{window.slide=foot.animate([{transform:"translateX(-200px)"},{transform:"none"}],3000);slide.playbackRate=0;slide.currentTime=150;});</script></body>`,
    );
    await page.locator("#slide-btn").click();
    await page.locator("#field").fill("ab");
    await page.evaluate("slide.playbackRate=1;slide.finish();slide.finished");
  });

  if (browserName === "chromium") {
    await stepPage(
      browser,
      "delayed native frame camera passes stationary and fails closed carry",
      async (page) => {
        await page.goto(
          dataUrl(
            `<!doctype html><body style="margin:0"><script data-lf-entry>document.currentScript.lfRenderingState=()=>({updatesSettled:false,preparationsSettled:true});</script>
            <div id="bar"><div id="above"></div><textarea id="field"></textarea></div><p id="evidence" style="position:absolute;top:200px">P</p>
            <script>field.addEventListener("beforeinput",()=>{window.typedAt=lfWatchPlatform.performance.now();bar.style.opacity=".99";});</script></body>`,
          ),
        );
        await page.evaluate("document.body.setAttribute('data-lf-presented','')");
        await paint(page);
        await page.evaluate(`(()=>{
          const orig=lfWatchPlatform.frame;window.held=[];window.paints=[];
          window.hold=()=>{lfWatchPlatform.frame=(cb)=>orig((t)=>held.push([cb,t]));};
          window.release=()=>{lfWatchPlatform.frame=orig;for(const [cb,t] of held.splice(0))cb(t);};
          hold();new PerformanceObserver((l)=>paints.push(...l.getEntries())).observe({type:"layout-shift"});
        })()`);
        try {
          await page.waitForFunction("held.length>=2", undefined, { polling: 50 });
          await page.locator("#field").fill("Keep.");
          expect(await page.evaluate("held.every(([,t])=>t<typedAt)")).toBe(true);
        } finally {
          await page.evaluate("release()");
        }
        await paint(page);
        await expectClean(page);
        await page.evaluate("hold()");
        await page.waitForFunction("held.length>=2", undefined, { polling: 50 });
        try {
          await page.evaluate(
            `paints.length=0;window.faultAt=lfWatchPlatform.performance.now();bar.style.opacity=".9";evidence.style.marginLeft="20px";above.style.height="40px"`,
          );
          await paint(page);
          await page.waitForFunction(
            "paints.some((e)=>e.startTime>=faultAt)",
            undefined,
            {
              polling: 50,
            },
          );
          await page.keyboard.press("Shift");
        } finally {
          await page.evaluate("release()");
        }
        await paint(page);
        await expectTypingMoved(page, "textarea#field");
      },
    );
  }
});

test("a typed field is read from before its key's handlers ran", async ({
  browser,
  serve,
}) => {
  const served = await serve(leafPage("Growing reply", "<h1>Reply</h1>"));
  for (const carry of [false, true]) {
    await stepPage(browser, `the key carries the field=${carry}`, async (page) => {
      await openPage(page, served.url);
      // The key's growth raises the box until its observer, before the paint, puts its
      // top back.
      await page.evaluate((carries) => {
        const box = document.createElement("div");
        box.style.cssText = "position:fixed;left:100px;bottom:300px;width:300px";
        const field = document.createElement("leaf-text");
        field.id = "field";
        box.append(field);
        document.querySelector("main")!.append(box);
        const { top } = box.getBoundingClientRect();
        new ResizeObserver(() => {
          box.style.bottom = `${innerHeight - top - box.offsetHeight}px`;
        }).observe(box);
        field.addEventListener("keydown", ({ key }) => {
          if (key !== "t") return;
          field.style.minHeight = `${field.offsetHeight + 20}px`;
          if (carries) box.style.marginLeft = "20px";
        });
      }, carry);
      await page.locator("#field").click();
      await page.keyboard.type("One");
      await paint(page);
      await page.keyboard.press("t");
      await paint(page);
      if (carry) await expectTypingMoved(page, "leaf-text#field");
    });
  }
});

test("native EditContext growth is typing while carrying its field fails", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName !== "chromium", "EditContext is Chromium-only");
  const served = await serve(
    leafPage("EditContext", '<h1>Reply</h1><div id="above"></div>'),
  );
  const ua =
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36";
  for (const cause of ["passive", "typing"] as const) {
    await stepPage(
      browser,
      cause,
      async (page) => {
        await openPage(page, served.url);
        await page.evaluate(`(()=>{
          const f=Object.assign(document.createElement("leaf-text"),{id:"field"});f.style.cssText="display:block;width:300px";
          document.querySelector("main").append(f);
          f.addEventListener("input",()=>{const s=lfInputWork.current();window.__src={type:s.event.type,trusted:s.event.isTrusted,field:s.node===f};if(${JSON.stringify(cause)}==="typing")above.style.height="40px";});
        })()`);
        await page.locator("#field").focus();
        await paint(page);
        await page.keyboard.insertText("Line 1\nLine 2\nLine 3");
        expect(await page.evaluate("window.__src")).toEqual({
          type: "textupdate",
          trusted: true,
          field: true,
        });
        await paint(page);
        if (cause === "typing") await expectTypingMoved(page, "leaf-text#field");
        else {
          await expectClean(page);
          await page.evaluate("above.style.height='40px'");
          await expectMoved(page, "leaf-text#field");
        }
      },
      { userAgent: ua },
    );
  }
});

// ============================================================================
// 3. Gesture scroll aim protection (`gesture-scrolled`)
// ============================================================================

test("a gesture scroll may not carry its control unless it compensates layout or declares travel", async ({
  browser,
}) => {
  const AIMED = `<!doctype html><body style="margin:0"><div style="height:100px"></div><div id="above"></div>
    <button id="control">Control</button><div style="height:3000px"></div>
    <script>const act=()=>{const h=document.body.dataset.how;
      if(h==="travels")document.dispatchEvent(new CustomEvent("lf-command-invoked",{detail:{travels:true}}));
      if(h==="push")history.pushState(null,"","#elsewhere");if(h==="replace")history.replaceState(null,"","#renamed");
      if(h==="holds")above.style.height="60px";scrollBy(0,h==="holds"?60:9);};
      control.addEventListener("click",act);control.addEventListener("keydown",(e)=>{if(e.key==="x"){e.preventDefault();act();}});</script></body>`;
  for (const [how, gesture, fails] of [
    ["scrolls", "press", true],
    ["replace", "press", true],
    ["holds", "press", false],
    ["travels", "key", false],
    ["push", "press", false],
  ] as const) {
    await stepPage(browser, `${how} (${gesture})`, async (page) => {
      await page.route("http://aimed.test/", (r) =>
        r.fulfill({ body: AIMED, contentType: "text/html" }),
      );
      await page.goto("http://aimed.test/");
      await paint(page);
      await page.evaluate(`document.body.dataset.how=${JSON.stringify(how)}`);
      if (gesture === "press") await page.locator("#control").click();
      else {
        await page.locator("#control").focus();
        await page.keyboard.press("x");
      }
      await page.waitForFunction("scrollY>0");
      await paint(page);
      if (fails) {
        await judgeWatches(page);
        await consumeBrowserErrors(page, {
          code: "gesture-scrolled",
          node: ["button#control"],
          by: [0, -9],
        });
      }
    });
  }
});

test("a press may reveal a partially obscured control into its padded scroller and editor caret keys may scroll", async ({
  browser,
  serve,
}) => {
  const stripDoc = (pad: number, start: number, prefix: number) =>
    `<!doctype html><body style="margin:0"><div id="strip" style="width:200px;overflow-x:auto;white-space:nowrap;scroll-padding:0 ${pad}px;margin:20px">` +
    `${prefix ? `<span style="display:inline-block;width:${prefix}px"></span>` : ""}` +
    `<button id="tab" style="width:60px;box-sizing:border-box">Tab</button><span style="display:inline-block;width:400px"></span></div>` +
    `<script>${start ? `strip.scrollLeft=${start};` : ""}tab.addEventListener("click",()=>strip.scrollBy(+document.body.dataset.by,0));</script></body>`;
  for (const [label, html, clickDx, by, expectedScroll, fails] of [
    ["reveal 40px passes", stripDoc(10, 0, 170), 190, 40, 40, false],
    ["overshoot 80px fails", stripDoc(10, 0, 170), 190, 80, 80, true],
    ["clamped start -14px passes", stripDoc(30, 14, 0), 40, -14, 0, false],
  ] as const) {
    await stepPage(browser, label, async (page) => {
      await openDoc(page, html);
      await page.evaluate(`document.body.dataset.by="${by}"`);
      const strip = await requireBox(page.locator("#strip"));
      await page.mouse.click(strip.x + clickDx, strip.y + strip.height / 2);
      await page.waitForFunction(`strip.scrollLeft===${expectedScroll}`);
      await paint(page);
      if (fails) {
        await judgeWatches(page);
        await consumeBrowserErrors(page, {
          code: "gesture-scrolled",
          node: ["button#tab"],
          by: [-by, 0],
        });
      }
    });
  }

  const served = await serve(
    leafPage(
      "Editor",
      `<div id="port" style="height:180px;overflow:auto"><div id="editor" contenteditable="true" style="height:3000px">Words</div></div>`,
    ),
  );
  await stepPage(browser, "editor PageDown scrolls; edit key x fails", async (page) => {
    await openPage(page, served.url);
    await page.locator("#editor").focus();
    await page.evaluate(
      `editor.addEventListener("keydown",(e)=>{e.preventDefault();port.scrollBy(0,9);})`,
    );
    await page.keyboard.press("PageDown");
    await rendered(page);
    await expectClean(page);
    await page.keyboard.press("x");
    await rendered(page);
    await judgeWatches(page);
    await consumeBrowserErrors(page, { code: "gesture-scrolled", input: "keydown x" });
  });
});

// ============================================================================
// 4. Declared runtime reflow regions (text, controls, widens, rises, append)
// ============================================================================

test("runtime text and controls reflow regions confine passive motion to their stationary box", async ({
  browser,
}) => {
  for (const [fault, target] of [
    ["allowed", null],
    ["outside_runtime", "span#receipt"],
    ["contained_control", "button#action"],
  ] as const) {
    await stepPage(browser, `text:${fault}`, async (page) => {
      const owner = fault === "outside_runtime" ? "" : "data-lf-runtime";
      const extra =
        fault === "contained_control" ? '<button id="action">Act</button>' : "";
      await openDoc(
        page,
        `<!doctype html><body style="margin:0;font:12px monospace"><div id="row" ${owner} data-lf-reflow="text" style="display:flex;align-items:baseline;width:360px;line-height:24px">
        <b>You</b><span id="labels" style="display:flex;gap:8px;margin-left:8px"><time id="age">just now</time><span id="receipt">Sent</span>${extra}</span>
        <button style="margin-inline-start:auto">Resolve</button></div></body>`,
      );
      await page.evaluate(`age.textContent="1m ago"`);
      if (target) await expectNamedMove(page, target);
    });
  }

  for (const [fault, target] of [
    ["enclosing_controls", null],
    ["enclosing_text", "button#action"],
    ["escaping_control", "button#action"],
  ] as const) {
    await stepPage(browser, `controls:${fault}`, async (page) => {
      const outer = fault === "enclosing_text" ? "text" : "controls";
      await openDoc(
        page,
        `<!doctype html><body class="lf-chrome" style="margin:0;font:12px monospace"><div data-lf-reflow="${outer}" style="width:360px;height:40px">
        <div id="region" data-lf-reflow="controls" style="display:flex;align-items:center;gap:8px;width:240px;height:40px"><span id="hint">Short</span><button id="action">More</button></div></div></body>`,
      );
      await page.evaluate(
        `hint.textContent="A longer hint";${fault === "escaping_control" ? 'region.style.gap="300px";' : ""}`,
      );
      if (target) await expectMoved(page, target);
    });
  }

  // Half a pixel a frame, as the tail of an ease-out moves.
  for (const [mode, target] of [
    ["controls", null],
    ["text", "button#action"],
  ] as const) {
    await stepPage(browser, `small steps:${mode}`, async (page) => {
      await openDoc(
        page,
        `<!doctype html><body class="lf-chrome" style="margin:0;font:12px monospace">
        <div data-lf-reflow="${mode}" style="display:flex;width:240px;height:40px"><span id="room" style="width:60px"></span><button id="action">More</button></div></body>`,
      );
      await page.evaluate(async () => {
        const room = document.getElementById("room")!;
        for (let width = 59.5; width >= 50; width -= 0.5) {
          room.style.width = `${width}px`;
          await new Promise(requestAnimationFrame);
        }
      });
      if (target) await expectMoved(page, target);
    });
  }
});

test("a text region that turns to controls lets a joining control slide its words, never a standing one", async ({
  browser,
}) => {
  for (const [step, target] of [
    ["joins", null],
    ["leaves", null],
    ["joins beside a standing control", "button#standing"],
  ] as const) {
    await stepPage(browser, step, async (page) => {
      const pip = '<button id="pip" style="width:40px">1</button>';
      const strip = step === "leaves" ? pip : "";
      const standing = target ? '<button id="standing">Send</button>' : "";
      await openDoc(
        page,
        `<!doctype html><body class="lf-chrome" style="margin:0;font:12px monospace"><div id="region" data-lf-reflow="${strip ? "controls" : "text"}" style="display:flex;width:360px;height:40px">${strip}<span>No agent</span>${standing}</div></body>`,
      );
      await page.evaluate(
        step === "leaves"
          ? 'pip.remove();region.dataset.lfReflow="text"'
          : `region.insertAdjacentHTML("afterbegin", ${JSON.stringify(pip)});region.dataset.lfReflow="controls"`,
      );
      if (target) await expectNamedMove(page, target);
    });
  }
});

test("data-lf-widens and data-lf-rises permit only the measured step and transcript rise", async ({
  browser,
}) => {
  for (const [label, extraPad] of [
    ["widening rising card matches transcript growth", false],
    ["widening rising card exceeds transcript growth", true],
  ] as const) {
    await stepPage(browser, label, async (page) => {
      await openDoc(
        page,
        `<!doctype html><body style="margin:0"><div data-lf-runtime><div id="card" data-lf-widens data-lf-rises style="position:fixed;bottom:40px;right:40px;width:160px">
        <button id="close-btn">Close</button><div id="log" data-lf-reflow="append"><p data-lf-append-tail>Short.</p></div></div></div></body>`,
      );
      await page.evaluate(`new Promise((done)=>{
        const p=document.createElement("p");p.textContent=${extraPad ? '"Yes."' : '"An answer long enough to stand taller than wide. ".repeat(12)'};
        card.style.width="320px";log.append(p);${extraPad ? 'card.style.paddingTop="120px";' : ""}
        requestAnimationFrame(()=>requestAnimationFrame(done));
      })`);
      if (extraPad) {
        await judgeWatches(page);
        await consumeBrowserErrors(
          page,
          movedWithin("button#close-btn"),
          movedWithin("div#log"),
        );
      }
    });
  }

  await stepPage(
    browser,
    "widening step does not excuse a later move in the same run",
    async (page) => {
      await openDoc(
        page,
        `<!doctype html><body style="margin:0"><div data-lf-runtime><div id="card" data-lf-widens style="width:120px"><p>Words.</p><button id="act">Act</button></div></div>
        <div id="spinner" style="position:absolute;top:0;right:0;width:10px;height:10px"></div></body>`,
      );
      await page.evaluate(`new Promise((done)=>{
        spinner.animate([{rotate:"0deg"},{rotate:"360deg"}],{duration:1000,iterations:Infinity});
        card.style.width="240px";let n=4;
        const next=()=>{if(--n)return requestAnimationFrame(next);act.style.translate="20px 0";requestAnimationFrame(done);};
        requestAnimationFrame(next);
      })`);
      await expectMoved(page, "button#act");
    },
  );

  for (const overgrown of [false, true]) {
    await stepPage(
      browser,
      `standing port down-then-rise overgrown=${overgrown}`,
      async (page) => {
        await openDoc(
          page,
          `<!doctype html><body style="margin:0;font:16px monospace"><section id="port" data-lf-runtime data-lf-rises style="position:fixed;top:500px;left:0;width:360px">
          <header><button id="head">Close</button></header><div id="source" data-lf-reflow="append"><p id="old" style="margin:0;height:40px">Reading.</p></div>
          <button id="field">Comment</button></section></body>`,
        );
        const readTops = `Object.fromEntries(["head","old","field"].map((id)=>[id,document.getElementById(id).getBoundingClientRect().top]))`;
        const before = (await page.evaluate(readTops)) as Record<string, number>;
        await page.evaluate(
          `(()=>{const p=Object.assign(document.createElement("p"),{textContent:"The answer."});p.style.cssText="margin:0;height:40px";source.append(p);port.style.top="485px";${overgrown ? 'port.style.paddingTop="7px";' : ""}})()`,
        );
        if (overgrown) await expectNamedMove(page, "button#head");
        else {
          const after = (await page.evaluate(readTops)) as Record<string, number>;
          expect(after["head"]).toBe(before["head"]! - 15);
          expect(after["old"]).toBe(before["old"]! - 15);
          expect(after["field"]).toBe(before["field"]! + 25);
        }
      },
    );
  }
});

test("an answer's rise stays permitted in the run its card's own opening began", async ({
  browser,
}) => {
  // The run the press's opening began still goes on, as on a slow machine, when the card
  // travels with its anchor and then rises for the answer. The opening's size effect is
  // credited with the rise alone, and with nothing where the two are read together.
  for (const overgrown of [false, true])
    await stepPage(
      browser,
      `rise in an opening's run overgrown=${overgrown}`,
      async (page) => {
        await openDoc(
          page,
          `<!doctype html><body style="margin:0;font:16px monospace"><button id="start">Start</button>
        <div id="scroller" style="position:absolute;top:400px;left:300px;width:100px;height:150px;overflow:auto"><div style="height:80px"></div><i style="display:block;height:10px;anchor-name:--at"></i><div style="height:600px"></div></div>
        <section id="port" data-lf-runtime data-lf-rises style="position:fixed;left:0;width:280px;position-anchor:--at;bottom:anchor(top)">
        <button id="head" style="display:block">Close</button><div id="source" data-lf-reflow="append"><p id="old" style="margin:0;height:40px">Reading.</p></div></section>
        <div id="spinner" style="position:absolute;top:0;right:0;width:10px;height:10px"></div>
        <script>start.addEventListener("pointerdown",()=>{
          spinner.animate([{rotate:"0deg"},{rotate:"360deg"}],{duration:1000,iterations:Infinity});
          const height=port.offsetHeight+"px";port.animate([{height},{height}],{duration:300});});</script></body>`,
        );
        await page.locator("#start").click();
        await page.evaluate(
          `Promise.all(port.getAnimations().map((a)=>a.finished)).then(()=>null)`,
        );
        await paint(page);
        const top = () => page.evaluate<number>(`head.getBoundingClientRect().top`);
        const before = await top();
        await page.evaluate(`scroller.scrollTop=20`);
        await paint(page);
        expect(await top()).toBe(before - 20);
        await page.evaluate(
          `(()=>{const p=Object.assign(document.createElement("p"),{textContent:"The answer."});p.style.cssText="margin:0;height:40px";source.append(p);${overgrown ? 'port.style.paddingBottom="7px";' : ""}})()`,
        );
        await paint(page);
        expect(await top()).toBe(before - (overgrown ? 67 : 60));
        if (overgrown) await expectNamedMove(page, "button#head");
      },
    );
});

test("a card rises by the reply row its sent message uncovers, and no further", async ({
  browser,
}) => {
  // The message grows 40px and comes up 30px off the row it started over. A row in another
  // card uncovers nothing.
  for (const { extra, uncovered, row } of [
    { extra: 0, uncovered: 30, row: "margin-top:-30px" },
    { extra: 7, uncovered: 30, row: "margin-top:-30px" },
    { extra: 30, uncovered: 0, row: "position:fixed;left:600px;bottom:0;width:280px" },
  ])
    await stepPage(browser, `uncovered=${uncovered} extra=${extra}`, async (page) => {
      await openDoc(
        page,
        `<!doctype html><body style="margin:0;font:16px monospace">
        <section id="port" data-lf-runtime data-lf-rises style="position:fixed;left:0;bottom:0;width:280px">
        <button id="head" style="display:block">Close</button><div id="source" data-lf-reflow="append"><p style="margin:0;height:40px">Reading.</p></div>
        <div id="row" class="lf-thread-reply" style="height:44px;${row}"></div></section></body>`,
      );
      await paint(page);
      const top = () => page.evaluate<number>(`head.getBoundingClientRect().top`);
      const before = await top();
      await page.evaluate(
        `(()=>{const p=Object.assign(document.createElement("p"),{textContent:"Sent."});p.style.cssText="margin:0;height:40px";source.append(p);row.style.marginTop="0";port.style.paddingBottom="${extra}px";})()`,
      );
      await paint(page);
      expect(await top()).toBe(before - 40 - uncovered - extra);
      if (extra) await expectNamedMove(page, "button#head");
    });
});

test("append reflow credits suffix growth, tail rules, outer scrollports, and focused in-page threads", async ({
  browser,
}) => {
  for (const [fault, target] of [
    ["append_growing_nested_text", null],
    ["sticky_tail", null],
    ["tail_unfold", null],
    ["prepend", "p#old"],
    ["tail_with_drift", "button#reply"],
    ["overgrown_port", "button#later"],
  ] as const) {
    await stepPage(browser, fault, async (page) => {
      const fixed =
        fault === "append_growing_nested_text" || fault === "overgrown_port"
          ? "position:fixed;top:0;left:0;"
          : "";
      const tail =
        fault === "tail_unfold" || fault === "tail_with_drift"
          ? " data-lf-append-tail"
          : "";
      await openDoc(
        page,
        `<!doctype html><body style="margin:0;font:16px monospace"><div id="port" data-lf-runtime style="${fixed}width:360px;height:300px;padding:5px;box-sizing:border-box;overflow:auto;overflow-anchor:none">
        <section style="overflow:clip"><div id="source" data-lf-reflow="append">
          <div style="height:24px"><div data-lf-reflow="text" style="display:flex;width:340px;height:24px"><span id="r">Waiting</span><span>Today</span></div></div>
          <p id="old"${tail} style="margin:0;height:40px">Reading.</p>
        </div><button id="reply" style="display:block;position:sticky;bottom:0">Reply</button></section>
        <article><button id="later">Later</button></article></div></body>`,
      );
      await page.evaluate(`(async ()=>{
        const f=${JSON.stringify(fault)},next=Object.assign(document.createElement("p"),{textContent:"New"});
        next.style.cssText="margin:0;height:"+(f==="sticky_tail"?400:40)+"px";
        if(f==="append_growing_nested_text"){r.textContent="Responded just now";source.append(next);port.style.height="340px";}
        else if(f==="prepend")source.prepend(next);
        else if(f==="tail_unfold"){
          next.setAttribute("data-lf-append-tail","");next.style.cssText="margin:24px 0 0;height:40px";source.append(next);
          await next.animate([{blockSize:"0px",marginBlockStart:"0px",overflow:"clip"},{blockSize:"40px",marginBlockStart:"24px",overflow:"clip"}],{duration:120,easing:"cubic-bezier(0.22, 1, 0.36, 1)"}).finished;
          await new Promise((d)=>requestAnimationFrame(()=>requestAnimationFrame(d)));
        }else if(f==="tail_with_drift"){
          let s=16;await new Promise((d)=>{const t=()=>{old.style.height=parseFloat(getComputedStyle(old).height)+4+"px";reply.style.marginTop=(16-s+1)/2+"px";requestAnimationFrame(--s?t:d);};requestAnimationFrame(t);});
        }else{source.append(next);if(f==="overgrown_port")port.style.height="350px";}
      })()`);
      if (target) await expectNamedMove(page, target);
    });
  }

  for (const bounded of [true, false]) {
    await stepPage(browser, `boxless-overflow bounded=${bounded}`, async (page) => {
      const inner =
        '<div data-lf-runtime style="display:contents;overflow:auto"><div id="source" data-lf-reflow="append"><p style="height:40px;margin:0">Old.</p></div><button id="target">Reply</button></div>';
      await openDoc(
        page,
        `<!doctype html><body style="margin:0">${bounded ? `<div data-lf-runtime style="width:360px;height:300px;overflow:auto">${inner}</div>` : inner}</body>`,
      );
      await page.evaluate(
        `(()=>{const p=document.createElement("p");p.style.cssText="height:400px;margin:0";source.append(p);})()`,
      );
      if (!bounded) await expectMoved(page, "button#target");
    });
  }

  for (const [focusSel, fails] of [
    ["#act", false],
    ["#reply", true],
    ["#other", true],
    [null, true],
  ] as const) {
    await stepPage(
      browser,
      `in-page thread focus=${focusSel ?? "none"}`,
      async (page) => {
        await page.goto(
          dataUrl(
            `<!doctype html><body style="margin:0"><div style="overflow:auto hidden"><div id="thread" tabindex="-1" data-lf-thread="one" data-lf-runtime>
          <div id="source" data-lf-reflow="append"><div style="height:40px"><button id="act">Copy</button></div></div>
          <div class="lf-thread-reply"><button id="reply">Reply</button></div></div></div>
          <div id="other" tabindex="-1" data-lf-thread="two" data-lf-runtime>Another conversation.</div></body>`,
          ),
        );
        if (focusSel) await page.locator(focusSel).focus();
        await paint(page);
        await page.evaluate(
          `(()=>{const d=document.createElement("div");d.style.height="40px";source.append(d);})()`,
        );
        if (fails) await expectNamedMove(page, "button#reply");
      },
    );
  }
});

// ============================================================================
// 5. Trusted input ownership, news sealing, widget preparations & input_work_watch
// ============================================================================

test("trusted gestures own counted rendering until settled while synthetic, hover, and news moves fail", async ({
  browser,
  serve,
}) => {
  for (const pressed of [true, false]) {
    await stepPage(browser, `pointermove drag=${pressed}`, async (page) => {
      await openDoc(
        page,
        `<!doctype html><body style="margin:0"><button id="grip" style="position:fixed;left:400px;top:0">Drag</button><div id="above"></div><textarea id="field"></textarea></body>`,
      );
      await page.mouse.move(405, 5);
      if (pressed) await page.mouse.down();
      await paint(page);
      await page.evaluate(
        `document.addEventListener("pointermove",()=>{above.style.height="40px";})`,
      );
      await page.mouse.move(410, 10);
      await paint(page);
      if (pressed) await page.mouse.up();
      else await expectMoved(page, "textarea#field");
    });
  }

  await stepPage(
    browser,
    "real Space release passes; synthetic click fails",
    async (page) => {
      await openDoc(
        page,
        `<!doctype html><body style="margin:0"><button id="trigger-btn" style="position:fixed;left:400px;top:0">Open</button><div id="above"></div><textarea id="field"></textarea>
        <script>document.getElementById("trigger-btn").addEventListener("click",()=>{above.style.height=(parseInt(above.style.height||"0",10)+40)+"px";});</script></body>`,
      );
      await page.locator("#trigger-btn").focus();
      await page.keyboard.down("Space");
      await paint(page);
      await page.keyboard.up("Space");
      await paint(page);
      await waitClosed(page);
      await expectClean(page);
      await page.evaluate("document.getElementById('trigger-btn').click()");
      await paint(page);
      await expectMoved(page, "textarea#field");
    },
  );

  const served = await serve(
    leafPage(
      "Counted work",
      `<button id="press">Move</button><div id="above"></div><button id="control">Control</button>`,
    ),
  );
  await stepPage(
    browser,
    "counted nextFrame work ends credit on settle",
    async (page) => {
      await openPage(page, served.url);
      await renderShiftWatch.call(
        "countedWorkOnPress",
        page.locator("#press"),
        "above",
        200,
      );
      await page.locator("#press").click();
      await rendered(page);
      await expectClean(page);
      await page.evaluate("control.style.marginTop='40px'");
      await rendered(page);
      await expectMoved(page, "button#control");
    },
  );

  await stepPage(browser, "server news seals open press rendering", async (page) => {
    // The news follows `click`, the press's last event. Started from `pointerdown`, a
    // loaded machine can deliver the press's `pointerup` and `click` after the news,
    // and the click's own first frames then rightly own the move.
    await page.goto(
      dataUrl(
        `<!doctype html><body style="margin:0"><script data-lf-entry>document.currentScript.lfRenderingState=()=>({updatesSettled:false,preparationsSettled:true});</script>
        <button id="press">Press</button><div id="above"></div><div id="below">Below.</div>
        <script>press.addEventListener("click",()=>{const until=performance.now()+65;while(performance.now()<until){}
          requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>lfWatchPlatform.microtask(()=>{
            document.body.setAttribute("data-lf-reading","news");above.style.height="40px";document.body.dataset.done="true";
          }))));});</script></body>`,
      ),
    );
    await page.evaluate("document.body.setAttribute('data-lf-presented','')");
    await page.locator("#press").click();
    await page.waitForFunction("document.body.dataset.done==='true'");
    await expectMoved(page, "div#below");
  });
});

test("an IntersectionObserver delivery that lands late answers the input that owned its frame", async ({
  watchedBrowser,
}) => {
  // Each delivery waits four frames once `late` is set, as one can on a loaded
  // machine, and its callback moves the fixed control when the target comes into view.
  const late = (ctx: BrowserContext) =>
    ctx.addInitScript(() => {
      const Native = window.IntersectionObserver;
      window.IntersectionObserver = class extends Native {
        constructor(
          report: IntersectionObserverCallback,
          options?: IntersectionObserverInit,
        ) {
          super(function (this: IntersectionObserver, entries, observer) {
            if (!document.body.hasAttribute("data-late"))
              return report.call(this, entries, observer);
            let frames = 4;
            const wait = () =>
              --frames
                ? requestAnimationFrame(wait)
                : setTimeout(() => report.call(this, entries, observer));
            requestAnimationFrame(wait);
          }, options);
        }
      };
    });
  const doc =
    `<!doctype html><body style="margin:0"><button id="control" style="position:fixed;left:400px;top:0">Control</button>` +
    `<div style="height:2000px"></div><div id="target">Target</div><div style="height:2000px"></div>` +
    `<script>new IntersectionObserver((entries)=>{control.style.top=entries.at(-1).isIntersecting?"200px":"0px";}).observe(target);</script></body>`;
  await stepBeforeWatch(
    watchedBrowser,
    "a wheel owns its scroll's late report",
    late,
    async (page) => {
      await openDoc(page, doc);
      await page.evaluate("document.body.setAttribute('data-late','')");
      await page.mouse.move(100, 100);
      await page.mouse.wheel(0, 1800);
      await page.waitForFunction("control.style.top==='200px'");
      await paint(page);
      await waitClosed(page);
    },
  );
  await stepBeforeWatch(
    watchedBrowser,
    "a script scroll's late report is passive",
    late,
    async (page) => {
      await openDoc(page, doc);
      await page.evaluate("document.body.setAttribute('data-late','')");
      await page.mouse.move(100, 100);
      await page.mouse.wheel(0, 50);
      await paint(page);
      await waitClosed(page);
      await page.evaluate("scrollTo(0, 1800)");
      await page.waitForFunction("control.style.top==='200px'");
      await paint(page);
      await expectMoved(page, "button#control");
    },
  );
});

test("widget preparations own their late landing only when begun by trusted input on a live widget", async ({
  browser,
  serve,
}) => {
  const patch =
    "diff --git a/first.md b/first.md\n--- a/first.md\n+++ b/first.md\n@@ -1 +1 @@\n-old\n+new\n" +
    "diff --git a/second.txt b/second.txt\n--- a/second.txt\n+++ b/second.txt\n@@ -1 +1 @@\n-old\n+new\n";
  const servedDiff = await serve(
    leafPage(
      "Preparation",
      `<button id="press">Elsewhere</button><lf-diff id="patch" collapsed><pre>${escapeAttr(patch)}</pre></lf-diff><button id="control">Control</button>`,
    ),
  );

  await stepPage(
    browser,
    "press-owned lf-diff: passive fails while waiting, landing passes, post-landing fails",
    async (page) => {
      await openPage(page, servedDiff.url);
      const held = await holdMatching(
        page,
        () => true,
        "**/vendor/pierre-diffs.esm.js",
      );
      try {
        const first = page.locator("#patch .lf-diff-file").first();
        await first.locator(".lf-diff-head").click();
        const route = await held.next();
        await updatesRendered(page);
        expect(await widgetPreparation.call("preparationsSettled", page)).toBe(false);
        await page.evaluate("control.style.marginTop='40px'");
        await updatesRendered(page);
        await expectMoved(page, "button#control");

        await route.continue();
        await expect(first.locator("[data-line]").last()).toContainText("new");
        await rendered(page);
        await expectClean(page);

        await page.evaluate("patch.style.marginTop='40px'");
        await rendered(page);
        await judgeWatches(page);
        await consumeBrowserErrors(page, { code: "moved-without-input" });
      } finally {
        await held.release();
      }
    },
  );

  for (const inputAt of [
    "outside",
    "same-widget",
    "same-disclosure-attr-node",
  ] as const) {
    await stepPage(
      browser,
      `unowned preparation overlapping press:${inputAt} lands passive`,
      async (page) => {
        await openPage(page, servedDiff.url);
        const answer = await holdMatching(page, () => true, "**/held-answer");
        try {
          await renderShiftWatch.call(
            "openLateWithWork",
            page.locator("#patch"),
            inputAt,
          );
          const route = await answer.next();
          if (inputAt === "outside") await page.locator("#press").click();
          else
            await page
              .locator("#patch .lf-diff-head")
              .nth(inputAt === "same-widget" ? 1 : 0)
              .click();
          if (inputAt === "same-disclosure-attr-node")
            expect(
              await page
                .locator("#patch details")
                .first()
                .evaluate((el: HTMLDetailsElement) => el.open),
            ).toBe(false);
          if (inputAt === "same-widget")
            await expect(page.locator("#patch [data-line]")).toHaveCount(2);
          await diffHolds.call("holdDiffs", page);
          await route.fulfill({ status: 204 });
          await diffHolds.waitFor("holds", page, [1]);
          await updatesRendered(page);
          await expectClean(page);
          await diffHolds.call("releaseDiffs", page);
          await expect(
            page.locator("#patch .lf-diff-file").first().locator("[data-line]").last(),
          ).toContainText("new");
          await rendered(page);
          await expectNamedMove(page, "button#control");
        } finally {
          await answer.release();
        }
      },
    );
  }

  for (const [label, cancelled] of [
    ["cancelled", true],
    ["closed again", false],
  ] as const) {
    await stepPage(
      browser,
      `shut summary activation (${label}) leaves later open passive`,
      async (page) => {
        await openPage(page, servedDiff.url);
        const held = await holdMatching(
          page,
          () => true,
          "**/vendor/pierre-diffs.esm.js",
        );
        try {
          await page.evaluate(`(()=>{
            const d=document.querySelector("#patch details");window.toggles=[];
            d.addEventListener("toggle",(e)=>toggles.push(e.newState));
            d.querySelector("summary").addEventListener("click",(e)=>{if(${cancelled})e.preventDefault();else d.open=true;},{once:true});
          })()`);
          const head = page.locator("#patch .lf-diff-head").first();
          await head.focus();
          await head.press("Enter");
          if (!cancelled) {
            await page.waitForFunction("toggles.length===1");
            expect(await page.evaluate("window.toggles")).toEqual(["closed"]);
          }
          await rendered(page);
          await expect(page.locator("#patch details").first()).not.toHaveAttribute(
            "open",
            "",
          );
          await expectClean(page);

          await page.evaluate("document.querySelector('#patch details').open=true");
          const route = await held.next();
          await paint(page);
          await route.continue();
          await expect(page.locator("#patch [data-line]").last()).toContainText("new");
          await rendered(page);
          await expectNamedMove(page, "button#control");
        } finally {
          await held.release();
        }
      },
    );
  }

  const servedChoice = await serve(
    leafPage(
      "Preparations",
      `<button id="press">Press</button><lf-group id="q" label="Which?"><lf-options id="choice"><lf-option id="a">A</lf-option></lf-options></lf-group><button id="control" style="display:block">Control</button>`,
    ),
  );
  await stepPage(browser, "retired widget preparation fails", async (page) => {
    await openPage(page, servedChoice.url);
    await renderShiftWatch.call(
      "prepareOnPress",
      page.locator("#choice"),
      "press",
      "late",
    );
    await renderShiftWatch.call("watchPreparation", page);
    await page.locator("#press").click();
    await updatesRendered(page);
    await expectClean(page);
    await renderShiftWatch.call(
      "landThenMove",
      page.locator("#control"),
      "choice",
      "late",
    );
    await rendered(page);
    await expectMoved(page, "button#control");
  });

  await stepPage(
    browser,
    "live sibling preparation lands after rejection",
    async (page) => {
      await openPage(page, servedChoice.url);
      await renderShiftWatch.call(
        "prepareSiblingsOnPress",
        page.locator("#choice"),
        "press",
      );
      await page.locator("#press").click();
      await widgetPreparation.call("fail", page, "first", "deliberate prep failure");
      await judgeWatches(page);
      await consumeBrowserErrors(page, "deliberate prep failure");
      await widgetPreparation.call("finish", page, "second");
      await page.waitForFunction("choice.style.height==='120px'");
      await rendered(page);
    },
  );
});

test("input_work_watch carries disclosure source, retires it on delivery, and resets redispatched events", async ({
  watchedBrowser,
}) => {
  const context = await watchedBrowser.unwatched.newContext();
  const errors: string[] = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.addInitScript(`${WATCH_PLATFORM_SOURCE}\n${INPUT_WORK_WATCH_SOURCE}`);
    await page.goto(
      dataUrl(
        `<button id="press">Open</button><details ontoggle="window.inlineSource=lfInputWork.current()?.event.type??null"><summary>Fold</summary>Body</details>`,
      ),
    );
    await page.evaluate(`(()=>{
      const d=document.querySelector("details");window.readings=[];
      d.addEventListener("toggle",(e)=>{window.reused??=e;readings.push(lfInputWork.current()?.event.type??null);});
      press.addEventListener("keydown",(e)=>{if(e.key==="Enter"){e.preventDefault();d.querySelector("summary").click();}});
    })()`);
    await page.locator("#press").focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction("readings.length===1&&window.inlineSource==='keydown'");
    await page.evaluate(
      `(()=>{const d=document.querySelector("details");d.dispatchEvent(reused);d.attributes.removeNamedItem("open");})()`,
    );
    await page.waitForFunction("readings.length===3");
    expect(await page.evaluate("window.readings")).toEqual(["keydown", null, null]);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

// ============================================================================
// 6. Native animations, retargeting, scroll timelines, size reflow & closures
// ============================================================================

test("owned translations credit travel, retargeting, finish, and cancel-return while rejecting faults", async ({
  browser,
}) => {
  for (const begun of ["press", "script"] as const) {
    await stepPage(browser, `percentage translate begun=${begun}`, async (page) => {
      await openDoc(
        page,
        `<!doctype html><body style="margin:0"><button id="slide">Slide</button><button id="grow">Grow</button>
        <div id="menu" style="margin-left:650px;width:200px;transition:translate 3s linear"><button>Row</button></div><div id="room"></div><p>Below</p>
        <script>window.go=()=>{window.fromLeft=menu.getBoundingClientRect().left;menu.style.translate="-300% 0%";};
          slide.addEventListener("click",go);grow.addEventListener("click",()=>{room.style.height="40px";});</script></body>`,
      );
      if (begun === "press") await page.locator("#slide").click();
      else await page.evaluate("go()");
      await page.waitForFunction("fromLeft-menu.getBoundingClientRect().left>20");
      await page.locator("#grow").click();
      await waitFrames(page);
      if (begun === "script") await expectMoved(page, "div#menu");
    });
  }

  for (const retarget of ["drawn", "farther"] as const) {
    await stepPage(browser, `retarget=${retarget} on news`, async (page) => {
      await page.goto(
        dataUrl(
          `<!doctype html><body style="margin:0"><style>@property --carry{syntax:'<length>+';inherits:false;initial-value:0px 0px}</style>
          <script data-lf-entry>document.currentScript.lfRenderingState=()=>({updatesSettled:false,preparationsSettled:true});</script>
          <button id="press">Press</button><div id="below">Below.</div><div id="beat" style="position:fixed;left:0;bottom:0;width:8px;height:8px;background:gray"></div>
          <script>const kf=(a,b=300)=>[{'--carry':'0px '+a+'px'},{'--carry':'0px '+b+'px'}];
            press.addEventListener("pointerdown",()=>{below.style.translate="var(--carry)";window.sliding=below.animate(kf(0),{duration:400,fill:"forwards"});
              beat.animate([{left:"0px"},{left:"400px"}],{duration:1000});
              requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>lfWatchPlatform.microtask(()=>{
                document.body.setAttribute("data-lf-reading","news");
                queueMicrotask(()=>{const d=parseFloat(getComputedStyle(below).getPropertyValue("--carry").split(" ")[1]),l=400-Number(sliding.currentTime);
                  sliding.cancel();window.sliding=below.animate(kf(d,"${retarget}"==="farther"?400:300),{duration:l,fill:"forwards"});document.body.dataset.done="true";});
              }))));});</script></body>`,
        ),
      );
      await page.evaluate("document.body.setAttribute('data-lf-presented','')");
      await page.locator("#press").click();
      await page.waitForFunction("document.body.dataset.done==='true'");
      await page.evaluate("sliding.finished");
      if (retarget === "farther") await expectMoved(page, "div#below");
    });
  }

  for (const fault of ["", "consumer"] as const) {
    await stepPage(
      browser,
      `inherited shadow --travel ${fault || "clean"}`,
      async (page) => {
        await openDoc(
          page,
          `<!doctype html><style>@property --travel{syntax:'<length>+';inherits:true;initial-value:0px 0px}</style>
        <body style="margin:0"><button id="start">Start</button><div id="panel" style="margin-left:350px"></div><p id="trigger" style="position:absolute;left:10px;top:400px">Paint</p>
        <script>const r=panel.attachShadow({mode:"open"});r.innerHTML='<style>#c{translate:var(--travel)}</style><div id="c"><button id="control">C</button></div>';
          start.addEventListener("click",()=>{window.m=panel.animate([{'--travel':'-200px 0px'},{'--travel':'0px 0px'}],{duration:1000});m.pause();m.currentTime=150;});</script></body>`,
        );
        await page.locator("#start").click();
        await paint(page);
        await page.evaluate(
          `${fault ? 'panel.shadowRoot.getElementById("c").style.translate="-40px 0px";' : ""}m.currentTime=800;trigger.style.left="40px"`,
        );
        await paint(page);
        await judgeWatches(page);
        const errors = takeBrowserErrors(page);
        expect(namesMove(errors, "p#trigger")).toBe(true);
        expect(namesMove(errors, "button#control")).toBe(Boolean(fault));
      },
    );
  }

  for (const [how, fault] of [
    ["finish", false],
    ["finish", true],
    ["cancel", false],
    ["cancel", true],
  ] as const) {
    await stepPage(browser, `${how} return fault=${fault}`, async (page) => {
      await openDoc(
        page,
        `<!doctype html><body style="margin:0"><button id="start">Start</button><div id="panel" style="margin-left:350px"><p>Words</p></div>
        <script>start.addEventListener("click",()=>{window.m=panel.animate([{marginLeft:"550px"},{marginLeft:"350px"}],{duration:1000});m.playbackRate=0;m.currentTime=500;});</script></body>`,
      );
      await page.locator("#start").click();
      await paint(page);
      await page.evaluate(
        `${fault ? 'panel.style.marginLeft="430px";' : ""}${how === "finish" ? "m.playbackRate=1;m.finish()" : "m.cancel()"}`,
      );
      await paint(page);
      if (fault) await expectMoved(page, "div#panel");
    });
  }

  await stepPage(
    browser,
    "targetless and detached animations end cleanly",
    async (page) => {
      await openDoc(
        page,
        `<!doctype html><section id="surface"><div id="words">Words</div></section>
      <script>window.m=words.animate([{translate:"20px 0px"},{translate:"0px 0px"}],{duration:1000});m.pause();m.currentTime=500;</script>`,
      );
      await page.evaluate(
        `(async()=>{const a=new Animation(new KeyframeEffect(null,[{transform:"none"},{transform:"translateX(20px)"}],100),document.timeline);a.play();a.reverse();a.finish();await a.finished;surface.remove();m.cancel();})()`,
      );
      await paint(page);
    },
  );
});

test("scroll-driven timelines credit collinear travel and rebases while rejecting unrelated or altered trajectories", async ({
  browser,
}) => {
  for (const mode of ["clean", "local", "rebase", "faster", "unscrolled"] as const) {
    await stepPage(browser, mode, async (page) => {
      const scale = mode === "clean" || mode === "local" ? 0.5 : 1;
      const end = mode === "faster" ? "translateY(-640px)" : "translateY(-320px)";
      await openDoc(
        page,
        `<!doctype html><body><div id="source" style="height:80px;width:200px;overflow:auto"><div style="height:400px">Scroll</div></div>
        <div style="position:absolute;left:0;top:0;transform:scale(${scale});transform-origin:0 0">
          <div id="attachment" style="position:absolute;left:250px;top:130px"><textarea id="field"></textarea></div></div>
        <svg id="evidence" aria-hidden="true" style="position:absolute;left:0;top:400px;width:300px;height:30px;background:gray"></svg>
        <script>window.m=attachment.animate([{transform:"translateY(0px)"},{transform:"${end}"}],{timeline:new ScrollTimeline({source,axis:"y"}),duration:"auto",fill:"both"});</script></body>`,
      );
      await expectClean(page);
      await page.evaluate(
        `${mode !== "unscrolled" ? "source.scrollTop=20;" : ""}${mode === "local" ? 'field.style.marginTop="-20px";' : ""}${mode === "rebase" || mode === "unscrolled" ? 'm.effect.setKeyframes([{transform:"translateY(20px)"},{transform:"translateY(-300px)"}]);' : ""}${mode === "rebase" ? 'attachment.style.top="110px";' : ""}evidence.style.left="20px"`,
      );
      await paint(page);
      if (mode === "local" || mode === "faster" || mode === "unscrolled") {
        const errors = await expectMoved(page, "textarea#field");
        if (mode === "local")
          expect(
            assertShiftEvidence(errors[0]!).comparisons.some((c) =>
              c.animation_terms.some(
                (t) => t.branch === "scroll_animation" && t.axis === "top",
              ),
            ),
          ).toBe(true);
      }
    });
  }
});

test("size-animation reflow, barriers, inner re-centering, and pinned frames", async ({
  browser,
}) => {
  for (const seated of [true, false]) {
    await stepPage(browser, `shadow size flow seated=${seated}`, async (page) => {
      await page.goto(
        dataUrl(
          `<!doctype html><body style="margin:0"><button id="start">Start</button><div id="widget"></div><p>Below.</p>
          <script>const r=widget.attachShadow({mode:"open"});
            r.innerHTML='<div id="fold" style="height:300px"></div><div style="${seated ? "position:relative" : ""}">Line<button id="seated" style="position:absolute;left:200px;${seated ? "top:0" : "top:400px"}">Seated</button></div>';
            start.addEventListener("pointerdown",()=>{window.e=r.getElementById("fold").animate([{height:"300px"},{height:"0px"}],{duration:400,fill:"forwards"});e.playbackRate=0;e.currentTime=0;});</script></body>`,
        ),
      );
      await page.evaluate("document.body.setAttribute('data-lf-presented','')");
      await page.locator("#start").click();
      await paint(page);
      await page.evaluate(
        `e.currentTime=400;${!seated ? 'widget.shadowRoot.getElementById("seated").style.top="100px"' : ""}`,
      );
      if (!seated) await expectMoved(page, "button#seated");
    });
  }

  for (const bounded of [false, true]) {
    await stepPage(
      browser,
      `sub-pixel combined reflow bounded=${bounded}`,
      async (page) => {
        const src = bounded
          ? '<div style="height:20px;overflow:hidden"><div id="s1" style="height:10px"></div></div><div style="height:20px;overflow:hidden"><div id="s2" style="height:10px"></div></div>'
          : '<div style="display:flex;flex-direction:column"><div id="s1" style="height:10px"></div><div id="s2" style="height:10px"></div></div>';
        await page.goto(
          dataUrl(
            `<!doctype html><body style="margin:0"><button id="start">Start</button>${src}<button id="control" style="position:relative;display:block">Control</button>
          <script>start.addEventListener("pointerdown",()=>{window.e1=s1.animate([{height:"10px"},{height:"10.6px"}],{duration:400,fill:"forwards"});window.e2=s2.animate([{height:"10px"},{height:"10.6px"}],{duration:400,fill:"forwards"});e1.playbackRate=e2.playbackRate=0;e1.currentTime=e2.currentTime=0;});</script></body>`,
          ),
        );
        await page.evaluate("document.body.setAttribute('data-lf-presented','')");
        await page.locator("#start").click();
        await paint(page);
        await page.evaluate(
          `e1.currentTime=e2.currentTime=400;${bounded ? 'control.style.top="1.2px"' : ""}`,
        );
        await paint(page);
        if (bounded) {
          const errors = await expectMoved(page, "button#control");
          expect(
            assertShiftEvidence(errors[0]!).comparisons.some((c) =>
              c.size_propagation.some(
                (p) => p.rejection?.reason === "ancestor-size-mismatch",
              ),
            ),
          ).toBe(true);
        }
      },
    );
  }

  for (const arm of ["clean", "inner-further", "frame-mark-off"] as const) {
    await stepPage(browser, `inner-and-frame:${arm}`, async (page) => {
      await page.goto(
        dataUrl(
          `<!doctype html><body style="margin:0"><button id="start">Start</button>
          <div id="frame" style="position:fixed;bottom:0;left:40px;width:200px">
            <div id="card" style="display:flex;align-items:center;height:20px"><span id="words" style="position:relative">Words</span></div>
            <button id="mark" style="position:absolute;top:-10px;right:-10px">Mark</button></div>
          <script>start.addEventListener("pointerdown",()=>{window.e=card.animate([{height:"20px"},{height:"120px"}],{duration:400,fill:"forwards"});e.playbackRate=0;e.currentTime=0;});</script></body>`,
        ),
      );
      await page.locator("#start").click();
      await paint(page);
      await page.evaluate(
        `e.currentTime=400;${arm === "inner-further" ? 'words.style.top="150px"' : arm === "frame-mark-off" ? 'mark.style.top="-40px"' : ""}`,
      );
      if (arm !== "clean")
        await expectMoved(
          page,
          arm === "frame-mark-off" ? "button#mark" : "span#words",
        );
    });
  }

  for (const barrier of [
    "absolute",
    "movement",
    "flex-row",
    "inline",
    "width-vs-height",
  ] as const) {
    await stepPage(browser, `size-barrier:${barrier}`, async (page) => {
      const body =
        barrier === "absolute"
          ? '<div id="size" style="position:absolute;height:0;width:20px"></div><button id="control" style="position:relative">Control</button>'
          : barrier === "flex-row"
            ? '<div style="display:flex;align-items:start"><div id="size" style="height:0;width:20px"></div><button id="control" style="position:relative">Control</button></div>'
            : barrier === "inline"
              ? '<div style="display:block"><div id="size" style="display:inline-block;vertical-align:top;height:0;width:20px"></div><button id="control" style="position:relative;vertical-align:top">Control</button></div>'
              : barrier === "width-vs-height"
                ? '<div id="size" style="display:block;height:0;width:20px"></div><button id="control" style="display:block">Control</button>'
                : '<div id="size" style="height:0;width:20px"></div><button id="control" style="position:relative">Control</button>';
      const kf =
        barrier === "width-vs-height"
          ? '[{width:"20px"},{width:"40px"}]'
          : '[{height:"0px"},{height:"120px"}]';
      const move =
        barrier === "width-vs-height"
          ? 'size.style.height="120px"'
          : `control.style.top="${barrier === "movement" ? "60px" : "120px"}"`;
      await page.goto(
        dataUrl(
          `<!doctype html><body style="margin:0"><button id="start">Start</button>${body}
          <script>start.addEventListener("pointerdown",()=>{window.e=size.animate(${kf},{duration:400,fill:"forwards"});e.playbackRate=0;e.currentTime=0;});</script></body>`,
        ),
      );
      await page.evaluate("document.body.setAttribute('data-lf-presented','')");
      await page.locator("#start").click();
      await paint(page);
      await page.evaluate(`e.currentTime=400;${move}`);
      const errors = await expectMoved(page, "button#control");
      if (barrier === "absolute" || barrier === "movement") {
        const expectedReason =
          barrier === "absolute" ? "source-out-of-flow" : "receiver-movement-mismatch";
        expect(
          assertShiftEvidence(errors[0]!).comparisons.some((c) =>
            c.size_propagation.some((p) => p.rejection?.reason === expectedReason),
          ),
        ).toBe(true);
      }
    });
  }
});

test("native details closures require input ownership and credit combined reflow", async ({
  browser,
  serve,
}) => {
  const CSS =
    "body{margin:0}details{interpolate-size:allow-keywords}" +
    "details::details-content{block-size:auto;overflow:clip;transition:block-size 300ms linear,content-visibility 300ms allow-discrete}" +
    "details:not([open])::details-content{block-size:0}";
  for (const defect of [
    "owned-multi",
    "passive",
    "extra-drift",
    "mixed-ownership",
  ] as const) {
    await stepPage(browser, defect, async (page) => {
      const useLong = defect === "extra-drift" || defect === "mixed-ownership";
      const css = useLong
        ? `${CSS.replaceAll("300ms", "600s")}body.closed details::details-content{transition:none}`
        : CSS;
      await page.goto(
        dataUrl(
          `<!doctype html><style>${css}</style><button id="act" type="button">Collapse</button>
          <details id="first" open><summary>F</summary><div style="height:120px">F</div></details>
          <details id="second" open><summary>S</summary><div style="height:120px">S</div></details>
          <div id="after" style="position:relative;display:grid"><a id="link" href="#">after.py:10</a></div>
          <script>act.addEventListener("click",()=>{first.open=false;if("${defect}"!=="mixed-ownership")second.open=false;});</script>`,
        ),
      );
      await page.evaluate("document.body.setAttribute('data-lf-presented','')");
      await paint(page);
      if (defect === "passive") await page.evaluate("first.open=false");
      else {
        await page.locator("#act").click();
        if (useLong) {
          await waitClosed(page);
          await page.evaluate(
            `${defect === "extra-drift" ? 'after.style.top="20px";' : "second.open=false;"}document.body.classList.add("closed")`,
          );
        }
      }
      await page.waitForFunction(
        `[...document.querySelectorAll("details")].slice(0,${defect === "passive" ? 1 : 2}).every(d=>getComputedStyle(d,"::details-content").contentVisibility==="hidden")`,
      );
      await paint(page);
      if (defect !== "owned-multi") await expectNamedMove(page, "a#link");
    });
  }

  const patch = [0, 1, 2]
    .map(
      (i) =>
        `diff --git a/src/f${i}.py b/src/f${i}.py\n--- a/src/f${i}.py\n+++ b/src/f${i}.py\n@@ -1,4 +1,4 @@\n` +
        [0, 1, 2, 3].map((l) => `-old${l}\n+new${l}\n`).join(""),
    )
    .join("");
  const served = await serve(
    leafPage(
      "Collapse all",
      `<h1>Collapse all</h1><lf-diff id="patch" collapsed><pre>${escapeAttr(patch)}</pre></lf-diff><p id="after">Following</p>`,
    ),
  );
  await stepPage(browser, "real lf-diff Collapse all files", async (page) => {
    await openPage(page, served.url);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const press = page.locator("#patch .lf-diff-fold-all");
    await press.click();
    await rendered(page);
    await expect(press).toHaveAccessibleName("Collapse all files");
    await press.click();
    await page.waitForFunction(
      `[...document.querySelectorAll("#patch details.lf-diff-fold")].every(d=>getComputedStyle(d,"::details-content").contentVisibility==="hidden")`,
    );
    await paint(page);
  });
});

// ============================================================================
// 7. Sticky scroll, CSS anchor positioning, lagged travel, floating plane/camera
// ============================================================================

test("sticky scroll credits real travel while rejecting local motion and sub-pixel jitter", async ({
  browser,
  browserName,
}) => {
  if (browserName === "chromium") {
    for (const move of [false, true]) {
      await stepPage(browser, `sticky local motion move=${move}`, async (page) => {
        await page.goto(
          dataUrl(
            `<!doctype html><body style="margin:0"><div id="scroller" style="height:300px;overflow:auto;width:400px">
            <div style="height:50px"></div><header style="position:sticky;top:0;height:50px"><button id="action" style="position:absolute;left:10px;top:10px">Act</button></header>
            <div style="height:700px">Reading</div></div></body>`,
          ),
        );
        await page.evaluate("scroller.scrollTop=70");
        await waitFrames(page);
        await page.evaluate(
          `scroller.scrollTop=76;${move ? 'action.style.top="30px"' : ""}`,
        );
        await waitFrames(page);
        if (move) await expectMoved(page, "button#action");
      });
    }
  }

  for (const direction of ["wrong_way", "overshoot"] as const) {
    await stepPage(browser, `sub-pixel jitter:${direction}`, async (page) => {
      await page.goto(
        dataUrl(
          `<!doctype html><body style="margin:0"><div style="transform:scale(0.2);transform-origin:left top">
          <div id="scroller" style="zoom:5;height:200px;width:300px;overflow:auto"><div style="height:200px"></div>
          <header id="bar" style="position:sticky;top:20px;height:50px"><button id="action" style="position:relative;top:0;height:30px">Act</button></header>
          <div style="height:800px">Following</div></div></div></body>`,
        ),
      );
      await page.evaluate("scroller.scrollTop=300");
      await paint(page);
      await page.evaluate(
        `scroller.scrollTop=300.2;${direction === "wrong_way" ? 'bar.style.top="21px"' : 'bar.style.top="18.9px";action.style.top="-0.5px"'}`,
      );
      await paint(page);
      await expectMoved(page, "button#action");
    });
  }
});

test("CSS anchor positioning credits valid scroll declarations and rejects overrides, zero-travel, stale, and fixed escapes", async ({
  browser,
}) => {
  for (const [label, fault, declared] of [
    ["logical_scoped_clean", "", "scoped"],
    ["implicit_popover_clean", "", "implicit"],
    ["important_logical_override", "important_logical", "inline"],
    ["implicit_offset_fault", "offset_y", "implicit"],
  ] as const) {
    await stepPage(browser, label, async (page) => {
      const logical =
        "position:fixed;position-anchor:--target;inset-inline-start:calc(anchor(left) + 100px);inset-block-start:calc(anchor(top) + 10px)";
      const sheet =
        declared === "scoped"
          ? `<style>#field{${logical}}</style>`
          : declared === "implicit"
            ? "<style>#field{all:revert-layer}#field{position:fixed;inset:auto;margin:0;position-anchor:auto}#field.f{left:calc(anchor(left) + var(--x));top:calc(anchor(top) + var(--y))}</style>"
            : "<style>#field{top:50px!important}</style>";
      const fieldStyle =
        declared === "scoped"
          ? ""
          : declared === "implicit"
            ? "--x:100px;--y:10px"
            : logical;
      const change =
        fault === "important_logical"
          ? 'field.style.marginTop="-20px"'
          : fault === "offset_y"
            ? 'field.style.setProperty("--y","20px")'
            : "";
      const implicit = declared === "implicit";
      await openDoc(
        page,
        `<!doctype html>${sheet}<body style="margin:0"><div style="${declared === "scoped" ? "anchor-scope:--target" : ""}">
        <div id="scroller" style="height:140px;width:300px;overflow:auto"><div style="width:600px;height:300px"><div id="target" style="anchor-name:--target;margin-top:60px;width:70px;height:30px">T</div></div></div>
        <textarea id="field" class="${implicit ? "f" : ""}" style="${fieldStyle}" ${implicit ? "popover=manual" : ""}></textarea></div>
        ${declared === "scoped" ? '<div style="anchor-scope:--target"><div style="anchor-name:--target">D</div></div>' : ""}
        <p id="evidence" style="position:absolute;left:10px;top:400px">E</p>
        <script>${implicit ? "field.showPopover({source:target});" : ""}field.addEventListener("beforeinput",()=>{scroller.scrollLeft+=20;scroller.scrollTop+=20;evidence.style.left="30px";${change};});</script></body>`,
      );
      await page.evaluate("scroller.scrollLeft=scroller.scrollTop=20");
      await paint(page);
      await page.locator("#field").fill("a");
      await page.screenshot();
      await waitFrames(page);
      if (fault) {
        const name = implicit ? "textarea#field.f" : "textarea#field";
        await judgeWatches(page);
        expect(namesMove(takeBrowserErrors(page), name, name)).toBe(true);
      }
    });
  }

  for (const mode of ["zero-travel", "stale-pre-from"] as const) {
    await stepPage(browser, mode, async (page) => {
      await openDoc(
        page,
        `<!doctype html><body style="margin:0"><div id="scroller" style="height:140px;width:300px;overflow:auto"><div style="height:400px">
        <div id="target" style="anchor-name:--target;margin-top:60px;width:70px;height:30px">T</div></div></div>
        <button id="portal" style="position:fixed;position-anchor:--target;left:100px;--y:10px;top:calc(anchor(top) + var(--y))">Portal</button></body>`,
      );
      await page.evaluate(
        mode === "zero-travel"
          ? `target.style.marginTop="60.8px";portal.style.marginTop="0.9px"`
          : `new Promise((d)=>{scroller.scrollTop=40;requestAnimationFrame(()=>{portal.style.setProperty("--y","50px");requestAnimationFrame(()=>{portal.style.setProperty("--y","10px");requestAnimationFrame(d);});});})`,
      );
      await paint(page);
      await expectMoved(page, "button#portal");
    });
  }

  for (const innerPos of ["absolute", "fixed"] as const) {
    await stepPage(browser, `nested anchor inner=${innerPos}`, async (page) => {
      await openDoc(
        page,
        `<!doctype html><body style="margin:0"><div id="scroller" style="height:140px;width:300px;overflow:auto"><div style="height:400px">
        <div style="anchor-name:--outer;margin-top:60px;width:70px;height:30px">O</div></div></div>
        ${innerPos === "fixed" ? '<div style="anchor-name:--inner;position:fixed;left:100px;top:94px;width:40px;height:20px">P</div>' : ""}
        <div style="position:fixed;position-anchor:--outer;left:100px;top:calc(anchor(top) + 10px);width:120px;height:80px">
          ${innerPos === "absolute" ? '<div style="anchor-name:--inner;width:40px;height:20px">P</div>' : ""}
          <div id="inner" style="position:${innerPos};position-anchor:--inner;left:100px;top:calc(anchor(top) + 24px)"><button id="act">Act</button></div>
        </div></body>`,
      );
      await page.evaluate(
        `scroller.scrollTop=20;${innerPos === "fixed" ? 'inner.style.marginTop="-20px"' : ""}`,
      );
      await paint(page);
      if (innerPos === "fixed") await expectMoved(page, "button#act");
    });
  }
});

test("lagged anchor travel, popover handoff, and Chromium anchor-follows-translation", async ({
  browser,
  browserName,
}) => {
  const CARRIED_PART = `<!doctype html><style>::part(words){anchor-name:--words}</style><body style="margin:0;height:3000px"><div id="host"></div>
    <div id="carrier" style="position:fixed;position-anchor:--words;left:0;top:0;width:0;height:0;display:grid;grid-template:0px/0px;position-visibility:always">
      <button id="row" style="grid-area:1/1;align-self:start;justify-self:start;margin-left:260px">Row</button></div>
    <script>host.attachShadow({mode:"open"}).innerHTML='<p part="words" style="position:absolute;top:1000px;left:40px;width:200px;margin:0">Words</p>';
      const a=host.shadowRoot.firstElementChild;window.place=(by=0)=>{const at=a.getBoundingClientRect().top;carrier.style.top="calc(anchor(top) - "+at+"px)";row.style.marginTop=(at+by)+"px";};
      scrollTo(0,600);place();</script></body>`;
  for (const fault of [false, true]) {
    await stepPage(browser, `lagged ::part() fault=${fault}`, async (page) => {
      await openDoc(page, CARRIED_PART);
      await paint(page);
      await page.evaluate(`scrollBy(0,-9);place(${fault ? 5 : 0})`);
      await paint(page);
      await waitFrames(page);
      if (fault) {
        await judgeWatches(page);
        expect(namesMove(takeBrowserErrors(page), "button#row")).toBe(true);
      }
    });
  }

  for (const reopened of [true, false]) {
    await stepPage(browser, `popover reopened=${reopened}`, async (page) => {
      await openDoc(
        page,
        `<!doctype html><style>#tip{position:fixed;inset:auto;margin:0;position-anchor:auto;left:anchor(left);top:anchor(bottom)}</style>
        <body style="margin:0"><button id="first" style="position:absolute;left:100px;top:100px">F</button><button id="second" style="position:absolute;left:300px;top:100px">S</button>
        <div id="tip" popover="manual"><button id="control">A</button></div><p id="trigger" style="position:absolute;left:10px;top:400px">P</p>
        <script>tip.showPopover({source:first});</script></body>`,
      );
      await page.evaluate(
        `${reopened ? "tip.hidePopover();tip.showPopover({source:second});" : 'tip.style.marginLeft="200px";'}trigger.style.left="40px"`,
      );
      await paint(page);
      await judgeWatches(page);
      const errors = takeBrowserErrors(page);
      expect(namesMove(errors, "p#trigger")).toBe(true);
      expect(namesMove(errors, "button#control")).toBe(!reopened);
    });
  }

  if (browserName === "chromium") {
    for (const [guard, fault] of [
      ["loses", false],
      ["wins", true],
    ] as const) {
      await stepPage(
        browser,
        `chromium anchor-follows-translation:${guard}`,
        async (page) => {
          const anchored =
            "position:fixed;position-anchor:--source;left:anchor(left);top:anchor(bottom)";
          const css =
            guard === "loses"
              ? `#tip{all:revert-layer}#tip{${anchored}}`
              : `#tip{all:revert-layer}#tip{${anchored}}#tip{all:revert-layer;position:fixed;position-anchor:--source}`;
          await openDoc(
            page,
            `<!doctype html><style>${css}</style><body style="margin:0"><button id="start">Start</button>
          <button id="source" style="position:absolute;left:350px;top:100px;anchor-name:--source">Anchor</button>
          <div id="tip"><button id="control">A</button></div><p id="trigger" style="position:absolute;left:10px;top:400px">P</p>
          <script>start.addEventListener("click",()=>{window.m=source.animate([{translate:"-200px 0px"},{translate:"0px 0px"}],{duration:1000,fill:"forwards"});m.pause();m.currentTime=150;});</script></body>`,
          );
          await page.locator("#start").click();
          await paint(page);
          await page.evaluate(
            `m.currentTime=800;${fault ? 'tip.style.marginLeft="130px";' : ""}trigger.style.left="40px"`,
          );
          await paint(page);
          await judgeWatches(page);
          const errors = takeBrowserErrors(page);
          expect(namesMove(errors, "p#trigger")).toBe(true);
          expect(namesMove(errors, "button#control")).toBe(fault);
        },
      );
    }
  }
});

test("floating placement tenures and plane switches credit solver placement while catching extra motion", async ({
  browser,
  serve,
}) => {
  const servedTenure = await serve(
    leafPage(
      "Tenures",
      `<p id="subject" style="position:fixed;left:100px;top:100px;width:40px;height:20px;margin:0">Anchor</p>
      <div id="host" style="position:fixed;left:0;top:0;width:600px;height:500px">
        <style>#holder { position: fixed }</style><div id="holder" style="left:140px;top:100px;width:100px;height:60px"><textarea id="field" style="width:80px;height:20px"></textarea></div>
      </div><div id="evidence" style="position:fixed;left:10px;top:400px;width:300px;height:60px;background:red"></div>`,
      { layout: null },
    ),
  );
  await stepPage(
    browser,
    "real factory invalidates transformed and stopped tenures",
    async (page) => {
      await openPage(page, servedTenure.url);
      expect(await renderShiftWatch.call("placeThroughTenures", page)).toEqual({
        absentUnsupported: true,
        unchanged: true,
        nativeNonwindow: true,
        window: "window",
        newTenure: true,
        sameSubject: true,
        sameAnchor: true,
        absentStopped: true,
        newStoppedTenure: true,
        sameStoppedSubject: true,
      });
      await paint(page);
      await expectClean(page);
      await page.keyboard.press("Shift");
      await paint(page);
      await page.evaluate(
        "holder.style.marginLeft='80px';evidence.style.marginLeft='40px'",
      );
      await page.screenshot();
      await judgeWatches(page);
      expect(namesMove(takeBrowserErrors(page), "textarea#field")).toBe(true);
    },
  );

  const servedPlane = await serve(
    leafPage(
      "Plane",
      `<p id="subject" style="position:fixed;left:100px;top:280px;width:80px;height:30px;margin:0">Subject</p>
      <style>#holder { position: fixed }</style><div id="holder" style="visibility:hidden;width:220px;height:90px;padding:12px;border:1px solid;box-sizing:border-box;background:white">
        <textarea id="field" style="display:block;width:160px;height:36px;box-sizing:border-box;resize:none"></textarea></div>`,
      { layout: null },
    ),
  );
  for (const [fault, mode, destination] of [
    ["", "typing", "window"],
    ["child_y", "typing", "window"],
    ["", "passive", "page"],
    ["inset_y", "passive", "page"],
  ] as const) {
    await stepPage(
      browser,
      `plane:${mode}->${destination} ${fault || "clean"}`,
      async (page) => {
        await openPage(page, servedPlane.url);
        await resized(page, 900, 600);
        await paint(page);
        await renderShiftWatch.call(
          "standInPlane",
          page,
          destination === "window" ? "page" : "window",
          fault,
        );
        const field = page.locator("#field");
        await field.fill("Keep these words.");
        await paint(page);
        await expectClean(page);
        if (mode === "passive") {
          await page.keyboard.press("Shift");
          await paint(page);
        }
        await waitFrames(page, 6);
        if (mode === "typing") {
          await renderShiftWatch.call("moveToPlaneOnTyping", field, destination);
          await page.keyboard.insertText("x");
        } else {
          await renderShiftWatch.call("moveToPlane", page, destination);
        }
        await renderShiftWatch.waitFor("planeIs", page, [destination]);
        await paint(page);
        const state = await renderShiftWatch.call("planeReading", page);
        expect(state.sameSubject && state.sameAnchor && state.sameTenure).toBe(true);
        if (fault) {
          await judgeWatches(page);
          const match = takeBrowserErrors(page).find((e) =>
            mode === "typing"
              ? e.code === "typing-moved" && within(e.values["node"], "textarea#field")
              : movedWithin("textarea#field")(e),
          )!;
          expect(
            assertShiftEvidence(match).comparisons.some((c) =>
              c.scroll_terms.some(
                (t) => t.branch === "floating_plane" && within(t.owner, "div#holder"),
              ),
            ),
          ).toBe(true);
        }
      },
    );
  }
});

test(
  "native camera judges each step across a run (limiter release/return vs post-follow drift and zero travel)",
  { tag: "@firefox" },
  async ({ browser, browserName, serve }) => {
    const served = await serve(
      leafPage(
        "Camera",
        // In a pane that scrolls, a box beside the subject is anchored to it (floating.ts).
        `<div style="height:2400px"><div style="position:absolute;left:100px;top:360px;width:200px;height:80px;overflow:auto"><p id="subject" style="position:absolute;left:0;top:40px;width:80px;height:1.9rem;transform:translateY(-50%);margin:0">Subject</p><div style="height:300px"></div></div></div>
        <style>#holder { position: fixed }</style><div id="holder" style="visibility:hidden;width:220px;height:90px;padding:12px;border:1px solid;box-sizing:border-box;background:white">
          <textarea id="field" style="display:block;width:160px;height:36px;box-sizing:border-box;resize:none"></textarea></div>`,
        { layout: null },
      ),
    );
    for (const step of [
      "early_limiter",
      "growing_limiter",
      "limiter_return",
      "drift",
      "zero_travel",
    ] as const) {
      await stepPage(browser, step, async (page) => {
        await openPage(page, served.url);
        await resized(page, 900, 600);
        await paint(page);
        await renderShiftWatch.call("standCamera", page);
        await paint(page);
        await expectClean(page);
        const before = await requireBox(page.locator("#field"));
        await renderShiftWatch.call("cameraRun", page, step);
        await paint(page);
        const after = await requireBox(page.locator("#field"));
        const fails =
          step === "drift" ||
          step === "zero_travel" ||
          (step === "growing_limiter" && browserName === "firefox");
        if (fails) {
          await judgeWatches(page);
          expect(namesMove(takeBrowserErrors(page), "textarea#field")).toBe(true);
        } else {
          expect(after.y - before.y).toBeCloseTo(
            step === "limiter_return" ? -20 : -12,
            0,
          );
        }
      });
    }
  },
);

// ============================================================================
// 8. Presentation boundaries, frames, skipped content, drain & unchanged frames
// ============================================================================

test("presentation boundaries: half-parsed document, hidden-tab return, and document replacement", async ({
  browser,
  serve,
}) => {
  await test.step("half-parsed document exempts mid-parse paint and fails post-load move", async () => {
    const head = Buffer.from(
      '<!doctype html><body><div id="above"></div><p><select id="pick">',
    );
    const tail = Buffer.from(
      '<option>One longer option</option></select><svg width="20" height="40">',
    );
    const released = Promise.withResolvers<void>();
    const server = http.createServer(async (_req, res) => {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": String(head.length + tail.length),
      });
      res.write(head);
      await released.promise;
      res.end(tail);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      await stepPage(browser, "streaming response", async (page) => {
        await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "commit" });
        await expect(page.locator("#pick")).toBeAttached();
        await waitFrames(page);
        const narrow = await requireBox(page.locator("#pick"));
        released.resolve();
        await page.waitForFunction("document.readyState==='complete'");
        await paint(page);
        expect((await requireBox(page.locator("#pick"))).width).toBeGreaterThan(
          narrow.width,
        );
        await expectClean(page);
        await page.evaluate("above.style.height='6px'");
        await judgeWatches(page);
        await consumeBrowserErrors(
          page,
          movedWithin("select#pick"),
          movedWithin("svg"),
        );
      });
    } finally {
      released.resolve();
      server.close();
    }
  });

  const served = await serve(
    leafPage("Return", '<div id="above"></div><p id="reading">Read here.</p>'),
  );
  await stepPage(
    browser,
    "hidden-tab return protects rapid double absence",
    async (page) => {
      await openPage(page, served.url);
      await page.route("**/api/stream", () => {});
      await renderShiftWatch.call("returnAndGrow", page.locator("#above"), 40);
      await paint(page);
      await renderShiftWatch.call("completeReturn", page, true);
      await paint(page);
      await page.evaluate("above.style.height='80px'");
      await paint(page);
      await expectClean(page);
      await renderShiftWatch.call("completeReturn", page, false);
      await paint(page);
      await page.evaluate("above.style.height='120px'");
      await paint(page);
      await judgeWatches(page);
      await consumeBrowserErrors(page, { code: "moved-without-input" });
    },
  );

  await stepPage(browser, "document.open/write/close retains sensors", async (page) => {
    await page.goto(dataUrl("<!doctype html><body></body>"));
    const src = `<!doctype html><body style="margin:0"><button id="press">Move</button><div id="above"></div><button id="control">C</button>
      <script>press.addEventListener("click",()=>{window.src=lfInputWork.current()?.event.type??null;above.style.height="40px";});</script></body>`;
    for (let i = 0; i < 2; i += 1)
      await page.evaluate((h) => {
        document.open();
        document.write(h);
        document.close();
      }, src);
    await paint(page);
    await page.locator("#press").click();
    await paint(page);
    expect(await page.evaluate("window.src")).toBe("click");
    await expectClean(page);
    await page.evaluate("control.style.marginTop='30px'");
    await paint(page);
    await expectMoved(page, "button#control");
  });
});

test("native presentation changes own layout before dispatch without excusing pre-resize passive shifts", async ({
  browser,
  browserName,
  watchedBrowser,
}) => {
  for (const mode of ["resize", "color-scheme"] as const) {
    await stepBeforeWatch(
      watchedBrowser,
      `seals typing:${mode}`,
      (ctx) => ctx.clock.setFixedTime(new Date("2026-10-03T00:00:00Z")),
      async (page) => {
        await page.setViewportSize({ width: 900, height: 600 });
        await openDoc(
          page,
          `<!doctype html><body style="margin:0"><div style="width:60%;margin:auto"><div id="above"></div><textarea id="field" rows="1"></textarea></div>
          <style>@media (prefers-color-scheme:dark){body>div{margin-left:0!important}}</style></body>`,
        );
        await page.clock.runFor(5000);
        await page.locator("#field").fill("Typed");
        if (mode === "resize") await page.setViewportSize({ width: 500, height: 600 });
        else await page.emulateMedia({ colorScheme: "dark" });
        await paint(page);
        await expectClean(page);
        await page.evaluate("above.style.height='40px'");
        await expectMoved(page, "textarea#field", [0, 40]);
      },
      { colorScheme: "light" },
    );
  }

  await stepBeforeWatch(
    watchedBrowser,
    "forced-colors change announces clipping even with matchMedia change stopped",
    (ctx) =>
      ctx.addInitScript(
        `(()=>{window.mediaHoldFirst=window.lfShiftsJudged===undefined;const o=window.matchMedia;window.matchMedia=function(...a){const q=o.apply(this,a);q.addEventListener("change",e=>e.stopImmediatePropagation());return q;};})()`,
      ),
    async (page) => {
      await openDoc(
        page,
        `<!doctype html><style>button{box-sizing:border-box;width:100px;height:40px;border:0 solid transparent}@media (forced-colors:active){button{border-width:2px}}</style><button id="c">C</button>`,
      );
      expect(await page.evaluate("window.mediaHoldFirst")).toBe(true);
      await page.emulateMedia({ forcedColors: "active" });
      expect(await page.evaluate("c.clientLeft")).toBe(2);
    },
    { forcedColors: "none" },
  );

  if (browserName === "chromium") {
    await stepPage(
      browser,
      "chromium: resize cannot excuse passive shift painted before dispatch",
      async (page) => {
        await openDoc(page, FIELD_DOC);
        await page.locator("#field").fill("x");
        await expectClean(page);
        await page.evaluate(
          `window.__q=0;new PerformanceObserver((l)=>{__q+=l.getEntries().length;}).observe({type:"layout-shift"})`,
        );
        await withHeldHealthFrames(page, async () => {
          await page.evaluate("__heldFrames.paintNative()");
          await page.evaluate("above.style.height='40px'");
          await page.evaluate("__heldFrames.paintNative()");
          await page.waitForFunction("__q>0", undefined, { polling: 100 });
          await page.setViewportSize({ width: 500, height: 600 });
          await page.evaluate("__heldFrames.paintNative()");
        });
        await expectMoved(page, "textarea#field", [0, 40]);
      },
      { viewport: { width: 900, height: 600 } },
    );

    await stepBeforeWatch(
      watchedBrowser,
      "chromium: resize owns layout painted before resize dispatches",
      (ctx) =>
        ctx.addInitScript(
          `window.resizeHoldFirst=window.lfShiftsJudged===undefined;addEventListener("resize",e=>{if(window.__holdResize&&e.isTrusted){e.stopImmediatePropagation();window.__holdResize.push(e.type);}});`,
        ),
      async (page) => {
        await openDoc(
          page,
          `<!doctype html><body style="margin:0"><p style="width:60%;margin:auto">Column</p><button style="display:block;width:120px;margin-left:auto">Right</button></body>`,
        );
        expect(await page.evaluate("window.resizeHoldFirst")).toBe(true);
        await page.evaluate(
          `window.__holdResize=[];window.__rec=0;new PerformanceObserver((l)=>{__rec+=l.getEntries().length;}).observe({type:"layout-shift"})`,
        );
        await withHeldHealthFrames(page, async () => {
          await page.evaluate("__heldFrames.paintNative()");
          await page.setViewportSize({ width: 500, height: 600 });
          await page.evaluate("__heldFrames.paintNative()");
          await page.waitForFunction("__rec>0", undefined, { polling: 100 });
        });
        await page.evaluate(
          `(()=>{const evs=__holdResize.splice(0);__holdResize=null;for(const t of evs)dispatchEvent(new Event(t));})()`,
        );
      },
      { viewport: { width: 900, height: 600 } },
    );
  }
});

test("same-origin and opaque frames propagate input, dispose cleanly, resize, and drain off-screen", async ({
  browser,
  serve,
}) => {
  const childDoc = `<button id="grow" onclick="above.style.height='20px'">Grow</button><div id="above"></div><p id="below">Below.</p>
    <script>const o=parent,id=frameElement.id;lfInputWork.subscribeEdits(()=>o.editCounts[id]++);</script>`;
  const served = await serve(
    leafPage(
      "Frames",
      `<script type="module">window.editCounts={gone:0,live:0};</script>
      <iframe id="gone" srcdoc="${escapeAttr(childDoc)}"></iframe><iframe id="live" srcdoc="${escapeAttr(childDoc)}"></iframe>
      <textarea id="field"></textarea><button id="rm" onclick="gone.remove()">Remove</button>`,
    ),
  );
  await stepPage(browser, "same-origin press and frame disposal", async (page) => {
    await openPage(page, served.url);
    await expect(page.frameLocator("#gone").locator("#below")).toBeVisible();
    await expect(page.frameLocator("#live").locator("#below")).toBeVisible();
    await page.frameLocator("#live").locator("#grow").click();
    await page.locator("#field").fill("Before");
    await page.locator("#rm").click();
    await expect(page.locator("#gone")).toHaveCount(0);
    await page.locator("#field").fill("After");
    const counts = (await page.evaluate("window.editCounts")) as {
      gone: number;
      live: number;
    };
    expect(counts.live).toBeGreaterThan(counts.gone);
    await expectClean(page);
    await page
      .frameLocator("#live")
      .locator("#above")
      .evaluate((el: HTMLElement) => {
        el.style.height = "60px";
      });
    await expectMoved(page, "p#below");
  });

  for (const cause of ["press", "passive"] as const) {
    await stepPage(browser, `opaque carried port:${cause}`, async (page) => {
      const child = `<div id="above"></div><button id="reply">Reply</button><script>const s=document.currentScript;
        addEventListener("message",e=>{const p=e.ports[0];s.lfDocumentPort=p;p.onmessage=()=>{above.style.height="40px";p.postMessage({type:"grown"});};p.postMessage({type:"ready"});});</script>`;
      const parent = `<button id="grow">Grow</button><script>const ch=new MessageChannel(),port=ch.port1;document.currentScript.lfDocumentPort=port;
        window.passive=lfInputWork.capture(()=>port.postMessage({type:"grow"}));port.onmessage=e=>{window[e.data.type]=true;};
        frame.onload=()=>frame.contentWindow.postMessage(null,"*",[ch.port2]);grow.addEventListener("click",()=>port.postMessage({type:"grow"}));</script>`;
      await openDoc(
        page,
        `<!doctype html><iframe id="frame" sandbox="allow-scripts" srcdoc="${escapeAttr(child)}"></iframe>${parent}`,
      );
      await page.waitForFunction("window.ready===true");
      if (cause === "passive") await page.evaluate("passive()");
      else await page.locator("#grow").click();
      await page.waitForFunction("window.grown===true");
      if (cause === "passive") await expectMoved(page, "button#reply", [0, 40]);
    });
  }

  await stepPage(
    browser,
    "opaque resize, scrolled-root paint wait, and hidden-during-drain",
    async (page) => {
      const child = `<style>html{height:100%;overflow-y:scroll}</style><div style="height:2000px"></div><button id="reply" style="position:fixed;bottom:0">Reply</button>`;
      await openDoc(
        page,
        `<!doctype html><iframe id="f" sandbox="allow-scripts" style="height:300px" srcdoc="${escapeAttr(child)}"></iframe>`,
      );
      await expect(page.frameLocator("#f").locator("#reply")).toBeVisible();
      await page.evaluate("f.style.height='260px'");
      await paint(page);
      await expectClean(page);

      const frame = page.frames()[1]!;
      await frame.evaluate("scrollTo(0,2*innerHeight)");
      await withHeldHealthFrames(frame, async () => {
        await frame.evaluate(async () => {
          const w = window as ShiftWindow;
          await w.__heldFrames!.paintNative();
          w.__heldFrames!.judged = false;
          void w.lfShiftsJudged!().then(() => {
            w.__heldFrames!.judged = true;
          });
        });
        expect(
          await frame.evaluate(
            `new Promise((res)=>{const b=document.createElement("div");b.style.cssText="position:fixed;inset:0;visibility:hidden";document.documentElement.append(b);new IntersectionObserver((es,o)=>{o.disconnect();b.remove();res(es[0].isIntersecting);}).observe(b);})`,
          ),
        ).toBe(true);
        expect(await frame.evaluate("__heldFrames.judged")).toBe(false);
        await page.evaluate("f.hidden=true");
        await frame.waitForFunction("__heldFrames.judged===true", undefined, {
          polling: 50,
        });
      });
    },
  );
});

test("skipped content, paint-driven drain, controlled clock, tap active release, and unchanged-frame verification", async ({
  browser,
  watchedBrowser,
}) => {
  await stepPage(
    browser,
    "skipped content reveal, fold, and off-screen drop",
    async (page) => {
      await page.goto(
        dataUrl(
          `<!doctype html><body style="margin:0"><details id="d"><summary>Fold</summary><button id="inside" style="position:relative">Inside</button></details>
        <div id="fold"><div style="display:contents"><span id="mark" style="display:inline-block;width:60px"></span>Folded</div></div>
        <div style="height:100vh"></div><div id="spacer"></div><div style="content-visibility:auto"><button id="auto">Auto</button></div></body>`,
        ),
      );
      await page.evaluate("document.body.setAttribute('data-lf-presented','')");
      await paint(page);
      await page.evaluate(
        `fold.setAttribute("hidden","until-found");mark.remove();spacer.style.height="5000px"`,
      );
      await page.waitForFunction("!auto.checkVisibility({contentVisibilityAuto:true})");
      await paint(page);
      await expectClean(page);
      await page.evaluate("d.open=true");
      await paint(page);
      await page.evaluate("inside.style.top='40px'");
      await expectMoved(page, "button#inside");
    },
  );

  await stepPage(
    browser,
    "lfShiftsJudged waits for held paint (no time cap)",
    async (page) => {
      await openDoc(page, FIELD_DOC);
      await withHeldHealthFrames(page, async () => {
        await page.evaluate(
          `above.style.height="40px";__heldFrames.judged=false;lfShiftsJudged().then(()=>{__heldFrames.judged=true;});setTimeout(()=>{window.__pastCap=true;},600)`,
        );
        await page.waitForFunction("window.__pastCap===true", undefined, {
          polling: 100,
        });
        expect(await page.evaluate("__heldFrames.judged")).toBe(false);
      });
      await page.waitForFunction("__heldFrames.judged===true", undefined, {
        polling: 50,
      });
      await consumeBrowserErrors(page, movedWithin("textarea#field", [0, 40]));
    },
  );

  await stepBeforeWatch(
    watchedBrowser,
    "controlled timer clock preserves shift evidence",
    (ctx) => ctx.clock.setFixedTime(new Date("2026-10-03T00:00:00Z")),
    async (page) => {
      await openDoc(page, FIELD_DOC);
      await page.clock.runFor(5000);
      await page.evaluate("above.style.height='40px'");
      await expectMoved(page, "textarea#field", [0, 40]);
    },
  );

  await stepPage(
    browser,
    "empty audio padding and tap :active release stay clean",
    async (page) => {
      await openDoc(
        page,
        `<!doctype html><style>button:active{transform:scale(.9875)}</style><audio preload="none"><source src="data:audio/wav,"></audio>
        <button id="door" style="position:absolute;inset:0 auto auto 0;width:9em" onpointerdown="control.hidden=false">Door</button>
        <button id="control" style="position:absolute;inset:0 auto auto 0;width:9em" hidden>Control</button>`,
      );
      await page.locator("#door").tap();
      await expect(page.locator("#control")).toBeVisible();
      await page.waitForFunction("!document.querySelector(':active')");
      await waitFrames(page, 4);
    },
    { hasTouch: true },
  );

  await stepPage(
    browser,
    "unannounced CSSOM rule triggers shift-watch-missed and still judges unheard shift",
    async (page) => {
      await openDoc(
        page,
        `<!doctype html><body style="margin:0"><div id="ruled"></div><p id="unheard">Unheard</p><p id="below">Below</p>
        <script>window.rules=new CSSStyleSheet();rules.replaceSync("#unheard{opacity:1}#ruled{height:10px}");document.adoptedStyleSheets=[rules];</script></body>`,
      );
      await waitFrames(page, 10);
      await page.evaluate("rules.cssRules[0].style.opacity='.5'");
      await judgeWatches(page);
      await consumeBrowserErrors(page, {
        code: "shift-watch-missed",
        node: ["#text", "p#unheard"],
        changed: ["opacity"],
      });
      await waitFrames(page, 10);
      await page.evaluate("rules.cssRules[1].style.height='34px'");
      await waitFrames(page, 10);
      await judgeWatches(page);
      const errors = takeBrowserErrors(page);
      expect(errors.some((e) => e.code === "moved-without-input")).toBe(true);
      expect(
        errors.every(
          (e) => e.code === "moved-without-input" || e.code === "shift-watch-missed",
        ),
      ).toBe(true);
    },
  );
});
