/** A deck of cards: pass progression, recap and review, URL/reload/revision continuity,
 *  cross-window updates, draft saving, keyboard navigation, progress pips, height and
 *  workspace layout, and screen-reader activation under the sticky bar. */
import { textField, undo, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import {
  contentFrameOf,
  openPage,
  rendered,
  roundTrip,
  scrollSettled,
  sending,
  tabOnto,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import {
  again,
  answer,
  card,
  DECK_PAGE,
  type DeckWindow,
  forward,
  openCard,
  pip,
  SHOWN,
  TALL_CARD,
  waitForLanded,
} from "./deck-helpers.ts";
import { askedAgain } from "../startup/helpers.ts";
import { boxOf, expectKeyFaces, rep } from "./helpers.ts";

test.use({ watchShifts: false });

// A deck at the page's top with more page below it than the window shows, so a landing
// that put a card's options at the window's top would scroll the page.
const DECK_ABOVE_MORE_PAGE = leafPage(
  "Deck above more",
  '<h1>Before the release</h1><lf-deck id="deck">' +
    card("store", "Keep Redis?") +
    card("beta", "Ship the beta?") +
    "</lf-deck>" +
    rep(30, (i) => `<p>Paragraph ${i}. ${"Words to read. ".repeat(30)}</p>`),
);

const PLAIN_CARD_PAGE = leafPage(
  "Deck with a card of no id",
  '<h1>Before the release</h1><lf-deck id="deck">' +
    card("store", "Keep Redis?") +
    "<section>" +
    card("docs", "Ship the docs?") +
    "</section></lf-deck>",
);

const SUGGESTION_DECK_PAGE = leafPage(
  "Deck with a suggestion",
  '<h1>Before the release</h1><lf-deck id="deck">' +
    '<section id="note-card"><h3>Tighten the upgrade note?</h3>' +
    '<lf-suggestion id="note-suggestion">' +
    "<lf-old><p>Users may need to clear their cache in some cases.</p></lf-old>" +
    "<lf-new><p>Clear the cache once after installing.</p></lf-new>" +
    "</lf-suggestion></section>" +
    card("store", "Keep Redis?") +
    "</lf-deck>",
);

const DRAFT_DECK_PAGE = leafPage(
  "Deck with a draft",
  '<h1>Before the release</h1><lf-deck id="deck">' +
    card(
      "reply",
      "Send this reply?",
      '<lf-draft id="reply-draft"><pre>\nThanks for the report.</pre></lf-draft>',
    ) +
    card("notes", "Post the notes?") +
    "</lf-deck>",
);

function deckOf(...names: readonly string[]): string {
  return leafPage(
    "Deck",
    '<h1>Before the release</h1><lf-deck id="deck">' +
      names.map((name) => card(name, `Decide ${name}?`)).join("") +
      "</lf-deck><p>After the deck.</p>",
  );
}

test("a deck whose module could not load shows its cards one below another", async ({
  page,
  serve,
}) => {
  // Nothing steps through the cards, so each stands open in the page's flow beside the
  // widget's failure notice.
  const served = await serve(DECK_PAGE);
  await page.route("**/widgets/lf-deck.js", (route) => route.abort());
  await page.goto(askedAgain(served.url), { waitUntil: "load" });
  await expect(page.locator("#deck")).toHaveAttribute("data-lf-failed", "");
  let above = 0;
  for (const name of ["store", "beta", "notes"]) {
    const box = await boxOf(page.locator(`#${name}-ask`));
    expect(box.y).toBeGreaterThanOrEqual(above);
    above = box.y + box.height;
  }
  await consumeBrowserErrors(page, "lf-deck.js", "net::ERR_FAILED", "Failed to fetch");
});

test("a pass moves on by answers, keeps Later, and reviews every card", async ({
  page,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, served.url);
  await openCard(page, "store-ask");

  await answer(page, "store-yes");
  await openCard(page, "beta-ask");
  await forward(page, "Next");
  await openCard(page, "notes-ask");
  await answer(page, "notes-no");
  await expect(page.locator(SHOWN)).toHaveCount(0);

  await again(page, "Review 1 remaining card");
  await openCard(page, "beta-ask");
  await page.locator("lf-deck .lf-deck-back").click();
  await openCard(page, "store-ask");
  await forward(page, "Next");
  await openCard(page, "beta-ask");
  // Stepping forward from card 2 visits answered card 3 in authored order before Summary.
  await forward(page, "Next");
  await openCard(page, "notes-ask");
  await page.locator("lf-deck .lf-deck-back").click();
  await openCard(page, "beta-ask");
  await answer(page, "beta-yes");
  await expect(page.locator(SHOWN)).toHaveCount(0);

  await again(page, "Review from the start");
  await openCard(page, "store-ask");
  await forward(page, "Next");
  await openCard(page, "beta-ask");
  await forward(page, "Next");
  await openCard(page, "notes-ask");
  await forward(page, "Summary");
  await expect(page.locator(SHOWN)).toHaveCount(0);
});

test("undo brings back the card an answer moved on from where it stood", async ({
  page,
  serve,
}) => {
  const served = await serve(DECK_ABOVE_MORE_PAGE);
  await openPage(page, served.url);
  await openCard(page, "store-ask");

  const readPlace = (id: string) =>
    page.evaluate((name): readonly [number, number] => {
      const node = document.getElementById(name)!;
      return [Math.round(scrollY), Math.round(node.getBoundingClientRect().top)];
    }, id);

  const before = await readPlace("store-choice");
  await answer(page, "store-yes");
  await openCard(page, "beta-ask");
  await waitForLanded(page);
  await undo(page);
  await openCard(page, "store-ask");
  await expect(page.locator("#store-choice")).toBeFocused();
  expect(await readPlace("store-choice")).toEqual(before);
});

test("a dot says where its card stands as the summary says it", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Deck",
      '<h1>Before the release</h1><lf-deck id="deck">' +
        card("store", "Keep Redis?") +
        card("beta", "Ship the beta?") +
        card("notes", "Post the notes?") +
        '<section id="last"><p>Thanks.</p></section></lf-deck>',
    ),
    {
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Why Redis?",
          anchor: { element: "store-choice" },
        },
      ],
    },
  );
  await openPage(page, served.url);
  await pip(page, 1);
  await openCard(page, "beta-ask");
  await answer(page, "beta-yes");
  const dots = page.getByRole("group", { name: "Cards", exact: true });
  await expect(dots.getByRole("button")).toHaveCount(4);
  await expect(dots).toMatchAriaSnapshot(`
    - group "Cards":
      - 'button "Card 1 of 4: Keep Redis? (Waiting on Claude)"'
      - 'button "Card 2 of 4: Ship the beta? (Answered)"'
      - 'button "Card 3 of 4: Post the notes? (Waiting on me)"'
      - button "Card 4 of 4"
  `);
});

