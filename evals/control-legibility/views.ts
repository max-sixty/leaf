/**
 * Capture real Leaf UI views for the control-legibility experiment.
 *
 *     bun evals/control-legibility/views.ts [--out DIR]
 *
 * `pnpm run eval:legibility` runs this before Promptfoo. Each view opens an authored
 * example from this working tree through `dev/ts/lib/visits.ts`, captures two aligned
 * screenshots of the same region — a clean unnumbered image for cold task discovery and
 * a magenta-numbered image for in-place control reading — and reads every control's
 * accessible name from Chromium's accessibility tree.
 *
 * Writes PNGs and `tests.json` into `.tmp/control-legibility/` (or `--out`).
 */
import fs from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Layer } from "effect";
import { CliConfig, Command, Flag, GlobalFlag } from "effect/cli";
import type * as Playwright from "playwright-core";
import { armCommit, type Arms } from "../../dev/ts/lib/arms.ts";
import { launchEngine, PANEL, panelTab, panelView } from "../../dev/ts/lib/browser.ts";
import { asUserError, tryAsync, tryUser } from "../../dev/ts/lib/cli.ts";
import { namedSource } from "../../dev/ts/lib/page-fixtures.ts";
import { REPO_ROOT } from "../../dev/ts/lib/repo.ts";
import { cardReplyEmpty } from "../../dev/ts/lib/states/cards.ts";
import { makeState } from "../../dev/ts/lib/states/index.ts";
import {
  floatingThread,
  leafFolded,
  pageSearch,
} from "../../dev/ts/lib/states/panel.ts";
import {
  type DriveContext,
  type State,
  visitArms,
  VisitsLayer,
} from "../../dev/ts/lib/visits.ts";
import { runMain } from "../../server/platform/run-main.ts";

const SCALE = 2;
const DEFAULT_OUT = path.join(REPO_ROOT, ".tmp", "control-legibility");

/** One lay-user goal tested on the unnumbered view, anchored to a live DOM control. */
interface DiscoveryTask {
  readonly id: string;
  readonly ask: string;
  /** Case-insensitive substring matching the live control's accessible name. */
  readonly target: string;
  /** Optional non-element route that also completes the task (e.g. a passage highlight). */
  readonly also?: string;
}

/** Room in CSS pixels to keep around a state's region. */
type Padding = readonly [left: number, top: number, right: number, bottom: number];

/** One real Leaf UI surface to capture for both numbered reading and task discovery. */
interface View {
  readonly state: State;
  readonly clipPad: Padding;
  readonly context: string;
  readonly tasks: ReadonlyArray<DiscoveryTask>;
}

