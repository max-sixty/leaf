/* What this browser keeps for the page and for the user. The tab store and the writing
 * store take the backing prepaint chose, which bootstrap shares: a live sample keeps
 * them inside its disposable realm, and an ordinary document in native storage scoped
 * to the page, whose refusal never prevents reading. The user's preferences are
 * `KeyValueStore` entries whose backing is chosen as their store is acquired
 * (`preference`). */
import {
  AsyncResult,
  Atom,
  Effect,
  KeyValueStore,
  Layer,
  Option,
  Reactivity,
  Schema,
} from "/vendor/effect-ui.js";

// ---------- which page the stores are scoped to ----------
// Prepaint declares the page scope once; widget state and chrome use that same prefix.
export const PAGE_SCOPE = document.documentElement.dataset.lfPageScope;

// ---------- what the page keeps, and what a store may refuse ----------
// Reading or writing web storage throws outright where the browser has it switched off —
// a locked-down profile, a private window on some engines, a live sample's opaque frame —
// and nothing kept here is worth breaking the page for: a user who cannot save which tab
// they were on still gets the page. Said once, because a policy spelled at each caller is
// a policy free to be spelled differently at the next one, and eleven of them had
// accumulated across the runtime and two widget modules.
//
// Which store is the part worth reading at a call site, and naming them is what puts it
// there. `tabStore` is what only this window keeps, and it dies with the tab — the reading
// position, which panel of a widget stands open, whether design mode is on — because each
// of those is about the window rather than about the page. `writingStore` is where in
// this page this browser was last writing, which Resume writing returns to, and it
// outlives the tab, because closing one is the ordinary end of a tab here. The words
// themselves, what the user typed or drew into a composition the log settles (a
// comment, a reply, an `lf-draft`) and hasn't sent, are every tab's and every device's,
// so the page's server keeps them (records/drafts.js), and the agent reads none of them, because
// sending is when the user says them. An edit to a bound file is not one: the file on
// disk is what tabs share, so its buffer stays in its tab. The tab holds unsent words
// only from a page to its reload, while the server has yet to answer their writes
// (records/drafts.js). A `preference` is this user's lasting choice across pages, which
// is the chrome they arrange and expect to find arranged. The stores reach this tab or
// this browser. What another browser or the agent must read is none of them: it goes in
// the log, which every tab already follows, such as a playground's settings before the
// user submits them, or for unsent words, the page's drafts. The skill's
// `extending-leaf.md`, "Where a widget keeps its state", tells package authors which kind
// of state goes where.
//
// The tab store's and the writing store's values are strings and null, so nothing here
// has an opinion about their encoding: an absent key reads back as null, and writing null
// removes it.
const { stored } = window.lfStorage;
// The writing store is scoped to the page (PAGE_SCOPE), since where the user was writing
// here belongs to this page, while a preference is theirs wherever they are reading.
// Neither is on the helper surface: a widget keeps its choices for the tab under its own
// element, which tab-store.js owns, a module reaches its drafts through `draft`, the
// chrome the user arranges is the runtime's own, and an export nothing imports is a
// promise nobody asked for. records/views.js keeps which member a widget shows.
export const writingStore = stored(() => localStorage, "local", PAGE_SCOPE);

// ---------- the user's preferences ----------
// The user's store: `localStorage`, which keeps what they arrange for every page on the
// origin, or, where the browser refuses it, memory for the page's life. The backing is
// chosen as the store is acquired, so a refusal costs the user the keeping and never the
// page. While the store stands, it hears the `storage` event, by which the browser tells
// this document that another document wrote, and has the preference under that key read
// again (`Reactivity`). A write here reads its own preference again the same way.
const userStore = Atom.runtime(
  Layer.mergeAll(
    KeyValueStore.layerStorage(() => localStorage).pipe(
      Layer.catchCause(() => KeyValueStore.layerMemory),
    ),
    Layer.effectDiscard(
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const signal = yield* Effect.abortSignal;
        window.addEventListener(
          "storage",
          ({ key }) => reactivity.invalidateUnsafe([key]),
          { signal },
        );
      }),
    ),
  ),
);

/** Works around Effect: `Atom.kvs` reads its key once.
 *  A preference follows another document's write, which `Atom.kvs` can't: it keeps the
 *  read of its key in an atom of its own (`effect/src/reactivity/Atom.ts`, `kvs`), and
 *  refreshing the atom `kvs` returns recomputes it from that read without reading the
 *  store again. `kvs` also writes its default under a key it finds missing, which would
 *  keep a workspace's folded panel as the user's choice for every page. So this builds
 *  the same atom from the runtime's `atom` and `fn`, and the store's reactivity keys
 *  have it read again. Removed by `Atom.kvs` reading its key again on refresh, leaving a
 *  missing key missing (not filed).
 *
 *  The user's choice under `key` across pages: the stored value while `schema` decodes
 *  it, else `defaultValue()`. A write of the value the preference already reads stores
 *  nothing, so a control that leaves the preference as it stands doesn't turn a default
 *  into a choice. Any other write shows at once, to a reader in the same `Atom.batch`
 *  too, though the store takes it as the batch ends; a store that refuses the write
 *  leaves the choice standing for the page's life. */
export const preference = <S extends Schema.ConstraintCodec<unknown, unknown>>({
  key,
  schema,
  defaultValue,
}: {
  key: string;
  schema: S;
  defaultValue: () => NoInfer<S["Type"]>;
}): Atom.Writable<S["Type"]> => {
  const kept = userStore
    .atom(
      KeyValueStore.KeyValueStore.use((store) =>
        KeyValueStore.toSchemaStore(store, schema).get(key),
      ),
    )
    .pipe(Atom.withReactivity([key]));
  const keep = userStore.fn(
    (value: S["Type"]) =>
      KeyValueStore.KeyValueStore.use((store) =>
        KeyValueStore.toSchemaStore(store, schema).set(key, value),
      ),
    { reactivityKeys: [key] },
  );
  const choice: Atom.Writable<S["Type"]> = Atom.writable(
    (get) => {
      get.mount(keep);
      return Option.getOrElse(
        AsyncResult.getOrElse(get(kept), Option.none),
        defaultValue,
      );
    },
    (ctx, value: S["Type"]) => {
      if (ctx.get(choice) === value) return;
      ctx.set(keep, value);
      ctx.setSelf(value);
    },
  ).pipe(Atom.keepAlive);
  return choice;
};

// The floating panel's resting size (`row` or `mark`). A workspace starts folded to the
// leaf so the panel clears full-viewport panes, while document layouts start as the row.
const CHROME_RESTS = ["row", "mark"] as const;
export type ChromeRest = (typeof CHROME_RESTS)[number];
export const chromeRest = preference({
  key: "lf-chrome-rest",
  schema: Schema.Literals(CHROME_RESTS),
  defaultValue: (): ChromeRest =>
    (document.documentElement.getAttribute("data-lf-layout") ?? "")
      .trim()
      .split(/\s+/)
      .includes("workspace")
      ? "mark"
      : "row",
});
