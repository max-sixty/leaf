// @ts-check
/** Compile-only regression for the contracts that unchecked JS previously erased.
 *
 * Nothing runs it: the type check reads it, and every runtime function it calls
 * arrives as a parameter typed by its module, so it imports nothing. It is a module
 * all the same, so its types don't join the global scope. */
export {};

/** @typedef {import("./domain.js").Event} Event */
/** @typedef {import("./domain.js").Command} Command */
/** @typedef {import("./domain.js").Thread} Thread */
/** @typedef {typeof import("../runtime/state/semantic-application.js").createSemanticApplication} CreateApplication */
/** @typedef {typeof import("../runtime/state/thread/model.js").threadCounts} ThreadCounts */
/** @typedef {typeof import("../runtime/state/thread/model.js").threadNames} ThreadNames */
/** @typedef {typeof import("../runtime/state/projection/model.js").foldProjection} FoldProjection */
/** @typedef {typeof import("../runtime/host/application.js").post} Post */
/** @typedef {typeof import("../runtime/host/application.js").dispatchWidget} DispatchWidget */

/** @template T @typedef {0 extends 1 & T ? true : false} IsAny */
/** @type {IsAny<Event>} */
const eventIsChecked = false;
/** @type {IsAny<Parameters<ThreadCounts>[0][number]>} */
const threadIsChecked = false;
/** @type {IsAny<Parameters<Post>[0]>} */
const postIsChecked = false;
/** @type {IsAny<Parameters<DispatchWidget>[1]>} */
const dispatchIsChecked = false;
/** @type {IsAny<ReturnType<ThreadNames> extends Map<string, infer T> ? T : never>} */
const threadLookupIsChecked = false;
/** @type {IsAny<ReturnType<FoldProjection>["desired"] extends ReadonlyMap<string, infer T> ? T : never>} */
const projectionIsChecked = false;

/**
 * @param {ReturnType<CreateApplication>} app
 * @param {Event} event
 * @param {Thread} thread
 * @param {ReturnType<typeof import("../runtime/records/pending/dispatch.js").createCommandDispatch>} dispatch
 * @param {typeof import("../runtime/state/pending/model.js").actionForWidget} actionForWidget
 * @param {Post} post
 */
function boundary(app, event, thread, dispatch, actionForWidget, post) {
  /** @type {Command} */
  const command = {
    kind: "action",
    widget: "choice",
    action: "choose",
    detail: { value: ["first"] },
    revision: 1,
    attempt: "local-attempt",
  };
  const produced = actionForWidget(
    { id: "choice" },
    { verb: "choose", detail: { value: ["first"] } },
    1,
  );
  app.enqueue({ ...produced, attempt: "local-attempt" }, "now");
  dispatch.post(produced);
  app.enqueue(command, "2026-10-09T12:00:00Z");
  const { revision: _revision, ...incomplete } = command;
  // @ts-expect-error An action producer must include the document it acts on.
  app.enqueue(incomplete, "now");
  // @ts-expect-error The actual post boundary requires the same complete command.
  dispatch.post(incomplete);
  // @ts-expect-error The exported runtime port retains the checked command contract.
  post(incomplete);
  /** @type {Event} */
  // @ts-expect-error Admission must supply durable meaning before this becomes a record.
  const admitted = {
    ...command,
    id: "logged",
    seq: 1,
    ts: "now",
    attention: false,
    author: "user",
  };
  // @ts-expect-error A message fold cannot silently read a misspelled server field.
  void thread.root.attentoin;
  /** @type {string} */
  // @ts-expect-error Event fields are narrowed by their declared kernel kind.
  const widget = event.widget;
  return [
    admitted,
    widget,
    eventIsChecked,
    threadIsChecked,
    postIsChecked,
    dispatchIsChecked,
    threadLookupIsChecked,
    projectionIsChecked,
  ];
}
void boundary;

/** @param {typeof import("../runtime/state/semantic-state.js").applicationPresenter} presenter
 * @param {boolean} enabled */
function presenterBoundary(presenter, enabled) {
  presenter({
    region: "typed-reading",
    reading: () => (enabled ? { count: 1 } : null),
    paint(value, current, resume) {
      // @ts-expect-error The paint receives the reading's value, never any.
      void value.missing;
      const next = resume(/** @param {number} count */ (count) => count + 1);
      // @ts-expect-error Resuming preserves the continuation's parameter type.
      next("wrong");
      return current() ? next(value.count) : 0;
    },
  });
}
void presenterBoundary;

/** @param {typeof import("../runtime/state/activity-words.js").pageStatus} pageStatus
 * @param {typeof import("../runtime/state/activity-words.js").statusModel} statusModel
 * @param {Parameters<typeof import("../runtime/state/activity-words.js").pageStatus>[0]} state
 * @param {Parameters<typeof import("../runtime/state/activity-words.js").statusModel>[1]} queues
 * @param {typeof import("../runtime/records/thread/workflow.js").workflowWord} workflowWord */