interface Clip {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Edges {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface Box extends Edges {
  readonly width: number;
  readonly height: number;
}

/** What a control shows, in the field names `grade.mjs` reads. */
interface DrawnControl {
  readonly visible_text: string;
  readonly has_word_label: boolean;
  readonly box: Box;
}

interface Control extends DrawnControl {
  readonly n: number;
  readonly name: string;
}

type LegibilityWindow = Window & { __legibilityControls?: ReadonlyArray<Element> };

const APP_BLURB =
  "This is a screenshot from a web app where an AI agent writes pages and reports " +
  "for a human to review, comment on, and make decisions on.";

/** Open the first margin thread card and start editing the user's message. */
async function cardRewrite(page: Playwright.Page): Promise<void> {
  await cardReplyEmpty(page);
  await page.keyboard.press("ArrowUp");
  await page.locator(".lf-msg-editor leaf-text").waitFor();
  await page.keyboard.insertText(" Verify no child process remains.");
}

/** Open Questions by pointer: the icon opens the tabbed view, then Questions' tab. */
async function openQuestions(page: Playwright.Page): Promise<void> {
  await page.locator(".lf-fp-icon").click();
  await panelTab(page, "Questions").click();
  await page.locator(panelView("work-list")).waitFor();
}

/** Open page search for a word present in the paragraph directly above the bar. */
async function findHighlighted(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await pageSearch(page, ctx);
  await page.getByRole("searchbox", { name: "Search page text" }).fill("runner");
  await page.locator(".lf-page-search-status").waitFor();
}

const VIEWS: ReadonlyArray<View> = [
  {
    state: makeState("thread-panel", "ship-review", floatingThread, { region: PANEL }),
    clipPad: [48, 48, 48, 16],
    context: `${APP_BLURB} The user has opened one comment thread inside a floating panel over the document.`,
    tasks: [
      {
        id: "jump-to-passage",
        ask: "Jump to the passage on the page that this comment thread is about",
        target: "Show on page",
      },
      {
        id: "copy-reply",
        ask: "Copy the assistant's 9:58 AM reply (with the follow-up choices) to your clipboard",
        target: "Copy as Markdown",
      },
      {
        id: "widen-panel",
        ask: "Make this thread panel wider to read more comfortably",
        target: "Expand",
      },
      {
        id: "finish-thread",
        ask: "Mark this comment thread as resolved / finished",
        target: "Resolve thread",
      },
    ],
  },
  {
    state: makeState("thread-card-edit", "review-a-plan", cardRewrite, {
      region: ".lf-margin-preview",
    }),
    clipPad: [200, 48, 48, 24],
    context: `${APP_BLURB} A comment thread card is open in the right margin beside the document, and the user is currently editing their own message inside it.`,
    tasks: [
      {
        id: "discard-edit",
        ask: "Throw away your unsaved edits to your message",
        target: "Discard",
      },
      {
        id: "save-edit",
        ask: "Save your edited message",
        target: "Save",
      },
      {
        id: "open-larger",
        ask: "Move this margin thread card into the larger floating panel",
        target: "Open in panel",
      },
      {
        id: "close-card",
        ask: "Close this thread card without throwing away your edit",
        target: "Close thread card",
      },
    ],
  },
  {
    state: makeState("questions-panel", "ship-review", openQuestions, {
      region: PANEL,
    }),
    clipPad: [48, 48, 48, 16],
    context: `${APP_BLURB} The user has opened the floating bottom panel showing items that need their attention.`,
    tasks: [
      {
        id: "locate-item",
        ask: "Jump to where an item stands on the page",
        target: "Show",
      },
      {
        id: "next-item",
        ask: "Step to the next item waiting for your input",
        target: "Next question",
      },
      {
        id: "arrange-items",
        ask: "Change how the items in this list are grouped or sorted",
        target: "Group questions",
      },
      {
        id: "view-threads",
        ask: "Switch to the list of all comment threads",
        target: "Threads",
      },
    ],
  },
  {
    state: makeState("find-bar", "review-a-plan", findHighlighted, { region: PANEL }),
    clipPad: [80, 220, 80, 16],
    context: `${APP_BLURB} The user is searching the page for the word 'runner' using the floating panel at the bottom.`,
    tasks: [
      {
        id: "next-match",
        ask: "Jump to the next search match on the page",
        target: "Next match",
      },
      {
        id: "prev-match",
        ask: "Jump back to the previous search match on the page",
        target: "Previous match",
      },
      {
        id: "close-find",
        ask: "Close the search bar",
        target: "Close search",
      },
      {
        id: "page-threads",
        ask: "Open the list of the page's comment threads",
        target: "Threads",
      },
    ],
  },
  {
    state: makeState("page-surface", "ship-review", leafFolded, {
      window: { size: [1160, 840] },
    }),
    clipPad: [0, 0, 0, 0],
    context: `${APP_BLURB} The user is reading a review page with choices, margin marks, and a collapsed corner button.`,
    tasks: [
      {
        id: "open-threads",
        ask: "Open the list of the page's comment threads",
        target: "Threads",
      },
      {
        id: "open-comment",
        ask: "Open the comment thread attached to the reconnect stall item",
        target: "One reconnect in about 40",
        also: 'clicking the highlighted passage "One reconnect in about 40"',
      },
      {
        id: "comment-decision",
        ask: "Start a new comment on the box asking whether the resend is good enough",
        target: "Comment",
      },
      {
        id: "change-choice",
        ask: "Switch the answer about the resend to holding the release",
        target: "Hold the release",
      },
    ],
  },
];

/** Compute the screenshot clip rectangle in viewport CSS pixels. */
const readClip = ({
  selector,
  pad,
}: {
  readonly selector: string | undefined;
  readonly pad: Padding;
}): Clip => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (!selector) return { x: 0, y: 0, width: vw, height: vh };
  const target = document.querySelector(selector);
  if (!target) throw new Error(`clip selector not found: ${selector}`);
  const r = target.getBoundingClientRect();
  const [left, top, right, bottom] = pad;
  const x1 = Math.max(0, Math.floor(r.left - left));
  const y1 = Math.max(0, Math.floor(r.top - top));
  const x2 = Math.min(vw, Math.ceil(r.right + right));
  const y2 = Math.min(vh, Math.ceil(r.bottom + bottom));
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
};

/** Collect visible, unoccluded interactive controls inside `rootSelector` within `clip`
 *  in reading order, storing the live elements on `window.__legibilityControls` so
 *  Chromium's accessibility tree can supply their canonical accessible names. */
const readControls = ({
  rootSelector,
  clip,
}: {
  readonly rootSelector: string | undefined;
  readonly clip: Clip;
}): Array<DrawnControl> => {
  const root = rootSelector ? document.querySelector(rootSelector) : document.body;
  if (!root) throw new Error(`control root not found: ${rootSelector}`);
  const selector = [
    "button",
    "[role='button']",
    "a[href]",
    "summary",
    "select",
    "[role='tab']",
    "[role='radio']",
    "[role='checkbox']",
  ].join(", ");

  const clipRect = {
    left: clip.x,
    top: clip.y,
    right: clip.x + clip.width,
    bottom: clip.y + clip.height,
  };

  const visibleBox = (el: Element) => {
    const raw = el.getBoundingClientRect();
    if (raw.width <= 0 || raw.height <= 0) return null;
    const left = Math.max(raw.left, clipRect.left);
    const top = Math.max(raw.top, clipRect.top);
    const right = Math.min(raw.right, clipRect.right);
    const bottom = Math.min(raw.bottom, clipRect.bottom);
    const width = right - left;
    const height = bottom - top;
    if (width < 4 || height < 4) return null;
    if ((width * height) / (raw.width * raw.height) < 0.5) return null;
    return { left, top, right, bottom, width, height };
  };

  const visibleText = (el: Element): string => {
    const parts: Array<string> = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = (node as Text).data.trim();
      if (!text) continue;
      const host = node.parentElement;
      if (!host) continue;
      let hidden = false;
      for (
        let cur: Element | null = host;
        cur && cur !== el.parentElement;
        cur = cur.parentElement
      ) {
        const s = getComputedStyle(cur);
        const r = cur.getBoundingClientRect();
        if (
          s.display === "none" ||
          s.visibility === "hidden" ||
          Number(s.opacity) === 0 ||
          parseFloat(s.fontSize) === 0 ||
          s.clipPath === "inset(50%)" ||
          s.clip === "rect(0px, 0px, 0px, 0px)" ||
          (r.width <= 1 && r.height <= 1)
        ) {
          hidden = true;
          break;
        }
      }
      if (!hidden) parts.push(text);
    }
    return parts.join(" ").replace(/\s+/g, " ").trim();
  };

