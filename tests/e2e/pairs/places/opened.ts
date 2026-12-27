/** Someone whose caret an opening put in a box, by a press or a key somewhere else. They
 *  have done nothing in the box yet, which Leaf may read as not writing there. */
import { expect, type Locator, type Page } from "playwright/test";
import type * as ThreadsInPanel from "../../../../dev/leaf_dev/in_page/threads_in_panel.ts";
import {
  appendAgentReply,
  appendComment,
  drawOver,
  markerFor,
  openCaptureArea,
} from "../../browser/threads/support.ts";
import { openThreads, threadRow } from "../../harness/actions.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  pressDraftControl,
  rendered,
  scrollSettled,
  wordBox,
} from "../../harness/waits.ts";
import { caretGiven, type Place, type Rig, untouched } from "../matrix.ts";
import { ANSWERS } from "./answers.ts";
import { HANDS } from "./hands.ts";
import { TALK } from "./talk.ts";
import { WRITING } from "./writing.ts";

const threadsInPanel = inPage<typeof ThreadsInPanel>(
  "dev/leaf_dev/in_page/threads_in_panel.js",
);

const PRESSED = [...TALK, ...WRITING, ...ANSWERS, ...HANDS];

const given =
  (enter: Place["enter"]): Place["enter"] =>
  async (rig) => {
    await untouched(rig.page);
    await enter(rig);
    await caretGiven(rig.page);
  };

/** The place `name`, come into by `enter` rather than by a press in its box. */
function opened(name: string, how: string, enter: Place["enter"]): Place {
  const place = PRESSED.find((each) => each.name === name);
  if (!place) throw new Error(`no place is called ${name}`);
  return { ...place, name: `${name}, ${how}`, opened: true, enter: given(enter) };
}

const row = async ({ page, subject }: Rig) => threadRow(page, subject.thread!);

/** Goes to the thread's row in Threads by the arrow keys, and opens it. */
async function enterRow(rig: Rig): Promise<void> {
  const { page } = rig;
  const at = await row(rig);
  await openThreads(page);
  await expect(async () => {
    await page.keyboard.press("ArrowDown");
    expect(await at.evaluate((node) => node.contains(document.activeElement))).toBe(
      true,
    );
  }).toPass();
  await page.keyboard.press("Enter");
}

const inPanel =
  (open: (rig: Rig) => Promise<void>): Place["enter"] =>
  async (rig) => {
    await threadsInPanel.call("choose", rig.page);
    await open(rig);
  };
const pressRow = async (rig: Rig) => (await row(rig)).click();

/** Goes to `field` by the code that Go to draws on it. */
async function goTo(page: Page, field: Locator): Promise<void> {
  await field.scrollIntoViewIfNeeded();
  await rendered(page);
  await page.keyboard.press("g");
  const hints = page.locator('.lf-go-to-hint[data-lf-go-to-kind="Field"]');
  await expect(hints).not.toHaveCount(0);
  const { x, y } = (await field.boundingBox())!;
  const codes = await hints.evaluateAll((all) =>
    all.map((hint) => {
      const box = hint.getBoundingClientRect();
      return { code: hint.getAttribute("data-lf-hint-code")!, x: box.x, y: box.y };
    }),
  );
  const away = (hint: { x: number; y: number }) => Math.hypot(hint.x - x, hint.y - y);
  codes.sort((a, b) => away(a) - away(b));
  await page.keyboard.type(codes[0]!.code);
}
const byCode = (name: string, field: string) =>
  opened(name, "by its Go to code", ({ page }) =>
    goTo(page, page.locator(field).first()),
  );

/** Walks to the question with `q`, and takes the digit of its own field. */
const byDigit =
  (digit: string): Place["enter"] =>
  async ({ page }) => {
    await page.keyboard.press("q");
    await scrollSettled(page);
    await page.keyboard.press(digit);
  };

const threads = (about: string): Place[] => {
  const card = `reply in a card${about}`;
  const anchor = about ? "which" : "plan";
  return [
    ...(about
      ? []
      : [
          opened(card, "opened by its passage", async ({ page }) => {
            const plan = page.locator("#plan");
            await plan.scrollIntoViewIfNeeded();
            const words = await wordBox(plan, "tents go in first");
            await page.mouse.click(words.x + 20, words.y + words.height / 2);
          }),
        ]),
    opened(card, "opened by its marker", ({ page }) => markerFor(page, anchor).click()),
    opened(card, "opened by its row in Threads", pressRow),
    opened(card, "opened by Enter on its row in Threads", enterRow),
    opened(card, "opened by t, then c", async ({ page }) => {
      await page.keyboard.press("t");
      await scrollSettled(page);
      await page.keyboard.press("c");
    }),
    opened(
      `reply in the panel${about}`,
      "opened by its row in Threads",
      inPanel(pressRow),
    ),
    opened(
      `reply in the panel${about}`,
      "opened by Enter on its row in Threads",
      inPanel(enterRow),
    ),
  ];
};

