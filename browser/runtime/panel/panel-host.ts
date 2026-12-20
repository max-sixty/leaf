/* The floating panel as the document's root draws it (document-root.ts, `ChromeRoot`):
   its view (panel-view.ts, `FloatingPanelView`) in a foreground box of its own, drawn
   from the props its controller derives (floating-panel.ts, `createFloatingPanel`).

   The controller is built with the page's application, before the root first draws,
   and the panel reaches it as a service (`PanelController`), which the application
   provides (`panelControllerLayer`): the view draws the controller's props from its
   first draw; the controller hears each event the view says (`HearPanel`), does its
   work around each draw of the root (`PanelFlush`), gives the open thread's card its
   place in the view (`PanelThread`), settles Threads' list as the view asks
   (`SettleThreads`) and tells the view what happened outside it (`PanelActs`). Its work
   on the box itself (its listeners, its motion, the panel's thread presentation and
   keys) binds as the box mounts and goes with the box (`PanelHost`). An exported page
   offers no page controls, so there the box stands hidden and binds nothing.

   The props reach the view through a share of a module-level atom (`propsAtom`), since
   `UiAtom.share` takes only a module-level atom and the panel's props reading closes
   over its controller's own parts: the controller's Layer sets the atom it shares as it
   builds, before the root draws, and this goes once the panel's readings move to
   module scope. */