test("the end of the pass lists each answer, focuses review by keyboard, and a row opens its card", async ({
  page,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, served.url);

  await page.keyboard.press("q");
  await expect(page.locator("#store-ask")).toBeFocused();
  await page.keyboard.press("1");
  await roundTrip(page);
  await openCard(page, "beta-ask");
  await expect(page.locator("#beta-ask")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await openCard(page, "notes-ask");
  await page.keyboard.press("2");
  await roundTrip(page);

  const end = page.locator("lf-deck .lf-deck-end");
  await expect(end).toContainText("1 card waiting on me.");
  const reviewButton = end.getByRole("button", { name: "Review 1 remaining card" });
  await expect(reviewButton).toBeFocused();

  const recap = end.locator(".lf-deck-recap > li");
  await expect(recap.locator("a")).toHaveText([
    "Keep Redis?",
    "Ship the beta?",
    "Post the notes?",
  ]);
  await expect(recap.locator("span")).toHaveText(["Yes", "Waiting on me", "No"]);

  // Enter on the focused end-frame button steps back into the remaining card.
  await page.keyboard.press("Enter");
  await openCard(page, "beta-ask");

  // Stepping back to the end frame leaves Tab order on the review button, then recap rows.
  await page.keyboard.press("ArrowRight");
  await openCard(page, "notes-ask");
  await page.keyboard.press("ArrowRight");
  await expect(reviewButton).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(recap.getByRole("link", { name: "Ship the beta?" })).toBeFocused();
  await page.keyboard.press("Enter");
  await openCard(page, "beta-ask");

  await page.locator("lf-deck .lf-deck-summary").click();
  await expect(page.locator(SHOWN)).toHaveCount(0);
  await recap.getByRole("link", { name: "Keep Redis?" }).click();
  await openCard(page, "store-ask");
});

test("a recap row opens a card with no id of its own", async ({ page, serve }) => {
  const served = await serve(PLAIN_CARD_PAGE);
  await openPage(page, served.url);
  await openCard(page, "store-ask");
  await answer(page, "store-yes");
  await expect(page.locator("#docs-ask")).toBeVisible();
  await answer(page, "docs-no");
  await expect(page.locator(SHOWN)).toHaveCount(0);

  await page
    .locator("lf-deck .lf-deck-recap")
    .getByRole("link", { name: "Ship the docs?" })
    .click();
  await expect(page.locator("#docs-ask")).toBeVisible();
});

test("a recap row names a question with no words as Questions does", async ({
  page,
  serve,
}) => {
  const served = await serve(SUGGESTION_DECK_PAGE);
  await openPage(page, served.url);
  await openCard(page, "note-card");
  await page
    .getByRole("button", { name: /^Accept the suggested change/ })
    .first()
    .click();
  await roundTrip(page);
  await openCard(page, "store-ask");
  await answer(page, "store-yes");
  await expect(page.locator(SHOWN)).toHaveCount(0);
  await expect(page.locator("lf-deck .lf-deck-recap > li > a")).toHaveText([
    "Users may need to clear their cache in some cases. → Clear…",
    "Keep Redis?",
  ]);
});

test("a new tab opens on the first card that waits", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, served.baseUrl);
  await answer(page, "store-no");
  await openCard(page, "beta-ask");

  // An address naming the deck itself names none of its cards.
  const second = await openPage(await browser.newPage(), `${served.baseUrl}#deck`);
  await openCard(second, "beta-ask");
});

