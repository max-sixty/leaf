/** Floating-panel folding, corner minimize, fold/badge/focus-ring paint motion,
 *  More/Less room transitions, send/close/tab height motion, and tall thread expand. */
import { type Browser, firefox, type Locator, type Page } from "playwright/test";
import {
  appendAgentReply,
  appendComment,
  appendUserReply,
  boxOf,
  EDITOR_ROOTS,
  openQuestions,
  openThreads,
  pasteImage,
  pressKeys,
  undo,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { decodePngRgba, furthestApart } from "../../harness/rings.ts";
import {
  leafPage,
  LONG_PAGE,
  runLeaf,
  type ServeFixture,
} from "../../harness/serve.ts";
import {
  expectNear,
  expectNearArray,
  holdMotion,
  oneFrame,
  panelMenu,
  panelSettled,
  panelTab,
  preferredRest,
  putPreviewAway,
  rendered,
  resized,
  scrollSettled,
  sending,
  waitUntilReady,
} from "../../harness/waits.ts";
import { withLaunchedWatchedBrowser } from "../../harness/watches.ts";
import { solidPng } from "../drafts/helpers.ts";
import { LONG_THREAD_ROOT, LOW_PASSAGE_PAGE } from "../margin/helpers.ts";
import {
  commandsRan,
  type EditorRootsWindow,
  expectRest,
  expectSays,
  expectValue,
  field,
  finishPanelTransitions,
  floating,
  fromBody,
  hasCssHeightTransition,
  headOf,
  holdPageMotion,
  leafBtn,
  openWithScript,
  PAGE_ANNOTATED,
  panel,
  pausePanelTransitions,
  QUESTION_PAGE,
  raisedErrors,
  rects,
  settled,
  threadsInPanel,
  viewOf,
  waitTwoFrames,
} from "./helpers.ts";
import {
  aroundLast,
  boxAtRest,
  expectOneWay,
  framesDrawn,
  type MotionFrame,
  openFloatingBox,
  openRecorded,
  recordMotion,
  SLACK,
} from "./motion.ts";

type Rgb = readonly [number, number, number];
type Box4 = readonly [number, number, number, number];

function inkBoxInRegion(
  img: { width: number; height: number; data: number[] },
  box: { x: number; y: number; width: number; height: number },
  color: Rgb,
  inset: number,
  scale = 1,
  tol = 30,
): Box4 | null {
  const [left, top] = [
    Math.max(0, Math.floor((box.x + inset) * scale)),
    Math.max(0, Math.floor((box.y + inset) * scale)),
  ];
  const [right, bottom] = [
    Math.min(img.width, Math.ceil((box.x + box.width - inset) * scale)),
    Math.min(img.height, Math.ceil((box.y + box.height - inset) * scale)),
  ];
  let [minX, minY, maxX, maxY] = [img.width, img.height, -1, -1];
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      const i = (y * img.width + x) * 4;
      if (
        Math.abs(img.data[i]! - color[0]) < tol &&
        Math.abs(img.data[i + 1]! - color[1]) < tol &&
        Math.abs(img.data[i + 2]! - color[2]) < tol
      ) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x + 1);
        maxY = Math.max(maxY, y + 1);
      }
    }
  }
  return maxX >= 0 ? [minX / scale, minY / scale, maxX / scale, maxY / scale] : null;
}

const readMarkColors = (leaf: Locator): Promise<{ ring: Rgb; mark: Rgb }> =>
  leaf.evaluate((node) => {
    const ctx = document
      .createElement("canvas")
      .getContext("2d", { willReadFrequently: true })!;
    const rgb = (c: string): [number, number, number] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!];
    };
    return {
      ring: rgb(getComputedStyle(node).outlineColor),
      mark: rgb(
        getComputedStyle(node.querySelector("svg[data-lf-symbol=leaf]")!).color,
      ),
    };
  });

const seekPanelMs = (page: Page, ms: number) =>
  page.evaluate(
    (t: number) =>
      document
        .querySelector(".lf-floating-panel")!
        .getAnimations({ subtree: true })
        .forEach((a) => {
          a.pause();
          a.currentTime = t;
        }),
    ms,
  );

const seekPanelFrac = async (page: Page, progress: number, finiteOnly = false) => {
  await page.evaluate(
    ([p, finite]: readonly [number, boolean]) => {
      let anims = document
        .querySelector(".lf-floating-panel")!
        .getAnimations({ subtree: true });
      if (finite)
        anims = anims.filter((a) =>
          Number.isFinite(a.effect?.getComputedTiming().endTime),
        );
      anims.forEach((a) => {
        a.pause();
        const dur = Number(a.effect!.getTiming().duration);
        if (p >= 1) a.finish();
        else a.currentTime = dur * p;
      });
    },
    [progress, finiteOnly] as const,
  );
  await oneFrame(page);
};

async function typeLines(
  page: Page,
  first: string,
  ...rest: readonly string[]
): Promise<void> {
  await page.keyboard.type(first);
  for (const line of rest) {
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type(line);
  }
}

/** A script under which each finite motion started while `__lfLate.on` waits for its start,
 *  as Chrome can resolve a start after the frame that first draws the motion. `drawnHeld`
 *  says when a frame has been drawn since the last was held; `release` starts them and
 *  returns the recorded frames between which all were waiting. */
const LATE_START = `(() => {
  const late = (window.__lfLate = { on: false, held: [], from: null, last: null });
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    const played = animate.apply(this, args);
    if (
      late.on &&
      played.timeline === document.timeline &&
      played.effect?.getComputedTiming().endTime !== Infinity
    ) {
      played.startTime = document.timeline.currentTime + 1e9;
      late.held.push(played);
      late.last = lfMotionFrames.count();
      late.from ??= late.last;
    }
    return played;
  };
  late.drawnHeld = () => late.held.length > 0 && lfMotionFrames.count() >= late.last + 2;
  late.release = () => {
    late.on = false;
    const now = document.timeline.currentTime;
    for (const played of late.held) played.startTime = now;
    return [late.from, lfMotionFrames.count()];
  };
})();`;

interface LateWindow extends Window {
  __lfLate: { on: boolean; drawnHeld(): boolean; release(): [number, number] };
}

const longThread = (root: Omit<typeof LONG_THREAD_ROOT, "anchor">, turns: number) => [
  root,
  ...Array.from({ length: turns }, (_, turn) => ({
    kind: "reply" as const,
    author: turn % 2 === 0 ? ("agent" as const) : ("user" as const),
    ...(turn % 2 === 0 ? { agent: "Claude" } : {}),
    parent: root.id,
    revision: 1,
    text: `Turn ${turn}. ${"Forty-eight hours covers the first cohort. ".repeat(6)}`,
  })),
];

const readRoom = (page: Page) =>
  page.evaluate(() => {
    const host = document.querySelector(".lf-floating-panel")!;
    const at = (selector: string) =>
      host.querySelector(selector)!.getBoundingClientRect();
    const expand = at(
      host.getAttribute("data-lf-open") ? ".lf-fp-head-expand" : ".lf-fp-expand",
    );
    const [card, row, icon] = [at(".lf-fp-card"), at(".lf-fp-row"), at(".lf-fp-icon")];
    const words = host.querySelector(".lf-fp-field leaf-text")!;
    const opacity = (selector: string) =>
      Number(getComputedStyle(host.querySelector(selector)!).opacity);
    return {
      left: host.getBoundingClientRect().left,
      width: host.getBoundingClientRect().width,
      top: card.top,
      height: card.height,
      bottom: card.bottom,
      rowHeight: row.height,
      rowBottom: row.bottom,
      iconLeft: icon.left,
      iconBottom: icon.bottom,
      expandLeft: expand.left,
      expandTop: expand.top,
      scrollTop: words.scrollTop,
      key: opacity(".lf-fp-field .lf-compose-key"),
      send: opacity(".lf-fp-field .lf-compose-submit"),
      sendCorner: words.matches(":state(corner-taken)"),
      keyCorner: words.matches(":state(key-corner-taken)"),
    };
  });
type Room = Awaited<ReturnType<typeof readRoom>>;

/** Press `trigger` and read the panel from its change of size's first frame to rest. */
async function roomFrames(page: Page, trigger: Locator): Promise<Room[]> {
  await holdMotion(page);
  await trigger.click();
  const sizing = await page.waitForFunction(() => {
    const lasts = document
      .querySelector(".lf-floating-panel")!
      .getAnimations({ subtree: true })
      .flatMap((a) => {
        const effect = a.effect as KeyframeEffect | null;
        return effect?.getKeyframes().some((k) => "width" in k || "height" in k)
          ? [Number(effect.getComputedTiming().duration)]
          : [];
      });
    return Math.max(0, ...lasts);
  });
  const lasts = (await sizing.jsonValue()) as number;
  const frames: Room[] = [];
  for (const share of [0, 0.1, 0.25, 0.5, 0.75, 0.95]) {
    await seekPanelMs(page, lasts * share);
    frames.push(await readRoom(page));
  }
  await finishPanelTransitions(page);
  return [...frames, await readRoom(page)];
}

function expectOneDirection(
  frames: readonly Room[],
  parts: readonly {
    [K in keyof Room]: Room[K] extends number ? K : never;
  }[keyof Room][],
): void {
  for (const part of parts) {
    const drawn = frames.map((frame) => frame[part]);
    const travel = drawn
      .slice(1)
      .reduce((sum, at, i) => sum + Math.abs(at - drawn[i]!), 0);
    expect(
      travel - Math.abs(drawn.at(-1)! - drawn[0]!),
      `${part}: ${drawn.join(", ")}`,
    ).toBeLessThanOrEqual(SLACK);
  }
}

