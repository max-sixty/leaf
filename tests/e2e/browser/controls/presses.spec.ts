/** Where a press leaves the user: what the readers of where they are hear, and what the
 *  next keys act on. */
import type * as ControlsFocus from "../../../in_page/controls_focus.ts";
import {
  appendComment,
  openPanelThread,
  selectionText,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  nextControl,
  openPage,
  rendered,
  roundTrip,
  scrollSettled,
  select,
  told,
  wordPoint,
} from "../../harness/waits.ts";
import { widgetFiles } from "../../harness/widget-fixture.ts";

test.use({ watchShifts: false });

const controlsFocus = inPage<typeof ControlsFocus>("tests/in_page/controls_focus.js");
const ENGINES = { tag: ["@firefox", "@webkit"] };

// Playwright's WebKit focuses a pressed button, as Safari doesn't, so a button that keeps
// focus off itself stands for Safari's.
test(
  "the readers hear each press once, where the browser's focus ends",
  ENGINES,
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "press",
        '<h1>Press</h1><p><input id="one" name="n" type="text">' +
          '<label id="words"><input id="two" type="text"> <span>Two</span></label>' +
          '</p><p><button id="act" type="button" tabindex="0">Act</button>' +
          '<button id="safari" type="button">Safari</button></p>' +
          '<p id="prose">Words to press.</p>',
        {
          head:
            "<script>addEventListener('mousedown', (press) => {" +
            " if (press.target.id !== 'safari') return;" +
            " press.preventDefault(); document.activeElement.blur(); });</script>",
        },
      ),
    );
    await openPage(page, served.url);
    await page.locator("#one").click();
    await controlsFocus.call("listenToLocation", page);
    const heard = async () => {
      // The readers hear a move to nowhere a task after it.
      await page.evaluate(() => new Promise<void>((done) => setTimeout(done, 0)));
      return await controlsFocus.call("locationsHeard", page);
    };

    await page.locator("#words span").click();
    expect(await heard()).toEqual([["two", "press"]]);
    await page.locator("#act").click();
    expect((await heard()).slice(1)).toEqual([["act", "press"]]);
    await page.locator("#safari").click();
    expect((await heard()).slice(2)).toEqual([[null, "move"]]);
    await page.locator("#one").click();
    const words = (await page.locator("#prose").boundingBox())!;
    await page.mouse.move(words.x + 5, words.y + 5);
    await page.mouse.down();
    expect((await heard()).slice(3)).toEqual([
      ["one", "press"],
      [null, "move"],
    ]);
    await page.mouse.up();
    expect(await heard()).toHaveLength(5);
  },
);

// A tab panel holds the browser's focus until the key lets go of it, after which WebKit's
// Tab starts at the top of the page, as after any `blur()`.
test(
  "Tab and the scroll keys go on from the words a press was on",
  ENGINES,
  async ({ browserName, page, serve }) => {
    const served = await serve(
      leafPage(
        "Words",
        '<h1>Words</h1><p><button id="top">Top</button></p>' +
          '<p id="plain">Words in the page.</p><p><button>After plain</button></p>' +
          '<lf-tabs id="tabs"><lf-tab id="one" label="One">' +
          '<p><button>First</button></p><p id="panel">Words in the panel.</p>' +
          "<p><button>After panel</button></p>" +
          '<div class="pane" id="within"><p id="inner">Words in its pane.</p>' +
          '<p class="tall"><button>After inner</button></p></div></lf-tab>' +
          '<lf-tab id="two" label="Two"><p>Other words.</p></lf-tab></lf-tabs>' +
          '<div class="pane" id="bare"><p id="scrolled">Words in a pane.</p>' +
          '<p class="tall"><button>After scrolled</button></p></div>' +
          '<div class="pane"><p id="alone">Words alone in a pane.</p><p class="tall"></p></div>' +
          "<p><button>After alone</button></p>" +
          '<section tabindex="-1"><div class="pane" id="across">' +
          '<p id="wide">Words in a wide box.</p></div></section>',
        {
          head:
            "<style>.pane { height: 8em; overflow: auto }" +
            " .tall { padding-bottom: 60em } #wide { width: 300em; max-width: none }</style>",
        },
      ),
    );
    await openPage(page, served.url);
    // The page's own stops: the panel may offer a press for the ringed `#top`.
    const stops = () =>
      page.evaluate(() => document.querySelectorAll("main [tabindex]").length);
    const before = await stops();
    for (const words of ["plain", "panel", "inner", "scrolled", "alone"]) {
      await page.locator("#top").focus();
      await page.locator(`#${words}`).click();
      const boxed = ["inner", "scrolled", "alone"].includes(words);
      expect(await stops()).toBe(before + (boxed ? 1 : 0));
      await page.keyboard.press(nextControl(browserName));
      const restarts = browserName === "webkit" && words === "panel";
      await expect(
        page.getByRole("button", {
          name: restarts ? "Top" : `After ${words}`,
          exact: true,
        }),
      ).toBeFocused();
    }
    // Under Playwright, WebKit on a Mac scrolls nothing at an arrow key, on any page.
    const arrows = !(browserName === "webkit" && process.platform === "darwin");
    for (const [words, pane] of [
      ["inner", "within"],
      ["scrolled", "bare"],
    ] as const)
      for (const pressed of ["Space", "PageDown", ...(arrows ? ["ArrowDown"] : [])]) {
        const box = page.locator(`#${pane}`);
        await box.evaluate((node) => {
          node.scrollTop = 0;
        });
        await page.locator("#top").focus();
        await page.locator(`#${words}`).click();
        await page.keyboard.press(pressed);
        await expect
          .poll(() => box.evaluate((node) => node.scrollTop))
          .toBeGreaterThan(0);
        await scrollSettled(page);
      }
    if (arrows) {
      await page.locator("#wide").click({ position: { x: 5, y: 5 } });
      await page.keyboard.press("ArrowRight");
      await expect
        .poll(() => page.locator("#across").evaluate((node) => node.scrollLeft))
        .toBeGreaterThan(0);
    }
    await page.locator("#top").focus();
    expect(await stops()).toBe(before);
  },
);