function wordingBoundary(pageStatus, statusModel, state, queues, workflowWord) {
  // @ts-expect-error The server's status detail is text, not an unchecked value.
  pageStatus({ ...state, activity: { ...state.activity, detail: 123 } });
  // @ts-expect-error A failed read must carry its error text.
  pageStatus(state, { reach: "faulted" });
  const status = pageStatus(state);
  statusModel(
    // @ts-expect-error A voiced part cannot smuggle a non-text value into rendering.
    { ...status, summaryParts: [{ text: 123, voice: "agent" }] },
    queues,
    "Claude",
  );
  /** @type {IsAny<Parameters<typeof workflowWord>[0]>} */
  const workflowIsChecked = false;
  /** @type {IsAny<ReturnType<typeof statusModel>["summaryParts"][number]>} */
  const partIsChecked = false;
  return [workflowIsChecked, partIsChecked];
}
void wordingBoundary;

/** @typedef {import("./domain.js").WidgetState} WidgetState */
/** @typedef {import("./domain.js").VerbsState<{
 *   choose: { record: { kind: "attribute"; attr: "selected" } };
 *   add: {
 *     unit: "option";
 *     detail: { properties: { option: { type: "string" }; text: { type: "string" } } };
 *   };
 *   answer: { detail: {} };
 * }>} OptionsDeclaredState */
/** @typedef {import("./domain.js").VerbsState<{
 *   move: { record: { kind: "position"; within: "lf-column" } };
 * }>} BoardDeclaredState */
/** @typedef {import("./domain.js").VerbsState<{
 *   edit: { unit: "widget"; record: { kind: "body" } };
 * }>} DraftDeclaredState */

/** @param {typeof import("/vendor/effect-ui.js").Schema} Schema
 * @param {typeof import("/vendor/effect-ui.js").Html} Html
 * @param {typeof import("../runtime/effect-widget.js").widgetProps} props
 * @param {OptionsDeclaredState} optionsState
 * @param {BoardDeclaredState} boardState
 * @param {DraftDeclaredState} draftState */
function widgetPropsBoundary(
  Schema,
  Html,
  props,
  optionsState,
  boardState,
  draftState,
) {
  const Props = Schema.Struct({ ...props });
  /** @typedef {typeof Props.Type} Decoded */
  /** @type {unknown extends Decoded["state"] ? true : false} */
  const stateIsUnknown = false;
  /** @type {IsAny<Decoded["state"]>} */
  const stateIsAny = false;
  const Probe = Html.component({
    name: "Probe",
    props: Props,
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => {
      /** @type {WidgetState | undefined} */
      const state = h.props.state;
      /** @type {boolean | undefined} */
      const available = state?.move?.available;
      const move = state?.move;
      /** @type {Readonly<Record<string, string>> | undefined} */
      const ranks = move && "ranks" in move ? move.ranks : undefined;
      const added = state?.add;
      const unitText =
        added && "units" in added ? added.units["opt-1"]?.detail.text : null;
      const answer = state?.answer;
      /** @type {boolean} */
      const undoable = Boolean(answer && "action" in answer && answer.undoable);
      // @ts-expect-error VerbState must be narrowed before reading positional ranks.
      void state?.move?.ranks;
      return h.span.children(String([available, ranks, unitText, undoable]));
    },
  });

  // Declaration-derived verb state narrows verb names and shapes without casting.
  /** @type {WidgetState} */
  const optionsAsWidgetState = optionsState;
  /** @type {readonly string[] | undefined} */
  const picked = optionsState.choose?.value;
  /** @type {string | undefined} */
  const addedText = optionsState.add?.units["opt-1"]?.detail.text;
  /** @type {boolean | undefined} */
  const answeredUndoable = optionsState.answer?.undoable;
  // @ts-expect-error Undeclared verb names are rejected on declaration-derived state.
  void optionsState.chhose;

  /** @type {Readonly<Record<string, string>> | undefined} */
  const boardRanks = boardState.move?.ranks;
  /** @type {Readonly<Record<string, readonly string[]>> | undefined} */
  const boardValue = boardState.move?.value;
  // @ts-expect-error Positional verbs do not carry whole-widget detail.
  void boardState.move?.action;

  /** @type {string | undefined} */
  const draftBody = draftState.edit?.value;

  return [
    Probe,
    stateIsUnknown,
    stateIsAny,
    optionsAsWidgetState,
    picked,
    addedText,
    answeredUndoable,
    boardRanks,
    boardValue,
    draftBody,
  ];
}
void widgetPropsBoundary;
