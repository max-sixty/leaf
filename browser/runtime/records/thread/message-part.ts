/* A thread's message drawn on its own, as Questions draws the question an agent's message
   asks (panel/work-list-view.ts) and a package's reader draws a message part
   (primary-reader.ts), and what the parts a view draws of a thread hold of its news.

   A message part is one of its thread's turns (state/thread/model.js, `turns`), drawn as
   every surface draws a message (transcript.ts, `ThreadMessage`), in a box that stands
   for its thread (`MessagePart`): the box names the thread's key scopes, so the thread's
   keys act from it as from a card, and declares itself the thread whole (selectors.js,
   `threadPart`). Its reply is the box of the reply part the same view draws of the
   thread, where it draws one (`partsReply`), so Enter or `c` on it writes there as on a
   card. A press on the message's reactions shows what the thread holds, as a card's
   does, and a rewrite opens through the rewrites its view passes in (`commands`).

   Each part stands in a box of its view's marked with its thread's key
   (`data-lf-part-of`) and, for a message, the message's (`data-lf-message`). The parts a
   view draws of a thread are one place of it (held-news.ts, `PARTS`), which holds back
   news that would move what the reader sees of them: the view measures each thread it
   draws parts of once, across all of them (`measuringParts`, `partsMove`), and each part
   draws the thread as the place shows it, the one its view names with the notice of
   what the place holds in its head. */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { randomId } from "../../base/ids.js";
import { watchReadingContinuity } from "../../base/reading-continuity.js";
import { onCurrentLocation } from "../../dom/focus.js";
import { growthIsSeen, whenNone } from "../../dom/geometry.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { contents } from "../../lib/effect-helpers.js";
import { drawingWidget } from "../../base/widget-roots.js";
import { under } from "../../lib/shadow-tree.js";
import { holdUserPlace } from "../../readings/user-place.js";
import { agentAtom } from "../../state/semantic-state.js";
import {
  PARTS,
  placesAtom,
  plain,
  showHeld,
  shownIn,
  threadChange,
  type ShownThread,
  type ThreadChange,
} from "./held-news.js";
import { threadRewrites } from "./message-edit.js";
import { messageReading } from "./messages.js";
import type { ThreadCommands } from "./thread-card.js";
import { declareThreadParts, THREAD, threadPart } from "./selectors.js";
import { landInThread } from "./landing.js";
import {
  askedQuestion,
  drawingScopes,
  messageScopes,
  nameDrawing,
  threadScopes,
} from "./thread-keys.js";
import { threadReadingAtom, type ThreadReading } from "./thread-card.js";
import {
  ALONE,
  MessageCommandsSchema,
  ThreadMessage,
  type ThreadMessageProps,
} from "./transcript.js";
import { threadLeading } from "./workflow.js";

/** Whether the news `change` of a thread would move what the reader sees of the parts
 *  drawn of it, `parts`, each a box and the message it draws, or none for the thread's
 *  reply: a part standing where its growth is seen while the news joins the thread or
 *  settles it, changes the part's own message or the fold over it, or brings or takes a
 *  summary. */
const partsMove = (
  parts: readonly { node: Element; message: string | null }[],
  change: ThreadChange,
) =>
  parts.some(
    ({ node, message }) =>
      (change.news.appended ||
        change.news.settled ||
        (message !== null &&
          (change.changed.has(message) || change.folds.messages.includes(message))) ||
        Boolean(change.folds.summaries.length)) &&
      growthIsSeen(node),
  );

/** Tells the parts place of the thread `reading` reads (`PARTS`) what the drawing `by`
 *  measured of its parts `parts` against what they draw: whether its news would move
 *  what the reader sees of them (`partsMove`). */
const measureParts = (
  by: string,
  reading: ThreadReading,
  parts: readonly { node: Element; message: string | null }[],
) => {
  const { registry } = documentRuntime;
  const places = placesAtom(reading.key);
  const drawn = shownIn(registry.get(places), PARTS);
  const change = drawn && threadChange(drawn, reading);
  registry.set(places, {
    _tag: "Measured",
    place: PARTS,
    by,
    reading,
    against: drawn,
    change,
    measure: {
      moves: Boolean(change && partsMove(parts, change)),
      resolution: false,
      inside: false,
      seen: false,
      folded: false,
      kept: [],
    },
  });
};

