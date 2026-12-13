/* The page's primary reader of Thread conversations: the one presentation, a
   package's or the floating panel's, that draws each thread in outlets it names
   (records/thread/presentation.js, `attachPresentation`). */
import { Atom } from "/vendor/effect-ui.js";
import { randomId } from "../../base/ids.js";
import { documentRuntimeFor } from "../../base/effect-runtime.js";
import { mountChrome, type ChromeView } from "../../readings/effect-root.js";
import {
  byRenderedOrder,
  renderedUnder,
  shadowHost,
  treesUnder,
  under,
} from "../../lib/shadow-tree.js";
import { ThreadView, threadReading } from "./thread-card.js";
import { messageReading, type MessageReading } from "./messages.js";
import { threadAttention } from "./workflow.js";
import { ALONE, ThreadMessage, type ThreadMessageProps } from "./transcript.js";
import { createReplyView } from "./replies.js";
import { keeps } from "../../lib/keeps.js";
import { generatedElement } from "../../dom/widget-elements.js";
import { elementById } from "../../readings/passages.js";
import {
  THREAD,
  declareThreadParts,
  messageWithId,
  threadPart,
  wholeThread,
} from "./selectors.js";
import { threadRewrites } from "./message-edit.js";
import { orderChildren } from "../../dom/dom-children.js";
import { move } from "../../dom/dom-move.js";
import { growthIsSeen } from "../../dom/geometry.js";
import { drawThreadHead } from "./thread-head.js";
import {
  askedQuestion,
  drawingScopes,
  messageKeysIn,
  nameDrawing,
  threadScopes,
} from "./thread-keys.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { landInThread } from "./landing.js";
import { HeldNews, newsNotice } from "./held-news.js";
import { turns } from "../../state/thread/model.js";
import type { SemanticDocument } from "../../state/semantic-application.js";
import type { ThreadCollection } from "./state.js";
import type { SurfaceContext } from "./inline.js";
import type { ThreadCommands, ThreadOutlets, ThreadRecord } from "./thread-card.js";
import type { ReplyOptions } from "./replies.js";
import type { HeldThread } from "./held-news.js";
import type { ThreadPart } from "./destination.js";
import type { PartOffer } from "./outlets.js";

/* A selected primary reader joins the required thread presentation. It draws complete
   conversations or retained fragments in the outlets its presentation's view draws and
   offers (outlets.js, `PartOffer`); core owns their generated roots,
   editors, exact-version read observation and message widgets (each surface mounts its
   own `Seat` backed by shared `WidgetState`). A thread part is the whole thread, drawn as every surface draws
   one (thread-card.js, `ThreadView`). The floating panel draws that thread's controls
   on its own head line and places its reply box in the row's field (`ThreadOutlets`). Its optional `drawn()` runs once its DOM is
   placed and drawn, a microtask after the paint that places it, before asynchronous
   widget preparation completes, and the thread then reads
   the box its presentation says scrolls it (`ThreadView.settled`). A message part is one
   of its thread's turns (state/thread/model.js, `turns`), the messages a card draws: its root, even
   a reaction, and its spoken messages.
   A later reaction stands as the pressed chip on the message it answers, so naming one
   as a part of its own is refused, as naming a message the thread lacks is. A message
   part offers the user's rewrite of it, and a reply part ↑ to the latest, as a thread
   card does, through the thread's one rewrite owner over the parts this reader draws
   (`threadRewrites`). Layout and disclosure belong to the caller. The thread's reply
   destination is its reply box as the parts stand: a thread's or a reply part's, or the
   one the presentation drawing them declares (selectors.js, `threadPart`), as the
   floating panel declares its field. A message part holds no box of its own and
   declares that one as its reply, so where the reader draws the thread's reply box,
   Enter or `c` on a message part a walk or a rewrite's Save left the user on writes in
   it, as on a card. A reply part takes the presentation's words for its box and its
   own landing of a send (replies.js, `createReplyView`), as a thread part's reply
   outlet does. It stands in a resolved thread too, where a reply reopens the thread,
   as a card's reply row does. The thread
   itself, where a walk or a notice lands the keyboard, is the drawing the presentation
   declares around the parts, as the panel's view is. The notice of what the reader holds back (held-news.js) stands in a
   thread part as a card's does, or where its presentation stands it; among message parts
   it stands at the end of the first part's head, in room every such head keeps for it,
   so news arriving moves none of the head's words. */
