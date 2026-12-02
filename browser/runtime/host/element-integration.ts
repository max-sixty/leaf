/* Leaf's side of the protocol a widget has with its host. Every custom element whose
   tag declares `verbs` or `inputs` is driven the same way, from outside
   (`hostDeclaredElements`), whether its class is a plain `HTMLElement` or an Effect UI
   widget (`effect-widget.js`), so its module needs none of Leaf's helpers.
   While such an element stands in the document or a declared shadow stage, Leaf sets
   on it:

   - `state`, where the element is a widget whose tag declares `verbs`: its reading
     (`widgetState`, state/widget-reading.js), once its class is defined and again each
     time the reading moves, whoever moved it. Leaf also sets it again, though the
     reading stands, where something the element draws beside its `state` has moved
     (`stateAgain`): setting `state` is how Leaf tells any element to draw;
   - with `state`, the property a verb's record names (`record.property`, the
     registry's `$verbs.record`), to that verb's value: the element's own for a value
     record, and each member's for a set ("Recorded properties" below);
   - the property each bound input names, and a written data body as its `value`
     (element-data.js, "Bound values").

   On a widget whose tag declares `verbs`, Leaf also listens for the `lf-action` and
   `lf-undo` the element records with (`hearRecords`, widget-controller.js). So the
   element Leaf sets `state` on is the one it hears, and the events need no options
   to reach it.

   Recorded properties. An element that knows nothing of Leaf keeps a value in a
   property and says the user changed it with an event, as a form control does with
   `value` and `change`. Where a verb's record names that property, Leaf sets it to
   the verb's value as text, the empty string while the verb has none, and only when
   that value has moved since the last set and the property reads otherwise: a value
   the user is still changing, as on a slider mid-drag, survives every other move of
   the reading. On the record's event Leaf reads the property and records it as the
   verb's action, through the controller `lf-action` reaches. Leaf's own set is no
   act of the user's, so an event the element dispatches in answer to it records
   nothing. An event dispatched from inside the set is such an answer, whatever the
   property then reads, as where the element keeps the value within a range and says
   so. So is an event at which the property reads the verb's value, which covers an
   element that answers the set later. An element that both answers later and keeps
   another value than it was set has that value recorded, since nothing then tells
   its answer from the user's change. Where nothing can be sent, as on a quoted
   widget, a page with no server or a verb the agent writes, Leaf sets the property
   back to the verb's value, and a refusal moves the reading, so the element shows
   no value the page does not hold. The tag may also declare the property an output,
   which other elements read (data.js). Leaf tells those readers to read it again
   (`heldMoved`) as each of its own sets returns, and at each record event dispatched
   outside a set, after recording what the event reports.

   An attribute record, which keeps a set of the widget's members, names the property
   each member keeps, which reads true while the member is in the set, as a
   checkbox's or a radio's `checked` does. The members are the record's
   (`setMembers`, records/projection/authored.js), read again at each set and each
   event, so the element needs no property of its own. The set's value is the ids of
   the members whose property reads true, in document order, and every rule above
   holds of it as it does of a value, two sets being equal where they hold the same
   ids. Leaf listens for the record's event on the element, where a member's reaches
   it by bubbling, and sets a member's property only where it reads otherwise, so
   radios of one group are a set of at most one by the browser's own doing.

   Until that set the element shows the change the user made, because Leaf sets
   nothing on it to stop the change. An element that should take none reads the
   verb's `available` from its `state`, as any widget does, and what it shows then is
   its package's to choose. Neither attribute Leaf could set from outside does what
   Leaf's own widgets do there, which stay readable and stay comment targets:
   - `inert` takes the element, and the value it shows, out of the accessibility tree
     and out of the targets a comment can aim at, by pointer or by keyboard, and
     leaves it looking live;
   - `disabled`, on an element that has it, keeps the value in the accessibility tree
     and the element a keyboard target, but an Alt+click anywhere on the control
     starts no comment, the value takes the library's faded face, and the property
     would be a second way of saying `available`.

   Leaf makes none of its sets, of `state`, a recorded property or a bound input, until
   the reading holds every declared verb and the page has read the data a bound source
   names, so the element never draws a reading nobody has made yet. Each pass of sets runs in the stack that moved the reading, inside a claim
   on the element's render region. So a gesture's result is drawn before the
   `dispatchEvent` that recorded it returns, and the page reads as presented, and as
   showing a data delivery, only once the setters have returned and the drawing they
   announced with `pending-task` is in. A `pending-task` the element dispatches on
   itself at any other time is a draw it started by itself. Every claim on the region
   waits for all the drawing the element has announced and not finished, so a later
   pass never lets go of an earlier draw; a `pending-task` from a node inside the element
   is preparation (widget-controller.js). A visual may have redrawn the parts
   it marks by the time a pass's drawing is in, which the pass says with
   `layoutChanged` (state/visual-parts.js).

   Where one publication moves several readings, their `state`s are set in the page's
   rendered order, a parent before what it holds, whichever class was defined first: a
   parent's draw may move a member to where that member's own draw then finds it. A
   draw an element starts by itself is promised no order. What a pass's own setters
   move, such as a gesture a `state` setter sends or an output an input's setter
   changes, is drawn in a pass of its own once this one returns, still before the stack
   that moved it returns, so the later pass's sets are the ones that stand. A
   connection's first pass, and the pass an `lf-connect` asks for, are drawn at once
   wherever they start, and each replaces any pass the element still owes.

   A setter that throws is the element's failure. The pass reports it and still makes
   its other sets, and the set that threw is owed again in the next pass. The fail-soft
   box stands after what the element holds, unless the element places its own, until a
   pass whose sets all return.

   An element is driven from the moment Leaf sees it arrive with its class defined. One
   that says `lf-connect` as it connects (`CONNECT`, lib/widget-events.js) is driven
   before that event returns instead, so what it builds and first draws can read what
   Leaf set, and Leaf cancels the event where it will set the element's `state`: a
   widget's reading, or, on an element that only reads data, an empty one once its
   inputs are set. Leaf also dresses the open shadow root of an element that says it
   (dom/shadow-stage.js), whatever its tag declares. */
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import {
  createStateAtom,
  readAtom,
  untrackedRead,
  type AtomRead,
} from "../base/state-atom.js";
import {
  attachApplicationPresentation,
  attachWidgetPresentation,
} from "../state/semantic-state.js";
import { widgetDescriptor } from "../records/widget-descriptors.js";
import { setMembers } from "../records/projection/authored.js";
import {
  announceDrawing,
  controllerOf,
  drawingOf,
  hearRecords,
  isDrawing,
  takeDrawing,
  widgetMounted,
} from "./widget-controller.js";
import { widgetState } from "../state/widget-reading.js";
import { ElementData, type InputRead } from "./element-data.js";
import { heldMoved } from "./data.js";
import { registry, tagsDeclaring } from "../state/registry.js";
import {
  connectOwner,
  liveStages,
  watchArrivals,
  watchOwner,
} from "../dom/arrivals.js";
import { CONNECT, layoutChanged } from "../lib/widget-events.js";
import { PENDING_TASK } from "../lib/pending-task.js";
import {
  failurePlaced,
  placesFailure,
  reportFailure,
  showFailure,
} from "../lib/failure.js";
import { adoptShadowStage } from "../dom/shadow-stage.js";
import { byRenderedOrder } from "../lib/shadow-tree.js";
import type { WidgetReading } from "./widget-controller.js";
import type { PresentationHandle, PresentationTicket } from "../base/presentation.js";
import type { PendingTaskEvent } from "../lib/pending-task.js";
import type { StateRecord } from "../../types/domain.js";

