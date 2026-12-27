/* What the keyboard offers where the user is: its reading (dom/keyboard/key-reading.ts,
   `KeyReading`), which the listener, `?` and the Leaf menu all read. And the keys a
   test gives an element of its own, reported as a widget reports its own
   (dom/keyboard/key-scopes.ts, `KeyScopeHere`). */
import {
  Component,
  Effect,
  Exit,
  Html,
  Schema,
  Scope,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  askKey,
  documentRuntime,
  keyReading,
  KeyScopeHere,
  mountRoot,
  readAtom,
} from "/runtime/check-api.js";
import { undoOffered as undoRuns } from "../../dev/leaf_dev/in_page/key_routes.js";

type KeyScope = Component.Props<typeof KeyScopeHere>["scope"];
type AroundScope = Extract<KeyScope, { stands: "around" }>;
type KeyRow = AroundScope["rows"][number];

const reading = () => keyReading(readAtom)?.reading;

/** Whether ⌘Z would run Undo where the user is, as `offered` says. */
export function undoOffered(offered: boolean): boolean {
  return undoRuns() === offered;
}

/** Each command a key runs where the user is, by its id, with those keys, and each
 *  command `?` would run there that no key reaches, with none. A command several scopes
 *  offer, such as each thread's own, lists the keys of all of them. */
export function availableCommands(): Record<string, string[]> {
  const shown = reading();
  const reached: Record<string, string[]> = {};
  for (const { at, keys, runs } of shown?.commands ?? [])
    if (runs && !keys.length) reached[at.command] ??= [];
  for (const { binding, to } of shown?.bindings ?? [])
    reached[to.command] = [
      ...new Set([...(reached[to.command] ?? []), binding]),
    ].sort();
  return reached;
}

/** Press the command `id` where the user is, as a pick from `?` asks for it
 *  (`askKey`), for a test that runs a command at an instant no key reaches, such as
 *  inside a trip's first frame. Throws where nothing runs the command there. */
export function askCommand(id: string): void {
  const shown = reading();
  const at =
    shown?.bindings.find(({ to }) => to.command === id)?.to ??
    shown?.commands.find(({ at, runs }) => runs && at.command === id)?.at;
  if (!at) throw new Error(`leaf: nothing runs ${id} where the user is`);
  askKey(at);
}

/** A row of a test's scope: a `KeyRow` whose `does` is "runs" unless it says
 *  otherwise, with `run(binding)` for what a press does (null for a pick from `?`),
 *  which runs only while the row as reported runs. */
type TestRow = Omit<KeyRow, "does"> & {
  readonly does?: KeyRow["does"];
  readonly run?: (binding: string | null) => void;
};
/** What a test's scope says of itself; `giveKeys` names it and stands it around its
 *  element. */
type TestScope = Omit<AroundScope, "scope" | "stands" | "rows"> & {
  readonly rows: readonly TestRow[];
};

const owners = new Map<Element, { name: string; withdraw: () => void }>();
let made = 0;

/** Put `name` first among the scopes `element` names, or with `on` false take it out. */
function named(element: Element, name: string, on: boolean): void {
  const before = element.getAttribute("data-lf-key-scope") ?? "";
  const names = before.split(" ").filter((one) => one && one !== name);
  if (on) names.unshift(name);
  const value = names.join(" ");
  if (value === before) return;
  if (value) element.setAttribute("data-lf-key-scope", value);
  else element.removeAttribute("data-lf-key-scope");
}

/** Give `element` the commands of `scope`, or with `null` take them back. `element`
 *  carries the scope's name (`data-lf-key-scope`), so its keys work while the user is
 *  in it. */
export function giveKeys(element: Element, scope: TestScope | null): void {
  const held = owners.get(element);
  held?.withdraw();
  const name = held?.name ?? `test:${(made += 1)}`;
  if (!scope) {
    owners.delete(element);
    named(element, name, false);
    return;
  }
  const rows = scope.rows.map(({ run: _run, ...row }): KeyRow => ({
    does: "runs",
    ...row,
  }));
  const runs = new Map(scope.rows.map(({ command, run }) => [command, run]));
  const Pressed = UiSchema.TaggedEnum({
    Pressed: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
  });
  const Owner = Html.component({
    name: "TestKeys",
    model: Schema.Null,
    message: Pressed,
  }).make({
    init: () => null,
    update: ($, { command, binding }) => {
      queueMicrotask(() => runs.get(command)?.(binding));
      return $.model;
    },
    view: (h) =>
      KeyScopeHere(h, {
        key: "keys",
        props: { scope: { ...scope, scope: name, stands: "around", rows } },
        onEmit: { Pressed: (pressed) => pressed },
      }),
  });
  const root = Scope.makeUnsafe();
  Effect.runSync(
    mountRoot(Owner, {}, document.createElement("div"), { key: name }).pipe(
      Scope.provide(root),
      Effect.provide(documentRuntime.layer),
    ),
  );
  const withdraw = () => void Effect.runFork(Scope.close(root, Exit.void));
  owners.set(element, { name, withdraw });
  named(element, name, true);
}