// A label takes focus to its control, so the box around it lends none, whether or not the
// press ends in a click or the control takes focus.
test(
  "a press on a label leaves the box around it unfocused",
  ENGINES,
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Labels",
        '<h1>Labels</h1><div id="pane" style="height: 8em; overflow: auto">' +
          '<p><label id="on"><input type="checkbox"> <span>Words to drag.</span></label></p>' +
          '<p><label id="off"><input type="checkbox" disabled> <span>Set.</span></label></p>' +
          '<p style="padding-bottom: 60em">Words.</p></div>',
      ),
    );
    await openPage(page, served.url);
    const boxed = () => page.evaluate(() => document.activeElement?.id === "pane");
    for (const [label, dragged] of [
      ["on", true],
      ["off", true],
      ["off", false],
    ] as const) {
      const at = (await page.locator(`#${label} span`).boundingBox())!;
      await page.mouse.move(at.x + 5, at.y + at.height / 2);
      await page.mouse.down();
      if (dragged) await page.mouse.move(at.x + 5, at.y + 300, { steps: 4 });
      await page.mouse.up();
      await rendered(page);
      expect(await boxed(), `${label}, dragged ${dragged}`).toBe(false);
    }
  },
);

test("a digit answers no question after a press on its words", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Desks",
      '<h1>Desks</h1><lf-group id="which"><h2 id="heading">Which desk goes?</h2>' +
        '<p id="premise">One has to go before Friday.</p><lf-options id="desk">' +
        '<lf-option id="window" label="Window">By the window.</lf-option>' +
        '<lf-option id="door" label="Door">By the door.</lf-option>' +
        "</lf-options></lf-group>",
    ),
  );
  await openPage(page, served.url);
  const chosen = page.locator(
    "lf-option:has(.lf-pick:is([aria-checked=true], [aria-pressed=true], :checked))",
  );
  const drag = async () => {
    const at = (await page.locator("#premise").boundingBox())!;
    const y = at.y + at.height / 2;
    await select(page, [at.x + 2, y], [at.x + 90, y]);
    expect(await page.evaluate(() => String(getSelection()))).not.toBe("");
  };
  for (const words of ["#heading", "#premise"]) {
    await page.locator(words).click();
    await page.keyboard.press("2");
    await rendered(page);
    await expect(chosen).toHaveCount(0);
  }
  await drag();
  await page.keyboard.type("2 days?");
  await rendered(page);
  await expect(chosen).toHaveCount(0);
  for (let open = 0; open < 3; open += 1) await page.keyboard.press("Escape");
  await page.locator("#window .lf-pick").click();
  await expect(page.locator("#window").and(chosen)).toHaveCount(1);
  await page.keyboard.press("2");
  await expect(page.locator("#door").and(chosen)).toHaveCount(1);
});

