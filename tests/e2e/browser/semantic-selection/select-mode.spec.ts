/** Selecting something to comment on: the words a native selection takes, and Select
 *  mode's picker, whose hints name the elements the window shows and raise the comment
 *  box on the one chosen. */
import type { Page } from "playwright/test";
import type * as Anchors from "../../../in_page/anchors.ts";
import {
  blurActive,
  hintCodeAt,
  modeExit,
  openDevtools,
  readEdges,
  rectsMeet,
  selectionField,
  selectionText,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  RELEASE_NOTES_FILES,
  RELEASE_NOTES_HTML,
  TARGETS_PAGE,
} from "../../harness/pages.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  availableCommands,
  openPage,
  panelControl,
  putPreviewAway,
  rendered,
  resized,
  scrollSettled,
  sending,
} from "../../harness/waits.ts";
import { BOX, pendingText } from "../drafts/helpers.ts";
import { searchMarked } from "./helpers.ts";

test.use({ watchShifts: false });

const anchors = inPage<typeof Anchors>("tests/in_page/anchors.js");

const HINT = ".lf-select-mode-hint";
const AIMED = "[data-lf-aimed]";
const COMMENT_BOX = ".lf-anchored-comment-box";
const DRAFT = ".lf-anchored-comment-box-draft";

const hintsOf = (page: Page) => page.locator(HINT);

const codes = (page: Page, shown = false) =>
  page
    .locator(shown ? `${HINT}:visible` : HINT)
    .evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLElement).dataset["lfHintCode"]!),
    );

/** The id of the element that holds the mark `selector` matches. */
const markedId = (page: Page, selector: string) =>
  page.evaluate(
    (sel) => document.querySelector(sel)?.closest("[id]")?.id ?? null,
    selector,
  );
const draftMark = (page: Page) => markedId(page, "[data-lf-mark~=pending]");

test("a selection snaps no further than an explicit line break in a table cell", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Table line selection",
      "<table><tr><td><strong>Short label here</strong><br>" +
        "<span>Then a second line of text.</span></td></tr></table>",
    ),
  );
  await openPage(page, served.url);
  const first = (await page.locator("td strong").boundingBox())!;
  const extendTo = (offset: number) =>
    page.evaluate((end) => {
      const selection = getSelection()!;
      const standing = selection.toString();
      selection.setBaseAndExtent(
        document.querySelector("td strong")!.firstChild!,
        0,
        document.querySelector("td span")!.firstChild!,
        end,
      );
      return { standing, now: selection.toString() };
    }, offset);

  await page.mouse.move(first.x + 2, first.y + first.height / 2);
  await page.mouse.down();
  const before = (await extendTo(0)).now;
  await page.mouse.up();
  await rendered(page);
  const after = (await extendTo(4)).standing;
  expect(before).toBe("Short label here\n");
  expect(after).toBe(before);
  expect((await anchors.call("selectedPassage", page))?.quote).toBe(
    "Short label here Then",
  );
});

test("a one- or two-character code term offers a comment", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "short code selection",
      '<p id="code">Compare <code>x</code> with <code>id</code>.</p>',
    ),
  );
  await openPage(page, served.url);
  for (const term of ["x", "id"]) {
    await page.getByText(term, { exact: true }).selectText();
    await expect(selectionField(page)).toBeVisible();
    expect(await selectionText(page)).toBe(term);
    await expect(page.locator(`${BOX}:focus`)).toHaveCount(0);
  }

  await page.keyboard.press("c");
  const field = page.locator(BOX);
  await expect(field).toBeFocused();
  await writeField(field, "Name this variable more clearly.");
  await sending(page, "the short-code comment", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  expect((await served.readEvents()).at(-1)?.["anchor"]).toEqual({
    element: "code",
    quote: "id",
    prefix: "Compare x with",
    suffix: ".",
  });
});

