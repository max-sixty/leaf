/* Mechanical user state carried across a live document replacement.
 *
 * Capture matches live elements to the outgoing authored source by id and tag. Restore
 * matches those identities in the arriving document and skips nodes the patch retained,
 * which keep their state, except a select: it holds its choice in its options, which
 * the patch may rebuild, so a retained select takes its choice back.
 * Generated controls may name a stable `data-lf-carry` key inside their nearest
 * named owner, which must itself match authored markup by id and tag. Another named
 * wrapper establishes a different scope, never skipped. A control in the shadow root
 * its widget draws into has the widget as its owner (`partOwner`), as one in the
 * widget's own tree does. Only focus and caret cross: their widget owns their values
 * and drawing. Other unnamed elements and changed tags carry nothing here.
 *
 * A reload replaces the document, so it carries the page's controls as a document whose
 * runtime never started does (prepaint.js), through one owner (base/document-inputs.js):
 * each control whose state is the user's, named by its id or by its place in the
 * revision it was read in, and placed back only where it is still that control and, for
 * an editable box, where the author still wrote what the user's words were written
 * over (`captureControls`, `placeCarried`). The rest of what this module captures, open
 * layers, scroll offsets and a widget control's focus, rides beside them in the
 * handoff of a reload Leaf asks for (`captureBesideControls`).
 *
 * A control's state (`state`) crosses only where it differs from the outgoing authored
 * node's. Read both nodes through the same platform properties: reflected attributes
 * and defaultValue do not provide a consistent baseline for these controls.
 * A popover or dialog the browser holds open in its top layer opens again, a dialog
 * as the modal it was (`layer`), as where the user opened one before Leaf's root drew
 * the page. Nonzero inner scroll offsets, focus, and the focused control's caret also
 * cross,
 * except a reading region body's vertical offset: where that scrolls to is the region
 * continuity's, which lands it on a passage rather than on a pixel offset the revision
 * has moved. Continuity keeps no sideways place, so a region's sideways offset crosses
 * here like any other box's. A box in skipped content (a tab not chosen, a closed
 * disclosure) carries no offset at all: reading one would make the browser style and
 * lay out all of that content first (`skipped`, lib/shadow-tree.js), a pass per hidden panel
 * on every revision.
 * Restoring this state creates no event and leaves draft values unsent.
 *
 * Which state a control carries, and how it goes back, is base/document-inputs.js's
 * (`controlState`, `putControlState`), as is how a caret is read and put back
 * (`readCaret`, `putCaret`): an editable box carries its markup, and a file input
 * nothing.
 * Modules restore their own stored state, such as tabs and drafts, through their own
 * lifecycles. `features/version.js` and `features/version-continuity.js` own when capture
 * and restoration run for each install, and which records a reload's arrival restores
 * (`installArrival`).
 *
 * Focus is named by identity a reload keeps (`focusKey`), which history's record of an
 * entry uses too (history.js): a page element by the id and tag above, or by its
 * owner's and its `data-lf-carry` key; or a part of a drawn thread by the thread's id,
 * its reply or a message by the message it draws, or the drawing itself; with the
 * caret. Inside a message, as on the page, a name comes first: an element by its id,
 * and a generated control by its owner's id and its key. An element nothing names is
 * named by its place among the elements like it (dom/focus-targets.js, `likeSelector`) in the
 * nearest holder something names, light tree then shadow root, as an option's mark in
 * the option, or else in the message or the page. That place names it only where the
 * holder is drawn from the same words: a message, whose words are the log's, or the page
 * in the revision the key was read in. A revision's handoff of page elements takes no
 * such place, since it names nothing the arriving revision must hold; the floating
 * panel's and the margin's handoffs of a thread view take a thread key whole
 * (panel/floating-panel.js, margin-projection.js, `captureCurrentLocation`).
 */
