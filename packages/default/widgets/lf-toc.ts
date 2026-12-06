/* lf-toc: navigation derived from the headings the page already says, drawn by an Effect
 * UI component (runtime/effect-widget.js).
 *
 * Single-tree Effect UI:
 * - `TocOutline` reads headings purely from `readPageSource(get)` (locating the enclosing
 *   view member or `<main>` `SourceElement`) and computes per-section On Me, thread, and
 *   comparison-change marks via `sourceSectionMarks` without mutating heading `id`s (W2).
 * - Sections with an authored `id` render native fragment links (`href="#id"`). Sections
 *   without an authored `id` scroll directly to their resolved DOM destination by section
 *   index via the `ScrollToSection` Command.
 * - Fold persistence uses `Kept` (`kept: ["fold"]`) instead of `Members`.
 * - Compact map sizing (`data-lf-compact`) is written onto the inner `.lf-toc-nav` wrapper
 *   rather than the host `<lf-toc>` element. */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  comparisonChanges,
  focusDestination,
  landingInsets,
  named,
  nameOf,
  readAtom,
  readObligations,
  readPageSource,
  scrollerFor,
  scrollIntoView,
  titledElement,
} from "/runtime/widget-api.js";
import { readThreads } from "/runtime/threads.js";
import {
  defineWidget,
  Kept,
  sourceText,
  widgetProps,
  type SourceElement,
  type SourceNode,
} from "/runtime/effect-widget.js";
import { cancelRender, nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { atLayoutPrecision, keeps, layoutPx } from "/runtime/lib/keeps.js";
import { closestAcross } from "/runtime/lib/shadow-tree.js";
import { labelWords } from "/runtime/lib/words.js";
import {
  createSearchCountsFamily,
  EMPTY_SEARCH_COUNTS,
  makeSearchIndex,
  type SearchCountsState,
} from "./search-counts.js";
import {
  createSectionSearchMatcher,
  marksWords,
  sourceSectionMarks,
  type SourceMarkedSection,
} from "./toc-marks.js";

type Marks = { threads: number; onMe: number; changes: number };
type StandingMarks = Marks & { matches: number; activeMatch: boolean };

type SourceSection = SourceMarkedSection & {
  readonly key: string;
  readonly label: string;
  readonly href: string | null;
  readonly depth: number;
};

type Row = Readonly<{
  key: string;
  label: string;
  href: string | null;
  depth: number;
  marks: Marks;
}>;

type DomSection = Readonly<{
  heading: Element | null;
  destination: Element;
  depth: number;
}>;

// The lens is never shorter than this, or than 1.2% of the map, so it stays in sight.
const LENS_FLOOR = 14;
const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6";
const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const VIEW_HOSTS = new Set(["lf-tabs", "lf-parts", "lf-deck"]);
const VIEW_MEMBER = "[data-lf-views] > *, [data-lf-views] [data-lf-authored] > *";
const NO_MARKS: Marks = Object.freeze({ threads: 0, onMe: 0, changes: 0 });
const NO_STANDING_MARKS: StandingMarks = {
  threads: 0,
  onMe: 0,
  changes: 0,
  matches: 0,
  activeMatch: false,
};

// ---------------------------------------------------------------------------
// Pure Source outline (zero DOM mutations, zero lent heading ids)
// ---------------------------------------------------------------------------

const hasClass = (node: SourceElement, name: string): boolean => {
  const cls = node.attrs.class;
  return Boolean(cls && cls.split(/\s+/).includes(name));
};

const authoredId = (node: SourceElement): string | null => {
  const id = node.attrs.id;
  return id && !id.startsWith("lf-") ? id : null;
};

const sourceLevel = (node: SourceElement): number => Number(node.tag.slice(1));

// Authored heading words excluding inert templates, generated chrome, and popovers.
function sourceNamedText(node: SourceNode): string {
  const raw = collectNamed(node);
  return labelWords(raw);
}

function collectNamed(node: SourceNode): string {
  if (typeof node === "string") return node;
  if (
    node.tag === "template" ||
    node.tag === "script" ||
    node.tag === "style" ||
    Object.hasOwn(node.attrs, "popover") ||
    Object.hasOwn(node.attrs, "data-lf-gen") ||
    hasClass(node, "lf-ui") ||
    hasClass(node, "lf-chrome")
  )
    return "";
  if (node.markup !== undefined) return sourceText(node);
  return node.children.map(collectNamed).join("");
}

const isFirstNonBlankChild = (
  parent: SourceElement,
  target: SourceElement,
): boolean => {
  for (const child of parent.children) {
    if (typeof child === "string") {
      if (child.trim()) return false;
      continue;
    }
    if (hasClass(child, "lf-ui") || Object.hasOwn(child.attrs, "data-lf-gen")) continue;
    return child === target;
  }
  return false;
};

// Mirror `addressable-names.ts`'s `titledElement` + `destinationFor` over `Source`:
// outermost authored-id element from `hgroup ?? heading` up to the `section`/`article`
// it opens, strictly inside `scope`. Never invents or mutates an `id`.
function sourceDestinationFor(
  scope: SourceElement,
  path: readonly SourceElement[],
): SourceElement {
  const heading = path.at(-1)!;
  const parent = path.length >= 2 ? path.at(-2)! : null;
  let baseIndex = path.length - 1;
  if (parent && parent.tag === "hgroup") {
    const firstHeading = parent.children.find(
      (child): child is SourceElement =>
        typeof child !== "string" && HEADING_TAGS.has(child.tag),
    );
    if (firstHeading === heading) baseIndex = path.length - 2;
  }
  const base = path[baseIndex]!;
  let titledIndex = baseIndex;
  if (baseIndex >= 1) {
    const container = path[baseIndex - 1]!;
    if (
      (container.tag === "section" || container.tag === "article") &&
      isFirstNonBlankChild(container, base)
    ) {
      titledIndex = baseIndex - 1;
    }
  }
  let destination = base;
  for (let i = baseIndex - 1; i >= titledIndex; i--) {
    const at = path[i]!;
    if (at === scope) break;
    if (authoredId(at)) destination = at;
  }
  return destination;
}

const isViewHostSource = (node: SourceElement): boolean =>
  VIEW_HOSTS.has(node.tag) || Boolean(node.marks?.["data-lf-views"]);

function locateTocScope(
  pageNodes: readonly SourceNode[],
  tocId: string,
): { scope: SourceElement | null; isViewMember: boolean } {
  const path: SourceElement[] = [];
  let tocAncestors: SourceElement[] | null = null;

  const findToc = (nodes: readonly SourceNode[]): boolean => {
    for (const node of nodes) {
      if (typeof node === "string") continue;
      if (node.tag === "lf-toc" && (!tocId || node.attrs.id === tocId)) {
        tocAncestors = [...path];
        return true;
      }
      if (node.tag === "template" || node.opaque) continue;
      path.push(node);
      if (findToc(node.children)) return true;
      path.pop();
    }
    return false;
  };
  findToc(pageNodes);

  if (tocAncestors) {
    const ancestors: SourceElement[] = tocAncestors;
    for (let i = ancestors.length - 1; i >= 0; i--) {
      const node = ancestors[i]!;
      const parent = i > 0 ? ancestors[i - 1]! : null;
      if (parent && isViewHostSource(parent)) {
        return { scope: node, isViewMember: true };
      }
      if (node.tag === "main") {
        return { scope: node, isViewMember: false };
      }
    }
  }
  const main =
    pageNodes.find(
      (node): node is SourceElement => typeof node !== "string" && node.tag === "main",
    ) ?? null;
  return { scope: main, isViewMember: false };
}

export function readSourceOutline(
  get: typeof readAtom,
  pageNodes: readonly SourceNode[],
  tocId: string,
  maxLevel: number,
): { scope: SourceElement | null; sections: readonly SourceSection[] } {
  const { scope, isViewMember } = locateTocScope(pageNodes, tocId);
  if (!scope) return { scope: null, sections: [] };

  let titleEntry: { heading: SourceElement; path: SourceElement[] } | null = null;
  const headings: { heading: SourceElement; label: string; path: SourceElement[] }[] =
    [];

  const stack: SourceElement[] = [scope];
  const walk = (node: SourceElement) => {
    if (node.tag === "template" || node.opaque) return;
    for (const child of node.children) {
      if (typeof child === "string") continue;
      if (
        child.tag === "lf-toc" ||
        child.tag === "template" ||
        child.tag === "script" ||
        child.tag === "style" ||
        hasClass(child, "lf-chrome")
      )
        continue;
      stack.push(child);
      if (HEADING_TAGS.has(child.tag)) {
        if (child.tag === "h1") {
          if (!titleEntry) titleEntry = { heading: child, path: [...stack] };
        } else if (sourceLevel(child) <= maxLevel) {
          const label = sourceNamedText(child);
          if (label) headings.push({ heading: child, label, path: [...stack] });
        }
      } else {
        walk(child);
      }
      stack.pop();
    }
  };
  walk(scope);

  if (!headings.length) return { scope, sections: [] };

  const title = titleEntry as { heading: SourceElement; path: SourceElement[] } | null;
  const startLabel =
    (title && sourceNamedText(title.heading)) ||
    (isViewMember ? nameOf(get, scope) : "") ||
    "Top";
  const startDest = title ? sourceDestinationFor(scope, title.path) : scope;
  const startId = authoredId(startDest);
  const floor = Math.min(...headings.map(({ heading }) => sourceLevel(heading)));
  const taken = new Set<string>(["start"]);

  const sections: SourceSection[] = [
    {
      key: "start",
      label: startLabel,
      href: startId ? `#${startId}` : null,
      depth: 0,
      heading: title ? title.heading : null,
      destination: startDest,
    },
    ...headings.map(({ heading, label, path }, index) => {
      const destination = sourceDestinationFor(scope, path);
      const destId = authoredId(destination);
      const headingId = authoredId(heading);
      let key = headingId
        ? `#${headingId}`
        : destId
          ? `#${destId}`
          : heading.key || `@${index}`;
      let suffix = 2;
      while (taken.has(key)) key = `${key}-${suffix++}`;
      taken.add(key);
      return {
        key,
        label,
        href: destId ? `#${destId}` : null,
        depth: Math.min(sourceLevel(heading) - floor, 4),
        heading,
        destination,
      };
    }),
  ];

  return { scope, sections };
}

// ---------------------------------------------------------------------------
// Live DOM resolution (read-only: never writes heading `id`s)
// ---------------------------------------------------------------------------

function findDomForSources(
  root: Element,
  wanted: ReadonlySet<SourceElement>,
): Map<SourceElement, Element> {
  const found = new Map<SourceElement, Element>();
  if (!wanted.size) return found;
  const check = (el: Element) => {
    const src = (el as Element & { lfSourceNode?: SourceElement }).lfSourceNode;
    if (src && wanted.has(src)) found.set(src, el);
  };
  check(root);
  if (found.size < wanted.size) {
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      check(node as Element);
      if (found.size === wanted.size) break;
    }
  }
  return found;
}

