/* A seat's threads: the cards a widget's outlet draws (`ThreadCards`, threads.ts), each
   a `ThreadCard` (card.ts) bound by its thread, its open threads in order and then its
   Resolved disclosure.

   A seat in the page's flow gathers its resolved threads under one Resolved
   disclosure after its open ones, closed until the reader opens it, so however many
   conversations a datum has settled they take one row. The row names them, by count
   where there are several and each by its name (messages.js, `threadName`), so a reader
   can tell a datum's settled conversations apart without opening it, as a code review
   tool's folded conversation shows its opening. Inside it each thread draws as
   any page thread does, its Reopen where Resolve stands, and keeps its reply box, whose
   send reopens it. A thread that resolves while the user writes a reply in it stays
   among the open ones until they finish, and one they write in inside the disclosure
   stays there, so the box they type in never moves out from under them.
   Rejected: folding each resolved thread to a summary of its own, which repeated
   "Resolved" once per thread and named none of them.

   Where a thread stands follows what its card shows of it (`Shown`), so a settling the
   card holds back behind its notice moves nothing until it shows. Each card is a bound
   child, so moving between the open threads and the disclosure keeps its node, Model
   and reply box (`Component.childMany`). A thread the user was in that folds into the
   closed disclosure, as it settles or as they stop writing in it, leaves them on its
   summary, whether the move kept them on the hidden thread or dropped them to the body,
   and the seat brings the summary into view where they saw the thread as it folded; a
   user on the summary as its only thread reopens goes on to that thread (`HandOn`).
   The disclosure's fold is the browser's, which the seat follows by its toggle, so a
   route that opens it to reach a thread (destination.ts) leaves it open. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Option,
  Renderer,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { readAtom } from "../../base/state-atom.js";
import { COMPOSER_ROW } from "./selectors.js";
import { focusDestination, focused, getLastLocation } from "../../dom/focus.js";
import { passOn } from "../../dom/user-intent.js";
import { scrollThreadIntoView } from "./reply-landing.js";
import { agentAtom } from "../../state/semantic-state.js";
import { runtimeAtoms } from "../../state/context.js";
import { threadCollectionAtom, threadStateAtom } from "./state.js";
import { threadKey } from "../../state/thread/model.js";
import { threadName } from "./messages.js";
import {
  drawInline,
  InlineSchema,
  joinInline,
  normalizeInline,
  sameInline,
  type Inline,
  type InlineNode,
} from "../../lib/inline.js";
import { repliesTo } from "./replies.js";
import { engagedAtom } from "../editor-sessions.js";
import { seatedThreadsAtom } from "./outlets.js";
import { ThreadCard } from "./card.js";
import type { AtomRead } from "../../base/state-atom.js";

/** What a surface draws its threads by besides their records: what the page calls its
 * agent, whether the page has read the log, and the threads the user's gestures stand
 * in (held-news.js, `decide`), whose changes have the reader measure its parts again. */
export type SurfaceContext = {
  agent: string;
  ready: boolean;
  gestured: readonly string[];
};
/** The surface context as `get` reads it, as the thread presenter's reading does,
 * which holds each field as it is, or once with `readAtom`. */
export const surfaceContext = (get: AtomRead): SurfaceContext => ({
  agent: get(agentAtom),
  ready: get(runtimeAtoms.phase) === "ready",
  gestured: get(threadStateAtom).gestured,
});

/** A thread a seat draws: its key, its logged id, its name and whether the log has it
 *  resolved. */
const SeatedThread = Schema.Struct({
  key: Schema.String,
  id: Schema.String,
  name: InlineSchema,
  resolved: Schema.Boolean,
});
export type SeatedThread = typeof SeatedThread.Type;

/** What a seat draws: its threads in order, and the keys of those the user writes a
 *  reply in, whatever the log says of them, so a card that shows its thread resolved
 *  before the seat hears of it finds the reply already counted. */