test(
  "Tab goes on from a pressed button that hides itself",
  ENGINES,
  async ({ browserName, page, serve }) => {
    const served = await serve(
      leafPage(
        "Hides",
        "<h1>Hides</h1><p>Words to read.</p><p><button>Top</button></p>" +
          "<p>More words.</p>".repeat(8) +
          '<div><button id="more">Show more</button> ' +
          "<button>Next</button></div><p>Words.</p>",
        {
          head:
            "<script>addEventListener('click', ({ target }) => {" +
            " if (target.id === 'more') target.hidden = true; });</script>",
        },
      ),
    );
    await openPage(page, served.url);
    await page.locator("#more").click();
    await expect(page.locator("#more")).toBeHidden();
    await rendered(page);
    await page.keyboard.press(nextControl(browserName));
    await expect(page.getByRole("button", { name: "Next" })).toBeFocused();
  },
);

// WebKit's Tab starts at the top of the page after any `blur()`, which a landing ends with.
test(
  "Tab goes on in the window once the words pressed are scrolled out of it",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Away",
        '<h1>Away</h1><p id="words">Words to press.</p><p><button>Beside</button></p>' +
          '<p class="far">Further words.</p><p><button>Below</button></p>' +
          '<p class="far">Last words.</p>',
        { head: "<style>.far { margin-top: 3000px }</style>" },
      ),
    );
    await openPage(page, served.url);
    const below = page.getByRole("button", { name: "Below" });
    await page.locator("#words").click();
    await page.mouse.wheel(0, (await below.boundingBox())!.y - 300);
    await scrollSettled(page);
    await page.keyboard.press("Tab");
    await expect(below).toBeFocused();
  },
);

// Firefox shows no ring at a key after a press, by its own rule. Chromium shows none at a
// key after focus a script asked it not to show, as Leaf asks where the browser gave focus
// to no press since the last key, so the user sees one there once they move.
test(
  "an answer pressed on its words has no ring until a key at the soonest",
  ENGINES,
  async ({ browserName, page, serve }) => {
    const served = await serve(
      leafPage(
        "Answer",
        '<h1>Answer</h1><p id="words">Words.</p><p><button id="act">Act</button></p>' +
          '<lf-group id="which"><h2>Which desk goes?</h2><lf-options id="desk">' +
          '<lf-option id="window" label="Window">By the window.</lf-option>' +
          '<lf-option id="door" label="Door">By the door.</lf-option>' +
          "</lf-options></lf-group>",
      ),
    );
    const answer = page.locator("#window");
    const ringed = () => answer.evaluate((node) => node.matches(":focus-visible"));
    for (const [before, key] of [
      [[]],
      [["#words"]],
      [["#words", "#words"]],
      [["#act"]],
      [["#words"], "Enter"],
      [["#words"], "a"],
      [["#act"], "Escape"],
      [[".lf-fp-field leaf-text"], "a"],
    ] as [string[], string?][]) {
      await openPage(page, served.url);
      for (const pressed of before) await page.locator(pressed).click();
      if (key) await page.keyboard.press(key);
      await answer.click({ position: { x: 60, y: 12 } });
      await rendered(page);
      await expect(answer).toBeFocused();
      expect(await ringed(), `${key} after ${before}`).toBe(false);
      await page.keyboard.press("1");
      await rendered(page);
      await expect(answer).toBeFocused();
      if (!key)
        expect(await ringed(), `1 after ${before}`).toBe(
          browserName === "webkit" ||
            (browserName === "chromium" && before.includes("#act")),
        );
    }
  },
);

// Following a link leaves the browser with nothing focused in Chromium, and Safari never
// focuses the link. Firefox shows no ring at a key after a press.
test(
  "a place a pressed link leads to has no ring until the next key",
  ENGINES,
  async ({ browserName, page, serve }) => {
    const served = await serve(
      leafPage(
        "Link",
        '<h1>Link</h1><p id="words">Words, then <a id="link" href="#place">a link</a>.</p>' +
          '<p id="place">The place it names.</p><lf-group id="which">' +
          '<h2>Which desk goes?</h2><lf-options id="desk">' +
          '<lf-option id="window" label="Window">By the window.</lf-option>' +
          "</lf-options></lf-group>",
      ),
    );
    const place = page.locator("#place");
    const ringed = () => place.evaluate((node) => node.matches(":focus-visible"));
    for (const before of ["nothing", "#words", "#window", "Tab"]) {
      await openPage(page, served.url);
      if (before === "Tab") {
        await page.locator("#words").click({ position: { x: 5, y: 8 } });
        await page.keyboard.press(nextControl(browserName));
        await expect(page.locator("#link")).toBeFocused();
      } else if (before !== "nothing")
        await page.locator(before).click({ position: { x: 5, y: 8 } });
      await page.locator("#link").click();
      await expect(place).toBeFocused();
      await rendered(page);
      expect(await ringed(), `the link after ${before}`).toBe(false);
      await page.keyboard.press("d");
      await rendered(page);
      await expect(place).toBeFocused();
      if (before !== "Tab")
        expect(await ringed(), `d after ${before}`).toBe(browserName !== "firefox");
    }
  },
);