const outlineDocumentFallback = (host: HTMLElement) =>
  host.closest(`${VIEW_MEMBER}, main`) ??
  host.closest("body")?.querySelector(":scope > main") ??
  null;

function domDestinationFallback(scope: Element, heading: Element): Element {
  const titled = titledElement(readAtom, heading);
  let destination = heading.closest("hgroup") ?? heading;
  if (titled.contains(destination))
    for (let at = destination; at !== titled;) {
      at = at.parentElement as Element;
      if (at === scope) break;
      if (at.id && !at.id.startsWith("lf-")) destination = at;
    }
  return destination;
}

/** Read-only DOM outline helper (never mutates heading `id`s), used as plain-HTML
 *  fallback and by `toc-marks.test.mjs`. */
export function readOutline(
  get: typeof readAtom,
  host: HTMLElement,
  label: (heading: Element) => string = (heading) => named(get, heading),
): {
  main: Element | null;
  sections: readonly {
    key: string;
    label: string;
    href: string | null;
    depth: number;
    heading: Element | null;
    destination: Element;
  }[];
} {
  const main = outlineDocumentFallback(host);
  if (!main) return { main: null, sections: [] };
  const maxLevel = Number(host.getAttribute("max-level") ?? 6) || 6;
  const chrome = (heading: Element) => closestAcross(heading, ".lf-chrome") !== null;
  const domLevel = (heading: Element) => Number(heading.localName.slice(1));
  const headings = [...main.querySelectorAll(HEADING_SELECTOR)]
    .filter(
      (heading) =>
        heading.localName !== "h1" &&
        !chrome(heading) &&
        !heading.closest("lf-toc") &&
        domLevel(heading) <= maxLevel,
    )
    .map((heading) => ({ heading, label: label(heading) }))
    .filter((item) => item.label);
  if (!headings.length) return { main, sections: [] };
  const title = [...main.querySelectorAll("h1")].find((h1) => !chrome(h1)) ?? null;
  const floor = Math.min(...headings.map(({ heading }) => domLevel(heading)));
  const startDest = title ? domDestinationFallback(main, title) : main;
  const startName =
    (title && label(title)) || (main.matches(VIEW_MEMBER) ? nameOf(get, main) : "");
  const destHref = (el: Element) =>
    el.id && !el.id.startsWith("lf-") ? `#${el.id}` : null;
  return {
    main,
    sections: [
      {
        key: "start",
        label: startName || "Top",
        href: destHref(startDest),
        depth: 0,
        heading: title,
        destination: startDest,
      },
      ...headings.map(({ heading, label: text }, index) => {
        const destination = domDestinationFallback(main, heading);
        return {
          key: destHref(heading) ?? destHref(destination) ?? `@${index}`,
          label: text,
          href: destHref(destination),
          depth: Math.min(domLevel(heading) - floor, 4),
          heading,
          destination,
        };
      }),
    ],
  };
}