  const kept: Array<{
    readonly el: Element;
    readonly vis: Box;
    readonly visText: string;
  }> = [];
  for (const el of root.querySelectorAll(selector)) {
    // Custom-faced native <select> overlays keep opacity:0 over a visible parent face.
    const visibleHost =
      el.tagName === "SELECT" && el.parentElement ? el.parentElement : el;
    if (!visibleHost.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
      continue;
    const vis = visibleBox(el);
    if (!vis) continue;
    const hit = document.elementFromPoint(
      vis.left + vis.width / 2,
      vis.top + vis.height / 2,
    );
    if (!hit || (!el.contains(hit) && !hit.contains(el))) continue;
    const visText = el.tagName === "SELECT" ? "" : visibleText(el);
    kept.push({ el, vis, visText });
  }

  // Reading order: top-to-bottom in 14px row bands, then left-to-right.
  kept.sort((a, b) => {
    const rowDiff = Math.round(a.vis.top / 14) - Math.round(b.vis.top / 14);
    return rowDiff || a.vis.left - b.vis.left;
  });

  (window as LegibilityWindow).__legibilityControls = kept.map(({ el }) => el);
  return kept.map(({ vis, visText }) => ({
    visible_text: visText,
    has_word_label: /[A-Za-z]{2,}/.test(visText),
    box: {
      left: Math.round(vis.left),
      top: Math.round(vis.top),
      right: Math.round(vis.right),
      bottom: Math.round(vis.bottom),
      width: Math.round(vis.width),
      height: Math.round(vis.height),
    },
  }));
};

/** Place collision-free magenta number pills outside every control, with thin white-cased
 *  leader lines pointing to each control's nearest outer edge so icons stay unobstructed. */
const annotate = ({
  viewName,
  controls,
  clip,
}: {
  readonly viewName: string;
  readonly controls: ReadonlyArray<Control>;
  readonly clip: Clip;
}): void => {
  document.getElementById("legibility-overlay")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "legibility-overlay";
  overlay.style.cssText =
    "position:fixed;inset:0;pointer-events:none;z-index:2147483647;";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", String(window.innerWidth));
  svg.setAttribute("height", String(window.innerHeight));
  svg.style.cssText = "position:fixed;inset:0;overflow:visible;";
  overlay.append(svg);

  const bounds = {
    left: clip.x + 4,
    top: clip.y + 4,
    right: clip.x + clip.width - 4,
    bottom: clip.y + clip.height - 4,
  };

  const overlaps = (a: Edges, b: Edges, pad = 0) =>
    a.left < b.right + pad &&
    a.right > b.left - pad &&
    a.top < b.bottom + pad &&
    a.bottom > b.top - pad;

  const insideBounds = (b: Edges) =>
    b.left >= bounds.left &&
    b.right <= bounds.right &&
    b.top >= bounds.top &&
    b.bottom <= bounds.bottom;

  const controlBoxes = controls.map((c) => c.box);
  const placed: Array<Edges> = [];

  for (const control of controls) {
    const r = control.box;
    const cx = (r.left + r.right) / 2;
    const cy = (r.top + r.bottom) / 2;
    const bw = control.n >= 10 ? 22 : 18;
    const bh = 18;
    const gap = 8;
    // Wide buttons (e.g. full-width Done) sit directly under option text, so place their
    // badges on the left/right rail first; compact icons prefer above, left, right, below.
    const candidates: ReadonlyArray<readonly [number, number]> =
      r.width >= 120
        ? [
            [r.left - gap - bw / 2, cy],
            [r.right + gap + bw / 2, cy],
            [cx, r.top - gap - bh / 2],
            [cx, r.bottom + gap + bh / 2],
          ]
        : [
            [cx, r.top - gap - bh / 2],
            [r.left - gap - bw / 2, cy],
            [r.right + gap + bw / 2, cy],
            [cx, r.bottom + gap + bh / 2],
          ];

    let chosen: { px: number; py: number; box: Edges } | null = null;
    for (const [px, py] of candidates) {
      const box = {
        left: px - bw / 2,
        top: py - bh / 2,
        right: px + bw / 2,
        bottom: py + bh / 2,
      };
      if (!insideBounds(box)) continue;
      if (controlBoxes.some((cb) => overlaps(box, cb, 2))) continue;
      if (placed.some((pb) => overlaps(box, pb, 3))) continue;
      chosen = { px, py, box };
      break;
    }
    if (!chosen) {
      throw new Error(
        `${viewName}: no unobstructed badge spot for #${control.n} (${control.name})`,
      );
    }
    placed.push(chosen.box);

    // Closest point on the control's outer border, pulled back 2px so the icon stays clean.
    const tx = Math.min(Math.max(chosen.px, r.left), r.right);
    const ty = Math.min(Math.max(chosen.py, r.top), r.bottom);
    const dx = chosen.px - tx;
    const dy = chosen.py - ty;
    const dist = Math.hypot(dx, dy) || 1;
    const ex = tx + (dx / dist) * Math.min(2, dist / 2);
    const ey = ty + (dy / dist) * Math.min(2, dist / 2);

    for (const [stroke, width] of [
      ["#ffffff", "3"],
      ["#c0007a", "1.4"],
    ] as const) {
      const line = document.createElementNS(SVG_NS, "line");
      line.setAttribute("x1", chosen.px.toFixed(1));
      line.setAttribute("y1", chosen.py.toFixed(1));
      line.setAttribute("x2", ex.toFixed(1));
      line.setAttribute("y2", ey.toFixed(1));
      line.setAttribute("stroke", stroke);
      line.setAttribute("stroke-width", width);
      line.setAttribute("stroke-linecap", "round");
      svg.append(line);
    }

    const badge = document.createElement("span");
    badge.textContent = String(control.n);
    badge.style.cssText = [
      "position:fixed",
      `left:${(chosen.px - bw / 2).toFixed(1)}px`,
      `top:${(chosen.py - bh / 2).toFixed(1)}px`,
      `width:${bw}px`,
      `height:${bh}px`,
      "border-radius:9px",
      "background:#c0007a",
      "color:#ffffff",
      "font:700 11px/18px system-ui,-apple-system,sans-serif",
      "text-align:center",
      "box-shadow:0 0 0 1.5px #ffffff, 0 1px 2px rgba(0,0,0,0.28)",
    ].join(";");
    overlay.append(badge);
  }

  document.body.append(overlay);
};

/** Read each extracted control's accessible name from Chromium's AX tree. */
async function readAccessibleNames(
  page: Playwright.Page,
  count: number,
): Promise<Array<string>> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const names: Array<string> = [];
    for (let index = 0; index < count; index++) {
      const { result } = await cdp.send("Runtime.evaluate", {
        expression: `window.__legibilityControls[${index}]`,
      });
      const { nodes } = await cdp.send("Accessibility.getPartialAXTree", {
        ...(result.objectId !== undefined ? { objectId: result.objectId } : {}),
        fetchRelatives: false,
      });
      names.push(String(nodes[0]?.name?.value ?? "").trim());
    }
    return names;
  } finally {
    await cdp.detach();
  }
}

