/* The page's primary reader of Thread conversations: the one presentation, a
   package's or the floating panel's, that draws parts of threads in outlets it names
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
import { messageReading } from "./messages.js";
import { threadAttention } from "./workflow.js";
import { ALONE, ThreadMessage, type ThreadMessageProps } from "./transcript.js";
import { createReplyView } from "./replies.js";
import { keeps } from "../../lib/keeps.js";
import { generatedElement } from "../../dom/widget-elements.js";
import { elementById } from "../../readings/passages.js";
import {
  THREAD,
  declareThreadParts,
  drawnThreadsWithId,
  messageWithId,
  threadPart,
  wholeThread,
} from "./selectors.js";
import { threadReplyInput } from "./focus.js";
import { threadRewrites } from "./message-edit.js";
import { orderChildren } from "../../dom/dom-children.js";
import {
  askedQuestion,
  drawingScopes,
  nameDrawing,
  threadScopes,
} from "./thread-keys.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { landInThread } from "./landing.js";
import { showHeld } from "./held-news.js";
import { turns } from "../../state/thread/model.js";
import type { SemanticDocument } from "../../state/semantic-application.js";
import type { ThreadCollection } from "./state.js";
import type { SurfaceContext } from "./inline.js";
import type { ThreadCommands, ThreadRecord } from "./thread-card.js";
import type { ThreadPart } from "./destination.js";
import type { PartOffer } from "./outlets.js";

/* A selected primary reader joins the required thread presentation. It draws retained
   fragments of threads in the outlets its presentation's view draws and offers
   (outlets.js, `PartOffer`); core owns their generated roots, editors, exact-version
   read observation and message widgets (each surface mounts its own `Seat` backed by
   shared `WidgetState`). A whole thread is no part of the reader's: the presentation's
   view draws it as every surface draws one, a thread card (card.ts), as a package's
   `ThreadPart` and the floating panel's view do, and the reader finds that card where a
   route asks for the thread (`destination`). A message part is one of its thread's turns
   (state/thread/model.js, `turns`), the messages a card draws: its root, even a
   reaction, and its spoken messages.
   A later reaction stands as the pressed chip on the message it answers, so naming one
   as a part of its own is refused, as naming a message the thread lacks is. A message
   part offers the user's rewrite of it, and a reply part ↑ to the latest, as a thread
   card does, through the thread's one rewrite owner over the parts this reader draws
   (`threadRewrites`). Layout and disclosure belong to the caller. The thread's reply
   destination is its reply box as the parts stand: a reply part's, or the one the
   presentation drawing them declares (selectors.js, `threadPart`), as the floating panel
   declares its field. A message part holds no box of its own and declares that one as
   its reply, so where the reader draws the thread's reply box, Enter or `c` on a message
   part a walk or a rewrite's Save left the user on writes in it, as on a card. A reply
   part takes the presentation's words for its box and its own landing of a send
   (replies.js, `createReplyView`). It stands in a resolved thread too, where a reply
   reopens the thread, as a card's reply row does. Parts draw each reading as it
   stands: holding back news is a card's (held-news.js), and the reader's place across
   it is the root's (readings/user-place.js). */
export type PrimaryCollection = Pick<ThreadCollection, "phase" | "threads">;
/** What the presentation that draws the reader's outlets gives it: the threads the
 *  reader holds, each pass, for a view that draws parts of them (`held`). */
export type PrimaryParts = {
  held?: (collection: PrimaryCollection) => void;
};
type MessagePart = {
  kind: "message";
  node: HTMLDivElement;
  dispose: () => void;
  messageKey: string;
  // The message as the pass that last placed the part read it.
  reading: ReturnType<typeof messageReading> | null;
  present: (
    reading: ReturnType<typeof messageReading>,
    thread: string,
    question: string | null,
  ) => Promise<void>;
};
type ReplyPart = {
  kind: "reply";
  node: HTMLDivElement;
  dispose: () => void;
  reply: ReturnType<typeof createReplyView>;
};
type RetainedPart = MessagePart | ReplyPart;
type PartRequest = { key: string; outlet: Element } & (
  | { kind: "reply"; message: null }
  | { kind: "message"; message: string }
);
type Nomination = PartRequest & { identity: string; thread: ThreadRecord };
// The widgets that messages draw.
const threadWidgets = (descriptors: SemanticDocument["descriptors"]) =>
  [...descriptors.values()]
    .filter((descriptor) => descriptor.document.kind === "thread")
    .map((descriptor) => descriptor.id);
