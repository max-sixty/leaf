/* What a widget says of its question: whether a gesture of it leaves the question
   answered (`widgetAnswered`), the word the gesture carries to the log, and the words an
   obligation's canonical answer is shown in. The wording is presentation only:
   membership, typed values and completion come from the application publication.
   A widget family formats answerWords(value, element, state); prose uses its typed text
   or token. The element is the widget's authored markup wherever it stands: on the page,
   or in the message an agent sent it in, which keeps it while no drawing of the message
   shows it (records/thread/selectors.js, `messageHolding`), so a choice made in a thread
   reads the same once the thread is put away. */
import { capitalized, labelWords } from "../../lib/words.js";
import { widgetWord } from "../../lib/element-word.js";
import { kindWord } from "../../readings/addressable-names.js";
import { addressableAt } from "../thread/messages.js";
import { registry, tagsDeclaring } from "../../state/registry.js";
import { answeredInWords } from "./model.js";
import { leafSays } from "../../base/voice.js";
import { hasObligationSource } from "../../state/obligations/source.js";
import { closestAcross } from "../../lib/shadow-tree.js";
import { widgetStateIn, widgetStateWith } from "../../state/widget-reading.js";
import {
  sourceNodeById,
  widgetMetaAtom,
  type WidgetMeta,
} from "../../state/widget-output.js";
import { holdsState } from "../../state/projection/model.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import { reportFailure } from "../../lib/failure.js";
import type { SourceElement } from "../../state/page-source.js";

import type { AnswerableObligation } from "../../state/obligations/source.js";
import type { ObligationRecord, WidgetWord } from "../../state/semantic-application.js";

export function ownedObligationControl(source: Element, commandSource: Element) {
  const selector = tagsDeclaring((entry) => entry.awaits).join(",");
  return !selector || closestAcross(commandSource, selector) === source;
}

/* What On Me's By kind groups call an obligation on the user's list: a widget's own
   word (readings/addressable-names.js, `kindWord`), so lf-options reads Options and a
   suggestion its kind of change. */
export function obligationWord(item: AnswerableObligation) {
  if (answeredInWords(item)) return "Reply";
  const { tag, id } = item.source;
  const element = addressableAt(id);
  return capitalized(element ? kindWord(element) : widgetWord(tag));
}

/** A widget class's static `name` and the widget's element wherever it stands, on the
 * page or in the message that sent it. Beside the element Leaf hands the class the
 * widget's `state`: `answerWords` the application's reading of it, read through `get`
 * (`widgetStateWith`), so a caller that words an answer as it reads it, as `inputs`
 * beside `readObligations` does, words it from one reading and follows that widget's
 * state; `answered` the state a gesture leaves (`widgetAnswered`). A class reads only
 * these, never what its module draws. */
function widgetStatic<N extends "answerWords" | "answered">(
  get: AtomRead,
  tag: string,
  id: string,
  name: N,
): {
  call: NonNullable<WidgetMeta[N]>;
  source: SourceElement | Element | null;
  element: Element | null;
} | null {
  const registered = get(widgetMetaAtom(tag))?.[name];
  if (typeof registered !== "function") return null;
  const source =
    (sourceNodeById(get, id) as SourceElement | undefined) ?? addressableAt(id);
  return {
    call: registered as NonNullable<WidgetMeta[N]>,
    source,
    element: addressableAt(id),
  };
}

// What a widget that asks says of its question as the state a gesture leaves holds it,
// read from `next()`, the root the gesture's transition installs, which carries the
// word to the log (state/semantic-application.js, `enqueue`): its class's static
// `answered(state, element)`, so the word needs no drawing of the widget, as one in a
// thread nobody has open has none; or, where the class says nothing, whether the user's
// acts hold a state at the verb `awaits.value` names (`holdsState`). A class's
// `answered` that throws is the widget's failure, reported as one, and the gesture goes
// saying the question is open rather than waiting on a widget that can't say, so a
// failing widget leaves its question on On Me rather than closing it; a class that says
// never has the default rule speak for it. A widget that asks always says, and one that
// asks nothing says nothing, without `next` folding the root for it.
export const widgetAnswered: WidgetWord = (widget, tag, next) => {
  const verb = tag ? registry[tag]?.awaits?.value : undefined;
  if (!tag || !verb) return undefined;
  const root = next();
  const own = widgetStatic(readAtom, tag, widget, "answered");
  if (!own) {
    const folded = root.effective.widgets.get(widget);
    return Boolean(folded && holdsState(folded, verb));
  }
  if (!own.source) {
    console.error(`leaf: <${tag} id="${widget}"> has no markup to say its answer from`);
    return false;
  }
  try {
    return Boolean(own.call(widgetStateIn(root, widget), own.source));
  } catch (error) {
    // Reported once the transition asking has published, so a listener that hears it
    // and sends a gesture of its own sends it after this one.
    const { element } = own;
    if (element) queueMicrotask(() => reportFailure(element, error));
    return false;
  }
};

export function answerWordsWith(get: AtomRead, item: ObligationRecord) {
  if (item.answer === null) return "";
  if (answeredInWords(item))
    return item.answer.value.text ?? item.answer.value.emoji ?? "";
  if (!hasObligationSource(item, "widget")) return "";
  const { tag, id } = item.source;
  const formatter = widgetStatic(get, tag, id, "answerWords");
  return labelWords(
    formatter?.source
      ? formatter.call(item.answer.value, formatter.source, widgetStateWith(get, id))
      : "",
  );
}

/* How a finished obligation ended, in the words a Done row and the floating panel show:
   its answer, after a colon so the two never read as one phrase, or its withdrawal.
   Leaf says what became of what the page asked of the user (base/voice.js); the answer
   itself is the user's value, in the interface's face. A view reads it through `get`,
   which follows what the answer is worded from (`answerWordsWith`); a link's card or a
   press reads it once (`obligationEnding`). */
export function obligationEndingWith(get: AtomRead, item: AnswerableObligation) {
  if (item.outcome === "dropped") return leafSays("Withdrawn");
  const words = answerWordsWith(get, item);
  return words ? [leafSays("Answered: "), words] : leafSays("Answered");
}
export const obligationEnding = (item: AnswerableObligation) =>
  obligationEndingWith(readAtom, item);
