/** Shared fixtures and helpers reused across margin Playwright specs. */
import fs from "node:fs";
import path from "node:path";
import axe from "axe-core";
import {
  type Browser,
  type BrowserContextOptions,
  expect,
  type Frame,
  type Locator,
  type Page,
} from "playwright/test";
import type * as Contributions from "../../../../dev/in_page/contributions.ts";
import type * as MarginCard from "../../../in_page/margin_card.ts";
import { openDevtools } from "../../harness/actions.ts";
import { inPage } from "../../harness/in-page.ts";
import type { LeafHost } from "../../harness/leaf-host.ts";
import {
  QUESTION_PAGE,
  regionsSideBySide,
  SUGGESTION_PAGE,
} from "../../harness/pages.ts";
import {
  leafPage,
  runLeaf,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import { openPage, rendered, scrollSettled, told } from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";

export const contributions = inPage<
  Pick<typeof Contributions, "drawn" | "presses" | "withdraw">
>("dev/in_page/contributions.js");

export const marginCardInPage = inPage<typeof MarginCard>(
  "tests/in_page/margin_card.js",
);

export const COMMENT_ON_QUESTION = {
  kind: "comment",
  author: "user" as const,
  revision: 1,
  text: "Check whether these jobs can share one visit.",
  anchor: { element: "bracket" },
};

/** A comment whose lines take the card's whole measure, for a case about the room a
 *  placement gives the card rather than the width a short thread takes inside it. */
export const PARAGRAPH_ON_QUESTION = {
  ...COMMENT_ON_QUESTION,
  text:
    "Check whether these jobs can share one visit: the mounts, the bracket and " +
    "the cable run all need the same ladder and the same afternoon, and one visit would " +
    "halve the call-out charge.",
};

export const ACTION_ON_QUESTION = {
  kind: "action",
  author: "user" as const,
  revision: 1,
  widget: "bracket",
  verb: "choose",
  detail: { value: ["br-steel"] },
  facts: { says: {}, names: {} },
  meaning: {
    scope: "page",
    unit: "bracket",
    depends: ["br-steel", "bracket"],
    answer: null,
    state: {
      origin: "lf-options",
      unit: "widget",
      record: { kind: "attribute", attr: "selected" },
      decides: false,
      detail: {
        type: "object",
        properties: {
          value: {
            type: "array",
            items: { type: "string" },
            uniqueItems: true,
          },
        },
        required: ["value"],
        additionalProperties: false,
      },
    },
  },
};

export const LONG_THREAD_PAGE = leafPage(
  "Long thread",
  `
<h1 id="title">Long thread</h1>
<p>The open questions follow.</p>
<section id="open"><h2>What this leaves open</h2>
<p>Two layers close onto the control that opened them rather than the page.</p>
</section>
`,
);

/** A passage with a window of page above it, so a box beside it can stand anywhere in the
 *  window. */
export const LOW_PASSAGE_PAGE = leafPage(
  "A box at the window's foot",
  '<div style="height: 100vh"></div><p id="open">Review the open questions.</p><div style="height: 200vh"></div>',
);

export const LONG_THREAD_ROOT = {
  kind: "comment",
  author: "user" as const,
  revision: 1,
  text: "What should we do about these, and why are they hard to follow?",
  anchor: { element: "open" },
  id: "a".repeat(32),
  ts: "2026-09-18T18:29:21-07:00",
};

export const LONG_THREAD = [
  LONG_THREAD_ROOT,
  {
    kind: "reply",
    author: "agent" as const,
    agent: "Claude",
    parent: LONG_THREAD_ROOT.id,
    responds: LONG_THREAD_ROOT.id,
    revision: 1,
    text: Array.from(
      { length: 12 },
      (_, idx) =>
        `${idx + 1}. A layer the mouse opened closes to the page, so the Escape that ` +
        "follows a click lands where the user was reading rather than on the " +
        "button they pressed.",
    ).join("\n\n"),
    id: "b".repeat(32),
    ts: "2026-09-18T18:34:26-07:00",
  },
  {
    kind: "reply",
    author: "user" as const,
    parent: LONG_THREAD_ROOT.id,
    revision: 1,
    text: "Start with the first two.",
    id: "c".repeat(32),
    ts: "2026-09-18T18:42:22-07:00",
  },
] as const;

export function readCardOutline(card: Locator): Promise<readonly [number, number]> {
  return card.evaluate((node) => {
    const face = node.querySelector(".lf-margin-preview-card")!.getBoundingClientRect();
    return [face.top, face.bottom] as const;
  });
}

export const COMMENT_ON_SUGGESTION = {
  kind: "comment",
  author: "user" as const,
  revision: 1,
  text: "Check this wording before accepting it.",
  anchor: { element: "sug-refill" },
};

export const ACTION_PAGE = SUGGESTION_PAGE.replace(
  '<main class="layout-column">',
  '<main class="layout-column"><section id="action-section">',
).replace(
  "</main>",
  '<lf-draft id="draft-ops"><pre>\n  Run the migration before deploying.\n</pre></lf-draft>' +
    '<div style="height: 500px" aria-hidden="true"></div></section></main>',
);

export const PANE_PIN_PAGE = leafPage(
  "a pin in a pane",
  `<div id="pin-split"><lf-pane id="pin-pane" label="Findings"><div>
    <div style="height: 200px"></div><p id="pane-top">The first finding, commented on.</p>
    <div style="height: 1600px"></div><p id="pane-end">The last finding.</p>
  </div></lf-pane><lf-pane id="other-pane" label="Notes"><div><p>Notes.</p></div></lf-pane></div>`,
  { head: regionsSideBySide("pin-split"), layout: "workspace" },
);

// Classic scrollbars take width on Linux/Windows and on macOS with a mouse; styling
// `::-webkit-scrollbar` forces a classic bar on every host under Chromium without
// `--hide-scrollbars`.
export const THREAD_BARS_TAKE_ROOM = `(() => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(\`
    .lf-margin-thread .lf-thread-transcript:not(a),
    .lf-fp-view:not(a) { scrollbar-width: auto; scrollbar-color: auto; }
    .lf-margin-thread .lf-thread-transcript::-webkit-scrollbar,
    .lf-fp-view::-webkit-scrollbar { width: 11px; }\`);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
})()`;

export async function putCardAway(page: Page): Promise<void> {
  const preview = page.locator(".lf-margin-preview");
  if (await page.locator(".lf-margin-preview:not([inert])").isVisible()) {
    await preview.locator(".lf-margin-preview-close").click();
  }
  await expect(preview).toBeHidden();
}

type FixtureEvent = NonNullable<
  NonNullable<Parameters<ServeFixture>[1]>["events"]
>[number];

export function readFixturePage(name: string): {
  readonly html: string;
  readonly events: FixtureEvent[];
} {
  const dir = path.join(REPO_ROOT, "tests", "fixtures", "pages");
  return {
    html: fs.readFileSync(path.join(dir, `${name}.html`), "utf8"),
    events: fs
      .readFileSync(path.join(dir, `${name}.jsonl`), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as FixtureEvent),
  };
}

export const MARGIN_ENTRY_KEYBOARD_PAGE = SUGGESTION_PAGE.replace(
  '<p id="replace">',
  '<a id="before-margin-entries" href="#replace">Before margin entries</a><p id="replace">',
).replace(
  '<p id="insert">',
  '<a id="after-margin-entries" href="#insert">After margin entries</a><p id="insert">',
);

export const rowFor = (page: Page, id: string) =>
  page.locator(`[data-lf-margin-for="${id}"]`);

export const suggestionOwner = (id: string) => `suggestion:${id}`;

export function commentOn(
  element: string,
  text = "A comment on this.",
  quote?: string,
) {
  return {
    kind: "comment" as const,
    author: "user" as const,
    revision: 1,
    text,
    anchor: quote ? { element, quote } : { element },
  };
}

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

export function expectNear(
  actual: number,
  expected: number,
  tolerance: number,
  detail?: unknown,
): void {
  const msg =
    detail === undefined ? `${actual} vs ${expected}` : JSON.stringify(detail);
  expect(Math.abs(actual - expected), msg).toBeLessThanOrEqual(tolerance);
}

export function expectBoxNear(
  actual: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  expected: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  tolerance: number,
): void {
  for (const k of ["x", "y", "width", "height"] as const) {
    expectNear(actual[k], expected[k], tolerance, { k, expected, actual });
  }
}

export function readMainColumn(page: Page): Promise<readonly [number, number]> {
  return page.locator("main").evaluate((el) => {
    const box = el.getBoundingClientRect();
    return [box.left, box.right] as const;
  });
}

export function blurActive(page: Page): Promise<void> {
  return page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

export async function openPageMap(page: Page): Promise<Locator> {
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+p");
  return page.locator(".lf-page-map-dialog");
}

export async function claimPage(
  pageDir: string,
  env: NodeJS.ProcessEnv,
  host?: LeafHost,
): Promise<void> {
  await runLeaf(["hook", "--harness", "claude-code"], env, {
    input: JSON.stringify({
      session_id: env["CLAUDE_CODE_SESSION_ID"],
      hook_event_name: "PreToolUse",
    }),
  });
  const claim = ["page", "claim", "--alongside", pageDir];
  if (host) await host.run(claim, env);
  else await runLeaf(claim, env);
}

/** Record that the claiming session's turn took `eventIds` in, or that its harness gave
 *  up on them with `failure`. */
export async function recordPickup(
  page: Page,
  served: Awaited<ReturnType<ServeFixture>>,
  eventIds: readonly string[],
  failure?: string,
): Promise<void> {
  const response = await page.request.get(
    `${new URL(served.baseUrl).origin}/api/state`,
  );
  try {
    const state = (await response.json()) as {
      claim_session: string | null;
      turn: string | null;
    };
    served.appendEvent({
      kind: "pickup",
      author: "page",
      events: [...eventIds],
      session: state.claim_session,
      ...(failure
        ? { phase: "failed", turn: null, failure }
        : { phase: "opened", turn: state.turn }),
    });
  } finally {
    await response.dispose();
  }
}

/** A turn of the agent's takes in what the user has sent of `kind` that none has, or its
 *  harness gives up on it all with `failure`. */
export async function takeIn(
  page: Page,
  served: ServedPage,
  kind = "action",
  failure?: string,
): Promise<void> {
  const events = await served.readEvents();
  const taken = new Set(
    failure
      ? []
      : events
          .filter((event) => event.kind === "pickup")
          .flatMap((event) => event["events"] as string[]),
  );
  const sent = events
    .filter((event) => event.kind === kind && event["author"] === "user")
    .map((event) => event["id"] as string);
  await recordPickup(
    page,
    served,
    sent.filter((id) => !taken.has(id)),
    failure,
  );
  await told(page);
}

/** Open a watched page in a fresh context kept alive until test teardown drains watches. */
export async function openNewPage(
  browser: Browser,
  url: string,
  options?: BrowserContextOptions,
): Promise<Page> {
  return openPage(await browser.newPage(options), url);
}

export function dispatchResizes(page: Page, passes = 1): Promise<void> {
  return page.evaluate(async (count) => {
    for (let i = 0; i < count; i += 1) {
      window.dispatchEvent(new Event("resize"));
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    }
  }, passes);
}

export interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export function rectsMeet(a: Edges, b: Edges): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

export function readEdges(locator: Locator): Promise<Edges> {
  return locator.evaluate((el) => el.getBoundingClientRect().toJSON() as Edges);
}

export function scrollInstant(page: Page, top: number): Promise<void> {
  return page.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), top);
}

