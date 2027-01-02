/** Which presses, drags, taps and double presses on an option answer its question, and
 *  which are for its words or for what stands inside it. */
import type { Locator, Page } from "playwright/test";
import { boxOf, center } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { mediaPath, solidSvg } from "../../harness/pages.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import {
  expectKeyFaces,
  holdRoutes,
  openPage,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  select,
  tabOnto,
} from "../../harness/waits.ts";
import { expectQuestionsAnswered } from "../projection/helpers.ts";
import { loggedActions, loggedValues, ROW_OPTIONS_PAGE } from "./helpers.ts";

test.use({ watchShifts: false });

const FIREFOX = { tag: "@firefox" };
const BOTH = { tag: ["@firefox", "@webkit"] };

const selectedWords = (page: Page) => page.evaluate(() => getSelection()!.toString());

/** The last letter of each option of `group` that shows as picked. */
const pickedOptions = (page: Page, group: string) =>
  page
    .locator(`#${group} > lf-option[selected]`)
    .evaluateAll((options) => options.map((option) => option.id.at(-1)).join(""));

/** What the log holds of the user's, in order: an action's verb, or an event's kind. */
const userEvents = async (served: ServedPage) =>
  (await served.readEvents())
    .filter((event) => event["author"] === "user")
    .map((event) => (event.kind === "action" ? event["verb"] : event.kind));

/** Drag from inside `option`'s words to past their end on the second press of a double. */
async function dragDoublePress(page: Page, option: Locator): Promise<void> {
  const words = await boxOf(option.locator("p"));
  const box = await boxOf(option);
  const y = words.y + words.height / 2;
  await page.mouse.move(words.x + 4, y);
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.move(box.x + box.width - 4, y, { steps: 4 });
  await page.mouse.up({ clickCount: 2 });
}

