/** Page search: which words it finds, the match it marks, says and selects, and how `n`
 *  repeats it; and travel from a thread's row to an element inside a popover. */
import type { Page } from "playwright/test";
import {
  readEdges,
  rectsMeet,
  selectionField,
  selectionText,
  threadRow,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { TARGETS_PAGE } from "../../harness/pages.ts";
import { cielabApart, drawnPassage, SEEN_APART } from "../../harness/rings.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  expectPanelSays,
  openPage,
  panelControl,
  rendered,
} from "../../harness/waits.ts";
import { BOX, pendingText } from "../drafts/helpers.ts";
import { searchMarked } from "./helpers.ts";

test.use({ watchShifts: false });

const COMMENT_BOX = ".lf-anchored-comment-box";
const HINT = ".lf-select-mode-hint";

const searchBox = (page: Page) =>
  page.getByRole("searchbox", { name: "Search page text" });
const searchStatus = (page: Page) => page.locator(".lf-page-search-status");

/** The box of the active match's words. */
const matchBox = (page: Page) =>
  page.evaluate(() => {
    const [marked] = CSS.highlights.get("lf-search-active") ?? [];
    if (!marked) throw new Error("no active search match is painted");
    const live = document.createRange();
    live.setStart(marked.startContainer, marked.startOffset);
    live.setEnd(marked.endContainer, marked.endOffset);
    return live.getBoundingClientRect().toJSON() as DOMRect;
  });

const matchCenter = async (page: Page): Promise<readonly [number, number]> => {
  const box = await matchBox(page);
  return [box.x + box.width / 2, box.y + box.height / 2];
};

/** The id of the paragraph the draft's own passage is marked in. */
const pendingParagraph = (page: Page) =>
  page.evaluate(() => {
    const [marked] = CSS.highlights.get("lf-pending") ?? [];
    return marked?.startContainer.parentElement?.closest("p")?.id ?? null;
  });

test("slash finds page text and Enter hands the match to the comment box", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(TARGETS_PAGE)).url);

  await test.step("the reference names page search and Select mode", async () => {
    await page.keyboard.press("?");
    const option = (command: string) =>
      page.locator(`.lf-command-reference [role=option][data-lf-command="${command}"]`);
    const search = option("page.search.open");
    const select = option("select.mode.open");
    const description = ".lf-command-reference-description";
    await expect(search.locator("kbd")).toHaveText("/");
    await expect(search).toHaveAccessibleName(/^Search page\b/);
    await expect(search.locator(description)).toHaveCount(0);
    await expect(select.locator("kbd")).toHaveText("s");
    await expect(select).toHaveAccessibleName(/^Select mode\b/);
    await expect(select.locator(description)).toHaveText("Comment on an element");
    await page.keyboard.press("Escape");
  });

  const search = searchBox(page);
  const status = searchStatus(page);
  await test.step("the search row holds its box as query and feedback change", async () => {
    await page.keyboard.press("/");
    await expect(search).toBeFocused();
    await expect(status).toBeEmpty();
    // Focus arrives before the panel presents its Close control, so measure the
    // completed row.
    await rendered(page);
    const row = page.locator(".lf-page-search-box");
    const stood = (await row.boundingBox())!;
    const stands = async () => {
      const box = (await row.boundingBox())!;
      for (const side of ["x", "y", "width", "height"] as const)
        expect(Math.abs(box[side] - stood[side]), side).toBeLessThanOrEqual(0.5);
    };
    await search.fill("words absent from this page");
    await expect(status).toHaveAttribute("aria-label", "No matches");
    await stands();
    const panel = await readEdges(page.locator(".lf-fp-row").first());
    const said = await readEdges(page.locator(".lf-page-search-status").first());
    expect(said.left).toBeGreaterThanOrEqual(panel.left);
    expect(said.right).toBeLessThanOrEqual(panel.right);
    expect(said.top).toBeGreaterThanOrEqual(panel.top);
    expect(said.bottom).toBeLessThanOrEqual(panel.bottom);
    await expect(page.locator(".lf-fp-mode")).toHaveText("Search page");
    await search.press("ControlOrMeta+a");
    await search.press("Backspace");
    await expect(search).toHaveValue("");
    await expect(search).toBeFocused();
    await expect(status).toBeEmpty();
    await stands();
    await page.keyboard.type("b");
    await expect(status).toHaveText(/\d+ of \d+/);
    await stands();
    await searchMarked(page);
    await search.fill("button the key");
    await expect(status).toHaveText("1 of 1");
    await stands();
    await searchMarked(page);
  });

  await test.step("Tab says the match in its words and Enter selects it", async () => {
    await page.keyboard.press("Tab");
    await expectPanelSays(page, "Match 1 of 1");
    await expect(page.locator(".lf-live")).toContainText(
      "raises the button the key then presses",
    );
    await page.keyboard.press("Enter");
    await expect(page.locator(".lf-page-search")).toBeHidden();
    await expectPanelSays(page, "Match 1 of 1");
    await expect(page.locator(".lf-fp-field .lf-compose-press")).toHaveCount(0);
    await expect(page.locator(BOX)).not.toBeFocused();
    await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
    expect(await selectionText(page)).toBe("button the key");
    expect(await pendingText(page)).toBe("button the key");
    await page.keyboard.press("n");
    await expectPanelSays(page, "Match 1 of 1");
  });
});

