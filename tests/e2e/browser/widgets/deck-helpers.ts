/** Shared authored deck fixtures and interaction helpers for `<lf-deck>` browser specs. */
import type { Page } from "playwright/test";
import { expect } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { roundTrip } from "../../harness/waits.ts";
import { rep } from "./helpers.ts";

export interface DeckWindow extends Window {
  firstDeck?: Element;
  __wheeled?: Promise<Event>;
  __scrollMoved?: number[];
  __lfDeckAnimStarts?: number;
  __deckFocused?: number[];
}

export function card(name: string, question: string, body = ""): string {
  return `<lf-group id="${name}-ask" label="${question}"><h3 id="${name}-ask-h">${question}</h3>${body}
      <lf-options id="${name}-choice">
        <lf-option id="${name}-yes" label="Yes"><strong>Yes</strong></lf-option>
        <lf-option id="${name}-no" label="No"><strong>No</strong></lf-option>
      </lf-options></lf-group>`;
}

export const DECK_PAGE = leafPage(
  "Deck",
  '<h1>Before the release</h1><lf-deck id="deck">' +
    card("store", "Keep Redis?") +
    card("beta", "Ship the beta?") +
    card("notes", "Post the notes?") +
    "</lf-deck><p>After the deck.</p>",
);

export const SENTENCE =
  "Each platform adds a day of smoke testing before the beta ships. ";

export const TALL_CARD = card(
  "tall",
  "Ship the beta on every platform?",
  rep(4, () => `<p>${SENTENCE.repeat(3)}</p>`),
);

export const TALL_DECK_PAGE = leafPage(
  "Deck below an opening",
  "<h1>Before the release</h1>" +
    rep(4, () => `<p>${SENTENCE.repeat(3)}</p>`) +
    '<lf-deck id="deck">' +
    card("store", "Keep Redis?") +
    TALL_CARD +
    "</lf-deck><p>After the deck.</p>",
);

/** The card the deck shows: a card stands directly inside `<lf-deck>`. */
export const SHOWN = "lf-deck > [data-lf-view]:not([hidden])";

export async function openCard(page: Page, name: string): Promise<void> {
  await expect(page.locator(SHOWN)).toHaveId(name);
}

const waitForDeckMotion = (flying: boolean) => async (page: Page) => {
  await page.waitForFunction(
    (wantFlying) =>
      [
        ...document.querySelectorAll(
          "lf-deck > [data-lf-view], lf-deck > .lf-deck-end",
        ),
      ].some((el) =>
        el
          .getAnimations()
          .some((a) => a.playState === "running" || a.playState === "paused"),
      ) === wantFlying,
    flying,
  );
};

export const waitForFlying = waitForDeckMotion(true);
export const waitForLanded = waitForDeckMotion(false);

export async function holdDeckTransitions(page: Page): Promise<void> {
  await page.locator("lf-deck").evaluate((deck) => {
    const held = new Set<Animation>();
    deck.addEventListener("transitionrun", ({ target }) => {
      if (!(target instanceof Element) || target.parentElement !== deck) return;
      for (const anim of target.getAnimations()) {
        if (held.has(anim)) continue;
        held.add(anim);
        anim.pause();
        anim.currentTime = 0;
      }
    });
  });
}

export async function finishDeckTransitions(page: Page): Promise<void> {
  await page.locator("lf-deck").evaluate((deck) => {
    for (const el of deck.querySelectorAll(
      ":scope > [data-lf-view], :scope > .lf-deck-end",
    )) {
      for (const anim of el.getAnimations()) anim.finish();
    }
  });
}

export async function answer(page: Page, option: string): Promise<void> {
  await page.locator(`#${option}`).click();
  await roundTrip(page);
}

export async function forward(page: Page, title: string): Promise<void> {
  const control = page.locator("lf-deck .lf-deck-forward");
  await expect(control).toHaveAttribute("aria-label", title);
  await control.click();
}

export async function again(page: Page, words: string): Promise<void> {
  await page
    .locator("lf-deck .lf-deck-end")
    .getByRole("button", { name: words })
    .click();
}

export async function pip(page: Page, index: number): Promise<void> {
  await page.locator("lf-deck .lf-deck-pip").nth(index).click();
}
