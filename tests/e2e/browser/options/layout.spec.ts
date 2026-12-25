/** Where options, their facts, references and the frames that hold them stand. */
import type { Page } from "playwright/test";
import { textField, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import {
  CHIP_PAGE,
  QUESTION_SHAPES_PAGE,
  regionsSideBySide,
} from "../../harness/pages.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, resized, rootOverflow, roundTrip } from "../../harness/waits.ts";
import { boxOf } from "../widgets/helpers.ts";
import { ground } from "./helpers.ts";

test.use({ watchShifts: false });

const STACKED_OPTIONS_PAGE = leafPage(
  "stacked options",
  `<h1 id="h">Clip storage</h1>
<lf-group id="stacked-decision" label="Where should clips live?"><h2 id="stacked-decision-h">Where should clips live?</h2>
<lf-options id="stacked">
  <lf-option id="st-sd" label="SD card only"><small class="lf-tag">effort: low</small><small class="lf-tag danger">risk: high</small> <strong>SD card only</strong>
    <dl class="lf-facts"><dt>Keeps</dt><dd>nine days</dd><dt>Retrieval</dt><dd>a ladder</dd></dl>
    <p>Clips stay on the camera's card and overwrite oldest-first.</p>
  </lf-option>
  <lf-option id="st-pi" label="Pi in the shed"><small class="lf-tag">effort: med</small><small class="lf-tag">risk: low</small> <strong>Pi in the shed</strong>
    <dl class="lf-facts"><dt>Keeps</dt><dd>a season</dd><dt>Retrieval</dt><dd>the couch</dd></dl>
    <p>A nightly pull over the garden wifi; the link is the weak span.</p>
  </lf-option>
</lf-options></lf-group>
<lf-group id="terse-q" label="Which one?"><lf-options id="terse">
  <lf-option id="t-paper" label="Paper maps"><small class="lf-tag">effort: low</small><small class="lf-tag">risk: high</small> <strong>Paper maps</strong>Nothing
  to charge.</lf-option>
  <lf-option id="t-gps" label="GPS"><small class="lf-tag">£240</small><small class="lf-tag">a week of battery</small><small class="lf-tag">resellable if the season ends early</small> <strong>GPS</strong>A week of
  battery.</lf-option>
</lf-options></lf-group>`,
);

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const right = (box: Box) => box.x + box.width;
const bottom = (box: Box) => box.y + box.height;
const apart = (a: Box, b: Box) =>
  right(a) <= b.x || right(b) <= a.x || bottom(a) <= b.y || bottom(b) <= a.y;

/** The room between `box`'s padding and its `first` and `last` blocks. */
function edgeGaps(page: Page, box: string, first: string, last: string) {
  return page.locator(box).evaluate(
    (el, [start, end]) => {
      const outer = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const px = Number.parseFloat;
      return {
        top:
          document.querySelector(start)!.getBoundingClientRect().top -
          outer.top -
          px(style.borderTopWidth) -
          px(style.paddingTop),
        bottom:
          outer.bottom -
          px(style.borderBottomWidth) -
          px(style.paddingBottom) -
          document.querySelector(end)!.getBoundingClientRect().bottom,
      };
    },
    [first, last] as const,
  );
}

test("titled options stack at full width with their facts and chips aligned", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(STACKED_OPTIONS_PAGE)).url);
  const at = (selector: string) => boxOf(page.locator(selector));
  const chips = page.locator("#st-sd small.lf-tag");

  await test.step("cards take the column and dock their facts at one line", async () => {
    const [sd, pi, group] = [
      await at("#st-sd"),
      await at("#st-pi"),
      await at("#stacked"),
    ];
    expect(bottom(sd)).toBeLessThanOrEqual(pi.y);
    expect(sd.width).toBeGreaterThan(group.width * 0.95);
    const rails = [await at("#st-sd dl.lf-facts"), await at("#st-pi dl.lf-facts")];
    for (const [i, card] of [sd, pi].entries()) {
      expect(rails[i]!.x).toBeGreaterThan(card.x + card.width / 2);
    }
    expect(Math.abs(rails[0]!.x - rails[1]!.x)).toBeLessThan(1);

    const [paper, gps, terse] = [
      await at("#t-paper"),
      await at("#t-gps"),
      await at("#terse"),
    ];
    expect(bottom(paper)).toBeLessThanOrEqual(gps.y);
    expect(gps.width).toBeGreaterThan(terse.width * 0.95);
  });

  await test.step("chips share the title's line, tinted only by their own tone", async () => {
    await expect(chips).toHaveText(["effort: low", "risk: high"]);
    const wanted = await page.evaluate(() =>
      ["--lf-chip", "--lf-danger-tint"].map((name) => {
        const probe = document.body.appendChild(document.createElement("div"));
        probe.style.backgroundColor = `var(${name})`;
        const paint = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return paint;
      }),
    );
    expect([await ground(chips.nth(0)), await ground(chips.nth(1))]).toEqual(wanted);

    const title = await at("#st-sd strong");
    const words = await page.locator("#st-sd strong").evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().right;
    });
    const band = [await boxOf(chips.nth(0)), await boxOf(chips.nth(1))] as const;
    for (const chip of band) {
      expect(Math.abs(chip.y - title.y)).toBeLessThan(6);
      expect(chip.x).toBeGreaterThan(words);
    }
    expect(right(band[0]) <= band[1].x || right(band[1]) <= band[0].x).toBe(true);
  });

  await test.step("the pick's check covers no chip in a crowded phone card", async () => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.locator("#st-sd strong").evaluate((title) => {
      for (const text of ["review", "owner: platform", "phase: design"]) {
        const chip = document.createElement("small");
        chip.className = "lf-tag";
        chip.textContent = text;
        title.before(chip);
      }
    });
    const before = await at("#st-sd");
    await page.locator("#st-sd").click();
    const state = page.locator("#st-sd .lf-pick");
    await expect(state).toHaveAccessibleName(/^selected: /);
    expect(await at("#st-sd")).toEqual(before);
    await expect(chips).toHaveCount(5);
    const stateBox = await boxOf(state);
    for (const chip of await chips.all()) {
      expect(apart(await boxOf(chip), stateBox)).toBe(true);
    }
  });

  await test.step("chips wider than the card wrap inside it", async () => {
    await page.setViewportSize({ width: 400, height: 900 });
    const gps = await at("#t-gps");
    const long = page.locator("#t-gps small.lf-tag");
    await expect(long).toHaveCount(3);
    const wrapped = [];
    for (const chip of await long.all()) wrapped.push(await boxOf(chip));
    expect(wrapped[2]!.y).toBeGreaterThan(wrapped[0]!.y);
    for (const chip of wrapped) expect(right(chip)).toBeLessThanOrEqual(right(gps));
  });
});