test("search starts at the first match in view and steps on through rewritten words", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "search from reading edge",
      `<h1 id="title">Unified title</h1>
<div style="height: 260px" aria-hidden="true"></div>
<p>Unified body.</p>`,
    ),
  );
  await openPage(page, served.url);
  await page.keyboard.press("/");
  await page.keyboard.type("Unified");
  await expect(searchStatus(page)).toHaveText("1 of 2");
  await searchMarked(page, 2);
  const title = await readEdges(page.locator("#title").first());
  const match = await matchBox(page);
  const middle = (match.top + match.bottom) / 2;
  expect(match.left).toBeGreaterThanOrEqual(title.left);
  expect(match.left).toBeLessThan(title.right);
  expect(middle).toBeGreaterThanOrEqual(title.top);
  expect(middle).toBeLessThan(title.bottom);

  // Words rewritten under the open search, as a revision does, leave the matches naming
  // nodes the page no longer reads. Moving on finds them again rather than placing a
  // match in a reading that has no position for it, which once never returned.
  await page.evaluate(() => {
    document
      .querySelector("main p")!
      .firstChild!.replaceWith(document.createTextNode("Unified body, rewritten."));
  });
  await searchBox(page).press("Tab");
  await expect(searchStatus(page)).toHaveText("2 of 2");
  await expect(page.locator(".lf-live")).toContainText(
    "Match 2 of 2: …Unified title Unified body, rewritten.",
  );
});

test("a match inside a word is said as the word", async ({ page, serve }) => {
  const served = await serve(
    leafPage("search inside a word", "<p>Follow-ups rather than blockers.</p>"),
  );
  await openPage(page, served.url);
  await page.keyboard.press("/");
  await page.keyboard.type("the");
  await expect(searchStatus(page)).toHaveText("1 of 1");
  await page.keyboard.press("Enter");
  await expect(page.locator(".lf-live")).toContainText(
    "Match 1 of 1: …Follow-ups rather than blockers.",
  );
});

