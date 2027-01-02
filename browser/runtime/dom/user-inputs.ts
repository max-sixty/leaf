/* The user's inputs on the running page, counted by the root's input Layer
   (`userInputsLayer`), each reader's own hearing of them (`onUserInput`), and what
   they changed (`UserInputs`).

   Delayed work compares the count it began at (dom/user-intent.js), as a hand-back
   waiting a frame for its target does: a key, a press, a wheel, a touch, text entered,
   the window losing focus, as find-in-page takes it, or a step Back or Forward. A
   scroll is none of these: the runtime's own landings fire it, and each of the user's
   ways of scrolling begins with one that is. Some of them take the user away from the
   entry they are on rather than acting in it (`away`): a step Back or Forward, and
   leaving the window, as for another application, after which they come back to the
   same place. Either supersedes a gesture under way, but a return to an entry's record
   yields only to the user's acts within the entry (records/history.js). A search with
   find-in-page leaves the window too, so a return still under way can move the page
   from the match the search reached; the user leaving for another application while a
   slow reload arrives is the commoner case, and counting it would lose their place.

   The root mounts its Layer as it draws the page, so the count starts as the page
   shows: before it, the page shows nothing, and an input acts on nothing. Its window
   listeners go with the root's scope. A listener that reads the count as an input goes
   down, as one retaining an intent at a press would, finds that input counted only
   where it listens after the Layer: on the document, which an input reaches after the
   window, or on the window from a Layer the root builds after this one, as the keys
   Leaf hears in capture do (document-root.js, `rootLayers`). The readers modules start
   as they load read no count.

   The Layer also brings focus into a framed document on a trusted press or key. A
   framed document places focus only while it holds input (dom/focus-targets.js,
   `canPlaceFocus`). Aim cancels native mousedown focus and places its editor after
   layout, so a trusted input enters the browsing context before those handlers run.

   `UserInputs` holds the controls the user changed, which the carry of typed words, the
   arrival and revision admission read, and while it stands Leaf sees a field stop holding
   a secret (`heldSecret`), which the interaction log asks too. The document's core
   provides it (document-root.js, `coreFoundationLayer`), since that log records from boot,
   so it starts before the root draws, when no control shows to change. */
import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  FiberHandle,
  Layer,
} from "/vendor/effect-ui.js";
import { unhandledRunner } from "../base/effect-runtime.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import { drawnFrom, isAuthoredNode } from "../base/ui-marks.js";
import { standsStill } from "../base/pointer.js";
import { isElement } from "../shared/shadow-tree.js";
import { PRESSES, TEXT_FIELD } from "./control-selectors.js";

const INPUTS = ["pointerdown", "keydown", "input", "wheel", "touchstart", "blur"];

// Leaf's own box sends an `input` of its own for each of the user's edits, and it is the
// only one for words they dictate, drop or paste from a menu.
function isUsers(event: Event) {
  const from = event.composedPath()[0];
  return event.isTrusted || (from instanceof Element && from.matches(TEXT_FIELD));
}

// Hears each of the user's inputs as it goes down, in the capture phase at the window,
// before any command or drawing handler consumes it, until `signal` aborts. Firefox can
// send an arriving sandboxed window an inaccessible foreign wheel object, which is not
// this realm's Event and reaches no document; and entering a child frame blurs this
// window while its document still holds input through that child, so only leaving the
// document is a blur here.
export function hearInputs(
  read: (event: Event) => void,
  signal: AbortSignal,
  types = INPUTS,
) {
  const hear = (event: Event) => {
    if (
      event instanceof Event &&
      isUsers(event) &&
      (event.type !== "blur" || (event.target === window && !document.hasFocus()))
    )
      read(event);
  };
  for (const type of types)
    window.addEventListener(type, hear, { capture: true, passive: true, signal });
}

const userInputsAtom = Atom.make({ count: 0, away: 0 }).pipe(Atom.keepAlive);

const hands = Atom.make(false).pipe(Atom.keepAlive);
/** Whether the user moved the pointer, pressed, scrolled or typed in the last 2.5
 *  seconds, read through `get`: while they do, their next press is often under way. */
export const handsBusy = (get: AtomRead) => get(hands);

type Held = WeakRef<Element> | null;
const aimed = Atom.make<Held>(null).pipe(Atom.keepAlive);
/** The control the user last moved the pointer over, until the pointer leaves it, presses
 *  or has rested for 2.5 seconds, as `handsBusy` waits for the press it may be there for.
 *  Keys and scrolls don't renew it: a pointer left over a control aims at nothing. */
