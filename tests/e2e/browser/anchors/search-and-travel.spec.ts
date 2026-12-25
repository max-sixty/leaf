/** Bottom reading clearance, pinned-card placement, page search across DOM/CSS/shadow
 *  boundaries and closed tabs, and thread travel to tall, vertical, and cross-shadow
 *  passages. */
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import { openPage, rendered, resized, scrollSettled } from "../../harness/waits.ts";
import {
  anchoredBoxInPage,
  landingInPage,
  lateStageFiles,
  markPoint,
  renderAnchors,
  userComment,
} from "./helpers.ts";

test.use({ watchShifts: false });

async function openClearancePage(page: Page, serve: ServeFixture, rail = true) {
  let source = leafPage(
    "Bottom clearance",
    `<h1>Anchor travel</h1>
<div style="height: 900px" aria-hidden="true"></div>
<p id="destination">The passage remains readable above the bottom toolbar.</p>
<div style="height: 900px" aria-hidden="true"></div>`,
  );
  if (!rail) {
    source = source.replace("<body>", '<body data-rail="none">');
  }
  const served = await serve(source, {
    events: [
      userComment("About destination.", {
        element: "destination",
        quote: "The passage remains readable",
      }),
    ],
  });
  await openPage(page, served.url);
  await resized(page, 1000, 700);

  const placeBottom = async (offset: number) => {
    const foot = (await landingInPage.call("band", page)).bottom;
    return page.evaluate(
      ([bandFoot, delta]: readonly [number, number]) => {
        const scroller = document.scrollingElement!;
        const destination = document.getElementById("destination")!;
        const before = destination.getBoundingClientRect();
        scroller.scrollBy(0, before.bottom - (bandFoot + delta));
        const after = destination.getBoundingClientRect();
        return {
          clear: innerHeight - bandFoot,
          bottom: after.bottom,
          viewport: innerHeight,
          scroll: scroller.scrollTop,
        };
      },
      [foot, offset] as const,
    );
  };
  return placeBottom;
}

test("thread travel keeps its passage above bottom reading clearance and a press stays put", async ({
  page,
  serve,
}) => {
  const placeBottom = await openClearancePage(page, serve, true);
  const destination = page.locator("#destination");

  await test.step("t leaves a clear passage alone and scrolls one under the bottom band clear", async () => {
    const clear = await placeBottom(-4);
    expect(clear.clear).toBeGreaterThan(0);
    await page.keyboard.press("t");
    await expect(page.locator(".lf-page-thread")).toBeFocused();
    expect(
      Math.abs(
        (await page.evaluate(() => document.scrollingElement!.scrollTop)) -
          clear.scroll,
      ),
    ).toBeLessThanOrEqual(1);

    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-margin-preview")).toBeHidden();
    const covered = await placeBottom(clear.clear / 2);
    expect(covered.bottom).toBeLessThanOrEqual(covered.viewport);
    expect(covered.bottom).toBeGreaterThan(covered.viewport - covered.clear);
    const foot = (await landingInPage.call("band", page)).bottom;
    await page.keyboard.press("t");
    await page.waitForFunction(
      (bandFoot: number) =>
        document.getElementById("destination")!.getBoundingClientRect().bottom <=
        bandFoot + 0.5,
      foot,
    );
    expect(
      Math.abs(
        (await page.evaluate(() => document.scrollingElement!.scrollTop)) -
          covered.scroll,
      ),
    ).toBeGreaterThan(1);
    await expect(destination).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-margin-preview")).toBeHidden();
  });

  await test.step("pressing a passage in the bottom band opens its thread without scrolling", async () => {
    const covered = await placeBottom(10);
    const [mx, my] = await markPoint(page, "lf-mark");
    await page.mouse.click(mx, my);
    await expect(page.locator(".lf-page-thread leaf-text")).toBeFocused();
    await expect(page.locator(".lf-margin-preview")).toBeInViewport({ ratio: 1 });
    await scrollSettled(page);
    expect(
      Math.abs(
        (await page.evaluate(() => document.scrollingElement!.scrollTop)) -
          covered.scroll,
      ),
    ).toBeLessThanOrEqual(1);
  });
});