test("working the evidence in an option is not a pick", async ({ page, serve }) => {
  const [before, after] = [
    solidSvg(600, 300, "#d2dceb"),
    solidSvg(600, 300, "#ebd7cd"),
  ];
  const served = await serve(
    leafPage(
      "inline case",
      `<h1 id="h">The status column</h1>
<lf-group id="rollout-decision" label="Should we ship the column?"><h2 id="rollout-decision-h">Should we ship the column?</h2>
<lf-options id="rollout">
  <lf-option id="ro-column" label="Ship the column"><strong>Ship the column</strong> <lf-shot id="ro-shot" alt="the run list, before and after the status column"
      before="${mediaPath(before)}" after="${mediaPath(after)}"></lf-shot>
    <details id="ro-numbers"><summary>What it costs</summary>
      <p id="ro-cost">One join, 40ms at the list's own volume.</p></details>
    <lf-draft id="ro-note"><pre>
Run status now shows on the run list itself.
</pre></lf-draft>
    <p id="ro-column-p">A failure reads off the list instead of costing a click.</p>
  </lf-option>
  <lf-option id="ro-leave" label="Leave it"><strong>Leave it</strong> <p id="ro-leave-p">A failure stays one click away.</p>
  </lf-option>
</lf-options></lf-group>`,
    ),
    {
      files: {
        [mediaPath(before).slice(1)]: before,
        [mediaPath(after).slice(1)]: after,
      },
    },
  );
  await openPage(page, served.url);
  const option = page.locator("#ro-column");
  const expectUnpicked = async () =>
    expect(await option.evaluate((el) => el.hasAttribute("selected"))).toBe(false);

  // Each gesture is read by its own effect first: one that never arrived picks nothing too.
  await test.step("comparing the shot", async () => {
    const shot = page.locator("#ro-shot");
    await shot.getByRole("radio", { name: "Slider", exact: true }).click();
    const comparison = shot.locator(".lf-shotcomparison");
    await comparison.scrollIntoViewIfNeeded();
    const bounds = await boxOf(comparison);
    await page.mouse.click(bounds.x + bounds.width / 4, bounds.y + 80);
    await expect(comparison).toHaveAttribute("data-lf-position", "100");
    await expectUnpicked();
    await shot.getByRole("radio", { name: "Pair", exact: true }).click();
    await expect(shot.locator(".lf-shot-view[value=pair]")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expectUnpicked();
  });

  await test.step("opening the disclosure and the draft's editor", async () => {
    await page.locator("#ro-numbers summary").click();
    await expect(page.locator("#ro-numbers")).toHaveAttribute("open", "");
    await expectUnpicked();
    await page.locator('#ro-note [data-lf-draft-action="edit"]').click();
    await expect(page.locator("#ro-note leaf-text")).toBeVisible();
    await expectUnpicked();
  });

  await test.step("selecting its words", async () => {
    const words = page.locator("#ro-column-p");
    // The panel at the window's foot can cover a paragraph that is in the viewport.
    await words.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const [start, end] = await words.evaluate((el) => {
      const text = el.firstChild as Text;
      const at = (offset: number) => {
        const range = document.createRange();
        range.setStart(text, offset);
        range.setEnd(text, offset + 1);
        return range.getBoundingClientRect();
      };
      const first = at(text.data.indexOf("failure"));
      const last = at(text.data.indexOf("costing") + "costing".length - 1);
      return [
        [first.left + 1, first.top + first.height / 2],
        [last.right - 1, last.top + last.height / 2],
      ] as const;
    });
    await select(page, start, end);
    expect(await selectedWords(page)).toBe(
      "failure reads off the list instead of costing",
    );
    await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
    await expect(page.locator(".lf-response-control")).not.toBeFocused();
    await expectUnpicked();
  });
  expect(await loggedActions(served)).toEqual([]);

  await test.step("a click on the option's own words answers", async () => {
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-anchored-comment-box")).toBeHidden();
    await page.locator("#ro-column-p").click();
    await expect(option.locator(".lf-pick")).toBeChecked();
    await roundTrip(page);
    expect(await loggedValues(served)).toEqual([["ro-column"]]);
  });
});

const MARKED_OPTION_PAGE = leafPage(
  "marked option",
  `<h1 id="h">The retry</h1>
<lf-group id="retry-decision" label="Should the run retry?"><h2 id="retry-decision-h">Should the run retry?</h2>
<lf-options id="retry">
  <lf-option id="rt-retry" label="Retry until it lands"><strong>Retry until it lands</strong>
    <p id="rt-retry-p">When the deploy fails again in the night, the run is retried until it lands.</p></lf-option>
  <lf-option id="rt-stop" label="Stop at the first failure"><strong>Stop at the first failure</strong>
    <p id="rt-stop-p">A failure pages the owner at once.</p></lf-option>
</lf-options></lf-group>`,
);

// Firefox collapses the words a press landed in before the click, Chromium after it.
test(
  "a press on a comment's mark in an option's selected words opens its thread",
  FIREFOX,
  async ({ page, serve }) => {
    const served = await serve(MARKED_OPTION_PAGE, {
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "About the retry.",
          anchor: {
            element: "rt-retry-p",
            quote: "the run is retried until it lands",
          },
        },
      ],
    });
    await openPage(page, served.url);
    await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0);
    const option = page.locator("#rt-retry");
    const stop = page.locator("#rt-stop");
    const expectUnpicked = async () =>
      expect(await option.evaluate((el) => el.hasAttribute("selected"))).toBe(false);

    await test.step("an option's own mark picks it while its words stand selected", async () => {
      await page
        .locator("#rt-stop-p")
        .evaluate((el) => getSelection()!.selectAllChildren(el));
      expect((await selectedWords(page)).trim()).not.toBe("");
      await stop.locator(".lf-pick").hover();
      // The digit waits for the release, as every key hint does: one drawn in the mark's
      // seat under the press could take the release, sending the click to the card.
      const digit = stop.locator(".lf-key-badge");
      await page.mouse.down();
      await expect(page.locator("#retry .lf-pick:focus")).toHaveCount(1);
      await rendered(page);
      expect(await digit.getAttribute("data-lf-key-face")).toBeNull();
      await page.mouse.up();
      await expect(stop).toHaveAttribute("selected");
      await expect(digit).toHaveAttribute("data-lf-key-face", /\S/);
    });

    await test.step("a press on the field's digit is the field's", async () => {
      const digit = page.locator("#retry .lf-options-write > .lf-key-badge");
      await expect(digit).toHaveAttribute("data-lf-key-face", /\S/);
      await page.mouse.click(...(await center(digit)));
      await expect(page.locator("#retry .lf-options-write leaf-text")).toBeFocused();
    });

    await test.step("a drag over the words, then a press on the mark in them", async () => {
      const run = await page.evaluate(() => {
        const [range] = CSS.highlights.get("lf-mark")!;
        const r = (range as Range).getClientRects()[0]!;
        return { left: r.left, width: r.width, y: r.top + r.height / 2 };
      });
      await select(
        page,
        [run.left + 4, run.y],
        [run.left + run.width * 0.75, run.y],
        10,
      );
      expect((await selectedWords(page)).trim()).not.toBe("");
      await expect(page.locator(".lf-response-control")).toBeVisible();
      await expectUnpicked();

      await page.mouse.click(run.left + run.width * 0.4, run.y);
      await expectUnpicked();
      await expect(page.locator(".lf-page-thread:focus-within")).toContainText(
        "About the retry.",
      );
      await roundTrip(page);
      await expectUnpicked();
      expect(await loggedValues(served)).toEqual([["rt-stop"]]);
    });
  },
);

