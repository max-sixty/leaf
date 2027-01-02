/** The user's own words as an answer: the field under a question's options, and the
 *  answer standing beside them. */
import { devices, type Locator, type Page } from "playwright/test";
import type * as Focus from "../../in_page/focus.ts";
import {
  center,
  dispatchPaste,
  openThreads,
  reviseSource,
  storedDraftText,
  textField,
  undo,
  writeField,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { QUESTION_PAGE } from "../harness/pages.ts";
import { tokenColor } from "../harness/rings.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../harness/serve.ts";
import {
  expectKeyFaces,
  expectNear,
  holdMatching,
  holdRoutes,
  openPage,
  panelSettled,
  rendered,
  roundTrip,
  select,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
  wordPoint,
} from "../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../harness/watches.ts";
import { expectErrorWaitsInMenu, SAMPLE_PNG } from "./drafts/helpers.ts";
import { expectQuestionsAnswered } from "./projection/helpers.ts";

test.use({ watchShifts: false });

const focusInPage = inPage<typeof Focus>("tests/in_page/focus.js");

const QUESTION_WITH_CONTEXT_PAGE = leafPage(
  "ask with context",
  `<h1 id="h">A decision with context</h1>
${Array.from({ length: 8 }, (_, i) => `<p id="lead-${i}">Earlier finding ${i}. ${"Background. ".repeat(18)}</p>`).join("\n")}
<lf-group id="storage-decision" label="What should a full store do?"><h2 id="storage-heading">What should a full store do?</h2>
  <p id="storage-context-1">The beta never reached the cap, so this is the first user's experience of it. The observed reopen rate favors eviction.</p>
  <p id="storage-context-2">The options are useful only after that premise is in view; arriving straight at them starts in the middle of the question.</p>
  <lf-options id="storage-options">
    <lf-option id="storage-evict" label="Drop the oldest documents"><strong>Drop the oldest documents</strong> Editing continues and the server keeps the work. <em>My take: use this limit.</em></lf-option>
    <lf-option id="storage-stop" label="Pause offline editing"><strong>Pause offline editing</strong> Nothing leaves, but the editor becomes read-only.</lf-option>
  </lf-options>
</lf-group>
${Array.from({ length: 8 }, (_, i) => `<p id="tail-${i}">Later finding ${i}. ${"Background. ".repeat(18)}</p>`).join("\n")}`,
);

const cards = (id: string) =>
  `<lf-option id="${id}-a" label="Steel"><strong>Steel</strong><p>Lasts longest.</p></lf-option>` +
  `<lf-option id="${id}-b" label="Cedar"><strong>Cedar</strong><p>Needs sealing.</p></lf-option>`;
const names = (id: string) =>
  `<lf-option id="${id}-a">Steel</lf-option><lf-option id="${id}-b">Cedar</lf-option>`;

const optGroup = (p: Page, id: string) => {
  const group = p.locator(`#${id}`);
  return {
    group,
    form: group.locator(".lf-options-write"),
    field: textField(group, { name: "Something else", exact: true }),
    own: group.locator("lf-option[data-lf-gen]"),
  };
};

const pick = (l: Locator) => l.locator(".lf-pick");

async function openQ(
  page: Page,
  serve: ServeFixture,
  html = QUESTION_PAGE,
  base = false,
) {
  const served = await serve(html);
  await openPage(page, base ? served.baseUrl : served.url);
  return served;
}

async function submitWords(
  page: Page,
  field: Locator,
  words: string,
  what = "the answer",
) {
  await writeField(field, words);
  await sending(page, what, () => page.keyboard.press("Enter"));
}

const answers = async (served: ServedPage, widget: string) =>
  (await served.readEvents())
    .filter(
      (e) =>
        e.kind === "action" &&
        e["widget"] === widget &&
        ["choose", "mark"].includes(String(e["verb"])),
    )
    .map((e) => e["detail"]);

async function reloadPresented(page: Page) {
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(
    () => document.body.getAttribute("data-lf-presented") === "1",
  );
}

async function startHeldAdd(page: Page, serve: ServeFixture) {
  const served = await serve(QUESTION_PAGE);
  const held = await holdMatching(page, () => true);
  await openPage(page, served.url);
  const { form, field, own } = optGroup(page, "jobs");
  const words = "Insulate the camera battery";
  await writeField(field, words);
  await form
    .getByRole("button", { name: "Add", exact: true })
    .click({ noWaitAfter: true });
  return { served, field, own, first: await held.next(), held, words };
}

test(
  "a question stands as tall while its code loads",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, browserName, serve }) => {
    const attrs = [
      "",
      "multiple",
      "no-other",
      "no-other multiple",
      "across",
      "across multiple",
      'style="font-size: 13px"',
    ];
    let body = "<h1>Questions</h1>";
    let groupCount = 0;
    for (const [kind, build] of [
      ["cards", cards],
      ["names", names],
    ] as const) {
      for (const [i, a] of attrs.entries()) {
        const id = `${kind}-${i}`;
        body += `<lf-group id="${id}-q"><h2 id="${id}-h">Which bracket?</h2><lf-options id="${id}" ${a}>${build(id)}</lf-options></lf-group>`;
        groupCount += 1;
      }
    }
    const served = await serve(leafPage("Questions", body));
    await served.appendEvent({
      kind: "comment",
      id: "c1",
      author: "user",
      revision: 1,
      text: "Why?",
    });
    await served.appendEvent({
      kind: "reply",
      author: "agent",
      parent: "c1",
      revision: 1,
      text: `<lf-options id="asked">${names("asked")}</lf-options><lf-options id="any" multiple>${names("any")}</lf-options>`,
    });
    const page = await browser.newPage(
      browserName === "webkit" ? devices["iPhone 15"] : undefined,
    );
    const readH = (els: Element[]) =>
      Object.fromEntries(els.map((el) => [el.id, el.getBoundingClientRect().height]));
    const every = page.locator("lf-options");
    const loading = page.locator("lf-options[inert][aria-busy]");
    let before: Record<string, number> = {};
    await holdRoutes(page, "**/widgets/lf-options.js", async (held) => {
      await page.goto(served.url, { waitUntil: "commit" });
      await held;
      await expect(loading).toHaveCount(groupCount);
      // Open thread c1 directly while `lf-options.js` is held (`openPanelThread` waits on `rendered`).
      await page.locator(".lf-fp-icon").click();
      await page.locator('.lf-fp-thread[data-lf-key="c1"]').click();
      await expect(
        page.locator('.lf-fp-view[data-lf-route="thread"][data-lf-thread="c1"]'),
      ).toBeVisible();
      await panelSettled(page, true, "thread");
      await expect(loading).toHaveCount(groupCount + 2);
      before = await every.evaluateAll(readH);
    });
    await waitUntilReady(page);
    await expect(loading).toHaveCount(0);
    const after = await every.evaluateAll(readH);
    const ks = Object.keys(before);
    expect(ks).toHaveLength(groupCount + 2);
    expect(Object.keys(after)).toEqual(ks);
    for (const k of ks) expectNear(after[k]!, before[k]!, 0.5);
  },
);

