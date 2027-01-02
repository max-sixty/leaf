/** A screenshot comparison's views and controls: what each view draws, how it is chosen
 *  by pointer, finger and keyboard, and the labels, outlines and options that go with it. */
import type { Locator } from "playwright/test";
import type * as RenderCommands from "../../../in_page/render_commands.ts";
import {
  appendAgentReply,
  appendComment,
  boxOf,
  dispatchTouch,
  openDevtools,
  openPanelThread,
  PANEL_THREAD,
  saveSource,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  contentFrameOf,
  expectNear,
  openPage,
  rendered,
  resized,
  scrollSettled,
  select,
} from "../../harness/waits.ts";
import {
  BEFORE,
  boxesOf,
  capture,
  imageOptions,
  INK,
  openShots,
  PALE,
  railPage,
  serveShots,
  shotOf,
  shotPage,
  type View,
  view,
  WARM,
} from "./helpers.ts";

test.use({ watchShifts: false });

const renderCommands = inPage<typeof RenderCommands>(
  "tests/in_page/render_commands.js",
);

const TRANSPARENT = "rgba(0, 0, 0, 0)";
const PATCHED = capture(600, 300, PALE, { at: [420, 200], size: [60, 40], rgb: INK });

/** The shot says the labels it shows, and nothing else. */
async function expectSourceWords(shot: Locator): Promise<void> {
  await rendered(shot.page());
  const { whole, visible } = await renderCommands.call("sourceWords", shot);
  expect(visible).toHaveLength(2);
  expect(whole).toBe(visible.map(({ text }) => text).join(" "));
  for (const { text, said } of visible) expect(said).toBe(text);
}

