/* What this browser keeps for the page and for the user, in three stores, each a
 * `KeyValueStore` that its own `Atom.runtime` acquires: the tab's (`sessionStorage`) and
 * the page's (`localStorage`), scoped to the page, and the user's preferences
 * (a cookie each), which are theirs on every page of the host. `unsentStore` is a layer
 * that records/drafts.js reads and writes itself, and `unsentActStore` one that
 * records/undo.js does. An entry of the three is an atom
 * (`tabEntry` or `tabValue`, `pageEntry`, `preference`) whose backing is chosen as its
 * store is acquired: memory where the browser refuses the store, so a refusal costs the
 * user the keeping and never the page, and in a live sample, whose state stays in its
 * disposable realm and apart from the reader's even in a tab of its own. */
import { randomId, tabId } from "../base/ids.js";
import { readAtom } from "../base/state-atom.js";
import {
  AsyncResult,
  Atom,
  Effect,
  KeyValueStore,
  Layer,
  Option,
  Schema,
  UiAtom,
} from "/vendor/effect-ui.js";

// ---------- which page the stores are scoped to ----------
// Prepaint declares the page scope once; widget state and chrome use that same prefix.
export const PAGE_SCOPE = document.documentElement.dataset.lfPageScope ?? "";

// ---------- what the page keeps, and what a store may refuse ----------
// Reading or writing web storage throws outright where the browser has it switched off —
// a locked-down profile, a private window on some engines, a live sample's opaque frame —
// and a browser that refuses a cookie drops it silently (`hostCookies`). Nothing
// kept here is worth breaking the page for: a user who cannot save which tab they were on
// still gets the page. Said once, as each store's backing (`backing`).
//
// Which store is the part worth reading at a call site, and naming them is what puts it
// there. The tab's is what only this window keeps, and it dies with the tab — the
// reading position, which panel of a widget stands open, whether design mode is on —
// because each of those is about the window rather than about the page. The page's is
// what every window of this browser shares: where in this page the user was last
// writing, which Resume writing returns to, and whether they hid its annotations. It
// outlives the tab, because closing one is the ordinary end of a tab here. The words
// themselves, what the user typed or drew into a composition the log settles (a
// comment, a reply, an `lf-draft`) and hasn't sent, are every tab's and every device's,
// so the page's server keeps them (records/drafts.js), and the agent reads none of
// them, because sending is when the user says them. An edit to a bound file is one only
// while no save has put it in the file, which is what tabs share. This browser
// keeps unsent words too while the server has yet to answer for them, for the page's
// next opening here (`unsentStore`). A `preference` is this user's lasting choice
// across pages, which is the chrome they arrange and expect to find arranged. The
// stores reach this tab or this browser. What another browser or the agent must read is
// none of them: it goes in the log, which every tab already follows, such as a
// playground's settings before the user submits them, or for unsent words, the page's
// drafts. The skill's `extending-leaf.md`, "Where a widget keeps its state", tells
// package authors which kind of state goes where. None of the stores is on the helper
// surface: a widget keeps its choices for the tab under its own element (`Kept.atom`),
// a module reaches its drafts through `draft`, and the chrome the
// user arranges is the runtime's own.
const backing = (layer: Layer.Layer<KeyValueStore.KeyValueStore>) =>
  document.documentElement.hasAttribute("data-lf-sample")
    ? KeyValueStore.layerMemory
    : layer.pipe(Layer.catchCause(() => KeyValueStore.layerMemory));

// A store, and how its entries hear that another document wrote under a key: `written`
// subscribes an entry's read of the key to it, so the entry reads the store again.
type Store = Readonly<{
  runtime: Atom.AtomRuntime<KeyValueStore.KeyValueStore>;
  written: (get: Atom.AtomContext, key: string) => void;
}>;

// A store in web storage, whose keys stand under `scope`. The tab's and the page's stand
// under the page's own (`PAGE_SCOPE`), so what one page on the origin keeps never
// reaches another's: the reading position a user left on one example was once handed
// back on the next, at an offset that meant nothing there. The browser tells this
// document of another's write by a `storage` event that names the key, or names none as
// a clear does.
const scoped = (open: () => Storage, scope: string) =>
  Layer.effect(
    KeyValueStore.KeyValueStore,
    KeyValueStore.KeyValueStore.useSync(KeyValueStore.prefix(scope)),
  ).pipe(Layer.provide(backing(KeyValueStore.layerStorage(open))));