/** Widen and narrow the panel over each draft that meets a different rule: every edge and
 *  control travels one way. */
async function expectRoomMovesTogether(
  browser: Pick<Browser, "newPage">,
  serve: ServeFixture,
): Promise<void> {
  const served = await serve(LOW_PASSAGE_PAGE, {
    events: longThread(LONG_THREAD_ROOT, 18),
  });
  const page = await openRecorded(browser, served.url, {
    viewport: { width: 1280, height: 800 },
  });
  const [rowExpand, headExpand] = [
    page.locator(".lf-fp-expand"),
    page.locator(".lf-fp-head-expand"),
  ];
  const draft = async (words: string) => {
    await writeField(field(page), words);
    await settled(page);
  };
  const leaveField = async () => {
    await page.mouse.click(20, 20);
    await settled(page);
  };
  const EDGES = [
    "left",
    "width",
    "top",
    "height",
    "expandTop",
    "expandLeft",
    "iconLeft",
    "iconBottom",
  ] as const;

  await test.step("a wrapped draft changes width and height along one curve", async () => {
    await draft(
      `${"A long line that wraps in the narrow panel and straightens out once it widens. ".repeat(3)}\n`.repeat(
        4,
      ),
    );
    await leaveField();
    for (const wider of [true, false]) {
      const frames = await roomFrames(page, rowExpand);
      const [first, second, last] = [frames[0]!, frames[1]!, frames.at(-1)!];
      const [narrow, wide] = wider ? [first, last] : [last, first];
      expect(wide.width).toBeGreaterThan(narrow.width + 200);
      expect(wide.height).toBeLessThan(narrow.height - 40);
      expectOneDirection(frames, EDGES);
      const gone = (part: "width" | "height") =>
        (second[part] - first[part]) / (last[part] - first[part]);
      expect(gone("width")).toBeGreaterThan(0.1);
      expect(gone("width")).toBeLessThan(0.9);
      expectNear(gone("width"), gone("height"), 0.05);
      for (const frame of frames) {
        expect(frame.iconBottom).toBeLessThanOrEqual(frame.bottom + SLACK);
        expect(frame.keyCorner || frame.key === 1).toBe(true);
        if (wider) expectNear(frame.rowBottom, frame.bottom, SLACK);
      }
      for (const { key, send, sendCorner, keyCorner } of [first, last])
        expect({ key, send, sendCorner, keyCorner }).toEqual({
          key: 1,
          send: 1,
          sendCorner: false,
          keyCorner: false,
        });
    }
  });

  await test.step("a scrolled draft starts from where it stood scrolled", async () => {
    await draft(
      `Above a long quoted block.\n\n\`\`\`\n${"Fixed-width line wrapping into two visual rows at 540 pixels and settling cleanly wide.\n".repeat(9)}\`\`\``,
    );
    await leaveField();
    const { scrollTop } = await readRoom(page);
    expect(scrollTop).toBeGreaterThan(5);
    const widening = await roomFrames(page, rowExpand);
    expectNear(widening[0]!.scrollTop, scrollTop, 1);
    expectOneDirection(widening, EDGES);
    expectOneDirection(await roomFrames(page, rowExpand), EDGES);
  });

  await test.step("a draft as tall at either width holds its height", async () => {
    await draft(`a\nb\nc\nd\n${"longword ".repeat(9)}`);
    const frames = await roomFrames(page, rowExpand);
    expectNear(frames[0]!.height, frames.at(-1)!.height, SLACK);
    expectOneDirection(frames, ["height", "top", "width"]);
    await rowExpand.click();
    await settled(page);
  });

  await test.step("a tall thread keeps its head's control inside the card", async () => {
    await draft("");
    await threadsInPanel.call("choose", page);
    await openThreads(page);
    await page.locator(".lf-fp-thread").first().click();
    await expect(viewOf(page, "thread")).toBeVisible();
    await draft("replyword ".repeat(11));
    for (const wider of [true, false]) {
      const frames = await roomFrames(page, headExpand);
      const grew = frames.at(-1)!.height - frames[0]!.height;
      expect(wider ? grew : -grew).toBeGreaterThan(40);
      expectOneDirection(frames, ["width", "height", "rowHeight", "expandTop"]);
      for (const frame of frames)
        expect(frame.expandTop).toBeGreaterThanOrEqual(frame.top - SLACK);
    }
  });

  await test.step("a reply past its cap keeps the cap as the thread widens", async () => {
    await draft(Array.from({ length: 25 }, (_, i) => `Reply line ${i}`).join("\n"));
    expectOneDirection(await roomFrames(page, headExpand), [
      "width",
      "height",
      "rowHeight",
    ]);
  });
}

test("folding persists across reload and writes the Leaf error dot once from Menu", async ({
  browser,
  page,
  serve,
}) => {
  await test.step("fold from Menu persists across reload, Leaf opens Threads over fold, and `.` toggles", async () => {
    const served = await serve(LONG_PAGE, { comments: 1 });
    await floating(page, served.url);
    await panelMenu(page);
    await page.locator(".lf-fp-item", { hasText: "Collapse panel" }).click();
    await expectRest(page, "mark");
    await expect(page.locator(".lf-fp-field")).toBeHidden();
    await settled(page);
    const leaf = await boxOf(leafBtn(page));
    const vp = page.viewportSize()!;
    expectNear(
      vp.width - (leaf.x + leaf.width),
      vp.height - (leaf.y + leaf.height),
      0.5,
    );

    await page.reload();
    await expectRest(page, "mark");
    await leafBtn(page).click();
    await expect(panel(page)).toHaveAttribute("data-lf-open", "threads");
    await leafBtn(page).click();
    await expect(panel(page)).not.toHaveAttribute("data-lf-open", /.+/);
    await expectRest(page, "mark");

    await fromBody(page, ".");
    await expectRest(page, "row");
    await pressKeys(page, ".");
    await expectRest(page, "mark");
    await pressKeys(page, ".", "c");
    await expectRest(page, "row");
    await expect(field(page)).toBeFocused();
    await pressKeys(page, "Escape", "g", "Shift+T");
    await expect(viewOf(page, "threads")).toBeVisible();
  });

  await test.step("folding from Menu with an error writes the Leaf error dot once", async () => {
    const fresh = await floating(await browser.newPage(), (await serve(LONG_PAGE)).url);
    await raisedErrors.call("raiseAll", fresh, ["Link not copied"]);
    await expectSays(fresh, "error");
    const dot = fresh.locator(".lf-fp-icon .lf-fp-error-dot");
    await expect(dot).toBeHidden();
    const menu = await panelMenu(fresh);
    await expect(dot).toBeVisible();
    await menu.locator(".lf-fp-item", { hasText: "Collapse panel" }).click();
    await expectRest(fresh, "mark");
    await expect(dot).toBeVisible();
  });
});

test("a comment on the page leaves a folded panel folded once it is done", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(LONG_PAGE)).url);
  await fromBody(page, ".");
  await expectRest(page, "mark");
  const rest = await preferredRest(page);

  await fromBody(page, "c");
  await expect(field(page)).toBeFocused();
  await expectRest(page, "row");
  await panelSettled(page, false);
  await page.keyboard.type("Half a thought");
  await pressKeys(page, "Escape");
  await expectRest(page, "mark");
  await panelSettled(page, false);

  await fromBody(page, "c");
  await expectValue(page, "Half a thought");
  await panelSettled(page, false);
  await page.keyboard.type(", now whole");
  await pressKeys(page, "ControlOrMeta+Enter");
  await expect(viewOf(page, "thread")).toBeVisible();
  await page.locator(".lf-fp-close").click();
  await expect(viewOf(page, "thread")).toHaveCount(0);
  await expectRest(page, "mark");
  expect(await preferredRest(page)).toBe(rest);
});

test("a folded panel shows the page's unsent words, until the user folds it over them", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(LONG_PAGE)).url);
  await fromBody(page, ".");
  await fromBody(page, "c");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("Half a thought");
  await pressKeys(page, "Shift+Tab");
  await expect(field(page)).not.toBeFocused();

  await test.step("after a view over them closes", async () => {
    await leafBtn(page).click();
    await expect(viewOf(page, "threads")).toBeVisible();
    await leafBtn(page).click();
    await panelSettled(page, false);
    await expectRest(page, "row");
  });

  await test.step("after a reload", async () => {
    await page.reload();
    await waitUntilReady(page);
    await expectRest(page, "row");
    await expectValue(page, "Half a thought");
    await expect(field(page)).toBeVisible();
  });

  await test.step("after a mode that held the row", async () => {
    await fromBody(page, "w");
    const mode = page.locator(".lf-fp-mode", { hasText: "Draw" });
    await expect(mode).toBeVisible();
    await pressKeys(page, "Escape");
    await expect(mode).toHaveCount(0);
    await expectRest(page, "row");
  });

  await test.step("until a fold, which a view leaves standing", async () => {
    await fromBody(page, ".");
    await expectRest(page, "mark");
    await panelSettled(page, false);
    await leafBtn(page).click();
    await expect(viewOf(page, "threads")).toBeVisible();
    await leafBtn(page).click();
    await panelSettled(page, false);
    await expectRest(page, "mark");
  });

  await test.step("and again once the user goes back to write in them", async () => {
    await fromBody(page, "c");
    await expect(field(page)).toBeFocused();
    await openThreads(page);
    await leafBtn(page).click();
    await panelSettled(page, false);
    await expectRest(page, "row");
  });
});

