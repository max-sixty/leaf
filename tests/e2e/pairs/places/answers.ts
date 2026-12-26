/** Someone answering in a widget, or writing in a field that a widget or the page holds. */
import fs from "node:fs";
import path from "node:path";
import { expect, type Locator } from "playwright/test";
import {
  appendAgentReply,
  appendComment,
  PANEL_REPLY,
} from "../../browser/threads/support.ts";
import { card } from "../../browser/widgets/deck-helpers.ts";
import { openPanelThread, textField } from "../../harness/actions.ts";
import { runLeaf } from "../../harness/serve.ts";
import { compose, tabOnto, told } from "../../harness/waits.ts";
import type { Act, Block, Place, Rig } from "../matrix.ts";

const question: Block = {
  id: "which-ask",
  html:
    '<lf-group id="which-ask" label="When do we leave?"><h2 id="which-h">When do we leave?</h2><lf-options id="which">' +
    '<lf-option id="fri" label="Friday">Friday, by van</lf-option><lf-option id="sat" label="Saturday">Saturday, by train</lf-option></lf-options></lf-group>',
  reworded:
    '<lf-group id="which-ask" label="Which day do we leave?"><h2 id="which-h">Which day do we leave?</h2><lf-options id="which">' +
    '<lf-option id="fri" label="Friday">Friday after lunch</lf-option><lf-option id="sat" label="Saturday">Saturday at eight</lf-option></lf-options></lf-group>',
};
const changed = (block: Block, change: (html: string) => string): Block => ({
  id: block.id,
  html: change(block.html),
  reworded: change(block.reworded),
});
const block = (id: string, html: string, ...words: readonly [string, string][]) => ({
  id,
  html,
  reworded: words.reduce((all, [was, is]) => all.replaceAll(was, is), html),
});

const act = (
  widget: string,
  verb: string,
  detail: Readonly<Record<string, unknown>>,
  answered: boolean,
  ...sets: readonly string[]
): Act => ({ event: { kind: "action", widget, verb, detail, answered }, sets });

/** Presses `target`, and waits until the log and the page have what it made. */
async function make({ page, served }: Rig, act: () => Promise<unknown>) {
  const before = (await served.readEvents()).length;
  await act();
  await expect
    .poll(async () => (await served.readEvents()).length, { timeout: 15_000 })
    .toBeGreaterThan(before);
  await told(page);
}

async function into(field: Locator): Promise<void> {
  await field.click();
  await expect(field).toBeFocused();
}
const elseIn = (rig: Rig, widget: string) =>
  into(
    textField(rig.page.locator(`#${widget} .lf-options-write`), {
      name: "Something else",
      exact: true,
    }),
  );
const which = { group: "which-ask", widget: "which", option: "sat" };

const FIELD = '<p><label>Who comes along <input id="guest" name="guest"></label></p>';
const pageField = ({ page }: Rig) => into(page.locator("#guest"));

const deck = (body: string) =>
  block(
    "deck",
    '<lf-deck id="deck">' +
      card("store", "Bring the stove?", body) +
      card("beta", "Bring the kayak?") +
      "</lf-deck>",
    ["Bring the stove?", "Shall the stove come?"],
  );
const inDeck = {
  packages: ["deck"],
  subject: {
    question: { group: "store-ask", widget: "store-choice", option: "store-yes" },
    acts: {
      part: act("beta-choice", "choose", { value: ["beta-no"] }, true, "beta-choice"),
    },
  },
} as const;

const TABLE = block(
  "kit-ask",
  '<lf-group id="kit-ask" label="What stays at home?"><h2 id="kit-h">What stays at home?</h2><lf-table id="kit" answers="Pack, Leave"><table>' +
    "<thead><tr><th>Thing</th><th>Weight</th></tr></thead><tbody>" +
    ["stove", "lamp", "kettle", "chair"]
      .map(
        (name) =>
          `<tr id="${name}" data-answer="Pack"><td>The ${name}</td><td>Two kilos</td></tr>`,
      )
      .join("") +
    "</tbody></table></lf-table></lf-group>",
  ["Two kilos", "2 kg"],
);
const ruling = (row: string, answer: string) =>
  act("kit", "answer", { row, answer }, false, row);
