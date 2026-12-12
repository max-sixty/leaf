/* The keyboard's one door for an owner the document's root doesn't draw: an imperative
   owner, and a view that a root of the chrome's own draws, as the floating panel's is. It
   carries such an owner's report in and a press back, and decides nothing.

   An imperative owner gives `declareKeys` an atom of the scopes it offers now, as data, so
   its report moves as what it read through `get` moves. Where a command depends on
   something only the document shows, such as a control another owner draws, the owner
   reads an invalidation that the change itself moves (`changesUnder`, or
   base/state-atom.ts, `eventInvalidation`) before it reads the document. Nothing asks it
   as a key goes down.

   A root of the chrome's own hosts `relayedKeyboard`, the same two keys the document's
   root provides, so a view in it reports with `KeyScopeRows` (key-scopes.ts) exactly as it
   will once the document's root draws it.

   It goes with its last caller, as do the three lines of keyboard.ts that read it. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Equal,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { createStateAtom, readAtom, type AtomRead } from "../../base/state-atom.js";
import {
  KeyAddress,
  KeyScope,
  checkedScope,
  type KeyInput,
  type KeyReading,
  type KeyRow,
} from "./key-reading.js";
import {
  KeyPress,
  KeyPresses,
  KeyPressesMessage,
  KeyReports,
  pressedRow,
} from "./key-scopes.js";

type Scopes = Atom.Atom<readonly KeyScope[]>;
const declared = createStateAtom<readonly Scopes[]>([]);
const relayed = createStateAtom<ReadonlyMap<number, readonly KeyScope[]>>(new Map());
const pressed = createStateAtom<KeyPress | null>(null);

/** Offer the commands of `scopes` for as long as the owner stands, and hear each press of
 *  one, with its row as reported. Returns what withdraws them. An owner that runs a press
 *  as a button's click says itself what ran (scopes.ts, `invoke`); any other says it with
 *  `sayRan` (key-scopes.ts). */
export function declareKeys(
  scopes: Scopes,
  press: (row: KeyRow, scope: KeyScope, binding: string | null) => void,
): () => void {
  // A declaration that can't be read is its owner's failure, and takes no one else's keys.
  const read = Atom.make((get): readonly KeyScope[] => {
    try {
      return get(scopes).map(checkedScope);
    } catch (error) {
      reportError(error);
      return [];
    }
  });
  declared.set([...declared.peek(), read]);
  const stop = documentRuntime.registry.subscribe(pressed.atom, (asked) => {
    if (!asked) return;
    for (const scope of readAtom(read)) {
      const row = pressedRow(asked, scope);
      // The press reaches here inside the root's own flush, where an owner's action could
      // set another view's props, so it runs in a microtask of the same task.
      if (row) return queueMicrotask(() => press(row, scope, asked.binding));
    }
  });
  return () => {
    stop();
    declared.set(declared.peek().filter((one) => one !== read));
  };
}

/** An invalidation that moves as anything under `element` is drawn, for a command whose
 *  availability only the document shows. It watches only while a reading follows it. */
export const changesUnder = (element: Element): Atom.Atom<number> =>
  Atom.make((get) => {
    let moves = 0;
    const observer = new MutationObserver(() => Atom.batch(() => get.setSelf(++moves)));
    observer.observe(element, { childList: true, subtree: true, attributes: true });
    get.addFinalizer(() => observer.disconnect());
    return moves;
  });

// ---------------------------------------------------------------------------
// The document's side (keyboard.ts)
// ---------------------------------------------------------------------------

/** Every scope reported through the door. */
export const OutsideScopes = UiAtom.share(
  Atom.make((get): readonly KeyScope[] => [
    ...get(declared.atom).flatMap((scopes) => get(scopes)),
    ...[...get(relayed.atom).values()].flat(),
  ]).pipe(Atom.withEquality(Equal.equals)),
  { name: "OutsideScopes", schema: Schema.Array(KeyScope) },
);
/** Tell the owners outside of a press. */
export const TellOutside = Command.make(
  "Keyboard.tellOutside",
  { args: { press: KeyPress } },
  ({ press }) =>
    Effect.sync(() => {
      pressed.set(press);
      return Component.noop;
    }),
);
const asked = createStateAtom<Pick<KeyPress, "to" | "binding"> | null>(null);
/** A command a view outside asked for. */
export const AskedOutside = UiAtom.share(asked.atom, { name: "AskedOutside" });