export const aimedAt = (get: AtomRead) => get(aimed)?.deref() ?? null;

const writing = Atom.make<Held>(null).pipe(Atom.keepAlive);
/** The field the user last typed in, for 2.5 seconds after each key in it or their leaving
 *  it: whatever a widget does about its words by then answers the user. None once they
 *  emptied it, or its widget recorded its words. */
export const writingIn = (get: AtomRead) => get(writing)?.deref() ?? null;

// Writes what the user is at to `atom`, which goes back to `rest` after 2.5 seconds with
// nothing written.
const spells = <A>(atom: Atom.Writable<A>, rest: A) =>
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const run = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
      Effect.map(unhandledRunner),
    );
    const settle = Effect.sync(() => registry.set(atom, rest));
    yield* Effect.addFinalizer(() => settle);
    return (now: A) => {
      registry.set(atom, now);
      run(Effect.sleep("2.5 seconds").pipe(Effect.andThen(settle)));
    };
  });

/** Counts the user's inputs, and enters a framed document on a trusted press or key,
 *  until the root's scope closes. */
export const userInputsLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const signal = yield* Effect.abortSignal;
    const moveHands = yield* spells(hands, false);
    const handsMoved = () => moveHands(true);
    const aim = yield* spells(aimed, null);
    const count = (away: boolean) =>
      registry.update(userInputsAtom, (inputs) => ({
        count: inputs.count + 1,
        away: inputs.away + (away ? 1 : 0),
      }));
    const framed = window !== window.top;
    hearInputs((event) => {
      handsMoved();
      count(event.type === "blur");
      if (
        framed &&
        (event.type === "pointerdown" || event.type === "keydown") &&
        !document.hasFocus()
      )
        window.focus();
    }, signal);
    hearInputs(handsMoved, signal, ["pointermove", "pointerup", "touchmove"]);
    hearInputs(
      (event) => {
        const { type, relatedTarget } = event as PointerEvent;
        // An `out` to nothing leaves the window.
        if (
          standsStill(event as PointerEvent) ||
          (type === "pointerout" && relatedTarget)
        )
          return;
        const path = type === "pointermove" ? event.composedPath() : [];
        const over = path.filter(isElement).find((node) => node.matches(PRESSES));
        aim(over ? new WeakRef(over) : null);
      },
      signal,
      ["pointermove", "pointerdown", "pointerout"],
    );
    // Going Back or Forward is the user's word too, though the browser's own buttons send
    // the page no input. Where the Navigation API runs, the step counts as it begins,
    // before Leaf's own handler for it (records/history.js) retains its intent; elsewhere
    // Leaf has no such handler, and the `popstate` that follows the step counts. An
    // opaque frame, as a live sample is, has the API with no entries and fires only
    // `popstate`.
    if (window.navigation?.currentEntry)
      window.navigation.addEventListener(
        "navigate",
        (event) => {
          if (event.navigationType === "traverse") count(true);
        },
        { signal },
      );
    else window.addEventListener("popstate", () => count(true), { signal });
  }),
);

/** A reader that hears every one of the user's inputs for as long as the root's scope
 *  stands, as a Layer the root provides beside `userInputsLayer`, or of `types` alone,
 *  which can name one that counts as no input, as `touchmove` does. */
export const userInputLayer = (read: (event: Event) => void, types = INPUTS) =>
  Layer.effectDiscard(
    Effect.map(Effect.abortSignal, (signal) => hearInputs(read, signal, types)),
  );

/** How many inputs the user has made on the page. */
export const inputCount = (get: AtomRead = readAtom) => get(userInputsAtom).count;

/** The user's inputs within the entry they are on: all but those that take them away
 *  from it. A return to an entry's record (records/history.js) yields to these alone,
 *  counted from where it began, or for the document's arrival from the document's
 *  start. */
export const entryInputCount = () => {
  const { count, away } = readAtom(userInputsAtom);
  return count - away;
};

/** Hears each of the user's inputs as it goes down, until the returned stop, for a
 *  reader that hears them while its own work runs. Mechanical owners may stop motion
 *  there. Hearing adds no binding and never claims the event. */
export const onUserInput = (read: (event: Event) => void) => {
  const listening = new AbortController();
  hearInputs(read, listening.signal);
  return () => listening.abort();
};

/** Runs `read` each time the user leaves the window for another, until the scope closes.
 *  Focus moving into a frame of this page blurs the window but keeps the user here, which
 *  `hasFocus` answers once the move is done. */
