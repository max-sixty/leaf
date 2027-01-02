/** What a comment captures of the words it is about: context enough to tell copies apart,
 *  never a live editor's own text, and code whose reach stop leaves it readable prose. */
import fs from "node:fs";
import path from "node:path";
import type { Locator } from "playwright/test";
import type * as PageWords from "../../../in_page/page_words.ts";
import {
  boxOf,
  openPanelThread,
  reviseSource,
  textField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import { exampleMediaDir } from "../../harness/session.ts";
import {
  openPage,
  rendered,
  select,
  sending,
  waitForRevision,
  wordBox,
} from "../../harness/waits.ts";
import { pageWidgets, widgetFixture } from "../../harness/widget-fixture.ts";
import {
  anchorsInPage,
  COMMENT_FIELD,
  lastComment,
  LINE_END,
  openSource,
  renderAim,
} from "./helpers.ts";

test.use({ watchShifts: false });

const pageWords = inPage<typeof PageWords>("tests/in_page/page_words.js");

const LENT_STOP = "data-lf-lent-reach-stop";

/** What a Design press on `control` captures. */
async function designTarget(control: Locator) {
  const target = await renderAim.call("designTarget", control);
  if (!target) throw new Error("Design mode reads no target there");
  return target;
}

/** The element and control name `target`'s anchor holds, which must be all it holds. */
function namesAlone(target: Awaited<ReturnType<typeof designTarget>>) {
  expect(target.bare).toBe(true);
  return [target.element, target.name];
}

test("selected words grow context until the exact span resolves", async ({
  page,
  serve,
}) => {
  // The words telling these copies apart stand far beyond any cap a capture could hold.
  const filler = "shared ".repeat(256);
  await openSource(
    page,
    serve,
    leafPage(
      "Repeated passages",
      '<h1>Runs</h1><section id="runs"><h2>Run log</h2>' +
        ["Alpha", "Beta", "Gamma"]
          .map(
            (name) =>
              `<article><h3>${name}</h3><p>${filler}passed ${filler}</p></article>`,
          )
          .join("") +
        "</section>",
    ),
  );
  const captured = await renderAim.call(
    "capturedWords",
    page.locator("#runs p").nth(1),
    "passed",
  );
  expect(captured.resolvesThere).toBe(true);
  expect(captured.prefix!.length).toBeGreaterThan(96);
});

test("a design capture never borrows a live editor's words", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Editing fences",
      '<h1>Review</h1><section id="controls">' +
        "<button>Save</button>" +
        '<div contenteditable="plaintext-only">Draft words</div>' +
        "<button>Save</button>" +
        '<div contenteditable="plaintext-only" role="textbox">Backup words</div>' +
        '<div contenteditable="true" aria-label="Equal editor">Alpha words</div>' +
        '<div contenteditable="true" aria-label="Equal editor">Beta words</div>' +
        "</section>",
    ),
  );
  await openPage(page, served.baseUrl);
  const editor = page.locator("#controls > div").first();
  await editor.click();
  await editor.press(LINE_END);
  await editor.pressSequentially(" plus my notes");
  const targets = [];
  for (const control of await page.locator("#controls > *").all())
    targets.push(await designTarget(control));
  for (const save of [targets[0]!, targets[2]!]) {
    expect(JSON.stringify(save.anchor)).not.toContain("my notes");
    if (!save.exact) expect(namesAlone(save)).toEqual(["controls", "Save"]);
  }
  for (const unnamed of [targets[1]!, targets[3]!])
    expect(namesAlone(unnamed)).toEqual(["controls", null]);
  for (const equal of [targets[4]!, targets[5]!]) {
    expect(namesAlone(equal)).toEqual(["controls", "Equal editor"]);
    expect(equal.exact).not.toBe(true);
  }
  // A selection the user draws still carries the words it holds.
  const { x, y, height } = await boxOf(editor);
  await select(page, [x + 2, y + height / 2], [x + 240, y + height / 2]);
  const field = page.locator(COMMENT_FIELD);
  await expect(field).toBeVisible();
  await writeField(field, "Keep this manually selected text.");
  await sending(page, "the edited native selection", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const event = await lastComment(served);
  expect(event.anchor.quote).toContain("plus my notes");
  expect(event["text"]).toBe("Keep this manually selected text.");
});

