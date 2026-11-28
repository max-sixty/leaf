/* An obligation's subject, shared by On Me and package lists.
   Membership remains with the publisher. A title reads the current conversation
   or the rendered obligation or widget it names, without interpreting events. */
import { addressableLabel } from "../readings/addressable-names.js";
import { elementById } from "../readings/passages.js";
import { obligationHolding } from "../records/current-target.js";
import { obligationPlace, readObligations } from "../records/obligations/place.js";
import { threadNamed } from "../records/thread/state.js";
import { threadName } from "../records/thread/messages.js";

/** The title On Me and On <agent> give an obligation record, whichever list it is on.
    @param {import("../state/semantic-application.js").ObligationRecord} record */
export function queueTitle(record) {
  // A thread a reaction opened is named too, by its emoji until it has a title.
  const thread = record.thread ? threadNamed(record.thread) : null;
  const topic = thread ? threadName(thread) : "";
  // An obligation's prompt, which a to-do's title is.
  const title = record.prompt.text;
  if (title) return title;
  const { source } = record;
  // A reply the agent sent reads as its own words, since one thread holds many.
  const reply = source.kind === "update" ? record.answer?.event?.id : null;
  const sent = reply && thread?.msgs.find((message) => message.id === reply);
  if (sent) return sent.body.text.trim() || topic;
  // The widget the record stands on: its own, or the one an update or a to-do concerns.
  const widget =
    source.kind === "widget"
      ? source.id
      : (source.kind === "update" || source.kind === "todo") &&
          source.subject.kind === "widget"
        ? source.subject.id
        : null;
  if (widget !== null) {
    const own = elementById(widget);
    const held = own && obligationHolding(readObligations().all, own);
    return (
      (held && addressableLabel(obligationPlace(held).context)) ||
      addressableLabel(own) ||
      topic ||
      record.id
    );
  }
  return topic || record.id;
}
