/* An obligation's subject, shared by On Me and package lists.
   Membership remains with the publisher. A title reads the current conversation
   or the rendered obligation or widget it names, without interpreting events. */
import { MESSAGE_BODY } from "../base/ui-marks.js";
import type { AtomRead } from "../base/state-atom.js";
import { closestAcross } from "../lib/shadow-tree.js";
import { addressableLabelWith } from "../readings/addressable-names.js";
import { elementById } from "../readings/passages.js";
import { obligationHolding } from "../records/current-target.js";
import { obligationPlace, obligationsAtom } from "../records/obligations/place.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { threadName } from "../records/thread/messages.js";
import { documentChangesAtom } from "../state/semantic-state.js";
import type { ObligationRecord } from "../state/semantic-application.js";

function titleOf(get: AtomRead, record: ObligationRecord) {
  const thread = record.thread
    ? threadNamed(record.thread, get(threadStateAtom))
    : null;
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
    const inventory = get(obligationsAtom);
    const held = own && obligationHolding(inventory, own);
    return (
      (held &&
        addressableLabelWith(
          get,
          obligationPlace(held, inventory, closestAcross(own, MESSAGE_BODY)).context,
        )) ||
      addressableLabelWith(get, own) ||
      topic ||
      record.id
    );
  }
  return topic || record.id;
}
/** The title On Me and On <agent> give an obligation record, whichever list it is on, as
 *  a view reads it through `get`: a widget's is read from the page, so the view follows
 *  the page as it is presented (`presentDocument`) and the settlements that take its
 *  words off the page (readings/addressable-names.js), as well as the threads and the
 *  obligations. */
export const queueTitleWith = (get: AtomRead, record: ObligationRecord) => {
  get(documentChangesAtom);
  return titleOf(get, record);
};
