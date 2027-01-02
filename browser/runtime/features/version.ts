/* Version travel, live comparison state, and live revision activation.
 *
 * `Versions`, a host service for as long as the document's root stands, admits and
 * installs a live revision (`prepareActivation`); `showLatest` asks for the live latest
 * revision, also from a pinned document, and `showVersion` opens a historical `?pin`
 * address. `installArrival` (`features/version-continuity.js`) restores continuity once
 * the arriving geometry is ready.
 *
 * The comparison needs no application capability, so its live state and readers stay at
 * module scope, one per document, and other surfaces import them directly; `Versions`
 * keeps activation, which does. `features/version-picker.js` owns
 * the picker commands and immutable presentation model, `features/version-comparison.js`
 * owns the pure block-level diffing, painted-source construction, and redline engine,
 * this module captures what the author wrote (`captureInitialDocument`) and writes what
 * a revision changes of it on `<html>` and `<body>` (`reviseAttributes`) and in the head
 * (`activateHead`), `records/leaf-root.js` draws each revision's body, and
 * `features/version-continuity.js` owns reading/editing continuity and document arrival.
 *
 * `changeCard` / `toggleChangeCard` open what a change replaced on request.
 * `changesSince` counts a comparison's changes without marking them.
 * `comparisonAtom` is the comparison standing, and `comparisonBaseAtom` names its base; a
 * base asked for and still loading is `selectedBaseAtom` alone. `comparisonChanges(get,
 * owner)` selects the changes inside `owner` from the same reading. The base asked for
 * has two writers: the user's ask (`showComparison`, `endComparison`) and a load that
 * fails, which ends the comparison. A revision leaves the comparison standing: it is read
 * again once the root has drawn the revision, or once a widget's state moves, and its
 * bars stand until the new reading replaces them.
 *
 * Reload digest (`reloadDigest` in server/source/revisions.ts) selects the
 * install. An unchanged package selection, page declarations, module graph and script
 * elements permit an in-place revision, which Leaf's root draws; changed reload-digest
 * inputs require a fresh document. So does a changed data file that the page's code read
 * only as it loaded (`outdated`), since nothing tells the code to read it again. Prose,
 * styles, and media can change without reloading.
 *
 * A revision waits while the user moves the pointer or presses (`handsUnderWay`), which
 * the panel says nothing of since the wait ends by itself, and while they are
 * mid-gesture in what it would replace: an active native editor, or a selected passage
 * or open comment whose complete authored anchor scope it changes
 * (annotations/composing/engagement.js, `midComposition`). What it would replace is
 * read from the plan its install draws (records/leaf-root.js, `planRevision`). A fresh
 * document also waits while the user can be typing, with the caret in a text field and
 * this window holding the keys (`dom/focus.js`, `documentHoldsKeysAtom`), and until they
 * have rested from the page for a moment (dom/user-inputs.js, `handsBusy`). Someone who
 * leaves the caret in a field and asks for a change from another window so returns to the
 * new version, rather than pressing a control of the old one. Runtime chrome stands
 * through a revision and follows its own editor continuation. Unresolved delivery holds
 * either install. Each candidate's
 * hold is one reading, which its admission reads and, while it holds, the state feed
 * follows (`rereads`), so the revision installs as the hold ends. A revision whose
 * document failed to load waits for the clock's next tick (state/clock.js). Open latest,
 * which the floating panel's field offers at its end while it says the page is an older
 * revision, the Leaf menu's row for the latest and Versions' `l` install it over what
 * the user is doing (`latestAsked`).
 *
 * Explicit historical travel carries reading position and the decision landmark,
 * without mechanical carry or question location. State application serializes
 * responses and remains pending after navigation starts until the old document is
 * discarded.
 */
import {
  AsyncResult,
  Atom,
  AtomRegistry,
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  HtmlHead,
  HttpClientResponse,
  Layer,
  Option,
  Scheduler,
  Scope,
  Stream,
} from "/vendor/effect.js";
import { layerRoot } from "../shared/runtime-resource.js";
import { syncScheduler } from "../base/effect-runtime.js";
import { withRenderingHold } from "../base/rendering.js";
import {
  createStateAtom,
  firstReading,
  readAtom,
  type AtomRead,
} from "../base/state-atom.js";
import { drawnFrom } from "../base/ui-marks.js";
import { orderChildren } from "../dom/dom-children.js";
import { documentHoldsKeysAtom, focused } from "../dom/focus.js";
import { typesText } from "../dom/focus-targets.js";
import { claimReleaseClick, onPress, pressHeld } from "../dom/press.js";
import { handsBusy } from "../dom/user-inputs.js";
import { backgroundFlash } from "../dom/motion.js";
import { PageModes, type PageModesService } from "../dom/page-modes.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { UserInputs } from "../dom/user-inputs.js";
import { registered } from "../lib/effect-helpers.js";
import { setAttrIfChanged } from "../lib/dom-diff.js";
import { counted } from "../lib/text-format.js";
import { extractExecutableScripts } from "../readings/authored-tree.js";
import {
  authoredRootAtom,
  authoredRootOf,
  pageSourceAtom,
  pageSourceDrawn,
  pageSourceIndexAtom,
  sealed,
  sourceHolds,
  type SourceElement,
  type SourceNode,
} from "../state/page-source.js";
import { readPageSourceIndex, sourceNodeById } from "../state/widget-output.js";
import { foldedWidgetsAtom } from "../state/widget-reading.js";
import { DocumentLayout } from "../readings/content-layout.js";
import { elementById, leafSurface, pageDocument } from "../readings/passages.js";
import { sameControl } from "../readings/control-name.js";
import { pointedPassage } from "../readings/reading-place.js";
import { recentPlaceInput, underPointer } from "../readings/user-place.js";
import {
  captureCarry,
  keepFocusAcross,
  pageState,
  restoreCarry,
} from "../records/form-preservation.js";
import { History } from "../records/history.js";
import {
  buildPageSource,
  planRevision,
  type RevisionPlan,
} from "../records/leaf-root.js";
import { stageAuthoredStates } from "../records/projection/authored.js";
import { AnchorPlacement } from "../records/thread/anchor-placement.js";
import { reportRevision } from "../records/thread/destination.js";
import {
  drawDescriptors,
  stageWidgetDescriptors,
} from "../records/widget-descriptors.js";
import { warmWidgetModules } from "../records/widget-loader.js";
import { LIVE_ROOT, PAGE_ROOT, pageUrl, runtimeAtoms } from "../state/context.js";
import { Clock } from "../state/clock.js";
import { servedReloadDigest } from "../state/document-identity.js";
import { readOnlyAtLoad } from "../base/data-reads.js";
import { runtimeRootState } from "../state/root-state.js";
import {
  applicationState,
  attachApplicationPresentation,
  readApplication,
} from "../state/semantic-state.js";
import { Errors } from "../transport/errors.js";
import { ServerClient, type CompletedState } from "../transport/server-client.js";
import { Notifications } from "../transport/notifications.js";
import {
  VersionLoadError,
  bodyApart,
  revisionBase,
  buildChangeRedline,
  changeKey,
  changedSince,
  diffWith,
  formatChangeAccount,
  gapHolder,
  hasChangeWords,
  loadBase,
  ownRange,
  paintedSource,
} from "./version-comparison.js";
import type { BaseRevision, Change, ComparisonBase } from "./version-comparison.js";
import {
  createVersionContinuity,
  type VersionContinuity,
} from "./version-continuity.js";
import type { ServedRevision } from "../../types/contract.js";