for (const touch of [false, true]) {
  const by = touch ? "touch" : "mouse";

  test(`a shot's controls have disjoint targets and its labels stay passive (${by})`, async ({
    browser,
    serve,
  }) => {
    const { page } = await openShots(browser, serve, railPage(), undefined, {
      viewport: { width: 390, height: 844 },
      hasTouch: touch,
    });
    const shot = page.locator("lf-shot");
    const toolbar = shot.locator(".lf-shot-toolbar");
    await expect(shot).toHaveAttribute("data-lf-shot-mode", "slider");
    await expectSourceWords(shot);
    await toolbar.scrollIntoViewIfNeeded();
    // Three views, Comment and Image options.
    const controls = toolbar
      .getByRole("button")
      .or(toolbar.getByRole("radio"))
      .filter({ visible: true });
    await expect(controls).toHaveCount(5);
    const boxes = await boxesOf(controls);
    const floor = touch ? 44 : 24;
    for (const [i, box] of boxes.entries()) {
      expect(box.width).toBeGreaterThanOrEqual(floor - 0.5);
      if (touch) {
        // A finger's target reaches past the face the control draws.
        const whole = await controls.nth(i).evaluate((control, floor) => {
          const box = control.getBoundingClientRect();
          return [-1, 1].every((side) =>
            control.contains(
              document.elementFromPoint(
                box.left + box.width / 2,
                box.top + box.height / 2 + side * (floor / 2 - 0.5),
              ),
            ),
          );
        }, floor);
        expect(whole).toBe(true);
      } else {
        expect(box.height).toBeGreaterThanOrEqual(floor - 0.5);
      }
      for (const other of boxes.slice(i + 1)) {
        expect(
          box.x + box.width <= other.x + 0.5 ||
            other.x + other.width <= box.x + 0.5 ||
            box.y + box.height <= other.y + 0.5 ||
            other.y + other.height <= box.y + 0.5,
          JSON.stringify({ box, other }),
        ).toBe(true);
      }
    }
    // A narrower phone keeps one row of controls: a view that wrapped would stand inside
    // the targets of the views above it.
    await resized(page, 360, 844);
    const middles = (await boxesOf(controls)).map(({ y, height }) =>
      Math.round(y + height / 2),
    );
    expect(new Set(middles).size).toBe(1);
    await resized(page, 390, 844);

    const comparison = shot.locator(".lf-shotcomparison");
    const captions = toolbar.locator(".lf-shotcap");
    await expect(captions).toHaveText(["Before", "After"]);
    const styles = await captions.evaluateAll((nodes) =>
      nodes.map((node) => {
        const { color, backgroundColor } = getComputedStyle(node);
        return { color, fill: backgroundColor };
      }),
    );
    for (const { fill } of styles) expect(fill).not.toBe(TRANSPARENT);
    const expectNamed = async (i: number, named: boolean) => {
      const label = expect(captions.nth(i));
      if (named) await label.toHaveCSS("color", styles[i]!.color);
      else await label.not.toHaveCSS("color", styles[i]!.color);
    };
    for (const caption of await captions.all()) {
      await (touch ? caption.tap() : caption.click());
      await expect(comparison).toHaveAttribute("data-lf-position", "50");
      await expect(view(shot, "Slider")).toHaveAttribute("aria-checked", "true");
    }
    // Source labels remain selectable words.
    const label = await boxOf(captions.first());
    const middle = label.y + label.height / 2;
    await select(page, [label.x + 1, middle], [label.x + label.width - 1, middle]);
    expect((await page.evaluate(() => String(getSelection()))).toLowerCase()).toContain(
      "before",
    );
    if (!touch) {
      await expect(page.locator("#lf-comment-field")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator("#lf-comment-field")).toBeHidden();
    }

    for (const [endpoint, hidden] of [
      ["100", 1],
      ["0", 0],
    ] as const) {
      const position = { x: 20, y: 40 };
      await (touch ? comparison.tap({ position }) : comparison.click({ position }));
      await expect(comparison).toHaveAttribute("data-lf-position", endpoint);
      await expect(captions.nth(hidden)).toHaveCSS("background-color", TRANSPARENT);
      await expect(captions.nth(1 - hidden)).toHaveCSS(
        "background-color",
        styles[1 - hidden]!.fill,
      );
      await expectNamed(hidden, false);
      await expectNamed(1 - hidden, true);
      await expect(view(shot, "Slider")).toHaveAttribute("aria-checked", "true");
    }
    await comparison.getByRole("slider").focus();
    for (const [key, position] of [
      ["End", "100"],
      ["Home", "0"],
      ["ArrowRight", "1"],
    ] as const) {
      await page.keyboard.press(key);
      await expect(comparison).toHaveAttribute("data-lf-position", position);
      await expectNamed(0, position !== "0");
      await expectNamed(1, position !== "100");
    }
    await view(shot, "Pair").click();
    await expectNamed(0, true);
    await expectNamed(1, true);

    // The controls stay put, and the picture nearly does: a stacked Pair names it above
    // its frame, where the other views' names stand, so on a phone it moves by less than a
    // name's height. Pair may shrink the content below the controls instead of keeping
    // unused space for the other views. The page ends at the shot, so a shorter document
    // may clamp its scroll: compare places in the document.
    const allocation = () =>
      shot.evaluate((node) => {
        const place = (element: Element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          return { x, y: y + scrollY, width, height };
        };
        return {
          controls: [
            ...node.querySelectorAll(
              '.lf-shot-views [role="radio"], .lf-shot-tools > button',
            ),
          ].map(place),
          stageTop: place(node.querySelector(".lf-shotstage")!).y,
        };
      });
    const pictureTop = () =>
      shot
        .locator(".lf-shotviewport")
        .first()
        .evaluate((node) => node.getBoundingClientRect().top + scrollY);
    for (const width of [390, 500, 1000]) {
      await resized(page, width, 844);
      await view(shot, "Slider").click();
      await toolbar.scrollIntoViewIfNeeded();
      const held = await allocation();
      const picture = await pictureTop();
      const named = (await boxOf(captions.first())).height;
      for (const name of ["Pair", "Pixels", "Slider"] as const) {
        await view(shot, name).click();
        const phonePair = name === "Pair" && width < 1000;
        const expected = phonePair ? { ...held, stageTop: expect.any(Number) } : held;
        expect(await allocation(), name).toEqual(expected);
        await expectSourceWords(shot);
        expect(await allocation(), name).toEqual(expected);
        if (phonePair)
          expect(Math.abs((await pictureTop()) - picture)).toBeLessThan(named);
        if (name !== "Pair") continue;
        const unused = await shot.evaluate((node) => {
          const stage = node.querySelector(".lf-shotstage")!;
          const style = getComputedStyle(stage);
          return (
            stage.clientHeight -
            parseFloat(style.paddingTop) -
            parseFloat(style.paddingBottom) -
            node.querySelector(".lf-shotcanvas")!.getBoundingClientRect().height
          );
        });
        expectNear(unused, 0, 1);
      }
    }
    // Pair takes the arrangement that draws the 2:1 captures larger on screen.
    await view(shot, "Pair").click();
    for (const [width, height, stacked] of [
      [1000, 844, true],
      [1000, 360, false],
      [390, 844, true],
    ] as const) {
      await resized(page, width, height);
      const [before, after] = await boxesOf(shot.locator(".lf-shotframe"));
      expect(before!.y < after!.y).toBe(stacked);
      expect(before!.x < after!.x).toBe(!stacked);
      await expectSourceWords(shot);
    }
    // Slider's single frame fits the screen too, so the reader sees all of it.
    await resized(page, 1000, 300);
    await view(shot, "Slider").click();
    await toolbar.scrollIntoViewIfNeeded();
    const stage = await boxOf(shot.locator(".lf-shotstage"));
    expect(stage.y + stage.height - (await boxOf(toolbar)).y).toBeLessThanOrEqual(301);
  });

  test(`a shot opens either original without flipping or moving (${by})`, async ({
    browser,
    serve,
  }) => {
    const pair = [capture(1200, 600, PALE), capture(1200, 600, WARM)] as const;
    const source = railPage(pair);
    const { page, served } = await openShots(browser, serve, source, pair, {
      viewport: { width: touch ? 390 : 1200, height: 900 },
      hasTouch: touch,
    });
    const shot = page.locator("lf-shot");
    await shot.scrollIntoViewIfNeeded();
    const comparison = shot.locator(".lf-shotcomparison");
    const slider = comparison.getByRole("slider");
    const viewer = page.getByRole("dialog", { name: "Image viewer" });
    const viewed = viewer.locator("img.pswp__img");
    const caption = viewer.locator(".lf-media-viewer-caption");
    await expect(comparison).toHaveAttribute("data-lf-position", "50");
    await slider.press("End");
    await expect(comparison).toHaveAttribute("data-lf-position", "100");
    await slider.press("Home");
    await expect(comparison).toHaveAttribute("data-lf-position", "0");
    await expect(viewer).toBeHidden();

    await view(shot, "Pair").click();
    const links = shot.getByRole("link");
    await expect(links).toHaveCount(2);
    if (!touch) {
      const box = await boxOf(links.first());
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 40, y + 20, { steps: 4 });
      await page.mouse.up();
      await expect(viewer).toBeHidden();
    }
    expect(
      await page.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .some(({ name }) => name.includes("photoswipe")),
      ),
    ).toBe(false);
    for (const [i, label] of ["Before", "After"].entries()) {
      const link = shot.getByRole("link", {
        name: `Open ${label} image — the navigation rail`,
      });
      await link.scrollIntoViewIfNeeded();
      const standing = async () => ({
        shot: await boxOf(shot),
        link: await boxOf(link),
      });
      let before = await standing();
      expect(Math.min(before.link.width, before.link.height)).toBeGreaterThanOrEqual(
        touch ? 44 : 24,
      );
      await link.hover();
      expect(await standing()).toEqual(before);
      if (touch) {
        await link.tap();
      } else if (i === 0) {
        await link.click();
      } else {
        // Escape restored the first image; Tab reaches the second. Focus arrives with the
        // browser's reveal, and the runtime lands it clear of the panel a frame later.
        await page.keyboard.press("Tab");
        await expect(link).toBeFocused();
        await rendered(page);
        before = await standing();
        await page.keyboard.press("Enter");
      }
      await expect(viewer).toBeVisible();
      await expect(viewer.locator(".lf-media-viewer-original")).toHaveAttribute(
        "href",
        new RegExp(`${pair[i]!.src}$`),
      );
      const words = `${label}: the navigation rail`;
      await expect(viewed).toHaveAttribute("alt", words);
      await expect(caption).toHaveText(words);
      await viewer
        .getByRole("button", { name: "Zoom to actual size", exact: true })
        .click();
      await expect(viewed).toHaveCSS("width", "1200px");
      await page.keyboard.press("Escape");
      await expect(viewer).toBeHidden();
      await expect(link).toBeFocused();
      await expect(view(shot, "Pair")).toHaveAttribute("aria-checked", "true");
      expect(await standing()).toEqual(before);
    }

    // A modified press keeps the link's ordinary destination.
    const after = links.nth(1);
    const opening = page.context().waitForEvent("page");
    await after.click({ modifiers: ["ControlOrMeta"] });
    const tab = await opening;
    await tab.waitForURL((url) => url.pathname.endsWith(pair[1].src));
    await tab.close();
    await expect(viewer).toBeHidden();

    // New words leave the chosen view and the focused control where they were.
    const chosen = view(shot, "Pair");
    await chosen.focus();
    await rendered(page);
    const focused = await chosen.elementHandle();
    const place = await boxOf(chosen);
    await saveSource(
      served,
      page,
      source.replace("the navigation rail", "the updated rail"),
    );
    await expect(after).toHaveAccessibleName("Open After image — the updated rail");
    await expect(shot.locator(".lf-shotframe img").first()).toHaveAttribute(
      "alt",
      "Before: the updated rail",
    );
    await expect(shot.locator(".lf-shotstage")).toHaveAttribute(
      "aria-label",
      "Screenshot comparison — the updated rail",
    );
    await expect(chosen).toBeFocused();
    expect(await chosen.evaluate((node, was) => node === was, focused)).toBe(true);
    await expect(chosen).toHaveAttribute("aria-checked", "true");
    const stands = await boxOf(chosen);
    expectNear(stands.x, place.x, 1, { place, stands });
    expectNear(stands.y, place.y, 1, { place, stands });
    await after.click();
    await expect(viewed).toHaveAttribute("alt", "After: the updated rail");
    await expect(caption).toHaveText("After: the updated rail");
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(after).toBeFocused();

    await page.emulateMedia({ media: "print" });
    expect(
      await shot
        .locator(".lf-shotframe")
        .evaluateAll((frames) =>
          frames
            .filter((frame) => getComputedStyle(frame).visibility === "visible")
            .map((frame) => (frame as HTMLElement).dataset["lfShotState"]),
        ),
    ).toEqual(["before", "after"]);
    await page.emulateMedia({ media: null });
    if (!touch) return;

    // A finger pans a capture at 100% without opening it.
    await imageOptions(shot).tap();
    await shot.getByRole("radio", { name: "100%", exact: true }).tap();
    await imageOptions(shot).tap();
    const viewport = shot.locator(".lf-shotviewport").first();
    await viewport.scrollIntoViewIfNeeded();
    const box = await boxOf(viewport);
    const [x, y] = [box.x + box.width * 0.75, box.y + box.height / 2];
    const finger = await openDevtools(page);
    await dispatchTouch(finger, "touchStart", [[x, y]]);
    await dispatchTouch(finger, "touchMove", [[x - 100, y]]);
    await dispatchTouch(finger, "touchEnd", []);
    await expect
      .poll(() => viewport.evaluate((node) => node.scrollLeft))
      .toBeGreaterThan(0);
    await scrollSettled(page);
    await expect(viewer).toBeHidden();
    await finger.detach();
  });
}