function resolveDomOutline(
  host: HTMLElement,
  maxLevel: number,
): { main: Element | null; sections: readonly DomSection[] } {
  const pageNodes = readPageSource(readAtom);
  if (pageNodes.length) {
    const { scope, sections } = readSourceOutline(
      readAtom,
      pageNodes,
      host.id,
      maxLevel,
    );
    if (!scope || !sections.length) return { main: null, sections: [] };
    const wanted = new Set<SourceElement>([scope]);
    for (const s of sections) {
      wanted.add(s.destination);
      if (s.heading) wanted.add(s.heading);
    }
    const domBySource = findDomForSources(host.ownerDocument.body, wanted);
    const main = domBySource.get(scope) ?? outlineDocumentFallback(host);
    if (!main) return { main: null, sections: [] };
    const resolved: DomSection[] = [];
    for (const s of sections) {
      const destination = domBySource.get(s.destination) ?? main;
      const heading = s.heading ? (domBySource.get(s.heading) ?? null) : null;
      resolved.push({ heading, destination, depth: s.depth });
    }
    return { main, sections: resolved };
  }

  // Plain non-Leaf fallback (no AuthoredTree / lfSourceNode).
  const fallback = readOutline(readAtom, host);
  return {
    main: fallback.main,
    sections: fallback.sections.map(({ heading, destination, depth }) => ({
      heading,
      destination,
      depth,
    })),
  };
}

// When a Mount reads the outline's DOM nodes again: on each draw that changes rows, and
// after each in-place revision (`lf-page-interface`).
const readings = <A>(changes: Stream.Stream<A>) =>
  Stream.merge(changes, Stream.fromEventListener(document, "lf-page-interface"));

// ---------------------------------------------------------------------------
// Reactive Source outline + marks (`TocOutlineAtom`) and page search (`TocSearch`)
// ---------------------------------------------------------------------------

export type TocOutlineValue = Readonly<{
  rows: readonly Row[];
}>;

export const TocOutlineAtom = UiAtom.family(
  (key: string) => {
    const [tocId = "", rawMax = "6"] = key.split("\0");
    const maxLevel = Number(rawMax) || 6;
    return Atom.make((get): TocOutlineValue => {
      const pageNodes = readPageSource(get);
      const { scope, sections } = readSourceOutline(get, pageNodes, tocId, maxLevel);
      if (!scope || !sections.length) return { rows: [] };
      const marks = sourceSectionMarks(scope, sections, {
        threads: readThreads(get, scope),
        onMe: readObligations(get, scope),
        changes: comparisonChanges(get, scope),
      });
      return {
        rows: sections.map((section, index) => ({
          key: section.key,
          label: section.label,
          href: section.href,
          depth: section.depth,
          marks: marks[index] ?? NO_MARKS,
        })),
      };
    });
  },
  { name: "Toc.outline" },
);

export type TocSearchState = SearchCountsState;
export const EMPTY_TOC_SEARCH: TocSearchState = EMPTY_SEARCH_COUNTS;

type TocSearchScope = Readonly<{
  tocId: string;
  maxLevel: number;
}>;

const tocSearchScopeCache = new Map<string, TocSearchScope>();

function tocSearchScopeFor(tocId: string, maxLevel: number): TocSearchScope {
  const key = `${tocId}\0${maxLevel}`;
  let scope = tocSearchScopeCache.get(key);
  if (!scope) {
    scope = Equal.byReferenceUnsafe({ tocId, maxLevel });
    tocSearchScopeCache.set(key, scope);
  }
  return scope;
}

const tocDomRevision = Atom.make(0).pipe(Atom.keepAlive);

/** Per-outline derived page search state: match count per section and which section
 *  holds the active match. */
export const TocSearch = createSearchCountsFamily({
  name: "TocSearch",
  ready: () => typeof document !== "undefined",
  revision: (get) => get(tocDomRevision),
  build: (scope: TocSearchScope) => {
    const host = (
      scope.tocId
        ? document.getElementById(scope.tocId)
        : document.querySelector("lf-toc")
    ) as HTMLElement | null;
    if (!host) return makeSearchIndex(0, () => -1);
    const { main, sections } = resolveDomOutline(host, scope.maxLevel);
    if (!main || !sections.length) return makeSearchIndex(0, () => -1);
    return createSectionSearchMatcher(main, sections);
  },
});

// ---------------------------------------------------------------------------
// The map: where each row stands on the document's scale
// ---------------------------------------------------------------------------

