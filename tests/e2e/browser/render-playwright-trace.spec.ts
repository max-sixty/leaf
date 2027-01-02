/** An external Playwright journey becomes commentable evidence in Leaf. */
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Page, Route } from "playwright/test";
import { boxOf, center } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { currentLocationRing, ringFaults, ringsDrawn } from "../harness/rings.ts";
import { runLeaf, type ServeFixture } from "../harness/serve.ts";
import {
  evaluateProbe,
  expectNear,
  expectNearObject,
  holdMatching,
  openNewPage,
  openPage,
  PREVIEW,
  previewParts,
  rendered,
  resized,
  rootOverflow,
  scrollSettled,
  tabOnto,
  told,
  waitUntilReady,
} from "../harness/waits.ts";
import {
  afterPhase,
  bookmark,
  btn,
  compared,
  expectFitted,
  imageView,
  inOptions,
  loc,
  momentRow,
  nodeTarget,
  optionsOf,
  part,
  press,
  radio,
  recorded,
  RULER,
  said,
  serveGallery,
  servePaired,
  stopTime,
  switchRadio,
  timelineOf,
  trace,
  tracePage,
  waitTreeStill,
  WORDS,
} from "./playwright-trace.ts";

const HIDDEN_STYLE =
  "<style>#tab{display:none}#show:checked~#tab{display:block}</style>";

const hiddenTrace = (serve: ServeFixture, tail = "") =>
  tracePage(
    serve,
    `<input type="checkbox" id="show"><label for="show">Show recording</label><div id="tab">${trace("journey")}</div>${tail}`,
    { head: HIDDEN_STYLE, sources: { recording: recorded() } },
  );

type DecodeWin = Window & { finishDecode?: () => void };
async function holdMediaDecode(p: Page) {
  await p.addInitScript(() => {
    const win = window as DecodeWin;
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () {
      if (!this.src.includes("/media/")) return decode.call(this);
      const d = Promise.withResolvers<void>();
      win.finishDecode = () => {
        HTMLImageElement.prototype.decode = decode;
        decode.call(this).then(d.resolve, d.reject);
      };
      return d.promise;
    };
  });
  return {
    waitHeld: () =>
      p.waitForFunction(() => Boolean((window as DecodeWin).finishDecode)),
    finish: () => p.evaluate(() => (window as DecodeWin).finishDecode!()),
  };
}

const recordingNames = (p: Page) =>
  p
    .locator("lf-trace-compare lf-trace")
    .evaluateAll((ts) => ts.map((t) => getComputedStyle(t, "::before").content));

test("trace bookmarks leave the image allocation", async ({ browser, serve }) => {
  const rec = recorded();
  const target = afterPhase(
    rec,
    rec.actions.find((a) => "after" in a.phases)!,
  );
  const marks = Array.from({ length: 5 }, (_, i) => bookmark(`Result ${i}`, target));
  const body = `${compared(trace("before", marks), trace("after", marks))}<p>End of the comparison.</p>`;
  const { served } = await tracePage(serve, body, { sources: { recording: rec } });
  const user = await openNewPage(browser, served.url, {
    viewport: { width: 1280, height: 900 },
  });
  const widget = user.locator("#before");
  const image = await boxOf(loc(widget, "image-viewport"));
  const moments = await boxOf(loc(widget, "bookmarks"));
  const stage = await boxOf(loc(widget, "stage"));
  expect(moments.y).toBeGreaterThanOrEqual(stage.y + stage.height);
  expect(image.height).toBeGreaterThan(user.viewportSize()!.height / 2);
  await loc(widget, "heading").hover();
  await user.mouse.wheel(0, 250);
  await user.waitForFunction(() => scrollY >= 200);
  await rendered(user);

  const geo = () =>
    user.evaluate(() => {
      const b = document
        .querySelector("lf-trace:not([hidden]) .lf-trace-image-viewport")!
        .getBoundingClientRect();
      return { scroll: scrollY, x: b.x, y: b.y, width: b.width, height: b.height };
    });

  const before = await geo();
  for (const label of ["After", "Before", "After"] as const) {
    const [x, y] = await center(radio(user, label));
    await user.mouse.click(x, y);
    await expect(user.locator(`#${label.toLowerCase()}`)).toBeVisible();
    await rendered(user);
    expectNearObject(await geo(), before);
  }
  await radio(user, "After").press("ArrowLeft");
  await expect(widget).toBeVisible();
  await rendered(user);
  expectNearObject(await geo(), before);
});

for (const [label, width, height] of [
  ["wide", 1280, 900],
  ["phone", 390, 600],
] as const) {
  test(`a moment brings the timeline back with the picture (${label})`, async ({
    page,
    serve,
  }) => {
    const rec = recorded();
    const imgs = [...rec.images].sort((a, b) => a.timestamp - b.timestamp);
    const moments = [...imgs, ...imgs, ...imgs]
      .slice(0, 30)
      .map((img, i) => bookmark(`Result ${i}`, part(rec, "image", img.id)));
    const { served } = await tracePage(serve, trace("one", moments), {
      sources: { recording: rec },
    });
    await openPage(page, served.url);
    await resized(page, width, height);
    const widget = page.locator("#one");
    const pressed = loc(widget, "bookmark").last();
    await pressed.evaluate((r) =>
      r.scrollIntoView({ block: "start", behavior: "instant" }),
    );
    await pressed.click();
    await scrollSettled(page);
    await expect(loc(widget, "image")).toBeInViewport({ ratio: 0.99 });
    await expect(timelineOf(widget)).toBeInViewport({ ratio: 0.99 });
    if (width < 480) await expect(pressed).toBeInViewport({ ratio: 0.99 });
  });
}

