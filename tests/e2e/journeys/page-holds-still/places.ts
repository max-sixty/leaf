/** Where the user is: each place's page, how a user gets there, and the box that marks
 *  it. */
import type { Locator, Page } from "playwright/test";
import { swipe } from "../../browser/controls/touch.ts";
import { seatedReply } from "../../browser/drafts/helpers.ts";
import {
  openDevtools,
  openPanelThread,
  openQuestions,
  selectWords,
  textField,
} from "../../harness/actions.ts";
import { expect } from "../../harness/fixtures.ts";
import { panelSettled, resized, scrollSettled } from "../../harness/waits.ts";
import { type PlaceWindow, SCROLL, settle } from "./measure.ts";
import { ASKS, type PageName } from "./pages.ts";

/** What a change acts on, by the role it plays around a place: an element's, thread's or
 *  message's id, a count of lines, or null where the change finds its own. */
export interface Targets {
  readonly "thread above": string;
  readonly "thread below": string;
  readonly "message above": string;
  readonly "paragraph above": string;
  readonly "shrink above": string;
  readonly "lines in the block": string;
  readonly "seat above": string;
  readonly "map row above": string;
  readonly "contribution above": string;
  readonly "ask above": string;
  readonly "page above": null;
  readonly "on screen above": null;
  readonly "removal above": null;
  readonly "first above": string;
  readonly between: string;
  readonly passage: null;
  readonly "pane above": string;
  readonly "drawn late above": string;
  readonly "drawing pending": null;
  readonly "lines above": number;
  readonly dial: null;
  readonly skim: string;
  readonly glided: string;
  readonly "deck back": string;
  readonly "filter rows": string;
}

type Engine = "chromium" | "firefox";

type Put = (page: Page) => Promise<void>;

export interface Place {
  readonly name: string;
  readonly page: PageName;
  /** Puts the user there. */
  readonly put: Put;
  /** Has the page find the box that marks the place, as `lfPlaceBox`. */
  readonly mark: Put;
  /** What stands around the place that a change can act on. */
  readonly around: Partial<Targets>;
  /** The user's own scroll by `SCROLL`, made as the change arrives. A smooth one is still
   *  under way as the change draws. */
  readonly scrolls?: "wheel" | "smooth";
  /** The browsers the place is read in, to which a change adds Firefox (`Change.firefox`):
   *  Chromium, and Firefox too where the browser rather than Leaf's code decides where the
   *  place stands: scroll anchoring for words read with nothing focused, a scroll's end,
   *  the selection or hit test that finds the letter under a click or a reading line, or
   *  the layout of a box grown around the place (`tests/AGENTS.md`, "Fixtures"). */
  readonly engines: readonly Engine[];
}

const CHROMIUM: readonly Engine[] = ["chromium"];
const BOTH: readonly Engine[] = ["chromium", "firefox"];

/** Mark the place by the first element matching `selector` and holding `text`, through
 *  open shadow roots. */
const found =
  (selector: string, text = ""): Put =>
  (page) =>
    page.evaluate(
      ([selector, text]) => {
        const find = (root: Document | ShadowRoot): Element | null =>
          [...root.querySelectorAll(selector)].find((n) =>
            n.textContent.includes(text),
          ) ??
          [...root.querySelectorAll("*")]
            .map((n) => n.shadowRoot && find(n.shadowRoot))
            .find(Boolean) ??
          null;
        (window as unknown as PlaceWindow).lfPlaceBox = () => find(document);
      },
      [selector, text] as const,
    );

export const threadOf = (id: string) => `.lf-page-thread[data-lf-thread="${id}"]`;
export const message = (id: string) => `.lf-msg[data-lf-event="${id}"]`;
const replyBox = (thread: string) => `${seatedReply(threadOf(thread))} leaf-text`;
const SEND = `${threadOf("t-jobs")} .lf-compose-submit`;

/** Scroll the document so `node` stands `at` px down the window. */
export async function scrollTo(
  page: Page,
  node: string | Locator,
  at: number,
): Promise<void> {
  await (typeof node === "string" ? page.locator(node) : node).evaluate(
    (node, at) =>
      document.scrollingElement!.scrollBy({
        top: node.getBoundingClientRect().top - at,
        behavior: "instant",
      }),
    at,
  );
  await scrollSettled(page);
}

async function scrollToEnd(page: Page): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await scrollSettled(page);
}

export async function boxOf(node: Locator) {
  const box = await node.boundingBox();
  if (!box) throw new Error(`${node} has no box`);
  return box;
}

/** A point over the page's left edge, on no control and no words. */
export const ASIDE = [12, 450] as const;

/** Where a reader reads, a quarter down the window. */
const READING_LINE = 900 / 4 - 25;

/** Bring the thread's reply box near the window's foot, click into it and type, as a user
 *  answering does; the pointer stays on the box. */
const typeInReply = async (page: Page, thread = "t-jobs"): Promise<void> => {
  const box = page.locator(replyBox(thread));
  await box.evaluate((box) =>
    document.scrollingElement!.scrollBy({
      top: box.getBoundingClientRect().bottom - (innerHeight - 160),
      behavior: "instant",
    }),
  );
  await scrollSettled(page);
  await box.click();
  await page.keyboard.type("Half a thought");
};

const putSend: Put = async (page) => {
  await typeInReply(page);
  await page.keyboard.press("Tab");
  await expect(page.locator(SEND)).toBeFocused();
};

