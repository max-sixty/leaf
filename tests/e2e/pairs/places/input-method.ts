/** Someone typing through an input method, which only Chromium's driver can hold open. */
import type { CDPSession, Page } from "playwright/test";
import { BEFORE, type Rig } from "../matrix.ts";

const methods = new WeakMap<Page, CDPSession>();

/** Chromium's input method, from before the box opens, noting whether the page's box is
 *  still composing: the system ends a composition itself when its box goes. */
export async function method({ page }: Rig): Promise<void> {
  methods.set(page, await page.context().newCDPSession(page));
  await page.evaluate(() => {
    const win = window as { lfPairComposing?: EventTarget | null };
    addEventListener(
      "compositionstart",
      (event) => (win.lfPairComposing = event.composedPath()[0] ?? null),
      true,
    );
    addEventListener("compositionend", () => (win.lfPairComposing = null), true);
  });
}

/** Types through the input method, for a place's `type`. */
export async function byMethod({ page }: Rig, words: string, standing: boolean) {
  const ime = methods.get(page)!;
  const composing = (text: string) =>
    ime.send("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  if (standing) return void (await composing(words));
  const still = await page.evaluate(() => {
    const at = (window as { lfPairComposing?: Element | null }).lfPairComposing;
    return Boolean(at?.isConnected);
  });
  if (still) await ime.send("Input.insertText", { text: BEFORE });
  for (const part of words.match(/ *[^ ]+/g)!) {
    const box = await page.evaluate(
      () => document.activeElement?.matches("leaf-text, textarea, input") ?? false,
    );
    // Outside a box the system sends the keys themselves.
    if (!box) await page.keyboard.type(part, { delay: 25 });
    else {
      await composing(part);
      // A word finished within the frame that began it isn't one anyone typed.
      await page.waitForTimeout(40);
      await ime.send("Input.insertText", { text: part });
      await page.waitForTimeout(40);
    }
  }
}
