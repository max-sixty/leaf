/* What this browser keeps for the page and for the user, in three stores, each a
 * `KeyValueStore` that its own `Atom.runtime` acquires: the tab's (`sessionStorage`) and
 * the writing place's (`localStorage`), scoped to the page, and the user's preferences
 * (`localStorage`), which are theirs on every page. An entry of each is an atom
 * (`tabEntry` or `tabValue`, `writingEntry`, `preference`) whose backing is chosen as its
 * store is acquired: memory where the browser refuses web storage, so a refusal costs the
 * user the keeping and never the page, and in a live sample, whose state stays in its
 * disposable realm and apart from the reader's even in a tab of its own. */
import { randomId } from "../base/ids.js";
import {
  AsyncResult,
  Atom,
  Effect,
  KeyValueStore,
  Layer,
  Option,
  Schema,
} from "/vendor/effect-ui.js";

// ---------- which page the stores are scoped to ----------
// Prepaint declares the page scope once; widget state and chrome use that same prefix.
export const PAGE_SCOPE = document.documentElement.dataset.lfPageScope ?? "";

// ---------- what the page keeps, and what a store may refuse ----------
// Reading or writing web storage throws outright where the browser has it switched off —
// a locked-down profile, a private window on some engines, a live sample's opaque frame —
// and nothing kept here is worth breaking the page for: a user who cannot save which tab
// they were on still gets the page. Said once, as each store's backing (`backing`).
//
// Which store is the part worth reading at a call site, and naming them is what puts it
// there. The tab's is what only this window keeps, and it dies with the tab — the reading
// position, which panel of a widget stands open, whether design mode is on — because each
// of those is about the window rather than about the page. The writing place's is where in
// this page this browser was last writing, which Resume writing returns to, and it
// outlives the tab, because closing one is the ordinary end of a tab here. The words
// themselves, what the user typed or drew into a composition the log settles (a
// comment, a reply, an `lf-draft`) and hasn't sent, are every tab's and every device's,
// so the page's server keeps them (records/drafts.js), and the agent reads none of them, because
// sending is when the user says them. An edit to a bound file is not one: the file on
// disk is what tabs share, so its buffer stays in its tab. The tab holds unsent words
// only from a page to its reload, while the server has yet to answer their writes
// (records/drafts.js), and the browser holds sent ones no server took from a page to its
// next load (`leaveBehind`). A `preference` is this user's lasting choice across pages, which
// is the chrome they arrange and expect to find arranged. The stores reach this tab or
// this browser. What another browser or the agent must read is none of them: it goes in
// the log, which every tab already follows, such as a playground's settings before the
// user submits them, or for unsent words, the page's drafts. The skill's
// `extending-leaf.md`, "Where a widget keeps its state", tells package authors which kind
// of state goes where. None of the stores is on the helper surface: a widget keeps its
// choices for the tab under its own element, which tab-store.js owns, a module reaches
// its drafts through `draft`, and the chrome the user arranges is the runtime's own.
const backing = (open: () => Storage) =>
  document.documentElement.hasAttribute("data-lf-sample")
    ? KeyValueStore.layerMemory
    : KeyValueStore.layerStorage(open).pipe(
        Layer.catchCause(() => KeyValueStore.layerMemory),
      );

// A store, whose keys stand under `scope` in the browser's storage. The tab's and the
// writing place's are the page's (`PAGE_SCOPE`), so what one page on the origin keeps
// never reaches another's: the reading position a user left on one example was once
// handed back on the next, at an offset that meant nothing there.
type Store = Readonly<{
  runtime: Atom.AtomRuntime<KeyValueStore.KeyValueStore>;
  scope: string;
}>;
const store = (open: () => Storage, scope: string): Store => ({
  runtime: Atom.runtime(
    Layer.effect(
      KeyValueStore.KeyValueStore,
      KeyValueStore.KeyValueStore.useSync(KeyValueStore.prefix(scope)),
    ).pipe(Layer.provide(backing(open))),
  ),
  scope,
});

const tabStore = store(() => sessionStorage, PAGE_SCOPE);
const writingStore = store(() => localStorage, PAGE_SCOPE);
const userStore = store(() => localStorage, "");

type EntryOptions<S extends Schema.ConstraintCodec<unknown, unknown>> = {
  key: string;
  schema: S;
  defaultValue: () => NoInfer<S["Type"]>;
};

/** Works around Effect: `Atom.kvs` reads its key once.
 *  An entry follows another document's write, which `Atom.kvs` can't: it keeps the read
 *  of its key in an atom of its own (`effect/src/reactivity/Atom.ts`, `kvs`), and
 *  refreshing the atom `kvs` returns recomputes it from that read without reading the
 *  store again. `kvs` also writes its default under a key it finds missing, which would
 *  keep a folded page's default panel as the user's choice for every page. So this builds
 *  the same atom from the runtime's `atom` and `fn`. Removed by `Atom.kvs` reading its
 *  key again on refresh, leaving a missing key missing (not filed).
 *
 *  The value `store` keeps under `key`: the stored value while `schema` decodes it, else
 *  `defaultValue()`. The store is read again at each `storage` event that names the key,
 *  or names none as a clear does, by which the browser tells this document that another
 *  document wrote, as Effect's `windowFocusSignal` hears `visibilitychange`. A write of
 *  the value the entry already reads stores nothing, so a control that leaves a choice
 *  as it stands doesn't turn a default into a choice, and a write of `undefined` removes
 *  the key. Any other write shows at once, to a reader in the same `Atom.batch` too, though
 *  the store takes it as the batch ends; a store that refuses the write leaves the value
 *  standing for the page's life. */