test("a comment taken back stands its words in a folded panel, folded over before or not", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(LONG_PAGE)).url);
  await fromBody(page, ".");
  await fromBody(page, "c");
  await page.keyboard.type("Keep the earlier one");
  await pressKeys(page, "Escape");
  await expectRest(page, "mark");
  await panelSettled(page, false);

  await fromBody(page, "c");
  await expect(field(page)).toBeFocused();
  await sending(page, "the comment", () => page.keyboard.press("ControlOrMeta+Enter"));
  await expect(viewOf(page, "thread")).toBeVisible();
  await page.locator(".lf-fp-close").click();
  await expectRest(page, "mark");
  await panelSettled(page, false);
  // The unfold's first frame is drawn, as a slower machine draws it, before the box
  // plays on: the draft stands in the row's one line from there.
  const cdp = await holdPageMotion(page);
  try {
    await undo(page);
    await oneFrame(page);
    await oneFrame(page);
    expect((await boxOf(panel(page))).height).toBeLessThan(60);
  } finally {
    await cdp.detach();
  }
  await panelSettled(page, false);
  await expectRest(page, "row");
  await expectValue(page, "Keep the earlier one");
  await expect(field(page)).toBeVisible();
});

test("words typed as a folded panel unfolds land in a field that keeps going its way", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(LONG_PAGE)).url);
  await fromBody(page, ".");
  await expectRest(page, "mark");
  await panelSettled(page, false);

  const cdp = await holdPageMotion(page);
  try {
    await fromBody(page, "c");
    await expect(field(page)).toBeFocused();
    await seekPanelFrac(page, 0.2, true);
    const before = await boxOf(field(page));
    await page.keyboard.type("Who");
    await oneFrame(page);
    expect((await boxOf(field(page))).x).toBeCloseTo(before.x, 0);
    await seekPanelFrac(page, 1, true);
  } finally {
    await cdp.detach();
  }
  await panelSettled(page, false);
  await expectRest(page, "row");
  await expectValue(page, "Who");
});

// A page whose panel takes a minute to change shape, so a step can hold it part-way.
const SLOW_PAGE = LONG_PAGE.replace(
  "</head>",
  "<style>leaf-floating-panel.lf-floating-panel { --lf-motion-box-resize: 60s; --lf-motion-panel-fold: 60s; }</style></head>",
);

for (const [name, key, rest] of [
  ["Escape closes", "Escape", "row"],
  ["folding takes away", ".", "mark"],
] as const)
  test(
    `a list ${name} stays drawn until the box has closed over it, out of reach at once`,
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(SLOW_PAGE);
      for (const at of ["p1", "p2", "p3"])
        await appendComment(served, `About ${at}?`, { anchor: { element: at } });
      await floating(page, served.url);
      const card = page.locator(".lf-fp-card");
      const row = panel(page).getByText("About p3?");
      const words = panel(page).locator(".lf-fp-field").getByText("No agent");
      // The box's motions, all of one length, held as far through as `at` says, or ended.
      const through = (at: number) =>
        panel(page).evaluate((host, at) => {
          for (const motion of host.getAnimations({ subtree: true })) {
            if (motion.effect!.getComputedTiming().duration !== 60_000) continue;
            if (at === 1) motion.finish();
            else {
              motion.pause();
              motion.currentTime = at * 60_000;
            }
          }
        }, at);
      // Where a part stands from the box's near edge and foot, which folding carries.
      const inBox = (part: Locator) =>
        part.evaluate((node) => {
          const box = document.querySelector(".lf-fp-card")!.getBoundingClientRect();
          const at = node.getBoundingClientRect();
          return [at.x - box.x, box.bottom - at.y, at.width, at.height];
        });
      // By its keys, since `openThreads` waits for the box to come to rest.
      const open = async () => {
        await fromBody(page, "g", "Shift+T");
        await expect(viewOf(page, "threads").getByText("About p3?")).toHaveCount(1);
      };

      await open();
      await through(1);
      await expect(row).toBeInViewport({ ratio: 1 });
      const whole = (await boxOf(card)).height;
      const stood = [await inBox(row), await inBox(words)];

      await pressKeys(page, key);
      await expectRest(page, rest);
      await through(0.02);
      expect(await row.count()).toBe(1);
      for (const [i, part] of [row, words].entries())
        expectNearArray(await inBox(part), stood[i]!, 0.5);
      const closing = (await boxOf(card)).height;
      expect(closing).toBeLessThan(whole - 1);
      await expect(panel(page)).not.toHaveAttribute("data-lf-open");
      // `inert` keeps keys, pointers and assistive technology from the list, and from the
      // field of a folded panel.
      const reached = (part: Locator) =>
        part.evaluate((node) => {
          const { x, y, width, height } = node.getBoundingClientRect();
          const under = document.elementFromPoint(x + width / 2, y + height / 2);
          return !node.closest("[inert]") || node.contains(under);
        });
      expect(await reached(row)).toBe(false);
      expect(await reached(words)).toBe(rest === "row");

      // Opened again part-way, the box goes on from where it stands, with one list in it.
      await open();
      await through(0);
      await expect(row).toHaveCount(1);
      expectNear((await boxOf(card)).height, closing, 1);

      // The list goes as the box comes to rest, and at once under reduced motion.
      await pressKeys(page, key);
      await expectRest(page, rest);
      expect(await row.count()).toBe(1);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(row).toHaveCount(0);
      await open();
      await pressKeys(page, key);
      await expectRest(page, rest);
      expect(await row.count()).toBe(0);
    },
  );

test("Collapse panel folds the whole Menu it is pressed in", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(LONG_PAGE)).url);
  const menu = await panelMenu(page);
  await panel(page).evaluate((host) => {
    host.style.cssText = "--lf-motion-box-resize: 60s; --lf-motion-panel-fold: 60s";
  });
  const whole = (await boxOf(page.locator(".lf-fp-card"))).height;
  await menu.locator(".lf-fp-item", { hasText: "Collapse panel" }).click();
  await expectRest(page, "mark");
  expect(await panel(page).getByText("About this page").count()).toBe(1);
  // Well over the row's height, which the box would otherwise fold from.
  expect((await boxOf(page.locator(".lf-fp-card"))).height).toBeGreaterThan(whole / 2);
});

test("the row folds off a covered Tab stop on that page alone, until the user writes", async ({
  page,
  serve,
}) => {
  const html = leafPage(
    "covered",
    '<h1 id="title">Rota</h1><p>One person goes on Wednesday.</p><button id="covered" style="position:fixed;bottom:22px;left:calc(50% - 30px);width:60px;height:24px">Go</button>',
  );
  await floating(page, (await serve(html)).url);
  await expectRest(page, "row");
  const covered = page.locator("#covered");
  await fromBody(page, "Tab");
  await expect(covered).toBeFocused();
  await expectRest(page, "mark");
  await panelSettled(page, false);

  // The fold outlasts a view opened over it, and is no other page's.
  await pressKeys(page, "o");
  await expect(viewOf(page, "threads")).toBeVisible();
  await pressKeys(page, "o");
  await expect(viewOf(page, "threads")).toHaveCount(0);
  await expectRest(page, "mark");
  const second = await floating(
    await page.context().newPage(),
    (await serve(LONG_PAGE)).url,
  );
  await expectRest(second, "row");
  await second.close();

  await fromBody(page, "g", "Shift+C");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("Who goes?");
  await pressKeys(page, "ControlOrMeta+Enter");
  await expect(viewOf(page, "thread")).toBeVisible();
  await page.locator(".lf-fp-close").click();
  await expect(viewOf(page, "thread")).toHaveCount(0);
  await expectRest(page, "row");
});

test(
  "the row stays as a walk glides to a question whose card opens beside it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve, isolatedSession }) => {
    await resized(page, 1100, 800);
    // The question starts below the window, and its card, which opens higher, level with
    // the row, before the glide has carried either.
    const served = await serve(
      leafPage(
        "walked",
        '<div style="height: 830px"></div><p id="low">We leave at nine.</p><div style="height: 1200px"></div>',
      ),
    );
    const asks = ["--element", "low", "--title", "Start", "--question"];
    await runLeaf(
      ["thread", "create", served.pageDir, ...asks, "--text", "Is nine too early?"],
      isolatedSession.env,
    );
    await floating(page, served.url);
    const low = page.locator("#low");
    const start = (await boxOf(low)).y;
    const row = await boxOf(page.locator(".lf-fp-card"));
    await fromBody(page, "q");
    const message = page.locator(".lf-margin-preview .lf-msg");
    await expect(message).toBeVisible();
    await scrollSettled(page);
    const carried = start - (await boxOf(low)).y;
    const opened = (await boxOf(message)).y + carried;
    expect(opened).toBeGreaterThan(row.y);
    expect(opened).toBeLessThan(row.y + row.height);
    await expectRest(page, "row");
  },
);

test("a comment box in the row holds a folded panel up until the box goes", async ({
  page,
  serve,
}) => {
  const map =
    '<figure><svg id="map" role="img" aria-label="Map" width="300" height="120"><rect width="300" height="120" fill="#cde"/></svg></figure>';
  const html = PAGE_ANNOTATED.replace("<p id='p0'>", `${map}<p id='p0'>`);
  expect(html).not.toBe(PAGE_ANNOTATED);
  await floating(page, (await serve(html)).url);
  await fromBody(page, ".");
  await expectRest(page, "mark");

  await fromBody(page, "s");
  await page.locator("#map").click();
  const box = page.locator(".lf-fp-response leaf-text");
  await expect(box).toBeFocused();
  await page.keyboard.type("Why this?");
  await page.locator("#map").click({ position: { x: 20, y: 20 } });
  await expectRest(page, "row");
  await expect(box).toBeVisible();
  await box.focus();
  await pressKeys(page, "Escape");
  await expectRest(page, "mark");
});

