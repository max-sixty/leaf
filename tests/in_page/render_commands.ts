/* What tests/e2e/browser/shot-and-commands/ does inside the page. */
import { readAtom, shownText } from "/runtime/leaf.js";

/** What `shot` says whole (`says`), and for each source label it shows, its words and
 *  what it says. */
export function sourceWords(shot: Element): {
  whole: string;
  visible: { text: string; said: string }[];
} {
  return {
    whole: shownText(readAtom, shot),
    visible: [...shot.querySelectorAll(".lf-shotcap")]
      .filter((label) => label.checkVisibility())
      .map((label) => ({ text: label.textContent, said: shownText(readAtom, label) })),
  };
}