test("native editing cells are passage fences", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "Reading cells",
      '<h1>Review</h1><p id="cells">Before ' +
        '<span contenteditable="plaintext-only">Editable <em>inline</em> ' +
        '<span contenteditable="false">Readonly <b>island</b> ' +
        '<span contenteditable="true">Nested value</span> Endreadonly</span> Endedit</span> After ' +
        "<svg><text>Vector <tspan>words</tspan> here</text></svg></p>",
    ),
  );
  await openPage(page, served.baseUrl);
  const cells = page.locator("#cells");
  const phrases = {
    "Before Editable": false,
    "Editable inline": true,
    "inline Readonly": false,
    "Readonly island": true,
    "island Nested": false,
    "Nested value": true,
    "value Endreadonly": false,
    "Endreadonly Endedit": false,
    "Endedit After": false,
    "Vector words here": true,
  };
  expect(await renderAim.call("findsQuotes", cells, Object.keys(phrases))).toEqual(
    Object.values(phrases),
  );
  // The editable attribute changes the indexed reading even without a text change.
  await cells
    .locator("> span")
    .evaluate((el) => el.setAttribute("contenteditable", "false"));
  expect(await renderAim.call("findsQuotes", cells, ["Before Editable"])).toEqual([
    true,
  ]);
});

test("a selection across editing cells sends its quote without claiming a place", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Cross-cell selection",
      '<h1>Review</h1><p id="cross-cell">Before field ' +
        '<span contenteditable="true">Editor words</span> After field.</p>',
    ),
  );
  await openPage(page, served.baseUrl);
  const { x, y, width, height } = await boxOf(page.locator("#cross-cell"));
  await select(page, [x + 2, y + height / 2], [x + width - 2, y + height / 2]);
  const field = page.locator(COMMENT_FIELD);
  await expect(field).toBeVisible();
  const observed = (await anchorsInPage.call("selectedPassage", page))!;
  expect(observed.quote).toBe("Before field Editor words After field.");
  expect(observed.detached).toBe(true);
  const words = "Keep this entire selection in the comment.";
  await writeField(field, words);
  await sending(page, "the native cross-cell quotation", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const event = await lastComment(served);
  expect(event.anchor).toEqual(observed.anchor);
  expect(event["text"]).toBe(words);
  expect(await anchorsInPage.call("resolved", page, event.anchor)).toBeNull();
  await expect(await openPanelThread(page, event.id)).toContainText(words);
});

