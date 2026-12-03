/* Compiled from answer.ts by build/typescript.mjs; edit that file. */ /* Display wording for an obligation's canonical answer. This is presentation only:
   membership, typed values and completion come from the application publication.
   A widget family formats answerWords(value, element, state); prose uses its typed text
   or token. The element is the widget's authored markup wherever it stands: on the page,
   or in the message an agent sent it in, which keeps it while no drawing of the message
   shows it (records/thread/selectors.js, `messageHolding`), so a choice made in a thread
   reads the same once the thread is put away. */
import { capitalized, labelWords } from "../../lib/words.js";
import { widgetWord } from "../../lib/element-word.js";
import { addressableAt } from "../thread/messages.js";
import { perVocabulary, tagsDeclaring } from "../../state/registry.js";
import { answeredInWords } from "./model.js";
import { leafSays } from "../../base/voice.js";
import { hasObligationSource } from "../../state/obligations/source.js";
import { closestAcross } from "../../lib/shadow-tree.js";
import { currentWidgetState } from "../../state/widget-reading.js";

import { documentChangesAtom } from "../../state/semantic-state.js";





const awaitingWidgets = perVocabulary(() =>
  tagsDeclaring((entry) => entry.awaits).join(","),
);
export function ownedObligationControl(source         , commandSource         ) {
  const selector = awaitingWidgets();
  return !selector || closestAcross(commandSource, selector) === source;
}

/* What On Me's By kind groups call an obligation on the user's list: a widget's own
   word, so lf-options reads Options. */
export function obligationWord(item                      ) {
  if (answeredInWords(item)) return "Reply";
  return capitalized(widgetWord(item.source.tag, addressableAt(item.source.id)));
}

/** A widget class's static `name` and what Leaf hands it: the widget's element wherever
 * it stands, on the page or in the message that sent it, and its `state` as the
 * application's reading holds it at the call (`currentWidgetState`), so a caller that
 * words an answer as it reads it, as `inputs` beside `readObligations` does, words it
 * from one reading. A class reads only these, never what its module draws or the
 * `state` property of its element, which trails that reading until the element's own
 * update follows it. `answerWords` and the widget's word on its question
 * (`widgetAnswered`, host/widget-state.js) are read this way. */
export function widgetStatic                                      (
  tag        ,
  id        ,
  name   ,
)



         {
  const call = customElements.get(tag)?.[name];
  return typeof call === "function"
    ? {
        call: call                                            ,
        element: addressableAt(id),
        state: currentWidgetState(id),
      }
    : null;
}

/** Answer text where the source supplies words or a widget formatter; other sources have none. */
function answerWords(item                  ) {
  if (item.answer === null) return "";
  if (answeredInWords(item))
    return item.answer.value.text ?? item.answer.value.emoji ?? "";
  if (!hasObligationSource(item, "widget")) return "";
  const formatter = widgetStatic(item.source.tag, item.source.id, "answerWords");
  return labelWords(
    formatter?.element
      ? formatter.call(item.answer.value, formatter.element, formatter.state)
      : "",
  );
}
// The answer text as a reader that takes `get` reads it (widget-api.js, `answerWords`):
// a widget's answer is said by its element, so the reader follows the page as it is
// presented (`presentDocument`). The widget's state it is said with is read as it
// stands (`currentWidgetState`), as `obligationEndingWith` reads it.
export const answerWordsWith = (get          , item                  ) => {
  get(documentChangesAtom);
  return answerWords(item);
};

/* How a finished obligation ended, in the words a Done row and the floating panel show:
   its answer, after a colon so the two never read as one phrase, or its withdrawal.
   Leaf says what became of what the page asked of the user (base/voice.js); the answer
   itself is the user's value, in the interface's face. */
export function obligationEnding(item                      ) {
  if (item.outcome === "dropped") return leafSays("Withdrawn");
  const words = answerWords(item);
  return words ? [leafSays("Answered: "), words] : leafSays("Answered");
}
// The ending as a view reads it through `get`: a widget's answer is said by the widget
// standing on the page, so the view follows the page as it is presented
// (`presentDocument`). The widget's state it is said with is read as it stands
// (`currentWidgetState`), and followed only as the answer itself moves.
export const obligationEndingWith = (get          , item                      ) => {
  get(documentChangesAtom);
  return obligationEnding(item);
};
