/* Compiled from typed-words.ts by build/typescript.mjs; edit that file. */ /* The words the user typed in the page's own fields and editable boxes, kept across every
 * draw of the page: a live revision, a widget that fails or recovers, a text a widget
 * shows that changes. Whatever takes their editor away, its words go back in place where
 * the editor has an id and a field of that id stands now, and otherwise join the page's
 * own draft, once (records/carry.js, the header). So no drawing has to know that the user
 * may be writing in what it replaces. The words typed in a field a widget's own view
 * draws are the widget's to keep (`draft(id, verb)`, `Kept`), and a frame's document is
 * its own, so a drawing that can lose a frame the user types in holds it inert
 * (host/widget-seat.ts, `fixedSource`).
 *
 * What a page's own script takes out is the page's doing, and stays out. */
import { inputs } from "../base/inputs.js";
import { typesText } from "../dom/focus-targets.js";
import { elementById, pageDocument } from "../readings/passages.js";

import { captureTyped, keepTyped, putControlState } from "./carry.js";
import { keepOnPage } from "./draft-resume.js";

/** Keeps the words across each draw of the page (`flushSubscription`). Only a revision
 *  rewrites a box the draw keeps: any other change in a box's words is a widget in it
 *  drawing itself. */
export function createTypedWordsHook()                {
  let typed                                  = [];
  let revises = false;
  return {
    before(revising) {
      typed = captureTyped();
      revises = revising;
    },
    after() {
      const displaced = typed.flatMap(([node, record]) => {
        if (node.isConnected)
          return !revises || keepTyped(record.words, node, node) ? [] : [record];
        // A control of another kind, or one that now takes no typing, is a different one.
        const named = record.id ? elementById(record.id, pageDocument()) : null;
        const now =
          named?.localName === node.localName && typesText(named) ? named : null;
        if (now) putControlState(now, { value: record.words });
        return keepTyped(record.words, now, node) ? [] : [record];
      });
      keepOnPage(inputs.wordsOf(displaced));
    },
  };
}