test("corner minimize button shows only near bottom-left and runs panel.floating.fold", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(LONG_PAGE, { comments: 1 })).url);
  const minimize = page.locator(".lf-fp-minimize");
  await page.mouse.move(5, 5);
  await expect(minimize).toBeHidden();
  await expect(minimize).toHaveAttribute("tabindex", "-1");
  const card = await boxOf(page.locator(".lf-fp-card"));
  await page.mouse.move(card.x + card.width / 2, card.y + card.height / 2);
  await expect(minimize).toBeHidden();
  await leafBtn(page).hover();
  await expect(minimize).toBeHidden();
  await page.mouse.move(card.x + 20, card.y + 6);
  await expect(minimize).toBeHidden();
  await page.mouse.move(card.x + 20, card.y + card.height - 6);
  await expect(page.getByRole("button", { name: "Collapse panel" })).toBeVisible();
  const button = await boxOf(minimize);
  const overhang = await page.evaluate(() =>
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--lf-mark-overhang"),
    ),
  );
  expectNear(button.x, card.x - overhang, 1);
  expectNear(button.y + button.height, card.y + card.height + overhang, 1);

  await fromBody(page, "g", "Shift+T");
  await expect(page.locator(".lf-fp-view")).toHaveAttribute("data-lf-route", "threads");
  await expect(minimize).toBeVisible();
  expect(await boxOf(minimize)).toEqual(button);
  const openCard = await boxOf(page.locator(".lf-fp-card"));
  await page.mouse.move(openCard.x + 20, openCard.y + 6);
  await expect(minimize).toBeHidden();
  await page.mouse.move(openCard.x + 20, openCard.y + openCard.height - 6);
  await expect(minimize).toBeVisible();

  await commandsRan.call("record", page);
  await minimize.click();
  await expectRest(page, "mark");
  await expect(page.locator(".lf-fp-view")).toHaveCount(0);
  await expect(minimize).toBeHidden();
  expect(await commandsRan.call("ids", page)).toEqual(["panel.floating.fold"]);
});

test("Questions opened from the folded Leaf icon closes back to folded across every exit", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(QUESTION_PAGE)).url);
  const questions = viewOf(page, "work-list");
  await fromBody(page);
  if ((await panel(page).getAttribute("data-lf-rest")) !== "mark")
    await pressKeys(page, ".");
  await expectRest(page, "mark");
  const rest = await preferredRest(page);

  const exits: ReadonlyArray<readonly [string, () => Promise<void>]> = [
    ["the icon again", () => leafBtn(page).click()],
    ["Escape", () => pressKeys(page, "Escape")],
    [
      "Escape from Threads",
      async () => {
        await page.locator(".lf-fp-tab", { hasText: "Threads" }).click();
        await expect(viewOf(page, "threads")).toBeVisible();
        await pressKeys(page, "Escape");
        await expect(page.locator(".lf-fp-view")).toHaveCount(0);
      },
    ],
    ["its close", () => page.locator(".lf-fp-close").click()],
    ["a press beside it", () => page.mouse.click(5, 5)],
    ["the fold key", () => pressKeys(page, ".")],
    [
      "a page key taking focus under it",
      async () => {
        await page.evaluate(() => {
          const under = document.querySelector(".lf-fp-view")!.getBoundingClientRect();
          const link = Object.assign(document.createElement("a"), {
            href: "#t",
            textContent: "Under the view",
          });
          link.style.cssText = `position:fixed;left:${under.left + 40}px;top:${under.top + 60}px;width:90px;height:20px`;
          document.querySelector("main")!.append(link);
          document.addEventListener("keydown", (e) => {
            if (e.key === "F8") link.focus();
          });
        });
        await pressKeys(page, "F8");
      },
    ],
  ];

  for (const [name, putAway] of exits) {
    await openQuestions(page);
    await settled(page);
    await putAway();
    await expect(questions, name).toHaveCount(0);
    await expectRest(page, "mark", name);
    await expect(leafBtn(page), name).toHaveAttribute("aria-expanded", "false");
    expect(await preferredRest(page), name).toBe(rest);
  }

  await fromBody(page, ".");
  await expectRest(page, "row");
  await openQuestions(page);
  await settled(page);
  await pressKeys(page, "Escape");
  await expect(questions).toHaveCount(0);
  await expectRest(page, "row");
});

for (const scheme of ["light", "dark"] as const) {
  test(`the Leaf travels with its fold and reverses smoothly (${scheme})`, async ({
    page,
    serve,
  }) => {
    await floating(page, (await serve(LONG_PAGE, { comments: 1 })).url);
    await resized(page, 675, 898);
    await page.emulateMedia({ colorScheme: scheme });
    await field(page).click();
    await pasteImage(field(page), solidPng(240, 120, [255, 128, 64]));
    const shelf = page.locator(".lf-fp-box .lf-compose-media-item");
    await expect(shelf).toHaveCount(1);
    await expect(shelf.locator("img")).toHaveJSProperty("complete", true);
    await pressKeys(page, "Escape");
    await settled(page);

    const mark = panel(page).locator(".lf-fp-icon > svg[data-lf-symbol=leaf]");
    const reading = () =>
      mark.evaluate((node) => {
        const box = node.getBoundingClientRect();
        let opacity = 1;
        for (let at: Element | null = node; at; at = at.parentElement) {
          opacity *= Number(getComputedStyle(at).opacity);
        }
        return { x: box.x + box.width / 2, y: box.y + box.height / 2, opacity };
      });
    const seek = async (p: number) => {
      await seekPanelFrac(page, p, true);
      return reading();
    };
    const assertPaints = async () => {
      const { data } = await decodePngRgba(
        page,
        await page.screenshot({ clip: await boxOf(mark) }),
      );
      let [low, high] = [255, 0];
      for (let i = 0; i < data.length; i += 4) {
        const l = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
        low = Math.min(low, l);
        high = Math.max(high, l);
      }
      expect(high - low).toBeGreaterThan(32);
    };

    const expectAt = (
      got: { x: number; y: number; opacity: number },
      want: { x: number; y: number; opacity: number },
    ) => {
      expectNear(got.x, want.x, 1);
      expectNear(got.y, want.y, 1);
      expectNear(got.opacity, want.opacity, 0.01);
    };

    const cdp = await holdPageMotion(page);
    try {
      const row = await reading();
      await pressKeys(page, ".");
      await expectRest(page, "mark");
      expectAt(await seek(0), row);
      const middle = await seek(0.3);
      await assertPaints();
      const folded = await seek(1);
      const target = await boxOf(leafBtn(page));
      expect(row.x).toBeLessThan(middle.x);
      expect(middle.x).toBeLessThan(folded.x);
      expect([middle.opacity, folded.opacity]).toEqual([1, 1]);
      expectNear(folded.x, target.x + target.width / 2, 0.5);

      await leafBtn(page).focus();
      await pressKeys(page, ".");
      await expectRest(page, "row");
      expectAt(await seek(0), folded);
      await assertPaints();
      const midOpen = await seek(0.3);
      expect(row.x).toBeLessThan(midOpen.x);
      expect(midOpen.x).toBeLessThan(folded.x);
      expectAt(await seek(1), row);

      await pressKeys(page, ".");
      await expectRest(page, "mark");
      const midReverse = await seek(0.3);
      await leafBtn(page).focus();
      await pressKeys(page, ".");
      await expectRest(page, "row");
      expectAt(await seek(0), midReverse);
      await assertPaints();
      await expect(leafBtn(page)).toBeFocused();
      const back = await seek(0.3);
      await assertPaints();
      expect(row.x).toBeLessThan(back.x);
      expect(back.x).toBeLessThan(midReverse.x);
      expect(back.opacity).toBe(1);
      expectAt(await seek(1), row);

      await settled(page);
      await expect(shelf).toBeVisible();
      await page.emulateMedia({ reducedMotion: "reduce" });
      await pressKeys(page, ".");
      await expectRest(page, "mark");
      await oneFrame(page);
      const reducedTarget = await boxOf(leafBtn(page));
      expectNear((await reading()).x, reducedTarget.x + reducedTarget.width / 2, 0.5);
      expect(
        await panel(page).evaluate((el) => el.getAnimations({ subtree: true }).length),
      ).toBe(0);
    } finally {
      await cdp.detach().catch(() => {});
    }
  });
}

test("folded Leaf keeps its badge and resting contour through motion", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(QUESTION_PAGE)).url);
  await writeField(
    field(page),
    "A tall draft\nwith several\nlines to keep\nwhile the panel\nfolds away.",
  );
  for (let i = 0; i < 4; i += 1) {
    await pressKeys(page, "Tab");
    if (await leafBtn(page).evaluate((n) => n === document.activeElement)) break;
  }
  await expect(leafBtn(page)).toBeFocused();
  await putPreviewAway(page);
  await settled(page);

  const attachment = () =>
    page.locator(".lf-fp-badge").evaluate((badge) => {
      const mark = document.querySelector(".lf-fp-icon")!.getBoundingClientRect();
      const count = badge.getBoundingClientRect();
      return { x: count.right - mark.right, y: count.top - mark.top };
    });
  const expectAttached = async (offset: { x: number; y: number }) => {
    const now = await attachment();
    expectNear(now.x, offset.x, 0.25);
    expectNear(now.y, offset.y, 0.25);
  };

  const cdp = await holdPageMotion(page);
  try {
    await pressKeys(page, ".");
    await expect(page.locator(".lf-fp-badge")).toHaveText("2");
    await seekPanelFrac(page, 0.2, true);
    const offset = await attachment();
    const first = (await boxOf(leafBtn(page))).x;
    const [surface, leaf] = [
      await boxOf(page.locator(".lf-fp-card")),
      await boxOf(leafBtn(page)),
    ];
    expect(leaf.x).toBeGreaterThanOrEqual(surface.x - 0.5);
    expect(leaf.y).toBeGreaterThanOrEqual(surface.y - 0.5);
    expect(leaf.x + leaf.width).toBeLessThanOrEqual(surface.x + surface.width + 0.5);
    expect(leaf.y + leaf.height).toBeLessThanOrEqual(surface.y + surface.height + 0.5);

    await seekPanelFrac(page, 0.8, true);
    await expectAttached(offset);
    expect((await boxOf(leafBtn(page))).x).toBeGreaterThan(first);

    await pressKeys(page, "Enter");
    await seekPanelFrac(page, 0.3, true);
    await pressKeys(page, ".");
    await seekPanelFrac(page, 0.2, true);
    await expectAttached(offset);

    await seekPanelFrac(page, 1 - 1e-4, true);
    await expectAttached(offset);
    const clip = await boxOf(leafBtn(page));
    const before = await page.screenshot({ clip });
    await finishPanelTransitions(page);
    const after = await page.screenshot({ clip });
    expect(await furthestApart(page, before, after)).toBeLessThanOrEqual(8);
  } finally {
    await cdp.detach().catch(() => {});
  }
});