type Measured = { position: number; shown: boolean; mapPosition?: number };
type Size = { height: number; center: number };

class MapFit {
  #rows: HTMLElement;
  #markers: HTMLElement;
  #lens: HTMLElement;
  #nav: HTMLElement;
  #report: (offMap: readonly number[]) => void;
  #main: Element | null = null;
  #scroller: Element | null = null;
  #destinations: readonly Element[] = [];
  #depths: readonly number[] = [];
  #measured: Measured[] = [];
  #offMap: readonly number[] = [];
  #mapHeight = 1;
  #contentStart = 0;
  #contentEnd = 1;
  #lensMotion: { animation: Animation; effect: KeyframeEffect } | null = null;
  #sizes = sizeObserver(() => this.#measure());
  #frame = 0;
  #listening = new AbortController();
  #following: AbortController | null = null;

  constructor(
    rows: HTMLElement,
    parts: { markers: HTMLElement; lens: HTMLElement },
    report: (offMap: readonly number[]) => void,
  ) {
    this.#rows = rows;
    this.#markers = parts.markers;
    this.#lens = parts.lens;
    this.#nav = rows.closest("nav") as HTMLElement;
    this.#report = report;
    const signal = this.#listening.signal;
    document.addEventListener("lf-presentation", () => this.#measure(), {
      signal,
    });
    addEventListener("resize", this.#schedule, { signal });
  }