export type { Change };

// ---------- Authored document baselines, root attributes, head activation ----------

// The head's authored nodes a revision brings, which it replaces as they change. The
// title is none of them: a revision brings it as data (state/page-source.js,
// `authoredRootOf`), and the document root draws it into the tab (document-root.js).
const versionedHeadNode = (node: Element) =>
  !node.hasAttribute("data-lf-runtime") &&
  (node.localName === "style" ||
    node.localName === "base" ||
    (node.localName === "meta" &&
      (node.hasAttribute("name") || node.hasAttribute("property"))) ||
    node.localName === "link");

// The page's own sheets a revision waits for. A link with `disabled` or another `type`
// never settles, and an `onload` could apply its sheet early.
const PAGE_SHEET =
  ':scope > link[rel~="stylesheet" i][href^="/"]:not([href^="//"], [data-lf-runtime], [disabled], [onload], [type]:not([type="text/css" i]))';

export type InitialDocument = ReturnType<typeof captureInitialDocument>;

/** The page as delivery wrote it, read from the template it comes in, which boot reads
 *  once (leaf.js). The template stands until the root draws the page (document-root.js,
 *  `mountDocument`), and a startup fault's copy stands beside it rather than in its
 *  place (prepaint.js, `revealSource`). */
export function captureInitialDocument() {
  const body = pageDocument();
  const tpl = body.querySelector<HTMLTemplateElement>(":scope > template#lf-source")!;
  // What the author wrote on `<html>` and `<body>`, less what Leaf has written there since.
  const inert = document.implementation.createHTMLDocument("");
  const { body: source } = bodyApart(inert);
  for (const [live, copy] of [
    [document.documentElement, inert.documentElement],
    [body, source],
  ] as const) {
    for (const { name, value } of live.attributes)
      if (!name.startsWith("data-lf-")) copy.setAttribute(name, value);
    for (const property of runtimeRootState(live).styles)
      copy.style.removeProperty(property);
  }
  const scripts = extractExecutableScripts(tpl.content);
  const fragment = tpl.content;
  source.append(inert.importNode(fragment, true));
  // Preserve any declarative shadow roots already attached inside the template.
  const liveEls = fragment.querySelectorAll("*");
  const copyEls = source.querySelectorAll("*");
  for (let i = 0; i < liveEls.length; i++) {
    const root = liveEls[i]?.shadowRoot;
    const copy = copyEls[i];
    if (!root || !copy) continue;
    const declared = inert.createElement("template");
    declared.setAttribute("shadowrootmode", root.mode);
    if (root.delegatesFocus) declared.setAttribute("shadowrootdelegatesfocus", "");
    if (root.clonable) declared.setAttribute("shadowrootclonable", "");
    if (root.serializable) declared.setAttribute("shadowrootserializable", "");
    declared.innerHTML = root.innerHTML;
    copy.prepend(declared);
  }
  inert.head.replaceChildren(
    ...[...document.head.children].map((node) => inert.importNode(node, true)),
  );
  return {
    authoredHeadNodes: new Set([...document.head.children].filter(versionedHeadNode)),
    source,
    fragment,
    scripts,
  };
}

/** Fetch an inert revision/comparison document and answer its `<body>`, apart from it
 *  (`bodyApart`); its `ownerDocument` holds its `<html>` and head. Unwraps
 *  `<template id="lf-source">` through a live-document `<template>` so `<noscript>` stays text, declarative shadow
 *  templates (including `shadowrootmode="closed"`) stay readable as `<template>` children,
 *  `<pre>`/`<textarea>` keep leading newlines (parsed once), and no scripts or custom
 *  elements run. `url` is the address state gives the revision or version, below the
 *  page's root. */
export const authoredDocument = (
  url: string,
): Effect.Effect<HTMLElement, VersionLoadError, ServerClient> =>
  Effect.flatMap(ServerClient, (client) =>
    Effect.scoped(
      client.http.get(pageUrl(url.slice(1))).pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap((response) => response.text),
      ),
    ),
  ).pipe(
    Effect.flatMap((html) =>
      Effect.try(() => {
        const parsed = new DOMParser().parseFromString(html, "text/html");
        if (!parsed.body) throw new Error(`${url} holds no authored document`);
        // The browser's own parse of the whole document finds the template, in the live document.
        const live = document.createElement("template");
        live.innerHTML = html;
        const tpl =
          live.content.querySelector<HTMLTemplateElement>("template#lf-source");
        if (tpl) {
          const holder = parsed.createElement("body");
          holder.append(parsed.importNode(tpl.content, true));
          for (const { name, value } of parsed.body.attributes)
            holder.setAttribute(name, value);
          parsed.body.replaceWith(holder);
        }
        return bodyApart(parsed).body;
      }),
    ),
    Effect.mapError(
      (cause) => new VersionLoadError({ message: `${url} not loaded`, cause }),
    ),
  );

type ShownRevision = Readonly<{
  source: HTMLElement;
  headNodes: ReadonlySet<Element>;
  root: string | null;
}>;

/** The revision showing, as its author wrote it: `<body>` (`source`), apart from its own
 *  document, whose `<html>` and head are that revision's too (`bodyApart`), the head's
 *  nodes it brought (`headNodes`), and the delivery root removed when comparing it with the next (`root`).
 *  `Versions` alone writes it, as it starts and as it installs each revision. */
const shownRevision = Atom.make<ShownRevision | null>(null).pipe(Atom.keepAlive);

/** What a frame running `authoredPage` runs first. It shares this page's origin, so a
 *  script of the author's that saves as fields change would save this page's: the frame's
 *  scripts read and write a copy of what is stored, which goes with the frame. */