test(
  "a key after a press on a tab panel's words rings nothing",
  ENGINES,
  async ({ browserName, page, serve }) => {
    const served = await serve(
      leafPage(
        "Panel",
        '<h1>Panel</h1><lf-tabs id="tabs"><lf-tab id="one" label="One">' +
          '<p id="words">Words.</p><p><button id="act">Act</button></p></lf-tab>' +
          '<lf-tab id="two" label="Two"><p>Other words.</p></lf-tab></lf-tabs>',
      ),
    );
    await openPage(page, served.url);
    for (const key of ["ArrowDown", "Space", "End", "Enter", "Escape", "Shift"]) {
      await page.locator("#act").focus();
      await page.locator("#words").click();
      await page.keyboard.press(key);
      await rendered(page);
      await expect(page.locator(":focus-visible"), key).toHaveCount(0);
      // WebKit's Tab starts at the top of the page after any `blur()`.
      if (browserName === "webkit") continue;
      await page.keyboard.press("Tab");
      await expect(page.locator("#act"), key).toBeFocused();
    }
  },
);

// WebKit drops a selection as a script takes focus off what holds it, and at any Tab.
test(
  "words selected with the mouse stay selected until a key uses them",
  ENGINES,
  async ({ browserName, page, serve }) => {
    const filler = (count: number) => "<p>More words.</p>".repeat(count);
    const served = await serve(
      leafPage(
        "Kept",
        '<h1>Kept</h1><p id="plain">Several plain words.</p><p><button>After</button></p>' +
          '<lf-tabs id="tabs"><lf-tab id="one" label="One">' +
          '<p id="panel">Several panel words.</p><p><button>After</button></p></lf-tab>' +
          '<lf-tab id="two" label="Two"><p>Other words.</p></lf-tab></lf-tabs>' +
          '<div style="height: 7em; overflow: auto"><p id="box">Several boxed words.</p>' +
          `<p><button>After</button></p>${filler(20)}</div>${filler(60)}`,
      ),
    );
    const { id } = await served.appendEvent({
      kind: "comment",
      author: "agent",
      agent: "Claude",
      revision: 1,
      text: "Several message words.",
    });
    const selected = () => page.evaluate(() => String(getSelection()));
    const selectWord = async (place: string, away: boolean) => {
      await openPage(page, served.url);
      if (place === "message") await openPanelThread(page, id);
      const words =
        place === "message"
          ? page.locator(".lf-floating-panel .lf-msg p").first()
          : page.locator(`#${place}`);
      await words.scrollIntoViewIfNeeded();
      const { x, y, height } = (await words.boundingBox())!;
      const line = y + height / 2;
      await page.mouse.move(x + 1, line);
      await page.mouse.down();
      await page.mouse.move(x + 40, line, { steps: 4 });
      await page.mouse.up();
      await rendered(page);
      if (away) {
        await page.mouse.move(1000, 500);
        await page.mouse.wheel(0, 1400);
        await expect(words).not.toBeInViewport();
        await scrollSettled(page);
      }
      const chosen = await selected();
      expect(chosen).not.toBe("");
      return chosen;
    };
    for (const [place, away] of [
      ["plain", false],
      ["panel", false],
      ["box", false],
      ["message", false],
      ["plain", true],
      ["panel", true],
    ] as const) {
      const chosen = await selectWord(place, away);
      for (const key of ["Control+c", "ArrowDown", "PageDown", "n", "j"]) {
        await page.keyboard.press(key);
        await rendered(page);
        expect(await selected(), `${key} in ${place}`).toBe(chosen);
      }
      await page.keyboard.press("Shift+ArrowRight");
      expect((await selected()).length, place).toBeGreaterThan(chosen.length);

      const quoted = await selectWord(place, away);
      await page.keyboard.press("c");
      const field = page.locator("leaf-text:focus");
      await expect(field).toHaveAttribute(
        "aria-label",
        place === "message" ? /^Reply to/ : `Comment on “${quoted.trim()}”`,
      );

      if (place === "message") continue;
      const tabbed = await selectWord(place, away);
      await page.keyboard.press("Tab");
      await rendered(page);
      expect(await selected()).toBe(browserName === "webkit" ? "" : tabbed);
    }
  },
);

