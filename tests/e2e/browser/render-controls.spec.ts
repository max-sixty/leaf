/** Control badge geometry and turn colors, merge film play-from-displayed-moment, and
 *  Safari search-input clear mark. */
import type { Locator, Page } from "playwright/test";
import type * as RaisedErrors from "../../../dev/in_page/raised_errors.ts";
import type * as RenderControls from "../../in_page/render_controls.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { tokenColor } from "../harness/rings.ts";
import { leafPage, type ServeFixture } from "../harness/serve.ts";
import {
  openPage,
  panelSettled,
  rendered,
  resized,
  waitUntilReady,
} from "../harness/waits.ts";

test.use({ watchShifts: false });

const raisedErrors = inPage<typeof RaisedErrors>("dev/in_page/raised_errors.js");
const renderControls = inPage<typeof RenderControls>(
  "tests/in_page/render_controls.js",
);

type SeedEvents = NonNullable<NonNullable<Parameters<ServeFixture>[1]>["events"]>;
const agentNote = (element: string, text: string) => ({
  kind: "comment" as const,
  author: "agent" as const,
  agent: "Claude",
  revision: 1,
  text,
  anchor: { element },
});
const owedQuestion = (id: string, element: string, ask: string, reply: string) => [
  {
    kind: "comment" as const,
    author: "user" as const,
    revision: 1,
    id,
    text: ask,
    anchor: { element },
  },
  {
    kind: "reply" as const,
    author: "agent" as const,
    agent: "Claude",
    revision: 1,
    parent: id,
    responds: id,
    question: true,
    text: reply,
  },
];

async function expectWholeAndApart(marks: readonly Locator[]): Promise<void> {
  const boxes = [];
  for (const mark of marks) {
    const whole = await mark.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return el.textContent
        ? el.scrollWidth <= el.clientWidth
        : Math.abs(box.width - box.height) < 0.1;
    });
    expect(whole).toBe(true);
    boxes.push((await mark.boundingBox())!);
  }
  for (let i = 0; i < boxes.length; i += 1) {
    const a = boxes[i]!;
    for (let j = i + 1; j < boxes.length; j += 1) {
      const b = boxes[j]!;
      expect(
        a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y,
      ).toBe(true);
    }
  }
}

/** How far inside `box` each of the icon's badges stands, and how far each one's end is
 *  centered off its outline. */
const iconBadgesIn = (page: Page, box: string) =>
  page.evaluate((sel) => {
    const card = document.querySelector(sel)!;
    const { left, top } = card.getBoundingClientRect();
    // Inside its edge, which the floating card's stands outside of.
    const edge = card.clientLeft;
    const k = new DOMRect(left + edge, top + edge, card.clientWidth, card.clientHeight);
    const r = Number.parseFloat(getComputedStyle(card).borderTopLeftRadius) - edge;
    const outline = (x: number, y: number) => {
      const qx = Math.abs(x - (k.left + k.right) / 2) - (k.width / 2 - r);
      const qy = Math.abs(y - (k.top + k.bottom) / 2) - (k.height / 2 - r);
      return (
        Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
      );
    };
    const clear: number[] = [];
    const centers: number[] = [];
    for (const sel of [".lf-fp-badge", ".lf-fp-news-dot", ".lf-fp-error-dot"]) {
      const b = document
        .querySelector(`.lf-fp-icon > .lf-badges ${sel}`)!
        .getBoundingClientRect();
      clear.push(
        Math.min(
          b.left - k.left,
          k.right - b.right,
          b.top - k.top,
          k.bottom - b.bottom,
        ),
      );
      const cap = b.height / 2;
      const x = b.right - cap < (k.left + k.right) / 2 ? b.left + cap : b.right - cap;
      centers.push(outline(x, b.top + cap));
    }
    return { clear, outline: centers };
  }, box);

