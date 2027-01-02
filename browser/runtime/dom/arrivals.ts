/* Elements of one kind, held while they stand in the page, and the stages they stand in.

   Some of the runtime's paint belongs to an element for as long as it stands, whoever
   put it there: an external link's mark, and the scrollable block that is a reading
   region. What produces those elements is open-ended (the served document, a
   revision patched in, a thread's message, any widget's render), so no list of
   producers can call each owner. `watchArrivals(selector, attributes, { arrive, leave })`
   watches for them instead:

   - `arrive(el)` runs for each match present when the watch starts and each one added
     since, however deep in what was added, shadow stages included. It runs again when
     a watched attribute changes, and when the nodes beside the element change: its own
     children, or a sibling added or removed next to it. That is where an owner's paint
     stands, so a render that keeps the element and drops the paint hands the element
     back to be painted again. `arrive` is therefore idempotent, and cheap for an
     element whose paint still stands.
   - `leave(el)` runs once for an element that has arrived and no longer stands or
     matches. Mutation records describe intermediate moves: an element removed and added
     back in one batch has not left, so leaving is decided once the batch is read, from
     where the element stands then.

   An element's connection lifetime is one such watch over the elements a subscription
   stands on, which can be any element: `watchOwner(owner, {connect, disconnect})`
   connects while the owner stands and disconnects once a batch shows it gone, so a
   move within one batch keeps it. A new owner connects at once (`offer`), which first
   reads the mutations already made as a batch, and a batch decides its departures
   before its arrivals, so whatever left before an owner connects has released first: a
   revision evicts a replaced widget before its replacement connects, and a
   registration only one element may hold passes from one to the other. A connection
   also ends the batch, so an element removed before it and put back after it leaves
   and returns.
   The runtime's own subscriptions (data, projections, widget controllers, the layer
   stack's layers) hold it directly, or through `whileConnected` for a resource. A
   widget's own work lives as long as Leaf's view draws the widget, in its component's
   scope, so `/runtime/leaf.js` exports only `frameFor`, for scheduled paints.

   An owner stands wherever it is connected, in any shadow tree. The platform has no
   event for an element leaving a tree, and a MutationObserver hears only the tree it
   observes, so as an owner is registered and as it arrives, the owner watch enrolls
   each shadow tree between it and the document that isn't already a stage
   (`hearAround`), such as a web component's own root. A removal in that tree, or of a
   host between it and the document, is then heard, and the walk down from a record
   enters a closed one as it enters a stage. A tree stays enrolled after its owners
   leave, which costs only the records made in it.

   For the other watches, present means in the document, the page and the chrome
   alike, or in a declared shadow stage whose host is connected. No observer
   crosses a shadow boundary on its own, so shadow-root.js, the
   one door a stage is built through, hands each one it fills to `watchArrivalsIn`. A
   record names the node it moved, and what that node holds is found by walking down
   from it, through open roots, stages among them; a closed root is entered only once
   the owner watch enrolls it (`hearAround`). So a
   stage inside a page script's or a package's own closed root is heard only by records
   of its own, and moving that root's host neither arrives nor leaves what the stage
   holds. No scroll or scroll end crosses a shadow boundary either, so this module hears
   the document's and every stage's, and those of any other tree a module enrolls
   (`hearScrollsIn`), as the margin enrolls its targets' trees and an armed Go-to map its
   members'. A protocol event dispatched without the options that carry it to Leaf's
   listeners is lost the same way, in silence, so the document and each stage report one
   (`reportUnheardIn`).

   The runtime's own write of a box's scroll offset (`setScroll`) is heard as it is
   made. Any other script's write, a package's, a page's or another vendor's
   component's, is heard as the browser tells the page of it: by a `scroll` event at the
   next rendering update, with the `scrollend` of an instant write in the same update.
   The event says that a box moved, not that a script moved it, so the box is the
   browser's from that event to its `scrollend` (`browserScrolls`), and nothing waits for
   such a write to be drawn (`scrollDrawn`). The event for a write made in a frame
   callback or a resize delivery comes after that frame has painted, so the mark on the
   edge the box's content has passed (reach.js) shows a frame late. The maintainer chose
   that frame over wrapping the browser's scroll calls for every script. In a shadow
   tree nobody enrolled, whose events this module doesn't hear, another script's write
   goes unheard.

   This module is the stages' one registry (`liveStages`), held weakly: a stage outlives
   its widget only as garbage. A stage built while its host was detached arrives with the
   host. */
