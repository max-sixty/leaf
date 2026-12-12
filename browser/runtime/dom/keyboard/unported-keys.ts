/* The old register as one owner outside the root, while its declarations move over
   (notes/effect-ui-transition.md, item 2), and the one place that says which keyboard
   answers a press.

   The new keyboard answers while the user is in a scope that has moved (`MOVED`), unless
   a mode of the old one holds the keyboard over it, as Go-to does once `g` arms it. It
   then answers every key, the page's own commands and the keys of a widget in a message
   included, so those commands reach it from here as data. Everywhere else the old
   dispatcher does, and it hears nothing while the new one answers (`keyboardAnswers`).

   A row's closures are read here, each in an atom of its own, and never as a key goes
   down. An atom a closure reads through `get` moves its row. Anything else it reads
   moves nothing on its own, so, as the old painter did, each repaint frame reads the rows
   again, which is what `repaint()` already asks for after a change no atom holds. A
   second press inside that frame can therefore meet a row as it stood; the rows that
   read such state are the ones the cutover has to give an event of their own.

   Cut with the register: this module, `pageCommandRows` and `scopesAtPlace`
   (register.ts), and `scopesMoved` (scopes.ts). */
import { Atom, Equal } from "/vendor/effect-ui.js";
import {
  invalidate,
  invalidation,
  readAtom,
  type AtomRead,
} from "../../base/state-atom.js";
import { excludedByInert, renderedParent } from "../../lib/shadow-tree.js";
import { focused } from "../focus.js";
import {
  commandAvailable,
  commandElement,
  commandReady,
  commandRoutes,
  commandRun,
  contextBindings,
  declaredBindings,
  descriptionOf,
  scopeAvailable,
  titleOf,
  word,
  type Command,
  type CommandEntry,
  type CommandRoute,
  type Scope,
} from "./bindings.js";
import { userIn } from "./dispatch.js";
import { DOCUMENT, keyLocation, nameKeyScopes } from "./key-location.js";
import {
  sameAddress,
  type KeyAddress,
  type KeyRow,
  type KeyScope,
} from "./key-reading.js";
import { declareKeys, keyReading } from "./outside-keys.js";
import { BACK_OUT, pageCommandRows, scopesAtPlace } from "./register.js";
import { invoke, scopesAt, scopesMoved } from "./scopes.js";

// The scopes whose keys the new keyboard answers.
const MOVED = ["panel.thread", "panel.reply", "command-reference"];
// Scopes of the old register that take the keyboard, or letters of it, while they stand.
const HOLDING = [
  "page map",
  "go to",
  "response options",
  "reactions",
  "page search",
  "target picker",
  "region capture",
  "draw mode",
  "design mode",
  "comparison mode",
];

// A bundled widget names its scope as its own (effect-widget.ts, `widgetKeys`).
const hasMoved = (scope: string) => MOVED.includes(scope) || scope.startsWith("widget:");
/** Whether the new keyboard answers a press now, and so the old one doesn't. */
export const keyboardAnswers: Atom.Atom<boolean> = Atom.make((get) => {
  const { on, around } = get(keyLocation);
  const moved = [
    ...on,
    ...around.flatMap((at) => ("scope" in at ? [at.scope] : [])),
  ].some(hasMoved);
  return (
    moved &&
    !HOLDING.some((name) =>
      scopesAtPlace(get, name).some(
        (scope) => userIn(get, scope) && scopeAvailable(get, scope),
      ),
    )
  );
});

const framed = invalidation();
/** A repaint frame: what no atom holds is read again. */
export const readUnportedKeys = () => invalidate(framed);

type Source = { row: Command; route: CommandRoute | null };
const runs = ({ row, route }: Source) =>
  Boolean(
    route?.run ||
    row.run ||
    row.runKey ||
    (route?.control ?? row.control) !== undefined,
  );