export const onWindowLeft = Effect.fnUntraced(function* (read: () => void) {
  const signal = yield* Effect.abortSignal;
  const run = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
    Effect.map(unhandledRunner),
  );
  const left = Effect.sync(() => {
    if (!document.hasFocus()) read();
  });
  addEventListener("blur", () => run(Effect.yieldNow.pipe(Effect.andThen(left))), {
    signal,
  });
});

/** A set of elements that lists its members and keeps none the page has let go. */
type ElementList = Iterable<Element> & {
  has(node: Element): boolean;
  add(node: Element): void;
  delete(node: Element): void;
};

const listedWeakly = (): ElementList => {
  const references: WeakMap<Element, WeakRef<Element>> = new WeakMap();
  const members: Set<WeakRef<Element>> = new Set();
  return {
    has: (node) => references.has(node),
    add(node) {
      if (references.has(node)) return;
      const reference = new WeakRef(node);
      references.set(node, reference);
      members.add(reference);
    },
    delete(node) {
      const reference = references.get(node);
      if (reference) members.delete(reference);
      references.delete(node);
    },
    *[Symbol.iterator]() {
      for (const reference of members) {
        const node = reference.deref();
        if (node) yield node;
        else members.delete(reference);
      }
    },
  };
};

/** The exclusive group `node`, a radio or a disclosure, stands in, as its scope and its
 *  kind and name. */
export const groupOf = (node: Element): [Node, string] | null => {
  if (node instanceof HTMLInputElement && node.type === "radio" && node.name)
    return [node.form ?? node.getRootNode(), `radio ${node.name}`];
  const name = node instanceof HTMLDetailsElement && node.getAttribute("name");
  return name ? [node.getRootNode(), `details ${name}`] : null;
};

const SECRET = /^(current-password|new-password|cc-number|cc-csc|one-time-code)$/i;
// Whether a field of this `type` and `autocomplete` holds a secret.
const isSecret = (type = "", autocomplete = "") =>
  type.toLowerCase() === "password" ||
  autocomplete.split(/\s+/).some((token) => SECRET.test(token));

// The fields seen holding a secret: as a reader asked of one, or as one in the document's
// own tree stopped being such a field, whoever made it. A field that stops being one in a
// shadow root or off the page, before any reader asked of it, isn't seen.
const secrets: WeakSet<Node> = new WeakSet();
const noteSecrets = (changes: readonly MutationRecord[]) => {
  for (const { target, attributeName, oldValue } of changes) {
    const was = oldValue ?? "";
    if (attributeName === "type" ? isSecret(was) : isSecret("", was))
      secrets.add(target);
  }
};
const secretsEnding = new MutationObserver(noteSecrets);

/** Whether `node`, made in any window, is a field that holds a secret, such as a password
 *  or a card number, by its type or `autocomplete`, now or as its author wrote it, or was
 *  seen holding one (`secrets`), as before a show-password control made it a text field.
 *  Its words stay out of what Leaf carries and records (records/form-preservation.js;
 *  transport/interaction-log.js). */
export const heldSecret = (node: EventTarget | null | undefined) => {
  if (!isElement(node)) return false;
  noteSecrets(secretsEnding.takeRecords());
  if (node.matches("input, select, textarea")) {
    const authored = drawnFrom(node)?.attrs;
    if (
      isSecret(
        (node as HTMLInputElement).type,
        node.getAttribute("autocomplete") ?? "",
      ) ||
      isSecret(authored?.type, authored?.autocomplete)
    )
      secrets.add(node);
  }
  return secrets.has(node);
};

// What a field or an editable box holds, to compare with itself alone, or null for any
// other control. A box of Leaf's own has its draft.
const contentOf = (node: Element) => {
  if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)
    return node.value;
  return node instanceof HTMLElement && node.isContentEditable && isAuthoredNode(node)
    ? node.innerHTML
    : null;
};

export type UserInputsService = Readonly<{
  /** The controls the user has changed in this document (`UserInputs`). */
  changed: ElementList;
  /** The fields and boxes whose edit the user has undone, until they edit them again. */
  undone: Iterable<Element>;
  /** The words the user last left in each field they typed in, which a widget may have
   *  written over since. */
  words: WeakMap<Element, string>;
  /** Forgets the words of the field whose own event is being handled, such as its Enter
   *  or `change`, as the widget records an action for it: the log has them now. */
  recorded(): void;
  /** Whether the user has changed `node`, or a control in the exclusive group it
   *  stands in. */
  edited(node: Element): boolean;
}>;