/** Click `words` in a message, which stands the user in its thread with the caret there
 *  and the pointer resting on it. (Tab would reach the message's link in Chromium, but
 *  Firefox on macOS tabs to no link or button.) */
const putMessage =
  (words: (message: Locator) => Locator): Put =>
  async (page) => {
    await scrollTo(page, message("m-linked"), 700);
    await words(page.locator(message("m-linked"))).click();
    await expect(page.locator(threadOf("t-jobs"))).toBeFocused();
  };

const beingRead = (page: Page) =>
  page.locator(`${message("m-read")} p`, { hasText: "being read" });

/** Type in the long thread's reply box, then scroll up away from it to read the second
 *  paragraph of an earlier message at the reading line. */
const putReading: Put = async (page) => {
  await typeInReply(page, "t-notes");
  await page.mouse.move(...ASIDE);
  await scrollTo(page, beingRead(page), READING_LINE);
  await expect(page.locator(replyBox("t-notes"))).not.toBeInViewport();
};

/** Type in the short thread's reply box, then scroll down away from it to read a
 *  paragraph of the page at the reading line. */
const putReadingPage: Put = async (page) => {
  await typeInReply(page);
  await page.mouse.move(...ASIDE);
  await scrollTo(page, "#p-40", READING_LINE);
  await expect(page.locator(replyBox("t-jobs"))).not.toBeInViewport();
};

/** Select `node`'s words where they stand `at` px down the window, or at the page's top.
 *  Their comment box opens beside them unfocused. */
const putSelected =
  (node: string, at?: number): Put =>
  async (page) => {
    if (at !== undefined) await scrollTo(page, node, at);
    await selectWords(page, node);
    await page.mouse.move(...ASIDE);
    await expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
  };

/** Select a paragraph's words and rest the pointer on the comment box beside them. */
const putBoxPointed: Put = async (page) => {
  await putSelected("#p-20", 450)(page);
  await page.locator(".lf-anchored-comment-box .lf-compose-field").hover();
};

/** Select `node`'s words and write in the comment box they open. */
const putCommenting =
  (node: string, at?: number): Put =>
  async (page) => {
    await putSelected(node, at)(page);
    await page.keyboard.press("c");
    await page.keyboard.type("Not that late");
  };

const REACTIONS = ".lf-response-options";

/** Select a paragraph's words and open the reactions to them. */
const putReacting: Put = async (page) => {
  await putSelected("#p-20", 450)(page);
  await page.keyboard.press("e");
  await expect(page.locator(REACTIONS)).toBeVisible();
};

const PIN = '[data-lf-margin-for="p-31"] .lf-margin-marker';

const putPin: Put = async (page) => {
  await scrollTo(page, "#p-31", 450);
  await page.locator(PIN).first().hover();
};

/** Type in the reply box, then rest the pointer on its thread's Resolve, in sight above
 *  it, as a user glancing at the thread does; focus stays in the box. The task seats the
 *  thread, so the margin holds no pin for it. */
const putTypingOnResolve: Put = async (page) => {
  await typeInReply(page);
  const resolve = page.locator(
    `${threadOf("t-jobs")} button[aria-label="Resolve thread"]`,
  );
  const head = await boxOf(resolve);
  const box = await boxOf(page.locator(replyBox("t-jobs")));
  expect(head.y + head.height, "Resolve stands in sight").toBeGreaterThan(0);
  expect(head.y + head.height, "Resolve stands above the reply box").toBeLessThan(
    box.y,
  );
  await resolve.hover();
};

/** Tab to Send from the reply box, then rest the pointer on an earlier message's words,
 *  which no press acts on, the last thing the user did. */
const putSendWords: Put = async (page) => {
  await putSend(page);
  await page.locator(message("m-early")).getByText("The beds first").hover();
  await expect(page.locator(SEND)).toBeFocused();
};

/** The fortieth line of `m-lines`, read as the box of its first letter, so it is the
 *  words and not the tall paragraph holding them. */
const markLine: Put = (page) =>
  page.evaluate(() => {
    (window as unknown as PlaceWindow).lfPlaceBox = () => {
      const walk = document.createTreeWalker(
        document.querySelector("main")!,
        NodeFilter.SHOW_TEXT,
      );
      for (let text; (text = walk.nextNode() as Text | null);) {
        if (!text.data.trimStart().startsWith("Line 40:")) continue;
        const at = text.data.search(/\S/);
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + 1);
        return range;
      }
      return null;
    };
  });

/** Type in the reply box under `m-lines`, then scroll up away from it to read the
 *  fortieth line at the reading line, deep inside its paragraph. */
const putReadingLines: Put = async (page) => {
  await typeInReply(page, "t-long");
  await page.mouse.move(...ASIDE);
  await markLine(page);
  await page.evaluate((at) => {
    const line = (window as unknown as PlaceWindow).lfPlaceBox()!;
    document.scrollingElement!.scrollBy({
      top: line.getBoundingClientRect().top - at,
      behavior: "instant",
    });
  }, READING_LINE);
  await scrollSettled(page);
  const paragraph = await boxOf(page.locator(`${message("m-lines")} p`).first());
  expect(paragraph.y, "the paragraph begins above the window").toBeLessThan(0);
  await expect(page.locator(replyBox("t-long"))).not.toBeInViewport();
};

/** Type in the reply box, then move the pointer onto the page to scroll it. */
const putScrolling: Put = async (page) => {
  await typeInReply(page);
  await page.mouse.move(...ASIDE);
};

