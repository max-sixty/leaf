/* The floating panel as the document's root draws it (document-root.ts, `ChromeRoot`):
   its view (panel-view.ts, `FloatingPanelView`) in a foreground box of its own, and
   Leaf's icon, both drawn from the props its controller derives (floating-panel.ts,
   `createFloatingPanel`).

   The controller is built with the page's application, before the root first draws, and
   the application provides what this makes from it (`panelFeatures`): the panel, a
   Feature the root draws in its slot (`FloatingPanel`), and Leaf's icon, a Feature the
   authored tree draws (readings/seat.js, `LeafIconFeature`). Both share the controller's
   own props atom and draw it from the root's first draw. The controller hears each event
   the view says (`HearPanel`), does its work around each draw of the root (`PanelFlush`),
   gives the open thread's card its place in the view (`PanelThread`), settles Threads'
   list as the view asks (`SettleThreads`) and tells the view what happened outside it
   (`PanelActs`). Its work on the box itself (its listeners, its motion, the panel's
   thread presentation and keys) binds as the box mounts and goes with the box
   (`PanelHost`). An exported page offers no page controls, so there the box stands
   hidden and binds nothing. */
import {
  type Atom,
  Command,
  Component,
  Effect,
  Feature,
  Html,
  Layer,
  Mount,
  Scheduler,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { syncScheduler } from "../base/effect-runtime.js";
import { KeepChromeKeys } from "../base/field-keys.js";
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
/** The floating panel, which the document's root draws in the chrome's slot for it
 *  (document-root.ts, `ChromeRoot`) and the application provides (`panelFeatures`). */
export class FloatingPanel extends Feature.Service<FloatingPanel>()(
  "leaf/FloatingPanel",
  { props: Schema.Struct({}) },
) {}

// An event the view says, which its controller handles; one it fails to handle is
// reported and the panel goes on.
class HearPanel extends Command.Service<HearPanel>()("FloatingPanel.heard", {
  args: { event: FloatingPanelEvents },
}) {}

const PanelMessage = UiSchema.TaggedEnum({ Heard: { event: FloatingPanelEvents } });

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

/** The panel and Leaf's icon drawn from the controller `panel`, as the application
 *  provides them: the panel's Feature (`panel`), and Leaf's icon's (`icon`). The page's
 *  box goes while a thread's view holds the field, and comes back as that view goes
 *  (panel-view.js, `fieldBoxes`), so the panel keeps the page draft's editing session
 *  for the root's life: the box drawn again takes up the caret and history the last held
 *  (records/editor-sessions.js), as the comment surface keeps the comment's. */
export function panelFeatures(panel: PanelDrawing) {
  const PanelProps = UiAtom.share(panel.props, { name: "FloatingPanel.props" });

  // The controller's work on the panel's box, from the host the box draws, for as long
  // as the box stands.
  const PanelHost = Mount.make("FloatingPanel.host", {}, (box: HTMLElement) =>
    Effect.gen(function* () {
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

  // The controller's work around each draw of the root: before the draw writes
  // anything, told whether it draws new props, and once it has.
  const PanelFlush = flushSubscription(
    "FloatingPanel.flush",
    () => ({ before: panel.before, after: panel.after }),
    panel.props,
  );

  const hearPanel = HearPanel.toLayer(
    Effect.succeed(({ event }: { event: FloatingPanelEvents }) =>
      Effect.sync(() => {
        try {
          panel.heard(event);
        } catch (error) {
          reportError(error);
        }
      }),
    ),
  );

  // The view's services from the controller: the open thread's card's place in it, how
  // it settles Threads' list, and what happened outside it that lands the user in it.
  const PanelView = Component.provide(
    FloatingPanelView,
    Layer.mergeAll(
      Layer.succeed(PanelThread, PanelThread.of(panel.thread)),
      threadResolution,
      Layer.succeed(PanelActs, PanelActs.of({ acts: panel.acts })),
      SettleThreads.toLayer(
        Effect.succeed(({ inResolved }: { inResolved: boolean }) =>
          Effect.sync(() => panel.settleThreads(inResolved)),
        ),
      ),
    ),
  );

  // The panel, in the chrome's foreground: a box at the chrome root's corner
  // (chrome.css, `.lf-foreground`) that a press between the panel's controls focuses,
  // rather than the page's body.
  const Panel = Html.component({
    name: "leaf/FloatingPanel",
    props: FloatingPanel.props,
    model: Schema.Null,
    message: PanelMessage,
    reads: { props: PanelProps },
  }).make({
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
  });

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

  return {
    // Its Subscriptions, Mounts and Commands run on the Scheduler of the context this
    // Layer is built in rather than of the root that draws it, so it brings Effect UI's
    // sync Scheduler, as the margin's chrome does (margin-card.js, `chrome`): what the
    // user types in the field reaches its draft in the task they type in.
    panel: Layer.merge(
      FloatingPanel.toLayer(Panel.pipe(Component.provide(hearPanel))),
      Layer.effectDiscard(
        Effect.gen(function* () {
          yield* (yield* EditorSessions).keep(PAGE_DRAFT);
        }),
      ),
    ).pipe(Layer.provide(Layer.succeed(Scheduler.Scheduler, syncScheduler))),
    icon: LeafIconFeature.toLayer(LeafIcon.pipe(Component.provide(hearPanel))),
  };
}
