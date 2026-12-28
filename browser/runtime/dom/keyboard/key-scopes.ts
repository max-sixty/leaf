/* How an owner gives its commands to the keyboard, and hears a press of one.

   An owner says what its commands are now as data (`KeyScope`, key-reading.ts) by drawing
   `KeyScopeRows` beside the element that carries the scope's name (`KEY_SCOPE`), and hears
   a press as an ordinary event, `Pressed`, in the same `update` its controls send to. A
   scope the page may hold many of, such as a thread or an option group, is drawn with
   `KeyScopeHere`, whose commands count only while the user is in it.

   `KeyScopeRows` reads two shared keys, which the document's root provides (keyboard.ts):
   one collects the reports, the other shares the last press. A press is a fact with a count,
   so two presses of one key are two, and an owner that mounts after a press never hears it
   (Effect UI's `reads.onChange` starts from the value as the reader binds).

   `KeyScopeHere` files its scope under the scope's name instead, one entry for each owner,
   so the scope an owner gives next replaces its last with no moment between. The keyboard
   reads the names around the user (`ScopesHere`), so as focus moves no owner is asked
   anything and nothing is written beside what the user is in: Firefox restyles the whole
   of a parent's first or last element when any node goes in beside it. */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  Queue,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { contents, registered } from "../../lib/effect-helpers.js";
import type { AtomRead } from "../../base/state-atom.js";
import { objectIds } from "../../base/ids.js";
import { keyLocation } from "./key-location.js";
import {
  KeyAddress,
  KeyRow,
  KeyScope,
  checkedScope,
  sameAddress,
} from "./key-reading.js";

/** A press of a command: which, by which key, or null for one asked for without its key. */
export const KeyPress = Schema.Struct({
  count: Schema.Number,
  to: KeyAddress,
  binding: Schema.NullOr(Schema.String),
});
export type KeyPress = typeof KeyPress.Type;

export const KeyPressesMessage = UiSchema.TaggedEnum({
  // A key, a close request or a pick from `?` asked for a command.
  Pressed: { to: KeyAddress, binding: Schema.NullOr(Schema.String) },
});

export const KeyReports = Component.sharedKey({
  name: "KeyReports",
  schema: Schema.Array(KeyScope),
  reports: KeyScope,
});
export const KeyPresses = Component.sharedKey({
  name: "KeyPresses",
  schema: Schema.NullOr(KeyPress),
  message: KeyPressesMessage,
  receives: ["Pressed"],
});

/** The row a press names among `scopes`, the first that has it, or none where the press
 *  is another owner's or its owner offers the command as no longer running, as a control
 *  disabled since the press was asked for. */
export const pressedRow = ({ to }: KeyPress, ...scopes: readonly KeyScope[]) => {
  for (const { scope, of, rows } of scopes)
    for (const row of rows)
      if (row.does === "runs" && sameAddress(to, { scope, of, command: row.command }))
        return row;
  return undefined;
};

/** The event with which a command's run ends, which the interaction log records and the
 *  suite's shift watch reads. */
export const COMMAND_INVOKED = "lf-command-invoked" satisfies keyof DocumentEventMap;

/** Say a command ran (`COMMAND_INVOKED`). */
export const sayRan = (row: KeyRow, binding: string | null) =>
  void document.dispatchEvent(
    new window.CustomEvent(COMMAND_INVOKED, {
      detail: {
        id: row.command,
        title: row.title,
        description: row.description ?? "",
        binding: binding ?? undefined,
        travels: row.travels ?? false,
      },
    }),
  );
/** Say that a view's command ran, as its press reaches the view (keyboard.ts,
 *  `PressedKeys`): said there rather than by the view, since a press that takes the user
 *  out of the view's scope ends the view's reporter in the same flush. */
export const SayRan = Command.make(
  "Keyboard.ran",
  { args: { row: KeyRow, binding: Schema.NullOr(Schema.String) } },
  ({ row, binding }) =>
    Effect.sync(() => {
      sayRan(row, binding);
      return Component.noop;
    }),
);

