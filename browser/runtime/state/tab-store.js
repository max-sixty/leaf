/* Compiled from tab-store.ts by build/typescript.mjs; edit that file. */ /* What a widget keeps for the page until the tab closes, in the tab's store
   (state/storage.js, `tabValue`), which says what belongs there rather than in the page's
   other stores.

   A widget keeps its choices here under its own identity (`widgetKey` / `Kept`): `Kept`
   is a `UiAtom.family` over the tab's entries, so `Seat` reads declared kept keys into
   `props.kept` and widgets update them via `$.run(Kept.set({ id, name }, value))`, both
   by the widget's id and scope.

   A kept value is JSON. One that is a record, a plain object, is kept an entry to a
   key, so a change to one entry writes that entry alone and moves no other entry's
   bytes: a file editor that keeps a draft for each file writes only the draft the
   user is typing in. The member's own key says which entries the record holds. Any
   other value is kept whole under the member's key. */
import { Atom, Equal, UiAtom } from "/vendor/effect-ui.js";

import { drawnFrom } from "../base/ui-marks.js";
import { PAGE_OUTPUT_SCOPE } from "./page-source.js";
import { tabValue } from "./storage.js";
import { scopeKeyOf } from "./widget-output.js";

// The tab's key for what the widget at `id` keeps under `names`: its scope where that
// is a message's, its id and the names, as a JSON array, so a name need be unique only
// within its widget and no id or name can stand for another's. A page's ids are unique,
// so the id names the widget. Leaf keeps a drawn disclosure's fold under `"fold"` and
// its name, and a kept member under `"kept"` and its name. An element with no id gets
// no key and keeps nothing, since nothing tells it apart from another of its tag.
const keyFor = (id        , scope        , ...names          ) => {
  if (!id) return null;
  return scope !== "page"
    ? JSON.stringify([scope, id, ...names])
    : JSON.stringify([id, ...names]);
};

/** The tab's key for what the widget `element` keeps under `names` (`keyFor`), in the
 *  scope of the Source its `<tag>` was drawn from, as its `Kept` members are. */
export const widgetKey = (element         , ...names          ) =>
  keyFor(
    element.id,
    scopeKeyOf(drawnFrom(element)?.scope ?? PAGE_OUTPUT_SCOPE),
    ...names,
  );



// A kept value's entries where it is a record, which is kept an entry to a key.
const entriesOf = (value         )                      =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value           )
    : undefined;

// The tab's key for a kept member of the widget at `id`, or one of its entries, by the
// id and scope its props hold.
const keptKey = (id        , scope        , ...names          ) =>
  keyFor(id, scope, "kept", ...names);

// A kept member's main entry: its value whole, or which entries hold its record.


const readStored = (
  get          ,
  id        ,
  name        ,
  scope        ,
)          => {
  const key = keptKey(id, scope, name);
  const stored = key === null ? undefined : (get(tabValue(key))                      );
  if (stored === null || typeof stored !== "object") return undefined;
  const { value, entries } = stored;
  return Array.isArray(entries)
    ? Object.fromEntries(
        entries.flatMap((entry        ) => {
          const each = get(tabValue(keptKey(id, scope, name, entry) ));
          return each === undefined ? [] : [[entry, each]];
        }),
      )
    : value;
};

const writeStored = (
  keep                                       ,
  id        ,
  name        ,
  held         ,
  now         ,
  scope        ,
) => {
  const key = keptKey(id, scope, name);
  if (key === null) return;
  const [before, after] = [entriesOf(held), entriesOf(now)];
  const at = (entry        ) => keptKey(id, scope, name, entry) ;
  for (const entry of Object.keys(before ?? {}))
    if (!after || after[entry] === undefined) keep(at(entry), undefined);
  if (!after) {
    keep(key, now === undefined ? undefined : { value: now });
    return;
  }
  const entries = Object.keys(after).filter((entry) => after[entry] !== undefined);
  for (const entry of entries)
    if (!Equal.equals(after[entry], before?.[entry])) keep(at(entry), after[entry]);
  const had =
    before && Object.keys(before).filter((each) => before[each] !== undefined);
  if (had?.length !== entries.length || entries.some((entry, i) => entry !== had[i]))
    keep(key, { entries });
};







const stripUndefined = (value         )          => {
  const entries = entriesOf(value);
  if (!entries || !Object.values(entries).includes(undefined)) return value;
  return Object.fromEntries(
    Object.entries(entries).filter(([, entry]) => entry !== undefined),
  );
};



// A kept member: what the tab's entries hold for it. A widget's new value is stored,
// entry by entry where it is a record, unless it equals the one kept.
const keptMember = Atom.family(({ id, name, scope }               ) => {
  const member                         = Atom.writable(
    (get) => readStored(get, id, name, scope),
    (ctx, next         ) => {
      const prev = ctx.get(member);
      const cleaned = stripUndefined(next);
      if (Equal.equals(prev, cleaned)) return;
      writeStored(
        (key, value) => ctx.set(tabValue(key), value),
        id,
        name,
        prev,
        cleaned,
        scope,
      );
    },
  );
  return member;
});

// The member for an argument as callers give it, with the page's scope where it names
// none, so both spellings of the page's scope reach one member.
const keptAtom = ({ id, name, scope }         ) =>
  keptMember({ id, name, scope: scope || "page" });

/** Tab-scoped kept widget state (`UiAtom.family`), updated via
 *  `$.run(Kept.set({ id, name, scope }, value))`. */
export const Kept = UiAtom.family(keptAtom, { name: "leaf/Kept" });

/** Read all declared kept keys for the widget at `(id, scope)` through `get`. */
export const readKeptMembers = (
  get          ,
  id        ,
  names                   ,
  scope = "page",
)                                    => {
  const held                          = {};
  for (const name of names) {
    const value = get(keptAtom({ id, name, scope }));
    if (value !== undefined) held[name] = value;
  }
  return Object.freeze(held);
};
