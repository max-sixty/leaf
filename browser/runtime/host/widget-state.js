/* Compiled from widget-state.ts by build/typescript.mjs; edit that file. */ /* What a widget says of its obligation as its state stands (`widgetAnswered`), which
   each gesture of it carries to the log. The `state` Leaf sets on the widget's element
   is state/widget-reading.js's. */
import { foldOf, readApplication } from "../state/semantic-state.js";
import { holdsState } from "../state/projection/model.js";
import { registry } from "../state/registry.js";
import { widgetStatic } from "../records/obligations/answer.js";
import { readAtom } from "../base/state-atom.js";
import { reportFailure } from "../lib/failure.js";

// What a widget that asks says of its obligation as its state now stands, which each
// of its actions and each undo of one carries (records/pending/dispatch.js): its
// class's static `answered(state, element)`, given the widget's state and authored
// markup as `answerWords` is (`widgetStatic`), so the word needs no drawing of the
// widget, as one in a thread nobody has open has none; or, where the class says
// nothing, whether the user's acts hold a state at the verb `awaits.value` names
// (`holdsState`). A class's `answered` that throws is the widget's failure, reported
// as one, and the gesture goes saying the question is open rather than waiting on a
// widget that can't say, so a failing widget leaves its question on On Me rather than
// closing it; a class that says never has the default rule speak for it. `tag` names
// the widget's kind where no captured descriptor does, as for an undo of an action in
// a message nobody has drawn. A widget that asks always says, and one that asks nothing
// says nothing.
export function widgetAnswered(
  widget        ,
  tag               ,
)                      {
  const root = readApplication();
  const descriptor = root.document.descriptors.get(widget);
  const kind = descriptor?.tag ?? tag;
  const verb = kind ? registry[kind]?.awaits?.value : undefined;
  if (!kind || !verb) return undefined;
  const byDefault = () => {
    const folded = descriptor && readAtom(foldOf(widget)).widget;
    return Boolean(folded && holdsState(folded, verb));
  };
  const own = widgetStatic(readAtom, kind, widget, "answered");
  if (!own) return byDefault();
  if (!own.element) {
    console.error(
      `leaf: <${kind} id="${widget}"> has no markup to say its answer from`,
    );
    return false;
  }
  try {
    return Boolean(own.call(own.state, own.element));
  } catch (error) {
    reportFailure(own.element, error);
    return false;
  }
}