/** Bind each discovery task to its live captured controls, failing if one has none. */
const resolveTasks = (view: View, controls: ReadonlyArray<Control>) =>
  view.tasks.map(({ id, ask, target, also }) => {
    const needle = target.toLowerCase();
    const matches = controls.filter((c) => c.name.toLowerCase().includes(needle));
    if (matches.length === 0) {
      const available = controls
        .map((c) => `#${c.n} ${JSON.stringify(c.name)}`)
        .join(", ");
      throw new Error(
        `${view.state.name}: discovery task ${id} matched no live control for ` +
          `${JSON.stringify(target)}; visible controls: ${available}`,
      );
    }
    return {
      id,
      ask,
      also: also ?? null,
      controls: matches.map(({ n, name, visible_text }) => ({ n, name, visible_text })),
    };
  });

/** Write a settled view's clean and numbered screenshots and return its two tests. */
async function captureView(page: Playwright.Page, view: View, out: string) {
  const { name, region } = view.state;
  const clip = await page.evaluate(readClip, { selector: region, pad: view.clipPad });
  const drawn = await page.evaluate(readControls, { rootSelector: region, clip });
  const names = await readAccessibleNames(page, drawn.length);
  const controls = drawn
    .map((control, index) => ({ name: names[index]!, ...control }))
    .filter((control) => control.name !== "")
    .map((control, index): Control => ({ n: index + 1, ...control }));
  if (controls.length === 0) {
    throw new Error(`${name}: no visible interactive controls found`);
  }
  const tasks = resolveTasks(view, controls);

  const clean = path.join(out, `${name}-clean.png`);
  const numbered = path.join(out, `${name}-numbered.png`);
  await page.screenshot({ path: clean, clip });
  await page.evaluate(annotate, { viewName: name, controls, clip });
  await page.screenshot({ path: numbered, clip });

  return [
    {
      description: `${name} / reading`,
      vars: {
        mode: "reading",
        image: numbered,
        context: view.context,
        count: controls.length,
      },
      metadata: { mode: "reading", view: name, controls },
    },
    {
      description: `${name} / discovery`,
      vars: {
        mode: "discovery",
        image: clean,
        context: view.context,
        tasks: tasks.map((task, index) => `${index + 1}. ${task.ask}`).join("\n"),
      },
      metadata: {
        mode: "discovery",
        view: name,
        numbered_image: numbered,
        controls,
        tasks,
      },
    },
  ];
}