test("the later clicks of a triple click leave the words typed in the thread its first opened", async ({
  page,
  serve,
}) => {
  // Words taller than the window, so their thread opens over the words clicked.
  const words = "Everything follows the plan. ".repeat(160);
  const served = await serve(
    leafPage("Triple click", `<h1>Triple click</h1><p id="words">${words}</p>`),
  );
  await page.setViewportSize({ width: 420, height: 800 });
  await openPage(page, served.url);
  const passage = page.locator("#words");
  await passage.click({ position: { x: 30, y: 8 }, clickCount: 3 });
  await page.keyboard.press("c");
  await page.keyboard.type("Which plan?");
  await page.keyboard.press("Enter");
  await rendered(page);
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  const field = page.locator("leaf-text:focus");
  await expect(field).toHaveAttribute("aria-label", /^Reply to/);
  await page.keyboard.type("wren finch");
  await page.mouse.click(414, 400);
  await expect(field).toHaveCount(0);
  await rendered(page);
  await passage.evaluate((at) =>
    scrollBy({ top: at.getBoundingClientRect().bottom - 742, behavior: "instant" }),
  );
  await scrollSettled(page);
  const at = await passage.boundingBox();
  await page.mouse.move(at!.x + 10, at!.y + at!.height - 14);
  for (const clickCount of [1, 2, 3]) {
    await page.mouse.down({ clickCount });
    await page.mouse.up({ clickCount });
    await expect(field).toBeFocused();
    await rendered(page);
  }
  await page.keyboard.type("x");
  await expect(field).toHaveJSProperty("value", "wren finchx");
});

test("each of two quick clicks moves a page's own slides on", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Slides",
      `<h1>Slides</h1><div id="slides"><p>One</p><p hidden>Two</p><p hidden>Three</p></div>
<script type="module">
  const slides = document.querySelector("#slides");
  slides.addEventListener("mousedown", (event) => {
    const slide = event.target.closest("p");
    slide.hidden = true;
    slide.nextElementSibling.hidden = false;
  });
</script>`,
    ),
  );
  await openPage(page, served.url);
  await page.locator("#slides p").first().dblclick();
  await expect(page.locator("#slides p:visible")).toHaveText("Three");
});

test("the later clicks on a margin marker leave the words typed in the reply that covers it", async ({
  browser,
  serve,
}) => {
  const filler = "<p>Filler words here.</p>".repeat(40);
  const served = await serve(
    leafPage(
      "Marker",
      `<h1>Marker</h1>${filler}<div style="display:grid;grid-template-columns:1fr 1fr">` +
        `<p id="words">The plan holds.</p><p>Beside it.</p></div>${filler}`,
    ),
  );
  await appendComment(served, "Which plan?", { anchor: { element: "words" } });
  const page = await browser.newPage({
    hasTouch: true,
    viewport: { width: 500, height: 800 },
  });
  await openPage(page, served.url);
  const marker = page.locator(".lf-margin-marker").first();
  const wordsAt = async (y: number) => {
    await page.locator("#words").evaluate(
      (at, top) =>
        scrollBy({
          top: at.getBoundingClientRect().top - top,
          behavior: "instant",
        }),
      y,
    );
    await scrollSettled(page);
  };
  await wordsAt(300);
  await marker.click();
  const field = page.locator('leaf-text[aria-label^="Reply to"]');
  await field.click();
  const typed = "wren finch ".repeat(16) + "end";
  await page.keyboard.type(typed);
  await rendered(page);
  const top = (await field.boundingBox())!.y;
  await page.mouse.click(4, 100);
  await expect(field).toBeHidden();
  await rendered(page);
  await wordsAt(top + 10);
  const at = (await marker.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  for (const clickCount of [1, 2, 3]) {
    await page.mouse.down({ clickCount });
    await page.mouse.up({ clickCount });
    await expect(field).toBeVisible();
    await rendered(page);
  }
  const over = (await field.boundingBox())!;
  expect(over.y).toBeLessThan(at.y);
  await page.keyboard.type("x");
  await expect(field).toHaveJSProperty("value", typed);
  await page.close();
});

test("each of two quick clicks on Next thread steps a margin card on", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Steps", '<h1>Steps</h1><p id="words">The bracket holds two loads.</p>'),
  );
  for (const text of ["First.", "Second.", "Third.", "Fourth."])
    await appendComment(served, text, {
      anchor: { element: "words", quote: "bracket holds" },
    });
  await openPage(page, served.url);
  await page.locator("#words").click({ position: { x: 60, y: 8 } });
  const card = page.locator(".lf-margin-preview");
  const place = card.locator(".lf-margin-preview-position");
  await expect(place).toHaveText("1/4");
  await card.getByRole("button", { name: "Next thread" }).dblclick();
  await expect(place).toHaveText("3/4");
  await expect(card.locator(".lf-msg-body")).toHaveText("Third.");
});