/** What the user changed in this document, heard until the document's scope closes.

    The controls the user has changed (`changed`), whose state a reload's arrival leaves
    as they left it (features/version-continuity.js, `installArrival`), and whose words a
    reload or a revision carries (records/form-preservation.js, `captureTyped`): a field or box a
    trusted `beforeinput` or `input` came from, seen as it starts, whatever the page's
    own handlers do with it, and a disclosure whose summary took a trusted `click`,
    which the browser fires for a press, a tap or a key that activates it, and for no
    right-click or cancelled press. An input of the user's that leaves a field or
    box as it was before they edited it, as undoing the edit does, makes it unchanged
    (`undone`) until they edit it again, whatever a script writes there meanwhile. A
    control in an exclusive group counts as changed where the user changed any member
    (`edited`), since HTML keeps the group to one choice and restoring one member would
    undo theirs: radios of one name in one form, or in one tree where they have none, and
    disclosures of one name in one tree. A page's own script makes no trusted input, so a
    disclosure find-in-page opens reads as the page's. Two more readings stand by what they cost: a click on a control
    inside a summary marks its disclosure, and its group, though nothing toggled, which
    needs such a control and a press during a start; and a form's native Reset is no
    change, so the arrival puts back words in the fields the user didn't touch, where
    they see them come back. A carry lets a control go once its words have gone
    elsewhere, and adopts one that holds them now (records/form-preservation.js, `keepTyped`). Each
    draw of the page reads the set whole (records/typed-inputs.js). */
export class UserInputs extends Context.Service<UserInputs, UserInputsService>()(
  "leaf/UserInputs",
) {
  static readonly layer = Layer.effect(
    UserInputs,
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const signal = yield* Effect.abortSignal;
      const changed = listedWeakly();
      const undone = listedWeakly();
      // What each held as the user's edit of it began, where it held no words of theirs.
      const starts: WeakMap<Element, string | null> = new WeakMap();
      const changedGroups: WeakMap<Node, Set<string>> = new WeakMap();
      const words: WeakMap<Element, string> = new WeakMap();
      let latest: WeakRef<Event> | null = null;
      // The last field typed in, while its words are still only there.
      let field: Held = null;
      const write = yield* spells(writing, null);
      secretsEnding.observe(document, {
        subtree: true,
        attributeFilter: ["type", "autocomplete"],
        attributeOldValue: true,
      });
      yield* Effect.addFinalizer(() => Effect.sync(() => secretsEnding.disconnect()));
      const noteChange = (node: Element) => {
        changed.add(node);
        undone.delete(node);
        const group = groupOf(node);
        if (!group) return;
        const [scope, name] = group;
        changedGroups.set(scope, (changedGroups.get(scope) ?? new Set()).add(name));
      };
      const hear = (event: Event) => {
        if (!event.isTrusted) return;
        if (event.type === "beforeinput" || event.type === "input") {
          const [target] = event.composedPath();
          if (!(target instanceof Element)) return;
          if (event.type === "beforeinput" && !changed.has(target))
            starts.set(target, contentOf(target));
          noteChange(target);
          if (event.type === "input" && "value" in target) {
            words.set(target, String(target.value));
            // A tick's or a slider's `input` is no `InputEvent`.
            if (event instanceof InputEvent)
              field = target.value ? new WeakRef(target) : null;
          }
          const start = starts.get(target);
          if (event.type === "input" && start != null && contentOf(target) === start) {
            changed.delete(target);
            undone.add(target);
          }
          return;
        }
        const summary = event
          .composedPath()
          .find((node) => node instanceof HTMLElement && node.localName === "summary");
        const details = summary instanceof HTMLElement ? summary.parentElement : null;
        if (details instanceof HTMLDetailsElement) noteChange(details);
      };
      for (const type of ["beforeinput", "input", "click"])
        window.addEventListener(type, hear, { capture: true, passive: true, signal });
      const handle = (event: Event) => {
        latest = new WeakRef(event);
        const [target] = event.composedPath();
        if (field && event.isTrusted && field.deref() === target) write(field);
      };
      for (const type of ["keydown", "input", "change", "focusout"])
        window.addEventListener(type, handle, { capture: true, passive: true, signal });
      return UserInputs.of({
        changed,
        undone,
        words,
        recorded() {
          // An event has a path only while it is handled.
          const [target] = latest?.deref()?.composedPath() ?? [];
          if (!(target instanceof Element) || !words.delete(target)) return;
          field = null;
          registry.set(writing, null);
        },
        edited(node) {
          if (changed.has(node)) return true;
          const group = groupOf(node);
          return Boolean(group && changedGroups.get(group[0])?.has(group[1]));
        },
      });
    }),
  );
}
