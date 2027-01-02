/* Mechanical user state carried across a live document replacement.
 *
 * Capture matches live elements to the outgoing authored source by id and tag. Restore
 * matches those identities in the arriving document and skips nodes the patch retained,
 * which keep their state, except a select: it holds its choice in its options, which
 * the patch may rebuild, so a retained select takes its choice back.
 * Unnamed elements and changed tags carry nothing. The user stays on the control they are
 * on, with their caret, by its name (`keepFocusAcross`, readings/control-name.js).
 *
 * The words in each editor the user wrote in, a field that takes typing or a box the
 * page made editable (dom/focus-targets.js, `typesText`), cross a reload beside its
 * state and every draw of the page (records/typed-inputs.js), read from the editor
 * itself (`captureTyped`). The editor is their one unit: where a replacement leaves no
 * editor holding them, neither the one they were typed in nor the one that is the same
 * field now (`fieldFor`), they join the page's own draft, once, unless the agent has
 * them (`agentHas`), and the editor is no longer theirs (`keepTyped`). A field that has
 * ever held a secret carries nothing (dom/user-inputs.js, `heldSecret`).
 *
 * A control's state (`state`) crosses only to the same field (`sameField`), and only
 * where it differs from the outgoing authored node's. Read both nodes through the same platform properties: reflected attributes
 * and defaultValue do not provide a consistent baseline for these controls.
 * A popover or dialog the browser holds open in its top layer opens again, a dialog
 * as the modal it was (`layer`), as where the user opened one before Leaf's root drew
 * the page. Nonzero inner scroll offsets also cross, except a reading region body's
 * vertical offset: where that scrolls to is the region continuity's, which lands it on a
 * passage rather than on a pixel offset the revision has moved. Continuity keeps no
 * sideways place, so a region's sideways offset crosses here like any other box's. A box
 * in skipped content (a tab not chosen, a closed disclosure) carries no offset at all:
 * reading one would make the browser style and lay out all of that content first
 * (`skipped`, shared/shadow-tree.js), a pass per hidden panel on every revision.
 * Restoring this state creates no event and leaves draft values unsent, but for the
 * second time a reload does it, once the page's scripts have run. Each control the user
 * had changed then sends the `input` and `change` it would for them, before the next is
 * put back, so what a script writes as it hears one is under those still to come, and
 * words a script writes over after their turn are put back once more.
 *
 * Which state a control carries, and how it goes back, is `controlState`'s and
 * `putControlState`'s: contenteditable markup and file-input values carry none.
 * Modules restore their own stored state, such as tabs and drafts, through their own
 * lifecycles. `features/version.js` and `features/version-continuity.js` own when capture
 * and restoration run for each install, and which records a reload's arrival restores
 * (`installArrival`).
 *
 * Focus is named by identity a reload keeps (`focusKey`), which history's record of an
 * entry uses too (history.js): a page element by its name (readings/control-name.js); or a
 * part of a drawn thread by the thread's id, its reply or a message by the message it draws,
 * or the drawing itself; with the caret. Inside a message, as on the page, a name comes
 * first. An element nothing names is named by its place among the elements like it
 * (dom/focus-targets.js, `likeSelector`) in the nearest holder something names, light tree
 * then shadow root, or else in the message or the page. That place names it only where the
 * holder is drawn from the same words: a message, whose words are the log's, or the page in
 * the revision the key was read in. A move of the open thread from one reader to another
 * takes a thread key whole (features/thread-routes.js, `carry`).
 *
 * A control the margin draws for a page element is named by its row's key
 * (`data-lf-margin-row`, the annotation inventory's key for the row, which more than one
 * row standing for one element tells apart) and its entry's key and owner
 * (`data-lf-margin-entry-key`, `data-lf-margin-entry-owner`,
 * features/contribution-controls.js, `entryAttributes`), and found again as the one
 * the margin draws for them, where it shows. The return finds
 * the row drawn because it runs once the page has presented (history.js,
 * `returnToRecord`), by which the margin has drawn its rows. Nothing promises that order:
 * the margin claims no presentation region, so a row drawn later finds the return gone
 * by, and the user lands where any focus the page no longer draws lands. A control a
 * closed group of options holds doesn't show, so its user lands there too.
 */
