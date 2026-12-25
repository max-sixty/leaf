/** Shared authored deck fixtures and interaction helpers for `<lf-deck>` browser specs. */
import type { Page } from "playwright/test";
import { expect } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { roundTrip } from "../../harness/waits.ts";
import { rep } from "./helpers.ts";

export interface DeckWindow extends Window {
  firstDeck?: Element;
  __lfHeldTransitions?: CSSTransition[];
  __wheeled?: Promise<Event>;
  __scrollMoved?: number[];
  __lfDeckAnimStarts?: number;
  __deckFocused?: number[];
}

export function card(name: string, question: string): string {
  return `<lf-group id="${name}-ask" label="${question}"><h3 id="${name}-ask-h">${question}</h3>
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

export const TALL_CARD =
  '<lf-group id="tall-ask" label="Ship the beta on every platform?">' +
  "<h3>Ship the beta on every platform?</h3>" +
  rep(4, () => `<p>${SENTENCE.repeat(3)}</p>`) +
  '<lf-options id="tall-choice">' +
  '<lf-option id="tall-yes" label="Yes"><strong>Yes</strong></lf-option>' +
  '<lf-option id="tall-no" label="No"><strong>No</strong></lf-option>' +
  "</lf-options></lf-group>";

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

export function readOpenCard(page: Page): Promise<string | null> {
  return page.evaluate(
    (sel) => document.querySelector(sel)?.id ?? null,
    SHOWN,
  );
}

export async function openCard(page: Page, name: string): Promise<void> {
  const handle = await page.waitForFunction(
    ([sel, expected]: readonly [string, string]) =>
      (document.querySelector(sel)?.id ?? null) === expected,
    [SHOWN, name] as const,
  );
  await handle.dispose();
}

async function waitForDeckMotion(page: Page, flying: boolean): Promise<void> {
  const handle = await page.waitForFunction(
    (wantFlying: boolean) =>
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
  await handle.dispose();
}

export function waitForFlying(page: Page): Promise<void> {
  return waitForDeckMotion(page, true);
}

export function waitForLanded(page: Page): Promise<void> {
  return waitForDeckMotion(page, false);
}

export async function holdDeckTransitions(page: Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as DeckWindow;
    const deck = document.querySelector("lf-deck");
    if (!deck) throw new Error("missing lf-deck");
    const held: CSSTransition[] = [];
    win.__lfHeldTransitions = held;
    deck.addEventListener("transitionrun", (event) => {
      if (!(event.target instanceof Element) || event.target.parentElement !== deck) {
        return;
      }
      for (const anim of event.target.getAnimations()) {
        if (anim instanceof CSSTransition && !held.includes(anim)) {
          anim.pause();
          anim.currentTime = 0;
          held.push(anim);
        }
      }
    });
  });
}

export async function finishDeckTransitions(page: Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as DeckWindow;
    const deck = document.querySelector("lf-deck");
    if (!deck) throw new Error("missing lf-deck");
    for (const el of deck.querySelectorAll(
      ":scope > [data-lf-view], :scope > .lf-deck-end",
    )) {
      for (const anim of el.getAnimations()) anim.finish();
    }
    win.__lfHeldTransitions = [];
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
  await page.locator("lf-deck .lf-deck-end").getByRole("button", { name: words }).click();
}

export async function pip(page: Page, index: number): Promise<void> {
  await page.locator("lf-deck .lf-deck-pip").nth(index).click();
}