test("n and N repeat the accepted search, and stay text in a comment box", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "repeat search",
      `<h1 id="title">Repeated words</h1>
<p id="first">The first copper needle is here.</p>
<p id="second">The second copper needle is here.</p>`,
    ),
  );
  await openPage(page, served.url);
  const search = searchBox(page);
  const nextMatch = page.locator(".lf-fp-field .lf-compose-press");
  const selectedIn = () =>
    page.evaluate(() => {
      const selection = getSelection()!;
      return selection.rangeCount
        ? selection.getRangeAt(0).startContainer.parentElement!.closest("p")?.id
        : null;
    });
  const stands = async (at: "first" | "second") => {
    expect(await selectedIn()).toBe(at);
    await expectPanelSays(page, `Match ${at === "first" ? 1 : 2} of 2`);
  };

  await test.step("Enter accepts the search and says the keys that go on", async () => {
    await page.keyboard.press("/");
    await page.keyboard.type("needle");
    await expect(search).toHaveValue("needle");
    await page.keyboard.press("Enter");
    const said = page.locator(".lf-live");
    for (const words of [
      "Selected. ",
      "n next match",
      "Shift+n previous match",
      "c comment on the selection",
    ])
      await expect(said).toContainText(words);
    await stands("first");
  });

  await test.step("the panel's press and a jump move the walk", async () => {
    await expect(nextMatch.locator(".lf-compose-press-word")).toHaveText("Next match");
    await expect(nextMatch.locator("kbd")).toHaveText("n");
    await nextMatch.click();
    await stands("second");
    await nextMatch.click();
    await stands("first");
    // Jumping to a match also moves the origin for the next n.
    await page.locator(".lf-stop-press").last().click();
    expect(await selectedIn()).toBe("second");
    await page.keyboard.press("n");
    await stands("first");
  });

  await test.step("a canceled search leaves the accepted one to n and N", async () => {
    await page.keyboard.press("/");
    await search.fill("absent from this page");
    await page.keyboard.press("Escape");
    await expect(search).toBeHidden();
    await expectPanelSays(page, "Match", false);
    await expect(nextMatch).toHaveCount(0);

    await page.keyboard.press("?");
    const keyOf = (command: string) =>
      page.locator(
        `.lf-command-reference [role=option][data-lf-command="${command}"] kbd`,
      );
    await expect(keyOf("page.search.next")).toHaveText("n");
    await expect(keyOf("page.search.previous")).toHaveText("N");
    await page.keyboard.press("Escape");

    await page.keyboard.press("n");
    await stands("second");
    await page.keyboard.press("Shift+n");
    await stands("first");
  });

  await test.step("a rewrite that splits the match retires the walk until the next key", async () => {
    await page.evaluate(() => {
      const selected = getSelection()!.getRangeAt(0);
      (selected.startContainer as Text).splitText(selected.startOffset + 1);
      dispatchEvent(new Event("resize"));
    });
    await expectPanelSays(page, "Match", false);
    await page.keyboard.press("Shift+n");
    await expectPanelSays(page, "Match 2 of 2");
    await page.keyboard.press("n");
    await expectPanelSays(page, "Match 1 of 2");
  });

  await test.step("a focused comment box types n and N", async () => {
    const field = page.locator(BOX);
    await field.focus();
    await expect(nextMatch).toHaveCount(0);
    await page.keyboard.type("nN");
    await expect(field).toHaveJSProperty("value", "nN");
    expect(await pendingParagraph(page)).toBe("first");
    await page.evaluate(() => {
      getSelection()!.removeAllRanges();
      dispatchEvent(new Event("resize"));
    });
    await expectPanelSays(page, "Match", false);
  });

  await test.step("a click on the match accepts it as Enter does", async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("/");
    await search.fill("needle");
    await search.press("Tab");
    await expect(searchStatus(page)).toHaveText("2 of 2");
    await rendered(page);
    await page.mouse.click(...(await matchCenter(page)));
    await expect(search).toBeHidden();
    await expectPanelSays(page, "Match 2 of 2");
  });
});