test("a group widened to a block in it takes the pointer across its whole box", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Widened group",
      '<h1>Study</h1><lf-toc id="contents"></lf-toc>' +
        '<lf-group id="group"><h2>Plan</h2><p id="words">Words.</p>' +
        '<div data-width="available">Wide</div></lf-group>',
    ),
  );
  await resized(page, 1400, 900);
  await openPage(page, served.url);
  const group = (await page.locator("#group").boundingBox())!;
  const words = (await page.locator("#words").boundingBox())!;
  expect(group.x).toBeLessThan(words.x - 40);

  await page.keyboard.press("s");
  await expect(hintsOf(page).first()).toBeVisible();
  for (const x of [group.x + 10, group.x + group.width - 10]) {
    await page.mouse.move(700, 5);
    await expect(page.locator(AIMED)).toHaveCount(0);
    await page.mouse.move(x, words.y + words.height / 2);
    await expect(page.locator(AIMED)).toHaveId("group");
  }
});

test("Select mode arms the page for the mouse as Alt does", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Desktop targets",
      '<p id="link"><a href="#elsewhere">Follow this link</a></p><p id="elsewhere">Destination</p>',
    ),
  );
  await openPage(page, served.url);
  const hints = hintsOf(page);
  const link = page.getByRole("link", { name: "Follow this link" });
  await link.hover();
  await expect(page.locator(AIMED)).toHaveCount(0);
  // A mouse the user left where it was marks nothing, since they may choose by letter.
  await page.keyboard.press("s");
  await expect(hints).not.toHaveCount(0);
  expect(await page.locator(AIMED).count()).toBe(0);
  await link.hover({ position: { x: 5, y: 5 } });
  await expect(page.locator(AIMED)).toHaveId("link");
  // A middle press is armed too: it opens no tab and chooses nothing, so the picker stands.
  await link.click({ button: "middle" });
  await expect(hints).not.toHaveCount(0);
  // The first click chooses and closes the picker; the second is the same gesture's.
  await link.dblclick();
  await expect(page.locator(BOX)).toBeFocused();
  await expect(hints).toHaveCount(0);
  await expect(page.locator(AIMED)).toHaveCount(0);
  expect(page.url(), "the picker's press followed the link").not.toMatch(/#elsewhere$/);
  expect(page.context().pages(), "the picker's middle press opened the link").toEqual([
    page,
  ]);
});

// The browser lays a closed panel out to answer each box read in it, which took seconds
// on a page of long documents in tabs (dom/geometry.js, `shownParts`).
test("Select mode reads no box in a closed tab, and names its words once it opens", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Tabs",
      '<lf-tabs id="views"><lf-tab id="one" label="One">' +
        '<p id="open-words">Words in the open tab.</p></lf-tab>' +
        '<lf-tab id="two" label="Two">' +
        '<p id="closed-words">Words in the closed tab.</p></lf-tab></lf-tabs>',
    ),
  );
  await openPage(page, served.url);
  const closed = page.locator("#closed-words");
  await expect(closed).toBeHidden();
  const reads = await page.evaluateHandle(() => {
    const seen: string[] = [];
    for (const name of ["getBoundingClientRect", "getClientRects"] as const) {
      const read = Element.prototype[name] as () => DOMRect & DOMRectList;
      Element.prototype[name] = function (this: Element) {
        if (this.parentElement?.closest("lf-tab[hidden]"))
          seen.push(`${name} ${this.localName}`);
        return read.call(this);
      };
    }
    return seen;
  });
  const hints = hintsOf(page);
  await page.keyboard.press("s");
  await expect(hints).not.toHaveCount(0);
  expect(await reads.jsonValue()).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(hints).toHaveCount(0);

  await page.getByRole("tab", { name: "Two", exact: true }).click();
  await expect(closed).toBeVisible();
  await page.keyboard.press("s");
  await expect(hints).not.toHaveCount(0);
  // A target's hint stands by its upper-left corner (readings/key-badges/hints.js, `seatHints`).
  const words = await readEdges(page.locator("#closed-words").first());
  const boxes = await hints.evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect().toJSON() as DOMRect),
  );
  expect(
    boxes.some(
      (box) =>
        Math.abs(box.top - words.top) < 40 && Math.abs(box.left - words.left) < 60,
    ),
    "the opened tab's words took no hint",
  ).toBe(true);
});