function storeApart() {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    const { get } = Object.getOwnPropertyDescriptor(window, name)!;
    let copy: Record<string, string> | undefined;
    const methods = {
      getItem: (key: string) => copy![key] ?? null,
      setItem: (key: string, value: unknown) => void (copy![key] = `${value}`),
      removeItem: (key: string) => void delete copy![key],
      clear: () => Object.keys(copy!).forEach(methods.removeItem),
    };
    Object.defineProperty(window, name, {
      get: () => (copy ??= Object.assign(Object.create(methods), get!.call(window))),
    });
  }
}

/** The revision showing as its author wrote it, inert, with the scripts and styles a
 *  frame needs to run it apart from this page (as its `srcdoc`) and none of Leaf's own
 *  scripts, so nothing there reaches the log, and what its scripts store stays there.
 *  Leaf's elements stay undrawn there. Returns its `<html>`. */
export function authoredPage(get: AtomRead): HTMLElement {
  const { source } = get(shownRevision)!;
  const inert = source.ownerDocument;
  const page = inert.documentElement.cloneNode(true) as HTMLElement;
  page.append(source.cloneNode(true));
  // Leaf's module preloads go too: a frame holds its `load` until they arrive, which
  // Firefox takes hundreds of milliseconds to do.
  for (const script of page.querySelectorAll(
    'script[data-lf-runtime]:not([type="importmap"]), link[data-lf-runtime][rel="modulepreload"]',
  ))
    script.remove();
  const first = inert.createElement("script");
  first.textContent = `(${storeApart})()`;
  page.querySelector("head")!.prepend(first);
  return page;
}

/** Bring `target`, the live `<html>` or `<body>`, from what its author wrote in `prior` to
 *  what they write in `next`, writing only what differs between the two, apart from the
 *  attributes another owner writes (`elsewhere`). What a page script or Leaf set there
 *  stands until the author changes that class, attribute or style. */
function reviseAttributes(
  target: HTMLElement,
  prior: HTMLElement,
  next: HTMLElement,
  elsewhere: readonly string[] = [],
) {
  const runtimeState = runtimeRootState(target);
  for (const token of prior.classList)
    if (!next.classList.contains(token)) target.classList.remove(token);
  for (const token of next.classList)
    if (!prior.classList.contains(token)) target.classList.add(token);
  if (prior.style.cssText !== next.style.cssText) {
    // The new revision's style goes in as its author's text, since a property read back
    // by itself loses an empty custom property and a shorthand's `var()`.
    const carried = (target.cloneNode(false) as HTMLElement).style;
    for (const property of [...prior.style, ...next.style])
      if (!runtimeState.styles.has(property)) carried.removeProperty(property);
    const written = next.getAttribute("style")?.trim();
    setAttrIfChanged(
      target,
      "style",
      [carried.cssText, written].filter(Boolean).join(" ") || null,
    );
  }
  for (const name of new Set([
    ...prior.getAttributeNames(),
    ...next.getAttributeNames(),
  ])) {
    if (name === "class" || name === "style" || name.startsWith("data-lf-")) continue;
    if (runtimeState.attributes.has(name) || elsewhere.includes(name)) continue;
    const value = next.getAttribute(name);
    if (value !== prior.getAttribute(name)) setAttrIfChanged(target, name, value);
  }
}

/** Bring the head's authored nodes to the revision's, in its order. A node equal to one
 *  the revision writes stays, so an unchanged sheet doesn't load again and leave the page
 *  unstyled until it has. One a page script changed is not equal, so the author's own
 *  goes back in its place. */
function activateHead(
  doc: Document,
  revision: ServedRevision,
  authoredHeadNodes: ReadonlySet<Element>,
  sheets: RevisionSource["sheets"],
) {
  const leaving = [...authoredHeadNodes];
  const next = [...doc.head.children].filter(versionedHeadNode).map((node) => {
    const at = leaving.findIndex((held) => held.isEqualNode(node));
    if (at >= 0) return leaving.splice(at, 1)[0]!;
    const sheet = sheets.get(node);
    setAttrIfChanged(sheet, "media", node.getAttribute("media"));
    return sheet ?? document.importNode(node, true);
  });
  for (const node of leaving) node.remove();
  orderChildren(document.head, next);
  let marker: HTMLMetaElement | null = document.querySelector(
    'meta[name="lf-revision"][data-lf-runtime]',
  );
  if (!marker) {
    marker = document.createElement("meta");
    marker.name = "lf-revision";
    marker.dataset.lfRuntime = "1";
    document.head.append(marker);
  }
  marker.content = String(revision.revision);
  return new Set(next);
}

// The version the user last saw, or the unpublished revision they left where no version is that old, as
// their arrival found it (host/since-seen.js).
const lastSeen = createStateAtom<BaseRevision | null>(null);
export const lastSeenAtom = lastSeen.atom;
export const sawLast = (base: BaseRevision | null) => {
  lastSeen.set(base);
};
// A row of Versions older than the one shown, by its revision: the one last seen as the
// user's arrival found it.
const listed = (revision: number) =>
  [lastSeen.peek(), ...readAtom(runtimeAtoms.versions)].find(
    (entry) => entry?.revision === revision,
  );

/** The one token that names a revision shown: its version, or where none is stamped,
 *  Current on the live page, as Versions calls it, and Unnumbered on an older one
 *  (version-picker.js says why the picker's closed control holds to it). */
export const versionToken = (currentStamp: number | null, live: boolean) =>
  currentStamp !== null ? `v${currentStamp}` : live ? "Current" : "Unnumbered";

// ---------- live comparison state ----------
// The comparison, read from the base the user asked for and the page as the root has
// drawn it: its changes; the marked blocks the base held an element of the same id for
// (`paired`), each with where that element stood among the base's blocks, or null where
// it is not one of them; and what each marked block said in the base version and says in
// this revision's source (`words`), so its change's card says what it changed from with
// no travel to the other version and back.
//
// Identity across revisions is the id — the fact threads and reading position already
// ride, and the same lookup the state half of `diffWith` resolves its units by. A block
// with no id names nothing in the base document, so it holds earlier words only where it
// keeps most of those of the block it replaced (`pairByWords`), and that block otherwise
// reads as taken out. An opaque widget holds how its source differs, since what the user
// reads there is its module's rendering, which the comparison can't draw as it was.
export type Comparison = Readonly<
  { base: ComparisonBase } & Pick<
    ReturnType<typeof diffWith>,
    "changes" | "paired" | "words"
  >
>;
type LoadedBaseAtom = Atom.Atom<
  AsyncResult.AsyncResult<
    Effect.Success<ReturnType<typeof loadBase>>,
    Effect.Error<ReturnType<typeof loadBase>>
  >