test("words answer a question and undo puts them back in the field", async ({
  page,
  serve,
}) => {
  const served = await openQ(page, serve);
  const { group, field, own } = optGroup(page, "bracket");
  const steel = page.locator("#br-steel");
  await steel.click();
  await roundTrip(page);
  const words = "  Ask the neighbors first\n";
  await writeField(field, words);
  await expect(steel).toHaveAttribute("selected", "");
  await sending(page, "the answer", () => page.keyboard.press("Enter"));

  await expect(own).toHaveCount(1);
  await expect(own).toHaveAttribute("selected", "");
  await expect(own).toHaveText("Ask the neighbors first");
  await expect(steel).not.toHaveAttribute("selected", "");
  await expect(field).toHaveJSProperty("value", "");
  await expect(group).toBeFocused();
  await expectQuestionsAnswered(page, "1/3");
  expect((await answers(served, "bracket")).at(-1)).toEqual({
    value: [],
    words: [words],
  });
  await page.keyboard.press("q");
  await expect(page.locator("#tools-decision")).toBeFocused();
  await expect(field).toHaveJSProperty("value", "");

  await reloadPresented(page);
  await expect(own).toContainText("Ask the neighbors first");
  await steel.click();
  await roundTrip(page);
  await expect(own).toHaveCount(0);
  await expect(field).toHaveJSProperty("value", words);
  await undo(page);
  await expect(own).toContainText("Ask the neighbors first");
  await expect(steel).not.toHaveAttribute("selected", "");
  await expect(field).toHaveJSProperty("value", "");
  await undo(page);
  await expect(own).toHaveCount(0);
  await expect(steel).toHaveAttribute("selected", "");
  await expect(field).toHaveJSProperty("value", words);
});

test("a pick on an older version leaves the words it replaces in the field", async ({
  browser,
  serve,
}) => {
  const served = await serve(QUESTION_PAGE);
  await served.publish(2, QUESTION_PAGE.replace("</h1>", ", again</h1>"), "again");
  const phone = await openPage(await browser.newPage(), served.baseUrl);
  await submitWords(
    phone,
    optGroup(phone, "bracket").field,
    "Ask the neighbors first",
    "the answer in words",
  );

  const older = await openPage(await browser.newPage(), `${served.url}&pin`);
  const { field, own } = optGroup(older, "bracket");
  await expect(own).toHaveCount(0);
  await sending(older, "the pick", () => older.locator("#br-steel").click());
  expect((await answers(served, "bracket")).at(-1)).toEqual({ value: ["br-steel"] });
  await expect(field).toHaveJSProperty("value", "Ask the neighbors first");
});

