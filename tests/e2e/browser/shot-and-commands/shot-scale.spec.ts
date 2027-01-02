/** The size a screenshot comparison draws its captures at: fitted, at 100%, cropped to a
 *  focus, and at two widths, and how a capture larger than its box drags and scrolls. */
import type { Locator } from "playwright/test";
import { boxOf, saveSource } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { expectNear, resized, scrollSettled } from "../../harness/waits.ts";
import {
  boxesOf,
  capture,
  imageOptions,
  INK,
  openShots,
  PALE,
  railPage,
  shotOf,
  shotPage,
  view,
  WARM,
} from "./helpers.ts";

test.use({ watchShifts: false });

type Box = Awaited<ReturnType<typeof boxOf>>;

/** The control that draws captures at the size they were taken, hidden or not. */
const actualSize = (shot: Locator): Locator =>
  shot.getByRole("radio", { name: "100%", exact: true, includeHidden: true });

const scrollTopOf = (locator: Locator): Promise<number> =>
  locator.evaluate((node) => node.scrollTop);

async function drawAtActualSize(shot: Locator): Promise<void> {
  await imageOptions(shot).click();
  await shot.getByRole("radio", { name: "100%", exact: true }).click();
  await expect(actualSize(shot)).toHaveAttribute("aria-checked", "true");
  // A pick leaves the options open.
  await expect(actualSize(shot)).toBeVisible();
  await shot.page().keyboard.press("Escape");
  await expect(actualSize(shot)).toBeHidden();
}

function expectInside(box: Box, room: Box): void {
  expect(box.y).toBeGreaterThanOrEqual(room.y - 1);
  expect(box.y + box.height).toBeLessThanOrEqual(room.y + room.height + 1);
}

const showsWhole = (stage: Locator) =>
  stage.evaluate(
    (node) =>
      node.scrollHeight <= node.clientHeight + 1 &&
      node.scrollWidth <= node.clientWidth + 1,
  );

test("a tall shot drags where it was grabbed without moving the page", async ({
  browser,
  serve,
}) => {
  const pair = [
    capture(390, 700, [232, 226, 213]),
    capture(390, 844, [214, 226, 235]),
  ] as const;
  const { page } = await openShots(browser, serve, railPage(pair), pair);
  const shot = page.locator("lf-shot");
  // A pointer in use keeps the focus ring, which brings the handle up, off it.
  await view(shot, "Slider").click();
  const comparison = shot.locator(".lf-shotcomparison");
  const handle = comparison.getByRole("slider");
  const face = comparison.locator(".lf-shot-divider-handle");
  await expect(handle).toHaveAccessibleName("Before and After — the navigation rail");
  for (const width of [1200, 390]) {
    await resized(page, width, 900);
    await handle.fill("50");
    await comparison
      .locator(".lf-shotframe")
      .first()
      .evaluate((frame) => scrollBy(0, frame.getBoundingClientRect().top - 140));
    const box = await boxOf(comparison);
    const heights = (await boxesOf(comparison.locator("img"))).map((b) => b.height);
    expect(box.height).toBeGreaterThanOrEqual(Math.max(...heights) - 1);
    // Reading the image keeps the handle faint; aiming at it brings it up.
    await page.mouse.move(box.x + 20, box.y + 40);
    await expect(face).toHaveCSS("opacity", "0.52");
    await face.hover();
    await expect(face).toHaveCSS("opacity", "1");
    const scrolled = await page.evaluate(() => scrollY);
    const grip = await boxOf(face);
    const [x, y] = [grip.x + grip.width / 2, box.y + 80];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 24, y, { steps: 3 });
    await expect(face).toHaveCSS("opacity", "1");
    await page.mouse.up();
    await scrollSettled(page);
    const position = Number(await comparison.getAttribute("data-lf-position"));
    expect(position).toBeGreaterThan(50);
    expect(position).toBeLessThan(100);
    await expect(page.getByRole("dialog", { name: "Image viewer" })).toBeHidden();
    expectNear(await page.evaluate(() => scrollY), scrolled, 1);
  }
});