test("the second click on Resolve leaves the thread that comes into its place", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Resolve",
      '<h1>Resolve</h1><p id="words">The bracket holds two loads.</p>',
    ),
  );
  for (const text of ["First.", "Second.", "Third."])
    await appendComment(served, text, {
      anchor: { element: "words", quote: "bracket holds" },
    });
  await openPage(page, served.url);
  await page.locator("#words").click({ position: { x: 60, y: 8 } });
  const card = page.locator(".lf-margin-preview");
  const resolve = card.getByRole("button", { name: "Resolve thread" });
  await resolve.click();
  await expect(card.locator(".lf-msg-body")).toHaveText("Second.");
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await told(page);
  await expect(card.locator(".lf-msg-body")).toHaveText("Second.");
  const events = await served.readEvents();
  expect(events.filter(({ kind }) => kind === "resolve")).toHaveLength(1);
});

test("a double click on Resolve leaves the thread resolved while its card stays for unsent words", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("Resolve", '<h1>Resolve</h1><p id="words">The bracket holds.</p>'),
  );
  await appendComment(served, "First.", {
    anchor: { element: "words", quote: "bracket holds" },
  });
  await openPage(page, served.url);
  await page.locator("#words").click({ position: { x: 60, y: 8 } });
  const card = page.locator(".lf-margin-preview");
  await expect(card.locator("leaf-text")).toBeFocused();
  await page.keyboard.type("wren finch");
  await card.getByRole("button", { name: "Resolve thread" }).dblclick();
  await rendered(page);
  await expect(card.getByRole("button", { name: "Reopen", exact: true })).toBeVisible();
});

test(
  "each of six quick clicks turns a page's own toggle",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Toggle",
        `<h1>Toggle</h1><button id="after" aria-pressed="false">After</button><p id="turns"></p>
<script type="module">
  const after = document.querySelector("#after");
  after.addEventListener("click", () => {
    after.setAttribute("aria-pressed", String(after.ariaPressed !== "true"));
    document.querySelector("#turns").append(after.ariaPressed === "true" ? "1" : "0");
  });
</script>`,
      ),
    );
    await openPage(page, served.url);
    await page.locator("#after").click({ clickCount: 6 });
    await expect(page.locator("#turns")).toHaveText("101010");
  },
);

test("a double click on a page's own link is one press", async ({ page, serve }) => {
  const option = (id: string) =>
    `<lf-option id="${id}" label="${id}"><strong>${id}</strong><p style="height:200px">Its case.</p></lf-option>`;
  const served = await serve(
    leafPage(
      "Link",
      `<h1>Link</h1>
<p><a href="#which" id="link">The question</a></p><div style="height:2000px"></div>
<lf-group id="which"><h2>Which?</h2><lf-options id="pick">${["elm", "oak", "ash", "fir"].map(option).join("")}</lf-options></lf-group>`,
    ),
  );
  await openPage(page, served.url);
  const at = (await page.locator("#link").boundingBox())!;
  const point = [at.x + 20, at.y + at.height / 2] as const;
  await page.mouse.click(...point);
  await scrollSettled(page);
  const under = () =>
    page.evaluate(
      ([x, y]) => document.elementFromPoint(x!, y!)?.closest("lf-option")?.id,
      point,
    );
  await expect.poll(under).toBeTruthy();
  const picked = page.locator("#pick > lf-option[selected]");
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await rendered(page);
  await expect(picked).toHaveCount(0);
  await page.mouse.click(...point);
  await expect(picked).toHaveCount(1);
});

