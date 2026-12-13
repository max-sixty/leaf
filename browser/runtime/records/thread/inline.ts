/* Synchronous thread seats outside the panel. Each seat owns its host's children: its
   retained open thread cards in order, its Resolved disclosure, then its response row.
   Descriptors contain values; the native editor of a seat's response row remains an
   explicit capability.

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

   A reading of a seat's drawing, as of the node a seat draws for a thread
   (surfaces.js, `surfaceFocusTarget`), follows each commit of the seats
   (`seatsDrawnAtom`). */
import { setChildren } from "../../dom/dom-children.js";
import { generatedElement } from "../../dom/widget-elements.js";
import { keepsText } from "../../lib/keeps.js";
import { ThreadView, threadReading } from "./thread-card.js";
import { holdFocus } from "../../dom/focus-holds.js";
import { focused, focusDestination, currentLocationIn } from "../../dom/focus.js";
import { invalidate, invalidation, readAtom } from "../../base/state-atom.js";
import { HeldNews } from "./held-news.js";
import { landSent } from "./landing.js";
import { repliesTo } from "./replies.js";
import { threadStateAtom } from "./state.js";
import { passOn } from "../../dom/user-intent.js";
import { agentAtom } from "../../state/semantic-state.js";
import { runtimeAtoms } from "../../state/context.js";
import type { AtomRead } from "../../base/state-atom.js";
import type {
  ThreadCommands,
  ThreadReading,
  ThreadRecord,
  ThreadViewModel,
} from "./thread-card.js";
import type { ThreadChange } from "./held-news.js";

/** What a surface draws its threads by besides their records: what the page calls its
 * agent, whether the page has read the log, and the threads the user's gestures stand
 * in (held-news.js, `gesturedOn`). */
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

/** What a seat in the page's flow draws its threads by: the surface context, and the
 * replies being written in threads the log has resolved (replies.js,
 * `replySessionsAtom`), whose threads it keeps among its open ones while it shows them
 * resolved. Whether it shows a thread resolved is its own held news's to say
 * (held-news.js): one whose held news still shows it resolved after the log reopened it
 * draws a reply's start or end at the seat's next draw. */
export type SeatContext = SurfaceContext & { editing: ReadonlySet<string> };

type SeatReading = Omit<SeatContext, "agent"> & {
  threads: readonly ThreadReading[];
  response: boolean;
  surface?: string;
};
type SeatShowing = {
  threads: readonly ThreadViewModel[];
  response: boolean;
  surface?: string;
};
type SeatBatch = { seats: Map<ThreadSeat, ReturnType<typeof holdFocus>> };
const seats = new WeakMap<Element, ThreadSeat>();
const activeSeats = new Set<ThreadSeat>();
const EMPTY: SeatReading = Object.freeze({
  threads: Object.freeze([]),
  response: false,
  ready: false,
  gestured: Object.freeze([]),
  editing: new Set<string>(),
});
let activeBatch: SeatBatch | null = null;
/** Moves as the seats commit what they drew. */
export const seatsDrawnAtom = invalidation();

class ResolvedThreads {
  node = document.createElement("details");
  summary = document.createElement("summary");
  // The words after the summary's fixed "Resolved · ", each written only as it changes,
  // so a selection in the rest of the line outlives an update.
  #count = new Text();
  #names = new Text();