const webStorage = (open: () => Storage, scope: string): Store => ({
  runtime: Atom.runtime(scoped(open, scope)),
  written: (get, key) => {
    const written = (event: StorageEvent) => {
      if (event.key === null || event.key === scope + key) get.refreshSelf();
    };
    window.addEventListener("storage", written);
    get.addFinalizer(() => window.removeEventListener("storage", written));
  },
});

const tabStore = webStorage(() => sessionStorage, PAGE_SCOPE);
const pageStore = webStorage(() => localStorage, PAGE_SCOPE);
/** The unsent words this browser keeps for the page, an entry for each attempt
 *  (records/drafts.js, `keepUnsent`). */
export const unsentStore = scoped(() => localStorage, `${PAGE_SCOPE}lf-unsent:`);
/** The acts this browser keeps for the page until the log answers for them, an entry for
 *  each attempt (records/undo.js). */
export const unsentActStore = scoped(() => localStorage, `${PAGE_SCOPE}lf-unsent-act:`);
const browserId = (own: string): string => {
  try {
    return (localStorage[`${PAGE_SCOPE}lf-browser`] ||= own);
  } catch {
    return "";
  }
};
const loadedId = browserId(tabId);
/** This browser's id for the page, if it keeps one, then the gesture's own. Read each
 *  time, so tabs open across a clearing of the store agree. */
export const newAttempt = () => browserId(loadedId) + randomId();
/** Whether this browser minted `attempt`, which one that keeps no id can't tell. */
export const ownAttempt = (attempt: string) => attempt.startsWith(browserId(loadedId));

// The user's store keeps each choice in a cookie, which belongs to the host on every port,
// where web storage belongs to one origin and `leaf server start` serves each page on a
// port of its own.
//
// A page in another site's frame, such as Antigravity's pane, keeps only a
// `Secure; SameSite=None` cookie. Safari refuses that one from a loopback address, though
// it counts the address as a secure context, so acquiring the store tries each form with
// a test cookie. The test cookie's name is this document's alone, so tabs loading at once
// don't remove each other's. Where neither form is kept, as in a file, the choices stay in
// `localStorage`.
//
// Only a secure context hears of another document's cookie (`cookieStore`), so an entry
// reads its cookie again as its tab comes back into view (`Atom.windowFocusSignal`).
const cookies = () =>
  document.cookie
    .split("; ")
    .filter(Boolean)
    .map((cookie) => {
      const at = cookie.indexOf("=");
      return [cookie.slice(0, at), cookie.slice(at + 1)] as const;
    });
// Keeps `value` under `key` with the attributes `sameSite`, or removes the key where
// `value` is undefined.
const bake = (key: string, value: string | undefined, sameSite: string) => {
  const age = value === undefined ? 0 : 400 * 24 * 60 * 60;
  document.cookie = `${key}=${encodeURIComponent(value ?? "")}; Path=/; Max-Age=${age}; ${sameSite}`;
};
const hostCookies = Layer.sync(KeyValueStore.KeyValueStore, () => {
  const test = `lf-cookie-kept-${Math.random().toString(36).slice(2)}`;
  const sameSite = ["SameSite=Lax", "Secure; SameSite=None"].find((attributes) => {
    bake(test, "1", attributes);
    const kept = cookies().some(([key]) => key === test);
    bake(test, undefined, attributes);
    return kept;
  });
  if (sameSite === undefined)
    throw new Error("This browser keeps no cookie for the page.");
  // Leaf's own: another server on this host may keep cookies too.
  const names = () =>
    cookies()
      .map(([key]) => key)
      .filter((key) => key.startsWith("lf-"));
  return KeyValueStore.makeStringOnly({
    get: (key) =>
      Effect.sync(() => {
        const kept = cookies().find(([name]) => name === key);
        if (!kept) return undefined;
        const value = decodeURIComponent(kept[1]);
        // A browser ends a cookie a set time after its last write, so a read renews it.
        bake(key, value, sameSite);
        return value;
      }),
    set: (key, value) => Effect.sync(() => bake(key, value, sameSite)),
    remove: (key) => Effect.sync(() => bake(key, undefined, sameSite)),
    clear: Effect.sync(() => names().forEach((key) => bake(key, undefined, sameSite))),
    size: Effect.sync(() => names().length),
    keys: Effect.sync(names),
  });
});
const userStore: Store = {
  runtime: Atom.runtime(
    backing(
      hostCookies.pipe(
        Layer.catchCause(() => KeyValueStore.layerStorage(() => localStorage)),
      ),
    ),
  ),
  written: (get) => void get(Atom.windowFocusSignal),
};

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
 *  `defaultValue()`. The store is read again each time it says another document wrote
 *  (`Store`, `written`). A write of the value the entry already reads stores nothing, so
 *  a control that leaves a choice as it stands doesn't turn a default into a choice, and
 *  a write of `undefined` removes the key. Any other write shows at once, to a reader in
 *  the same `Atom.batch` too, though the store takes it as the batch ends; a store that
 *  refuses the write leaves the value standing for the page's life. */
