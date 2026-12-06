/* Compiled from tab-store.ts by build/typescript.mjs; edit that file. */ /* What this window keeps for the page until the tab closes. storage.js says what belongs
   here rather than in the page's other stores; the prepaint opens it, scoped to the page.

   A widget keeps its choices here under its own identity (`widgetKey` / `Kept`): `Kept`
   is a `UiAtom.family` backed by `tabStore`, so `Seat` reads declared kept keys into
   `props.kept` and widgets update them via `$.run(Kept.set({ id, name }, value))`.

   A kept value is JSON. One that is a record, a plain object, is kept an entry to a
   key, so a change to one entry writes that entry alone and moves no other entry's
   bytes: a file editor that keeps a draft for each file writes only the draft the
   user is typing in. The member's own key says which entries the record holds. Any
   other value is kept whole under the member's key.

   It loads in any document (portable-api.js). A document Leaf did not compose has no
   prepaint and so no store, and a widget there keeps nothing: each read answers null and
   each write is refused, as a store the browser has switched off answers. */
import { Atom, UiAtom } from "/vendor/effect-ui.js";
import { share } from "../base/snapshot.js";


const storage = window.lfStorage                                   ;
export const tabStore            = storage?.tabStore ?? {
  read: () => ({ available: false, value: null }),
  get: () => null,
  set: () => false,
  where: (key) => ({ store: "session", key }),
  keys: () => [],
};

const keyFor = (tag        , id        , scope         , ...names          ) => {
  if (!id) return null;
  return scope && scope !== "page"
    ? JSON.stringify([scope, tag, id, ...names])
    : JSON.stringify([tag, id, ...names]);
};

/** The tab's key for the value the widget `element` keeps under `names`: the element's
 *  tag, its id and the names, as a JSON array, so a name need be unique only within its
 *  widget and no id or name can stand for another's. Leaf keeps a drawn disclosure's
 *  fold under `"fold"` and its name, and a kept member under `"kept"` and its name. An
 *  element with no id gets no key and keeps nothing, since nothing tells it apart from
 *  another element of its tag. */
export const widgetKey = (element         , ...names          ) =>
  keyFor(element.localName, element.id, undefined, ...names);



// A kept value's entries where it is a record, which is kept an entry to a key.
const entriesOf = (value         )                      =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value           )
    : undefined;

const readStored = (
  tag        ,
  id        ,
  name        ,
  scope         ,
)          => {
  const key = keyFor(tag, id, scope, "kept", name);
  const stored = key === null ? null : tabStore.get(key);
  if (stored === null) return undefined;
  try {
    const { value, entries } = JSON.parse(stored)


     ;
    return entries
      ? Object.fromEntries(
          entries.flatMap((entry) => {
            const each = tabStore.get(keyFor(tag, id, scope, "kept", name, entry) );
            return each === null ? [] : [[entry, JSON.parse(each)           ]];
          }),
        )
      : value;
  } catch {
    return undefined;
  }
};

const writeStored = (
  tag        ,
  id        ,
  name        ,
  held         ,
  now         ,
  scope         ,
) => {
  const key = keyFor(tag, id, scope, "kept", name);
  if (key === null) return;
  const [before, after] = [entriesOf(held), entriesOf(now)];
  const at = (entry        ) => keyFor(tag, id, scope, "kept", name, entry) ;
  for (const entry of Object.keys(before ?? {}))
    if (!after || after[entry] === undefined) tabStore.set(at(entry), null);
  if (!after) {
    tabStore.set(key, now === undefined ? null : JSON.stringify({ value: now }));
    return;
  }
  const entries = Object.keys(after).filter((entry) => after[entry] !== undefined);
  for (const entry of entries)
    if (after[entry] !== before?.[entry])
      tabStore.set(at(entry), JSON.stringify(after[entry]));
  const had =
    before && Object.keys(before).filter((each) => before[each] !== undefined);
  if (had?.length !== entries.length || entries.some((entry, i) => entry !== had[i]))
    tabStore.set(key, JSON.stringify({ entries }));
};

/** What the tab holds for the widget `element` under each of the members `names`, by
 *  member, leaving out a member it holds nothing for or can't read. */
export const keptMembers = (element         , names                   ) => {
  const held                          = {};
  for (const name of names) {
    const value = readStored(element.localName, element.id, name);
    if (value !== undefined) held[name] = value;
  }
  return held;
};

/** Keep `now` for the widget `element` under the member `name`, where the tab holds
 *  `held`. Of a record it writes the entries whose values are not the ones `held` has,
 *  compared as themselves, and drops the entries `now` lacks, so the caller shares
 *  `now` with `held` first (base/snapshot.js, `share`). */
export const keepMember = (
  element         ,
  name        ,
  held         ,
  now         ,
) => writeStored(element.localName, element.id, name, held, now);








const tagByWidgetKey = new Map                ();
/** Note the tag currently occupying widget `(scope, id)` so `Kept.set({ id, name, scope }, value)`
 *  persists under the same scoped storage key. */
export const registerKeptTag = (id        , tag        , scope = "page") => {
  if (id) tagByWidgetKey.set(`${scope}\0${id}`, tag);
};

const keptAtoms = new Map                                         ();
const keptAtom = ({ id, name, tag, scope }         )                                  => {
  const resolvedScope = scope || "page";
  const resolvedTag = tag ?? tagByWidgetKey.get(`${resolvedScope}\0${id}`) ?? "";
  const mapKey = `${resolvedScope}\0${resolvedTag}\0${id}\0${name}`;
  let existing = keptAtoms.get(mapKey);
  if (!existing) {
    const backing = Atom.make         (
      readStored(resolvedTag, id, name, resolvedScope),
    ).pipe(Atom.keepAlive);
    existing = Atom.writable(
      (get) => get(backing),
      (ctx, next) => {
        const prev = ctx.get(backing);
        const shared = share(prev, next);
        if (Object.is(shared, prev)) return;
        writeStored(resolvedTag, id, name, prev, shared, resolvedScope);
        ctx.set(backing, shared);
      },
    );
    keptAtoms.set(mapKey, existing);
  }
  return existing;
};

/** Drop in-memory kept atoms for a retired message scope. */
export const disposeKeptScope = (scope        ) => {
  if (!scope || scope === "page") return;
  const prefix = `${scope}\0`;
  for (const key of [...keptAtoms.keys()])
    if (key.startsWith(prefix)) keptAtoms.delete(key);
  for (const key of [...tagByWidgetKey.keys()])
    if (key.startsWith(prefix)) tagByWidgetKey.delete(key);
};

/** Tab-scoped kept widget state (`UiAtom.family`), updated via
 *  `$.run(Kept.set({ id, name, scope }, value))`. */
export const Kept = UiAtom.family(keptAtom, { name: "leaf/Kept" });

/** Read all declared kept keys for `(tag, id, scope)` through `get`. */
export const readKeptMembers = (
  get          ,
  tag        ,
  id        ,
  names                   ,
  scope = "page",
)                                    => {
  if (id) registerKeptTag(id, tag, scope);
  const held                          = {};
  for (const name of names) {
    const value = get(keptAtom({ tag, id, name, scope }));
    if (value !== undefined) held[name] = value;
  }
  return Object.freeze(held);
};