test("a control's badges stand apart whichever show", async ({ browser, serve }) => {
  const events: SeedEvents = [
    ...Array.from({ length: 12 }, (_, n) => agentNote("answered", `Answer ${n}.`)),
    ...Array.from({ length: 12 }, (_, n) =>
      owedQuestion(`q${n}`, "asked", `Which comes ${n}th?`, "The hatch or the window?"),
    ).flat(),
  ];

  for (const direction of ["ltr", "rtl"] as const) {
    await test.step(direction, async () => {
      let source = leafPage(
        "Badges",
        '<p id="answered">Twelve answers wait here.</p><p id="asked">One question.</p>',
      );
      if (direction === "rtl")
        source = source.replace('<html lang="en">', '<html lang="en" dir="rtl">');
      const served = await serve(source, { events });
      const page = await openPage(await browser.newPage(), served.url);
      const entry = page.locator('[data-lf-margin-for="answered"]');

      for (const [width, place] of [
        [1440, "rail"],
        [700, "pin"],
      ] as const) {
        await resized(page, width, 900);
        await expect(entry).toHaveAttribute("data-lf-place", place);
        const badges = entry.locator(".lf-margin-marker > .lf-badges");
        await expect(badges.locator(".lf-badge-count")).toHaveText("12");
        await expect(badges.locator(".lf-unread-dot")).toBeVisible();
        await expectWholeAndApart([
          badges.locator(".lf-badge-count"),
          badges.locator(".lf-unread-dot"),
        ]);
      }

      await resized(page, 1440, 900);
      await raisedErrors.call("raiseAll", page, ["Not saved", "Not sent"]);
      const icon = page.locator(".lf-fp-icon > .lf-badges");
      const marks = [".lf-fp-badge", ".lf-fp-news-dot", ".lf-fp-error-dot"].map((s) =>
        icon.locator(s),
      );
      for (const rest of ["row", "mark"] as const) {
        if (rest === "mark") await page.keyboard.press(".");
        await expect(page.locator(".lf-floating-panel")).toHaveAttribute(
          "data-lf-rest",
          rest,
        );
        await rendered(page);
        await panelSettled(page, false);
        for (const mark of marks) await expect(mark).toBeVisible();
        await expectWholeAndApart(marks);

        const stands = await iconBadgesIn(page, ".lf-fp-card");
        if (rest === "row")
          expect(
            stands.clear.every((c) => c >= 3.5),
            JSON.stringify(stands),
          ).toBe(true);
        else
          expect(
            stands.outline.every((off) => Math.abs(off) <= 1),
            JSON.stringify(stands),
          ).toBe(true);
      }

      // Where a page places it, the icon has a box of its own, or stands clear inside a
      // seat drawn without one, as where it fills a bar's corner.
      for (const style of [
        "",
        "border: 0; border-radius: 0; --lf-badge-corner: initial",
      ]) {
        const placed = await serve(
          source.replace(
            '<p id="answered">',
            `<header style="display: flex; padding: 12px"><lf-icon style="${style}"></lf-icon></header>$&`,
          ),
          { events },
        );
        await openPage(page, placed.url);
        await raisedErrors.call("raiseAll", page, ["Not saved", "Not sent"]);
        for (const mark of marks) await expect(mark).toBeVisible();
        await expectWholeAndApart(marks);
        const stands = await iconBadgesIn(page, "lf-icon");
        expect(
          style
            ? stands.clear[0]! >= 3.5
            : stands.outline.every((off) => Math.abs(off) <= 1),
          JSON.stringify(stands),
        ).toBe(true);
      }
    });
  }
});