test("a pinned row opens its card clear of the passage", async ({ page, serve }) => {
  const placeBottom = await openClearancePage(page, serve, false);
  await resized(page, 1000, 800);
  await expect(page.locator('[data-lf-margin-for="destination"]')).toHaveAttribute(
    "data-lf-place",
    "pin",
  );
  await placeBottom(-560);
  const [mx, my] = await markPoint(page, "lf-mark");
  await page.mouse.click(mx, my);
  await expect(
    page.locator(".lf-margin-preview .lf-page-thread leaf-text"),
  ).toBeFocused();
  const boxes = await page.evaluate(() => {
    const card = document.querySelector(".lf-margin-preview")!.getBoundingClientRect();
    const words = (
      [...CSS.highlights.get("lf-mark")!][0] as Range
    ).getBoundingClientRect();
    return {
      card: [card.top, card.bottom] as const,
      words: [words.top, words.bottom] as const,
    };
  });
  expect(boxes.card[1] <= boxes.words[0] || boxes.card[0] >= boxes.words[1]).toBe(true);

  await page.evaluate(() => document.scrollingElement!.scrollBy(0, 900));
  await rendered(page);
  expect(
    await page
      .locator(".lf-margin-preview")
      .evaluate((card) => card.getBoundingClientRect().bottom <= 0),
  ).toBe(true);
});

test("page search finds joined spans, output, whitespace, shadow stages, CSS gaps, light slots, and widget labels", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Search shapes",
      '<div id="joined-spans"><span>spone</span><span>sptwo</span></div>' +
        '<div id="joined-output">outone<output>outtwo</output>outthree</div>' +
        `<p>card${" ".repeat(80)}x</p><p>card It opens</p>` +
        '<div id="pair"><lf-late-stage id="one"><span>stageone</span></lf-late-stage>' +
        '<lf-late-stage id="two"><span>stagetwo</span></lf-late-stage></div>' +
        '<div id="row" style="display: flex; gap: 8px"><strong>Status</strong><span>Ready</span></div>' +
        '<lf-group id="pick-q" label="What should a full store do?">' +
        '<lf-options id="pick"><lf-option id="drop"><small class="lf-tag ok">' +
        "recommended</small><strong>Drop the oldest documents</strong> Editing continues." +
        '</lf-option><lf-option id="pause"><strong>Pause editing</strong> Nothing leaves.' +
        "</lf-option></lf-options></lf-group>" +
        '<p id="slotted">slotone<slot>slottwo</slot>slotthree</p>' +
        '<lf-board id="board"><lf-column id="said" label="ColumnHead">' +
        '<lf-card id="said-card" label="Body"><strong>body words</strong></lf-card>' +
        "</lf-column></lf-board>" +
        "<p>More.</p>".repeat(4),
    ),
    { files: lateStageFiles({ onConnect: true, verbatim: true }) },
  );
  await openPage(page, served.url);
  await page.waitForFunction(
    () =>
      Boolean(document.getElementById("two")?.shadowRoot) &&
      Boolean(document.querySelector("#said > .lf-column-name")),
  );
  await page.keyboard.press("/");
  const box = page.getByRole("searchbox", { name: "Search page text" });
  const status = page.locator(".lf-page-search-status");

  for (const [label, query] of [
    ["two spans outside text block", "sponesptwo"],
    ["output running into surrounding text", "outoneouttwooutthree"],
    ["long whitespace run before mismatch", "card It opens"],
    ["two staged widgets side by side", "stageone stagetwo"],
    ["flex row gap", "Status Ready"],
    ["option chip and title", "recommended Drop"],
    ["light-DOM slot", "slotoneslottwoslotthree"],
    ["widget-drawn column label", "ColumnHead"],
  ] as const) {
    await test.step(label, async () => {
      await box.fill(query);
      await expect(status).toHaveText("1 of 1");
    });
  }
});