test("pointer and keyboard folds paint the Leaf mark centered inside its focus ring", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(leafPage("fold", '<h1 id="title">Fold</h1>'))).url);
  const colors = await readMarkColors(leafBtn(page));

  for (const [route, action] of [
    ["keyboard", "."],
    ["keyboard", "."],
    ["pointer", ".lf-fp-minimize"],
  ] as const) {
    const rested = await panel(page).getAttribute("data-lf-rest");
    if (action === ".lf-fp-minimize") {
      const card = await boxOf(page.locator(".lf-fp-card"));
      await page.mouse.move(card.x + 20, card.y + card.height - 6);
    }
    if (route === "keyboard" && rested === "row") {
      await field(page).click();
      await pressKeys(page, "Tab", "Tab");
      await expect(leafBtn(page)).toBeFocused();
      colors.ring = (await readMarkColors(leafBtn(page))).ring;
    }
    if (route === "keyboard") await pressKeys(page, action);
    else await page.locator(action).click();
    await settled(page);
    await expect(leafBtn(page)).toBeFocused();
    await expect(panel(page)).toHaveAttribute(
      "data-lf-rest",
      rested === "row" ? "mark" : "row",
    );

    const box = await boxOf(leafBtn(page));
    const shot = await decodePngRgba(page, await page.screenshot());
    const scale = shot.width / page.viewportSize()!.width;
    const mark = inkBoxInRegion(shot, box, colors.mark, 4, scale);
    expect(mark).not.toBeNull();
    const mc = [(mark![0] + mark![2]) / 2, (mark![1] + mark![3]) / 2] as const;
    expectNear(mc[0], box.x + box.width / 2, 2);
    expectNear(mc[1], box.y + box.height / 2, 2);
    if (route === "keyboard") {
      const ring = inkBoxInRegion(shot, box, colors.ring, -8, scale);
      expect(ring).not.toBeNull();
      expect(ring![0]).toBeLessThanOrEqual(mark![0]);
      expect(mark![2]).toBeLessThanOrEqual(ring![2]);
      expect(ring![1]).toBeLessThanOrEqual(mark![1]);
      expect(mark![3]).toBeLessThanOrEqual(ring![3]);
      expectNear(mc[0], (ring![0] + ring![2]) / 2, 2);
      expectNear(mc[1], (ring![1] + ring![3]) / 2, 2);
    }
  }
});

test("panel height motion keeps row, controls, reply outlet, and header unclipped across send, switch, and close", async ({
  page,
  serve,
}) => {
  await test.step("tab switching, bare comment send, and reply unfold stay unclipped from frame 0 to rest", async () => {
    await floating(page, (await serve(LONG_PAGE, { comments: 6 })).url);
    await resized(page, 1280, 800);
    const cardLoc = page.locator(".lf-fp-card");

    await openThreads(page);
    await expect(viewOf(page, "threads")).toBeVisible();
    await rendered(page);
    const [tabsBefore] = await rects(page, ".lf-fp-controls");
    await holdMotion(page);
    await (await panelTab(page, "Menu")).click();
    await expect(viewOf(page, "menu")).toBeVisible();
    await pausePanelTransitions(page);
    for (const ms of [0, 50, 120]) {
      await seekPanelMs(page, ms);
      const [card, row, ctrl] = await rects(
        page,
        ".lf-fp-card",
        ".lf-fp-row",
        ".lf-fp-controls",
      );
      expect(ctrl!.top).toBeGreaterThanOrEqual(card!.top - 1);
      expect(ctrl!.bottom).toBeLessThanOrEqual(row!.top + 1);
      expectNear(ctrl!.top, tabsBefore!.top, 1.5);
    }
    await finishPanelTransitions(page);
    await pressKeys(page, "Escape");
    await expect(page.locator(".lf-fp-view")).toHaveCount(0);

    await field(page).click();
    await writeField(field(page), "Opening a page thread from the panel bar.");
    await rendered(page);
    const bareBefore = (await boxOf(cardLoc)).height;
    await holdMotion(page);
    await sending(page, "bare page comment", () => pressKeys(page, "Enter"));
    await expect(page.locator(".lf-floating-panel .lf-msg")).toHaveCount(1);
    await pausePanelTransitions(page);
    for (const ms of [0, 50]) {
      await seekPanelMs(page, ms);
      const [card, row] = await rects(page, ".lf-fp-card", ".lf-fp-row");
      expect(row!.bottom).toBeLessThanOrEqual(card!.bottom + 1);
      if (ms === 0) expectNear(card!.height, bareBefore, 1);
    }
    await finishPanelTransitions(page);
    const [cardAfter, headAfter] = await rects(page, ".lf-fp-card", ".lf-fp-head");
    expect(cardAfter!.height).toBeGreaterThan(bareBefore + 10);
    expect(headAfter!.top).toBeGreaterThanOrEqual(cardAfter!.top - 1);

    await field(page).click();
    await writeField(field(page), "Second turn unfolding below turn one.");
    await rendered(page);
    const replyBefore = (await boxOf(cardLoc)).height;
    await holdMotion(page);
    await sending(page, "panel reply", () => pressKeys(page, "Enter"));
    await expect(page.locator(".lf-floating-panel .lf-msg")).toHaveCount(2);
    await expect(page.locator(".lf-floating-panel .lf-msg").nth(1)).toHaveAttribute(
      "data-lf-append-tail",
    );
    for (const ms of [0, 50]) {
      await seekPanelMs(page, ms);
      const [card, viewR, head, row] = await rects(
        page,
        ".lf-fp-card",
        '.lf-fp-view[data-lf-route="thread"]',
        ".lf-fp-head",
        ".lf-fp-row",
      );
      const [m0, m1, borderImage] = await page.evaluate(() => {
        const ms2 = document.querySelectorAll(".lf-floating-panel .lf-msg");
        return [
          ms2[0]!.getBoundingClientRect().toJSON(),
          ms2[1]!.getBoundingClientRect().toJSON(),
          getComputedStyle(ms2[1]!).borderImageSource,
        ] as const;
      });
      expect(head!.top).toBeGreaterThanOrEqual(card!.top - 1);
      expect(m0.top).toBeGreaterThanOrEqual(head!.bottom - 1);
      expect(row!.bottom).toBeLessThanOrEqual(card!.bottom + 1);
      expect(borderImage).toBe("none");
      // The message comes out from under the one above, with no gap between them.
      expect(m1.top).toBeLessThanOrEqual(m0.bottom + 0.5);
      expectNear(m1.bottom, viewR!.bottom, 0.5);
      if (ms === 0) expectNear(card!.height, replyBefore, 1);
    }
    await finishPanelTransitions(page);
    const msgs = page.locator(".lf-floating-panel .lf-msg");
    const [m0, m1, vw] = [
      await boxOf(msgs.nth(0)),
      await boxOf(msgs.nth(1)),
      await boxOf(viewOf(page, "thread")),
    ];
    expectNear(m1.y, m0.y + m0.height, 0.5);
    expectNear(m1.y + m1.height, vw.y + vw.height, 0.5);
    expect((await boxOf(cardLoc)).height).toBeGreaterThan(replyBefore + 30);

    await writeField(field(page), "And the mobile cohort too.\nAnd the weekend shift.");
    await rendered(page);
    const preMultiH = (await boxOf(cardLoc)).height;
    await holdMotion(page);
    await sending(page, "multi-line reply", () =>
      pressKeys(page, "ControlOrMeta+Enter"),
    );
    await expect(msgs).toHaveCount(3);
    await expect(msgs.nth(2)).toHaveAttribute("data-lf-append-tail");
    const replied = await page.evaluate(() => {
      const card = document.querySelector(".lf-fp-card")!;
      const held = (window as EditorRootsWindow).__lfHeld ?? [];
      const cardAnim = held.some(
        (a) =>
          (a.effect as KeyframeEffect | null)?.target === card &&
          (a.effect as KeyframeEffect).getKeyframes().some((k) => "height" in k),
      );
      held.forEach((a) => {
        a.pause();
        a.currentTime = 0;
      });
      const start = card.getBoundingClientRect().height;
      [...held].forEach((a) => {
        if (a.playState !== "idle") a.finish();
      });
      return { cardAnim, start, end: card.getBoundingClientRect().height };
    });
    expect(replied.cardAnim).toBe(false);
    expectNear(replied.start, preMultiH, 1);
    expect(replied.end).toBeGreaterThan(replied.start + 10);
    await finishPanelTransitions(page);

    const measureRow = () => rects(page, ".lf-fp-card", ".lf-fp-row", ".lf-fp-icon");
    const stood = await measureRow();
    await holdMotion(page);
    await headOf(page, ".lf-fp-close").click();
    await pausePanelTransitions(page);
    const expectPinned = (now: Awaited<ReturnType<typeof measureRow>>) => {
      expectNear(now[1]!.top, stood[1]!.top, 1);
      expectNear(now[2]!.top, stood[2]!.top, 1);
    };
    expectPinned(await measureRow());
    await seekPanelFrac(page, 0.5);
    const mid = await measureRow();
    expect(mid[0]!.top).toBeGreaterThan(stood[0]!.top + 5);
    expectPinned(mid);
    await finishPanelTransitions(page);
    expectPinned(await measureRow());
  });

  await test.step("multi-line bare comment seats reply outlet in place from frame 0 to rest", async () => {
    await floating(page, (await serve(LONG_PAGE)).url);
    await field(page).click();
    await typeLines(page, "A comment", "that opens", "its thread");
    await settled(page);
    await holdMotion(page);
    await pressKeys(page, "Enter");
    await pausePanelTransitions(page);
    const readSeat = () =>
      page
        .locator(".lf-fp-reply-outlet")
        .evaluate((el) => [
          el.getBoundingClientRect().top,
          getComputedStyle(el).clipPath,
        ]);
    const first = await readSeat();
    await finishPanelTransitions(page);
    expect(first).toEqual(await readSeat());
  });

  await test.step("sending into a capped full thread view keeps box top and title steady", async () => {
    const served = await serve(LONG_PAGE);
    const root = await appendComment(served, "Is the window long enough?");
    for (let turn = 0; turn < 8; turn += 1) {
      const text = `Turn ${turn}. ${"Forty-eight hours covers the first cohort. ".repeat(6)}`;
      if (turn % 2 === 0) await appendAgentReply(served, root, text);
      else await appendUserReply(served, root, text);
    }
    await floating(page, served.url);
    await fromBody(page, "t");
    const view = viewOf(page, "thread");
    await expect(view).toBeVisible();
    expect(await view.evaluate((b) => b.scrollHeight > b.clientHeight + 100)).toBe(
      true,
    );
    await writeField(field(page), "And the mobile cohort too.\nAnd the weekend shift.");
    await settled(page);
    const [stoodCard, stoodTitle] = await rects(page, ".lf-fp-card", ".lf-fp-title");
    const count = await view.locator(".lf-msg").count();
    await sending(page, "the reply", () => pressKeys(page, "ControlOrMeta+Enter"));
    await expect(view.locator(".lf-msg")).toHaveCount(count + 1);
    await settled(page);
    const [afterCard, afterTitle] = await rects(page, ".lf-fp-card", ".lf-fp-title");
    expectNear(afterCard!.top, stoodCard!.top, 1);
    expectNear(afterTitle!.top, stoodTitle!.top, 1);
  });
});

