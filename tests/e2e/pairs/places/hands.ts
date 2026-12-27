/** Someone searching, or part of the way through a gesture. A gesture ends on what they
 *  aimed at, unless the version took that away, and never on something else. */
import { expect, type Page } from "playwright/test";
import {
  appendAgentReply,
  appendComment,
  openCaptureArea,
} from "../../browser/threads/support.ts";
import { centre, openThreads } from "../../harness/actions.ts";
import type { ServedPage } from "../../harness/serve.ts";
import {
  compose,
  panelMenu,
  PREVIEW,
  rendered,
  scrollSettled,
  wordBox,
} from "../../harness/waits.ts";
import type { Act, Place, Rig, Subject } from "../matrix.ts";

/** What each play aimed at, as its `enter` read it and its `then` compares it. */
const aims = new WeakMap<Rig, unknown>();
const aimed = <T>(rig: Rig) => aims.get(rig) as T;

/** A block whose reworded version makes `changes` to its words and keeps its ids. */
const block = (id: string, html: string, changes: readonly [string, string][]) => ({
  id,
  html,
  reworded: changes.reduce((words, [from, to]) => words.replaceAll(from, to), html),
});

const paragraph = block(
  "plan",
  '<p id="plan">We leave on Friday with the van, and the tents go in first. The stove goes in last, so that it can come out first.</p>',
  [["The stove goes in last, so that it can come out first", "Food is bought there"]],
);

const choice = (id: string, name: string, one: string, other: string) =>
  `<lf-group id="${id}-ask" label="${name}"><h2 id="${id}-h">${name}</h2><lf-options id="${id}">` +
  `<lf-option id="${id}-a" label="${one}">${one}, as planned</lf-option>` +
  `<lf-option id="${id}-b" label="${other}">${other}, as asked</lf-option></lf-options></lf-group>`;
const question = block(
  "when-ask",
  choice("when", "When do we leave?", "Friday", "Saturday"),
  [["as planned", "after lunch"]],
);
const WHEN = {
  question: { group: "when-ask", widget: "when", option: "when-b" },
} as const;
const SAME: Act = {
  event: {
    kind: "action",
    widget: "when",
    verb: "choose",
    detail: { value: ["when-a"] },
    answered: true,
  },
  sets: ["when"],
};
const questions = block(
  "asks",
  `<section id="asks">${choice("where", "Where do we stop?", "Hills", "Coast")}` +
    `${choice("when", "When do we leave?", "Friday", "Saturday")}` +
    `${choice("who", "Who drives?", "Sam", "Alex")}</section>`,
  [["as planned", "as before"]],
);

const passages = block(
  "notes",
  '<section id="notes"><p id="note-1">The tents go in first.</p>' +
    '<p id="note-2">The stove goes in last.</p>' +
    '<p id="note-3">The food is bought there.</p></section>',
  [["go in first", "went in first"]],
);

/** Three threads, one on each passage. They are in the second. */
async function threads(served: ServedPage): Promise<Subject> {
  const [, middle] = [1, 2, 3].map((n) => {
    const root = appendComment(served, `Is note ${n} right?`, {
      anchor: { element: `note-${n}` },
    });
    return {
      thread: root,
      message: root,
      said: appendAgentReply(served, root, `Yes, ${n} is.`, { responds: root }).id,
    };
  });
  return middle!;
}

const board = block(
  "chores",
  '<lf-board id="chores"><lf-column id="todo" label="To do">' +
    ["heater", "baffle", "camera"]
      .map(
        (id) =>
          `<lf-card id="${id}" label="The ${id}"><strong>${id}</strong></lf-card>`,
      )
      .join("") +
    '</lf-column><lf-column id="doing" label="Doing"></lf-column>' +
    '<lf-column id="done" label="Done"></lf-column></lf-board>',
  [["<strong>camera</strong>", "<strong>camera</strong> on its mount"]],
);
const move = (unit: string, value: string): Act => ({
  event: {
    kind: "action",
    widget: "chores",
    verb: "move",
    detail: { unit, value, rank: "i" },
  },
  sets: ["chores"],
});
const MOVES = {
  acts: { answer: move("baffle", "done"), part: move("camera", "done") },
};
const columnOf = (page: Page, card: string) =>
  page
    .locator(`#${card}`)
    .evaluateAll(([at]) => (at ? (at.closest("lf-column")?.id ?? "nowhere") : "gone"));