test("an address naming a place in a card opens the deck on that card", async ({
  page,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, `${served.baseUrl}#notes-choice`);
  await openCard(page, "notes-ask");
});

test("a reload reopens the card the user moved to", async ({ page, serve }) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, `${served.baseUrl}#store-ask`);
  await openCard(page, "store-ask");
  await pip(page, 2);
  await openCard(page, "notes-ask");

  await page.reload({ waitUntil: "load" });
  await waitUntilReady(page);
  await openCard(page, "notes-ask");
});

test("a revision that draws the deck anew keeps the card the user moved to", async ({
  page,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, `${served.baseUrl}#store-ask`);
  await openCard(page, "store-ask");
  await page.locator("lf-deck").evaluate((deck) => {
    (window as DeckWindow).firstDeck = deck;
  });
  await pip(page, 2);
  await openCard(page, "notes-ask");

  await served.publish(
    2,
    DECK_PAGE.replace('<lf-deck id="deck">', '<section><lf-deck id="deck">')
      .replace("</lf-deck>", "</lf-deck></section>")
      .replaceAll("Post the notes?", "Post the release notes?"),
    "move the deck into a section",
  );
  await waitForRevision(page, 2);
  await expect(page.locator("#notes-ask-h")).toHaveText("Post the release notes?");
  expect(await page.evaluate(() => (window as DeckWindow).firstDeck!.isConnected)).toBe(
    false,
  );
  await openCard(page, "notes-ask");
});

for (const [label, on, revised] of [
  ["reordered", "notes", ["store", "notes", "beta"]],
  ["removed", "beta", ["store", "docs", "notes"]],
  ["removed-in-its-place", "beta", ["store", "notes", "docs"]],
  ["removed-last", "docs", ["store", "beta", "notes"]],
] as const) {
  test(`a revision that keeps the deck drawn keeps the reader on their card (${label})`, async ({
    page,
    serve,
  }) => {
    const names = ["store", "beta", "notes", "docs"] as const;
    const served = await serve(deckOf(...names));
    await openPage(page, served.baseUrl);
    await openCard(page, "store-ask");
    await page.locator("lf-deck").evaluate((deck) => {
      (window as DeckWindow).firstDeck = deck;
    });
    await pip(page, names.indexOf(on));
    await openCard(page, `${on}-ask`);

    await served.publish(2, deckOf(...revised), "reorder the deck");
    await waitForRevision(page, 2);
    expect(
      await page.evaluate(() => (window as DeckWindow).firstDeck!.isConnected),
    ).toBe(true);
    await openCard(page, "notes-ask");
    await expect(page.locator(SHOWN)).toHaveCount(1);
    // The tab keeps the card the deck moved the reader to, so a reload opens it too.
    await page.reload({ waitUntil: "load" });
    await waitUntilReady(page);
    await openCard(page, "notes-ask");
  });
}

