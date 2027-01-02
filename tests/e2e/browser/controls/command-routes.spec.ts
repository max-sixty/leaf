/** A widget's keys, end to end: where they work, what a nearer or outer scope keeps,
 *  an unavailable command and its sibling, a question's answers by digit, and the targets
 *  offered native controls get. */
import type * as ControlsCommandRoutes from "../../../in_page/controls_command_routes.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  availableCommands,
  expectKeyFaces,
  openPage,
  rendered,
} from "../../harness/waits.ts";
import { pageWidgets, widgetFixture } from "../../harness/widget-fixture.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { goToAddress } from "../navigation/helpers.ts";

test.use({ watchShifts: false });

const controlsCommandRoutes = inPage<typeof ControlsCommandRoutes>(
  "tests/in_page/controls_command_routes.js",
);

const KEYBOARD_HINT_REGISTRY = {
  "lf-keyboard-probe": {
    description: "Exercises declared keyboard commands and their controls.",
    attributes: {
      properties: {},
      required: ["id"],
    },
    content: "empty",
    verbs: {
      settle: {
        detail: {
          properties: { answer: { type: "string", enum: ["yes", "no"] } },
          required: ["answer"],
        },
        unit: "widget",
      },
    },
    question: "settle",
  },
};

/** Files that serve `lf-keyboard-probe` as the widget fixture named `fixture`. */
const probe = (fixture: string) => ({
  files: pageWidgets(KEYBOARD_HINT_REGISTRY, {
    "lf-keyboard-probe.js": widgetFixture(fixture),
  }),
});
const ACTION_QUESTION =
  '<h1>Explicit bindings</h1><lf-group id="question" label="Which action?">' +
  '<h2 id="question-h">Which action?</h2>' +
  '<lf-keyboard-probe id="probe"></lf-keyboard-probe></lf-group>';

for (const touch of [false, true]) {
  test(`native disclosure inherits the offered control target (${touch ? "touch" : "mouse"})`, async ({
    browser,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Native disclosure",
        `<h1>Comparison</h1>
<details id="comparison"><p>Inspection controls.</p></details>
<details id="wrapped-comparison" style="width: 160px"><p>Wrapped controls.</p></details>`,
      ),
    );
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: touch,
    });
    try {
      const page = await openPage(await context.newPage(), served.url);
      // Each disclosure's summary is the page script's own, offered as a widget's is.
      await controlsCommandRoutes.call(
        "offerSummary",
        page.locator("#comparison"),
        "inspect",
        "Inspect comparison",
      );
      await controlsCommandRoutes.call(
        "offerSummary",
        page.locator("#wrapped-comparison"),
        "wrapped-inspect",
        "A long disclosure label that wraps across several lines",
      );

      for (const [controlId, detailId] of [
        ["inspect", "comparison"],
        ["wrapped-inspect", "wrapped-comparison"],
      ] as const) {
        const control = page.locator(`#${controlId}`);
        const detail = page.locator(`#${detailId}`);
        const before = await control.boundingBox();
        expect(before).not.toBeNull();
        const floor = touch ? 44 : 24;
        expect(Math.min(before!.width, before!.height)).toBeGreaterThanOrEqual(
          floor - 0.5,
        );
        const labelRoom = await control.evaluate((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          const box = node.getBoundingClientRect();
          const text = range.getBoundingClientRect();
          return {
            above: text.top - box.top,
            below: box.bottom - text.bottom,
            display: getComputedStyle(node).display,
          };
        });
        expect(Math.abs(labelRoom.above - labelRoom.below)).toBeLessThanOrEqual(2);
        expect(labelRoom.display).toBe("list-item");

        if (touch) await control.tap();
        else await control.click();
        await expect(detail).toHaveAttribute("open", "");
        expect(await control.boundingBox()).toEqual(before);

        await control.press("Space");
        await expect(detail).not.toHaveAttribute("open", "");
        expect(await control.boundingBox()).toEqual(before);

        await control.press("Enter");
        await expect(detail).toHaveAttribute("open", "");
        expect(await control.boundingBox()).toEqual(before);
      }
    } finally {
      await context.close();
    }
  });
}

