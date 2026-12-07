/* Compiled from storage.ts by build/typescript.mjs; edit that file. */ /* Browser state has one backing policy, selected by prepaint and shared
 * by bootstrap and the runtime. Isolated samples keep stores inside their disposable realm; ordinary
 * documents use native scoped storage, whose refusal never prevents reading. */
import {                createStateAtom } from "../base/state-atom.js";

// ---------- which page the stores are scoped to ----------
// Prepaint declares the page scope once; widget state and chrome use that same prefix.
export const PAGE_SCOPE = document.documentElement.dataset.lfPageScope;

// ---------- what the page keeps, and what a store may refuse ----------
// Reading or writing web storage throws outright where the browser has it switched off —
// a locked-down profile, a private window on some engines — and nothing kept here is
// worth breaking the page for: a user who cannot save which tab they were on still
// gets the page. Said once, because a policy spelled at each caller is a policy free to
// be spelled differently at the next one, and eleven of them had accumulated across the
// runtime and two widget modules.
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
// (records/drafts.js). `userStore` is this user's
// lasting preference across pages, which is the chrome they arrange and expect to find
// arranged. The stores reach this tab or this browser. What another browser or the agent
// must read is none of the three: it goes in the log, which every tab already follows,
// such as a playground's settings before the user submits them, or for unsent words, the
// page's drafts. The skill's `extending-leaf.md`, "Where a widget keeps its state", tells
// package authors which kind of state goes where.
//
// Values are the store's own vocabulary, strings and null, so nothing here has an
// opinion about encoding: an absent key reads back as null, and writing null removes it.
// Off Leaf no prepaint chose a backing, so each store keeps nothing, as tab-store.js's
// does there: a read answers null and a write is refused.
const nothingKept            = {
  read: () => ({ available: false, value: null }),
  get: () => null,
  set: () => false,
  where: (key) => ({ store: "none", key }),
  keys: () => [],
};
const backing = (window.lfStorage                                   ) ?? {
  stored: () => nothingKept,
  userStore: nothingKept,
};
const { stored } = backing;
// Two of the three are scoped to the page (PAGE_SCOPE), and the odd one out is the reason
// there are three backings: what the user arranges is theirs wherever they are reading,
// while where they were writing here belongs to this page. None is on the helper surface:
// a widget keeps its choices for the tab under its own element, which tab-store.js
// owns, a module reaches its drafts through `draft`, the chrome the user arranges is
// the runtime's own, and an export nothing imports is a promise nobody asked for.
// records/views.js keeps which member a widget shows.
export const writingStore = stored(() => localStorage, "local", PAGE_SCOPE);
// The delivery declares a child page's private user scope. Bootstrap reads the
// same fact before this module loads; neither derives it from the viewed revision.
export const userStore = backing.userStore;

// The floating panel's resting size (`row` or `mark`), kept across pages in `userStore`.
// A workspace starts folded to the leaf so the panel clears full-viewport panes, while
// document layouts start as the row.
const CHROME_REST_KEY = "lf-chrome-rest";
const CHROME_REST_VALUES = ["row", "mark"]         ;
let currentChromeRest                = null;
const readChromeRest = () => {
  if (currentChromeRest === null) {
    const storedRest = userStore.get(CHROME_REST_KEY);
    const layout = (document.documentElement.getAttribute("data-lf-layout") ?? "")
      .trim()
      .split(/\s+/);
    const defaultRest = layout.includes("workspace") ? "mark" : "row";
    currentChromeRest =
      CHROME_REST_VALUES.find((value) => value === storedRest) ?? defaultRest;
  }
  return currentChromeRest;
};
export const chromeRest = {
  get rest() {
    return readChromeRest();
  },
  setRest(value        ) {
    if (
      !CHROME_REST_VALUES.includes(value                                       ) ||
      readChromeRest() === value
    )
      return;
    currentChromeRest = value;
    userStore.set(CHROME_REST_KEY, value);
  },
};
// Which of a view's arrangements the user chose, such as On Me's grouping, kept for
// every page as the chrome they arrange is: the stored value while it is one of
// `values`, else null, as a store that refuses reads, so the caller's default stands.
// Backed by a state atom that every write brings current: one in this document, which
// the store announces (`lf-stored`), and one in another, which the browser announces
// (`"storage"`). So a reader follows it through `get` (`read`).
export const userChoice =                   (key        , values              ) => {
  const current = ()           => {
    const value = userStore.get(key);
    return values.find((candidate) => candidate === value) ?? null;
  };
  const choice = createStateAtom          (current());
  const catchUp = () => {
    choice.set(current());
  };
  window.addEventListener("storage", catchUp);
  const kept = userStore.where(key);
  document.addEventListener("lf-stored", (event) => {
    const written = (event                            ).detail;
    if (written.store === kept.store && written.key === kept.key) catchUp();
  });
  return Object.freeze({
    read: (get          ) => get(choice.atom),
    write: (value          ) => void userStore.set(key, value),
  });
};
