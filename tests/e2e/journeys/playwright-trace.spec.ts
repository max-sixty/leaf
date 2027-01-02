/** Whole journeys through a Playwright recording: commenting on what it saved, playing
 *  it while the page moves, and inspecting its image and timeline by hand. */
import type { Locator, Page } from "playwright/test";
import type * as CommandsRan from "../../in_page/commands_ran.ts";
import type * as Landing from "../../in_page/landing.ts";
import {
  afterPhase,
  bookmark,
  btn,
  expectFitted,
  imageView,
  inOptions,
  loc,
  momentRow,
  nodeTarget,
  part,
  press,
  radio,
  type Rec,
  recorded,
  RULER,
  said,
  serveGallery,
  stopTime,
  switchRadio,
  timelineOf,
  trace,
  tracePage,
  waitTreeStill,
  WORDS,
} from "../browser/playwright-trace.ts";
import {
  boxOf,
  center,
  dispatchTouch,
  openDevtools,
  openPanelThread,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import {
  expectNear,
  expectNearObject,
  heldFrames,
  openNewPage,
  openPage,
  rendered,
  resized,
  rootOverflow,
  scrollSettled,
  sending,
} from "../harness/waits.ts";

const commandsRan = inPage<typeof CommandsRan>("tests/in_page/commands_ran.js");
const landing = inPage<typeof Landing>("tests/in_page/landing.js");

const lastFrame = (rec: Rec) => rec.images.filter((i) => i.kind === "frame").at(-1)!;
const scrollTop = (page: Page) => page.evaluate(() => scrollY);
const pageMoved = (page: Page, from: number, way: 1 | -1) =>
  page.waitForFunction(([y, w]) => (scrollY - y!) * w! > 0, [from, way]);
const shares = (mark: Locator, image: Locator) =>
  Promise.all([boxOf(mark), boxOf(image)]).then(([m, i]) => [
    (m.x - i.x) / i.width,
    (m.y - i.y) / i.height,
    m.width / i.width,
    m.height / i.height,
  ]);

test("a comment on a recording returns to the element, frame or drawing it was made on", async ({
  page,
  serve,
}) => {
  const rec = recorded();
  rec.pages.push({ ...rec.pages[0]!, id: "second-page", pageId: "page@second" });
  const { served } = await tracePage(serve, trace("journey"), {
    sources: { recording: rec },
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const widget = page.locator("#journey");
  const picture = loc(widget, "picture");
  const phase = loc(widget, "phase");
  const position = loc(widget, "position");
  const timeline = timelineOf(widget);
  const editor = page.locator(".lf-response-control");
  const comments = async () =>
    (await served.readEvents()).filter(({ kind }) => kind === "comment");

  // Two of the saved buttons say "Review", so only the part tells them apart.
  await switchRadio(widget, "Page 1");
  await timeline.press("End");
  await expect(phase).toHaveText("After checkpoint");
  const stood = await position.innerText();
  await loc(widget, "tree").locator("summary").click();
  const node = loc(widget, "node").filter({ hasText: "button · Review" }).nth(1);
  // A row becomes a datum once the tree's toggle event, a task after the click, lands.
  await expect(node).toHaveAttribute("data-lf-item", /./);
  const element = (await node.getAttribute("data-lf-item"))!;
  await node.click({ modifiers: ["Alt"] });
  await expect(editor).toBeVisible();
  await page.keyboard.insertText("The API review button needs explanation.");
  await press(widget, "Previous capture");
  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await sending(page, "a comment on the saved control", () =>
    page.keyboard.press("Enter"),
  );
  expect((await comments())[0]!["anchor"]).toMatchObject({ part: element });
  await page.keyboard.press("Escape");
  const onElement = async () => {
    await expect(widget.locator(`[data-lf-item="${element}"]`)).toBeVisible();
    await expect(phase).toHaveText("After checkpoint");
    await expect(position).toHaveText(stood);
  };
  await switchRadio(widget, "Page 2");
  await page.keyboard.press("t");
  await expect(radio(widget, "Page 1")).toHaveAttribute("aria-checked", "true");
  await onElement();
  await page.keyboard.press("Escape");

  const first = rec.images
    .filter((i) => i.kind === "frame")
    .sort((a, b) => a.timestamp - b.timestamp)[0]!;
  const frame = part(rec, "image", first.id);
  await timeline.press("Home");
  await expect(picture).toHaveAttribute("data-lf-item", frame);
  await picture.click({ modifiers: ["Alt"] });
  await expect(editor).toBeVisible();
  await page.keyboard.insertText("This exact captured frame.");
  await sending(page, "a comment on the frame", () => page.keyboard.press("Enter"));
  await page.keyboard.press("Escape");
  await timeline.press("End");
  await expect(picture).not.toHaveAttribute("data-lf-item", frame);
  await page.keyboard.press("t");
  await onElement();
  await page.keyboard.press("t");
  await expect(picture).toHaveAttribute("data-lf-item", frame);
  await page.keyboard.press("Shift+t");
  await onElement();
  await page.keyboard.press("t");
  await expect(picture).toHaveAttribute("data-lf-item", frame);
  await page.keyboard.press("Escape");

  await picture.scrollIntoViewIfNeeded();
  const box = await boxOf(picture);
  const at = (share: number) =>
    [box.x + box.width * share, box.y + box.height * share] as const;
  await page.mouse.move(...at(0.3));
  await page.keyboard.press("w");
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  await page.mouse.down();
  await page.mouse.move(...at(0.5), { steps: 8 });
  await page.mouse.up();
  const pending = page.locator(".lf-drawing-pending");
  await expect(pending).toHaveCount(1);
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await resized(page, width, height);
    await rendered(page);
    const drawn = await shares(pending, picture);
    [0.3, 0.3, 0.2, 0.2].forEach((share, i) => expectNear(drawn[i]!, share, 0.01));
  }
  await page.keyboard.insertText("Keep this mark on this exact image.");
  await sending(page, "a drawing on the image", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const drawing = (await comments()).at(-1)!;
  expect(drawing).toMatchObject({ anchor: { part: frame } });
  expect(drawing["drawing"]).toBeTruthy();
  const posted = page.locator(`.lf-drawing-posted[data-lf-thread="${drawing.id}"]`);
  await expect(posted).toHaveCount(1);
  await page.keyboard.press("Escape");
  await timeline.press("End");
  await expect(posted).toHaveCount(0);
  await openPanelThread(page, String(drawing.id));
  await page.getByRole("button", { name: "Show on page", exact: true }).click();
  await expect(picture).toHaveAttribute("data-lf-item", frame);
  await expect(posted).toHaveCount(1);
});

test("a moment jumps to its exact evidence and leaves the page where it was", async ({
  browser,
  serve,
}) => {
  const rec = recorded();
  const [first, second] = rec.actions.filter((action) => action.input) as [
    Rec["actions"][number],
    Rec["actions"][number],
  ];
  const { url } = await serveGallery(serve);
  const page = await openNewPage(browser, url);
  const widget = page.locator("lf-trace");
  const expectAfter = async (root: Locator, action: Rec["actions"][number]) => {
    await expect(loc(root, "action")).toHaveText(action.title);
    await expect(loc(root, "phase")).toHaveText("After checkpoint");
    await expect(loc(root, "position")).toHaveText(
      said(rec, stopTime(rec, action.phases["after"]!)),
    );
    await scrollSettled(root.page());
    const image = loc(root, "image-viewport");
    await expect(image).toBeInViewport({ ratio: 0.75 });
    expect((await boxOf(image)).height).toBeGreaterThanOrEqual(180);
  };

  const from = await scrollTop(page);
  await widget.locator(`.lf-trace-lane-moments ${WORDS}`).first().click();
  await expectAfter(widget, first);
  expect(await scrollTop(page)).toBe(from);
  await momentRow(widget, "API reviewed").press("Enter");
  await expectAfter(widget, second);
  await momentRow(widget, "Last filmstrip image").click();
  const frame = lastFrame(rec);
  await expect(loc(widget, "picture")).toHaveAttribute(
    "data-lf-item",
    part(rec, "image", frame.id),
  );
  await expect(loc(widget, "position")).toHaveText(said(rec, frame.timestamp));
  await press(widget, "Recording options");
  const opening = page.waitForEvent("popup");
  await widget.getByRole("link", { name: "Open full-size image" }).click();
  const opened = await opening;
  await opened.waitForLoadState("load");
  await expect(opened.locator("img")).toHaveJSProperty("naturalWidth", frame.width);

  const phone = await openNewPage(browser, url, {
    viewport: { width: 390, height: 720 },
    hasTouch: true,
  });
  const held = phone.locator("lf-trace");
  await commandsRan.call("record", phone);
  await momentRow(held, "API reviewed").tap();
  await expectAfter(held, second);
  expect(await commandsRan.call("said", phone)).toEqual([["trace.moment-2", null]]);
  await resized(phone, 480, 520);
  await momentRow(held, "Documentation reviewed").tap();
  await expectAfter(held, first);
  expect(await rootOverflow(phone)).toBe(0);
});

for (const touch of [false, true]) {
  test(`playback stops for what the user does on the recording (${touch ? "finger" : "mouse"})`, async ({
    browser,
    serve,
  }) => {
    const page = await openNewPage(browser, (await serveGallery(serve)).url, {
      viewport: { width: touch ? 390 : 1440, height: 900 },
      hasTouch: touch,
      isMobile: touch,
    });
    const widget = page.locator("lf-trace");
    const timeline = timelineOf(widget);
    const position = loc(widget, "position");
    const pixels = loc(widget, "image-viewport");
    const [play, pause] = [btn(widget, "Play"), btn(widget, "Pause")];
    const act = (target: Locator) => (touch ? target.tap() : target.click());
    const cdp = touch ? await openDevtools(page) : null;
    const finger = async (...path: (readonly [number, number])[]) => {
      await dispatchTouch(cdp!, "touchStart", [path[0]!]);
      for (const at of path.slice(1)) await dispatchTouch(cdp!, "touchMove", [at]);
      await dispatchTouch(cdp!, "touchEnd", []);
    };
    await timeline.press("Home");
    const beginning = await position.innerText();
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(1_000);
    const playing = async () => {
      await timeline.press("Home");
      await act(play);
      await page.clock.runFor(900);
      await expect(pause).toBeVisible();
      await expect(position).not.toHaveText(beginning);
    };

    await playing();
    await act(pause);
    const held = await position.innerText();
    await page.clock.runFor(3000);
    await expect(position).toHaveText(held);

    if (!touch) {
      await test.step("keys that read or leave the recording", async () => {
        await playing();
        for (const key of ["a", "Escape", "PageDown", "Tab"]) {
          await pause.press(key);
          await expect(pause).toHaveCount(1);
        }
        await scrollSettled(page);
      });
    }

    await test.step("scrolling the page over it", async () => {
      await playing();
      await pixels.scrollIntoViewIfNeeded();
      const [x, y] = await center(pixels);
      let from = await scrollTop(page);
      if (touch) {
        const up = Array.from({ length: 9 }, (_, i) => [x, y - 40 * (i + 1)] as const);
        await finger([x, y], [x + 3, y - 1], ...up);
      } else {
        await page.mouse.move(x, y);
        await page.mouse.wheel(0, 450);
      }
      await pageMoved(page, from, 1);
      await expect(pause).toHaveCount(1);
      if (!touch) return;
      await scrollSettled(page);
      await timeline.evaluate((node) =>
        scrollBy({
          top: node.getBoundingClientRect().top - 150,
          behavior: "instant",
        }),
      );
      const rail = await boxOf(loc(widget, "scroller"));
      const [rx, ry] = [rail.x + rail.width - 30, rail.y + 20];
      from = await scrollTop(page);
      expect(from).toBeGreaterThan(0);
      const down = Array.from(
        { length: 7 },
        (_, i) => [rx, ry + 40 * (i + 1)] as const,
      );
      await finger([rx, ry], [rx + 9, ry], ...down);
      await pageMoved(page, from, -1);
      await expect(pause).toHaveCount(1);
    });

    await test.step("a press on the image", async () => {
      await scrollSettled(page);
      await pixels.scrollIntoViewIfNeeded();
      await act(pixels);
      await expect(play).toBeVisible();
    });

    if (!touch) {
      await test.step("reading the details", async () => {
        const details = widget.getByRole("group", { name: "Selected point details" });
        for (const read of [
          () => details.hover().then(() => page.mouse.wheel(0, 100)),
          () => details.press("End"),
        ]) {
          await playing();
          await read();
          await expect(play).toBeVisible();
        }
      });
    }

    await test.step("a step", async () => {
      await playing();
      await act(btn(widget, "Next capture"));
      await expect(play).toBeVisible();
    });

    await test.step("a scrub of the playhead", async () => {
      await playing();
      await timeline.scrollIntoViewIfNeeded();
      const from = await position.innerText();
      const [x, y] = await center(loc(widget, "playhead-handle"));
      const { width } = await boxOf(loc(widget, "scroller"));
      const path = Array.from(
        { length: 11 },
        (_, i) => [x + width * 0.05 * i, y] as const,
      );
      if (touch) await finger(...path);
      else {
        await page.mouse.move(...path[0]!);
        await page.mouse.down();
        await page.mouse.move(...path.at(-1)!, { steps: 10 });
        await page.mouse.up();
      }
      await expect(play).toBeVisible();
      await expect(position).not.toHaveText(from);
    });

    await test.step("a stroke of the pen", async () => {
      await playing();
      await pause.press("w");
      await expect(pause).toBeVisible();
      await pixels.scrollIntoViewIfNeeded();
      if (touch) await finger(await center(pixels));
      else await page.mouse.click(...(await center(pixels)));
      await expect(play).toBeVisible();
    });
    await page.clock.resume();
  });
}

for (const width of [1440, 390]) {
  test(`an inspected image and timeline hold through playback and scopes (${width}px)`, async ({
    page,
    serve,
  }) => {
    const rec = recorded();
    rec.pages.push({ ...rec.pages[0]!, id: "second-page", pageId: "page@second" });
    // One checkpoint holds no image, so playback crosses a gap.
    rec.actions.find((a) => a.phases["before"])!.phases["before"]!.imageId = null;
    const { served } = await tracePage(serve, trace("journey"), {
      sources: { recording: rec },
    });
    await openPage(page, served.url);
    await resized(page, width, 900);
    const widget = page.locator("#journey");
    const timeline = timelineOf(widget);
    await timeline.press("End");
    await inOptions(widget, async () => {
      for (let i = 0; i < 3; i += 1) {
        await press(widget, "Zoom image in");
        await press(widget, "Zoom in");
      }
    });
    for (const key of ["ArrowLeft", "ArrowUp"])
      await loc(widget, "image-viewport").press(key);
    await rendered(page);

    /** The image's place in shares of its canvas, and where the details' parts stand. */
    const read = () =>
      widget.evaluate((node) => {
        const one = (selector: string) => node.querySelector<HTMLElement>(selector)!;
        const canvas = one(".lf-trace-image");
        const [box, image] = [canvas, one(".lf-trace-picture")].map((n) =>
          n.getBoundingClientRect(),
        ) as [DOMRect, DOMRect];
        const details = one(".lf-trace-metadata");
        const top = details.getBoundingClientRect().top - details.scrollTop;
        return {
          view: [image.width, image.x - box.x, image.y - box.y].map(
            (length) => length / canvas.clientWidth,
          ),
          at: one(".lf-trace-picture").dataset["lfItem"],
          steady: [
            one(".lf-trace-track").clientWidth / one(".lf-trace-scroller").clientWidth,
            details.getBoundingClientRect().height,
            one(".lf-trace-tree").getBoundingClientRect().top - top,
          ],
        };
      });
    const held = await read();
    expect(held.view[0]).toBeGreaterThan(1.4);
    const holds = (now: Awaited<ReturnType<typeof read>>) =>
      now.view.forEach((share, i) => expectNear(share, held.view[i]!, 0.003));
    const seen = new Set<string | undefined>();
    await heldFrames(page, async (step) => {
      await press(widget, "Play");
      await expect(btn(widget, "Pause")).toBeVisible();
      while (!(await btn(widget, "Play").isVisible())) {
        await step(4);
        const now = await read();
        holds(now);
        now.steady.forEach((length, i) => expectNear(length, held.steady[i]!, 1));
        seen.add(now.at);
      }
    });
    expect(seen.size).toBeGreaterThan(1);
    await rendered(page);

    const rail = await boxOf(loc(widget, "scroller"));
    await page.mouse.move(rail.x + rail.width * 0.6, rail.y + 12);
    await page.mouse.wheel(-150, 0);
    await rendered(page);
    const panned = await loc(widget, "scroller").evaluate((node) => node.scrollLeft);
    expect(panned).toBeGreaterThan(0);
    await switchRadio(widget, "Page 2");
    await switchRadio(widget, "All pages");
    await rendered(page);
    holds(await read());
    expectNear(
      await loc(widget, "scroller").evaluate((node) => node.scrollLeft),
      panned,
      1,
    );
    await timeline.press("Home");
    await rendered(page);
    const line = await boxOf(loc(widget, "playhead"));
    expect(line.x).toBeGreaterThanOrEqual(rail.x);
    expect(line.x).toBeLessThanOrEqual(rail.x + rail.width);
    await timeline.press("End");
    await resized(page, width === 390 ? 500 : 1000, 900);
    holds(await read());
    await inOptions(widget, () => switchRadio(widget, "Fit"));
    await rendered(page);
    await expectFitted(widget);
  });
}

test("the timeline shows every mark, pans and zooms, and leaves the page its wheel", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serveGallery(serve)).url);
  const widget = page.locator("lf-trace");
  const timeline = timelineOf(widget);
  const rail = loc(widget, "scroller");
  const position = loc(widget, "position");
  const times = () =>
    widget.locator(RULER).evaluateAll((nodes) =>
      nodes
        .filter((node) => {
          const { left } = node.getBoundingClientRect();
          const box = node.closest(".lf-trace-scroller")!.getBoundingClientRect();
          return left >= box.left && left < box.right;
        })
        .map((node) => Number.parseFloat(node.textContent)),
    );
  const span = (shown: number[]) => Math.max(...shown) - Math.min(...shown);
  const wheel = async (x: number, y: number) => {
    await rail.scrollIntoViewIfNeeded();
    await page.mouse.move(...(await center(rail)));
    await page.mouse.wheel(x, y);
    await rendered(page);
  };

  for (const [width, height] of [
    [1440, 600],
    [480, 520],
  ] as const) {
    await resized(page, width, height);
    await timeline.evaluate((node) => node.scrollIntoView({ block: "start" }));
    await rendered(page);
    // Each mark, and the playhead at either end, stands inside the rail, and a press on
    // a mark's start reaches its own lane.
    const outside = () =>
      widget.evaluate((node) => {
        const box = node.querySelector(".lf-trace-scroller")!.getBoundingClientRect();
        const marks = node.querySelectorAll<HTMLElement>(
          ".lf-trace-track [data-lf-pick]:not(.lf-trace-label > span), .lf-trace-playhead",
        );
        return [...marks]
          .filter((mark) => {
            const r = mark.getBoundingClientRect();
            const lane = mark.dataset["lfPick"];
            const hit = document
              .elementFromPoint(r.x + Math.min(r.width / 2, 3), r.y + r.height / 2)
              ?.closest<HTMLElement>("[data-lf-pick]");
            return (
              r.left < box.left ||
              r.right > box.right + 0.5 ||
              (lane &&
                (r.top < box.top ||
                  r.bottom > box.bottom ||
                  hit?.dataset["lfPick"] !== lane))
            );
          })
          .map((mark) => mark.className);
      });
    for (const end of ["End", "Home"]) {
      await timeline.press(end);
      await rendered(page);
      expect(await outside()).toEqual([]);
    }

    const overview = await times();
    expect(Math.min(...overview)).toBe(0);
    const from = await scrollTop(page);
    await wheel(0, 300);
    await pageMoved(page, from, 1);
    await scrollSettled(page);
    expect(await times()).toEqual(overview);

    await inOptions(widget, () => press(widget, "Zoom in"));
    await rendered(page);
    expect(span(await times())).toBeLessThan(span(overview));
    const stands = await position.innerText();
    await wheel(200, 0);
    const right = await times();
    await wheel(-150, 0);
    const kept = await times();
    expect(kept).not.toEqual(right);
    await expect(position).toHaveText(stands);
    await resized(page, width - 40, height);
    await resized(page, width, height);
    expect(await times()).toEqual(kept);
    await inOptions(widget, () => press(widget, "Whole recording"));
    await rendered(page);
    expect(await times()).toEqual(overview);

    await page.keyboard.down("Control");
    await wheel(0, -500);
    expect(await times()).not.toEqual(overview);
    await wheel(0, 10_000);
    await page.keyboard.up("Control");
    expect(await times()).toEqual(overview);
    expect(await rootOverflow(page)).toBe(0);
  }
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`a moment lands its saved element over where its tree was read (motion: ${reducedMotion})`, async ({
    browser,
    serve,
  }) => {
    const rec = recorded();
    const action = rec.actions.at(-1)!;
    const notes = "<p>A review note on the recording above.</p>".repeat(40);
    const { served } = await tracePage(
      serve,
      trace("journey", [
        bookmark("Checkpoint", afterPhase(rec, action)),
        bookmark("Saved element", nodeTarget(rec, action)),
      ]) + notes,
      { sources: { recording: rec } },
    );
    const page = await openNewPage(browser, served.url, {
      viewport: { width: 1280, height: 500 },
      reducedMotion,
    });
    const widget = page.locator("#journey");
    const tree = loc(widget, "tree");
    const saved = momentRow(widget, "Saved element");
    const expectLanded = async () => {
      await waitTreeStill(page);
      await expect(tree).toHaveAttribute("open", "");
      const row = await boxOf(loc(widget, "node").last());
      const inner = await tree.evaluate((node) => {
        const { top } = node.getBoundingClientRect();
        return {
          top: top + node.querySelector("summary")!.offsetHeight,
          bottom: top + node.clientTop + node.clientHeight,
        };
      });
      const band = await landing.call("band", page);
      expect(row.y).toBeGreaterThanOrEqual(Math.max(band.top, inner.top) - 1);
      expect(row.y + row.height).toBeLessThanOrEqual(
        Math.min(band.bottom, inner.bottom) + 1,
      );
    };

    // The reader scrolled the tree at this checkpoint, then closed it.
    await momentRow(widget, "Checkpoint").click();
    await expect(loc(widget, "phase")).toHaveText("After checkpoint");
    await tree.locator("summary").click();
    await tree.hover();
    await page.mouse.wheel(0, 40);
    await expect.poll(() => tree.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    await rendered(page);
    await tree.locator("summary").click();
    await expect(tree).not.toHaveAttribute("open", "");
    await rendered(page);
    await saved.click();
    await expectLanded();

    // The tree stands open and in view, scrolled away from the element.
    await resized(page, 1280, 900);
    await tree.evaluate((node) => {
      node.scrollTop = 0;
      scrollBy(0, node.getBoundingClientRect().top - 120);
    });
    await rendered(page);
    await saved.evaluate((row) => (row as HTMLElement).click());
    await expectLanded();
  });
}

test("the image's input point follows it as a mouse drags it and fingers pinch it", async ({
  browser,
  serve,
}) => {
  const rec = recorded();
  const [first, second] = rec.actions.filter((a) => a.input) as [
    Rec["actions"][number],
    Rec["actions"][number],
  ];
  const { url } = await serveGallery(serve);
  const page = await openNewPage(browser, url);
  const widget = page.locator("lf-trace");
  const picture = loc(widget, "picture");
  const point = loc(widget, "input-point");
  const expectPoint = async (action: Rec["actions"][number]) => {
    await rendered(page);
    const { viewport, point: sent } = action.input as {
      viewport: { width: number };
      point: { x: number; y: number };
    };
    const image = await boxOf(picture);
    const scale = image.width / viewport.width;
    const [x, y] = await center(point);
    expectNear(x, image.x + sent.x * scale, 1);
    expectNear(y, image.y + sent.y * scale, 1);
  };
  // The last filmstrip frame is shorter than the viewport the input was sent in.
  await momentRow(widget, "Last filmstrip image").click();
  await expect(picture).toHaveAttribute(
    "data-lf-item",
    part(rec, "image", lastFrame(rec).id),
  );
  await expectPoint(second);
  await widget
    .locator(`.lf-trace-lane-input ${WORDS}`, { hasText: "Click" })
    .first()
    .click();
  await picture.scrollIntoViewIfNeeded();
  await expectPoint(first);
  const before = await imageView(widget);
  const [x, y] = await center(picture);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 40, { steps: 6 });
  await page.mouse.up();
  await expectPoint(first);
  const after = await imageView(widget);
  expectNearObject(
    after,
    { x: before.x + 60, y: before.y + 40, width: before.width },
    2,
  );

  // A press let go outside the image leaves nothing held.
  const edge = await boxOf(loc(widget, "image"));
  await page.mouse.move(edge.x + 1, y);
  await page.mouse.down();
  await page.mouse.move(edge.x - 1, y);
  await page.mouse.up();
  await page.mouse.move(edge.x + 60, y, { steps: 4 });
  await rendered(page);
  expect(await imageView(widget)).toEqual(after);

  const phone = await openNewPage(browser, url, {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const shown = phone.locator(".lf-trace-picture");
  await shown.scrollIntoViewIfNeeded();
  await rendered(phone);
  const whole = await boxOf(shown);
  const [px, py] = [whole.x + whole.width * 0.4, whole.y + whole.height * 0.5];
  const cdp = await openDevtools(phone);
  // A finger's swipe leaves a picture that shows whole where it is, since the next
  // scroll from it would move the picture and not the page.
  await dispatchTouch(cdp, "touchStart", [[px, py]]);
  for (let dx = 20; dx <= 120; dx += 20)
    await dispatchTouch(cdp, "touchMove", [[px + dx, py]]);
  await dispatchTouch(cdp, "touchEnd", []);
  await rendered(phone);
  expect(await boxOf(shown)).toEqual(whole);

  // Each finger keeps its id, so one can lift while the other stays down.
  const touch = (
    type: "touchStart" | "touchMove" | "touchEnd",
    ...points: { id: number; x: number; y: number }[]
  ) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
  for (const half of [40, 50, 60, 70, 80]) {
    await touch(
      half === 40 ? "touchStart" : "touchMove",
      { id: 1, x: px - half, y: py },
      { id: 2, x: px + half, y: py },
    );
  }
  await rendered(phone);
  const pinched = await boxOf(shown);
  expectNear(pinched.width, whole.width * 2, whole.width * 0.1);
  expectNear(pinched.x + 0.4 * pinched.width, px, 3);
  expectNear(pinched.y + 0.5 * pinched.height, py, 3);

  // The second finger lifts, and the first goes on to move the zoomed image.
  await touch("touchEnd", { id: 2, x: px + 80, y: py });
  for (const step of [1, 2, 3])
    await touch("touchMove", { id: 1, x: px - 80 + step * 8, y: py + step * 6 });
  await touch("touchEnd");
  await rendered(phone);
  const { x: left, y: top, width } = await boxOf(shown);
  expectNearObject(
    { left, top, width },
    { left: pinched.x + 24, top: pinched.y + 18, width: pinched.width },
    3,
  );
});

test("a comparison's chooser covers neither its images nor its focus on a phone", async ({
  browser,
  serve,
}) => {
  const { url } = await serve.authored("review-a-fix");
  const page = await openNewPage(browser, url, {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const chooser = page.locator(".lf-trace-compare-controls");
  for (const [recording, label] of [
    ["before", "Before the fix"],
    ["after", "After the fix"],
  ] as const) {
    const shown = page.locator(`#fix-${recording}`);
    await radio(page, label).tap();
    await loc(shown, "bookmark").last().tap();
    await expect(loc(shown, "image-viewport")).toBeInViewport({ ratio: 1 });
    await expect(chooser).toBeInViewport({ ratio: 1 });
  }
  await radio(page, "After the fix").press("Tab");
  const start = btn(page.locator("#fix-after"), "First capture");
  await expect(start).toBeFocused();
  await scrollSettled(page);
  const over = await boxOf(chooser);
  expect((await boxOf(start)).y).toBeGreaterThanOrEqual(over.y + over.height);
});