import { setScroll } from "../dom/arrivals.js";
import { setRenderedChildren } from "../dom/dom-children.js";
import { focusDestination, focused } from "../dom/focus.js";
import { readAtom } from "../base/state-atom.js";
import { deepFocus, likeSelector, readCaret } from "../dom/focus-targets.js";
import { inputs } from "../base/inputs.js";
import { authorWrote } from "../base/ui-marks.js";
import {
  closestAcross,
  hostIn,
  nativeLayerKind,
  renderedUnder,
  skipped,
  upFrom,
} from "../lib/shadow-tree.js";
import { closeNativeLayer, showNativeLayer } from "../dom/layer-stack.js";
import { readingRegions } from "../readings/reading-regions.js";
import { elementById, inPage, pageDocument } from "../readings/passages.js";
import { ADDRESSABLE } from "../readings/anchor-resolution.js";
import { runtime } from "../state/context.js";
import { drawnThreadId, THREAD, threadPart, wholeThread } from "./thread/selectors.js";
import type { Caret } from "../base/held-place.js";

// The named element a generated control's key is unique within: the nearest above it,
// out through the shadow root a widget draws into, where the page's own tree holds only
// the host.
const partOwner = (part: Element) => closestAcross(upFrom(part), "[id]");

const { controlState, putControlState } = inputs;

// A key names a page element by `id` and `name`, its tag, with `part` and `partName`
// for a generated control's `data-lf-carry` key and tag; or a part of a thread by
// `thread`, the thread's id, and `on`: its reply, a message (`message`), or its
// drawing. `at` is an unnamed element's place in its holder, and `revision` the page's
// as the key was read, which a place in the page needs (the header).
export type FocusKey = {
  id?: string;
  name?: string;
  part?: string;
  partName?: string;
  thread?: string;
  on?: "thread" | "message" | "reply";
  message?: string;
  at?: [like: string, nth: number];
  revision?: number | null;
  caret?: Caret;
};
// The elements like `like` that `root` holds, its own shadow tree's after its light
// tree's, so a control a named widget draws in its root has a place in the widget.
const placesIn = (root: Element, like: string): Element[] => [
  ...root.querySelectorAll(like),
  ...(root.shadowRoot?.querySelectorAll(like) ?? []),
];

// How `active` is named inside `holder`, a message or the page, names first: a generated
// control by its named owner's id and its `data-lf-carry` key and tag; the element
// focus is on by its id; else its place among the elements like it in the nearest
// element with an id inside the holder, its shadow tree included, or the holder.
export function nameIn(holder: Element, active: Element): FocusKey {
  const page = holder === pageDocument();
  const inside = (node: Element | null | undefined): node is Element =>
    Boolean(node && node !== holder && renderedUnder(node, holder)) &&
    (!page || inPage(node as Element));
  const part = active.getAttribute("data-lf-carry");
  const owner = part === null ? null : partOwner(active);
  if (part !== null && inside(owner))
    return { id: owner.id, name: owner.localName, part, partName: active.localName };
  const found = closestAcross(active, ADDRESSABLE);
  const named = inside(found) ? found : null;
  const root = named ?? holder;
  const standIn =
    (named?.shadowRoot && hostIn(active, named.shadowRoot)) ||
    hostIn(active, root.getRootNode()) ||
    active;
  if (named && standIn === named) return { id: named.id, name: named.localName };
  const like = likeSelector(standIn);
  const nth = placesIn(root, like).indexOf(standIn);
  return {
    ...(named && { id: named.id, name: named.localName }),
    ...(nth >= 0 && { at: [like, nth] as [string, number] }),
  };
}
export function focusKey(active: Element | null): FocusKey | null {
  if (!active || active === document.body) return null;
  const caret = readCaret(active);
  const withCaret = (key: FocusKey): FocusKey => (caret ? { ...key, caret } : key);
  const drawing = closestAcross(active, THREAD);
  const whole = drawing && wholeThread(drawing);
  const thread = drawnThreadId(whole);
  if (whole && thread) {
    const reply = threadPart(whole, "reply");
    if (reply && renderedUnder(active, reply))
      return withCaret({ thread, on: "reply" });
    const turn = closestAcross(active, "[data-lf-message]");
    const message =
      turn && renderedUnder(turn, whole) ? turn.getAttribute("data-lf-message") : null;
    // A control a view of the thread draws as its own, as Close or Resolve on its head
    // line, by the key it declares (`data-lf-carry`).
    if (!turn || !message) {
      const part = active.getAttribute("data-lf-carry");
      return withCaret({ thread, on: "thread", ...(part !== null && { part }) });
    }
    const named = turn === active ? {} : nameIn(turn, active);
    return withCaret({ thread, on: "message", message, ...named });
  }
  if (!inPage(active)) return null;
  const key = nameIn(pageDocument(), active);
  return withCaret(key.at ? { ...key, revision: runtime.currentRevision } : key);
}