test("a tapped search match keeps its position and offers a comment", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "touch search",
      "<h1>Repeated words</h1><p>The first copper needle is here.</p>" +
        '<p id="second">The second copper needle is here.</p>',
    ),
  );
  const page = await openPage(
    await browser.newPage({
      hasTouch: true,
      viewport: { width: 390, height: 844 },
    }),
    served.url,
  );
  await (await panelControl(page, "command:page.search.open")).tap();
  const search = searchBox(page);
  await search.fill("needle");
  await page.getByRole("button", { name: "Next match", exact: true }).tap();
  await expect(searchStatus(page)).toHaveText("2 of 2");
  await rendered(page);
  await page.touchscreen.tap(...(await matchCenter(page)));
  await expect(search).toBeHidden();
  await expectPanelSays(page, "Match 2 of 2");
  await selectionField(page).tap();
  await expect(page.locator(BOX)).toBeFocused();
  expect(await pendingText(page)).toBe("needle");
  expect(await pendingParagraph(page)).toBe("second");
});

test("the comment box stands clear of the passage a search selects", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "clear selected passages",
      `<p id="plain">The plain copper needle is here.</p>
<lf-draft id="draft"><pre>The drafted copper needle is here.</pre></lf-draft>`,
    ),
  );
  await openPage(page, served.url);
  const covers = async (passage: string) =>
    rectsMeet(
      await readEdges(page.locator(COMMENT_BOX).first()),
      await readEdges(page.locator(passage).first()),
    );

  await page.keyboard.press("/");
  await page.keyboard.type("needle");
  await page.keyboard.press("Enter");
  expect(await covers("#plain")).toBe(false);

  await page.keyboard.press("n");
  expect(
    await page.evaluate(() =>
      Boolean(getSelection()!.anchorNode!.parentElement!.closest(".lf-draft-body")),
    ),
  ).toBe(true);
  expect(
    await covers("#draft .lf-draft-body"),
    "the comment box covered the readable body of a widget-rendered passage",
  ).toBe(false);
});

test("repeated matches in inline nodes are told apart by the words around them", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "search context",
      `<p>Before alpha <em>repeat</em> after alpha.</p>
<p>Before beta <strong>repeat</strong> after beta.</p>`,
    ),
  );
  await openPage(page, served.url);
  await page.keyboard.press("s");
  await page.keyboard.press("/");
  await page.keyboard.type("repeat");
  await expect(searchStatus(page)).toContainText(" of 2");

  const live = page.locator(".lf-live");
  await page.keyboard.press("Tab");
  await expect(live).toContainText("repeat");
  const first = await live.innerText();
  await page.keyboard.press("Tab");
  await expect
    .poll(async () => ["", first].includes(await live.innerText()))
    .toBe(false);
  const second = await live.innerText();
  expect(second).toContain("repeat");
  const words = `${first} ${second}`.split(/\s+/);
  expect(words).toEqual(expect.arrayContaining(["alpha", "beta"]));
});

test("search scrolls to the match inside a tall block, clear of the panel", async ({
  page,
  serve,
}) => {
  const lines = [
    ...Array<string>(90).fill("an ordinary line"),
    "the solitary copper needle",
  ].join("\n");
  const served = await serve(leafPage("range search", `<pre id="long">${lines}</pre>`));
  await openPage(page, served.url);
  await page.keyboard.press("s");
  await page.keyboard.press("/");
  await page.keyboard.type("copper needle");
  await expect(searchStatus(page)).toHaveText("1 of 1");
  await searchMarked(page);
  const mark = await matchBox(page);
  expect(mark.top).toBeGreaterThan(0);
  expect(mark.bottom).toBeLessThan(
    (await readEdges(page.locator(".lf-fp-row").first())).top,
  );

  await page.keyboard.press("Enter");
  await expect(page.locator(BOX)).not.toBeFocused();
  expect(await selectionText(page)).toBe("copper needle");
  expect(await pendingText(page)).toBe("copper needle");
});