test("a search match running into a shadow stage shows its start", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Across",
      "<p>Before.</p>".repeat(40) +
        '<div id="both"><p id="first">The match starts here</p>' +
        '<lf-late-stage id="late" style="display: block; margin-block-start: 760px">' +
        '<p id="second">and ends inside the stage.</p></lf-late-stage></div>' +
        "<p>After.</p>".repeat(40),
    ),
    { files: lateStageFiles({ onConnect: true, verbatim: true }) },
  );
  await openPage(page, served.url);
  await page.setViewportSize({ width: 900, height: 600 });

  const readStart = () =>
    page.evaluate(() => {
      const text = document.getElementById("first")!.firstChild as Text;
      const range = document.createRange();
      range.setStart(text, 4);
      range.setEnd(text, 9);
      return range.getBoundingClientRect().toJSON() as {
        top: number;
        bottom: number;
      };
    });

  await test.step("from top of document", async () => {
    await page.keyboard.press("/");
    await page
      .getByRole("searchbox", { name: "Search page text" })
      .fill("match starts here and ends inside");
    await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 1");
    await rendered(page);
    const start = await readStart();
    expect(start.top).toBeGreaterThanOrEqual(0);
    expect(start.bottom).toBeLessThanOrEqual(600);
    await page.keyboard.press("Escape");
  });

  await test.step("when only the match's end is initially visible", async () => {
    await page.evaluate(() => {
      const late = document
        .getElementById("late")!
        .shadowRoot!.getElementById("second")!;
      scrollBy(0, late.getBoundingClientRect().top - 280);
    });
    await page.keyboard.press("/");
    await page
      .getByRole("searchbox", { name: "Search page text" })
      .fill("match starts here and ends inside");
    await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 1");
    await rendered(page);
    const start = await readStart();
    expect(start.top).toBeGreaterThanOrEqual(0);
    expect(start.bottom).toBeLessThanOrEqual(600);
  });
});

test(
  "the comment box comes back to where its passage starts",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Across",
        "<p>Before.</p>".repeat(40) +
          '<div id="both"><p id="first">The match starts here</p>' +
          '<lf-late-stage id="late" style="display: block; margin-block-start: 420px">' +
          '<p id="second">and ends inside the stage.</p></lf-late-stage></div>' +
          "<p>After.</p>".repeat(40),
      ),
      { files: lateStageFiles({ onConnect: true, verbatim: true }) },
    );
    await openPage(page, served.url);
    await page.setViewportSize({ width: 900, height: 600 });
    await renderAnchors.call(
      "keepCommentDraft",
      page,
      "both",
      "match starts here and ends inside",
      "My draft words",
    );
    await page.keyboard.press("t");
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
    await page.evaluate(() => scrollTo(0, 0));
    await rendered(page);
    await anchoredBoxInPage.call("bringBack", page.locator(".lf-anchored-comment-box"));
    await rendered(page);
    const start = await page.evaluate(() => {
      const text = document.getElementById("first")!.firstChild as Text;
      const range = document.createRange();
      range.setStart(text, 4);
      range.setEnd(text, 9);
      return range.getBoundingClientRect().toJSON() as {
        top: number;
        bottom: number;
      };
    });
    expect(start.top).toBeGreaterThanOrEqual(0);
    expect(start.bottom).toBeLessThanOrEqual(600);
  },
);