test("undo takes back the answer just sent and numbers keep the user in the question", async ({
  page,
  serve,
}) => {
  await openQ(page, serve);
  const { group, field, own } = optGroup(page, "bracket");
  await submitWords(page, field, "Ask the neighbors");
  await expect(own).toHaveCount(1);
  await undo(page);
  await expect(own).toHaveCount(0);
  await expect(field).toHaveJSProperty("value", "Ask the neighbors");
  await page.keyboard.press("3");
  await expect(field).toBeFocused();
  await page.keyboard.type(" first");
  await sending(page, "the answer again", () => page.keyboard.press("Enter"));
  await expect(own).toContainText("Ask the neighbors first");

  await writeField(field, "Or");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field).toHaveJSProperty("value", "");
  await expect(own).toHaveCount(1);

  await test.step("number shortcut from generated answer", async () => {
    await group.locator("lf-option[data-lf-gen] > .lf-pick").focus();
    await page.keyboard.press("2");
    await roundTrip(page);
    await expect(page.locator("#br-cedar > .lf-pick")).toBeFocused();
    await page.keyboard.press("1");
    await roundTrip(page);
    await expect(page.locator("#br-steel")).toHaveAttribute("selected", "");
  });
});

test("Escape from words sent or half typed leaves the question's digits answering", async ({
  page,
  serve,
}) => {
  const served = await openQ(page, serve);
  const { field } = optGroup(page, "jobs");
  const question = page.locator("#jobs-decision");
  await submitWords(page, field, "Insulate the battery");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(question).toBeFocused();
  await sending(page, "the pick", () => page.keyboard.press("2"));
  await page.keyboard.press("4");
  await expect(field).toBeFocused();
  await page.keyboard.type("Or wait");
  await page.keyboard.press("Escape");
  await expect(question).toBeFocused();
  await expect(field).toHaveJSProperty("value", "Or wait");
  await page.keyboard.press("Escape");
  await expect(question).not.toBeFocused();
  expect((await answers(served, "jobs")).at(-1)).toMatchObject({
    value: ["job-heater"],
    words: ["Insulate the battery"],
  });
});

test("answers taken back together return without a copy in the field", async ({
  page,
  serve,
}) => {
  await openQ(page, serve);
  const { field, own } = optGroup(page, "jobs");
  for (const w of ["Oil the gate", "Insulate the battery"])
    await submitWords(page, field, w, w);
  await writeField(field, "Half a thought");
  await page.keyboard.press("Escape");
  await pick(own.first()).dblclick();
  await roundTrip(page);
  await expect(own).toHaveText(["Insulate the battery"]);
  await pick(own).click();
  await roundTrip(page);
  await expect(own).toHaveCount(0);
  await expect(field).toHaveJSProperty(
    "value",
    "Insulate the battery\n\nOil the gate\n\nHalf a thought",
  );
  await page.keyboard.press("Escape");
  await undo(page);
  await expect(field).toHaveJSProperty("value", "Oil the gate\n\nHalf a thought");
  await undo(page);
  await expect(own).toHaveText(["Oil the gate", "Insulate the battery"]);
  await expect(field).toHaveJSProperty("value", "Half a thought");
});

test(
  "the circle beside the field answers with the words in it",
  { tag: "@webkit" },
  async ({ browser, browserName, serve }) => {
    const phone = browserName === "webkit";
    const page = await openPage(
      await browser.newPage(phone ? devices["iPhone 15"] : undefined),
      (await serve(QUESTION_PAGE)).url,
    );
    for (const [name, left] of [
      ["bracket", false],
      ["jobs", true],
    ] as const) {
      const { group, field, own } = optGroup(page, name);
      const circle = group.locator("[part~=circle]");
      const press = () => (phone ? circle.tap() : circle.click());
      await press();
      await expect(field).toBeFocused();
      await expect(own).toHaveCount(0);
      await writeField(field, "Ask the neighbors");
      if (left) await page.keyboard.press("Escape");
      await press();
      await roundTrip(page);
      await expect(own).toHaveText(["Ask the neighbors"]);
      await expect(field).toHaveJSProperty("value", "");
      await expect(name === "jobs" ? field : group).toBeFocused();
    }
    await expectQuestionsAnswered(page, "1/3");
  },
);

for (const [leave, keys] of [
  ["Escape", ["Delete", "z", "Space", "Enter"]],
  // Tab goes on to Add, which Space and Enter press.
  ["Tab", ["Delete", "z"]],
] as const) {
  test(
    `keys pressed after leaving the field with ${leave} leave its words alone`,
    { tag: "@webkit" },
    async ({ page, serve }) => {
      await openQ(page, serve);
      const { field } = optGroup(page, "jobs");
      await field.click();
      await writeField(field, "Oil the gate");
      for (const _ of "gate") await page.keyboard.press("ArrowLeft");
      await page.keyboard.press(leave);
      await expect(field).not.toBeFocused();
      for (const key of keys) await page.keyboard.press(key);
      await rendered(page);
      expect(await field.evaluate((el: HTMLInputElement) => el.value)).toBe(
        "Oil the gate",
      );
      await field.focus();
      await page.keyboard.insertText("old ");
      await expect(field).toHaveJSProperty("value", "Oil the old gate");
    },
  );
}

