/* Stable DOM relations shared by thread views, focus recovery, and kept authored-message elements. */
import { upFrom } from "../../lib/composed-tree.js";
import { closestAcross } from "../../shared/shadow-tree.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
// A drawn thread: a thread on the page, in the margin or on a seat, or a chrome's view
// of one thread (`data-lf-thread-view`, as the floating panel's thread view and its head
// are), whose reply and Resolve the presentation draws outside it and declares on it
// (`threadPart`, below). Each names its thread's id in `data-lf-thread`, so focus
// anywhere in one stands in that thread for every reading of it, `c` included.
export const THREAD = ".lf-page-thread, [data-lf-thread-view]";
// The logged id a drawn thread carries. Each reader of the id takes it from here.
export const drawnThreadId = (node: Element | null | undefined) =>
  node?.getAttribute("data-lf-thread") ?? null;
// The page threads drawn under `root` that carry the logged id `id`, in tree order.
export const drawnThreadsWithId = (root: ParentNode, id: string) =>
  root.querySelectorAll(`.lf-page-thread[data-lf-thread="${CSS.escape(id)}"]`);
/** The boxes `view` draws the parts of the thread `key` in (message-part.ts), in document
 *  order. */
export const drawnParts = (view: ParentNode, key: string) => [
  ...view.querySelectorAll<HTMLElement>(`[data-lf-part-of="${CSS.escape(key)}"]`),
];
// The rows the chrome lists threads by, each wearing its thread's key (panel/threads-list.js).
export const THREAD_ROW = ".lf-fp-thread[data-lf-key]";
// What names the messages drawn for the logged event `id`, each of which carries the id
// (messages.js).
export const messageWithId = (id: string) =>
  `.lf-msg[data-lf-event="${CSS.escape(id)}"]`;
// The row a reply is written in; the row a node holding it holds itself, as a reply
// part does (primary-reader.js); the row a drawn thread holds, in the box its view keeps
// the row in (thread-view.js) or as a reply part holds it; and the box in that row.
export const SAY_ROW = ".lf-thread-reply";
const OWN_SAY_ROW = `:scope > ${SAY_ROW}`;
const VIEW_SAY_ROW = `:scope > .lf-thread-view > .lf-thread-reply-box > ${SAY_ROW}`;
export const THREAD_SAY_ROW = `${VIEW_SAY_ROW}, ${OWN_SAY_ROW}`;
// Whether `row`, a reply row, is thread `held`'s own (`THREAD_SAY_ROW`), read from the
// row's ancestors.
export const ownSayRow = (held: Element, row: Element) => {
  const box = row.parentElement;
  return (
    box === held ||
    (box?.classList.contains("lf-thread-reply-box") === true &&
      box.parentElement?.parentElement === held)
  );
};
export const SAY_BOX = `${VIEW_SAY_ROW} ${TEXT_FIELD}, ${OWN_SAY_ROW} ${TEXT_FIELD}`;

export type ThreadParts = {
  reply: (thread: Element) => Element | null;
  whole: (thread: Element) => Element | null;
  controls: (thread: Element) => Element | null;
};

// A drawn thread's own parts: `reply`, the box its reply is written in, and `controls`,
// the element holding its controls, which focus's identity finds by their keys
// (records/form-preservation.js, `focusedBy`). A card draws both inside itself. A
// presentation that draws one elsewhere, as the floating panel draws the reply as its
// field and the controls on its view's head line, declares on the thread element where
// each stands (`declareThreadParts`), a function of that element answering the part, or
// null while the thread has none there. It also declares `whole`, the element standing
// for the thread as a whole where its pieces stand apart (`wholeThread`). Every reading
// of a thread's parts goes through `threadPart`. A thread drawn within one that
// declares, as the card the panel's view holds, has the enclosing drawing's parts where
// it holds none (`drawingsOf`).
const declaredParts = new WeakMap<Element, ThreadParts>();
export const declareThreadParts = (thread: Element, parts: ThreadParts) =>
  declaredParts.set(thread, parts);
const ownParts: Omit<ThreadParts, "whole"> = {
  reply: (thread) => thread.querySelector(SAY_BOX),
  controls: (thread) => thread,
};
// The drawings of one thread from `thread` outward: itself, then each drawing of the
// same thread around it.
function* drawingsOf(thread: Element): Generator<Element> {
  const id = drawnThreadId(thread);
  let at: Element | null = thread;
  for (
    ;
    at === thread || (at && id && drawnThreadId(at) === id);
    at = closestAcross(upFrom(at), THREAD)
  )
    yield at;
}
// The whole of the thread drawn at `thread`: its outermost drawing, or the element that
// drawing declares as the whole. It holds the thread's messages, so a reading of them
// searches it, and it is the thread a keyboard stands on, as a reply box's way back.
export function wholeThread(thread: Element) {
  let outer = thread;
  for (const drawing of drawingsOf(thread)) outer = drawing;
  return declaredParts.get(outer)?.whole(outer) ?? outer;
}
export function threadPart(thread: Element, name: "reply" | "controls") {
  for (const at of drawingsOf(thread)) {
    const part = (declaredParts.get(at) ?? ownParts)[name](at);
    if (part) return part;
  }
  return null;
}

// Each authored id that an adopted authored message keeps (messages.js, `authoredChange`),
// mapped to its inert parsed source box and document, so `messageHolding` resolves the
// message owning an id and its authored element metadata even while no surface draws it.
const keptMessageElements = new Map<
  string,
  { sourceBox: Element; document: { thread: string; message: string } }
>();
export function keepMessageElement(
  id: string,
  sourceBox: Element,
  document: { thread: string; message: string },
) {
  if (id && !keptMessageElements.has(id))
    keptMessageElements.set(id, { sourceBox, document });
}
export function dropMessageElement(id: string, sourceBox: Element) {
  if (keptMessageElements.get(id)?.sourceBox === sourceBox)
    keptMessageElements.delete(id);
}

// Where an element an agent sent in a message stands, by its id: its authored element
// from the adopted message source box and the thread/message that owns it.
export function messageHolding(id: string) {
  const kept = keptMessageElements.get(id);
  if (!kept) return null;
  const element = kept.sourceBox.querySelector(`[id="${CSS.escape(id)}"]`);
  return element ? { id, element, ...kept.document } : null;
}

/** The mark on the row of a widget's thread outlet the comment box stands in
 *  (annotations/thread-widgets.ts, `ThreadCards`). */
export const ANCHORED_COMMENT_BOX_ROW = "data-lf-anchored-comment-box-row";