test("offered native targets keep their navigation meaning", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Native routes",
      `<h1>Comparison</h1>
<details id="comparison"><p>Inspection controls.</p></details>
<p id="destination">Destination evidence.</p>`,
    ),
  );
  await openPage(page, served.url);
  await controlsCommandRoutes.call(
    "offerSummary",
    page.locator("#comparison"),
    "inspect",
    "Inspect comparison",
  );
  await controlsCommandRoutes.call(
    "offerLink",
    page.locator("main"),
    "evidence",
    "Evidence",
    "#destination",
  );

  const summary = page.locator("#inspect");
  await goToAddress(page, "Fold", "inspect");
  await expect(summary).toBeFocused();
  await expect(page.locator("#comparison")).toHaveAttribute("open", "");
  await page.keyboard.press("Enter");
  await expect(page.locator("#comparison")).not.toHaveAttribute("open", "");
  await goToAddress(page, "Link", "evidence");
  await expect(page).toHaveURL(/#destination$/);
});

for (const annotationMode of ["overlay", "page"] as const) {
  test(`a widget's keys work where its scope stands (${annotationMode})`, async ({
    page,
    serve,
  }) => {
    let source = leafPage(
      "standalone widget commands",
      '<h1>Standalone command</h1><button id="outside">Outside</button>' +
        '<lf-keyboard-probe id="probe" settled></lf-keyboard-probe>',
    );
    if (annotationMode === "page") {
      source = source.replace("<body>", '<body data-annotations="page">');
    }
    const served = await serve(source, probe("command-apply-probe"));
    await openPage(page, served.url);

    await expect(page.locator(".lf-margin-projection")).toHaveCount(
      annotationMode === "overlay" ? 1 : 0,
    );
    await controlsCommandRoutes.call("giveOuterDigit", page.locator("main"));

    const widget = page.locator("#probe");
    const result = widget.locator("output");
    const badge = widget.locator("kbd");
    await page.locator("#outside").focus();
    await expect(page.locator("#outside")).toBeFocused();
    await rendered(page);
    await expect(badge).toBeHidden();
    await page.keyboard.press("1");
    await controlsCommandRoutes.waitFor("outerRuns", page);

    await page.keyboard.press("Tab");
    await expect(
      widget.getByRole("button", { name: "Apply", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("1");
    await expect(result).toHaveText("1");
    await expect(badge).toBeVisible();
    await expectKeyFaces(badge, "1");

    // The outer command the widget's own `1` takes doesn't work here, so `?` omits it.
    await page.keyboard.press("?");
    await expect(page.locator(".lf-command-reference")).toBeVisible();
    await expect(
      page.locator('.lf-command-reference-command[data-lf-command="probe.outer"]'),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.keyboard.press("Tab");
    const editor = widget.getByRole("textbox", { name: "Practice note" });
    await expect(editor).toBeFocused();
    await page.keyboard.type("1x");
    await expect(editor).toHaveValue("1x");
    await expect(result).toHaveText("1");
    await expect(badge).toBeHidden();

    await page.locator("#outside").focus();
    await rendered(page);
    await expect(badge).toBeHidden();
    expect(await controlsCommandRoutes.call("outerRuns", page)).toBe(1);
  });
}

test("a question's answer works by its digit while its command runs", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "command hints",
      '<h1>Command hints</h1><button id="outside">Outside the widget</button>' +
        '<lf-group id="question" label="Apply the operation?"><h2 id="question-h">Apply the operation?</h2>' +
        '<lf-keyboard-probe id="probe"></lf-keyboard-probe></lf-group>',
    ),
    probe("command-apply-probe"),
  );
  await openPage(page, served.url);

  const widget = page.locator("#probe");
  const badge = widget.locator("kbd");
  const result = widget.locator("output");
  const action = widget.getByRole("button", { name: "Apply", exact: true });

  // A badge reveal must leave both the labeled control and its neighbors fixed.
  const controlBoxes = () =>
    widget.locator("button, input").evaluateAll((nodes) =>
      nodes.slice(0, 2).map((node) => {
        const b = node.getBoundingClientRect();
        return [b.x, b.y, b.width, b.height] as const;
      }),
    );

  await page.locator("#outside").focus();
  await rendered(page);
  await expect(badge).toBeHidden();
  const unfocusedBoxes = await controlBoxes();
  await page.keyboard.press("1");
  await rendered(page);
  await expect(result).toHaveText("0");

  await page.keyboard.press("q");
  await expect(page.locator("#question")).toBeFocused();
  await expectKeyFaces(badge, "1");
  await expect(badge).toBeVisible();
  expect(await controlBoxes()).toEqual(unfocusedBoxes);
  await page.keyboard.press("1");
  await expect(result).toHaveText("1");

  await page.keyboard.press("Tab");
  await expect(action).toBeFocused();
  await expect(badge).toBeVisible();
  expect(
    new Set((await action.getAttribute("aria-keyshortcuts"))?.split(/\s+/) ?? []),
  ).toEqual(new Set(["1"]));
  await page.keyboard.press("1");
  await expect(result).toHaveText("2");

  await page.keyboard.press("Tab");
  const editor = widget.getByRole("textbox", { name: "Practice note" });
  await expect(editor).toBeFocused();
  await page.keyboard.type("1");
  await expect(editor).toHaveValue("1");
  await expect(result).toHaveText("2");
  await expect(badge).toBeHidden();
  expect(await controlBoxes()).toEqual(unfocusedBoxes);

  for (const toggle of ["Toggle disabled", "Toggle availability"] as const) {
    await widget.getByRole("button", { name: toggle }).click();
    await rendered(page);
    if (toggle === "Toggle disabled") await expect(action).toBeDisabled();
    else await expect(action).toBeEnabled();
    await expect(badge).toBeHidden();
    await page.keyboard.press("1");
    await rendered(page);
    await expect(result).toHaveText("2");
    await widget.getByRole("button", { name: toggle }).click();
    await expect(badge).toBeVisible();
  }

  await expectKeyFaces(badge, "1");
  await page.keyboard.press("1");
  await expect(result).toHaveText("3");
  await page.keyboard.press("q");
  await expect(
    widget.getByRole("button", { name: "Quiet action applied" }),
  ).toBeVisible();

  await page.locator("#outside").focus();
  await rendered(page);
  await expect(badge).toBeHidden();
  await page.keyboard.press("1");
  await rendered(page);
  await expect(result).toHaveText("3");
  expect(await controlBoxes()).toEqual(unfocusedBoxes);

  const box = (await action.boundingBox())!;
  await page.mouse.click(box.x + 1, box.y + box.height / 2);
  await expect(result).toHaveText("4");
  await page.keyboard.press("Enter");
  await expect(result).toHaveText("5");
  await page.keyboard.press("Space");
  await expect(result).toHaveText("6");
});

test("an unavailable command keeps its key beside an enabled sibling", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "disabled command routes",
      "<h1>Command routes</h1><section><h2>Apply an action</h2>" +
        '<lf-keyboard-probe id="probe" settled></lf-keyboard-probe></section>',
    ),
    probe("command-sibling-probe"),
  );
  await openPage(page, served.url);

  await controlsCommandRoutes.call("giveOuterDigit", page.locator("section"));
  const first = page.getByRole("button", { name: "First action" });
  const second = page.getByRole("button", { name: "Second action" });
  const result = page.locator("#probe output");

  await second.focus();
  await rendered(page);
  await expect(first).toBeDisabled();
  await expect(page.locator("#probe .first-badge")).toBeHidden();
  await expectKeyFaces(page.locator("#probe .second-badge"), "2");
  await expect(second).toHaveAttribute("aria-keyshortcuts", "2");

  const offered = await availableCommands(page);
  expect(offered["probe.second"]).toEqual(["2"]);
  expect(offered["probe.first"]).toBeUndefined();
  expect(offered["probe.outer"]).toBeUndefined();

  await page.keyboard.press("1");
  await page.keyboard.press("2");
  await expect(result).toHaveText("Second applied");
  expect(await controlsCommandRoutes.call("outerRuns", page)).toBe(0);

  await page.keyboard.press("?");
  const reference = page.locator(".lf-command-reference");
  await expect(
    reference.locator('.lf-command-reference-command[data-lf-command="probe.second"]'),
  ).toHaveCount(1);
  await expect(
    reference.locator(
      '.lf-command-reference-command:is([data-lf-command="probe.first"], ' +
        '[data-lf-command="probe.outer"])',
    ),
  ).toHaveCount(0);
});