test("an open search's mark travels with its words as the page scrolls", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "search mark travel",
      `<div style="height: 600px" aria-hidden="true"></div>
<p id="mid">the solitary copper needle sits here</p>
<div style="height: 2400px" aria-hidden="true"></div>`,
    ),
  );
  await openPage(page, served.url);
  await page.keyboard.press("/");
  await page.keyboard.type("copper needle");
  await expect(searchStatus(page)).toHaveText("1 of 1");
  await searchMarked(page);
  const gap = async () =>
    (await matchBox(page)).top - (await readEdges(page.locator("#mid").first())).top;
  const seated = await gap();
  expect(Math.abs(seated), "the mark did not land on its own words").toBeLessThan(6);
  const top = (await readEdges(page.locator("#mid").first())).top;
  await page.evaluate(() => {
    document.scrollingElement!.scrollTop += 60;
  });
  await expect
    .poll(async () => (await readEdges(page.locator("#mid").first())).top)
    .not.toBe(top);
  await rendered(page);
  expect(Math.abs((await gap()) - seated)).toBeLessThan(6);
});

test("search leaves focus with whoever holds it", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "search and focus",
      '<label>Path <input id="path"></label>' +
        '<button id="opener">Starting control</button>' +
        '<div id="shadow-opener"></div><p>A passage to select.</p>',
    ),
  );
  await openPage(page, served.url);
  const search = searchBox(page);

  await test.step("a text entry types the slash", async () => {
    const field = page.locator("#path");
    await field.focus();
    await page.keyboard.type("/");
    await expect(field).toHaveValue("/");
    await expect(page.locator(".lf-page-search")).toBeHidden();
  });

  await test.step("Escape returns to the opener, though slash was pressed again", async () => {
    const opener = page.locator("#opener");
    await opener.focus();
    await page.keyboard.press("/");
    await expect(search).toBeFocused();
    await page.locator("main p").click();
    await page.keyboard.press("/");
    await page.keyboard.press("Escape");
    await expect(opener).toBeFocused();
  });

  await test.step("Escape returns to an opener inside a shadow tree", async () => {
    await page.evaluate(() => {
      const root = document
        .querySelector("#shadow-opener")!
        .attachShadow({ mode: "open" });
      root.innerHTML = '<button id="inside">Starting control</button>';
      root.querySelector<HTMLElement>("#inside")!.focus();
    });
    await page.keyboard.press("s");
    await page.keyboard.press("/");
    await expect(search).toBeFocused();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    expect(
      await page.evaluate(
        () => document.querySelector("#shadow-opener")!.shadowRoot!.activeElement?.id,
      ),
    ).toBe("inside");
  });
});

test("search opens from Select mode where the window shows no target", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "search from empty viewport",
      `<h1 id="title">A searchable beginning</h1>
<p>The phrase only appears above the blank viewport.</p>
<div style="height: 1800px" aria-hidden="true"></div>`,
    ),
  );
  await openPage(page, served.url);
  await page.evaluate(() => {
    const scroller = document.scrollingElement!;
    scroller.scrollTop = scroller.scrollHeight;
  });
  await page.waitForFunction(() => document.scrollingElement!.scrollTop > 500);

  await page.keyboard.press("s");
  await expect(page.locator(".lf-fp-mode")).toHaveText("Select");
  await rendered(page);
  await expect(page.locator(HINT)).toHaveCount(0);
  await page.keyboard.press("/");
  await page.keyboard.type("phrase only appears");
  await expect(searchStatus(page)).toHaveText("1 of 1");
  await searchMarked(page);
  await page.keyboard.press("Enter");
  await expect(page.locator(BOX)).not.toBeFocused();
  expect(await selectionText(page)).toBe("phrase only appears");
  expect(await pendingText(page)).toBe("phrase only appears");
});

