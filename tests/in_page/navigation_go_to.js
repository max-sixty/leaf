/* Compiled from navigation_go_to.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/navigation/test_go_to.py does inside the page. */
import { keyReading, readAtom } from "/runtime/check-api.js";
import { shadowStage } from "/runtime/widget-api.js";

/** Fill a widget's shadow stage with a link to `href` while its host is still
 *  detached, as a widget may, then put the host in the page's `main`. */
export function stageLinkBeforeHost(href        , words        )       {
  const host = document.createElement("div");
  const link = Object.assign(document.createElement("a"), { href, textContent: words });
  shadowStage(host, [link]);
  const main = document.querySelector("main");
  if (!main) throw new Error("the page has no main");
  main.append(host);
}

/** The single lowercase letters Go-to's named destinations bind, available here or
 *  not, which no generated hint may take. */
export function namedLetters()           {
  const scope = keyReading(readAtom)?.input.scopes.find(
    ({ scope }) => scope === "go-to",
  );
  if (!scope) throw new Error("Go-to declares no scope where the user is");
  const keys = scope.rows
    .filter(({ command }) => command !== "navigation.target")
    .flatMap(({ keys }) => keys);
  return [...new Set(keys.filter((key) => /^[a-z]$/.test(key)))];
}