test("a revision that reorders cards with no id keeps the reader on their card", async ({
  page,
  serve,
}) => {
  const plain = (...names: readonly string[]) =>
    leafPage(
      "Deck",
      '<h1>Notes</h1><lf-deck id="deck">' +
        names.map((name) => `<section><p>Card ${name}</p></section>`).join("") +
        "</lf-deck>",
    );

  const served = await serve(plain("A", "B", "C"));
  await openPage(page, served.baseUrl);
  const shown = page.locator(SHOWN);
  await expect(shown).toHaveText("Card A");
  await pip(page, 1);
  await expect(shown).toHaveText("Card B");

  await served.publish(2, plain("A", "C", "B"), "reorder the cards");
  await waitForRevision(page, 2);
  await expect(shown).toHaveText("Card B");
});

test("a revision that swaps cards keeps focus on the pip of the card it was on", async ({
  page,
  serve,
}) => {
  const served = await serve(deckOf("store", "beta", "notes"));
  await openPage(page, served.baseUrl);
  await openCard(page, "store-ask");
  await tabOnto(page.locator("lf-deck .lf-deck-pip").first());
  await page.keyboard.press("ArrowRight");
  await openCard(page, "beta-ask");
  await expect(page.locator(":focus")).toHaveAttribute("aria-label", /Decide beta/);

  await served.publish(2, deckOf("store", "notes", "beta"), "swap two cards");
  await waitForRevision(page, 2);
  await expect(page.locator(":focus")).toHaveAttribute("aria-label", /Decide beta/);
  await page.keyboard.press("ArrowLeft");
  await openCard(page, "notes-ask");
});

test("an answer from another window shows on the card and leaves it open", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, served.baseUrl);
  await openCard(page, "store-ask");

  const answering = await openPage(await browser.newPage(), served.baseUrl);
  await answer(answering, "store-no");
  await openCard(answering, "beta-ask");
  await expect(page.locator("#store-no")).toHaveAttribute("selected", "");
  await openCard(page, "store-ask");

  // The press the user was about to make answers the question they were reading.
  await answer(page, "store-yes");
  await openCard(page, "beta-ask");
  const answers = (await served.readEvents()).filter(({ verb }) => verb === "choose");
  expect(answers.map(({ widget }) => widget)).toEqual(["store-choice", "store-choice"]);
});

test("an answer from another window leaves the card the user is writing in", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, served.baseUrl);
  await openCard(page, "store-ask");
  const field = textField(page.locator("#store-choice .lf-options-write"), {
    name: "Something else",
    exact: true,
  });
  await field.click();
  await page.keyboard.type("Give me");

  const answering = await openPage(await browser.newPage(), served.baseUrl);
  await answer(answering, "store-no");
  await expect(page.locator("#store-no")).toHaveAttribute("selected", "");
  await page.keyboard.type(" 2 more days");
  await openCard(page, "store-ask");
  await expect(field).toHaveJSProperty("value", "Give me 2 more days");
  const answered = (await served.readEvents()).filter(({ verb }) => verb === "choose");
  expect(answered.map(({ widget }) => widget)).toEqual(["store-choice"]);

  await sending(page, "the answer", () => page.keyboard.press("Enter"));
  await openCard(page, "beta-ask");
});

test("an answer from another window leaves the card whose letter the user is writing", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(DRAFT_DECK_PAGE);
  await openPage(page, served.baseUrl);
  await openCard(page, "reply-ask");
  await page.locator('#reply-draft [data-lf-draft-action="edit"]').click();
  const editor = page.locator("#reply-draft leaf-text");
  await expect(editor).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(" Give me");

  const answering = await openPage(await browser.newPage(), served.baseUrl);
  await answer(answering, "reply-yes");
  await expect(page.locator("#reply-yes")).toHaveAttribute("selected", "");
  await page.keyboard.type(" 2 more days.");
  await openCard(page, "reply-ask");
  await expect(editor).toHaveJSProperty(
    "value",
    "Thanks for the report. Give me 2 more days.",
  );
  const answered = (await served.readEvents()).filter(({ verb }) => verb === "choose");
  expect(answered).toHaveLength(1);
});

test("an answer sent from a page's own field moves the deck on", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Deck with a form",
      '<h1>Before the release</h1><lf-deck id="deck">' +
        '<lf-group id="roof-ask" label="Which roof?"><h3 id="roof-ask-h">Which roof?</h3>' +
        '<lf-playground id="roof"><form><label>Material <input name="material"></label>' +
        "<button>Use this</button></form></lf-playground></lf-group>" +
        card("store", "Keep Redis?") +
        "</lf-deck>",
    ),
  );
  await openPage(page, served.baseUrl);
  await openCard(page, "roof-ask");
  await page.getByRole("textbox", { name: "Material" }).fill("Zinc");
  await sending(page, "the answer", () => page.keyboard.press("Enter"));
  await openCard(page, "store-ask");
  // The words go with their card, once it has been dealt off.
  await consumeBrowserErrors(page, { code: "words-left-screen", words: "Zinc" });
});

