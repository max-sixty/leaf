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
/** @typedef {typeof import("../runtime/shared/thread-readings.js").threadCounts} ThreadCounts */
/** @typedef {typeof import("../runtime/state/thread/model.js").threadNames} ThreadNames */
/** @typedef {typeof import("../runtime/state/projection/model.js").foldProjection} FoldProjection */
/** @typedef {import("../runtime/records/pending/dispatch.js").Post} Post */
/** @typedef {import("effect").Context.Service.Shape<typeof import("../runtime/records/app-services.js").CommandDispatch>["dispatchWidget"]} DispatchWidget */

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
 * @param {Post} post
 * @param {typeof import("../runtime/state/pending/model.js").actionForWidget} actionForWidget
 */
function boundary(app, event, thread, post, actionForWidget) {
  /** @type {Command} */
  const command = {
    kind: "action",
    widget: "choice",
    verb: "choose",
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
  post(produced);
  app.enqueue(command, "2026-10-09T12:00:00Z");
  const { revision: _revision, ...incomplete } = command;
  // @ts-expect-error An action producer must include the document it acts on.
  app.enqueue(incomplete, "now");
  // @ts-expect-error The actual post boundary requires the same complete command.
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

/** @param {typeof import("../runtime/state/status-copy.js").pageStatus} pageStatus
 * @param {typeof import("../runtime/state/status-copy.js").statusModel} statusModel
 * @param {import("../runtime/base/state-atom.js").AtomRead} get
 * @param {Parameters<typeof import("../runtime/state/status-copy.js").pageStatus>[1]} state
 * @param {Parameters<typeof import("../runtime/state/status-copy.js").statusModel>[1]} queues
 * @param {typeof import("../runtime/records/thread/workflow.js").workflowWord} workflowWord */
function wordingBoundary(pageStatus, statusModel, get, state, queues, workflowWord) {
  // @ts-expect-error The server's status detail is text, not an unchecked value.
  pageStatus(get, { ...state, activity: { ...state.activity, detail: 123 } });
  // @ts-expect-error A failed read must carry its error text.
  pageStatus(get, state, { reach: "faulted" });
  const status = pageStatus(get, state);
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

/** @param {typeof import("/vendor/effect-ui.js").Schema} Schema
 * @param {typeof import("/vendor/effect-ui.js").Html} Html
 * @param {typeof import("../runtime/effect-widget.js").widgetProps} props */
function widgetPropsBoundary(Schema, Html, props) {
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
      /** @type {string | undefined} */
      const unitEvent =
        added && "units" in added ? added.units["opt-1"]?.event : undefined;
      const answer = state?.answer;
      /** @type {boolean} */
      const undoable = Boolean(answer && "action" in answer && answer.undoable);
      // @ts-expect-error VerbState must be narrowed before reading positional ranks.
      void state?.move?.ranks;
      return h.span.children(String([available, ranks, unitText, unitEvent, undoable]));
    },
  });

  return [Probe, stateIsUnknown, stateIsAny];
}
void widgetPropsBoundary;

/** Generated verb states from `registry.json` (`WidgetStateFor` with `objectRef<T>()`).
 * @param {typeof import("/vendor/effect-ui.js").Schema} Schema
 * @param {typeof import("../runtime/effect-widget.js").widgetProps} props
 * @param {typeof import("../runtime/lib/effect-helpers.js").objectRef} StateRef */