test("a row too narrow to dock its facts stacks them above the case", async ({
  browser,
  serve,
}) => {
  const page = await browser.newPage({ viewport: { width: 460, height: 900 } });
  await openPage(page, (await serve(STACKED_OPTIONS_PAGE)).url);
  const rail = await boxOf(page.locator("#st-sd dl.lf-facts"));
  const card = await boxOf(page.locator("#st-sd"));
  expect(rail.width).toBeGreaterThan(card.width * 0.8);
  expect(bottom(rail)).toBeLessThanOrEqual((await boxOf(page.locator("#st-sd p"))).y);
});

test("each shape of question leads with its heading and spaces its cells alike", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(QUESTION_SHAPES_PAGE)).url);

  for (const [item, group, question] of [
    ["cards-decision", "cards", "Where should a session live?"],
    ["rows-decision", "rows", "Which jobs are worth starting?"],
    ["done-decision", "done", "How do parallel sessions merge?"],
  ] as const) {
    const heading = page.locator(`#${item} > :is(h1, h2, h3, h4, h5, h6)`);
    await expect(heading).toHaveCount(1);
    await expect(heading).toHaveText(question);
    expect(bottom(await boxOf(heading))).toBeLessThan(
      (await boxOf(page.locator(`#${group}`))).y,
    );
  }

  for (const group of ["cards", "rows"] as const) {
    await test.step(`#${group}'s cells stand one gap apart in one text column`, async () => {
      const { gap, cells } = await page.locator(`#${group}`).evaluate((el) => {
        const px = (v: string) => Number.parseFloat(v) || 0;
        const flat = (n: Element): Element[] =>
          [...n.children].flatMap((c) =>
            getComputedStyle(c).display === "contents" ? flat(c) : [c],
          );
        const kids = flat(el).filter((c) => c.checkVisibility());
        const inset = (s: CSSStyleDeclaration) =>
          px(s.paddingInlineStart) + px(s.borderInlineStartWidth);
        return {
          gap: px(getComputedStyle(el).rowGap),
          cells: kids.map((c, i) => {
            const s = getComputedStyle(c);
            const r = c.getBoundingClientRect();
            // The field's words stand in its own box, which fills the cell.
            const field = c.querySelector(".lf-compose-field leaf-text");
            // A cell that paints nothing shows the group's ground.
            const clear = s.backgroundColor === "rgba(0, 0, 0, 0)";
            return {
              kind: c.localName,
              opens: Math.round(
                field
                  ? field.getBoundingClientRect().left -
                      r.left +
                      inset(getComputedStyle(field))
                  : inset(s),
              ),
              face: [
                clear ? getComputedStyle(el).backgroundColor : s.backgroundColor,
                s.borderTopWidth,
                s.borderTopStyle,
                s.borderTopColor,
              ].join(" "),
              open:
                c.classList.contains("lf-options-write") ||
                (c.localName === "lf-option" && !c.hasAttribute("selected")),
              below: kids[i + 1]
                ? kids[i + 1]!.getBoundingClientRect().top - r.bottom
                : null,
            };
          }),
        };
      });
      expect(cells.length).toBeGreaterThan(2);
      // Done is a button of its own, apart from the options' text column.
      const options = cells.filter((cell) => cell.kind !== "lf-options-done");
      expect(cells.length - options.length).toBe(group === "rows" ? 1 : 0);
      expect(cells.slice(0, options.length)).toEqual(options);
      // Cards stand the grid's gap apart; names alone, and the field, share an edge.
      for (const cell of options.slice(0, -1)) {
        expect(Math.abs(cell.below! - (group === "cards" ? gap : -1))).toBeLessThan(
          0.5,
        );
      }
      if (group === "rows") {
        expect(Math.abs(options.at(-1)!.below! - gap)).toBeLessThan(0.5);
      }
      const columns = new Set(options.map((cell) => cell.opens));
      expect([...columns]).toEqual([expect.any(Number)]);
      expect(options[0]!.opens).toBeGreaterThan(0);
      // The field is framed and filled as an option nobody has picked is.
      const open = options.filter((cell) => cell.open);
      expect(open).toHaveLength(3);
      expect(new Set(open.map((cell) => cell.face)).size).toBe(1);
    });
  }
});