test(
  "trace moments change the picture above them on a phone",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const [rec, tall] = [recorded(), recorded()];
    for (const img of tall.images) [img.width, img.height] = [390, 844];
    const first = rec.pages[0]!;
    rec.pages.push({ ...first, id: `${first.id}-2`, pageId: "page@second" });
    const imgs = [...rec.images].sort((a, b) => a.timestamp - b.timestamp);
    const moments = [...imgs, ...imgs]
      .slice(0, 20)
      .map((img, i) => bookmark(`Result ${i}`, part(rec, "image", img.id)));
    const { served } = await tracePage(
      serve,
      trace("wide", moments, "wide") + trace("tall", moments, "tall"),
      { sources: { wide: rec, tall } },
    );
    const page = await openNewPage(browser, served.url, {
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });

    for (const name of ["wide", "tall"] as const) {
      const w = page.locator(`#${name}`);
      const picture = loc(w, "picture");
      const listed = loc(w, "bookmark-list");
      const canvas = loc(w, "image");
      const rows = loc(w, "bookmark");
      await loc(w, "images").evaluate((n) =>
        n.scrollIntoView({ block: "start", behavior: "instant" }),
      );
      await rendered(page);
      await expect(canvas).toBeInViewport({ ratio: 0.99 });
      await expect(listed).toBeInViewport({ ratio: 0.99 });
      const [canvasBox, listedBox, picBox] = await Promise.all([
        boxOf(canvas),
        boxOf(listed),
        boxOf(picture),
      ]);
      expectNear(picBox.height, canvasBox.height, 3);
      let shown = await picture.getAttribute("data-lf-item");
      expect(shown).not.toBeNull();
      for (const row of [2, 4, 0, 2]) {
        const [tx, ty] = await center(rows.nth(row));
        await page.touchscreen.tap(tx, ty);
        await expect(rows.nth(row)).toHaveAttribute("aria-current", "true");
        await expect(picture).not.toHaveAttribute("data-lf-item", shown!);
        await rendered(page);
        shown = await picture.getAttribute("data-lf-item");
        expect([await canvas.boundingBox(), await listed.boundingBox()]).toEqual([
          canvasBox,
          listedBox,
        ]);
      }
    }

    const chooser = page
      .locator("#wide")
      .getByRole("radiogroup", { name: "Recording scope" });
    await chooser.evaluate((n) => scrollBy(0, n.getBoundingClientRect().top - 400));
    await rendered(page);
    const stands = await boxOf(chooser);
    for (const name of ["Page 2", "All pages"] as const) {
      const option = radio(chooser, name);
      const [tx, ty] = await center(option);
      await page.touchscreen.tap(tx, ty);
      await expect(option).toHaveAttribute("aria-checked", "true");
      await rendered(page);
      expectNearObject(await boxOf(chooser), stands);
    }
  },
);