import { isShadowRoot, shadowHost } from "../shared/shadow-host.js";
import {
  isElement,
  openRoot,
  renderedParent,
  treesUnder,
} from "../shared/shadow-tree.js";
import { cancelRender, nextFrame, nextRender } from "../lib/frame-pass.js";
import { fromEnd, scrollMoves } from "../shared/scroll-range.js";
import { WEBKIT } from "../shared/webkit.js";
import { HOLD, LAYOUT } from "../shared/widget-events.js";
import { reportFailure } from "../lib/failure.js";

/** The elements a watch holds: whether `is` one, every one `within` a tree, the ones a
 * tree holds as the watch starts hearing it (`enrolled`), whether one `stands` in the
 * page, and whether a shadow tree the walk down from a record reaches `holds` any. */
type Kind = {
  is: (el: Element) => boolean;
  within: (root: Element | ShadowRoot) => Iterable<Element>;
  enrolled: (root: Element | ShadowRoot) => Iterable<Element>;
  stands: (el: Element) => boolean;
  holds: (tree: ShadowRoot) => boolean;
};
type ArrivalWatch = {
  kind: Kind;
  attributes: string[];
  observer: MutationObserver;
  offerMany: (elements: Iterable<Element>) => void;
  // Read the mutations already made, then decide `el` at once (the header).
  offer: (el: Element) => void;
};
type Connection = { connect(): void; disconnect(): void };
const watches = new Set<ArrivalWatch>();
const stageRefs = new Set<WeakRef<ShadowRoot>>();
// Each stage by its host, closed ones included, which no host answers through
// `shadowRoot`.
const hostStages = new WeakMap<Element, ShadowRoot>();
export const stageOf = (host: Element) => hostStages.get(host) ?? null;
// Each tree the owner watch enrolled around an owner (`hearAround`), by its host.
const heardRoots = new WeakMap<Element, ShadowRoot>();
const owners = new WeakMap<Element, Set<Connection>>();
let ownerWatch: ArrivalWatch | undefined;

function notifyOwners(element: Element, method: keyof Connection) {
  for (const subscription of owners.get(element) ?? []) {
    try {
      subscription[method]();
    } catch (error) {
      // A failed owner reports through the window's error channel while the
      // remaining owners in this arrival batch still receive their transition.
      queueMicrotask(() => {
        throw error;
      });
    }
  }
}
// The one watch every owner shares, made on first use. It is made here, not in the
// first owner's call, whose scope its callbacks would otherwise keep alive, and held
// before it reads the page, since an owner it finds there enrolls trees in it.
function owned() {
  if (!ownerWatch) {
    ownerWatch = watchKind(ownerKind, [], {
      arrive: (element) => {
        // An owner whose watches have all stopped enrolls nothing as it moves.
        if (owners.get(element)?.size) hearAround(element);
        notifyOwners(element, "connect");
      },
      leave: (element) => notifyOwners(element, "disconnect"),
    });
    enrollPage(ownerWatch);
  }
  return ownerWatch;
}
// Enroll in the owner watch each shadow tree between `owner` and the document that
// neither a stage nor an earlier owner has enrolled (the header).
function hearAround(owner: Element) {
  for (
    let root = owner.getRootNode();
    isShadowRoot(root);
    root = root.host.getRootNode()
  ) {
    const { host } = root;
    if (hostStages.get(host) === root || heardRoots.get(host) === root) continue;
    heardRoots.set(host, root);
    enroll(owned(), root);
  }
}

// Independent subscriptions share their element's connection lifetime. The arrival
// batch decides whether it actually left, so an in-document move retains them.
export function watchOwner(owner: Element, lifecycle: Partial<Connection>) {
  let connected = false;
  const subscriptions = owners.get(owner) ?? new Set();
  owners.set(owner, subscriptions);
  const subscription = {
    connect() {
      if (connected || !owner.isConnected) return;
      connected = true;
      try {
        lifecycle.connect?.();
      } catch (error) {
        stop();
        throw error;
      }
    },
    disconnect() {
      if (!connected) return;
      connected = false;
      lifecycle.disconnect?.();
    },
  };
  const stop = () => {
    subscriptions.delete(subscription);
    subscription.disconnect();
  };
  const watch = owned();
  // The trees around the owner are heard from now, so an owner in a shadow tree whose
  // host is yet to be placed arrives with the host.
  hearAround(owner);
  // A synchronous connection can begin and end before the first arrival batch.
  // Offer the owner before setup so that batch still knows its resources must leave.
  if (owner.isConnected) watch.offer(owner);
  subscriptions.add(subscription);
  subscription.connect();
  return stop;
}