test("a question's heading begins at the edge of the frame that holds it", async ({
  page,
  serve,
}) => {
  const ask = (id: string) =>
    `<lf-group id="${id}-ask" label="Choose the route"><h2 id="${id}-ask-h">Choose the route</h2>
<lf-options id="${id}-options"><lf-option id="${id}-route">Route A</lf-option></lf-options></lf-group>`;
  const served = await serve(
    leafPage(
      "First Ask",
      `${ask("page")}
<p id="between-asks">Context before another question.</p>
${ask("later")}
<div id="own-frame" style="padding: 24px; border: 1px solid; --lf-block-frame: 1">${ask("framed")}</div>
<lf-sample id="sample" label="a first Ask">
  <template id="sample-page" data-sample>${ask("sample")}</template>
</lf-sample>`,
    ),
  );
  await openPage(page, served.url);
  const frame = page.frameLocator("#sample iframe");
  for (const holder of [
    page.locator("main"),
    frame.locator("main"),
    page.locator("#own-frame"),
  ]) {
    const gap = await holder.evaluate((el) => {
      const style = getComputedStyle(el);
      return (
        el.querySelector("lf-group > h2")!.getBoundingClientRect().top -
        el.getBoundingClientRect().top -
        Number.parseFloat(style.borderTopWidth) -
        Number.parseFloat(style.paddingTop)
      );
    });
    expect(Math.abs(gap)).toBeLessThan(1);
  }
  const later =
    (await boxOf(page.locator("#later-ask > h2"))).y -
    bottom(await boxOf(page.locator("#between-asks")));
  expect(Math.abs(later - 48)).toBeLessThan(1);
});