export const mapRow = (page: Page, label: string): Locator =>
  page
    .getByRole("dialog", { name: "Page Map", exact: true })
    .locator(".lf-page-map-action")
    .filter({ hasText: label });

async function openMap(page: Page): Promise<void> {
  await resized(page, 1280, 600);
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+p");
  await expect(
    page.getByRole("dialog", { name: "Page Map", exact: true }),
  ).toBeVisible();
}

/** Walk Page Map's rows down from its search to the fifteenth question's. */
const putMapRow: Put = async (page) => {
  await openMap(page);
  for (let n = 0; n < 15; n += 1) await page.keyboard.press("ArrowDown");
  await expect(mapRow(page, "Question 15?")).toBeFocused();
  await page.mouse.move(...ASIDE);
};

/** Page Map open with focus in its search, the pointer resting on a row. */
const putMapPointer: Put = async (page) => {
  await openMap(page);
  const row = mapRow(page, "Question 15?");
  await row.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await scrollSettled(page, ".lf-page-map-list");
  await row.hover();
  await expect(page.getByRole("searchbox")).toBeFocused();
};

export const DECK_BACK = "lf-deck .lf-deck-back";

/** Wait until the deck shows `card` and its cards have landed. */
export async function deckShows(page: Page, card: string): Promise<void> {
  await expect(page.locator("lf-deck > [data-lf-view]:not([hidden])")).toHaveAttribute(
    "id",
    card,
  );
  await page.waitForFunction(() =>
    [
      ...document.querySelectorAll("lf-deck > [data-lf-view], lf-deck > .lf-deck-end"),
    ].every((el) =>
      el
        .getAnimations()
        .every(({ playState }) => playState !== "running" && playState !== "paused"),
    ),
  );
}

/** The tall card open, Later having brought it up, the page scrolled to its end and the
 *  pointer resting on the deck's Back. */
const putDeckBack: Put = async (page) => {
  await page.locator("lf-deck .lf-deck-forward").click();
  await deckShows(page, "tall-ask");
  await scrollToEnd(page);
  await page.locator(DECK_BACK).hover();
};

const putFilter: Put = async (page) => {
  await scrollToEnd(page);
  await page.getByRole("button", { name: "Filter by Status" }).click();
  const draft = page.getByRole("checkbox", { name: /Draft/ });
  await expect(draft).toBeInViewport({ ratio: 1 });
  await draft.hover();
};

/** The diff's twenty-eighth new line, and its Comment. */
const GUTTER = "[data-lf-datum-label='review.py · new line 28']";
const GUTTER_COMMENT = `:has(> ${GUTTER}) button.lf-diff-line-comment`;

const markGutterComment: Put = (page) =>
  page.evaluate((line) => {
    (window as unknown as PlaceWindow).lfPlaceBox = () =>
      document
        .querySelector(line)
        ?.parentElement!.querySelector("button.lf-diff-line-comment") ?? null;
  }, GUTTER);

/** Bring that line to stand `at` px down the window. */
async function toGutter(page: Page, at: number): Promise<void> {
  const line = page.locator(GUTTER).first();
  await expect(line).toBeVisible();
  await scrollTo(page, line, at);
}

/** Type a note at the page's foot, then scroll up away from it to read the paragraphs
 *  after the diff, with the disclosure above them 80px down the window. */
const putDisclosure: Put = async (page) => {
  await page.locator("#note").click();
  await page.keyboard.type("Half a note");
  await page.mouse.move(...ASIDE);
  await scrollTo(page, "#context summary", 80);
  await expect(page.locator("#note")).not.toBeInViewport();
};

/** Rest the pointer aside, and check the reader holds nothing focused. */
async function nothingFocused(page: Page): Promise<void> {
  await page.mouse.move(...ASIDE);
  await expect(page.locator("body")).toBeFocused();
}

/** Read the second paragraph of an earlier message at the reading line, having focused
 *  nothing on the page. */
const putReadingUnfocused: Put = async (page) => {
  await scrollTo(page, beingRead(page), READING_LINE);
  await nothingFocused(page);
};

/** Read a paragraph of the page two thirds down the window, under the threads of the
 *  first plan, having focused nothing on the page: a reader who only reads. */
const putReadingUnderThread: Put = async (page) => {
  await scrollTo(page, "#p-33", 600);
  await expect(page.locator(threadOf("t-jobs"))).toBeInViewport();
  await nothingFocused(page);
};

const putDiffReading: Put = async (page) => {
  await toGutter(page, READING_LINE);
  await nothingFocused(page);
};

const putGutterFocus: Put = async (page) => {
  await toGutter(page, 500);
  await page.locator(GUTTER_COMMENT).focus();
  await page.mouse.move(...ASIDE);
};

const putGutterPointer: Put = async (page) => {
  await toGutter(page, 500);
  await page.locator(GUTTER).first().locator("xpath=..").hover();
  await page.locator(GUTTER_COMMENT).hover();
};

const putDial =
  (reducedMotion: "reduce" | "no-preference", node: string, at: number): Put =>
  async (page) => {
    await page.emulateMedia({ reducedMotion });
    await scrollTo(page, node, at);
  };

interface DialWindow extends PlaceWindow {
  lfDialFolded?: boolean;
}

/** The line the reader reads: the em's first line while its paragraph shows, and from its
 *  fold on, the first line of the gist that stands for it, which the reader reads on
 *  through the turn back to Read. Each is read as the box of its first word's first
 *  letter, so the em's inline box and the gist's block compare line for line. */