type SeatReading = Readonly<{
  threads: readonly SeatedThread[];
  editing: readonly string[];
}>;
const NO_SEATS: ReadonlyMap<string, SeatReading> = new Map();
// What each outlet draws, by the datum it is offered for ("" for a widget's own) and
// its id.
const seatsAtom = Atom.make((get) => {
  const seated = get(seatedThreadsAtom);
  const sessions = get(engagedAtom);
  const byDatum = new Map<
    string,
    Map<string, { threads: SeatedThread[]; editing: string[] }>
  >();
  for (const thread of get(threadCollectionAtom).threads) {
    const offer = seated.get(thread.id);
    if (!offer) continue;
    const datum = offer.datum ?? "";
    let outlets = byDatum.get(datum);
    if (!outlets) byDatum.set(datum, (outlets = new Map()));
    let seat = outlets.get(offer.outlet);
    if (!seat) outlets.set(offer.outlet, (seat = { threads: [], editing: [] }));
    const key = threadKey(thread);
    const resolved = Boolean(thread.resolved);
    seat.threads.push({ key, id: thread.id, name: threadName(thread), resolved });
    if (repliesTo(sessions, key)) seat.editing.push(key);
  }
  return byDatum as ReadonlyMap<string, ReadonlyMap<string, SeatReading>>;
});
const sameSeat = (a: SeatReading, b: SeatReading) =>
  a.threads.length === b.threads.length &&
  a.threads.every((thread, at) => {
    const other = b.threads[at]!;
    return (
      thread.key === other.key &&
      thread.id === other.id &&
      sameInline(thread.name, other.name) &&
      thread.resolved === other.resolved
    );
  }) &&
  a.editing.length === b.editing.length &&
  a.editing.every((key, at) => key === b.editing[at]);
const sameSeats = (
  a: ReadonlyMap<string, SeatReading>,
  b: ReadonlyMap<string, SeatReading>,
) =>
  a.size === b.size &&
  [...a].every(([outlet, seat]) => {
    const other = b.get(outlet);
    return other !== undefined && sameSeat(seat, other);
  });
const seatAtom = Atom.family((datum: string) =>
  Atom.make((get) => get(seatsAtom).get(datum) ?? NO_SEATS).pipe(
    Atom.withEquality(sameSeats),
  ),
);
/** What each outlet offered for a datum draws, by the outlet's id: a member for each
 *  datum, "" for a widget's own threads. */
export const OutletSeat = UiAtom.family(seatAtom, { name: "OutletSeat" });

const SeatMessage = UiSchema.TaggedEnum({
  // A card says whether the thread it shows stands resolved, and whether the user saw
  // it then.
  Shown: { thread: Schema.String, resolved: Schema.Boolean, seen: Schema.Boolean },
  // The disclosure opened or closed.
  Toggled: { open: Schema.Boolean },
  // The seat's threads or the replies being written in them changed.
  Placed: {},
  // Put the user on the card of the thread `thread` (`HandOn`).
  Reach: { thread: Schema.String },
});

const SummaryRef = Html.ref("SeatThreads.summary", "summary");

type SeatModel = {
  readonly shown: Readonly<Record<string, boolean>>;
  readonly folded: readonly string[];
  readonly open: boolean;
  readonly focus: { readonly thread: string; readonly n: number } | null;
};
type SeatProps = {
  readonly outlet: string;
  readonly threads: readonly SeatedThread[];
  readonly editing: readonly string[];
};

// Whether the seat draws `thread` in its Resolved disclosure: as its card shows it
// resolved, unless the user writes a reply in it outside the disclosure.
const folds = (model: SeatModel, props: SeatProps, thread: SeatedThread) =>
  (model.shown[thread.key] ?? thread.resolved) &&
  (!props.editing.includes(thread.key) || model.folded.includes(thread.key));
const foldedIn = (model: SeatModel, props: SeatProps) =>
  props.threads.filter((thread) => folds(model, props, thread)).map(({ key }) => key);
// The ids of the threads `keys` names.
const idsOf = (props: SeatProps, keys: readonly string[]) =>
  props.threads.filter(({ key }) => keys.includes(key)).map(({ id }) => id);
