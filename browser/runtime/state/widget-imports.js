/* Compiled from widget-imports.ts by build/typescript.mjs; edit that file. */ /* Tags in this scope with an entry in $modules, for the browser and website preload
   hints alike. Include the scope itself and skip the contents of templates. */
import { isElement } from "../lib/shadow-tree.js";

export function widgetImports(
  scope                                       ,
  modules         = {},
) {
  const tags = new Set([
    ...(isElement(scope) ? [scope.localName] : []),
    ...[...scope.querySelectorAll("*")].map((element) => element.localName),
  ]);
  return [...tags].filter((tag) => Object.hasOwn(modules, tag));
}