test("a frame trims its first and last blocks, and a grip's tooltip leaves its card as it was", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Frame edges",
      `<div id="frame" style="padding: 24px; border: 1px solid; --lf-block-frame: 1">
  <section><p id="first">The first block.</p></section>
  <section><p id="last">The last block.</p></section>
</div>
<lf-board id="board">
  <lf-column id="col-a" label="Open">
    <lf-card id="card-a" label="Trim card"><p id="card-first">Lead.</p><p id="card-last">Tail.</p></lf-card>
  </lf-column>
  <lf-column id="col-b" label="Done"></lf-column>
</lf-board>
<lf-group id="facts-q" label="Pick"><h2 id="facts-h">Pick</h2>
<lf-options id="facts-opts">
  <lf-option id="facts-card" label="With facts">
    <dl class="lf-facts" id="opt-facts"><dt id="opt-dt">Latency</dt><dd>12 ms</dd><dt id="opt-dt2">Cost</dt><dd>Low</dd></dl>
    <p>Summary.</p>
  </lf-option>
</lf-options>
</lf-group>
<lf-suggestion id="sug">
  <lf-old><p id="old-p">Old copy.</p></lf-old>
  <lf-new><p id="new-p">New copy.</p></lf-new>
</lf-suggestion>`,
    ),
  );
  await openPage(page, served.url);

  // What Leaf draws beside the authored blocks, which a trim has to see past.
  for (const generated of [
    "#card-a > .lf-grip",
    "#card-a > .lf-board-destinations",
    "#sug lf-old > .lf-quiet",
    "#sug lf-new > .lf-quiet",
  ]) {
    await expect(page.locator(generated)).toBeAttached();
  }
  for (const [box, first, last] of [
    ["#frame", "#first", "#last"],
    ["#card-a", "#card-first", "#card-last"],
    ["#sug lf-old", "#old-p", "#old-p"],
    ["#sug lf-new", "#new-p", "#new-p"],
  ] as const) {
    const gaps = await edgeGaps(page, box, first, last);
    expect(Math.abs(gaps.top), box).toBeLessThan(1);
    expect(Math.abs(gaps.bottom), box).toBeLessThan(1);
  }
  // A list of facts keeps its own spacing.
  const facts = await edgeGaps(page, "#opt-facts", "#opt-dt", "#opt-dt2");
  expect(Math.abs(facts.top)).toBeLessThan(1);
  const second = await page
    .locator("#opt-dt2")
    .evaluate((term) => Number.parseFloat(getComputedStyle(term).marginTop));
  expect(Math.abs(second - 6)).toBeLessThanOrEqual(0.5);

  await page.locator("#card-a").scrollIntoViewIfNeeded();
  const boxes = async () => [
    await boxOf(page.locator("#card-a")),
    await boxOf(page.locator("#card-first")),
  ];
  const before = await boxes();
  await page.locator("#card-a > .lf-grip").hover();
  await expect(page.locator("#card-a > .lf-preview")).toBeVisible();
  expect(await boxes()).toEqual(before);
});

test("an option card trims its paragraphs and sets its reference under the last one", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Card edges",
      `<p id="queue-note">The queue backs up at noon.</p>
<lf-group id="pick" label="Which first?"><h2 id="pick-h">Which first?</h2>
<lf-options id="cards">
  <lf-option id="card" label="Cache"><p id="first">Keep the cache warm.</p><p id="last">One day.</p></lf-option>
  <lf-option id="about" label="Queue" for="queue-note"><strong>Queue</strong><p id="words">Drain the queue.</p></lf-option>
</lf-options>
</lf-group>`,
    ),
  );
  await openPage(page, served.url);
  const reference = page.locator("#about > [part~='ref']");
  await expect(reference).toBeVisible();
  const gaps = await edgeGaps(page, "#card", "#first", "#last");
  expect(Math.abs(gaps.top)).toBeLessThan(1);
  expect(Math.abs(gaps.bottom)).toBeLessThan(1);

  const words = page.locator("#words");
  const margin = await words.evaluate((el) =>
    Number.parseFloat(getComputedStyle(el).marginBlockEnd),
  );
  expect(margin).toBeGreaterThan(0);
  expect(
    (await boxOf(reference)).y - bottom(await boxOf(words)),
  ).toBeGreaterThanOrEqual(margin);
});

const WIDE_PROSE =
  "<p>Each alternative was measured against the same traffic and the same failover " +
  "days, so the figures in the cards below compare directly with one another.</p>";