const KeyScopeEvents = UiSchema.TaggedEnum({
  /** The user pressed the owner's command, by `binding` or by picking it. */
  Pressed: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
});
const RowsMessage = UiSchema.TaggedEnum({
  HeardPress: { press: KeyPress },
});
const heardIn = (scope: KeyScope, press: KeyPress) => {
  const row = pressedRow(press, scope);
  return (
    row && KeyScopeEvents.Pressed({ command: row.command, binding: press.binding })
  );
};
const KeyScopeProps = Schema.Struct({ scope: KeyScope });

/** Reports an owner's commands while the owner draws it, and tells the owner each press of
 *  one. It draws nothing.
 *
 *  The scope is checked as the owner gives it (key-reading.ts, `checkedScope`), once for
 *  each value: one that can't be read fails this reporter alone. The keyboard asks every
 *  reporter for its report again whenever one changes, so the report is the scope as it
 *  stands. */
export const KeyScopeRows = Html.component({
  name: "KeyScopeRows",
  props: KeyScopeProps,
  model: Schema.Null,
  message: RowsMessage,
  events: KeyScopeEvents,
  reads: {
    reports: { provider: KeyReports, report: (_model, { scope }) => scope },
    pressed: {
      provider: KeyPresses,
      onChange: (press) => (press ? RowsMessage.HeardPress({ press }) : undefined),
    },
  },
}).make({
  init: ($) => {
    checkedScope($.props.scope);
    return null;
  },
  onPropsChange: ({ scope }) => void checkedScope(scope),
  update: {
    HeardPress: ($, { press }) => {
      const heard = heardIn($.props.scope, press);
      return heard ? $.emit(heard) : $.model;
    },
  },
  view: (h) => contents(h, []),
});

const KeysMessage = UiSchema.TaggedEnum({
  Pressed: {
    scope: Schema.String,
    of: Schema.optional(Schema.String),
    command: Schema.String,
    binding: Schema.NullOr(Schema.String),
  },
});
/** The view, named `name`, that reports the commands `scopes` holds now, for as long as
 *  the chrome draws it, and runs `press` for each press of one: the keys of a page mode,
 *  a walk or the page itself, which draw nothing of their own. `press` gives null where
 *  no press runs anything, as for a row the browser answers. */
export const reportedKeys = <R>(
  name: string,
  scopes: Atom.Atom<readonly KeyScope[]>,
  press: (
    pressed: (typeof KeysMessage)["Type"],
  ) => Command.Command<Component.Noop, R> | null,
) =>
  Html.component({
    name,
    model: Schema.Null,
    message: KeysMessage,
    reads: { scopes: UiAtom.share(scopes, { name: `${name}.scopes` }) },
  }).make({
    init: () => null,
    update: {
      Pressed: ($, pressed) => {
        const command = press(pressed);
        return command ? $.run(command) : $.model;
      },
    },
    view: (h) =>
      contents(
        h,
        h.reads.scopes.map((scope) =>
          KeyScopeRows(h, {
            key: `${scope.scope} ${scope.of ?? scope.title ?? ""}`,
            props: { scope },
            onEmit: {
              Pressed: (pressed) =>
                KeysMessage.Pressed({ scope: scope.scope, of: scope.of, ...pressed }),
            },
          }),
        ),
      ),
  });

/** `reportedKeys` for one of the page's commands, as `row` reads it. */
export const pageCommand = <R = never>(
  name: string,
  row: (get: AtomRead) => KeyRow,
  press: () => Command.Command<Component.Noop, R> | null,
) =>
  reportedKeys(
    name,
    Atom.make((get): readonly KeyScope[] => [
      { scope: "page", stands: "page", title: null, rows: [row(get)] },
    ]).pipe(Atom.withEquality(Equal.equals)),
    press,
  );