// A finger's `mousedown`, which collapses the words, comes after its `pointerup`.
test(
  "a tap beside an option's selected words picks it",
  FIREFOX,
  async ({ browser, serve }) => {
    const page = await browser.newPage({
      viewport: { width: 420, height: 900 },
      hasTouch: true,
    });
    await openPage(page, (await serve(MARKED_OPTION_PAGE)).url);
    await page
      .locator("#rt-retry-p")
      .evaluate((el) => getSelection()!.selectAllChildren(el));
    expect((await selectedWords(page)).trim()).not.toBe("");
    await page.locator("#rt-retry strong").tap();
    await expect(page.locator("#rt-retry")).toHaveAttribute("selected");
  },
);

test("a press in a row's digit column is a press on its control", async ({
  page,
  serve,
}) => {
  const served = await serve(ROW_OPTIONS_PAGE);
  await openPage(page, served.url);
  const day = page.locator("#wh-day");
  const night = page.locator("#wh-night");
  const digit = night.locator(".lf-key-badge");
  const drop = async (row: Locator, part: string) =>
    (await boxOf(row.locator(part))).y - (await boxOf(row)).y;

  // On several lines, as on one, the mark and the digit align to the first.
  expect(
    Math.abs((await drop(night, ".lf-pick")) - (await drop(day, ".lf-pick"))),
  ).toBeLessThan(1);
  await tabOnto(day.locator(".lf-pick"));
  await expect(digit).toHaveAttribute("data-lf-key-face", /\S/);
  expect(
    Math.abs((await drop(night, ".lf-key-badge")) - (await drop(day, ".lf-key-badge"))),
  ).toBeLessThan(1);
  const [row, seat] = [await boxOf(night), await boxOf(digit)];
  expect(row.y + row.height - seat.y - seat.height).toBeGreaterThan(seat.height);

  await page.mouse.click(seat.x + 1, seat.y + seat.height / 2);
  await expect(night).toHaveAttribute("selected");

  await day.locator(".lf-pick").focus();
  const writeDigit = page.locator("#when .lf-options-write > .lf-key-badge");
  await expect(writeDigit).toHaveAttribute("data-lf-key-face", /\S/);
  const field = await boxOf(writeDigit);
  await page.mouse.click(field.x + 1, field.y + field.height / 2);
  await expect(page.locator("#when .lf-options-write leaf-text")).toBeFocused();
  await roundTrip(page);
  expect(await loggedValues(served)).toEqual([["wh-night"]]);
});

// Chromium keeps a selection through a press beside its lines, where Firefox collapses it.
test(
  "a click beside a row's selected words picks it",
  FIREFOX,
  async ({ page, serve }) => {
    await openPage(page, (await serve(ROW_OPTIONS_PAGE)).url);
    const day = page.locator("#wh-day");
    const last = await day.evaluate((el) => {
      const words = document.createRange();
      words.selectNodeContents(
        el.querySelector(':scope > [data-lf-authored="text"]')?.firstChild ??
          [...el.childNodes].find((node) => node instanceof Text && node.data.trim())!,
      );
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(words);
      const box = [...words.getClientRects()].at(-1)!;
      return { right: box.right, y: box.top + box.height / 2 };
    });
    expect((await selectedWords(page)).trim()).not.toBe("");
    const row = await boxOf(day);
    expect(row.x + row.width - last.right).toBeGreaterThan(80);
    await page.mouse.click(last.right + 40, last.y);
    await expect(day).toHaveAttribute("selected");
  },
);