for (const staged of [false, true] as const) {
  test(
    `a search match across blocks marks and selects each piece (${staged ? "shadow" : "page"})`,
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const second = '<p id="second">passage inside the stage.</p>';
      const served = await serve(
        leafPage(
          "Across",
          '<div id="both"><p id="first">Words before shadow</p>' +
            (staged ? `<lf-late-stage id="late">${second}</lf-late-stage>` : second) +
            `</div>${"<p>After.</p>".repeat(6)}`,
        ),
        { files: lateStageFiles({ onConnect: true, verbatim: true }) },
      );
      await openPage(page, served.url);
      await page.keyboard.press("/");
      await page.keyboard.type("before shadow passage inside");
      await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 1");
      await rendered(page);
      const boxes = await page.evaluate(() => {
        const late = document.getElementById("late");
        const secondEl = (late?.shadowRoot ?? document).getElementById("second")!;
        const elements = [document.getElementById("first")!, secondEl];
        const ranges = [...(CSS.highlights.get("lf-search-active") ?? [])];
        return elements.map((el) => ({
          marked: el.hasAttribute("data-lf-search-words"),
          ranges: ranges.filter((r) => el.contains(r.startContainer)).length,
        }));
      });
      expect(boxes).toEqual([
        { marked: true, ranges: 1 },
        { marked: true, ranges: 1 },
      ]);
      await page.keyboard.press("Enter");
      const selected = await page.evaluate(() => {
        const late = document.getElementById("late");
        const roots = late?.shadowRoot ? [late.shadowRoot] : [];
        const sel = getSelection() as Selection & {
          getComposedRanges(opts: { shadowRoots: ShadowRoot[] }): StaticRange[];
        };
        const [range] = sel.getComposedRanges({ shadowRoots: roots });
        return (
          range && [
            range.startContainer.parentElement!.id,
            range.startOffset,
            range.endContainer.parentElement!.id,
            range.endOffset,
          ]
        );
      });
      expect(selected).toEqual(["first", 6, "second", 14]);
    },
  );
}

