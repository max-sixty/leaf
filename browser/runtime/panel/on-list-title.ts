/* An obligation's subject, shared by On Me and package lists.
   Membership remains with the publisher. A title reads the current conversation, or
   the name the author's Source gives the obligation or widget it names
   (readings/addressable-names.js), without interpreting events. */
import type { AtomRead } from "../base/state-atom.js";
import type { Inline } from "../lib/inline.js";
import { addressableLabelWith } from "../readings/addressable-names.js";
import { obligationsAtom } from "../records/obligations/place.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { messageWords, threadName } from "../records/thread/messages.js";
import { sourceNodeById } from "../state/widget-output.js";
import type { OutputScope, SourceElement } from "../state/page-source.js";
import type { ObligationRecord } from "../state/semantic-application.js";

/** The title On Me and On <agent> give an obligation record, whichever list it is on, as
 *  a view reads it through `get`: a widget's is the name its Source gives it, so the
 *  view follows the page's Source, the settlements that take its words off the page
 *  and the widget modules' options, as well as the threads and the obligations. */
export function onListTitleWith(get: AtomRead, record: ObligationRecord): Inline {
  const thread = record.thread
    ? threadNamed(record.thread, get(threadStateAtom))
    : null;
  const topic = thread ? threadName(thread) : "";
  const { source } = record;
  // A message obligation keeps the first message that opened the question; render its
  // Markdown or authored HTML once here so callers don't re-parse it.
  if (source.kind === "message") {
    const first = thread?.msgs.find((msg) => msg.id === source.id);
    if (first) return messageWords(first) || topic || record.id;
    if (record.prompt.text)
      return (
        messageWords({ id: `prompt:${record.id}`, text: record.prompt.text }) ||
        topic ||
        record.id
      );
    return topic || record.id;
  }
  // A to-do's prompt is the title recorded when it was opened.
  if (source.kind === "todo" && record.prompt.text) return record.prompt.text;
  if (source.kind === "update" && thread && record.answer) return topic;
  // The widget the record stands on: its own, or the one an update or a to-do concerns.
  // Read its prompt owner from Source first so formatted headings keep inline markup,
  // falling back to the server's plain `prompt.text` where the Source isn't available.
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
    const held =
      source.kind === "widget"
        ? record
        : get(obligationsAtom).byId.get(`widget:${widget}`);
    const scope: OutputScope | undefined =
      held?.thread != null && held.message != null
        ? { kind: "message", thread: held.thread, message: held.message }
        : undefined;
    const sourceOf = (id: string | null | undefined) =>
      id ? (sourceNodeById(get, id, scope) as SourceElement | undefined) : undefined;
    return (
      addressableLabelWith(get, held && sourceOf(held.prompt.target)) ||
      addressableLabelWith(get, sourceOf(widget)) ||
      record.prompt.text ||
      topic ||
      record.id
    );
  }
  return record.prompt.text || topic || record.id;
}