const CLICKED_OPTIONS_PAGE = leafPage(
  "clicked options",
  `<h1 id="h">Clicked options</h1>
<lf-group id="card-q" label="Which store?"><h2>Which store?</h2>
  <lf-options id="card">
    <lf-option id="card-disk" label="On disk"><strong>On disk</strong> It survives a
      restart.</lf-option>
    <lf-option id="card-memory" label="In memory"><strong>In memory</strong> It is
      fast.</lf-option>
  </lf-options></lf-group>
<lf-group id="row-q" label="Which day?"><h2>Which day?</h2>
  <lf-options id="row"><lf-option id="row-mon">Monday, before noon</lf-option>
    <lf-option id="row-tue">Tuesday, before noon</lf-option></lf-options></lf-group>
<lf-group id="any-q" label="Which tools?"><h2>Which tools?</h2>
  <lf-options id="any" multiple><lf-option id="any-saw">The long saw</lf-option>
    <lf-option id="any-axe">The small axe</lf-option></lf-options></lf-group>
<div style="height: 900px"></div>`,
);
const WORDS = { x: 100, y: 16 };

test(
  "a user goes on from the option whose words they clicked",
  BOTH,
  async ({ page, serve }) => {
    const served = await serve(CLICKED_OPTIONS_PAGE);
    await openPage(page, served.url);
    await resized(page, 900, 420);
    const clicked = ["card-memory", "row-tue", "any-axe"];
    for (const id of clicked) {
      await test.step(id, async () => {
        const chosen = page.locator(`#${id}`);
        // In sight, so Playwright scrolls nothing to press it, and at the window's top,
        // where a browser that scrolls to keep its place would keep it by the option.
        await chosen.evaluate((el) => el.scrollIntoView({ block: "start" }));
        await rendered(page);
        const stood = await page.evaluate(() => scrollY);
        await chosen.click({ position: WORDS });
        await expect(chosen).toHaveAttribute("selected", "");
        await expect(chosen).toBeFocused();
        await rendered(page);
        expect(await page.evaluate(() => scrollY)).toBe(stood);
        await expect(chosen).toHaveCSS("outline-style", "none");

        await page.keyboard.press("Space");
        await page.waitForFunction((from) => scrollY > from, stood);
        await scrollSettled(page);
        await expect(chosen).toHaveAttribute("selected", "");
        await page.evaluate((from) => scrollTo(0, from), stood);
        await rendered(page);
      });
    }
    await page.locator("#row-mon").click({ position: WORDS, clickCount: 3 });
    await page.waitForFunction(() => getSelection()!.toString().includes("Monday"));
  },
);

test(
  "a drag over an option's words from its digit or circle keeps the answer",
  FIREFOX,
  async ({ page, serve }) => {
    await openPage(page, (await serve(CLICKED_OPTIONS_PAGE)).url);
    await resized(page, 900, 900);
    const chosen = page.locator("#row-tue");
    await chosen.click({ position: WORDS });
    await expectKeyFaces(chosen.locator(".lf-key-badge"), "2");
    const row = await boxOf(chosen);
    const y = row.y + 16;
    for (const part of [".lf-key-badge", ".lf-pick"]) {
      const [x] = await center(chosen.locator(part));
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(row.x + 200, y, { steps: 5 });
      await rendered(page);
      await page.mouse.up();
      await roundTrip(page);
      await expect(chosen).toHaveAttribute("selected", "");
    }
  },
);

test("a drag that selects no words keeps the answer", BOTH, async ({ page, serve }) => {
  const served = await serve(CLICKED_OPTIONS_PAGE);
  await openPage(page, served.url);
  await resized(page, 900, 900);
  const option = page.locator("#card-memory");
  const box = await boxOf(option);
  const [x, y] = [box.x + box.width * 0.7, box.y + 16];
  // Let go a few pixels away it is still a press.
  await select(page, [x, y], [x + 5, y + 1]);
  await expect(option).toHaveAttribute("selected", "");
  await select(page, [x, y], [x + 12, y]);
  await select(page, [x, y], [x + 60, y]);
  expect(await selectedWords(page)).toBe("");
  const mark = await boxOf(option.locator(".lf-pick"));
  const middle = mark.y + mark.height / 2;
  await select(page, [mark.x + 2, middle], [mark.x + mark.width - 2, middle]);
  await roundTrip(page);
  expect(await loggedValues(served)).toEqual([["card-memory"]]);
});