>;
type ComparisonRequest = Readonly<{
  base: ComparisonBase;
  load: LoadedBaseAtom;
}>;
const comparedWith = createStateAtom<ComparisonRequest | null>(null);
// The change whose card stands open, by its key, which a revision that keeps the change
// keeps.
const openedKey = createStateAtom<string | null>(null);
const loadedAtom = Atom.make((get) => {
  const request = get(comparedWith.atom);
  const drawn = get(pageSourceDrawn.atom);
  const widgets = get(foldedWidgetsAtom);
  if (!request || !drawn) return Effect.succeed(null);
  return Effect.gen(function* () {
    const { source, baseAuthored, baseDocument } = yield* get.result(request.load);
    const diff = diffWith(source, baseAuthored, baseDocument, drawn, widgets);
    return Object.freeze<Comparison>({ base: request.base, ...diff });
  }).pipe(withRenderingHold);
});
/** The comparison standing, or null: the last one read with the base asked for, which
 *  stands while a revision has it read again. Bases compare by identity, since each ask
 *  makes its own, so asking again for a version compared before clears what stood. */
export const comparisonAtom = Atom.make((get): Comparison | null => {
  const base = get(selectedBaseAtom);
  const loaded = Option.getOrNull(AsyncResult.value(get(loadedAtom)));
  return loaded?.base === base ? loaded : null;
});
const NO_CHANGES: readonly Change[] = Object.freeze([]);
/** The base asked for, loading or standing, which the picker shows lit
 *  (version-picker.js). */
export const selectedBaseAtom: Atom.Atom<ComparisonBase | null> = Atom.make(
  (get) => get(comparedWith.atom)?.base ?? null,
);
export const comparisonBaseAtom: Atom.Atom<ComparisonBase | null> = Atom.make(
  (get) => get(comparisonAtom)?.base ?? null,
);
export const comparisonChangesAtom: Atom.Atom<readonly Change[]> = Atom.make(
  (get) => get(comparisonAtom)?.changes ?? NO_CHANGES,
);
export const openedChangeAtom: Atom.Atom<Change | null> = Atom.make((get) => {
  const key = get(openedKey.atom);
  if (key === null) return null;
  return get(comparisonChangesAtom).find((change) => changeKey(change) === key) ?? null;
});

// Tells the user how many changes each reading of the comparison marks, or that its base
// couldn't be loaded, which ends the comparison.
const tellComparison = ({
  modes,
  notifications,
  errors,
}: {
  modes: PageModesService;
  notifications: Context.Service.Shape<typeof Notifications>;
  errors: Context.Service.Shape<typeof Errors>;
}) =>
  Atom.toStream(loadedAtom).pipe(
    Stream.filter((result) => !result.waiting),
    // What the user does while comparing reads the comparison again, which is news only
    // where it changes the count.
    Stream.changesWith(
      (a, b) =>
        AsyncResult.isSuccess(a) &&
        AsyncResult.isSuccess(b) &&
        a.value?.base === b.value?.base &&
        a.value?.changes.length === b.value?.changes.length,
    ),
    Stream.runForEach((result) =>
      Effect.gen(function* () {
        if (AsyncResult.isFailure(result)) {
          const base = comparedWith.peek()?.base ?? null;
          if (Cause.hasDies(result.cause))
            yield* Effect.logError("Version comparison failed", result.cause);
          else if (base) errors.raiseError(`${base.name} not loaded`);
          modes.leave("changes");
          return;
        }
        if (!AsyncResult.isSuccess(result) || !result.value) return;
        const { base, changes } = result.value;
        // A notice about the comparison, which the page field's standing words say as it
        // starts ("5 changes since v2", panel/field.ts, `standing`), so it shows where
        // they don't, as on the folded icon, and while this comparison stands.
        notifications.notice(
          changes.length
            ? `${counted(changes.length, "change")} since ${base.name}`
            : `No changes since ${base.name}`,
          { about: "comparison", stands: (get) => get(comparisonBaseAtom) === base },
        );
      }),
    ),
    // In the task that draws the reading, so its words and its bars come together.
    Effect.provideService(Scheduler.Scheduler, syncScheduler),
  );

// The live elements this revision's source drew (`drawnFrom`), a message's on one of
// Leaf's surfaces among them.
export function servedElements() {
  const served = new Set<Element>();
  const root = pageDocument();
  served.add(root);
  for (const node of root.querySelectorAll("*")) {
    if (drawnFrom(node) && !leafSurface(node)) served.add(node);
  }
  return served;
}

/** What a change did, in the reader's words: "2 paragraphs replaced by 3", "1 paragraph
 * removed", "1 item edited, 1 added". A part naming the same kind of block as the one
 * before it leaves the noun out. */
export const changeAccount = (change: Change, { comparison }: Comparing) =>
  comparison ? formatChangeAccount(change, comparison.paired, comparison.words) : "";

/** What a change's words and card say of the comparison: the comparison standing, the
 * change whose card stands open, and the token of the revision shown, as a reader through
 * `get` reads them (`comparingWith`), or as a reading that holds them passes them
 * (features/annotation-inventory.js, `inventoryReading`). */
export type Comparing = Readonly<{
  comparison: Comparison | null;
  opened: Change | null;
  token: string;
}>;
export const comparingWith = (get: AtomRead): Comparing => ({
  comparison: get(comparisonAtom),
  opened: get(openedChangeAtom),
  token: versionToken(get(runtimeAtoms.currentStamp), get(runtimeAtoms.showsActive)),
});

/** What a change did and since which version: "1 paragraph removed since v1". */
export const changeSince = (change: Change, comparing: Comparing) =>
  `${changeAccount(change, comparing)}${comparing.comparison ? ` since ${comparing.comparison.base.name}` : ""}`;

/** What a change's card reads, or null where it has nothing to show. */
export function changeRedline(change: Change, { comparison, token }: Comparing) {
  if (!comparison) return null;
  const { base, paired, words } = comparison;
  return buildChangeRedline(change, base, token, paired, words);
}

/** The card the change's margin entry discloses, or null where it has nothing to show. */
export const changeCard = (change: Change, { comparison, opened, token }: Comparing) =>
  comparison && hasChangeWords(change, comparison.words)
    ? {
        id: CHANGE_CARD,
        open: opened === change,
        offer: `${comparison.base.name} → ${token}`,
      }
    : null;

// The id of the one card, which the margin entry controls.
export const CHANGE_CARD = "lf-change-card";

/** Open the change's card, or close it where it stands open: the press, and the sentence
 * to say about it. Opening one card closes any other. */
export function toggleChangeCard(change: Change) {
  const comparing = comparingWith(readAtom);
  if (!changeCard(change, comparing)) return null;
  const closes = comparing.opened === change;
  openedKey.set(closes ? null : changeKey(change));
  return closes ? "Change hidden" : "Change shown";
}