export function createPrimaryReader(
  owner: Element,
  { held: heldBy }: PrimaryParts,
  commands: ThreadCommands,
  update: () => Promise<unknown>,
  { onFailure = () => {} }: { onFailure?: () => void } = {},
) {
  let active = true;
  // Whether the presentation's own part of the current pass failed: what it was told
  // the reader holds (`held`), what it asks of a whole thread (`wholeThread`), or their
  // paint.
  // The pass that fails cancels the reader, which
  // then says so (`onFailure`), and reads as `failed` until a later pass paints.
  let failing = false;
  let failed = false;
  let generation = 0;
  let pending: AbortController | null = null;
  let selected: Nomination[] = [];
  const views = new Map<string, RetainedPart>();
  const destinations = new Map<string, RetainedPart[]>();
  // Each thread the reader holds, by its key, as the pass that last placed parts read it.
  let records = new Map<string, ThreadRecord>();
  // Each thread's rewrites over the message parts of it this reader draws
  // (`threadRewrites`): its messages in the thread's order, and its reply box.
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
          const order = records.get(key)?.msgs.map((message) => message.key);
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
        opening: () => {},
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
    items.filter(
      ({ outlet }) => owner.isConnected && outlet.isConnected && under(outlet, owner),
    );
  const clear = () => {
    for (const view of views.values()) {
      view.dispose();
      unplace(view.node);
    }
    views.clear();
    destinations.clear();
    rewrites.clear();
  };
  // The pass reads `collection` by `context` (inline.js), whose fields its paint draws
  // by too, and which of its messages' widgets are threads' by the document the pass
  // presents (`descriptors`). It draws each part in the outlet `parts` offers for it, in
  // the order the outlets stand, each of a thread's messages and its reply once; an
  // outlet for a thread the reader holds no more, or a message the thread lacks, draws
  // nothing.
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
    const byKey = new Map(collection.threads.map((thread) => [thread.key, thread]));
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
    // through slots (`paint`).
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
      if (nominations.some((item) => item.identity === identity)) continue;
      const key = offer.thread;
      nominations.push(
        message !== null
          ? { kind: "message", key, message, outlet, identity, thread }
          : { kind: "reply", key, message: null, outlet, identity, thread },
      );
    }
    if (!active || current !== generation || abort.signal.aborted) return null;
    selected = nominations;
    records = byKey;
    return {
      // Resolves once the reader has drawn, with the widgets of the messages it drew,
      // which the presentation waits for apart from its words (presentation.js).
      paint: async () => {
        const widgets = await paint(context.agent, descriptors, current).catch(
          (error: unknown) => {
            failing ||= current === generation;
            throw error;
          },
        );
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
  ): Promise<readonly string[]> {
    if (!active || generation !== current) return [];
    selected = standing(selected);
    const wanted = new Set(selected.map((item) => item.identity));
    const keys = new Set(selected.map((item) => item.key));
    for (const key of rewrites.keys()) if (!keys.has(key)) rewrites.delete(key);
    for (const [key, view] of views)
      if (!wanted.has(key)) {
        view.dispose();
        unplace(view.node);
        views.delete(key);
      }
    destinations.clear();
    const children = new Map<Element, Element[]>();
    const place = (parent: Element, node: Element) => {
      const nodes = children.get(parent) ?? [];
      nodes.push(node);
      children.set(parent, nodes);
    };
    const drawing: { item: Nomination; view: RetainedPart }[] = [];
    for (const item of selected) {
      let view = views.get(item.identity);
      if (!view) {
        const node = document.createElement("div");
        node.className = "lf-page-thread lf-ring-overlay lf-ui lf-primary-part";
        node.dataset.lfKind = item.kind;
        node.tabIndex = -1;
        node.dataset.lfRuntime = "";
        generatedElement(node);
        node.dataset.lfOffer = "";
        if (item.kind === "message") {
          // The part's box holds `ThreadMessage` directly, and names its key scopes as a
          // drawing of the thread (thread-keys.ts).
          const partCommands = {
            ...commands,
            reaction: { ...commands.reaction, pressed: () => {} },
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
            present(reading, thread, question) {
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
                  if (event._tag === "RequestedReply") landInThread(replyOf(item.key));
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
          let joined = false;
          // What the box reads, when it holds its sends and how a send lands are the
          // presentation's (replies.js, `createReplyView`).
          const reply = createReplyView(item.key, commands.reply, {
            onChange: () => {
              if (joined) void update().catch(() => {});
            },
            editLast: rewritesOf(item.key).editLast,
          });
          joined = true;
          node.append(reply.node);
          view = { kind: "reply", node, reply, dispose: reply.dispose };
        }
        views.set(item.identity, view);
      }
      // A native slot keeps the canonical conversation and its authored widgets in
      // the document's stylesheet scope, including html/body state conditions.
      // The package's shadow tree owns only their physical layout. No copied style
      // sheet or second renderer is needed for arbitrary nested package widgets.
      const box = view.node;
      const slots = slotsOf.get(box) ?? [];
      slotsOf.set(box, slots);
      let destination = item.outlet;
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
      const parts = destinations.get(item.key) ?? [];
      parts.push(view);
      destinations.set(item.key, parts);
      drawing.push({ item, view });
    }
    for (const [parent, nodes] of children) orderChildren(parent, nodes);
    // Each part draws where it now stands.
    const draws: Promise<unknown>[] = [];
    for (const { item, view } of drawing) {
      keeps(view.node, "data-lf-thread", item.thread.id);
      keeps(view.node, "data-lf-attempt", item.thread.root.attempt ?? null);
      if (view.kind !== "message") continue;
      draws.push(
        view.present(
          messageModel(item.thread, view.messageKey, agent),
          item.thread.id,
          askedQuestion(item.thread),
        ),
      );
      rewrites.get(item.key)?.drawn();
    }
    // What the reader drew is on screen once its views' draws have committed
    // (transcript.js). Widget preparation is separate readiness, which the presentation
    // waits for once every surface has drawn, so it postpones neither these words nor
    // what the page's seats draw.
    await Promise.all(draws);
    // Which widgets the presentation waits for is read once: a widget arriving is no
    // change to what the reader drew. Look up inside `owner` so a second copy mounted
    // earlier on the page never hides this reader's own copy.
    return threadWidgets(descriptors).filter((id) =>
      renderedUnder(elementById(id, owner), owner),
    );
  }
  // The card the presentation's view draws for the thread `key` names, as a package's
  // `ThreadPart` or the floating panel's view does (card.ts), in the owner's document or
  // a shadow tree its view lays parts out in.
  const partNodes = () =>
    new Set<Element>([...views.values()].map((view) => view.node));
  const cardOf = (key: string) => {
    const id = records.get(key)?.id;
    if (!id) return null;
    const parts = partNodes();
    for (const tree of treesUnder(owner))
      for (const node of drawnThreadsWithId(tree, id))
        if (!parts.has(node) && renderedUnder(node, owner)) return node;
    return null;
  };
  const cards = () => {
    const parts = partNodes();
    return treesUnder(owner).flatMap((tree) =>
      [...tree.querySelectorAll(".lf-page-thread[data-lf-thread]")].filter(
        (node) => !parts.has(node),
      ),
    );
  };
  // Where a route lands in the thread `key` names: the message `message` names, the
  // thread, or its reply box, in the card the presentation draws for it, else among the
  // parts the reader draws. A message drawn as no row of its own, as a later reaction or
  // a step of the agent's work, is reached at its thread (focus.js,
  // `threadFocusDestination`).
  const destination = (
    key: string,
    {
      message = null,
      part = null,
    }: { message?: string | null; part?: ThreadPart } = {},
  ) => {
    const id = message
      ? records.get(key)?.msgs.find((item) => item.key === message)?.id
      : null;
    if (message && !id) return null;
    const card = cardOf(key);
    if (card) {
      const node = id ? card.querySelector(messageWithId(id)) : null;
      if (node) return node;
      if (message || part === "thread") return wholeThread(card);
      return threadReplyInput(card) ?? wholeThread(card);
    }
    const parts = destinations.get(key) ?? [];
    if (id)
      for (const view of parts) {
        const node = view.node.querySelector(messageWithId(id));
        if (node) return node;
      }
    const first = parts[0]?.node ?? null;
    if (message || part === "thread") return first;
    return replyOf(key) || first;
  };
  return Object.freeze({
    owner,
    update,
    // Shows what the cards the presentation draws hold (held-news.js, `showHeld`).
    release: () => {
      for (const card of cards()) {
        const id = card.getAttribute("data-lf-thread");
        if (id) showHeld(id);
      }
    },
    prepare,
    destination,
    // A node a route may land on: inside a part the reader draws or a card the
    // presentation draws, or a card's thread whole or reply box standing apart from it,
    // as the floating panel's view and field are.
    ownsDestination: (node: Element) =>
      [...views.values()].some((view) => under(node, view.node)) ||
      [...destinations.keys()].some((key) => replyOf(key) === node) ||
      cards().some(
        (card) =>
          under(node, card) ||
          wholeThread(card) === node ||
          threadPart(card, "reply") === node,
      ),
    cancel() {
      ++generation;
      pending?.abort();
      clear();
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
    },
  });
}