test("a double click on a widget's toggle is one press", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Toggles",
      '<lf-group id="old-ask"><h1>Which branches should I delete?</h1>' +
        '<lf-table id="branches" answers="Delete, Keep"><table><thead><tr><th>Branch</th></tr></thead>' +
        '<tbody><tr id="old"><td>old</td></tr></tbody></table></lf-table></lf-group>' +
        '<lf-group id="roof-ask"><h2>What does the roof need?</h2><lf-options id="roof" multiple>' +
        '<lf-option id="felt" label="Felt">Felt, tacked down</lf-option></lf-options></lf-group>',
    ),
    { packages: ["default", "table"] },
  );
  await openPage(page, served.url);
  const keep = page.getByRole("radio", { name: "Keep: old" });
  await keep.dblclick();
  await expect(keep).toHaveAttribute("aria-checked", "true");
  await page.locator("#felt .lf-pick").dblclick();
  for (const widget of ["#branches", "#roof"]) {
    const done = page
      .locator(widget)
      .getByRole("button", { name: "Done", exact: true });
    await done.dblclick();
    await expect(done).toHaveAttribute("aria-pressed", "true");
  }
  await told(page);
  const acts = (await served.readEvents()).flatMap((event) =>
    event.kind === "action" ? [[event.widget, event.verb]] : [],
  );
  expect(acts).toEqual([
    ["branches", "mark"],
    ["roof", "mark"],
    ["branches", "done"],
    ["roof", "choose"],
  ]);
});

// What an iPhone's Safari sends for two quick taps of a finger: the second tap's click
// alone, or the first tap's too, before it or after it.
for (const clicks of [[2], [1, 2], [2, 1]])
  test(`two quick taps are one press of a toggle, their clicks counted ${clicks.join(", then ")}`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Quick taps",
        '<lf-group id="ask"><h1>Which branches should I delete?</h1>' +
          '<lf-table id="branches" answers="Delete, Keep"><table><thead><tr><th>Branch</th></tr></thead>' +
          '<tbody><tr id="old"><td>old</td></tr></tbody></table></lf-table></lf-group>' +
          '<lf-group id="roof-ask"><h2>What does the roof need?</h2><lf-options id="roof">' +
          '<lf-option id="felt" label="Felt">Felt, tacked down</lf-option></lf-options></lf-group>',
      ),
      { packages: ["default", "table"] },
    );
    await openPage(page, served.url);
    for (const [toggle, state] of [
      [page.getByRole("radio", { name: "Keep: old" }), "aria-checked"],
      [page.locator("#branches").getByRole("button", { name: "Done" }), "aria-pressed"],
      [page.locator("#felt .lf-pick"), "aria-checked"],
    ] as const) {
      await toggle.evaluate((el, counts) => {
        el.scrollIntoView({ block: "center" });
        const { x, y, width, height } = el.getBoundingClientRect();
        const at = {
          bubbles: true,
          cancelable: true,
          composed: true,
          clientX: x + width / 2,
          clientY: y + height / 2,
        };
        const finger = { ...at, isPrimary: true, pointerType: "touch" };
        for (const pointerId of [7, 8])
          for (const type of ["pointerdown", "pointerup"])
            el.dispatchEvent(new PointerEvent(type, { ...finger, pointerId }));
        for (const detail of counts)
          for (const type of ["mousedown", "mouseup", "click"])
            el.dispatchEvent(new MouseEvent(type, { ...at, detail }));
      }, clicks);
      await expect(toggle).toHaveAttribute(state, "true");
    }
    await expect
      .poll(async () =>
        (await served.readEvents()).flatMap((event) =>
          event.kind === "action" ? [event.verb] : [],
        ),
      )
      .toEqual(["mark", "done", "choose"]);
  });

test(
  "Enter held down a table's rows doesn't go on to press Done",
  ENGINES,
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Rows",
        '<lf-group id="ask"><h1>Which branches should I delete?</h1>' +
          '<lf-table id="branches" answers="Delete, Keep"><table><thead><tr><th>Branch</th></tr></thead><tbody>' +
          '<tr id="old" data-recommended="Delete"><td>old</td></tr></tbody></table></lf-table></lf-group>',
      ),
      { packages: ["default", "table"] },
    );
    await openPage(page, served.url);
    const done = page.getByRole("button", { name: "Done", exact: true });
    await page.locator("#old").focus();
    await page.keyboard.down("Enter");
    await expect(done).toBeFocused();
    for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(done).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("Enter");
    await expect(done).toHaveAttribute("aria-pressed", "true");
  },
);