// Hints and search both dodge only the lane the panel's row paints: a boundary at the
// row's top across the whole window would drop targets that stand beside it.
test("targets beside the panel's row stay reachable by hint and by search", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "target beside the panel's row",
      `<section id="right-edge"
  style="position: fixed; left: 250px; bottom: 35px; width: 500px; padding-bottom: 1px">
  <p id="edge-copy" style="margin: 0">
    This target crosses the edge of the keyboard legend into open space.
  </p>
</section>`,
    ),
  );
  await page.setViewportSize({ width: 1200, height: 800 });
  await openPage(page, served.url);
  await page.keyboard.press("s");
  await expect(page.locator(HINT)).toHaveCount(2);
  const target = await readEdges(page.locator("#right-edge").first());
  const row = await readEdges(page.locator(".lf-fp-row").first());
  expect(target.top).toBeLessThan(row.bottom);
  expect(target.bottom).toBeGreaterThan(row.top);
  const hints = await page
    .locator(HINT)
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().toJSON() as DOMRect),
    );
  for (const hint of hints) {
    expect(hint.bottom).toBeLessThanOrEqual(800);
    expect(rectsMeet(hint, row)).toBe(false);
  }
  expect(rectsMeet(hints[0]!, hints[1]!)).toBe(false);

  await page.keyboard.press("Escape");
  await page.keyboard.press("/");
  // The search box stands centered above the panel, over the middle of the target's
  // first line. Its opening words stand left of both the box and the row whatever the
  // fonts' widths.
  await page.keyboard.type("This target");
  await expect(searchStatus(page)).toHaveText("1 of 1");
  await searchMarked(page);
  expect(
    rectsMeet(
      await matchBox(page),
      await readEdges(page.locator(".lf-fp-row").first()),
    ),
  ).toBe(false);
});

test("search skips words the page hides and opens the folds that hold a match", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "searchable words",
      `<p>needle visible</p>
<div style="display:none"><pre>needle source data</pre></div>
<p hidden="until-found" style="display:none">needle folded and hidden</p>
<div hidden popover>needle hidden popover</div>
<p style="visibility:hidden">needle invisible</p>
<div style="display:contents"><p>needle contents</p></div>
<section><lf-tabs id="views"><lf-tab id="shown" label="Shown"><p>Shown panel</p></lf-tab>
<lf-tab id="fold" label="Folded"><p>needle folded</p></lf-tab></lf-tabs></section>
<details id="details"><summary>Evidence</summary><p>needle disclosed</p></details>
<dialog id="pop" popover><p>needle popped</p><button>Close</button></dialog>
<p hidden>copper</p><p>copper copper</p>`,
    ),
  );
  await openPage(page, served.url);
  await page.keyboard.press("/");
  const search = searchBox(page);
  const status = searchStatus(page);
  await search.fill("needle");
  await expect(status).toHaveText("1 of 4");
  await search.press("Tab");
  await expect(status).toHaveText("2 of 4");
  await search.press("Tab");
  await expect(status).toHaveText("3 of 4");
  await expect(page.locator("#fold")).not.toHaveAttribute("hidden");
  // The one in the closed disclosure is marked as it opens.
  await searchMarked(page, 3);
  await search.press("Tab");
  await expect(status).toHaveText("4 of 4");
  await expect(page.locator("#details")).toHaveAttribute("open", "");
  await expect(page.locator("#pop")).toBeHidden();
  await expect(search).toBeFocused();
  await search.fill("copper copper");
  await expect(status).toHaveText("1 of 1");
});

// `searchableWords` (readings/passage-search.js) counts by the box that skips the words.
test("search counts the words an off-screen content-visibility box skips", async ({
  page,
  serve,
}) => {
  const lines = Array.from({ length: 4000 }, (_, i) => `needle on line ${i}`);
  const skipped =
    "margin-top: 4000px; content-visibility: auto; contain-intrinsic-size: auto 600px";
  const served = await serve(
    leafPage(
      "Skipped runs",
      `<h1>Search</h1><lf-text-document id="doc" label="lines.txt"><pre>${lines.join("\n")}</pre></lf-text-document>` +
        `<div id="far" style="${skipped}"><p>needle far</p><p hidden>needle hidden far</p></div>` +
        `<div style="${skipped}; visibility: hidden">` +
        '<p style="visibility: visible">needle restored</p><p>needle unseen</p></div>',
    ),
  );
  await openPage(page, served.url);
  await expect(page.locator("#doc .lf-text-document-run")).toHaveCount(32);
  await page.keyboard.press("/");
  const status = searchStatus(page);
  await searchBox(page).fill("needle");
  await expect(status).toHaveText("1 of 4002");
  await searchBox(page).fill("needle far");
  await expect(status).toHaveText("1 of 1");
  await searchBox(page).fill("needle restored");
  await expect(status).toHaveText("1 of 1");
});