test(
  "Escape leaves the field while words in it are selected, and coming back selects them",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await openQ(page, serve);
    const { field } = optGroup(page, "jobs");
    await field.click();
    await writeField(field, "Oil the gate");
    for (const _ of "gate") await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Escape");
    await rendered(page);
    expect(await field.evaluate((el) => el === document.activeElement)).toBe(false);
    await page.keyboard.press("Delete");
    await rendered(page);
    expect(await field.evaluate((el: HTMLInputElement) => el.value)).toBe(
      "Oil the gate",
    );
    await field.focus();
    await page.keyboard.insertText("door");
    await expect(field).toHaveJSProperty("value", "Oil the door");
  },
);

test("Done takes along the words left in the field", async ({ page, serve }) => {
  const served = await openQ(page, serve);
  const { group, field, own } = optGroup(page, "jobs");
  await page.locator("#job-heater").click();
  await writeField(field, "Oil the gate");
  await group.getByRole("button", { name: "Done" }).click();
  await roundTrip(page);
  await expect(own).toContainText("Oil the gate");
  await expect(field).toHaveJSProperty("value", "");
  await expectQuestionsAnswered(page, "1/3");
  const done = (await served.readEvents()).filter((e) => e.kind === "action").at(-1);
  expect(done).toBeDefined();
  expect([done!["verb"], done!["detail"]]).toEqual([
    "choose",
    { value: ["job-heater"], words: ["Oil the gate"] },
  ]);

  // One press took the words and sent the answer, so one undo leaves both as they were.
  await undo(page);
  await roundTrip(page);
  await expectQuestionsAnswered(page, "0/3");
  await expect(page.locator("#job-heater")).toHaveAttribute("selected", "");
  await expect(own).toHaveCount(0);
  await expect(field).toHaveJSProperty("value", "Oil the gate");

  // Dropping them after Done gives them back to the field they were written in, once.
  await group.getByRole("button", { name: "Done" }).click();
  await expectQuestionsAnswered(page, "1/3");
  await own.getByRole("checkbox").click();
  await roundTrip(page);
  await expect(own).toHaveCount(0);
  await expect(field).toHaveJSProperty("value", "Oil the gate");
  expect(await storedDraftText(page, "widget:choose:jobs")).toBe("Oil the gate");
});

const farBed = (attrs = "") =>
  leafPage(
    "jobs",
    `<h1 id="t">Jobs</h1><lf-group id="g"><h2>What is the far bed for?</h2><lf-options id="bed"${attrs}>${cards("bed")}</lf-options></lf-group>`,
  );

test(
  "words half typed stay in the field as the question comes to take several, and back",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(farBed());
    await openPage(page, served.baseUrl);
    const { field, own } = optGroup(page, "bed");
    await field.click();
    await page.keyboard.type("Half ");
    await reviseSource(served, farBed(" multiple"));
    await waitForRevision(page, 2);
    await page.keyboard.type("potatoes, ");
    await reviseSource(served, farBed());
    await waitForRevision(page, 3);
    await page.keyboard.type("half beans");
    await expect(field).toHaveJSProperty("value", "Half potatoes, half beans");
    await reviseSource(served, farBed(" multiple"));
    await waitForRevision(page, 4);
    await sending(page, "the user's own words", () => page.keyboard.press("Enter"));
    await expect(own).toContainText("Half potatoes, half beans");

    // Undo gives them back to the field, whichever way the question takes answers by then.
    await undo(page);
    await roundTrip(page);
    await expect(own).toHaveCount(0);
    await expect(field).toHaveJSProperty("value", "Half potatoes, half beans");
  },
);

test(
  "an answer in words stays ticked as its question comes to take several and the user adds to it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(farBed());
    await openPage(page, served.baseUrl);
    const { field, own } = optGroup(page, "bed");
    const ticked = own.getByRole("checkbox", { checked: true });
    await field.click();
    await page.keyboard.type("Half potatoes");
    await sending(page, "the answer", () => page.keyboard.press("Enter"));
    await reviseSource(served, farBed(" multiple"));
    await waitForRevision(page, 2);

    await field.click();
    await page.keyboard.type("Half beans");
    await sending(page, "more words", () => page.keyboard.press("Enter"));
    await roundTrip(page);
    await expect(own).toHaveText([/Half potatoes/, /Half beans/]);
    await expect(ticked).toHaveCount(2);
    await expect(field).toHaveJSProperty("value", "");

    // Each undo leaves the picks that stood before it, and the last the answer as given.
    await undo(page);
    await roundTrip(page);
    await expect(own).toHaveText([/Half potatoes/]);
    await expect(field).toHaveJSProperty("value", "Half beans");
    await page.locator("#bed-a").click();
    await roundTrip(page);
    await expect(page.locator("#bed-a")).toHaveAttribute("selected", "");
    await expect(ticked).toHaveCount(1);
    await expect(field).toHaveJSProperty("value", "Half beans");
  },
);