  follow(args: {
    main: Element | null;
    destinations: readonly Element[];
    depths: readonly number[];
  }) {
    this.#main = args.main;
    this.#scroller = args.main && scrollerFor(args.main);
    this.#destinations = args.destinations;
    this.#depths = args.depths;
    this.#following?.abort();
    this.#following = new AbortController();
    this.#sizes.disconnect();
    if (!args.main) return;
    for (const node of new Set([args.main, this.#rows, ...args.destinations]))
      this.#sizes.observe(node);
    const signal = this.#following.signal;
    args.main.addEventListener("toggle", this.#schedule, {
      capture: true,
      signal,
    });
    args.main.addEventListener("lf-layout", this.#schedule, { signal });
  }

  close() {
    this.#listening.abort();
    this.#following?.abort();
    this.#sizes.disconnect();
    cancelRender(this.#frame);
    this.#lensMotion?.animation.cancel();
  }

  #schedule = () => {
    if (this.#frame) return;
    this.#frame = nextRender(() => {
      this.#frame = 0;
      this.#measure();
    });
  };

  #measure() {
    const main = this.#main,
      scroller = this.#scroller;
    if (!main || !scroller || !this.#rows.isConnected) return;
    const markers = this.#markers;
    const [first] = this.#destinations;
    if (!first || getComputedStyle(markers).display === "none") {
      this.#nav.removeAttribute("data-lf-compact");
      this.#measured = [];
      this.#write();
      this.#standLens();
      return;
    }
    const mainTop = documentTop(main, scroller, main);
    const start = documentTop(first, scroller, main);
    let previous = start;
    this.#measured = this.#destinations.map((destination) => {
      const shown = destination === main || destination.checkVisibility();
      const position = shown
        ? Math.max(previous, documentTop(destination, scroller, main))
        : previous;
      previous = position;
      return { shown, position };
    });
    this.#contentStart = start;
    this.#contentEnd = Math.max(
      mainTop +
        main.clientTop +
        main.scrollHeight -
        parseFloat(getComputedStyle(main).paddingBottom),
      previous + 1,
    );
    this.#fitLabels();
    this.#write();
    this.#standLens();
  }

  #nodes() {
    const rows = this.#rows.querySelectorAll<HTMLElement>(
      ".lf-toc-start, .lf-toc-labels li",
    );
    const markers = this.#rows.querySelectorAll<HTMLElement>(".lf-toc-marker");
    return [...rows].map((row, index) => ({
      row,
      link: row.querySelector<HTMLElement>(":scope > a"),
      marker: markers.item(index),
    }));
  }

  #write() {
    const nodes = this.#nodes();
    const offMap: number[] = [];
    let next = this.#mapHeight;
    for (let index = nodes.length - 1; index >= 0; index--) {
      const { row, link, marker } = nodes[index]!;
      const measured = this.#measured[index];
      const off = Boolean(measured && !measured.shown);
      if (off) offMap.unshift(index);
      for (const node of [link, marker])
        if (node) keeps(node, "data-lf-toc-off", off ? "" : null);
      if (link) keeps(link, "data-lf-toc-on", measured?.shown ? "" : null);
      const at = measured?.mapPosition;
      if (at === undefined) {
        for (const node of [row, marker]) node?.style.removeProperty("--lf-toc-at");
        marker?.style.removeProperty("--lf-toc-reach");
      } else {
        for (const node of [row, marker])
          node?.style.setProperty("--lf-toc-at", layoutPx(at));
        marker?.style.setProperty("--lf-toc-reach", layoutPx(Math.max(0, next - at)));
        next = at;
      }
    }
    if (
      offMap.length !== this.#offMap.length ||
      offMap.some((index, at) => index !== this.#offMap[at])
    ) {
      this.#offMap = offMap;
      this.#report(offMap);
    }
  }

  #fitLabels() {
    const nav = this.#nav;
    nav.removeAttribute("data-lf-compact");
    const track = this.#rows.getBoundingClientRect();
    this.#mapHeight = track.height;
    const links = this.#nodes().map(({ link }) => link);
    const rows = this.#measured
      .map((measured, index) => ({ measured, index }))
      .filter(({ measured, index }) => measured.shown && links[index])
      .map(({ measured, index }) => {
        const full = sizeOf(links[index]!);
        return {
          measured,
          depth: this.#depths[index] ?? 0,
          index,
          full,
          compact: full,
        };
      });
    if (!rows.length) return;
    const scale = track.height / Math.max(1, this.#contentEnd - this.#contentStart);
    const lineHeight = parseFloat(getComputedStyle(nav).lineHeight);
    const preferredGap = Number.isFinite(lineHeight) ? lineHeight * 0.5 : 0;
    let compactRead = false;
    const fits = (kept: typeof rows, size: "full" | "compact") => {
      const gap = size === "full" ? preferredGap : 0;
      const height = kept.reduce((sum, row) => sum + row[size].height + gap, -gap);
      return height <= track.height + (kept[0]?.[size].center ?? 0) + 1;
    };
    const sized = (kept: typeof rows): "full" | "compact" | undefined => {
      if (fits(kept, "full")) return "full";
      if (!compactRead) {
        nav.setAttribute("data-lf-compact", "");
        for (const row of rows) row.compact = sizeOf(links[row.index]!);
        compactRead = true;
      }
      return fits(kept, "compact") ? "compact" : undefined;
    };
    const levels = [...new Set(rows.map((row) => row.depth))].sort((a, b) => b - a);
    let kept = rows;
    let size = sized(kept);
    for (const deepest of levels.slice(1)) {
      if (size) break;
      kept = rows.filter((row) => row.depth <= deepest);
      size = sized(kept);
    }
    if (!size) {
      const top = kept;
      const spread = (count: number) => {
        const picked = new Set(
          Array.from({ length: count }, (_, index) =>
            Math.round((index * (top.length - 1)) / Math.max(1, count - 1)),
          ),
        );
        return top.filter((_, index) => picked.has(index));
      };
      let fit = Math.min(2, top.length);
      let over = top.length;
      while (over - fit > 1) {
        const count = Math.floor((fit + over) / 2);
        if (sized(spread(count))) fit = count;
        else over = count;
      }
      kept = spread(fit);
      size = sized(kept) ?? "compact";
    }
    nav.toggleAttribute("data-lf-compact", size === "compact");
    const standing = new Set(kept);
    for (const row of rows) if (!standing.has(row)) row.measured.shown = false;
    const fitted = size;
    const placing = kept.map((row) => ({
      measured: row.measured,
      ideal: (row.measured.position - this.#contentStart) * scale,
      ...row[fitted],
    }));
    const labelHeight = placing.reduce((sum, label) => sum + label.height, 0);
    const firstCenter = placing[0]?.center ?? 0;
    const gap =
      placing.length > 1
        ? Math.max(
            0,
            Math.min(
              preferredGap,
              (track.height + firstCenter - labelHeight) / (placing.length - 1),
            ),
          )
        : 0;
    let prefix = 0;
    const labels = placing.map((label) => {
      const placed = { ...label, prefix };
      prefix += label.height + gap;
      return placed;
    });
    const occupiedHeight = Math.max(0, prefix - gap);
    const blocks: { labels: typeof labels; top: number; count: number }[] = [];
    for (const label of labels) {
      let block = {
        labels: [label],
        top: label.ideal - label.center - label.prefix,
        count: 1,
      };
      let previous = blocks.at(-1);
      while (previous && previous.top > block.top) {
        blocks.pop();
        const count = previous.count + block.count;
        block = {
          labels: [...previous.labels, ...block.labels],
          top: (previous.top * previous.count + block.top * block.count) / count,
          count,
        };
        previous = blocks.at(-1);
      }
      blocks.push(block);
    }
    const floor = -firstCenter;
    const ceiling = track.height - occupiedHeight;
    for (const block of blocks) {
      const top = Math.max(floor, Math.min(ceiling, block.top));
      for (const label of block.labels)
        label.measured.mapPosition = top + label.prefix + label.center;
    }
  }

  #mapPosition(position: number) {
    const anchors: { documentPosition: number; mapPosition: number }[] = [];
    for (const { shown, position: documentPosition, mapPosition } of this.#measured) {
      if (!shown || mapPosition === undefined || !Number.isFinite(mapPosition))
        continue;
      if (anchors.at(-1)?.documentPosition === documentPosition) anchors.pop();
      anchors.push({ documentPosition, mapPosition });
    }
    const [first, ...rest] = anchors;
    if (!first) {
      const total = Math.max(1, this.#contentEnd - this.#contentStart);
      return (
        Math.max(0, Math.min(1, (position - this.#contentStart) / total)) *
        this.#mapHeight
      );
    }
    if (position <= first.documentPosition) return first.mapPosition;
    let previous = first;
    for (const next of rest) {
      if (position > next.documentPosition) {
        previous = next;
        continue;
      }
      const distance = Math.max(1, next.documentPosition - previous.documentPosition);
      const progress = (position - previous.documentPosition) / distance;
      return (
        previous.mapPosition + progress * (next.mapPosition - previous.mapPosition)
      );
    }
    const distance = Math.max(1, this.#contentEnd - previous.documentPosition);
    const progress = Math.max(
      0,
      Math.min(1, (position - previous.documentPosition) / distance),
    );
    return previous.mapPosition + progress * (this.#mapHeight - previous.mapPosition);
  }

  #standLens() {
    const lens = this.#lens;
    const scroller = this.#scroller;
    if (!scroller || !this.#measured.some(({ shown }) => shown)) {
      this.#lensMotion?.animation.cancel();
      this.#lensMotion = null;
      keeps(lens, "style", "display: none;");
      return;
    }
    const clear = landingInsets(scroller);
    const reach = scroller.scrollHeight - scroller.clientHeight;
    const band = scroller.clientHeight - clear.top - clear.bottom;
    const floor = Math.max(LENS_FLOOR, this.#mapHeight * 0.012);
    const span = (scrolled: number) => {
      const start = this.#mapPosition(scrolled + clear.top);
      return {
        start,
        size: Math.max(start, this.#mapPosition(scrolled + clear.top + band)) - start,
      };
    };
    const transform = ({ start, size }: { start: number; size: number }) =>
      `translateY(${layoutPx(start)}) scaleY(${atLayoutPrecision(Math.max(floor, size))})`;
    if (reach <= 0) {
      this.#lensMotion?.animation.cancel();
      this.#lensMotion = null;
      keeps(lens, "style", `transform: ${transform(span(0))};`);
      return;
    }
    const bends = [
      this.#contentStart,
      this.#contentEnd,
      ...this.#measured.map(({ position }) => position),
    ]
      .flatMap((position) => [position - clear.top, position - clear.top - band])
      .filter((scrolled) => scrolled > 0 && scrolled < reach);
    const stops = [...new Set([0, reach, ...bends])].sort((a, b) => a - b);
    const floored = stops.flatMap((scrolled, index) => {
      const next = stops[index + 1];
      if (next === undefined) return [scrolled];
      const [from, to] = [span(scrolled).size, span(next).size];
      if ((from - floor) * (to - floor) >= 0) return [scrolled];
      return [scrolled, scrolled + ((floor - from) / (to - from)) * (next - scrolled)];
    });
    const frames = floored.map((scrolled) => ({
      offset: scrolled / reach,
      transform: transform(span(scrolled)),
    }));
    keeps(lens, "style", null);
    if (this.#lensMotion) this.#lensMotion.effect.setKeyframes(frames);
    else {
      const effect = new KeyframeEffect(lens, frames, { fill: "both" });
      const animation = new Animation(
        effect,
        new ScrollTimeline({ source: scroller, axis: "block" }),
      );
      this.#lensMotion = { effect, animation };
      animation.play();
    }
  }
}

const sizeOf = (link: HTMLElement): Size => ({
  height: link.getBoundingClientRect().height,
  center: parseFloat(getComputedStyle(link).lineHeight) / 2,
});

function documentTop(element: Element, scroller: Element, main: Element) {
  for (let at: Element | null = element; at; at = at.parentElement) {
    const box = at.getBoundingClientRect();
    if (box.width || box.height) return box.top + scroller.scrollTop;
    if (at === main) break;
  }
  return main.getBoundingClientRect().top + scroller.scrollTop;
}

// ---------------------------------------------------------------------------
// Where the reader is
// ---------------------------------------------------------------------------

type Place = { shown: boolean; top: number; above: boolean; inHalf: boolean };

class Reading {
  #report: (current: number) => void;
  #headings: readonly (Element | null)[] = [];
  #places = new Map<Element, Place>();
  #observer: IntersectionObserver | null = null;
  #scroller: Element | null = null;
  #atEnd = false;
  #current = -1;
  #following: AbortController | null = null;

  constructor(report: (current: number) => void) {
    this.#report = report;
  }

  follow({
    main,
    headings,
  }: {
    main: Element | null;
    headings: readonly (Element | null)[];
  }) {
    this.#headings = headings;
    const kept = new Set(headings);
    for (const heading of this.#places.keys())
      if (!kept.has(heading)) this.#places.delete(heading);
    this.#following?.abort();
    this.#following = new AbortController();
    this.#scroller = main && scrollerFor(main);
    if (!main || !this.#scroller) return;
    const scroller = this.#scroller;
    const signal = this.#following.signal;
    const root = scroller === document.scrollingElement ? document : scroller;
    root.addEventListener("scroll", this.#scrolled, {
      passive: true,
      signal,
    });
    const observe = () => {
      this.#observer?.disconnect();
      this.#observer = new IntersectionObserver((entries) => this.#heard(entries), {
        root,
        rootMargin: "0px 0px -50% 0px",
        threshold: [0, 1],
      });
      for (const heading of headings) if (heading) this.#observer.observe(heading);
    };
    main.addEventListener("toggle", observe, { capture: true, signal });
    main.addEventListener("lf-layout", observe, { signal });
    signal.addEventListener("abort", () => this.#observer?.disconnect());
    observe();
  }

  close() {
    this.#following?.abort();
  }

  #heard(entries: IntersectionObserverEntry[]) {
    const scrollTop = this.#scroller?.scrollTop ?? 0;
    for (const entry of entries) {
      const box = entry.boundingClientRect;
      const half = entry.rootBounds ?? { top: 0 };
      const shown = Boolean(box.width || box.height) && entry.target.checkVisibility();
      const above = box.top < half.top - 2;
      this.#places.set(entry.target, {
        shown,
        top: box.top - half.top + scrollTop,
        above,
        inHalf: entry.isIntersecting && !above,
      });
    }
    this.#decide();
  }

  #end() {
    const scroller = this.#scroller;
    return Boolean(
      scroller &&
      scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2,
    );
  }

  #scrolled = () => {
    if (this.#end() !== this.#atEnd) this.#decide();
  };

  #decide() {
    this.#atEnd = this.#end();
    const placed = this.#headings.map((heading, index) => ({
      index,
      place: heading ? this.#places.get(heading) : undefined,
    }));
    const shown = placed.filter(({ place }) => place?.shown);
    const inHalf = shown.filter(({ place }) => place?.inHalf);
    const [first] = inHalf;
    const current = this.#atEnd
      ? (shown.at(-1)?.index ?? 0)
      : first
        ? inHalf
            .filter(({ place }) => Math.abs(place!.top - first.place!.top) < 1)
            .at(-1)!.index
        : (shown.filter(({ place }) => place?.above).at(-1)?.index ?? 0);
    if (current === this.#current) return;
    this.#current = current;
    this.#report(current);
  }
}

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

