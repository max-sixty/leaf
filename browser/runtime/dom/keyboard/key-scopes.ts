/* How an owner gives its commands to the keyboard, and hears a press of one.

   An owner says what its commands are now as data (`KeyScope`, key-reading.ts) by drawing
   `KeyScopeRows` beside the element that carries the scope's name (`KEY_SCOPE`), and hears
   a press as an ordinary event, `Pressed`, in the same `update` its controls send to.

   The scope is filed under its name, one entry for each owner, so the scope an owner
   gives next replaces its last with no moment between. The keyboard reads the names
   around the user and the places beside them (shown-keys.ts), so as focus moves no
   owner is asked anything and nothing is written beside what the user is in: Firefox
   restyles the whole of a parent's first or last element when any node goes in beside
   it.

   Every press asks for its command by `askKey`, a key's, a pick's from `?` and a
   finger's on the page's controls alike, and the owners filed under its scope hear
   it. A press is a fact with a count, so two presses of one key are two, and an
   owner that mounts after a press never hears it (Effect UI's `reads.onChange`
   starts from the value as the reader binds). */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect.js";
import { contents, nextPass, registered } from "../../lib/effect-helpers.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { objectIds } from "../../base/ids.js";
import {
  KeyAddress,
  KeyRow,
  KeyScope,
  checkedScope,
  sameAddress,
} from "./key-reading.js";

/** A press of a command: which, by which key, or null for one asked for without its key. */
const KeyPress = Schema.Struct({
  count: Schema.Number,
  to: KeyAddress,
  binding: Schema.NullOr(Schema.String),
});
type KeyPress = typeof KeyPress.Type;

const { registry } = documentRuntime;
// Each owner's scope, by the owner, under the scope's name.
const filedUnder = Atom.family((_name: string) =>
  Atom.make<ReadonlyMap<number, KeyScope>>(new Map()),
);
const pressedIn = Atom.family((_scope: string) => Atom.make<KeyPress | null>(null));
/** Hears each command asked for in the scope named `scope` while the Effect's own scope
 *  stands, in the task that asks and ahead of the draw that gives the owner its
 *  `Pressed`. */
export const onCommand = (scope: string, hear: (to: KeyAddress) => void) =>
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    yield* registered(() =>
      registry.subscribe(pressedIn(scope), (press) => {
        if (press) hear(press.to);
      }),
    );
  });
/** The scopes filed under `names`. */
export const scopesNamed = (get: AtomRead, names: Iterable<string>) =>
  [...new Set(names)].flatMap((name) => [...get(filedUnder(name)).values()]);

/** The row a press names among `scopes`, the first that has it, or none where the press
 *  is another owner's or its owner offers the command as no longer running, as a control
 *  disabled since the press was asked for. */
