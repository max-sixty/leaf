/** Page search (`annotations/composing/page-search.ts`) as the page changes under it. */
import type { Page } from "playwright/test";
import { openDevtools } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage, type ServeFixture } from "../harness/serve.ts";
import {
  holdRoutes,
  openPage,
  panelMenu,
  scrollSettled,
  select,
  sending,
  waitUntilReady,
  wordBox,
} from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";

const NOTES = leafPage(
  "Notes",
  ['<p id="opening">An opening line.</p>']
    .concat(
      Array.from({ length: 5 }, (_, n) => `<p id="p${n}">Note ${n} on the needle.</p>`),
    )
    .join("\n"),
);

/** The words each search mark covers, and the paragraph of the one the user stands on. */
const marks = (page: Page) =>
  page.evaluate(() => {
    const at = (name: string) =>
      [...(CSS.highlights.get(name) ?? [])].map(
        ({ startContainer }) => startContainer.parentElement?.closest("p")?.id,
      );
    return { all: at("lf-search-match"), active: at("lf-search-active") };
  });
const selection = (page: Page) => page.evaluate(() => String(getSelection()));

async function searching(page: Page, url: string) {
  await openPage(page, url);
  await page.keyboard.press("/");
  const field = page.getByRole("searchbox", { name: "Search page text" });
  await field.fill("needle");
  const status = page.locator(".lf-page-search-status");
  await expect(status).toHaveText("1 of 5");
  return { field, status };
}

test("the match stood on stays as the page gains one before it", async ({
  page,
  serve,
}) => {
  const { status } = await searching(page, (await serve(NOTES)).url);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(status).toHaveText("3 of 5");
  expect(await marks(page)).toEqual({
    all: ["p0", "p1", "p2", "p3", "p4"],
    active: ["p2"],
  });
  await page.evaluate(() => {
    document.getElementById("opening")!.textContent = "An opening needle.";
  });
  await expect(status).toHaveText("4 of 6");
  expect(await marks(page)).toEqual({
    all: ["opening", "p0", "p1", "p2", "p3", "p4"],
    active: ["p2"],
  });
});

test("Enter selects nothing where the page has lost the match stood on", async ({
  page,
  serve,
}) => {
  const { field, status } = await searching(page, (await serve(NOTES)).url);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(status).toHaveText("3 of 5");
  // The press comes in the change's own task, before the page is searched again.
  await field.evaluate((element) => {
    (document.getElementById("p2")!.firstChild as Text).data = "Note 2 on the noodle.";
    element.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
  });
  await expect(status).toHaveText("3 of 4");
  await expect(field).toBeFocused();
  expect((await marks(page)).active).toEqual(["p3"]);
  expect(await selection(page)).toBe("");
  await page.keyboard.press("Enter");
  await expect.poll(() => selection(page)).toBe("needle");
});

test("n goes on to the next match after the page changes", async ({ page, serve }) => {
  await searching(page, (await serve(NOTES)).url);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect.poll(() => selection(page)).toBe("needle");
  await page.evaluate(() => {
    document.getElementById("opening")!.textContent = "Another opening line.";
  });
  await page.keyboard.press("n");
  await expect
    .poll(() =>
      page.evaluate(() => getSelection()?.anchorNode?.parentElement?.closest("p")?.id),
    )
    .toBe("p2");
});

test("a search marks more matches than one call takes arguments", async ({
  page,
  serve,
}) => {
  const { status } = await searching(page, (await serve(NOTES)).url);
  await page.evaluate(() => {
    document.getElementById("p4")!.append(" needle".repeat(150_000));
  });
  await expect(status).toHaveText("1 of 150005");
  expect((await marks(page)).all).toHaveLength(150_005);
});

const ENGINES = { tag: ["@firefox", "@webkit"] };