/** Wheel `page` by `dy` and wait until the resulting document scroll event fires. */
export async function wheelStep(page: Page, dy: number): Promise<void> {
  await page.evaluate(() => {
    const win = window as Window & { __lfWheelMoved?: boolean };
    win.__lfWheelMoved = false;
    document.addEventListener("scroll", () => (win.__lfWheelMoved = true), {
      once: true,
    });
  });
  await page.mouse.wheel(0, dy);
  await page.waitForFunction(
    () => (window as Window & { __lfWheelMoved?: boolean }).__lfWheelMoved,
  );
}

/** Serve `QUESTION_PAGE` with `#bracket` answered (`br-steel`) and commented on. */
export async function serveQuestionCommented(serve: ServeFixture) {
  const served = await serve(QUESTION_PAGE);
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "bracket",
    verb: "choose",
    detail: { value: ["br-steel"] },
  });
  served.appendEvent(
    commentOn("bracket", "Check whether these jobs can share one visit."),
  );
  return served;
}

export const MARGIN_ACTIONS_PAGE = leafPage(
  "Margin actions",
  `<h1 id="t">Margin actions</h1>
<p id="change-forms">
  <span><strong>Replace.</strong> The sample meeting starts at
    <lf-suggestion id="s-replace"><lf-old>nine.</lf-old><lf-new>ten.</lf-new></lf-suggestion></span>
  <span><strong>Insert.</strong> Bring a notebook.
    <lf-suggestion id="s-insert"><lf-new> A pencil is useful too.</lf-new></lf-suggestion></span>
  <span><strong>Delete.</strong> The room is upstairs.
    <lf-suggestion id="s-delete"><lf-old> Please arrive an hour early.</lf-old></lf-suggestion></span>
</p>
<p id="editing-guide">Edit the draft below, then save it.</p>
<lf-draft id="d-draft"><pre>Write a **different invitation** here.</pre></lf-draft>
<p id="crowded-line">Use the
  <lf-suggestion id="s-crowded"><lf-old>courtyard</lf-old><lf-new>covered terrace</lf-new></lf-suggestion>
  for the practice session.</p>`,
);

