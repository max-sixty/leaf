/** The wt-merge example's film: its keyboard routes, step inspection and availability,
 *  terminal seek, and its outcomes on a phone. */
import { expect, test } from "../../harness/fixtures.ts";
import { openPage, resized, scrollSettled } from "../../harness/waits.ts";
import { WT_MERGE_HTML, WT_MERGE_OPTIONS } from "../navigation/helpers.ts";

test.use({ watchShifts: false });

test("merge film keyboard routes hold steps and respect the scrubber", async ({
  page,
  serve,
}) => {
  const served = await serve(WT_MERGE_HTML, WT_MERGE_OPTIONS);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await expect(page.locator("#lede .by-mouse")).toBeVisible();
  await expect(page.locator("#lede .by-touch")).toBeHidden();
  // Freeze `time` before pausing so a slow IPC gap between install and pauseAt
  // cannot advance the fake clock past the pause target.
  await page.clock.setFixedTime(0);
  await page.clock.pauseAt(0);

  const play = page.locator(".film-play");
  await page.locator("#step-rebase button").click();
  await play.click();
  await play.press("ArrowLeft");
  await expect(page.locator("#step-squash")).toHaveAttribute("data-now", "");
  await expect(play).toHaveText("Play");

  const held = await page.locator(".film-scrub").inputValue();
  await page.locator("#step-squash button").click();
  expect(await page.locator(".film-scrub").inputValue()).toBe(held);

  await play.press("ArrowRight");
  await expect(page.locator("#step-rebase")).toHaveAttribute("data-now", "");
  await expect(play).toHaveText("Play");

  await play.click();
  await page.locator(".film-scrub").press("Home");
  await expect(page.locator(".film-scrub")).toHaveValue("0");
  await expect(play).toHaveText("Play");
});

test("merge film inspection and step availability follow the run", async ({
  page,
  serve,
}) => {
  const served = await serve(WT_MERGE_HTML, WT_MERGE_OPTIONS);
  await openPage(page, served.url);
  await resized(page, 390, 900);

  const inspect = page.getByRole("button", { name: "Inspect next element" });
  await inspect.click();
  await expect(page.locator(".film-picked:visible")).toHaveCount(1);

  await page.locator(".film-settings summary").click();
  await page.getByLabel("--no-remove", { exact: true }).check();
  for (let i = 0; i < 8; i += 1) {
    await inspect.click();
  }
  await expect(page.locator(".film-inspect strong")).toHaveText("ref feature");
  await expect(page.locator(".film-inspect span")).toContainText("Kept");

  await page.locator(".film-settings summary").click();
  await page.getByLabel("--no-squash", { exact: true }).check();
  await page.getByLabel("--no-rebase", { exact: true }).check();
  await page.locator("#step-end button").click();
  await expect(page.locator(".film-caption")).toContainText("Rebase refused");
  await expect(page.locator("#step-merge button")).toBeDisabled();

  await page.locator(".film-settings summary").click();
  await page.getByLabel("--no-rebase", { exact: true }).uncheck();
  await expect(page.locator("#step-merge button")).toBeEnabled();
});

test("merge film terminal seeks to the result it reports", async ({ page, serve }) => {
  const served = await serve(WT_MERGE_HTML, WT_MERGE_OPTIONS);
  await openPage(page, served.url);
  await resized(page, 390, 900);

  await page.locator("#step-end button").click();
  await page.locator(".film-phone-terminal summary").click();
  const line = page.getByRole("button", { name: "✓ Squashed @ cb12e61", exact: true });
  await line.focus();
  await line.press("Enter");
  await expect(line).toBeVisible();
  await expect(line).toBeFocused();
  await expect(page.locator("#step-squash")).toHaveAttribute("data-now", "");
  await expect(page.locator(".film-phone-latest")).toHaveText("✓ Squashed @ cb12e61");
  await expect(page.locator(".film-phone-tree").last()).toContainText("clean");
  await expect(page.locator('[data-label="commit cb12e61"]:visible')).toBeVisible();
  await expect(page.locator(".film-play")).toHaveText("Play");

  // CSS hides the same terminal. The browser holds its open state and scroll.
  const terminal = page.locator(".film-phone-terminal");
  const log = terminal.locator("[data-lf-scroll]");
  const heldLog = await log.elementHandle();
  try {
    const offset = await log.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    });
    expect(offset).toBeGreaterThan(0);

    await resized(page, 1440, 900);
    await expect(terminal).toBeHidden();
    await resized(page, 390, 900);
    await expect(terminal).toHaveAttribute("open", "");
    expect(await log.evaluate((el, original) => el === original, heldLog)).toBe(true);
    expect(await log.evaluate((el) => el.scrollTop)).toBe(offset);
  } finally {
    await heldLog.dispose();
  }
  await line.press("Space");
  await expect(line).toBeFocused();
});