// The place each owner under a name has, by the owner, and the scope it files there, null
// until it has filed one. A write files in an open place alone, so one that comes before
// the place opens (`filing`), or after it closes, leaves nothing behind.
type Places = ReadonlyMap<number, KeyScope | null>;
const placesUnder = Atom.family((_name: string) => Atom.make<Places>(new Map()));
/** The scopes the page holds under `name`, whether or not the user is there. */
export const filedUnder = (get: AtomRead, name: string): readonly KeyScope[] =>
  [...get(placesUnder(name)).values()].flatMap((scope) => scope ?? []);
const filed = Atom.family((name: string) => {
  const places = placesUnder(name);
  return Atom.writable(
    (get) => get(places),
    (at, [owner, scope]: readonly [number, KeyScope]) => {
      if (at.get(places).has(owner))
        at.set(places, new Map(at.get(places)).set(owner, scope));
    },
  );
});
const Filed = UiAtom.family(filed, { name: "Filed" });
const pressedIn = Atom.family((_scope: string) => Atom.make<KeyPress | null>(null));
const owners = objectIds();
const FilingMessage = UiSchema.TaggedEnum({
  Rescoped: {},
  HeardPress: { press: KeyPress },
});
// Holds a place open under `name` for as long as its owner is drawn, and asks the owner to
// file what it gives.
const filing = (owner: number, name: string) =>
  Subscription.make("filing", [owner, name], ([owner, name]) =>
    Stream.callback<typeof FilingMessage.Type, never, AtomRegistry.AtomRegistry>(
      (queue) =>
        Effect.gen(function* () {
          const registry = yield* AtomRegistry.AtomRegistry;
          const places = placesUnder(name);
          yield* registered(() => registry.mount(places));
          yield* registered(() => {
            registry.update(places, (open) => new Map(open).set(owner, null));
            return () =>
              registry.update(
                places,
                (open) => new Map([...open].filter(([one]) => one !== owner)),
              );
          });
          Queue.offerUnsafe(queue, FilingMessage.Rescoped());
        }),
    ),
  );

/** The scopes filed under the names around the user. */
export const ScopesHere = UiAtom.share(
  Atom.make((get): readonly KeyScope[] => {
    const { on, around } = get(keyLocation);
    const names = new Set([
      ...on,
      ...around.flatMap((at) => ("scope" in at ? [at.scope] : [])),
    ]);
    return [...names].flatMap((name) => filedUnder(get, name));
  }).pipe(Atom.withEquality(Equal.equals)),
  { name: "ScopesHere", schema: Schema.Array(KeyScope) },
);
/** Tells the owners filed under a press's scope of it. */
export const FiledPresses = UiAtom.family(pressedIn, { name: "FiledPresses" });

/** `KeyScopeRows` for a scope the page may hold many of: its commands count while the user
 *  is in the element carrying the scope's name (see the header). */
export const KeyScopeHere = Html.component({
  name: "KeyScopeHere",
  props: KeyScopeProps,
  // The owner's number, under which it files its scope.
  model: Schema.Number,
  message: FilingMessage,
  events: KeyScopeEvents,
  reads: {
    pressed: {
      provider: FiledPresses,
      select: (_owner, { scope }) => scope.scope,
      onChange: (press) => (press ? FilingMessage.HeardPress({ press }) : undefined),
    },
  },
}).make({
  init: () => owners({}),
  onPropsChange: () => FilingMessage.Rescoped(),
  update: {
    Rescoped: ($) => {
      const scope = checkedScope($.props.scope);
      return $.run(Filed.set(scope.scope, [$.model, scope]));
    },
    HeardPress: ($, { press }) => {
      const heard = heardIn($.props.scope, press);
      return heard ? $.emit(heard) : $.model;
    },
  },
  subscriptions: ({ model, props: { scope } }) => [filing(model, scope.scope)],
  view: (h) => contents(h, []),
});