test("search counts the words a shut disclosure or fold holds, without its CSS", async ({
  page,
  serve,
}) => {
  const held = (name: string) =>
    `<p>needle ${name}</p><p hidden>needle hidden ${name}</p>` +
    `<div hidden="until-found"><p>needle inner ${name}</p></div>` +
    `<p style="display: none">needle styled ${name}</p>`;
  const served = await serve(
    leafPage(
      "Shut boxes",
      `<h1>Search</h1><details id="shut"><summary>Shut</summary>${held("details")}</details>` +
        `<div id="fold" hidden="until-found">${held("fold")}</div>`,
    ),
  );
  await openPage(page, served.url);
  await page.keyboard.press("/");
  const status = searchStatus(page);
  await searchBox(page).fill("needle");
  // A word its CSS hides counts until its box opens, and a step opens the first's.
  await expect(status).toHaveText("6 matches");
  await searchBox(page).press("Tab");
  await expect(status).toHaveText("1 of 6");
  await searchBox(page).fill("needle hidden");
  await expect(status).toHaveText("0 of 0");
  await searchBox(page).fill("needle inner fold");
  await expect(status).toHaveText("1 match");
  await searchBox(page).press("Enter");
  await expect(page.locator("#fold")).toBeVisible();
});

test(
  "search marks every match and sets the active one apart",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Search all matches",
        `<p id="p1">First copper needle here.</p>
<p id="p2">Second <lf-suggestion id="s1"><lf-old>copper</lf-old><lf-new>brass</lf-new></lf-suggestion> and <code id="c1">copper</code>.</p>
<p id="p3">Unmarked plain words.</p>
<p id="p4">Another copper word.</p>`,
      ),
    );
    await openPage(page, served.url);
    const search = searchBox(page);
    const status = searchStatus(page);
    const marks = () =>
      page.evaluate(() => ({
        all: CSS.highlights.get("lf-search-match")?.size ?? 0,
        active: CSS.highlights.get("lf-search-active")?.size ?? 0,
        held: [...document.querySelectorAll("[data-lf-search-words]")].map(
          (node) => node.id,
        ),
      }));
    const cleared = async () => {
      await rendered(page);
      expect(await marks()).toEqual({ all: 0, active: 0, held: [] });
      expect(
        await page.evaluate(() =>
          ["lf-search-match", "lf-search-active"].filter((n) => CSS.highlights.has(n)),
        ),
      ).toEqual([]);
    };

    await page.keyboard.press("/");
    await search.fill("copper");
    await expect(status).toHaveText("1 of 4");
    await searchMarked(page, 4);
    const opened = await marks();
    expect({ ...opened, held: opened.held.length }).toEqual({
      all: 4,
      active: 1,
      held: 4,
    });

    for (const scheme of ["light", "dark"] as const) {
      await test.step(`the marks read apart in the ${scheme} scheme`, async () => {
        await page.emulateMedia({ colorScheme: scheme });
        await rendered(page);
        const active = await drawnPassage(page, ["p1", "copper"]);
        const other = await drawnPassage(page, ["p4", "copper"]);
        const plain = await drawnPassage(page, ["p3", "plain"]);
        for (const [one, two] of [
          [other, plain],
          [active, other],
        ] as const) {
          const apart = Math.max(
            cielabApart(one.ground, two.ground),
            cielabApart(one.ink, two.ink),
          );
          expect(apart, JSON.stringify({ one, two })).toBeGreaterThanOrEqual(
            SEEN_APART,
          );
        }
      });
    }

    await test.step("stepping moves only the active mark", async () => {
      await search.press("Tab");
      await expect(status).toHaveText("2 of 4");
      await rendered(page);
      expect((await marks()).all).toBe(4);
      // The part of the suggestion the match lies in; its authored text sits in
      // renderSource's `display: contents` span beside the part's quiet word.
      expect(
        await page.evaluate(() => {
          const [marked] = CSS.highlights.get("lf-search-active") ?? [];
          return marked?.startContainer.parentElement?.closest("lf-old, lf-new")
            ?.localName;
        }),
      ).toBe("lf-old");
    });

    await test.step("a rewrite under the search drops its stale marks", async () => {
      await page.evaluate(() => {
        document.getElementById("p4")!.textContent = "Replaced plain word.";
        dispatchEvent(new Event("resize"));
      });
      await expect(status).toHaveText("2 of 3");
      await page.waitForFunction(
        () =>
          CSS.highlights.get("lf-search-match")?.size === 3 &&
          !document.getElementById("p4")!.hasAttribute("data-lf-search-words"),
      );
    });

    await test.step("a narrower query unmarks what no longer matches", async () => {
      await search.fill("copper needle");
      await expect(status).toHaveText("1 of 1");
      await rendered(page);
      expect(await marks()).toEqual({ all: 1, active: 1, held: ["p1"] });
    });

    await test.step("Escape, Enter and n leave no search mark", async () => {
      await page.keyboard.press("Escape");
      await cleared();
      await page.keyboard.press("/");
      await search.fill("copper");
      await searchMarked(page, 3);
      await page.keyboard.press("Enter");
      await cleared();
      await page.keyboard.press("n");
      await cleared();
    });
  },
);