test("merge film steps from a terminal line keep focus on the nearest line", async ({
  page,
  serve,
}) => {
  const served = await serve(WT_MERGE_HTML, WT_MERGE_OPTIONS);
  await openPage(page, served.url);
  await resized(page, 1280, 900);

  const play = page.locator(".film-play");
  await play.focus();
  for (let i = 0; i < 3; i += 1) {
    await page.keyboard.press("ArrowRight");
  }
  await expect(page.locator("#step-rebase")).toHaveAttribute("data-now", "");

  const lines = page.locator(".film-terminal-line");
  const original = await lines.last().getAttribute("data-line");
  expect(original).not.toBeNull();
  await lines.last().focus();

  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#step-squash")).toHaveAttribute("data-now", "");
  await expect(
    page.locator(`.film-terminal-line[data-line="${original}"]`),
  ).toHaveCount(0);
  await expect(lines.last()).toBeFocused();

  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#step-rebase")).toHaveAttribute("data-now", "");
});

test("merge film steps have a keyboard route", async ({ page, serve }) => {
  const served = await serve(WT_MERGE_HTML, WT_MERGE_OPTIONS);
  await openPage(page, served.url);

  const end = page.locator("#step-end button");
  await end.evaluate((button: HTMLButtonElement) => button.click());

  for (let i = 0; i < 100; i += 1) {
    await page.keyboard.press("Tab");
    const stepId = await page.evaluate(
      () => document.activeElement?.closest("li")?.id ?? null,
    );
    if (stepId === "step-setup") break;
  }
  expect(
    await page.evaluate(() => document.activeElement?.closest("li")?.id ?? null),
  ).toBe("step-setup");
  await expect(page.locator("#step-setup button")).toBeFocused();
  await expect(page.locator("#step-setup button:focus-visible")).toHaveCount(1);

  for (const key of ["Space", "Enter"] as const) {
    await end.evaluate((button: HTMLButtonElement) => button.click());
    await page.keyboard.press(key);
    await expect(page.locator("#step-setup")).toHaveAttribute("data-now", "");
    await expect(page.locator(".film-play")).toHaveText("Play");
    await expect(
      page.locator('.film-desktop [data-label="commit b72c9e4"]'),
    ).toBeVisible();
  }

  // A step selected during playback holds its outcome so the explanation stays open.
  await page.locator(".film-play").click();
  await expect(page.locator(".film-play")).toHaveText("Pause");
  await page.locator("#step-rebase button").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#step-rebase")).toHaveAttribute("data-now", "");
  await expect(page.locator(".film-play")).toHaveText("Play");
  await expect(
    page.locator('.film-desktop [data-label="commit f62bab1"]'),
  ).toBeVisible();
});

test("merge film refuses unknown seek chapters", async ({ page, serve }) => {
  const served = await serve(WT_MERGE_HTML, WT_MERGE_OPTIONS);
  await openPage(page, served.url);

  const film = page.locator("#merge-film");
  const accepted = await film.evaluate((el) => {
    const source = document.createElement("button");
    source.value = "constructor";
    return el.dispatchEvent(
      new CommandEvent("command", {
        command: "--seek",
        source,
        cancelable: true,
      }),
    );
  });
  expect(accepted).toBe(false);
  await expect(page.locator("#step-setup")).toHaveAttribute("data-now", "");
});

test(
  "a step pressed on a phone brings the film into view",
  { tag: "@webkit" },
  async ({ browser, browserName, serve }) => {
    test.skip(browserName === "firefox", "Playwright's Firefox emulates no phone");
    const served = await serve(WT_MERGE_HTML, WT_MERGE_OPTIONS);
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await openPage(await context.newPage(), served.url);
    await expect(page.locator("#lede .by-touch")).toBeVisible();
    await expect(page.locator("#lede .by-mouse")).toBeHidden();

    for (const step of ["merge", "setup"] as const) {
      const button = page.locator(`#step-${step} button`);
      await button.scrollIntoViewIfNeeded();
      await scrollSettled(page);
      await button.tap();
      await scrollSettled(page);
      await expect(page.locator(`#step-${step}`)).toHaveAttribute("data-now", "");
      const box = await page.locator("#merge-film").boundingBox();
      expect(box, step).not.toBeNull();
      if (box) {
        expect(box.y, step).toBeGreaterThanOrEqual(0);
        expect(box.y, step).toBeLessThan(200);
      }
    }
  },
);