test(
  "an answer in words is neither undone nor commented on by accident",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    const served = await openQ(page, serve);
    const { group, field, own } = optGroup(page, "bracket");
    await writeField(field, "Ask the neighbors");
    const [sx, sy] = await center(group.locator(".lf-compose-submit"));
    await page.mouse.dblclick(sx, sy);
    await roundTrip(page);
    await expect(own).toHaveCount(1);
    expect(await answers(served, "bracket")).toEqual([
      { value: [], words: ["Ask the neighbors"] },
    ]);

    const words = own.locator("p");
    await words.dblclick({ position: { x: 5, y: 8 } });
    await expect(own).toHaveCount(1);
    expect(await page.evaluate(() => getSelection()?.toString().trim() ?? "")).toBe(
      "Ask",
    );
    const [start, end] = await Promise.all([
      wordPoint(words, "neighbors"),
      wordPoint(words, "Ask"),
    ]);
    await select(page, [start.x, start.y], [end.x, end.y]);
    await rendered(page);
    expect(await page.evaluate(() => getSelection()?.toString() ?? "")).toContain(
      "the",
    );
    await page.keyboard.press("c");
    await page.keyboard.type("Which neighbors?");
    await sending(page, "the comment", () => page.keyboard.press("Enter"));
    const comment = (await served.readEvents()).at(-1);
    expect([comment?.kind, comment?.["anchor"]]).toEqual([
      "comment",
      { element: "bracket" },
    ]);
    await expect(own).toHaveCount(1);
  },
);

test("half-typed words survive everything that happens around them", async ({
  page,
  serve,
}) => {
  const served = await openQ(page, serve, QUESTION_PAGE, true);
  const { field } = optGroup(page, "bracket");
  await writeField(field, "Ask the neigh");
  await page.locator("#tl-clamp").click();
  await roundTrip(page);
  await expect(field).toHaveJSProperty("value", "Ask the neigh");

  await field.focus();
  await page.keyboard.press("End");
  await served.publish(
    2,
    QUESTION_PAGE.replace("Cheap; needs sealing.", "Cheap; needs sealing twice."),
    "Priced the sealing",
  );
  await told(page);
  await expect(page.locator("#br-cedar")).toContainText("sealing twice");
  await expect(field).toBeFocused();
  await page.keyboard.type("bors");
  await expect(field).toHaveJSProperty("value", "Ask the neighbors");
  expect(await storedDraftText(page, "widget:choose:bracket")).toBe(
    "Ask the neighbors",
  );

  await reloadPresented(page);
  await expect(field).toHaveJSProperty("value", "Ask the neighbors");
  expect(await answers(served, "bracket")).toEqual([]);
});

test("the field reads as an unpicked option and holds any words typed", async ({
  page,
  serve,
}) => {
  await openQ(page, serve);
  const typo = (el: Element) => {
    const s = getComputedStyle(el);
    return [s.fontFamily, s.fontSize, Number.parseFloat(s.lineHeight)] as const;
  };
  const named = page.locator("#br-steel strong");
  const field = page.locator("#bracket .lf-options-write leaf-text");
  const [[face, size, line], [nFace, nSize, nLine]] = await Promise.all([
    field.evaluate(typo),
    named.evaluate(typo),
  ]);
  expect([face, size]).toEqual([nFace, nSize]);
  expectNear(line, nLine, 1 / 64);
  const namedBox = await named.boundingBox();
  expect(namedBox).not.toBeNull();
  const fieldStart = await field.evaluate((el) => {
    const s = getComputedStyle(el);
    return (
      el.getBoundingClientRect().x +
      Number.parseFloat(s.paddingInlineStart) +
      Number.parseFloat(s.borderInlineStartWidth)
    );
  });
  expectNear(fieldStart, namedBox!.x, 0.5);
  const rectH = (l: Locator) => l.evaluate((el) => el.getBoundingClientRect().height);
  expectNear(
    await rectH(page.locator("#jobs .lf-options-write")),
    await rectH(page.locator("#job-camera")),
    0.5,
  );

  await page.keyboard.press("q");
  await page.keyboard.press("q");
  const digits = page.locator(
    "#bracket > :is(lf-option, .lf-options-write) > .lf-key-badge",
  );
  await expectKeyFaces(digits, "1", "2", "3");
  const starts = await digits.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().x),
  );
  expect(starts).toHaveLength(3);
  expect(Math.max(...starts) - Math.min(...starts)).toBeLessThan(0.5);

  await test.step("any words typed wrap and style links", async () => {
    const { group, field: input } = optGroup(page, "bracket");
    const words = group.locator("lf-option[data-lf-gen] .lf-own-words");
    for (const [typed, drawn, n] of [
      ["First the steel\n\n- then the cedar\n- then paint", "ul > li", 2],
      [`https://example.com/${"unbroken".repeat(30)}`, "a", 1],
    ] as const) {
      await submitWords(page, input, typed);
      await expect(words.locator(drawn)).toHaveCount(n);
      const fits = await words.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      );
      expect(fits).toBe(true);
    }
    await expect(words.locator("a")).toHaveCSS(
      "color",
      await tokenColor(page, "--lf-accent"),
    );
  });
});