test("page search across closed tabs walks matches, selects during re-search, and guards Shift+Tab while searching", async ({
  browser,
  serve,
}) => {
  const tabs = Array.from(
    { length: 4 },
    (_, i) =>
      `<lf-tab id="t${i}" label="Doc ${i}">` +
      `<lf-text-document id="d${i}" label="doc-${i}.md">` +
      `<pre>A line before.\nneedle ${i}\nA line after.\n</pre></lf-text-document></lf-tab>`,
  ).join("");
  const served = await serve(
    leafPage("Closed tabs", `<lf-tabs id="docs" list="side">${tabs}</lf-tabs>`),
  );

  const installFastClock = (page: Page) =>
    page.evaluate(() => {
      const now = performance.now.bind(performance);
      let ahead = 0;
      performance.now = () => now() + (ahead += 20);
    });

  const holdZeroTimers = (page: Page) =>
    page.evaluate(() => {
      const win = window as Window & {
        __run?: typeof window.setTimeout;
        __held?: Array<() => void>;
      };
      const run = (win.__run = window.setTimeout);
      win.__held = [];
      window.setTimeout = ((
        f: (...args: unknown[]) => void,
        ms?: number,
        ...rest: unknown[]
      ) =>
        ms
          ? run(f, ms, ...rest)
          : (win.__held!.push(() => f(...rest)), 0)) as typeof window.setTimeout;
    });

  const stepUntilStatus = (page: Page, pattern: string) =>
    page.waitForFunction((source: string) => {
      const text = document.querySelector(".lf-page-search-status")?.textContent ?? "";
      if (new RegExp(source).test(text)) return true;
      (window as Window & { __held?: Array<() => void> }).__held?.shift()?.();
      return false;
    }, pattern);

  const waitSelectedIn = (page: Page, docId: string) =>
    page.waitForFunction(
      (id: string) =>
        getSelection()!.anchorNode?.parentElement?.closest("lf-text-document")?.id ===
          id && String(getSelection()) === "needle",
      docId,
    );

  const inFreshPage = async (fn: (page: Page) => Promise<void>) => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    try {
      await openPage(page, served.url);
      await fn(page);
    } finally {
      await page.close();
    }
  };

  await test.step("Tab walks matches in closed tabs in order and Enter/n continues", () =>
    inFreshPage(async (page) => {
      await page.keyboard.press("/");
      await page.getByRole("searchbox", { name: "Search page text" }).fill("needle");
      const status = page.locator(".lf-page-search-status");
      await expect(status).toHaveText("1 of 4");
      await installFastClock(page);
      for (const [key, position] of [
        ["Tab", 2],
        ["Tab", 3],
        ["Tab", 4],
        ["Shift+Tab", 3],
      ] as const) {
        await page.keyboard.press(key);
        await expect(status).toHaveText(new RegExp(`^${position} of `));
        await expect(
          page.getByRole("tab", { name: `Doc ${position - 1}` }),
        ).toHaveAttribute("aria-selected", "true");
      }
      await page.keyboard.press("Enter");
      await waitSelectedIn(page, "d2");
      await page.keyboard.press("n");
      await waitSelectedIn(page, "d3");
    }));

  await test.step("Enter selects the match while a page change searches again", () =>
    inFreshPage(async (page) => {
      await page.keyboard.press("/");
      await installFastClock(page);
      await holdZeroTimers(page);
      await page.getByRole("searchbox", { name: "Search page text" }).fill("needle");
      const status = page.locator(".lf-page-search-status");
      await stepUntilStatus(page, " of ");
      await expect(status).toHaveText("1 of 1");
      await page.evaluate(() => {
        const words = document.createElement("p");
        words.innerHTML =
          'Four documents. <span style="visibility: hidden">A needle unseen.</span>';
        document.getElementById("docs")!.before(words);
      });
      await stepUntilStatus(page, "^…$");
      await page.keyboard.press("Enter");
      await waitSelectedIn(page, "d0");
    }));

  await test.step("Shift+Tab past first match stays and announces Searching while running", () =>
    inFreshPage(async (page) => {
      await page.keyboard.press("/");
      await installFastClock(page);
      await holdZeroTimers(page);
      await page.getByRole("searchbox", { name: "Search page text" }).fill("needle");
      const status = page.locator(".lf-page-search-status");
      await stepUntilStatus(page, " of ");
      await expect(status).toHaveText("1 of 1");
      await expect(status).toHaveAttribute("aria-busy", "true");
      await page.keyboard.press("Shift+Tab");
      await expect(status).toHaveText("1 of 1");
      await expect(page.locator(".lf-live")).toHaveText("Searching");
      await expect(page.getByRole("tab", { name: "Doc 0" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await page.keyboard.press("Tab");
      await expect(status).toHaveText("2 of 2");
      await page.evaluate(() => {
        const win = window as Window & {
          __run?: typeof window.setTimeout;
          __held?: Array<() => void>;
        };
        if (win.__run) window.setTimeout = win.__run;
        for (const run of win.__held?.splice(0) ?? []) run();
      });
      await expect(status).toHaveText("2 of 4");
      await expect(status).not.toHaveAttribute("aria-busy", /.*/);
    }));
});

test("a step back after the page changed keeps the match it stood on", async ({
  page,
  serve,
}) => {
  const lines = Array.from({ length: 60 }, (_, n) => `Line ${n}.`).join("\n");
  const documents = Array.from(
    { length: 10 },
    (_, i) =>
      `<lf-text-document id="d${i}" label="doc-${i}.md"><pre>needle ${i}\n${lines}\n</pre></lf-text-document>`,
  ).join("");
  const served = await serve(leafPage("Documents", documents));
  await openPage(page, served.url);
  await page.keyboard.press("/");
  await page.getByRole("searchbox", { name: "Search page text" }).fill("needle");
  await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 10");
  await page.keyboard.press("Enter");
  const waitSelectedIn = (docId: string) =>
    page.waitForFunction(
      (id: string) =>
        getSelection()!.anchorNode?.parentElement?.closest("lf-text-document")?.id ===
          id && String(getSelection()) === "needle",
      docId,
    );
  await waitSelectedIn("d0");

  await page.evaluate(() => {
    const win = window as Window & {
      __steps?: number;
      __run?: typeof window.setTimeout;
      __held?: Array<() => void>;
    };
    document.getElementById("d1")!.scrollIntoView({ block: "start" });
    const now = performance.now.bind(performance);
    let late = 0;
    performance.now = () =>
      win.__steps === undefined || win.__steps-- > 0 ? now() : now() + 1e9 * ++late;
    const run = (win.__run = window.setTimeout);
    win.__held = [];
    window.setTimeout = ((
      f: (...args: unknown[]) => void,
      ms?: number,
      ...rest: unknown[]
    ) =>
      ms
        ? run(f, ms, ...rest)
        : (win.__held!.push(() => f(...rest)), 0)) as typeof window.setTimeout;
    const note = document.createElement("p");
    note.textContent = "A paragraph the agent added.";
    document.querySelector("main")!.append(note);
    // After 12 readings the clock jumps so each search slice ends on its next step
    // regardless of how many readings earlier code took before the search began.
    win.__steps = 12;
  });
  await page.keyboard.press("Shift+n");
  await expect(page.locator(".lf-live")).toHaveText("Searching");
  await page.evaluate(() => {
    const win = window as Window & {
      __steps?: number;
      __run?: typeof window.setTimeout;
      __held?: Array<() => void>;
    };
    delete win.__steps;
    while (win.__held?.length) win.__held.shift()!();
    if (win.__run) window.setTimeout = win.__run;
  });
  await page.keyboard.press("Shift+n");
  await waitSelectedIn("d9");
});

test("travel to a thread on a tall passage shows where it starts", async ({
  page,
  serve,
}) => {
  const words = Array.from(
    { length: 400 },
    (_, n) => `Sentence ${n} of the long passage runs on.`,
  ).join(" ");
  const served = await serve(
    leafPage(
      "Tall",
      `${"<p>Before.</p>".repeat(10)}<p id="tall">${words}</p>${"<p>After.</p>".repeat(10)}`,
    ),
    {
      events: [userComment("About all of it?", { element: "tall", quote: words })],
    },
  );
  await openPage(page, served.url);
  await page.setViewportSize({ width: 1200, height: 500 });
  await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) === 1);
  await page.evaluate(() => {
    const tall = document.getElementById("tall")!.getBoundingClientRect();
    scrollBy(0, tall.top + tall.height / 2 - 250);
  });
  await page.keyboard.press("t");
  await rendered(page);
  const start = await page.evaluate(() => {
    const text = document.getElementById("tall")!.firstChild as Text;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 8);
    return range.getBoundingClientRect().toJSON() as {
      top: number;
      bottom: number;
    };
  });
  expect(start.top).toBeGreaterThanOrEqual(0);
  expect(start.bottom).toBeLessThanOrEqual(500);
});