/** Follows whether what a view draws, a thread's parts or its card, holds news of a
 *  thread (`watch(holding)`), and while it does, runs `again` once growth in `view`
 *  would move nothing the user sees, or the reading breaks, as a hidden tab breaks it,
 *  so the view shows the news. */
export const watchHeldParts = (view: Element, again: () => void) => {
  let watching: (() => void) | null = null;
  return (holding: boolean) => {
    if (!holding) {
      watching?.();
      watching = null;
    } else if (!watching) {
      const unwatch = whenNone([view], growthIsSeen, again);
      const uninterrupt = watchReadingContinuity((continuous) => {
        if (!continuous) again();
      });
      watching = () => {
        unwatch();
        uninterrupt();
      };
    }
  };
};

/** Follows the user's arrivals in the parts a view draws, `partAt` naming the part a
 *  node stands in by its box and its thread's key. An arrival from outside a part of a
 *  thread whose parts hold news (`held`) shows what the thread holds, a press aside,
 *  which puts the user in it, and the view measures the thread's parts again
 *  (`measure`), keeping the control they arrived on where it stood until it has
 *  (readings/user-place.js, `holdUserPlace`). An arrival on the part's box itself keeps
 *  nothing: the hold would keep the controls below it still, and so move what the user
 *  arrived on up by the news. A drop leaves the user in the thread, for its owner to
 *  put them back in, and a return measures nothing. Returns the end of following. */
const followPartArrivals = (
  partAt: (node: Element) => { box: Element; key: string } | null,
  held: (key: string) => boolean,
  measure: (key: string, keep: () => void) => void,
) => {
  let at: string | null = null;
  return onCurrentLocation((node, cause) => {
    if (cause === "drop") return;
    const part = node ? partAt(node) : null;
    const key = part?.key ?? null;
    const arrived = key !== null && key !== at;
    at = key;
    if (!part || !arrived || cause === "return" || !held(part.key)) return;
    const keep = node === part.box ? () => {} : holdUserPlace();
    if (cause !== "press") showHeld(part.key);
    measure(part.key, keep);
  });
};

// The thread `key` names as the parts drawn of it show it, held news included, else as
// it stands.
export const partsShownAtom = Atom.family((key: string) =>
  Atom.make((get): ShownThread | null => {
    const reading = get(threadReadingAtom(key));
    return reading && (shownIn(get(placesAtom(key)), PARTS) ?? plain(reading));
  }),
);
/** The thread as the parts drawn of it show it (`partsShownAtom`), by the thread's key. */
export const PartsShown = UiAtom.family(partsShownAtom, { name: "MessagePart.shown" });
const Agent = UiAtom.share(agentAtom, { name: "MessagePart.agent" });

/** The boxes `view` draws the parts of the thread `key` in (the header), in document
 *  order. */
export const drawnParts = (view: ParentNode, key: string) => [
  ...view.querySelectorAll<HTMLElement>(`[data-lf-part-of="${CSS.escape(key)}"]`),
];
/** The reply box of the thread `key` that a reply part `view` draws holds, else null. */
export const partsReply = (view: ParentNode, key: string) => {
  for (const part of drawnParts(view, key)) {
    if (part.dataset.lfMessage !== undefined) continue;
    const box = part.querySelector(":scope > .lf-primary-part");
    const input = box && threadPart(box, "reply");
    if (input) return input;
  }
  return null;
};

/** What a message part acts by (transcript.ts, `ThreadMessage`): the thread's acts, with
 *  a press on its reactions showing what the thread holds (`partCommands`). */
export type PartCommands = ThreadMessageProps["commands"];

/** What the message parts a view draws act by: the threads' acts `commands`, a press on
 *  a message's reactions showing what its thread holds, as in a card, and the rewrites
 *  `rewrites` opens over the parts, none by default. Questions draws the questions the
 *  agent's messages ask, none of which is the user's for a rewrite to open on; a
 *  package's reader passes the rewrites over its parts (primary-reader.ts). */
export const partCommands = (
  commands: ThreadCommands,
  rewrites: Partial<Parameters<typeof threadRewrites>[0]> = {},
): PartCommands => ({
  ...commands,
  reaction: { ...commands.reaction, pressed: showHeld },
  edit: threadRewrites({
    messages: () => [],
    messageNode: () => null,
    box: () => null,
    home: (node) => {
      const home = node?.closest(THREAD);
      if (!home) throw new Error("A message part must stand in its drawn thread");
      return home;
    },
    ...rewrites,
  }).edit,
});