function widgetContractBoundary(Schema, props, StateRef) {
  /** @type {typeof StateRef<import("./domain.js").WidgetStateFor<"lf-table">>} */
  const tableStateSchema = StateRef;
  const TableProps = Schema.Struct({
    ...props,
    state: Schema.optional(tableStateSchema()),
  });
  /** @typedef {typeof TableProps.Type} DecodedTable */
  /** @type {DecodedTable["state"]} */
  const tableState = {};
  /** @type {string | null | undefined} */
  const rowAnswer = tableState.mark?.units["r1"]?.detail.answer;
  /** @type {NonNullable<import("./domain.js").WidgetStateFor<"lf-table">["done"]>["detail"]} */
  const clearedDone = { value: null };
  /** @type {null | undefined} */
  const clearedDoneValue = tableState.done?.detail.value;
  if (tableState.done) {
    /** @type {Readonly<Record<string, string>>} */
    // @ts-expect-error Unrecorded question verbs may be empty or cleared (`{ value: null }`), so `answered` may be absent.
    const unsafeAnswered = tableState.done.detail.answered;
    void unsafeAnswered;
  }
  /** @type {WidgetState} */
  const widensToGeneric = tableState;

  /** @type {import("./domain.js").WidgetStateFor<"lf-options">} */
  const optionsState = {};
  /** @type {readonly string[] | null | undefined} */
  const picked = optionsState.choose?.value;
  if (optionsState.choose) {
    /** @type {readonly string[]} */
    // @ts-expect-error Question verbs can stand cleared (`{ value: null }`).
    const unsafePicked = optionsState.choose.value;
    void unsafePicked;
  }

  /** @type {import("./domain.js").WidgetStateFor<"lf-board">} */
  const boardState = {};
  /** @type {Readonly<Record<string, string>> | undefined} */
  const boardRanks = boardState.move?.ranks;

  return [
    TableProps,
    rowAnswer,
    clearedDone,
    clearedDoneValue,
    widensToGeneric,
    picked,
    boardRanks,
  ];
}
void widgetContractBoundary;

/** @param {typeof import("/vendor/effect-ui.js").Command} Command
 * @param {typeof import("/vendor/effect-ui.js").Schema} Schema
 * @param {typeof import("/vendor/effect-ui.js").Html} Html
 * @param {typeof import("/vendor/effect-ui.js").UiSchema} UiSchema
 * @param {typeof import("../runtime/effect-widget.js").defineWidget} defineWidget
 * @param {typeof import("../runtime/effect-widget.js").RecordAction} RecordAction
 * @param {import("/vendor/effect-ui.js").Component.Component<
 *   "UsesUnknown",
 *   {},
 *   null,
 *   never,
 *   never,
 *   { readonly _unprovided: unique symbol },
 *   import("/vendor/effect-ui.js").Html.Elements,
 *   unknown
 * >} usesUnknown */
function widgetRequirementsBoundary(
  Command,
  Schema,
  Html,
  UiSchema,
  defineWidget,
  RecordAction,
  usesUnknown,
) {
  const Msg = UiSchema.TaggedEnum({ Go: {}, Settled: { ok: Schema.Boolean } });
  const UsesLeaf = Html.component({
    name: "UsesLeaf",
    model: Schema.Null,
    message: Msg,
  }).make({
    init: () => null,
    update: {
      Go: ($) =>
        $.run(
          RecordAction.make({ verb: "decide", detail: {} }),
          RecordAction.withAdmission({ verb: "decide", detail: {} }).pipe(
            Command.map((outcome) => {
              /** @type {IsAny<typeof outcome>} */
              const outcomeIsAny = false;
              // @ts-expect-error withAdmission yields Delivery, not an arbitrary string.
              const bad = outcome === "refuzed";
              return Msg.Settled({
                ok: outcome === "admitted" && !outcomeIsAny && !bad,
              });
            }),
          ),
        ),
      Settled: ($) => $,
    },
    view: (h) => h.span,
  });
  defineWidget("lf-ok", UsesLeaf);
  // @ts-expect-error withAdmission preserves the exact argument schema.
  RecordAction.withAdmission({ vreb: "decide", detail: {} });
  // @ts-expect-error defineWidget rejects components requiring unprovided services.
  defineWidget("lf-missing", usesUnknown);
}
void widgetRequirementsBoundary;

/** A view's `withKeys` checks the keys it declares.
 * @param {typeof import("../runtime/effect-widget.js").withKeys} withKeys
 * @param {any} h */
function withKeysBoundary(withKeys, h) {
  // @ts-expect-error A widget's keys are a scope of rows, not any value.
  withKeys(h, 7, () => null);
  // @ts-expect-error A group of shortcuts is titled in words.
  withKeys(h, { title: 7, rows: [] }, () => null);
  return withKeys(h, { title: "In files", rows: [] }, () => null);
}
void withKeysBoundary;
