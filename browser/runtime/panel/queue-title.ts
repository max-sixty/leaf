/* An obligation's subject, shared by On Me and package lists.
   Membership remains with the publisher. A title reads the current conversation, or
   the name the author's Source gives the obligation or widget it names
   (readings/addressable-names.js), without interpreting events. */
import type { AtomRead } from "../base/state-atom.js";
import { inlineText, type Inline } from "../lib/inline.js";
import { addressableInlineWith } from "../readings/addressable-names.js";
import { obligationsAtom } from "../records/obligations/place.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { threadNameInline } from "../records/thread/messages.js";
import { sourceNodeById } from "../state/widget-output.js";
import type { OutputScope, SourceElement } from "../state/page-source.js";
import type { ObligationRecord } from "../state/semantic-application.js";

/** The title On Me and On <agent> give an obligation record, whichever list it is on, as
 *  a view reads it through `get`: a widget's is the name its Source gives it, so the
 *  view follows the page's Source, the settlements that take its words off the page
 *  and the widget modules' options, as well as the threads and the obligations. */
export function queueTitleInlineWith(get: AtomRead, record: ObligationRecord): Inline {
  const thread = record.thread
    ? threadNamed(record.thread, get(threadStateAtom))
    : null;
  const topic = thread ? threadNameInline(thread) : "";
  // An obligation's prompt, which a to-do's title is.
  const title = record.prompt.text;
  if (title) return title;
  const { source } = record;
  if (source.kind === "update" && thread && record.answer) return topic;
  // The widget the record stands on: its own, or the one an update or a to-do concerns.
  const widget =
    source.kind === "widget"
      ? source.id
      : (source.kind === "update" || source.kind === "todo") &&
          source.subject.kind === "widget"
        ? source.subject.id
        : null;
  if (widget !== null) {
    // The widget's own obligation, whose context words it, as the group round a
    // question does, and the Source of each, in the message that holds the widget where
    // an agent sent it.
    const held = get(obligationsAtom).byId.get(`widget:${widget}`);
    const scope: OutputScope | undefined =
      held?.thread != null && held.message != null
        ? { kind: "message", thread: held.thread, message: held.message }
        : undefined;
    const sourceOf = (id: string | null | undefined) =>
      id ? (sourceNodeById(get, id, scope) as SourceElement | undefined) : undefined;
    return (
      addressableInlineWith(get, held && sourceOf(held.prompt.target)) ||
      addressableInlineWith(get, sourceOf(widget)) ||
      topic ||
      record.id
    );
  }
  return topic || record.id;
}

export const queueTitleWith = (get: AtomRead, record: ObligationRecord) =>
  inlineText(queueTitleInlineWith(get, record));