/** Whether each list takes several answers, the option already picked, and whether its
 *  Done is pressed before the words are. */
const WORDS_IN_OPTIONS = {
  "nothing-picked": { several: "", start: "", done: false },
  "this-picked": { several: "", start: "a", done: false },
  "other-picked": { several: "", start: "b", done: false },
  "several-other-picked": { several: "multiple", start: "b", done: false },
  "several-done": { several: "multiple", start: "a", done: true },
} as const;
const WORDS_IN_OPTIONS_PAGE = leafPage(
  "Words in options",
  Object.entries(WORDS_IN_OPTIONS)
    .map(([group, { several, start }]) => {
      const options = ["a", "b"].map(
        (one) =>
          `<lf-option id="${group}-${one}" label="Queue ${one}"${one === start ? " selected" : ""}>` +
          `<strong>Queue ${one}</strong><p>The nightly queue starves the largest accounts.</p></lf-option>`,
      );
      return (
        `<lf-group id="${group}-q"><h2 id="${group}-h">Which queue?</h2>` +
        `<lf-options id="${group}" ${several}>${options.join("")}</lf-options></lf-group>`
      );
    })
    .join(""),
);

/** Click the word "nightly" of an option `clickCount` times running, with no words
 *  selected before. */
async function pressWords(page: Page, option: string, clickCount = 1): Promise<void> {
  await page.mouse.click(4, 4);
  const words = page.locator(`#${option} p`);
  await words.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = await boxOf(words);
  await page.mouse.click(box.x + 60, box.y + 12, { clickCount });
}

test(
  "a double-click on an option's word leaves the pick as it was",
  BOTH,
  async ({ page, serve }) => {
    const served = await serve(WORDS_IN_OPTIONS_PAGE);
    await openPage(page, served.url);
    for (const [group, { start, done }] of Object.entries(WORDS_IN_OPTIONS)) {
      if (done) {
        await page.locator(`#${group} .lf-done`).click();
        await roundTrip(page);
      }
      for (const clicks of [2, 3]) {
        await test.step(`${group}, ${clicks} clicks`, async () => {
          await pressWords(page, `${group}-a`, clicks);
          await roundTrip(page);
          expect(await pickedOptions(page, group)).toBe(start);
          expect(await selectedWords(page)).toContain("nightly");
        });
      }
    }
    // Each first press's pick and its undo, with the one Done before the last two.
    // A pick in a list that takes several is a mark, which after Done takes the answer
    // back, so its undo gives the answer back too.
    const taken = [
      ...Array.from({ length: 6 }, () => ["choose", "undo"]),
      ...Array.from({ length: 2 }, () => ["mark", "undo"]),
      ["choose"],
      ...Array.from({ length: 2 }, () => ["choose", "mark", "undo", "undo"]),
    ];
    expect(await userEvents(served)).toEqual(taken.flat());

    await test.step("a pick still on its way", async () => {
      await holdRoutes(page, "**/api/event", async (held) => {
        await pressWords(page, "nothing-picked-a", 2);
        await held;
        expect(await pickedOptions(page, "nothing-picked")).toBe("");
      });
      await roundTrip(page);
      expect(await pickedOptions(page, "nothing-picked")).toBe("");
    });

    await test.step("one press, then a quick one on another option", async () => {
      await pressWords(page, "nothing-picked-a");
      expect(await pickedOptions(page, "nothing-picked")).toBe("a");
      await pressWords(page, "nothing-picked-b");
      expect(await pickedOptions(page, "nothing-picked")).toBe("b");
    });
  },
);

test("a double-click on a shown pick leaves its question asked", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(WORDS_IN_OPTIONS_PAGE)).url);
  await expectQuestionsAnswered(page, "0/5");
  await pressWords(page, "this-picked-a", 2);
  await roundTrip(page);
  expect(await pickedOptions(page, "this-picked")).toBe("a");
  await expectQuestionsAnswered(page, "0/5");
  await pressWords(page, "this-picked-a");
  expect(await pickedOptions(page, "this-picked")).toBe("a");
  await expectQuestionsAnswered(page, "1/5");
});