const markDialLine: Put = (page) =>
  page.evaluate(() => {
    const win = window as unknown as DialWindow;
    win.lfPlaceBox = () => {
      const em = document.querySelector("#incident-cause-1 em")!;
      if (!em.checkVisibility()) win.lfDialFolded = true;
      const read = win.lfDialFolded
        ? document.getElementById("incident-cause-gist")!
        : em;
      const text = read.firstChild as Text;
      const at = text.data.search(/\S/);
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + 1);
      return range;
    };
  });

/** For a reader in the middle of a paragraph that began above the window: the first
 *  letter of the line at the reading line, a quarter down the window, found once, and
 *  from the fold on, the gist. Its box lands where those letters stood, which puts its own
 *  letters half a leading lower, 2.1-2.5px, a step below what the eye takes in across a
 *  fold. */
const markDialWords: Put = (page) =>
  page.evaluate(() => {
    const em = document.querySelector("#incident-cause-1 em")!;
    const { offsetNode, offset } = document.caretPositionFromPoint(
      em.parentElement!.getBoundingClientRect().left + 1,
      innerHeight / 4,
    )!;
    const text = offsetNode as Text;
    const at = offset + text.data.slice(offset).search(/\S/);
    const words = document.createRange();
    words.setStart(text, at);
    words.setEnd(text, at + 1);
    const win = window as unknown as DialWindow;
    win.lfPlaceBox = () => {
      if (!em.checkVisibility()) win.lfDialFolded = true;
      return win.lfDialFolded ? document.getElementById("incident-cause-gist") : words;
    };
  });

/** Read the fourth line of the diff after the impact's gist, which began 110px down the
 *  window. */
const putDialWidget: Put = async (page) => {
  await expect(page.locator("#impact-patch .lf-diff-line").first()).toBeVisible();
  await putDial("no-preference", "#impact-patch", 110)(page);
};

/** The diff the reader reads, and from its fold on, the gist that stands for it, which
 *  lands where the diff began. */
const markDialWidget: Put = (page) =>
  page.evaluate(() => {
    const win = window as unknown as DialWindow;
    win.lfPlaceBox = () => {
      const diff = document.getElementById("impact-patch")!;
      if (diff.hasAttribute("data-lf-dial-folded")) win.lfDialFolded = true;
      return win.lfDialFolded ? document.getElementById("incident-impact-gist") : diff;
    };
  });

/** Read the left pane's thirty-first paragraph a quarter down the pane. */
const putPane: Put = async (page) => {
  await page.locator("#left-body").evaluate((body) => {
    body.scrollTop +=
      document.getElementById("q-30")!.getBoundingClientRect().top -
      body.getBoundingClientRect().top -
      body.clientHeight / 4;
  });
  await scrollSettled(page, "#left-body");
  await page.mouse.move(...ASIDE);
};

/** The user picks an option the window's foot cuts, pressing what shows of it, and leaves
 *  the pointer resting on it, a little way from the press. */
export const putPick: Put = async (page) => {
  const option = page.locator("#tidy");
  await scrollTo(page, option, 900 - (await boxOf(option)).height / 2);
  const { x, y, width, height } = await boxOf(option);
  await page.mouse.click(x + width - 20, y + height / 4);
  await page.mouse.move(x + width - 26, y + height / 4 + 4);
  await expect(option).toHaveAttribute("selected", "");
};

/** The user presses a table's Done and leaves the pointer resting on it, a little way from
 *  the press, where the press's own result left it. */
const putDone: Put = async (page) => {
  await page.locator("#csv [role=radio]").first().click();
  const done = page.locator("#files .lf-table-done");
  await scrollTo(page, done, 600);
  const pressed = await boxOf(done);
  await page.mouse.click(pressed.x + 10, pressed.y + 10);
  await expect(done).toHaveAttribute("aria-pressed", "true");
  const { x, y } = await boxOf(done);
  await page.mouse.move(x + 14, y + 12);
};

/** The user clicks into a text field of the page, moves the mouse out of the way of its
 *  words, and types. */
export const putField: Put = async (page) => {
  const field = page.locator("#reason");
  await scrollTo(page, field, 600);
  await field.click();
  await page.mouse.move(...ASIDE);
  await page.keyboard.type("Half a thought");
};

const QUESTIONS_VIEW = ".lf-floating-panel .lf-fp-view";

const cardsOf = (page: Page) => page.locator(".lf-fp-work-item");

async function openCards(page: Page): Promise<Locator> {
  await openQuestions(page);
  const cards = cardsOf(page);
  await expect(cards).toHaveCount(ASKS);
  return cards;
}

/** Questions open in the panel, its list scrolled past its first rows, the user on a row
 *  in sight. */
const putQuestionsRow: Put = async (page) => {
  const rows = await openCards(page);
  await rows.first().evaluate((row) => {
    for (let n = row.parentElement; n; n = n.parentElement)
      if (
        /auto|scroll/.test(getComputedStyle(n).overflowY) &&
        n.scrollHeight > n.clientHeight
      ) {
        n.scrollTop = 3 * row.getBoundingClientRect().height;
        return;
      }
    throw new Error("Questions does not scroll");
  });
  const row = rows.filter({ hasText: "Ask 6:" });
  await row.focus();
  await expect(row).toBeInViewport();
  await page.mouse.move(...ASIDE);
};