const entry = <S extends Schema.ConstraintCodec<unknown, unknown>>(
  { runtime, written }: Store,
  { key, schema, defaultValue }: EntryOptions<S>,
): Atom.Writable<S["Type"]> => {
  const kept = runtime.atom((get) => {
    written(get, key);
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

/** What this browser keeps for the page under `key` across tabs (`entry`). */
export const pageEntry = <S extends Schema.ConstraintCodec<unknown, unknown>>(
  options: EntryOptions<S>,
) => entry(pageStore, options);

/** The tab's storage key for what the widget at `(id, scope)` keeps under `names`, as a
 *  JSON array so a name need be unique only within its widget and no id or name can stand
 *  for another's. Returns null when `id` is empty so unnamed elements never collide. */
export const tabKey = (
  id: string | undefined,
  scope: string | undefined,
  ...names: string[]
): string | null =>
  !id
    ? null
    : JSON.stringify([...(scope && scope !== "page" ? [scope] : []), id, ...names]);

type KeptOwner = Readonly<{
  id?: string | undefined;
  scope?: string | undefined;
  root?: Readonly<{ source: Readonly<{ key: string }> }> | undefined;
}>;

const ownerOf = ({ id, scope, root }: KeptOwner): KeptOwner => ({
  ...(id && { id }),
  ...(scope && scope !== "page" && { scope }),
  ...(!id && root?.source.key && { root: { source: { key: root.source.key } } }),
});

/** Typed tab-scoped widget state (`Kept.atom`). Each call returns a `UiAtom.WritableFamily`
 *  backed by `tabEntry` (`sessionStorage`, with memory fallback) keyed by the widget's
 *  `id` and `scope`. Widgets with no `id` keep an ephemeral in-memory atom per mounted
 *  `root` so their controls still respond without writing to storage or sharing state. */
export const Kept = {
  atom<const Key extends string, S extends Schema.Codec<any, any, never, never>>({
    key,
    schema,
    defaultValue,
  }: {
    readonly key: Key;
    readonly schema: S;
    readonly defaultValue: () => NoInfer<S["Type"]>;
  }): UiAtom.WritableFamily<`leaf/Kept:${Key}`, KeptOwner, S["Type"], S["Type"]> & {
    readonly read: (owner: KeptOwner) => S["Type"];
  } {
    const persisted = Atom.family((storageKey: string) =>
      tabEntry({ key: storageKey, schema, defaultValue }),
    );
    const ephemeral = Atom.family((_instanceKey: string) =>
      Atom.make<S["Type"]>(defaultValue()),
    );
    const atomFor = (owner: KeptOwner): Atom.Writable<S["Type"]> => {
      const storageKey = tabKey(owner.id, owner.scope, "kept", key);
      return storageKey !== null
        ? persisted(storageKey)
        : ephemeral(`${owner.scope || "page"}:${owner.root?.source.key ?? ""}`);
    };
    const family = UiAtom.family(atomFor, { name: `leaf/Kept:${key}`, schema });
    const rawSet = family.set;
    return Object.assign(family, {
      set: (owner: KeptOwner, value: S["Type"]) => rawSet(ownerOf(owner), value),
      read: (owner: KeptOwner): S["Type"] => readAtom(atomFor(ownerOf(owner))),
    });
  },
};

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

export const ANNOTATIONS_KEY = "lf-annotations";
/** Whether the user hid the page's annotations, which annotations/annotation-layer.js
 *  alone sets. It stands here, below the records, since Undo reads it too. */
export const annotationsHiddenAtom = pageEntry({
  key: ANNOTATIONS_KEY,
  schema: Schema.Boolean,
  defaultValue: () => false,
});

// The floating panel's resting size (`row` or `mark`). Only reading-column pages
// (`layout-column`, without `layout-workspace`) start as the row; workspaces and
// custom-layout pages start folded to the icon so the panel clears full-viewport panes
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