const TocProps = Schema.Struct({
  ...widgetProps,
});

const TocModel = Schema.Struct({
  open: Schema.Boolean,
  fold: Schema.Literals(["", "open", "closed"]),
  current: Schema.Number,
  offMap: Schema.Array(Schema.Number),
});

export const TocMessage = UiSchema.TaggedEnum({
  Read: { current: Schema.Number },
  Fitted: { offMap: Schema.Array(Schema.Number) },
  Folded: { open: Schema.Boolean },
  SelectedUnided: { index: Schema.Number },
});

const NavRef = Html.ref("Toc.nav", "nav");
const RowsRef = Html.ref("Toc.rows", "div");
const MarkersRef = Html.ref("Toc.markers", "div");
const LensRef = Html.ref("Toc.lens", "span");

const maxLevelOf = (attrs: Readonly<Record<string, string>> | undefined): number =>
  Number(attrs?.["max-level"] ?? 6) || 6;

/** Scroll to an un-ided heading/destination inside `main` by section index, revealing
 *  any closed `<details>` or `hidden="until-found"` folds along the way. */
export const ScrollToSection = Command.make(
  "ScrollToSection",
  { args: { index: Schema.Number, maxLevel: Schema.Number } },
  ({ index, maxLevel }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const nav = Option.getOrNull(yield* refs.lookup(NavRef));
      const host = nav?.closest<HTMLElement>("lf-toc");
      if (!host) return Component.noop;
      const { main, sections } = resolveDomOutline(host, maxLevel);
      const section = sections[index];
      const target = section?.destination ?? section?.heading ?? main;
      if (!(target instanceof HTMLElement)) return Component.noop;
      for (let at: Element | null = target; at; at = at.parentElement) {
        if (at instanceof HTMLDetailsElement && !at.open) at.open = true;
        if (at.getAttribute("hidden") === "until-found") {
          at.dispatchEvent(new Event("beforematch", { bubbles: true }));
        }
      }
      scrollIntoView(target, { block: "start" });
      focusDestination(target, "move");
      return Component.noop;
    }),
);