test(
  "a step into a closed disclosure shows its match marked from the first frame",
  ENGINES,
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Folded",
        '<p>A needle.</p><details><summary>More</summary><p id="p1">A folded needle.</p></details>',
      ),
    );
    await openPage(page, served.url);
    await page.keyboard.press("/");
    await page.getByRole("searchbox", { name: "Search page text" }).fill("needle");
    await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 2");
    const marked = page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const look = () => {
            const words = document.getElementById("p1")!;
            if (words.checkVisibility())
              resolve(words.hasAttribute("data-lf-search-words"));
            else requestAnimationFrame(look);
          };
          look();
        }),
    );
    await page.keyboard.press("Tab");
    expect(await marked).toBe(true);
  },
);

test(
  "a match in words not yet drawn is marked as the user comes to it",
  ENGINES,
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Folded",
        '<p id="p0">A needle.</p><details><summary>More</summary>' +
          '<p id="p1">A folded needle.</p>' +
          '<div><p id="p2"><span style="display: contents">A wrapped needle.</span></p></div>' +
          '<details><summary>Further</summary><p id="p3">An inner needle.</p></details></details>' +
          '<div style="height: 4000px"></div>' +
          '<div style="content-visibility: auto; contain-intrinsic-size: auto 100px">' +
          '<p id="p4">A far needle.</p></div>',
      ),
    );
    await openPage(page, served.url);
    await page.keyboard.press("/");
    await page.getByRole("searchbox", { name: "Search page text" }).fill("needle");
    await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 5");
    const marked = async () => (await marks(page)).all;
    const searched = () => page.locator("[data-lf-search-words]");
    expect(await marked()).toEqual(["p0"]);
    await expect(searched()).toHaveCount(1);
    await page.getByText("More").click();
    await expect.poll(marked).toEqual(["p0", "p1", "p2"]);
    await expect(searched()).toHaveCount(3);
    await page.getByText("Further").click();
    await expect.poll(marked).toEqual(["p0", "p1", "p2", "p3"]);
    await page.mouse.move(400, 300);
    await page.mouse.wheel(0, 4500);
    await expect.poll(marked).toEqual(["p0", "p1", "p2", "p3", "p4"]);
    await page.keyboard.press("Escape");
    await expect(searched()).toHaveCount(0);
  },
);

/** The words selected, and whether they run backward. */
const selected = (page: Page) =>
  page.evaluate(() => {
    const { anchorNode, anchorOffset, focusNode, focusOffset } = getSelection()!;
    return {
      words: String(getSelection()),
      backward: anchorNode === focusNode && anchorOffset > focusOffset,
    };
  });

test(
  "Escape gives back the words selected as the search opened",
  ENGINES,
  async ({ page, serve }) => {
    const served = await serve(NOTES);
    await openPage(page, served.url);
    const { x, right, y, height } = await wordBox(page.locator("#p1"), "Note 1 on");
    const field = page.getByRole("searchbox", { name: "Search page text" });
    const close = async () => {
      await page.keyboard.press("Escape");
      await expect(field).toHaveCount(0);
      await expect.poll(() => selected(page)).toEqual({ words, backward: true });
    };
    await select(page, [right, y + height / 2], [x + 1, y + height / 2]);
    const { words } = await selected(page);
    expect(words).toBe("Note 1 on");

    await page.keyboard.press("/");
    await expect(field).toBeFocused();
    await close();

    await page.keyboard.press("/");
    await field.fill("opening");
    await expect(page.locator(".lf-page-search-status")).toHaveText("1 of 1");
    await close();

    await panelMenu(page);
    await page.getByRole("combobox", { name: "Search menu" }).click();
    await page.keyboard.type("Search page");
    await page.keyboard.press("Enter");
    await expect(field).toBeFocused();
    await close();

    await page.keyboard.press("c");
    await page.keyboard.type("About these words");
    await sending(page, "the comment", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    expect((await served.readEvents()).at(-1)).toMatchObject({
      text: "About these words",
      anchor: { quote: words },
    });

    await select(page, [right, y + height / 2], [x + 1, y + height / 2]);
    await page.keyboard.press("s");
    await expect(page.locator(".lf-select-mode-hint").first()).toBeVisible();
    await page.keyboard.press("/");
    await expect(field).toBeFocused();
    await close();
  },
);

test(
  "a user who steps out of an open search comments on the words they select",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await serve(NOTES);
    const { field, status } = await searching(page, served.url);
    await field.press("End");
    await page.keyboard.type("c");
    await expect(field).toHaveValue("needlec");
    await page.keyboard.press("Backspace");
    await expect(status).toHaveText("1 of 5");

    const { x, right, y, height } = await wordBox(page.locator("#opening"), "opening");
    await select(page, [x + 1, y + height / 2], [right, y + height / 2]);
    await expect(field).not.toBeFocused();
    await page.keyboard.press("c");
    await page.keyboard.type("Reword this");
    await sending(page, "the comment", () => page.keyboard.press("Enter"));
    expect((await served.readEvents()).at(-1)).toMatchObject({
      text: "Reword this",
      anchor: { quote: "opening" },
    });
    await expect(field).toHaveValue("needle");
  },
);