export async function unfold(item: Locator): Promise<void> {
  if (
    (await item.getAttribute("data-lf-folded")) !== null &&
    (await item.getAttribute("data-lf-options-open")) === null
  ) {
    await item.locator(".lf-margin-more").click();
  }
}

/** Words axe could not check contrast for because another box overlaps them (`bgOverlap`). */
export async function overlappedWords(page: Page): Promise<string[]> {
  await page.evaluate((src) => {
    if (!("axe" in window)) (0, eval)(src);
  }, axe.source);
  return page.evaluate(async () => {
    const { axe } = window as unknown as {
      axe: {
        run: (o: unknown) => Promise<{
          incomplete: Array<{
            nodes: Array<{
              target: string[];
              any: Array<{ data?: { messageKey?: string } }>;
            }>;
          }>;
        }>;
      };
    };
    const result = await axe.run({
      runOnly: { type: "rule", values: ["color-contrast"] },
      resultTypes: ["incomplete"],
      iframes: false,
    });
    return result.incomplete
      .flatMap((r) => r.nodes)
      .filter((n) => n.any.some((c) => c.data?.messageKey === "bgOverlap"))
      .map((n) => n.target.join(" >>> "));
  });
}

/** Poll browser problems recorded on `page` until `expected.length` arrive, then assert
 *  exact count, kind, and order via `toMatchObject`. */