export const closeChangeCard = () => openedKey.set(null);

const compareWith = (request: ComparisonRequest | null) =>
  Atom.batch(() => {
    comparedWith.set(request);
    openedKey.set(null);
  });

/** How many changes a comparison with `base` would mark, read without marking any, for
 * the revision being read when the count is in. */
export function changesSince(base: ComparisonBase) {
  return Effect.gen(function* () {
    while (true) {
      const revision = yield* Atom.get(runtimeAtoms.revision);
      const loaded = yield* loadBase(base, authoredDocument);
      if ((yield* Atom.get(runtimeAtoms.revision)) === revision)
        return diffWith(
          loaded.source,
          loaded.baseAuthored,
          loaded.baseDocument,
          yield* Atom.get(pageSourceAtom),
          yield* Atom.get(foldedWidgetsAtom),
        ).changes.length;
    }
  });
}

/** The changes the comparison marks (`changeRuns`), in page order; under `owner` (an
 *  element id string or `SourceElement`), each change with blocks inside it, read
 *  through `get`. */
export function comparisonChanges(
  get: AtomRead,
  owner: string | SourceElement | null = null,
): readonly Change[] {
  const changes = get(comparisonChangesAtom);
  if (!owner || !changes.length) return changes;
  const src = typeof owner === "string" ? sourceNodeById(get, owner) : owner;
  if (!src) return [];
  const index = readPageSourceIndex(get);
  const hasNode = (el: Element) => {
    const node = drawnFrom(el);
    return node !== src && sourceHolds(index, src, node);
  };
  return changes.flatMap((change) => {
    if (!change.blocks.length) {
      return sourceHolds(index, src, drawnFrom(gapHolder(change))) ? [change] : [];
    }
    const blocks = change.blocks.filter(hasNode);
    const [at] = blocks;
    return at ? [Object.freeze({ ...change, blocks: Object.freeze(blocks), at })] : [];
  });
}

// ---------- version travel ----------

// Whether the user asked for the live latest revision over what they are doing: Open
// latest, the Leaf menu's row for it, or Versions' `l` (`showLatest`). A revision a
// hold keeps out then waits only on unresolved deliveries (`admitted`), so asking ends
// the hold, and the page reads its state again (`Versions`, `rereads`). The install it
// forced spends it, as a load that fails does, after which the lit control asks for a
// new press.
const latestAsked = createStateAtom(false);

// A stamped version is historical and always pins. The active working document owns
// the live root, whether or not that revision has already received a stamp.
function goVersion(revision: number) {
  const target = listed(revision);
  if (!target) return;
  const url = new URL(pageUrl(target.url.slice(1)));
  url.searchParams.set("pin", "");
  location.href = url.href;
}

// ---------- live revisions ----------

/** What a revision asks of the chrome above this module, which the root provides
 *  (application.js): whether the user is mid-gesture in what an install would replace
 *  (annotations/composing/engagement.js, `midComposition`), and laying the floating
 *  chrome out again once a revision has drawn (annotations/page-geometry.js). The open
 *  thread and the reply in it are the thread opening's, which outlives the revision
 *  (records/thread/destination.js). */
export type RevisionHost = Readonly<{
  midComposition: (
    get: AtomRead,
    intact?: (node: Element | null | undefined) => boolean,
  ) => boolean;
  refreshLayout: () => unknown;
}>;

// A press lands on what is under it at its release, so the revision waits for its click.
// A user moving the pointer is on their way to a press, whose control the revision may
// move or take away, and at the page's top no scroll makes up for a fold above it. So it
// waits until the pointer rests; a control it then rests on is kept under it
// (readings/reading-place.js).
const handsUnderWay = (get: AtomRead) =>
  pressHeld(get) || (handsBusy(get) && recentPlaceInput() === "pointer");

// How long after a revision puts another control under a resting pointer a press there
// is still for what stood there before: twice what it takes a person to see the change
// and stop a press they had begun.
const UNSEEN_MS = 1000;

// The hold the newest revision waits on, whose end `rereads` follows: `hands` where it
// ends by itself as the user's hands rest.
const heldBy = Atom.make<Atom.Atom<boolean | "hands"> | null>(null).pipe(
  Atom.keepAlive,
);
/** Whether the newest revision waits on more than the user's hands coming to rest, such
 *  as words they have yet to send, which the floating panel then says. */
export const revisionWaits = Atom.make((get) => {
  const hold = get(heldBy);
  return hold !== null && get(hold) === true;
});

// The newest revision as `authoredDocument` reads it and as Source, loaded and walked once
// however often its admission is asked, until it draws or fails to load.
type RevisionSource = Readonly<{
  source: HTMLElement;
  nodes: readonly SourceNode[];
  sheets: ReadonlyMap<Element, HTMLLinkElement>;
}>;

// A revision's install, answered by its admission: the document capture adoption takes
// on, the draw that follows adoption, and the landing after it
// (host/state-application.js).
type Install = Readonly<{
  document: ReturnType<typeof readApplication>["document"];
  draw: Effect.Effect<void>;
  land: Effect.Effect<void>;
}>;

/** The answer a state's admission gives at the commit: the revision an install leaves
 *  showing and the install, or null while the move waits. */
type Admission = () => Readonly<{
  revision: number;
  install: Effect.Effect<Install>;
}> | null;

export type VersionsService = Readonly<{
  /** The move a state asks of the live root, prepared ahead of the commit that makes it,
   *  or null where there is none to follow. */
  prepareActivation: (state: CompletedState) => Effect.Effect<Admission | null>;
  /** Each time the page should read its state again for a revision waiting to install:
   *  its hold has ended, or the user asked for the latest over it. */
  rereads: Stream.Stream<void>;
  installArrival: VersionContinuity["installArrival"];
  /** Where the user stands, as a departure records it (records/history.js). */
  captureView: VersionContinuity["captureView"];
  /** What a departure carries of the page's controls (records/history.js). */
  captureControls: () => ReturnType<VersionContinuity["departing"]>;
  /** Start comparing the live page with `base`, and take the user to it. */
  showComparison: (base: ComparisonBase) => void;
  /** End any standing comparison. */
  endComparison: (options?: { spoken?: boolean }) => void;
  /** Toggle or switch comparison to the listed `revision`, under the list it's in. */
  pressComparison: (revision: number) => void;
  /** Show the live latest revision: install over holds on live pages, or navigate from pinned. */
  showLatest: () => void;
  /** Show the version a Versions row names. */
  showVersion: (
    entry: Readonly<{ revision: number; current: boolean; active: boolean }>,
  ) => void;
}>;