for (const holder of ["tabs", "pane"] as const) {
  for (const name of ["Pair", "Slider"] as const) {
    test(`a tall shot scrolls its images, then chains to its container (${name} in ${holder})`, async ({
      browser,
      serve,
    }) => {
      const pair = [
        capture(390, 1200, [232, 226, 213]),
        capture(390, 1200, [214, 226, 235]),
      ] as const;
      const body =
        `<div style="block-size:500px;--lf-full-height:1">${shotOf("tall", pair)}</div>` +
        '<p style="min-height:1200px">Reading after the comparison.</p>';
      const html =
        holder === "tabs"
          ? leafPage(
              "Scroll captures",
              `<lf-tabs id="tabs"><lf-tab id="shown" label="Comparison">${body}</lf-tab>` +
                '<lf-tab id="other" label="Other"><p>Another view.</p></lf-tab></lf-tabs>',
            )
          : leafPage(
              "Scroll captures",
              '<lf-pane id="pane" label="Comparison"><header>Comparison</header>' +
                `<section>${body}</section></lf-pane>`,
              { layout: "workspace" },
            );
      const { page } = await openShots(browser, serve, html, pair);
      const shot = page.locator("#tall");
      await view(shot, name).click();
      if (name === "Pair") {
        const room = await boxOf(shot.locator(".lf-shotstage"));
        const frames = await boxesOf(shot.locator(".lf-shotframe"));
        expect(frames).toHaveLength(2);
        expectNear(frames[0]!.y, frames[1]!.y, 1);
        for (const frame of frames) expectInside(frame, room);
      }
      await drawAtActualSize(shot);
      const stage = shot
        .locator(name === "Pair" ? ".lf-shotviewport" : ".lf-shotstage")
        .first();
      await stage.scrollIntoViewIfNeeded();
      expect(
        await stage.evaluate((n) => n.scrollHeight - n.clientHeight),
      ).toBeGreaterThan(0);
      const outer = page.locator(holder === "pane" ? "#pane > section" : "html");
      const rail = shot.locator(".lf-shot-toolbar");
      const [stood, outerStood] = [await boxOf(rail), await scrollTopOf(outer)];
      await stage.hover();
      await page.mouse.wheel(0, 150);
      await expect.poll(() => scrollTopOf(stage)).toBeGreaterThan(0);
      await scrollSettled(
        page,
        name === "Pair" ? "#tall .lf-shotviewport" : "#tall .lf-shotstage",
      );
      expectNear(await scrollTopOf(outer), outerStood, 1);
      const stands = await boxOf(rail);
      expectNear(stands.x, stood.x, 1, { stood, stands });
      expectNear(stands.y, stood.y, 1, { stood, stands });
      if (name === "Pair") {
        await expect(shot.locator(".lf-shotviewport").last()).toHaveJSProperty(
          "scrollTop",
          await scrollTopOf(stage),
        );
      }
      // An edge releases the outer scroller.
      await stage.evaluate((node) => (node.scrollTop = node.scrollHeight));
      await scrollSettled(page);
      await stage.hover();
      await page.mouse.wheel(0, 350);
      await expect.poll(() => scrollTopOf(outer)).toBeGreaterThan(outerStood);
      await scrollSettled(page);
    });
  }
}

test("a shot opens on its focus and keeps the reader's choices when it changes", async ({
  browser,
  serve,
}) => {
  const pair = [
    capture(600, 300, PALE),
    capture(600, 300, PALE, { at: [120, 70], size: [40, 30], rgb: INK }),
  ] as const;
  const source = shotPage(
    "Inspect a focus",
    shotOf("inspected", pair, 'density="2" focus="5 25 100 50"'),
  );
  const { page, served } = await openShots(browser, serve, source, pair);
  const shot = page.locator("#inspected");
  const full = shot.getByRole("checkbox", { name: "Full frame", exact: true });
  await imageOptions(shot).click();
  await expect(full).not.toBeChecked();
  await page.keyboard.press("Escape");
  await drawAtActualSize(shot);
  const image = shot.locator(".lf-shotframe .lf-shotimage").first();
  const [window, drawn] = [await boxOf(image), await boxOf(image.locator("img"))];
  const detail = { window, drawn };
  expectNear(window.width, 100, 1, detail);
  expectNear(window.height, 50, 1, detail);
  expectNear(drawn.width, 300, 1, detail);
  expectNear(drawn.x, window.x - 5, 1, detail);
  expectNear(drawn.y, window.y - 25, 1, detail);
  for (const dir of ["ltr", "rtl"]) {
    await shot.evaluate((node, dir) => ((node as HTMLElement).dir = dir), dir);
    for (const name of ["Slider", "Pixels", "Pair"] as const) {
      await view(shot, name).click();
      await expect(actualSize(shot)).toHaveAttribute("aria-checked", "true");
      const viewport = name === "Pixels" ? shot.locator(".lf-shotpixels") : image;
      expect(
        await viewport.evaluate((node) => [node.clientWidth, node.clientHeight]),
        `${dir} ${name}`,
      ).toEqual([100, 50]);
      // The capture starts at its window's edge, with no strip between them.
      const plane = await boxOf(viewport.locator(".lf-shotplane"));
      const edge = await boxOf(viewport);
      expectNear(plane.x, edge.x - 5, 0.5, { dir, name, plane, edge });
      expectNear(plane.y, edge.y - 25, 0.5, { dir, name, plane, edge });
    }
  }
  await imageOptions(shot).click();
  await full.check();
  const whole = await boxOf(image);
  expectNear(whole.width, 300, 1);
  expectNear(whole.height, 150, 1);
  await full.uncheck();
  await full.focus();
  const wider = source.replace("5 25 100 50", "5 25 120 50");
  await saveSource(served, page, wider);
  await expect(image).toHaveJSProperty("clientWidth", 120);
  await expect(full).toBeFocused();
  await expect(full).not.toBeChecked();
  await expect(actualSize(shot)).toHaveAttribute("aria-checked", "true");
  await saveSource(served, page, wider.replace(' focus="5 25 120 50"', ""));
  await expect(full).toHaveCount(0);
  await expect(image).toHaveJSProperty("clientWidth", 300);
});