const pressedRow = (to: KeyAddress, scopes: readonly KeyScope[]) => {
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
/** `sayRan` for a view that runs a command without asking for it (`askKey`). */
export const SayRan = Command.make(
  "Keyboard.ran",
  { args: { row: KeyRow, binding: Schema.NullOr(Schema.String) } },
  ({ row, binding }) =>
    Effect.sync(() => {
      sayRan(row, binding);
      return Component.noop;
    }),
);

/** Ask for the command at `to` with no key, or by `binding`.
 *
 *  It says here that the command ran, rather than its owner saying so, since a press
 *  that takes the user out of the owner's scope ends its reporter in the same flush.
 *  A row with a key of its own and a door (`through`) is the copy a door's scope
 *  offers of a row its owner reports with none, as Go-to's `g T` is: its press goes
 *  on to that row, which says it ran. */
export function askKey(to: KeyAddress, binding: string | null = null) {
  const pressed = pressedIn(to.scope);
  const row = pressedRow(to, scopesNamed(readAtom, [to.scope]));
  registry.update(pressed, (last) => ({ count: (last?.count ?? 0) + 1, to, binding }));
  if (row && !(row.through && row.keys.length)) sayRan(row, binding);
}
/** `askKey` for a view. */
export const AskKey = Command.make(
  "Keyboard.ask",
  { args: { to: KeyAddress, binding: Schema.NullOr(Schema.String) } },
  ({ to, binding }) =>
    Effect.sync(() => {
      askKey(to, binding);
      return Component.noop;
    }),
);

const KeyScopeEvents = UiSchema.TaggedEnum({
  /** The user pressed the owner's command, by `binding` or by picking it. */
  Pressed: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
});
const RowsMessage = UiSchema.TaggedEnum({
  Rescoped: {},
  HeardPress: { press: KeyPress },
});
const owners = objectIds();
// Files `scope` for `owner`, and says whether another owner has filed one of the same
// address, where a press would run in both. Undo's row in an untouched box stands under
// the name of the box's own keys and has an address of its own (`of`).
const file = (owner: number, scope: KeyScope) =>
  registry.modify(filedUnder(scope.scope), (filed) => [
    [...filed].some(([other, { of }]) => other !== owner && of === scope.of),
    new Map(filed).set(owner, scope),
  ]);
// Files an owner's scope until its next one, or until the owner goes. The scope is
// taken back a microtask later, once the next one has replaced it, so an owner keeps
// its order among the owners of its place, which `?` lists its commands in.
const File = Command.make(
  "Keyboard.file",
  {
    args: { owner: Schema.Number, scope: KeyScope, sole: Schema.Boolean },
    mode: "switch",
  },
  ({ owner, scope, sole }) =>
    Effect.gen(function* () {
      let shared = false;
      yield* registered(() => {
        const under = filedUnder(scope.scope);
        const release = registry.mount(under);
        shared = file(owner, scope);
        return () =>
          queueMicrotask(() => {
            registry.update(under, (filed) =>
              filed.get(owner) === scope
                ? new Map([...filed].filter(([one]) => one !== owner))
                : filed,
            );
            release();
          });
      });
      if (sole && shared) {
        // An owner this one replaces is gone by the next pass.
        yield* nextPass;
        if (file(owner, scope))
          return yield* Effect.die(
            new Error(
              `leaf: two of its views draw keys titled ${JSON.stringify(scope.title)}, so a key pressed in one would run in both; pass each \`withKeys\` a \`key\` of its own, such as its row's id`,
            ),
          );
      }
      return yield* Effect.never;
    }).pipe(Effect.scoped),
);

const filing = (
  owner: number,
  {
    scope,
    sole = false,
  }: { readonly scope: KeyScope; readonly sole?: boolean | undefined },
) => ({ owner, scope: checkedScope(scope), sole });

/** Reports an owner's commands while the owner draws it, and tells the owner each press of
 *  one. It draws nothing.
 *
 *  The scope is checked as the owner gives it (key-reading.ts, `checkedScope`), once for
 *  each value: one that can't be read fails this reporter alone. */
export const KeyScopeRows = Component.define({
  name: "KeyScopeRows",
  props: Schema.Struct({
    scope: KeyScope,
    // No other owner files a scope of this address, and one that does fails this one.
    sole: Schema.optional(Schema.Boolean),
  }),
  // The owner's number, under which it files its scope.
  model: Schema.Number,
  message: RowsMessage,
  events: KeyScopeEvents,
  reads: {
    pressed: {
      provider: UiAtom.family(pressedIn, { name: "KeyPresses" }),
      select: (_owner, { scope }) => scope.scope,
      onChange: (press) => (press ? RowsMessage.HeardPress({ press }) : undefined),
    },
  },
}).logic({
  init: ($) => {
    const owner = owners({});
    return $.set(owner).run(File.make(filing(owner, $.props)));
  },
  onPropsChange: () => RowsMessage.Rescoped(),
  update: {
    Rescoped: ($) => $.run(File.make(filing($.model, $.props))),
    HeardPress: ($, { press }) => {
      const row = pressedRow(press.to, [$.props.scope]);
      return row
        ? $.emit(
            KeyScopeEvents.Pressed({ command: row.command, binding: press.binding }),
          )
        : $.model;
    },
  },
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
export const reportedKeys = <R = never>(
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