test("a control's dot keeps its corner whether a count shows", async ({
  browser,
  serve,
}) => {
  const dotPlaces = async (events: SeedEvents, counted: boolean) => {
    const served = await serve(
      leafPage(
        "Dots",
        '<p id="answered">Answers wait here.</p><p id="asked">A question.</p>',
      ),
      { events },
    );
    const page = await openPage(await browser.newPage(), served.url);
    const readOffset = (row: string, dot: string) =>
      page.evaluate(
        ([rowSel, dotSel]: readonly [string, string]) => {
          const badges = document.querySelector(rowSel)!;
          return Math.round(
            badges.querySelector(dotSel)!.getBoundingClientRect().left -
              badges.getBoundingClientRect().left,
          );
        },
        [row, dot] as const,
      );
    const entry = page.locator('[data-lf-margin-for="answered"]');
    const row = '[data-lf-margin-for="answered"] .lf-margin-marker > .lf-badges';
    const places: Record<string, number> = {};
    for (const [width, place] of [
      [1440, "rail"],
      [700, "pin"],
    ] as const) {
      await resized(page, width, 900);
      await expect(entry).toHaveAttribute("data-lf-place", place);
      await expect(entry.locator(".lf-badge-count")).toHaveCount(counted ? 1 : 0);
      places[place] = await readOffset(row, ".lf-unread-dot");
    }
    await resized(page, 1440, 900);
    await panelSettled(page, false);
    // The button in the row draws no box, so the dot stands on the leaf's own corner.
    const icon = (await page.locator(".lf-fp-icon svg").boundingBox())!;
    const news = (await page.locator(".lf-fp-icon .lf-fp-news-dot").boundingBox())!;
    expect(Math.abs(news.x + news.width / 2 - icon.x)).toBeLessThan(news.width / 2);
    expect(Math.abs(news.y + news.height / 2 - icon.y)).toBeLessThan(news.height / 2);
    await page.keyboard.press(".");
    await expect(page.locator(".lf-floating-panel")).toHaveAttribute(
      "data-lf-rest",
      "mark",
    );
    await panelSettled(page, false);
    await expect(page.locator(".lf-fp-icon .lf-fp-badge:visible")).toHaveCount(
      counted ? 1 : 0,
    );
    places["leaf"] = await readOffset(".lf-fp-icon > .lf-badges", ".lf-fp-news-dot");
    return places;
  };

  const alone = await dotPlaces([agentNote("answered", "One answer.")], false);
  const beside = await dotPlaces(
    [
      agentNote("answered", "One answer."),
      agentNote("answered", "Another answer."),
      ...owedQuestion("q", "asked", "Which comes first?", "The hatch or the window?"),
    ],
    true,
  );
  expect(beside).toEqual(alone);
});

test("thread count badges wear their turn color on the same corner", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Count colors and corner",
      '<p id="fyi">Two non-question threads.</p><p id="owed">Two threads, one waiting on me.</p>' +
        '<p id="custom">A custom counted contribution.</p>' +
        '<div id="flush" style="margin-inline: calc(50% - 50vw); padding: 8px">Edge-to-edge card.</div>',
    ),
    {
      events: [
        agentNote("fyi", "FYI note 1."),
        agentNote("fyi", "FYI note 2."),
        ...owedQuestion(
          "ask-owed",
          "owed",
          "Should we ship this now?",
          "Yes, once you pick the rollout target.",
        ),
        agentNote("owed", "Second note on the same paragraph."),
        agentNote("flush", "Edge note 1."),
        agentNote("flush", "Edge note 2."),
      ],
    },
  );
  await openPage(page, served.url);
  await renderControls.call("contributeCountedBatch", page);

  const iconCount = page.locator(".lf-fp-icon .lf-fp-badge");
  const iconDot = page.locator(".lf-fp-icon .lf-fp-news-dot");
  const customFace = page.locator(
    '[data-lf-margin-for="custom"] [data-lf-margin-entry-key="batch"]',
  );
  const customCount = customFace.locator("> .lf-badges > .lf-badge-count");
  await expect(iconCount).toBeVisible();
  await expect(iconDot).toBeVisible();
  await expect(customCount).toHaveText("2");
  expect((await iconCount.boundingBox())!.x).toBeGreaterThan(
    (await iconDot.boundingBox())!.x,
  );

  for (const [width, place] of [
    [1440, "rail"],
    [700, "pin"],
  ] as const) {
    await resized(page, width, 900);
    for (const targetId of ["fyi", "owed"] as const) {
      const cluster = page.locator(`[data-lf-margin-for="${targetId}"]`);
      await expect(cluster).toHaveAttribute("data-lf-place", place);
      const count = cluster.locator(".lf-margin-marker > .lf-badges > .lf-badge-count");
      const dot = cluster.locator(".lf-margin-marker > .lf-badges > .lf-unread-dot");
      await expect(count).toHaveText("2");
      await expect(dot).toBeVisible();
      expect((await count.boundingBox())!.x, `${place}:${targetId}`).toBeGreaterThan(
        (await dot.boundingBox())!.x,
      );
    }
  }

  await resized(page, 390, 844);
  const flush = page.locator('[data-lf-margin-for="flush"]');
  await expect(flush).toHaveAttribute("data-lf-place", "pin");
  const flushCount = flush.locator(".lf-margin-marker > .lf-badges > .lf-badge-count");
  await expect(flushCount).toHaveText("2");
  const cBox = (await flushCount.boundingBox())!;
  expect(cBox.x + cBox.width + 2, JSON.stringify(cBox)).toBeLessThanOrEqual(390);

  await resized(page, 1440, 900);
  for (const scheme of ["light", "dark"] as const) {
    await test.step(scheme, async () => {
      await page.emulateMedia({ colorScheme: scheme });
      const [accent, okInk, ink] = await Promise.all([
        tokenColor(page, "--lf-accent"),
        tokenColor(page, "--lf-ok-ink"),
        tokenColor(page, "--lf-ink"),
      ]);
      await expect(iconCount).toHaveCSS("background-color", okInk);
      await expect(
        page.locator('[data-lf-margin-for="fyi"] .lf-badge-count'),
      ).toHaveCSS("background-color", accent);
      await expect(
        page.locator('[data-lf-margin-for="owed"] .lf-badge-count'),
      ).toHaveCSS("background-color", okInk);

      await customFace.evaluate((el: HTMLElement) => {
        delete el.dataset["lfAgentWorkflow"];
        delete el.dataset["lfTurn"];
      });
      await expect(customCount).toHaveCSS("background-color", ink);
      await customFace.evaluate((el: HTMLElement) => {
        el.dataset["lfAgentWorkflow"] = "working";
      });
      await expect(customCount).toHaveCSS("background-color", accent);
      await customFace.evaluate((el: HTMLElement) => {
        el.dataset["lfTurn"] = "user";
      });
      await expect(customCount).toHaveCSS("background-color", okInk);
    });
  }
});

