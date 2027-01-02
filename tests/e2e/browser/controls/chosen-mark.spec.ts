/** The one mark of a set of choices (`data-lf-one-mark`): it slides to the choice the
 *  user presses, and shows in place on one that a key steps to. */
import type { Locator } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { tokenColor } from "../../harness/rings.ts";
import { leafPage } from "../../harness/serve.ts";
import { oneFrame, openPage } from "../../harness/waits.ts";

// Where the mark of `name`'s tab is drawn, and whether it is on its way there. A page
// whose slide lasts a minute holds it in flight, so each reading places it by hand.
const markOf = (tab: Locator, progress?: number) =>
  tab.locator(".lf-tab-name").evaluate((name, at) => {
    const box = name.getBoundingClientRect();
    const slide = document
      .getAnimations()
      .find(({ effect }) => effect instanceof KeyframeEffect && effect.target === name);
    if (!slide) return { sliding: false, left: box.left, width: box.width };
    slide.pause();
    if (at !== undefined)
      slide.currentTime = at * Number(slide.effect!.getTiming().duration);
    const drawn = getComputedStyle(name, "::before");
    return {
      sliding: drawn.content !== "none",
      left: box.left + parseFloat(drawn.left),
      width: parseFloat(drawn.width),
    };
  }, progress);

// How many tabs draw a mark, each in the open tab's ink at its foot.
const marksDrawn = (strip: Locator) =>
  strip
    .locator(".lf-tab-name")
    .evaluateAll(
      (names) =>
        names.flatMap((name) =>
          [getComputedStyle(name), getComputedStyle(name, "::before")].filter(
            ({ content, borderBottomWidth, borderBottomColor, borderBottomStyle }, i) =>
              (i === 0 || content !== "none") &&
              borderBottomStyle === "solid" &&
              parseFloat(borderBottomWidth) > 0 &&
              borderBottomColor !== "rgba(0, 0, 0, 0)",
          ),
        ).length,
    );

test(
  "the mark of a set slides to the choice pressed and shows in place on one stepped to",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const panels = ["Plan", "Costs and dates", "Risks"]
      .map((name, i) => `<lf-tab id="p${i}" label="${name}"><p>${name}</p></lf-tab>`)
      .join("");
    const served = await serve(
      leafPage("Trip", `<lf-tabs id="trip">${panels}</lf-tabs>`, {
        head: "<style>:root { --lf-motion-fold: 60s; }</style>",
      }),
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openPage(page, served.url);
    const strip = page.getByRole("tablist");
    const tab = (name: string) => strip.getByRole("tab", { name });
    const plan = await markOf(tab("Plan"));
    const costs = await markOf(tab("Costs and dates"));
    expect(plan.sliding).toBe(false);

    await test.step("a press slides it from the choice left", async () => {
      await tab("Costs and dates").click();
      await expect(tab("Costs and dates")).toHaveAttribute("aria-selected", "true");
      await expect
        .poll(async () => (await markOf(tab("Costs and dates"))).sliding)
        .toBe(true);
      const start = await markOf(tab("Costs and dates"), 0);
      expect(start.left).toBeCloseTo(plan.left, 0);
      expect(start.width).toBeCloseTo(plan.width, 0);
      expect(await marksDrawn(strip)).toBe(1);
      const end = await markOf(tab("Costs and dates"), 0.999);
      expect(end.left).toBeCloseTo(costs.left, 0);
      expect(end.width).toBeCloseTo(costs.width, 0);
    });

    await test.step("a second press carries on from where it is", async () => {
      const midway = await markOf(tab("Costs and dates"), 0.1);
      expect(midway.left).toBeGreaterThan(plan.left + 5);
      expect(midway.left).toBeLessThan(costs.left - 5);
      await tab("Risks").click();
      await expect.poll(async () => (await markOf(tab("Risks"))).sliding).toBe(true);
      const start = await markOf(tab("Risks"), 0);
      expect(start.left).toBeCloseTo(midway.left, 0);
      expect(start.width).toBeCloseTo(midway.width, 0);
      expect(await marksDrawn(strip)).toBe(1);
    });

    await test.step("a key shows it in place, one still on its way included", async () => {
      await page.keyboard.press("ArrowLeft");
      await expect(tab("Costs and dates")).toHaveAttribute("aria-selected", "true");
      await oneFrame(page);
      expect(await marksDrawn(strip)).toBe(1);
      expect(await markOf(tab("Costs and dates"))).toEqual(costs);
      await page.keyboard.press("ArrowRight");
      await expect(tab("Risks")).toHaveAttribute("aria-selected", "true");
      await oneFrame(page);
      expect((await markOf(tab("Risks"))).sliding).toBe(false);
      await page.keyboard.press("ArrowLeft");
      await expect(tab("Costs and dates")).toHaveAttribute("aria-selected", "true");
      await tab("Plan").click();
      await expect.poll(async () => (await markOf(tab("Plan"))).sliding).toBe(true);
      expect((await markOf(tab("Plan"), 0)).left).toBeCloseTo(costs.left, 0);
    });

    await test.step("a user who asked for less motion sees it in place", async () => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect.poll(async () => (await markOf(tab("Plan"))).sliding).toBe(false);
      await tab("Risks").click();
      await expect(tab("Risks")).toHaveAttribute("aria-selected", "true");
      await oneFrame(page);
      expect((await markOf(tab("Risks"))).sliding).toBe(false);
      expect(await marksDrawn(strip)).toBe(1);
    });
  },
);

test("a tab's own search mark stays on it as the open tab's mark slides to it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Trip",
      '<lf-tabs id="trip"><lf-tab id="plan" label="Plan"><p>The hut by the lake</p></lf-tab>' +
        '<lf-tab id="risks" label="Risks"><p>The hut may be full</p></lf-tab></lf-tabs>',
      { head: "<style>:root { --lf-motion-fold: 60s; }</style>" },
    ),
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openPage(page, served.url);
  const risks = page.getByRole("tab", { name: "Risks" });
  const line = async (pseudo: "before" | "after") =>
    risks
      .locator(".lf-tab-name")
      .evaluate(
        (name, box) => getComputedStyle(name, `::${box}`).borderTopColor,
        pseudo,
      );
  await page.keyboard.press("/");
  await page.getByRole("searchbox", { name: "Search page text" }).fill("hut");
  await expect(risks).toHaveAttribute("data-lf-tab-mark", "match");
  const warn = await tokenColor(page, "--lf-warn");
  expect(await line("after")).toBe(warn);

  await risks.click();
  await expect.poll(async () => (await markOf(risks)).sliding).toBe(true);
  expect(await line("before")).toBe("rgba(0, 0, 0, 0)");
  expect(await line("after")).toBe(warn);
});