// Captures at two widths share no coordinates to slide, flip or subtract.
for (const { name, viewport, sizes, density } of [
  {
    name: "laptop and phone",
    viewport: [1200, 800],
    sizes: [
      [1280, 800],
      [390, 844],
    ],
    density: 1,
  },
  {
    name: "one and two times",
    viewport: [1200, 800],
    sizes: [
      [600, 300],
      [1200, 600],
    ],
    density: 1,
  },
  {
    name: "on a phone",
    viewport: [390, 844],
    sizes: [
      [1280, 800],
      [390, 844],
    ],
    density: 1,
  },
  {
    name: "small at two times",
    viewport: [1200, 800],
    sizes: [
      [400, 200],
      [200, 400],
    ],
    density: 2,
  },
  // The first is capped by the size it was captured at, the second by the window.
  {
    name: "two caps",
    viewport: [1440, 900],
    sizes: [
      [390, 844],
      [780, 1688],
    ],
    density: 2,
  },
] as const) {
  test(`a pair at two widths shows each capture whole (${name})`, async ({
    browser,
    serve,
  }) => {
    const [[w0, h0], [w1, h1]] = sizes;
    const pair = [capture(w0, h0, PALE), capture(w1, h1, WARM)] as const;
    // A view, focus and outlines kept from a pair at one width change nothing.
    const { page } = await openShots(
      browser,
      serve,
      shotPage(
        "Two widths",
        shotOf(
          "widths",
          pair,
          `density="${density}" before-label="Laptop" after-label="Phone" ` +
            'view="slider" focus="10 10 260 190" outlines',
        ),
      ),
      pair,
      { viewport: { width: viewport[0], height: viewport[1] } },
    );
    const shot = page.locator("#widths");
    await expect(shot.locator(".lf-error")).toHaveCount(0);
    await expect(shot.getByRole("radio")).toHaveCount(0);
    await expect(imageOptions(shot)).toHaveCount(0);
    // The rectangle that marks a focus in the full frame.
    expect(
      await shot
        .locator(".lf-shotplane")
        .evaluateAll((planes) =>
          planes.map((plane) => getComputedStyle(plane, "::after").content),
        ),
    ).toEqual(["none", "none"]);
    const names = shot.locator(".lf-shotframe .lf-shotcap");
    await expect(names).toHaveText(["Laptop", "Phone"]);
    const images = await boxesOf(shot.locator(".lf-shotframe img"));
    const frames = await boxesOf(shot.locator(".lf-shotframe .lf-shotviewport"));
    const labels = await boxesOf(names);
    expect(images).toHaveLength(2);
    for (const [i, image] of images.entries()) {
      const [width, height] = sizes[i]!;
      const detail = { image, frame: frames[i], label: labels[i] };
      // Each frame ends where its capture does, so no blank page seems to follow it, and
      // its name stands over it.
      for (const side of ["x", "y", "width", "height"] as const)
        expectNear(frames[i]![side], image[side], 1.5, detail);
      expectNear(labels[i]!.x, image.x, 3, detail);
      expect(labels[i]!.y).toBeLessThan(image.y);
      expectNear(image.width / image.height / (width / height), 1, 0.02, detail);
      expect(image.width).toBeLessThanOrEqual(width / density + 1);
      expect(image.height).toBeLessThanOrEqual(viewport[1]);
      expect(image.x).toBeGreaterThanOrEqual(0);
      expect(image.x + image.width).toBeLessThanOrEqual(viewport[0]);
    }
    const [before, after] = [images[0]!, images[1]!];
    expect(before.x + before.width).toBeLessThan(after.x);
    expectNear(before.y, after.y, 1);
    // The header holds no empty row above the names.
    const tools = await boxOf(shot.locator(".lf-shot-tools"));
    expect(labels[0]!.y - tools.y - tools.height).toBeLessThan(40);
    await shot.getByRole("link", { name: "Open Phone image" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
}

test("a shot fits both wide captures and keeps actual size across views", async ({
  browser,
  serve,
}) => {
  const pair = [capture(1200, 400, PALE), capture(1200, 400, WARM)] as const;
  const { page } = await openShots(
    browser,
    serve,
    shotPage(
      "Wide pair",
      `<div style="block-size:500px;--lf-full-height:1">${shotOf("wide", pair)}</div>`,
    ),
    pair,
    { viewport: { width: 695, height: 900 } },
  );
  const shot = page.locator("#wide");
  const stage = shot.locator(".lf-shotstage");
  const frames = shot.locator(".lf-shotframe");
  await view(shot, "Pair").click();
  const places = async () => ({
    pair: await boxOf(view(shot, "Pair")),
    slider: await boxOf(view(shot, "Slider")),
    pixels: await boxOf(view(shot, "Pixels")),
    options: await boxOf(imageOptions(shot)),
  });
  const controls = await places();
  const row = Object.values(controls);
  expect(Math.max(...row.map(({ y }) => y))).toBeLessThan(
    Math.min(...row.map(({ y, height }) => y + height)),
  );

  const expectFitted = async () => {
    expect(await showsWhole(stage)).toBe(true);
    const room = await boxOf(stage);
    for (const frame of await boxesOf(frames)) expectInside(frame, room);
  };
  await expectFitted();
  const [before, after] = await boxesOf(frames);
  expect(after!.y).toBeGreaterThanOrEqual(before!.y + before!.height);
  expectNear(after!.x, before!.x, 1);
  expect(after!.y + after!.height).toBeLessThanOrEqual(900);
  const { width } = await boxOf(frames.first().locator("img"));
  expect(width).toBeLessThanOrEqual(650);
  await imageOptions(shot).click();
  const fit = shot.getByRole("radio", { name: "Fit", exact: true });
  await fit.hover();
  await expect(fit).toHaveAccessibleDescription(
    `Fit · ${Math.round((100 * width) / 1200)}%`,
  );
  // By keyboard, the options open on the chosen size, an arrow key chooses, and Enter
  // puts them away.
  await imageOptions(shot).click();
  await expect(fit).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(fit).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(actualSize(shot)).toBeFocused();
  await expect(actualSize(shot)).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Enter");
  await expect(actualSize(shot)).toBeHidden();
  await expect(imageOptions(shot)).toBeFocused();
  expect(await places()).toEqual(controls);

  // The two captures pan together under their labels, inside a stage that stays still.
  const labels = shot.locator(".lf-shot-frame-label");
  const named = await boxesOf(labels);
  const panes = shot.locator(".lf-shotviewport");
  const room = await stage.evaluate((node) => {
    const style = getComputedStyle(node);
    return (
      node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    );
  });
  expectNear((await boxOf(panes.first())).width, room - 2, 2);
  const panned = () => panes.first().evaluate((node) => node.scrollLeft);
  await panes.first().hover();
  await page.mouse.wheel(180, 0);
  await expect.poll(panned).toBeGreaterThan(0);
  await scrollSettled(page, "#wide .lf-shotviewport", "x");
  await expect(panes.last()).toHaveJSProperty("scrollLeft", await panned());
  expect(await boxesOf(labels)).toEqual(named);
  expect(await stage.evaluate((node) => [node.scrollTop, node.scrollLeft])).toEqual([
    0, 0,
  ]);
  for (const name of ["Slider", "Pixels", "Pair"] as const) {
    await view(shot, name).click();
    await expect(shot).toHaveAttribute("data-lf-shot-mode", name.toLowerCase());
    await expect(actualSize(shot)).toHaveAttribute("aria-checked", "true");
    expect(await places()).toEqual(controls);
    const image =
      name === "Pixels"
        ? shot.locator(".lf-shotpixels img")
        : frames.first().locator("img");
    expectNear((await boxOf(image)).width, 1200, 1);
    const scroller = name === "Pair" ? panes.first() : stage;
    expect(
      await scroller.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeGreaterThan(0);
  }
  await imageOptions(shot).click();
  await fit.click();
  await page.keyboard.press("Escape");
  for (const name of ["Slider", "Pixels"] as const) {
    await view(shot, name).click();
    await expect(shot).toHaveAttribute("data-lf-shot-mode", name.toLowerCase());
    expect(await places()).toEqual(controls);
    await view(shot, "Pair").click();
    await expectFitted();
  }
});
