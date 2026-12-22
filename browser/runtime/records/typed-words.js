/* Compiled from typed-words.ts by build/typescript.mjs; edit that file. */ /* The words the user typed in the page's own fields and editable boxes, kept across every
 * draw of the page: a live revision, a widget that fails or recovers, a text a widget
 * shows that changes. Whatever takes their editor away, its words go back in place where
 * the same field stands now (`fieldFor`), and otherwise join the page's own draft, once
 * (records/carry.js, the header). So no drawing has to know that the user may be writing
 * in what it replaces. The words typed in a field a widget's own view
 * draws are the widget's to keep (`draft(id, verb)`, `Kept`), and a frame's document is
 * its own, so a view that stands in for a widget while it loads or fails draws each frame
 * without its document (host/widget-seat.ts, `unloaded`).
 *
 * What a page's own script takes out is the page's doing, and stays out. */
import { typesText } from "../dom/focus-targets.js";
import { closestAcross } from "../lib/shadow-tree.js";

import { captureTyped, fieldFor, keepTyped, putControlState } from "./carry.js";
import { keepOnPage } from "./draft-resume.js";

/** Keeps the words across each draw of the page (`flushSubscription`). Only a revision
 *  rewrites a box the draw keeps: any other change in a box's words is a widget in it
 *  drawing itself. */
export function createTypedWordsHook()            {
  let typed                                  = [];
  let revises = false;
  return {
    before(revising) {
      typed = captureTyped();
      revises = revising;
    },
    after() {
      const displaced = typed.flatMap(([node, record]) => {
        if (node.isConnected && !revises) return [];
        const stands =
          node.isConnected &&
          (record.field === undefined || node.getAttribute("name") === record.field);
        const named = stands ? node : fieldFor(record);
        // A control of another kind, or one that now takes no typing, is a different one,
        // and so is one of a question the revision asks again.
        const same =
          named?.localName === node.localName &&
          typesText(named) &&
          !(revises && closestAcross(named, "[restated]"));
        const now = same ? named : null;
        if (now && now !== node) putControlState(now, { value: record.words });
        return keepTyped(record.words, now, node) ? [] : [record];
      });
      keepOnPage(displaced);
    },
  };
}