const WIDE_QUESTION_PAGE = leafPage(
  "Options on a wide page",
  `<div>
<h1>Where sessions live</h1>
<div id="layout">
<section id="body">
<lf-group id="cell-decision" label="Where should a session live?"><h2 id="cell-decision-h">Where should a session live?</h2>
${WIDE_PROSE}
<lf-options id="cell-cards" data-width="available">
  <lf-option id="cc-redis" label="Redis"><strong>Redis</strong> A store we already run.</lf-option>
  <lf-option id="cc-pg" label="Postgres"><strong>Postgres</strong> One fewer moving part.</lf-option>
</lf-options></lf-group>
<lf-group id="rows-decision" label="Which jobs are worth starting?"><h2 id="rows-decision-h">Which jobs are worth starting?</h2>
${WIDE_PROSE}
<lf-options id="cell-rows" multiple data-width="available">
  <lf-option id="cr-drill">A revocation drill</lf-option>
  <lf-option id="cr-rotate">Key rotation for the fallback cookie</lf-option>
</lf-options></lf-group>
</section>
<section id="aside"><p>Beside the argument.</p></section>
</div>
<lf-group id="page-decision" label="Who owns the migration?"><h2 id="page-decision-h">Who owns the migration?</h2>
${WIDE_PROSE}
<lf-options id="page-cards" data-width="available">
  <lf-option id="pc-platform" label="Platform"><strong>Platform</strong> They run the store.</lf-option>
  <lf-option id="pc-accounts" label="Accounts"><strong>Accounts</strong> They own the table.</lf-option>
</lf-options></lf-group></div>`,
  { head: regionsSideBySide("layout", "2fr 1fr"), layout: "workspace" },
);

test("a group on a wide page draws its cells to its own edge", async ({
  browser,
  serve,
}) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await openPage(page, (await serve(WIDE_QUESTION_PAGE)).url);
  for (const id of ["cell-cards", "cell-rows", "page-cards"]) {
    const group = await page.locator(`#${id}`).evaluate((el) => {
      const inner =
        el.getBoundingClientRect().right -
        Number.parseFloat(getComputedStyle(el).borderRightWidth);
      const flat = (n: Element): Element[] =>
        [...n.children].flatMap((c) =>
          getComputedStyle(c).display === "contents" ? flat(c) : [c],
        );
      return {
        holder: el.parentElement!.getBoundingClientRect().width,
        prose: el
          .closest("lf-group")!
          .querySelector(":scope > p")!
          .getBoundingClientRect().width,
        // Done is a button, as wide as its word.
        cells: flat(el)
          .filter((c) => c.checkVisibility() && c.localName !== "lf-options-done")
          .map((c) => ({
            short: Math.abs(inner - c.getBoundingClientRect().right),
            edge: Number.parseFloat(getComputedStyle(c).borderTopWidth),
          })),
      };
    });
    // Only where the holder is wider than the measure can the cells stop short.
    expect(group.holder).toBeGreaterThan(group.prose + 100);
    expect(group.cells).toHaveLength(3);
    for (const cell of group.cells) {
      expect(cell.edge).toBeGreaterThan(0);
      expect(cell.short, id).toBeLessThanOrEqual(0.5);
    }
  }
});

test("an option's mark stands in it whatever padding a page gives it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "padded options",
      '<lf-group id="ask" label="Which one?"><lf-options id="picks">' +
        '<lf-option id="titled" label="One"><strong>One</strong> Today.</lf-option>' +
        '<lf-option id="other" label="Two"><strong>Two</strong> Later.</lf-option>' +
        "</lf-options></lf-group>",
      { head: "<style>lf-option { padding: 1rem }</style>" },
    ),
  );
  await openPage(page, served.url);
  const mark = await boxOf(page.locator("#titled > .lf-pick"));
  expect((await boxOf(page.locator("#titled"))).x).toBeLessThan(mark.x);
  expect(right(mark)).toBeLessThan((await boxOf(page.locator("#titled > strong"))).x);
});