// The part's box stands for its thread: its key scopes report under `scope`, and it is
// the thread whole, whose reply is the box of the reply part its view draws of the
// thread `thread`, where `replies`.
const PartBox = Mount.make(
  "MessagePart.box",
  {
    args: { scope: Schema.String, thread: Schema.String, replies: Schema.Boolean },
    beforeCommit: true,
  },
  (node: HTMLElement, args, changes) =>
    Effect.gen(function* () {
      let { replies, thread } = args;
      nameDrawing(node, args.scope);
      declareThreadParts(node, {
        reply: () =>
          replies ? partsReply(drawingWidget(node) ?? document, thread) : null,
        resolution: () => null,
        move: () => null,
        whole: (part) => part,
        controls: () => null,
      });
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          ({ replies, thread } = next);
        }),
      );
      return Component.noop;
    }),
);

const BoxRef = Html.ref("MessagePart.box", "div");
// Enter or `c` on the part writes in the reply its view draws of the thread.
const LandInReply = Command.make(
  "MessagePart.reply",
  { args: { thread: Schema.String } },
  ({ thread }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const box = Option.getOrNull(yield* refs.lookup(BoxRef));
      if (box) landInThread(partsReply(drawingWidget(box) ?? document, thread));
      return Component.noop;
    }),
);
const MessagePartMessage = UiSchema.TaggedEnum({ RequestedReply: {} });

/** A message of a thread drawn on its own: `MessagePart(h, { key, props: { thread,
 *  message, notice, replies, commands } })`, `thread` and `message` naming them by key,
 *  `notice` whether it draws the notice of what the thread's parts hold, `replies`
 *  whether its view draws a reply part of the thread, which Enter on it writes in, and
 *  `commands` what it acts by (`partCommands`). The view drawing it measures its
 *  thread's news (`measuringParts`). */
export const MessagePart = Html.component({
  name: "leaf/MessagePart",
  props: Schema.Struct({
    thread: Schema.String,
    message: Schema.String,
    notice: Schema.Boolean,
    replies: Schema.Boolean,
    commands: MessageCommandsSchema,
  }),
  model: Schema.Struct({ thread: Schema.String, messages: Schema.String }),
  message: MessagePartMessage,
  reads: {
    shown: { provider: PartsShown, select: (_model, props) => props.thread },
    agent: Agent,
  },
}).make({
  init: () => threadScopes(),
  update: {
    RequestedReply: ($) => $.run(LandInReply.make({ thread: $.props.thread })),
  },
  view: (h, model) => {
    const { shown, agent } = h.reads;
    const { thread, message, notice, replies, commands } = h.props;
    const record = shown?.source.msgs.find(({ key }) => key === message) ?? null;
    if (!shown || !record) return contents(h, []);
    return h.div
      .class("lf-page-thread lf-ui lf-primary-part")
      .ref(BoxRef)
      .attr("data-lf-focus-face", "over")
      .attr("data-lf-kind", "message")
      .attr("tabindex", "-1")
      .attr("data-lf-offer", "")
      .attr("data-lf-thread", shown.id)
      .attr("data-lf-attempt", shown.source.root.attempt ?? undefined)
      .attr(
        KEY_SCOPE,
        drawingScopes(
          `${model.thread} ${messageScopes(model.messages)}`,
          askedQuestion(shown.source),
        ),
      )
      .onMount(PartBox({ scope: model.thread, thread, replies }))
      .children(
        ThreadMessage(h, {
          key: message,
          props: {
            message: messageReading(record, {
              agent,
              workflows: record.workflows,
              userTurn: threadLeading(shown.source, agent)?.turn === "user",
            }),
            place: ALONE,
            folded: false,
            arrived: false,
            news: notice ? shown.news : null,
            // The part's one message is its latest, which the copy key takes while the
            // user is in no part of the thread.
            copying: {
              scope: model.messages,
              of: shown.id,
              at: model.thread,
              latest: true,
            },
            keys: {
              thread: model.thread,
              messages: model.messages,
              of: shown.id,
              replies,
            },
            commands,
          },
          onEmit: {
            RequestedReply: () => MessagePartMessage.RequestedReply(),
            MatchedFold: () => undefined,
            OpenedCoveredRewrite: () => undefined,
          },
        }),
      );
  },
});