// The element a focus key names now, or null: a thread's part in the drawing of the
// thread `drawing` finds, its reply, else in the message the key names, or in the
// drawing where the key names none, the element named there, else at its place there,
// else the message, else the drawing; a page
// element by its id or its owner's key, else at its place in its holder while the page
// shows the key's revision, else that holder.
function focusedBy(
  key: FocusKey,
  drawing: (thread: string) => Element | null,
): Element | null {
  if (key.thread) {
    const whole = drawing(key.thread);
    if (!whole) return null;
    const reply = key.on === "reply" ? threadPart(whole, "reply") : null;
    if (reply) return reply;
    if (key.on === "thread")
      return (
        (key.part !== undefined &&
          threadPart(whole, "controls")?.querySelector(
            `[data-lf-carry="${CSS.escape(key.part)}"]`,
          )) ||
        whole
      );
    const turn = key.message
      ? whole.querySelector(`[data-lf-message="${CSS.escape(key.message)}"]`)
      : null;
    if (key.message && !turn) return whole;
    return namedIn(turn ?? whole, key);
  }
  const page = pageDocument();
  const owner = key.id ? elementById(key.id, page) : page;
  if (!owner || (key.name && owner.localName !== key.name)) return null;
  if (key.part !== undefined) return keyedFocus(owner, key);
  const placed = key.revision === runtime.currentRevision;
  const target = (placed && key.at && placesIn(owner, key.at[0])[key.at[1]]) || owner;
  return target === page ? null : target;
}

// The element `key` names inside `holder` (`nameIn`), as a message or a draft's box:
// the element with its id, or its owner's generated control, else at its place, else
// the holder; a place inside a holder that isn't the page stays valid across
// revisions.
export function namedIn(holder: Element, key: FocusKey): Element | null {
  const owner = key.id ? holder.querySelector(`[id="${CSS.escape(key.id)}"]`) : holder;
  if (!owner || (key.name && owner.localName !== key.name)) return holder;
  if (key.part !== undefined) return keyedFocus(owner, key);
  return (key.at && placesIn(owner, key.at[0])[key.at[1]]) || owner;
}

// Returns the user to what `key` names (`focusedBy`), with the caret it kept, where
// `accept` takes the element; answers the element, or null where nothing took focus.
export function focusByKey(
  key: FocusKey,
  drawing: (thread: string) => Element | null,
  accept: (target: Element) => boolean = () => true,
): Element | null {
  const target = focusedBy(key, drawing);
  if (!target || !accept(target)) return null;
  focusDestination(target, "return", { caret: key.caret ?? null });
  return target;
}

// The element a page key names under `owner`, the element with its id: the owner, or
// the generated control of its key and tag whose nearest named owner it is, in the
// owner's own tree or in its shadow root.
function keyedFocus(
  owner: Element,
  { part, partName }: { part?: string; partName?: string },
) {
  if (part === undefined) return owner;
  const keyed = `[data-lf-carry="${CSS.escape(part)}"]`;
  return (
    [owner, owner.shadowRoot]
      .flatMap((tree) => [...(tree?.querySelectorAll(keyed) ?? [])])
      .find((node) => node.localName === partName && partOwner(node) === owner) ?? null
  );
}

