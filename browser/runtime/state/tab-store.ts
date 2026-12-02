/* What this window keeps for the page until the tab closes. storage.js says what belongs
   here rather than in the page's other stores; the prepaint opens it, scoped to the page,
   before the first paint, since it reads the tab's memory then too (prepaint.js).

   A widget keeps its choices here under its own element (`widgetKey`): the element
   `defineWidget` defines writes each member its widget marks `kept` as the member's
   value changes (`keepMember`), and gives the next root what the tab holds as its
   `kept` prop (`keptMembers`), so a widget names only what it keeps and no widget reads another's
   (effect-widget.js, "Members").

   A kept value is JSON. One that is a record, a plain object, is kept an entry to a
   key, so a change to one entry writes that entry alone and moves no other entry's
   bytes: a file editor that keeps a draft for each file writes only the draft the
   user is typing in. The member's own key says which entries the record holds. Any
   other value is kept whole under the member's key.

   It loads in any document (portable-api.js). A document Leaf did not compose has no
   prepaint and so no store, and a widget there keeps nothing: each read answers null and
   each write is refused, as a store the browser has switched off answers. */

const storage = window.lfStorage as Window["lfStorage"] | undefined;
export const tabStore: LeafStore = storage?.tabStore ?? {
  read: () => ({ available: false, value: null }),
  get: () => null,
  set: () => false,
  where: (key) => ({ store: "session", key }),
  keys: () => [],
};

/** The tab's key for the value the widget `element` keeps under `names`: the element's
 *  tag, its id and the names, as a JSON array, so a name need be unique only within its
 *  widget and no id or name can stand for another's. Leaf keeps a drawn disclosure's
 *  fold under `"fold"` and its name, and a kept member under `"kept"` and its name. An
 *  element with no id gets no key and keeps nothing, since nothing tells it apart from
 *  another element of its tag. */
export const widgetKey = (element: Element, ...names: string[]) =>
  element.id ? JSON.stringify([element.localName, element.id, ...names]) : null;

type Entries = Readonly<Record<string, unknown>>;

// A kept value's entries where it is a record, which is kept an entry to a key.
const entriesOf = (value: unknown): Entries | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Entries)
    : undefined;

/** What the tab holds for the widget `element` under each of the members `names`, by
 *  member, leaving out a member it holds nothing for or can't read. */
export const keptMembers = (element: Element, names: readonly string[]) => {
  const held: Record<string, unknown> = {};
  for (const name of names) {
    const key = widgetKey(element, "kept", name);
    const stored = key === null ? null : tabStore.get(key);
    if (stored === null) continue;
    try {
      const { value, entries } = JSON.parse(stored) as {
        value?: unknown;
        entries?: readonly string[];
      };
      held[name] = entries
        ? Object.fromEntries(
            entries.flatMap((entry) => {
              const each = tabStore.get(widgetKey(element, "kept", name, entry)!);
              return each === null ? [] : [[entry, JSON.parse(each) as unknown]];
            }),
          )
        : value;
    } catch {
      // What the tab holds is not what this module wrote, so the widget starts afresh.
    }
  }
  return held;
};

/** Keep `now` for the widget `element` under the member `name`, where the tab holds
 *  `held`. Of a record it writes the entries whose values are not the ones `held` has,
 *  compared as themselves, and drops the entries `now` lacks, so the caller shares
 *  `now` with `held` first (base/snapshot.js, `share`). */
export const keepMember = (
  element: Element,
  name: string,
  held: unknown,
  now: unknown,
) => {
  const key = widgetKey(element, "kept", name);
  if (key === null) return;
  const [before, after] = [entriesOf(held), entriesOf(now)];
  const at = (entry: string) => widgetKey(element, "kept", name, entry)!;
  for (const entry of Object.keys(before ?? {}))
    if (!after || after[entry] === undefined) tabStore.set(at(entry), null);
  if (!after) {
    tabStore.set(key, JSON.stringify({ value: now }));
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