/** Measures each thread whose parts `view` holds, `threads` giving each by key with the
 *  messages it draws of it as the view's drawing changes, once across all of them, as
 *  the thread's parts place (`PARTS`): as each thread's reading changes, as a part
 *  holding news leaves the reader's sight or the reading breaks, and as the user
 *  arrives in a part from outside it, which shows what the thread holds, a press aside,
 *  and holds the control they arrive on still (readings/user-place.js,
 *  `holdUserPlace`). Where `shows`, a thread the view comes to draw a part of shows what
 *  every place holds of it first, since what the place holds back may lack the part's
 *  message, as Questions' question; a view whose parts draw what the place shows, as a
 *  package's reader lays out the turns it is told of (primary-reader.ts), takes up what
 *  another place held instead, so the hold survives the move. A thread the view stops
 *  drawing leaves the place. Runs until its scope closes. */
export const measuringParts = <R>(
  view: Element,
  threads: Stream.Stream<
    readonly { thread: string; messages: readonly string[] }[],
    never,
    R
  >,
  { shows }: { shows: boolean },
) =>
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    // The view's name among the drawings of each thread (held-news.ts, `decide`).
    const by = randomId();
    const measure = (key: string) => {
      const reading = registry.get(threadReadingAtom(key));
      if (reading)
        measureParts(
          by,
          reading,
          drawnParts(view, key).map((node) => ({
            node,
            message: node.dataset.lfMessage ?? null,
          })),
        );
    };
    // Each thread the view draws parts of: the messages it draws, and the end of its
    // following.
    type Drawing = { messages: readonly string[]; stop: () => void };
    let drawing: ReadonlyMap<string, Drawing> = new Map();
    const held = (key: string) => Boolean(registry.get(partsShownAtom(key))?.held);
    const watchHeld = watchHeldParts(view, () => {
      for (const key of drawing.keys()) measure(key);
      watch();
    });
    const watch = () => watchHeld([...drawing.keys()].some(held));
    const follow = (
      next: readonly { thread: string; messages: readonly string[] }[],
    ) => {
      const now = new Map<string, Drawing>();
      for (const { thread: key, messages } of next) {
        const was = drawing.get(key);
        if (!was || messages.some((message) => !was.messages.includes(message))) {
          if (shows) showHeld(key);
          measure(key);
        }
        now.set(key, {
          messages,
          stop:
            was?.stop ??
            registry.subscribe(threadReadingAtom(key), () => {
              measure(key);
              watch();
            }),
        });
      }
      for (const [key, { stop }] of drawing)
        if (!now.has(key)) {
          stop();
          registry.set(placesAtom(key), { _tag: "Left", place: PARTS, by });
        }
      drawing = now;
      watch();
    };
    // An arrival in a part keeps the control the user arrived on still once the parts
    // the measure shows have drawn (`keeping`).
    let keeping: (() => void) | null = null;
    yield* Renderer.onFlush({
      after: () => {
        const keep = keeping;
        keeping = null;
        keep?.();
      },
    });
    const stopArrivals = followPartArrivals(
      (node) => {
        const part = under(node, view)
          ? node.closest<HTMLElement>("[data-lf-part-of]")
          : null;
        const key = part?.dataset.lfPartOf;
        return part && key
          ? { box: part.querySelector(":scope > .lf-primary-part") ?? part, key }
          : null;
      },
      held,
      (key, keep) => {
        keeping = keep;
        measure(key);
      },
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        stopArrivals();
        watchHeld(false);
        for (const [key, { stop }] of drawing) {
          stop();
          registry.set(placesAtom(key), { _tag: "Left", place: PARTS, by });
        }
      }),
    );
    yield* Stream.runForEach(threads, (next) => Effect.sync(() => follow(next)));
  });

/** Measures the threads whose message parts the view drawing it on its element holds,
 *  `threads` naming each by key with the messages it draws of it (`measuringParts`), a
 *  thread the view comes to draw a part of showing what every place holds of it. */
export const MeasureParts = Mount.make(
  "MessagePart.measure",
  {
    args: {
      threads: Schema.Array(
        Schema.Struct({ thread: Schema.String, messages: Schema.Array(Schema.String) }),
      ),
    },
  },
  (view: HTMLElement, _args, changes) =>
    measuringParts(
      view,
      Stream.map(changes, ({ threads }) => threads),
      { shows: true },
    ).pipe(Effect.as(Component.noop)),
);