/** Start mechanical resources for each connection, abort their listeners and run
 * the optional returned cleanup when the owner leaves. Register once: moves within
 * an arrival batch retain the same scope, and the returned stop retires it. */
export function whileConnected(
  owner: Element,
  start: (signal: AbortSignal) => (() => void) | void,
) {
  let disconnect = () => {};
  return watchOwner(owner, {
    connect() {
      const controller = new AbortController();
      let cleanup: (() => void) | void;
      // Install disposal before setup, so a failed start releases its signal too.
      disconnect = () => {
        controller.abort();
        cleanup?.();
      };
      cleanup = start(controller.signal);
    },
    disconnect() {
      disconnect();
    },
  });
}

// The owner of each paint `frameFor` has queued and not yet run, by its callback's id.
const askedPaints = new Map<number, Element>();
/** The owners of the paints `frameFor` has queued and not yet run, each once. A reader
 * outside the page whose wait for the rendering to settle ran out names them, as the
 * widgets still asking for a paint. */
export const paintsAsked = () => [...new Set(askedPaints.values())];

/** One coalesced nextRender callback while the owner stands. A departure cancels
 * pending work; the callback also checks connection before the arrival batch runs.
 * A return permits fresh scheduling, without replaying the cancelled callback. */
export function frameFor(owner: Element, run: () => void) {
  let frame = 0;
  watchOwner(owner, {
    disconnect() {
      cancelRender(frame);
      askedPaints.delete(frame);
      frame = 0;
    },
  });
  return () => {
    if (frame || !owner.isConnected) return;
    frame = nextRender(() => {
      askedPaints.delete(frame);
      frame = 0;
      if (owner.isConnected) run();
    });
    askedPaints.set(frame, owner);
  };
}

export function liveStages() {
  const live = [];
  for (const ref of stageRefs) {
    const root = ref.deref();
    if (root) live.push(root);
    else stageRefs.delete(ref);
  }
  return live;
}

export const isStage = (root: Node): root is ShadowRoot => {
  const host = shadowHost(root);
  return host !== null && hostStages.get(host) === root;
};

const staged = (el: Element) => {
  const root = el.getRootNode();
  return root === document || (isStage(root) && root.host.isConnected);
};

// An owner (`watchOwner`) can be any element, so finding the owners in what a mutation
// added visits every element there, and offers only the owners. It stands wherever it
// is connected, so every tree the walk reaches holds owners. A tree the watch starts
// hearing holds no owner it must find: each owner is offered as it registers, after
// enrolling the trees around it, so the first owner's registration, often the first
// input on a page, doesn't walk every element of the page.
const ownerKind: Kind = {
  is: (el) => owners.has(el),
  *within(root) {
    for (const el of root.querySelectorAll("*")) if (owners.has(el)) yield el;
  },
  enrolled: () => [],
  stands: (el) => el.isConnected,
  holds: () => true,
};

// Every match in what a record names, the trees inside it included, found from the
// node down (`treesUnder`), so a record costs what it names rather than the trees the
// page holds. The walk passes through every tree this module can see, including open
// roots that are no stage, since a stage can stand inside one; the node's own tree and
// those the kind `holds` hold matches. A closed root is seen only once it is enrolled
// around an owner (`hearAround`), so a stage behind one that isn't is heard only by
// records of its own.
function* matching(node: Node | null, kind: Kind): Generator<Element> {
  if (!isElement(node)) return;
  if (kind.is(node)) yield node;
  for (const tree of treesUnder(node, seenRoot))
    if (tree === node || (isShadowRoot(tree) && kind.holds(tree)))
      yield* kind.within(tree);
}
// The tree a host holds that this module can see: its open root, or its closed stage
// or enrolled tree.
const seenRoot = (host: Element) =>
  openRoot(host) ?? hostStages.get(host) ?? heardRoots.get(host) ?? null;

export function watchArrivals(
  selector: string,
  attributes: string[],
  watcher: Watcher,
) {
  enrollPage(
    watchKind(
      {
        is: (el) => el.matches(selector),
        within: (root) => root.querySelectorAll(selector),
        enrolled: (root) => root.querySelectorAll(selector),
        stands: staged,
        holds: isStage,
      },
      attributes,
      watcher,
    ),
  );
}