export type PrimaryCollection = Pick<ThreadCollection, "phase" | "threads">;
/** What a whole thread drawn in a reader's outlet asks of it: the outlets of thread-card.js
 *  (`ThreadOutlets`), and a call once it is drawn (`drawn`). */
export type ThreadOptions = ThreadOutlets & { drawn?: () => unknown };
/** What the presentation that draws the reader's outlets gives it: what a whole thread or
 *  a reply part it draws in `outlet` asks of the thread (`options`), and the threads the
 *  reader holds, each pass, for a view that draws parts of them (`held`). */
export type PrimaryParts = {
  options?: (
    offer: PartOffer,
    outlet: Element,
    thread: ThreadRecord,
  ) => ThreadOptions | ReplyOptions;
  held?: (collection: PrimaryCollection) => void;
};
type PartNotice = ReturnType<typeof newsNotice>;
type PartBase = {
  node: HTMLDivElement;
  dispose: () => void;
};
type MessagePart = PartBase & {
  kind: "message";
  messageKey: string;
  // The message as the pass that last placed the part read it.
  reading: MessageReading | null;
  present: (
    reading: MessageReading,
    news: HeldThread["news"] | null,
    thread: string,
    question: string | null,
  ) => Promise<void>;
};
type ReplyPart = PartBase & {
  kind: "reply";
  notice: PartNotice;
  reply: ReturnType<typeof createReplyView>;
};
type WholePart = ThreadView & { kind: "thread" };
type RetainedPart = WholePart | MessagePart | ReplyPart;
type PartRequest = { key: string; outlet: Element } & (
  | { kind: "thread"; message: null; options: ThreadOptions }
  | { kind: "reply"; message: null; options: ReplyOptions }
  | { kind: "message"; message: string; options: {} }
);
type Nomination = PartRequest & { identity: string; thread: ThreadRecord };
// A nomination places its part and, for a whole thread, may place the reply row
// separately (thread-card.js, `ThreadOutlets`). Each outlet stands inside the owner,
// reached through slots where it stands in a shadow tree.
const placesOf = (item: PartRequest): [Element, (view: RetainedPart) => Element][] => {
  const places: [Element, (view: RetainedPart) => Element][] = [
    [item.outlet, (view) => view.node],
  ];
  if (item.kind === "thread" && item.options.reply?.outlet)
    places.push([
      item.options.reply.outlet,
      (view) => (view.kind === "thread" ? view.replyOutlet : view.node),
    ]);
  return places;
};
// What a part stands in its places: its own box, and a whole thread's reply box.
const boxesOf = (view: RetainedPart): Element[] =>
  view.kind === "thread" ? [view.node, view.replyOutlet] : [view.node];
// The widgets that messages draw.
const threadWidgets = (descriptors: SemanticDocument["descriptors"]) =>
  [...descriptors.values()]
    .filter((descriptor) => descriptor.document.kind === "thread")
    .map((descriptor) => descriptor.id);
