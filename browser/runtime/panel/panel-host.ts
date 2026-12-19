/* The floating panel as the document's root draws it (document-root.ts, `ChromeRoot`):
   its view (panel-view.ts, `FloatingPanelView`) in a foreground box of its own, drawn
   from the props its controller derives (floating-panel.ts, `drawPanel`), which hears
   each event the view says (`HearPanel`), does its work around each draw
   (`PanelFlush`), gives the open thread's card its place in the view (`PanelThread`),
   settles Threads' list as the view asks (`SettleThreads`) and tells the view what
   happened outside it (`tellPanel`, `PanelActs`).

   The view draws the panel's shell from the props it starts with (`INITIAL`) at the
   root's first draw, so the controller, made once the document's services stand,
   finds its host drawn (`drawnPanelHost`) and binds to it then. An exported page offers
   no page controls, so there the box stands hidden. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Layer,
  Mount,
  PubSub,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { KeepChromeKeys } from "../base/field-keys.js";
import { createStateAtom } from "../base/state-atom.js";
import { leafSays } from "../base/voice.js";
import { isHTML } from "../lib/shadow-tree.js";
import { PanelThread, threadResolution } from "../records/thread/card.js";
import {
  flushSubscription,
  mergeSourceAttrs,
  withSource,
} from "../readings/authored-tree.js";
import { blockAttributes } from "../readings/block-anchors.js";
import { PanelTriggerFeature } from "../readings/seat.js";
import { offlineInteractive } from "../state/context.js";
import { PanelSeat, registerPanelTrigger, setTriggerOpen } from "./panel-trigger.js";
import {
  FloatingPanelEvents,
  type FloatingPanelProps,
  FloatingPanelView,
  type PanelAct,
  PanelActs,
  panelLeafView,
  SettleThreads,
} from "./panel-view.js";
import { LEAF_PRESSES } from "./panel-routes.js";

// What the status says before the page has one (page-status.js, `statusEntryAtom`).
export const CONNECTING = {
  tone: "",
  summary: "Connecting…",
  summaryParts: [leafSays("Connecting…")],
  explanation: "Connecting…",
  explanationParts: [leafSays("Connecting…")],
  adds: "",
  addsParts: [],
  asks: false,
};
export const SEARCH_PROMPTS = Object.freeze({
  menu: "Find a row, thread or version…",
  threads: "Find a thread or message…",
  page: "Find text…",
});

// The panel's props before its controller draws any: folded at rest, connecting.
const INITIAL: FloatingPanelProps = {
  rest: null,
  flipped: false,
  long: false,
  offers: false,
  asks: false,
  corner: false,
  unfocused: false,
  resolved: false,
  head: null,
  joinedNotice: null,
  stage: null,
  controls: null,
  expanded: false,
  field: null,
  searchMode: "",
  searchPrompt: SEARCH_PROMPTS.threads,
  query: "",
  queryEdit: 0,
  mode: null,
  modePreview: null,
  exit: null,
  leaf: {
    name: `${LEAF_PRESSES.menu} · ${CONNECTING.summary}`,
    tone: "",
    expanded: false,
    says: null,
  },
  badges: { unseen: false, news: 0, newsOnUser: false, kept: 0, onUser: 0 },
  peek: null,
  callbacks: {},
};

/** What the controller draws the panel by: its props; what it does before each draw of
 *  the document's root writes anything (`before`, told whether it draws new props) and
 *  once it has (`after`); each event the view says (`heard`); how it settles Threads'
 *  list (`settleThreads`, panel-view.js, `SettleThreads`); and the open thread's place
 *  in the view, which its card reads (records/thread/card.js, `PanelThread`). */
export type PanelDrawing = Readonly<{
  props: Atom.Atom<FloatingPanelProps>;
  before: (props: boolean) => void;
  after: () => void;
  heard: (event: FloatingPanelEvents) => void;
  settleThreads: (inResolved: boolean) => void;
  thread: Parameters<typeof PanelThread.of>[0];
}>;
let drawing: PanelDrawing | null = null;
const propsSource = createStateAtom<Atom.Atom<FloatingPanelProps> | null>(null);
/** The panel's controller draws the panel from here on (floating-panel.js). */
export const drawPanel = (panel: PanelDrawing) => {
  drawing = panel;
  propsSource.set(panel.props);
};
const propsAtom = Atom.make((get) => {
  const props = get(propsSource.atom);
  return props ? get(props) : INITIAL;
});
const PanelProps = UiAtom.share(propsAtom, { name: "FloatingPanel.props" });

let host: HTMLElement | null = null;
/** The panel's host as the root draws it, which its controller binds to. */
export const drawnPanelHost = () => host;

// The panel's host, from the box drawing it, for as long as the box stands.
const PanelHost = Mount.make("FloatingPanel.host", {}, (box: HTMLElement) =>
  Effect.gen(function* () {
    const drawn = box.firstElementChild;
    if (!(drawn instanceof HTMLElement))
      throw new Error("The floating panel's box drew no host");
    host = drawn;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (host === drawn) host = null;
      }),
    );
    return Component.noop;
  }),
);

