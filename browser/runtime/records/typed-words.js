/* Compiled from typed-words.ts by build/typescript.mjs; edit that file. */ /* The words the user typed in the page's own fields and editable boxes, kept across every
 * draw of the page: a live revision, a widget that fails or recovers, a text a widget
 * shows that changes. Whatever takes their editor away, its words go back in place where
 * the same field stands now (`fieldFor`), and otherwise join the page's own draft, once,
 * unless the agent has them (records/carry.js, the header). So no drawing has to know
 * that the user may be writing in what it replaces. The words typed in a field a widget's
 * own view draws are the widget's to keep (`draft(id, verb)`, `Kept`), and a frame's
 * document is its own, so a view that stands in for a widget while it loads or fails
 * draws each frame without its document (host/widget-seat.ts, `unloaded`).
 *
 * What a page's own script takes out is the page's doing, and stays out. */
import { Effect } from "/vendor/effect-ui.js";
import { UserInputs } from "../dom/user-inputs.js";
import { flushSubscription } from "../readings/authored-tree.js";
import { pageSourceAtom } from "../state/page-source.js";
import { applicationState } from "../state/semantic-state.js";
import { Notifications } from "../transport/notifications.js";
import { captureTyped, fieldFor, keepTyped, putControlState } from "./carry.js";
import { keepOnPage } from "./draft-resume.js";

/** Keeps the words across each draw of the page. Only a revision rewrites a box the draw
 *  keeps: any other change in a box's words is a widget in it drawing itself. */
export const KeepTypedWords = flushSubscription(
  "leaf/TypedWords",
  (registry) =>
    Effect.gen(function* () {
      const inputs = yield* UserInputs;
      const notifications = yield* Notifications;
      let typed                                  = [];
      let revises = false;
      return {
        before(revising         ) {
          typed = captureTyped(inputs);
          revises = revising;
        },
        after() {
          const root = registry.get(applicationState.atom);
          const displaced = typed.flatMap(([node, record]) => {
            if (node.isConnected && !revises) return [];
            const now = fieldFor(root, record, node);
            if (now && now !== node) putControlState(now, { value: record.words });
            return keepTyped(record.words, now, inputs, node) ? [] : [record];
          });
          keepOnPage(root, displaced, notifications);
        },
      };
    }),
  pageSourceAtom,
);