test(
  "a drag over two parts of a widget marks the words of both",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const [one, two] = [
      '<p id="d1">First opaque words.</p>',
      '<p id="d2">Second opaque words.</p>',
    ];
    const source = leafPage(
      "Widget parts",
      `<h1>Parts</h1><p id="lead">The lead stands outside.</p><lf-plain id="plain">${one}${two}</lf-plain>` +
        '<lf-rows id="rows"><p id="r1">Union Gas</p><p id="r2">Orchard Print</p></lf-rows>' +
        '<lf-group id="ask"><h2>Which one?</h2><lf-options id="picks">' +
        '<lf-option id="a"><strong>Drop it</strong> Editing continues.</lf-option>' +
        '<lf-option id="b"><strong>Keep it</strong> Costs memory.</lf-option></lf-options></lf-group>' +
        '<p id="wall">Painted <lf-suggestion id="swap"><lf-old>red</lf-old>' +
        "<lf-new>blue</lf-new></lf-suggestion> before opening.</p>",
    );
    const served = await serve(source, {
      files: pageWidgets(
        {
          "lf-plain": {
            description: "Draws its authored children and nothing of its own.",
            attributes: { properties: {}, required: ["id"] },
            content: "markup",
            example: '<lf-plain id="example"><p>Words.</p></lf-plain>',
          },
          "lf-rows": {
            description: "Draws a button after each authored child.",
            attributes: { properties: {}, required: ["id"] },
            content: "markup",
            example: '<lf-rows id="example"><p>Words.</p></lf-rows>',
          },
        },
        {
          "lf-plain.js": widgetFixture("authored-wrapper"),
          "lf-rows.js": widgetFixture("authored-wrapper").replace(
            "renderSource(h, h.props.children ?? [])",
            "$&.flatMap((row) => [row, h.button.children('Pay')])",
          ),
        },
      ),
    });
    await openPage(page, served.baseUrl);
    const drag = async (from: string, first: string, to: string, last: string) => {
      // A press on words already selected picks them up instead of selecting anew.
      await page.evaluate(() => getSelection()!.removeAllRanges());
      const start = await wordBox(page.locator(from), first);
      const end = await wordBox(page.locator(to), last);
      await select(
        page,
        [start.x + 1, start.y + start.height / 2],
        [end.right - 1, end.y + end.height / 2],
      );
      await rendered(page);
    };
    const marked = () =>
      page.evaluate(() =>
        [...(CSS.highlights.get("lf-mark") ?? [])]
          .map((range) => range.toString().trim())
          .filter(Boolean),
      );

    for (const [name, from, first, to, last, words] of [
      ["prose into a widget", "#lead", "outside", "#d1", "First", "outside. First"],
      ["one option into the next", "#a", "continues", "#b", "Keep", "continues. Keep"],
      [
        "over a suggestion",
        "#wall",
        "Painted",
        "#wall",
        "before",
        "Painted redblue before",
      ],
      [
        "over a button the widget draws",
        "#r1",
        "Gas",
        "#r2",
        "Orchard",
        "Gas Pay Orchard",
      ],
      ["within a suggestion's old words", "#wall", "red", "#wall", "red", "red"],
    ] as const)
      await test.step(name, async () => {
        await drag(from, first, to, last);
        const passage = (await anchorsInPage.call("selectedPassage", page))!;
        expect(passage.quote).toBe(words);
        expect(
          (await anchorsInPage.call("resolved", page, passage.anchor))?.exact,
        ).toBe(true);
      });

    await drag("#d1", "First", "#d2", "words.");
    await writeField(page.locator(COMMENT_FIELD), "Say both once.");
    await sending(page, "the comment on both parts", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    const { anchor } = await lastComment(served);
    expect(anchor).toEqual({
      element: "plain",
      quote: "First opaque words. Second opaque words.",
      prefix: "",
      suffix: "",
    });
    await expect.poll(marked).toEqual(["First opaque words.", "Second opaque words."]);

    await test.step("the parts change places", async () => {
      await served.publish(2, source.replace(one + two, two + one), "Swap the parts");
      await waitForRevision(page, 2);
      await expect.poll(marked).toEqual([]);
      expect(await anchorsInPage.call("resolved", page, anchor)).toMatchObject({
        element: "plain",
        passage: false,
      });
    });
  },
);

for (const authored of [null, "-1", "0"]) {
  test(`code's reach stop leaves selection and marks with their owners (tabindex ${authored})`, async ({
    page,
    serve,
  }) => {
    // Reachable code is prose. Only an authored working region owns its click, and Leaf
    // lends no stop over an authored tabindex.
    const source = leafPage(
      "Code reachability",
      '<h1>Review code</h1><section id="snippets">' +
        `<pre id="code"${authored === null ? "" : ` tabindex="${authored}"`}` +
        ' style="width:260px; white-space: pre"><code>alpha_function_name = ' +
        "compute_the_overly_long_value(first_argument, second_argument, third_argument)" +
        "</code></pre></section>",
    );
    const served = await serve(source);
    await openPage(page, served.baseUrl);
    const code = page.locator("#code");
    await expect(code).toHaveAttribute("tabindex", authored ?? "0");
    if (authored === null) await expect(code).toHaveAttribute(LENT_STOP, "");
    else await expect(code).not.toHaveAttribute(LENT_STOP, "");
    expect(await renderAim.call("isControl", code)).toBe(authored === "0");
    if (authored === null) {
      const heading = page.locator("h1");
      await page.keyboard.press("Escape");
      await heading.click();
      await page.keyboard.press("l");
      const { x, y } = await boxOf(code.locator("code"));
      await select(page, [x + 2, y + 8], [x + 130, y + 8]);
      const field = page.locator(COMMENT_FIELD);
      await expect(field).toBeVisible();
      expect(await page.evaluate(() => String(getSelection()))).toContain("alpha");
      await writeField(field, "Clarify this code.");
      await sending(page, "the selected code in Design", () =>
        page.keyboard.press("ControlOrMeta+Enter"),
      );
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await heading.click();
      await page.mouse.click(x + 32, y + 8);
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("Clarify this code.");
      const reply = textField(dialog, { name: "Reply" });
      await reply.click();
      await expect(reply).toBeFocused();
      await page.keyboard.press("Escape");
    }
    // A revision that takes the code out of the block returns the authored focus state.
    await reviseSource(served, source.replace(/<\/?code>/g, ""));
    await expect(code).not.toHaveAttribute(LENT_STOP, "");
    if (authored === null) await expect(code).not.toHaveAttribute("tabindex", "0");
    else await expect(code).toHaveAttribute("tabindex", authored);
  });
}

