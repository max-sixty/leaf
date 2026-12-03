/* Compiled from queue-title.ts by build/typescript.mjs; edit that file. */ /* An obligation's subject, shared by On Me and package lists.
   Membership remains with the publisher. A title reads the current conversation
   or the rendered obligation or widget it names, without interpreting events. */
import { mirrored,               } from "../base/state-atom.js";
import { addressableLabel } from "../readings/addressable-names.js";
import { elementById } from "../readings/passages.js";
import { obligationHolding } from "../records/current-target.js";
import { obligationPlace, obligationsAtom } from "../records/obligations/place.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { threadName } from "../records/thread/messages.js";
import { documentChangesAtom } from "../state/semantic-state.js";


function titleOf(get          , record                  ) {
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
    const all = get(obligationsAtom).all;
    const held = own && obligationHolding(all, own);
    return (
      (held && addressableLabel(obligationPlace(held, all).context)) ||
      addressableLabel(own) ||
      topic ||
      record.id
    );
  }
  return topic || record.id;
}
/** The title On Me and On <agent> give an obligation record, whichever list it is on, as
 *  a view reads it through `get`: a widget's is read from the page, so the view follows
 *  the page as it is presented (`presentDocument`), as well as the threads and the
 *  obligations. */
export const queueTitleWith = (get          , record                  ) => {
  get(documentChangesAtom);
  return titleOf(get, record);
};
/** The same title for a Preact reader, through the mirrors, which doesn't follow the
 *  presentation. */
export const queueTitle = (record                  ) => titleOf(mirrored, record);
