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
 * `comparisonBaseAtom` names the current base. `comparisonChanges(get, owner)` selects the
 * changes inside `owner` from the same comparison reading. Its signal advances after
 * the marked DOM and comparison selection have changed together; a pending picker
 * choice stays separate from that committed reading. The base asked for has two
 * writers: the user's ask (`showComparison`, `endComparison`) and a load that fails,
 * which ends the comparison. A revision leaves the comparison standing: the comparison
 * reads the page again once the root has drawn the revision, and its marks stand until
 * the new reading replaces them.
 *
 * Executable identity (`executableIdentity` in server/source/revisions.ts) selects the
 * install. An unchanged package selection, page declarations, module graph and script
 * elements permit an in-place revision, which Leaf's root draws; changed executable
 * inputs require a fresh document. Prose, styles, and media can change without
 * reloading.
 *
 * A revision waits while the user moves the pointer or presses (`handsUnderWay`), which
 * the panel says nothing of since the wait ends by itself, and while they are
 * mid-gesture in what it would replace: an active native editor, or a selected passage
 * or open comment whose complete authored anchor scope it changes
 * (annotations/composing/engagement.js, `midComposition`). What it would replace is
 * read from the plan its install draws (records/leaf-root.js, `planRevision`). A fresh
 * document also waits while the user types, or has only just stopped using the page
 * (`dom/focus.js`, `midUse`). Runtime chrome stands through a revision and follows its
 * own editor continuation. Unresolved delivery holds either install. Each candidate's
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
  Atom,
  AtomRegistry,
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  HtmlHead,
  Layer,
  Scheduler,
  Scope,
  Stream,
} from "/vendor/effect-ui.js";
import { documentRuntime, syncScheduler } from "../base/effect-runtime.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { holdRendering } from "../base/rendering.js";
import { createStateAtom, readAtom, type AtomRead } from "../base/state-atom.js";
import { drawnFrom } from "../base/ui-marks.js";
import { orderChildren } from "../dom/dom-children.js";
import { focused, midUse } from "../dom/focus.js";
import { typesText } from "../dom/focus-targets.js";
import { claimReleaseClick, onPress, pressHeld } from "../dom/press.js";
import { handsBusy } from "../dom/user-inputs.js";
import { backgroundFlash } from "../dom/motion.js";
import { PageModes, type PageMode, type PageModesService } from "../dom/page-modes.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { UserInputs } from "../dom/user-inputs.js";
import { registered } from "../lib/effect-helpers.js";
import { keeps } from "../lib/keeps.js";
import { counted } from "../lib/words.js";
import { extractExecutableScripts } from "../readings/authored-tree.js";
import {
  authoredRootAtom,
  authoredRootOf,
  pageSourceAtom,
  pageSourceDrawn,
  sealed,
  sourceParentsOf,
  type SourceElement,
  type SourceNode,
} from "../state/page-source.js";
import { readPageSourceIndex, sourceNodeById } from "../state/widget-output.js";
import { settleDocumentLayout } from "../readings/content-layout.js";
import { elementById, leafSurface, pageDocument } from "../readings/passages.js";
import { recentPlaceInput, underPointer } from "../readings/user-place.js";
import { captureCarry, pageState, restoreCarry } from "../records/carry.js";
import { keepSelectionAcross, reloadAt } from "../records/history.js";
import {
  buildPageSource,
  planRevision,
  type RevisionPlan,
} from "../records/leaf-root.js";
import { stageAuthoredStates } from "../records/projection/authored.js";
import { placeAgain } from "../records/thread/anchor-placement.js";
import {
  drawDescriptors,
  stageWidgetDescriptors,
} from "../records/widget-descriptors.js";
import { warmWidgetModules } from "../records/widget-loader.js";
import {
  LIVE_ROOT,
  PAGE_ROOT,
  layerRoot,
  pageUrl,
  runtime,
  runtimeAtoms,
} from "../state/context.js";
import { Clock } from "../state/clock.js";
import { servedExecutable } from "../state/document-identity.js";
import { runtimeRootState } from "../state/root-state.js";
import {
  applicationState,
  attachApplicationPresentation,
  readApplication,
} from "../state/semantic-state.js";
import { Errors } from "../transport/errors.js";
import { pageFetch } from "../transport/http.js";
import {
  ServerClient,
  type CompletedState,
  type ServerClientService,
} from "../transport/server-client.js";
import { Notifications } from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import {
  VersionLoadError,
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
import type {
  BaseRevision,
  Change,
  ComparisonBase,
  ComparisonWords,
} from "./version-comparison.js";
import { createVersionContinuity } from "./version-continuity.js";
import type { ServedRevision } from "../../types/contract.js";

export type { Change };

const PRIVATE_REVISION_PARAM = "_leaf-revision";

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
  const source = inert.body;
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

const SOURCE_TEMPLATE_OPEN =
  /<template\b[^>]*\bid=(?:"lf-source"|'lf-source'|lf-source(?=[\s/>]))[^>]*>/i;

function rawSourceTemplate(html: string): string | null {
  const open = SOURCE_TEMPLATE_OPEN.exec(html);
  if (!open) return null;
  return html.slice(open.index + open[0].length, html.lastIndexOf("</template>"));
}

/** Fetch an inert revision/comparison document, unwrapping `<template id="lf-source">`
 *  through a live-document `<template>` so `<noscript>` stays text, declarative shadow
 *  templates (including `shadowrootmode="closed"`) stay readable as `<template>` children,
 *  `<pre>`/`<textarea>` keep leading newlines (parsed once), and no scripts or custom
 *  elements run. `url` is the address state gives the revision or version, below the
 *  page's root. */
async function authoredDocument(url: string, signal?: AbortSignal) {
  const response = await pageFetch(
    pageUrl(url.slice(1)),
    signal ? { signal } : undefined,
  );
  if (!response.ok) throw new Error(`${url} not loaded (${response.status})`);
  const html = await response.text();
  const parsed = new DOMParser().parseFromString(html, "text/html");
  if (!parsed.body) throw new Error(`${url} holds no authored document`);
  const tpl = parsed.body.querySelector<HTMLTemplateElement>(
    ":scope > template#lf-source",
  );
  if (tpl) {
    const raw = rawSourceTemplate(html) ?? tpl.innerHTML;
    const parser = document.createElement("template");
    parser.innerHTML = raw;
    const holder = parsed.createElement("body");
    holder.append(parsed.importNode(parser.content, true));
    for (const { name, value } of parsed.body.attributes)
      holder.setAttribute(name, value);
    parsed.body.replaceWith(holder);
  }
  return parsed;
}

type ShownRevision = Readonly<{
  source: HTMLElement;
  headNodes: ReadonlySet<Element>;
  root: string | null;
}>;

/** The revision showing, as its author wrote it: `<body>` in a document of its own whose
 *  `<html>` and head are that revision's too (`source`), the head's nodes it brought
 *  (`headNodes`), and the delivery root removed when comparing it with the next (`root`).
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
 *  Leaf's elements stay undrawn there. */
export function authoredPage(get: AtomRead): Document {
  const page = get(shownRevision)!.source.ownerDocument.cloneNode(true) as Document;
  for (const script of page.querySelectorAll(
    'script[data-lf-runtime]:not([type="importmap"])',
  ))
    script.remove();
  const first = page.createElement("script");
  first.textContent = `(${storeApart})()`;
  page.head.prepend(first);
  return page;
}

const authoredDocumentEffect = (
  url: string,
): Effect.Effect<Document, VersionLoadError> =>
  Effect.tryPromise({
    try: (signal) => authoredDocument(url, signal),
    catch: (cause) => new VersionLoadError({ message: `${url} not loaded`, cause }),
  });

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
    keeps(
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
    if (value !== prior.getAttribute(name)) keeps(target, name, value);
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
    keeps(sheet, "media", node.getAttribute("media"));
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

// The version the user last saw, or the draft they left where no version is that old, as
// their arrival found it (host/since-seen.js).
const lastSeen = createStateAtom<BaseRevision | null>(null);
export const lastSeenAtom = lastSeen.atom;
export const sawLast = (base: BaseRevision | null) => {
  lastSeen.set(base);
};
// A row of Versions older than the one shown, by its revision.
const listed = (revision: number) =>
  [...runtime.versions, lastSeen.peek()].find((entry) => entry?.revision === revision);

/** The one token that names a revision shown: its version, or Draft where none is
 *  stamped (version-picker.js says why the picker's closed control holds to it). */
export const versionToken = (currentStamp: number | null) =>
  currentStamp === null ? "Draft" : `v${currentStamp}`;

// ---------- live comparison state ----------
// The comparison's reading on the page (`diffWith`): the blocks it marks; the marked
// blocks the base held an element of the same id for (`paired`), each with where that
// element stood among the base's blocks, or null where it is not one of them; and what
// each marked block said in the base version and says in this revision's source
// (`words`). The marks say a block changed; the words say what it changed from, on its
// change's card, so learning it costs no travel to the other version and back.
//
// Identity across revisions is the id — the fact threads and reading position already
// ride, and the same lookup the state half of `diffWith` resolves its units by. A block
// with no id names nothing in the base document, so it holds earlier words only where it
// keeps most of those of the block it replaced (`pairByWords`), and that block otherwise
// reads as taken out. An opaque widget holds how its source differs, since what the user
// reads there is its module's rendering, which the comparison can't draw as it was.
type Committed = Pick<ReturnType<typeof diffWith>, "marked" | "paired" | "words">;
const NOTHING_COMMITTED: Committed = Object.freeze({
  marked: new Set<Element>(),
  paired: new Map<Element, number | null>(),
  words: new Map<Element, ComparisonWords>(),
});
// The comparison: off, loading the base the user asked for, or showing it, with its
// changes, the change whose card stands open and its reading on the page. Every
// rendering of the pair — the picker's word and paint, each row's press, the rail down
// the span — comes from the immutable picker model and is read back by nothing. The
// comparison owns the marked identities; the CSS marks are only their rendering.
type ComparisonState =
  | Readonly<{ phase: "off" }>
  | Readonly<{ phase: "loading"; base: ComparisonBase }>
  | Readonly<{
      phase: "showing";
      base: ComparisonBase;
      changes: readonly Change[];
      opened: Change | null;
      reading: Committed;
    }>;
const NO_CHANGES: readonly Change[] = Object.freeze([]);
const OFF: ComparisonState = Object.freeze({ phase: "off" });
const comparisonState = createStateAtom<ComparisonState>(OFF);
const shownReading = (state: ComparisonState) =>
  state.phase === "showing" ? state.reading : NOTHING_COMMITTED;
/** What the comparison has selected, which the picker shows lit (version-picker.js): the
 *  base asked for or standing, and whether its marks are on. */
export type ComparisonSelection = Readonly<{
  base: ComparisonBase | null;
  on: boolean;
}>;
export const comparisonSelectionAtom: Atom.Atom<ComparisonSelection> = Atom.make(
  (get) => {
    const state = get(comparisonState.atom);
    return Object.freeze({
      base: state.phase === "off" ? null : state.base,
      on: state.phase === "showing",
    });
  },
);
export const selectedBaseAtom: Atom.Atom<ComparisonBase | null> = Atom.make(
  (get) => get(comparisonSelectionAtom).base,
);
export const comparisonBaseAtom: Atom.Atom<ComparisonBase | null> = Atom.make((get) => {
  const state = get(comparisonState.atom);
  return state.phase === "showing" ? state.base : null;
});
export const comparisonChangesAtom: Atom.Atom<readonly Change[]> = Atom.make((get) => {
  const state = get(comparisonState.atom);
  return state.phase === "showing" ? state.changes : NO_CHANGES;
});
export const openedChangeAtom: Atom.Atom<Change | null> = Atom.make((get) => {
  const state = get(comparisonState.atom);
  return state.phase === "showing" ? state.opened : null;
});
// The comparison being loaded, from its fetches to its marks: a reading of the base the
// user asked for (`selectedBaseAtom`) and of the page as the root has drawn it
// (`pageSourceDrawn`), mounted for as long as `Versions` stands, with the services its
// Layer acquired. A press that names a base, or a revision the root draws, reads it
// again, and the read before it is interrupted, which aborts its fetches and lets go of
// its rendering hold. A comparison standing keeps its marks until the new reading
// replaces them (`compare`). A load that fails ends the comparison, so no later revision
// reads it again. It is an effect atom rather than an `Atom.fn`, since an `Atom.fn` runs
// again only when written, never when an atom it reads through `get` changes, so a
// revision could not read it again.
const comparisonLoad = ({
  modes,
  notifications,
  errors,
  serverClient,
}: {
  modes: PageModesService;
  notifications: Context.Service.Shape<typeof Notifications>;
  errors: Context.Service.Shape<typeof Errors>;
  serverClient: ServerClientService;
}) =>
  Atom.make((get) => {
    const base = get(selectedBaseAtom);
    const drawn = get(pageSourceDrawn.atom);
    if (!base || !drawn) return Effect.void;
    const failed = (report?: () => void) =>
      Effect.sync(() => {
        modes.leave("changes");
        report?.();
      });
    return Effect.scoped(
      Effect.gen(function* () {
        yield* Effect.acquireRelease(
          Effect.sync(() => holdRendering()),
          (hold, exit) =>
            Effect.sync(() => hold(Exit.isSuccess(exit) ? "settle" : "cancel")),
        );
        const loaded = yield* loadBase(base, authoredDocumentEffect);
        const diff = diffWith(
          loaded.doc,
          loaded.baseAuthored,
          loaded.baseDocument,
          drawn,
        );
        // The card the user had open stays open on the same change as now read.
        const current = comparisonState.peek();
        const key =
          current.phase === "showing" && current.opened && changeKey(current.opened);
        compare({
          phase: "showing",
          base,
          changes: diff.changes,
          opened: diff.changes.find((change) => changeKey(change) === key) ?? null,
          reading: { marked: diff.marked, paired: diff.paired, words: diff.words },
        });
        return diff.changes.length;
      }),
    ).pipe(
      Effect.provideService(ServerClient, serverClient),
      Effect.tap((n) =>
        Effect.sync(() => {
          // A notice about the comparison, which the page field's standing words say as it
          // starts ("5 changes since v2", panel/field.ts, `standing`), so it shows where
          // they don't, as on the folded icon, and while this comparison stands.
          notifications.notice(
            n
              ? `${counted(n, "change")} since ${base.name}`
              : `No changes since ${base.name}`,
            { about: "comparison", stands: (get) => get(comparisonBaseAtom) === base },
          );
        }),
      ),
      Effect.asVoid,
      Effect.catch(() => failed(() => errors.raiseError(`${base.name} not loaded`))),
      // The atom runs its effect without the document's Layer, so the report brings it,
      // and with it the logger that tells the agent (base/effect-runtime.js). The report
      // comes first, since ending the comparison reads this atom again, which interrupts
      // this effect.
      Effect.tapDefect((defect) =>
        Effect.logError("Version comparison failed", Cause.die(defect)).pipe(
          Effect.provide(documentRuntime.layer),
          Effect.andThen(failed()),
        ),
      ),
    );
  });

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
export function changeAccount(change: Change) {
  const { paired, words } = shownReading(comparisonState.peek());
  return formatChangeAccount(change, paired, words);
}

/** What a change's words and card say of the comparison: the version the page is
 * compared with, the change whose card stands open, and the stamp of the revision
 * shown, as a reader through `get` reads them (`comparingWith`), or as a reading that
 * holds them passes them (features/annotation-inventory.js, `inventoryReading`). */
export type Comparing = Readonly<{
  base: ComparisonBase | null;
  opened: Change | null;
  stamp: number | null;
}>;
export const comparingWith = (get: AtomRead): Comparing => ({
  base: get(comparisonBaseAtom),
  opened: get(openedChangeAtom),
  stamp: get(runtimeAtoms.currentStamp),
});

/** What a change did and since which version: "1 paragraph removed since v1". */
export const changeSince = (change: Change, { base }: Comparing) =>
  `${changeAccount(change)}${base ? ` since ${base.name}` : ""}`;

/** What a change's card reads, or null where it has nothing to show. */
export function changeRedline(change: Change, { base, stamp }: Comparing) {
  if (!base) return null;
  const { paired, words } = shownReading(comparisonState.peek());
  return buildChangeRedline(change, base, versionToken(stamp), paired, words);
}

/** The card the change's margin entry discloses, or null where it has nothing to show. */
export const changeCard = (change: Change, { base, opened, stamp }: Comparing) =>
  base && hasChangeWords(change, shownReading(comparisonState.peek()).words)
    ? {
        id: CHANGE_CARD,
        open: opened === change,
        offer: `${base.name} → ${versionToken(stamp)}`,
      }
    : null;

// The id of the one card, which the margin entry controls.
export const CHANGE_CARD = "lf-change-card";

/** Open the change's card, or close it where it stands open: the press, and the sentence
 * to say about it. Opening one card closes any other. */
export function toggleChangeCard(change: Change) {
  const current = comparisonState.peek();
  if (current.phase !== "showing" || !changeCard(change, comparingWith(readAtom)))
    return null;
  const opened = current.opened === change ? null : change;
  compare({ ...current, opened });
  return opened ? "Change shown" : "Change hidden";
}

export function closeChangeCard() {
  const current = comparisonState.peek();
  if (current.phase !== "showing" || !current.opened) return;
  compare({ ...current, opened: null });
}

// The comparison's one writer: its marks go on the page in place of the ones it stood
// on, so a block that stays marked across a revision is written once, and the state is
// published once they have settled.
function compare(next: ComparisonState) {
  const prior = shownReading(comparisonState.peek()).marked;
  const { marked } = shownReading(next);
  for (const block of prior)
    if (!marked.has(block)) keeps(block, RUNTIME_PAINT_ATTRIBUTE.insBlock, null);
  for (const block of marked) keeps(block, RUNTIME_PAINT_ATTRIBUTE.insBlock, "");
  comparisonState.set(Object.freeze(next));
}

// The one way a comparison starts, from a row's Compare or from the return notice's Show
// changes (host/since-seen.js). It states a base rather than toggling
// one — the toggle is each press's own reading of it. Everything touching the live page
// happens in one synchronous stretch after `loadBase`: presses can ask for a comparison
// faster than one arrives, and interrupting the prior fiber aborts its fetches and cancels
// its rendering hold immediately.
const changesMode: PageMode = {
  id: "changes",
  ended: () => compare(OFF),
};
export function showComparison(base: ComparisonBase) {
  // Claim the shared page-mode slot before starting the comparison so any other page
  // mode exits and open views yield (`dom/page-modes.js`).
  getService(PageModes).enter(changesMode);
  // Selection is immediate even though its result needs two documents. Clear the prior
  // marks, move the menu's checked state to the requested base, and expose the wait as
  // busy. A fast walk then never leaves the last completed base highlighted under focus
  // on a different row. One presentation says both, so the picker never passes through
  // an unlit state it is about to leave.
  compare({ phase: "loading", base });
}

/** How many changes a comparison with `base` would mark, read without marking any, for
 * the revision being read when the count is in. */
export function changesSince(base: ComparisonBase) {
  return Effect.gen(function* () {
    while (true) {
      const revision = runtime.currentRevision;
      const loaded = yield* loadBase(base, authoredDocumentEffect);
      if (runtime.currentRevision === revision)
        return diffWith(
          loaded.doc,
          loaded.baseAuthored,
          loaded.baseDocument,
          yield* Atom.get(pageSourceAtom),
        ).changes.length;
    }
  });
}

// A press that ends a comparison says so, as `g H` does when it hides annotations, so a
// screen reader hears the marks go rather than keeping the comparison's count; the page
// field's standing words go with it, so it shows where they don't.
export const endComparison = ({ spoken = true }: { spoken?: boolean } = {}) => {
  if (comparisonState.peek().phase === "off") return;
  getService(PageModes).leave("changes");
  if (spoken)
    getService(Notifications).notice("Changes hidden", {
      about: "comparison",
      stands: (get) => !get(comparisonBaseAtom),
    });
};

// A press names one listed revision, so pressing the current one again is the way off
// it: Compare is a toggle where it is lit and a switch of base where it isn't. Versions
// opens on its version, so `g V v` is the keyboard's way off, from whichever base.
export const pressComparison = (revision: number) => {
  const entry = listed(revision);
  if (!entry) return;
  return readAtom(selectedBaseAtom)?.revision === entry.revision
    ? endComparison()
    : showComparison(revisionBase(entry));
};

const underSource = (
  node: SourceElement | null,
  ancestor: SourceElement,
  parents: ReadonlyMap<SourceElement, SourceElement>,
  strict: boolean,
): boolean => {
  for (let cur = strict ? node && parents.get(node) : node; cur; cur = parents.get(cur))
    if (cur === ancestor) return true;
  return false;
};

/** The changes the comparison marks (`changeRuns`), in page order; under `owner` (an
 *  element id string or `SourceElement`), each change with blocks inside it, read
 *  through `get`. */
export function comparisonChanges(
  get: AtomRead,
  owner: string | SourceElement | null = null,
): readonly Change[] {
  const changes = get(comparisonChangesAtom);
  if (!owner || !changes.length) return changes;
  const src =
    typeof owner === "string"
      ? (sourceNodeById(get, owner) as SourceElement | undefined)
      : owner;
  if (!src) return [];
  const parents = sourceParentsOf(readPageSourceIndex(get));
  const hasNode = (el: Element) => underSource(drawnFrom(el), src, parents, true);
  return changes.flatMap((change) => {
    if (!change.blocks.length) {
      const holder = gapHolder(change);
      return underSource(holder ? drawnFrom(holder) : null, src, parents, false)
        ? [change]
        : [];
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

/** Show the live latest revision: on the live page, install it over what the user is
 *  doing; from a pinned one, go to the live page. */
export function showLatest() {
  if (!runtime.active) return;
  if (!LIVE_ROOT) location.href = PAGE_ROOT ?? "/";
  // A reload onto a new Leaf that waits for the user brings the latest page with it.
  else if (!getService(ServerClient).takeReload() && !runtime.showsActive)
    latestAsked.set(true);
}

// A stamped version is historical and always pins. The active working document owns
// the live root, whether or not that revision has already received a stamp.
function goVersion(revision: number) {
  const target = listed(revision);
  if (!target) return;
  const url = new URL(pageUrl(target.url.slice(1)));
  url.searchParams.set("pin", "");
  location.href = url.href;
}

/** Show the version a Versions row names: the one shown ends any comparison, the live
 *  latest installs or opens, and any other opens pinned. */
export function showVersion(
  entry: Readonly<{ revision: number; current: boolean; active: boolean }>,
) {
  if (entry.current) {
    endComparison();
    if (entry.active && !LIVE_ROOT) showLatest();
  } else if (entry.active) showLatest();
  else goVersion(entry.revision);
}

// ---------- live revisions ----------

/** What a revision asks of the chrome above this module, which the root provides
 *  (application.js): whether the user is mid-gesture in what an install would replace
 *  (annotations/composing/engagement.js, `midComposition`), laying the floating chrome
 *  out again once a revision has drawn (annotations/page-geometry.js), and the page
 *  question the user works in, to return them to where a revision replaced the control
 *  they held (records/questions/view.js). The open thread and the reply in it are the
 *  thread opening's, which outlives the revision (records/thread/destination.js). */
export type RevisionHostService = Readonly<{
  midComposition: (
    get: AtomRead,
    intact?: (node: Element | null | undefined) => boolean,
  ) => boolean;
  refreshLayout: () => unknown;
  captureQuestionCurrentLocation: () => string | null;
  restoreQuestionCurrentLocation: (currentLocation: string | null) => void;
}>;
export class RevisionHost extends Context.Service<RevisionHost, RevisionHostService>()(
  "leaf/RevisionHost",
) {}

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

// The newest revision's document and its body as Source, loaded and walked once however
// often its admission is asked, until it draws or fails to load.
type RevisionSource = Readonly<{
  doc: Document;
  nodes: readonly SourceNode[];
  sheets: ReadonlyMap<Element, HTMLLinkElement>;
}>;

// A revision's install, answered by its admission: the document capture adoption takes
// on, the draw that follows adoption, and the landing after it
// (host/state-application.js).
type Install = Readonly<{
  document: ReturnType<typeof readApplication>["document"];
  draw: Effect.Effect<void>;
  land: () => Promise<void>;
}>;

/** The answer a state's admission gives at the commit: the revision an install leaves
 *  showing and the install, or null while the move waits. */
export type Admission = () => Readonly<{
  revision: number;
  install: () => Install | Promise<never>;
}> | null;

export type VersionsService = Readonly<{
  /** The move a state asks of the live root, prepared ahead of the commit that makes it,
   *  or null where there is none to follow. */
  prepareActivation: (state: CompletedState) => Effect.Effect<Admission | null>;
  /** Each time the page should read its state again for a revision waiting to install:
   *  its hold has ended, or the user asked for the latest over it. */
  rereads: Stream.Stream<void>;
  installArrival: ReturnType<typeof createVersionContinuity>["installArrival"];
  /** Where the user stands, as a departure records it (records/history.js). */
  captureView: ReturnType<typeof createVersionContinuity>["captureView"];
  /** What a departure carries of the page's controls (records/history.js). */
  captureControls: () => ReturnType<
    ReturnType<typeof createVersionContinuity>["departing"]
  >;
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
  static readonly layer = (initialDocument: InitialDocument) =>
    Layer.effect(
      Versions,
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        const host = yield* RevisionHost;
        const notifications = yield* Notifications;
        const serverClient = yield* ServerClient;
        const { edited } = yield* UserInputs;
        const continuity = createVersionContinuity({
          host,
          serverClient,
          edited,
          signal: yield* Effect.abortSignal,
        });
        yield* Atom.mount(
          comparisonLoad({
            modes: yield* PageModes,
            notifications,
            errors: yield* Errors,
            serverClient,
          }),
        );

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
          source: Fiber.Fiber<RevisionSource>;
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
          const doc = yield* Effect.promise((signal) => authoredDocument(url, signal));
          const source = pageDocument(doc);
          const nodes = buildPageSource(source);
          const held = [...shown().headNodes];
          const links = [...doc.head.querySelectorAll<HTMLLinkElement>(PAGE_SHEET)];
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
          return { doc, nodes, sheets: new Map(sheets) };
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
          { doc, sheets }: RevisionSource,
          target: ServedRevision,
          plan: RevisionPlan,
        ): Install {
          latestAsked.set(false);
          const currentIntent = retainUserIntent();
          const view = continuity.captureView();
          const editingContinuity = continuity.captureEditingContinuity();
          const live = pageDocument();
          const outgoing = shown();
          const outgoingNodes = registry.get(pageSourceAtom);
          const source = pageDocument(doc);
          const carry = captureCarry(live, outgoing.source);
          const restoreSelection = keepSelectionAcross();
          const pointedAt = underPointer();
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
              keeps(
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
                yield* Atom.toStream(pageSourceDrawn.atom).pipe(
                  Stream.filter((drawn) => drawn === plan.nodes),
                  Stream.runHead,
                );
                placeAgain();
              }).pipe(
                Effect.ensuring(Effect.sync(release)),
                Effect.provideService(Scheduler.Scheduler, syncScheduler),
                Effect.provideService(AtomRegistry.AtomRegistry, registry),
              );
              restoreSelection();
              restoreCarryScroll = restoreCarry(
                carry.records,
                carry.held,
                currentIntent.handoff,
              );
              show({ ...shown(), source, root: layerRoot(doc) });
            }),
            land: () =>
              continuity.landContinuity(async () => {
                continuity.releaseHolds();
                settleDocumentLayout();
                host.refreshLayout();
                if (currentIntent()) {
                  continuity.restoreView(view, currentIntent);
                  restoreCarryScroll();
                  const control = underPointer();
                  unseen =
                    control && control !== pointedAt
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
          };
        }

        // Changed executable identity requires a fresh document.
        const reloadInto = (target: ServedRevision) => {
          latestAsked.set(false);
          const marked = new URL(location.href);
          marked.searchParams.set(PRIVATE_REVISION_PARAM, String(target.revision));
          reloadAt(marked);
          // The new document owns the continuation. Keeping this activation pending
          // prevents the old realm from applying state while navigation commits.
          return new Promise<never>(() => {});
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
        // revision whose executable changed, since the server answers this tab in its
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
          if (
            !LIVE_ROOT ||
            !target ||
            runtime.currentRevision === null ||
            target.revision <= runtime.currentRevision
          ) {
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
            <T>(
              engaged: (get: AtomRead) => boolean,
              hands: (get: AtomRead) => boolean,
              install: () => T,
            ) =>
            () => {
              if (
                runtime.currentRevision === null ||
                target.revision <= runtime.currentRevision ||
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
          if (!servedExecutable || target.executable !== servedExecutable)
            return admitted(
              (get) => host.midComposition(get) || typesText(focused(get)),
              midUse,
              () => reloadInto(target),
            );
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
          const { doc, nodes } = loaded;
          // Admission and install run in one serialized step (host/state-application.js,
          // `runSerialized`), so the plan made as admission is asked is the one the
          // install draws.
          return () => {
            if (superseded()) return null;
            const plan = planRevision(registry.get(pageSourceAtom), nodes, {
              held: shown().root,
              arriving: layerRoot(doc),
              pageRoot: PAGE_ROOT,
              priorRoots: seenAssetRoots,
            });
            return admitted(
              (get) => host.midComposition(get, plan.intact),
              handsUnderWay,
              () => activateRevision(loaded, target, plan),
            )();
          };
        });

        // A revision a hold keeps out installs as the hold ends: the page reads and
        // applies its state again, whose admission reads the candidate's hold afresh
        // (`admitted`). The state is a fresh answer, since adopting one sets the page's
        // clock by it (host/state-application.js), and the answer in hand is as old as
        // the hold. The hold is read as each move of it is delivered, once the script
        // that moved it has ended, so focus a script passes through on its way to
        // another editor ends none (dom/focus.js, `onCurrentLocation`).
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
            continuity.departing(pageState(pageDocument(), shown().source)),
        };
      }),
    );
}