import {
  Atom,
  Command,
  Component,
  Context,
  Effect,
  Html,
  Layer,
  Mount,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { KeepChromeKeys } from "../base/field-keys.js";
import { createStateAtom } from "../base/state-atom.js";
import { leafSays } from "../base/voice.js";
import { isHTML } from "../lib/shadow-tree.js";
import { PAGE_DRAFT } from "../records/drafts.js";
import { EditorSessions } from "../records/editor-sessions.js";
import { PanelThread, threadResolution } from "../records/thread/card.js";
import {
  flushSubscription,
  mergeSourceAttrs,
  withSource,
} from "../readings/authored-tree.js";
import { blockAttributes } from "../readings/block-anchors.js";
import { LeafIconFeature } from "../readings/seat.js";
import { offlineInteractive } from "../state/context.js";
import { PanelSeat, registerLeafIcon, setLeafIconOpen } from "./leaf-icon.js";
import {
  FloatingPanelEvents,
  type FloatingPanelProps,
  FloatingPanelView,
  type PanelAct,
  PanelActs,
  panelLeafView,
  SettleThreads,
} from "./panel-view.js";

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

/** What the controller draws the panel by: its props; its work on the panel's box, from
 *  the host the box draws, until what it returns releases it (`bind`); what it does
 *  before each draw of the document's root writes anything (`before`, told whether it
 *  draws new props) and once it has (`after`); each event the view says (`heard`); how
 *  it settles Threads' list (`settleThreads`, panel-view.js, `SettleThreads`); the open
 *  thread's place in the view, which its card reads (records/thread/card.js,
 *  `PanelThread`); and what happened outside the view that lands the user in it, which
 *  each view hears while it stands (`acts`, panel-view.js, `PanelActs`). */
export type PanelDrawing = Readonly<{
  props: Atom.Atom<FloatingPanelProps>;
  bind: (host: HTMLElement) => () => void;
  before: (props: boolean) => void;
  after: () => void;
  heard: (event: FloatingPanelEvents) => void;
  settleThreads: (inResolved: boolean) => void;
  thread: Parameters<typeof PanelThread.of>[0];
  acts: Stream.Stream<PanelAct>;
}>;
/** The panel's controller, as the application builds it (floating-panel.js). */
class PanelController extends Context.Service<PanelController, PanelDrawing>()(
  "leaf/FloatingPanel.controller",
) {}

const propsSource = createStateAtom<Atom.Atom<FloatingPanelProps> | null>(null);
const propsAtom = Atom.make((get) => {
  const props = get(propsSource.atom);
  if (!props)
    throw new Error("The floating panel draws only from its controller's Layer");
  return get(props);
});
const PanelProps = UiAtom.share(propsAtom, { name: "FloatingPanel.props" });

/** The panel's controller for the document's root, whose props the panel draws from
 *  the root's first draw on. The page's box goes while a thread's view holds the
 *  field, and comes back as that view goes (panel-view.js, `fieldBoxes`), so the panel
 *  keeps the page draft's editing session for the root's life: the box drawn again
 *  takes up the caret and history the last held (records/editor-sessions.js), as the
 *  comment surface keeps the comment's. */
export const panelControllerLayer = (panel: PanelDrawing) =>
  Layer.effect(
    PanelController,
    Effect.gen(function* () {
      yield* (yield* EditorSessions).keep(PAGE_DRAFT);
      return yield* Effect.acquireRelease(
        Effect.sync(() => {
          propsSource.set(panel.props);
          return PanelController.of(panel);
        }),
        () => Effect.sync(() => propsSource.set(null)),
      );
    }),
  );

// The controller's work on the panel's box, from the host the box draws, for as long as
// the box stands.
const PanelHost = Mount.make("FloatingPanel.host", {}, (box: HTMLElement) =>
  Effect.gen(function* () {
    const panel = yield* PanelController;
    const drawn = box.firstElementChild;
    if (!(drawn instanceof HTMLElement))
      throw new Error("The floating panel's box drew no host");
    yield* Effect.acquireRelease(
      Effect.sync(() => panel.bind(drawn)),
      (release) => Effect.sync(release),
    );
    return Component.noop;
  }),
);

// The controller's work around each draw of the root: before the draw writes anything,
// told whether it draws new props, and once it has.
const PanelFlush = flushSubscription(
  "FloatingPanel.flush",
  () =>
    Effect.map(PanelController, (panel) => ({
      before: panel.before,
      after: panel.after,
    })),
  propsAtom,
);

// What happened outside the view that lands the user in it (panel-view.js,
// `PanelActs`), as the controller tells it.
const panelActs = Layer.effect(
  PanelActs,
  Effect.map(PanelController, (panel) => PanelActs.of({ acts: panel.acts })),
);

// An event the view says, which its controller handles; one it fails to handle is
// reported and the panel goes on.
class HearPanel extends Command.Service<HearPanel>()("FloatingPanel.heard", {
  args: { event: FloatingPanelEvents },
}) {}
const hearPanel = HearPanel.toLayer(
  Effect.map(
    PanelController,
    (panel) =>
      ({ event }) =>
        Effect.sync(() => {
          try {
            panel.heard(event);
          } catch (error) {
            reportError(error);
          }
        }),
  ),
);

// The open thread's card in the panel's view reads its place there from the controller.
const panelThread = Layer.effect(
  PanelThread,
  Effect.map(PanelController, (panel) => PanelThread.of(panel.thread)),
);
// The view settles Threads' list through the controller drawing it.
const settleThreads = SettleThreads.toLayer(
  Effect.map(
    PanelController,
    (panel) =>
      ({ inResolved }) =>
        Effect.sync(() => panel.settleThreads(inResolved)),
  ),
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
})
  .make({
    // An export's panel stands hidden, and its controller works on nothing there.
    subscriptions: () => (offlineInteractive ? [] : [PanelFlush]),
    init: () => null,
    update: {
      Heard: ($, { event }) => $.run(HearPanel.make({ event })),
    },
    view: (h) => {
      const box = h.div.class("lf-ui lf-foreground").attr("tabindex", "-1");
      return (
        offlineInteractive ? box.attr("hidden", "") : box.onMount(PanelHost())
      ).children(
        PanelView(h, {
          props: h.reads.props,
          onEmit: (event) => PanelMessage.Heard({ event }),
        }),
      );
    },
  })
  .pipe(Component.provide(hearPanel));

const WatchLeafIcon = Mount.make(
  "LeafIcon.watch",
  { args: { id: Schema.String, open: Schema.Boolean } },
  (
    node: unknown,
    initial: { id: string; open: boolean },
    changes: Stream.Stream<{ id: string; open: boolean }>,
  ) =>
    Effect.gen(function* () {
      if (!isHTML(node)) return Component.noop;
      setLeafIconOpen(node, initial.open);
      yield* Effect.acquireRelease(
        Effect.sync(() => registerLeafIcon(initial.id, node)),
        (stop) =>
          Effect.sync(() => {
            setLeafIconOpen(node, false);
            stop();
          }),
      );
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => setLeafIconOpen(node, next.open)),
      );
      return Component.noop;
    }),
);

const LeafIcon = Html.component({
  name: "leaf/LeafIcon",
  props: LeafIconFeature.props,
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
        .el("lf-leaf-icon")
        .attrs(attrs)
        .attr("data-lf-panel-seat", seated ? "" : undefined)
        .onMount(WatchLeafIcon({ id, open: seated && props.rest === "row" })),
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

/** Document layer providing `LeafIconFeature` to the document root. */
export const leafIconLayer = LeafIconFeature.toLayer(
  LeafIcon.pipe(Component.provide(hearPanel)),
);
