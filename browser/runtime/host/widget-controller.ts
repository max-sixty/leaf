/* The semantic adapter for one captured widget owner.

   Leaf captures identity and declarations before upgrade. This controller exposes only
   immutable publisher selections and commands validated against the newest selection;
   the owner DOM is never a semantic store. A widget draws as a custom element Leaf
   sets its `state` on (element-integration.js), which owns the widget's render
   region; the controller owns its asynchronous preparation region (`prepare`), which
   removal pauses and reconnection restores. Registered preparation also holds full
   rendering readiness until completion or removal. Only Leaf's runtime holds a
   controller (`controllerOf`). A widget reads the controller's reading as its `state`,
   and reaches `dispatch` and `prepare` only through the events below.

   A widget's element tells the controller of its drawing through events Leaf hears
   at the document. It says it has drawing under way with `pending-task`
   (lib/pending-task.js). One an element Leaf drives dispatches on itself is that
   element's own drawing and holds its render claim (element-integration.js). Any
   other reaches the preparation region of the nearest widget the event passed
   through, or, where it passed through none, a region of the dispatching element's.
   Either way it holds full rendering readiness until it is in.

   It records with `lf-action` and `lf-undo`, which Leaf hears on the element itself
   (`hearRecords`) and which reach `dispatch`. */
import { readAtom, type AtomRead } from "../base/state-atom.js";
import {
  applicationState,
  attachApplicationPresentation,
  attachWidgetPresentation,
} from "../state/semantic-state.js";
import { immutable, undoCandidates } from "../state/widget-reading.js";
import { mounted, requireMounted } from "./mounted.js";
import {
  descriptorStillMatches,
  widgetDescriptor,
} from "../records/widget-descriptors.js";
import { PENDING_TASK } from "../lib/pending-task.js";
import { showFailure } from "../lib/failure.js";
import { watchOwner } from "../dom/arrivals.js";
import { holdRendering } from "../base/rendering.js";
import type { WidgetDescriptor } from "../state/semantic-application.js";
import type { WidgetReading } from "../state/widget-reading.js";
import type { WidgetCommand } from "../records/pending/dispatch.js";
export type { WidgetReading };

type Controller = ReturnType<typeof createWidgetController>;
type Preparation = { completion: Promise<unknown[]> };
type PreparationHandle = ReturnType<typeof attachWidgetPresentation>;

// A widget Leaf drives has drawn the first sets of an arrival (element-integration.js).
// It can first appear when thread presentation mounts message markup after the global
// projection pass, so coordinate and provenance work runs again now that it and its
// units exist; state application coalesces the request. Pre-mount calls are harmless:
// no document-wide presenter exists yet, and each presents once boot mounts it.
export function widgetMounted() {
  mounted()?.invalidateDom();
}

const unavailable = (reading: WidgetReading) =>
  immutable({
    ...structuredClone(reading),
    actions: Object.fromEntries(
      Object.entries(reading.actions).map(([verb, entry]) => [
        verb,
        { ...entry, available: false, undo: [] },
      ]),
    ),
  });

function createWidgetController(owner: Element) {
  const descriptor = widgetDescriptor(owner);
  if (!descriptor)
    throw new Error(
      `leaf: <${owner.localName}>#${owner.id || "(missing id)"} has no captured widget descriptor`,
    );
  const selected = applicationState.selectWidget(descriptor);
  let preparationHandle: PreparationHandle | null = null;
  const pendingPreparations: Map<
    PromiseLike<unknown>,
    ReturnType<typeof holdRendering> | null
  > = new Map();
  let preparation: Preparation | null = null;
  let preparationBatch: {
    value: WidgetReading;
    promises: PromiseLike<unknown>[];
    completion?: Promise<unknown[]>;
  } | null = null;

  // The check reads the DOM, which no atom follows, so a reading read through `get`
  // learns of an id change only when it is read again.
  const standing = (reading: WidgetReading) =>
    descriptorStillMatches(owner, descriptor) ? reading : unavailable(reading);
  const readWith = (get: AtomRead) => standing(get(selected.atom));

  const prepared = () =>
    (preparationHandle ??= attachWidgetPresentation(descriptor.id, "preparation"));

  // The owner stands in the page at every call: `prepare` is reached by an event
  // heard at the document, and `connect` as the owner returns.
  const holdPreparation = (promise: PromiseLike<unknown>) => {
    if (pendingPreparations.has(promise)) {
      if (!pendingPreparations.get(promise))
        pendingPreparations.set(promise, holdRendering());
      return;
    }
    pendingPreparations.set(promise, holdRendering());
    // A failed child reports immediately, but its siblings can still commit DOM.
    // Superseded batches can also still report failure into this connected owner.
    const settled = () => {
      // A promise reaction can precede the observer delivering its owner's departure.
      pendingPreparations.get(promise)?.(owner.isConnected ? "settle" : "cancel");
      pendingPreparations.delete(promise);
    };
    Promise.resolve(promise).then(settled, settled);
  };

  const presentPreparation = (handle: PreparationHandle, { completion }: Preparation) =>
    handle.present((reason) => showFailure(owner, reason)).resolve(completion);

  // The controller is an owner of its own: a paint that mounts its widget connects it.
  const connect = () => {
    if (!owner.isConnected) return;
    for (const promise of pendingPreparations.keys()) holdPreparation(promise);
    if (preparation && !preparationHandle) presentPreparation(prepared(), preparation);
  };

  const disconnect = () => {
    preparationHandle?.disconnect();
    preparationHandle = null;
    for (const [promise, release] of pendingPreparations) {
      release?.("cancel");
      pendingPreparations.set(promise, null);
    }
  };

  watchOwner(owner, { connect, disconnect });

  return Object.freeze({
    readWith,
    dispatch(command: WidgetCommand) {
      if (!descriptorStillMatches(owner, descriptor)) return null;
      const delivery = requireMounted().dispatchWidget(descriptor, command);
      if (!delivery) return null;
      return immutable({ reading: readWith(readAtom), delivery });
    },
    // Hold the widget's preparation region on drawing announced from inside it
    // (`pending-task`, below). Promises announced under one reading are one
    // requirement: a later one joins the earlier rather than superseding it.
    prepare(promise: PromiseLike<unknown>) {
      const value = readWith(readAtom);
      if (!preparationBatch || preparationBatch.value !== value) {
        preparationBatch = { value, promises: [] };
      }
      preparationBatch.promises.push(promise);
      const batch = preparationBatch;
      const completion = Promise.all(batch.promises);
      batch.completion = completion;
      preparation = { completion };
      holdPreparation(promise);
      presentPreparation(prepared(), preparation);
      const clear = () => {
        if (preparationBatch?.completion === completion) preparationBatch = null;
      };
      completion.then(clear, clear);
    },
  });
}

