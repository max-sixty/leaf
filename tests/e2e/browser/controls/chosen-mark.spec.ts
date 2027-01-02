/** The one mark of a set of choices (`data-lf-one-mark`, or segmented radios): it slides to the choice the
 *  user presses, and shows in place on one that a key steps to. */
import type { Locator } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { tokenColor } from "../../harness/rings.ts";
import { leafPage } from "../../harness/serve.ts";
import { oneFrame, openPage, tabOnto } from "../../harness/waits.ts";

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

// Where the ground of a segmented `fieldset`'s chosen option is drawn, from its left edge,
// and how many grounds it draws by their edges, its slide held at `progress`.
const groundOf = (set: Locator, progress?: number) =>
  set.evaluate((fieldset, at) => {
    const edge = fieldset.getBoundingClientRect().left;
    const slide = document
      .getAnimations()
      .find(
        ({ effect }) => effect instanceof KeyframeEffect && effect.target === fieldset,
      );
    slide?.pause();
    if (slide && at !== undefined)
      slide.currentTime = at * Number(slide.effect!.getTiming().duration);
    const own = [...fieldset.querySelectorAll("label")].filter(
      (label) => !getComputedStyle(label).borderTopColor.endsWith(", 0)"),
    );
    const drawn = getComputedStyle(fieldset, "::after");
    return {
      sliding: Boolean(slide),
      grounds: own.length + Number(drawn.content !== "none"),
      left: slide
        ? parseFloat(drawn.left)
        : own[0]!.getBoundingClientRect().left - edge,
    };
  }, progress);

const toneRadios = `<fieldset id="tone" class="lf-radio-group"><legend>Tone</legend>${[
  "Quiet",
  "Bold",
  "Loud",
]
  .map(
    (name, i) =>
      `<label><input type="radio" name="tone" value="${name}"${i ? "" : " checked"}> ${name}</label>`,
  )
  .join("")}</fieldset>`;

test(
  "the ground of a page's segmented radios slides to the option pressed",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage("Card", `<h1 id="h">Card</h1><form>${toneRadios}</form>`, {
        head: "<style>:root { --lf-motion-fold: 60s; }</style>",
      }),
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openPage(page, served.url);
    const set = page.locator("#tone");
    const option = (name: string) => set.locator("label", { hasText: name });
    const press = async (name: string) => {
      await option(name).click();
      await expect(option(name).getByRole("radio")).toBeChecked();
      await oneFrame(page);
      return groundOf(set, 0);
    };
    const quiet = await groundOf(set);
    expect(quiet).toMatchObject({ sliding: false, grounds: 1 });

    const first = await press("Loud");
    expect(first).toMatchObject({ sliding: true, grounds: 1 });
    expect(first.left).toBeCloseTo(quiet.left, 0);

    const midway = await groundOf(set, 0.1);
    expect(midway.left).toBeGreaterThan(quiet.left + 5);
    const second = await press("Bold");
    expect(second).toMatchObject({ sliding: true, grounds: 1 });
    expect(second.left).toBeCloseTo(midway.left, 0);

    // A key takes the ground with it, one still on its way included.
    await page.keyboard.press("ArrowRight");
    await expect(option("Loud").getByRole("radio")).toBeChecked();
    await oneFrame(page);
    expect(await groundOf(set)).toMatchObject({ sliding: false, grounds: 1 });
  },
);

test(
  "a preset and Reset slide the ground too, which waits for the press",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const preset = (name: string, tone: string) =>
      `<button id="${name}" type="button" commandfor="card" command="--set" value="tone=${tone}">${name}</button>`;
    const served = await serve(
      leafPage(
        "Card",
        '<lf-group id="ask"><h1 id="h">How should the card look?</h1><lf-playground id="card" controls="top">' +
          `<form><fieldset>${preset("Dense", "Loud")}${preset("Airy", "Quiet")}</fieldset>${toneRadios}` +
          '<button type="reset">Reset</button><button>Use this</button></form></lf-playground></lf-group>',
        { head: "<style>:root { --lf-motion-fold: 60s; }</style>" },
      ),
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openPage(page, served.url);
    const set = page.locator("#tone");
    const option = (name: string) => set.locator("label", { hasText: name });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const chosen = async (name: string) => {
      await expect(option(name).getByRole("radio")).toBeChecked();
      await oneFrame(page);
      return groundOf(set, 0);
    };
    const previewed = (name: string) =>
      expect(option(name)).toHaveAttribute("data-lf-playground-would", "on");
    const quiet = await groundOf(set);

    await button("Dense").hover();
    await previewed("Loud");
    expect(await groundOf(set)).toEqual(quiet);
    await button("Dense").click();
    const pressed = await chosen("Loud");
    expect(pressed).toMatchObject({ sliding: true, grounds: 1 });
    expect(pressed.left).toBeCloseTo(quiet.left, 0);

    // The next preset previews while the ground is on its way, and by key.
    await groundOf(set, 0.1);
    await button("Airy").hover();
    await previewed("Quiet");
    expect(await groundOf(set)).toMatchObject({ sliding: true, grounds: 1 });
    await tabOnto(button("Airy"));
    await page.keyboard.press("Enter");
    expect(await chosen("Quiet")).toMatchObject({ sliding: true, grounds: 1 });

    for (const reset of [
      () => button("Reset").click(),
      () => page.keyboard.press("Alt+0"),
    ]) {
      await option("Bold").click();
      await chosen("Bold");
      await reset();
      expect(await chosen("Quiet")).toMatchObject({ sliding: true, grounds: 1 });
    }

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => groundOf(set)).toEqual(quiet);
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