export const FollowPosture = Mount.makeStream(
  "FollowPosture",
  {},
  (summary: HTMLElement) =>
    Stream.callback<boolean, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const rows = Option.getOrNull(yield* refs.lookup(RowsRef));
        let exposed: boolean | undefined;
        let chosen = false;
        const details = summary.parentElement as HTMLDetailsElement;
        const folded = () => {
          if (!exposed) {
            Queue.offerUnsafe(queue, details.open);
            return;
          }
          if (details.open) return;
          chosen = false;
          details.open = true;
        };
        details.addEventListener("toggle", folded);
        const sizes = sizeObserver(() => {
          const now = getComputedStyle(summary).display === "none";
          if (now === exposed) return;
          const was = exposed;
          exposed = now;
          let open = details.open;
          if (now) {
            chosen = details.open;
            open = true;
          } else if (was) {
            if (!details.open) chosen = false;
            const focused = (summary.getRootNode() as Document | ShadowRoot)
              .activeElement;
            open = chosen || Boolean(focused && rows?.contains(focused));
          }
          if (details.open !== open) details.open = open;
        });
        sizes.observe(summary);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            sizes.disconnect();
            details.removeEventListener("toggle", folded);
          }),
        );
      }),
    ),
);

export const FitMap = Mount.makeStream(
  "FitMap",
  {
    args: {
      maxLevel: Schema.Number,
      hrefs: Schema.Array(Schema.NullOr(Schema.String)),
      depths: Schema.Array(Schema.Number),
      keys: Schema.Array(Schema.String),
    },
  },
  (rows: HTMLElement, _args, changes) =>
    Stream.callback<readonly number[], never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const markers = Option.getOrNull(yield* refs.lookup(MarkersRef));
        const lens = Option.getOrNull(yield* refs.lookup(LensRef));
        const host = rows.closest<HTMLElement>("lf-toc");
        if (!markers || !lens || !host) return;
        const map = new MapFit(rows, { markers, lens }, (offMap) =>
          Queue.offerUnsafe(queue, offMap),
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => map.close()));
        let latestMax = _args.maxLevel;
        yield* Stream.runForEach(readings(changes), (next) =>
          Effect.sync(() => {
            if (
              next &&
              typeof next === "object" &&
              "maxLevel" in next &&
              typeof next.maxLevel === "number"
            )
              latestMax = next.maxLevel;
            const { main, sections } = resolveDomOutline(host, latestMax);
            map.follow({
              main,
              destinations: sections.map(({ destination }) => destination),
              depths: sections.map(({ depth }) => depth),
            });
          }),
        );
      }),
    ),
);

export const FollowReading = Mount.makeStream(
  "FollowReading",
  {
    args: {
      maxLevel: Schema.Number,
      hrefs: Schema.Array(Schema.NullOr(Schema.String)),
      keys: Schema.Array(Schema.String),
    },
  },
  (nav: HTMLElement, _args, changes) =>
    Stream.callback<number>((queue) =>
      Effect.gen(function* () {
        const host = nav.closest<HTMLElement>("lf-toc");
        if (!host) return;
        const registry = yield* Effect.serviceOption(AtomRegistry.AtomRegistry);
        const reading = new Reading((current) => Queue.offerUnsafe(queue, current));
        yield* Effect.addFinalizer(() => Effect.sync(() => reading.close()));
        let latestMax = _args.maxLevel;
        yield* Stream.runForEach(readings(changes), (next) =>
          Effect.sync(() => {
            if (
              next &&
              typeof next === "object" &&
              "maxLevel" in next &&
              typeof next.maxLevel === "number"
            )
              latestMax = next.maxLevel;
            const { main, sections } = resolveDomOutline(host, latestMax);
            reading.follow({
              main,
              headings: sections.map(({ heading }) => heading),
            });
            if (Option.isSome(registry))
              registry.value.update(tocDomRevision, (n) => n + 1);
          }),
        );
      }),
    ),
);

const markKind = (marks: StandingMarks) =>
  marks.onMe ? "on-me" : marks.threads ? "thread" : undefined;

const matchKind = (marks: StandingMarks) =>
  marks.activeMatch ? "active" : marks.matches ? "match" : undefined;

function standingMarks(
  rows: readonly Row[],
  search: TocSearchState,
  offMap: ReadonlySet<number>,
): StandingMarks[] {
  const marks = rows.map(() => ({ ...NO_STANDING_MARKS }));
  let standing = 0;
  rows.forEach((row, index) => {
    if (!offMap.has(index)) standing = index;
    const held = marks[standing]!;
    held.threads += row.marks.threads;
    held.onMe += row.marks.onMe;
    held.changes += row.marks.changes;
    if (search.open) {
      held.matches += search.counts[index] ?? 0;
      if (search.active === index) held.activeMatch = true;
    }
  });
  return marks;
}