test(
  "the second tap on a board's button leaves the card that comes under the finger",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const cards = ["one", "two", "three"].map(
      (id) => `<lf-card id="${id}"><strong>${id}</strong><p>Work to do.</p></lf-card>`,
    );
    const served = await serve(
      leafPage(
        "Board",
        `<h1>Board</h1><lf-board id="board"><lf-column id="open" label="Open">${cards.join("")}</lf-column>` +
          '<lf-column id="next" label="Next"></lf-column></lf-board>',
      ),
    );
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    await openPage(page, served.url);
    const button = page.locator('#one [data-lf-board-target="next"]');
    const at = (await button.boundingBox())!;
    const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
    await page.mouse.click(x, y);
    await expect(page.locator("#next > #one")).toBeVisible();
    const under = () =>
      page.evaluate(
        ([left, top]) =>
          document
            .elementFromPoint(left!, top!)
            ?.closest("[data-lf-board-target]")
            ?.closest("lf-card")?.id,
        [x, y],
      );
    await expect.poll(under).toBe("two");
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await told(page);
    const moves = (await served.readEvents()).filter(({ verb }) => verb === "move");
    expect(moves).toHaveLength(1);

    // The page's own words still take a double click.
    await page.locator("#three p").dblclick({ position: { x: 10, y: 8 } });
    expect(await page.evaluate(() => getSelection()?.toString().trim())).toBe("Work");
  },
);

test(
  "selecting a control's words by clicks leaves the control as it was",
  ENGINES,
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Move",
        `<h1>Move</h1><lf-order-list id="orders"></lf-order-list>
<p><label id="paint"><input type="checkbox"> Paint the hall</label></p>
<p><input type="checkbox" id="post-box"><label id="post" for="post-box">Forward the post</label></p>
<p><label><input type="radio" name="van" checked> Small van</label>
<label id="large"><input type="radio" name="van"> Large van</label></p>
<p><label id="keys"><input type="radio" name="keys"> Collect the keys</label></p>
<details><summary id="fold">What it costs</summary><p>Ninety pounds.</p></details>
<details name="one"><summary id="rail">By rail</summary><p>One trip.</p></details>
<details name="one" open><summary>By van</summary><p>Two trips.</p></details>
<p id="after">Nothing else is settled.</p>`,
      ),
      {
        files: widgetFiles(
          "lf-order-list",
          {
            description: "What is ordered.",
            content: "empty",
            attributes: { properties: {}, required: ["id"] },
            verbs: {
              order: {
                detail: {
                  properties: { done: { type: "boolean" } },
                  required: ["done"],
                },
              },
              choose: {
                detail: {
                  properties: { value: { type: "string" } },
                  required: ["value"],
                },
              },
            },
          },
          "order-list",
        ),
      },
    );
    await openPage(page, served.url);
    const stands = () =>
      page
        .locator("main :is(input, details)")
        .evaluateAll((all) =>
          all.map((el) => (el as HTMLInputElement).checked || el.hasAttribute("open")),
        );
    const verbs = async () =>
      (await served.readEvents()).map(({ kind, verb }) => verb ?? kind);
    for (const [control, word, recorded] of [
      ["[data-of=order]", "Broadband", ["order", "undo"]],
      ["[data-of=copper]", "copper", ["choose", "undo"]],
      ["[data-of=all]", "Everything", []],
      ["#paint", "Paint", []],
      ["#post", "Forward", []],
      ["#large", "Large", []],
      ["#keys", "Collect", []],
      ["#fold", "What", []],
      ["#rail", "rail", []],
    ] as const)
      for (const clicks of [2, 3, "2, dragged on", 1] as const)
        await test.step(`${control}, clicks: ${clicks}`, async () => {
          await page.mouse.click(4, 4);
          const before = await stands();
          const sent = (await verbs()).length;
          const { x, y } = await wordPoint(page.locator(control), word);
          if (typeof clicks === "number")
            await page.mouse.click(x, y, { clickCount: clicks });
          else {
            await page.mouse.click(x, y);
            const on = await wordPoint(page.locator("#after"), "settled");
            await page.mouse.down({ clickCount: 2 });
            await page.mouse.move(on.x, on.y, { steps: 5 });
            await page.mouse.up({ clickCount: 2 });
          }
          await roundTrip(page);
          if (clicks === 1) return expect(await stands()).not.toEqual(before);
          expect(await stands()).toEqual(before);
          expect(await selectionText(page)).toContain(word);
          expect((await verbs()).slice(sent)).toEqual(recorded);
        });
  },
);