test("a shot compares pixels inside an opaque live sample", async ({
  browser,
  serve,
}) => {
  const after = capture(600, 300, PALE, {
    at: [200, 90],
    size: [100, 30],
    rgb: [20, 30, 40],
  });
  const { page } = await openShots(
    browser,
    serve,
    shotPage(
      "Compare captured pixels in practice",
      '<lf-sample id="practice" label="Practice comparison" window>' +
        '<template id="practice-source" data-sample><h1>Inspect the changed region</h1>' +
        `${shotOf("sample-shot", [BEFORE, after])}</template></lf-sample>`,
    ),
    [BEFORE, after],
  );
  const sample = page.locator("#practice");
  await expect(sample.frameLocator("iframe").locator("body")).toHaveAttribute(
    "data-lf-presented",
    "1",
  );
  await expect(sample.locator(".lf-sample-status")).toHaveText("");
  const child = await contentFrameOf(sample.locator("iframe"));
  expect(await child.evaluate(() => self.origin)).toBe("null");
  const shot = child.locator("#sample-shot");
  await imageOptions(shot).click();
  await shot.getByRole("checkbox", { name: "Outline changes", exact: true }).check();
  await expect(shot.locator(".lf-shotdiff > span").first()).toBeVisible();
});

test("a shot's divider stands between its labels' captures and lands where it is put", async ({
  browser,
  serve,
}) => {
  const { page } = await openShots(browser, serve, railPage());
  const shot = page.locator("lf-shot");
  const comparison = shot.locator(".lf-shotcomparison");
  const handle = comparison.getByRole("slider");
  const face = comparison.locator(".lf-shot-divider-handle");
  await comparison.scrollIntoViewIfNeeded();
  // The half on a label's side shows that label's capture.
  expect(
    await comparison.evaluate((node) => {
      const { left, top, width, height } = node.getBoundingClientRect();
      return [0.25, 0.75].map(
        (across) =>
          document
            .elementFromPoint(left + width * across, top + height / 2)!
            .closest<HTMLElement>(".lf-shotframe")!.dataset["lfShotState"],
      );
    }),
  ).toEqual(["before", "after"]);
  const [before, after] = await boxesOf(shot.locator(".lf-shot-toolbar .lf-shotcap"));
  expect(before!.x).toBeLessThan(after!.x);

  const expectAt = async (position: number) => {
    await expect(comparison).toHaveAttribute("data-lf-position", String(position));
    await expect(handle).toHaveAttribute(
      "aria-valuetext",
      `Before ${position}%, After ${100 - position}%`,
    );
  };
  await expectAt(50);
  // Pressing the handle takes hold of it where it stands.
  await face.click();
  await expect(handle).toBeFocused();
  await expectAt(50);
  await page.keyboard.press("ArrowRight");
  await expectAt(51);
  await page.keyboard.press("Shift+ArrowLeft");
  await expectAt(41);
  // A modified press on the image is not the reader's flip.
  await comparison.click({ position: { x: 20, y: 40 }, modifiers: ["Shift"] });
  await expectAt(41);

  await handle.fill("50");
  const { width } = await boxOf(comparison);
  const grip = await boxOf(face);
  const [x, y] = [grip.x + grip.width / 2, grip.y + grip.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + width / 4, y, { steps: 4 });
  await page.mouse.up();
  const dragged = Number(await comparison.getAttribute("data-lf-position"));
  expectNear(dragged, 75, 1);
  await expectAt(dragged);

  // Paper shows both captures whole, in their labels' order.
  await page.emulateMedia({ media: "print" });
  const [first, second] = await boxesOf(shot.locator(".lf-shotframe"));
  expect(first!.y + first!.height).toBeLessThanOrEqual(second!.y);
  await page.setViewportSize({ width: 717, height: 200 });
  for (const frame of await boxesOf(shot.locator(".lf-shotframe")))
    expect(frame.height).toBeLessThanOrEqual(220);
});