let regions = 0;
// What `state` holds on an element that only reads data, once its inputs are set.
const NO_VERBS = Object.freeze({});
/** The state of a recorded property ("Recorded properties"): a value record's text,
 * or the ids of an attribute record's members. */
type Held = string | string[];
// A recorded property's value as the attribute its record names would read it.
const text = (value: unknown) => (value == null ? "" : String(value));
// Whether two states of a recorded property are one: the same text, or the same ids.
const same = (one: Held, other: Held) =>
  Array.isArray(one) && Array.isArray(other)
    ? one.length === other.length && one.every((id) => other.includes(id))
    : one === other;
// How the page's elements hold the state of a verb whose record names `property`:
// what they hold now (`held`), what a reading gives the verb in the same form
// (`stated`), and the set of such a state (`write`). A value record's is the
// element's own property. An attribute record's is the ids of the members whose
// property reads true, and its `write` sets only the members that read otherwise.
const holding = (
  element: Element,
  verb: string,
  property: string,
  record: Extract<StateRecord, { kind: "value" | "attribute" }>,
): {
  held(): Held;
  stated(reading: WidgetReading | null): Held;
  write(state: Held): void;
} => {
  const value = (reading: WidgetReading | null) => {
    const state = reading?.state[verb];
    return state && "value" in state ? state.value : null;
  };
  if (record.kind === "value")
    return {
      held: () => text(Reflect.get(element, property)),
      stated: (reading) => text(value(reading)),
      write: (state) => void Reflect.set(element, property, state),
    };
  const members = () => setMembers(element, record);
  return {
    held: () =>
      members()
        .filter((member) => Reflect.get(member, property))
        .map((member) => member.id),
    stated: (reading) => {
      const ids = value(reading);
      return Array.isArray(ids) ? (ids as string[]) : [];
    },
    write(state) {
      const set = Array.isArray(state) ? state : [];
      for (const member of members()) {
        const within = set.includes(member.id);
        if (Boolean(Reflect.get(member, property)) !== within)
          Reflect.set(member, property, within);
      }
    },
  };
};
// An arrival offers an element again whenever its children change (dom/arrivals.js).
// Each hosted element maps to its synchronous `lf-connect` entry point.
const hosted: WeakMap<Element, () => void> = new WeakMap();
// The elements that said `lf-connect`.
const asked = new WeakSet<Element>();
// The request that has each widget's `state` set again (`stateAgain`), and the
// reader that follows it (`followStateAgain`).
const againBy: WeakMap<Element, { ask: () => void; follow: () => void }> =
  new WeakMap();

