/** What options draw to say how many may stand, which is picked, which is recommended,
 *  and where the user is: marks, digits, washes, edges, rings, chips and the check's pop. */
import type { Locator, Page } from "playwright/test";
import type * as MotionTiming from "../../../in_page/motion_timing.ts";
import type * as WalkWords from "../../../in_page/walk_words.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  CHIP_PAGE,
  QUESTION_PAGE,
  QUESTION_SHAPES_PAGE,
  SETTLED_PAGE,
} from "../../harness/pages.ts";
import {
  markEdges,
  readMark,
  type Rgb,
  samplePng,
  tokenColour,
} from "../../harness/rings.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  compareWith,
  openPage,
  rendered,
  resized,
  roundTrip,
  tabOnto,
  waitForRevision,
} from "../../harness/waits.ts";
import {
  boxOf,
  expectKeyFaces,
  HOLD_MOTION,
  QUESTION_WITH_CONTEXT_PAGE,
} from "../widgets/helpers.ts";
import { ground, markCorner, ROW_OPTIONS_PAGE } from "./helpers.ts";

const motionTiming = inPage<{
  readonly motionTime: (property: string) => ReturnType<typeof MotionTiming.motionTime>;
  readonly motionEasing: (
    property: string,
  ) => ReturnType<typeof MotionTiming.motionEasing>;
}>("tests/in_page/motion_timing.js");
const walkWords = inPage<typeof WalkWords>("tests/in_page/walk_words.js");

const pseudoStyle = (
  locator: Locator,
  pseudo: "::before" | "::after",
  property: string,
) =>
  locator.evaluate(
    (el, [which, name]) => getComputedStyle(el, which).getPropertyValue(name!),
    [pseudo, property] as const,
  );

const borderWidth = (locator: Locator) =>
  locator.evaluate((el) => {
    const style = getComputedStyle(el);
    return style.borderTopStyle === "none"
      ? 0
      : Number.parseFloat(style.borderTopWidth);
  });