test("Select mode over a suggestion's Accept comments on the change", async ({
  page,
  serve,
}) => {
  const served = await serve(RELEASE_NOTES_HTML, { files: RELEASE_NOTES_FILES });
  await openPage(page, served.url);
  const before = (await served.readEvents()).length;
  const accept = page
    .locator(".lf-margin-cluster [data-lf-margin-entry-key=accept]")
    .first();
  await accept.scrollIntoViewIfNeeded();
  await page.keyboard.press("s");
  await accept.hover();
  await expect(page.locator(AIMED)).not.toHaveCount(0);
  const promised = await markedId(page, AIMED);
  expect(promised, "the picker painted no target over the margin row").toBeTruthy();
  await accept.click();
  await expect(page.locator(BOX)).toBeFocused();
  expect(await draftMark(page)).toBe(promised);
  expect(
    (await served.readEvents()).slice(before).filter((e) => e.kind === "action"),
    "the picker's press accepted the suggestion",
  ).toEqual([]);
});

test("Select mode and page search nest in Design mode and replace Draw mode", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(TARGETS_PAGE)).url);
  const mode = page.locator(".lf-fp-mode");
  const html = page.locator("html");
  const drawing = async () => {
    await page.keyboard.press("w");
    await expect(html).toHaveAttribute("data-lf-draw-mode", "");
  };
  const searchAndLeave = async () => {
    await page.getByRole("searchbox", { name: "Search page text" }).fill("paragraph");
    await searchMarked(page);
    await page.keyboard.press("Escape");
  };

  await test.step("search nested in Design mode returns to it", async () => {
    await page.keyboard.press("l");
    expect(await availableCommands(page)).toHaveProperty(["select.mode.open"]);
    await page.keyboard.press("/");
    await searchAndLeave();
    await expect(mode).toHaveText("Design");
    await page.keyboard.press("Escape");
    await expect(mode).toBeHidden();
  });

  await test.step("search replaces Draw mode", async () => {
    await drawing();
    expect(await availableCommands(page)).toHaveProperty(["select.mode.open"]);
    await page.keyboard.press("/");
    await expect(html).not.toHaveAttribute("data-lf-draw-mode", "");
    await searchAndLeave();
    await expect(mode).toBeHidden();
  });

  await test.step("Select mode replaces Draw mode", async () => {
    await drawing();
    await page.keyboard.press("s");
    await expect(html).not.toHaveAttribute("data-lf-draw-mode", "");
    await expect(mode).toHaveText("Select");
    await page.keyboard.press("Escape");
    await expect(mode).toBeHidden();
  });
});

test("the picker's way out stays in the row as the primary pointer changes", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(TARGETS_PAGE)).url);
  const hints = hintsOf(page);
  const cancel = modeExit(page);
  await page.keyboard.press("s");
  await expect(hints).toHaveCount(3);
  await expect(cancel).toBeVisible();

  const cdp = await openDevtools(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await expect(cancel).toBeVisible();
  await cancel.click();
  await expect(hints).toHaveCount(0);
  await page.keyboard.press("s");
  await expect(cancel).toBeVisible();
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await expect(cancel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(hints).toHaveCount(0);
});

test("a hint's letter comments on the element it names, without selecting its words", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(TARGETS_PAGE)).url);
  const hints = hintsOf(page);
  const live = page.locator(".lf-live");
  await page.keyboard.press("s");
  await expect(hints).toHaveCount(3); // heading, paragraph, and figure
  await page.keyboard.press("Tab");
  await expect(page.locator(`${HINT}.lf-current`)).toHaveCount(1);
  await expect(live).toContainText("Hint a: heading: Targets");
  await page.keyboard.press("?");
  const reference = page.locator(".lf-command-reference");
  // The reference is a listbox, so each section is a group its heading names.
  await expect(
    reference.getByRole("group", { name: "In Select mode", exact: true }).first(),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(reference).toBeHidden();
  await expect(hints).toHaveCount(3); // help was a layer over the picker, not its end
  await page.keyboard.type(await hintCodeAt(page, "#prose"));

  expect(await selectionText(page)).toBe("");
  await expect(live).toContainText("Chosen paragraph: A paragraph with enough words");
  await expect(hints).toHaveCount(0);
  const field = page.locator(BOX);
  await expect(field).toBeFocused();

  // Text entry owns letters. Tab extends the same response surface; Escape restores
  // the same draft.
  await page.keyboard.press("s");
  await expect(field).toHaveJSProperty("value", "s");
  await writeField(field, "Keep this draft");
  await page.keyboard.press("Tab");
  await expect(page.locator(`${COMMENT_BOX} [data-lf-emoji="👍"]`)).toBeFocused();
  await expect(field).toBeVisible();
  await putPreviewAway(page);
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", "Keep this draft");
  expect(await draftMark(page)).toBe("prose");
  expect(await pendingText(page)).toBe("");
  await page.keyboard.press("Escape");
  await expect(field).toBeHidden();
});