type Watcher = {
  arrive: (element: Element) => void;
  leave: (element: Element) => void;
};
function watchKind(
  kind: Kind,
  attributes: string[],
  { arrive, leave }: Watcher,
): ArrivalWatch {
  const arrived = new WeakSet();
  // Every departure a batch shows is decided before any arrival in it.
  const offerMany = (elements: Iterable<Element>) => {
    const present = [];
    for (const el of elements) {
      if (kind.stands(el) && kind.is(el)) present.push(el);
      else if (arrived.delete(el)) leave(el);
    }
    for (const el of present) decide(el);
  };
  const decide = (el: Element) => {
    if (kind.stands(el) && kind.is(el)) {
      arrived.add(el);
      arrive(el);
    } else if (arrived.delete(el)) leave(el);
  };
  const beside = (node: Node | null) =>
    isElement(node) && (arrived.has(node) || kind.is(node)) ? [node] : [];
  const read = (records: MutationRecord[]) => {
    const offered = new Set<Element>();
    for (const record of records) {
      if (record.type === "attributes") {
        if (isElement(record.target)) offered.add(record.target);
        continue;
      }
      for (const el of [
        ...beside(record.target),
        ...beside(record.previousSibling),
        ...beside(record.nextSibling),
      ])
        offered.add(el);
      for (const node of record.addedNodes)
        for (const el of matching(node, kind)) offered.add(el);
      for (const node of record.removedNodes)
        for (const el of matching(node, kind)) if (arrived.has(el)) offered.add(el);
    }
    offerMany(offered);
  };
  const observer = new MutationObserver(read);
  const watch = {
    kind,
    attributes,
    observer,
    offerMany,
    offer: (el: Element) => {
      const made = observer.takeRecords();
      if (made.length) read(made);
      decide(el);
    },
  };
  watches.add(watch);
  return watch;
}
// Enroll `watch` in the document and every stage, reading what each holds now.
function enrollPage(watch: ArrivalWatch) {
  for (const root of [document.documentElement, ...liveStages()]) enroll(watch, root);
  return watch;
}

function enroll(
  { kind, attributes, observer, offerMany }: ArrivalWatch,
  root: Element | ShadowRoot,
) {
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: attributes,
  });
  offerMany(kind.enrolled(root));
}

export function watchArrivalsIn(stage: ShadowRoot) {
  if (hostStages.get(stage.host) === stage) return;
  hostStages.set(stage.host, stage);
  stageRefs.add(new WeakRef(stage));
  for (const watch of watches) enroll(watch, stage);
  hearScrollsIn(stage);
  reportUnheardIn(stage);
}

// The events of the widget protocol that Leaf hears at the document or the window
// (lib/widget-events.js) reach it only as they bubble, and out of a shadow tree only
// where they are composed. One dispatched without those options tells Leaf nothing,
// and nothing else says so: a hold never begins, and a revision replaces the nodes
// under the user's hand. Each tree reports such an event as the failure of the element
// that dispatched it, which the page's errors then name: the document one that does
// not bubble, and a stage one that would not leave it.
//
// Only these trees are heard. An event that stays inside any other shadow root, such
// as one a page's script attached, reaches neither Leaf nor this report.
const BUBBLED = [HOLD, LAYOUT];
function reportUnheardIn(root: Document | ShadowRoot) {
  const staged = root !== document;
  const report = (event: Event) => {
    const [origin] = event.composedPath();
    if (!isElement(origin) || (staged ? event.composed : event.bubbles)) return;
    reportFailure(
      origin,
      new Error(
        `\`${event.type}\` did not reach Leaf, which hears it as it bubbles to the document: dispatch it with { bubbles: true, composed: true }`,
      ),
    );
  };
  for (const type of BUBBLED) root.addEventListener(type, report, { capture: true });
}
reportUnheardIn(document);