test("an answer in words from another window reads in the recap", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Deck of one",
      '<h1>Before the release</h1><lf-deck id="deck">' +
        card("store", "Keep Redis?") +
        "</lf-deck>",
    ),
  );
  await openPage(page, served.baseUrl);
  await openCard(page, "store-ask");
  await forward(page, "Summary");
  const said = page.locator("lf-deck .lf-deck-recap > li > span");
  await expect(said).toHaveText("Waiting on me");

  const answering = await openPage(await browser.newPage(), served.baseUrl);
  const field = textField(answering.locator("#store-choice .lf-options-write"), {
    name: "Something else",
    exact: true,
  });
  await writeField(field, "Keep it a month");
  await sending(answering, "the answer", () => field.press("Enter"));
  await expect(said).toHaveText("Keep it a month");
});

test("an answer saves the open draft before the card moves on", async ({
  page,
  serve,
}) => {
  const served = await serve(DRAFT_DECK_PAGE);
  await openPage(page, served.url);
  await openCard(page, "reply-ask");
  await page.locator('#reply-draft [data-lf-draft-action="edit"]').click();
  const editor = page.locator("#reply-draft leaf-text");
  await expect(editor).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(" Sorry for the wait.");
  await answer(page, "reply-yes");
  await openCard(page, "notes-ask");

  const edits = (await served.readEvents())
    .filter((event) => event["verb"] === "edit")
    .map((event) => (event["detail"] as { value?: unknown } | undefined)?.value);
  expect(edits).toEqual(["Thanks for the report. Sorry for the wait."]);
});

test("arrows follow a click into the deck until the user leaves", async ({
  page,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, served.url);
  await page.locator("#store-ask-h").click();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#beta-ask")).toBeFocused();
  await page.keyboard.press("1");
  await openCard(page, "notes-ask");

  await page.locator("#notes-yes").getByRole("checkbox").click();
  await expect(page.locator(".lf-deck-again")).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await openCard(page, "notes-ask");
  await forward(page, "Summary");
  await expect(page.locator(".lf-deck-again")).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await openCard(page, "notes-ask");
  await page.getByText("After the deck.", { exact: true }).click();
  await page.keyboard.press("ArrowLeft");
  await openCard(page, "notes-ask");
});

test("by keyboard, Back from the end of the pass keeps stepping back", async ({
  page,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, served.url);
  await page.keyboard.press("q");
  for (const name of ["store", "beta", "notes"] as const) {
    await expect(page.locator(`#${name}-ask`)).toBeFocused();
    await page.keyboard.press("1");
    await roundTrip(page);
  }
  const end = page.locator("lf-deck .lf-deck-end");
  await expect(
    end.getByRole("button", { name: "Review from the start" }),
  ).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await openCard(page, "notes-ask");
  await expect(page.locator("#notes-ask")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await openCard(page, "beta-ask");
});

test("by keyboard, Back to an answered card lands on its question", async ({
  page,
  serve,
}) => {
  const wrapped = (name: string, question: string) =>
    `<section id="${name}-card"><p>About ${name}.</p>${card(name, question)}</section>`;
  const served = await serve(
    leafPage(
      "Deck",
      '<lf-deck id="deck">' +
        wrapped("store", "Keep Redis?") +
        wrapped("beta", "Ship the beta?") +
        "</lf-deck>",
    ),
  );
  await openPage(page, served.url);
  await page.keyboard.press("q");
  await expect(page.locator("#store-ask")).toBeFocused();
  await page.keyboard.press("1");
  await roundTrip(page);
  await openCard(page, "beta-card");
  await page.keyboard.press("ArrowLeft");
  await openCard(page, "store-card");
  await expect(page.locator("#store-ask")).toBeFocused();
  await page.keyboard.press("2");
  await roundTrip(page);

  const choices = (await served.readEvents())
    .filter((event) => event["widget"] === "store-choice")
    .map((event) => (event["detail"] as { value?: unknown } | undefined)?.value);
  expect(choices).toEqual([["store-yes"], ["store-no"]]);
  await page.keyboard.press("ArrowRight");
  await openCard(page, "beta-card");
});

test("by keyboard, the Forward control hands over to the step back in", async ({
  page,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, served.url);
  await page.keyboard.press("q");
  for (const name of ["store", "beta"] as const) {
    await expect(page.locator(`#${name}-ask`)).toBeFocused();
    await page.keyboard.press("1");
    await roundTrip(page);
  }
  await expect(page.locator("#notes-ask")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator("lf-deck .lf-deck-forward")).toBeFocused();
  await page.keyboard.press("Enter");
  const end = page.locator("lf-deck .lf-deck-end");
  await expect(
    end.getByRole("button", { name: "Review 1 remaining card" }),
  ).toBeFocused();
});

test("answering never flickers focus onto the outer deck", async ({ page, serve }) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => {
    const win = window as DeckWindow;
    win.__deckFocused = [];
    const deck = document.querySelector("lf-deck");
    document.addEventListener(
      "focusin",
      () => {
        if (document.activeElement === deck) {
          win.__deckFocused?.push(performance.now());
        }
      },
      true,
    );
  });

  // Clicking an option from a fresh page (focus on body) hands focus to the next card.
  await page.locator("#store-yes").click();
  await openCard(page, "beta-ask");
  await expect(page.locator("#beta-ask")).toBeFocused();
  // Clicking card text focuses the card (not lf-deck), so rapid consecutive digits
  // without waiting out the visual confirmation hold advance cleanly to the recap.
  await page.locator("#beta-ask-h").click();
  await expect(page.locator("#beta-ask")).toBeFocused();
  await page.keyboard.press("1");
  await page.keyboard.press("2");
  await expect(page.locator(".lf-deck-again")).toBeFocused();
  await waitForLanded(page);
  expect(await page.evaluate(() => (window as DeckWindow).__deckFocused)).toEqual([]);
  expect(await page.locator("lf-deck").getAttribute("tabindex")).toBeNull();
});