import { setScroll } from "../dom/arrivals.js";
import { focusDestination } from "../dom/focus.js";
import { holdCurrentLocation } from "../dom/focus-holds.js";
import { likeSelector, readCaret, typesText } from "../dom/focus-targets.js";
import { PLAYER, TEXT_BOX } from "../dom/control-selectors.js";
import { heldSecret, type UserInputsService } from "../dom/user-inputs.js";
import { isAuthoredNode } from "../base/ui-marks.js";
import { accessibleName } from "../readings/addressable-names.js";
import { hostIn, upFrom } from "../lib/composed-tree.js";
import {
  builtIn,
  closestAcross,
  nativeLayerKind,
  renderedUnder,
  skipped,
} from "../shared/shadow-tree.js";
import { showNativeLayer } from "../dom/layer-stack.js";
import { closeNativeLayer } from "../readings/focus-return.js";
import { readingRegions } from "../readings/reading-regions.js";
import { elementById, inPage, pageDocument, says } from "../readings/passages.js";
import { ADDRESSABLE } from "../readings/anchor-resolution.js";
import { controlName, namedUnder, sameControl } from "../readings/control-name.js";
import type { ControlName } from "../readings/control-name.js";
import { readAtom } from "../base/state-atom.js";
import { runtimeAtoms } from "../state/context.js";
import { fieldValues, givesAnswer } from "../shared/question.js";
import { tellSet } from "../lib/widget-events.js";
import { answers } from "../state/projection/model.js";
import { registry } from "../state/registry.js";
import { widgetAt } from "../base/widget-roots.js";
import { drawnThreadId, THREAD, threadPart, wholeThread } from "./thread/selectors.js";
import type { Caret } from "../base/saved-position.js";
import type { WidgetDeclaration } from "../../types/contract.js";
import type { Event } from "../../types/domain.js";
import type { SemanticRoot } from "../state/semantic-application.js";

/** A control's state as a reload carries it, one kind per control. */
type ControlState =
  | { open: boolean }
  | { checked: boolean }
  | { chosen: string[] }
  | { value: string }
  | {
      recording: string;
      time: number;
      rate: number;
      muted: boolean;
      volume: number;
      paused: boolean;
    };

// The state a reload carries for a control, each where the control holds it: which
// recording a player plays, where it is, how fast and how loud, and whether it is paused;
// whether a disclosure is open; the tick of a checkbox or radio; the values of the options
// chosen in a select, several where it takes `multiple`; and the words in a text box or an
// input, other than a file input, whose value only the browser sets, and a field that has
// held a secret. A video or sound without the browser's controls starts as its author has
// it start.
const holdsTick = (node: Element): node is HTMLInputElement =>
  node instanceof HTMLInputElement &&
  (node.type === "checkbox" || node.type === "radio");
const holdsValue = (node: Element): node is HTMLElement & { value: string } =>
  node instanceof HTMLElement &&
  (node.matches(TEXT_BOX) ||
    (node instanceof HTMLInputElement && node.type !== "file" && !holdsTick(node)));
const isPlayer = (node: Element): node is HTMLMediaElement =>
  node instanceof HTMLMediaElement && node.matches(PLAYER);
// The address its markup gives a player, which stands before the browser picks a source.
const recordingIn = (node: HTMLMediaElement) =>
  node.src || (node.querySelector("source")?.src ?? "");
const controlState = (node: Element): ControlState | null => {
  if (isPlayer(node))
    return {
      recording: recordingIn(node),
      time: node.currentTime,
      rate: node.playbackRate,
      muted: node.muted,
      volume: node.volume,
      paused: node.paused,
    };
  if (node instanceof HTMLDetailsElement) return { open: node.open };
  if (node instanceof HTMLSelectElement)
    return { chosen: [...node.selectedOptions].map((option) => option.value) };
  if (holdsTick(node)) return { checked: node.checked };
  if (holdsValue(node) && !heldSecret(node)) return { value: node.value };
  return null;
};