/** Whether the card stands in a column they never chose, once their move is over. */
async function moved({ page }: Rig, to: string): Promise<string[]> {
  const stands = await columnOf(page, "baffle");
  return ["todo", to, "gone"].includes(stands)
    ? []
    : [`the card is in ${stands}, not ${to} or where it was`];
}
const moves = (to: string) => (event: Readonly<Record<string, unknown>>) =>
  event["kind"] === "action" &&
  event["widget"] === "chores" &&
  JSON.stringify(event["detail"]).includes('"baffle"') &&
  JSON.stringify(event["detail"]).includes(`"${to}"`);

const playground = block(
  "tent",
  '<lf-playground id="tent" label="How big a tent?"><form>' +
    '<label>Nights <input type="range" name="nights" min="0" max="20" value="4"></label>' +
    '<label>People <input type="range" name="people" min="1" max="9" value="2"></label>' +
    '<label>Name <input name="who" autocomplete="off"></label>' +
    "<button>Use these</button></form><p>A tent.</p></lf-playground>",
  [["A tent.", "A tent, or two."]],
);
const tune = (values: Readonly<Record<string, number>>): Act => ({
  event: {
    kind: "action",
    widget: "tent",
    verb: "tune",
    detail: { values },
    answered: false,
  },
  sets: ["people"],
});
const TUNES = {
  acts: { part: tune({ nights: 4, people: 9 }) },
};
const settings = (page: Page) =>
  page
    .locator("#tent input")
    .evaluateAll((all) =>
      Object.fromEntries(
        all.map((at) => [
          (at as HTMLInputElement).name,
          (at as HTMLInputElement).value,
        ]),
      ),
    );

/** Where the keyboard is: the nearest ids and row keys round what holds focus. */
const standing = (page: Page) =>
  page.evaluate(() => {
    let at = document.activeElement;
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    if (!at || at === document.body) return "the page";
    const active = at.getAttribute("aria-activedescendant");
    const option =
      (at as Element & { ariaActiveDescendantElement?: Element | null })
        .ariaActiveDescendantElement ??
      (active && document.getElementById(active));
    const row = (option || at).closest("[data-lf-row], [data-lf-key], [id]");
    return (
      row?.getAttribute("data-lf-row") ??
      row?.getAttribute("data-lf-key") ??
      row?.id ??
      at.localName
    );
  });
const thread = (page: Page) => new URL(page.url()).searchParams.get("thread");
const selected = (page: Page) => page.evaluate(() => String(getSelection()).trim());
const quoted = (page: Page) =>
  page
    .locator("#lf-anchored-comment-box-quote")
    .allTextContents()
    .then(([words]) => words?.trim() ?? null);

/** The reaction the keyboard is on. */
const chosen = (page: Page) =>
  page
    .locator(".lf-response-options :focus")
    .allTextContents()
    .then(([words]) => words ?? null);
const chose = (option: string) => (event: Readonly<Record<string, unknown>>) =>
  event["verb"] === "choose" && JSON.stringify(event["detail"]).includes(`"${option}"`);

const same = (what: string, was: unknown, is: unknown): string[] =>
  JSON.stringify(was) === JSON.stringify(is)
    ? []
    : [`${what} was ${JSON.stringify(was)} and is ${JSON.stringify(is)}`];

const files = (...names: string[]) => ({
  files: names.map((name) => ({ path: `docs/${name}.md` })),
});

const searchBox = (page: Page, name: string | RegExp) =>
  page
    .getByRole("searchbox", { name })
    .or(page.getByRole("combobox", { name }))
    .or(page.getByRole("textbox", { name }))
    .first();

const TENTS = "tents go in first";
/** Whether `words` are those, with or without the full stop that a drag to their end may take. */
const tents = (words: string) => words.replace(/\.$/, "") === TENTS;