test("a key pressed on one of several boxes drawn alike acts on that box alone", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("row keys", '<lf-keyboard-probe id="probe" settled></lf-keyboard-probe>'),
    probe("row-keys-probe"),
  );
  await openPage(page, served.url);
  const boxes = page.locator("#probe button");

  await boxes.nth(1).focus();
  await rendered(page);
  await page.keyboard.press("ArrowRight");
  await expect(boxes).toHaveText(["a at 0", "b at 1", "c at 0"]);
  // The box keeps its focus and its keys as the one before it goes.
  await boxes.nth(0).dispatchEvent("click");
  await expect(boxes).toHaveText(["b at 1", "c at 0"]);
  await expect(boxes.nth(0)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(boxes).toHaveText(["b at 2", "c at 0"]);
  await page.keyboard.press("Delete");
  await expect(boxes).toHaveText(["c at 0"]);
});

test(
  "a widget whose data names two rows alike keeps drawing, and each key acts on one",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "rows alike",
        '<lf-keyboard-probe id="probe" settled></lf-keyboard-probe>',
      ),
      probe("row-keys-forgotten"),
    );
    await openPage(page, served.url);
    const boxes = page.locator("#probe span[tabindex]");
    await expect(boxes).toHaveCount(10);

    await boxes.nth(1).focus();
    await page.keyboard.press("ArrowRight");
    await expect(boxes.nth(1)).toHaveText("Ann at 1");
    await expect(boxes.nth(0)).toHaveText("Ann at 0");

    // The second Ann has no command of her own, so her digit does nothing.
    await page.keyboard.press("4");
    await expect(page.locator("#probe output")).toHaveText("picked 3");
    await page.keyboard.press("2");
    await rendered(page);
    await expect(page.locator("#probe output")).toHaveText("picked 3");
    await page.keyboard.press("1");
    await expect(page.locator("#probe output")).toHaveText("picked 0");

    // The agent hears of it, by the widget it is in.
    await consumeBrowserErrors(
      page,
      '<lf-keyboard-probe id="probe"> failed: leaf: Picking a box declares box.pick-ann twice',
    );
  },
);