const readRow = (get: AtomRead, row: Command): KeyRow[] => {
  const routes = commandRoutes(get, row);
  return (routes.length ? routes : [null]).map((route): KeyRow => {
    const named = route ?? row;
    const keys = route
      ? [
          ...(route.binding === undefined ? [] : [route.binding]),
          ...contextBindings(get, route),
        ]
      : [...declaredBindings(get, row), ...contextBindings(get, row)];
    const label = route ? null : word(get, row.label);
    return {
      command: named.id,
      title: titleOf(get, route?.title === undefined ? row : route),
      description:
        descriptionOf(get, route?.description === undefined ? row : route) || undefined,
      keys,
      ...(label != null && { label }),
      does: !commandReady(get, row, route)
        ? "waits"
        : !commandAvailable(get, row, route)
          ? "unavailable"
          : runs({ row, route })
            ? "runs"
            : "browser",
      ...(row.repeat && { repeat: true }),
      ...(row.native && { native: true }),
      ...(row.travels && { travels: true }),
      ...(row.id === "command.reference.open" && { everywhere: true }),
      ...(row.runFromCommandReference === false && { unlisted: true }),
      ...(row.commandReferenceWhen?.() === false && { unlisted: true }),
    };
  });
};
/** `declared` as the data the keyboard takes, for an owner that still writes its rows as
 *  the old register takes them and has read, through `get`, what moves them. */
export const rowsNow = (get: AtomRead, declared: readonly Command[]): KeyRow[] =>
  declared.flatMap((row) => readRow(get, row));
/** Run the row or route `command` names among `declared`, as its press. */
export function runRow(
  declared: readonly Command[],
  command: string,
  binding: string | null,
) {
  for (const row of declared) {
    const route = commandRoutes(readAtom, row).find(({ id }) => id === command) ?? null;
    if (!route && row.id !== command) continue;
    const key = route?.binding ?? binding ?? declaredBindings(readAtom, row)[0] ?? null;
    const run = commandRun(row, key, commandElement(readAtom, row, route), route);
    if (run)
      invoke({ id: command, row, entry: { route } }, run, {
        key: binding ?? undefined,
      });
    return;
  }
}
const rows = new WeakMap<Command, Atom.Atom<readonly KeyRow[]>>();
const rowsOf = (get: AtomRead, declared: readonly Command[]): KeyRow[] =>
  declared.flatMap((row) => {
    let atom = rows.get(row);
    if (!atom) {
      atom = Atom.make((get): readonly KeyRow[] => {
        get(framed);
        return readRow(get, row);
      }).pipe(Atom.withEquality(Equal.equals));
      rows.set(row, atom);
    }
    return [...get(atom)];
  });

// An element a declaration of the old register stands on, named for the location.
let named = 0;
const names = new WeakMap<Element, string>();
const nameOf = (element: Element) => {
  let name = names.get(element);
  if (!name) names.set(element, (name = `unported-${(named += 1)}`));
  return name;
};
const standing = (element: Element) =>
  scopesAt(element).filter((scope) => !scope.contextual);
nameKeyScopes(scopesMoved, (element) =>
  standing(element).length ? [nameOf(element)] : [],
);

