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

   A newly resolved card gives its old room back through foldBlock before moving into
   the disclosure. Its semantic placement and focus change at once; its outgoing pixels
   are inert. Opening the disclosure, undo or refusal ends that fold immediately. HeldNews
   still decides when a passive settlement may move the reader. */
import { setChildren } from "../../dom/dom-children.js";
import { generatedElement } from "../../dom/widget-elements.js";
import { keepsText } from "../../lib/keeps.js";
import { threadKey } from "../../state/thread/model.js";
import { ThreadView, threadReading } from "./thread-card.js";
import { holdFocus } from "../../dom/focus-holds.js";
import { focused, focusDestination, currentLocationIn } from "../../dom/focus.js";
import { readAtom } from "../../base/state-atom.js";
import { HeldNews } from "./held-news.js";
import { landSent } from "./landing.js";
import { repliesTo, saveDisplacedReply } from "./replies.js";
import { threadStateAtom } from "./state.js";
import { passOn } from "../../dom/user-intent.js";
import { foldBlock } from "../../dom/motion.js";
import { agentAtom } from "../../state/semantic-state.js";
import { runtimeAtoms } from "../../state/context.js";
import type { AtomRead } from "../../base/state-atom.js";
import type {
  ThreadCommands,
  ThreadReading,
  ThreadRecord,
  ThreadViewModel,
  ViewOutlets,
} from "./thread-card.js";
import type { ThreadChange } from "./held-news.js";
import type { BoxExtent } from "../../dom/scrolling.js";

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
type SeatFold = {
  node: HTMLDivElement;
  view: ThreadView;
  played: ReturnType<typeof foldBlock>;
};
const seats = new WeakMap<Element, ThreadSeat>();
const activeSeats = new Set<ThreadSeat>();
// No thread a reply is being written in, as for the margin's card, which keeps no
// Resolved disclosure.
const NONE: ReadonlySet<string> = new Set();
const EMPTY: SeatReading = Object.freeze({
  threads: Object.freeze([]),
  response: false,
  ready: false,
  gestured: Object.freeze([]),
  editing: NONE,
});
let activeBatch: SeatBatch | null = null;

class ResolvedThreads {
  node = document.createElement("details");
  summary = document.createElement("summary");
  // The words after the summary's fixed "Resolved · ", each written only as it changes,
  // so a selection in the rest of the line outlives an update.
  #count = new Text();
  #names = new Text();