test("a question's answers take digits in order, beside the keys their widget gives", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("explicit context commands", ACTION_QUESTION),
    probe("command-answers-probe"),
  );
  await openPage(page, served.url);

  const result = page.locator("#probe output");
  await page.keyboard.press("q");
  await expect(page.locator("#question")).toBeFocused();
  expect((await availableCommands(page))["probe.action-1"]).toEqual(["1"]);

  await page.keyboard.press("9");
  await expect(result).toHaveText("Action 9 applied");
  await page.keyboard.press("F12");
  await rendered(page);
  await expect(result).toHaveText("Action 9 applied");

  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Action 1", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("F12");
  await expect(result).toHaveText("Action 12 applied");

  await page.keyboard.press("?");
  const unbound = page.locator(
    '.lf-command-reference [role=option][data-lf-command="probe.action-11"]',
  );
  await expect(unbound).toHaveCount(1);
  await expect(unbound).toContainText("Action 11");
  await unbound.click();
  await expect(result).toHaveText("Action 11 applied");

  await page.getByRole("button", { name: "Replace answers" }).click();
  await page.locator("#question").focus();
  await rendered(page);
  await page.keyboard.press("2");
  await rendered(page);
  await expect(result).toHaveText("Action 11 applied");
  await page.keyboard.press("1");
  await expect(result).toHaveText("Replacement applied");
  expect((await availableCommands(page))["probe.replacement"]).toEqual(["1"]);
});

test("an answer by Escape runs by its key in its widget and from the reference", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage("contextual escape", ACTION_QUESTION),
    probe("command-escape-probe"),
  );
  await openPage(page, served.url);

  const result = page.locator("#probe output");
  const button = page
    .locator("#probe")
    .getByRole("button", { name: "Apply operation", exact: true });
  await page.keyboard.press("q");
  await expect(page.locator("#question")).toBeFocused();
  expect((await availableCommands(page))["probe.escape"]).toEqual(["1"]);

  await page.keyboard.press("Tab");
  await expect(button).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(result).toHaveText("Applied 1");

  await page.keyboard.press("?");
  const referenceAction = page.locator(
    '.lf-command-reference [role=option][data-lf-command="probe.escape"]' +
      ".lf-command-reference-command",
  );
  await expect(referenceAction).toHaveCount(1);
  await referenceAction.click();
  await expect(result).toHaveText("Applied 2");
  await expect(button).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(result).toHaveText("Applied 3");
});