const created = new WeakMap<Element, Controller>();
/** The controller of a widget the page has captured, made on the first call, with its
 * watch of the owner's leaving and return. */
export function controllerOf(owner: Element) {
  let controller = created.get(owner);
  if (!controller) created.set(owner, (controller = createWidgetController(owner)));
  return controller;
}

// The nearest widget an event passed through on its way out that `holds` admits.
const widgetOn = (
  event: Event,
  holds: (descriptor: WidgetDescriptor) => unknown = () => true,
) =>
  event
    .composedPath()
    .filter((node) => node instanceof Element)
    .find((node) => {
      const descriptor = widgetDescriptor(node);
      return descriptor && holds(descriptor);
    });

// The drawing each element has announced on itself and not finished, and the holds
// it has on its own drawing. A claim on the element's own region waits for all the
// drawing under way when it settles, so a later claim never lets go of an earlier
// drawing, and for the holds standing when it was made, since the element draws
// nothing under one: a hold that begins in the draw a claim is for does not keep that
// claim. A drawing also holds full rendering readiness while its element stands, as a
// preparation does (`holdPreparation`): it lets go as the element leaves and holds
// again on its return. A hold does not, since nothing is being drawn.
/** Each drawing under way, with its hold on rendering readiness while its element stands. */
const underWay: WeakMap<
  Element,
  Map<PromiseLike<unknown>, ReturnType<typeof holdRendering> | null>
> = new WeakMap();
/** The drawing `element` has under way. */
export const drawingOf = (element: Element) =>
  Promise.all(underWay.get(element)?.keys() ?? []);
/** Whether `element` has drawing under way. */
export const isDrawing = (element: Element) => Boolean(underWay.get(element)?.size);
/** Count a drawing `element` announced on itself. */
export function announceDrawing(element: Element, complete: PromiseLike<unknown>) {
  let drawings = underWay.get(element);
  if (!drawings) {
    const all = (drawings = new Map());
    underWay.set(element, all);
    watchOwner(element, {
      connect() {
        for (const [drawing, release] of all)
          if (!release) all.set(drawing, holdRendering());
      },
      disconnect() {
        for (const [drawing, release] of all) {
          release?.("cancel");
          all.set(drawing, null);
        }
      },
    });
  }
  const all = drawings;
  all.set(complete, element.isConnected ? holdRendering() : null);
  const done = () => {
    // A promise reaction can precede the observer delivering the element's departure.
    all.get(complete)?.(element.isConnected ? "settle" : "cancel");
    all.delete(complete);
  };
  Promise.resolve(complete).then(done, done);
}

// The `pending-task` events an element Leaf drives has already counted as its own
// drawing (element-integration.js), which owns that element's render region.
const drawingsTaken = new WeakSet<Event>();
export const takeDrawing = (event: Event) => drawingsTaken.add(event);

// Drawing announced anywhere else: the nearest widget the event passed through on its
// way out holds its preparation on it (`prepare`). Where it passed through none, as
// from an element with no id or one of Leaf's own surfaces, the page holds a region of
// that element's on it, so the page still reads as presented only once the drawing is
// in.
document.addEventListener(PENDING_TASK, (event) => {
  if (drawingsTaken.has(event)) return;
  const owner = widgetOn(event);
  if (owner) return void controllerOf(owner).prepare(event.complete);
  const [origin] = event.composedPath();
  if (!(origin instanceof Element)) return;
  announceDrawing(origin, event.complete);
  ownRegion(origin)?.resolve(drawingOf(origin));
});