const yesNoPage = (groups: Readonly<Record<string, string>>) =>
  leafPage(
    "Double presses",
    Object.entries(groups)
      .map(
        ([group, several]) =>
          `<lf-group id="${group}-q"><h2 id="${group}-h">Shall we go?</h2>` +
          `<lf-options id="${group}" ${several}><lf-option id="${group}-a"><p>Yes</p></lf-option>` +
          `<lf-option id="${group}-b"><p>No</p></lf-option></lf-options></lf-group>`,
      )
      .join(""),
  );
const TWO_QUESTIONS_PAGE = yesNoPage({ first: "", later: "" });

test("a double press on an option is one press", BOTH, async ({ page, serve }) => {
  await openPage(page, (await serve(yesNoPage({ one: "", some: "multiple" }))).url);
  for (const group of ["one", "some"]) {
    const option = page.locator(`#${group}-a`);
    const mark = option.locator("> [part~=mark]");
    for (const [name, spot, position] of [
      ["mark", mark, undefined],
      ["edge", option, { x: 5, y: 5 }],
    ] as const) {
      await test.step(`${group}, ${name}`, async () => {
        const press = (clickCount: number) =>
          spot.click({ clickCount, ...(position ? { position } : {}) });
        for (const clicks of [2, 3]) {
          await press(clicks);
          expect(await pickedOptions(page, group)).toBe("a");
          await press(1);
          expect(await pickedOptions(page, group)).toBe("");
        }
        await press(2);
        await mark.focus();
        await page.keyboard.press("Space");
        expect(await pickedOptions(page, group)).toBe("");
      });
    }
    await test.step(`${group}, dragged`, async () => {
      await dragDoublePress(page, option);
      expect(await pickedOptions(page, group)).toBe("");
      expect(await selectedWords(page)).toContain("Yes");
    });
  }
  await roundTrip(page);
});