type Placed = { scope: KeyScope; sources: readonly Command[]; of: Scope | null };
const around = (get: AtomRead): Placed[] => {
  get(scopesMoved);
  const found: Placed[] = [];
  for (let at = focused(get); at; at = renderedParent(at))
    for (const scope of standing(at)) {
      if (!scopeAvailable(get, scope) || excludedByInert(at)) continue;
      found.push({
        scope: {
          scope: nameOf(at),
          title: scope.title ?? null,
          stands: "around",
          rows: rowsOf(get, scope.rows),
        },
        sources: scope.rows,
        of: scope,
      });
    }
  return found;
};
// The scope a keyless page command is reached through, as Go-to's destinations are.
const doorOf = (get: AtomRead, { command, keys }: KeyRow): Pick<KeyRow, "through"> => {
  if (keys.length) return {};
  for (const door of pageCommandRows(get)) {
    const opened = door.opens?.()?.rows.find(({ id }) => id === command);
    const binding = opened && declaredBindings(get, opened)[0];
    if (binding !== undefined) return { through: { command: door.id, binding } };
  }
  return {};
};
const placed = (get: AtomRead): Placed[] => {
  if (!get(keyboardAnswers)) return [];
  // The page's Escape, the ladder of what stands open on it, is a row of the page's.
  const page = [...pageCommandRows(get), BACK_OUT];
  const release = scopesAtPlace(get, "current-location").filter((scope) =>
    userIn(get, scope),
  );
  const previews = scopesAtPlace(get, "preview").filter((scope) => userIn(get, scope));
  return [
    ...previews.map((scope) => ({
      scope: {
        scope: "preview",
        title: scope.title ?? null,
        stands: "over" as const,
        rows: rowsOf(get, scope.rows),
      },
      sources: scope.rows,
      of: scope,
    })),
    ...around(get),
    ...release.map((scope) => ({
      scope: {
        scope: DOCUMENT,
        title: scope.title ?? null,
        stands: "around" as const,
        rows: rowsOf(get, scope.rows),
      },
      sources: scope.rows,
      of: scope,
    })),
    {
      scope: {
        scope: "page",
        title: null,
        stands: "page",
        rows: rowsOf(get, page).map((row) => ({ ...row, ...doorOf(get, row) })),
      },
      sources: page,
      of: null,
    },
  ];
};

const unported: Atom.Atom<readonly KeyScope[]> = Atom.make((get): readonly KeyScope[] =>
  placed(get).map(({ scope }) => scope),
).pipe(Atom.withEquality(Equal.equals));

const sourceOf = (get: AtomRead, to: KeyAddress): Source | null => {
  for (const { scope, sources } of placed(get))
    for (const row of sources) {
      const route =
        commandRoutes(get, row).find(({ id }) =>
          sameAddress(to, { scope: scope.scope, of: scope.of, command: id }),
        ) ?? null;
      if (
        route ||
        sameAddress(to, { scope: scope.scope, of: scope.of, command: row.id })
      )
        return { row, route };
    }
  return null;
};

/** Offer the old register's commands to the new keyboard. */
export const mountUnportedKeys = () =>
  declareKeys(unported, ({ command }, { scope, of }, binding) => {
    const source = sourceOf(readAtom, { scope, of, command });
    if (source) runRow([source.row], command, binding);
  });

// ---------------------------------------------------------------------------
// The reading, for the painters and readers that still name a row of the register
// ---------------------------------------------------------------------------

type Routes = Map<Command, Map<string | undefined, CommandEntry[]>>;
/** What `availableCommandRoutes` (dispatch.ts) says, from the new keyboard's reading, or
 *  null where the old one answers. */
export function readingRoutes(get: AtomRead): Routes | null {
  if (!get(keyboardAnswers)) return null;
  const routes: Routes = new Map();
  for (const { binding, to } of keyReading(get)?.reading.bindings ?? []) {
    const source = sourceOf(get, to);
    if (!source) continue;
    const reached =
      routes.get(source.row) ?? new Map<string | undefined, CommandEntry[]>();
    reached.set(binding, [{ id: to.command, binding, route: source.route }]);
    routes.set(source.row, reached);
  }
  return routes;
}
/** The key that runs one of `ids` now, or undefined where the old keyboard answers. */
export function readingBinding(
  get: AtomRead,
  ids: Iterable<string>,
): string | null | undefined {
  if (!get(keyboardAnswers)) return undefined;
  const wanted = new Set(ids);
  return (
    keyReading(get)?.reading.bindings.find(({ to }) => wanted.has(to.command))
      ?.binding ?? null
  );
}
/** Whether pressing `binding` now runs `row`, or undefined where the old one answers. */
export function readingRuns(
  get: AtomRead,
  binding: string,
  row: Command,
): boolean | undefined {
  if (!get(keyboardAnswers)) return undefined;
  const to = keyReading(get)?.reading.bindings.find(
    (one) => one.binding === binding,
  )?.to;
  return Boolean(to && sourceOf(get, to)?.row === row);
}