// A record names its element by its id, or, in a reload's handoff, by its place among
// the page's editables (`at`).
export type CarryRecord = CarriedControl & {
  layer?: "modal" | "popover";
  partName?: string;
  scrollTop?: number;
  scrollLeft?: number;
};

// Capture before replacement. JSON records can cross a reload; held nodes remain local
// so an in-place install can skip restoration on the nodes it kept. Only a key naming
// an element by its id or its owner's key carries focus here (the header).
export function captureCarry(root: ParentNode, authored: ParentNode) {
  // The focused control in whichever tree holds it, a widget's shadow root included.
  const key = focusKey(focused(readAtom));
  const focus = key?.id && !key.at && !key.thread ? key : null;
  const records = [];
  const held = new Map();
  const regionBodies = new Set(readingRegions().map(({ body }) => body));
  for (const node of root.querySelectorAll("[id]")) {
    if (!inPage(node)) continue;
    const wrote = authored.querySelector(`#${CSS.escape(node.id)}`);
    if (wrote?.localName !== node.localName) continue;
    const record: CarryRecord = { id: node.id, name: node.localName };
    if (focus?.id === node.id && focus.name === node.localName)
      Object.assign(record, focus, { focus: true });
    const state = controlState(node);
    if (state && JSON.stringify(state) !== JSON.stringify(controlState(wrote)))
      record.state = state;
    const layer = nativeLayerKind(node);
    if (layer) record.layer = layer;
    if (!skipped(node)) {
      if (node.scrollTop && !regionBodies.has(node)) record.scrollTop = node.scrollTop;
      if (node.scrollLeft) record.scrollLeft = node.scrollLeft;
    }
    // Omit identity-only records with no mechanical state to restore.
    if (Object.keys(record).length === 2) continue;
    records.push(record);
    held.set(record.id, node);
  }
  return { records, held };
}

// The page's controls the author wrote in `root`, in the revision the page shows
// (base/document-inputs.js, `controlsIn`).
const pageControls = (root: Element) =>
  inputs.controlsIn(root, runtime.currentRevision, authorWrote);

// What finds the element standing for a record in `root` now, or null: the element with
// its id, or at its place among the controls the author wrote, read once for the
// records it is asked about.
export function standingIn(root: Element) {
  const controls = pageControls(root);
  return (record: CarryRecord) => controls.find(record, (id) => elementById(id, root));
}

// What the author wrote in each editable box of `root`, read from the authored source
// of the revision the page shows (`source`) rather than from the box, where the root's
// drawing marks what the author wrote, as a link it says leaves the page.
const authoredIn = (controls: PageControls, source: Element) => {
  const written = inputs.controlsIn(source, runtime.currentRevision);
  const byId = (id: string) =>
    source.id === id ? source : source.querySelector(`#${CSS.escape(id)}`);
  return (box: Element) => {
    const wrote = written.find(controls.key(box), byId);
    return wrote ? inputs.wroteIn(wrote) : null;
  };
};

// What a reload carries of the page's controls, in its handoff or in its entry's record
// (features/version-continuity.js, records/history.js): each whose state is the user's,
// and the one focus is on, with its caret (base/document-inputs.js, `captureControls`).
// Focus is read where the browser holds it: the page is going, and no press holds it.
export function captureControls(root: Element, source: Element) {
  const controls = pageControls(root);
  return inputs.captureControls(controls, deepFocus(), authoredIn(controls, source));
}

// What a reload Leaf asks for carries beside the page's controls: the layers the
// browser holds open, inner scroll offsets, and focus on what isn't one of the page's
// controls, as a widget's own control (`captureCarry`).
export function captureBesideControls(root: Element, authored: ParentNode) {
  const controls = new Set(pageControls(root).list);
  const { records, held } = captureCarry(root, authored);
  return records.flatMap(({ state: _state, ...record }) => {
    const { focus: _focus, caret: _caret, ...unfocused } = record;
    const kept: CarryRecord = controls.has(held.get(record.id)) ? unfocused : record;
    return Object.keys(kept).length > 2 ? [kept] : [];
  });
}

