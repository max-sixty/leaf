/* Compiled from selectors.ts by build/typescript.mjs; edit that file. */ /* Stable DOM relations shared by thread views, focus recovery, and kept authored-message elements. */
import { upFrom, closestAcross } from "../../lib/shadow-tree.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
// A drawn thread: a thread on the page, in the margin or on a seat, or a chrome's view
// of one thread (`data-lf-thread-view`, as the floating panel's thread view and its head
// are), whose reply and Resolve the presentation draws outside it and declares on it
// (`threadPart`, below). Each names its thread's id in `data-lf-thread`, so focus
// anywhere in one stands in that thread for every reading of it, `c` included.
export const THREAD = ".lf-page-thread, [data-lf-thread-view]";
// The logged id a drawn thread carries. Each reader of the id takes it from here.
export const drawnThreadId = (node                            ) =>
  node?.getAttribute("data-lf-thread") ?? null;
// The page threads drawn under `root` that carry the logged id `id`, in tree order.
export const drawnThreadsWithId = (root            , id        ) =>
  root.querySelectorAll(`.lf-page-thread[data-lf-thread="${CSS.escape(id)}"]`);
/** The boxes `view` draws the parts of the thread `key` in (message-part.ts), in document
 *  order. */
export const drawnParts = (view            , key        ) => [
  ...view.querySelectorAll             (`[data-lf-part-of="${CSS.escape(key)}"]`),
];
// The rows the chrome lists threads by, each wearing its thread's key (panel/threads-list.js).
export const THREAD_ROW = ".lf-fp-thread[data-lf-key]";
// What names the messages drawn for the logged event `id`, each of which carries the id
// (messages.js).
export const messageWithId = (id        ) =>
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
export const ownSayRow = (held         , row         ) => {
  const box = row.parentElement;
  return (
    box === held ||
    (box?.classList.contains("lf-thread-reply-box") === true &&
      box.parentElement?.parentElement === held)
  );
};
export const SAY_BOX = `${VIEW_SAY_ROW} ${TEXT_FIELD}, ${OWN_SAY_ROW} ${TEXT_FIELD}`;









// A drawn thread's own parts: the box its reply is written in, the control that settles
// it, whose `lf-resolve` or `lf-reopen` says which way, and the press that moves it to
// Leaf's other place for it (`lf-thread-move`): a card's Open in panel, or the floating
// panel's Show on page (threads-in-panel.js). A card draws all three inside itself. A
// presentation that draws one elsewhere, as the floating panel draws the reply as its
// field and Resolve and Show on page on its view's head line, declares on the thread
// element where each stands (`declareThreadParts`): `reply`, `resolution` and `move`,
// each a function of that element answering the part, or null while the thread has none
// there. Every reading of a thread's parts goes through here (`threadPart`), so Enter,
// `r`, `p` and `c` answer alike whichever chrome draws the thread. A thread drawn within one that
// declares, as the thread the panel's view holds, its reply and Resolve drawn on the
// panel's own lines, has the enclosing drawing's parts where it holds none
// (`drawingsOf`).
//
// Such a presentation also declares `whole`, the element standing for the thread as a
// whole where its pieces stand apart, as the panel's view does for its head and its
// field (`wholeThread`), and `controls`, the element holding the controls it draws for
// the thread as its own, as the panel's head holds Close, which focus's identity finds
// by their keys (records/carry.js, `focusedBy`).
const declaredParts = new WeakMap                      ();
export const declareThreadParts = (thread         , parts             ) =>
  declaredParts.set(thread, parts);
// The control `selector` names that is `thread`'s own, not a thread's inside it.
const ownControl = (thread         , selector        ) => {
  const controls                          = thread.querySelectorAll(selector);
  return [...controls].find((control) => control.closest(THREAD) === thread) ?? null;
};
const ownParts                                                                  = {
  reply: (thread) => thread.querySelector(SAY_BOX),
  controls: (thread) => thread,
  resolution: (thread) => ownControl(thread, ".lf-resolve, .lf-reopen"),
  move: (thread) => ownControl(thread, ".lf-thread-move"),
};
// The drawings of one thread from `thread` outward: itself, then each drawing of the
// same thread around it.
function* drawingsOf(thread         )                     {
  const id = drawnThreadId(thread);
  let at                 = thread;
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
export function wholeThread(thread         ) {
  let outer = thread;
  for (const drawing of drawingsOf(thread)) outer = drawing;
  return declaredParts.get(outer)?.whole(outer) ?? outer;
}





export function threadPart(
  thread         ,
  name                                              ,
) {
  for (const at of drawingsOf(thread)) {
    const part = (declaredParts.get(at) ?? ownParts)[name](at);
    if (part) return part;
  }
  return null;
}

// Each authored id that an adopted authored message keeps (messages.js, `authoredChange`),
// mapped to its inert parsed source box and document, so `messageHolding` resolves the
// message owning an id and its authored element metadata even while no surface draws it.
const keptMessageElements = new Map


 ();
export function keepMessageElement(
  id        ,
  sourceBox         ,
  document                                     ,
) {
  if (id && !keptMessageElements.has(id))
    keptMessageElements.set(id, { sourceBox, document });
}
export function dropMessageElement(id        , sourceBox         ) {
  if (keptMessageElements.get(id)?.sourceBox === sourceBox)
    keptMessageElements.delete(id);
}

// Where an element an agent sent in a message stands, by its id: its authored element
// from the adopted message source box and the thread/message that owns it.
export function messageHolding(id        ) {
  const kept = keptMessageElements.get(id);
  if (!kept) return null;
  const element = kept.sourceBox.querySelector(`[id="${CSS.escape(id)}"]`);
  return element ? { id, element, ...kept.document } : null;
}

/** The mark on the row of a widget's thread outlet the comment box stands in
 *  (threads.ts, `ThreadCards`). */
export const ANCHORED_COMMENT_BOX_ROW = "data-lf-anchored-comment-box-row";