const entry = <S extends Schema.ConstraintCodec<unknown, unknown>>(
  { runtime, scope }: Store,
  { key, schema, defaultValue }: EntryOptions<S>,
): Atom.Writable<S["Type"]> => {
  const kept = runtime.atom((get) => {
    const written = (event: StorageEvent) => {
      if (event.key === null || event.key === scope + key) get.refreshSelf();
    };
    window.addEventListener("storage", written);
    get.addFinalizer(() => window.removeEventListener("storage", written));
    return KeyValueStore.KeyValueStore.use((store) =>
      KeyValueStore.toSchemaStore(store, schema).get(key),
    ).pipe(Effect.orElseSucceed(() => Option.none()));
  });
  const keep = runtime.fn((value: S["Type"]) =>
    KeyValueStore.KeyValueStore.use((store) =>
      value === undefined
        ? store.remove(key)
        : KeyValueStore.toSchemaStore(store, schema).set(key, value),
    ),
  );
  const value: Atom.Writable<S["Type"]> = Atom.writable(
    (get) =>
      Option.getOrElse(AsyncResult.getOrElse(get(kept), Option.none), defaultValue),
    (ctx, next: S["Type"]) => {
      if (ctx.get(value) === next) return;
      ctx.set(keep, next);
      ctx.setSelf(next);
    },
  ).pipe(Atom.keepAlive);
  return value;
};

/** The user's choice under `key` across pages (`entry`). */
export const preference = <S extends Schema.ConstraintCodec<unknown, unknown>>(
  options: EntryOptions<S>,
) => entry(userStore, options);

/** What this tab keeps for the page under `key` until the tab closes (`entry`). */
export const tabEntry = <S extends Schema.ConstraintCodec<unknown, unknown>>(
  options: EntryOptions<S>,
) => entry(tabStore, options);

/** What this browser keeps for the page under `key` across tabs (`entry`): where the
 *  user was writing (records/drafts.js). */
export const writingEntry = <S extends Schema.ConstraintCodec<unknown, unknown>>(
  options: EntryOptions<S>,
) => entry(writingStore, options);

/** The JSON value the tab keeps for the page under `key` until the tab closes, or
 *  undefined where it keeps none (`tabEntry`). A value is kept as `JSON.stringify`
 *  writes it, so a field that holds `undefined` is no field, and one that holds `null`
 *  holds it. It lives as long as the entry it wraps, so a key keeps one entry and one
 *  `storage` listener. */
export const tabValue = Atom.family(
  (key: string): Atom.Writable<Schema.Json | undefined, unknown> => {
    const kept = tabEntry({
      key,
      schema: Schema.UndefinedOr(Schema.Json),
      defaultValue: () => undefined,
    });
    return Atom.writable(
      (get) => get(kept),
      (ctx, value: unknown) =>
        ctx.set(
          kept,
          value === undefined ? undefined : JSON.parse(JSON.stringify(value)),
        ),
    ).pipe(Atom.keepAlive);
  },
);

// ---------- what a page leaves as it goes away ----------
// Each document writes under a key of its own: under one they shared, two tabs closing
// at once, as quitting the browser closes them, kept only one's words.
const LEFT = `${PAGE_SCOPE}lf-undelivered:`;
const ownLeft = LEFT + randomId();
/** Leave `values` for this page's next document in this browser (`takeLeft`). A sample,
 *  or a store that refuses them, keeps none. */
export function leaveBehind(values: readonly unknown[]) {
  if (document.documentElement.hasAttribute("data-lf-sample")) return;
  try {
    if (values.length) localStorage.setItem(ownLeft, JSON.stringify(values));
  } catch {
    // Leaving asked first (host/delivery.js, `beforeunload`).
  }
}
/** Take everything this page's documents left in this browser (`leaveBehind`). */
export function takeLeft(): unknown[] {
  try {
    const keys = Object.keys(localStorage).filter((key) => key.startsWith(LEFT));
    const left = keys.flatMap((key) => JSON.parse(localStorage.getItem(key) ?? "[]"));
    for (const key of keys) localStorage.removeItem(key);
    return left;
  } catch {
    return [];
  }
}

// The floating panel's resting size (`row` or `mark`). Only reading-column pages
// (`layout-column`, without `layout-workspace`) start as the row; workspaces and
// custom-layout pages start folded to the Leaf icon so the panel clears full-viewport panes
// and custom arrangements.
const CHROME_RESTS = ["row", "mark"] as const;
export type ChromeRest = (typeof CHROME_RESTS)[number];
export const chromeRest = preference({
  key: "lf-chrome-rest",
  schema: Schema.Literals(CHROME_RESTS),
  defaultValue: (): ChromeRest =>
    document.documentElement.getAttribute("data-lf-layout")?.trim() === "column"
      ? "row"
      : "mark",
});