export const HANDS: readonly Place[] = [
  {
    name: "search the page",
    settles: true,
    block: paragraph,
    async enter({ page }) {
      await page.keyboard.press("/");
      await expect(searchBox(page, "Search page text")).toBeFocused();
    },
  },
  {
    name: "search the threads",
    settles: true,
    block: passages,
    seed: threads,
    async enter({ page }) {
      await openThreads(page);
      await page.keyboard.press("/");
      await expect(page.locator(".lf-floating-panel input:focus")).toHaveCount(1);
    },
  },
  {
    name: "search the menu",
    settles: true,
    block: paragraph,
    async enter({ page }) {
      await panelMenu(page);
      const field = searchBox(page, "Search menu");
      await field.click();
      await expect(field).toBeFocused();
    },
  },
  {
    name: "search the shortcuts",
    settles: true,
    block: paragraph,
    async enter({ page }) {
      await page.keyboard.press("?");
      const field = searchBox(page, "Search commands");
      await field.click();
      await expect(field).toBeFocused();
    },
  },
  {
    name: "search a file tree",
    settles: true,
    lowercases: true,
    packages: ["file-tree"],
    block: block(
      "files",
      '<section id="files"><p id="files-lead">The files.</p>' +
        '<lf-file-tree id="tree" source="files" label="Files"></lf-file-tree></section>',
      [["The files.", "All the files."]],
    ),
    subject: { source: "files", next: files("alpha", "beta", "delta", "guide") },
    async seed(served) {
      await served.setData("files", files("alpha", "beta", "gamma", "guide"));
      return {};
    },
    async enter({ page }) {
      const row = page.locator("#files").getByRole("treeitem").last();
      await row.click();
      await page.keyboard.press("g");
      const field = page.locator("#files input");
      await expect(field).toBeFocused();
      await page.keyboard.press("Backspace");
      await expect(field).toBeFocused();
    },
  },
  {
    name: "search a filtered table",
    settles: true,
    packages: ["default"],
    block: block(
      "find",
      '<lf-filter id="find" by="Status"><table id="runs"><thead><tr><th>Run</th><th>Status</th></tr></thead><tbody>' +
        "<tr><td>Fix the login</td><td>Merged</td></tr><tr><td>Cache the index</td><td>Failed</td></tr>" +
        "</tbody></table></lf-filter>",
      [["Cache the index", "Cache the whole index"]],
    ),
    async enter({ page }) {
      const field = page.locator("#find input").first();
      await field.click();
      await expect(field).toBeFocused();
    },
  },
  {
    name: "a menu's row",
    types: false,
    block: paragraph,
    async enter(rig) {
      const { page } = rig;
      await panelMenu(page);
      await searchBox(page, "Search menu").click();
      for (let n = 0; n < 2; n++) await page.keyboard.press("ArrowDown");
      aims.set(rig, await standing(page));
      expect(aimed(rig)).toBe("versions");
    },
    async then(rig) {
      const { page } = rig;
      const wrong = same("the row they are on", aimed(rig), await standing(page));
      await page.keyboard.press("Enter");
      await rendered(page);
      const open = await page
        .locator(".lf-floating-panel")
        .getAttribute("data-lf-open");
      return open === "versions" ? wrong : [...wrong, `Enter opened ${open}`];
    },
  },
  {
    name: "a comment box's reactions",
    types: false,
    block: paragraph,
    async enter(rig) {
      const { page } = rig;
      await compose(page, "#plan");
      await page.getByRole("button", { name: "Other responses", exact: true }).click();
      await expect(page.locator(".lf-response-options")).toBeVisible();
      await page.keyboard.press("e");
      await page.keyboard.press("ArrowRight");
      aims.set(rig, await chosen(page));
      expect(aimed(rig)).toBeTruthy();
    },
    async then(rig) {
      const { page } = rig;
      const was = aimed<string>(rig);
      const wrong = same("the reaction they are on", was, await chosen(page));
      await page.keyboard.press("Enter");
      return wrong;
    },
    own: (event) => event.kind === "comment" && JSON.stringify(event).includes("plan"),
  },
  {
    name: "drag a card",
    types: false,
    pressed: true,
    packages: ["default"],
    block: board,
    subject: MOVES,
    async enter({ page }) {
      await page.locator("#baffle").hover();
      const [x, y] = await centre(page.locator("#baffle .lf-grip"));
      const [column] = await centre(page.locator("#doing"));
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(column, y, { steps: 8 });
    },
    async then(rig) {
      const { page } = rig;
      const to = page.locator("#done");
      if (await to.count()) {
        const [x, y] = await centre(to);
        await page.mouse.move(x, y, { steps: 8 });
      }
      await page.mouse.up();
      await rendered(page);
      return moved(rig, "done");
    },
    own: moves("done"),
  },
  {
    name: "move a card by keys",
    types: false,
    packages: ["default"],
    block: board,
    subject: MOVES,
    async enter({ page }) {
      await page.locator("#baffle .lf-grip").focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("ArrowRight");
    },
    async then(rig) {
      const { page } = rig;
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Enter");
      await rendered(page);
      return moved(rig, "done");
    },
    own: moves("done"),
  },
  {
    name: "drag a slider",
    types: false,
    pressed: true,
    packages: ["playground"],
    block: playground,
    subject: TUNES,
    async enter(rig) {
      const { page } = rig;
      await page.locator("#tent [name=people]").focus();
      await page.keyboard.press("ArrowRight");
      const box = (await page.locator("#tent [name=nights]").boundingBox())!;
      await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, {
        steps: 6,
      });
      aims.set(rig, (await settings(page))["nights"]);
    },
    async then(rig) {
      const { page } = rig;
      const wrong = (await page.locator("#tent").count())
        ? same("the slider", aimed(rig), (await settings(page))["nights"])
        : [];
      await page.mouse.up();
      await rendered(page);
      return [
        ...wrong,
        ...((await page.locator("#tent").count())
          ? same("the slider let go of", aimed(rig), (await settings(page))["nights"])
          : []),
      ];
    },
    own: ({ verb, widget }) => verb === "tune" && widget === "tent",
  },
  {
    name: "drag over words",
    types: false,
    pressed: true,
    block: paragraph,
    async enter({ page }) {
      const words = await wordBox(page.locator("#plan"), TENTS);
      const y = words.y + words.height / 2;
      await page.mouse.move(Math.floor(words.x), y);
      await page.mouse.down();
      await page.mouse.move(words.x + words.width / 2, y, { steps: 6 });
    },
    async then({ page }) {
      const plan = page.locator("#plan");
      if (await plan.count()) {
        const words = await wordBox(plan, TENTS);
        await page.mouse.move(words.right, words.y + words.height / 2, { steps: 6 });
      }
      await page.mouse.up();
      await rendered(page);
      const now = await selected(page);
      return tents(now) || (now === "" && !(await plan.count()))
        ? []
        : [`selected ${JSON.stringify(now)}`];
    },
  },
  {
    name: "words selected, then c",
    types: false,
    block: paragraph,
    async enter({ page }) {
      const words = await wordBox(page.locator("#plan"), TENTS);
      const y = words.y + words.height / 2;
      await page.mouse.move(Math.floor(words.x), y);
      await page.mouse.down();
      await page.mouse.move(words.right, y, { steps: 6 });
      await page.mouse.up();
      expect(tents(await selected(page))).toBe(true);
    },
    async then({ page }) {
      await page.keyboard.press("c");
      await rendered(page);
      await page.waitForTimeout(500);
      const quote = await quoted(page);
      const gone = (await page.locator("#plan").count()) === 0;
      return quote?.includes(TENTS) || (gone && quote === null)
        ? []
        : [`c comments on ${JSON.stringify(quote ?? (await standing(page)))}`];
    },
  },
  {
    name: "draw a circle",
    types: false,
    pressed: true,
    block: paragraph,
    async enter({ page }) {
      await page.keyboard.press("w");
      const box = (await page.locator("#plan").boundingBox())!;
      await page.mouse.move(box.x + 40, box.y + 6);
      await page.mouse.down();
      await page.mouse.move(box.x + 160, box.y + 10, { steps: 6 });
    },
    async then({ page }) {
      const plan = page.locator("#plan");
      const box = (await plan.count()) ? await plan.boundingBox() : null;
      if (box) {
        await page.mouse.move(box.x + 160, box.y + box.height - 4, { steps: 4 });
        await page.mouse.move(box.x + 40, box.y + 8, { steps: 4 });
      }
      await page.mouse.up();
      await rendered(page);
      if (!box) return [];
      const marks = await page.locator(".lf-drawing-mark").count();
      const boxes = await page.locator(".lf-anchored-comment-box").count();
      return marks === 1 && boxes === 1
        ? []
        : [`${marks} drawings and ${boxes} comment boxes stand`];
    },
  },
  {
    name: "capture an area",
    types: false,
    pressed: true,
    block: paragraph,
    async enter({ page }) {
      await openCaptureArea(page);
      const box = (await page.locator("#plan").boundingBox())!;
      await page.mouse.move(box.x + 10, box.y + 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 200, box.y + 20, { steps: 4 });
    },
    async then({ page }) {
      await page.mouse.move(700, 480, { steps: 4 });
      await page.mouse.up();
      const box = page.locator(".lf-anchored-comment-box, .lf-fp-field").first();
      await expect(box).toBeVisible();
      await page.waitForTimeout(1500);
      const pictures = await page
        .locator("img[src*='media/'], img[src^='blob:'], .lf-draft-shelf img")
        .count();
      return pictures ? [] : ["no picture came of the area"];
    },
  },
  {
    name: "walk the threads",
    types: false,
    block: passages,
    seed: threads,
    async enter(rig) {
      const { page, subject } = rig;
      await page.keyboard.press("t");
      await scrollSettled(page);
      for (let n = 0; n < 3 && thread(page) !== subject.thread; n++) {
        await page.keyboard.press("t");
        await scrollSettled(page);
      }
      expect(thread(page)).toBe(subject.thread);
      aims.set(rig, await standing(page));
    },
    async then(rig) {
      const { page, served, subject } = rig;
      // Their own Resolve, from any window, takes the card on (`standingRepliesAtom`).
      const resolved = (await served.readEvents()).some(
        ({ kind, author }) => kind === "resolve" && author === "user",
      );
      const wrong = resolved ? [] : same("the thread", subject.thread, thread(page));
      await page.keyboard.press("t");
      await scrollSettled(page);
      const next = thread(page);
      return next && (resolved || next !== subject.thread)
        ? wrong
        : [...wrong, `t went from it to ${next}`];
    },
  },
  {
    name: "walk the questions",
    types: false,
    packages: ["default"],
    block: questions,
    subject: WHEN,
    async enter(rig) {
      const { page } = rig;
      for (let n = 0; n < 2; n++) {
        await page.keyboard.press("q");
        await scrollSettled(page);
      }
      const at = await standing(page);
      expect(at).toMatch(/^when/);
      aims.set(rig, at);
    },
    async then(rig) {
      const { page } = rig;
      const here = await standing(page);
      const gone = (await page.locator("#asks").count()) === 0;
      const wrong = gone ? [] : same("the keyboard's place", aimed(rig), here);
      await page.keyboard.press("q");
      await scrollSettled(page);
      const next = await standing(page);
      return gone || /^(who|where)/.test(next)
        ? wrong
        : [...wrong, `q went to ${next}`];
    },
  },
  {
    name: "walk the Tab stops",
    types: false,
    packages: ["default"],
    block: questions,
    subject: WHEN,
    async enter(rig) {
      const { page } = rig;
      await page.locator("#where-h").click();
      for (let n = 0; n < 9 && !(await standing(page)).startsWith("when"); n++)
        await page.keyboard.press("Tab");
      const at = await standing(page);
      expect(at).toMatch(/^when/);
      aims.set(rig, at);
    },
    async then(rig) {
      const { page } = rig;
      const gone = (await page.locator("#asks").count()) === 0;
      const here = await standing(page);
      const wrong =
        gone || here === "when-ask"
          ? []
          : same("the keyboard's place", aimed(rig), here);
      await page.keyboard.press("Tab");
      const next = await standing(page);
      return gone || /^(when|who)/.test(next)
        ? wrong
        : [...wrong, `Tab went to ${next}`];
    },
  },
  {
    name: "a preview under the pointer",
    types: false,
    block: passages,
    seed: threads,
    async enter({ page }) {
      await page.locator(".lf-fp-icon").hover();
      await expect(page.locator(PREVIEW)).toBeVisible();
    },
    async then({ page }) {
      const [x, y] = await centre(page.locator(".lf-fp-icon"));
      await page.mouse.click(x, y);
      await rendered(page);
      return (await page.locator(".lf-floating-panel[data-lf-open=threads]").count())
        ? []
        : ["a press on the icon didn't open Threads"];
    },
  },
  {
    name: "a row in Threads",
    types: false,
    block: passages,
    seed: threads,
    async enter(rig) {
      const { page, subject } = rig;
      await openThreads(page);
      await page.keyboard.press("ArrowDown");
      for (let n = 0; n < 4 && (await standing(page)) !== subject.thread; n++)
        await page.keyboard.press("ArrowDown");
      expect(await standing(page)).toBe(subject.thread);
    },
    async then({ page, subject }) {
      const wrong = same("the row", subject.thread, await standing(page));
      await page.keyboard.press("Enter");
      await rendered(page);
      const opened = thread(page);
      return opened === subject.thread ? wrong : [...wrong, `Enter opened ${opened}`];
    },
  },
  {
    name: "press an option",
    types: false,
    pressed: true,
    packages: ["default"],
    block: question,
    subject: { ...WHEN, acts: { same: SAME } },
    async enter({ page }) {
      await page.mouse.move(...(await centre(page.locator("#when-a"))));
      await page.mouse.down();
    },
    async then({ page }) {
      await page.mouse.up();
      await rendered(page);
      return [];
    },
    own: chose("when-a"),
  },
  {
    name: "click an option",
    types: false,
    packages: ["default"],
    block: question,
    subject: { ...WHEN, acts: { same: SAME } },
    enter: async ({ page }) =>
      page.mouse.move(...(await centre(page.locator("#when-a")))),
    async then({ page }) {
      await page.mouse.down();
      await page.mouse.up();
      await rendered(page);
      return [];
    },
    own: chose("when-a"),
  },
];