test(
  "a finger's tap on a recording's timeline moves to that moment",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const { served } = await tracePage(serve, trace("journey"), {
      sources: { recording: recorded() },
    });
    const page = await openNewPage(browser, served.url, {
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    // As Safari on an iPhone reports a finger's click.
    await page.evaluate(() =>
      addEventListener(
        "click",
        (event) => Object.defineProperty(event, "pointerType", { value: "mouse" }),
        true,
      ),
    );
    const widget = page.locator("#journey");
    const position = loc(widget, "position");
    await timelineOf(widget).press("Home");
    const first = (await position.textContent()) ?? "";
    const { x, y, width } = await boxOf(loc(widget, "scroller"));
    await page.touchscreen.tap(x + width - 30, y + 20);
    await expect(position).not.toHaveText(first);
  },
);

test("trace parts carry the recording and place they were drawn from", async ({
  page,
  serve,
}) => {
  const rec = recorded();
  const { served, revisions } = await tracePage(serve, trace("journey"), {
    sources: { recording: rec },
  });
  await openPage(page, served.url);
  const parts = page.locator("#journey [data-lf-projection]");

  const stamps = async (rev: string) => {
    const seen = await parts.evaluateAll((ns) =>
      ns.map((n) => {
        const d = (n as HTMLElement).dataset;
        return [d["lfItem"], d["lfIdentity"], d["lfSourceRevision"]] as const;
      }),
    );
    expect(seen.every(([k, same, at]) => k === same && at === rev)).toBe(true);
    return seen.map(([k]) => k);
  };

  const rev = revisions["recording"]!;
  expect(rev.length).toBeGreaterThan(0);
  const first = await stamps(rev);
  expect(first.length).toBeGreaterThan(0);

  rec.actions[0]!.title += " (rerun)";
  const rerun = await served.setData("recording", rec);
  await told(page);
  expect(rerun).not.toBe(rev);
  const allAtRerun = (r: string) =>
    [...document.querySelectorAll<HTMLElement>("#journey [data-lf-projection]")].every(
      (n) => n.dataset["lfSourceRevision"] === r,
    );
  await page.waitForFunction(allAtRerun, rerun);
  expect(await stamps(rerun)).toEqual(first);
});

test("trace arrows step the way the time scale runs in right-to-left text", async ({
  page,
  serve,
}) => {
  const rec = recorded();
  const setup = rec.actions.find((a) => !a.input)!;
  setup.title = `Setup.phase · ${setup.title}`;
  const reviewed = bookmark("Reviewed", part(rec, "image", rec.images.at(-1)!.id));
  const { served } = await tracePage(
    serve,
    `<div dir="rtl">${trace("journey", [reviewed])}</div>`,
    {
      sources: { recording: rec },
    },
  );
  await openPage(page, served.url);
  const widget = page.locator("#journey");
  const call = widget.locator(`.lf-trace-call-bar[data-lf-id="${setup.id}"]`);
  await expect(call).toHaveText(setup.method);
  expect((await previewParts(call)).join("").replaceAll("\u00a0", " ")).toContain(
    setup.title,
  );
  const timeline = timelineOf(widget);
  const position = loc(widget, "position");
  const playhead = loc(widget, "playhead");
  const scroller = await boxOf(loc(widget, "scroller"));
  await timeline.focus();
  await timeline.press("End");
  const last = (await position.textContent()) ?? "";
  expect(last.length).toBeGreaterThan(0);
  await timeline.press("Home");
  await expect(position).not.toHaveText(last);
  const first = (await position.textContent()) ?? "";
  const start = (await boxOf(playhead)).x;
  expect(start - scroller.x).toBeLessThan(scroller.width / 4);
  await timeline.press("ArrowRight");
  await expect(position).not.toHaveText(first);
  expect((await boxOf(playhead)).x).toBeGreaterThan(start);
  await timeline.press("ArrowLeft");
  await expect(position).toHaveText(first);
  expect((await boxOf(btn(widget, "Previous capture"))).x).toBeLessThan(
    (await boxOf(btn(widget, "Next capture"))).x,
  );
  const [numX, unitX] = await loc(widget, "moment-time").evaluate((time) => {
    const words = document
      .createTreeWalker(time, NodeFilter.SHOW_TEXT)
      .nextNode() as Text;
    return [0, words.length - 1].map((off) => {
      const r = document.createRange();
      r.setStart(words, off);
      r.setEnd(words, off + 1);
      return r.getBoundingClientRect().left;
    }) as [number, number];
  });
  expect(numX).toBeLessThan(unitX);
});

test("the key list says a recording's keys, as its buttons do, and its parts don't", async ({
  page,
  serve,
}) => {
  const { served } = await tracePage(serve, trace("journey"), {
    sources: { recording: recorded() },
  });
  await openPage(page, served.url);
  const timeline = timelineOf(page.locator("#journey"));
  await expect(timeline).toHaveAccessibleDescription("");
  await expect(
    page.getByRole("group", { name: "Captured image", exact: true }),
  ).toBeVisible();
  await timeline.focus();
  await page.keyboard.press("?");
  const listed = (name: string) =>
    page.locator(`.lf-command-reference [data-lf-command="trace.${name}"]`);
  await expect(listed("previous")).toContainText("Previous capture");
  await expect(listed("next")).toContainText("Next capture");
});

test("trace tree remembers each checkpoint's scroll and keeps a browser-opened match", async ({
  browser,
  serve,
}) => {
  const rec = recorded();
  const action = rec.actions.at(-1)!;
  const notes = Array.from(
    { length: 40 },
    (_, n) => `<p>Review note ${n} on the recording above.</p>`,
  ).join("");
  const body =
    trace("journey", [
      bookmark("Checkpoint", afterPhase(rec, action)),
      bookmark("Saved element", nodeTarget(rec, action)),
    ]) + notes;
  const { served } = await tracePage(serve, body, { sources: { recording: rec } });
  const user = await openNewPage(browser, served.url, {
    viewport: { width: 1280, height: 500 },
    reducedMotion: "reduce",
  });
  const widget = user.locator("#journey");
  const tree = loc(widget, "tree");
  const summary = tree.locator("summary");
  const timeline = timelineOf(widget);

  await momentRow(widget, "Checkpoint").click();
  await expect(loc(widget, "phase")).toHaveText("After checkpoint");
  await summary.click();
  await expect(tree).toHaveAttribute("open", "");
  await tree.hover();
  await user.mouse.wheel(0, 40);
  await user.waitForFunction(
    () => (document.querySelector("#journey details")?.scrollTop ?? 0) > 0,
  );
  await rendered(user);
  const place = await waitTreeStill(user);
  await summary.click();
  await expect(tree).not.toHaveAttribute("open", "");
  await rendered(user);

  await test.step("opens at each checkpoint's reading", async () => {
    await timeline.focus();
    await timeline.press("ArrowLeft");
    await expect(loc(tree, "note")).toContainText("Action checkpoint");
    await summary.click();
    await expect(tree).toHaveAttribute("open", "");
    await tree.hover();
    await user.mouse.wheel(0, 2000);
    await user.waitForFunction(
      (p: number) => (document.querySelector("#journey details")?.scrollTop ?? 0) > p,
      place,
    );
    await rendered(user);
    await summary.click();
    await expect(tree).not.toHaveAttribute("open", "");
    await timeline.focus();
    await timeline.press("ArrowRight");
    await expect(loc(widget, "phase")).toHaveText("After checkpoint");
    await summary.click();
    await expect(tree).toHaveAttribute("open", "");
    expectNear(await waitTreeStill(user), place, 1);
    await summary.click();
    await expect(tree).not.toHaveAttribute("open", "");
    await rendered(user);
  });

  await test.step("opened by the browser keeps its match", async () => {
    await user.getByRole("heading", { name: "Recorded evidence", level: 1 }).click();
    await rendered(user);
    expect(
      await tree.evaluate((t) => t.getBoundingClientRect().top >= innerHeight),
    ).toBe(true);
    const revealed = await loc(widget, "node")
      .last()
      .evaluate((row) => {
        row.closest("details")!.open = true;
        row.scrollIntoView({ block: "nearest" });
        const { top, bottom } = row.getBoundingClientRect();
        return [top, bottom] as const;
      });
    await waitTreeStill(user);
    const row = await user.evaluate(() => {
      const el = document.querySelector<HTMLDetailsElement>("#journey .lf-trace-tree")!;
      if (!el.open) throw new Error("the saved elements are closed");
      const { top, bottom } = [...el.querySelectorAll(".lf-trace-node")]
        .at(-1)!
        .getBoundingClientRect();
      return [top, bottom] as const;
    });
    expectNear(row[0], revealed[0], 1);
    expectNear(row[1], revealed[1], 1);
  });
});

test("saved elements open again for the tab and mark their rows", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serveGallery(serve)).url);
  const tree = page.locator(".lf-trace-tree");
  const rows = page.locator(".lf-trace-node[data-lf-item]");
  await expect(rows).toHaveCount(0);
  await tree.locator("summary").click();
  await expect(tree).toHaveAttribute("open", "");
  await expect(rows.first()).toBeVisible();
  await page.reload();
  await waitUntilReady(page);
  await expect(tree).toHaveAttribute("open", "");
  await expect(rows.first()).toBeVisible();
});