test("More room and Less room carry shelf, focus ring, unclipped short lines, and long draft scroll", async ({
  browser,
  serve,
}) => {
  await test.step("More/Less room carries attachment shelf with top edge and Backspace lands without tween", async () => {
    const served = await serve(LONG_PAGE);
    const page = await openWithScript(browser, served.url, EDITOR_ROOTS);
    await field(page).click();
    await typeLines(page, "A first line", "second", "third", "fourth");
    await pasteImage(field(page), solidPng(40, 30, [255, 128, 64]));
    const [cardLoc, expand, shelf] = [
      page.locator(".lf-fp-card"),
      page.locator(".lf-fp-expand"),
      page.locator(".lf-fp-box .lf-compose-media-item"),
    ];
    await expect(shelf).toHaveCount(1);
    await expect(shelf.locator("img")).toHaveJSProperty("complete", true);
    await waitTwoFrames(page);
    await settled(page);

    const readDrawn = () =>
      page.evaluate(() => {
        const edge = document.querySelector(".lf-fp-card")!.getBoundingClientRect().top;
        const tile = document
          .querySelector(".lf-fp-box .lf-compose-media-item")!
          .getBoundingClientRect().top;
        const host = document.querySelector(".lf-fp-field leaf-text")!;
        const words = (window as EditorRootsWindow)
          .editorRoots!.get(host)!
          .querySelector(".cm-line")!
          .getBoundingClientRect().top;
        return { edge, shelf: tile, words };
      });
    const expectGaps = (
      s: { edge: number; shelf: number; words: number },
      r: readonly [number, number],
    ) => {
      expectNear(s.shelf - s.edge, r[0], 1);
      expectNear(s.words - s.edge, r[1], 1);
    };
    const init = await readDrawn();
    const resting = [init.shelf - init.edge, init.words - init.edge] as const;

    await expand.click();
    await settled(page);
    const card = await boxOf(cardLoc);
    const stood = await readDrawn();
    await holdMotion(page);
    await expand.click();
    await pausePanelTransitions(page);
    const first = await readDrawn();
    expectNear(first.edge, stood.edge, 1);
    expectNear(first.shelf, stood.shelf, 1);
    expectNear(first.words, stood.words, 1);

    await seekPanelFrac(page, 0.5);
    const mid = await readDrawn();
    expect(mid.edge).toBeGreaterThan(stood.edge + 1);
    expectGaps(mid, resting);
    await finishPanelTransitions(page);
    expect((await boxOf(cardLoc)).height).toBeLessThan(card.height - 15);
    expectGaps(await readDrawn(), resting);

    await field(page).click();
    await pressKeys(page, "Shift+Enter");
    await settled(page);
    const beforeBs = (await boxOf(cardLoc)).height;
    await pressKeys(page, "Backspace");
    await page.waitForFunction(
      (h: number) =>
        document.querySelector(".lf-fp-card")!.getBoundingClientRect().height < h - 10,
      beforeBs,
    );
    expect(await hasCssHeightTransition(page)).toBe(false);
    expectGaps(await readDrawn(), resting);
  });

  await test.step("field focus ring survives leaving and returning mid-tween, and typing/Backspace/menu search land without tween", async () => {
    const served = await serve(LONG_PAGE);
    const page = await openWithScript(browser, served.url, EDITOR_ROOTS);
    await field(page).click();
    await typeLines(
      page,
      "The first line of a draft",
      "and its second line",
      "and its third",
    );
    await settled(page);
    const [cardLoc, fieldBox, expand] = [
      page.locator(".lf-fp-card"),
      page.locator(".lf-fp-field"),
      page.locator(".lf-fp-expand"),
    ];

    const belowEdge = () =>
      page.evaluate(() => {
        const edge = document.querySelector(".lf-fp-card")!.getBoundingClientRect().top;
        const host = document.querySelector(".lf-fp-field leaf-text")!;
        const words = (window as EditorRootsWindow)
          .editorRoots!.get(host)!
          .querySelector(".cm-line")!;
        const mark = document.querySelector(".lf-fp-expand")!;
        return {
          words: words.getBoundingClientRect().top - edge,
          mark: mark.getBoundingClientRect().top - edge,
          offered: getComputedStyle(mark).visibility === "visible",
        };
      });

    const three = await belowEdge();
    expect(three.offered).toBe(false);
    const top = (await boxOf(fieldBox)).y;
    await pressKeys(page, "Shift+Enter");
    await page.waitForFunction(
      (y: number) =>
        document.querySelector(".lf-fp-field")!.getBoundingClientRect().top < y - 10,
      top,
    );
    await oneFrame(page);
    expect(await hasCssHeightTransition(page)).toBe(false);
    const four = await belowEdge();
    expectNear(four.words, three.words, 1);
    expectNear(four.mark, three.mark, 1);
    await settled(page);
    expect((await belowEdge()).offered).toBe(true);

    const fourTop = (await boxOf(fieldBox)).y;
    await pressKeys(page, "Backspace");
    await page.waitForFunction(
      (y: number) =>
        document.querySelector(".lf-fp-field")!.getBoundingClientRect().top > y + 10,
      fourTop,
    );
    await oneFrame(page);
    expect(await hasCssHeightTransition(page)).toBe(false);
    const backThree = await belowEdge();
    expectNear(backThree.words, three.words, 1);
    expectNear(backThree.mark, three.mark, 1);
    expect(backThree.offered).toBe(false);
    await settled(page);
    const rest = await belowEdge();
    expectNear(rest.words, three.words, 1);
    expectNear(rest.mark, three.mark, 1);
    expect(rest.offered).toBe(false);

    // Menu search shrinks in one frame without tween.
    await panelMenu(page);
    await settled(page);
    const search = page.locator("input.lf-fp-search");
    await expect(search).toBeVisible();
    await search.click();
    const beforeSearch = (await boxOf(cardLoc)).height;
    await page.keyboard.type("z");
    await page.waitForFunction(
      (h: number) =>
        document.querySelector(".lf-fp-card")!.getBoundingClientRect().height < h - 20,
      beforeSearch,
    );
    expect(await hasCssHeightTransition(page)).toBe(false);
    await settled(page);
    await pressKeys(page, "Escape", "Escape");

    // Mid-tween focus ring and unclipped short lines + send hides mark with zero exit transition.
    await field(page).click();
    await pressKeys(page, "Shift+Enter");
    await page.keyboard.type("Line 4");
    await settled(page);
    const ringColor = () =>
      fieldBox.evaluate((n) => getComputedStyle(n, "::after").outlineColor);
    const ringContent = () =>
      fieldBox.evaluate((n) => getComputedStyle(n, "::after").content);
    await pressKeys(page, "Tab", "Shift+Tab");
    await expect(field(page)).toBeFocused();
    const worn = await ringColor();
    expect(await ringContent()).not.toBe("none");
    expect(worn).not.toBe("rgba(0, 0, 0, 0)");

    await holdMotion(page);
    await expand.click();
    await pausePanelTransitions(page);
    const frame = await page.evaluate(() => {
      const host = document.querySelector(".lf-fp-field leaf-text")!;
      const root = (window as EditorRootsWindow).editorRoots!.get(host)!;
      const inner = root.querySelector(".lf-field")!;
      const lines = [...root.querySelectorAll(".cm-line")];
      const margin = Number.parseFloat(getComputedStyle(inner).overflowClipMargin) || 0;
      return {
        lineCount: lines.length,
        lastLineBottom: lines.at(-1)!.getBoundingClientRect().bottom,
        overflowBottom: inner.getBoundingClientRect().bottom + margin,
      };
    });
    expect(frame.lineCount).toBe(4);
    expect(frame.lastLineBottom).toBeLessThanOrEqual(frame.overflowBottom + 0.5);

    await leafBtn(page).focus();
    await expect(field(page)).not.toBeFocused();
    expect(await ringContent()).toBe("none");
    await pressKeys(page, "c");
    await expect(field(page)).toBeFocused();
    expect(await ringColor()).toBe(worn);
    await finishPanelTransitions(page);
    expect(await ringColor()).toBe(worn);

    await expand.hover();
    await expect(expand).toHaveCSS("opacity", "1");
    await field(page).focus();
    await holdMotion(page);
    await pressKeys(page, "Enter");
    await pausePanelTransitions(page);
    expect(
      await page.evaluate(() => {
        const el = document.querySelector(".lf-fp-expand")!;
        return {
          visibility: getComputedStyle(el).visibility,
          transitions: el.getAnimations().filter((a) => a instanceof CSSTransition)
            .length,
        };
      }),
    ).toEqual({ visibility: "hidden", transitions: 0 });
    await finishPanelTransitions(page);
  });

  await test.step("Less room over a tall scrolled draft keeps end in view on every frame", async () => {
    const served = await serve(LONG_PAGE);
    const page = await floating(await browser.newPage(), served.url);
    await field(page).click();
    await page.keyboard.type("Line 1");
    while (!(await field(page).evaluate((b) => b.scrollTop > 100))) {
      await pressKeys(page, "Shift+Enter");
      await page.keyboard.type("Another line");
    }
    await settled(page);
    const expand = page.locator(".lf-fp-expand");
    await expand.click();
    await settled(page);
    expect(await field(page).evaluate((b) => b.scrollTop)).toBe(0);
    await page.evaluate(() => {
      const win = window as Window & { landed?: number; hidden?: number };
      const p = document.querySelector(".lf-floating-panel")!;
      const box = p.querySelector(".lf-fp-field leaf-text")!;
      new MutationObserver(() => {
        if (!p.hasAttribute("data-lf-expand-motion")) win.landed = box.scrollTop;
      }).observe(p, { attributeFilter: ["data-lf-expand-motion"] });
      win.hidden = 0;
      new ResizeObserver(() => {
        win.hidden = Math.max(
          win.hidden!,
          box.scrollHeight - box.clientHeight - box.scrollTop,
        );
      }).observe(box);
    });
    await expand.click();
    await settled(page);
    const res = await page.evaluate(() => {
      const win = window as Window & { landed?: number; hidden?: number };
      return {
        hidden: win.hidden ?? 999,
        landed: win.landed ?? 0,
        scrollTop: document.querySelector(".lf-fp-field leaf-text")!.scrollTop,
      };
    });
    expect(res.hidden).toBeLessThanOrEqual(1);
    expect(res.landed).toBeGreaterThan(90);
    expect(res.scrollTop).toBeGreaterThan(90);

    // A picture pasted while the field grows leaves it holding the whole draft.
    await holdMotion(page);
    await expand.click();
    await pausePanelTransitions(page);
    await pasteImage(field(page), solidPng(40, 30, [255, 128, 64]));
    await finishPanelTransitions(page);
    expect(await field(page).evaluate((b) => b.scrollHeight - b.clientHeight)).toBe(0);
  });
});