  constructor(toggled: (open: boolean) => void) {
    this.node.className = "lf-resolved-threads lf-ui";
    this.node.dataset.lfRuntime = ""; // readings/passages.js, leafSurface
    generatedElement(this.node);
    this.node.dataset.lfOffer = "";
    this.summary.className = "lf-resolved-summary lf-disclosure-marker";
    this.summary.append("Resolved · ", this.#count, this.#names);
    // Native disclosure opens at the attribute checkpoint, before paint.
    new MutationObserver(() => {
      toggled(this.node.open);
    }).observe(this.node, { attributeFilter: ["open"] });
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
  #folding: Map<string, SeatFold> = new Map();
  #settled = new Set();
  #place = () => {};
  #model: SeatReading = EMPTY;
  #shown: SeatShowing = EMPTY;
  #committed: SeatReading = EMPTY;
  // A seat holds back news that would move what the reader reads (held-news.js). The
  // margin's floating card is a seat too, so it holds news as a seat in the page's flow
  // does. A thread in the flow that the user is in draws what its news adds at once,
  // as a chat does, since the reading that brings it keeps the control they are on
  // still by scrolling what stands above it up (readings/user-place.js, `holdUserPlace`). Its
  // settlement still waits behind its notice, since resolving or reopening moves the
  // thread between the seat's open threads and its Resolved disclosure, out from under
  // the user. The margin's card keeps its own rule for a user in it (thread-card.js,
  // `newsMoves`).
  #held: HeldNews | null = null;
  #commands;
  #response: () => HTMLElement | null = () => null;
  // Whether the seat has stood in the document, read at a commit or when its owner
  // places it (`claim`). A seat that stood there and left is pruned at the next commit;
  // one drawn but not yet placed is kept for its owner.
  #connected = false;
  // Whether this seat's enclosing surface is visible (for example, a fading margin card
  // yields authored message widgets before its DOM is pruned).
  #visible = true;
  // Where the margin's floating card stands its thread's parts (thread-card.js,
  // `ViewOutlets`); a seat in the page's flow gives none.
  #outlets: ViewOutlets = {};
  // Asks the presenter that drew the seat to draw it again (`configure`), and gives
  // that draw.
  #repaint: () => Promise<unknown> = () => Promise.resolve();

  constructor(node: Element, commands: ThreadCommands) {
    this.node = node;
    this.#commands = commands;
  }
  configure(
    response: () => HTMLElement | null,
    outlets: ViewOutlets,
    repaint: () => Promise<unknown>,
  ) {
    this.#response = response;
    this.#outlets = outlets;
    this.#repaint = repaint;
  }

  setVisible(visible: boolean) {
    if (this.#visible === visible) return;
    this.#visible = visible;
    for (const view of this.#views.values()) view.setVisible(visible);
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
        ? [
            ...[...this.#resolved.node.children].slice(1),
            ...[...this.#folding.values()].map(({ node }) => node),
          ]
        : [];
    this.#model = model;
    // The reading that empties a seat names no surface, and is no baseline for news.
    if (model.surface)
      this.#held ??= new HeldNews(
        this.node,
        (key) => {
          const view = this.#views.get(key);
          if (!view || this.#model.surface === "margin") return view ?? null;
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
    // A thread leaving the seat records any active reply caret and transfer mark
    // before its card retires so the destination surface mounts fresh from `drafts.ts`.
    for (const [key, view] of this.#views)
      if (!wanted.has(key)) {
        saveDisplacedReply(view.node);
        view.retire();
      }
    const settled = shown.threads.filter(
      (thread) =>
        thread.surface !== "margin" &&
        thread.resolved &&
        (!repliesTo(model.editing, thread.key) || this.#settled.has(thread.key)),
    );
    this.#settled = new Set(settled.map(({ key }) => key));
    // The disclosure owns semantic placement immediately. Only the old room stays
    // outside it while folding, inert so no outgoing control remains actionable.
    if (!settled.length) this.#resolved = null;
    else
      this.#resolved ??= new ResolvedThreads((open) => {
        for (const [key, view] of this.#views)
          if (this.#settled.has(key))
            view.setFoldedInto(
              this.#resolved?.node ?? null,
              this.#folding.get(key)?.played?.finished ?? null,
            );
        if (!open || !this.#folding.size) return;
        for (const [key, fold] of this.#folding) this.#stopFold(key, fold);
        this.present(this.#model);
      });
    for (const [key, fold] of this.#folding)
      if (!settled.some((thread) => thread.key === key) || this.#resolved?.node.open)
        this.#stopFold(key, fold);
    const resolved = this.#resolved;
    const departing = settled.filter((thread) => {
      const was = prior.threads.find(({ key }) => key === thread.key);
      return (
        was &&
        !was.resolved &&
        !resolved?.node.open &&
        this.#views.get(thread.key)?.node.parentElement === this.node
      );
    });
    const priorSize = departing.length ? this.node.getBoundingClientRect().height : 0;
    const drawn = shown.threads.map((descriptor) => {
      let view = this.#views.get(descriptor.key);
      if (!view) {
        view = new ThreadView(this.#commands, descriptor);
        view.setVisible(this.#visible);
        this.#views.set(descriptor.key, view);
      }
      const resolved = settled.includes(descriptor);
      view.setOutlets(this.#outlets);
      view.present(descriptor);
      view.setFoldedInto(
        resolved ? (this.#resolved?.node ?? null) : null,
        this.#folding.get(descriptor.key)?.played?.finished ?? null,
      );
      if (departing.includes(descriptor)) {
        view.node.inert = true;
        this.#folding.set(descriptor.key, { node: view.node, view, played: null });
      }
      return { descriptor, view };
    });
    const place = () => {
      const nodes: Node[] = drawn.flatMap(({ descriptor: thread, view }) =>
        !settled.includes(thread) || this.#folding.has(thread.key) ? [view.node] : [],
      );
      if (resolved) {
        resolved.present(
          settled,
          drawn
            .filter(
              ({ descriptor }) =>
                settled.includes(descriptor) && !this.#folding.has(descriptor.key),
            )
            .map(({ view }) => view.node),
        );
        nodes.push(resolved.node);
      }
      setChildren(this.node, foot ? [...nodes, foot] : nodes);
    };
    this.#place = place;
    place();
    // What the seat drew is the baseline its held news reads the next reading against,
    // and a release it drew is shown once its views' draws commit (thread-card.js,
    // `committed`).
    candidate?.commit(Promise.all(drawn.map(({ view }) => view.committed())));
    let immediate = false;
    for (const [key, retirement] of this.#folding) {
      if (retirement.played) continue;
      const played = foldBlock(retirement.node, { container: this.node, priorSize });
      if (!played) {
        this.#folding.delete(key);
        retirement.node.inert = false;
        immediate = true;
        continue;
      }
      retirement.played = played;
      retirement.view.setFoldedInto(resolved?.node ?? null, played.finished);
      played.finished.then(
        () => {
          if (this.#folding.get(key) !== retirement) return;
          this.#folding.delete(key);
          // Only pixels finish here; the model and focus already reached their final
          // state. Place the retained nodes without repainting or taking a new reading
          // position from the outgoing card's temporarily restored intrinsic size.
          played.cancel();
          retirement.node.inert = false;
          this.#place();
        },
        () => {},
      );
    }
    if (immediate) place();
    const fold = this.#resolved;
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
      const foldedThread =
        fold &&
        stoodIn &&
        (fold.node.contains(stoodIn.node) ||
          [...this.#folding.values()].some(({ node }) => node === stoodIn.node))
          ? stoodIn
          : null;
      if (
        fold &&
        foldedThread &&
        !fold.node.open &&
        (!now ||
          now === document.body ||
          currentLocationIn(readAtom, foldedThread.node) ||
          (currentLocationIn(readAtom, fold.node) && now !== fold.summary))
      ) {
        focusDestination(fold.summary, "return");
        passOn(foldedThread.node, fold.summary);
      }
    };
    if (started) void started.committed().then(land);
    else land();
    if (!batch) this.commit();
    return drawn;
  }

  #stopFold(key: string, { node, played }: SeatFold) {
    this.#folding.delete(key);
    node.inert = false;
    played?.cancel();
  }

  commit() {
    this.#committed = this.#model;
    const wanted = new Set(this.#shown.threads.map((thread) => thread.key));
    for (const [key, view] of this.#views) {
      if (wanted.has(key)) view.commit();
      else {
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
    for (const [key, fold] of this.#folding) this.#stopFold(key, fold);
    for (const view of this.#views.values()) view.dispose();
    this.#views.clear();
    return true;
  }
}

function seatFor(
  host: Element,
  commands: ThreadCommands,
  response: () => HTMLElement | null,
  outlets: ViewOutlets,
  repaint: () => Promise<unknown>,
) {
  let seat = seats.get(host);
  if (!seat) {
    seat = new ThreadSeat(host, commands);
    seats.set(host, seat);
    activeSeats.add(seat);
  }
  seat.configure(response, outlets, repaint);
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
  return seatFor(host, commands, editor, {}, commands.repaint).present(
    seatReading(threads, "outlet", commands, context, response),
  );
}

export function clearThreadSurface(host: Element) {
  seats.get(host)?.present(EMPTY);
}

export function renderMarginThread(
  host: HTMLElement,
  thread: ThreadRecord,
  context: SurfaceContext,
  commands: ThreadCommands,
  outlets: ViewOutlets,
  repaint: () => Promise<unknown>,
) {
  return seatFor(host, commands, () => null, outlets, repaint)
    .present(
      seatReading([thread], "margin", commands, { ...context, editing: NONE }, false),
    )
    .filter(({ descriptor }) => descriptor.key === threadKey(thread))
    .map(({ view }) => ({
      transcript: view.transcript,
      settled: () => view.settled(),
      answering: () => view.answering,
      placesEnd: (before: BoxExtent) => view.placesEnd(before),
    }));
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
}
// A seat whose host has left the document, as a margin card's thread does once the
// card draws another, goes at once rather than at the next draw's prune
// (`commitThreadSeats`), so its drawings let go of what they held, a message's widgets
// among them, which the drawing standing in its place takes (messages.js,
// `authoredWinnerAtom`).
export function setThreadSeatVisible(host: Element, visible: boolean) {
  seats.get(host)?.setVisible(visible);
}
export function pruneThreadSeat(host: Element) {
  const seat = seats.get(host);
  if (!seat?.prune()) return;
  activeSeats.delete(seat);
  seats.delete(seat.node);
}
export function retainThreadSeats(batch: SeatBatch) {
  if (activeBatch !== batch) return;
  for (const [seat, restoreFocus] of batch.seats) seat.retain(restoreFocus);
  activeBatch = null;
}
