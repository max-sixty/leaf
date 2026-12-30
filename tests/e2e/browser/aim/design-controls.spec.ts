/** The page's own controls in Design mode: which target each names, how the picker
 *  announces and frames it, and that choosing one comments on it without working it. */
import type { Page } from "playwright/test";
import { boxOf, openPanelThread, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  expectDesignMode,
  openPage,
  sending,
  waitForRevision,
} from "../../harness/waits.ts";
import { rep } from "../widgets/helpers.ts";
import {
  anchorsInPage,
  chooseByKeyboard,
  COMMENT_BAR,
  COMMENT_FIELD,
  lastComment,
  LINE_END,
  openSource,
  releaseFocus,
  renderAim,
  SELECT_HINT,
  walkTargets,
} from "./helpers.ts";

test.use({ watchShifts: false });

const DRAFT = `${COMMENT_BAR}-draft`;
const QUOTE = `#${COMMENT_BAR.slice(1)}-quote`;
const chosenAs = (label: string) => `: ${label}. Enter choose target`;

// Each route once, with each role taking at least one of them.
for (const [role, route] of [
  ["slider", "direct"],
  ["button", "picker-pointer"],
  ["slider", "picker-keyboard"],
] as const) {
  test(`Design mode owns every platform control (${role}, ${route})`, async ({
    page,
    serve,
  }) => {
    // The slider has no widget tag or native element name to be selected by.
    await openSource(
      page,
      serve,
      leafPage(
        "design controls",
        '<h1>Controls</h1><section id="volume">' +
          (role === "slider"
            ? '<span role="slider" tabindex="0" aria-label="Volume" ' +
              'aria-valuemin="0" aria-valuemax="100" aria-valuenow="50">50</span>'
            : '<button aria-label="Volume">Adjust volume</button>') +
          "</section><details><summary>More controls</summary><p>Hidden</p></details>",
      ),
    );
    await page.keyboard.press("l");
    const control = page.getByRole(role, { name: "Volume" });
    await control.evaluate((el: HTMLElement) =>
      el.addEventListener("click", () => {
        el.dataset["activated"] = "yes";
      }),
    );
    if (route !== "direct") {
      await page.keyboard.press("s");
      await expect(page.locator(SELECT_HINT).first()).toBeVisible();
    }
    await control.hover();
    const inspect = page.locator(".lf-inspect-tag");
    await expect(inspect).toHaveText("Volume · section · volume");
    await page.keyboard.down("Alt");
    await expect(inspect).toHaveText("Volume · section · volume");
    await page.keyboard.up("Alt");
    if (route === "picker-keyboard") await chooseByKeyboard(page, "Volume ·");
    else await control.click();
    await expect(control).not.toHaveAttribute("data-activated", "yes");
    await expect(page.locator(SELECT_HINT)).toHaveCount(0);
    await expect(page.locator(QUOTE)).toContainText(
      "design · Volume · section · volume",
    );
    await page.keyboard.press("Escape");
    await expect(page.locator(DRAFT)).toBeHidden();

    // A control with no durable comment target still keeps its activation from the press,
    // and gives it to the keyboard.
    const disclosure = page.locator("main details");
    const summary = disclosure.locator("summary");
    await summary.click();
    await expect(disclosure).toHaveJSProperty("open", false);
    await expect(page.locator(DRAFT)).toBeHidden();
    await summary.focus();
    await page.keyboard.press("Enter");
    await expect(disclosure).toHaveJSProperty("open", true);
  });
}

test("a design part is a repeat only among its own owner's parts", async ({
  page,
  serve,
}) => {
  await openSource(
    page,
    serve,
    leafPage(
      "Own parts",
      '<section id="lone"><h2>Lone</h2><p>Words, then <button>Open</button>' +
        ' and more.</p><p id="held">A held item with <button>Open</button> of' +
        " its own.</p></section>" +
        '<section id="twins"><h2>Twins</h2><p>Words, then <button>Open</button>' +
        " and more.</p><p>Other words, then <button>Open</button> again.</p>" +
        "</section>",
    ),
  );
  await page.keyboard.press("l");
  const offers = await renderAim.call("designOffers", page);
  const told = offers
    .filter((offer) => offer.name === "Open")
    .map(({ element, label }) => [element, /after …| before /.test(label)]);
  expect(told).toEqual([
    ["lone", false],
    ["held", false],
    ["twins", true],
    ["twins", true],
  ]);
});