test("a long draft offers more room at a press, and a view open over it takes the corner", async ({
  page,
  serve,
}) => {
  await floating(page, (await serve(LONG_PAGE)).url);
  const expand = page.locator(".lf-fp-expand");
  const close = page.locator(".lf-fp-controls .lf-fp-close");
  const words = "A line of words long enough to wrap in the panel's field, ".repeat(2);
  await field(page).click();
  await page.keyboard.insertText(words);
  await expect(expand).toBeHidden();
  const [narrow, slot] = [await boxOf(panel(page)), await boxOf(field(page))];
  await page.keyboard.insertText(words);
  await expect(expand).toBeVisible();
  const before = await boxOf(field(page));
  expect(before.width).toBe(slot.width);
  await page.mouse.move(5, 5);
  await expect(expand).toHaveCSS("opacity", "0");
  await field(page).hover();
  await expect(expand).toHaveCSS("opacity", "1");

  /** With Threads open, its Close ends the controls and the field reaches the icon. */
  const openThreadsOverDraft = async () => {
    await pressKeys(page, "Escape", "g", "Shift+T");
    await expect(viewOf(page, "threads")).toBeVisible();
    await expect(expand).toBeHidden();
    await expect(close).toBeVisible();
    await settled(page);
    const [icon, box] = [
      await boxOf(leafBtn(page)),
      await boxOf(page.locator(".lf-fp-field")),
    ];
    expect(icon.x - (box.x + box.width)).toBeLessThan(12);
    await close.click();
    await expect(viewOf(page, "threads")).toBeHidden();
    await field(page).click();
  };
  await openThreadsOverDraft();
  await expect(expand).toHaveAccessibleName("Widen panel");
  await expand.click();
  await expect(expand).toHaveAccessibleName("Narrow panel");
  await expect(field(page)).toBeFocused();
  await settled(page);
  expect((await boxOf(panel(page))).width).toBeGreaterThan(narrow.width + 100);
  // Wider, the draft keeps at least the height it had, short of a third of the window.
  const { height } = await boxOf(field(page));
  expect(height).toBeGreaterThanOrEqual(before.height - 1);
  expect(height).toBeLessThan(page.viewportSize()!.height / 3);
  await openThreadsOverDraft();

  await pressKeys(page, "ControlOrMeta+a", "Backspace");
  await expect(expand).toBeHidden();
  await settled(page);
  expectNear((await boxOf(panel(page))).width, narrow.width, 1);
});

/** Open the first of two threads in the panel, with what a test of its width reads. */
async function openWidening(page: Page, serve: ServeFixture) {
  const served = await serve(LONG_PAGE);
  await appendComment(served, "First thread with a table to read.", {
    anchor: { element: "p0" },
  });
  await appendComment(served, "Second thread in the queue.");
  await floating(page, served.url);
  await resized(page, 1280, 800);
  await threadsInPanel.call("choose", page);
  const [threads, view] = [viewOf(page, "threads"), viewOf(page, "thread")];
  const openFirst = async () => {
    await threads.locator(".lf-fp-thread").first().click();
    await expect(view).toBeVisible();
  };
  await openThreads(page);
  await openFirst();
  await settled(page);
  return {
    threads,
    view,
    openFirst,
    head: page.locator(".lf-fp-head-expand"),
    row: page.locator(".lf-fp-expand"),
    close: headOf(page, ".lf-fp-close"),
    back: headOf(page, ".lf-fp-back"),
    expectWide: async (wide: boolean) => {
      await settled(page);
      await expect(page.locator(".lf-floating-panel[data-lf-expanded]")).toHaveCount(
        wide ? 1 : 0,
      );
    },
  };
}

test("a thread widens from its head without its reply growing, and stays wide as the user works on", async ({
  page,
  serve,
}) => {
  const { threads, view, openFirst, head, row, back, expectWide } = await openWidening(
    page,
    serve,
  );
  const width = async () => (await boxOf(panel(page))).width;
  await expect(row).toBeHidden();
  const [narrow, reply] = [await width(), await boxOf(field(page))];
  await field(page).click();
  await head.click();
  await expectWide(true);
  await expect(field(page)).toBeFocused();
  expect(await width()).toBeGreaterThan(narrow + 200);
  expectNear((await boxOf(field(page))).height, reply.height, 1);
  await head.click();
  await expectWide(false);
  expectNear(await width(), narrow, 1);

  await head.click();
  await field(page).click();
  await typeLines(page, "one", "two", "three", "four", "five");
  await expect(row).toBeHidden();
  await sending(page, "the reply", () => pressKeys(page, "Enter"));
  await expectWide(true);
  await sending(page, "the resolve", () => headOf(page, ".lf-resolve").click());
  await expect(view).toBeVisible();
  await expectWide(true);
  await back.click();
  await expect(threads).toBeVisible();
  await expectWide(false);
  await openFirst();
  await expectWide(true);
  await resized(page, 390, 800);
  await expect(head).toBeVisible();
  await head.click();
  await expectWide(false);
});

test("a thread opens narrow after the panel closes, apart from a draft's own room", async ({
  page,
  serve,
}) => {
  const { threads, view, openFirst, head, row, close, back, expectWide } =
    await openWidening(page, serve);
  await head.click();
  await expectWide(true);
  for (const [way, leave] of Object.entries({
    "the page's field": async () => {
      await back.click();
      await field(page).click();
      await expect(threads).toHaveCount(0);
      await pressKeys(page, "Escape");
    },
    Close: () => close.click(),
    c: async () => {
      await back.click();
      await expect(threads).toBeVisible();
      await pressKeys(page, "c");
      await expect(threads).toHaveCount(0);
      await pressKeys(page, "Escape");
    },
  })) {
    await test.step(way, async () => {
      await leave();
      await expect(page.locator(".lf-fp-view")).toHaveCount(0);
      await expectWide(false);
      await fromBody(page, "g", "Shift+T");
      await openFirst();
      await expectWide(false);
      await head.click();
      await expectWide(true);
    });
  }

  await close.click();
  await field(page).click();
  await typeLines(page, "a", "b", "c", "d", "e");
  await row.click();
  await expectWide(true);
  await pressKeys(page, "Escape", "t");
  await expect(view).toBeVisible();
  await expectWide(false);
  await close.click();
  await expectWide(true);
});