// Every scroll in the page, a stage's included: `scroll` and `scrollend` are not
// composed, so a scroller inside a shadow stage reaches no listener outside it. Each
// tree hears its own scrollers for every listener, through one listener of its own that
// holds nothing but the tree, and only its own, since one slotted into it from the
// document reaches the document too. The document and every stage are heard from the
// start; a module placing paint against the scrollers of another shadow tree, as the
// margin does, enrolls that tree (`hearScrollsIn`). Listeners receive the scroller
// itself. Leaf's instant scroll writes announce their completed position here too: a
// write in resize delivery paints before the browser sends its scroll event, so
// dependent paint cannot wait on that event.
const scrollListeners: Set<(box: Element | null) => void> = new Set();
const SCROLL = { capture: true, passive: true };
function announceScroll(box: Element | null) {
  if (box) {
    heardAt.set(box, standing(box));
    inSequence(box);
  }
  for (const listener of scrollListeners) listener(box);
}
// Put a box at an offset at once, the runtime's own write, and publish the position that
// will paint. Native scroll events arrive too late for writes in an animation frame or
// resize delivery. A write that moved the box leaves it where the runtime put it
// (`placed`), and readers of the whole scene wait for it to be drawn (`scrollDrawn`).
//
// A write that would leave the box where it stands writes nothing
// (lib/scroll-range.js, `scrollMoves`, says what such a write would do), so a writer may
// restate a position as often as it likes, as `setAttrIfChanged` lets one restate a DOM value.
// Stopping a scroll is a write of its own (`stopWhereItStands`).
export function setScroll(box: Element, to: { top?: number; left?: number }) {
  const { scrollTop, scrollLeft } = box;
  if (!scrollMoves(box, to)) return false;
  box.scrollTo({ ...to, behavior: "instant" });
  delete sequences.get(box)?.glide;
  placed.set(box, { top: box.scrollTop, left: box.scrollLeft });
  if (box.scrollTop === scrollTop && box.scrollLeft === scrollLeft) return false;
  drawLater();
  announceScroll(box);
  return true;
}
// Scroll `box` to `top` over a few frames, for a reading step or a walk. Leaf draws the
// glide itself because these keys are pressed in runs, and a script can neither set how
// long the browser's smooth scroll takes nor tell when a busy browser will begin it. A
// glide is about as long as the browser's own PageDown. Its clock starts at its first
// frame and counts no frame as longer than FRAME_MS, so the reader still sees the way the
// page went where the key's own work, such as drawing the card a walk opens, holds a
// frame back. `aim` reads how far the box has still to go to its destination, on each
// frame, so the glide lands there whatever moves the box or the page meanwhile: scroll
// anchoring, when content above draws at another height, or Firefox putting the page
// back where a stop found it some frames after the stop. Without one, the glide holds
// the distance still to go. A new goal for a glide under way keeps its aim, as much
// further on as the new goal is.
const GLIDE_MS = 150;
const FRAME_MS = 1000 / 30;
export function glideTo(
  box: Element,
  top: number,
  aim = sequences.get(box)?.glide?.aim,
) {
  const distance = top - box.scrollTop;
  const further = distance - (aim?.() ?? 0);
  let held = distance;
  const ahead = () => {
    const still = aim?.() ?? null;
    return still === null ? held : still + further;
  };
  const glide = { ahead, aim };
  const sequence = sequenceIn(box);
  placed.delete(box);
  delete sequence.reader;
  sequence.glide = glide;
  inSequence(box);
  let left = GLIDE_MS;
  let last: number | undefined;
  const ease = (now: number) => {
    if (sequence.glide !== glide) return;
    left = Math.max(0, left - Math.min(now - (last ?? now), FRAME_MS));
    last = now;
    const rest = Math.trunc(distance * (left / GLIDE_MS) ** 3);
    const goal = box.scrollTop + ahead();
    const to = { top: goal - rest };
    if (scrollMoves(box, to)) {
      box.scrollTo({ ...to, behavior: "instant" });
      held = goal - box.scrollTop;
      announceScroll(box);
    }
    if (rest) nextFrame(ease);
    else delete sequence.glide;
  };
  nextFrame(ease);
}
// The offset the glide under way in `box` is headed for, or null where none runs.
export function glideGoal(box: Element) {
  const glide = sequences.get(box)?.glide;
  return glide ? box.scrollTop + glide.ahead() : null;
}
// Put each glide under way at its goal. A key that asks the browser to scroll the box
// too, as PageDown does, has its scroll go on from there.
export function finishGlides() {
  for (const [box, sequence] of sequences) {
    const top = glideGoal(box);
    if (top === null) continue;
    delete sequence.glide;
    setScroll(box, { top });
    if (sequence.reader) startReaderScroll(box);
  }
}
// The runtime's own scroll write is drawn by the rendering update after it, and a
// reading of the whole scene waits for that update (`scrollDrawn`): what flows in the box
// moves with the write, but a box CSS anchors to that content, as a thread card is
// (css-anchors.js), takes the write only as that update lays the page out
// (browser/browser-support.md, "A reveal of an anchored fixed box before the next frame
// in Chromium"), and Chromium can apply one last compositor scroll after a stop
// (`stopWhereItStands`). Read in between, the card a walk is bringing over its margin
// entry still stands where the walk left it, so the Go-to map `g` armed as the walk
// lands would name the entry the card covers, and read again at the scroll's end, which
// comes before that update, would name it again (readings/key-badges/hints.js). Two
// frame callbacks enclose the update. A reader waits for the writes made before it asks,
// not for later ones, so a log a stream keeps at its end holds no reading back for as
// long as it streams. A version's blocks can move the page with no write of Leaf's, by
// the browser's own scroll anchoring, so its landing says so
// (features/version-continuity.js, `restoreEditingContinuity`).
let undrawn: PromiseWithResolvers<void> | null = null;
export function drawLater() {
  const write = (undrawn = Promise.withResolvers());
  nextFrame(() =>
    nextFrame(() => {
      write.resolve();
      if (undrawn === write) undrawn = null;
    }),
  );
}
// Null where every scroll the runtime knows of is drawn, else the promise of the latest.
export const scrollDrawn = () => undrawn?.promise ?? null;
// Stop the scroll the browser drives in a box, leaving the box where it stands, as a
// landing does before it places its destination (scrolling.js, `stopBrowserScroll`)
// and a step (`stepTo`), and as a restored document's arrival does at the user's first
// input (records/history.ts). It is the one scroll write meant to move nothing, which the
// write watch knows by its two writes (tests/write_watch.js). So it starts no sequence:
// a write that moves nothing sends no `scrollend`, and one it started would never end.
// An instant write alone stops too little: no instant write, even one that moves the box, stops the smooth scroll a key such as
// PageDown sets off, in Chromium or Firefox, and Firefox doesn't stop any smooth scroll
// for a write of the position the page last saw (Chromium 158 and Firefox 159). So a
// `q` pressed as PageDown moved the page lost its landing to PageDown. A smooth write
// takes the box from whatever moves it, in both, and the instant one after ends that
// write's own motion where the box stands.
export function stopWhereItStands(box: Element) {
  const at = { top: box.scrollTop, left: box.scrollLeft };
  box.scrollTo({ ...at, behavior: "smooth" });
  box.scrollTo({ ...at, behavior: "instant" });
  delete sequences.get(box)?.glide;
  placed.set(box, at);
  heardAt.set(box, standing(box));
  drawLater();
}
/** What a listener for `scroll` does, run where it may read the page. In WebKit, a layout
 *  during the event ends the box's scroll anchoring for as long as the page stands
 *  (browser-support.md, "A layout during a scroll event in WebKit"), so there it runs in
 *  the same frame's pass, once the event is over. */