/** Version travel and live revisions for as long as the document's root stands: each
 *  state's admission of a newer revision (`prepareActivation`), which state application
 *  commits (host/state-application.js); the reads a revision kept out asks for as its
 *  hold ends (`rereads`), which the state feed makes (host/state-feed.js); and the
 *  document's arrival and departure (features/version-continuity.js), which the page's
 *  startup and history run (page-startup.js). */
export class Versions extends Context.Service<Versions, VersionsService>()(
  "leaf/Versions",
) {
  static readonly layer = (initialDocument: InitialDocument, host: RevisionHost) =>
    Layer.effect(
      Versions,
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        const documentLayout = yield* DocumentLayout;
        const notifications = yield* Notifications;
        const serverClient = yield* ServerClient;
        const modes = yield* PageModes;
        const history = yield* History;
        const inputs = yield* UserInputs;
        const placement = yield* AnchorPlacement;
        const continuity = yield* createVersionContinuity({
          serverClient,
          history,
          inputs,
          notifications,
          get: (atom) => registry.get(atom),
          signal: yield* Effect.abortSignal,
        });
        yield* tellComparison({
          modes,
          notifications,
          errors: yield* Errors,
        }).pipe(Effect.forkScoped({ startImmediately: true }));

        // The one way a comparison starts: from a row's Compare, whose list stays
        // (`keepsView`), or from the return notice's Show changes (host/since-seen.js),
        // which takes the user to the page. It states a base rather than toggling one — the
        // toggle is each press's own reading of it.
        function showComparison(base: ComparisonBase, { keepsView = false } = {}) {
          // Claim the shared page-mode slot before starting the comparison so any other
          // page mode exits and open views yield (`dom/page-modes.js`).
          modes.enter({ id: "changes", keepsView, ended: () => compareWith(null) });
          compareWith({
            base,
            load: Atom.make(
              loadBase(base, authoredDocument).pipe(
                Effect.provideService(ServerClient, serverClient),
              ),
            ),
          });
        }
        // A press that ends a comparison says so, as `g H` does when it hides annotations,
        // so a screen reader hears the marks go rather than keeping the comparison's
        // count; the page field's standing words go with it, so it shows where they don't.
        const endComparison = ({ spoken = true }: { spoken?: boolean } = {}) => {
          if (comparedWith.peek() === null) return;
          modes.leave("changes");
          if (spoken)
            notifications.notice("Changes hidden", {
              about: "comparison",
              stands: (get) => !get(comparisonBaseAtom),
            });
        };
        // A press names one listed revision, so pressing the current one again is the way
        // off it: Compare is a toggle where it is lit and a switch of base where it isn't.
        // Versions opens on its version, so `g V v` is the keyboard's way off, from
        // whichever base.
        const pressComparison = (revision: number) => {
          const entry = listed(revision);
          if (!entry) return;
          if (registry.get(selectedBaseAtom)?.revision === entry.revision)
            endComparison();
          else showComparison(revisionBase(entry), { keepsView: true });
        };
        function showLatest() {
          if (!registry.get(runtimeAtoms.active)) return;
          if (!LIVE_ROOT) location.href = PAGE_ROOT ?? "/";
          // A reload onto a new Leaf that waits for the user brings the latest page with it.
          else if (
            !serverClient.takeReload() &&
            !registry.get(runtimeAtoms.showsActive)
          )
            latestAsked.set(true);
        }
        function showVersion(
          entry: Readonly<{ revision: number; current: boolean; active: boolean }>,
        ) {
          if (entry.current) {
            endComparison();
            if (entry.active && !LIVE_ROOT) showLatest();
          } else if (entry.active) showLatest();
          else goVersion(entry.revision);
        }

        let unseen: Readonly<{ control: Element; since: number }> | null = null;
        yield* registered(() =>
          onPress((start, path) => {
            if (
              unseen &&
              path.includes(unseen.control) &&
              start.timeStamp < unseen.since + UNSEEN_MS
            )
              claimReleaseClick();
          }),
        );
        // A user who moves off it and comes back has aimed at it where it stands. Layout
        // can slide it from under a still pointer, which is no move.
        document.addEventListener(
          "pointermove",
          (event) => {
            if (unseen && !event.composedPath().includes(unseen.control)) unseen = null;
          },
          { capture: true, signal: yield* Effect.abortSignal },
        );

        const shown = () => registry.get(shownRevision)!;
        const show = (next: ShownRevision) => registry.set(shownRevision, sealed(next));
        show({
          source: initialDocument.source,
          headNodes: initialDocument.authoredHeadNodes,
          root: layerRoot(document),
        });
        // Every root a revision has been served from.
        const seenAssetRoots: string[] = [shown().root].filter((root) => root !== null);
        // The newest revision's document, loading or loaded (`RevisionSource`).
        let arriving: {
          revision: number;
          scope: Scope.Closeable;
          source: Fiber.Fiber<RevisionSource, VersionLoadError>;
        } | null = null;
        const serviceScope = yield* Effect.scope;
        const loadSheet = Effect.fn(function* (link: HTMLLinkElement) {
          const sheet = yield* Effect.acquireRelease(
            Effect.sync(() => {
              const sheet = document.importNode(link, true);
              sheet.media = "not all";
              document.head.append(sheet);
              return sheet;
            }),
            (sheet, exit) =>
              Exit.isFailure(exit) ? Effect.sync(() => sheet.remove()) : Effect.void,
          );
          yield* Effect.callback<void>((resume) => {
            for (const ended of ["load", "error"])
              sheet.addEventListener(ended, () => resume(Effect.void), { once: true });
          });
          return [link, sheet] as const;
        });
        const loadRevision = Effect.fn(function* (url: string) {
          const source = yield* authoredDocument(url).pipe(
            Effect.provideService(ServerClient, serverClient),
          );
          const nodes = buildPageSource(source);
          const held = [...shown().headNodes];
          const links = [
            ...source.ownerDocument.head.querySelectorAll<HTMLLinkElement>(PAGE_SHEET),
          ];
          const [sheets] = yield* Effect.all(
            [
              Effect.forEach(
                links.filter((link) => !held.some((node) => node.isEqualNode(link))),
                loadSheet,
                { concurrency: "unbounded" },
              ),
              Effect.promise(() => warmWidgetModules(source)),
            ],
            { concurrency: "unbounded" },
          );
          return { source, nodes, sheets: new Map(sheets) };
        });
        const revisionSource = Effect.fn(function* (revision: ServedRevision) {
          if (arriving?.revision === revision.revision) return arriving.source;
          const older = arriving?.scope;
          const scope = yield* Scope.fork(serviceScope);
          const source = yield* loadRevision(revision.url).pipe(
            Effect.onError((cause) => {
              if (arriving?.scope === scope) arriving = null;
              return Scope.close(scope, Exit.failCause(cause));
            }),
            Scope.provide(scope),
            Effect.forkIn(scope),
          );
          arriving = { revision: revision.revision, scope, source };
          if (older) yield* Scope.close(older, Exit.interrupt());
          return source;
        });
        // A revision's install in two steps. The capture runs before state application
        // adopts the reading that speaks for the revision, and returns the document that
        // reading adopts against; `draw` runs once it has, so a widget the revision
        // inserts first draws with its adopted state (host/state-application.js).
        // Everything the capture reads of the page, it reads before the draw changes it.
        function activateRevision(
          { source, sheets }: RevisionSource,
          target: ServedRevision,
          plan: RevisionPlan,
        ): Install {
          latestAsked.set(false);
          const currentIntent = retainUserIntent();
          const captured = continuity.captureView();
          const view = { ...captured, pointed: pointedPassage(captured.page) };
          const before = registry.get(pageSourceIndexAtom);
          const editingContinuity = continuity.captureEditingContinuity();
          const live = pageDocument();
          const outgoing = shown();
          const outgoingNodes = registry.get(pageSourceAtom);
          const doc = source.ownerDocument;
          const carry = captureCarry(live, outgoing.source, inputs);
          const restoreSelection = history.keepSelectionAcross();
          const pointedAt = sameControl(underPointer());
          const restoreFocus = keepFocusAcross();
          if (outgoing.root && !seenAssetRoots.includes(outgoing.root))
            seenAssetRoots.push(outgoing.root);
          const prior = readApplication().document;
          const sourceAuthored = stageAuthoredStates(source);
          const sourceDescriptors = stageWidgetDescriptors(source, {
            kind: "page",
            revision: target.revision,
          });
          const nextAuthored = new Map(
            [...prior.authored].filter(
              ([id]) => prior.descriptors.get(id)?.document.kind === "thread",
            ),
          );
          for (const [id, value] of sourceAuthored) nextAuthored.set(id, value);
          // An element the revision keeps keeps the descriptor bound to it for its life.
          const descriptors = new Map();
          for (const [id, incoming] of sourceDescriptors) {
            const liveEl = elementById(id, live);
            const priorDescriptor = prior.descriptors.get(id);
            const kept =
              liveEl &&
              plan.keeps(liveEl) &&
              priorDescriptor &&
              priorDescriptor.tag === liveEl.localName
                ? priorDescriptor
                : null;
            descriptors.set(id, kept ?? incoming);
          }
          for (const [id, descriptor] of prior.descriptors)
            if (descriptor.document.kind === "thread") descriptors.set(id, descriptor);
          let restoreCarryScroll = () => {};
          return {
            document: {
              ...prior,
              revision: target.revision,
              stamp: target.version ?? null,
              authored: nextAuthored,
              descriptors,
            },
            draw: Effect.gen(function* () {
              reportRevision(currentIntent);
              if (arriving?.revision === target.revision) {
                const { scope } = arriving;
                arriving = null;
                yield* Scope.close(scope, Exit.void);
              }
              drawDescriptors(sourceDescriptors);
              // The document root's head writes `<html>`'s `lang` and `dir` from the
              // values the revision publishes below (document-root.js), and puts the
              // author's values back each time it writes, so a value a page script set
              // there stands only until then. The head's marker (`HtmlHead.marker`),
              // which delivery writes on every revision and the head rewrites with what
              // it holds, is the head's too, so no revision writes it.
              reviseAttributes(
                document.documentElement,
                outgoing.source.ownerDocument.documentElement,
                doc.documentElement,
                ["lang", "dir", HtmlHead.marker],
              );
              reviseAttributes(document.body, outgoing.source, source);
              setAttrIfChanged(
                document.documentElement,
                "data-lf-layout",
                doc.documentElement.getAttribute("data-lf-layout"),
              );
              show({
                ...outgoing,
                headNodes: activateHead(doc, target, outgoing.headNodes, sheets),
              });
              // The revision holds its region until the root says it has drawn the
              // revision's source (`pageSourceDrawn`). The wait resumes on Effect UI's
              // sync Scheduler, in the task of the root's flush, so `placeAgain` and the
              // restores below put the reader back before that draw paints; Effect's
              // default Scheduler resumes in a later task, and a frame between shows the
              // revised page out of place.
              const release = attachApplicationPresentation("document:revision");
              yield* Effect.gen(function* () {
                registry.set(authoredRootAtom, authoredRootOf(doc.documentElement));
                registry.set(pageSourceAtom, plan.nodes);
                yield* firstReading((get) =>
                  get(pageSourceDrawn.atom) === plan.nodes ? true : null,
                );
                placement.placeAgain();
              }).pipe(Effect.ensuring(Effect.sync(release)));
              restoreSelection();
              restoreCarryScroll = restoreCarry(carry.records, inputs, carry.held);
              currentIntent.handoff(restoreFocus);
              show({ ...shown(), source, root: layerRoot(doc) });
            }).pipe(Effect.onError(() => Effect.sync(() => reportRevision(null)))),
            land: Effect.promise(() =>
              continuity.landContinuity(async () => {
                continuity.releaseHolds();
                documentLayout.settle();
                host.refreshLayout();
                if (currentIntent()) {
                  await continuity.restoreThroughRevision(view, before, currentIntent);
                  reportRevision(null);
                  restoreCarryScroll();
                  const control = underPointer();
                  unseen =
                    control && control !== pointedAt()
                      ? { control, since: performance.now() }
                      : null;
                  await continuity.restoreEditingContinuity(
                    editingContinuity,
                    currentIntent,
                  );
                }
                const widgets = readApplication().effective.widgets;
                const outgoingSource = paintedSource(outgoingNodes, widgets);
                const current = paintedSource(registry.get(pageSourceAtom), widgets);
                for (const block of changedSince(outgoingSource, current).changed)
                  if (!ownRange(block)) backgroundFlash(block);
                notifications.notice("Page updated", {
                  background: true,
                  about: "update",
                });
                notifications.gesture("version");
              }),
            ).pipe(Effect.ensuring(Effect.sync(() => reportRevision(null)))),
          };
        }

        // A changed reload digest requires a fresh document.
        const reloadInto = Effect.sync(() => {
          latestAsked.set(false);
          serverClient.reloadDocument();
        }).pipe(
          // The new document owns the continuation. Keeping this activation pending
          // prevents the old realm from applying state while navigation commits.
          Effect.andThen(Effect.never),
        );

        // Code that reads a file every few seconds looks, until its first turn, like code
        // that read it once. A reload before then would hide that from the next document
        // too, so a file written faster than the code reads it would reload the page on
        // every write.
        const timersHeard = createStateAtom(false);
        yield* Effect.sleep("5 seconds").pipe(
          Effect.andThen(Effect.sync(() => timersHeard.set(true))),
          Effect.forkScoped,
        );
        // Whether a revision changes a data file that this document's code still shows as it
        // was when the page loaded.
        const dataDigests = (source: HTMLElement): Record<string, string> =>
          JSON.parse(
            source.ownerDocument.querySelector<HTMLMetaElement>(
              'meta[name="lf-data-digests"][data-lf-runtime]',
            )?.content ?? "{}",
          );
        const outdated = (source: HTMLElement) => {
          const was = dataDigests(shown().source);
          const now = dataDigests(source);
          const changed = Object.keys({ ...was, ...now }).filter(
            (file) => was[file] !== now[file],
          );
          return changed.length > 0 && readOnlyAtLoad(changed);
        };

        // The move a state asks of the live root, prepared ahead of the commit that
        // makes it: its admission, which answers the install and the revision that
        // leaves this document showing, or null while the move waits. State
        // application judges the answer against that revision before the install edits
        // anything, and adopts it against the revision afterwards, so the document's
        // revision and the state that speaks for it become current in one reading
        // (host/state-application.js).
        // Null where there is nothing to follow — no newer revision, or a document that
        // failed to load, which is reported; the commit's own render then lights the
        // chip as the way to try again. A new package selection arrives here as a
        // revision whose reload_digest changed, since the server answers this tab in its
        // revision's layer (`resolveNamedLayer` in server/serving/page-server.ts).
        // Where a package of that layer was installed or copied anew, this page can't
        // read the answer, and the probe of the document source has it reload
        // (transport/server-client.js, `sourceMovedOn`).
        // Whether the move happens now is asked at the commit: an unresolved delivery
        // holds it, and so does what the user is doing (`engaged`), unless they asked
        // for the latest (`latestAsked`). The hold that keeps it out is the reading
        // `heldBy` names. The page's first answer, applied before the root draws, can name
        // a newer revision than its document, as on Back to one the browser stored. An
        // install changes a drawn page, so that revision waits for the root's first draw.
        const undrawn = Atom.make((get) => get(pageSourceDrawn.atom) === null);
        const prepareActivation = Effect.fn(function* (state: CompletedState) {
          const target = state.active;
          const current = registry.get(runtimeAtoms.revision);
          if (!LIVE_ROOT || !target || current === null || target.revision <= current) {
            registry.set(heldBy, null);
            return null;
          }
          if (registry.get(undrawn)) {
            registry.set(heldBy, undrawn);
            return null;
          }
          // An answer a newer one has overtaken is dropped at the commit, so it says
          // nothing of what the newest revision waits on.
          const admitted =
            (
              engaged: (get: AtomRead) => boolean,
              hands: (get: AtomRead) => boolean,
              install: Effect.Effect<Install>,
            ) =>
            () => {
              const shown = registry.get(runtimeAtoms.revision);
              if (
                shown === null ||
                target.revision <= shown ||
                applicationState.overtaken(state)
              )
                return null;
              const hold = Atom.make(
                (get) =>
                  get(runtimeAtoms.unresolved).length > 0 ||
                  (!get(latestAsked.atom) && (engaged(get) || (hands(get) && "hands"))),
              );
              const holds = registry.get(hold);
              registry.set(heldBy, holds ? hold : null);
              return holds ? null : { revision: target.revision, install };
            };
          const reloads = (early: (get: AtomRead) => boolean = () => false) =>
            admitted(
              (get) =>
                host.midComposition(get) ||
                (typesText(focused(get)) && get(documentHoldsKeysAtom)),
              (get) => pressHeld(get) || handsBusy(get) || early(get),
              reloadInto,
            );
          if (!servedReloadDigest || target.reload_digest !== servedReloadDigest)
            return reloads();
          const superseded = () => (arriving?.revision ?? 0) > target.revision;
          if (superseded()) return null;
          const exit = yield* Fiber.await(yield* revisionSource(target));
          if (Exit.isFailure(exit)) {
            if (superseded()) return null;
            serverClient.reportPageError(
              Cause.squash(exit.cause),
              `revision ${target.revision} failed to load`,
            );
            // An answer a newer one has overtaken says nothing of what the newest
            // revision waits on, nor of what the user asked for it.
            if (applicationState.overtaken(state)) return null;
            latestAsked.set(false);
            // The load goes again as the clock next ticks, or as the user asks for the
            // latest.
            const failedAt = registry.get(Clock.atom);
            registry.set(
              heldBy,
              Atom.make(
                (get) => get(Clock.atom) === failedAt && !get(latestAsked.atom),
              ),
            );
            return null;
          }
          const loaded = exit.value;
          const { source, nodes } = loaded;
          // Admission and install run in one serialized step (host/state-application.js,
          // `settle`), so the plan made as admission is asked is the one the
          // install draws.
          return () => {
            if (superseded()) return null;
            if (outdated(source)) return reloads((get) => !get(timersHeard.atom))();
            const plan = planRevision(registry.get(pageSourceAtom), nodes, {
              held: shown().root,
              arriving: layerRoot(source.ownerDocument),
              pageRoot: PAGE_ROOT,
              priorRoots: seenAssetRoots,
            });
            return admitted(
              (get) => host.midComposition(get, plan.intact),
              handsUnderWay,
              Effect.sync(() => activateRevision(loaded, target, plan)),
            )();
          };
        });

        // A revision a hold keeps out installs as the hold ends: the page reads and
        // applies its state again, whose admission reads the candidate's hold afresh
        // (`admitted`). The state is a fresh answer, since adopting one sets the page's
        // clock by it (host/state-application.js), and the answer in hand is as old as
        // the hold. The hold is read as each move of it is delivered, once the script
        // that moved it has ended, so focus a script passes through on its way to
        // another editor ends none (dom/focus.js, `onLocationChange`).
        const rereads = Atom.toStream(heldBy).pipe(
          Stream.switchMap((hold) =>
            hold === null
              ? Stream.empty
              : Atom.toStream(hold).pipe(
                  Stream.filter(() => !registry.get(hold)),
                  Stream.take(1),
                ),
          ),
          Stream.as(undefined),
          Stream.provideService(AtomRegistry.AtomRegistry, registry),
        );

        return {
          prepareActivation,
          rereads,
          installArrival: continuity.installArrival,
          captureView: continuity.captureView,
          captureControls: () =>
            continuity.departing(pageState(pageDocument(), shown().source, inputs)),
          showComparison,
          endComparison,
          pressComparison,
          showLatest,
          showVersion,
        };
      }),
    );
}