test.describe("motion of each painted part", () => {
  test.use({ watchShifts: false });

  for (const name of ["card", "comment", "panel"] as const) {
    test(
      `a line removed among the ${name}'s words lands them all in one frame`,
      { tag: name === "card" ? "@firefox" : [] },
      async ({ browser, serve }) => {
        const served = await serve(LOW_PASSAGE_PAGE, {
          events: [LONG_THREAD_ROOT],
        });
        const page = await openRecorded(browser, served.url);
        const box = await openFloatingBox(page, name);
        const overflow = () => box.evaluate((b) => b.scrollHeight - b.clientHeight);

        /** Add a line, then take it away with any motion that starts held still. */
        const removal = async (scrolled = false) => {
          await boxAtRest(page, name);
          const { frames, marks } = await recordMotion(page, name, async (mark) => {
            if (!scrolled) await mark();
            await pressKeys(page, "Shift+Enter");
            await boxAtRest(page, name);
            if (scrolled) {
              // The line that takes the field to its cap goes unjudged: the field draws
              // the words after it a frame before its scroll takes them back up.
              expect(await overflow()).toBeGreaterThan(0);
              await box.evaluate((b) => {
                b.scrollTop = b.scrollHeight;
              });
              await rendered(page);
            }
            await holdMotion(page);
            await mark();
            await pressKeys(page, "Backspace");
            await rendered(page);
            await framesDrawn(page, 3);
            expect(
              await page.evaluate(() => (window as EditorRootsWindow).__lfHeld!.length),
            ).toBe(0);
            await finishPanelTransitions(page);
          });
          if (scrolled) expect(await overflow()).toBeLessThanOrEqual(0);
          expectOneWay(frames, marks);
          const { stood, after } = aroundLast(frames, marks);
          const [first, last] = [after[0]!.parts, after.at(-1)!.parts];
          const words = Object.keys(stood.parts).filter(
            (part) => part.startsWith("words") && part in first,
          );
          const apart = (one: typeof first, other: typeof first) =>
            words.filter((part) => Math.abs(one[part]! - other[part]!) > SLACK);
          expect(apart(last, stood.parts), "the line moved no words").not.toEqual([]);
          expect(apart(last, first)).toEqual([]);
        };

        await writeField(
          box,
          "waits waits while while\nwaits\nwaits waits while\nwaits",
        );
        // Where the change ends inside a line, then where it ends at a line's start.
        for (const key of ["ControlOrMeta+Home", "ArrowDown", "End"])
          await pressKeys(page, key);
        await removal();
        for (const key of ["ArrowDown", "Home"]) await pressKeys(page, key);
        await removal();
        // Only the panel's field has a cap short of the window's edge. Fill it to a line
        // short of its cap, so the added line starts it scrolling and the removal ends it.
        if (name !== "panel") return;
        await pressKeys(page, "ControlOrMeta+End");
        while ((await overflow()) <= 0) {
          await pressKeys(page, "Shift+Enter");
          await page.keyboard.insertText("waits");
        }
        for (const key of [
          "Shift+Home",
          "Backspace",
          "Backspace",
          "ArrowUp",
          "ArrowUp",
        ])
          await pressKeys(page, key);
        await pressKeys(page, "End");
        await removal(true);
      },
    );
  }

  for (const [name, label] of [
    ["uncapped", "in a short thread"],
    ["capped", "in a thread at its cap"],
    ["more-room", "in a widened thread"],
    ["late-start", "whose motion starts late"],
    ["card", "from the margin card"],
  ] as const) {
    test(
      `a reply sent ${label} moves every part one way`,
      { tag: name === "card" ? "@firefox" : [] },
      async ({ browser, serve }) => {
        const boxName = name === "card" ? "card" : "panel";
        const { anchor: _, ...pageThread } = LONG_THREAD_ROOT;
        const root = name === "card" ? LONG_THREAD_ROOT : pageThread;
        const served = await serve(LOW_PASSAGE_PAGE, {
          events: name === "capped" ? longThread(root, 9) : [root],
        });
        const page = await openRecorded(browser, served.url, {}, LATE_START);
        const expand = page.locator(".lf-fp-head-expand");
        let reply: Locator;
        if (boxName === "card") {
          await page
            .locator("#open")
            .evaluate((n) =>
              n.scrollIntoView({ block: "center", behavior: "instant" }),
            );
          await scrollSettled(page);
          reply = await openFloatingBox(page, "card");
        } else {
          await openThreads(page);
          await page.locator(".lf-fp-thread").first().click();
          await expect(viewOf(page, "thread")).toBeVisible();
          await settled(page);
          if (name === "more-room") {
            await expand.click();
            await settled(page);
          }
          reply = field(page);
          await reply.click();
        }
        // The widened box collapses from seven lines to one as its trimmed reply goes.
        await writeField(
          reply,
          name === "more-room"
            ? "Short reply from expanded view.\n\n\n\n\n\n"
            : "First reply line.\nSecond reply line.\nThird reply line.",
        );
        await boxAtRest(page, boxName);

        let held: [number, number] | null = null;
        const { frames, marks } = await recordMotion(page, boxName, async (mark) => {
          await mark();
          if (name === "late-start")
            await page.evaluate(() => {
              (window as unknown as LateWindow).__lfLate.on = true;
            });
          await sending(page, "the reply", () =>
            pressKeys(page, "ControlOrMeta+Enter"),
          );
          if (name === "late-start") {
            await page.waitForFunction(() =>
              (window as unknown as LateWindow).__lfLate.drawnHeld(),
            );
            held = await page.evaluate(() =>
              (window as unknown as LateWindow).__lfLate.release(),
            );
          }
        });
        expectOneWay(frames, marks);
        const { stood, after } = aroundLast(frames, marks);
        const top = (frame: MotionFrame) => frame.parts["outline top"]!;
        const topMoved = (some: readonly MotionFrame[]) =>
          some.map(top).filter((at) => Math.abs(at - top(stood)) > SLACK);

        if (name === "late-start") {
          // A frame drawn before a motion's start shows its first keyframe, where the
          // panel stood, rather than its destination.
          const drawn = frames.slice(...held!);
          expect(drawn.length).toBeGreaterThan(0);
          expect(topMoved(drawn)).toEqual([]);
        }
        if (name === "uncapped" || name === "capped")
          expect(
            after.flatMap((f) =>
              Object.values(f.cuts).filter((c) => c.bottom >= SLACK),
            ),
          ).toEqual([]);
        if (name === "capped") expect(topMoved(after)).toEqual([]);
        if (name !== "more-room") return;

        const firstMessageCut = (some: readonly MotionFrame[]) =>
          some.flatMap((f) =>
            Object.values(f.cuts).filter(
              (c) => c.firstMsgTop !== null && c.firstMsgTop < c.viewTop - SLACK,
            ),
          );
        expect(top(after.at(-1)!)).toBeGreaterThan(top(stood) + 5);
        expect(firstMessageCut(after)).toEqual([]);

        // Narrowing wraps this draft onto another line, so the panel's top rises as its
        // side comes in, and the messages keep their place inside it.
        await reply.click();
        await writeField(
          reply,
          "A wrapped draft long enough to take an extra line once the panel narrows back to rest width.",
        );
        await settled(page);
        const narrowing = await recordMotion(page, "panel", async (mark) => {
          await mark();
          await expand.click();
        });
        expectOneWay(narrowing.frames, narrowing.marks);
        const narrowed = aroundLast(narrowing.frames, narrowing.marks);
        const [from, to] = [narrowed.stood, narrowed.after.at(-1)!];
        expect(to.parts["outline left"]).toBeGreaterThan(
          from.parts["outline left"]! + 5,
        );
        expect(top(to)).toBeLessThan(top(from) - 5);
        expect(firstMessageCut(narrowed.after)).toEqual([]);
        const insets = narrowed.after.flatMap((f) =>
          Object.values(f.cuts).flatMap((c) =>
            c.firstMsgLeft === null ? [] : [c.firstMsgLeft - f.parts["outline left"]!],
          ),
        );
        expect(Math.max(...insets) - Math.min(...insets)).toBeLessThanOrEqual(SLACK);
      },
    );
  }

  test("widening and narrowing the panel moves its edges and controls in one motion", async ({
    browser,
    serve,
  }) => {
    await expectRoomMovesTogether(browser, serve);
  });

  test(
    "widening and narrowing the panel moves its edges and controls in one motion at 2x",
    { tag: "@firefox" },
    async ({ browserName, cpuThrottle, launchOptions, serve, watchShifts }) => {
      test.skip(
        browserName !== "firefox",
        "Firefox's 2x layout, whose pixels differ from an emulated scale's",
      );
      await withLaunchedWatchedBrowser(
        () =>
          firefox.launch({
            ...launchOptions,
            firefoxUserPrefs: {
              ...launchOptions.firefoxUserPrefs,
              "layout.css.devPixelsPerPx": "2",
            },
          }),
        { watchShifts, cpuThrottle },
        (watched) => expectRoomMovesTogether(watched, serve),
      );
    },
  );
});
