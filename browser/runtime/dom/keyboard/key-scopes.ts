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
  Command,
  Component,
  Effect,
  Equal,
  Html,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { contents, nextPass, registered } from "../../lib/effect-helpers.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { objectIds } from "../../base/ids.js";
import { reportFailure } from "../../shared/failure.js";
import { KEY_SCOPE } from "./key-location.js";
import { KeyAddress, KeyRow, KeyScope, readScope, sameAddress } from "./key-reading.js";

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
// Tells the agent what an owner's commands got wrong, by the widget that draws them, if
// one does: where its own keys stand (`of`), since a question's scope stands on the
// group around the widget too.
const tellFaults = ({ scope, of }: KeyScope, [first, ...more]: readonly string[]) => {
  const named = (name: string) =>
    document.querySelector(`[${KEY_SCOPE}~="${CSS.escape(name)}"]`);
  const at = (of !== undefined && named(of)) || named(scope);
  reportFailure(
    at ?? document.documentElement,
    new Error(more.length ? `${first}, and ${more.length} more such` : first),
  );
};
// Files an owner's scope until its next one, or until the owner goes. The scope is
// taken back a microtask later, once the next one has replaced it, so an owner keeps
// its order among the owners of its place, which `?` lists its commands in.
const File = Command.make(
  "Keyboard.file",
  { args: { owner: Schema.Number, given: KeyScope }, mode: "switch" },
  ({ owner, given }) =>
    Effect.gen(function* () {
      const { scope, faults } = readScope(given);
      yield* registered(() => {
        const under = filedUnder(scope.scope);
        const release = registry.mount(under);
        registry.update(under, (filed) => new Map(filed).set(owner, scope));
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
      if (faults.length) {
        // A widget's own element takes the scope's name in a later draw.
        yield* nextPass;
        tellFaults(scope, faults);
      }
      return yield* Effect.never;
    }).pipe(Effect.scoped),
);

/** Reports an owner's commands while the owner draws it, and tells the owner each press of
 *  one. It draws nothing.
 *
 *  The scope is read as the owner gives it (key-reading.ts, `readScope`), once for each
 *  value. A widget may draw its rows from data that changes long after its author tried
 *  it, so what can't be read costs its rows their keys, never the drawing around them,
 *  and the agent hears of it as of any failure of the widget. */
export const KeyScopeRows = Component.define({
  name: "KeyScopeRows",
  props: Schema.Struct({
    scope: KeyScope,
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
    return $.set(owner).run(File.make({ owner, given: $.props.scope }));
  },
  onPropsChange: () => RowsMessage.Rescoped(),
  update: {
    Rescoped: ($) => $.run(File.make({ owner: $.model, given: $.props.scope })),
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
