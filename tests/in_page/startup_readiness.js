/* Compiled from startup_readiness.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/startup/readiness.spec.ts reads inside the page. */
import { documentRuntime, readAtom, tabEntryAt, tabValue } from "/runtime/check-api.js";

/** Whether the page's anchors can resolve, which startup sets before it draws. */
export { anchoringIsReady } from "/runtime/check-api.js";

/** Keep 1 under `name` in what the tab keeps (`tabValue`), and say what it held before
 *  and after, and the store and key the page keeps it at (`tabEntryAt`). */
export function keptForTheTab(name        )



  {
  const kept = tabValue(name);
  const before = readAtom(kept) ?? null;
  documentRuntime.registry.set(kept, 1);
  const { store, key } = tabEntryAt(name);
  return { before, after: readAtom(kept), where: { store, key } };
}

/** The message of the exception behind the page's first startup fault, which the page
 *  keeps on its root before any module loads (`lfStartupException`), or null where it
 *  keeps none. */
export function startupFault()                {
  return document.documentElement.lfStartupException?.message ?? null;
}