test(
  "a press on a picture that is the whole of an answer picks it or takes it back, and Enter enlarges it",
  BOTH,
  async ({ browser, serve }) => {
    const pictures = ["#345", "#a53", "#3a5", "#53a"].map((color) =>
      solidSvg(300, 200, color),
    );
    const image = (at: number) =>
      `<img src="${mediaPath(pictures[at]!)}" alt="Plate ${at}">`;
    const served = await serve(
      leafPage(
        "Plates",
        '<h1>Plates</h1><lf-group id="q"><h2>Which plates?</h2><lf-options id="plate" across multiple>' +
          `<lf-option id="bare" label="Bare">${image(0)}<p hidden>Oak</p><span class="heard">Oak, bare</span></lf-option>` +
          `<lf-option id="captioned" label="Captioned"><figure>${image(1)}<figcaption>Oak, 1880</figcaption></figure></lf-option>` +
          '<lf-option id="drawn" label="Drawn"><svg viewBox="0 0 30 20" width="300" height="200" role="img" aria-label="Plan"><rect width="30" height="20" fill="teal"/></svg></lf-option>' +
          `<lf-option id="linked" label="Linked">${image(2)}<a href="#q">Source</a><details><summary>More</summary><p>Made in Hull.</p></details></lf-option>` +
          `<lf-option id="worded" label="Worded"><strong>Worded</strong>${image(3)}</lf-option>` +
          "</lf-options></lf-group>",
        {
          head: "<style>.heard { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%) }</style>",
        },
      ),
      { files: Object.fromEntries(pictures.map((file) => [mediaPath(file), file])) },
    );
    for (const hasTouch of [false, true]) {
      const page = await openPage(
        await browser.newPage({ hasTouch, viewport: { width: 1100, height: 900 } }),
        served.url,
      );
      const press = (selector: string) =>
        hasTouch ? page.locator(selector).tap() : page.locator(selector).click();
      const viewer = page.locator(".lf-media-viewer[open]");
      const picked = page.locator("#plate > lf-option[selected]");
      const all = [
        "#bare img",
        "#captioned img",
        "#drawn svg[aria-label]",
        "#linked img",
      ];
      // Each press picks, and a second round takes each back.
      for (const [at, count] of [1, 2, 3, 4, 3, 2, 1, 0].entries()) {
        await press(all[at % all.length]!);
        await expect(picked).toHaveCount(count);
      }
      await expect(viewer).toHaveCount(0);
      // More beside a picture opens its words, and a link stays a link.
      await press("#linked summary");
      await expect(page.locator("#linked details")).toHaveAttribute("open", "");
      await press("#linked a");
      await expect(page).toHaveURL(/#q$/);
      await expect(picked).toHaveCount(0);
      if (!hasTouch) {
        // A double-click is one press, and opens nothing.
        await page.locator("#bare img").dblclick();
        await expect(picked).toHaveAttribute("id", "bare");
        await expect(page.locator("#bare img")).toHaveCSS("cursor", "pointer");
        await page.locator("#worded img").hover();
        await expect(page.locator("#worded img")).toHaveCSS("cursor", "zoom-in");
        await expect(page.locator("#bare")).not.toHaveAttribute("data-lf-over");
        await expect(viewer).toHaveCount(0);
      } else {
        await press("#bare img");
        await expect(picked).toHaveAttribute("id", "bare");
      }
      // A picture beside words is looked at, and Enter enlarges any.
      for (const open of [
        () => press("#worded img"),
        async () => {
          await page.locator("#captioned img").focus();
          await page.keyboard.press("Enter");
        },
      ]) {
        await open();
        await expect(viewer).toHaveCount(1);
        await page.keyboard.press("Escape");
        await expect(viewer).toHaveCount(0);
        await expect(picked).toHaveAttribute("id", "bare");
      }
      await press("#bare img");
      await expect(picked).toHaveCount(0);
      // The next page opens the same log.
      await roundTrip(page);
      await page.close();
    }
  },
);

test(
  "a slow double tap on an option is one press, and a later tap takes it back",
  { tag: "@webkit" },
  async ({ browser, browserName, serve }) => {
    test.skip(browserName === "firefox", "Playwright's Firefox has no finger");
    const page = await browser.newPage({ hasTouch: true });
    await page.clock.install();
    await openPage(page, (await serve(yesNoPage({ one: "", some: "multiple" }))).url);
    await page.clock.pauseAt(Date.now() + 1000);
    for (const group of ["one", "some"]) {
      const mark = page.locator(`#${group}-a > [part~=mark]`);
      await mark.tap();
      await page.clock.runFor(700);
      await mark.tap();
      expect(await pickedOptions(page, group)).toBe("a");
      await page.clock.runFor(1200);
      // The browser counts taps by its own clock, and one elsewhere starts its count again.
      await page.locator(`#${group}-h`).tap();
      await mark.tap();
      expect(await pickedOptions(page, group)).toBe("");
    }
    await page.close();
  },
);

for (const [earlier, first, later] of [
  ["first-b", "b", ""],
  ["later-b", "", "b"],
] as const) {
  test(`a dragged double press picks nothing while ${earlier}'s pick is on its way`, async ({
    page,
    serve,
  }) => {
    const served = await serve(TWO_QUESTIONS_PAGE);
    await openPage(page, served.url);
    await holdRoutes(page, "**/api/event", async (held) => {
      await page.locator(`#${earlier} > [part~=mark]`).click();
      await held;
      await dragDoublePress(page, page.locator("#later-a"));
      expect(await selectedWords(page)).toContain("Yes");
    });
    await roundTrip(page);
    expect(await pickedOptions(page, "first")).toBe(first);
    expect(await pickedOptions(page, "later")).toBe(later);
    expect((await userEvents(served)).at(-1)).toBe("undo");
  });
}

test("undo takes the newest pick while an older is on its way", async ({
  page,
  serve,
}) => {
  const served = await serve(TWO_QUESTIONS_PAGE);
  await openPage(page, served.url);
  await holdRoutes(page, "**/api/event", async (held) => {
    await page.locator("#first-b > [part~=mark]").click();
    await held;
    await page.locator("#later-a > [part~=mark]").click();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator("#later-a")).not.toHaveAttribute("selected", "");
    expect(await pickedOptions(page, "first")).toBe("b");
  });
  await roundTrip(page);
  expect(await pickedOptions(page, "first")).toBe("b");
  await expect(page.locator("#later-a")).not.toHaveAttribute("selected", "");
  expect((await userEvents(served)).filter((k) => k === "undo")).toHaveLength(1);
});