test(
  "a wide player stands as tall, and a comparison shows one recording, while its code loads",
  { tag: "@firefox" },
  async ({ browser, serve }) => {
    const rec = recorded();
    const target = afterPhase(
      rec,
      rec.actions.find((a) => "after" in a.phases)!,
    );
    const marks = Array.from({ length: 3 }, (_, i) => bookmark(`Result ${i}`, target));
    const body =
      compared(trace("before", marks), trace("after", marks)) + trace("alone");
    const { served } = await tracePage(serve, body, { sources: { recording: rec } });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const players = page.locator("lf-trace-compare, #alone");
    const busy = page.locator("lf-trace[inert][aria-busy]");
    const heights = (els: Element[]) =>
      els.map((el) => el.getBoundingClientRect().height);
    const held = await holdMatching(page, () => true, "**/widgets/lf-trace*.js");
    const taken: Route[] = [];
    let before: number[];
    try {
      await page.goto(served.url, { waitUntil: "commit" });
      taken.push(await held.next(), await held.next());
      // The page the runtime draws, past the copy of its words that stands first.
      await expect(page.locator("body > main:not([inert])")).toBeVisible();
      await expect(busy).toHaveCount(3);
      await expect(page.locator("#before")).toBeVisible();
      await expect(page.locator("#after")).toBeHidden();
      before = await players.evaluateAll(heights);
    } finally {
      for (const r of taken) await r.continue().catch(() => {});
      await held.release();
    }
    await waitUntilReady(page);
    await expect(busy).toHaveCount(0);
    const after = await players.evaluateAll(heights);
    expect(before).toHaveLength(2);
    expect(after).toHaveLength(2);
    for (let i = 0; i < 2; i += 1) expectNear(after[i]!, before[i]!, 0.5);
  },
);

test(
  "a timeline mark says its words beside it, inside the window",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const { served } = await tracePage(serve, trace("journey"), {
      sources: { recording: recorded() },
    });
    await openPage(page, served.url);
    const widget = page.locator("#journey");
    const timeline = timelineOf(widget);
    const tooltip = page.locator(PREVIEW);
    for (const [width, zoomed] of [
      [1400, false],
      [320, false],
      [320, true],
    ] as const) {
      await resized(page, width, 900);
      await timeline.scrollIntoViewIfNeeded();
      if (zoomed) {
        await inOptions(widget, () => press(widget, "Zoom in"));
        await rendered(page);
      }
      const marks = loc(timeline, "bar");
      const whole = await marks.evaluateAll((nodes) => {
        const rail = nodes[0]!.closest(".lf-trace-scroller")!.getBoundingClientRect();
        return nodes
          .map((node, at) => ({ at, box: node.getBoundingClientRect() }))
          .filter(({ box }) => box.left >= rail.left && box.right <= rail.right)
          .sort((a, b) => a.box.left - b.box.left)
          .map(({ at }) => at);
      });
      expect(whole.length).toBeGreaterThan(0);
      for (const at of [whole[0]!, whole.at(-1)!]) {
        const mark = marks.nth(at);
        await mark.hover();
        await expect(tooltip).toBeVisible();
        await expect(tooltip).toContainText(" s");
        await rendered(page);
        const [tip, box] = [await boxOf(tooltip), await boxOf(mark)];
        expect(tip.x).toBeGreaterThanOrEqual(0);
        expect(tip.x + tip.width).toBeLessThanOrEqual(width);
        expect(tip.y >= box.y + box.height || tip.y + tip.height <= box.y).toBe(true);
        await page.mouse.move(0, box.y + 2);
        await expect(tooltip).toBeHidden();
      }
    }
  },
);

test("a comparison pairs moments and shares the image's view", async ({
  page,
  serve,
}) => {
  const rec = recorded();
  const clicks = rec.actions.filter((a) => Boolean(a.input));
  const targets = clicks.map((a) => afterPhase(rec, a));
  const stream = { ...rec.streams[0]!, id: "paired-stream" };
  const pairedPage = { ...rec.pages[0]!, id: "paired-page", stream: stream.id };
  const moved = { stream: stream.id, pageId: pairedPage.id };
  const late = recorded();
  late.streams.push(stream);
  late.pages.push(pairedPage);
  const lastAction = late.actions.at(-1)!;
  Object.assign(lastAction, moved);
  const movedIds = new Set<string>();
  for (const ph of Object.values(lastAction.phases)) {
    ph.pageId = pairedPage.id;
    if (ph.imageId) movedIds.add(ph.imageId);
  }
  for (const img of late.images) if (movedIds.has(img.id)) Object.assign(img, moved);
  const m0 = bookmark("Settled", targets[0]!, "settled");
  const m1 =
    bookmark("Opening result", targets[0]!) +
    bookmark("Settled", targets[1]!, "settled");
  const body = compared(trace("before", [m0], "early"), trace("after", [m1], "late"));
  const { served } = await tracePage(serve, body, { sources: { early: rec } });
  await openPage(page, served.url);
  const before = page.locator("#before");
  const after = page.locator("#after");
  await loc(before, "bookmark").click();
  await inOptions(before, () => switchRadio(before, "100%"));
  await loc(before, "image-viewport").press("ArrowLeft");
  let inspected = await imageView(before);
  await switchRadio(page, "After");
  await served.setData("late", late);
  await expect(loc(after, "phase")).toHaveAttribute("data-lf-item", targets[1]!);
  await expect(momentRow(after, "Settled")).toHaveAttribute("aria-current", "true");
  await waitUntilReady(page);
  expectNearObject(await imageView(after), inspected);
  await expect(loc(before, "position")).toHaveText(
    said(rec, stopTime(rec, clicks[0]!.phases["after"]!)),
  );
  await expect(loc(after, "position")).toHaveText(
    said(rec, stopTime(rec, clicks[1]!.phases["after"]!)),
  );

  await inOptions(after, () => press(after, "Zoom image out"));
  inspected = await imageView(after);
  await press(after, "First capture");
  await switchRadio(page, "Before");
  await waitUntilReady(page);
  expectNearObject(await imageView(before), inspected);
  await expect(loc(before, "phase")).toHaveAttribute("data-lf-item", targets[0]!);
  await press(before, "First capture");
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1_000);
  await press(before, "Play");
  const play = loc(before, "play");
  await expect(play).toHaveAccessibleName("Pause");
  const pos = (await loc(before, "position").textContent()) ?? "";
  expect(pos.length).toBeGreaterThan(0);
  await switchRadio(page, "After");
  await expect(play).toHaveAttribute("aria-label", "Play");
  await expect(loc(before, "position")).toHaveText(pos);
});