test(
  "a click sweeps a shot's divider to the other end, and a drag or a key keeps it in hand",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, serve }) => {
    const { page } = await openShots(
      browser,
      serve,
      railPage().replace(
        "</head>",
        "<style>:root { --lf-motion-fold: 60s; }</style></head>",
      ),
      undefined,
      { reducedMotion: "no-preference" },
    );
    const comparison = page.locator(".lf-shotcomparison");
    const face = comparison.locator(".lf-shot-divider-handle");
    await comparison.scrollIntoViewIfNeeded();
    // Where the two pictures meet, the line and the handle stand, each as a share of the
    // slider. A page whose sweep lasts a minute holds it where a reading puts it.
    const drawnAt = (progress?: number) =>
      comparison.evaluate((slider, at) => {
        const [sweep] = slider.getAnimations();
        if (sweep && at !== undefined) {
          sweep.pause();
          sweep.currentTime = at * Number(sweep.effect!.getTiming().duration);
        }
        const { left, width } = slider.getBoundingClientRect();
        const share = (x: number) => Math.round(((x - left) / width) * 100);
        const middle = (part: string) => {
          const box = slider.querySelector(part)!.getBoundingClientRect();
          return share(box.left + box.width / 2);
        };
        return [
          share(slider.querySelector(".lf-shotframe")!.getBoundingClientRect().right),
          middle(".lf-shot-divider-line"),
          middle(".lf-shot-divider-handle"),
        ];
      }, progress);
    const { width, height } = await boxOf(comparison);
    await comparison.click({ position: { x: 20, y: height / 4 } });
    await expect(comparison).toHaveAttribute("data-lf-position", "100");
    expect(await drawnAt(0)).toEqual([50, 50, 50]);
    const [midway, ...rest] = await drawnAt(0.1);
    expect(midway).toBeGreaterThan(55);
    expect(midway).toBeLessThan(95);
    expect(rest).toEqual([midway, midway]);

    // A click on the way turns it back from where it is.
    await comparison.click({ position: { x: 20, y: height / 4 } });
    await expect(comparison).toHaveAttribute("data-lf-position", "0");
    expect(await drawnAt(0)).toEqual([midway, midway, midway]);
    expect(await drawnAt(1)).toEqual([0, 0, 0]);

    await comparison.getByRole("slider").press("Shift+ArrowRight");
    await expect(comparison).toHaveAttribute("data-lf-position", "10");
    expect(await drawnAt()).toEqual([10, 10, 10]);
    const grip = await boxOf(face);
    const [x, y] = [grip.x + grip.width / 2, grip.y + grip.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + width / 2, y);
    await expect(comparison).toHaveAttribute("data-lf-position", "60");
    expect(await drawnAt()).toEqual([60, 60, 60]);
    await page.mouse.up();

    // Read from right to left, the handle still stands on the line.
    await page.evaluate(() => (document.documentElement.dir = "rtl"));
    expect((await drawnAt()).slice(1)).toEqual([40, 40]);
  },
);