// An element's own region, attached while it stands and announces drawing.
const ownRegions: WeakMap<Element, { handle: PreparationHandle | null }> =
  new WeakMap();
let regions = 0;
function ownRegion(origin: Element) {
  let region = ownRegions.get(origin);
  if (!region) {
    const held = (region = { handle: null as PreparationHandle | null });
    ownRegions.set(origin, held);
    watchOwner(origin, {
      disconnect() {
        held.handle?.disconnect();
        held.handle = null;
      },
    });
  }
  if (!origin.isConnected) return null;
  region.handle ??= attachApplicationPresentation(
    `element:${origin.localName}:drawing:${++regions}`,
  );
  return region.handle.present((reason) => showFailure(origin, reason));
}

// What a widget records and takes back, heard on the element Leaf drives
// (element-integration.js): an `lf-action` event whose detail is `{verb, detail, says?,
// attempt?}`, or `lf-undo` whose detail is `{verb, unit?}`, naming the unit where the
// verb holds a state for each. Leaf listens on the element, where it also sets `state`,
// so an event the element dispatches on itself needs no options and is heard wherever
// the element stands, in a thread message or another widget's shadow tree as on the
// page. An event that bubbles to the element from a node inside it is heard too, as
// any listener hears one. It belongs to the nearest widget declaring `verbs` that it
// passed through, so the element records none that came up from such a widget inside
// it. It records none once it has left the page.
//
// `detail` is the action's own detail, under the name the verb's declaration and the
// log give it. It stays a member of its own: its fields are the package's to name, and
// a field beside `verb`, `says` and `attempt` could take one of their names. `attempt`
// is the id a draft minted for the words the action sends (`sendDraft`, records/draft-delivery.js), so
// a refusal gives them back to that draft.
//
// The widget's reading holds the result before `dispatchEvent` returns. Leaf sets
// `delivery` on an event it sends, which resolves to the event the server admitted, or
// null once it refuses; an event Leaf sends nothing for, as while the action is
// unavailable or no action in force can be taken back, has none.
export function recordWidgetAction(
  owner: Element,
  action: {
    verb: string;
    detail?: Record<string, unknown>;
    says?: string;
    attempt?: string;
  },
) {
  if (!owner.isConnected) return null;
  const descriptor = widgetDescriptor(owner);
  if (!descriptor?.declaration.verbs) return null;
  return (
    controllerOf(owner).dispatch({
      kind: "action",
      verb: action.verb,
      ...(action.detail && { detail: action.detail }),
      ...(action.says && { says: action.says }),
      ...(action.attempt && { attempt: action.attempt }),
    })?.delivery ?? null
  );
}

export function takeBackWidgetAction(
  owner: Element,
  args: { verb: string; unit?: string },
) {
  if (!owner.isConnected) return null;
  const descriptor = widgetDescriptor(owner);
  if (!descriptor?.declaration.verbs) return null;
  const controller = controllerOf(owner);
  const { state, actions } = controller.readWith(readAtom);
  const units = undoCandidates(actions[args.verb]);
  const verbState = state[args.verb];
  const candidate =
    verbState && "units" in verbState
      ? units.get(args.unit ?? "")
      : units.values().next().value;
  if (!candidate) return null;
  return (
    controller.dispatch({
      kind: "undo",
      target: ("attempt" in candidate ? candidate.attempt : null) ?? candidate.id,
    })?.delivery ?? null
  );
}

/** @param owner A widget whose tag declares `verbs`. */
export function hearRecords(owner: Element) {
  const controller = controllerOf(owner);
  const record = (
    event: ElementEventMap["lf-action" | "lf-undo"],
    command: (reading: WidgetReading) => WidgetCommand | null | undefined,
  ) => {
    if (!owner.isConnected) return;
    if (widgetOn(event, ({ declaration }) => declaration.verbs) !== owner) return;
    const sent = command(controller.readWith(readAtom));
    const delivery = sent && controller.dispatch(sent)?.delivery;
    if (delivery) event.delivery = delivery;
  };
  owner.addEventListener("lf-action", (event) =>
    record(event, () => {
      const { verb, detail, says, attempt } = event.detail;
      return {
        kind: "action",
        verb,
        ...(detail && { detail }),
        ...(says && { says }),
        ...(attempt && { attempt }),
      };
    }),
  );
  owner.addEventListener("lf-undo", (event) =>
    record(event, ({ state, actions }) => {
      const { verb, unit } = event.detail;
      const units = undoCandidates(actions[verb]);
      const candidate =
        state[verb] && "units" in state[verb]
          ? units.get(unit ?? "")
          : units.values().next().value;
      return (
        candidate && {
          kind: "undo",
          target: ("attempt" in candidate ? candidate.attempt : null) ?? candidate.id,
        }
      );
    }),
  );
}
