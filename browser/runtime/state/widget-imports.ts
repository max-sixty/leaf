/* The widget modules an authored scope uses, for the browser and website preload
   hints alike. Composition lists only declared elements with a module in $modules.
   The scope itself may be a widget. Inert template contents stay inert. */
import { isElement } from "../lib/shadow-tree.js";

export function widgetImports(
  scope: Document | DocumentFragment | Element,
  modules: object = {},
) {
  const tags = new Set([
    ...(isElement(scope) ? [scope.localName] : []),
    ...[...scope.querySelectorAll("*")].map((element) => element.localName),
  ]);
  return [...tags].filter((tag) => Object.hasOwn(modules, tag));
}