const DONE = act(
  "kit",
  "done",
  {
    answered: { stove: "Leave" },
    changed: ["stove"],
    left: { lamp: "Pack", kettle: "Pack", chair: "Pack" },
  },
  true,
);
const mark = (row: string, answer: string) => `#${row} [data-lf-answer=${answer}]`;

/** A playground as a person has it who has set the tent to small and written a note. */
const PLAYGROUND = block(
  "pitch",
  '<div id="pitch"><lf-playground id="plan-form" label="How do we pitch it?"><form><fieldset>' +
    '<fieldset id="tent"><legend>Tent</legend><label><input type="radio" name="tent" value="big" checked> Big</label><label><input type="radio" name="tent" value="small"> Small</label></fieldset>' +
    '<label>Pegs <input type="range" name="pegs" min="0" max="24" value="12"></label>' +
    '<label>Fire <input type="checkbox" name="fire"></label>' +
    '<label>Note <input type="text" name="note"></label>' +
    '<label>Reason <textarea name="reason"></textarea></label>' +
    "</fieldset><footer><button>Use this</button></footer></form></lf-playground></div>",
  ["How do we pitch it?", "How shall we pitch it?"],
  ["Pegs", "Number of pegs"],
);
const HERE = { tent: "small", note: "Near the trees" };
const tune = (values: Readonly<Record<string, unknown>>) =>
  act("plan-form", "tune", { values }, false, "pegs");

const RUNS = block(
  "runs-filter",
  '<lf-filter id="runs-filter" by="Status" numbers="Cost:£"><table id="runs"><thead><tr><th>Run</th><th>Status</th><th>Cost</th></tr></thead><tbody>' +
    [
      ["North", "Open", 3],
      ["South", "Shut", 8],
      ["East", "Open", 21],
    ]
      .map(
        ([run, status, cost]) =>
          `<tr><td>${run} road</td><td>${status}</td><td>£${cost}</td></tr>`,
      )
      .join("") +
    "</tbody></table></lf-filter>",
  [" road", " lane"],
);

/** What a press left of this person's own answer. */
async function stands(
  { served, page }: Rig,
  reads: (detail: Readonly<Record<string, unknown>>) => boolean,
  widget: string,
  shown: Locator,
): Promise<string[]> {
  await told(page);
  const last = (await served.readEvents()).findLast(
    (event) => event.kind === "action" && event["widget"] === widget,
  );
  const detail = (last?.["detail"] ?? {}) as Record<string, unknown>;
  return [
    ...(reads(detail) ? [] : [`the log's answer is ${JSON.stringify(detail)}`]),
    ...((await shown.getAttribute("aria-checked")) === "true"
      ? []
      : ["the page shows it as not picked"]),
  ];
}

/** Presses Done, and says whether it is done. */
async function pressDone({ page }: Rig, done: Locator): Promise<string[]> {
  await done.click();
  await told(page);
  return (await done.getAttribute("aria-pressed")) === "true"
    ? []
    : ["the press left it not done"];
}