/** `place` with a thread that the agent hasn't answered, so that taking back its comment
 *  takes the thread away. */
const unanswered = (
  place: Place,
  anchor: Readonly<Record<string, unknown>>,
): Place => ({
  ...place,
  name: `${place.name}, unanswered`,
  async seed(served, env) {
    const data = place.packages?.includes("diff") && (await diff.seed!(served, env));
    const thread = appendComment(served, "How long is it?", { anchor });
    return { ...data, thread, message: thread, draft: `reply:${thread}` };
  },
});

const diff = PRESSED.find(({ name }) => name === "comment on a line of a diff")!;

const LINE = {
  element: "patch",
  datum: JSON.stringify(["packing.txt", "new", "stove, last"]),
  source: "packing-patch",
};
const onLine: Place = {
  ...diff,
  name: "reply on a line of a diff, opened by its row in Threads",
  opened: true,
  async seed(served, env) {
    const subject = await diff.seed!(served, env);
    const thread = appendComment(served, "How long is it?", { anchor: LINE });
    const said = appendAgentReply(served, thread, "Two days. Is that enough?", {
      responds: thread,
    }).id;
    return { ...subject, thread, message: thread, said, draft: `reply:${thread}` };
  },
  enter: given(pressRow),
};

export const OPENED: readonly Place[] = [
  ...threads(""),
  ...threads(", about a question"),
  ...threads("").map((place) =>
    unanswered(place, {
      element: "plan",
      quote: "the tents go in first",
      prefix: "with the van, and ",
      suffix: ". The stove",
    }),
  ),
  ...threads(", about a question").map((place) =>
    unanswered(place, { element: "which" }),
  ),
  opened(
    "reply under a question in a message",
    "opened by its row in Threads",
    pressRow,
  ),
  onLine,
  unanswered(onLine, LINE),
  opened("comment on the page", "by c", ({ page }) => page.keyboard.press("c")),
  opened("comment in Design mode", "by its press", async ({ page }) => {
    await page.keyboard.press("l");
    await expect(page.locator(".lf-legend-box").first()).toBeAttached();
    await page.locator("#sat").click();
  }),
  opened("comment on an option", "by the question's Comment", ({ page }) =>
    page
      .locator("#which-ask")
      .getByRole("button", { name: /comment/i })
      .first()
      .click(),
  ),
  {
    ...opened("comment on words", "by a drawing", ({ page }) =>
      drawOver(page, page.locator("#plan")),
    ),
    // Drawing again is no way back into the box.
    settles: true,
  },
  opened("comment on words", "by a capture", async ({ page }) => {
    await openCaptureArea(page);
    const box = (await page.locator("#plan").boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 200, box.y + 30, { steps: 4 });
    await page.mouse.up();
  }),
  opened("letter, first paragraph", "by Edit", ({ page }) =>
    pressDraftControl(page, "edit", "letter"),
  ),
  opened("something else", "by its digit", byDigit("3")),
  // They stand on it since they answered it, and `q` goes to a question still open.
  opened("something else, already answered", "by its digit", ({ page }) =>
    page.keyboard.press("3"),
  ),
  opened("something else in a deck", "by its digit", byDigit("3")),
  byCode("something else", "#which .lf-options-write leaf-text"),
  byCode("file editor", "#notes [role=textbox]"),
  byCode("own textarea", "#note"),
  byCode("input in a plain form", "#who"),
  opened("own input", "by its label", ({ page }) =>
    page.locator("label[for=who]").click(),
  ),
  byCode("inbox search", "#inbox .lf-inbox-search"),
  byCode("text in a playground", "[name=reason]"),
  byCode("page's field in a question", "#guest"),
  byCode("page's field in a deck", "#guest"),
  byCode("filter's search", "#runs-filter [type=search]"),
  byCode("search over a question's options", "#which-find [type=search]"),
  byCode("diff's search", "#patch [type=search]"),
  byCode("search a filtered table", "#find input"),
  opened("search the shortcuts", "by ?", ({ page }) => page.keyboard.press("?")),
  opened("search the page", "in the page map", async ({ page }) => {
    await page.keyboard.press("g");
    await page.keyboard.press("Shift+p");
  }),
  {
    name: "search Fleet, by /",
    settles: true,
    opened: true,
    packages: ["fleet"],
    block: {
      id: "fleet",
      html: '<lf-fleet id="fleet" answers="fleet-answers"></lf-fleet>',
      reworded: '<lf-fleet id="fleet" answers="fleet-replies"></lf-fleet>',
    },
    enter: given(({ page }) => page.keyboard.press("/")),
  },
];