test("merge film play continues from the displayed moment", async ({ page, serve }) => {
  const served = await serve.authored("wt-merge");
  await openPage(page, served.url);
  await resized(page, 390, 900);
  const play = page.locator(".film-play");
  const slider = page.locator(".film-scrub");
  const listenFirstPlay = () =>
    play.evaluate((button) => {
      button.addEventListener("click", () => {
        (window as Window & { firstPlayPosition?: string }).firstPlayPosition =
          document.querySelector<HTMLInputElement>(".film-scrub")!.value;
      });
    });
  const readFirstPlay = () =>
    page.evaluate(
      () => (window as Window & { firstPlayPosition?: string }).firstPlayPosition,
    );

  await listenFirstPlay();
  await page.getByRole("button", { name: "Next step", exact: true }).click();
  const shown = await slider.inputValue();
  expect(Number(shown)).toBeGreaterThan(0);
  await play.click();
  expect(await readFirstPlay()).toBe(shown);
  await play.click();

  await page.reload();
  await waitUntilReady(page);
  await page.locator(".film-settings summary").click();
  await page.getByRole("button", { name: "Next step", exact: true }).click();
  await page.locator("input[name=film-flag-moved]").uncheck();
  await listenFirstPlay();
  const changed = await slider.inputValue();
  expect(Number(changed)).toBeGreaterThan(0);
  await play.click();
  expect(await readFirstPlay()).toBe(changed);
  await play.click();

  await slider.focus();
  await page.keyboard.press("End");
  await expect(play).toHaveText("Replay");
  await play.click();
  expect(await readFirstPlay()).toBe("0");
  await play.click();
});

test(
  "a search field shows one clear mark in Safari",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage("Search", '<lf-filter id="rows"><p>One</p></lf-filter>'),
    );
    await openPage(page, served.url);
    await resized(page, 390, 844);
    const field = page.locator("#rows input");
    await field.fill("One");
    await field.blur();
    const shown = await field.screenshot();
    await field.evaluate((input: HTMLInputElement) => {
      input.type = "text";
    });
    expect((await field.screenshot()).equals(shown)).toBe(true);
  },
);