for (const hides of ["once-drawn", "while-decoding"] as const) {
  test(`a recording the page hid draws when shown (${hides})`, async ({
    page,
    serve,
  }) => {
    const dec = hides === "while-decoding" ? await holdMediaDecode(page) : null;
    await openPage(page, (await hiddenTrace(serve)).served.url);
    const widget = page.locator("#journey");
    const picture = loc(widget, "picture");
    const toggle = page.getByRole("checkbox", { name: "Show recording", exact: true });
    await expect(widget).toBeHidden();
    let capture: string | null = null;
    if (dec) {
      await toggle.check();
      await dec.waitHeld();
      await toggle.uncheck();
      await expect(widget).toBeHidden();
      await dec.finish();
    } else {
      await toggle.check();
      await waitUntilReady(page);
      await expect(picture).toBeVisible();
      capture = await picture.getAttribute("data-lf-item");
      expect(capture).not.toBeNull();
      await toggle.uncheck();
      await waitUntilReady(page);
      await resized(page, 390, 844);
    }
    await toggle.check();
    await waitUntilReady(page);
    await expect(picture).toBeVisible();
    if (hides === "once-drawn")
      await expect(picture).toHaveAttribute("data-lf-item", capture!);
    await expectFitted(widget);
    expect(await rootOverflow(page)).toBe(0);
  });
}

test("a recording in a closed disclosure is drawn as the page opens", async ({
  page,
  serve,
}) => {
  const body = `<details><summary>Recordings</summary>${compared(trace("a"), trace("b"))}</details>`;
  const { served } = await tracePage(serve, body, {
    sources: { recording: recorded() },
  });
  await openPage(page, served.url);
  await page.getByText("Recordings", { exact: true }).click();
  await expect(page.locator("#a .lf-trace-picture")).toBeVisible();
  await expectFitted(page.locator("#a"));
});

test("a decoding picture moves nothing under it on a phone", async ({
  browser,
  serve,
}) => {
  const { served } = await hiddenTrace(serve, '<p id="after">Below</p>');
  const user = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const dec = await holdMediaDecode(user);
  await openPage(user, served.url);
  await user.getByRole("checkbox", { name: "Show recording", exact: true }).check();
  await dec.waitHeld();
  const below = user.locator("#after");
  const top = await below.evaluate((n) => n.getBoundingClientRect().top + scrollY);
  await dec.finish();
  await expect(user.locator("#journey .lf-trace-picture")).toBeVisible();
  await waitUntilReady(user);
  expect(await below.evaluate((n) => n.getBoundingClientRect().top + scrollY)).toBe(
    top,
  );
});

test("the input an image shows is marked on it and on the timeline", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serveGallery(serve)).url);
  const widget = page.locator("lf-trace");
  const clickLane = widget.locator(`.lf-trace-lane-input ${WORDS}`, {
    hasText: "Click",
  });
  await clickLane.first().click();
  await expect(
    widget.locator(
      ".lf-trace-lane-input .lf-trace-label > span[data-lf-trace-current]",
    ),
  ).toHaveCount(1);
  await timelineOf(widget).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(timelineOf(widget)).toBeFocused();
  const drawn = await ringsDrawn(page);
  expect(drawn.length).toBeGreaterThan(0);
  expect(ringFaults(drawn, "on the selected input")).toEqual([]);
  const point = loc(widget, "input-point");
  await point.scrollIntoViewIfNeeded();
  await point.evaluate((n) => {
    (n as HTMLElement).style.pointerEvents = "auto";
  });
  const readHit = (n: Element) => {
    const r = n.getBoundingClientRect();
    const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
    const { top } = n.closest(".lf-trace-image-viewport")!.getBoundingClientRect();
    return {
      seen: document.elementFromPoint(x, y) === n,
      out: r.bottom < top && y >= 0,
    };
  };
  expect(await point.evaluate(readHit)).toEqual({ seen: true, out: false });
  const actual = radio(widget, "100%");
  await inOptions(widget, async () => {
    await expect(radio(widget, "Fit")).toHaveAttribute("aria-checked", "true");
    await actual.click();
    await expect(actual).toHaveAttribute("aria-checked", "true");
    await expect(loc(widget, "scale")).toHaveText("100%");
  });
  const canvas = loc(widget, "image-viewport");
  await tabOnto(canvas);
  await canvas.evaluate((n) => scrollBy(0, n.getBoundingClientRect().top - 160));
  for (let i = 0; i < 20; i += 1) {
    await canvas.press("ArrowUp");
    if ((await point.evaluate(readHit)).out) break;
  }
  expect(await point.evaluate(readHit)).toEqual({ seen: false, out: true });
  const ring = await currentLocationRing(page);
  expect(ring).not.toBeNull();
  expect(ringFaults([ring!], "the panned trace canvas")).toEqual([]);
});