const keyboardWritable = Atom.make<{ input: KeyInput; reading: KeyReading } | null>(
  null,
).pipe(Atom.keepAlive);
/** The keyboard's reading, as `Keys` keeps it for readers outside. */
export const KeyboardMirror = UiAtom.share(keyboardWritable, {
  name: "KeyboardMirror",
});
/** The keyboard's reading, for a reader the document's root doesn't draw, or null before
 *  the root stands. */
export const keyReading = (get: AtomRead) => get(keyboardWritable);

const keysOf = Atom.family((command: string) =>
  Atom.make((get): readonly string[] =>
    (keyReading(get)?.reading.bindings ?? []).flatMap(({ binding, to }) =>
      to.command === command ? [binding] : [],
    ),
  ).pipe(Atom.withEquality(Equal.equals)),
);
/** The keys that run the command `select` names where the user is now, for the control
 *  that shows them: its `aria-keyshortcuts` and its tooltip. One member for each command,
 *  so a move redraws only the controls whose keys it changed. */
export const CommandKeys = UiAtom.family(keysOf, { name: "CommandKeys" });

// ---------------------------------------------------------------------------
// A root of the chrome's own
// ---------------------------------------------------------------------------

const Relay = Command.make(
  "Keyboard.relay",
  { args: { root: Schema.Number, scopes: Schema.Array(KeyScope) } },
  ({ root, scopes }) =>
    Effect.sync(() => {
      relayed.set(new Map(relayed.peek()).set(root, scopes));
      return Component.noop;
    }),
);
const withdraw = (root: number) => {
  const left = new Map(relayed.peek());
  if (left.delete(root)) relayed.set(left);
};
const RelayMessage = UiSchema.TaggedEnum({ Reported: {} });
const RelayedReports = Component.define({
  name: "KeyReports",
  props: Schema.Struct({ root: Schema.Number }),
  model: Schema.Null,
  message: RelayMessage,
  shares: {
    key: KeyReports,
    schema: Schema.Array(KeyScope),
    value: ({ collected }) => collected,
    collects: { schema: KeyScope, onChange: () => RelayMessage.Reported() },
  },
}).make({
  init: () => null,
  update: {
    Reported: ($) => $.run(Relay.make({ root: $.props.root, scopes: $.collected })),
  },
  // A root that closes takes its reports with it.
  subscriptions: ({ props: { root } }) => [
    Subscription.make("relay", root, () =>
      Stream.callback<never>(() =>
        Effect.addFinalizer(() => Effect.sync(() => withdraw(root))),
      ),
    ),
  ],
});

const PressedShare = UiAtom.share(pressed.atom, { name: "PressedOutside" });
const Ask = Command.make(
  "Keyboard.ask",
  { args: { to: KeyAddress, binding: Schema.NullOr(Schema.String) } },
  (press) =>
    Effect.sync(() => {
      asked.set(press);
      return Component.noop;
    }),
);
const RelayedPresses = Component.define({
  name: "KeyPresses",
  model: Schema.Null,
  message: KeyPressesMessage,
  reads: { pressed: PressedShare },
  shares: {
    key: KeyPresses,
    schema: Schema.NullOr(KeyPress),
    value: ({ reads }) => reads.pressed,
    receives: ["Pressed"],
  },
}).make({
  init: () => null,
  update: { Pressed: ($, { to, binding }) => $.run(Ask.make({ to, binding })) },
});

let roots = 0;
/** The providers a root of the chrome's own hosts for the views it draws. */
export const relayedKeyboard = () => {
  const root = (roots += 1);
  return [
    { provider: RelayedReports, props: () => ({ root }) },
    RelayedPresses,
  ] as const;
};