test("a row's block reference never costs its words a line", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Block references",
      `<h1>Follow-up</h1>
<lf-group id="follow-q" label="What next?"><lf-options id="follow">
  <lf-option id="short" for="plan">Ship it.</lf-option>
  <lf-option id="long" for="stall">Ship with the resend and keep chasing the upstream
  fix until the vendor names a release.</lf-option>
</lf-options></lf-group>
<lf-group id="same-q" label="Ship or hold?"><lf-options id="same">
  <lf-option id="same-ship" for="stall">Ship it.</lf-option>
  <lf-option id="same-hold" for="stall">Hold it.</lf-option>
</lf-options></lf-group>
<section id="plan"><h2>Release plan</h2><p>Monday.</p></section>
<section id="stall"><h2>iOS reconnect stall</h2><p>One reconnect in about 40.</p>
</section>`,
    ),
  );
  await openPage(page, served.url);
  for (const width of [390, 1200]) {
    await resized(page, width, 900);
    for (const option of ["#short", "#long"]) {
      const reading = await page.locator(option).evaluate((el) => {
        const authored = [...el.childNodes].filter((n) =>
          n instanceof Element
            ? !n.hasAttribute("data-lf-gen")
            : n instanceof Text && n.data.trim(),
        );
        const words = document.createRange();
        words.setStartBefore(authored[0]!);
        words.setEndAfter(authored.at(-1)!);
        const height = () => words.getBoundingClientRect().height;
        const ref = el.querySelector<HTMLElement>(".lf-ref")!;
        const withRef = height();
        const without = (
          window as Window & { lfUnwatched: <T>(fn: () => T) => T }
        ).lfUnwatched(() => {
          ref.style.display = "none";
          const read = height();
          ref.style.display = "";
          return read;
        });
        const box = el.getBoundingClientRect();
        const at = ref.getBoundingClientRect();
        return {
          withRef,
          without,
          inside: at.right <= box.right && at.bottom <= box.bottom,
        };
      });
      expect(reading.withRef, `${option} at ${width}px`).toBe(reading.without);
      expect(reading.inside, `${option} at ${width}px`).toBe(true);
    }
  }
  await expect(page.locator("#long .lf-ref")).toHaveText("§ iOS reconnect stall");
  // Rows that all name one block would each repeat the same place.
  await expect(page.locator("#same .lf-ref")).toHaveCount(0);
});

test("long chip labels wrap inside a narrow column", async ({ page, serve }) => {
  const label = "getMarginThreadCardPlacementForTheViewport";
  const source = CHIP_PAGE.replace("experimental", label)
    .replace("reversible", label)
    .replace("finch", label)
    .replace(
      "</head>",
      "<style>#intro, #p-keep, #owner-fact { width: 240px; }</style></head>",
    );
  await openPage(page, (await serve(source)).url);
  for (const selector of [
    "#intro > .lf-tag",
    "#p-keep small.lf-tag",
    "#owner-fact > .lf-tag",
  ]) {
    const chip = page.locator(selector);
    await expect(chip).toHaveText(label);
    const { past, lines } = await chip.evaluate((el) => {
      // The column the chip stands in: its nearest ancestor that draws a box.
      let column = el.parentElement!;
      while (getComputedStyle(column).display === "contents") {
        column = column.parentElement!;
      }
      const box = el.getBoundingClientRect();
      const px = Number.parseFloat;
      return {
        past:
          box.right -
          column.getBoundingClientRect().right +
          px(getComputedStyle(column).paddingRight),
        lines: box.height / px(getComputedStyle(el).lineHeight),
      };
    });
    expect(past, selector).toBeLessThanOrEqual(1);
    expect(lines, selector).toBeGreaterThan(1);
  }
});

test("an option set as a paragraph starts under its title as a sentence does", async ({
  page,
  serve,
}) => {
  const facts = '<dl class="lf-facts"><dt>Cost</dt><dd>Low</dd></dl>';
  const served = await serve(
    leafPage(
      "option shapes",
      '<lf-group id="shapes-q" label="How should it roll out?"><lf-options id="shapes">' +
        '<lf-option id="sentence" label="Ship it"><strong>Ship it</strong> The cohort gets it now.</lf-option>' +
        '<lf-option id="element" label="Stage it"><strong>Stage it</strong> The cohort gets <em>half</em> now.</lf-option>' +
        '<lf-option id="paragraph" label="Hold it"><strong>Hold it</strong> <p>The cohort waits for the fix.</p></lf-option>' +
        `<lf-option id="facts" label="Drop it"><strong>Drop it</strong> ${facts}<p>The cohort keeps what it has.</p></lf-option>` +
        `<lf-option id="tagged" label="Halve it"><strong>Halve it</strong> <small class="lf-tag">risk: low</small>${facts}<p>Half the cohort gets it.</p></lf-option>` +
        "</lf-options></lf-group>",
    ),
  );
  await openPage(page, served.url);
  const caseGap = (id: string) =>
    page.locator(`#${id}`).evaluate((option) => {
      const title = option.querySelector("strong")!;
      const walk = document.createTreeWalker(option, NodeFilter.SHOW_TEXT);
      walk.currentNode = (option.querySelector("dd") ?? title).lastChild!;
      let text = walk.nextNode() as Text;
      while (!text.data.trim()) text = walk.nextNode() as Text;
      const range = document.createRange();
      range.selectNodeContents(text);
      const { top, height } = title.getBoundingClientRect();
      return range.getClientRects()[0]!.top - top - height / 2;
    });
  const sentence = await caseGap("sentence");
  for (const shape of ["element", "paragraph", "facts"]) {
    expect(Math.abs((await caseGap(shape)) - sentence), shape).toBeLessThanOrEqual(1);
  }
  // Facts dock level with the title whether or not a tag follows it.
  const docked = async (id: string) =>
    (await boxOf(page.locator(`#${id} dt`))).y -
    (await boxOf(page.locator(`#${id}`))).y;
  expect(
    Math.abs((await docked("facts")) - (await docked("tagged"))),
  ).toBeLessThanOrEqual(1);
});