test("a hint opens its target's own draft and leaves another's words with it", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(TARGETS_PAGE)).url);
  const field = page.locator(BOX);
  const heading = page.locator("h1");
  await heading.click({ modifiers: ["Alt"] });
  await expect(field).toBeFocused();
  await writeField(field, "Words about the heading.");
  await blurActive(page);

  await page.keyboard.press("s");
  await expect(hintsOf(page)).toHaveCount(3);
  await page.keyboard.type(await hintCodeAt(page, "#prose"));
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", "");
  expect(await draftMark(page)).toBe("prose");
  await page.keyboard.press("Escape");
  await heading.click({ modifiers: ["Alt"] });
  await expect(field).toHaveJSProperty("value", "Words about the heading.");
});

test("a chosen target's comment box takes Escape in a layer with no reactions", async ({
  page,
  serve,
}) => {
  const served = await serve(TARGETS_PAGE, {
    files: {
      "page/registry.json": JSON.stringify({ $reactions: { emoji: [] } }),
    },
  });
  await openPage(page, served.url);
  await page.keyboard.press("s");
  await page.keyboard.type(
    (await hintsOf(page).nth(1).getAttribute("data-lf-hint-code"))!,
  );
  const bar = page.locator(COMMENT_BOX);
  const field = page.locator(BOX);
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute("aria-label", /^Respond to /);
  await expect(bar.locator("[data-lf-emoji]")).toHaveCount(0);
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute(
    "aria-keyshortcuts",
    "Enter Meta+Enter Control+Enter",
  );
  await page.keyboard.press("Escape");
  await expect(field).toBeHidden();
});

// Sixty figures beside a heading: more targets than letters, so the tail of the hint
// alphabet branches into two-key hints.
const DENSE_TARGETS_PAGE = leafPage(
  "dense visual targets",
  '<h1 id="title">Visual targets</h1><div class="visual-grid">' +
    Array.from(
      { length: 60 },
      (_, i) =>
        `<figure id="visual-${i}" aria-label="Visual ${i}"><svg viewBox="0 0 32 18" ` +
        'width="32" height="18" aria-hidden="true"><rect x="1" y="1" width="30" ' +
        'height="16" fill="none" stroke="currentColor"></rect></svg></figure>',
    ).join("") +
    "</div>",
  {
    head: `<style>
.visual-grid { display: grid; grid-template-columns: repeat(10, 44px); gap: 12px; }
.visual-grid figure { margin: 0; width: 32px; height: 18px; }
</style>`,
  },
);