/** Capture every view from the current checkout into `out` and write `tests.json`. */
const captureViews = Effect.fn("legibility.captureViews")(function* (out: string) {
  yield* tryUser(() => fs.mkdirSync(out, { recursive: true }));
  const files = yield* FileSystem.FileSystem;
  const scratch = yield* files
    .makeTempDirectoryScoped({ directory: out })
    .pipe(Effect.mapError(asUserError));
  const arms: Arms = {
    head: { directory: REPO_ROOT, commit: yield* armCommit() },
  };
  const browser = yield* launchEngine("chromium");
  const tests: Array<Awaited<ReturnType<typeof captureView>>[number]> = [];
  for (const view of VIEWS) {
    const { name, source, window } = view.state;
    const visited = yield* visitArms(
      browser,
      arms,
      view.state,
      yield* namedSource(source),
      path.join(scratch, name),
      {
        window,
        scheme: "light",
        scale: SCALE,
        read: (_arm, visit) =>
          tryAsync(async () => {
            tests.push(
              ...(await captureView(visit.page as Playwright.Page, view, out)),
            );
          }),
      },
    ).pipe(Effect.scoped);
    for (const { error } of visited) {
      if (error !== null) return yield* asUserError(error);
    }
  }
  yield* tryUser(() =>
    fs.writeFileSync(
      path.join(out, "tests.json"),
      `${JSON.stringify(tests, null, 2)}\n`,
    ),
  );
  return tests.length;
}, Effect.scoped);

const command = Command.make(
  "views",
  {
    out: Flag.String("out").pipe(
      Flag.withDefault(DEFAULT_OUT),
      Flag.withMetavar("DIR"),
      Flag.withDescription("Directory for captured screenshots and tests.json."),
    ),
  },
  Effect.fn("legibility.views")(function* ({ out }) {
    const count = yield* captureViews(path.resolve(out));
    yield* Console.log(`Captured ${count / 2} views (${count} tests) into ${out}`);
  }),
).pipe(
  Command.withDescription(
    "Capture real Leaf UI views for the control-legibility experiment.",
  ),
);

Command.runWith(command, { version: "" })(process.argv.slice(2)).pipe(
  Effect.provide(
    Layer.mergeAll(
      VisitsLayer.pipe(Layer.provideMerge(BunServices.layer)),
      CliConfig.layer({ builtIns: [GlobalFlag.Help] }),
    ),
  ),
  runMain,
);