// The `state`s a publication owes, each by its element. Each element's draw claims its
// region and adds its pass here, and moves `owed` inside the batch it draws in
// (`draw`). Effect notifies a batch's subscribers in the order their atoms moved, so
// `owed`'s subscriber runs after every draw the same publication started, which is
// once every element has claimed, and runs the passes in rendered order, still before
// the publication returns. Effect offers no hook for the end of a batch, so this one
// subscriber, which keeps `owed`'s node, is how a pass waits for its turn. The passes
// run in one batch, as a draw does, so what their setters move draws after them. An
// element's later draw takes its pass out of `owing`, so a pass an earlier one's
// setter superseded, such as by an `lf-connect` the setter had the element say, never
// runs after it.
const owing: Map<Element, () => void> = new Map();
const owed = Atom.make(0);
documentRuntime.registry.subscribe(owed, () => {
  if (!owing.size) return;
  const owners = byRenderedOrder([...owing.keys()], (element) => element);
  Atom.batch(() =>
    untrackedRead(() => {
      for (const element of owners) {
        const pass = owing.get(element);
        owing.delete(element);
        pass?.();
      }
    }),
  );
});

function host(element: Element) {
  if (hosted.has(element)) return;
  const descriptor = widgetDescriptor(element);
  const verbs = Object.keys(descriptor?.declaration.verbs ?? {});
  // Made here, ahead of this element's own watch below, so the controller hears each
  // return first: it presents the preparation the widget still has under way before
  // the return's sets are drawn, and a draw that asks whether that preparation is in
  // (reports.js) finds it.
  const controller = verbs.length ? controllerOf(element) : null;
  if (controller) hearRecords(element);
  // The verbs whose state the page's elements keep in a property ("Recorded
  // properties").
  const properties = Object.entries(descriptor?.declaration.verbs ?? {}).flatMap(
    ([verb, { record }]) =>
      (record?.kind === "value" || record?.kind === "attribute") && record.property
        ? [
            {
              verb,
              kind: record.kind,
              event: record.event ?? "change",
              ...holding(element, verb, record.property, record),
            },
          ]
        : [],
  );
  // A tag that declares verbs has a `state` only where the page captured the widget.
  const records = Boolean(registry[element.localName]?.verbs);
  const visual = Boolean(registry[element.localName]?.visual);
  const name = descriptor
    ? `widget:${descriptor.id}:render`
    : `element:${element.localName}:${++regions}`;
  type DrawFrame = {
    readonly reading: WidgetReading | null;
    readonly awaiting: boolean;
    readonly inputs: readonly InputRead[] | null;
  };
  // Per-connection resources owned from `watchOwner`'s `connect` to its `disconnect`.
  // Queued `owing` passes and async callbacks compare `connection` by identity so
  // work from a retired connection cannot act after departure or on a later arrival.
  type Connection = {
    readonly region: PresentationHandle;
    // The open claim the next pass settles.
    ticket: PresentationTicket | null;
    // Whether this arrival has not yet settled its first pass (which runs inline and
    // notifies document-wide renderers once drawn).
    firstPass: boolean;
    // Whether this arrival owes `state` (starts true on connect, set by `stateAgain`
    // or a throwing `setState`).
    needsState: boolean;
    readonly leave: () => void;
  };
  let connection: Connection | null = null;
  // Stays across arrivals so a recorded property whose value stands keeps what the
  // user changed it to while the element was away.
  let shown: WidgetReading | null = null;
  let written = false;
  let box: HTMLElement | null = null;
  const claim = (current = connection) => {
    if (current)
      current.ticket ??= current.region.present((reason) => {
        if (connection === current) showFailure(element, reason);
      });
  };
  // A source's accepted reading claims the region, and its delivery draws.
  const data = new ElementData(element, () => claim());
  // The element may hold nodes no later set makes again, so its failure stands after
  // them, in the tree that shows them.
  if (!failurePlaced(element))
    placesFailure(element, (placed) => {
      box?.remove();
      box = placed;
      (element.shadowRoot ?? element).append(placed);
      return true;
    });
  // A listener on a shadow host sees itself as the target of an event from inside its
  // root, so the element that dispatched is read off the path.
  element.addEventListener(PENDING_TASK, (event) => {
    if (event.composedPath()[0] !== element) return;
    takeDrawing(event);
    announceDrawing(element, (event as PendingTaskEvent).complete);
    // A draw the element started by itself claims its region, unless a claim already
    // stands open for a pass still to settle. Away, it waits for the return's pass.
    if (connection && !connection.ticket) {
      const current = connection;
      current.region
        .present((reason) => {
          if (connection === current) showFailure(element, reason);
        })
        .resolve(drawingOf(element));
    }
  });
  // One set the element is owed, made whether or not another threw. Report the pass's
  // first failure immediately so a retired or superseded `owing` pass cannot drop it.
  const attempt = (failures: unknown[], owed: () => void) => {
    try {
      owed();
    } catch (error) {
      if (!failures.length) untrackedRead(() => reportFailure(element, error));
      failures.push(error);
    }
  };
  // The data body and each bound input, read by `drawAtom` and delivered here.
  const setInputs = (inputs: readonly InputRead[] | null, failures: unknown[]) => {
    // What a setter reads is the element's own to follow, never the pass's.
    if (!written)
      attempt(failures, () => {
        untrackedRead(() => data.initialize());
        written = true;
      });
    if (inputs) attempt(failures, () => data.deliver(inputs));
  };
  // The counter wakes the element's draw (`stateAgain`) and report readers
  // (`followStateAgain`). It is one for the element's lifetime, since a reader that
  // follows it, such as an Effect UI root a move keeps, may have read it in an earlier
  // connection. Its registry node lasts only while something reads it: the element's
  // first leave releases the hold `createStateAtom` takes (`dispose`), and from then on
  // the element's draw holds the node while the element stands. A request made while
  // the element is away moves nothing, since a set made while away can ask again from
  // inside the set without end. Each arrival moves the counter instead, so a reader that
  // outlived the move reads again as the element returns, as its draw does.
  const askedAgain = controller ? createStateAtom(0) : null;
  if (askedAgain)
    againBy.set(element, {
      ask: () => {
        if (!connection) return;
        connection.needsState = true;
        if (element.isConnected) askedAgain.set(askedAgain.peek() + 1);
      },
      follow: () => void askedAgain.read(),
    });
  // Whether a pass owes `state`: a reading that moved, a fresh or requested connection,
  // or, on an element with no verbs that said `lf-connect`, the empty state that says
  // its inputs are set.
  const owesState = (current: Connection, reading: WidgetReading | null) =>
    reading
      ? current.needsState || reading !== shown
      : current.needsState && asked.has(element) && !records;
  // `state` comes first, so a recorded property's setter reads the state it belongs to,
  // and each set has its own attempt, so one that throws keeps no other from the
  // element. A pass any of them threw in is owed again whole.
  const setState = (
    current: Connection,
    reading: WidgetReading | null,
    failures: unknown[],
  ) => {
    const state = reading ? widgetState(reading) : NO_VERBS;
    const before = failures.length;
    current.needsState = false;
    attempt(failures, () => Object.assign(element, { state }));
    for (const { held, stated, write } of properties)
      attempt(failures, () => {
        const value = stated(reading);
        if (shown && same(stated(shown), value)) return;
        if (!same(held(), value)) setProperty(write, value);
      });
    if (failures.length > before) {
      current.needsState = true;
      return;
    }
    shown = reading;
  };
  // Whether Leaf is setting a recorded property, when an event the element dispatches
  // is its answer to that set. The element may dispatch no `change` for the set, so
  // Leaf tells the property's readers (data.js) as the set returns.
  let setting = false;
  const setProperty = (write: (state: Held) => void, value: Held) => {
    setting = true;
    try {
      write(value);
    } finally {
      setting = false;
    }
    heldMoved(element);
  };
  // The user's change of a recorded property, recorded as its verb's action. The
  // event may come from a control inside the element, where the property's readers
  // (data.js) don't hear it, so Leaf tells them after recording the change. For an
  // attribute record, the property lives on descendant members, so a non-bubbling
  // `change` dispatched on the host itself (such as `Outputs` announcing a new output)
  // is never a member change.
  for (const { verb, kind, event, held, stated, write } of properties)
    element.addEventListener(event, (ev) => {
      if (setting || (kind === "attribute" && ev.target === element)) return;
      const reading = controller?.read() ?? null;
      const value = held();
      if (!same(value, stated(reading))) {
        const sent =
          reading?.actions[verb] &&
          controller?.dispatch({ kind: "action", verb, detail: { value } });
        if (!sent) setProperty(write, stated(reading));
      }
      heldMoved(element);
    });
  // What a pass's sets came to, said to whoever hears it: the claim, the fail-soft box,
  // and the readers of a visual's layout.
  const settle = (
    current: Connection,
    drawing: PresentationTicket | null,
    failures: unknown[],
  ) => {
    if (visual && connection === current && element.isConnected) layoutChanged(element);
    if (failures.length) {
      drawing?.reject(failures[0]);
      return;
    }
    box?.remove();
    box = null;
    const drawn = drawingOf(element);
    drawing?.resolve(drawn);
    // The drawing under way may redraw the marks as it lands.
    if (visual && isDrawing(element))
      void drawn.then(
        () => {
          if (connection === current && element.isConnected) layoutChanged(element);
        },
        () => {},
      );
  };
  // The pass's claim stands until the pass settles it, so a drawing the element
  // announces before a deferred `state` set waits for that set's drawing too.
  const take = (current: Connection) => {
    const drawing = current.ticket;
    current.ticket = null;
    return drawing;
  };
  // What a pass draws, read through `get`: the widget's reading, whether the element
  // must wait for one or for the page's data, and each bound input. The reading's
  // check that the element still stands under its captured id reads the DOM, which no
  // atom follows, so a draw that no moved atom started reads its frame afresh.
  const frameOf = (get: AtomRead): DrawFrame => {
    if (askedAgain) get(askedAgain.atom);
    const reading = controller ? controller.readWith(get) : null;
    const awaiting =
      (reading !== null && !verbs.every((verb) => verb in reading.state)) ||
      data.awaitsDelivery(get);
    return { reading, awaiting, inputs: awaiting ? null : data.read(get) };
  };
  // A pass runs in one batch, so what its own setters move notifies the element's
  // subscriber, and so draws the next pass, only once this pass returns.
  const draw = (current: Connection, frame: DrawFrame, reconnecting = false) =>
    Atom.batch(() => {
      if (connection !== current) return;
      owing.delete(element);
      if (reconnecting) current.needsState = true;
      claim(current);
      const { reading, awaiting, inputs } = frame;
      // A revision's replacement lacks its verbs until its document is adopted.
      if (awaiting) {
        take(current)?.resolve(drawingOf(element));
        return;
      }
      const failures: unknown[] = [];
      setInputs(inputs, failures);
      if (connection !== current) return;
      const finish = () => {
        if (connection !== current) return;
        const first = current.firstPass;
        current.firstPass = false;
        if (owesState(current, reading)) setState(current, reading, failures);
        if (connection !== current) return;
        settle(current, take(current), failures);
        if (!first || !descriptor) return;
        const read = () =>
          void (connection === current && element.isConnected && widgetMounted());
        void drawingOf(element).then(read, read);
      };
      // The first pass of each connection, or an explicit `lf-connect`, runs at once
      // so the element reads it as it builds. A later `state` waits its turn among the
      // readings its publication moved.
      if (current.firstPass || reconnecting || !owesState(current, reading))
        return untrackedRead(finish);
      owing.set(element, finish);
      documentRuntime.registry.update(owed, (n) => n + 1);
    });
  hosted.set(element, () => {
    const before = connection;
    connectOwner(element);
    if (before && connection === before && element.isConnected)
      untrackedRead(() => draw(before, frameOf(readAtom), true));
  });
  watchOwner(element, {
    // A paint that mounts the element connects it inside that paint, and what the
    // connection reads is its own to follow, never that paint's.
    connect: () =>
      untrackedRead(() => {
        const region = descriptor
          ? attachWidgetPresentation(descriptor.id, "render")
          : attachApplicationPresentation(name);
        const leaveData = data.connect(name);
        askedAgain?.set(askedAgain.peek() + 1);
        const drawAtom = Atom.make(frameOf);
        let stop: (() => void) | null = null;
        const current: Connection = {
          region,
          ticket: null,
          firstPass: true,
          needsState: true,
          leave: () => {
            stop?.();
            askedAgain?.dispose();
            leaveData?.();
            region.disconnect();
          },
        };
        connection = current;
        // Subscribed before the first pass, so what that pass's setters move draws the
        // pass after it.
        const dispose = documentRuntime.registry.subscribe(
          drawAtom,
          (frame) => draw(current, frame),
          { immediate: false },
        );
        if (connection !== current) {
          dispose();
          return;
        }
        stop = dispose;
        draw(current, readAtom(drawAtom));
      }),
    disconnect() {
      const previous = connection;
      connection = null;
      owing.delete(element);
      previous?.leave();
    },
  });
}