/** Any CSS colour, `oklab(…)` included, as the sRGB a screenshot holds. */
async function paintedRgb(page: Page, colour: string): Promise<Rgb> {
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
async function expectSelectedMark(mark: Locator): Promise<void> {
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

/** The widths, in pixels, of a green edge along each side of `#ident`. */
async function greenEdges(page: Page, ident: string) {
  await rendered(page);
  return markEdges(page, ident, await paintedRgb(page, "var(--lf-ok)"));
}

const THIN = {
  top: new Set([1]),
  bottom: new Set([1]),
  left: new Set([1]),
  right: new Set([1]),
};
const NO_EDGE = {
  top: new Set([0]),
  bottom: new Set([0]),
  left: new Set([0]),
  right: new Set([0]),
};

async function contrast(page: Page, one: string, other: string): Promise<number> {
  const luminance = async (colour: string) =>
    (await paintedRgb(page, colour))
      .map((channel) => channel / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
  const [dark, light] = [await luminance(one), await luminance(other)].sort(
    (a, b) => a - b,
  );
  return (light! + 0.05) / (dark! + 0.05);
}

test.describe("marks at rest and picked", () => {
  test.use({ watchShifts: false });

  test("the runtime does not replace a page's keyframes", async ({ page, serve }) => {
    // Keyframe names ignore @scope, and the page takes a name the runtime might.
    const served = await serve(
      leafPage("t", '<h1>t</h1><p id="page-pulse">Page-owned motion.</p>', {
        head:
          "<style>@keyframes lf-pulse { from { transform: translateX(0px); } " +
          "to { transform: translateX(40px); } }" +
          "#page-pulse { animation: lf-pulse 10s linear infinite; }</style>",
      }),
    );
    await openPage(page, served.url);
    const sampled = await page.evaluate(() => {
      const pulse = document.getElementById("page-pulse")!;
      const [own] = pulse.getAnimations();
      own!.pause();
      own!.currentTime = Number(own!.effect!.getTiming().duration) / 2;
      const control = document.querySelector(".lf-fp-icon")!;
      control.setAttribute("aria-busy", "true");
      const [runtime] = control.getAnimations() as CSSAnimation[];
      return {
        distance: new DOMMatrix(getComputedStyle(pulse).transform).m41,
        runtimeName: runtime?.animationName,
      };
    });
    expect(sampled.distance).toBeCloseTo(20);
    expect(sampled.runtimeName).toBeTruthy();
    expect(sampled.runtimeName).not.toBe("lf-pulse");
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`open marks and a hovered pick's muted words keep their contrast in ${colorScheme}`, async ({
      browser,
      serve,
    }) => {
      await test.step("every untaken mark has a 3:1 boundary", async () => {
        const page = await browser.newPage({ colorScheme });
        await openPage(page, (await serve(QUESTION_PAGE)).url);
        const marks = page.locator(
          'lf-option:not([selected]) .lf-pick[role="checkbox"]',
        );
        await expect(marks).toHaveCount(7);
        for (const mark of await marks.all()) {
          const ring = await pseudoStyle(mark, "::before", "border-top-color");
          const under = await ground(mark.locator("xpath=ancestor::lf-option"));
          expect(await contrast(page, ring, under)).toBeGreaterThanOrEqual(3);
        }
      });

      await test.step("a picked option's reference stays 4.5:1 under the pointer", async () => {
        const options = (id: string) =>
          `<lf-option id="${id}-ship" for="stall" selected>The patched build.</lf-option>
<lf-option id="${id}-hold" for="plan">The current build.</lf-option></lf-options></lf-group>`;
        const served = await serve(
          leafPage(
            "Picked references",
            `<h1>Follow-up</h1>
<lf-group id="live-q" label="What next?"><lf-options id="live">${options("live")}
<lf-group id="done-q" label="Which build?"><lf-options id="done" settled>${options("done")}
<section id="plan"><h2>Release plan</h2><p>Monday.</p></section>
<section id="stall"><h2>iOS reconnect stall</h2><p>One reconnect in about 40.</p></section>`,
          ),
        );
        const page = await browser.newPage({ colorScheme });
        await openPage(page, served.url);
        await page.locator("#done .lf-settled").click();
        for (const id of ["#live-ship", "#done-ship"]) {
          const option = page.locator(id);
          await expect(option).toHaveAttribute("selected", "");
          await option.hover();
          const words = await option
            .locator(".lf-ref")
            .evaluate((el) => getComputedStyle(el).color);
          expect(
            await contrast(page, words, await ground(option)),
            id,
          ).toBeGreaterThanOrEqual(4.5);
        }
      });
    });
  }

  test("a live card pick shows the check and remains pressable", async ({
    page,
    serve,
  }) => {
    await openPage(page, (await serve(SETTLED_PAGE)).baseUrl);
    await page.locator("#transport .lf-settled").click();
    // Leave the group's binding badges so its selection marks are drawn.
    await page.locator("h1").click();
    const mark = page.locator("#opt-lax .lf-pick");
    await expect(mark).toHaveAttribute("aria-checked", "true");
    await expect(mark).toHaveAttribute("aria-label", "selected: Lax cookie, 1 of 3");
    expect(await mark.textContent()).toBe("");
    await expectSelectedMark(mark);

    const strict = page.locator("#opt-strict");
    const { width, height } = await boxOf(strict);
    await strict.click();
    await expect(strict).toHaveAttribute("selected", "");
    const after = await boxOf(strict);
    expect([after.width, after.height].map(Math.round)).toEqual(
      [width, height].map(Math.round),
    );

    const bearer = page.locator("#opt-bearer .lf-pick");
    await bearer.focus();
    await page.keyboard.press("ArrowUp");
    await expect(strict.locator(".lf-pick")).toBeFocused();
    // The options stand whole around the ring, so a step says no position.
    expect(await walkWords.call("position", page)).toBeNull();
    await page.keyboard.press("ArrowDown");
    await expect(bearer).toBeFocused();
    await page.keyboard.press(" ");
    await expect(page.locator("#opt-bearer")).toHaveAttribute("selected", "");
    await roundTrip(page);
  });

  test("a picked option wears its wash and a thin edge, and several bare names their check alone", async ({
    page,
    serve,
  }) => {
    await openPage(page, (await serve(QUESTION_SHAPES_PAGE)).url);
    for (const id of ["c-redis", "r-drill", "r-rotate"]) {
      await page.locator(`#${id} .lf-pick`).click();
      await expect(page.locator(`#${id}`)).toHaveAttribute("selected", "");
    }
    // Keep hover labels clear of the pixels whose edge ink is measured.
    await page.locator("h1").click();
    expect(await greenEdges(page, "c-redis")).toEqual(THIN);
    expect(await ground(page.locator("#c-redis"))).toBe(
      await tokenColour(page, "--lf-ok-wash"),
    );
    await expectSelectedMark(page.locator("#c-redis .lf-pick"));

    const card = await tokenColour(page, "--lf-card");
    for (const id of ["r-drill", "r-rotate"]) {
      expect(await greenEdges(page, id)).toEqual(NO_EDGE);
      expect(await ground(page.locator(`#${id}`))).toBe(card);
      await expectSelectedMark(page.locator(`#${id} .lf-pick`));
    }
    await page.locator("#r-drill").hover();
    expect(await ground(page.locator("#r-drill"))).not.toBe(card);

    const rows = await page.context().newPage();
    await openPage(rows, (await serve(ROW_OPTIONS_PAGE)).url);
    await rows.locator("#wh-day .lf-pick").click();
    await expect(rows.locator("#wh-day")).toHaveAttribute("selected", "");
    await rows.locator("h1").click();
    expect(await greenEdges(rows, "wh-day")).toEqual(THIN);
    expect(await ground(rows.locator("#wh-day"))).toBe(
      await tokenColour(rows, "--lf-ok-wash"),
    );
    await expectSelectedMark(rows.locator("#wh-day .lf-pick"));
  });

  test("a card group taking a pick reads as framed cards", async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "framed",
        `<h1 id="t">Rollout</h1>
<lf-group id="approach-decision" label="How should the schema migrate?"><h2 id="approach-decision-h">How should the schema migrate?</h2>
<lf-options id="approach">
  <lf-option id="opt-shim" label="Shim the old schema"><strong>Shim the old schema</strong> Fastest to ship.</lf-option>
  <lf-option id="opt-stage" label="Migrate in stages"><strong>Migrate in stages</strong> Table by table.</lf-option>
</lf-options></lf-group>`,
      ),
    );
    await openPage(page, served.url);
    const group = page.locator("#approach");
    const option = page.locator("#opt-shim");
    const mark = option.locator(".lf-pick");

    await test.step("each card is framed, and an open mark stands at its opening edge", async () => {
      expect(await borderWidth(group)).toBe(0);
      expect(await borderWidth(option)).toBeGreaterThan(0);
      expect(await borderWidth(group.locator(".lf-options-write"))).toBeGreaterThan(0);
      expect(await pseudoStyle(mark, "::before", "visibility")).toBe("visible");
      expect(
        Number.parseFloat(await pseudoStyle(mark, "::before", "width")),
      ).toBeGreaterThan(0);
      const [seat, card] = [await boxOf(mark), await boxOf(option)];
      expect(seat.x + seat.width).toBeLessThanOrEqual(card.x + card.width);
      expect(seat.y - card.y).toBeLessThan(24);
    });

    await test.step("a keyboard arrival rings the card alone", async () => {
      await tabOnto(mark);
      await expect(page.locator("#approach-decision[data-lf-question]")).toHaveCount(1);
      expect(await mark.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
      expect((await readMark(group))?.width ?? 0).toBe(0);
      expect((await readMark(option))?.width ?? 0).toBeGreaterThan(0);
      expect((await readMark(mark))?.width ?? 0).toBe(0);
      expect(await ground(option)).not.toBe(await ground(page.locator("#opt-stage")));
      await expect(option.locator(".lf-key-badge")).toBeVisible();
    });

    await test.step("a pick resizes nothing and its check covers no title", async () => {
      await page.evaluate(() => (document.activeElement as HTMLElement).blur());
      const before = await boxOf(option);
      await option.click();
      await expect(mark).toHaveAccessibleName(/^selected: /);
      expect(await boxOf(option)).toEqual(before);
      // The digit stands in the mark's place until the user leaves the question.
      await page.locator("h1").click();
      await expect(mark).toHaveCSS("opacity", "1");
      await expectSelectedMark(mark);
      const state = await boxOf(mark);
      expect(state.x).toBeGreaterThan(before.x);
      expect(state.x + state.width).toBeLessThanOrEqual(
        (await boxOf(option.locator("strong"))).x,
      );
    });
  });

  test("a question's digits are screen-only, and one band says where the user is", async ({
    page,
    serve,
  }) => {
    await openPage(page, (await serve(QUESTION_WITH_CONTEXT_PAGE)).url);
    const group = page.locator("#storage-options");

    await test.step("digits stay out of the selected words and off paper", async () => {
      await page.keyboard.press("q");
      const badges = group.locator("lf-option .lf-key-badge");
      await expectKeyFaces(badges, "1", "2");
      await expect(badges.first()).toBeVisible();
      const selected = await group.evaluate((el) => {
        getSelection()!.selectAllChildren(el);
        return getSelection()!.toString();
      });
      expect(selected).toContain("Drop the oldest documents");
      expect(selected).not.toMatch(/[12]/);
      for (const badge of await badges.all()) {
        await expect(badge).toHaveCSS("user-select", "none");
      }
      await page.emulateMedia({ media: "print" });
      await expect(badges.first()).toBeHidden();
      await page.emulateMedia({ media: "screen" });
      await page.evaluate(() => getSelection()!.removeAllRanges());
    });

    await test.step("the focused option alone draws a band, and keeps its frame", async () => {
      const mark = page.locator("#storage-evict .lf-pick");
      await tabOnto(mark);
      await expect(page.locator("#storage-decision[data-lf-question]")).toHaveCount(1);
      await rendered(page);
      expect(await mark.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
      expect((await readMark(page.locator("#storage-decision")))?.width ?? 0).toBe(0);
      expect((await readMark(group))?.width ?? 0).toBe(0);
      expect(
        (await readMark(page.locator("#storage-evict")))?.width ?? 0,
      ).toBeGreaterThan(0);
      expect(await borderWidth(page.locator("#storage-evict"))).toBeGreaterThan(0);
    });
  });

  test("a card's digit stands in its mark's place and shows the pick", async ({
    page,
    serve,
  }) => {
    await openPage(page, (await serve(QUESTION_WITH_CONTEXT_PAGE)).url);
    const options = page.locator("#storage-options lf-option");
    const marks = options.locator("> .lf-pick");
    const digits = options.locator("> .lf-key-badge[data-lf-key-face]");
    const names = options.locator("> strong");
    await expect(digits).toHaveCount(0);
    // From the card's own corner, since the press below scrolls the card into view.
    const seats = (parts: Locator) =>
      parts.evaluateAll((els) =>
        els.map((el) => {
          const box = el.getBoundingClientRect();
          const card = el.closest("lf-option")!.getBoundingClientRect();
          return {
            x: box.left - card.left + box.width / 2,
            y: box.top - card.top + box.height / 2,
            width: box.width,
            height: box.height,
          };
        }),
      );
    const [atRest, namesAtRest] = [await seats(marks), await seats(names)];
    await page.locator("#storage-evict").click({ position: { x: 100, y: 16 } });
    await expectKeyFaces(digits, "1", "2");
    for (const [i, digit] of (await seats(digits)).entries()) {
      expect(Math.abs(digit.x - atRest[i]!.x)).toBeLessThanOrEqual(0.6);
      expect(Math.abs(digit.y - atRest[i]!.y)).toBeLessThanOrEqual(0.6);
    }
    for (const [i, name] of (await seats(names)).entries()) {
      for (const side of ["x", "y", "width", "height"] as const) {
        expect(Math.abs(name[side] - namesAtRest[i]![side])).toBeLessThan(0.5);
      }
    }
    for (const mark of await marks.all()) await expect(mark).toHaveCSS("opacity", "0");
    const badge = (picked: string) =>
      page.locator(`#storage-options lf-option${picked} > .lf-key-badge`);
    expect(await ground(badge("[selected]"))).not.toBe(
      await ground(badge(":not([selected])")),
    );
  });

  test("a group marks its arity and its rows keep their column, words and names", async ({
    page,
    serve,
  }) => {
    await openPage(page, (await serve(QUESTION_PAGE)).url);
    const mark = (id: string) => page.locator(`#${id} .lf-pick`);

    await test.step("every option and the field span the group, each framed", async () => {
      for (const id of ["jobs", "bracket"]) {
        const spare = await page.locator(`#${id}`).evaluate((el) => {
          const s = getComputedStyle(el);
          const inner =
            el.getBoundingClientRect().width -
            Number.parseFloat(s.borderLeftWidth) -
            Number.parseFloat(s.borderRightWidth);
          const flat = (n: Element): Element[] =>
            [...n.children].flatMap((c) =>
              getComputedStyle(c).display === "contents" ? flat(c) : [c],
            );
          // Done is a button, as wide as its word.
          return flat(el)
            .filter((c) => c.checkVisibility() && c.localName !== "lf-options-done")
            .map((c) => Math.abs(c.getBoundingClientRect().width - inner));
        });
        expect(spare.length).toBeGreaterThan(2);
        expect(Math.max(...spare)).toBeLessThan(0.5);
      }
      expect(await borderWidth(page.locator("#job-heater"))).toBeGreaterThan(0);
    });

    await test.step("a mark says how many of its group the user may take", async () => {
      const one = await markCorner(mark("br-steel"));
      const many = await markCorner(mark("tl-clamp"));
      expect(one).toBe(0.5);
      expect(many).toBeLessThan(one);
      expect(await markCorner(mark("job-mounts"))).toBe(many);
      for (const id of ["br-steel", "tl-clamp", "job-mounts"]) {
        expect(await pseudoStyle(mark(id), "::before", "visibility")).toBe("visible");
        expect(await mark(id).textContent()).toBe("");
      }
      const [card, other] = [
        await boxOf(mark("br-steel")),
        await boxOf(mark("tl-clamp")),
      ];
      expect([card.width, card.height]).toEqual([other.width, other.height]);
      await expect(mark("br-steel")).toHaveAttribute(
        "aria-label",
        "choose one: Steel, 1 of 2",
      );
      await expect(mark("tl-clamp")).toHaveAttribute(
        "aria-label",
        "choose any: Bar clamp, 1 of 2",
      );
    });

    await test.step("every row hangs its mark at one column, before its words", async () => {
      const rows = await page.locator("#jobs lf-option").evaluateAll((options) =>
        options.map((option) => {
          const walk = document.createTreeWalker(option, NodeFilter.SHOW_TEXT);
          const generated = (node: Node) =>
            node
              .parentElement!.closest("[data-lf-gen], [data-lf-authored]")
              ?.hasAttribute("data-lf-gen");
          let node = walk.nextNode() as Text;
          while (!node.data.trim() || generated(node)) node = walk.nextNode() as Text;
          const range = document.createRange();
          range.setStart(node, 0);
          range.setEnd(node, 1);
          return {
            mark: Math.round(
              option.querySelector(".lf-pick")!.getBoundingClientRect().left,
            ),
            word: Math.round(range.getBoundingClientRect().left),
          };
        }),
      );
      expect(rows).toHaveLength(3);
      expect(new Set(rows.map((row) => row.mark)).size).toBe(1);
      for (const row of rows) expect(row.mark).toBeLessThan(row.word);
    });

    await test.step("a label keeps the space it was written with, and its chip among its words", async () => {
      const [space, gap] = await page.locator("#job-mounts code").evaluate((code) => {
        const previous = code.previousSibling!;
        const text = (
          previous instanceof Text ? previous : previous.firstChild
        ) as Text;
        const range = (from: number, to: number) => {
          const r = document.createRange();
          r.setStart(text, from);
          r.setEnd(text, to);
          return r.getBoundingClientRect();
        };
        const end = text.data.length - 1;
        return [
          range(end, end + 1).width,
          code.getBoundingClientRect().left - range(0, end).right,
        ] as const;
      });
      expect(space).toBeGreaterThan(1);
      expect(Math.abs(gap - space)).toBeLessThan(0.5);

      const chip = page.locator("#job-heater small.lf-tag");
      await expect(chip).toHaveText("reversible");
      const at = (await boxOf(chip)).x;
      expect(at).toBeGreaterThan((await boxOf(mark("job-heater"))).x);
      expect(at).toBeLessThan((await boxOf(page.locator("#job-heater .lf-ref"))).x);
    });

    await test.step("a row's reference links to its block by the block's own words", async () => {
      const ref = page.locator("#job-mounts .lf-ref");
      await expect(ref).toHaveText("§ The mounts");
      await expect(ref).toHaveAttribute("href", "#sec-mounts");
      await expect(ref).not.toHaveAttribute("title");
      await ref.hover();
      const preview = page.locator(".lf-preview");
      await expect(preview.locator(".lf-preview-name")).toHaveText("The mounts");
      await expect(preview.locator(".lf-place-text")).toHaveText(
        "Plastic, and one came down in January.",
      );
      await page.mouse.move(0, 0);
      await expect(page.locator("#job-camera .lf-ref")).toHaveCount(0);
    });

    await test.step("a press moves no mark, and the pick is said in its name alone", async () => {
      const heater = mark("job-heater");
      const dot = () =>
        heater.evaluate((el) => {
          const { x, y, width } = el.getBoundingClientRect();
          return [x, y + Number.parseFloat(getComputedStyle(el).paddingTop), width];
        });
      const before = await dot();
      await page.locator("#job-heater").click();
      await expect(heater).toHaveAccessibleName(/^selected: /);
      for (const [i, value] of (await dot()).entries()) {
        expect(Math.abs(value - before[i]!)).toBeLessThanOrEqual(0.1);
      }
      await expect(page.locator("#job-heater")).toHaveAttribute("selected", "");
      expect(await heater.textContent()).toBe("");
      await expect(heater).toHaveAttribute(
        "aria-label",
        "selected: Heat the bird bath, 2 of 3",
      );

      await page.locator("#br-steel").click();
      await expect(mark("br-steel")).toHaveAccessibleName(/^selected: /);
      await page.locator("h1").click();
      await expect(mark("br-steel")).toHaveCSS("opacity", "1");
      await expectSelectedMark(mark("br-steel"));
    });
  });

  test("one chip holds every short fact", async ({ page, serve }) => {
    await openPage(page, (await serve(CHIP_PAGE)).url);
    const face = async (selector: string) => {
      const chip = page.locator(selector);
      const look = await chip.evaluate((el) => {
        const s = getComputedStyle(el);
        return Object.fromEntries(
          [
            "font-family",
            "font-size",
            "line-height",
            "padding",
            "border-radius",
            "background-color",
            "color",
          ].map((name) => [name, s.getPropertyValue(name)]),
        );
      });
      return { ...look, height: (await boxOf(chip)).height };
    };
    const prose = await face("#intro > .lf-tag");
    expect(prose).toHaveProperty("border-radius", "3px");
    expect(await face("#p-keep small.lf-tag")).toEqual(prose);
    expect(await face("#owner-fact > .lf-tag")).toEqual(prose);
  });

  test(
    "the row the keyboard is on wears its ring on every side",
    { tag: "@firefox" },
    async ({ page, serve }) => {
      await openPage(page, (await serve(ROW_OPTIONS_PAGE)).url);
      const day = page.locator("#wh-day");
      await tabOnto(day.locator(".lf-pick"));
      await expect(day).toHaveCSS("outline-style", "solid");
      await expect(day.locator(".lf-key-badge")).toHaveAttribute(
        "data-lf-key-face",
        /\S/,
      );
      for (const widths of Object.values(await greenEdges(page, "wh-day"))) {
        expect(Math.min(...widths)).toBeGreaterThanOrEqual(1);
      }
    },
  );

  test("a pick the page only reports is a named check outside the authored text", async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "carried",
      `<h1 id="h">Session transport</h1>
<p id="lede">Where the decision stands, for the record.</p>
<lf-sample id="carried-record" label="the decision on record">
<lf-options id="carried">
  <lf-option id="c-lax" label="Lax cookie" selected><strong>Lax cookie</strong> Host-only, set by the auth
  origin, nothing for a script to read.</lf-option>
  <lf-option id="c-bearer" label="Bearer header"><strong>Bearer header</strong> Suits the mobile client;
  puts the id where every script can read it.</lf-option>
</lf-options>
</lf-sample>`,
    );
    const served = await serve(source);
    await openPage(page, served.baseUrl);
    const mark = page.locator("#c-lax .lf-pick");
    await expect(mark).toHaveAttribute("role", "img");
    await expect(mark).toHaveAttribute("aria-label", "selected: Lax cookie");
    expect(await mark.textContent()).toBe("");
    await expectSelectedMark(mark);

    // A diff that read the check as authored text would mark its option too.
    await served.publish(
      2,
      source.replace("Suits the mobile client", "Suits the mobile client best"),
      "two",
    );
    await waitForRevision(page, 2);
    await compareWith(page);
    const inserted = page.locator("[data-lf-ins-block]");
    await expect(inserted).toHaveCount(1);
    await expect(inserted).toHaveAttribute("id", "c-bearer");
  });

  test("a drawn option's text is its author's", async ({ page, serve }) => {
    const words = {
      noon: "Leave at  noon",
      dusk: "Leave at <em>dusk</em> with Ana",
      aisle: "<strong>Aisle</strong><p>Easy to stand.</p>",
    };
    const served = await serve(
      leafPage(
        "words",
        '<lf-group id="day"><h2 id="day-h">Which day?</h2><lf-options id="days">' +
          `<lf-option id="noon">${words.noon}</lf-option>` +
          `<lf-option id="dusk">${words.dusk}</lf-option></lf-options></lf-group>` +
          '<lf-group id="seat"><h2 id="seat-h">Which seats?</h2><lf-options id="seats" multiple>' +
          `<lf-option id="aisle" label="Aisle">${words.aisle}</lf-option></lf-options></lf-group>`,
      ),
    );
    await openPage(page, served.url);
    for (const [id, authored] of Object.entries(words)) {
      const option = page.locator(`#${id}`);
      await option.locator(".lf-pick").focus();
      await page.keyboard.press("Space");
      await expect(option).toHaveAttribute("selected", "");
      await expect(option.locator("> .lf-key-badge")).toBeVisible();
      expect(await option.evaluate((el) => el.textContent)).toBe(
        authored.replace(/<[^>]*>/g, ""),
      );
    }
  });

  test("the recommendation follows the name and a printed pick keeps its check", async ({
    page,
    serve,
  }) => {
    const plan = (name: string, figures: string, tag: string) =>
      `<span class="opt-line"><strong>${name}</strong> <span>${figures}</span> ${tag}</span>`;
    const rich = (key: string) =>
      `<lf-options id="${key}" closed>
<lf-option id="${key}-rec" recommended>${plan("Plan Config A · 4 workers", "1,240 req/s · 180 ms · 0.04%", '<small class="lf-tag ok">top feasible</small>')}</lf-option>
<lf-option id="${key}-other">${plan("Plan Config B · 2 workers", "780 req/s · 240 ms · 0.12%", '<small class="lf-tag">baseline</small>')}</lf-option>
</lf-options>`;
    const served = await serve(
      leafPage(
        "Bare-label recommended placement",
        `<h1>Decision</h1>
<lf-group id="g-plain" label="Plain"><lf-options id="plain" closed>
  <lf-option id="p-rec" recommended>Roll back to 4.11</lf-option>
  <lf-option id="p-other">Drain eu-west traffic</lf-option>
  <lf-option id="p-both" recommended selected>Keep 4.12 with cap</lf-option>
</lf-options></lf-group>
<lf-group id="g-rich" label="Rich">${rich("rich")}</lf-group>
<div id="tight-wrap"><lf-group id="g-tight" label="Tight rich">${rich("tight")}</lf-group></div>
<lf-group id="g-refs" label="Refs"><lf-options id="refs" closed>
  <lf-option id="ref-rec" for="sec-a" recommended>Ship with the resend.</lf-option>
  <lf-option id="ref-other" for="sec-b">Hold for the vendor.</lf-option>
</lf-options></lf-group>
<lf-group id="g-cards" label="Cards"><lf-options id="cards" closed>
  <lf-option id="c-rec" label="Canary clients" recommended selected><small class="lf-tag">effort: low</small> <strong>Canary clients</strong> Roll out to 5% first.</lf-option>
  <lf-option id="c-other" label="Full cutover"><strong>Full cutover</strong> Switch all traffic.</lf-option>
</lf-options></lf-group>
<section id="sec-a"><h3>Stall</h3><p>Details.</p></section>
<section id="sec-b"><h3>Plan</h3><p>Details.</p></section>`,
        {
          head: `<style>
.opt-line { display: inline-flex; align-items: baseline; gap: 10px; flex-wrap: wrap;
  font: var(--lf-font-widget); }
#tight-wrap { width: 580px; }
</style>`,
        },
      ),
    );
    await openPage(page, served.url);
    await resized(page, 1280, 900);

    const chipOf = async (selector: string) => ({
      before: await pseudoStyle(page.locator(selector), "::before", "content"),
      after: await pseudoStyle(page.locator(selector), "::after", "content"),
    });
    const RECOMMENDED = {
      before: "none",
      after: expect.stringContaining("recommended") as unknown,
    };
    const CLEAR = "rgba(0, 0, 0, 0)";
    const firstWord = (id: string) =>
      page.locator(`#${id}`).evaluate((el) => {
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node = walk.nextNode() as Text;
        while (!node.data.trim() || node.parentElement!.closest("[data-lf-gen]")) {
          node = walk.nextNode() as Text;
        }
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getClientRects()[0]!.x;
      });
    const expectNear = (actual: number, wanted: number, within: number) =>
      expect(Math.abs(actual - wanted)).toBeLessThanOrEqual(within);

    await test.step("plain names align on their first word", async () => {
      const x = await firstWord("p-other");
      for (const id of ["p-rec", "p-both"]) {
        expectNear(await firstWord(id), x, 1);
        expect(await chipOf(`#${id}`)).toEqual(RECOMMENDED);
        expect(
          await pseudoStyle(page.locator(`#${id}`), "::after", "background-color"),
        ).not.toBe(CLEAR);
      }
    });

    await test.step("a rich name keeps its line, and only the chip wraps", async () => {
      const line = async (id: string) => {
        const option = await boxOf(page.locator(`#${id}`));
        const own = await boxOf(page.locator(`#${id} .opt-line`));
        return {
          x: await firstWord(id),
          top: own.y - option.y,
          line: own.height,
          option: option.height,
        };
      };
      const [rec, other] = [await line("rich-rec"), await line("rich-other")];
      expectNear(rec.x, other.x, 1);
      expectNear(rec.top, other.top, 1.5);
      expectNear(rec.option, other.option, 1.5);
      expect(await chipOf("#rich-rec")).toEqual(RECOMMENDED);

      const [tight, beside] = [await line("tight-rec"), await line("tight-other")];
      expectNear(tight.x, beside.x, 1);
      expectNear(tight.top, beside.top, 1.5);
      expectNear(tight.line, beside.line, 1.5);
      expect(tight.option).toBeGreaterThan(beside.option + 10);
    });

    await test.step("the chip stands clear of the row's reference", async () => {
      expectNear(await firstWord("ref-rec"), await firstWord("ref-other"), 1);
      expect(await chipOf("#ref-rec")).toEqual(RECOMMENDED);
      const { chipRight, words } = await page.locator("#ref-rec").evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(
          el.querySelector('[data-lf-authored="text"]')!.firstChild!,
        );
        const at = range.getBoundingClientRect();
        // The chip is inline text, whose width no style reports, so it is measured as drawn.
        const after = getComputedStyle(el, "::after");
        const ruler = document.createElement("canvas").getContext("2d")!;
        ruler.font = after.font;
        const width = ruler.measureText(after.content.slice(1, -1)).width;
        return {
          chipRight: at.right + Number.parseFloat(after.marginLeft) + width,
          words: at.top,
        };
      });
      const ref = await boxOf(page.locator('#ref-rec [part~="ref"]'));
      expect(Math.abs(words - ref.y)).toBeLessThan(6);
      expect(chipRight).toBeLessThan(ref.x);
    });

    await test.step("a titled card draws the chip after its title", async () => {
      expect(await chipOf("#c-rec")).toEqual({ before: "none", after: "none" });
      expect((await chipOf("#c-rec > strong")).after).toContain("recommended");
    });

    await test.step("paper keeps the chip and a plain check for the pick", async () => {
      await page.emulateMedia({ media: "print" });
      expect(await chipOf("#p-rec")).toEqual(RECOMMENDED);
      expect(await chipOf("#p-other")).toEqual({ before: "none", after: "none" });
      expect(await chipOf("#p-both")).toEqual({ ...RECOMMENDED, before: '"✓"' });
      expect((await chipOf("#c-rec")).after).toBe("none");
      expect((await chipOf("#c-rec > strong")).before).toContain("✓");
      for (const checked of ["#p-both", "#c-rec > strong"]) {
        expect(
          await pseudoStyle(page.locator(checked), "::before", "background-color"),
        ).toBe(CLEAR);
      }
    });
  });

  test(
    "the recommendation stands on the line of a name inside the author's element",
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const shapes = {
        row: '<div class="row"><strong class="name">Roll back</strong><b>0.33%</b></div>',
        heading:
          '<h4 class="name">Roll back</h4><dl class="lf-facts"><dt>Cost</dt>' +
          "<dd>$20</dd><dt>Days</dt><dd>2</dd><dt>Risk</dt><dd>Low</dd></dl>",
        picture: '<figure class="name"><svg width="80" height="20"></svg></figure>',
        drawing: '<svg class="lf-drawing name" viewBox="0 0 80 20"></svg>',
      };
      const argument =
        '<p>Why.</p><figure class="later"><svg width="80" height="20"></svg></figure>';
      const served = await serve(
        leafPage(
          "names in elements",
          Object.entries(shapes)
            .map(
              ([shape, inside]) =>
                `<lf-group id="${shape}-ask" label="Which?"><lf-options id="${shape}" closed>` +
                `<lf-option id="${shape}-rec" label="A" recommended>${inside}${argument}</lf-option>` +
                `<lf-option id="${shape}-not" label="B">${inside}${argument}</lf-option>` +
                "</lf-options></lf-group>",
            )
            .join(""),
          {
            head:
              "<style>.row { display: flex; justify-content: space-between }" +
              "h4, figure { margin: 0 }</style>",
          },
        ),
      );
      await openPage(page, served.url);
      const read = (id: string) =>
        page.locator(`#${id}`).evaluate((card) => {
          const top = (at: string) =>
            card.querySelector(at)!.getBoundingClientRect().top -
            card.getBoundingClientRect().top;
          const chip = getComputedStyle(card, "::before");
          return {
            advised: chip.content.includes("recommended"),
            chip: Number.parseFloat(chip.marginTop) + Number.parseFloat(chip.height),
            name: top(".name"),
            later: top(".later"),
          };
        });
      for (const shape of Object.keys(shapes)) {
        await test.step(shape, async () => {
          const [advised, plain] = [
            await read(`${shape}-rec`),
            await read(`${shape}-not`),
          ];
          expect([advised.advised, plain.advised]).toEqual([true, false]);
          // A drawing takes the card's width, so the chip stands above it.
          const under = shape === "drawing" ? advised.chip : 0;
          for (const part of ["name", "later"] as const) {
            expect(Math.abs(advised[part] - plain[part] - under)).toBeLessThanOrEqual(
              1,
            );
          }
        });
      }
    },
  );
});