/** Questions open in the panel and scrolled with the wheel past its first cards, the
 *  pointer resting on Ask 6's card, on its answer North, or on its question's words, which
 *  a press there wouldn't act on. No card holds a message for Leaf's reader to draw, and
 *  nothing the user does after the opening or tab press repaints the panel. With `finger`,
 *  a finger touches the page beside the panel before the mouse comes to rest, and the
 *  browser cancels it once the mouse is there, as on a device with both: the mouse's point
 *  is still where the user stands.
 *
 *  With `backFrom`, Questions was first turned to that tab and back, which draws its list
 *  afresh by one of two paths: back from Tasks, the same view draws Questions' cards
 *  again, and back from Threads, Questions opens in a new view. A card joining between
 *  cards in sight moves those below it, which anchoring on the first card in view leaves,
 *  so the answer under the pointer is the control the hold keeps. */
const putQuestions =
  (
    on: "card" | "North" | "words",
    options: { readonly backFrom?: "Tasks" | "Threads"; readonly finger?: true } = {},
  ): Put =>
  async (page) => {
    const cards = await openCards(page);
    if (options.backFrom) {
      const tabs = page.locator(".lf-fp-controls .lf-fp-filters button");
      await tabs.filter({ hasText: options.backFrom }).click();
      await expect(cards).toHaveCount(0);
      await tabs.filter({ hasText: "Questions" }).click();
      await expect(cards).toHaveCount(ASKS);
    }
    // The wheel goes where the view stands once its opening clip has finished.
    await panelSettled(page, true, "work-list");
    const view = page.locator(QUESTIONS_VIEW);
    const box = await boxOf(view);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 3 * (await boxOf(cards.first())).height);
    await expect(view).not.toHaveJSProperty("scrollTop", 0);
    await scrollSettled(page, QUESTIONS_VIEW);
    const card = cards.filter({ hasText: "Ask 6:" });
    const target = {
      card,
      North: card.getByRole("button", { name: "North" }),
      words: card.locator(".lf-fp-prompt"),
    }[on];
    await expect(target).toBeInViewport();
    if (!options.finger) {
      await target.hover();
      return;
    }
    const touch = await openDevtools(page);
    const [x, y] = ASIDE;
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y }],
    });
    await target.hover();
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchCancel",
      touchPoints: [],
    });
    await touch.detach();
  };

/** The answer North on the card of Ask `ask`: the control itself, so an answer moving
 *  inside a card that stands still moves the place too. */
const questionsNorth = (ask: number): Put =>
  found(`.lf-fp-work-item[data-lf-key="widget:ways-${ask}"] button`, "North");

interface FingerWindow extends Window {
  lfFinger?: readonly [number, number];
}

/** A finger swiping up the column `control` stands in, which the browser takes over as a
 *  scroll and cancels, then lifted, and `control` brought by `scroller` to the point the
 *  finger set off from, as content the swipe carried there would be. A finger the browser
 *  took over stands over no control, so the place is what anchoring keeps, the first block
 *  in view, and `control` moves with what stands around it. */
async function liftFingerOver(
  page: Page,
  control: Locator,
  scroller: string,
): Promise<void> {
  await page.evaluate(() => {
    for (const type of ["pointerdown", "pointermove"] as const)
      addEventListener(
        type,
        (event) => {
          if (event.pointerType === "touch")
            (window as FingerWindow).lfFinger = [event.clientX, event.clientY];
        },
        { capture: true, passive: true },
      );
  });
  const box = page.locator(scroller);
  const stood = await box.evaluate((box) => box.scrollTop);
  const at = await boxOf(control);
  const x = at.x + at.width / 2;
  await swipe(page, [x, 650], [x, 450]);
  await expect(box).not.toHaveJSProperty("scrollTop", stood);
  await scrollSettled(page, scroller);
  await control.evaluate((control, scroller) => {
    // Where the finger last stood: Chromium's `pointercancel` reads (0, 0).
    const [x, y] = (window as FingerWindow).lfFinger!;
    const at = control.getBoundingClientRect();
    document.querySelector(scroller)!.scrollTop += at.top + at.height / 2 - y;
    if (!control.contains(document.elementFromPoint(x, y)))
      throw new Error("the control does not stand where the finger set off from");
  }, scroller);
  await scrollSettled(page, scroller);
}

/** Questions swiped by a finger and lifted, with Ask 6's North where the finger set off
 *  from and the cards from Ask 4 up in view, so a card joining between Ask 4 and Ask 5
 *  stands below the card anchoring keeps. */
const putQuestionsSwiped: Put = async (page) => {
  const cards = await openCards(page);
  const north = cards
    .filter({ hasText: "Ask 6:" })
    .getByRole("button", { name: "North" });
  await liftFingerOver(page, north, QUESTIONS_VIEW);
  await expect(cards.filter({ hasText: "Ask 4:" })).toBeInViewport({ ratio: 1 });
};

/** The page swiped by a finger and lifted, with the Comment of the diff's twenty-eighth
 *  new line where the finger set off from. Deletions join after the nineteenth line,
 *  between the tenth, which the place reads, and that Comment. */
const putDiffSwiped: Put = async (page) => {
  await toGutter(page, 500);
  await liftFingerOver(page, page.locator(GUTTER_COMMENT), "html");
};