test("an option mark keeps the field and clarification as separate routes", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_WITH_CONTEXT_PAGE);
  await served.appendEvent({
    kind: "comment",
    author: "agent",
    revision: 1,
    anchor: { element: "storage-options" },
    text: "Archive them locally or remotely?",
  });
  await openPage(page, served.url);
  const mark = page.locator("#storage-evict .lf-pick");
  const field = page.locator("#storage-options .lf-options-write leaf-text");
  const picked = page.locator("#storage-options lf-option[selected]");
  await mark.focus();
  await expect(mark).toBeFocused();
  await expect(page.locator("#storage-options .lf-page-thread")).toHaveCount(0);

  await page.keyboard.press("Enter");
  await expect(mark).toBeFocused();
  await expect(field).not.toBeFocused();
  await expect(picked).toHaveCount(0);

  const reply = page.locator(".lf-margin-preview .lf-page-thread leaf-text");
  await expect(page.locator(".lf-margin-preview")).toBeVisible();
  await page.keyboard.press("c");
  await expect(reply).toBeFocused();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeHidden();
  await expect(field).not.toBeFocused();
  await page.keyboard.press("Escape");
  await expect(reply).not.toBeFocused();
  await expect(picked).toHaveCount(0);
});

test("a question's keys reach its field by number and by Tab, and Enter sends its words", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_WITH_CONTEXT_PAGE);
  await openPage(page, served.url);
  const field = page.locator("#storage-options .lf-options-write leaf-text");
  const [evict, stop] = ["#storage-evict", "#storage-stop"].map((option) =>
    page.locator(`${option} .lf-pick`),
  );
  const badges = page.locator("#storage-options lf-option .lf-key-badge");
  const fieldBadge = page.locator("#storage-options .lf-options-write > .lf-key-badge");

  await page.keyboard.press("q");
  await expectKeyFaces(badges, "1", "2");
  await expectKeyFaces(fieldBadge, "3");
  await page.keyboard.press("Enter");
  await expect(page.locator("#storage-decision")).toBeFocused();
  await page.keyboard.press("3");
  await expect(field).toBeFocused();
  await expect(fieldBadge).toBeHidden();

  // The same numbers stand while Tab walks the marks, and a number picks without
  // moving the user off the mark they are on.
  await openPage(page, served.url);
  await page.keyboard.press("q");
  await page.keyboard.press("Tab");
  await expect(evict!).toBeFocused();
  await expectKeyFaces(badges, "1", "2");
  await page.keyboard.press("2");
  await expect(stop!).toHaveAttribute("aria-checked", "true");
  await expect(evict!).toBeFocused();

  await page.keyboard.press("Tab");
  await expect(stop!).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(field).toBeFocused();
  await writeField(field, "Keep both layers");
  await sending(page, "the user's own words", () => page.keyboard.press("Enter"));
  await expect(page.locator("#storage-options lf-option[data-lf-gen]")).toContainText(
    "Keep both layers",
  );
  expect((await answers(served, "storage-options")).at(-1)).toMatchObject({
    words: ["Keep both layers"],
  });
});

test("the field hands its words to the answer it drew", async ({ page, serve }) => {
  const { served, field, own, first, held, words } = await startHeldAdd(page, serve);
  try {
    await expect(own).toHaveCount(1);
    await expect(own).toContainText(words);
    await expect(field).toHaveJSProperty("value", "");
    expect(await storedDraftText(page, "widget:choose:jobs")).toBe(words);

    const { attempt } = first.request().postDataJSON() as { attempt?: unknown };
    const refused = page.waitForResponse((res) => res.url().includes("/api/event"));
    await first.fulfill({
      status: 400,
      json: { ok: false, attempt, error: "refused before append", final: true },
    });
    await refused;

    await expect(own).toHaveCount(0);
    await expect(field).toHaveJSProperty("value", words);
    expect(await storedDraftText(page, "widget:choose:jobs")).toBe(words);
    const jobEvents = (await served.readEvents()).filter(
      (e) => e.kind === "action" && e["widget"] === "jobs",
    );
    expect(jobEvents).toEqual([]);
    await consumeBrowserErrors(page, httpErrorConsole(400));
  } finally {
    await held.release();
  }
});

test("a pick made while words are in flight stands beside them", async ({
  page,
  serve,
}) => {
  const { served, field, own, first, held, words } = await startHeldAdd(page, serve);
  try {
    await page.locator("#job-heater").click();
    await expect(page.locator("#job-heater")).toHaveAttribute("selected", "");
    await expect(field).toHaveJSProperty("value", "");

    await first.continue();
    await held.release();
    await roundTrip(page);
    await expect(field).toHaveJSProperty("value", "");
    expect(await storedDraftText(page, "widget:choose:jobs")).toBeNull();
    await expect(own).toHaveCount(1);
    expect((await answers(served, "jobs")).at(-1)).toEqual({
      value: ["job-heater"],
      words: [words],
    });
  } finally {
    await held.release();
  }
});

const readInner = (el: Element) => {
  const r = el.getBoundingClientRect();
  return [
    r.x,
    r.y,
    r.width,
    r.height - Number.parseFloat(getComputedStyle(el).borderBottomWidth),
  ] as const;
};