export const Toc = Html.component({
  name: "Toc",
  props: TocProps,
  model: TocModel,
  message: TocMessage,
  reads: {
    outline: {
      owner: TocOutlineAtom,
      select: (_model, props) =>
        `${props.id ?? props.attrs?.id ?? ""}\0${maxLevelOf(props.attrs)}`,
    },
    search: {
      owner: TocSearch,
      select: (_model, props) =>
        tocSearchScopeFor(props.id ?? props.attrs?.id ?? "", maxLevelOf(props.attrs)),
    },
  },
}).make({
  init: ($) => {
    const authoredOpen = Object.hasOwn($.props.attrs ?? {}, "open");
    const kept = $.props.kept?.fold;
    const fold = kept === "open" || kept === "closed" ? kept : "";
    return {
      open: fold ? fold === "open" : authoredOpen,
      fold,
      current: 0,
      offMap: [],
    };
  },
  update: {
    Read: ($, { current }) => $.evolve({ current }),
    Fitted: ($, { offMap }) => $.evolve({ offMap }),
    Folded: ($, { open }) => {
      const authoredOpen = Object.hasOwn($.props.attrs ?? {}, "open");
      const fold = open === authoredOpen ? "" : open ? "open" : "closed";
      const id = $.props.id ?? $.props.attrs?.id ?? "";
      const next = $.evolve({ fold });
      return id
        ? next.run(
            Kept.set(
              { tag: "lf-toc", id, name: "fold", scope: $.props.scope },
              fold || undefined,
            ),
          )
        : next;
    },
    SelectedUnided: ($, { index }) =>
      $.run(ScrollToSection.make({ index, maxLevel: maxLevelOf($.props.attrs) })),
  },
  view: (h, model) => {
    const maxLevel = maxLevelOf(h.props.attrs);
    const rows = h.reads.outline.rows;
    const offMap = new Set(model.offMap);
    const marks = standingMarks(rows, h.reads.search, offMap);
    let current = rows.length ? Math.min(model.current, rows.length - 1) : -1;
    while (current > 0 && offMap.has(current)) current--;
    const first = marks[0] ?? NO_STANDING_MARKS;
    const changed = (held: StandingMarks) => (held.changes ? "" : undefined);
    const markView = (held: StandingMarks) =>
      markKind(held) ? h.span.class("lf-toc-mark").attr("aria-hidden", "true") : null;
    const preview = (held: StandingMarks) => () => {
      const words = marksWords(held);
      return words ? { name: words } : null;
    };
    const words = marksWords(first);
    function beforeFirst(this: Element) {
      const shown =
        this.checkVisibility() &&
        (this.parentElement?.localName !== "details" ||
          this.parentElement.hasAttribute("open"));
      return words && shown
        ? { name: "Before the first section", detail: [words] }
        : null;
    }
    const headAttributes = {
      "data-lf-gen": "1",
      "data-lf-said": "",
      "data-lf-toc-changed": changed(first),
      "data-lf-toc-match": matchKind(first),
      "data-lf-toc-mark": markKind(first),
    };
    const link = (row: Row, index: number) => {
      const base = h.a
        .class("lf-toc-link")
        .attr("href", row.href ?? "#")
        .attr("aria-current", index === current ? "location" : undefined)
        .prop("lfPreview", preview(marks[index]!));
      return (
        row.href === null
          ? base.on("click", () => TocMessage.SelectedUnided({ index }), {
              preventDefault: "always",
            })
          : base
      ).children(row.label);
    };
    const [start, ...items] = rows;
    return h.nav
      .ref(NavRef)
      .class("lf-toc-nav lf-ui")
      .attr("aria-label", "On this page")
      .attr("data-lf-gen", "1")
      .attr("data-lf-toc-empty", rows.length ? undefined : "")
      .onMount(
        FollowReading({
          maxLevel,
          hrefs: rows.map((row) => row.href),
          keys: rows.map((row) => row.key),
        }).pipe(Mount.map((current: number) => TocMessage.Read({ current }))),
      )
      .children(
        h.p
          .class("lf-toc-heading lf-label")
          .attrs(headAttributes)
          .prop("lfPreview", beforeFirst)
          .children("On this page", markView(first)),
        h.details
          .class("lf-toc-disclosure")
          .attr("open", model.open ? "" : undefined)
          .children(
            h.summary
              .class("lf-toc-toggle lf-label lf-disclosure-marker")
              .attrs(headAttributes)
              .prop("lfPreview", beforeFirst)
              .children("On this page", markView(first))
              .onMount(
                FollowPosture().pipe(
                  Mount.map((open: boolean) => TocMessage.Folded({ open })),
                ),
              ),
            h.div
              .ref(RowsRef)
              .class("lf-toc-rows")
              .onMount(
                FitMap({
                  maxLevel,
                  hrefs: rows.map((row) => row.href),
                  depths: rows.map((row) => row.depth),
                  keys: rows.map((row) => row.key),
                }).pipe(
                  Mount.map((offMap: readonly number[]) =>
                    TocMessage.Fitted({ offMap }),
                  ),
                ),
              )
              .children(
                h.span.ref(LensRef).class("lf-toc-window").attr("aria-hidden", "true"),
                h.div
                  .ref(MarkersRef)
                  .class("lf-toc-markers")
                  .attr("aria-hidden", "true")
                  .children(
                    rows.map((row, index) =>
                      h.span
                        .class("lf-toc-marker")
                        .attr("data-lf-depth", String(row.depth))
                        .attr("data-lf-toc-changed", changed(marks[index]!))
                        .attr("data-lf-toc-match", matchKind(marks[index]!))
                        .attr("data-lf-toc-mark", markKind(marks[index]!))
                        .attr("data-lf-current", index === current ? "" : undefined),
                    ),
                  ),
                h.div.class("lf-toc-labels").children(
                  start
                    ? h.div
                        .class("lf-toc-start")
                        .attr("data-lf-depth", "0")
                        .attr("data-lf-toc-changed", changed(first))
                        .attr("data-lf-toc-match", matchKind(first))
                        .attr("data-lf-toc-mark", markKind(first))
                        .children(link(start, 0), markView(first))
                    : null,
                  h.ol.children(
                    items.map((row, at) =>
                      h.li
                        .key(row.key)
                        .attr("data-lf-depth", String(row.depth))
                        .attr("data-lf-toc-changed", changed(marks[at + 1]!))
                        .attr("data-lf-toc-match", matchKind(marks[at + 1]!))
                        .attr("data-lf-toc-mark", markKind(marks[at + 1]!))
                        .children(link(row, at + 1), markView(marks[at + 1]!)),
                    ),
                  ),
                ),
              ),
          ),
      );
  },
});

export default defineWidget("lf-toc", Toc, {
  kept: ["fold"],
});