// An element that asks is driven before its `lf-connect` returns, and hears, by the
// event's cancellation, that Leaf will set its `state`.
const dressed = new WeakSet<ShadowRoot>();
document.addEventListener(CONNECT, (event) => {
  const [element] = event.composedPath();
  if (!(element instanceof Element)) return;
  untrackedRead(() => {
    const root = element.shadowRoot;
    if (root && !dressed.has(root)) {
      dressed.add(root);
      adoptShadowStage(root);
    }
    const entry = registry[element.localName];
    if (!entry?.verbs && !entry?.inputs) return;
    asked.add(element);
    const connectNow = hosted.get(element);
    if (connectNow) connectNow();
    else host(element);
    if (!entry.verbs || widgetDescriptor(element)) event.preventDefault();
  });
});

/** The request that has `element`'s `state` set again though its reading stands, or
 * undefined where Leaf sets no `state` on the element. It is how Leaf tells an element
 * to draw again when something it draws beside its `state` has moved, as its reports
 * turning ready does (reports.js). Leaf makes the set before any microtask runs, in
 * its place among the sets a publication owes, and on an element that is away, as it
 * returns. */
export const stateAgain = (element: Element) => againBy.get(element)?.ask;

/** Read, in a reader that follows signals, what moves as `stateAgain`'s request is made
 * on `element` while it stands, so that reader reads again then too, as a draw told
 * to wait does (reports.js). */
export const followStateAgain = (element: Element) => againBy.get(element)?.follow();

/** Drive each element whose tag declares `verbs` or `inputs` from outside while it
 * stands. An element is driven only once its class is defined: a property set on an
 * element before its upgrade would be the element's own, and hide the class's setter
 * from every later set. One watch holds every such tag, and a tag's definition offers
 * the elements already standing under it. */
export function hostDeclaredElements() {
  const tags = tagsDeclaring((entry) => entry.verbs || entry.inputs);
  if (!tags.length) return;
  const offer = watchArrivals(tags.join(","), [], {
    arrive(element) {
      if (customElements.get(element.localName)) host(element);
    },
    leave() {},
  });
  for (const tag of tags)
    void customElements.whenDefined(tag).then(() => {
      for (const root of [document, ...liveStages()])
        for (const element of root.querySelectorAll(tag)) offer(element);
    });
}