const LINES = Array.from({ length: 60 }, (_, n) => `<p>Reading line ${n}.</p>`).join(
  "",
);
const TABS = leafPage(
  "Tabs",
  `<h1>Tabs</h1><lf-tabs id="views" flow="page">
<lf-tab id="a" label="A"><p>The first view.</p>${LINES}</lf-tab>
<lf-tab id="b" label="B">${LINES}<p>A lantern far down.</p>
<details id="fold"><summary>More</summary><p>A folded kettle.</p></details></lf-tab>
<lf-tab id="c" label="C">${LINES}<p>A zephyr and a lantern.</p></lf-tab>
<lf-tab id="d" label="D"><p>Another zephyr.</p></lf-tab></lf-tabs>`,
);
const entry = (page: Page) =>
  page.evaluate(() => ({ hash: location.hash, length: history.length }));
const shownTab = (page: Page, name: string) =>
  expect(page.getByRole("tab", { name, exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );

/** Stand 300px down tab B, with words selected and a search open there. */
async function searchingFromB(page: Page, url: string) {
  await openPage(page, url);
  await page.getByRole("tab", { name: "B", exact: true }).click();
  await expect.poll(() => entry(page)).toMatchObject({ hash: "#b" });
  await page.evaluate(() => scrollTo(0, 300));
  await scrollSettled(page);
  const { length } = await entry(page);
  const line = page.locator("#b > p").nth(12);
  const { x, right, y, height } = await wordBox(line, "Reading line 12.");
  await select(page, [right, y + height / 2], [x + 1, y + height / 2]);
  const picked = await selected(page);
  expect(picked).toEqual({ words: "Reading line 12.", backward: true });
  await page.keyboard.press("/");
  const field = page.getByRole("searchbox", { name: "Search page text" });
  await expect(field).toBeFocused();
  const status = page.locator(".lf-page-search-status");
  // Back with the search still open closes it, which the words watch reports.
  const returned = async (searched?: string) => {
    await page.goBack();
    await shownTab(page, "B");
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(300);
    expect(await entry(page)).toEqual({ hash: "#b", length: length + 1 });
    await expect(field).toHaveCount(0);
    // A press before the step has ended goes on from the entry it leaves.
    await page.waitForFunction(() => !window.navigation.transition);
    expect(await selection(page)).toBe("");
    if (searched)
      await consumeBrowserErrors(page, { code: "words-left-screen", words: searched });
  };
  return { field, status, length, returned };
}

for (const width of [1200, 390])
  test(
    `Back returns from a match in another tab to the place left at ${width}`,
    { tag: width === 1200 ? ["@firefox", "@webkit"] : [] },
    async ({ page, serve }) => {
      await page.setViewportSize({ width, height: 800 });
      const { field, status, length, returned } = await searchingFromB(
        page,
        (await serve(TABS)).url,
      );
      // Typed letter by letter, so earlier letters land on matches down tab B.
      await page.keyboard.type("lantern");
      await expect(status).toHaveText("1 of 2");
      expect(await entry(page)).toEqual({ hash: "#b", length });
      await page.keyboard.press("Tab");
      await shownTab(page, "C");
      expect(await entry(page)).toEqual({ hash: "#c", length: length + 1 });
      await returned("lantern");

      await page.keyboard.press("/");
      await page.keyboard.type("zephyr");
      await shownTab(page, "C");
      await page.keyboard.press("Tab");
      await shownTab(page, "D");
      expect(await entry(page)).toEqual({ hash: "#d", length: length + 1 });
      await page.keyboard.press("Escape");
      await expect(field).toHaveCount(0);
      await shownTab(page, "D");
      await returned();

      await page.keyboard.press("/");
      await page.keyboard.type("zephyr");
      await shownTab(page, "C");
      await page.keyboard.press("Enter");
      await expect.poll(() => selection(page)).toBe("zephyr");
      await returned();
      await page.goForward();
      await shownTab(page, "C");
      await page.waitForFunction(() => !window.navigation.transition);
      expect(await selection(page)).toBe("");
      await page.keyboard.press("n");
      await shownTab(page, "D");
      expect(await entry(page)).toEqual({ hash: "#d", length: length + 1 });
      await returned();

      await page.keyboard.press("/");
      await page.keyboard.type("zephyr");
      await shownTab(page, "C");
      await returned("zephyr");
      await page.keyboard.press("n");
      await shownTab(page, "D");
      await returned();

      await page.keyboard.press("/");
      await field.fill("zephyr");
      await shownTab(page, "C");
      await field.fill("");
      await field.fill("The first view");
      await shownTab(page, "A");
      expect(await entry(page)).toEqual({ hash: "#a", length: length + 1 });
      await page.keyboard.press("Escape");
      await returned();

      await page.keyboard.press("/");
      await field.fill("kettle");
      await expect(page.locator("#fold")).toHaveAttribute("open", "");
      await page.keyboard.press("Enter");
      await expect.poll(() => selection(page)).toBe("kettle");
      await page.goBack();
      await shownTab(page, "A");
    },
  );

/** `source` with a last script, held while `body` has the page Leaf drew before it. */
async function whileScriptLoads(
  page: Page,
  serve: ServeFixture,
  source: string,
  script: string,
  body: () => Promise<void>,
) {
  const served = await serve(
    source.replace("</main>", '<script src="page/held.js"></script></main>'),
    { files: { "page/held.js": script } },
  );
  await holdRoutes(page, "**/held.js", async (held) => {
    await page.goto(served.url, { waitUntil: "commit" });
    await held;
    await expect(
      page.locator("main:not([inert])").locator("h1, #opening").first(),
    ).toBeVisible();
    await body();
  });
  await waitUntilReady(page);
  return served;
}

test("a search opened while the page's script loads takes its letters and selects once it has run", async ({
  page,
  serve,
}) => {
  const field = page.getByRole("searchbox", { name: "Search page text" });
  const status = page.locator(".lf-page-search-status");
  const served = await whileScriptLoads(
    page,
    serve,
    NOTES,
    'document.getElementById("opening").textContent = "An opening needle.";',
    async () => {
      const { x, right, y, height } = await wordBox(page.locator("#p1"), "Note 1 on");
      await select(page, [right, y + height / 2], [x + 1, y + height / 2]);
      const picked = await selected(page);
      expect(picked).toEqual({ words: "Note 1 on", backward: true });
      await page.keyboard.press("/");
      await expect(field).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(field).toHaveCount(0);
      await expect.poll(() => selected(page)).toEqual(picked);

      await page.keyboard.type("/needle");
      await expect(field).toHaveValue("needle");
      await expect(status).toHaveText("1 of 5");
      await page.keyboard.press("Enter");
      const word = await wordBox(page.locator("#p0"), "needle");
      await page.mouse.click(word.x + word.width / 2, word.y + word.height / 2);
      await page.keyboard.type("s");
      await expect(field).toHaveValue("needles");
      await page.keyboard.press("Backspace");
      await expect(status).toHaveText("1 of 5");
      expect(await selection(page)).toBe("");
    },
  );
  await expect(status).toHaveText("2 of 6");
  expect((await marks(page)).active).toEqual(["p0"]);
  await expect(field).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => selection(page)).toBe("needle");
  await page.keyboard.press("c");
  await page.keyboard.type("how big");
  await sending(page, "the comment", () => page.keyboard.press("ControlOrMeta+Enter"));
  expect((await served.readEvents()).at(-1)).toMatchObject({
    text: "how big",
    anchor: { quote: "needle" },
  });
});

test("a match the page's script draws in another tab is shown as it's selected", async ({
  page,
  serve,
}) => {
  const status = page.locator(".lf-page-search-status");
  await whileScriptLoads(
    page,
    serve,
    TABS,
    'document.querySelector("#c p:last-of-type").textContent = "Four batches.";',
    async () => {
      await page.keyboard.type("/batches");
      await expect(status).toHaveText("0 of 0");
    },
  );
  await expect(status).toHaveText("1 of 1");
  const { length } = await entry(page);
  await page.keyboard.press("Enter");
  await shownTab(page, "C");
  await expect.poll(() => selection(page)).toBe("batches");
  await expect(page.locator("#c p:last-of-type")).toBeInViewport();
  expect(await entry(page)).toEqual({ hash: "#c", length: length + 1 });
});

test(
  "Back returns to the place left by a search opened while the page's script loads",
  ENGINES,
  async ({ page, serve }) => {
    await whileScriptLoads(page, serve, TABS, "", async () => {
      await page.getByRole("tab", { name: "B", exact: true }).click();
      await expect.poll(() => entry(page)).toMatchObject({ hash: "#b" });
      await page.evaluate(() => scrollTo(0, 300));
      await scrollSettled(page);
      const { length } = await entry(page);
      await page.keyboard.type("/zephyr");
      await shownTab(page, "C");
      await page.keyboard.press("Escape");
      expect(await entry(page)).toEqual({ hash: "#c", length: length + 1 });
    });
    await page.goBack();
    await shownTab(page, "B");
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(300);
  },
);

test("Escape on an input method's word leaves the words before it", async ({
  page,
  serve,
}) => {
  const { field, status } = await searching(page, (await serve(NOTES)).url);
  const ime = await openDevtools(page);
  const compose = (text: string) =>
    ime.send("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  await compose("に");
  await expect(field).toHaveValue("needleに");
  await ime.send("Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 229,
  });
  await compose("");
  await expect(field).toHaveValue("needle");
  await expect(status).toHaveText("1 of 5");
  await page.keyboard.press("Escape");
  await expect(field).toHaveCount(0);
});

test(
  "a match in a drawing's label is brought into view and marked on the label",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const label = (id: string, y: number) =>
      `<text id="${id}" x="40" y="${y}" style="fill: #555">the needle's label</text>`;
    const served = await serve(
      leafPage(
        "Drawing",
        `<h1 id="t">Drawing</h1><svg id="drawing" width="600" height="3000" role="img" aria-label="A tall drawing">${label("near", 200)}${label("far", 2700)}</svg>`,
      ),
    );
    await openPage(page, served.url);
    await page.keyboard.press("/");
    await page.getByRole("searchbox", { name: "Search page text" }).fill("needle");
    const status = page.locator(".lf-page-search-status");
    await expect(status).toHaveText("1 of 2");
    const colors = (id: string) =>
      page.locator(`#${id}`).evaluate((label) => {
        const { fill, stroke } = getComputedStyle(label);
        return `${fill} over ${stroke}`;
      });
    const [active, match] = [await colors("near"), await colors("far")];
    expect(active).not.toBe(match);
    await page.keyboard.press("Tab");
    await expect(status).toHaveText("2 of 2");
    // WebKit's IntersectionObserver, which `toBeInViewport` asks, never counts a label.
    const shows = (id: string) =>
      page.locator(`#${id}`).evaluate((label) => {
        const { top, bottom } = label.getBoundingClientRect();
        return top >= 0 && bottom <= innerHeight;
      });
    await expect.poll(() => shows("far")).toBe(true);
    expect(await shows("near")).toBe(false);
    expect([await colors("near"), await colors("far")]).toEqual([match, active]);

    await page.keyboard.press("Escape");
    for (const id of ["near", "far"])
      await expect.poll(() => colors(id)).toBe("rgb(85, 85, 85) over none");
  },
);