export function afterScrollEvent(hear: () => void) {
  if (WEBKIT) nextRender(hear);
  else hear();
}
const hearing = new WeakSet<Document | ShadowRoot>();
export function hearScrollsIn(root: Document | ShadowRoot) {
  if (hearing.has(root)) return;
  hearing.add(root);
  const heard = ({ type, target }: Event) => {
    const box =
      target === document
        ? root === document
          ? document.scrollingElement
          : null
        : isElement(target) && target.getRootNode() === root
          ? target
          : null;
    if (!box) return;
    afterScrollEvent(() => {
      if (type === "scroll") announceScroll(box);
      else if (!awaitsReader(box) && !sequences.get(box)?.glide) endSequence(box);
    });
  };
  root.addEventListener("scroll", heard, SCROLL);
  root.addEventListener("scrollend", heard, SCROLL);
}
hearScrollsIn(document);
// Hear the scrollers of every shadow tree `node` is drawn in: the trees holding it, and
// those whose slots it is drawn through, which scroll it though its own root is the
// document. A hint map hears the trees of every member it could show, those out of view
// included, so a scroll in one, as a page's own component makes, that brings a member
// into view or takes one out reads the map again once it settles
// (readings/key-badges/hints.js, `placeHints`).
export function hearScrollsAround(node: Element) {
  for (let at: Element | null = node; at; at = renderedParent(at)) {
    const root = at.getRootNode();
    if (isShadowRoot(root)) hearScrollsIn(root);
  }
}
export function watchScrolls(listener: (box: Element | null) => void) {
  scrollListeners.add(listener);
  return () => scrollListeners.delete(listener);
}