// `model` with what the disclosure holds read again, and the handoff a change from
// what it held in `was` asks for (`HandOn`), else null.
const placing = (
  was: SeatModel,
  model: SeatModel,
  props: SeatProps,
  reveal: boolean,
) => {
  const folded = foldedIn(model, props);
  const into = idsOf(
    props,
    folded.filter((key) => !was.folded.includes(key)),
  );
  // The thread the disclosure's going leaves standing outside it.
  const reopened = folded.length
    ? null
    : (was.folded.find((key) => props.threads.some((thread) => thread.key === key)) ??
      null);
  // A card the seat asked to take the user, while it still stands in the seat; one
  // that leaves and comes back takes no one (`Reach`).
  const focus =
    model.focus && props.threads.some(({ key }) => key === model.focus?.thread)
      ? model.focus
      : null;
  return {
    model: { ...model, folded, focus },
    hand:
      into.length || reopened
        ? HandOn.make({ folded: into, reopened, reveal, outlet: props.outlet })
        : null,
  };
};

// What the seat's Resolved disclosure holds changed, by a settlement, by the user ending
// a reply or from another tab. A user in a card that folded into the closed disclosure
// goes on from its summary, wherever the move left them; where they saw the thread as
// it folded (`reveal`), the summary comes into view, since a long thread's stands where
// its head stood, which may be above the window, and a reader who scrolled away from the
// thread stays where they read. A user on the summary as the disclosure goes, as its
// only thread reopens, goes on to that thread's card (`Reach`), which takes them once it
// stands outside. Where the user stood is read as Leaf last knew it: a place the draw
// moved or took away still names it (dom/focus.ts, `getLastLocation`), since this runs
// after the draw where the change came with the seat's props; a summary the draw took
// away names the outlet it stood in, so only this seat's own hands the user on.
const HandOn = Command.make(
  "SeatThreads.handOn",
  {
    args: {
      folded: Schema.Array(Schema.String),
      reopened: Schema.NullOr(Schema.String),
      reveal: Schema.Boolean,
      outlet: Schema.String,
    },
  },
  ({ folded, reopened, reveal, outlet }) =>
    Effect.gen(function* () {
      const at = focused(readAtom);
      const before = at && at !== document.body ? at : getLastLocation();
      if (!before) return Component.noop;
      const refs = yield* Renderer.Refs;
      const summary = Option.getOrNull(yield* refs.lookup(SummaryRef));
      const onSummary =
        before === summary ||
        (!before.isConnected &&
          before.matches(".lf-resolved-summary") &&
          before.getAttribute("data-lf-outlet") === outlet);
      if (reopened && onSummary) return SeatMessage.Reach({ thread: reopened });
      const card = before.closest(".lf-page-thread");
      const id = card?.getAttribute("data-lf-thread");
      const fold = summary?.parentElement;
      if (!card || !id || !folded.includes(id) || !summary) return Component.noop;
      if (!(fold instanceof HTMLDetailsElement) || fold.open || !fold.contains(card))
        return Component.noop;
      const now = focused(readAtom);
      if (
        now &&
        now !== document.body &&
        !card.contains(now) &&
        (!fold.contains(now) || now === summary)
      )
        return Component.noop;
      focusDestination(summary, "return");
      passOn(card, summary);
      if (reveal) scrollThreadIntoView(summary, summary);
      return Component.noop;
    }),
);

/** A widget's outlet as it draws its threads: `SeatThreads(h, { key, props: { outlet,
 *  class, threads, editing }, slots: { composer } })`, `outlet` the id its element
 *  wears, `threads` the threads it draws in order and `editing` the keys of those the
 *  user writes a reply in. It draws the threads, then the row the comment box stands in,
 *  which its owner fills with the box while the box stands here (`composer`; threads.ts,
 *  `ThreadCards`). */