interface InThread {
  /** Words typed in the reply box. */
  readonly words?: true;
  /** Escape pressed from the reply box, which leaves the user on the thread. */
  readonly left?: true;
  /** Tab pressed onto `on`. */
  readonly tabbed?: true;
  /** What the pointer rests on, or else no control. */
  readonly on?: string;
}

/** Leave the reply box as `at` says, `thread` being what then holds the user, and rest the
 *  pointer. */
async function standInThread(
  page: Page,
  reply: Locator,
  thread: Locator,
  { words, left, tabbed, on }: InThread,
): Promise<void> {
  if (words) {
    await reply.click();
    await page.keyboard.type("Half a thought");
  }
  if (left) {
    await page.keyboard.press("Escape");
    await expect(thread).toBeFocused();
  }
  if (!on) {
    await page.mouse.move(...ASIDE);
    return;
  }
  const control = page.locator(on).first();
  if (tabbed) {
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
  }
  await control.hover();
}

const CARD = ".lf-margin-preview:not([hidden])";
const PANEL = ".lf-floating-panel";

type FloatingThread = "told" | "asked" | "quoted";

/** Open the thread's margin card by a click on its row's marker, its words a third of the
 *  way down the window; the click leaves the caret in the card's reply box. */
const putCard =
  (thread: FloatingThread, at: InThread = {}): Put =>
  async (page) => {
    const [row, passage, top] = {
      told: ["p-20", "#p-20", 300] as const,
      asked: ["p-22", "#p-22", 300] as const,
      quoted: ["id:notes", "#notes", 60] as const,
    }[thread];
    await scrollTo(page, passage, top);
    await page
      .locator(`[data-lf-margin-for^="${row}"] .lf-margin-marker`)
      .first()
      .click();
    const card = page.locator(CARD);
    const drawn = card.locator(threadOf(`t-${thread}`));
    await expect(drawn).toBeVisible();
    await settle(page);
    await standInThread(
      page,
      textField(card, { name: "Reply", exact: true }),
      drawn,
      at,
    );
  };

/** Open the thread in the floating panel from Threads, with the panel chosen for threads
 *  about a passage. */
const putPanel =
  (thread: FloatingThread, at: InThread = {}): Put =>
  async (page) => {
    await scrollTo(page, "#p-20", 300);
    const view = await openPanelThread(page, `t-${thread}`);
    await standInThread(page, page.locator(PANEL_BOX.reply), view, at);
  };

const CARD_BOX = {
  reply: `${CARD} .lf-thread-reply leaf-text`,
  resolve: `${CARD} button[aria-label="Resolve thread"]`,
  send: `${CARD} .lf-thread-reply .lf-compose-submit`,
};
const PANEL_BOX = {
  reply: `${PANEL} .lf-thread-reply leaf-text`,
  resolve: `${PANEL} .lf-fp-head button[aria-label="Resolve thread"]`,
  send: `${PANEL} .lf-compose-submit`,
};

/** The places in a thread's two floating boxes, the margin card and the floating panel's
 *  view: writing a reply, on Send with the reply written, the caret in the empty reply
 *  box, on the thread itself, where a send and Escape from the box leave the user, and the
 *  pointer resting on Resolve at the box's head, with and without words in the reply box,
 *  in a thread whose next message answers the user (`asked`) and, in the panel, in one
 *  whose next message is news (`told`). The panel's view makes room for an answer at once
 *  (records/thread/answers.js), so it reads both threads; in the card the two threads
 *  place the reply box, Send and Resolve alike. Firefox reads the reply box an answer
 *  grows each box around. */
const inFloatingBoxes = (
  [
    ["card", "asked", putCard, CARD_BOX],
    ["panel", "told", putPanel, PANEL_BOX],
    ["panel", "asked", putPanel, PANEL_BOX],
  ] as const
).flatMap(([box, thread, put, { reply, resolve, send }]): Place[] => {
  const above = { "thread above": `t-${thread}` };
  const below = { "thread below": `t-${thread}` };
  const place = (
    name: string,
    at: InThread,
    marked: string,
    around: Partial<Targets>,
    engines = CHROMIUM,
  ): Place => ({
    name: `${box}-${name}-${thread}`,
    page: "floating",
    put: put(thread, at),
    mark: found(marked),
    around,
    engines,
  });
  return [
    place(
      "typing",
      { words: true },
      reply,
      // A revision of the page moves both threads' boxes by one rule, so one thread reads it.
      thread === "asked" ? { ...above, "page above": null } : above,
      thread === "asked" ? BOTH : CHROMIUM,
    ),
    place("send", { words: true, on: send, tabbed: true }, send, above),
    place("caret", {}, reply, above),
    place("thread", { left: true }, reply, above),
    place("resolve", { on: resolve }, resolve, below),
    place("writing-on-resolve", { words: true, on: resolve }, resolve, below),
  ];
});

/** The page's own words above a place, which a revision adds to on or off screen and takes
 *  from. */
const PAGE_ABOVE = {
  "page above": null,
  "on screen above": null,
  "removal above": null,
} as const;