for (const { name, firefox, before, words, quote } of [
  {
    name: "vertical",
    firefox: true,
    before: 680,
    words:
      '<p style="writing-mode: vertical-rl; height: 400px; width: 120px">A ' +
      "passage whose words run down several columns before they reach the " +
      "end, with a further sentence to fill them.</p>",
    quote:
      "A passage whose words run down several columns before they reach the " +
      "end, with a further sentence to fill them.",
  },
  {
    name: "vertical-across-nodes",
    firefox: true,
    before: 680,
    words:
      '<p style="writing-mode: vertical-rl; height: 400px; width: 120px">' +
      "<span>A</span> passage whose words run down several columns before " +
      "they reach the end, with a further sentence to fill them.</p>",
    quote:
      "A passage whose words run down several columns before they reach the " +
      "end, with a further sentence to fill them.",
  },
  {
    name: "hidden-start",
    firefox: false,
    before: 1600,
    words:
      '<p><span style="display: none">Hidden beginning </span>Visible ' +
      "passage ending for the reader.</p>",
    quote: "Hidden beginning Visible passage ending for the reader.",
  },
] as const) {
  test(
    `travel to a thread shows the first line its passage draws (${name})`,
    firefox ? { tag: "@firefox" } : {},
    async ({ page, serve }) => {
      const served = await serve(
        leafPage(
          "First line",
          `<p style="height: ${before}px">Before.</p>` +
            `<section id="target">${words}</section>` +
            '<p style="height: 1600px">After.</p>',
        ),
        {
          events: [userComment("About this?", { element: "target", quote })],
        },
      );
      await openPage(page, served.url);
      await page.setViewportSize({ width: 1200, height: 900 });
      await page.waitForFunction(() => (CSS.highlights.get("lf-mark")?.size ?? 0) >= 1);
      await page.keyboard.press("t");
      await rendered(page);
      const box = (await page.locator("#target p").boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(900);
    },
  );
}