// A scroll sequence ends at `scrollend` or after SETTLE_MS without a scroll,
// counted from the first rendering update after the input or last movement. A glide ends
// itself (`glideTo`), so neither ends a sequence while one runs: each of its writes sends
// a `scrollend`, and so does the write that landed the glide before it.
// Chromium, Firefox and WebKit send `scrollend` for every move that
// lands, a script's, a clamp's and an anchoring adjustment's included, but none for an
// input that moves nothing, a box that leaves mid-scroll or Chromium's stop of a smooth
// scroll, nor for Playwright's wheel in Firefox and WebKit. The spell spans frames
// because Firefox hears its smooth scroll's frames late, and a busy page
// delays the updates that carry a scroll's events past any clock. A Firefox starved of
// CPU can outlast both, applying a key's scroll well after the key and pausing
// longer than the spell between its frames, and a loaded Chromium can apply a key's
// scroll as one move after the spell. So the sequence of a key the browser owes a move
// (`startReaderScroll`, `owed`) waits for the box's first move, up to OWED_MS, and the
// spell counts only after it: ended before that move, the sequence would leave the move
// nobody's, and the reader's place would go back to where the key found it. A wheel owes
// none, since Chromium can apply it before the page hears it, nor does a key at the edge
// it heads for or one a listener took, so nothing waits on a move that won't come.
// WebKit ends a keyboard scroll on each of its frames (browser/browser-support.md), so
// there one keypress makes several sequences. Each reader hears one end
// per sequence (`watchScrollEnds`): what rides a scroll on an anchor is placed again, a
// reading place recorded and who chose the position decided once the scroll settles,
// rather than on each frame, which would trail the scroll a frame behind and cost a
// frame's work. Readers hear an end in the order they subscribed, and scrolling.js
// subscribes as it loads, so who chose the position is decided before any later reader
// asks (features/version.js reads it).
const SETTLE_MS = 80;
const OWED_MS = 2000;
const endListeners: Set<(box: Element) => void> = new Set();
type Sequence = {
  heard: number;
  glide?: { ahead: () => number; aim: (() => number | null) | undefined };
  reader?: { top: number; left: number; fromEnd: number; owed?: Event };
};

// Each box whose sequence runs, with how many of its scrolls have been heard, the glide
// under way in it, and where the box stood when the reader's input started it
// (`startReaderScroll`).
const sequences = new Map<Element, Sequence>();
// Where the runtime last put each box (`setScroll`), until the box's sequence ends.
const placed: WeakMap<Element, { top: number; left: number }> = new WeakMap();
// Where the page last heard each box stand: at its scroll events, Leaf's own writes and
// stops (`startReaderScroll`).
const heardAt: WeakMap<Element, { top: number; left: number; fromEnd: number }> =
  new WeakMap();