test("long names stay inside a phone", async ({ browser, serve }) => {
  const long =
    "Move every scheduled export from the shared nightly queue to a queue each";
  const path =
    "packages/exporter/src/internal/scheduling/PerCustomerQueueAllocator.test.ts";
  const arabic = "انقل كل تصدير مجدول من الطابور المشترك إلى طابور مستقل ".repeat(2);
  const settled = (
    [
      ["short", "ltr", "Yes"],
      ["long", "ltr", long],
      ["solid", "ltr", path],
      ["rtl", "rtl", arabic],
    ] as const
  ).map(
    ([id, side, name]) =>
      `<lf-group id="${id}-q" dir="${side}"><h2 id="${id}-h">Settled</h2>` +
      `<lf-options id="${id}" settled><lf-option id="${id}-a" selected>${name}</lf-option>` +
      "</lf-options></lf-group>",
  );
  const served = await serve(
    leafPage(
      "long names",
      `<section id="words"><h2>${long}</h2></section>` +
        `<section id="path"><h2>${path}</h2></section>` +
        '<lf-group id="which-q"><h2 id="which-h">Which one?</h2><lf-options id="which">' +
        '<lf-option id="a" for="words">The first</lf-option>' +
        '<lf-option id="b" for="path">The second</lf-option></lf-options></lf-group>' +
        settled.join(""),
    ),
  );
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await openPage(page, served.url);
  expect(await rootOverflow(page)).toBe(0);

  const refs = page.locator(".lf-ref");
  await expect(refs).toHaveCount(2);
  for (const ref of await refs.all()) {
    expect((await boxOf(ref)).x).toBeGreaterThan(
      (await boxOf(ref.locator("xpath=.."))).x,
    );
  }
  const row = (id: string) =>
    page.locator(`#${id} > .lf-settled`).evaluate((el) => {
      const words = el.firstElementChild!;
      const range = document.createRange();
      range.selectNodeContents(words);
      const last = [...range.getClientRects()].at(-1)!;
      const box = words.getBoundingClientRect();
      return {
        arrow: getComputedStyle(el, "::before").inlineSize,
        room: el.getBoundingClientRect().right - box.right,
        left: last.left - box.left,
        right: box.right - last.right,
      };
    });
  const short = await row("short");
  const rows = [short, await row("long"), await row("solid"), await row("rtl")];
  for (const { arrow, room } of rows) {
    expect(arrow).toBe(short.arrow);
    expect(room).toBeGreaterThanOrEqual(0);
  }
  expect(Math.abs(rows[1]!.left)).toBeLessThanOrEqual(1);
  expect(Math.abs(rows[3]!.right)).toBeLessThanOrEqual(1);
});