test("a dense map keeps one-key hints, branches only its tail, and ends at its way out", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(DENSE_TARGETS_PAGE)).url);
  const hints = hintsOf(page);
  const field = page.locator(BOX);

  await test.step("Escape takes back a letter, and the ✕ ends the picker at once", async () => {
    await page.keyboard.press("s");
    await expect(hints).toHaveCount(61); // heading plus sixty atomic figures
    const close = modeExit(page);
    await expect(close).toHaveAttribute("aria-label", /./);
    const first = (await codes(page)).find((code) => code.length === 2)![0]!;
    await page.keyboard.press(first);
    await expect(close).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(hints).toHaveCount(61);
    await page.keyboard.press(first);
    await close.click();
    await expect(hints).toHaveCount(0);
  });

  await test.step("a two-key tail hint comments on its figure", async () => {
    await page.keyboard.press("s");
    await expect(hints).toHaveCount(61);
    const all = await codes(page);
    expect(all.some((code) => code.length === 1)).toBe(true);
    expect(Math.max(...all.map((code) => code.length))).toBe(2);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(page.locator(".lf-live")).toContainText("figure: Visual 0");

    // A typed letter hides the chips it rules out and moves none
    // (readings/key-badges/hints.js), so the narrowed map is the chips still shown.
    const held = await codes(page, true);
    const last = all.at(-1)!;
    await page.keyboard.press(last[0]!);
    await expect(page.locator(`${HINT}:visible`)).toHaveCount(
      held.filter((code) => code.startsWith(last[0]!)).length,
    );
    await page.keyboard.press(last[1]!);
    await expect(hints).toHaveCount(0);
    await expect(field).toBeFocused();
    const figure = await readEdges(page.locator("#visual-59").first());
    const bar = await readEdges(page.locator(COMMENT_BOX).first());
    expect(Math.abs(bar.top - figure.top)).toBeLessThan(100);
    await page.keyboard.press("Escape");
    await expect(field).toBeHidden();

    await page.keyboard.press("s");
    await page.keyboard.type(last);
    await expect(field).toBeFocused();
    await expect(page.locator(DRAFT)).toBeVisible();
  });
});

test("nested targets' hints read as an outline and follow their targets", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "nested targets",
      '<section id="outer"><p id="inner">The child fills its parent.</p></section>',
      {
        head: "<style>section { padding-bottom: 5rem; } section, p { margin: 0; }</style>",
      },
    ),
  );
  await openPage(page, served.url);
  await page.keyboard.press("s");
  const hints = hintsOf(page);
  await expect(hints).toHaveCount(2);

  await test.step("the child's chip stands right of its container's, both outside", async () => {
    const outer = await readEdges(page.locator("#outer").first());
    const inner = await readEdges(page.locator("#inner").first());
    const boxes = await hints.evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().toJSON() as DOMRect),
    );
    const [first, second] = [boxes[0]!, boxes[1]!];
    expect(Math.abs(outer.left - inner.left)).toBeLessThan(0.5);
    for (const box of boxes) expect(box.right).toBeLessThanOrEqual(outer.left);
    expect(second.left).toBeGreaterThanOrEqual(first.left + 8);
    expect(rectsMeet(first, second)).toBe(false);
  });

  await test.step("a chip keeps its offset when layout moves its target", async () => {
    // Moving the chrome makes the map read the page again and code its members by
    // position, so once #inner stands left of #outer the letter `s` names #outer. The
    // chip node stays #inner's, so hold it rather than its letter.
    const chip = (await page
      .locator(`${HINT}[data-lf-hint-code="s"]`)
      .elementHandle())!;
    const read = () =>
      chip.evaluate((node) => {
        const left = node.getBoundingClientRect().left;
        const target = document.querySelector("#inner")!.getBoundingClientRect().left;
        return { left: Math.round(left), step: Math.round(left - target) };
      });
    const before = await read();
    // Break the containment and ask for a frame, without scrolling or resizing the window.
    await page.evaluate(() => {
      document.querySelector<HTMLElement>("#inner")!.style.marginLeft = "-60px";
      document.querySelector<HTMLElement>(".lf-fp-row")!.style.height = "80px";
    });
    await page.waitForFunction(
      ([node, left]) =>
        node.isConnected && Math.round(node.getBoundingClientRect().left) === left - 60,
      [chip, before.left] as const,
    );
    expect((await read()).step).toBe(before.step);
  });
});

test("targets that share one box take one hint, for the innermost", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "identical nested targets",
      '<section id="outer"><div id="inner">One visible box.</div></section>',
      { head: "<style>section, div { margin: 0; }</style>" },
    ),
  );
  await openPage(page, served.url);
  const [outer, inner] = [
    await readEdges(page.locator("#outer").first()),
    await readEdges(page.locator("#inner").first()),
  ];
  for (const edge of ["left", "top", "right", "bottom"] as const)
    expect(Math.abs(outer[edge] - inner[edge]), edge).toBeLessThan(0.5);

  await page.keyboard.press("s");
  await expect(hintsOf(page)).toHaveCount(1);
  await page.keyboard.type((await codes(page))[0]!);
  await expect(page.locator(BOX)).toBeFocused();
  await expect(page.locator(DRAFT)).toBeVisible();
  expect(await draftMark(page)).toBe("inner");
});

