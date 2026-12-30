/* Compiled from navigation_go_to.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/navigation/go-to.spec.ts does inside the page. */
import { keyReading, readAtom } from "/runtime/check-api.js";
import { mountShadowRoot } from "/runtime/widget-api.js";
import { record, said } from "./commands_ran.js";

/** Fill a widget's shadow stage with a link to `href` while its host is still
 *  detached, as a widget may, then put the host in the page's `main`. */
export function stageLinkBeforeHost(href        , words        )       {
  const host = document.createElement("div");
  const link = Object.assign(document.createElement("a"), { href, textContent: words });
  mountShadowRoot(host, [link]);
  const main = document.querySelector("main");
  if (!main) throw new Error("the page has no main");
  main.append(host);
}

/** The letters Go-to's named destinations bind, with Shift or without and available
 *  here or not, which no generated hint may take: a user who lets go of Shift early on
 *  the way to Questions types `g q`, which must not answer a question. */
export function namedLetters()           {
  const scope = keyReading(readAtom).input.scopes.find(
    ({ scope }) => scope === "go-to",
  );
  if (!scope) throw new Error("Go-to declares no scope where the user is");
  const keys = scope.rows
    .filter(({ command }) => command !== "navigation.target")
    .flatMap(({ keys }) => keys);
  const letters = keys.map((key) => key.replace("Shift+", ""));
  return [...new Set(letters.filter((key) => /^[a-z]$/.test(key)))];
}

let confirmations                          = null;
let confirmed = 0;

/** Record what each gesture says it ran from here on, and count each afterimage
 *  confirming a key (`.lf-hint-confirm`) it adds, forgetting any recorded. */
export function recordSaidAndConfirmed()       {
  record();
  confirmed = 0;
  confirmations ??= new MutationObserver((records) => {
    for (const { addedNodes } of records)
      for (const node of addedNodes)
        if (node instanceof Element && node.matches(".lf-hint-confirm")) confirmed += 1;
  });
  confirmations.observe(document.documentElement, { childList: true, subtree: true });
}

/** What each gesture since the last reading said it ran, by the command's id and the
 *  binding it ran under, and how many afterimages confirming a key they added. */
export function saidAndConfirmed()                                {
  if (!confirmations) throw new Error("nothing counts the keys' afterimages");
  const count = confirmed;
  confirmed = 0;
  return [said(), count];
}