export async function expectReported(
  page: Page,
  ...expected: Record<string, unknown>[]
): Promise<void> {
  const seen: ReturnType<typeof takeBrowserErrors> = [];
  await expect
    .poll(() => {
      seen.push(...takeBrowserErrors(page));
      return seen.length;
    })
    .toBeGreaterThanOrEqual(expected.length);
  expect(seen).toMatchObject(expected);
}

export const SUBJECT_MARK = "#ff0044";
export const FOLLOWER_MARK = "#00cc44";

/** One drawn picture: the top of each mark in CSS pixels, null where the picture shows
 *  none of it, and how many CSS pixels one of the picture's pixels covers. */
interface MarkedFrame {
  readonly subject: number | null;
  readonly follower: number | null;
  readonly scale: number;
}

/** Find the marks in `pictures`, base64 images of `page`'s whole viewport. */
export function markedFrames(
  page: Page,
  pictures: readonly string[],
): Promise<MarkedFrame[]> {
  return page.evaluate(
    async ([frames, vpWidth]) => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      const out: MarkedFrame[] = [];
      for (const b64 of frames) {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const bmp = await createImageBitmap(new Blob([bytes]));
        [canvas.width, canvas.height] = [bmp.width, bmp.height];
        ctx.drawImage(bmp, 0, 0);
        bmp.close();
        const {
          data,
          width: w,
          height: h,
        } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        let [subj, foll]: [number | null, number | null] = [null, null];
        for (let y = 0; y < h && (subj === null || foll === null); y += 1) {
          for (let x = 0; x < w; x += 1) {
            const i = (y * w + x) * 4;
            const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
            if (subj === null && r > 180 && g < 60 && b < 130) subj = y;
            if (foll === null && r < 60 && g > 130 && b < 130) foll = y;
          }
        }
        const scale = vpWidth / w;
        out.push({
          subject: subj === null ? null : subj * scale,
          follower: foll === null ? null : foll * scale,
          scale,
        });
      }
      return out;
    },
    [pictures, page.viewportSize()!.width] as const,
  );
}