// The controller's work around each draw of the root: before the draw writes anything,
// told whether it draws new props, and once it has.
const PanelFlush = flushSubscription(
  "FloatingPanel.flush",
  () => ({
    before: (props: boolean) => drawing?.before(props),
    after: () => drawing?.after(),
  }),
  propsAtom,
);

// What happened outside the view that lands the user in it (panel-view.js,
// `PanelActs`), published to the view hearing then, for as long as it stands.
let acts: PubSub.PubSub<PanelAct> | null = null;
/** Tells the panel's view what happened outside it (panel-view.js, `PanelAct`). */
export const tellPanel = (act: PanelAct) => {
  if (acts) PubSub.publishUnsafe(acts, act);
};
const panelActs = Layer.effect(
  PanelActs,
  Effect.gen(function* () {
    const hub = yield* PubSub.unbounded<PanelAct>();
    acts = hub;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (acts === hub) acts = null;
      }).pipe(Effect.andThen(PubSub.shutdown(hub))),
    );
    return PanelActs.of({ acts: Stream.fromPubSub(hub) });
  }),
);

// An event the view says, which its controller handles; one it fails to handle is
// reported and the panel goes on.
const HearPanel = Command.make(
  "FloatingPanel.heard",
  { args: { event: FloatingPanelEvents } },
  ({ event }) =>
    Effect.sync(() => {
      try {
        drawing?.heard(event);
      } catch (error) {
        reportError(error);
      }
      return Component.noop;
    }),
);

// The open thread's card in the panel's view reads its place there from the controller.
const panelThread = Layer.succeed(PanelThread, {
  drawn: (key) => drawing?.thread.drawn(key),
  resolving: (key, reopen) =>
    drawing?.thread.resolving(key, reopen) ?? { node: null, landing: null },
});
// The view settles Threads' list through the controller drawing it.
const settleThreads = SettleThreads.toLayer(({ inResolved }) =>
  Effect.sync(() => drawing?.settleThreads(inResolved)),
);
const PanelView = Component.provide(
  FloatingPanelView,
  Layer.mergeAll(panelThread, threadResolution, panelActs, settleThreads),
);

const PanelMessage = UiSchema.TaggedEnum({ Heard: { event: FloatingPanelEvents } });

/** The floating panel, in the chrome's foreground: a box at the chrome root's corner
 *  (chrome.css, `.lf-foreground`) that a press between the panel's controls focuses,
 *  rather than the page's body. */
export const FloatingPanel = Html.component({
  name: "leaf/FloatingPanel",
  model: Schema.Null,
  message: PanelMessage,
  reads: { props: PanelProps },
}).make({
  subscriptions: () => [PanelFlush],
  init: () => null,
  update: {
    Heard: ($, { event }) => $.run(HearPanel.make({ event })),
  },
  view: (h) =>
    h.div
      .class("lf-ui lf-foreground")
      .attr("tabindex", "-1")
      .attr("hidden", offlineInteractive ? "" : undefined)
      .onMount(PanelHost())
      .children(
        PanelView(h, {
          props: h.reads.props,
          onEmit: (event) => PanelMessage.Heard({ event }),
        }),
      ),
});

const WatchTrigger = Mount.make(
  "PanelTrigger.watch",
  { args: { id: Schema.String, open: Schema.Boolean } },
  (
    node: unknown,
    initial: { id: string; open: boolean },
    changes: Stream.Stream<{ id: string; open: boolean }>,
  ) =>
    Effect.gen(function* () {
      if (!isHTML(node)) return Component.noop;
      setTriggerOpen(node, initial.open);
      yield* Effect.acquireRelease(
        Effect.sync(() => registerPanelTrigger(initial.id, node)),
        (stop) =>
          Effect.sync(() => {
            setTriggerOpen(node, false);
            stop();
          }),
      );
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => setTriggerOpen(node, next.open)),
      );
      return Component.noop;
    }),
);

const PanelTrigger = Html.component({
  name: "leaf/PanelTrigger",
  props: PanelTriggerFeature.props,
  model: Schema.Null,
  message: PanelMessage,
  reads: { props: PanelProps, seat: PanelSeat },
}).make({
  init: () => null,
  update: {
    Heard: ($, { event }) => $.run(HearPanel.make({ event })),
  },
  view: (h) => {
    const { node, overrides } = h.props;
    const id = h.id("seat");
    const seated = h.reads.seat === id;
    const { props } = h.reads;
    const attrs = blockAttributes(node, mergeSourceAttrs(node, overrides?.attrs));
    const el = withSource(
      h
        .el("lf-panel-trigger")
        .attrs(attrs)
        .attr("data-lf-panel-seat", seated ? "" : undefined)
        .onMount(WatchTrigger({ id, open: seated && props.rest === "row" })),
      node,
    );
    return seated
      ? el.children(
          h.span
            .class("lf-chrome lf-fp-seat")
            .onMount(KeepChromeKeys())
            .children(
              panelLeafView(h, {
                leaf: props.leaf,
                badges: props.badges,
                seated: true,
                unfocused: props.unfocused && props.stage === null,
                onPress: PanelMessage.Heard({
                  event: FloatingPanelEvents.PressedLeaf(),
                }),
              }),
            ),
        )
      : el;
  },
});

/** Document layer providing `PanelTriggerFeature` to the document root. */
export const panelTriggerLayer = PanelTriggerFeature.toLayer(PanelTrigger);