export const ANSWERS: readonly Place[] = [
  {
    name: "something else",
    block: question,
    subject: { question: which },
    enter: (rig) => elseIn(rig, "which"),
  },
  {
    name: "something else, already answered",
    block: question,
    subject: {
      question: { ...which, option: "fri" },
      acts: { same: act("which", "choose", { value: ["sat"] }, true) },
    },
    first: (rig) => make(rig, () => rig.page.locator("#sat .lf-pick").click()),
    enter: (rig) => elseIn(rig, "which"),
  },
  {
    name: "something else, of several",
    block: changed(question, (html) =>
      html.replace('id="which">', 'id="which" multiple>'),
    ),
    subject: {
      question: which,
      acts: {
        answer: act("which", "choose", { value: ["fri", "sat"] }, false, "sat"),
        same: act("which", "choose", { value: ["fri"] }, false),
        done: act("which", "answer", { value: ["fri"] }, true),
        words: act(
          "which",
          "choose",
          { value: ["fri"], words: ["Whenever Sam is free"] },
          false,
        ),
      },
    },
    first: (rig) => make(rig, () => rig.page.locator("#fri .lf-pick").click()),
    enter: (rig) => elseIn(rig, "which"),
  },
  {
    name: "something else in a deck",
    block: deck(""),
    ...inDeck,
    enter: (rig) => elseIn(rig, "store-choice"),
  },
  {
    name: "reply under a question in a message",
    block: block("plan", '<p id="plan">We leave on Friday with the van.</p>', [
      "Friday",
      "Saturday",
    ]),
    async seed(served) {
      const thread = appendComment(served, "How long is it?");
      const said = appendAgentReply(
        served,
        thread,
        'Two days. Which way?<lf-options id="way"><lf-option id="coast">Coast</lf-option><lf-option id="hill">Hill</lf-option></lf-options>',
      ).id;
      return {
        thread,
        said,
        question: { group: "way", widget: "way", option: "hill" },
      };
    },
    async enter(rig) {
      await openPanelThread(rig.page, rig.subject.thread!);
      await into(rig.page.locator(PANEL_REPLY));
    },
  },
  {
    name: "note on a table's row",
    block: TABLE,
    packages: ["table"],
    subject: {
      acts: {
        answer: ruling("lamp", "Leave"),
        same: ruling("stove", "Leave"),
        done: DONE,
        part: ruling("kettle", "Leave"),
        late: ruling("chair", "Leave"),
      },
    },
    first: (rig) => make(rig, () => rig.page.locator(mark("stove", "Leave")).click()),
    async enter({ page }) {
      await tabOnto(page.locator("#stove"));
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("c");
      await expect(textField(page).and(page.locator(":focus"))).toHaveCount(1);
    },
  },
  {
    name: "text in a playground",
    block: PLAYGROUND,
    packages: ["playground"],
    subject: {
      acts: {
        answer: act(
          "plan-form",
          "choose",
          {
            values: { ...HERE, pegs: 12, fire: false, reason: "" },
            changed: ["tent", "note"],
          },
          true,
        ),
        part: tune({ ...HERE, pegs: 20 }),
        late: tune({ pegs: 20 }),
      },
    },
    own: ({ kind, ...event }) => kind === "action" && event["verb"] === "tune",
    async first(rig) {
      const { page } = rig;
      await page.locator("[name=tent][value=small]").check();
      await page.locator("[name=note]").fill(HERE.note);
      await make(rig, () => page.locator("[name=pegs]").focus());
    },
    enter: ({ page }) => into(page.locator("[name=reason]")),
  },
  {
    name: "field of a page's form",
    block: block(
      "booking",
      `<form id="booking"><p>Book the site.</p>${FIELD}<p><label><input type="checkbox" name="dog"> A dog comes</label></p></form>`,
      ["Book the site.", "Reserve the site."],
    ),
    first: ({ page }) => page.locator("[name=dog]").check(),
    enter: pageField,
  },
  {
    name: "page's field in a question",
    block: changed(question, (html) => html.replace("</h2>", `</h2>${FIELD}`)),
    subject: { question: which },
    enter: pageField,
  },
  {
    name: "page's field in a deck",
    block: deck(FIELD),
    ...inDeck,
    enter: pageField,
  },
  {
    name: "comment on a suggestion",
    block: block(
      "rule",
      '<div id="rule"><lf-suggestion id="rule-change"><lf-old><p id="rule-old">Fill every bottle each morning.</p></lf-old><lf-new><p id="rule-new">Fill a bottle when it is half empty.</p></lf-new></lf-suggestion></div>',
      ["half empty", "nearly empty"],
    ),
    subject: { suggestion: "rule-change" },
    enter: ({ page }) => compose(page, "#rule-new"),
  },
  {
    name: "filter's search",
    block: RUNS,
    enter: ({ page }) => into(page.locator("#runs-filter [type=search]")),
  },
  {
    name: "filter's number",
    block: RUNS,
    settles: true,
    async enter({ page }) {
      const from = page.getByRole("textbox", { name: "Cost from" });
      await into(from);
      await from.press("ControlOrMeta+a");
      await from.press("Delete");
    },
  },
  {
    name: "search over a question's options",
    block: changed(question, (html) =>
      html
        .replace("<lf-options", '<lf-filter id="which-find"><lf-options')
        .replace("</lf-options>", "</lf-options></lf-filter>"),
    ),
    subject: { question: which },
    enter: ({ page }) => into(page.locator("#which-find [type=search]")),
  },
  {
    name: "file editor",
    block: block(
      "kit-file",
      '<div id="kit-file"><h2>Kit</h2><lf-file-editor id="kit-editor" source="kit"></lf-file-editor></div>',
      ["<h2>Kit", "<h2>What we bring"],
    ),
    packages: ["file-editor"],
    async seed(served, env) {
      const file = path.join(path.dirname(served.pageDir), "kit.txt");
      fs.writeFileSync(file, "Rope\nLamp\n", "utf8");
      await runLeaf(["file", "bind", served.pageDir, "kit", file], env);
      return {};
    },
    async enter({ page }) {
      await into(page.getByRole("textbox", { name: "File contents", exact: true }));
      await page.keyboard.press("ControlOrMeta+End");
    },
  },
  {
    name: "diff's search",
    block: block(
      "patch-wrap",
      '<div id="patch-wrap"><h2>The change</h2><lf-diff id="patch"><pre>\n' +
        ["one", "two"]
          .map(
            (name) =>
              `diff --git a/${name}.py b/${name}.py\n--- a/${name}.py\n+++ b/${name}.py\n@@ -1,2 +1,2 @@\n def ${name}():\n-    return "plastic"\n+    return "steel"\n`,
          )
          .join("") +
        "</pre></lf-diff></div>",
      ["The change", "What changed"],
    ),
    packages: ["diff"],
    enter: ({ page }) => into(page.locator("#patch [type=search]")),
  },
  {
    name: "picking an option",
    block: question,
    types: false,
    subject: {
      question: { ...which, option: "fri" },
      acts: { same: act("which", "choose", { value: ["sat"] }, true, "which") },
    },
    own: (event) => event["widget"] === "which",
    enter: ({ page }) => page.locator("#sat .lf-pick").hover(),
    async then(rig) {
      const pick = rig.page.locator("#sat .lf-pick");
      await pick.click();
      return stands(
        rig,
        ({ value }) => JSON.stringify(value) === '["sat"]',
        "which",
        pick.and(rig.page.locator("[aria-checked]")).or(pick.locator("[aria-checked]")),
      );
    },
  },
  {
    name: "marking a table's row",
    block: TABLE,
    packages: ["table"],
    types: false,
    subject: {
      acts: {
        answer: ruling("lamp", "Pack"),
        same: ruling("lamp", "Leave"),
        part: ruling("kettle", "Leave"),
      },
    },
    own: (event) => event["widget"] === "kit",
    enter: ({ page }) => page.locator(mark("lamp", "Leave")).hover(),
    async then(rig) {
      const pick = rig.page.locator(mark("lamp", "Leave"));
      await pick.click();
      return stands(
        rig,
        ({ answer }) => answer === "Leave",
        "kit",
        pick.locator("[aria-checked]"),
      );
    },
  },
  {
    name: "pressing a question's Done",
    block: changed(question, (html) =>
      html.replace('id="which">', 'id="which" multiple>'),
    ),
    types: false,
    subject: {
      acts: { same: act("which", "answer", { value: ["fri"] }, true) },
    },
    own: (event) => event["widget"] === "which",
    first: (rig) => make(rig, () => rig.page.locator("#fri .lf-pick").click()),
    enter: ({ page }) => page.locator("#which .lf-done").hover(),
    then: (rig) => pressDone(rig, rig.page.locator("#which .lf-done")),
  },
  {
    name: "pressing a table's Done",
    block: TABLE,
    packages: ["table"],
    types: false,
    subject: { acts: { same: DONE } },
    own: (event) => event["widget"] === "kit",
    first: (rig) => make(rig, () => rig.page.locator(mark("stove", "Leave")).click()),
    enter: ({ page }) => page.locator("#kit .lf-table-done").hover(),
    then: (rig) => pressDone(rig, rig.page.locator("#kit .lf-table-done")),
  },
];