export function createPrimaryReader(
  owner: Element,
  { options: optionsFor = () => ({}), held: heldBy }: PrimaryParts,
  commands: ThreadCommands,
  update: () => Promise<unknown>,
  {
    answersAtOnce = false,
    onFailure = () => {},
  }: { answersAtOnce?: boolean; onFailure?: () => void } = {},
) {
  let active = true;
  // Whether the presentation's own part of the current pass failed: what it was told
  // the reader holds (`held`), what it asks of its parts (`options`), or their paint.
  // The pass that fails cancels the reader, which
  // then says so (`onFailure`), and reads as `failed` until a later pass paints.
  let failing = false;
  let failed = false;
  let generation = 0;
  let pending: AbortController | null = null;
  let selected: Nomination[] = [];
  const views = new Map<string, RetainedPart>();
  const destinations = new Map<string, RetainedPart[]>();
  // The pass a release of held news asks for, which settles once that pass has drawn,
  // before its widgets are prepared, or once it ends without drawing.
  let nextDraw: PromiseWithResolvers<void> | null = null;
  const passDrawn = () => {
    nextDraw?.resolve();
    nextDraw = null;
  };
  const held = new HeldNews(
    owner,
    (key) => {
      const parts = destinations.get(key);
      const last = parts?.at(-1);
      if (!parts || !last) return null;
      const whole = parts.find((part) => part instanceof ThreadView);
      return {
        node: drawingOf(parts) ?? last.node,
        // A presentation that makes room for the agent's answer to the user's last turn
        // itself (`answersAtOnce`) is handed it whatever it moves. A whole thread moves
        // what a card's would (thread-card.js, `newsMoves`).
        newsMoves: (held) =>
          !(answersAtOnce && held.answers) &&
          (whole
            ? whole.newsMoves(held)
            : parts.some(
                (part) =>
                  (held.news.appended ||
                    held.news.settled ||
                    (part.kind === "message" && held.changed.has(part.messageKey)) ||
                    (part.kind === "message" &&
                      held.folds.messages.includes(part.messageKey)) ||
                    Boolean(held.folds.summaries.length)) &&
                  growthIsSeen(part.node),
              )),
      };
    },
    () => {
      const pass = (nextDraw ??= Promise.withResolvers());
      void update()
        .catch(() => {})
        .finally(() => nextDraw === pass && passDrawn());
      return pass.promise;
    },
  );
  let shown = new Map<string, HeldThread>();
  // The thread as a whole where the presentation draws one around its parts, as the
  // floating panel's view is a drawing of the thread its messages are drawn in
  // (selectors.js, `wholeThread`): what a keyboard landing on the thread stands on.
  const drawingOf = (parts: readonly RetainedPart[]) => {
    const first = parts[0];
    if (!first) return null;
    const whole = wholeThread(first.node);
    return whole === first.node ? null : whole;
  };
  // Each thread's rewrites over the message parts of it this reader draws
  // (`threadRewrites`): its messages in the thread's order, and its reply box. A whole
  // thread keeps its own.
  const rewrites = new Map<string, ReturnType<typeof threadRewrites>>();
  const partsOf = <K extends RetainedPart["kind"]>(
    key: string,
    kind: K,
  ): Extract<RetainedPart, { kind: K }>[] => {
    const parts: Extract<RetainedPart, { kind: K }>[] = [];
    for (const item of selected) {
      const view = views.get(item.identity);
      if (item.key === key && view && isKind(view, kind)) parts.push(view);
    }
    return parts;
  };
  const isKind = <K extends RetainedPart["kind"]>(
    view: RetainedPart,
    kind: K,
  ): view is Extract<RetainedPart, { kind: K }> => view.kind === kind;
  // The thread's reply box as the parts drawn stand, in a reply part or where the
  // presentation around them declares it. A message part holds none of its own and
  // declares this one as its reply.
  const replyOf = (key: string) => {
    for (const view of destinations.get(key) ?? []) {
      if (view.kind === "message") continue;
      const input = !view.node.hidden && threadPart(view.node, "reply");
      if (input) return input;
    }
    return null;
  };
  const rewritesOf = (key: string) => {
    let rewrite = rewrites.get(key);
    if (!rewrite) {
      rewrite = threadRewrites({
        messages: () => {
          const order = shown.get(key)?.source.msgs.map((message) => message.key);
          return partsOf(key, "message")
            .toSorted(
              (a, b) =>
                (order?.indexOf(a.messageKey) ?? 0) -
                (order?.indexOf(b.messageKey) ?? 0),
            )
            .flatMap((view) => (view.reading ? [view.reading] : []));
        },
        messageNode: (id) =>
          partsOf(key, "message")
            .find((view) => view.reading?.id === id)
            ?.node.querySelector(messageWithId(id)) ?? null,
        box: () => replyOf(key),
        home: (node) => {
          const home = node?.closest(THREAD);
          if (!home)
            throw new Error("A primary message must stand in its drawn thread");
          return home;
        },
        opening: () => {
          shown.get(key)?.news?.open();
        },
      });
      rewrites.set(key, rewrite);
    }
    return rewrite;
  };
  // The slots each box a part stands reaches its place through, by the box.
  const slotsOf = new Map<Element, HTMLSlotElement[]>();
  // Takes a box out of its place, with the slots it stood in.
  const unplace = (box: Element) => {
    box.remove();
    for (const slot of slotsOf.get(box) ?? []) slot.remove();
    slotsOf.delete(box);
  };
  // The nominations every place of which still stands inside the connected owner: an
  // outlet the view took away since the pass read it draws nothing.
  const standing = (items: readonly Nomination[]) =>
    items.filter((item) =>
      placesOf(item).every(
        ([place]) => owner.isConnected && place.isConnected && under(place, owner),
      ),
    );
  const clear = () => {
    for (const view of views.values()) {
      view.dispose();
      for (const box of boxesOf(view)) unplace(box);
    }
    views.clear();
    destinations.clear();
    rewrites.clear();
  };
  // The pass reads `collection` by `context` (inline.js), whose fields its paint draws
  // by too, and which of its messages' widgets are threads' by the document the pass
  // presents (`descriptors`). It draws each part in the outlet `parts` offers for it, in
  // the order the outlets stand: a whole thread once, where no part of it stands before,
  // and each of its messages, and its reply, once where no whole thread does; an outlet
  // for a thread the reader holds no more, or a message the thread lacks, draws nothing.
  function prepare(
    context: SurfaceContext,
    collection: PrimaryCollection,
    { descriptors }: Pick<SemanticDocument, "descriptors">,
    signal: AbortSignal,
    parts: readonly PartOffer[],
  ) {
    const current = ++generation;
    failing = false;
    pending?.abort();
    const abort = new AbortController();
    pending = abort;
    if (signal.aborted) abort.abort();
    else
      signal.addEventListener("abort", () => abort.abort(), {
        once: true,
        signal: abort.signal,
      });
    const candidate = held.prepare({
      threads: collection.threads.map((thread) =>
        threadReading(thread, "outlet", commands, context.agent),
      ),
      ready: context.ready,
      gestured: context.gestured,
    });
    const byKey = new Map(
      candidate.reading.threads.map((thread) => [thread.key, thread.source]),
    );
    // The presentation's own calls: one that throws fails its part of the pass.
    const presenting = <T>(call: () => T) => {
      try {
        return call();
      } catch (error) {
        failing = true;
        throw error;
      }
    };
    presenting(() =>
      heldBy?.(
        Object.freeze({
          phase: collection.phase,
          threads: Object.freeze([...byKey.values()]),
        }),
      ),
    );
    const nominations: Nomination[] = [];
    // Each outlet by the id its element wears, in the owner's document or in a shadow
    // tree the owner's view attaches to lay its parts out, which the reader reaches
    // through slots (`placesOf`).
    let trees: readonly (Element | ShadowRoot)[] | null = null;
    const outletOf = (id: string) =>
      elementById(id, owner) ??
      (trees ??= treesUnder(owner).slice(1))
        .map((tree) => tree.querySelector(`[id="${CSS.escape(id)}"]`))
        .find((found) => found !== null) ??
      null;
    const placed = byRenderedOrder(
      parts.flatMap((offer) => {
        const outlet = outletOf(offer.outlet);
        return outlet && renderedUnder(outlet, owner) ? [{ offer, outlet }] : [];
      }),
      ({ outlet }) => outlet,
    );
    for (const { offer, outlet } of placed) {
      const thread = byKey.get(offer.thread);
      const message = offer.part === "message" ? offer.message : null;
      if (!thread || (offer.part === "message" && message === null)) continue;
      if (message !== null && !turns(thread).some((item) => item.key === message))
        continue;
      const identity = JSON.stringify([offer.part, offer.thread, message]);
      // A whole thread draws every part of it.
      const covers = (kind: PartRequest["kind"]) => kind === "thread";
      if (
        nominations.some(
          (item) =>
            item.identity === identity ||
            (item.key === offer.thread && (covers(item.kind) || covers(offer.part))),
        )
      )
        continue;
      const options = presenting(() => optionsFor(offer, outlet, thread));
      nominations.push(
        offer.part === "message"
          ? {
              kind: "message",
              key: offer.thread,
              message: message as string,
              outlet,
              options: {},
              identity,
              thread,
            }
          : offer.part === "thread"
            ? {
                kind: "thread",
                key: offer.thread,
                message: null,
                outlet,
                options: options as ThreadOptions,
                identity,
                thread,
              }
            : {
                kind: "reply",
                key: offer.thread,
                message: null,
                outlet,
                options: options as ReplyOptions,
                identity,
                thread,
              },
      );
    }
    if (!active || current !== generation || abort.signal.aborted) return null;
    selected = nominations;
    shown = new Map(candidate.reading.threads.map((thread) => [thread.key, thread]));
    return {
      // Resolves once the reader has drawn, with the widgets of the messages it drew,
      // which the presentation waits for apart from its words (presentation.js).
      paint: async () => {
        const widgets = await paint(context.agent, descriptors, current, () => {
          if (!active || current !== generation || abort.signal.aborted) return;
          candidate.commit();
          for (const item of nominations) {
            if (item.kind !== "thread") continue;
            item.options.drawn?.();
            const view = views.get(item.identity);
            if (view?.kind === "thread") view.settled();
          }
        }).catch((error: unknown) => {
          failing ||= current === generation;
          throw error;
        });
        if (active && current === generation && !abort.signal.aborted) failed = false;
        return widgets;
      },
      current: () => active && current === generation && !abort.signal.aborted,
    };
  }
  const messageSource = (thread: ThreadRecord, key: string) => {
    const message = thread.msgs.find((entry) => entry.key === key);
    if (!message) throw new Error(`Thread ${thread.key} has no message ${key}`);
    return message;
  };
  const messageModel = (thread: ThreadRecord, key: string, agent: string) => {
    const message = messageSource(thread, key);
    return messageReading(message, {
      agent,
      workflows: message.workflows,
      userTurn: threadAttention(thread, agent)?.turn === "user",
    });
  };
  async function paint(
    agent: string,
    descriptors: SemanticDocument["descriptors"],
    current: number,
    drawn: () => void,
  ): Promise<readonly string[]> {
    if (!active || generation !== current) return [];
    selected = standing(selected);
    const wanted = new Set(selected.map((item) => item.identity));
    const keys = new Set(selected.map((item) => item.key));
    for (const key of rewrites.keys()) if (!keys.has(key)) rewrites.delete(key);
    for (const [key, view] of views)
      if (!wanted.has(key)) {
        view.dispose();
        for (const box of boxesOf(view)) unplace(box);
        views.delete(key);
      }
    destinations.clear();
    const children = new Map<Element, Element[]>();
    const place = (parent: Element, node: Element) => {
      const nodes = children.get(parent) ?? [];
      nodes.push(node);
      children.set(parent, nodes);
    };
    const drawing: { item: Nomination; view: RetainedPart; reading: HeldThread }[] = [];
    // The boxes this pass places.
    const placed = new Set<Element>();
    for (const item of selected) {
      const reading = shown.get(item.key);
      if (!reading) throw new Error(`No prepared Thread has key ${item.key}`);
      let view = views.get(item.identity);
      if (!view) {
        if (item.kind === "thread") {
          const whole: WholePart = Object.assign(new ThreadView(commands, reading), {
            kind: "thread",
          } satisfies { kind: "thread" });
          view = whole;
        } else {
          const node = document.createElement("div");
          node.className = "lf-page-thread lf-ring-overlay lf-ui lf-primary-part";
          node.dataset.lfKind = item.kind;
          node.tabIndex = -1;
          node.dataset.lfRuntime = "";
          generatedElement(node);
          node.dataset.lfOffer = "";
          if (item.kind === "message") {
            // A press on a reply's reactions is the user acting in this thread, so
            // what the reader holds of it shows with it, as in a card (thread-card.js).
            // The part's box holds `ThreadMessage` directly, its notice in its head, and
            // names its key scopes as a drawing of the thread (thread-keys.ts).
            const partCommands = {
              ...commands,
              reaction: {
                ...commands.reaction,
                pressed: () => shown.get(item.key)?.news?.open(),
              },
              edit: rewritesOf(item.key).edit,
            };
            let mounted: ChromeView | null = null;
            let propsAtom: Atom.Writable<ThreadMessageProps> | null = null;
            const scopes = threadScopes();
            nameDrawing(node, scopes.thread);
            declareThreadParts(node, {
              reply: () => replyOf(item.key),
              settlement: () => null,
              move: () => null,
              whole: (part) => part,
              controls: () => null,
            });
            const part: MessagePart = {
              kind: "message",
              node,
              messageKey: item.message,
              reading: null,
              present(reading, news, thread, question) {
                this.reading = reading;
                keeps(
                  node,
                  KEY_SCOPE,
                  drawingScopes(`${scopes.thread} ${scopes.messages}`, question),
                );
                const next: ThreadMessageProps = {
                  message: reading,
                  place: ALONE,
                  folded: false,
                  arrived: false,
                  standalone: true,
                  news,
                  asked: null,
                  keys: {
                    ...scopes,
                    of: thread,
                    // Enter on the part writes in the reply its reader draws for the
                    // thread, where it draws one.
                    replies: (destinations.get(item.key) ?? []).some(
                      (part) => part.kind !== "message",
                    ),
                  },
                  commands: partCommands,
                };
                if (mounted && propsAtom) {
                  documentRuntimeFor(node.ownerDocument).registry.set(propsAtom, next);
                  return mounted.committed();
                }
                propsAtom = Atom.make(next);
                mounted = mountChrome(ThreadMessage, node, propsAtom, {
                  onEmit: (event) => {
                    if (event._tag === "RequestedReply")
                      landInThread(replyOf(item.key));
                  },
                });
                return Promise.resolve();
              },
              dispose() {
                this.reading = null;
                mounted?.close();
                mounted = null;
                propsAtom = null;
              },
            };
            view = part;
          } else {
            const notice = newsNotice();
            notice.node.classList.add("lf-primary-news");
            let joined = false;
            // What the box reads, when it holds its sends and how a send lands are the
            // presentation's (replies.js, `createReplyView`), given with its nomination.
            const reply = createReplyView(item.key, commands.reply, {
              ...item.options,
              onChange: () => {
                if (joined) void update().catch(() => {});
              },
              editLast: rewritesOf(item.key).editLast,
            });
            joined = true;
            node.append(reply.node);
            view = { kind: "reply", node, notice, reply, dispose: reply.dispose };
          }
        }
        views.set(item.identity, view);
      }
      // A native slot keeps the canonical conversation and its authored widgets in
      // the document's stylesheet scope, including html/body state conditions.
      // The package's shadow tree owns only their physical layout. No copied style
      // sheet or second renderer is needed for arbitrary nested package widgets.
      for (const [outlet, boxOf] of placesOf(item)) {
        const box = boxOf(view);
        placed.add(box);
        const slots = slotsOf.get(box) ?? [];
        slotsOf.set(box, slots);
        let destination = outlet;
        let previous = null;
        let depth = 0;
        for (let host; (host = shadowHost(destination.getRootNode()));) {
          let slot = slots[depth];
          if (!slot) {
            slot = document.createElement("slot");
            slot.name = "lf-thread-part-" + randomId();
            slots.push(slot);
          }
          keeps(slot, "slot", previous?.name ?? null);
          place(destination, slot);
          previous = slot;
          destination = host;
          depth++;
        }
        for (const slot of slots.splice(depth)) slot.remove();
        keeps(box, "slot", previous?.name ?? null);
        place(destination, box);
      }
      const parts = destinations.get(item.key) ?? [];
      parts.push(view);
      destinations.set(item.key, parts);
      drawing.push({ item, view, reading });
    }
    for (const [parent, nodes] of children) orderChildren(parent, nodes);
    // A box its part stands in no place now, as a reply its reader no longer
    // stands apart, leaves.
    for (const view of views.values())
      for (const box of boxesOf(view)) if (!placed.has(box)) unplace(box);
    // Each part draws where it now stands, so the scroller extent `present` keeps for
    // `#fitAnswer` (thread-card.js) is read in place.
    const draws: Promise<unknown>[] = [];
    for (const { item, view, reading } of drawing) {
      if (view.kind === "thread") {
        if (item.kind === "thread") {
          // Only what a nomination may ask of its thread (extending-leaf.md), so
          // nothing else it passed reaches the view, as a margin card's own head line
          // would move the package's element into the thread (thread-card.js,
          // `CardOutlets`).
          const {
            [drawThreadHead]: drawHead,
            [messageKeysIn]: keysIn,
            reply,
            quote,
            scroller,
            landing,
          } = item.options;
          view.setOutlets({
            ...(drawHead && { [drawThreadHead]: drawHead }),
            ...(keysIn && { [messageKeysIn]: keysIn }),
            ...(reply && { reply }),
            ...(quote && { quote }),
            ...(scroller && { scroller }),
            ...(landing && { landing }),
          });
        }
        view.present(reading);
        draws.push(view.committed());
      } else {
        keeps(view.node, "data-lf-thread", item.thread.id);
        keeps(view.node, "data-lf-attempt", item.thread.root.attempt ?? null);
        const news = shown.get(item.key)?.news;
        const first =
          selected.find((part) => part.key === item.key && part.kind === "message") ??
          selected.find((part) => part.key === item.key);
        const notice = first === item ? (news ?? null) : null;
        if (view.kind === "message") {
          draws.push(
            view.present(
              messageModel(item.thread, view.messageKey, agent),
              notice,
              item.thread.id,
              askedQuestion(item.thread),
            ),
          );
          rewrites.get(item.key)?.drawn();
        } else if (notice) {
          view.notice.set(notice);
          if (view.notice.node.parentNode !== view.node)
            move(view.node, view.notice.node, null);
        } else view.notice.node.remove();
      }
    }
    // What the reader drew is on screen once its views' draws have committed
    // (transcript.js): it becomes the held-news baseline and its presentation can land
    // it before the next frame. Widget preparation is separate readiness, which the
    // presentation waits for once every surface has drawn, so it postpones neither
    // these words nor what the page's seats draw.
    await Promise.all(draws);
    drawn();
    passDrawn();
    // Which widgets the presentation waits for is read once: a widget arriving is no
    // change to what the reader drew. Look up inside `owner` so a second copy mounted
    // earlier on the page never hides this reader's own copy.
    return threadWidgets(descriptors).filter((id) =>
      renderedUnder(elementById(id, owner), owner),
    );
  }
  // A message drawn as no row of its own, as a later reaction or a step of the agent's
  // work, is reached at its thread (focus.js, `threadFocusDestination`).
  const destination = (
    key: string,
    {
      message = null,
      part = null,
    }: { message?: string | null; part?: ThreadPart } = {},
  ) => {
    const parts = destinations.get(key) ?? [];
    if (message) {
      const id = shown.get(key)?.source.msgs.find((item) => item.key === message)?.id;
      if (!id) return null;
      for (const view of parts) {
        const node = view.node.querySelector(messageWithId(id));
        if (node) return node;
      }
    }
    const first = parts[0]?.node ?? null;
    if (message || part === "thread")
      return (parts.length && drawingOf(parts)) || first;
    return replyOf(key) || first;
  };
  return Object.freeze({
    owner,
    update,
    release: () => held.release(),
    prepare,
    destination,
    ownsDestination: (node: Element) =>
      [...views.values()].some((view) =>
        boxesOf(view).some((box) => under(node, box)),
      ) ||
      [...destinations.keys()].some((key) => replyOf(key) === node) ||
      [...destinations.values()].some((parts) => drawingOf(parts) === node),
    cancel() {
      ++generation;
      pending?.abort();
      clear();
      held.release();
      if (failing) {
        failing = false;
        failed = true;
        onFailure();
      }
    },
    get failed() {
      return failed;
    },
    unregister() {
      active = false;
      ++generation;
      pending?.abort();
      clear();
      held.dispose();
    },
  });
}
