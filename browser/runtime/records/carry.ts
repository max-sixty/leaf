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
 * and drawing. Other unnamed elements and changed tags carry nothing.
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
 * (`controlState`, `putControlState`): contenteditable markup and file-input values
 * carry none.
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
import { focusDestination, focused, getLastLocation } from "../dom/focus.js";
import { readAtom } from "../base/state-atom.js";
import { likeSelector, readCaret } from "../dom/focus-targets.js";
import { inputs } from "../base/inputs.js";
import {
  closestAcross,
  hostIn,
  nativeLayerKind,
  renderedUnder,
  skipped,
  upFrom,
} from "../lib/shadow-tree.js";
import { closeNativeLayer, showNativeLayer } from "../dom/keyboard/layer-stack.js";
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

export type CarryRecord = {
  id: string;
  name: string;
  state?: ControlState;
  layer?: "modal" | "popover";
  focus?: boolean;
  part?: string;
  partName?: string;
  scrollTop?: number;
  scrollLeft?: number;
  caret?: Caret;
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

// What records carry of the document itself, the state of its controls, which a Back
// within one document keeps too, without where the user was in it, focus, caret and
// scroll offsets, which belong to the entry the records were read on
// (features/version-continuity.js, `installArrival`).
export const documentState = (
  records: readonly CarryRecord[] | null | undefined,
): CarryRecord[] =>
  (records ?? []).map(({ id, name, state }) => ({ id, name, ...(state && { state }) }));

// Restore authored values, disclosures, focus and caret in the replacement turn, so
// typing continues while renderers settle. Generated controls become visible after
// upgrade: their focus joins scroll in the returned post-layout correction, which
// runs while the install still owns navigation, on the element standing for each
// record by then: Leaf's root may have drawn the body anew in between
// (records/leaf-root.js, `mountPage`).
// A kept node keeps its state, apart from a select's choice (the header), and a
// changed tag is a different control.
export function restoreCarry(
  records: readonly CarryRecord[] | null | undefined,
  held: ReadonlyMap<string, Element> = new Map(),
  handoffFocus: (move: () => void) => unknown = (move) => move(),
) {
  const standing = (record: CarryRecord) => {
    const node = elementById(record.id, pageDocument());
    return node?.localName === record.name ? node : null;
  };
  const positions: CarryRecord[] = [];
  for (const record of records ?? []) {
    const arrived = standing(record);
    if (!arrived) continue;
    const kept = arrived === held.get(record.id);
    if (record.state && (!kept || arrived instanceof HTMLSelectElement))
      putControlState(arrived, record.state);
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

const SCOPED_CONTROL_SELECTOR = "input, textarea, select, details";

const scopedControlType = (el: Element): string =>
  el instanceof HTMLInputElement ? (el.type || "text").toLowerCase() : el.localName;

// Same-document in-memory state for fallback carry: extends `controlState` to cover
// `input[type="password"]` (which `document-inputs.ts` keeps out of storage).
const scopedControlState = (el: Element): ControlState | null => {
  if (el instanceof HTMLInputElement && el.type === "password")
    return { value: el.value };
  return controlState(el);
};

const putScopedControlState = (el: Element, state: ControlState) => {
  if (el instanceof HTMLInputElement && el.type === "password" && "value" in state) {
    el.value = state.value;
    return;
  }
  putControlState(el, state);
};

type ScopedEntry = {
  readonly element: Element;
  readonly tag: string;
  readonly controlType: string;
  readonly id: string;
  readonly name: string;
  readonly value: string;
  readonly isRadio: boolean;
  readonly formIndex: number;
  readonly nameIndex: number;
  readonly anonIndex: number;
  readonly baseline: string;
};

const formIndexMap = (root: Element): Map<HTMLFormElement, number> => {
  const map = new Map<HTMLFormElement, number>();
  let idx = 0;
  for (const form of root.querySelectorAll("form")) {
    map.set(form, idx++);
  }
  return map;
};

const formIndexOf = (el: Element, forms: Map<HTMLFormElement, number>): number => {
  const form =
    el instanceof HTMLInputElement ||
    el instanceof HTMLSelectElement ||
    el instanceof HTMLTextAreaElement
      ? el.form
      : null;
  if (!form) return -1;
  return forms.get(form) ?? -2;
};

/** Snapshot native form controls inside `anchor` (e.g. a `Seat`'s initial fallback)
 *  and return a `restoreInto(host, schedule)` function that carries ONLY genuinely
 *  changed controls or focus into replacement controls inside `host` (works in thread
 *  messages, handles unnamed controls and passwords, preserves multi-form radio groups,
 *  and never restores an explicit id/name into an unrelated control when it disappears).
 *
 *  Radio inputs are tracked via live `change` events on `anchor` rather than read at
 *  finalizer time: `lazy.js` mounts the replacement subtree before unmounting the
 *  fallback, so HTML5 radio-group mutual exclusion unchecks the fallback radio as the
 *  replacement radio enters the same form. */
export function beginScopedCarry(anchor: Element) {
  const entries: ScopedEntry[] = [];
  const nameCounts = new Map<string, number>();
  const anonCounts = new Map<string, number>();
  const anchorForms = formIndexMap(anchor);
  const pickedRadioByGroup = new Map<string, HTMLInputElement>();
  const pickedNamelessRadios = new Set<HTMLInputElement>();
  const radioAbort = new AbortController();
  anchor.addEventListener(
    "change",
    (event) => {
      const target = event.target;
      if (
        target instanceof HTMLInputElement &&
        target.type === "radio" &&
        target.checked
      ) {
        if (target.name) {
          const groupKey = `${formIndexOf(target, anchorForms)}\0${target.name}`;
          pickedRadioByGroup.set(groupKey, target);
        } else {
          pickedNamelessRadios.add(target);
        }
      }
    },
    { capture: true, signal: radioAbort.signal },
  );
  for (const el of anchor.querySelectorAll(SCOPED_CONTROL_SELECTOR)) {
    const state = scopedControlState(el);
    if (!state) continue;
    const tag = el.localName;
    const controlType = scopedControlType(el);
    const id = el.id;
    const name = el.getAttribute("name") ?? "";
    const isRadio = el instanceof HTMLInputElement && el.type === "radio";
    const fIdx = formIndexOf(el, anchorForms);
    let nameIndex = -1;
    let anonIndex = -1;
    if (!id && name && !isRadio) {
      const key = `${fIdx}\0${tag}\0${controlType}\0${name}`;
      nameIndex = nameCounts.get(key) ?? 0;
      nameCounts.set(key, nameIndex + 1);
    } else if (!id && !name) {
      const key = `${fIdx}\0${tag}\0${controlType}`;
      anonIndex = anonCounts.get(key) ?? 0;
      anonCounts.set(key, anonIndex + 1);
    }
    entries.push({
      element: el,
      tag,
      controlType,
      id,
      name,
      value: isRadio ? (el.getAttribute("value") ?? "on") : "",
      isRadio,
      formIndex: fIdx,
      nameIndex,
      anonIndex,
      baseline: JSON.stringify(state),
    });
  }
  let restored = false;
  return (host: Element | null, schedule: (run: () => void) => void) => {
    radioAbort.abort();
    if (restored || !host || !host.isConnected || !entries.length) return;
    restored = true;
    const standing = focused(readAtom);
    const active =
      !standing || standing === document.body ? getLastLocation() : standing;
    const pending: Array<{
      readonly entry: ScopedEntry;
      readonly state: ControlState | null;
      readonly focused: boolean;
      readonly caret: Caret | null;
    }> = [];
    for (const entry of entries) {
      const wasFocused = active === entry.element;
      let current: ControlState | null;
      let changed: boolean;
      if (entry.isRadio) {
        const picked = entry.name
          ? pickedRadioByGroup.get(`${entry.formIndex}\0${entry.name}`) ===
            entry.element
          : pickedNamelessRadios.has(entry.element as HTMLInputElement);
        current = picked ? { checked: true } : null;
        changed = picked && JSON.stringify(current) !== entry.baseline;
      } else {
        current = scopedControlState(entry.element);
        changed = current !== null && JSON.stringify(current) !== entry.baseline;
      }
      if (!changed && !wasFocused) continue;
      pending.push({
        entry,
        state: changed ? current : null,
        focused: wasFocused,
        caret: wasFocused ? readCaret(entry.element) : null,
      });
    }
    if (!pending.length) return;
    schedule(() => {
      if (!host.isConnected) return;
      const liveControls = [...host.querySelectorAll(SCOPED_CONTROL_SELECTOR)];
      const liveForms = formIndexMap(host);
      const findReplacement = (entry: ScopedEntry): Element | null => {
        // Explicit `id` identity: never fall back to an unrelated control if removed.
        if (entry.id) {
          return (
            liveControls.find(
              (el) =>
                el.id === entry.id &&
                el.localName === entry.tag &&
                scopedControlType(el) === entry.controlType,
            ) ?? null
          );
        }
        // Named radio group scoped to matching form owner + (name, value).
        if (entry.isRadio && entry.name) {
          return (
            liveControls.find(
              (el) =>
                el instanceof HTMLInputElement &&
                el.type === "radio" &&
                formIndexOf(el, liveForms) === entry.formIndex &&
                el.getAttribute("name") === entry.name &&
                (el.getAttribute("value") ?? "on") === entry.value,
            ) ?? null
          );
        }
        // Named non-radio control: match exact `(form, tag, type, name)` at `nameIndex`.
        if (entry.name) {
          const sameName = liveControls.filter(
            (el) =>
              !el.id &&
              el.localName === entry.tag &&
              scopedControlType(el) === entry.controlType &&
              formIndexOf(el, liveForms) === entry.formIndex &&
              el.getAttribute("name") === entry.name,
          );
          return sameName[entry.nameIndex] ?? null;
        }
        // Anonymous control (no `id` and no `name`): match compatible anonymous position.
        const sameAnon = liveControls.filter(
          (el) =>
            !el.id &&
            !el.getAttribute("name") &&
            el.localName === entry.tag &&
            scopedControlType(el) === entry.controlType &&
            formIndexOf(el, liveForms) === entry.formIndex,
        );
        return sameAnon[entry.anonIndex] ?? null;
      };
      for (const item of pending) {
        const target = findReplacement(item.entry);
        if (!target || target === item.entry.element) continue;
        if (item.state) {
          const before = JSON.stringify(scopedControlState(target));
          putScopedControlState(target, item.state);
          if (JSON.stringify(scopedControlState(target)) !== before) {
            target.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
          }
        }
        if (item.focused) {
          focusDestination(target, "return", item.caret ? { caret: item.caret } : {});
        }
      }
    });
  };
}