test("a disclosure's contents take hints only while it is open", async ({
  page,
  serve,
}) => {
  const inside = Array.from(
    { length: 30 },
    (_, i) => `<span id="inside-${i}">${i}</span>`,
  ).join("");
  const served = await serve(
    leafPage(
      "disclosed targets",
      `<h1 id="title">Visible targets</h1>
<details id="evidence">
  <summary>Supporting evidence</summary>
  <div class="target-grid">${inside}</div>
</details>`,
      {
        head: `<style>
.target-grid { display: grid; grid-template-columns: repeat(10, 2rem); gap: 4px; }
.target-grid span { display: block; }
</style>`,
      },
    ),
  );
  await openPage(page, served.url);
  const hints = hintsOf(page);
  const summary = page.locator("#evidence > summary");
  await page.keyboard.press("s");
  await expect(hints).toHaveCount(2); // heading and disclosure
  await page.keyboard.press("Escape");
  await summary.click();
  await page.keyboard.press("s");
  await expect(hints).toHaveCount(32);

  const held = await codes(page, true);
  const tail = held.find((code) => code.length > 1)!;
  await page.keyboard.press(tail[0]!);
  await expect(page.locator(`${HINT}:visible`)).toHaveCount(
    held.filter((code) => code.startsWith(tail[0]!)).length,
  );
  const continued = page.locator(
    `${HINT}[data-lf-hint-code="${tail}"] .lf-binding-sequence`,
  );
  expect(
    await continued
      .locator("kbd")
      .evaluateAll((keys) =>
        keys.map((key) => [key.textContent, key.dataset["lfSequenceStepState"]]),
      ),
  ).toEqual([
    [tail[0], "pressed"],
    [tail[1], "neutral"],
  ]);
  await expect(continued).toHaveCSS("gap", "1px");
  await summary.click();
  await expect(hints).toHaveCount(0);
});

