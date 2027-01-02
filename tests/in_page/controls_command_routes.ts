/* The keys tests/e2e/browser/controls/command-routes.spec.ts gives the scope around its
   probe widget (keyboard.ts, `giveKeys`), and how often they have run; and the native
   controls a page's script offers there. */
import { giveKeys } from "./keyboard.js";
import { controlAttributes } from "/runtime/lib/controls.js";

let runs = 0;

/** Give `element`, which stands around the probe widget, a command of its own by `1`,
 *  as the widget's own answers take. */
export function giveOuterDigit(element: HTMLElement): void {
  giveKeys(element, {
    title: "Outside the widget",
    rows: [
      {
        command: "probe.outer",
        keys: ["1"],
        title: "Apply the outer action",
        run: () => {
          runs += 1;
        },
      },
    ],
  });
}

/** How many times the outer command has run. */
export function outerRuns(): number {
  return runs;
}

/** A `tag` with id `id` reading `words`, marked as Leaf marks the controls it builds
 *  (`controlAttributes`), as a widget's own script builds one after load. */
function offered<K extends "summary" | "a">(
  tag: K,
  id: string,
  words: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(controlAttributes(tag)))
    node.setAttribute(name, value);
  node.id = id;
  node.textContent = words;
  return node;
}

/** Open `details` with an offered summary (`offered`). */
export function offerSummary(details: HTMLElement, id: string, words: string): void {
  details.prepend(offered("summary", id, words));
}

/** End `element` with an offered link to `href` (`offered`). */
export function offerLink(
  element: HTMLElement,
  id: string,
  words: string,
  href: string,
): void {
  const link = offered("a", id, words);
  link.href = href;
  element.append(link);
}
