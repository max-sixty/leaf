/* Mechanical user state carried across a live document replacement.
 *
 * Capture matches live elements to the outgoing authored source by id and tag. Restore
 * matches those identities in the arriving document and skips nodes the patch retained,
 * which keep their state, with two exceptions. A select holds its choice in its options,
 * which the patch may rebuild, so a retained select takes its choice back. And Firefox
 * (162) takes focus from a `textarea` inside a node it moves, and sends no event, so the
 * field the user is typing in takes focus back where the patch left it on nothing.
 * Generated controls, and an author's whose value a widget keeps, may name a stable
 * `data-lf-carry` key inside their nearest named owner, which must itself match authored markup by id and tag. Another named
 * wrapper establishes a different scope, never skipped. A control in the shadow root
 * its widget draws into has the widget as its owner (`partOwner`), as one in the
 * widget's own tree does. Only focus and caret cross: their widget owns their values
 * and drawing. Other unnamed elements and changed tags carry nothing.
 *
 * The words in each editor the user wrote in, a field that takes typing or a box the
 * page made editable (dom/focus-targets.js, `typesText`), cross a reload beside its
 * state and every draw of the page (records/typed-words.js), read from the editor
 * itself (`captureTyped`). The editor is their one unit: where a replacement leaves no
 * editor holding them, neither the one they were typed in nor the one that is the same
 * field now (`fieldFor`), they join the page's own draft, once, unless the agent has
 * them (`agentHas`), and the editor is no longer theirs (`keepTyped`). A field that has
 * ever held a secret carries nothing (dom/user-inputs.js, `UserInputs`).
 *
 * A control's state (`state`) crosses only to the same field (`sameField`), and only
 * where it differs from the outgoing authored node's. Read both nodes through the same platform properties: reflected attributes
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
 * such place, since it names nothing the arriving revision must hold; a move of the
 * open thread from one reader to another takes a thread key whole
 * (features/thread-routes.js, `carry`).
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
import { focusDestination, focused } from "../dom/focus.js";
import { readAtom } from "../base/state-atom.js";
import {
  deepFocus,
  likeSelector,
  placeable,
  readCaret,
  typesText,
} from "../dom/focus-targets.js";
import { getService } from "../base/document-context.js";
import { TEXT_BOX } from "../dom/control-selectors.js";
import { UserInputs } from "../dom/user-inputs.js";
import { authorWrote } from "../base/ui-marks.js";
import { accessibleName } from "../readings/addressable-names.js";
import {
  builtIn,
  closestAcross,
  hostIn,
  nativeLayerKind,
  renderedUnder,
  skipped,
  upFrom,
} from "../lib/shadow-tree.js";
import { closeNativeLayer, showNativeLayer } from "../dom/layer-stack.js";
import { readingRegions } from "../readings/reading-regions.js";
import { elementById, inPage, pageDocument, says } from "../readings/passages.js";
import { ADDRESSABLE } from "../readings/anchor-resolution.js";
import { runtime } from "../state/context.js";
import { registry } from "../state/registry.js";
import { drawnThreadId, THREAD, threadPart, wholeThread } from "./thread/selectors.js";
import type { Caret } from "../base/held-place.js";
import type { WidgetDeclaration } from "../../types/contract.js";
import type { Event } from "../../types/domain.js";
import type { SemanticRoot } from "../state/semantic-application.js";

// The named element a generated control's key is unique within: the nearest above it,
// out through the shadow root a widget draws into, where the page's own tree holds only
// the host.
const partOwner = (part: Element) => closestAcross(upFrom(part), "[id]");

// What the user changed in this document, and the fields that have held a secret.
const userInputs = () => getService(UserInputs);

/** A control's state as a reload carries it, one kind per control. */
type ControlState =
  | { open: boolean }
  | { checked: boolean }
  | { chosen: string[] }
  | { value: string };

// The state a reload carries for a control, each where the control holds it: whether a
// disclosure is open; the tick of a checkbox or radio; the values of the options
// chosen in a select, several where it takes `multiple`; and the words in a text box
// or an input, other than a file input, whose value only the browser sets, and a field
// that has held a secret.
const holdsTick = (node: Element): node is HTMLInputElement =>
  node instanceof HTMLInputElement &&
  (node.type === "checkbox" || node.type === "radio");
const holdsValue = (node: Element): node is HTMLElement & { value: string } =>
  node instanceof HTMLElement &&
  (node.matches(TEXT_BOX) ||
    (node instanceof HTMLInputElement && node.type !== "file" && !holdsTick(node)));