function sequenceIn(box: Element): Sequence {
  let sequence = sequences.get(box);
  if (!sequence) sequences.set(box, (sequence = { heard: 0 }));
  return sequence;
}
function inSequence(box: Element) {
  const sequence = sequenceIn(box);
  const heard = ++sequence.heard;
  // Count quiet from the first chance to draw.
  nextFrame(() => {
    const drawn = performance.now();
    const quiet = () => {
      if (sequences.get(box) !== sequence || sequence.heard !== heard) return;
      const spell = performance.now() - drawn;
      const key = sequence.reader?.owed;
      const owed = key && !key.defaultPrevented && spell < OWED_MS && awaitsReader(box);
      if (spell < SETTLE_MS || sequence.glide || owed) nextFrame(quiet);
      else endSequence(box);
    };
    nextFrame(quiet);
  });
}
function endSequence(box: Element) {
  if (!sequences.has(box)) return;
  sequences.delete(box);
  placed.delete(box);
  for (const listener of endListeners) listener(box);
}
// Start `box`'s sequence at the reader's input asking the browser to scroll it
// (scrolling.js, `aimScroll`), ahead of the scroll the browser applies later, so the box
// is the browser's to move from the input. A `scrollend` that arrives while the box
// still stands where the input found it, from its top or from its end, ends some other
// scroll, so it ends nothing of the reader's (`awaitsReader`): Firefox ends a write it
// applied before the input, and layout ends its own move, as a clamp when a log loses
// its oldest entries carries the box up with them. Where the input moves nothing, as a
// wheel at an edge doesn't, the sequence ends after the quiet spell.
//
// The browser applies a key's scroll after it dispatches the key, so a key found the box
// where it stands as the key's listener runs. That may be where a script put it in a
// write the page has yet to hear of (the header). Read from where the page last heard
// the box stand, before that write, the write's own `scrollend` would end the reader's
// sequence, and in Firefox, which applies the key's scroll a frame or more later, a
// keeper's write of a log's end meanwhile cancelled PageUp.
//
// Chromium can apply a wheel's scroll before it dispatches the wheel. So on each axis
// where the box has moved the wheel's way since the page last heard it stand
// (`heardAt`), the wheel found it at the heard offset: read from where it stands, the
// wheel's own `scrollend` would end nothing, leaving the box the browser's for the quiet
// spell. Distance from the end follows the vertical offset. On an axis where the box
// hasn't moved, or has moved against the wheel, the wheel found it where it stands, as a
// key does. A move against the wheel along the axis the wheel moves on (`wheelAxis`) is
// a script's or layout's, as a log's jump to its end is, since a wheel up can't carry a
// box down, so the wheel found the box where it stands on both axes.
// It returns where the input found the box. A key that the browser owes the box a move
// passes itself as `owed` (the sequence's header, `OWED_MS`), and owes none once a
// listener has prevented its default.
export function startReaderScroll(
  box: Element,
  wheel?: Pick<WheelEvent, "deltaX" | "deltaY">,
  owed?: Event,
): {
  top: number;
  left: number;
  fromEnd: number;
} {
  placed.delete(box);
  const found = standing(box);
  const heard = wheel && heardAt.get(box);
  if (wheel && heard) {
    const horizontal = (found.left - heard.left) * wheel.deltaX;
    const vertical = (found.top - heard.top) * wheel.deltaY;
    if ((wheelAxis(wheel) === "top" ? vertical : horizontal) >= 0) {
      if (horizontal > 0) found.left = heard.left;
      if (vertical > 0) {
        found.top = heard.top;
        found.fromEnd = heard.fromEnd;
      }
    }
  }
  const sequence = sequenceIn(box);
  if (wheel) delete sequence.glide;
  sequence.reader = !wheel && owed ? { ...found, owed } : found;
  inSequence(box);
  return found;
}
// The axis a wheel moves a box along: down or up where it moves that way more than
// across, as a trackpad's scroll down does though it drifts across a little, and
// across otherwise.
export const wheelAxis = ({ deltaX, deltaY }: Pick<WheelEvent, "deltaX" | "deltaY">) =>
  Math.abs(deltaY) > Math.abs(deltaX) ? "top" : "left";
const standing = (box: Element) => ({
  top: box.scrollTop,
  left: box.scrollLeft,
  fromEnd: fromEnd(box),
});
const awaitsReader = (box: Element) => {
  const at = sequences.get(box)?.reader;
  return Boolean(
    at &&
    at.left === box.scrollLeft &&
    (at.top === box.scrollTop || Math.abs(at.fromEnd - fromEnd(box)) < 1),
  );
};
// Whether a scroll sequence is under way anywhere in the page.
export const scrolling = () => sequences.size > 0;
// Whether a scroll is taking `box` somewhere, so that whoever keeps its position leaves
// it alone: the browser's, from the reader's input that asks for it
// (`startReaderScroll`), or a glide of Leaf's (`glideTo`), from before its first move.
// The runtime's own placing of the box (`setScroll`) keeps a sequence open while it
// settles (`inSequence`) and is no such scroll. Another script's write counts as the
// browser's (the header).
export const browserScrolls = (box: Element) => {
  if (!sequences.has(box)) return false;
  const at = placed.get(box);
  return !at || at.top !== box.scrollTop || at.left !== box.scrollLeft;
};
// Whether the reader's input has set `box` scrolling: a sequence it started
// (`startReaderScroll`), from the input, before the browser moves the box, until the
// sequence ends or Leaf lands in the box (`leaveReader`). A sequence layout starts, as a clamp does, is not the reader's.
export const readerScrolls = (box: Element) => Boolean(sequences.get(box)?.reader);
// A landing of Leaf's takes `box` from the reader's sequence (scrolling.js, `startScroll`):
// it has stopped any scroll the browser drove (`stopWhereItStands`), and its own
// moves are no scroll of the reader's, though it lands within the quiet spell after a
// scroll key that moved nothing, as ArrowDown in a list the list takes does.
export function leaveReader(box: Element) {
  const sequence = sequences.get(box);
  if (sequence) delete sequence.reader;
}
export function watchScrollEnds(listener: (box: Element) => void) {
  endListeners.add(listener);
  return () => endListeners.delete(listener);
}
