/* lf-toc: links to the sections of the page, or of the view holding it, as one list that
 * toc.css draws in the text or, beside a reading column, as a map in the margin.
 *
 * A row's section is the page from its destination, the element its heading titles, to
 * the next row's. Its marks count what starts there. On the map each row stands at its
 * destination's place on the document's scale, moved only as far as its neighbors'
 * labels need (the maintainer rejected even spacing). Where the labels don't fit, the
 * deepest levels leave the map, then all but a spread of the top one, and the row above
 * each counts its marks. */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  afterPresentation,
  comparisonChanges,
  drawnFrom,
  contentLabel,
  nameOf,
  readAtom,
  readPageSource,
  readWork,
  scrollerFor,
  readThreads,
  type WidgetComponent,
  renderHost,
  Focus,
  Kept,
  scrollIntoView,
  type SourceElement,
  type SourceNode,
  widgetProps,
} from "/runtime/leaf.js";
import { hostIn } from "/runtime/lib/composed-tree.js";
import { SECTION_TAGS } from "/runtime/lib/element-title.js";
import { cancelRender, nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { renderInline, type Inline } from "/runtime/lib/inline.js";
import { layoutPx } from "/runtime/lib/dom-diff.js";
import { clamp, overlapsAcross } from "/runtime/lib/rect.js";
import { childElements, elementChildren } from "/runtime/lib/source-nodes.js";
import { tooltip } from "/runtime/lib/tooltip.js";
import { counted } from "/runtime/lib/text-format.js";
import { searchCounts } from "./search-counts.js";

type Key = Readonly<{ id: string; maxLevel: number }>;
type Section = Readonly<{
  key: string;
  label: Inline;
  href: string | null;
  depth: number;
  destination: SourceElement;
}>;

const levelOf = (node: SourceElement) => Number(/^h([1-6])$/.exec(node.tag)?.[1] ?? 0);
const idOf = (node: SourceElement) =>
  node.attrs.id?.startsWith("lf-") ? undefined : node.attrs.id;
const opens = (holder: SourceElement, node: SourceElement) =>
  holder.children.find((child) => typeof child !== "string" || child.trim()) === node;
const takesTitle = (node: SourceElement) =>
  SECTION_TAGS.has(node.tag) || node.marks?.["data-lf-reading-role"] === "group";

/** The view or `main` around the contents `id`, null outside both. */
function scopeOf(
  nodes: readonly SourceNode[],
  id: string,
  around: SourceElement | null = null,
): SourceElement | null | undefined {
  for (const node of nodes) {
    if (typeof node === "string") continue;
    if (node.tag === "lf-toc" && node.attrs.id === id) return around;
    const holder = node.view || node.tag === "main" ? node : around;
    const found = scopeOf(childElements(node), id, holder);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The heading's `hgroup`, or else the heading; and, where it is the group's first, the
 *  outermost element with an id that it titles. `holders` runs outward from it. */
function destinationOf(heading: SourceElement, holders: readonly SourceElement[]) {
  let titled = heading;
  let outer = holders;
  if (outer[0]?.tag === "hgroup") {
    [titled = heading, ...outer] = outer;
    if (childElements(titled).find(levelOf) !== heading) return titled;
  }
  let destination = titled;
  for (const holder of outer) {
    if (!takesTitle(holder) || !opens(holder, titled)) break;
    titled = holder;
    if (idOf(holder)) destination = holder;
  }
  return destination;
}

export function readOutline(
  get: typeof readAtom,
  page: readonly SourceNode[],
  { id, maxLevel }: Key,
): { scope: SourceElement | null; sections: readonly Section[] } {
  const scope =
    scopeOf(page, id) ?? elementChildren(page).find(({ tag }) => tag === "main");
  if (!scope) return { scope: null, sections: [] };
  const headings: { heading: SourceElement; destination: SourceElement }[] = [];
  const walk = (node: SourceElement, holders: readonly SourceElement[]) => {
    for (const child of childElements(node))
      if (levelOf(child))
        headings.push({ heading: child, destination: destinationOf(child, holders) });
      // A Markdown body's headings are its widget's words, not the page's sections.
      else if (!child.attrs.class?.split(/\s+/).includes("lf-markdown-body"))
        walk(child, [child, ...holders]);
  };
  walk(scope, []);
  const title = headings.find(({ heading }) => levelOf(heading) === 1);
  const listed = headings
    .filter(({ heading }) => levelOf(heading) > 1 && levelOf(heading) <= maxLevel)
    .map((row) => ({ ...row, label: contentLabel(get, row.heading) }))
    .filter(({ label }) => label);
  if (!listed.length) return { scope, sections: [] };
  const top = Math.min(...listed.map(({ heading }) => levelOf(heading)));
  const start = title?.destination ?? scope;
  const row = (key: string, label: Inline, destination: SourceElement, depth = 0) => {
    const address = idOf(destination);
    return { key, label, depth, destination, href: address ? `#${address}` : null };
  };
  return {
    scope,
    sections: [
      row(
        "",
        (title && contentLabel(get, title.heading)) ||
          (scope.view && nameOf(get, scope)) ||
          "Top",
        start,
      ),
      ...listed.map(({ heading, label, destination }) =>
        row(
          // A heading keeps its row as a revision changes its level or its group.
          idOf(heading) ??
            (destination.tag === "hgroup" ? undefined : idOf(destination)) ??
            heading.key,
          label,
          destination,
          levelOf(heading) - top,
        ),
      ),
    ],
  };
}

/** What last may have drawn the page anew: a contents' new rows, an event, or a
 *  section's element gone from the page, as a widget that loads late replaces its own. */
const drawing = Atom.make<object | null>(null).pipe(Atom.keepAlive);
const drawnPage = Atom.make((get) => {
  get(drawing);
  return new Map(
    Array.from(document.querySelectorAll("body *"), (el) => [drawnFrom(el)?.key, el]),
  );
});
const outlineAtom = Atom.family((key: Key) =>
  Atom.make((get) => readOutline(get, readPageSource(get), key)),
);

/** How many of the first `length` items hold, where each that holds comes before any that
 *  doesn't. */
function leading(length: number, holds: (index: number) => boolean) {
  let from = 0;
  while (from < length) {
    const middle = (from + length) >> 1;
    if (holds(middle)) from = middle + 1;
    else length = middle;
  }
  return from;
}

/** Where an outline's sections start on the drawn page, and `rowOf`, the row whose
 *  section holds a node, or with `before` the place just before it; -1 outside. */
export const drawnAtom = Atom.family((key: Key) =>
  Atom.make((get) => {
    const { scope, sections } = get(outlineAtom(key));
    const drawn = get(drawnPage);
    const main = scope && drawn.get(scope.key);
    const starts = main
      ? sections.map(({ destination }) => drawn.get(destination.key) ?? main)
      : [];
    const rowOf = (node: Node | null | undefined, before = false) => {
      const at = main && hostIn(node, main.getRootNode());
      if (!at || !main.contains(at)) return -1;
      const passed = leading(starts.length, (row) =>
        starts[row] === at
          ? !before
          : !!(
              starts[row]!.compareDocumentPosition(at) &
              Node.DOCUMENT_POSITION_FOLLOWING
            ),
      );
      return Math.max(0, passed - 1);
    };
    return { main, starts, rowOf };
  }),
);

const NOTHING = { matches: 0, questions: 0, threads: 0, changes: 0, active: 0 };
type Marks = typeof NOTHING;
const plus = (a: Marks, b: Marks): Marks => ({
  matches: a.matches + b.matches,
  questions: a.questions + b.questions,
  threads: a.threads + b.threads,
  changes: a.changes + b.changes,
  active: a.active + b.active,
});

const marksAtom = Atom.family((key: Key) =>
  Atom.make((get): readonly Marks[] => {
    const { scope } = get(outlineAtom(key));
    const { starts, rowOf } = get(drawnAtom(key));
    const marks = starts.map(() => ({ ...NOTHING }));
    if (!scope || !starts.length) return marks;
    const count = (
      kind: "questions" | "threads" | "changes",
      rows: Iterable<number>,
    ) => {
      for (const row of rows) if (row >= 0) marks[row]![kind] += 1;
    };
    const { threads, places } = readThreads(get, scope);
    count(
      "threads",
      threads
        .filter(({ resolved, leading }) => !resolved && leading?.next_actor !== "user")
        .map(({ id }) => rowOf(places.get(id))),
    );
    const work = readWork(get, scope);
    count(
      "questions",
      work.user.map(({ id }) => rowOf(work.places.get(id))),
    );
    for (const { blocks, at, gap } of comparisonChanges(get, scope)) {
      let end: Node = at;
      while (gap !== "before" && end.lastChild) end = end.lastChild;
      count(
        "changes",
        new Set(
          blocks.length
            ? blocks.map((block) => rowOf(block))
            : [rowOf(end, gap === "before")],
        ),
      );
    }
    return marks;
  }),
);

const searchAtom = searchCounts("Toc.search", (key: Key, get) => {
  const { starts, rowOf } = get(drawnAtom(key));
  return { size: starts.length, slotOf: rowOf };
});

type Row = Omit<Section, "destination"> & { marks: Marks };
export const TocRows = UiAtom.family(
  Atom.family((key: Key) =>
    Atom.make((get): readonly Row[] => {
      const marks = get(marksAtom(key));
      const { counts, active } = get(searchAtom.family(key));
      return get(outlineAtom(key)).sections.map(({ destination, ...row }, index) => ({
        ...row,
        marks: {
          ...(marks[index] ?? NOTHING),
          matches: counts[index] ?? 0,
          active: active === index ? 1 : 0,
        },
      }));
    }),
  ),
  { name: "Toc.rows" },
);

type Stand = { row: number; top: number; at: number };

/** Stand the shown rows down the map, and answer those it has room for. */
function fit(box: HTMLElement, links: HTMLElement[], shown: Stand[], end: number) {
  const depthOf = ({ row }: Stand) =>
    Number(links[row]!.parentElement!.dataset.lfDepth);
  const heights = (compact: boolean) => {
    box.toggleAttribute("data-lf-compact", compact);
    return links.map((link) => link.offsetHeight);
  };
  const track = box.clientHeight;
  const line = parseFloat(getComputedStyle(box).lineHeight);
  const needs = (stands: Stand[], sizes: number[], gap = 0) =>
    stands.reduce((sum, { row }) => sum + sizes[row]! + gap, -gap);
  let kept = shown;
  let sizes = heights(false);
  if (needs(kept, sizes, line / 2) > track) {
    const full = sizes;
    sizes = heights(true);
    for (let depth = 4; depth > 0 && needs(kept, sizes) > track; depth--)
      kept = kept.filter((stand) => depthOf(stand) < depth);
    if (needs(kept, sizes) > track) {
      const room = Math.max(2, Math.floor(track / Math.max(...sizes)));
      const every = (kept.length - 1) / (room - 1);
      kept = Array.from({ length: room }, (_, n) => kept[Math.round(n * every)]!);
    }
    if (needs(kept, full, line / 2) <= track) sizes = heights(false);
  }
  const spare = (track - needs(kept, sizes)) / Math.max(1, kept.length - 1);
  const gap = clamp(spare, 0, line / 2);
  const first = kept[0]!.top;
  let next = 0;
  for (const stand of kept) {
    stand.at = Math.max(next, ((stand.top - first) / (end - first)) * track);
    next = stand.at + sizes[stand.row]! + gap;
  }
  next = track + gap;
  for (const stand of kept.toReversed()) {
    stand.at = clamp(stand.at, 0, next - sizes[stand.row]! - gap);
    next = stand.at;
  }
  return kept;
}

/** Keep the rows on the map, its lens, the section being read and whether a wide block
 *  covers the map as the page has them, and ask `again` for the sections once one isn't
 *  on it. */
function follow(
  box: HTMLElement,
  { main, starts }: Atom.Type<ReturnType<typeof drawnAtom>>,
  tell: (message: typeof TocMessage.Type) => void,
  again: () => void,
) {
  const lens = box.querySelector<HTMLElement>(".lf-toc-window")!;
  const links = [...box.querySelectorAll<HTMLElement>("li > a")];
  if (!main || links.length !== starts.length) return () => {};
  const scroller = scrollerFor(main);
  const root = scroller === document.scrollingElement;
  let shown: Stand[] = [];
  let current = -1;
  let covered = false;
  // The scroll offsets at which each block that reaches the gutter crosses the map.
  let crossings: { from: number; to: number }[] = [];
  let fitted = "";
  let frame: number | undefined;
  // The lens's pose at every scroll offset, the animation's time being the offset. It never
  // plays: `read` sets its time at each scroll event. A `ScrollTimeline` would set it
  // without a script, but Firefox composites every frame while one runs, whether or not
  // the page scrolls.
  let poses: Animation | undefined;

  const read = () => {
    const from = scroller.scrollTop;
    if (poses) poses.currentTime = from;
    const above = (line: number) =>
      leading(shown.length, (index) => shown[index]!.top < line);
    const ends = scroller.scrollHeight - scroller.clientHeight - from <= 2;
    // The topmost section starting in the window's top half, or else the last above it.
    const next = shown[above(from - 2)];
    const half = from + scroller.clientHeight / 2;
    const past = ends ? Infinity : next && next.top <= half ? next.top + 1 : from - 2;
    const at = shown[above(past) - 1]?.row ?? 0;
    const under = crossings.some((block) => block.from < from && from < block.to);
    if (at === current && under === covered) return;
    tell(TocMessage.Read({ current: (current = at), covered: (covered = under) }));
  };

  const standLens = (kept: Stand[], end: number) => {
    poses?.cancel();
    poses = undefined;
    const reach = scroller.scrollHeight - scroller.clientHeight;
    if (!kept.length || reach > 0) lens.style.removeProperty("--lf-toc-lens");
    if (!kept.length) return;
    const map = [...kept, { top: end, at: box.clientHeight }];
    const on = (top: number) => {
      const next = leading(map.length, (index) => map[index]!.top <= top);
      const [a, b] = [map[next - 1], map[next]];
      if (!a || !b) return (a ?? b)!.at;
      return a.at + ((top - a.top) / (b.top - a.top)) * (b.at - a.at);
    };
    const style = getComputedStyle(scroller);
    const topInset = Number.parseFloat(style.scrollPaddingTop) || 0;
    const bottomInset = Number.parseFloat(style.scrollPaddingBottom) || 0;
    const band = scroller.clientHeight - topInset - bottomInset;
    const pose = (scrolled: number) => {
      const from = on(scrolled + topInset);
      const length = Math.max(14, on(scrolled + topInset + band) - from);
      return `translateY(${layoutPx(from)}) scaleY(${length})`;
    };
    if (reach <= 0) {
      lens.style.setProperty("--lf-toc-lens", pose(0));
      return;
    }
    const bends = map.flatMap(({ top }) => [top - topInset, top - topInset - band]);
    const stops = [0, ...bends.filter((at) => at > 0 && at < reach), reach];
    const frames = stops
      .sort((a, b) => a - b)
      .map((at) => ({ offset: at / reach, transform: pose(at) }));
    poses = new Animation(
      new KeyframeEffect(lens, frames, { fill: "both", duration: reach }),
    );
  };

  const measure = () => {
    if (!starts.every((start) => start.isConnected)) return again();
    const zero = scroller.scrollTop - (root ? 0 : scroller.getBoundingClientRect().top);
    const topOf = (node: Element) =>
      node === scroller ? 0 : node.getBoundingClientRect().top + zero;
    let top = -Infinity;
    shown = starts.flatMap((start, row) => {
      if (start !== main && !start.checkVisibility()) return [];
      top = Math.max(top, topOf(start));
      return [{ row, top, at: 0 }];
    });
    const mapped = getComputedStyle(lens).display !== "none";
    let off: number[] = [];
    crossings = [];
    if (mapped) {
      const map = box.closest("lf-toc")!.getBoundingClientRect();
      for (const block of main.querySelectorAll('[data-lf-space="available"]')) {
        const rect = block.getBoundingClientRect();
        if (overlapsAcross(rect, map))
          crossings.push({
            from: scroller.scrollTop + rect.top - map.bottom,
            to: scroller.scrollTop + rect.bottom - map.top,
          });
      }
      const foot = parseFloat(getComputedStyle(main).paddingBottom);
      const end = Math.max(topOf(main) + main.scrollHeight - foot, top + 1);
      const kept = shown.length ? fit(box, links, shown, end) : [];
      kept.forEach(({ row, at }, index) => {
        const { style } = links[row]!.parentElement!;
        const reach = (kept[index + 1]?.at ?? box.clientHeight) - at;
        style.setProperty("--lf-toc-at", layoutPx(at));
        style.setProperty("--lf-toc-reach", layoutPx(Math.max(0, reach)));
      });
      standLens(kept, end);
      const on = new Set(kept.map(({ row }) => row));
      off = links.flatMap((_, row) => (on.has(row) ? [] : [row]));
    }
    const now = `${mapped} ${off}`;
    if (now !== fitted) tell(TocMessage.Fitted({ mapped, off }));
    fitted = now;
    read();
  };

  const soon = () => {
    cancelRender(frame);
    frame = nextRender(measure);
  };
  const heard = new AbortController();
  const { signal } = heard;
  const sizes = sizeObserver(measure);
  const held = main === scroller ? main.children : [main];
  // Observing a box delivers its size, which is the first measurement. One made before
  // the page is presented is made again on the page as its record leaves it.
  for (const node of new Set([box, ...held, ...starts])) sizes.observe(node);
  void afterPresentation(() => signal.aborted || !fitted || measure());
  (root ? document : scroller).addEventListener("scroll", read, {
    passive: true,
    signal,
  });
  for (const change of ["toggle", "lf-layout"])
    main.addEventListener(change, soon, { capture: true, signal });
  addEventListener("resize", soon, { signal });
  return () => {
    heard.abort();
    cancelRender(frame);
    sizes.disconnect();
    poses?.cancel();
  };
}

/** Tell whether the pointer came onto the map past its own box, where only words that Go-to
 *  or focus was showing reach it, until it comes to the box itself. Hovering such words
 *  isn't pointing at the map, so it doesn't keep them over the page. */
function followPointer(map: Element, tell: (message: typeof TocMessage.Type) => void) {
  const heard = new AbortController();
  let strayed = false;
  const hear = ({ type, clientX }: PointerEvent) => {
    if (type === "pointermove" && !strayed) return;
    const { left, right } = map.getBoundingClientRect();
    const past = map.matches(":dir(rtl)") ? clientX < left : clientX > right;
    if (past !== strayed) tell(TocMessage.Pointed({ strayed: (strayed = past) }));
  };
  for (const type of ["pointerenter", "pointermove"] as const)
    map.addEventListener(type, hear as EventListener, { signal: heard.signal });
  return () => heard.abort();
}

export const TocMessage = UiSchema.TaggedEnum({
  Read: { current: Schema.Number, covered: Schema.Boolean },
  Fitted: { mapped: Schema.Boolean, off: Schema.Array(Schema.Number) },
  Pointed: { strayed: Schema.Boolean },
  Entered: {},
  Left: {},
  Folded: { open: Schema.Boolean },
  Chose: { row: Schema.Number },
});

const keyArgs = { id: Schema.String, maxLevel: Schema.Number };

export const FollowPage = Mount.makeStream(
  "Toc.FollowPage",
  { args: keyArgs },
  (box: HTMLElement, initial, changes) =>
    Stream.callback<typeof TocMessage.Type, never, AtomRegistry.AtomRegistry>((queue) =>
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        let { id, maxLevel }: Key = initial;
        let stop = () => {};
        yield* Effect.addFinalizer(() => Effect.sync(() => stop()));
        const unpoint = followPointer(box.closest("lf-toc")!, (message) =>
          Queue.offerUnsafe(queue, message),
        );
        yield* Effect.addFinalizer(() => Effect.sync(unpoint));
        const start = (cause: object) => {
          stop();
          registry.set(drawing, cause);
          stop = follow(
            box,
            registry.get(drawnAtom({ id, maxLevel })),
            (message) => Queue.offerUnsafe(queue, message),
            () => start({}),
          );
        };
        yield* Stream.runForEach(
          Stream.merge(
            changes,
            Stream.fromEventListener<Event>(document, "lf-page-interface"),
          ),
          (next) =>
            Effect.sync(() => {
              if (!(next instanceof Event)) ({ id, maxLevel } = next);
              start(next);
            }),
        );
      }),
    ),
);

/** Go to a section with no address, opening the folds around it. */
const GoToSection = Command.make(
  "Toc.GoToSection",
  { args: { ...keyArgs, row: Schema.Number } },
  ({ row, id, maxLevel }) =>
    Effect.sync(() => {
      const target = readAtom(drawnAtom({ id, maxLevel })).starts[row];
      if (!(target instanceof HTMLElement)) return Component.noop;
      history.pushState(null, "");
      for (let at: Element | null = target; at; at = at.parentElement)
        if (at instanceof HTMLDetailsElement && !at.open) at.open = true;
        else if (at.getAttribute("hidden") === "until-found")
          at.dispatchEvent(new Event("beforematch", { bubbles: true }));
      scrollIntoView(target, { block: "start" });
      Focus.to(target, "move");
      return Component.noop;
    }),
);

const props = Schema.Struct(widgetProps);
const keyOf = ({ id = "", attrs }: typeof props.Type): Key => ({
  id,
  maxLevel: Number(attrs["max-level"] ?? 6),
});

const marksWords = ({ matches, questions, threads, changes }: Marks) =>
  [
    matches && counted(matches, "match", "matches"),
    questions && counted(questions, "question"),
    threads && counted(threads, "thread"),
    changes && counted(changes, "change"),
  ]
    .filter(Boolean)
    .join(" · ");

export const TocKept = Kept.atom({
  key: "fold",
  schema: Schema.NullOr(Schema.Boolean),
  defaultValue: () => null,
});

const openOf = (kept: boolean | null, attrs: (typeof props.Type)["attrs"]) =>
  kept ?? attrs.open !== undefined;

export const Toc = Html.component({
  name: "Toc",
  props,
  model: Schema.Struct({
    held: Schema.Boolean,
    current: Schema.Number,
    covered: Schema.Boolean,
    strayed: Schema.Boolean,
    mapped: Schema.Boolean,
    off: Schema.Array(Schema.Number),
  }),
  message: TocMessage,
  reads: {
    fold: { provider: TocKept, select: (_model, props) => props },
    rows: { provider: TocRows, select: (_model, props) => keyOf(props) },
  },
}).make({
  init: () => ({
    held: false,
    current: 0,
    covered: false,
    strayed: false,
    mapped: false,
    off: [],
  }),
  update: {
    Read: ($, { current, covered }) => $.evolve({ current, covered }),
    Fitted: ($, { mapped, off }) => $.evolve({ mapped, off }),
    Pointed: ($, { strayed }) => $.evolve({ strayed }),
    // Focus entering the map opens the list, so a window narrowed around it keeps it.
    Entered: ($) => $.evolve({ held: true }),
    Left: ($) => ($.model.mapped ? $.evolve({ held: false }) : $),
    Folded: ($, { open }) =>
      open === (openOf($.reads.fold, $.props.attrs) || $.model.held)
        ? $
        : $.evolve({ held: false }).run(TocKept.set($.props, open)),
    Chose: ($, { row }) => $.run(GoToSection.make({ ...keyOf($.props), row })),
  },
  view: (h, model) => {
    const { rows } = h.reads;
    const off = new Set(model.off);
    let standing = 0;
    let current = 0;
    const marks = rows.map(() => NOTHING);
    rows.forEach((row, index) => {
      if (!off.has(index)) standing = index;
      if (index === model.current) current = standing;
      marks[standing] = plus(marks[standing]!, row.marks);
    });
    const item = ({ key, label, href, depth }: Row, index: number) => {
      const held = marks[index]!;
      const link = h.a
        .class("lf-toc-link")
        .attr("href", href ?? "#")
        .attr("aria-current", index === current ? "location" : undefined)
        .attr("data-lf-toc-on", off.has(index) ? undefined : "");
      return h.li
        .key(key)
        .class(index ? "" : "lf-toc-start")
        .attr("data-lf-depth", String(depth))
        .attr("data-lf-toc-off", off.has(index) ? "" : undefined)
        .style({ "--lf-toc-depth": String(depth) })
        .attr(
          "data-lf-toc-mark",
          held.questions ? "question" : held.threads ? "thread" : undefined,
        )
        .attr("data-lf-toc-changed", held.changes ? "" : undefined)
        .attr(
          "data-lf-toc-match",
          held.active ? "active" : held.matches ? "match" : undefined,
        )
        .children(
          tooltip(
            h,
            (href
              ? link
              : link.on("click", () => TocMessage.Chose({ row: index }), {
                  preventDefault: "always",
                })
            ).children(renderInline(h, label)),
            { key: `row:${key}`, side: "inline-end", detail: [marksWords(held)] },
          ),
          h.span.class("lf-toc-marker").attr("aria-hidden", "true"),
        );
    };
    const marked = {
      "data-lf-toc-empty": rows.length ? undefined : "",
      "data-lf-toc-covered": model.covered ? "" : undefined,
      "data-lf-toc-strayed": model.strayed ? "" : undefined,
    };
    return renderHost(h, (root) =>
      root.attrs(marked).children(
        h.nav
          .class("lf-toc-nav lf-ui")
          .attr("aria-label", "On this page")
          .attr("data-lf-gen", "1")
          .children(
            h.details
              .class("lf-toc-disclosure")
              .open(openOf(h.reads.fold, h.props.attrs) || model.held)
              .on("toggle", ({ open }) => TocMessage.Folded({ open }))
              .children(
                h.summary
                  .class("lf-toc-toggle lf-label lf-disclosure-marker")
                  .attrs({ "data-lf-gen": "1", "data-lf-said": "" })
                  .children("On this page"),
                h.div
                  .class("lf-toc-rows")
                  .on("focusin", () => TocMessage.Entered())
                  .on("focusout", ({ within }) =>
                    within ? undefined : TocMessage.Left(),
                  )
                  .onMount(FollowPage(keyOf(h.props)))
                  .children(
                    h.span.class("lf-toc-window").attr("aria-hidden", "true"),
                    h.ol.children(rows.map(item)),
                  ),
              ),
          ),
      ),
    );
  },
});

export default Toc satisfies WidgetComponent;