for (const route of ["keyboard", "touch"] as const) {
  test(`choosing a diagram's node comments on that node (${route})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "diagram parts",
        '<h1 id="t">Request path</h1><lf-diagram id="flow"><pre>\ngraph LR\n' +
          "  S[Start request] --> H[Handle request] --> U[Result]\n</pre></lf-diagram>",
      ),
    );
    const touch = route === "touch";
    const page = await openPage(await browser.newPage({ hasTouch: touch }), served.url);
    const start = page.locator('#flow [data-id="S"]');
    if (touch) {
      await (await panelControl(page, "command:select.mode.open")).tap();
      await start.tap();
    } else {
      await page.keyboard.press("s");
      await expect(hintsOf(page).first()).toBeVisible();
      await page.keyboard.type(await hintCodeAt(page, '#flow [data-id="S"]'));
    }

    await expect(page.locator(COMMENT_BOX)).toBeVisible();
    await expect(page.locator(BOX)).toBeFocused();
    await expect(start.locator('[data-lf-mark~="action"]')).toHaveCount(0);
    await expect(page.locator(DRAFT)).toBeVisible();
    await expect(page.locator("#lf-anchored-comment-box-quote")).toHaveText(
      "§ diagram · Start request",
    );
    // The draft's contour stands on the node's frame, not on the diagram.
    await expect(start.locator('[data-lf-mark~="pending"]')).toHaveCount(1);
    await expect(page.locator("#flow")).not.toHaveAttribute("data-lf-mark");
    expect(await selectionText(page)).toBe("");
    await writeField(page.locator(BOX), "Explain this shape.");
    const submit = page.locator(`${COMMENT_BOX} .lf-compose-submit`);
    await sending(page, "the selected shape comment", () =>
      touch ? submit.tap() : submit.click(),
    );
    expect(
      (await served.readEvents())
        .filter((event) => event.kind === "comment")
        .map((event) => event["anchor"]),
    ).toMatchObject([{ element: "flow", part: "node:S" }]);
  });
}

// The scroll a replaced scene restores ends without a `scrollend`, and the map holds
// its membership for a scroll's length. A hidden target drops from the paint either way;
// the targets that came say whether the map was read again, while the survivors keep the
// letters the user has read.
test("a scroll that sends no scrollend still refreshes the hints", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(TARGETS_PAGE)).url);
  const hints = hintsOf(page);
  await page.keyboard.press("s");
  await expect(hints).toHaveCount(3);
  expect(await codes(page)).toEqual(["a", "s", "d"]);

  // A letter the map doesn't hold is reported and costs the user nothing else.
  await page.keyboard.press("q");
  await expect(page.locator(".lf-live")).toHaveText(
    "No q shortcut here. The current hints are unchanged.",
  );
  await expect(hints).toHaveCount(3);
  await expect(page.locator(BOX)).toBeHidden();

  await page.evaluate(() => {
    const heading = document.querySelector<HTMLElement>("#t")!;
    heading.style.display = "none";
    heading.insertAdjacentHTML("afterend", '<p id="c1">Came.</p><p id="c2">Too.</p>');
    document.dispatchEvent(new Event("scroll"));
  });
  await expect(hints).toHaveCount(4);
  expect((await codes(page)).slice(2)).toEqual(["s", "d"]);

  await page.keyboard.press("Escape");
  await expect(hints).toHaveCount(0);
  await resized(page, 400, 900);
  await page.keyboard.press("s");
  await expect(hints).not.toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(hints).toHaveCount(0);
});

test("a target an opaque sheet covers takes no hint", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "a target behind a sheet",
      `<h1 id="head">Covered</h1>
<p id="hidden">Completely behind the sheet.</p>
<div id="sheet">An opaque page sheet.</div>`,
      {
        head: `<style>
  #hidden { position: relative; margin: 0; height: 4rem; }
  #sheet { position: absolute; left: 0; top: 6rem; width: 100vw; height: 10rem;
    background: white; z-index: 5; }
</style>`,
      },
    ),
  );
  await openPage(page, served.url);
  await page.keyboard.press("s");
  await expect(hintsOf(page).first()).toBeVisible();

  // The premise: the paragraph keeps its whole rectangle and the sheet answers for
  // every point of it.
  const covered = await page.evaluate(() => {
    const box = document.querySelector("#hidden")!.getBoundingClientRect();
    const at = (x: number, y: number) => document.elementFromPoint(x, y)?.id;
    return {
      drawn: box.height > 0,
      corner: at(box.left + 1, box.top + 1),
      middle: at((box.left + box.right) / 2, (box.top + box.bottom) / 2),
    };
  });
  expect(covered).toEqual({ drawn: true, corner: "sheet", middle: "sheet" });
  // The heading and the sheet itself; not the paragraph behind it.
  await expect(hintsOf(page)).toHaveCount(2);
});

test("a target with no box of its own takes a hint where its children paint", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "a boxless target",
      `<h1 id="head">Split</h1>
<div id="split" style="display: contents">
  <p id="one">First run of the split target.</p>
  <p id="two">Second run of the split target.</p>
</div>`,
      {
        // The split runs need ordinary block flow. In the column grid, they become
        // separate items and the wrapper can sort before the heading.
        layout: null,
        head: "<style>#one, #two { margin: 0; } #two { margin-top: 14rem; }</style>",
      },
    ),
  );
  await openPage(page, served.url);
  await page.keyboard.press("s");
  const hints = hintsOf(page);
  await expect(hints.first()).toBeVisible();

  // The premise: the wrapper paints nothing of its own between its two runs.
  expect(
    await page.evaluate(() => {
      const [one, two] = ["#one", "#two"].map((id) =>
        document.querySelector(id)!.getBoundingClientRect(),
      );
      const at = document.elementFromPoint(one!.left + 1, (one!.top + two!.bottom) / 2);
      return document.querySelector("#split")!.contains(at);
    }),
  ).toBe(false);

  // The heading, the wrapper, and each of its two runs.
  await expect(hints).toHaveCount(4);
  const live = page.locator(".lf-live");
  await page.keyboard.press("Tab");
  await expect(live).toContainText("heading: Split");
  await page.keyboard.press("Tab");
  // The one target whose words span both runs is the wrapper, not either run.
  await expect(live).toContainText("div: First run of the split target. Second run");
});

test("scrolling the hints measures no target inside a closed disclosure", async ({
  page,
  serve,
}) => {
  const hidden = Array.from(
    { length: 1000 },
    (_, i) => `<span id="hidden-${i}">${i}</span>`,
  ).join("");
  const served = await serve(
    leafPage(
      "hidden hint targets",
      `<h1 id="title">Visible targets</h1>
<div id="contents" style="display: contents"><p>A boxless visible target.</p></div>
<details id="evidence"><summary>Hidden targets</summary>${hidden}</details>
<div style="height: 1200px" aria-hidden="true"></div>`,
    ),
  );
  await openPage(page, served.url);
  await page.keyboard.press("s");
  await expect(hintsOf(page)).toHaveCount(3);

  const reads = await page.evaluateHandle(() => {
    // Each hidden read's stack names the caller in the failure message.
    Error.stackTraceLimit = 40;
    const counted = { hidden: 0, all: 0, stacks: [] as string[] };
    const read = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      counted.all += 1;
      if (this.id.startsWith("hidden-")) {
        counted.hidden += 1;
        counted.stacks.push(`${this.id}\n${new Error().stack}`);
      }
      return read.call(this);
    };
    document.scrollingElement!.scrollTo({ top: 600, behavior: "smooth" });
    return counted;
  });
  // The membership refresh runs in the passes after the scroll rests, so the count is
  // read once those have run, not at the scroll's end.
  await page.waitForFunction(() => scrollY > 0);
  await scrollSettled(page);
  await rendered(page);
  // The reader's place is read at the summary, whose next sibling the disclosure hides.
  await page.locator("#evidence").evaluate((el) => {
    scrollTo(0, scrollY + el.getBoundingClientRect().top);
  });
  await scrollSettled(page);
  await rendered(page);
  const counted = await reads.jsonValue();
  expect(counted.all).toBeGreaterThan(0);
  expect(counted.hidden, counted.stacks.join("\n----\n")).toBe(0);
});

test("a partly clipped target keeps its hint in sight", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "clipped targets",
      `<div style="height: 300px" aria-hidden="true"></div>
<p id="edge">This passage begins beyond the window's edge.</p>
<div style="height: 1200px" aria-hidden="true"></div>
<figure id="edge-visual"><svg viewBox="0 0 120 60" width="120" height="60"
  role="img" aria-label="Edge visual"><rect width="120" height="60"></rect></svg></figure>
<div style="height: 1200px" aria-hidden="true"></div>`,
    ),
  );
  await openPage(page, served.url);
  const hints = hintsOf(page);
  /** Scroll until the passage's first line, or the figure, starts at `top`. */
  const startAt = (selector: string, top: number) =>
    page.evaluate(
      ([sel, goal]) => {
        const node = document.querySelector(sel)!;
        const range = document.createRange();
        range.selectNodeContents(node.localName === "p" ? node.firstChild! : node);
        const from = node.localName === "p" ? range : node;
        document.scrollingElement!.scrollTop += from.getBoundingClientRect().top - goal;
      },
      [selector, top] as const,
    );

  await test.step("a passage at the window's head", async () => {
    await startAt("#edge", -5);
    await page.keyboard.press("s");
    await expect(hints).toHaveCount(1);
    expect((await readEdges(page.locator(HINT).first())).top).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Escape");
  });

  await test.step("a passage at the panel's row", async () => {
    await startAt(
      "#edge",
      (await readEdges(page.locator(".lf-fp-row").first())).top - 5,
    );
    await page.keyboard.press("s");
    await expect(hints).toHaveCount(1);
    expect((await readEdges(page.locator(HINT).first())).bottom).toBeLessThanOrEqual(
      (await readEdges(page.locator(".lf-fp-row").first())).top,
    );
    await page.keyboard.press("Escape");
  });

  await test.step("a visual at the window's head", async () => {
    await startAt("#edge-visual", -8);
    await page.keyboard.press("s");
    await expect(hints).toHaveCount(1);
    expect((await readEdges(page.locator(HINT).first())).top).toBeGreaterThanOrEqual(0);
  });
});