// As it reads a recording's length, WebKit can drop the place set before then, and the mute
// of a player at another speed. What tells a drop from a change somebody made, which
// stands, is that WebKit says nothing of a mute it drops until later, where any change
// fires `volumechange`, and that it still fires `seeking` for a place it drops, where a
// recording set back to its start seeks nowhere.
function keepThroughLoad(
  node: HTMLMediaElement,
  { recording, time }: Extract<ControlState, { recording: string }>,
) {
  let muted = node.muted;
  // An earlier change can be announced after the drop, which comes with the length.
  const heard = () => {
    if (node.readyState === node.HAVE_NOTHING) muted = node.muted;
  };
  node.addEventListener("volumechange", heard);
  node.addEventListener(
    "loadedmetadata",
    () => {
      node.removeEventListener("volumechange", heard);
      if (recordingIn(node) !== recording) return;
      if (node.muted !== muted) node.muted = muted;
      if (node.currentTime > 0 || time === 0) return;
      const seeks = new AbortController();
      const { signal } = seeks;
      const seek = () => {
        seeks.abort();
        node.currentTime = time;
      };
      node.addEventListener("seeking", seek, { signal });
      node.addEventListener("loadeddata", () => seeks.abort(), { signal });
    },
    { once: true },
  );
}

// A select takes back the chosen options it still has. Where it has none of them, as
// after a revision that took the chosen option away, it keeps what it shows. A control
// already holding the state is left unwritten, since a reload puts the state back
// twice, around the page's own startup scripts (features/version-continuity.js), and a
// recording already playing on from its place is past it by the second time. A player that
// now plays another recording starts that one afresh, and a browser that plays no sound
// before the user's first press leaves the recording paused at its place.
export function putControlState(node: Element, state: ControlState) {
  if (isPlayer(node) && "recording" in state) {
    if (recordingIn(node) !== state.recording) return;
    // One that plays on already may be past its place.
    if (node.paused ? node.currentTime !== state.time : node.currentTime < state.time)
      node.currentTime = state.time;
    if (node.playbackRate !== state.rate) node.playbackRate = state.rate;
    node.volume = state.volume;
    node.muted = state.muted;
    if (node.readyState === node.HAVE_NOTHING) keepThroughLoad(node, state);
    if (state.paused) node.pause();
    else node.play().catch(() => {});
  } else if (node instanceof HTMLDetailsElement && "open" in state) {
    if (node.open !== state.open) node.open = state.open;
  } else if (node instanceof HTMLSelectElement && "chosen" in state) {
    const chosen = new Set(state.chosen);
    const options = [...node.options];
    if (chosen.size && !options.some((option) => chosen.has(option.value))) return;
    for (const option of options)
      if (option.selected !== chosen.has(option.value))
        option.selected = chosen.has(option.value);
  } else if (holdsTick(node) && "checked" in state) {
    if (node.checked !== state.checked) node.checked = state.checked;
  } else if (holdsValue(node) && "value" in state && node.value !== state.value)
    node.value = state.value;
}