for (const across of [false, true] as const) {
  for (const group of ["jobs", "bracket"] as const) {
    test(`an answer in words keeps the row its field held (${group}, ${across ? "across" : "stacked"})`, async ({
      page,
      serve,
    }) => {
      const source = across
        ? QUESTION_PAGE.replace(
            `<lf-options id="${group}"`,
            `<lf-options id="${group}" across`,
          )
        : QUESTION_PAGE;
      const served = await openQ(page, serve, source, true);
      const { form, field, own } = optGroup(page, group);
      await writeField(field, "Ask the neighbors first");
      await rendered(page);
      const authored = () =>
        page.locator(`#${group} lf-option:not([data-lf-gen])`).evaluateAll((os) =>
          os.map((o) => {
            const r = o.getBoundingClientRect();
            return [r.x, r.y, r.width] as const;
          }),
        );

      const row = await form.evaluate(readInner);
      const before = await authored();
      expect(before.length).toBeGreaterThan(0);
      if (across) expect(new Set(before.map(([, y]) => Math.round(y))).size).toBe(1);
      await page.keyboard.press("Enter");
      await expect(own).toHaveAttribute("selected", "");
      await roundTrip(page);
      const ownBox = await own.evaluate(readInner);
      for (let i = 0; i < 4; i += 1) expectNear(ownBox[i]!, row[i]!, 0.5);
      const after = await authored();
      expect(after).toHaveLength(before.length);
      for (let i = 0; i < before.length; i += 1)
        for (let j = 0; j < 3; j += 1) expectNear(after[i]![j]!, before[i]![j]!, 0.5);

      await served.publish(
        2,
        source.replace("Plastic, and one came", "Plastic, and the second came"),
        "Revised the mounts",
      );
      await told(page);
      await expect(page.locator("#mounts-p")).toContainText("the second came");
      const revised = await own.evaluate(readInner);
      for (let i = 0; i < 4; i += 1) expectNear(revised[i]!, row[i]!, 0.5);
      await expect(own).toHaveAttribute("selected", "");
    });
  }
}

test("pressing Send by keyboard or pointer puts the user back in the field", async ({
  page,
  serve,
}) => {
  await openQ(page, serve, QUESTION_PAGE, true);
  const { form, field, own } = optGroup(page, "jobs");
  const send = form.locator(".lf-compose-submit");

  await test.step("keyboard Space on Send", async () => {
    await writeField(field, "Ask the neighbors first");
    await send.focus();
    await sending(page, "the keyboard-pressed send", () =>
      page.keyboard.press("Space"),
    );
    await expect(own).toHaveCount(1);
    await expect(field).toBeFocused();
  });

  await test.step("pointer click on Send that takes no focus", async () => {
    await writeField(field, "Ask the neighbors next");
    await page.keyboard.press("Escape");
    await expect(field).not.toBeFocused();
    await send.hover();
    await expect(form.locator(".lf-compose-field")).toHaveAttribute(
      "data-lf-send-armed",
      "",
    );
    await sending(page, "the pressed send", () => send.click());
    await expect(own).toHaveCount(2);
    await expect(field).toBeFocused();
    await page.keyboard.type("Then the council");
    await expect(field).toHaveJSProperty("value", "Then the council");
  });
});

test("the field says why it will not take a pasted image", async ({ page, serve }) => {
  const served = await openQ(page, serve);
  const uploads: string[] = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/api/media")) uploads.push(req.url());
  });
  const { form, field } = optGroup(page, "jobs");
  await dispatchPaste(field, SAMPLE_PNG);

  const cover = form.locator(".lf-compose-error");
  await expect(cover).toHaveText("Images can’t go in an answer");
  await expect(page.locator(".lf-fp-icon .lf-fp-error-dot")).toBeHidden();
  await dispatchPaste(field, SAMPLE_PNG);
  await expect(cover).toBeVisible();
  await expect(cover).toHaveText("Images can’t go in an answer");
  await cover.click();
  await expect(cover).toBeHidden();
  await expect(field).toBeFocused();
  await expectErrorWaitsInMenu(page, "Images can’t go in an answer");
  await expect(form.locator(".lf-compose-media")).toBeHidden();
  await expect(form.locator(".lf-compose-media img")).toHaveCount(0);
  expect(await field.evaluate((box) => (box as HTMLInputElement).value)).toBe("");
  expect(uploads).toEqual([]);
  expect((await served.readEvents()).filter((e) => e.kind === "action")).toEqual([]);
});

test("a refusal reads over the field whatever the page makes of paragraphs", async ({
  browser,
  serve,
}) => {
  const spaced = QUESTION_PAGE.replace(
    "</head>",
    "<style>main p { margin: 0 0 12px }</style></head>",
  );
  for (const reading of [true, false]) {
    await test.step(reading ? "reading" : "no theme", async () => {
      const page = await openPage(
        await browser.newPage(),
        (await serve(spaced, { reading })).url,
      );
      const { form, field } = optGroup(page, "jobs");
      await dispatchPaste(field, SAMPLE_PNG);
      await expect(form.getByText("Images can’t go in an answer")).toBeVisible();
    });
  }
});