const FILLER = Array.from(
  { length: 60 },
  (_, n) => `<p>Reading context ${n}.</p>`,
).join("");

const aboutElement = (id: string, element: string) => ({
  kind: "comment" as const,
  author: "user" as const,
  revision: 1,
  id,
  text: "About this.",
  anchor: { element },
});

test("travel opens a popover that holds its own close control", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Self-closing popover",
      `<h1>Notes</h1>${FILLER}` +
        '<div id="holder">Note <dialog id="note" popover><p id="inside">Inside the note.</p>' +
        '<button popovertarget="note" popovertargetaction="hide">Close</button></dialog></div>',
    ),
    { events: [aboutElement("t-note", "inside")] },
  );
  await openPage(page, served.url);
  await (await threadRow(page, "t-note")).click();
  const note = page.locator("#note");
  await expect(note).toBeVisible();
  // A dialog that is a popover opens as one, so that Close can close it.
  expect(await note.evaluate((node) => node.matches(":popover-open"))).toBe(true);
  await expect(page.locator("#holder")).toBeInViewport();
});

test("travel into a menu lands though its submenu's Back names it", async ({
  page,
  serve,
}) => {
  const lines = Array.from({ length: 20 }, (_, n) => `<p>Menu line ${n}.</p>`);
  const served = await serve(
    leafPage(
      "Menu and submenu",
      `<h1>Menus</h1>${FILLER}` +
        '<div id="menu" popover="manual" style="max-height: 160px">' +
        `<button popovertarget="submenu">More</button>${lines.join("")}` +
        '<p id="far">Far in the menu.</p></div>' +
        '<div id="submenu" popover="manual" style="margin-top: 0">' +
        '<button popovertarget="menu">Back</button><p>Submenu.</p></div>',
    ),
    { events: [aboutElement("t-far", "far")] },
  );
  await openPage(page, served.url);
  await page.evaluate(() => {
    for (const id of ["menu", "submenu"]) document.getElementById(id)!.showPopover();
  });
  await (await threadRow(page, "t-far")).click();
  await expect(page.locator("#far")).toBeInViewport();
});