test("pips jump between cards, count shows position, and completed recap is solid", async ({
  page,
  serve,
}) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, served.url);
  await openCard(page, "store-ask");
  const count = page.locator("lf-deck .lf-deck-count");
  const pips = page.locator("lf-deck .lf-deck-pip");
  const summaryBtn = page.locator("lf-deck .lf-deck-summary");
  await expect(count).toHaveText("1 of 3 · 3 left to answer");
  await expect(pips).toHaveCount(3);
  await expect(pips.nth(0)).toHaveAttribute("aria-current", "step");
  await expect(pips.nth(0)).toHaveAttribute("data-lf-state", "waiting");
  expect(Math.round((await boxOf(pips.nth(0))).height)).toBeGreaterThanOrEqual(24);

  // Tab stops on the open card's pip alone, and the deck's arrows take it along.
  await tabOnto(pips.nth(0));
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await openCard(page, "notes-ask");
  await expect(pips.nth(2)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(summaryBtn).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(pips.nth(2)).toBeFocused();
  await expect(count).toHaveText("3 of 3 · 3 left to answer");
  await expect(pips.nth(2)).toHaveAttribute("aria-current", "step");

  await pips.nth(0).click();
  await openCard(page, "store-ask");

  // Answering every card lands on the completed recap and clears the current pip.
  for (const option of ["store-yes", "beta-no", "notes-yes"] as const) {
    await answer(page, option);
  }
  const end = page.locator("lf-deck .lf-deck-end");
  await expect(end).toBeVisible();
  await expect(end).toHaveAttribute("data-lf-complete", "");
  await expect(count).toHaveText("Summary · All 3 answered");
  await expect(summaryBtn).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('lf-deck .lf-deck-pip[aria-current="step"]')).toHaveCount(
    0,
  );
  await expect(page.locator("lf-deck .lf-deck-forward")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  expect(await end.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("solid");
  const grounds = await page.evaluate(() => {
    const endEl = document.querySelector("lf-deck .lf-deck-end")!;
    const barEl = document.querySelector("lf-deck .lf-deck-bar")!;
    const root = getComputedStyle(document.documentElement);
    return {
      cardToken: root.getPropertyValue("--lf-card").trim(),
      paperToken: root.getPropertyValue("--lf-paper").trim(),
      endGround: getComputedStyle(endEl).getPropertyValue("--lf-ground").trim(),
      barGround: getComputedStyle(barEl).getPropertyValue("--lf-ground").trim(),
    };
  });
  expect(grounds.endGround).toBe(grounds.cardToken);
  expect(grounds.barGround).toBe(grounds.paperToken);

  // Clicking a pip from the recap opens that answered card with done status; Summary jumps back.
  await pips.nth(1).click();
  await openCard(page, "beta-ask");
  expect(
    await page
      .locator("#beta-ask")
      .evaluate((el) => getComputedStyle(el).getPropertyValue("--lf-ground").trim()),
  ).toBe(grounds.cardToken);
  await expect(pips.nth(1)).toHaveAttribute("data-lf-state", "done");
  await expect(pips.nth(1)).toHaveAttribute("aria-current", "step");
  await summaryBtn.focus();
  await page.keyboard.press("Enter");
  await expect(end).toBeVisible();
});