test("an arrival cannot hide a question draft", async ({ page, serve }) => {
  const served = await openQ(page, serve);
  const { form, own } = optGroup(page, "jobs");
  const first = form.locator("leaf-text");
  const text = "Keep this answer even if another thread arrives first.";
  await writeField(first, text);

  const external = await served.appendEvent({
    kind: "comment",
    author: "agent",
    agent: "Indexer",
    revision: 1,
    anchor: { element: "jobs" },
    text: "A separate note on this question.",
  });
  await told(page);
  await expect(page.locator("#jobs .lf-page-thread")).toHaveCount(0);
  await expect(first).toBeVisible();
  await expect(first).toHaveJSProperty("value", text);

  await form.getByRole("button", { name: "Add", exact: true }).click();
  await roundTrip(page);
  await expect(own).toContainText(text);
  await expect(own).toHaveAttribute("selected", "");
  const roots = (await served.readEvents()).filter((e) => e.kind === "comment");
  expect(roots.map((e) => [e["anchor"], e["text"]])).toEqual([
    [{ element: "jobs" }, "A separate note on this question."],
  ]);
  expect(await answers(served, "jobs")).toEqual([{ value: [], words: [text] }]);
  await openThreads(page);
  await expect(page.locator(`.lf-fp-thread[data-lf-key="${external.id}"]`)).toHaveCount(
    1,
  );
});

test("a no-other group answers only from its options", async ({ page, serve }) => {
  await openQ(page, serve, QUESTION_PAGE.replace('id="jobs"', 'id="jobs" no-other'));
  await expect(page.locator("#jobs lf-option").first()).toBeVisible();
  await expect(page.locator("#jobs .lf-options-write")).toHaveCount(0);
  await expect(page.locator("#jobs lf-options-done")).toBeVisible();
  const below = await page.locator("#jobs").evaluate((group) => {
    const bottoms = [...group.querySelectorAll("lf-option, [part~=cell]")].map(
      (c) => c.getBoundingClientRect().bottom,
    );
    return group.getBoundingClientRect().bottom - Math.max(...bottoms);
  });
  expect(below).toBeLessThanOrEqual(2);
  await page.keyboard.press("q");
  await expectKeyFaces(page.locator("#jobs lf-options-done .lf-key-badge"), "4");
});

test(
  "Firefox's copy of a group builds no field",
  { tag: "@firefox" },
  async ({ browserName, page, serve }) => {
    test.skip(
      browserName !== "firefox",
      "exercises Firefox's cross-shadow range clone behavior",
    );
    await openQ(page, serve);
    const field = page.locator("#bracket .lf-options-write leaf-text");
    await field.focus();
    await rendered(page);
    await focusInPage.call("releaseFocus", page);
    await page.evaluate(() => {
      const win = window as Window & { copies?: string[] };
      win.copies = [];
      document.addEventListener("mouseup", () => {
        try {
          getSelection()?.getRangeAt(0).cloneContents();
          win.copies!.push("cloned");
        } catch (err) {
          win.copies!.push(err instanceof Error ? err.name : String(err));
        }
      });
    });
    await page.locator("#bracket-decision").scrollIntoViewIfNeeded();
    const pt = await wordPoint(page.locator("#br-steel"), "drop-in");
    const box = await field.boundingBox();
    expect(box).not.toBeNull();
    await select(page, [pt.x, pt.y], [box!.x + 230, box!.y + box!.height / 2], 15);
    await page.waitForFunction(
      () => ((window as Window & { copies?: string[] }).copies?.length ?? 0) > 0,
    );
    const seen = await page.evaluate(
      () => (window as Window & { copies?: string[] }).copies ?? [],
    );
    expect([["HierarchyRequestError"], ["cloned"]]).toContainEqual(seen);
    await rendered(page);
  },
);

test("on a phone options draw no keys and words answer", async ({ browser, serve }) => {
  const page = await openPage(
    await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    }),
    (await serve(QUESTION_PAGE)).baseUrl,
  );
  const mark = page.locator("#br-cedar .lf-pick");
  await mark.tap();
  await expect(mark).toBeFocused();
  await expect(mark).toHaveAttribute("aria-keyshortcuts", /(^| )2( |$)/);
  await expect(page.locator(".lf-key-badge[data-lf-key-face]")).toHaveCount(0);

  const { form, field, own } = optGroup(page, "bracket");
  await field.tap();
  await page.keyboard.type("Ask the neighbors");
  await page.keyboard.press("Enter");
  await page.keyboard.type("before the frost");
  await expect(field).toHaveJSProperty("value", "Ask the neighbors\nbefore the frost");
  await form.getByRole("button", { name: "Answer", exact: true }).tap();
  await roundTrip(page);
  await expect(own).toContainText("before the frost");
  await expect(field).toHaveJSProperty("value", "");
  await expect(page.locator("#br-cedar")).not.toHaveAttribute("selected", "");
});
