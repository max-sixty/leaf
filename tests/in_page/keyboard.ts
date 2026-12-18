/* What the keyboard offers where the user is: its reading (dom/keyboard/key-reading.ts,
   `KeyReading`), which the listener, `?` and the leaf's menu all read. And the keys a
   test gives an element of its own, as an owner outside Effect UI gives its own
   (dom/keyboard/outside-keys.ts). */
import { Atom } from "/vendor/effect-ui.js";
import { askKey, declareKeys, keyReading, readAtom } from "/runtime/check-api.js";

type Press = Parameters<typeof declareKeys>[1];
type KeyRow = Parameters<Press>[0];
type KeyScope = Parameters<Press>[1];
type AroundScope = Extract<KeyScope, { stands: "around" }>;

const reading = () => keyReading(readAtom)?.reading;

/** Whether ⌘Z would run Undo where the user is, as `offered` says. */
export function undoOffered(offered: boolean): boolean {
  const bindings = reading()?.bindings ?? [];
  return (
    bindings.some(
      ({ binding, to }) => binding === "Mod+z" && to.command === "history.undo",
    ) === offered
  );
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
  const withdraw = declareKeys(
    Atom.make((): readonly KeyScope[] => [
      { ...scope, scope: name, stands: "around", rows },
    ]),
    ({ command, does }, _scope, binding) => {
      if (does === "runs") runs.get(command)?.(binding);
    },
  );
  owners.set(element, { name, withdraw });
  named(element, name, true);
}

/** Leave `giveKeys` and `askCommand` on the window as `__lfKeys` and `__lfAsk`, for a
 *  test whose own script still calls them there. A test's own module imports them
 *  instead, and this goes with the last such script. */
export function lendToWindow(): void {
  Object.assign(window, { __lfKeys: giveKeys, __lfAsk: askCommand });
}