  constructor() {
    this.node.className = "lf-resolved-threads lf-ui";
    this.node.dataset.lfRuntime = ""; // readings/passages.js, leafSurface
    generatedElement(this.node);
    this.node.dataset.lfOffer = "";
    this.summary.className = "lf-resolved-summary lf-disclosure-marker";
    this.summary.append("Resolved · ", this.#count, this.#names);
  }

  present(threads: readonly ThreadViewModel[], nodes: readonly Node[]) {
    // A name that is a sentence keeps its words but not its full stop, which a list
    // of names would read as two marks in a row.
    const names = threads.map((thread) => thread.name.replace(/\.$/, "")).join(", ");
    const count = threads.length > 1 ? `${threads.length} · ` : "";
    keepsText(this.#count, count);
    keepsText(this.#names, names);
    setChildren(this.node, [this.summary, ...nodes]);
  }
}

class ThreadSeat {
  declare node: Element;

  #views: Map<string, ThreadView> = new Map();
  #resolved: ResolvedThreads | null = null;
  #settled = new Set();
  #model: SeatReading = EMPTY;
  #shown: SeatShowing = EMPTY;
  #committed: SeatReading = EMPTY;
  // A seat holds back news that would move what the reader reads (held-news.js). A
  // thread in the flow that the user is in draws what its news adds at once, as a chat
  // does, since the reading that brings it keeps the control they are on still by
  // scrolling what stands above it up (readings/user-place.js, `holdUserPlace`). Its
  // settlement still waits behind its notice, since resolving or reopening moves the
  // thread between the seat's open threads and its Resolved disclosure, out from under
  // the user.
  #held: HeldNews | null = null;
  #commands;
  #response: () => HTMLElement | null = () => null;
  // Whether the seat has stood in the document, read at a commit or when its owner
  // places it (`claim`). A seat that stood there and left is pruned at the next commit;
  // one drawn but not yet placed is kept for its owner.
  #connected = false;
  // Asks the presenter that drew the seat to draw it again (`configure`), and gives
  // that draw.
  #repaint: () => Promise<unknown> = () => Promise.resolve();

  constructor(node: Element, commands: ThreadCommands) {
    this.node = node;
    this.#commands = commands;
  }
  configure(response: () => HTMLElement | null, repaint: () => Promise<unknown>) {
    this.#response = response;
    this.#repaint = repaint;
  }

  // What the seat draws: its threads' readings, and the news it holds of them.
  present(model: SeatReading, batch: SeatBatch | null = activeBatch) {
    // A refused batch hands the user back their previous location when the seat joined
    // it (`retainThreadSeats`); this render hands them their place across itself.
    if (batch && !batch.seats.has(this)) batch.seats.set(this, holdFocus(this.node));
    const restoreFocus = holdFocus(this.node);
    const stoodIn = [...this.#views.values()].find(({ node }) =>
      currentLocationIn(readAtom, node),
    );
    const gathered =
      this.#resolved && currentLocationIn(readAtom, this.#resolved.summary)
        ? [...this.#resolved.node.children].slice(1)
        : [];
    this.#model = model;
    // The reading that empties a seat names no surface, and is no baseline for news.
    if (model.surface)
      this.#held ??= new HeldNews(
        this.node,
        (key) => {
          const view = this.#views.get(key);
          if (!view) return null;
          return {
            node: view.node,
            newsMoves: (change: ThreadChange) =>
              (!currentLocationIn(readAtom, view.node) ||
                Boolean(change.news.settled)) &&
              view.newsMoves(change),
          };
        },
        // A release asks the presenter that drew the seat to draw it again, from the
        // reading as it stands then: one the seat drew last could be one a newer
        // reading has already replaced, whose news the draw would hold again.
        () => this.#repaint(),
      );
    const prior = this.#shown;
    const candidate = this.#held?.prepare(model) ?? null;
    const shown = candidate ? candidate.reading : model;
    const foot = shown.response ? this.#response() : null;
    this.#shown = shown;
    const added = shown.threads.filter(
      (thread) => !prior.threads.some(({ key }) => key === thread.key),
    );
    const wanted = new Set(shown.threads.map((thread) => thread.key));
    // A thread leaving the seat retires its card and releases its reply, so an active
    // reply session goes on, with its words, caret and dictation, on the surface that
    // draws the thread next (replies.js, `release`).
    for (const [key, view] of this.#views)
      if (!wanted.has(key)) {
        view.releaseReply();
        view.retire();
      }
    const settled = shown.threads.filter(
      (thread) =>
        thread.resolved &&
        (!repliesTo(model.editing, thread.key) || this.#settled.has(thread.key)),
    );
    this.#settled = new Set(settled.map(({ key }) => key));
    if (!settled.length) this.#resolved = null;
    else this.#resolved ??= new ResolvedThreads();
    const fold = this.#resolved;
    const drawn = shown.threads.map((descriptor) => {
      let view = this.#views.get(descriptor.key);
      if (!view)
        this.#views.set(
          descriptor.key,
          (view = new ThreadView(this.#commands, descriptor)),
        );
      view.present(descriptor);
      return { descriptor, view };
    });
    const nodes: Node[] = drawn.flatMap(({ descriptor: thread, view }) =>
      settled.includes(thread) ? [] : [view.node],
    );
    if (fold) {
      fold.present(
        settled,
        drawn
          .filter(({ descriptor }) => settled.includes(descriptor))
          .map(({ view }) => view.node),
      );
      nodes.push(fold.node);
    }
    setChildren(this.node, foot ? [...nodes, foot] : nodes);
    // What the seat drew is the baseline its held news reads the next reading against,
    // and a release it drew is shown once its views' draws commit (thread-card.js,
    // `committed`).
    candidate?.commit(Promise.all(drawn.map(({ view }) => view.committed())));
    this.#connected ||= this.node.isConnected;
    // The seat's own box gives way to the thread its message started, and the user is
    // on that thread, where any send leaves them (`landSent`). A disclosure the user was
    // on that went, as its last thread reopened, hands them to that thread.
    const own = added.filter(({ messages }) => messages[0]?.author === "user");
    const start = own.length === 1 ? own[0] : added.length === 1 ? added[0] : null;
    const started = drawn.find(({ descriptor }) => descriptor === start)?.view;
    // The landing on the thread the send started measures that thread, so it waits for
    // the draw of its messages to commit (thread-card.js, `committed`).
    const land = () => {
      restoreFocus?.(started && (() => landSent(started.node)), ...gathered);
      // A thread the user was in that settling folded into the closed disclosure leaves
      // them on its summary, whether the move kept them on the hidden thread or dropped
      // them to the body, and the gesture's landing follows them there (`passOn`). One
      // reopened out of it keeps them, as its card hands their place across its own
      // render.
      const now = focused(readAtom);
      if (
        fold &&
        stoodIn &&
        fold.node.contains(stoodIn.node) &&
        !fold.node.open &&
        (!now ||
          now === document.body ||
          currentLocationIn(readAtom, stoodIn.node) ||
          (currentLocationIn(readAtom, fold.node) && now !== fold.summary))
      ) {
        focusDestination(fold.summary, "return");
        passOn(stoodIn.node, fold.summary);
      }
    };
    if (started) void started.committed().then(land);
    else land();
    if (!batch) {
      this.commit();
      invalidate(seatsDrawnAtom);
    }
    return drawn;
  }

  // Whether the seat draws a thread, or holds a reply or the comment box.
  drawsAny() {
    return this.#shown.threads.length > 0 || this.#shown.response;
  }
  commit() {
    this.#committed = this.#model;
    const wanted = new Set(this.#shown.threads.map((thread) => thread.key));
    for (const [key, view] of this.#views) {
      if (!wanted.has(key)) {
        view.dispose();
        this.#views.delete(key);
      }
    }
    this.#connected ||= this.node.isConnected;
  }
  retain(restoreFocus: ReturnType<typeof holdFocus>) {
    this.present(this.#committed);
    restoreFocus?.();
  }
  prune() {
    if (!this.#connected || this.node.isConnected) return false;
    this.#held?.dispose();
    for (const view of this.#views.values()) view.dispose();
    this.#views.clear();
    return true;
  }
}

function seatFor(
  host: Element,
  commands: ThreadCommands,
  response: () => HTMLElement | null,
  repaint: () => Promise<unknown>,
) {
  let seat = seats.get(host);
  if (!seat) {
    seat = new ThreadSeat(host, commands);
    seats.set(host, seat);
    activeSeats.add(seat);
  }
  seat.configure(response, repaint);
  return seat;
}
function seatReading(
  threads: readonly ThreadRecord[],
  surface: string,
  commands: ThreadCommands,
  { agent, ...context }: SeatContext,
  response: unknown,
): SeatReading {
  return Object.freeze({
    ...context,
    threads: Object.freeze(
      threads.map((thread) => threadReading(thread, surface, commands, agent)),
    ),
    surface,
    response: Boolean(response),
  });
}

export function renderThreadSurface(
  host: Element,
  threads: readonly ThreadRecord[],
  commands: ThreadCommands & {
    composition: { outlet: () => Element | null; node: () => HTMLElement };
    repaint: () => Promise<unknown>;
  },
  context: SeatContext,
  response: unknown = null,
) {
  const editor = () =>
    commands.composition.outlet() === host ? commands.composition.node() : null;
  return seatFor(host, commands, editor, commands.repaint).present(
    seatReading(threads, "outlet", commands, context, response),
  );
}

export function clearThreadSurface(host: Element) {
  seats.get(host)?.present(EMPTY);
}
/** Empty every seat but those in `drawn`, which the thread pass draws in this batch. */
export function clearSeatsBut(
  drawn: ReadonlySet<Element> | ReadonlyMap<Element, unknown>,
) {
  for (const seat of activeSeats)
    if (!drawn.has(seat.node) && seat.drawsAny()) seat.present(EMPTY);
}

export function beginThreadSeats() {
  activeBatch = { seats: new Map() };
  return activeBatch;
}
export function commitThreadSeats(batch: SeatBatch) {
  if (activeBatch !== batch) return;
  for (const seat of batch.seats.keys()) seat.commit();
  activeBatch = null;
  for (const seat of activeSeats)
    if (seat.prune()) {
      activeSeats.delete(seat);
      seats.delete(seat.node);
    }
  invalidate(seatsDrawnAtom);
}
export function retainThreadSeats(batch: SeatBatch) {
  if (activeBatch !== batch) return;
  for (const [seat, restoreFocus] of batch.seats) seat.retain(restoreFocus);
  activeBatch = null;
}