test("a recording shows what plays it, and keeps the rest behind its ⋯", async ({
  browser,
  serve,
}) => {
  const { url } = await serveGallery(serve);
  const page = await openNewPage(browser, url);
  const widget = page.locator("lf-trace");
  const box = optionsOf(widget);
  const more = btn(widget, "Recording options");
  const speed = widget.getByRole("combobox", { name: "Speed" });
  const scale = loc(widget, "scale");
  await expect(loc(widget, "toolbar").getByRole("button")).toHaveCount(5);
  await expect(widget.getByRole("link")).toHaveCount(0);
  for (const away of [box, speed]) await expect(away).toBeHidden();

  await test.step("a mouse zooms again and again with the picture in view", async () => {
    await more.click();
    const ticks = () =>
      widget.locator(RULER).evaluateAll((all) => all.map((tick) => tick.textContent));
    const fitted = await imageView(widget);
    const whole = await ticks();
    for (let i = 0; i < 3; i += 1) {
      await press(widget, "Zoom image in");
      await press(widget, "Zoom in");
    }
    await rendered(page);
    expect((await imageView(widget)).width).toBeGreaterThan(fitted.width * 1.9);
    expect(await ticks()).not.toEqual(whole);
    const [over, picture] = [await boxOf(box), await boxOf(loc(widget, "image"))];
    expect(over.x).toBeGreaterThan(picture.x + picture.width / 2);
    expect(over.y + over.height).toBeLessThan(picture.y + picture.height / 2);
    await speed.selectOption("review");
    await expect(speed).toHaveValue("review");
    await expect(box).toBeVisible();
    await page.locator("h1").click();
    await expect(box).toBeHidden();
  });

  await test.step("the keyboard opens it, uses it and comes back", async () => {
    await tabOnto(more);
    const ringed = async (what: string) => {
      const ring = await currentLocationRing(page);
      expect(ring, what).not.toBeNull();
      expect(ringFaults([ring!], what)).toEqual([]);
    };
    await ringed("the closed ⋯");
    await page.keyboard.press("Enter");
    await expect(box).toBeVisible();
    for (const control of [
      speed,
      btn(widget, "Zoom out"),
      btn(widget, "Zoom in"),
      btn(widget, "Whole recording"),
      btn(widget, "Zoom image out"),
      btn(widget, "Zoom image in"),
    ]) {
      await page.keyboard.press("Tab");
      await expect(control).toBeFocused();
      await ringed("an option");
    }
    const from = await scale.innerText();
    for (let i = 0; i < 2; i += 1) await page.keyboard.press("Enter");
    await expect(scale).not.toHaveText(from);
    await page.keyboard.press("Tab");
    await expect(
      radio(widget, "Fit").or(radio(widget, "100%")).and(page.locator(":focus")),
    ).toHaveCount(1);
    await ringed("the image scale");
    for (const name of ["Open full-size image", "Open in Playwright"]) {
      await page.keyboard.press("Tab");
      await expect(widget.getByRole("link", { name })).toBeFocused();
      await ringed(name);
    }
    await page.keyboard.press("Escape");
    await expect(box).toBeHidden();
    await expect(more).toBeFocused();
  });

  await test.step("a finger taps it open on a phone", async () => {
    const phone = await openNewPage(browser, url, {
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    const held = phone.locator("lf-trace");
    await expect(loc(held, "toolbar").getByRole("button")).toHaveCount(5);
    const [time, last] = [
      await boxOf(loc(held, "position")),
      await boxOf(btn(held, "Recording options")),
    ];
    expect(time.x + time.width).toBeLessThanOrEqual(last.x);
    expectNear(time.y + time.height / 2, last.y + last.height / 2, 3);
    await btn(held, "Recording options").tap();
    for (let i = 0; i < 2; i += 1) await btn(held, "Zoom image in").tap();
    await radio(held, "100%").tap();
    await expect(loc(held, "scale")).toHaveText("100%");
    const open = await boxOf(optionsOf(held));
    expect(open.x).toBeGreaterThanOrEqual(0);
    expect(open.x + open.width).toBeLessThanOrEqual(390);
    expect(await rootOverflow(phone)).toBe(0);
  });
});

test("the picture keeps its box whether or not its capture has a caption", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serveGallery(serve)).url);
  const widget = page.locator("lf-trace");
  const caption = loc(widget, "caption");
  for (const [width, height] of [
    [1280, 1400],
    [1280, 700],
    [390, 844],
  ] as const) {
    await resized(page, width, height);
    await timelineOf(widget).press("Home");
    await expect(caption).toHaveText(
      /^Image from .+ · Captured frame · First capture after this point$/,
    );
    await rendered(page);
    const image = loc(widget, "image-viewport");
    const size = async () => {
      const { width, height } = await boxOf(image);
      return { width, height };
    };
    const stands = await size();
    const [picture, words] = [await boxOf(image), await boxOf(caption)];
    const under = words.y - picture.y - picture.height;
    expect(under).toBeGreaterThanOrEqual(0);
    expect(under).toBeLessThan(words.height);
    await momentRow(widget, "Documentation reviewed").click();
    await expect(caption).toHaveText("");
    await rendered(page);
    expect(await size()).toEqual(stands);
    for (const words of ["Captured frame", ""]) {
      await momentRow(widget, words ? "Last filmstrip image" : "API reviewed").click();
      await expect(caption).toHaveText(words);
      await rendered(page);
      expect(await size()).toEqual(stands);
    }
  }
});

test("a zoomed capture takes the height its stage has left", async ({
  page,
  serve,
}) => {
  const rec = recorded();
  for (const img of rec.images) [img.width, img.height] = [1280, 400];
  const moments = rec.images
    .slice(0, 3)
    .map((img, i) => bookmark(`Result ${i}`, part(rec, "image", img.id)));
  const { served } = await tracePage(
    serve,
    `<div style="max-width: 826px">${trace("strip", moments)}</div>`,
    { sources: { recording: rec } },
  );
  await openPage(page, served.url);
  const widget = page.locator("#strip");
  const reads = async () => {
    await rendered(page);
    const [box, picture, caption, list, outer] = await Promise.all(
      [
        loc(widget, "image-viewport"),
        loc(widget, "picture"),
        loc(widget, "caption"),
        loc(widget, "bookmark-list"),
        widget,
      ].map(boxOf),
    );
    return {
      height: box!.height,
      under: caption!.y - box!.y - box!.height,
      list: list!.y - outer!.y,
      // How far the picture's middle stands from its box's.
      off: picture!.y + picture!.height / 2 - box!.y - box!.height / 2,
      // How much of the picture's height is in view.
      seen:
        Math.min(box!.y + box!.height, picture!.y + picture!.height) -
        Math.max(box!.y, picture!.y),
    };
  };
  const step = async () => {
    for (const row of [1, 2, 0]) await loc(widget, "bookmark").nth(row).click();
  };
  const near = (
    now: Awaited<ReturnType<typeof reads>>,
    then: Awaited<ReturnType<typeof reads>>,
  ) => expectNearObject(now, then, 1);

  await resized(page, 1280, 900);
  await step();
  const fitted = await reads();
  expectNear(fitted.seen, fitted.height, 3);
  await inOptions(widget, async () => {
    await switchRadio(widget, "100%");
    const actual = await reads();
    expect(actual.seen).toBeGreaterThan(fitted.height * 1.4);
    expectNear(actual.off, 0, 1);
    expectNear(actual.under, fitted.under, 1);
    expectNear(actual.list, fitted.list, 1);
    for (let i = 0; i < 4; i += 1) await press(widget, "Zoom image in");
    const close = await reads();
    expect(close.height).toBeGreaterThan(actual.height);
    expectNear(close.off, 0, 3);
    expectNear(close.list, fitted.list, 1);
  });
  const zoomed = await reads();
  await step();
  near(await reads(), zoomed);
  await inOptions(widget, () => switchRadio(widget, "Fit"));
  near(await reads(), fitted);

  // A phone's moments stand right under the picture, so there its box stays as it is.
  await resized(page, 390, 844);
  const small = await reads();
  await inOptions(widget, () => switchRadio(widget, "100%"));
  const { height, off, list } = await reads();
  expectNearObject(
    { height, off, list },
    { height: small.height, off: 0, list: small.list },
    1,
  );
  await inOptions(widget, () => switchRadio(widget, "Fit"));
  near(await reads(), small);
});

