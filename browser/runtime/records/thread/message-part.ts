/* A thread's message drawn on its own, as On Me draws the question an agent's message
   asks (panel/on-list-view.ts), and what the parts a view draws of a thread hold of its
   news.

   A message part is one of its thread's turns (state/thread/model.js, `turns`), drawn as
   every surface draws a message (transcript.ts, `ThreadMessage`), in a box that stands
   for its thread (`MessagePart`): the box names the thread's key scopes, so the thread's
   keys act from it as from a card, and declares itself the thread whole, holding no
   reply (selectors.js, `threadPart`). A press on the message's reactions shows what the
   thread holds, as a card's does, and a rewrite opens through the thread's rewrites
   over the part (message-edit.js, `threadRewrites`). A primary reader that draws parts
   in a package's outlets draws its own (primary-reader.ts).

   The parts a view draws of a thread are one place of it (held-news.ts, `PARTS`), which
   holds back news that would move what the reader sees of them: the view measures each
   thread it draws parts of once, across all of them (`MeasureParts`, `partsMove`), and
   each part draws the thread as the place shows it, the first part of a thread with the
   notice of what the place holds in its head. A thread the view comes to draw a part of
   shows what every place holds of it, as a primary reader's paint that draws a part
   anew does. */
import {
  Atom,
  Component,
  Effect,
  Html,
  Mount,
  Renderer,
  Schema,
  Stream,
  UiAtom,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { randomId } from "../../base/ids.js";
import { watchReadingContinuity } from "../../base/reading-continuity.js";
import { onCurrentLocation } from "../../dom/focus.js";
import { growthIsSeen, whenNone } from "../../dom/geometry.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { contents } from "../../lib/effect-helpers.js";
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
import { declareThreadParts, THREAD } from "./selectors.js";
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
export const measureParts = (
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
export const followPartArrivals = (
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
const partsShownAtom = Atom.family((key: string) =>
  Atom.make((get): ShownThread | null => {
    const reading = get(threadReadingAtom(key));
    return reading && (shownIn(get(placesAtom(key)), PARTS) ?? plain(reading));
  }),
);
const PartsShown = UiAtom.family(partsShownAtom, { name: "MessagePart.shown" });
const Agent = UiAtom.share(agentAtom, { name: "MessagePart.agent" });

/** What a message part acts by (transcript.ts, `ThreadMessage`): the thread's acts, with
 *  a press on its reactions showing what the thread holds (`partCommands`). */
export type PartCommands = ThreadMessageProps["commands"];

/** What the message parts a view draws act by: the threads' acts `commands`, a press on
 *  a message's reactions showing what its thread holds, as in a card. The parts draw
 *  the questions the agent's messages ask, so none of the user's messages, which a
 *  rewrite opens on, is among them. */
export const partCommands = (commands: ThreadCommands): PartCommands => ({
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
  }).edit,
});

// The part's box stands for its thread: its key scopes report under `scope`, and it is
// the thread whole, holding no reply of its own.
const PartBox = Mount.make(
  "MessagePart.box",
  { args: { scope: Schema.String }, beforeCommit: true },
  (node: HTMLElement, { scope }) =>
    Effect.sync(() => {
      nameDrawing(node, scope);
      declareThreadParts(node, {
        reply: () => null,
        resolution: () => null,
        move: () => null,
        whole: (part) => part,
        controls: () => null,
      });
      return Component.noop;
    }),
);

/** A message of a thread drawn on its own: `MessagePart(h, { key, props: { thread,
 *  message, notice, commands } })`, `thread` and `message` naming them by key, `notice`
 *  whether it is the first part the view draws of the thread, which draws the notice of
 *  what the thread's parts hold, and `commands` what it acts by (`partCommands`). The
 *  view drawing it measures its thread's news (`MeasureParts`). */
export const MessagePart = Html.component({
  name: "leaf/MessagePart",
  props: Schema.Struct({
    thread: Schema.String,
    message: Schema.String,
    notice: Schema.Boolean,
    commands: MessageCommandsSchema,
  }),
  model: Schema.Struct({ thread: Schema.String, messages: Schema.String }),
  message: Schema.Never,
  reads: {
    shown: { provider: PartsShown, select: (_model, props) => props.thread },
    agent: Agent,
  },
}).make({
  init: () => threadScopes(),
  update: {},
  view: (h, model) => {
    const { shown, agent } = h.reads;
    const { message, notice, commands } = h.props;
    const record = shown?.source.msgs.find(({ key }) => key === message) ?? null;
    if (!shown || !record) return contents(h, []);
    return h.div
      .class("lf-page-thread lf-ui lf-primary-part")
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
      .onMount(PartBox({ scope: model.thread }))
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
              replies: false,
            },
            commands,
          },
          onEmit: () => undefined,
        }),
      );
  },
});

/** Measures each thread whose message parts the view drawing it on its element holds,
 *  `threads` naming each by key with the messages it draws of it, in the order they
 *  stand, once across all of them, as the thread's parts place (`PARTS`): as each
 *  thread's reading changes, as the view comes to draw a part of it, which shows what
 *  every place holds of it first, since what the place holds back may lack the part's
 *  message, as a part holding news leaves the reader's sight or the reading breaks,
 *  and as the user arrives in a part from outside it, which shows what the thread
 *  holds, a press aside, and holds the control they arrive on still
 *  (readings/user-place.js, `holdUserPlace`). A thread the view stops drawing leaves
 *  the place. */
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
    Effect.gen(function* () {
      const { registry } = documentRuntime;
      // The view's name among the drawings of each thread (held-news.ts, `decide`).
      const by = randomId();
      // Each part the view draws of the thread `key`, and the message it draws.
      const partsOf = (key: string) =>
        [
          ...view.querySelectorAll<HTMLElement>(
            `[data-lf-part-of="${CSS.escape(key)}"]`,
          ),
        ].map((node) => ({ node, message: node.dataset.lfMessage ?? null }));
      const measure = (key: string) => {
        const reading = registry.get(threadReadingAtom(key));
        if (reading) measureParts(by, reading, partsOf(key));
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
        threads: readonly { thread: string; messages: readonly string[] }[],
      ) => {
        const next = new Map<string, Drawing>();
        for (const { thread: key, messages } of threads) {
          const was = drawing.get(key);
          if (!was || messages.some((message) => !was.messages.includes(message))) {
            showHeld(key);
            measure(key);
          }
          next.set(key, {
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
          if (!next.has(key)) {
            stop();
            registry.set(placesAtom(key), { _tag: "Left", place: PARTS, by });
          }
        drawing = next;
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
      yield* Stream.runForEach(changes, ({ threads }) =>
        Effect.sync(() => follow(threads)),
      );
      return Component.noop;
    }),
);
