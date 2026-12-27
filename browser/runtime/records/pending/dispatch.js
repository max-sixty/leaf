/* Compiled from dispatch.ts by build/typescript.mjs; edit that file. */ /* A widget's commands, checked before they are submitted. Presentation belongs to the
   composition root; its callback runs after the command is drawn. */
import { actionForWidget } from "../../state/pending/model.js";
import { applicationState, readApplication } from "../../state/semantic-state.js";

import { unitOf } from "../../state/registry-contract.js";






import { readAtom } from "../../base/state-atom.js";
import { undoCandidates } from "../../state/widget-reading.js";

import { widgetDescriptorFor } from "../widget-descriptors.js";
import { loadDraft, saveDraft, widgetDraft } from "../drafts.js";

/** A gesture on its way to the log, and the log's event for it: null once refused, and
 *  undefined where it was never sent or the user takes it back first. */





/** Sends a gesture: its answer, or null where the page can't take it. */





/** A widget's command (`action` or `undo`). Admission judges each registry-declared
 * detail schema. An action's `says` names the gesture in the widget's words: the one
 * name Leaf acknowledges it by once the log admits it, and names it by when the user
 * undoes it. */










/** The draft an action was sent from, as it stood. */


/** The user's newest act of `widget`'s `verb` that `beside` admits, of those the page
 *  draws (`shown`) and those in the active revision's view: a page showing an older
 *  version draws no act made since. One on its way to the log is newer than any it holds. */
function newestAct(
  state                                                     ,
  widget        ,
  verb        ,
  shown                          ,
  beside                                        ,
) {
  const view = state?.browser.views[String(state.active.revision)];
  const logged = [view?.document.projection, view?.thread.projection].flatMap(
    (projection) =>
      projection?.entries
        .map(({ event }) => event)
        .filter(
          (event) =>
            event.widget === widget &&
            event.verb === verb &&
            projection.desired.includes(event.id),
        ) ?? [],
  );
  const order = ({ seq }                  ) => seq ?? Infinity;
  return [...logged, ...shown]
    .filter(beside)
    .sort((a, b) => order(a) - order(b))
    .at(-1);
}

const wordsIn = (act                                  ) =>
  (act?.detail                                             )?.words ?? [];

export function createCommandDispatch({
  send,
  sent,
  withdraw,
}



 ) {
  const dispatchWidget = (descriptor                  , command               ) => {
    const reading = readAtom(applicationState.selectWidget(descriptor).atom);
    if (command.kind === "undo") {
      const candidate = Object.values(reading.actions)
        .flatMap(({ undo }) => undo)
        .find(
          (event) =>
            ("attempt" in event && event.attempt === command.target) ||
            event.id === command.target,
        );
      return candidate ? withdraw(candidate) : null;
    }
    const { authoritative, document } = readApplication();
    const { revision } = document;
    if (revision === null) return null;
    // An adopted document lists every verb the user sends from this widget; any other,
    // a misspelling or an agent's verb, would otherwise be dropped without a word.
    const action = reading.actions[command.verb];
    if (!action)
      throw new Error(
        `<${descriptor.tag} id="${descriptor.id}"> cannot dispatch ${JSON.stringify(command.verb)}; its user verbs are: ${Object.keys(reading.actions).join(", ") || "none"}`,
      );
    if (!action.available) return null;
    // Words an act takes out of the user's answer go back to the field they were written
    // in, ahead of any there, as an undo of them does (records/undo.js). Newer words sent
    // from that field (`attempt`) are the answer the user wrote in their place.
    const verb = descriptor.declaration.verbs?.[command.verb];
    const unit = unitOf(verb, command.detail);
    const returned =
      verb?.words && !command.attempt
        ? wordsIn(
            newestAct(
              authoritative,
              descriptor.id,
              command.verb,
              action.inForce.map(({ event }) => event),
              ({ detail }) => unitOf(verb, detail) === unit,
            ),
          ).filter((words) => !wordsIn(command).includes(words))
        : [];
    const entry = send(actionForWidget(descriptor, command, revision));
    if (!entry) return null;
    if (returned.length) {
      const field = widgetDraft(descriptor.id, command.verb, unit);
      const begun = loadDraft(field)?.text;
      saveDraft(field, [...returned, begun].filter(Boolean).join("\n\n"));
    }
    sent(entry, command.wrote);
    return entry.answer;
  };
  const resolveActionDescriptor = (
    identity                ,
  )                          => {
    const descriptor = widgetDescriptorFor(identity);
    return descriptor?.declaration.verbs ? descriptor : null;
  };
  const recordWidgetAction = (
    identity                ,
    action





     ,
  ) => {
    const descriptor = resolveActionDescriptor(identity);
    if (!descriptor) return null;
    return dispatchWidget(descriptor, {
      kind: "action",
      verb: action.verb,
      ...(action.detail && { detail: action.detail }),
      ...(action.says && { says: action.says }),
      ...(action.attempt && { attempt: action.attempt }),
      ...(action.wrote && { wrote: action.wrote }),
    });
  };
  const takeBackWidgetAction = (
    identity                ,
    args                                 ,
  ) => {
    const descriptor = resolveActionDescriptor(identity);
    if (!descriptor) return null;
    const { state, actions } = readAtom(applicationState.selectWidget(descriptor).atom);
    const units = undoCandidates(actions[args.verb]);
    const verbState = state[args.verb];
    const candidate =
      verbState && "units" in verbState
        ? units.get(args.unit ?? "")
        : units.values().next().value;
    if (!candidate) return null;
    return withdraw(candidate);
  };
  return Object.freeze({
    dispatchWidget,
    recordWidgetAction,
    takeBackWidgetAction,
  });
}
