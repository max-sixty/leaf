/** Readings of options and the user's answers shared across the options specs. */
import { expect, type Locator, type Page } from "playwright/test";
import { type Rgb, samplePng } from "../../harness/rings.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";

export const ground = (locator: Locator) =>
  locator.evaluate((el) => getComputedStyle(el).backgroundColor);

/** The width an element's outline draws at: `outline: none` computes to 3px. */
export const outlineWidth = (locator: Locator) =>
  locator.evaluate((el) => {
    const style = getComputedStyle(el);
    return style.outlineStyle === "none" ? 0 : Number.parseFloat(style.outlineWidth);
  });

export const borderWidth = (locator: Locator) =>
  locator.evaluate((el) => {
    const style = getComputedStyle(el);
    return style.borderTopStyle === "none"
      ? 0
      : Number.parseFloat(style.borderTopWidth);
  });

/** Any CSS colour, `oklab(…)` included, as the sRGB a screenshot holds. */
export async function paintedRgb(page: Page, colour: string): Promise<Rgb> {
  return page.evaluate((fill) => {
    const context = document
      .createElement("canvas")
      .getContext("2d", { willReadFrequently: true })!;
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = fill;
    context.fillStyle = getComputedStyle(probe).color;
    probe.remove();
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return [r!, g!, b!] as const;
  }, colour);
}

/** The selected mark's square is ink around a check cut out of its centre. The square is
 *  `::before`, which no script can measure, and a card's mark also holds its digit's
 *  seat, so the square is where the ink stands in the mark's box. */
export async function expectSelectedMark(mark: Locator): Promise<void> {
  const page = mark.page();
  const ink = await paintedRgb(
    page,
    await mark.evaluate((el) => getComputedStyle(el, "::before").backgroundColor),
  );
  const shot = await mark.screenshot({ animations: "disabled" });
  const { width, height } = await samplePng(page, shot, []);
  const { pixels } = await samplePng(
    page,
    shot,
    Array.from({ length: width * height }, (_, i) => [
      i % width,
      Math.floor(i / width),
    ]),
  );
  const inked = pixels.map(
    (pixel) => pixel.reduce((sum, c, i) => sum + Math.abs(c - ink[i]!), 0) < 40,
  );
  const at = inked.flatMap((is, i) => (is ? [[i % width, Math.floor(i / width)]] : []));
  expect(at.length, "the selected mark draws no ink").toBeGreaterThan(0);
  const middle = (axis: 0 | 1) => {
    const along = at.map((point) => point[axis]!);
    return Math.floor((Math.min(...along) + Math.max(...along) + 1) / 2);
  };
  const [x, y] = [middle(0), middle(1)];
  let bare = 0;
  for (let dy = -3; dy <= 3; dy += 1) {
    for (let dx = -3; dx <= 3; dx += 1) {
      if (!inked[(y + dy) * width + x + dx]) bare += 1;
    }
  }
  expect(bare, "the selected mark has no filled centre").toBeLessThan(44);
  expect(bare, "the selected mark has no cut-out check").toBeGreaterThan(5);
}

/** The last letter of each option of `group` that shows as picked. */
export const pickedOptions = (page: Page, group: string) =>
  page
    .locator(`#${group} > lf-option[selected]`)
    .evaluateAll((options) => options.map((option) => option.id.at(-1)).join(""));

interface Action {
  readonly kind: "action";
  readonly id: string;
  readonly author: string;
  readonly widget: string;
  readonly verb: string;
  readonly detail: { readonly value: readonly string[] };
}

/** The page's logged widget actions, in the order the log holds them. */
export async function loggedActions(served: ServedPage): Promise<Action[]> {
  return (await served.readEvents()).filter(
    (event) => event.kind === "action",
  ) as unknown as Action[];
}

/** What each logged action says its widget holds. */
export const loggedValues = async (served: ServedPage) =>
  (await loggedActions(served)).map((action) => action.detail.value);

/** A mark's corner radius as a fraction of its box: half is a circle. */
export const markCorner = (mark: Locator) =>
  mark.evaluate((el) => {
    const style = getComputedStyle(el, "::before");
    const radius = style.borderTopLeftRadius;
    return radius.endsWith("%")
      ? Number.parseFloat(radius) / 100
      : Number.parseFloat(radius) / Number.parseFloat(style.width);
  });

export const ROW_OPTIONS_PAGE = leafPage(
  "row options",
  `<h1 id="h">The run</h1>
<lf-group id="when-decision" label="When should it run?"><h2 id="when-decision-h">When should it run?</h2>
<lf-options id="when">
  <lf-option id="wh-night">At night, while the deploy queue is empty and nobody is
  waiting on the build, so a failure costs nobody an afternoon, though nobody is awake
  to see it fail either, and the morning starts with whatever it left behind</lf-option>
  <lf-option id="wh-day">During the day, when someone is watching it</lf-option>
</lf-options></lf-group>`,
);