test("the timeline's ring stands clear of its heading", async ({ page, serve }) => {
  await openPage(page, (await serveGallery(serve)).url);
  const timeline = timelineOf(page.locator("lf-trace"));
  await tabOnto(timeline);
  await expect(timeline).toBeFocused();
  const ring = await currentLocationRing(page);
  expect(ring).not.toBeNull();
  expect(ringFaults([ring!], "the timeline")).toEqual([]);
});

test("trace comparison shows each wrapped recording in one place", async ({
  page,
  serve,
}) => {
  await openPage(page, (await servePaired(serve)).url);
  const pair = page.locator("lf-trace-compare");
  const shown = () =>
    pair.evaluate((n) => {
      const b = n
        .querySelector("figure[data-lf-view]:not([hidden])")!
        .getBoundingClientRect();
      return [b.top, b.bottom - n.getBoundingClientRect().bottom] as const;
    });

  const [top, foot] = await shown();
  await switchRadio(page, "After");
  await expect(page.locator("#paired-after")).toBeVisible();
  await waitUntilReady(page);
  const [afterTop, afterFoot] = await shown();
  expectNear(foot, 0, 0.01);
  expectNear(afterTop, top, 0.01);
  expectNear(afterFoot, 0, 0.01);

  await resized(page, 320, 520);
  await page.locator("#paired-after .lf-trace-bookmark").click();
  await waitUntilReady(page);
  const controls = loc(pair, "compare-controls");
  const before = radio(page, "Before");
  await before.click();
  await expect(page.locator("#paired-before")).toBeVisible();
  await expect(before).toBeFocused();
  await expect(controls).toBeInViewport();
  await before.press("ArrowRight");
  await expect(page.locator("#paired-after")).toBeVisible();
  await expect(radio(page, "After")).toBeFocused();
  await expect(controls).toBeInViewport();
});

test("trace render check restores the zoomed time window", async ({
  browser,
  serve,
}) => {
  const user = await openNewPage(browser, (await serveGallery(serve)).url, {
    viewport: { width: 480, height: 520 },
  });
  const widget = user.locator("lf-trace");
  await inOptions(widget, async () => {
    for (let i = 0; i < 3; i += 1) await press(widget, "Zoom in");
  });
  await rendered(user);
  const timeWindow = () =>
    widget
      .locator(RULER)
      .evaluateAll((ns) => ns.map((n) => [n.textContent, n.getBoundingClientRect().x]));
  const before = await timeWindow();
  expect(before.length).toBeGreaterThan(0);
  expect(await evaluateProbe(user, "clippedControls")).toEqual([]);
  expect(await timeWindow()).toEqual(before);

  type FitWin = Window & {
    traceFits?: [number, number, number][];
    traceSize?: ResizeObserver;
  };
  const width = await widget.evaluate((node) => {
    const win = window as FitWin;
    const canvas = node.querySelector(".lf-trace-image")!;
    win.traceFits = [];
    win.traceSize = new ResizeObserver(() => {
      const img = node.querySelector<HTMLImageElement>(".lf-trace-picture")!;
      const scale = Math.min(
        canvas.clientWidth / img.naturalWidth,
        canvas.clientHeight / img.naturalHeight,
      );
      win.traceFits!.push([
        canvas.clientWidth,
        img.naturalWidth * scale,
        img.getBoundingClientRect().width,
      ]);
    });
    win.traceSize.observe(canvas);
    return canvas.clientWidth;
  });
  await resized(user, 390, 520);
  const fits = await user.evaluate(() => {
    const win = window as FitWin;
    win.traceSize?.disconnect();
    return win.traceFits ?? [];
  });
  expect(fits.some(([c]) => c < width)).toBe(true);
  expect(fits.every(([, exp, act]) => Math.abs(exp - act) <= 2)).toBe(true);
});

test("a comment on a hidden recording's capture shows that recording at it", async ({
  page,
  serve,
}) => {
  const rec = recorded();
  const key = part(rec, "image", rec.images.find((i) => i.kind === "checkpoint")!.id);
  const { served } = await tracePage(serve, compared(trace("before"), trace("after")), {
    sources: { recording: rec },
  });
  await served.appendEvent({
    kind: "comment",
    id: "capture-comment",
    author: "user",
    revision: 1,
    text: "Why is this empty?",
    anchor: { element: "after", part: key },
  });
  await openPage(page, served.url);
  const after = page.locator("#after");
  await switchRadio(page, "After");
  await timelineOf(after).press("End");
  await expect(after.locator(`img[data-lf-item="${key}"]`)).toHaveCount(0);
  await switchRadio(page, "Before");
  await expect(after).toBeHidden();
  await page.locator("h1").click();
  await page.keyboard.press("t");
  await expect(radio(page, "After")).toHaveAttribute("aria-checked", "true");
  await expect(after.locator(`img[data-lf-item="${key}"]`)).toBeVisible();
});

