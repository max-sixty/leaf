/* The words the user typed in the page's own fields and editable boxes, kept across every
 * draw of the page: a live revision, a widget that fails or recovers, a text a widget
 * shows that changes. Whatever takes their editor away, its words go back in place where
 * the same field stands now (`fieldFor`), and otherwise join the page's own draft, once,
 * unless the agent has them (records/form-preservation.js, the header). So no drawing has to know
 * that the user may be writing in what it replaces. The words typed in a plain field that
 * a widget's own view draws are kept the same way where data or a revision takes the field
 * away. Data waits while the user types there (records/editor-sessions.js, `holdsData`),
 * so what goes meanwhile the widget took away in answer to them, as at its Cancel, and
 * its words with it. A frame's document is its own, so a view that stands in for a widget
 * while it loads or fails draws each frame without its document (host/widget-host.ts,
 * `unloaded`).
 *
 * A field whose edits the user has undone holds its author's words again, so a revision
 * that rewrites them shows there, though the browser goes on keeping the value of any
 * field the user has typed in.
 *
 * What a page's own script takes out is the page's doing, and stays out. */
import { Effect } from "/vendor/effect-ui.js";
import { UserInputs } from "../dom/user-inputs.js";
import { flushSubscription } from "../readings/authored-tree.js";
import { pageSourceAtom } from "../state/page-source.js";
import { applicationState } from "../state/semantic-state.js";
import { Notifications } from "../transport/notifications.js";
import {
  captureDrawn,
  captureTyped,
  fieldFor,
  keepTyped,
  putControlState,
} from "./form-preservation.js";
import { keepOnPage } from "./draft-resume.js";
import { restoreDrawn } from "./drawn-fields.js";
import { typesIn } from "./editor-sessions.js";

type Field = HTMLInputElement | HTMLTextAreaElement;
const showsAuthored = (node: Element): node is Field =>
  (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) &&
  node.value === node.defaultValue;

/** Keeps the words across each draw of the page. Only a revision rewrites a box the draw
 *  keeps: any other change in a box's words is a widget in it drawing itself. */
export const KeepTypedInputs = flushSubscription(
  "leaf/TypedInputs",
  (registry) =>
    Effect.gen(function* () {
      const inputs = yield* UserInputs;
      const notifications = yield* Notifications;
      let typed: ReturnType<typeof captureTyped> = [];
      let drawn: ReturnType<typeof captureDrawn> = [];
      let authored: Field[] = [];
      let revises = false;
      return {
        before(revising: boolean) {
          authored = revising ? [...inputs.undone].filter(showsAuthored) : [];
          typed = captureTyped(inputs);
          drawn = captureDrawn(inputs).filter(
            ([, , widget]) =>
              revising || !typesIn((atom) => registry.get(atom), widget),
          );
          revises = revising;
        },
        after() {
          const root = registry.get(applicationState.atom);
          const displaced = typed.flatMap(([node, record]) => {
            if (node.isConnected && !revises) return [];
            const now = fieldFor(root, record, node);
            if (now && now !== node) putControlState(now, { value: record.words });
            return keepTyped(record, now, inputs, node) ? [] : [record];
          });
          for (const [node, record] of drawn)
            if (!node.isConnected && !restoreDrawn(record, inputs))
              displaced.push(record);
          for (const field of authored)
            if (field.value !== field.defaultValue) field.value = field.defaultValue;
          keepOnPage(root, displaced, notifications);
        },
      };
    }),
  pageSourceAtom,
);