export const SeatThreads = Html.component({
  name: "leaf/SeatThreads",
  props: Schema.Struct({
    outlet: Schema.String,
    class: Schema.optional(Schema.String),
    threads: Schema.Array(SeatedThread),
    editing: Schema.Array(Schema.String),
  }),
  model: Schema.Struct({
    shown: Schema.Record(Schema.String, Schema.Boolean),
    folded: Schema.Array(Schema.String),
    open: Schema.Boolean,
    // The card to put the user on, counted up each time (`HandOn`).
    focus: Schema.NullOr(Schema.Struct({ thread: Schema.String, n: Schema.Number })),
  }),
  message: SeatMessage,
  slots: ["composer"],
  children: ($) => ({
    cards: Component.childMany(ThreadCard, {
      keys: $.props.threads.map(({ key }) => key),
      props: (key) => {
        const thread = $.props.threads.find((each) => each.key === key);
        return {
          thread: key,
          surface: "outlet",
          focus: $.model.focus,
          folded: Boolean(thread && folds($.model, $.props, thread) && !$.model.open),
        };
      },
      onEmit: (event, key) =>
        event._tag === "Shown"
          ? SeatMessage.Shown({
              thread: key,
              resolved: event.resolved,
              seen: event.seen,
            })
          : undefined,
    }),
  }),
}).make({
  init: () => ({ shown: {}, folded: [], open: false, focus: null }),
  onPropsChange: () => SeatMessage.Placed(),
  update: {
    Shown: ($, { thread, resolved, seen }) => {
      const shown = { ...$.model.shown, [thread]: resolved };
      const { model, hand } = placing($.model, { ...$.model, shown }, $.props, seen);
      return hand ? $.set(model).run(hand) : $.set(model);
    },
    Placed: ($) => {
      const { model, hand } = placing($.model, $.model, $.props, true);
      return hand ? $.set(model).run(hand) : $.set(model);
    },
    Reach: ($, { thread }) =>
      $.set({ ...$.model, focus: { thread, n: ($.model.focus?.n ?? 0) + 1 } }),
    Toggled: ($, { open }) =>
      open === $.model.open
        ? $.model
        : $.set({ ...$.model, open, folded: foldedIn($.model, $.props) }),
  },
  view: (h, model) => {
    const props = h.props;
    const settled = props.threads.filter((thread) => folds(model, props, thread));
    const open = props.threads.filter((thread) => !settled.includes(thread));
    // A name that is a sentence keeps its words but not its full stop, which a list
    // of names would read as two marks in a row.
    const trimEndPeriod = (value: Inline): Inline => {
      if (typeof value === "string") return value.replace(/\.$/, "");
      const trimNodes = (nodes: readonly InlineNode[]): InlineNode[] => {
        if (!nodes.length) return [];
        const copy = [...nodes];
        const last = copy.at(-1)!;
        if (typeof last === "string") {
          copy[copy.length - 1] = last.replace(/\.$/, "");
          return copy;
        }
        if (last.math !== undefined || last.ns) return copy;
        copy[copy.length - 1] = { ...last, children: trimNodes(last.children) };
        return copy;
      };
      return normalizeInline(trimNodes(value));
    };
    const names = joinInline(
      settled.map(({ name }) => trimEndPeriod(name)),
      ", ",
    );
    return h.div
      .attr("id", props.outlet)
      .attr("class", props.class)
      .attr("data-lf-thread-surface", "")
      .children(
        open.map(({ key }) => h.children.cards(key)),
        settled.length
          ? h.details
              .key("resolved")
              .attr("class", "lf-resolved-threads lf-ui")
              .attr("data-lf-runtime", "")
              .attr("data-lf-gen", "1")
              .attr("data-lf-offer", "")
              // The fold is the browser's; the seat follows it.
              .on("toggle", ({ open }) => SeatMessage.Toggled({ open }))
              .children(
                h.summary
                  .key("summary")
                  .ref(SummaryRef)
                  .attr("class", "lf-resolved-summary lf-disclosure-marker")
                  .attr("data-lf-outlet", props.outlet)
                  .children(
                    "Resolved · ",
                    settled.length > 1 ? `${settled.length} · ` : "",
                    drawInline(h, names),
                  ),
                settled.map(({ key }) => h.children.cards(key)),
              )
          : null,
        h.div.key("composer").attr(COMPOSER_ROW, "").children(h.slots.composer),
      );
  },
});