test("the deck grows to the end frame it lands on", async ({ page, serve }) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, served.url);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  for (const [name, option] of [
    ["store", "store-yes"],
    ["beta", "beta-no"],
    ["notes", "notes-no"],
  ] as const) {
    await openCard(page, `${name}-ask`);
    await waitForLanded(page);
    await answer(page, option);
  }
  await expect(page.locator("lf-deck .lf-deck-recap > li")).toHaveCount(3);
  await waitForLanded(page);
  const { landed, floor } = await page.locator("lf-deck").evaluate((deckEl) => {
    const style = getComputedStyle(deckEl);
    return {
      landed: Number.parseFloat(style.height),
      floor: Number.parseFloat(style.minBlockSize),
    };
  });
  expect(Math.abs(floor - landed)).toBeLessThanOrEqual(1);
  const frameBox = await boxOf(page.locator("lf-deck .lf-deck-end"));
  const deckBox = await boxOf(page.locator("lf-deck"));
  expect(frameBox.y + frameBox.height).toBeLessThanOrEqual(
    deckBox.y + deckBox.height + 1,
  );
});

test("Questions keeps the height of a tall revealed card", async ({ page, serve }) => {
  const served = await serve(DECK_PAGE);
  await openPage(page, served.url);
  const deck = page.locator("#deck");
  const shortCard = page.locator("#store-ask");
  await page.locator("#beta-ask").evaluate((el) => {
    (el as HTMLElement).style.minBlockSize = "950px";
  });
  await page.keyboard.press("q");
  await expect(shortCard).toBeFocused();
  const short = await boxOf(shortCard);
  await page.keyboard.press("q");
  await openCard(page, "beta-ask");
  await page.waitForFunction(
    () =>
      Number.parseFloat(
        getComputedStyle(document.querySelector("lf-deck")!).minBlockSize,
      ) >= 950,
  );
  const tall = await boxOf(deck);
  await page.keyboard.press("Shift+q");
  await openCard(page, "store-ask");
  // Within less than either engine's layout unit (1/64 or 1/60 px), since Firefox
  // hands Playwright a box's edges in float32.
  expect(Math.abs((await boxOf(deck)).height - tall.height)).toBeLessThanOrEqual(0.01);
  expect(Math.abs((await boxOf(shortCard)).height - short.height)).toBeLessThanOrEqual(
    0.01,
  );
});

test("as a workspace body, a tall card scrolls under the bar", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Deck as a workspace",
      '<header><h1>Before the release</h1></header><lf-deck id="deck">' +
        TALL_CARD +
        card("store", "Keep Redis?") +
        "</lf-deck>",
      { layout: "workspace" },
    ),
  );
  const page = await openPage(
    await browser.newPage({ viewport: { width: 1100, height: 560 } }),
    served.url,
  );
  await openCard(page, "tall-ask");
  await waitForLanded(page);
  const bar = page.locator("lf-deck .lf-deck-bar");
  const before = (await boxOf(bar)).y;
  const box = await boxOf(page.locator("#tall-ask"));
  await page.mouse.move(box.x + 40, box.y + 80);
  await page.mouse.wheel(0, 2000);
  await page.waitForFunction(() => {
    const d = document.querySelector("lf-deck")!;
    return d.scrollTop > 0 && d.scrollTop >= d.scrollHeight - d.clientHeight - 1;
  });
  await expect(page.locator("#tall-no")).toBeInViewport();
  expect((await boxOf(bar)).y).toBe(before);
  await answer(page, "tall-no");
  await openCard(page, "store-ask");
  await waitForLanded(page);
  const deckBox = await boxOf(page.locator("#deck"));
  const storeBox = await boxOf(page.locator("#store-ask"));
  expect(storeBox.y + storeBox.height).toBeLessThan(deckBox.y + deckBox.height - 100);
});