test("paper and an exported file show every recording by name", async ({
  browser,
  isolatedSession: ses,
  page,
  serve,
}) => {
  const body = compared(
    '<lf-trace id="before" source="recording"></lf-trace>',
    '<figure><lf-trace id="after" label="After the fix" source="recording"></lf-trace><figcaption>With the fix.</figcaption></figure>',
  );
  const { served } = await tracePage(serve, body, {
    sources: { recording: recorded() },
  });
  await openPage(page, served.url);
  const chooser = page.getByRole("radiogroup", { name: "Recording", exact: true });
  await expect(chooser.getByRole("radio")).toHaveText(["recording", "After the fix"]);
  expect(await recordingNames(page)).toEqual(["none", "none"]);
  await expect(page.locator("#after")).toBeHidden();
  await page.emulateMedia({ media: "print" });
  const dirs = await page
    .locator("lf-trace")
    .evaluateAll((ts) => ts.map((t) => getComputedStyle(t).flexDirection));
  expect(dirs).toEqual(["column", "column"]);
  await expect(page.locator("#after")).toBeVisible();
  await expect(page.locator("#after .lf-trace-picture")).toBeVisible();
  for (const evidence of await page.locator(".lf-trace-metadata").all())
    expect(await evidence.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
  await expect(page.locator(".lf-trace-compare-controls")).toBeHidden();
  expect(await recordingNames(page)).toEqual(['"recording"', '"After the fix"']);

  const out = path.join(ses.dir, "comparison.html");
  await runLeaf(["page", "export", served.pageDir, "--out", out], ses.env);
  const exported = await (
    await browser.newContext({ javaScriptEnabled: false })
  ).newPage();
  await exported.goto(pathToFileURL(out).href, { waitUntil: "load" });
  for (const name of ["before", "after"] as const)
    await expect(exported.locator(`#${name}`)).toBeVisible();
  expect(await recordingNames(exported)).toEqual(['"recording"', '"After the fix"']);
  await expect(exported.locator(".lf-trace-compare-controls")).toHaveCount(0);
});

test("a capture replaces the last without a blank frame", async ({ page, serve }) => {
  const rec = recorded();
  const lastFrame = rec.images.filter((i) => i.kind === "frame").at(-1)!;
  const target = part(rec, "image", lastFrame.id);
  const served = await serveGallery(serve);
  await openPage(page, served.url);
  const widget = page.locator("lf-trace");
  const picture = loc(widget, "picture");
  const images = loc(widget, "images");
  const position = loc(widget, "position");
  await inOptions(widget, () => switchRadio(widget, "100%"));
  await loc(widget, "image-viewport").press("ArrowUp");
  const before = await picture.getAttribute("data-lf-item");
  expect(before).not.toBeNull();
  const view = await imageView(widget);
  type FrameWin = Window & {
    shown?: string[];
    watching?: boolean;
    decoding?: PromiseWithResolvers<void>;
    decodes?: PromiseWithResolvers<void>;
  };
  await page.evaluate(() => {
    const win = window as FrameWin;
    win.shown = [];
    win.watching = true;
    const sample = () => {
      const host = document.querySelector(".lf-trace-images")!;
      const live = [...host.querySelectorAll<HTMLImageElement>("img")]
        .filter((i) => i.complete && i.getBoundingClientRect().width > 0)
        .map((i) => i.dataset["lfItem"]);
      win.shown!.push([host.getBoundingClientRect().height, ...live].join());
      if (win.watching) requestAnimationFrame(sample);
    };
    sample();
  });
  // Hold the capture's decode inside the page. A route would turn off the browser's
  // cache, and Chromium 161 then fetches a picture it has decoded again to draw it.
  await page.evaluate((url) => {
    const win = window as FrameWin;
    const decoding = (win.decoding = Promise.withResolvers<void>());
    const decodes = (win.decodes = Promise.withResolvers<void>());
    const { decode } = HTMLImageElement.prototype;
    HTMLImageElement.prototype.decode = async function () {
      if (this.src.endsWith(url)) {
        decoding.resolve();
        await decodes.promise;
      }
      return decode.call(this);
    };
  }, lastFrame.url);
  await momentRow(widget, "Last filmstrip image").click();
  await page.evaluate(() => (window as FrameWin).decoding!.promise);
  await expect(images).toHaveAttribute("aria-busy", "true");
  const there = said(rec, lastFrame.timestamp);
  await expect(position).toHaveText(there);
  const details = widget.getByRole("group", { name: "Selected point details" });
  await details.scrollIntoViewIfNeeded();
  await details.hover();
  await page.mouse.wheel(0, 100);
  await details.press("End");
  await inOptions(widget, () => press(widget, "Zoom in"));
  await expect(position).toHaveText(there);
  await expect(picture).toHaveAttribute("data-lf-item", before!);
  await press(widget, "Previous capture");
  await expect(images).not.toHaveAttribute("aria-busy", "true");
  await page.evaluate(() => (window as FrameWin).decodes!.resolve());
  await rendered(page);
  await expect(picture).not.toHaveAttribute("data-lf-item", target);
  await momentRow(widget, "Last filmstrip image").click();
  await expect(picture).toHaveAttribute("data-lf-item", target);
  await rendered(page);
  expectNearObject(await imageView(widget), view);
  const shown = await page.evaluate(() => {
    const win = window as FrameWin;
    win.watching = false;
    return win.shown ?? [];
  });
  expect(shown.length).toBeGreaterThanOrEqual(2);
  expect(shown.every((f) => f.split(",").length - 1 === 1)).toBe(true);
  expect(new Set(shown.map((f) => f.split(",")[0])).size).toBe(1);
});

test("playing a recording never marks it busy", async ({ page, serve }) => {
  const served = await serveGallery(serve);
  await openPage(page, served.url);
  const widget = page.locator("lf-trace");
  await press(widget, "First capture");
  await waitUntilReady(page);
  const picture = loc(widget, "picture");
  const first = (await picture.getAttribute("data-lf-item"))!;
  await widget.evaluate((host) => {
    const seen: string[] = ((window as Window & { lfBusy?: string[] }).lfBusy = []);
    new MutationObserver(() => seen.push(host.getAttribute("aria-busy") ?? "")).observe(
      host,
      { attributeFilter: ["aria-busy"] },
    );
  });
  // Paused in the page as the picture changes, since a recording that plays to its end
  // waits there for its last picture, and says so.
  const pause = await btn(widget, "Play").elementHandle();
  await picture.evaluate((picture, pause) => {
    new MutationObserver((_, watch) => {
      watch.disconnect();
      (pause as HTMLElement).click();
    }).observe(picture, { attributeFilter: ["data-lf-item"] });
  }, pause);
  await press(widget, "Play");
  await expect(picture).not.toHaveAttribute("data-lf-item", first);
  await expect(btn(widget, "Play")).toBeVisible();
  expect(
    await page.evaluate(() => (window as Window & { lfBusy?: string[] }).lfBusy),
  ).toEqual([]);
});