test("merge film shows its whole phone stage in a laptop-height pane", async ({
  page,
  serve,
}) => {
  const served = await serve(WT_MERGE_HTML, WT_MERGE_OPTIONS);
  await openPage(page, served.url);
  await resized(page, 800, 720);

  const film = page.locator("#merge-film");
  await expect(film.locator(".film-phone")).toBeVisible();
  const geometry = await film.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    const stage = el.querySelector<HTMLElement>(".film-stage");
    const terminal = stage?.querySelector<HTMLElement>(".film-phone-terminal");
    if (!stage || !terminal) {
      throw new Error("missing .film-stage or .film-phone-terminal");
    }
    return {
      clipped: stage.scrollHeight - stage.clientHeight,
      terminalBottom: terminal.getBoundingClientRect().bottom,
      stageBottom: stage.getBoundingClientRect().bottom,
      shownBottom: Math.min(
        el.getBoundingClientRect().top + el.clientTop + el.clientHeight,
        window.innerHeight,
      ),
    };
  });
  expect(geometry.clipped, JSON.stringify(geometry)).toBeLessThanOrEqual(1);
  expect(geometry.terminalBottom, JSON.stringify(geometry)).toBeLessThanOrEqual(
    geometry.stageBottom,
  );
  expect(geometry.stageBottom, JSON.stringify(geometry)).toBeLessThanOrEqual(
    geometry.shownBottom,
  );
});

test("merge film phone holds readable outcomes and preserves them on reflow", async ({
  browser,
  browserName,
  serve,
}) => {
  test.skip(browserName === "firefox", "Playwright's Firefox emulates no phone");
  const served = await serve(WT_MERGE_HTML, WT_MERGE_OPTIONS);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    const page = await openPage(await context.newPage(), served.url);
    const film = page.locator("#merge-film");
    await expect(film.locator(".film-phone")).toBeVisible();

    const sizes = await page
      .locator(".film-phone svg text")
      .evaluateAll((nodes) =>
        nodes
          .filter((n) => n.textContent !== "fork")
          .map(
            (n) =>
              Number.parseFloat(getComputedStyle(n).fontSize) *
              (n as unknown as SVGGraphicsElement).getScreenCTM()!.a,
          ),
      );
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(14);

    for (let i = 0; i < 5; i += 1) {
      await page.getByRole("button", { name: "Next step", exact: true }).tap();
    }
    await expect(page.locator("#step-merge")).toHaveAttribute("data-now", "");

    // Main and feature now name the same commit; both labels must remain legible.
    const visible = await page
      .locator('.film-phone [data-label^="ref "]')
      .evaluateAll((nodes) =>
        nodes
          .filter((n) => Number(n.getAttribute("opacity")) >= 0.3)
          .map((n) => ({
            label: (n as HTMLElement).dataset["label"],
            top: n.getBoundingClientRect().top,
          })),
      );
    expect(new Set(visible.map((ref) => ref.label))).toEqual(
      new Set(["ref main", "ref feature"]),
    );
    expect(Math.abs(visible[0]!.top - visible[1]!.top)).toBeGreaterThanOrEqual(20);

    await page.locator(".film-settings summary").tap();
    await page.locator("input[name=film-flag-ff]").tap();
    await expect(page.locator("#step-merge")).toHaveAttribute("data-now", "");
    await expect(
      page.locator('.film-phone [data-label="commit cc2c26f"]'),
    ).toBeVisible();
    await expect(page.locator(".film-phone-latest")).toContainText("Merged to main");

    const position = await page.locator(".film-scrub").inputValue();
    await resized(page, 1440, 900);
    await expect(film.locator(".film-phone")).toBeHidden();
    expect(await page.locator(".film-scrub").inputValue()).toBe(position);
    await expect(page.locator("#step-merge")).toHaveAttribute("data-now", "");

    await resized(page, 320, 844);
    await expect(film.locator(".film-phone")).toBeVisible();
    expect(await page.locator(".film-scrub").inputValue()).toBe(position);
    // The browser keeps the settings disclosure open across the round trip.
    await expect(page.locator(".film-settings")).toHaveAttribute("open", "");

    await page.locator("input[name=film-flag-hookFails]").tap();
    await page.locator(".film-scrub").focus();
    await page.keyboard.press("End");
    await expect(page.locator("#step-premerge")).toHaveAttribute("data-state", "fail");
    await expect(
      page.locator('.film-phone [data-label="commit e90b4f6"]'),
    ).toBeVisible();
    await expect(page.locator('.film-phone-tree[data-gone="true"]')).toHaveCount(0);

    await page.locator("#step-setup button").tap();
    await scrollSettled(page);
    expect((await film.boundingBox())!.y).toBeGreaterThanOrEqual(0);
    await expect(page.locator(".film-settings")).not.toHaveAttribute("open", "");
    await expect(page.locator('.film-phone-tree[data-gone="true"]')).toHaveCount(0);
    await expect(
      page.locator('.film-phone [data-label="commit b72c9e4"]'),
    ).toBeVisible();
    await expect(page.locator(".film-play")).toHaveText("Play");
  } finally {
    await context.close();
  }
});