test("a key after a press on a shot's divider rings it", async ({ browser, serve }) => {
  const { page } = await openShots(browser, serve, railPage());
  const comparison = page.locator("lf-shot .lf-shotcomparison");
  const handle = comparison.getByRole("slider");
  const face = comparison.locator(".lf-shot-divider-handle");
  await face.scrollIntoViewIfNeeded();
  const box = await boxOf(face);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const ringed = () => handle.evaluate((node) => node.matches(":focus-visible"));
  await expect(handle).toBeFocused();
  expect(await ringed()).toBe(false);
  await expect(face).toHaveCSS("outline-style", "none");
  await page.keyboard.press("ArrowLeft");
  await expect(handle).toBeFocused();
  expect(await ringed()).toBe(true);
  await expect(face).toHaveCSS("outline-style", "solid");
});

test("a shot opens in the view its author names", async ({ browser, serve }) => {
  const { page } = await openShots(
    browser,
    serve,
    shotPage(
      "Opening views",
      shotOf("unnamed") + shotOf("masked", undefined, 'view="pixels"'),
    ),
  );
  const [unnamed, masked] = [page.locator("#unnamed"), page.locator("#masked")];
  await expect(unnamed).toHaveAttribute("data-lf-shot-mode", "pair");
  await expect(view(unnamed, "Pair")).toHaveAttribute("aria-checked", "true");
  await expect(unnamed.locator(".lf-shotcomparison")).toHaveCount(0);
  const captures = unnamed.locator(".lf-shotframe img");
  await expect(captures).toHaveCount(2);
  for (const image of await captures.all()) await expect(image).toBeVisible();
  await expect(masked).toHaveAttribute("data-lf-shot-mode", "pixels");
  await expect(view(masked, "Pixels")).toHaveAttribute("aria-checked", "true");
  await expect(masked.locator(".lf-shot-pixel-mask")).toHaveCSS(
    "--lf-shot-pixels",
    /^url\(/,
  );
});

test("a shot in a reply opens again in the view the reader chose", async ({
  browser,
  serve,
}) => {
  const served = await serveShots(serve, shotPage("Shot in a reply", "<p>Words.</p>"));
  const root = await appendComment(served, "What changed?");
  await appendAgentReply(served, root, "This panel.", { markup: shotOf("reply-shot") });
  const page = await openPage(await browser.newPage(), served.baseUrl);
  const shot = (await openPanelThread(page, root)).locator("lf-shot");
  await expect(shot).toHaveAttribute("data-lf-shot-mode", "pair");
  await view(shot, "Slider").click();
  await expect(shot).toHaveAttribute("data-lf-shot-mode", "slider");
  await page.getByRole("button", { name: "Back to Threads" }).click();
  await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
  const again = (await openPanelThread(page, root)).locator("lf-shot");
  await expect(again).toHaveAttribute("data-lf-shot-mode", "slider");
  await expect(view(again, "Slider")).toHaveAttribute("aria-checked", "true");
});

test("a shot shows its author's labels verbatim in every view", async ({
  browser,
  serve,
}) => {
  const pair = [capture(1200, 400, PALE), capture(1200, 400, WARM)] as const;
  const labels = ["Current (1920×720)", "Proposed: 50dvh + 1120px"] as const;
  const { page } = await openShots(
    browser,
    serve,
    shotPage(
      "Labeled pair",
      shotOf(
        "labeled",
        pair,
        `before-label="${labels[0]}" after-label="${labels[1]}"`,
        "card grid",
      ),
    ),
    pair,
    { viewport: { width: 1280, height: 800 } },
  );
  const shot = page.locator("#labeled");
  const onFrames = shot.locator(".lf-shot-frame-label .lf-shotcap");
  const onToolbar = shot.locator(".lf-shot-toolbar .lf-shotcap");
  await expect(onFrames).toHaveText([...labels]);
  await expect(onFrames.nth(0)).toBeVisible();
  await expect(onFrames.nth(1)).toBeVisible();
  await expect(onFrames.nth(1)).toHaveCSS("text-transform", "none");
  await expect(onToolbar.nth(0)).toBeHidden();
  for (const [i, side] of ["before", "after"].entries()) {
    await expect(shot.locator(`[data-lf-shot-open="${side}"]`)).toHaveAttribute(
      "data-lf-media-caption",
      `${labels[i]}: card grid`,
    );
  }
  await view(shot, "Slider").click();
  await expect(onToolbar).toHaveText([...labels]);
  await expect(onToolbar.nth(0)).toBeVisible();
  await expect(onToolbar.nth(1)).toBeVisible();
  const handle = shot.getByRole("slider");
  await expect(handle).toHaveAccessibleName(
    `${labels[0]} and ${labels[1]} — card grid`,
  );
  await expect(handle).toHaveAttribute(
    "aria-valuetext",
    `${labels[0]} 50%, ${labels[1]} 50%`,
  );
});

test("a shot's labels read whole on a phone", async ({ browser, serve }) => {
  // A phone has no hover to show a label cut short, so each view wraps them.
  const { page } = await openShots(
    browser,
    serve,
    shotPage(
      "Labels",
      shotOf(
        "labels",
        undefined,
        'before-label="Checkout as it shipped in the November release" ' +
          'after-label="https://ci.example.com/builds/8f974a0d6d2b41c5a2f0/checkout.png"',
      ),
    ),
    undefined,
    { viewport: { width: 390, height: 844 }, hasTouch: true },
  );
  const shot = page.locator("#labels");
  for (const name of ["Slider", "Pair"] as const) {
    await view(shot, name).tap();
    const labels = shot.locator(".lf-shotcap").filter({ visible: true });
    await expect(labels).toHaveCount(2);
    expect(
      await labels.evaluateAll((nodes) =>
        nodes.map((node) => node.scrollWidth > node.clientWidth),
      ),
    ).toEqual([false, false]);
  }
});

test("a shot outlines and explains its pixel difference", async ({
  browser,
  serve,
}) => {
  const tinted = capture(600, 300, PALE, {
    at: [40, 40],
    size: [60, 40],
    rgb: [200, 210, 225],
  });
  const { page } = await openShots(
    browser,
    serve,
    shotPage(
      "Inspect differences",
      shotOf("patch", [BEFORE, PATCHED]) +
        shotOf("same", [BEFORE, BEFORE]) +
        shotOf("tint", [BEFORE, tinted]),
    ),
    [BEFORE, PATCHED, tinted],
  );
  const patch = page.locator("#patch");
  const [slider, pair, pixels] = (["Slider", "Pair", "Pixels"] as const).map(
    (name: View) => view(patch, name),
  ) as [Locator, Locator, Locator];
  await expect(patch.locator(".lf-shot-views").getByRole("radio")).toHaveText([
    "Slider",
    "Pair",
    "Pixels",
  ]);
  await expect(pair).toHaveAttribute("aria-checked", "true");
  const outlines = patch.locator(".lf-shot-outline");
  const marks = patch.locator(".lf-shotdiff > span");
  await imageOptions(patch).click();
  await outlines.check();
  await page.keyboard.press("Escape");
  await expect(marks).toHaveCount(1);
  await expect(marks).toBeVisible();
  await expect(marks).toHaveCSS("background-color", TRANSPARENT);
  // The one mark stands on After, close round the change in the capture's own pixels.
  const frame = patch.locator('.lf-shotframe[data-lf-shot-state="after"]');
  await expect(frame.locator(".lf-shotdiff > span")).toHaveCount(1);
  const [mark, image] = [await boxOf(marks), await boxOf(frame.locator("img"))];
  const scale = image.width / 600;
  const [left, top] = [(mark.x - image.x) / scale, (mark.y - image.y) / scale];
  const [width, height] = [mark.width / scale, mark.height / scale];
  expect(left).toBeLessThan(420);
  expect(left + width).toBeGreaterThan(480);
  expect(top).toBeLessThan(200);
  expect(top + height).toBeGreaterThan(240);
  expect(width).toBeLessThan(80);
  expect(height).toBeLessThan(60);
  const stage = patch.locator(".lf-shotstage");
  await expect(stage).toHaveAttribute("aria-description", "1 changed area");

  // The views are one radio group, whose arrows choose the next.
  await pair.click();
  await page.keyboard.press("ArrowLeft");
  await expect(slider).toBeFocused();
  await expect(slider).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowRight");
  await expect(pair).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(pixels).toBeFocused();
  await expect(pixels).toHaveAttribute("aria-checked", "true");
  await expect(outlines).toBeDisabled();
  await expect(outlines).toBeChecked();
  const masked = patch.locator(".lf-shotpixels");
  await expect(masked).toBeVisible();
  const ink = masked.locator(".lf-shotplane > span");
  await expect(ink).toHaveCount(1);
  const options = patch.getByRole("group", { name: "Image options", exact: true });
  await expect(options).toBeHidden();
  await imageOptions(patch).click();
  await expect(options.locator(".lf-shot-pixel-key")).toHaveText("Changed pixels");
  await expect(options.locator(".lf-shot-key-swatch")).toHaveCSS(
    "background-color",
    await ink.evaluate((node) => getComputedStyle(node).backgroundColor),
  );
  await expect(options.getByRole("link")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(options).toBeHidden();
  await expect(patch.locator(".lf-shotdiff").last()).toBeHidden();
  // Pointing at the evidence cannot silently switch what is compared.
  await masked.click({ position: { x: 10, y: 10 } });
  await expect(pixels).toHaveAttribute("aria-checked", "true");
  await expect(masked).toBeVisible();
  await pair.click();
  await expect(outlines).toBeEnabled();
  await expect(outlines).toBeChecked();
  await expect(marks).toBeVisible();
  await imageOptions(patch).click();
  await outlines.uncheck();
  await expect(patch.locator(".lf-shotdiff").last()).toBeHidden();
  await page.keyboard.press("Escape");

  for (const [id, says] of [
    ["#same", "identical"],
    ["#tint", "only slight changes"],
  ] as const) {
    const shot = page.locator(id);
    const toggle = shot.locator(".lf-shot-outline");
    await imageOptions(shot).click();
    await toggle.check();
    await expect(shot.locator(".lf-shotstage")).toHaveAttribute(
      "aria-description",
      says,
    );
    await expect(toggle).toBeEnabled();
    await expect(toggle).toBeChecked();
    await expect(shot.locator(".lf-shotdiff > span")).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
});

test("a shot reads a pair for outlines only once the reader asks", async ({
  browser,
  serve,
}) => {
  const { page } = await openShots(
    browser,
    serve,
    shotPage(
      "Lazy outlines",
      shotOf("asked", [BEFORE, PATCHED]) + shotOf("left", [BEFORE, PATCHED]),
    ),
    [BEFORE, PATCHED],
  );
  const [asked, left] = [page.locator("#asked"), page.locator("#left")];
  const expectUnread = async (shot: Locator) => {
    await expect(shot.locator(".lf-shotdiff")).toHaveCount(0);
    await expect(shot.locator(".lf-shotstage")).not.toHaveAttribute(
      "aria-description",
      /./,
    );
  };
  await view(asked, "Pair").click();
  await view(asked, "Pixels").click();
  await expect(asked.locator(".lf-shot-pixel-mask")).toHaveCSS(
    "--lf-shot-pixels",
    /^url\(/,
  );
  await view(asked, "Pair").click();
  await rendered(page);
  await expectUnread(asked);
  await expectUnread(left);
  await imageOptions(asked).click();
  await asked.getByRole("checkbox", { name: "Outline changes", exact: true }).check();
  await expect(asked.locator(".lf-shotdiff > span").first()).toBeVisible();
  await expect(asked.locator(".lf-shotstage")).toHaveAttribute(
    "aria-description",
    "1 changed area",
  );
  await expectUnread(left);
});

test("Pixels fades a shot toward its own paper", async ({ browser, serve }) => {
  // A light capture on a dark page stays a pale sheet, in the amber that reads on it, and
  // a dark capture on a light page the reverse.
  const patchOf = (rgb: readonly [number, number, number]) =>
    ({ at: [120, 70], size: [40, 30], rgb }) as const;
  const [light, dark] = [[250, 248, 240] as const, [24, 26, 30] as const];
  const pale = [
    capture(600, 300, light),
    capture(600, 300, light, patchOf(INK)),
  ] as const;
  const deep = [
    capture(600, 300, dark),
    capture(600, 300, dark, patchOf([230, 230, 230])),
  ] as const;
  const served = await serveShots(
    serve,
    shotPage("Pixels on paper", shotOf("pale", pale) + shotOf("deep", deep)),
    [...pale, ...deep],
  );
  for (const [colorScheme, id, paper, ink] of [
    ["dark", "#pale", "rgb(250, 248, 240)", "light"],
    ["light", "#deep", "rgb(24, 26, 30)", "dark"],
  ] as const) {
    const page = await openPage(await browser.newPage({ colorScheme }), served.url);
    const shot = page.locator(id);
    await view(shot, "Pixels").click();
    const plane = shot.locator(".lf-shotpixels .lf-shotplane");
    await expect(plane).toHaveCSS("background-color", paper);
    await expect(plane).toHaveCSS("color-scheme", ink);
  }
});