test("options laid across share one row of equal columns or all stack", async ({
  page,
  serve,
}) => {
  const group = (id: string, attributes: string, options: string) =>
    `<lf-group id="${id}-q" label="${id}"><h2 id="${id}-h">${id}</h2>` +
    `<lf-options id="${id}" across ${attributes}>${options}</lf-options></lf-group>`;
  const names = (key: string) =>
    `<lf-option id="${key}-fix">Fix</lf-option>` +
    `<lf-option id="${key}-escalate" recommended>Escalate to engineering</lf-option>` +
    `<lf-option id="${key}-refund">Refund</lf-option>` +
    `<lf-option id="${key}-close">Close</lf-option>`;
  const served = await serve(
    leafPage(
      "proportional options across",
      '<div id="pane">' +
        group("bare", "closed", names("b")) +
        group("open", "multiple", names("o")) +
        group(
          "cards",
          "closed",
          '<lf-option id="c-fix" label="Fix"><strong>Fix</strong> Patch it.</lf-option>' +
            '<lf-option id="c-escalate" label="Escalate to engineering" recommended>' +
            "<strong>Escalate to engineering</strong> Hand it to the owning team.</lf-option>" +
            '<lf-option id="c-close" label="Close"><strong>Close</strong> Resolve now.</lf-option>',
        ) +
        group(
          "seven",
          "closed",
          Array.from(
            { length: 7 },
            (_, i) => `<lf-option id="s-${i + 1}">Opt ${i + 1}</lf-option>`,
          ).join(""),
        ) +
        "</div>",
      { head: "<style>#pane { width: 800px; max-width: 100%; }</style>", layout: null },
    ),
  );
  await openPage(page, served.url);

  const read = (id: string) =>
    page.locator(`#${id}`).evaluate((el) => {
      const style = getComputedStyle(el);
      const width = (box: Element) => Math.round(box.getBoundingClientRect().width);
      return {
        inner: Math.round(
          el.getBoundingClientRect().width -
            Number.parseFloat(style.borderLeftWidth) -
            Number.parseFloat(style.borderRightWidth),
        ),
        options: [...el.querySelectorAll(":scope > lf-option:not([data-lf-gen])")].map(
          (option) => {
            const box = option.getBoundingClientRect();
            return {
              x: Math.round(box.x),
              y: Math.round(box.y),
              width: Math.round(box.width),
              height: Math.round(box.height),
            };
          },
        ),
        // The user's own answer and the field.
        spanning: [
          ...el.querySelectorAll(
            ':scope > lf-option[data-lf-gen], :scope > [part~="write"]',
          ),
        ].map(width),
      };
    });
  type Reading = Awaited<ReturnType<typeof read>>;
  const rising = (values: number[]) =>
    values.every((value, i) => i === 0 || value > values[i - 1]!);
  const expectRow = ({ options }: Reading) => {
    expect(new Set(options.map((o) => o.y)).size).toBe(1);
    const widths = options.map((o) => o.width);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(2);
  };
  const expectStack = ({ options }: Reading) => {
    expect(new Set(options.map((o) => o.x)).size).toBe(1);
    expect(rising(options.map((o) => o.y))).toBe(true);
  };
  const expectSpans = (widths: number[], { inner }: Reading) => {
    for (const width of widths) expect(Math.abs(width - inner)).toBeLessThanOrEqual(2);
  };

  await resized(page, 1280, 900);
  const bare = await read("bare");
  expect(bare.options).toHaveLength(4);
  expectRow(bare);
  expect(rising(bare.options.map((o) => o.x))).toBe(true);
  expect(new Set(bare.options.map((o) => o.height)).size).toBe(1);
  expectRow(await read("cards"));
  const seven = await read("seven");
  expectStack(seven);
  expectSpans(
    seven.options.map((o) => o.width),
    seven,
  );

  await test.step("the user's own answer spans the group and moves no column", async () => {
    const before = await read("open");
    expect(before.spanning).toHaveLength(1);
    expectSpans(before.spanning, before);
    await writeField(
      textField(page.locator("#open .lf-options-write"), {
        name: "Something else",
        exact: true,
      }),
      "A long answer in the user's own words that would exceed the row width if it sized the columns",
    );
    await page.keyboard.press("Enter");
    await roundTrip(page);
    const after = await read("open");
    expect(after.spanning).toHaveLength(2);
    expectSpans(after.spanning, after);
    const columns = ({ options }: Reading) => options.map(({ x, width }) => [x, width]);
    expect(columns(after)).toEqual(columns(before));
  });

  await test.step("all four stack where three would still fit", async () => {
    await resized(page, 600, 900);
    const narrow = await read("bare");
    expectStack(narrow);
    expectSpans(
      narrow.options.map((o) => o.width),
      narrow,
    );
    const open = await read("open");
    expect(new Set(open.options.map((o) => o.x)).size).toBe(1);
    expectSpans(open.spanning, open);
  });
});