interface HeldWindow extends Window {
  __lfHeld: Animation[];
}

test.describe("check pop", () => {
  test.use({ reducedMotion: "no-preference" });

  test("picking an option pops its check on live picks alone", async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Option check pop",
        `<h1>Option check pop</h1>
<lf-group id="g-cards" label="Cards"><h2>Cards</h2>
<lf-options id="cards">
  <lf-option id="card-a" label="Card A" selected><strong>Card A</strong> First case.</lf-option>
  <lf-option id="card-b" label="Card B"><strong>Card B</strong> Second case.</lf-option>
</lf-options></lf-group>
<lf-group id="g-multi" label="Multi"><h2>Multi</h2>
<lf-options id="multi" multiple>
  <lf-option id="m-a" selected>First box</lf-option>
  <lf-option id="m-b">Second box</lf-option>
</lf-options></lf-group>
<lf-group id="g-replayed" label="Replayed"><h2>Replayed</h2>
<lf-options id="replayed">
  <lf-option id="rep-a">Replayed row</lf-option>
  <lf-option id="rep-b">Other row</lf-option>
</lf-options></lf-group>
<lf-group id="g-done" label="Settled"><h2>Settled</h2>
<lf-options id="done" settled>
  <lf-option id="done-a" label="Done A" selected><strong>Done A</strong> Chosen.</lf-option>
  <lf-option id="done-b" label="Done B"><strong>Done B</strong> Other.</lf-option>
</lf-options></lf-group>
<lf-sample id="quoted" label="Quoted">
  <lf-options id="exhibit">
    <lf-option id="ex-a" selected>Quoted row</lf-option>
    <lf-option id="ex-b">Quoted other</lf-option>
  </lf-options>
</lf-sample>`,
      ),
    );
    await served.postEvent({
      kind: "action",
      revision: 1,
      widget: "replayed",
      verb: "choose",
      detail: { value: ["rep-a"] },
      answered: true,
    });
    await page.addInitScript(HOLD_MOTION);
    await openPage(page, served.url);

    const heldPops = () =>
      page.evaluate(() =>
        (window as unknown as HeldWindow).__lfHeld.flatMap((motion) => {
          const effect = motion.effect as KeyframeEffect;
          const option = effect.target?.closest("lf-option");
          if (!option) return [];
          const { duration, easing } = effect.getTiming();
          return {
            option: option.id,
            isMark: effect.target!.classList.contains("lf-pick"),
            pseudoElement: effect.pseudoElement,
            duration,
            easing,
            frames: effect
              .getKeyframes()
              .map(
                ({
                  offset: _o,
                  computedOffset: _c,
                  easing: _e,
                  composite: _m,
                  ...frame
                }) => frame,
              ),
          };
        }),
      );
    const finishHeld = () =>
      page.evaluate(() => {
        for (const motion of [...(window as unknown as HeldWindow).__lfHeld]) {
          motion.finish();
        }
      });
    const markStyle = async (id: string) => {
      const mark = page.locator(`#${id} .lf-pick`);
      return {
        opacity: await pseudoStyle(mark, "::before", "opacity"),
        transform: await pseudoStyle(mark, "::before", "transform"),
      };
    };
    const popOf = (option: string) => ({
      option,
      isMark: true,
      pseudoElement: "::before",
    });

    await test.step("authored, replayed, revealed and quoted picks stay at rest", async () => {
      await expect(page.locator("#rep-a")).toHaveAttribute("selected", "");
      expect(await heldPops()).toEqual([]);
      await page.locator("#done .lf-settled").click();
      await expect(page.locator("#done-a")).toBeVisible();
      expect(await heldPops()).toEqual([]);
    });

    await test.step("a live pick pops its check in the theme's time, on transform and opacity", async () => {
      await page.locator("#card-b").click();
      await expect(page.locator("#card-b")).toHaveAttribute("selected", "");
      expect(await heldPops()).toEqual([
        {
          ...popOf("card-b"),
          duration: await motionTiming.call("motionTime", page, "--lf-motion-mark"),
          easing: await motionTiming.call("motionEasing", page, "--lf-motion-ease"),
          frames: [
            { transform: expect.stringContaining("scale(") as unknown, opacity: "0" },
            { transform: "scale(1)", opacity: "1" },
          ],
        },
      ]);
      const start = await markStyle("card-b");
      expect(start.opacity).toBe("0");
      expect(start.transform).not.toBe("none");
      await finishHeld();
      expect(await heldPops()).toEqual([]);
      expect(await markStyle("card-b")).toEqual({ opacity: "1", transform: "none" });
    });

    await test.step("rows, checkboxes, an opened settled group and the keyboard pop alike", async () => {
      const pops = async (id: string) => {
        await expect(page.locator(`#${id}`)).toHaveAttribute("selected", "");
        expect(await heldPops()).toEqual([expect.objectContaining(popOf(id))]);
        await finishHeld();
        expect(await heldPops()).toEqual([]);
      };
      await page.keyboard.press("Shift+Tab");
      await expect(page.locator("#card-a .lf-pick")).toBeFocused();
      await page.keyboard.press("Space");
      await pops("card-a");
      for (const id of ["rep-b", "m-b", "done-b"]) {
        await page.locator(`#${id}`).click();
        await pops(id);
      }
    });

    await test.step("unticking, and any pick under reduced motion, stays at rest", async () => {
      await page.locator("#m-b").click();
      await expect(page.locator("#m-b")).not.toHaveAttribute("selected");
      expect(await heldPops()).toEqual([]);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.locator("#card-b").click();
      await expect(page.locator("#card-b")).toHaveAttribute("selected", "");
      expect(await heldPops()).toEqual([]);
    });
  });
});

test("reading a choice in order meets my pick on the option picked, and nowhere before it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Hall",
      `<lf-group id="where" label="Hall"><h2 id="h">Which hall?</h2><lf-options id="hall"><lf-option id="corn">Corn Hall</lf-option><lf-option id="barn">The barn</lf-option></lf-options></lf-group>`,
    ),
  );
  await openPage(page, served.url);
  await page.locator("#barn").click();
  await roundTrip(page);
  await expect(page.locator("#hall")).toHaveAttribute("data-lf-user-override", "1");
  const read = await page.locator("#hall").ariaSnapshot();
  expect(read).toMatch(/The barn.*\[checked\]/);
  expect(read).not.toContain("my change");
});