// A key names a page element by its name (`ControlName`); or a part of a thread by
// `thread`, the thread's id, and `on`: its reply, a message (`message`), or its
// drawing; or a margin control by `margin`, its row's key, and `entry` and `owner`,
// its entry's key and owner. `at` is an unnamed element's place in its holder,
// and `revision` the page's as the key was read, which a place in the page needs (the
// header).
export type FocusKey = Partial<ControlName> & {
  margin?: string;
  entry?: string;
  owner?: string;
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

// How `active` is named inside `holder`, a message or the page: by its name
// (`controlName`), else its place among the elements like it in the nearest
// element with an id inside the holder, its shadow tree included, or the holder.
export function nameIn(holder: Element, active: Element): FocusKey {
  const page = holder === pageDocument();
  const inside = (node: Element | null | undefined): node is Element =>
    Boolean(node && node !== holder && renderedUnder(node, holder)) &&
    (!page || inPage(node as Element));
  const key = controlName(active, inside);
  if (key) return key;
  const found = closestAcross(active, ADDRESSABLE);
  const named = inside(found) ? found : null;
  const root = named ?? holder;
  const standIn =
    (named?.shadowRoot && hostIn(active, named.shadowRoot)) ||
    hostIn(active, root.getRootNode()) ||
    active;
  const like = likeSelector(standIn);
  // A place names no field of the page a key would type into, since a page's own script
  // may have put another field there.
  const nth = page && typesText(active) ? -1 : placesIn(root, like).indexOf(standIn);
  return {
    ...(named && { id: builtIn(named, "id"), name: named.localName }),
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
  // A margin control, by its row and its entry (the header).
  const entry = closestAcross(active, "[data-lf-margin-entry-key]");
  const row = entry && closestAcross(entry, "[data-lf-margin-row]");
  if (entry && row) {
    const owner = entry.getAttribute("data-lf-margin-entry-owner");
    return {
      margin: row.getAttribute("data-lf-margin-row")!,
      entry: entry.getAttribute("data-lf-margin-entry-key")!,
      ...(owner !== null && { owner }),
    };
  }
  if (!inPage(active)) return null;
  const key = nameIn(pageDocument(), active);
  if (typesText(active) && key.id !== active.id && key.part === undefined) return null;
  return withCaret(
    key.at ? { ...key, revision: readAtom(runtimeAtoms.revision) } : key,
  );
}

// The element a focus key names now, or null: a thread's part in the drawing of the
// thread `drawing` finds, its reply, else in the message the key names, or in the
// drawing where the key names none, the element named there, else at its place there,
// else the message, else the drawing; a margin control as the margin shows it; a page
// element by its id or its owner's key, or at its place in its holder while the page
// shows the key's revision, and never that holder in its stead.
/** The element `key` names, in the thread `drawing` gives for its thread, or null. */
export function focusedBy(
  key: FocusKey,
  drawing: (thread: string) => Element | null,
): Element | null {
  if (key.margin !== undefined && key.entry !== undefined) {
    const drawn = `[data-lf-margin-row="${CSS.escape(key.margin)}"] [data-lf-margin-entry-key="${CSS.escape(key.entry)}"]`;
    return (
      [...document.querySelectorAll(drawn)].find(
        (control) =>
          control.getAttribute("data-lf-margin-entry-owner") === (key.owner ?? null) &&
          control.checkVisibility(),
      ) ?? null
    );
  }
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
  if (key.part !== undefined) return namedUnder(owner, key);
  if (!key.at) return owner === page ? null : owner;
  if (key.revision !== readAtom(runtimeAtoms.revision)) return null;
  return placesIn(owner, key.at[0])[key.at[1]] ?? null;
}

// The element `key` names inside `holder` (`nameIn`), as a message or a draft's box:
// the element with its id, or its owner's generated control, else at its place, else
// the holder; a place inside a holder that isn't the page stays valid across
// revisions.
export function namedIn(holder: Element, key: FocusKey): Element | null {
  const owner = key.id ? holder.querySelector(`[id="${CSS.escape(key.id)}"]`) : holder;
  if (!owner || (key.name && owner.localName !== key.name)) return holder;
  if (key.part !== undefined) return namedUnder(owner, key);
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

// What says which field a control is: its `name` in the widget that records it, whose
// `tag` says how; or for any other control, its own id. One with neither is known by the
// words and the label it alone has (`editorSaying`).
type FieldIdentity = { id?: string; widget?: string; tag?: string; field?: string };
// The words in an editor the user wrote in, after its label (`captureTyped`).
export type TypedWords = FieldIdentity & { words: string; label?: string };
/** The words in a plain field a widget draws for itself (`captureDrawn`), by the widget's
 *  id and the field's name in it, and the page's revision as they were kept. */
export type DrawnWords = {
  words: string;
  label: string;
  drawn: { widget: string; name: string; revision: number | null };
};
export type CarryRecord = {
  id: string;
  name: string;
  state?: ControlState;
  changed?: boolean;
  widget?: string;
  field?: string;
  layer?: "modal" | "popover";
  scrollTop?: number;
  scrollLeft?: number;
};

type Verb = NonNullable<WidgetDeclaration["verbs"]>[string];
const verbsOf = (tag = ""): Record<string, Verb> => registry[tag]?.verbs ?? {};
const identity = (node: Element): FieldIdentity => {
  const field = node.getAttribute("name");
  if (field)
    for (let at = upFrom(node); at; at = upFrom(at))
      if (
        at.id &&
        Object.values(verbsOf(at.localName)).some(({ detail }) => fieldValues(detail))
      )
        return { widget: at.id, tag: at.localName, field };
  const id = builtIn(node, "id");
  return id ? { id } : {};
};
// The form a control belongs to. A widget that records a form's fields draws their values
// itself, and one put back here would read as the page's script setting it.
const formOf = (node: Element) => (node as Partial<HTMLInputElement>).form ?? null;
// Whether two controls are one field: the same `name` in the same widget, or neither in
// a widget that records it, where their id has already said so.
const sameField = (one: FieldIdentity, other: FieldIdentity) =>
  one.widget === other.widget && one.field === other.field;

// Capture before replacement. JSON records can cross a reload; held nodes remain local
// so an in-place install can skip restoration on the nodes it kept.
export function captureCarry(
  root: ParentNode,
  authored: ParentNode,
  inputs: UserInputsService,
) {
  const records = [];
  const held = new Map();
  const regionBodies = new Set(readingRegions().map(({ body }) => body));
  for (const node of root.querySelectorAll("[id]")) {
    if (!inPage(node)) continue;
    const id = builtIn(node, "id");
    const wrote = authored.querySelector(`#${CSS.escape(id)}`);
    if (wrote?.localName !== node.localName) continue;
    const record: CarryRecord = { id, name: node.localName };
    const who = identity(node);
    const state = who.widget && formOf(node) ? null : controlState(node);
    if (state && JSON.stringify(state) !== JSON.stringify(controlState(wrote)))
      Object.assign(record, { state, changed: inputs.changed.has(node), ...who });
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

/** Keeps the user on the control they are on, with their caret, through a draw that makes
 *  it anew (readings/control-name.js, `sameControl`): call the answer once it has drawn.
 *  One the draw kept, or that no name finds, it leaves alone. */
export const keepFocusAcross = () => {
  const held = holdCurrentLocation();
  const control = sameControl(held?.node ?? null);
  return () => {
    const now = control();
    if (now !== held?.node) held?.restore(now);
  };
};

// The words an editor holds as the user reads them: a field's value, or a box's words,
// line by line, whether or not it is drawn now, as in a disclosure the user has closed.
const said = (node: Element) =>
  holdsValue(node) ? node.value : says(node, { format: "lines" });

type Action = Extract<Event, { kind: "action" }>;
type Recording = Pick<Action, "verb" | "detail">;
// What an action records for the record's field, undefined where it doesn't name it.
const recorded = ({ verb, detail }: Recording, { tag, field = "" }: TypedWords) => {
  const spec = verbsOf(tag)[verb];
  const values = spec && fieldValues(spec.detail);
  return values && (detail[values] as Record<string, unknown> | undefined)?.[field];
};
// Whether an action records the record's words, as text or as the number they are.
const holds = (action: Recording, record: TypedWords) => {
  const value = recorded(action, record);
  return value === (typeof value === "number" ? Number(record.words) : record.words);
};
// The logged actions that record the record's field, and those that clear its widget's
// answer, but for the ones taken back.
const actionsOn = ({ authoritative }: SemanticRoot, record: TypedWords): Action[] => {
  if (record.widget === undefined) return [];
  const events = authoritative?.events ?? [];
  const undone = new Set(events.map((event) => event.kind === "undo" && event.undoes));
  const question = registry[record.tag ?? ""]?.question;
  return events.filter(
    (event): event is Action =>
      event.kind === "action" &&
      event.widget === record.widget &&
      !undone.has(event.id) &&
      (recorded(event, record) !== undefined ||
        (event.verb === question && !givesAnswer(event.detail))),
  );
};
/** Whether the agent has the record's words, as `root` reads the page: the last act that
 *  sent its field says them, and the user hasn't written them again since a revision asked
 *  that question again. Where the page has dropped the widget nothing says which came
 *  first, so words written again are kept for the user. */
export const agentHas = (root: SemanticRoot, record: TypedWords) => {
  const question = registry[record.tag ?? ""]?.question;
  const verbs = verbsOf(record.tag);
  const actions = actionsOn(root, record);
  const sent = actions.findLast(({ verb }) => verb === question || verbs[verb]?.task);
  if (!sent || !holds(sent, record)) return false;
  if (sent === actions.findLast((action) => holds(action, record))) return true;
  const entries = root.effective.widgets.get(sent.widget)?.entries;
  const standing = entries?.find(({ e }) => e.id === sent.id);
  return Boolean(standing && (sent.verb !== question || answers(standing)));
};
// Whether the record's widget has let go of its words, as one the page asks again does:
// the log recorded them last, and nothing in force on the widget says them now.
const letGo = (root: SemanticRoot, record: TypedWords) => {
  const last = actionsOn(root, record).at(-1);
  const inForce = last && root.effective.widgets.get(last.widget)?.entries;
  return Boolean(
    last && holds(last, record) && !inForce?.some(({ e }) => holds(e, record)),
  );
};

const labelOf = (node: Element) =>
  accessibleName(node) || node.getAttribute("name") || undefined;
const editorSaying = ({ words, label }: TypedWords): Element[] => {
  const editors = pageDocument().querySelectorAll(
    "input, textarea, [contenteditable], [role]",
  );
  const found = [...editors].filter(
    (node) =>
      typesText(node) &&
      isAuthoredNode(node) &&
      said(node) === words &&
      labelOf(node) === label,
  );
  return found.length === 1 ? found : [];
};

/** The control that is the record's field now, or null: `was`, the one it was captured
 *  from, where the draw kept it, or else the one that is the same field. */
export const fieldFor = (
  root: SemanticRoot,
  record: TypedWords,
  was?: Element,
): Element | null => {
  const { id, widget, field } = record;
  const page = pageDocument();
  const controls = was?.isConnected
    ? [was]
    : id === undefined && field === undefined
      ? editorSaying(record)
      : field === undefined
        ? [elementById(id, page)]
        : (elementById(widget, page)?.querySelectorAll(
            `[name="${CSS.escape(field)}"]`,
          ) ?? []);
  const found = [...controls].find(
    (node) => node && typesText(node) && sameField(record, identity(node)),
  );
  return found && !letGo(root, record) ? found : null;
};

// The page's editors the user wrote in, with their words: those its author wrote, a
// Markdown file's among them (`markdownFileFragment` marks them), or its script put
// there. A widget keeps the words typed in the fields its own view draws.
export const captureTyped = (inputs: UserInputsService): [Element, TypedWords][] =>
  [...inputs.changed].flatMap((node) => {
    if (!typesText(node) || heldSecret(node)) return [];
    if (!inPage(node) || !isAuthoredNode(node)) return [];
    const words = said(node);
    const label = labelOf(node);
    return words.trim()
      ? [[node, { words, ...(label && { label }), ...identity(node) }]]
      : [];
  });

type Field = HTMLInputElement | HTMLTextAreaElement;
const isField = (node: Element): node is Field =>
  node.matches("input, textarea") && typesText(node);
// What names a field in its widget: its id, or else its `name` or its label, in its row.
const drawnName = (field: Field) =>
  field.id ||
  JSON.stringify([
    field.name || accessibleName(field),
    closestAcross(field, "[data-lf-item]")?.getAttribute("data-lf-item"),
  ]);
/** The field `name` names in `widget`, or null where none or several are. */
export const drawnField = (widget: Element, name: string): Field | null => {
  const [found, another] = placesIn(widget, "input, textarea").filter(
    (node): node is Field =>
      isField(node) && widgetAt(node) === widget && drawnName(node) === name,
  );
  return another ? null : (found ?? null);
};
/** Whether `widget` has `field` on show, wherever the page has the widget itself. */
export const onShow = (field: Element, widget: Element) =>
  field.checkVisibility() || !widget.checkVisibility();
/** The fields the page's widgets draw and have on show, which still hold the words the
 *  user `left` there. One that its widget has closed or emptied has had its answer. */
export const captureDrawn = (
  { changed }: UserInputsService,
  left: WeakMap<Element, string>,
  revision: number | null,
): [Field, DrawnWords][] =>
  [...changed].flatMap((field) => {
    if (!isField(field) || heldSecret(field)) return [];
    const { value: words } = field;
    const widget = widgetAt(field);
    if (!words.trim() || left.get(field) !== words || !widget) return [];
    if (isAuthoredNode(field) || elementById(widget.id, pageDocument()) !== widget)
      return [];
    const name = drawnName(field);
    if (!onShow(field, widget) || drawnField(widget, name) !== field) return [];
    const drawn = { widget: widget.id, name, revision };
    return [[field, { words, label: accessibleName(field), drawn }]];
  });

// What a reload carries of the page (records/history.js): its controls' states and the
// user's words. Focus and its caret are the record's, which puts them back once the page
// has presented; a layer the page opened and how far a box was scrolled a reload loses.
export const pageState = (
  root: Element,
  authored: ParentNode,
  inputs: UserInputsService,
): (CarryRecord | TypedWords)[] => [
  ...captureCarry(root, authored, inputs).records.flatMap(
    ({ id, name, state, changed, widget, field }) =>
      state
        ? [
            {
              id,
              name,
              state,
              ...(changed && { changed }),
              ...(widget && field && { widget, field }),
            },
          ]
        : [],
  ),
  ...captureTyped(inputs).map(([, words]) => words),
];

// Whether `now`, standing where the user typed `words` (`from`, where known, as it
// stood then), holds them as an editor; they stay the user's there, and the editor they
// were typed in is theirs no longer (the header). A field that holds a secret now, as
// one a revision marked so, lets none of them out.
export const keepTyped = (
  words: string,
  now: Element | null,
  inputs: UserInputsService,
  from?: Element,
) => {
  const { changed } = inputs;
  const held =
    now !== null &&
    now.isConnected &&
    typesText(now) &&
    (heldSecret(now) || said(now) === words);
  if (from && (!held || from !== now)) changed.delete(from);
  if (held) changed.add(now);
  return held;
};

const tellPage = (node: Element, inputs: UserInputsService) => {
  if (node instanceof HTMLDetailsElement) return;
  if (node instanceof HTMLInputElement && node.type === "radio" && !node.checked)
    return;
  if (!typesText(node)) inputs.changed.add(node);
  tellSet(node);
};

// Restore authored values and disclosures in the replacement turn. Scroll joins the
// returned post-layout correction, which runs while the install still owns navigation,
// on the element standing for each record by then: a widget or a page script may have
// drawn it anew in between.
// A kept node keeps its state, apart from a select's choice (the header), and a
// changed tag is a different control.
export function restoreCarry(
  records: readonly (CarryRecord | TypedWords)[] | null | undefined,
  inputs: UserInputsService,
  held: ReadonlyMap<string, Element> = new Map(),
  tell = false,
) {
  const standing = (record: CarryRecord) => {
    const node = elementById(record.id, pageDocument());
    return node?.localName === record.name ? node : null;
  };
  const positions: CarryRecord[] = [];
  const told: [Element, ControlState][] = [];
  for (const record of records ?? []) {
    if ("words" in record) continue;
    const arrived = standing(record);
    if (!arrived) continue;
    const kept = arrived === held.get(record.id);
    if (
      record.state &&
      (!kept || arrived instanceof HTMLSelectElement) &&
      sameField(record, identity(arrived))
    ) {
      putControlState(arrived, record.state);
      if (tell && record.changed && !record.widget) {
        tellPage(arrived, inputs);
        told.push([arrived, record.state]);
      }
    }
    // A dialog drawn open from markup stands open but not modal, so it closes first.
    if (record.layer && !kept && nativeLayerKind(arrived) !== record.layer) {
      const layer = arrived as HTMLElement;
      closeNativeLayer(layer);
      showNativeLayer(layer, { modal: record.layer === "modal" });
    }
    if (!kept) positions.push(record);
  }
  for (const [node, state] of told)
    if (
      typesText(node) &&
      JSON.stringify(controlState(node)) !== JSON.stringify(state)
    ) {
      putControlState(node, state);
      tellPage(node, inputs);
    }
  return () => {
    for (const record of positions) {
      const arrived = standing(record);
      if (!arrived || !(record.scrollTop || record.scrollLeft)) continue;
      setScroll(arrived, {
        top: record.scrollTop || arrived.scrollTop,
        left: record.scrollLeft || arrived.scrollLeft,
      });
    }
  };
}
