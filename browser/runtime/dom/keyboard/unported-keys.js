/* Compiled from unported-keys.ts by build/typescript.mjs; edit that file. */ /* The old register as one owner outside the root, while its declarations move over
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

} from "../../base/state-atom.js";
import { excludedByInert } from "../../lib/shadow-tree.js";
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
  referencedCommandEntry,
  routedCommand,
  scopeAvailable,
  titleOf,
  word,




} from "./bindings.js";
import { userIn } from "./dispatch.js";
import { DOCUMENT, keyLocation, nameKeyScopes } from "./key-location.js";
import {
  sameAddress,



} from "./key-reading.js";
import { declareKeys } from "./outside-keys.js";
import { keyReading } from "./shown-keys.js";
import { BACK_OUT, pageCommandRows, scopesAtPlace } from "./register.js";
import { invoke, scopesFor, scopesMoved } from "./scopes.js";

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
const hasMoved = (scope        ) =>
  MOVED.includes(scope) || scope.startsWith("widget:");
/** Whether the new keyboard answers a press now, and so the old one doesn't. */
export const keyboardAnswers                     = Atom.make((get) => {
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


const runs = ({ row, route }        ) =>
  Boolean(
    route?.run ||
    row.run ||
    row.runKey ||
    (route?.control ?? row.control) !== undefined,
  );
const readRow = (get          , row         )           => {
  const routes = commandRoutes(get, row);
  return (routes.length ? routes : [null]).map((route)         => {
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
        ? "pending"
        : !commandAvailable(get, row, route)
          ? "unavailable"
          : runs({ row, route })
            ? "runs"
            : "browser",
      ...(row.repeat && { repeat: true }),
      ...(row.native && { native: true }),
      ...(word(get, row.waits) && { last: true }),
      ...(row.travels && { travels: true }),
      ...(row.id === "command.reference.open" && { everywhere: true }),
      ...(row.runFromCommandReference === false && { listed: "keys"          }),
      ...(row.commandReferenceWhen?.() === false && { listed: "never"          }),
    };
  });
};
/** `declared` as the data the keyboard takes, for an owner that still writes its rows as
 *  the old register takes them and has read, through `get`, what moves them. */
export const rowsNow = (get          , declared                    )           =>
  declared.flatMap((row) => readRow(get, row));
/** Run the row or route `command` names among `declared`, as its press. */
export function runRow(
  declared                    ,
  command        ,
  binding               ,
) {
  for (const row of declared) {
    const route = commandRoutes(readAtom, row).find(({ id }) => id === command) ?? null;
    if (!route && row.id !== command) continue;
    // An alias runs the command it names, as its own scope declares it now.
    const reference = routedCommand(route);
    const aliased = reference && referencedCommandEntry(readAtom, reference);
    const key = route?.binding ?? binding ?? declaredBindings(readAtom, row)[0] ?? null;
    const run = reference
      ? aliased &&
        commandRun(
          reference.row,
          reference.binding,
          commandElement(readAtom, reference.row, aliased.route),
          aliased.route,
        )
      : commandRun(row, key, commandElement(readAtom, row, route), route);
    if (run)
      invoke({ id: command, row, entry: { route } }, run, {
        key: binding ?? undefined,
      });
    return;
  }
}
const rows = new WeakMap                                       ();
const rowsOf = (get          , declared                    )           =>
  declared.flatMap((row) => {
    let atom = rows.get(row);
    if (!atom) {
      atom = Atom.make((get)                    => {
        get(framed);
        return readRow(get, row);
      }).pipe(Atom.withEquality(Equal.equals));
      rows.set(row, atom);
    }
    return [...get(atom)];
  });

// An element a declaration of the old register stands on, named for the location.
let named = 0;
const names = new WeakMap                 ();
const nameOf = (element         ) => {
  let name = names.get(element);
  if (!name) names.set(element, (name = `unported-${(named += 1)}`));
  return name;
};
const scopeName = ({ el, contextual }       ) =>
  `${nameOf(el )}${contextual ? ".aliases" : ""}`;
// The register's element scopes around the user, the ones it forwards to where they are
// included (scopes.ts, `scopesFor`).
const standing = (get          , on                ) => {
  get(scopesMoved);
  return scopesFor(get, on).filter(
    (scope) => scopeAvailable(get, scope) && !excludedByInert(scope.el ?? null),
  );
};
nameKeyScopes((get, on) => {
  const found = new Map                   ();
  for (const scope of standing(get, on)) {
    const names = found.get(scope.el ) ?? [];
    const name = scopeName(scope);
    if (!names.includes(name)) found.set(scope.el , [...names, name]);
  }
  return found;
});

// A declaration in force and the scope it stands for, kept apart from what its rows say
// now: a row's words may name a key, as the leaf's do, and so read what the keys do.



const place = (
  scope        ,
  stands                    ,
  { title = null, rows }                               ,
)         => ({ scope, stands, title, sources: rows })          ;
// Page scopes the register stands at the focused element, after every element's own.
const AT_FOCUS = [
  "composer",
  "text entry",
  "thread",
  "link",
  "disclosure",
  "image",
  "heading",
  "current-location",
];
// The scope a keyless page command is reached through, as Go-to's destinations are.
const doorOf = (get          , { command, keys }        )                          => {
  if (keys.length) return {};
  for (const door of pageCommandRows(get)) {
    const opened = door.opens?.()?.rows.find(({ id }) => id === command);
    const binding = opened && declaredBindings(get, opened)[0];
    if (binding !== undefined) return { through: { command: door.id, binding } };
  }
  return {};
};
const placed = Atom.make((get)                    => {
  if (!get(keyboardAnswers)) return [];
  const { on, around } = get(keyLocation);
  const inPanel = [
    ...on,
    ...around.flatMap((at) => ("scope" in at ? [at.scope] : [])),
  ].some((scope) => scope.startsWith("panel."));
  const named = (name        ) =>
    scopesAtPlace(get, name).filter(
      (scope) => userIn(get, scope) && scopeAvailable(get, scope),
    );
  return [
    ...named("preview").map((scope) => place("preview", "over", scope)),
    ...standing(get, focused(get)).map((scope) =>
      place(scopeName(scope), "around", scope),
    ),
    ...AT_FOCUS.filter((name) => !inPanel || !["text entry", "thread"].includes(name))
      .flatMap(named)
      .map((scope) => place(DOCUMENT, "around", scope)),
    // The page's Escape, the ladder of what stands open on it, is a row of the page's.
    place("page", "page", {
      rows: [
        ...pageCommandRows(get),
        ...named("preview here").flatMap(({ rows }) => rows),
        BACK_OUT,
      ],
    }),
  ];
});
const unported                                 = Atom.make((get)                      =>
  get(placed).map(
    ({ sources, ...scope }) =>
      ({
        ...scope,
        rows: rowsOf(get, sources).map((row) =>
          scope.stands === "page" ? { ...row, ...doorOf(get, row) } : row,
        ),
      })            ,
  ),
).pipe(Atom.withEquality(Equal.equals));

// The declaration an address names, among the rows as they were reported.
const sourceOf = (get          , to            )                => {
  for (const { scope, sources } of get(placed))
    for (const row of sources) {
      const at = (command        ) => sameAddress(to, { scope, command });
      const route = commandRoutes(get, row).find(({ id }) => at(id)) ?? null;
      if (route || at(row.id)) return { row, route };
    }
  return null;
};

/** Offer the old register's commands to the new keyboard. */
export const mountUnportedKeys = () =>
  declareKeys(unported, ({ command }, { scope }, binding) => {
    const source = sourceOf(readAtom, { scope, command });
    if (source) runRow([source.row], command, binding);
  });

// ---------------------------------------------------------------------------
// The reading, for the painters and readers that still name a row of the register
// ---------------------------------------------------------------------------


/** What `availableCommandRoutes` (dispatch.ts) says, from the new keyboard's reading, or
 *  null where the old one answers. */
export function readingRoutes(get          )                {
  if (!get(keyboardAnswers)) return null;
  const routes         = new Map();
  for (const { binding, to } of keyReading(get)?.reading.bindings ?? []) {
    const source = sourceOf(get, to);
    if (!source) continue;
    const reached =
      routes.get(source.row) ?? new Map                                    ();
    reached.set(binding, [{ id: to.command, binding, route: source.route }]);
    routes.set(source.row, reached);
  }
  return routes;
}
/** The key that runs one of `ids` now, or undefined where the old keyboard answers. */
export function readingBinding(
  get          ,
  ids                  ,
)                            {
  if (!get(keyboardAnswers)) return undefined;
  const wanted = new Set(ids);
  return (
    keyReading(get)?.reading.bindings.find(({ to }) => wanted.has(to.command))
      ?.binding ?? null
  );
}
/** Whether pressing `binding` now runs `row`, or undefined where the old one answers. */
export function readingRuns(
  get          ,
  binding        ,
  row         ,
)                      {
  if (!get(keyboardAnswers)) return undefined;
  const to = keyReading(get)?.reading.bindings.find(
    (one) => one.binding === binding,
  )?.to;
  return Boolean(to && sourceOf(get, to)?.row === row);
}