/** Every frame Chrome drew while `body` ran. Skips the test in another engine. */
export async function compositorFrames(
  page: Page,
  body: () => Promise<void>,
): Promise<MarkedFrame[]> {
  const cdp = await openDevtools(page);
  const snapshots: string[] = [];
  const done = Promise.withResolvers<void>();
  cdp.on(
    "Tracing.dataCollected",
    (d: { value: { name?: string; args?: { snapshot?: string } }[] }) => {
      for (const e of d.value)
        if (e.name === "Screenshot" && e.args?.snapshot)
          snapshots.push(e.args.snapshot);
    },
  );
  cdp.on("Tracing.tracingComplete", () => done.resolve());
  try {
    await cdp.send("Tracing.start", {
      traceConfig: {
        includedCategories: ["disabled-by-default-devtools.screenshot"],
        excludedCategories: ["*"],
      },
      transferMode: "ReportEvents",
    });
    await body();
    await cdp.send("Tracing.end");
    await done.promise;
  } finally {
    await cdp.detach().catch(() => {});
  }
  return markedFrames(page, snapshots);
}

/** Wheel `scroller` down and back under the pointer, requiring every compositor
 *  Screenshot frame drawn meanwhile to show FOLLOWER_MARK at one offset from
 *  SUBJECT_MARK. */
export async function assertFollowsInEveryFrame(
  page: Page,
  scroller: string,
): Promise<void> {
  const readings = await compositorFrames(page, async () => {
    for (const delta of [40, 40, -40, -40]) {
      await page.mouse.wheel(0, delta);
      await scrollSettled(page, scroller);
    }
  });
  const detail = JSON.stringify(readings);
  expect(readings.length, detail).toBeGreaterThan(0);
  expect(
    readings.every(({ subject, follower }) => subject !== null && follower !== null),
    detail,
  ).toBe(true);
  expect(
    new Set(readings.map(({ subject }) => subject)).size,
    detail,
  ).toBeGreaterThanOrEqual(3);
  const offset = readings[0]!.follower! - readings[0]!.subject!;
  expect(
    readings.filter(
      ({ subject, follower, scale }) =>
        Math.abs(follower! - subject! - offset) > 2 * scale,
    ),
    detail,
  ).toEqual([]);
}

interface ScrollWrite {
  readonly type: string;
  readonly attribute?: string;
  readonly target: readonly string[];
}

interface WriteWatchWindow extends Window {
  lfWrites?: ScrollWrite[] | null;
  lfWriteStep?: number | null;
}

/** What Leaf wrote while `scrollerId`, or the document, scrolled by each of `steps`. */
export async function scrollWrites(
  page: Page,
  steps: readonly number[],
  scrollerId?: string,
): Promise<ScrollWrite[]> {
  await page.mouse.move(2, 300);
  await rendered(page);
  await page.evaluate(() => {
    const win = window as WriteWatchWindow;
    win.lfWrites = [];
    win.lfWriteStep = null;
  });
  const readTop = () =>
    page.evaluate(
      (id) =>
        (id ? document.getElementById(id)! : document.scrollingElement!).scrollTop,
      scrollerId,
    );
  const start = await readTop();
  for (const [index, step] of steps.entries()) {
    await page.evaluate(
      ([i, dy, id]: readonly [number, number, string | undefined]) => {
        (window as WriteWatchWindow).lfWriteStep = i;
        (id ? document.getElementById(id)! : document.scrollingElement!).scrollBy(
          0,
          dy,
        );
      },
      [index, step, scrollerId] as const,
    );
    await rendered(page);
  }
  // Firefox keeps a scroll offset in 1/60 px, so a fractional start comes back off
  // in the fifth decimal.
  expect(await readTop(), "the scroll did not go where its steps lead").toBeCloseTo(
    start + steps.reduce((a, b) => a + b, 0),
    2,
  );
  return page.evaluate(() => {
    const win = window as WriteWatchWindow;
    const writes = win.lfWrites ?? [];
    win.lfWrites = null;
    return writes;
  });
}

/** Those of `writes` that fell on the margin card or in it. */
export const cardWrites = (writes: readonly ScrollWrite[]) =>
  writes.filter((w) => w.target.some((s) => s.includes("lf-margin-preview")));
