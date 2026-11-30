/* Compiled from tab-store.ts by build/typescript.mjs; edit that file. */ /* What this window keeps for the page until the tab closes. storage.js says what belongs
   here rather than in the page's other stores; the prepaint opens it, scoped to the page,
   before the first paint, since it reads the tab's memory then too (prepaint.js).

   A widget keeps its choices here under its own element (`widgetKey`): `KeepInTab`
   (widget-services.js) writes them and `keptInTab` reads them back, so a widget names
   only what it keeps and no widget reads another's.

   It loads in any document (portable-api.js). A document Leaf did not compose has no
   prepaint and so no store, and a widget there keeps nothing: each read answers null and
   each write is refused, as a store the browser has switched off answers. */

const storage = window.lfStorage                                   ;
export const tabStore            = storage?.tabStore ?? {
  read: () => ({ available: false, value: null }),
  get: () => null,
  set: () => false,
  where: (key) => ({ store: "session", key }),
  keys: () => [],
};

/** The tab's key for the value the widget `element` keeps under `names`: the element's
 *  tag, its id and the names, as a JSON array, so a name need be unique only within its
 *  widget and no id or name can stand for another's. Leaf keeps a drawn disclosure's
 *  fold under `"fold"` and its name, apart from the names `KeepInTab` keeps. An element
 *  with no id gets no key and keeps nothing, since nothing tells it apart from another
 *  element of its tag. */
export const widgetKey = (element         , ...names          ) =>
  element.id ? JSON.stringify([element.localName, element.id, ...names]) : null;

/** What the widget `element` kept for this tab under `name` (`KeepInTab`), or null. */
export const keptInTab = (element         , name        ) => {
  const key = widgetKey(element, name);
  return key === null ? null : tabStore.get(key);
};