export const PLACES: readonly Place[] = [
  {
    name: "typing",
    page: "thread",
    put: typeInReply,
    mark: found(replyBox("t-jobs")),
    around: {
      "thread above": "t-jobs",
      "message above": "m-early",
      "shrink above": "m-early",
      "seat above": "fresh",
      "page above": null,
      "removal above": null,
    },
    engines: CHROMIUM,
  },
  {
    name: "message",
    page: "thread",
    put: putMessage((message) => message.getByText("before you start")),
    mark: found(message("m-linked")),
    around: {
      "thread above": "t-upper",
      "thread below": "t-jobs",
      "message above": "m-early",
      "seat above": "fresh",
      "page above": null,
    },
    engines: BOTH,
  },
  {
    // An age stands in its message, which the `message` place reads under every change;
    // this one reads the caret a click leaves in the age's shadow root.
    name: "message-age",
    page: "thread",
    put: putMessage((message) => message.locator("lf-age")),
    mark: found(`${message("m-linked")} lf-age`),
    around: { "message above": "m-early" },
    engines: BOTH,
  },
  {
    name: "send",
    page: "thread",
    put: putSend,
    mark: found(SEND),
    around: {
      "thread above": "t-jobs",
      "message above": "m-early",
      "page above": null,
    },
    engines: CHROMIUM,
  },
  {
    name: "reading",
    page: "thread",
    put: putReading,
    mark: found(`${message("m-read")} p`, "being read"),
    around: {
      "thread above": "t-jobs",
      "thread below": "t-notes",
      "paragraph above": "m-read",
      "shrink above": "m-read",
      "page above": null,
      "removal above": null,
    },
    engines: BOTH,
  },
  {
    name: "reading-page",
    page: "thread",
    put: putReadingPage,
    mark: found("#p-40"),
    around: { "thread above": "t-jobs", ...PAGE_ABOVE },
    engines: BOTH,
  },
  {
    name: "pin",
    page: "thread",
    put: putPin,
    mark: found(PIN),
    around: {
      "thread above": "t-jobs",
      "message above": "m-linked",
      "page above": null,
      "on screen above": null,
    },
    engines: CHROMIUM,
  },
  {
    name: "typing-on-resolve",
    page: "thread",
    put: putTypingOnResolve,
    mark: found(replyBox("t-jobs")),
    around: { "thread above": "t-jobs" },
    engines: CHROMIUM,
  },
  {
    name: "send-words",
    page: "thread",
    put: putSendWords,
    mark: found(SEND),
    around: { "thread above": "t-jobs" },
    engines: CHROMIUM,
  },
  {
    name: "reading-unfocused",
    page: "thread",
    put: putReadingUnfocused,
    mark: found(`${message("m-read")} p`, "being read"),
    around: { "paragraph above": "m-read" },
    engines: BOTH,
  },
  {
    name: "reading-under-thread",
    page: "thread",
    put: putReadingUnderThread,
    mark: found("#p-33"),
    around: { "thread above": "t-jobs" },
    engines: BOTH,
  },
  {
    name: "reading-lines",
    page: "thread",
    put: putReadingLines,
    mark: markLine,
    around: { "lines in the block": "m-lines" },
    engines: BOTH,
  },
  {
    name: "wheel",
    page: "thread",
    put: putScrolling,
    mark: found(replyBox("t-jobs")),
    around: { "thread above": "t-jobs", "page above": null },
    scrolls: "wheel",
    engines: BOTH,
  },
  {
    // Firefox alone: while a smooth scroll runs in Chromium, Playwright's calls answer
    // some 250ms late, by when the scroll has ended, so the case there reads what `wheel`
    // does.
    name: "smooth",
    page: "thread",
    put: putScrolling,
    mark: found(replyBox("t-jobs")),
    around: { "thread above": "t-jobs", "page above": null },
    scrolls: "smooth",
    engines: ["firefox"],
  },
  {
    name: "map-row",
    page: "map",
    put: putMapRow,
    mark: found(".lf-page-map-action", "Question 15?"),
    around: { "map row above": "place-14", "contribution above": "place-14" },
    engines: CHROMIUM,
  },
  {
    name: "map-pointer",
    page: "map",
    put: putMapPointer,
    mark: found(".lf-page-map-action", "Question 15?"),
    around: { "map row above": "place-14", "contribution above": "place-14" },
    engines: CHROMIUM,
  },
  {
    name: "gutter",
    page: "diff",
    put: putGutterFocus,
    mark: markGutterComment,
    around: { "lines above": 5 },
    engines: CHROMIUM,
  },
  {
    name: "diff-reading",
    page: "diff",
    put: putDiffReading,
    mark: found(GUTTER),
    around: { "lines above": 5 },
    engines: CHROMIUM,
  },
  {
    name: "disclosure",
    page: "diff",
    put: putDisclosure,
    mark: found("#context summary"),
    around: { "drawing pending": null },
    engines: CHROMIUM,
  },
  {
    name: "gutter-pointer",
    page: "diff",
    put: putGutterPointer,
    mark: markGutterComment,
    around: { "lines above": 5 },
    engines: CHROMIUM,
  },
  {
    name: "dial",
    page: "dial",
    put: putDial("no-preference", "#incident-cause-1", 215),
    mark: markDialLine,
    around: { dial: null, glided: "incident-impact-gist" },
    engines: BOTH,
  },
  {
    name: "dial-reduced",
    page: "dial",
    put: putDial("reduce", "#incident-cause-1", 215),
    mark: markDialLine,
    around: { dial: null },
    engines: CHROMIUM,
  },
  {
    name: "dial-begun",
    page: "tall-dial",
    put: putDial("no-preference", "#incident-cause-1", -400),
    mark: markDialWords,
    around: { dial: null },
    engines: BOTH,
  },
  {
    name: "dial-widget",
    page: "dial-diff",
    put: putDialWidget,
    mark: markDialWidget,
    around: { skim: "impact-patch" },
    engines: BOTH,
  },
  {
    name: "pane",
    page: "pane",
    put: putPane,
    mark: found("#q-30"),
    around: { "pane above": "left-body" },
    engines: BOTH,
  },
  {
    name: "deck-back",
    page: "deck",
    put: putDeckBack,
    mark: found(DECK_BACK),
    around: { "deck back": "short-ask" },
    engines: BOTH,
  },
  {
    name: "filter",
    page: "filter",
    put: putFilter,
    mark: found("lf-filter .lf-filter-menu-row", "Draft"),
    around: { "filter rows": "changes" },
    engines: BOTH,
  },
  {
    name: "pick",
    page: "pick",
    put: putPick,
    mark: found("#tidy"),
    around: PAGE_ABOVE,
    engines: CHROMIUM,
  },
  {
    name: "pick-under-diff",
    page: "late",
    put: putPick,
    mark: found("#tidy"),
    around: { "drawn late above": "patch" },
    engines: CHROMIUM,
  },
  {
    name: "table-done",
    page: "table",
    put: putDone,
    mark: found(".lf-table-done"),
    around: { "on screen above": null },
    engines: CHROMIUM,
  },
  {
    name: "field",
    page: "pick",
    put: putField,
    mark: found("#reason"),
    around: PAGE_ABOVE,
    engines: CHROMIUM,
  },
  {
    name: "question-row",
    page: "queue",
    put: putQuestionsRow,
    mark: found(".lf-fp-work-item", "Ask 6:"),
    around: { "ask above": "ask-0" },
    engines: CHROMIUM,
  },
  {
    name: "question-turned-back",
    page: "decisions",
    put: putQuestions("card", { backFrom: "Tasks" }),
    mark: found(".lf-fp-work-item", "Ask 6:"),
    around: { "ask above": "ask-0" },
    engines: BOTH,
  },
  {
    name: "question-back-from-threads",
    page: "decisions",
    put: putQuestions("card", { backFrom: "Threads" }),
    mark: found(".lf-fp-work-item", "Ask 6:"),
    around: { "ask above": "ask-0" },
    engines: BOTH,
  },
  {
    name: "question-answer",
    page: "decisions",
    put: putQuestions("North"),
    mark: questionsNorth(6),
    around: { "ask above": "p-16" },
    engines: BOTH,
  },
  {
    name: "question-words",
    page: "decisions",
    put: putQuestions("words"),
    mark: found(".lf-fp-work-item", "Ask 6:"),
    around: { "ask above": "p-16" },
    engines: BOTH,
  },
  {
    name: "question-answer-finger-cancelled",
    page: "decisions",
    put: putQuestions("North", { finger: true }),
    mark: questionsNorth(6),
    around: { "ask above": "p-16" },
    engines: CHROMIUM,
  },
  {
    name: "question-swiped",
    page: "decisions",
    put: putQuestionsSwiped,
    mark: questionsNorth(4),
    around: { "ask above": "p-16" },
    engines: CHROMIUM,
  },
  {
    name: "diff-swiped",
    page: "diff",
    put: putDiffSwiped,
    mark: found(".lf-diff-line", "row 10"),
    around: { "lines above": 5 },
    engines: CHROMIUM,
  },
  {
    name: "commenting",
    page: "thread",
    put: putCommenting("#p-20", 450),
    mark: found("#p-20"),
    around: PAGE_ABOVE,
    engines: CHROMIUM,
  },
  {
    name: "commenting-down",
    page: "thread",
    put: putCommenting("#p-20", 650),
    mark: found("#p-20"),
    around: { between: "p-20" },
    engines: CHROMIUM,
  },
  {
    name: "commenting-low",
    page: "thread",
    put: putCommenting("#p-8"),
    mark: found("#p-8"),
    around: { "first above": "title" },
    engines: CHROMIUM,
  },
  {
    name: "commenting-title",
    page: "thread",
    put: putCommenting("#title"),
    mark: found("#title"),
    around: { "first above": "title" },
    engines: CHROMIUM,
  },
  {
    name: "reacting",
    page: "thread",
    put: putReacting,
    mark: found(REACTIONS),
    around: { "on screen above": null },
    engines: CHROMIUM,
  },
  {
    name: "box-pointed",
    page: "thread",
    put: putBoxPointed,
    mark: found("#p-17"),
    around: { between: "p-20" },
    engines: CHROMIUM,
  },
  {
    name: "selected",
    page: "thread",
    put: putSelected("#p-4"),
    mark: found("#p-4"),
    around: { "on screen above": null },
    engines: CHROMIUM,
  },
  // The words a reply in the card is about stand still as the card does.
  {
    name: "card-words",
    page: "floating",
    put: putCard("asked", { words: true }),
    mark: found("#p-22"),
    around: PAGE_ABOVE,
    engines: CHROMIUM,
  },
  {
    name: "card-words-gone",
    page: "floating",
    put: putCard("quoted", { words: true }),
    mark: found("#notes h2"),
    around: { passage: null },
    engines: BOTH,
  },
  {
    name: "card-pointed",
    page: "floating",
    put: putCard("asked", { left: true, on: `${CARD} .lf-msg` }),
    mark: found("#p-19"),
    around: { between: "p-22" },
    engines: CHROMIUM,
  },
  ...inFloatingBoxes,
];

/** How far the user's own scroll moves the place's box. */
export const travelOf = ({ scrolls }: Place): number => (scrolls ? -SCROLL : 0);
