/* The words the user typed in the page's own fields and editable boxes, kept across every
 * draw of the page: a live revision, a widget that fails or recovers, a text a widget
 * shows that changes. Whatever takes their editor away, its words go back in place where
 * the same field stands now (`fieldFor`), and otherwise join the page's own draft, once,
 * unless the agent has them (records/form-preservation.js, the header). So no drawing has to know
 * that the user may be writing in what it replaces. A frame's document is its own, so a view that stands in for a widget while it loads or fails
 * draws each frame without its document (host/widget-host.ts, `unloaded`).
 *
 * A field whose edits the user has undone holds its author's words again, so a revision
 * that rewrites them shows there, though the browser goes on keeping the value of any
 * field the user has typed in.
 *
 * The words typed in a plain field a widget's own view draws are the widget's to keep
 * (`Draft`, `Kept`), but for what a browser does for a form. The tab keeps what such
 * fields on show hold (`captureDrawn`) until the document goes, and puts it back after a
 * reload, once, as the widget draws the field, telling the widget by an `input` and no
 * `change`, which might record. Whether the words were sent or cancelled is never asked:
 * a widget answers by closing or emptying the field. Where a revision took the widget or
 * the field away, they join the page's draft.
 *
 * What a page's own script takes out is the page's doing, and stays out. */
import { Effect } from "/vendor/effect.js";
import { heldSecret, UserInputs } from "../dom/user-inputs.js";
import { flushSubscription } from "../readings/authored-tree.js";
import { elementById, pageDocument } from "../readings/passages.js";
import { SetByLeaf } from "../shared/widget-events.js";
import { runtimeAtoms } from "../state/context.js";
import { pageSourceAtom, pageSourceIndexAtom } from "../state/page-source.js";
import { applicationState } from "../state/semantic-state.js";
import { tabValue } from "../state/storage.js";
import { Notifications } from "../transport/notifications.js";
import {
  captureDrawn,
  captureTyped,
  drawnField,
  fieldFor,
  keepTyped,
  onShow,
  putControlState,
  type DrawnWords,
} from "./form-preservation.js";
import { draftIn } from "./draft-editors.js";
import { keepOnPage } from "./draft-resume.js";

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
      let authored: Field[] = [];
      let revises = false;

      // The words of the fields widgets draw: as the user last left each, as the page
      // stood before the draw, and those whose field the widget has yet to draw.
      const left = new WeakMap<Element, string>();
      let drawn: ReturnType<typeof captureDrawn> = [];
      const kept = tabValue("lf-typed");
      let waiting = (registry.get(kept) ?? []) as DrawnWords[];
      const capture = () =>
        captureDrawn(inputs, left, registry.get(runtimeAtoms.revision));
      const keep = () => {
        const words = [...waiting, ...capture().map(([, record]) => record)];
        if (words.length || registry.get(kept))
          registry.set(kept, words.length ? words : undefined);
      };
      const putBack = () => {
        const gone: DrawnWords[] = [];
        const { byId } = registry.get(pageSourceIndexAtom);
        const now = registry.get(runtimeAtoms.revision);
        if (!waiting.length || !byId.size || now === null) return gone;
        waiting = waiting.filter((record) => {
          const { widget: id, name, revision } = record.drawn;
          const widget = elementById(id, pageDocument());
          const field = widget && drawnField(widget, name);
          if (field && onShow(field, widget)) {
            // What the user has typed there since is newer.
            if (inputs.changed.has(field) || heldSecret(field)) return false;
            field.value = record.words;
            inputs.changed.add(field);
            left.set(field, record.words);
            field.dispatchEvent(new SetByLeaf("input", { bubbles: true }));
            return false;
          }
          const stays = byId.has(id) && !widget?.hasAttribute("data-lf-rendered");
          if (stays || revision === now) return true;
          gone.push(record);
          return false;
        });
        return gone;
      };
      const signal = yield* Effect.abortSignal;
      const typedIn = (event: Event) => {
        const [field] = event.composedPath();
        if (!event.isTrusted || !(field instanceof Element) || !("value" in field))
          return;
        // A draft's field keeps its own.
        if (draftIn(field) !== null) return;
        left.set(field, String(field.value));
        keep();
      };
      window.addEventListener("input", typedIn, { capture: true, signal });
      window.addEventListener("pagehide", keep, { signal });
      return {
        before(revising: boolean) {
          authored = revising ? [...inputs.undone].filter(showsAuthored) : [];
          typed = captureTyped(inputs);
          drawn = revising ? capture() : [];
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
          for (const field of authored)
            if (field.value !== field.defaultValue) field.value = field.defaultValue;
          for (const [field, { drawn: at, ...record }] of drawn)
            if (!field.isConnected)
              waiting.push({ ...record, drawn: { ...at, revision: null } });
          keepOnPage(root, [...displaced, ...putBack()], notifications);
          if (registry.get(kept)) keep();
        },
      };
    }),
  pageSourceAtom,
);
