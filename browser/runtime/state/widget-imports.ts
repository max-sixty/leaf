/* Tags in this scope with an entry in $modules, for the browser and website preload
   hints alike. Include the scope itself and skip the contents of templates. */
import { isElement } from "../shared/shadow-tree.js";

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