// Which of a reload's records go back into the page (base/document-inputs.js,
// `placeControls`), as the records to restore, and the rest, whose words go where the
// user can find them.
export function placeCarried(
  records: readonly CarryRecord[],
  root: Element,
  source: Element,
): { placed: CarryRecord[]; unplaced: CarryRecord[] } {
  const controls = pageControls(root);
  const { placed, unplaced } = inputs.placeControls(
    records,
    controls,
    (id) => elementById(id, root),
    authoredIn(controls, source),
  );
  return { placed: placed.map(([, record]) => record), unplaced };
}

// An editable box's words go back into the nodes the root drew in it, which later
// revisions patch, as a message's words are drawn (dom/dom-children.js); markup set
// whole would leave the root patching nodes the box no longer holds.
const putState = (node: Element, state: ControlState) =>
  putControlState(node, state, (box, markup) => {
    const parsed = document.createElement("template");
    parsed.innerHTML = markup;
    setRenderedChildren(box, parsed.content.childNodes, { bounded: true });
  });

// Restore authored values, disclosures, focus and caret in the replacement turn, so
// typing continues while renderers settle. Generated controls become visible after
// upgrade: their focus joins scroll in the returned post-layout correction, which
// runs while the install still owns navigation, on the element standing for each
// record by then: Leaf's root may have drawn the body anew in between
// (document-root.ts).
// A kept node keeps its state, apart from a select's choice (the header), and a
// changed tag is a different control.
export function restoreCarry(
  records: readonly CarryRecord[] | null | undefined,
  held: ReadonlyMap<string, Element> = new Map(),
  handoffFocus: (move: () => void) => unknown = (move) => move(),
) {
  const positions: CarryRecord[] = [];
  const standing = standingIn(pageDocument());
  for (const record of records ?? []) {
    const arrived = standing(record);
    if (!arrived) continue;
    const kept = record.id !== undefined && arrived === held.get(record.id);
    if (record.state && (!kept || arrived instanceof HTMLSelectElement))
      putState(arrived, record.state);
    // A dialog drawn open from markup stands open but not modal, so it closes first.
    if (record.layer && !kept && nativeLayerKind(arrived) !== record.layer) {
      const layer = arrived as HTMLElement;
      closeNativeLayer(layer);
      showNativeLayer(layer, { modal: record.layer === "modal" });
    }
    if (!kept) positions.push(record);
  }
  // Values and disclosures are owed even when a connected widget took focus during
  // replacement. Only focus yields to that newer owner; its handoff keeps the same
  // input generation and adopts the synchronous transfer when still permitted.
  const restoreFocus = (parts: boolean) =>
    handoffFocus(() => {
      const standing = standingIn(pageDocument());
      for (const record of positions) {
        if (!record.focus || (record.part !== undefined) !== parts) continue;
        const arrived = standing(record);
        const target = arrived && keyedFocus(arrived, record);
        if (target)
          focusDestination(
            target,
            "return",
            record.caret ? { caret: record.caret } : {},
          );
      }
    });
  restoreFocus(false);
  return () => {
    const standing = standingIn(pageDocument());
    for (const record of positions) {
      const arrived = standing(record);
      if (!arrived || !(record.scrollTop || record.scrollLeft)) continue;
      setScroll(arrived, {
        top: record.scrollTop || arrived.scrollTop,
        left: record.scrollLeft || arrived.scrollLeft,
      });
    }
    // Initial generated controls have boxes but stay hidden until upgrade
    // (base.css). Their focus joins the post-layout correction; authored fields
    // already took focus above so typing can continue while presentation is held.
    restoreFocus(true);
  };
}