const controlState = (node: Element): ControlState | null => {
  if (node instanceof HTMLDetailsElement) return { open: node.open };
  if (node instanceof HTMLSelectElement)
    return { chosen: [...node.selectedOptions].map((option) => option.value) };
  if (holdsTick(node)) return { checked: node.checked };
  if (holdsValue(node) && !userInputs().secret(node)) return { value: node.value };
  return null;
};

// A select takes back the chosen options it still has. Where it has none of them, as
// after a revision that took the chosen option away, it keeps what it shows. A control
// already holding the state is left unwritten, since a reload puts the state back
// twice, around the page's own startup scripts (features/version-continuity.js).
export function putControlState(node: Element, state: ControlState) {
  if (node instanceof HTMLDetailsElement && "open" in state) {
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

// A key names a page element by `id` and `name`, its tag, with `part` and `partName`
// for a generated control's `data-lf-carry` key and tag; or a part of a thread by
// `thread`, the thread's id, and `on`: its reply, a message (`message`), or its
// drawing; or a margin control by `margin`, its row's key, and `entry` and `owner`,
// its entry's key and owner. `at` is an unnamed element's place in its holder,
// and `revision` the page's as the key was read, which a place in the page needs (the
// header).
export type FocusKey = {
  margin?: string;
  entry?: string;
  owner?: string;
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
  if (named && standIn === named)
    return { id: builtIn(named, "id"), name: named.localName };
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
  return withCaret(key.at ? { ...key, revision: runtime.currentRevision } : key);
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
  if (key.part !== undefined) return keyedFocus(owner, key);
  if (!key.at) return owner === page ? null : owner;
  if (key.revision !== runtime.currentRevision) return null;
  return placesIn(owner, key.at[0])[key.at[1]] ?? null;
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

// What says which field a control is: its `name` in the widget that records it, whose
// `tag` says how; or for any other control, its own id. One with neither is known by the
// words and the label it alone has (`editorSaying`).
type FieldIdentity = { id?: string; widget?: string; tag?: string; field?: string };
// The words in an editor the user wrote in, after its label (`captureTyped`).
export type TypedWords = FieldIdentity & { words: string; label?: string };
export type CarryRecord = {
  id: string;
  name: string;
  state?: ControlState;
  changed?: boolean;
  widget?: string;
  field?: string;
  layer?: "modal" | "popover";
  focus?: boolean;
  part?: string;
  partName?: string;
  scrollTop?: number;
  scrollLeft?: number;
  caret?: Caret;
};

type Verb = NonNullable<WidgetDeclaration["verbs"]>[string];
const verbsOf = (tag = ""): Record<string, Verb> => registry[tag]?.verbs ?? {};
// Where a verb records its widget's fields' values: the property of its detail declared
// as a map by name (`propertyNames`), or undefined where it records none.
const valuesIn = ({ detail }: Verb) =>
  Object.entries(detail?.properties ?? {}).find(
    ([, schema]) => "propertyNames" in schema,
  )?.[0];
const identity = (node: Element): FieldIdentity => {
  const field = node.getAttribute("name");
  if (field)
    for (let at = upFrom(node); at; at = upFrom(at))
      if (at.id && Object.values(verbsOf(at.localName)).some(valuesIn))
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
// so an in-place install can skip restoration on the nodes it kept. Only a key naming
// an element by its id or its owner's key carries focus here (the header).
export function captureCarry(root: ParentNode, authored: ParentNode) {
  // The focused control in whichever tree holds it, a widget's shadow root included.
  const at = focused(readAtom);
  const key = focusKey(at);
  const focus = key?.id && !key.at && !key.thread ? key : null;
  const records = [];
  const held = new Map();
  const regionBodies = new Set(readingRegions().map(({ body }) => body));
  for (const node of root.querySelectorAll("[id]")) {
    if (!inPage(node)) continue;
    const id = builtIn(node, "id");
    const wrote = authored.querySelector(`#${CSS.escape(id)}`);
    if (wrote?.localName !== node.localName) continue;
    const record: CarryRecord = { id, name: node.localName };
    if (focus?.id === id && focus.name === node.localName)
      Object.assign(record, focus, { focus: true });
    const who = identity(node);
    const state = who.widget && formOf(node) ? null : controlState(node);
    if (state && JSON.stringify(state) !== JSON.stringify(controlState(wrote)))
      Object.assign(record, { state, changed: userInputs().changed.has(node), ...who });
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
  return { records, held, at };
}

// The words an editor holds as the user reads them: a field's value, or a box's words,
// line by line, whether or not it is drawn now, as in a disclosure the user has closed.
const said = (node: Element) =>
  holdsValue(node) ? node.value : says(node, { format: "lines" });

type Action = Extract<Event, { kind: "action" }>;
type Recording = Pick<Action, "verb" | "detail">;
// What an action records for the record's field, undefined where it doesn't name it.
const recorded = ({ verb, detail }: Recording, { tag, field = "" }: TypedWords) => {
  const spec = verbsOf(tag)[verb];
  const values = spec && valuesIn(spec);
  return values && (detail[values] as Record<string, unknown> | undefined)?.[field];
};
// Whether an action records the record's words, as text or as the number they are.
const holds = (action: Recording, record: TypedWords) => {
  const value = recorded(action, record);
  return value === (typeof value === "number" ? Number(record.words) : record.words);
};
// The logged actions that record the record's field, but for those taken back.
const actionsOn = ({ authoritative }: SemanticRoot, record: TypedWords): Action[] => {
  if (record.widget === undefined) return [];
  const events = authoritative?.events ?? [];
  const undone = new Set(events.map((event) => event.kind === "undo" && event.undoes));
  return events.filter(
    (event): event is Action =>
      event.kind === "action" &&
      event.widget === record.widget &&
      !undone.has(event.id) &&
      recorded(event, record) !== undefined,
  );
};
/** Whether the agent has the record's words, as `root` reads the page: the last send of
 *  its field says them, and the question it answered hadn't been asked again when they
 *  were last recorded (`answered`). */
export const agentHas = (root: SemanticRoot, record: TypedWords) => {
  const actions = actionsOn(root, record);
  const verbs = verbsOf(record.tag);
  const sent = actions.findLast(({ verb }) => !verbs[verb]?.unsent);
  const last = actions.findLast((action) => holds(action, record));
  return Boolean(sent && holds(sent, record) && last?.answered !== false);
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
      authorWrote(node) &&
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
export const captureTyped = (): [Element, TypedWords][] =>
  [...userInputs().changed].flatMap((node) => {
    if (!typesText(node) || userInputs().secret(node)) return [];
    if (!inPage(node) || !authorWrote(node)) return [];
    const words = said(node);
    const label = labelOf(node);
    return words.trim()
      ? [[node, { words, ...(label && { label }), ...identity(node) }]]
      : [];
  });

// What a reload carries of the page (records/history.js): its controls' states and the
// user's words. Focus and its caret are the record's, which puts them back once the page
// has presented; a layer the page opened and how far a box was scrolled a reload loses.
export const pageState = (
  root: Element,
  authored: ParentNode,
): (CarryRecord | TypedWords)[] => [
  ...captureCarry(root, authored).records.flatMap(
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
  ...captureTyped().map(([, words]) => words),
];

// Whether `now`, standing where the user typed `words` (`from`, where known, as it
// stood then), holds them as an editor; they stay the user's there, and the editor they
// were typed in is theirs no longer (the header). A field that holds a secret now, as
// one a revision marked so, lets none of them out.
export const keepTyped = (words: string, now: Element | null, from?: Element) => {
  const { changed, secret } = userInputs();
  const held =
    now !== null &&
    now.isConnected &&
    typesText(now) &&
    (secret(now) || said(now) === words);
  if (from && (!held || from !== now)) changed.delete(from);
  if (held) changed.add(now);
  return held;
};

const tellPage = (node: Element) => {
  if (node instanceof HTMLDetailsElement) return;
  if (node instanceof HTMLInputElement && node.type === "radio" && !node.checked)
    return;
  if (!typesText(node)) userInputs().changed.add(node);
  for (const type of ["input", "change"])
    node.dispatchEvent(new Event(type, { bubbles: true }));
};

// Restore authored values, disclosures, focus and caret in the replacement turn, so
// typing continues while renderers settle. Generated controls become visible after
// upgrade: their focus joins scroll in the returned post-layout correction, which
// runs while the install still owns navigation, on the element standing for each
// record by then: a widget or a page script may have drawn it anew in between.
// A kept node keeps its state, apart from what the header names, and a changed tag is a
// different control.
export function restoreCarry(
  records: readonly (CarryRecord | TypedWords)[] | null | undefined,
  { held, at }: Omit<ReturnType<typeof captureCarry>, "records"> = {
    held: new Map(),
    at: null,
  },
  handoffFocus: (move: () => void) => unknown = (move) => move(),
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
        tellPage(arrived);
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
      tellPage(node);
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
  const { body } = document;
  if (at && typesText(at) && placeable(at) && deepFocus() === body)
    handoffFocus(() => focusDestination(at, "return"));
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