test("releasing a lent stop keeps another owner's tabindex", async ({
  page,
  serve,
}) => {
  const picture = "051bee487bfb5d13.png";
  const served = await serve(
    leafPage(
      "Reach ownership",
      `<h1>Review</h1><img id="figure" src="/media/${picture}" alt="A figure">`,
    ),
    {
      files: {
        [`media/${picture}`]: fs.readFileSync(path.join(exampleMediaDir(), picture)),
      },
    },
  );
  await openPage(page, served.baseUrl);
  const figure = page.locator("#figure");
  await expect(figure).toHaveAttribute(LENT_STOP, "");
  await figure.evaluate((el) => el.setAttribute("tabindex", "5"));
  await renderAim.call("releaseReachStop", figure);
  expect(
    await figure.evaluate(
      (el, lent) => [el.getAttribute("tabindex"), el.hasAttribute(lent)],
      LENT_STOP,
    ),
  ).toEqual(["5", false]);
});

test("a textarea's value never supplies design capture's context", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Native values",
      '<h1>Review fields</h1><section id="fields">' +
        '<p id="guidance">Stable surrounding field guidance.</p>' +
        "<textarea>Original draft words.</textarea>" +
        '<textarea aria-label="Notes">Other draft words.</textarea>' +
        "<button>Publish draft</button><p>Further stable guidance.</p></section>",
    ),
  );
  await openPage(page, served.baseUrl);
  const [unnamed, notes] = [0, 1].map((n) => page.locator("textarea").nth(n));
  const capture = async () => ({
    fields: [await designTarget(unnamed!), await designTarget(notes!)],
    says: [
      await pageWords.call("textUnder", unnamed!),
      await pageWords.call("textUnder", notes!),
    ].map((runs) => runs.join("")),
    button: (await designTarget(page.locator("#fields button"))).anchor,
    words: await pageWords.call("pageText", page),
  });
  const before = await capture();
  await unnamed!.fill("Changed live value.");
  await notes!.fill("Changed named value.");
  const after = await capture();
  expect(after).toEqual(before);
  expect(after.fields.map(namesAlone)).toEqual([
    ["fields", "textarea"],
    ["fields", "Notes"],
  ]);
  expect(after.fields.map(({ exact }) => Boolean(exact))).toEqual([false, false]);
  expect(after.says).toEqual(["", ""]);
  for (const words of [
    "Original draft words.",
    "Other draft words.",
    "Changed live value.",
    "Changed named value.",
  ]) {
    expect(after.words).not.toContain(words);
    for (const { label } of after.fields) expect(label).not.toContain(words);
  }
  await page.locator("h1").click();
  await page.keyboard.press("l");
  await unnamed!.click();
  const field = page.locator(COMMENT_FIELD);
  await expect(field).toBeFocused();
  await writeField(field, "Clarify this field.");
  await sending(page, "the anonymous native field", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  expect((await lastComment(served)).anchor).toEqual(after.fields[0]!.anchor);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await unnamed!.click();
  await expect(unnamed!).toBeFocused();
  await unnamed!.press(LINE_END);
  await unnamed!.pressSequentially(" still editable");
  await expect(unnamed!).toHaveValue("Changed live value. still editable");
});