for (const generated of [false, true]) {
  test(`repeated control names keep context without inventing identity (${
    generated ? "generated, pointer" : "native, keyboard"
  })`, async ({ page, serve }) => {
    const control = generated ? "" : '<button aria-label="Delete row">Remove</button>';
    const served = await serve(
      leafPage(
        "Repeated controls",
        '<h1>Rows</h1><section id="rows"><h2>Release rows</h2>' +
          ["api", "web", "worker"].map((name) => `<p>${name} ${control}</p>`).join("") +
          "</section>",
      ),
    );
    await openPage(page, served.baseUrl);
    if (generated) await renderAim.all("offerDeleteRow", page.locator("#rows p"));
    await page.keyboard.press("l");
    await page.keyboard.press("s");
    const inventory = (await renderAim.call("designOffers", page)).filter(
      (offer) => offer.element === "rows" && offer.name,
    );
    expect(inventory).toHaveLength(3);
    const middle = inventory[1]!;
    // Native words tell the controls apart; generated chrome has only its owner.
    for (const offer of inventory) {
      expect(offer).toMatchObject({
        name: "Delete row",
        exact: !generated,
        status: generated ? "fallback" : "exact",
        quote: generated ? null : "Remove",
      });
    }
    if (generated) {
      await page.getByRole("button", { name: "Delete row" }).nth(1).click();
    } else {
      expect(new Set(inventory.map((offer) => JSON.stringify(offer.anchor))).size).toBe(
        3,
      );
      expect(middle.label).toContain("after …");
      expect(middle.label).toContain("web");
      await chooseByKeyboard(page, chosenAs(middle.label));
    }
    await writeField(page.locator(COMMENT_FIELD), "Keep this row.");
    await sending(page, "the repeated-control comment", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    const event = await lastComment(served);
    expect(event.anchor).toEqual(middle.anchor);
    expect(event["about"]).toBe("design");
    if (!generated) return;

    const card = await openPanelThread(page, event.id);
    await expect(card.locator(".lf-msg-text")).toContainText("Keep this row.");
    // Replacing the authored owner retires its generated controls as their producer
    // would. The same owner id now holds just one native matching control.
    const stamp = await served.publish(
      2,
      leafPage(
        "Repeated controls",
        '<h1>Rows</h1><article id="rows"><h2>Release rows</h2><p>web <button aria-label="Delete row">Remove</button></p></article>',
      ),
      "Keep the remaining row",
    );
    await waitForRevision(page, stamp.revision);
    await expect(
      page.locator("main #rows").getByRole("button", { name: "Delete row" }),
    ).toHaveCount(1);
    expect(await anchorsInPage.call("resolved", page, event.anchor)).toMatchObject({
      passage: false,
      exact: false,
      status: "fallback",
      element: "rows",
    });
    await expect(card.locator(".lf-msg-text")).toContainText("Keep this row.");
  });
}

const pair = (markup: (name: string) => string) =>
  ["Primary", "Backup"].map(markup).join("");
const chart = (label: string, fill: string) =>
  `<svg${label && ` aria-label="${label}"`} width="80" height="40"><rect width="80" height="40" fill="${fill}"/></svg>`;

type Part = readonly [name: string, quote: string | null];

/** Each shape of control Design mode can name, in a section of its own on one page: its
 *  markup, what selects the controls of that shape, then for each the part its anchor
 *  names and the words it quotes, or the id of the element its anchor names alone. */
const CONTROL_SHAPES: Readonly<
  Record<string, readonly [string, string, readonly (Part | string)[]]>
> = {
  // The neighbouring cell tells a repeated label apart. This section comes first, since
  // what its announcement says it follows runs back to the page's own first words.
  "table-row": [
    `<h2>Notifications</h2><table><tbody>${pair(
      (name) =>
        `<tr><td>${name}</td><td><label><input type="checkbox"> Notify me</label></td></tr>`,
    )}</tbody></table>`,
    "input",
    [
      ["Notify me", "Notify me"],
      ["Notify me", "Notify me"],
    ],
  ],
  // Inline emphasis stays in one passage of the label.
  "inline-label": [
    pair(
      (name) =>
        `<p><label><input type="checkbox"> <b>Notify</b> me</label> about the ${name} release.</p>`,
    ),
    "input",
    [
      ["Notify me", "Notify me"],
      ["Notify me", "Notify me"],
    ],
  ],
  // Visually hidden words can't be quoted.
  "clipped-label": [
    pair(
      (name) =>
        `<p>${name} <label><span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap">Notify me</span><input type="checkbox"></label></p>`,
    ),
    "input",
    [
      ["Notify me", null],
      ["Notify me", null],
    ],
  ],
  // A label around its control supplies the quote. A select's name takes in its option's
  // word too, though its quote doesn't.
  "label-before-control": [
    pair((name) => `<p>${name} <label>Notify me <input type="checkbox"></label></p>`),
    "input",
    [
      ["Notify me", "Notify me"],
      ["Notify me", "Notify me"],
    ],
  ],
  "label-around-select": [
    pair(
      (name) =>
        `<p>${name} <label>Notify me <select><option>Enabled</option></select></label></p>`,
    ),
    "select",
    [
      ["Notify me Enabled", "Notify me"],
      ["Notify me Enabled", "Notify me"],
    ],
  ],
  // Only words beyond the prose all three repeat tell these apart.
  "distant-context": [
    ["checkout", "search", "export"]
      .map(
        (name) =>
          `<article><h3>${name}</h3><p>Owned by the platform team and reviewed weekly.</p><button aria-label="Delete flag">Remove</button><p>Changes apply after the next deploy finishes.</p></article>`,
      )
      .join(""),
    "button",
    [
      ["Delete flag", "Remove"],
      ["Delete flag", "Remove"],
      ["Delete flag", "Remove"],
    ],
  ],
  // A closed select's option words aren't on the screen.
  "hidden-options": [
    pair(
      (name) =>
        `<p>${name} <select aria-label="Region"><option>us-east</option><option>eu-west</option></select></p>`,
    ),
    "select",
    [
      ["Region", null],
      ["Region", null],
    ],
  ],
  // A native label and its input are one control.
  "label-input": [
    '<h2>Options</h2><label><input type="radio" name="treatment" value="a">A</label><label><input type="radio" name="treatment" value="b">B</label>',
    "label",
    [
      ["A", "A"],
      ["B", "B"],
    ],
  ],
  // A control's announcement reads the prose around it, and no neighbouring control's
  // words. The section has a heading of its own, since an unnamed section is named by
  // its words, the neighbour's included.
  spoken: [
    '<h2>Flags</h2><p>Find settings <input aria-label="Search flags"> <button aria-label="Close dialog">×</button></p>',
    ":is(input, button)",
    [
      ["Search flags", null],
      ["Close dialog", "×"],
    ],
  ],
  // An editor's value never names it, and an authored id does.
  "editable-regions": [
    '<div contenteditable="true" role="textbox" aria-label="First editor">First draft</div>' +
      '<div contenteditable="true" role="textbox" aria-label="Backup editor">Backup draft</div>' +
      '<div id="authored-editor" contenteditable="true" role="textbox">Authored draft</div>',
    "> div",
    [["First editor", null], ["Backup editor", null], "authored-editor"],
  ],
  "focusable-regions": [
    '<div tabindex="0" aria-label="Draft region">First draft</div>' +
      '<div tabindex="0" aria-label="Draft region">Backup draft</div>' +
      '<div id="authored-region" tabindex="0">Authored draft</div>',
    "> div",
    [
      ["Draft region", "First draft"],
      ["Draft region", "Backup draft"],
      "authored-region",
    ],
  ],
  // A region quotes its own words without its nested control's, and a list of options has
  // none of its own.
  "region-faces": [
    '<div tabindex="0" aria-label="Scroller">Own prose <button>Run action</button> tail words</div>' +
      '<div role="listbox" aria-label="Fruit"><div role="option">Apple</div><div role="option">Pear</div></div>',
    "> div",
    [
      ["Scroller", "Own prose"],
      ["Fruit", null],
    ],
  ],
  // A picture, any drawing HTML embeds, has a name and no words to quote. A figure around
  // a drawing leaves the drawing the picture, an unnamed one takes its owner's anchor, and
  // one inside a button takes the button's name.
  pictures: [
    chart("Revenue chart", "teal") +
      `<figure>${chart("Cost chart", "tomato")}</figure>` +
      chart("", "gold") +
      `<button aria-label="Open chart">${chart("", "green")}</button>` +
      `<div tabindex="0" aria-label="Chart region">${chart("Region chart", "blue")}</div>` +
      '<img alt="Margin chart" width="80" height="40" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2280%22 height=%2240%22%3E%3Crect width=%2280%22 height=%2240%22 fill=%22teal%22/%3E%3C/svg%3E">' +
      '<canvas aria-label="Load chart" width="80" height="40"></canvas>',
    ":is(svg, img, canvas)",
    [
      ["Revenue chart", null],
      ["Cost chart", null],
      "pictures",
      ["Open chart", null],
      ["Region chart", null],
      ["Margin chart", null],
      ["Load chart", null],
    ],
  ],
  // A tab's face reads its name and its summary as one run across the two passage cells
  // its module writes them in, which no quote spans, so the anchor names the tab alone.
  queue: [
    '<lf-tab id="first" label="Primary" summary="pages"><p>Primary evidence.</p></lf-tab><lf-tab id="second" label="Backup" summary="pages"><p>Backup evidence.</p></lf-tab>',
    "[role=tab] .lf-tab-summary",
    [
      ["Primary pages", null],
      ["Backup pages", null],
    ],
  ],
};

/** What a press lands on for each shape with a browser default or a handler of its own to
 *  keep from, the part its comment names, and where on it to press. */
const CONTROL_PRESSES: readonly {
  readonly selector: string;
  readonly part: string;
  readonly position?: { readonly x: number; readonly y: number };
}[] = [
  { selector: "#label-input label >> nth=0", part: "A", position: { x: 30, y: 10 } },
  { selector: "#label-around-select label >> nth=1", part: "Notify me Enabled" },
  { selector: "#hidden-options select >> nth=1", part: "Region" },
  { selector: "#spoken input", part: "Search flags" },
  {
    selector: '#queue [role=tab][aria-controls="second"] .lf-tab-summary',
    part: "Backup pages",
  },
  { selector: "#focusable-regions > div >> nth=1", part: "Draft region" },
  { selector: "#pictures > figure svg", part: "Cost chart" },
];

/** What a press on the page's controls could leave behind it. */
const controlsLeftAlone = (page: Page) =>
  page.evaluate(() => ({
    checked: [...document.querySelectorAll<HTMLInputElement>("main input")].filter(
      (box) => box.checked,
    ).length,
    activated: document.querySelectorAll("main [data-activated]").length,
    selected: document
      .querySelector('#queue [role=tab][aria-selected="true"]')
      ?.getAttribute("aria-controls"),
  }));

test("Design mode reads each shape of control into the anchor its routes carry", async ({
  page,
  serve,
}) => {
  // One reader decides a control's target (readings/anchor-resolution.js,
  // `designTargetAt`), and the press and the picker both go through it. Sending writes
  // the log, so the tests that send keep pages of their own.
  test.slow();
  await openSource(
    page,
    serve,
    leafPage(
      "Control shapes",
      "<h1>Settings</h1>" +
        Object.entries(CONTROL_SHAPES)
          .map(([shape, [markup]]) =>
            shape === "queue"
              ? `<lf-tabs id="queue" list="side">${markup}</lf-tabs>`
              : `<section id="${shape}">${markup}</section>`,
          )
          .join("") +
        '<button id="icon" aria-label="Settings"></button>',
    ),
    // The picker's map holds what the window shows, so the window holds every shape.
    1400,
    3000,
  );
  const region = page.locator("#focusable-regions > div").nth(1);
  await region.evaluate((el: HTMLElement) =>
    el.addEventListener("click", () => {
      el.dataset["activated"] = "yes";
    }),
  );
  type Target = NonNullable<Awaited<ReturnType<typeof renderAim.call<"designTarget">>>>;
  const reads: Record<string, Target[]> = {};

  for (const [shape, [, selector, wants]] of Object.entries(CONTROL_SHAPES)) {
    await test.step(shape, async () => {
      const got: Target[] = [];
      for (const control of await page.locator(`#${shape} ${selector}`).all()) {
        const target = await renderAim.call("designTarget", control);
        expect(target).not.toBeNull();
        got.push(target!);
      }
      reads[shape] = got;
      expect(got).toHaveLength(wants.length);
      for (const [at, want] of wants.entries()) {
        const target = got[at]!;
        // The inventory lists a control by name, its words read only once chosen, and
        // either route then reads the one coordinate.
        expect(target.chosen).toEqual({ anchor: target.anchor, label: target.label });
        if (typeof want === "string") {
          expect(target).toMatchObject({ bare: true, element: want, name: null });
          continue;
        }
        const [name, quote] = want;
        expect(target.listed).toMatchObject({ bare: true, element: shape, name });
        // One offer per control of that name, a native label's included.
        expect(target.offers).toBe(wants.filter((one) => one[0] === name).length);
        expect(target).toMatchObject({
          element: shape,
          name,
          quote,
          bare: quote === null,
          exact: quote !== null,
          status: quote === null ? "fallback" : "exact",
        });
      }
      const quoted = got
        .filter((target) => target.quote !== null)
        .map((target) => JSON.stringify(target.anchor));
      expect(new Set(quoted).size).toBe(quoted.length);
    });
  }

  await test.step("what each control is announced by", async () => {
    const row = reads["table-row"]![0]!.label;
    expect(row).toContain("after …Settings Notifications Primary");
    expect(row).not.toContain("after …gs ");
    expect(reads["distant-context"]![1]!.prefix!.length).toBeGreaterThan(24);
    const [field, button] = reads["spoken"]!;
    expect(field!.label).not.toContain("×");
    expect(field!.label).toContain("Find settings");
    expect(field!.ordinary).toContain("Search flags");
    expect(field!.design).toContain("Search flags");
    expect(button!.ordinary).toContain("Close dialog");
    const label = reads["label-input"]![0]!;
    expect(label.label).toMatch(/^A ·/);
    const input = page.locator("#label-input input").first();
    expect((await renderAim.call("designTarget", input))!.anchor).toEqual(label.anchor);
  });

  await test.step("a range holding no words captures its element", async () => {
    expect(
      await anchorsInPage.call("contentsReading", page.locator("#icon")),
    ).toMatchObject({ bare: true, element: "icon", name: null });
  });

  const hints = page.locator(SELECT_HINT);
  await page.keyboard.press("l");
  await expectDesignMode(page);

  await test.step("the picker's walk announces each as captured", async () => {
    await page.keyboard.press("s");
    await expect(hints.first()).toBeVisible();
    const heard = await walkTargets(page);
    const missing = Object.values(reads)
      .flat()
      .filter(({ name, label }) => {
        const words = chosenAs(label);
        return name !== null && !heard.some((said) => said.includes(words));
      });
    expect(missing.map(({ label }) => label)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(hints).toHaveCount(0);
  });

  const field = page.locator(COMMENT_FIELD);
  const untouched = await controlsLeftAlone(page);
  expect(untouched).toEqual({ checked: 0, activated: 0, selected: "first" });
  for (const route of ["press", "picker"] as const) {
    for (const { selector, part, position } of CONTROL_PRESSES) {
      await test.step(`${route} on ${selector}`, async () => {
        await releaseFocus(page);
        if (route === "picker") {
          await page.keyboard.press("s");
          await expect(hints.first()).toBeVisible();
        }
        await page.locator(selector).click(position ? { position } : {});
        await expect(field).toBeFocused();
        await expect(field).toBeInViewport();
        await expect(field).toHaveAttribute(
          "aria-label",
          new RegExp(`design · ${part}`),
        );
        await expect(page.locator(QUOTE)).toContainText(`design · ${part} ·`);
        await expect(hints).toHaveCount(0);
        expect(await controlsLeftAlone(page)).toEqual(untouched);
        await page.keyboard.press("Escape");
        await expect(page.locator(DRAFT)).toBeHidden();
        await expectDesignMode(page);
      });
    }
  }

  // Out of the mode, a press is the page's again, and a value is its editor's. These are
  // the effects the presses above kept from happening, so they prove those presses landed
  // where these do.
  await test.step("out of the mode", async () => {
    await releaseFocus(page);
    await page.keyboard.press("Escape");
    await expectDesignMode(page, false);
    const { selector, position } = CONTROL_PRESSES[0]!;
    await page.locator(selector).click({ position: position! });
    await expect(page.locator("#label-input input").first()).toBeChecked();
    await region.click({ position: { x: 12, y: 8 } });
    await expect(region).toBeFocused();
    await expect(region).toHaveAttribute("data-activated", "yes");
    const editor = page.locator("#editable-regions > div").nth(1);
    await editor.click({ position: { x: 12, y: 8 } });
    await expect(editor).toBeFocused();
    await editor.press(LINE_END);
    await editor.pressSequentially(" edited");
    await expect(editor).toHaveText("Backup draft edited");
    await expect(field).toBeHidden();
  });
});

test("a design part's spoken name says the words beside it", async ({
  page,
  serve,
}) => {
  await openSource(
    page,
    serve,
    leafPage(
      "Parts",
      `<section id="prose"><p>${rep(400, (n) => `word${n}`, " ")} beside the ` +
        '<button type="button">Keep</button> after it.</p></section>' +
        '<section id="checks"><p><button type="button" aria-label="Canary check">' +
        "Canary check 0 of 47 real</button></p></section>" +
        '<lf-text-document id="doc" label="notes.txt">' +
        `<pre>${rep(3000, (n) => `line ${n} of the document\n`)}</pre></lf-text-document>`,
    ),
  );
  const line = page.locator("#doc .lf-text-document-run > div").first();
  await expect(line).toBeVisible();
  const labelOf = async (selector: string) =>
    (await renderAim.call("designTarget", page.locator(selector).first()))!.label;
  const button = await labelOf("#prose button");
  expect(button).toContain("beside the Keep after it");
  expect(button.length).toBeLessThan(300);
  expect(await labelOf("#checks button")).toMatch(/^Canary check · 0 of 47 real ·/);
  // Over a text document the mode names the document, and reads none of its lines.
  const document = await labelOf("#doc .lf-text-document-run > div");
  expect(document).not.toContain("line 0 of the document");
  expect(document.length).toBeLessThan(300);
});

test("a hint stands above its control's face, its native labels included", async ({
  page,
  serve,
}) => {
  await openSource(
    page,
    serve,
    leafPage(
      "Control hint faces",
      '<h1>Controls</h1><section id="controls" style="padding:80px">' +
        '<div style="display:flex;gap:8px;margin-bottom:80px"><button>Reset</button><button>Copy instruction</button><button>Apply treatment</button></div>' +
        '<label style="display:inline-block;padding:8px"><input type="radio" name="choice" aria-label="Choice A">Choice A</label>' +
        '<label style="display:inline-block;padding:8px"><input type="radio" name="choice" aria-label="Choice B">Choice B</label>' +
        '<div style="margin-top:80px"><label for="stacked">Stacked label</label><br><input id="stacked" aria-label="Stacked input"></div>' +
        "</section>",
    ),
    1400,
    1200,
  );
  await page.keyboard.press("l");
  await page.keyboard.press("s");
  await expect(page.locator(SELECT_HINT).first()).toBeVisible();
  for (const [role, name] of [
    ["button", "Reset"],
    ["button", "Copy instruction"],
    ["button", "Apply treatment"],
    ["radio", "Choice A"],
    ["radio", "Choice B"],
    ["textbox", "Stacked input"],
  ] as const) {
    await test.step(name, async () => {
      const names = (said: string) =>
        said.includes(`: ${name} ·`) || said.includes(`: control: ${name}.`);
      const heard = await walkTargets(page, names);
      expect(names(heard.at(-1)!), JSON.stringify(heard)).toBe(true);
      const face = await page
        .getByRole(role, { name, exact: true })
        .evaluate((control: HTMLInputElement) => {
          const boxes = [control, ...(control.labels ?? [])].map((node) =>
            node.getBoundingClientRect(),
          );
          return {
            left: Math.min(...boxes.map((box) => box.left)),
            top: Math.min(...boxes.map((box) => box.top)),
          };
        });
      const hint = await boxOf(page.locator(`${SELECT_HINT}.lf-current`));
      expect(Math.abs(hint.x - face.left)).toBeLessThan(1);
      expect(hint.y + hint.height).toBeLessThanOrEqual(face.top);
    });
  }
});

for (const route of ["pointer", "keyboard"] as const) {
  test(`a unique anonymous control captures its visible face (${route})`, async ({
    page,
    serve,
  }) => {
    const source = leafPage(
      "Control face",
      '<h1>Settings</h1><section id="controls" style="padding:80px"><label><input type="radio" name="choice" aria-label="Choice A">Choice A</label> <label><input type="radio" name="choice" aria-label="Choice B">Choice B</label><div style="height:400px"></div></section>',
    );
    const served = await serve(source);
    await openPage(page, served.baseUrl);
    await page.keyboard.press("l");
    const control = page.getByRole("radio", { name: "Choice B" });
    const target = (await renderAim.call("designTarget", control))!;
    expect(target).toMatchObject({ exact: true, quote: "Choice B", name: "Choice B" });
    if (route === "pointer") {
      await control.click();
    } else {
      await page.keyboard.press("s");
      await chooseByKeyboard(page, chosenAs(target.label));
    }
    const field = page.locator(COMMENT_FIELD);
    await expect(field).toBeFocused();
    await expect(control).not.toBeChecked();
    const controlY = async () => (await boxOf(control)).y;
    expect(Math.abs((await boxOf(field)).y - (await controlY()))).toBeLessThan(100);
    await writeField(field, "Clarify Choice B.");
    await sending(page, "the selected control's visible face", () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    const { anchor } = await lastComment(served);
    expect(anchor).toEqual(target.anchor);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    const stamp = await served.publish(
      2,
      source.replace("<h1>Settings</h1>", "<h1>Updated settings</h1>"),
      "Revise the page around the retained control",
    );
    await waitForRevision(page, stamp.revision);
    await page.keyboard.press("Shift+t");
    const card = page.locator(".lf-margin-thread .lf-page-thread");
    await expect(card).toBeVisible();
    await expect(card).toContainText("Clarify Choice B.");
    expect(Math.abs((await boxOf(card)).y - (await controlY()))).toBeLessThan(100);
    // A revision around the control leaves its captured words exact.
    expect(await anchorsInPage.call("resolved", page, anchor)).toMatchObject({
      exact: true,
    });
  });
}