test("below workspace breakpoint, stepping keeps the deck bar below sticky header", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Deck below workspace breakpoint",
      '<header><h1>Before the release</h1></header><lf-deck id="deck">' +
        card("store", "Keep Redis?") +
        TALL_CARD +
        "</lf-deck>",
      { layout: "workspace" },
    ),
  );
  const page = await openPage(
    await browser.newPage({ viewport: { width: 640, height: 800 } }),
    served.url,
  );
  await openCard(page, "store-ask");
  await waitForLanded(page);
  await page.locator(".lf-deck-forward").click();
  await openCard(page, "tall-ask");
  await waitForLanded(page);
  const headerBox = await boxOf(page.locator("header"));
  const barBox = await boxOf(page.locator("lf-deck .lf-deck-bar"));
  expect(barBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height - 1);
});

test("a pick is taken under the bar a screen reader scrolled it to", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Deck",
      '<lf-deck id="deck">' +
        card("store", "Keep Redis?") +
        card("beta", "Ship the beta?") +
        '</lf-deck><div style="height:2000px"></div>',
    ),
  );
  await openPage(page, served.url);
  await openCard(page, "store-ask");
  const option = page.locator("#store-no [role=checkbox]");
  await option.focus();
  await rendered(page);
  await option.evaluate((node) => {
    scrollBy({ top: node.getBoundingClientRect().top, behavior: "instant" });
  });
  await scrollSettled(page);
  const covered = await option.evaluate((node) => {
    const { left, top, width, height } = node.getBoundingClientRect();
    return !node.contains(
      document.elementFromPoint(left + width / 2, top + height / 2),
    );
  });
  expect(covered, "nothing covers the option").toBe(true);
  await page.keyboard.press("Space");
  await expect(page.locator("#store-no")).toHaveAttribute("selected", "");
  await roundTrip(page);
});

test("autofocus deck lands on first card with live shortcuts and badges", async ({
  browser,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Autofocus deck",
      '<header><h1 id="top">Release triage</h1></header>' +
        '<lf-deck id="deck" autofocus>' +
        card("store", "Keep Redis?") +
        card("notes", "Post the notes?") +
        '</lf-deck><p id="after">After the deck.</p>',
      { layout: "workspace" },
    ),
  );
  await openPage(page, served.url);
  await expect(page.locator("#store-ask")).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  // Both card option badges and deck forward badge are live on arrival.
  await expectKeyFaces(page.locator("#store-yes .lf-key-badge"), "1");
  await expectKeyFaces(page.locator("lf-deck .lf-deck-forward > .lf-key-badge"), "→");

  // Shortcuts work on the first keystroke without clicking first.
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#notes-ask")).toBeFocused();

  // Escape lets go to body and clears the live binding badges.
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).toBeFocused();
  await expectKeyFaces(page.locator("lf-deck .lf-deck-forward > .lf-key-badge"), "");

  // An addressed fragment arrival yields autofocus to the fragment.
  const fragmentPage = await openPage(await browser.newPage(), `${served.url}#after`);
  await expect(fragmentPage.locator("#store-ask")).not.toBeFocused();

  // An `<lf-deck autofocus>` inside a named group lands inside the deck, never on
  // an enclosing group or an earlier sibling question outside the deck.
  const grouped = await serve(
    leafPage(
      "Grouped autofocus deck",
      '<lf-group id="triage" label="Release triage">' +
        '<lf-options id="prior-ask">' +
        '<lf-option id="prior-a" label="A">A</lf-option>' +
        '<lf-option id="prior-b" label="B">B</lf-option>' +
        "</lf-options>" +
        '<lf-deck id="deck" autofocus>' +
        '<section id="card-1"><lf-options id="card-choice">' +
        '<lf-option id="card-yes" label="Yes">Yes</lf-option>' +
        '<lf-option id="card-no" label="No">No</lf-option>' +
        "</lf-options></section>" +
        "</lf-deck></lf-group>",
      { layout: "workspace" },
    ),
  );
  const groupedPage = await openPage(await browser.newPage(), grouped.url);
  await expect(groupedPage.locator("#card-choice")).toBeFocused();

  // Inside an unfocused iframe, autofocus does not steal focus from the parent document.
  const origin = new URL(served.url).origin;
  const hostPage = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await hostPage.route(`${origin}/__two_pane__`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body:
        "<!doctype html><html><body>" +
        '<input id="chat" autofocus>' +
        `<iframe id="pane" src="${served.url}" style="width:900px;height:700px"></iframe>` +
        "</body></html>",
    }),
  );
  await hostPage.goto(`${origin}/__two_pane__`);
  const leaf = await contentFrameOf(hostPage.locator("#pane"));
  await waitUntilReady(leaf);
  await expect(hostPage.locator("#chat")).toBeFocused();
});
