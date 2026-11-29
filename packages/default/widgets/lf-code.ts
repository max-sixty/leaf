/* A code excerpt with numbered lines, highlighted ranges, and remarks docked at the
 * lines they name. Every number from the first shown line to the last addresses a
 * row, including omitted lines, which address the elision that stands for them.
 * Notes inside a gap caption the elision; notes outside the excerpt stand at its
 * foot. Shiki colors the whole source before tokenLines cuts the tokens at newlines,
 * so a string or comment that spans lines keeps its color.
 *
 * The view places an empty outlet between the lines a note reads between. The
 * connection moves the authored lf-note into it, keeping code and prose in one
 * native selection range. Effect UI has no outlet for a retained authored node.
 * The authored pre stays visible while the coloring Mount's marker stands. The
 * marker holds Leaf's presentation until the colored view commits or closes.
 *
 * The reader's wrap (w) and notes (n, or the toolbar mark) choices last for the tab,
 * across revisions. Wrapping preserves the sideways reading position for when the
 * reader unwraps. Print always wraps and shows notes. When notes are hidden, a
 * numbered line with a docked note keeps its number in the accent, so the reader
 * sees where the notes were. The maintainer's choice is a toolbar mark, which shows
 * while the pointer or focus is on the block, including when a tap focuses it.
 * A word above the block would reserve a strip of room over every block with notes.
 * Leaf contributes Copy to the toolbar and reads the original source from lfCopy.
 *
 * playhead marks a range supplied by the widget named by for, or by a plain host.
 * Its first value only marks. Later values keep the first marked row between 15%
 * and 70% of its own scrolling pane. A gesture in that pane suspends following
 * until the reader acts on the followed widget. Following never scrolls the page.
 * Resuming when a marked line comes into view would take the pane from a reader
 * who has scrolled up to read the lede. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { declare, defineWidget, Keys, type DrawnRow } from "/runtime/effect-widget.js";
import { KeepInTab } from "/runtime/widget-services.js";
import {
  move,
  onUserInput,
  scrollersOf,
  setChildLists,
  tabStore,
} from "/runtime/portable-api.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { bodyText } from "/runtime/lib/data-body.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";
import { codeLanguage, syntax, tokenLines } from "/runtime/lib/syntax-tokens.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";

// An input event from the followed widget may come from script. Only the document's
// reading of the user's own gestures counts as taking or giving up the pane.
const hands = new WeakMap<EventTarget, number>();
let gestures = 0;
const HAND = new Set(["pointerdown", "wheel", "touchstart", "keydown"]);
onUserInput((event: Event) => {
  if (!HAND.has(event.type)) return;
  gestures += 1;
  for (const node of event.composedPath()) hands.set(node, gestures);
});

const spans = (spec: string | null) =>
  (spec ? spec.split(",") : []).map((part) => {
    const [start, end] = part.split("-");
    const from = Number(start);
    return { from, to: end === undefined ? from : Number(end) };
  });

const addressedBy = (spec: string | null) => {
  const ranges = spans(spec);
  return (from: number, to = from) =>
    ranges.some((range) => range.from <= to && from <= range.to);
};

// One number per actual source line, even if the excerpt declares a vast range.
function* numbering(spec: string | null): Generator<number, never> {
  let last = 0;
  for (const { from, to } of spans(spec))
    for (let n = from; n <= to; n++) {
      last = n;
      yield n;
    }
  while (true) yield ++last;
}

const Token = Schema.Struct({
  text: Schema.String,
  style: Schema.String,
});
const Lines = Schema.Array(Schema.Array(Token));
type Lines = typeof Lines.Type;

function indentOf(tokens: Lines[number]) {
  const leading =
    tokens
      .map(({ text }) => text)
      .join("")
      .match(/^[ \t]*/)?.[0] ?? "";
  let columns = 0;
  for (const char of leading)
    columns = char === "\t" ? columns - (columns % 8) + 8 : columns + 1;
  return columns;
}

type Row =
  | {
      kind: "line";
      from: number;
      tokens: Lines[number];
      indent: number;
      notes: number[];
    }
  | { kind: "elided"; from: number; to: number; notes: number[] };

/** Number the body and place each note by its index in the authored children. */
export function rowsOf(
  lines: Lines,
  spec: string | null,
  authoredNotes: readonly { at: number }[],
) {
  const numbers = numbering(spec);
  const indexed = authoredNotes.map(({ at }, index) => ({ at, index }));
  const byLine = Map.groupBy(indexed, ({ at }) => at);
  const sorted = [...byLine].sort(([a], [b]) => a - b).values();
  let next = sorted.next();
  const rows: Row[] = [];
  const placed = new Map<number, Row>();
  const add = (row: Row) => {
    rows.push(row);
    for (const index of row.notes) placed.set(index, row);
  };
  let last = 0;
  for (const tokens of lines) {
    const from = numbers.next().value;
    if (last && from > last + 1) {
      const notes: number[] = [];
      while (!next.done && next.value[0] < from) {
        const [at, group] = next.value;
        if (at > last) notes.push(...group.map(({ index }) => index));
        next = sorted.next();
      }
      add({ kind: "elided", from: last + 1, to: from - 1, notes });
    }
    const notes = byLine.get(from)?.map(({ index }) => index) ?? [];
    add({ kind: "line", from, tokens, indent: indentOf(tokens), notes });
    last = from;
  }
  // Where two ranges quote the same line, its note stands at the last copy.
  for (const row of rows)
    row.notes = row.notes.filter((index) => placed.get(index) === row);
  return {
    rows,
    last,
    foot: [...authoredNotes.keys()].filter((index) => !placed.has(index)),
  };
}

const ElementNode = Schema.instanceOf(HTMLElement).annotate({
  toEquivalence: () => (a: HTMLElement, b: HTMLElement) => a === b,
});
const ReadingProps = {
  notes: Schema.Array(Schema.Struct({ at: Schema.Number, node: ElementNode })),
  playhead: Schema.optional(Schema.NullOr(Schema.String)),
};
const Props = Schema.Struct({
  ...ReadingProps,
  host: ElementNode,
  source: Schema.String,
  language: Schema.NullOr(Schema.String),
  lines: Schema.NullOr(Schema.String),
  hi: Schema.NullOr(Schema.String),
  interactive: Schema.Boolean,
  initialWrapTitle: Schema.declare(
    (value): value is () => string => typeof value === "function",
  ),
  savedWrap: Schema.NullOr(Schema.String),
  savedNotes: Schema.NullOr(Schema.String),
});
const Model = Schema.Struct({
  colored: Schema.NullOr(Lines),
  wrap: Schema.NullOr(Schema.Boolean),
  horizontal: Schema.Number,
  notesShown: Schema.Boolean,
});
const Message = UiSchema.TaggedEnum({
  CompletedColorCode: { lines: Lines },
  PressedWrap: {},
  CompletedReadCodeWrap: { wrapped: Schema.Boolean, horizontal: Schema.Number },
  PressedNotes: {},
});
type Msg = typeof Message.Type;

const Source = Html.ref("code-source", "pre");
const PlayheadRow = Html.ref("code-playhead", "span");
const wrapKey = (id: string) => `code-wrap:${id}`;
const notesKey = (id: string) => `code-notes:${id}`;

const ColorCode = Mount.make(
  "ColorCode",
  { args: { host: ElementNode, source: Schema.String, language: Schema.String } },
  (_marker: HTMLElement, { host, source, language }) =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const { promise, resolve } = Promise.withResolvers<void>();
          host.dispatchEvent(new PendingTaskEvent(promise));
          return resolve;
        }),
        (settle) => Effect.sync(settle),
      );
      const { tokens } = yield* Effect.promise(() => syntax(source, language));
      return Message.CompletedColorCode({
        lines: tokenLines(tokens).map((line) =>
          line.map(({ text, style }) => ({
            text,
            style: Object.entries(style)
              .map(([name, value]) => `${name}: ${value}`)
              .join("; "),
          })),
        ),
      });
    }),
);

function rowsAt(pre: HTMLElement, key: string | null) {
  const includes = addressedBy(key);
  return [
    ...pre.querySelectorAll<HTMLElement>(
      ":scope > .lf-code-line, :scope > .lf-code-elided",
    ),
  ].filter(({ dataset }) =>
    dataset.lfLine === undefined
      ? includes(Number(dataset.lfFrom), Number(dataset.lfTo))
      : includes(Number(dataset.lfLine)),
  );
}

const noteOutlets =
  ":scope > .lf-code-note, :scope > .lf-code-elided > .lf-code-caption";

const ConnectCode = Mount.make(
  "ConnectCode",
  { args: { host: ElementNode, ...ReadingProps } },
  (pre: HTMLPreElement, { host, notes, playhead }, changes) =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const origins = notes.map(({ node }) => ({ node, before: node.nextSibling }));
          const outlets = pre.querySelectorAll<HTMLElement>(noteOutlets);
          const lists = [...outlets].map((outlet): [HTMLElement, HTMLElement[]] => {
            const note = notes[Number(outlet.dataset.lfCodeNote)];
            return [outlet, note ? [note.node] : []];
          });
          setChildLists(lists);
          const bar = pre.parentElement?.querySelector<HTMLElement>(
            ":scope > .lf-code-bar",
          );
          if (bar) pre.lfBar = bar;
          declare(pre, { lfElementsFor: (key) => rowsAt(pre, key) });
          host.classList.toggle("lf-rendered", true);
          return () => {
            for (const { node, before } of origins.toReversed())
              move(host, node, before?.parentNode === host ? before : null);
            host.classList.toggle("lf-rendered", false);
          };
        }),
        (release) => Effect.sync(release),
      );
      const refs = yield* Renderer.Refs;
      let arrived = playhead != null;
      let previous = playhead;
      yield* Stream.runForEach(changes, ({ playhead: next }) => {
        const follows = arrived && next != null && next !== previous;
        previous = next;
        arrived ||= next != null;
        return follows
          ? Effect.map(refs.lookup(PlayheadRow), (row) => {
              if (Option.isSome(row)) follow(row.value, host);
            })
          : Effect.void;
      });
      return Component.noop;
    }),
);

const wraps = (pre: Element | null | undefined) => {
  const line = pre?.querySelector(".lf-code-line");
  return !line || getComputedStyle(line).whiteSpace !== "pre";
};

export const ReadCodeWrap = Command.make("ReadCodeWrap", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const pre = Option.getOrNull(yield* refs.lookup(Source));
    if (!pre) return Component.noop;
    const wrapped = wraps(pre);
    return Message.CompletedReadCodeWrap({ wrapped, horizontal: pre.scrollLeft });
  }),
);

export const RefreshCodeLayout = Command.make(
  "RefreshCodeLayout",
  { args: { horizontal: Schema.optional(Schema.Number) } },
  ({ horizontal }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const pre = Option.getOrNull(yield* refs.lookup(Source));
      if (horizontal) pre?.scrollTo({ left: horizontal, behavior: "instant" });
      if (pre) layoutChanged(pre);
      return Component.noop;
    }),
);

function follow(row: HTMLSpanElement, host: HTMLElement) {
  if (!row.checkVisibility()) return;
  const [scroller] = scrollersOf(row);
  if (!scroller || scroller === document.scrollingElement) return;
  const root = host.getRootNode();
  const id = host.getAttribute("for");
  const followed =
    id && (root instanceof Document || root instanceof ShadowRoot)
      ? root.getElementById(id)
      : null;
  if ((hands.get(scroller) ?? 0) > (followed ? (hands.get(followed) ?? 0) : 0)) return;
  const frame = scroller.getBoundingClientRect();
  const { top, bottom } = row.getBoundingClientRect();
  if (
    top < frame.top + frame.height * 0.15 ||
    bottom > frame.top + frame.height * 0.7
  ) {
    const to = scroller.scrollTop + top - frame.top - frame.height / 3;
    if (scrollMoves(scroller, { top: to }))
      scroller.scrollTo({ top: to, behavior: "instant" });
  }
}

function drawRow(
  h: Html.H<Msg>,
  row: Row,
  index: number,
  hi: boolean,
  mark: "first" | "marked" | null,
) {
  const { from, notes } = row;
  const elided = row.kind === "elided";
  const inset = !elided && row.indent ? `--lf-code-indent: ${row.indent}` : undefined;
  const span = h.span;
  const drawn = (mark === "first" ? span.ref(PlayheadRow) : span)
    .key(`row-${index}`)
    .class(elided ? "lf-code-elided" : "lf-code-line")
    .attrs({
      "data-lf-hi": hi ? "" : undefined,
      "data-lf-quiet": hi ? "highlighted" : undefined,
      "data-lf-at": mark ? "" : undefined,
    });
  if (elided) {
    const count = row.to - from + 1;
    return [
      drawn
        .attrs({
          "data-lf-from": String(from),
          "data-lf-to": String(row.to),
          "data-lf-elided": `${count} line${count === 1 ? "" : "s"}`,
        })
        .children(...notes.map((index) => drawNote(h, index, "caption"))),
    ];
  }
  return [
    drawn
      .attr("data-lf-line", String(from))
      .attr("style", inset)
      .children(
        ...row.tokens.map(({ text, style }) =>
          style
            ? h.span.attr("data-lf-syn", "").attr("style", style).children(text)
            : text,
        ),
        "\n",
      ),
    ...notes.map((index) => drawNote(h, index, "note", inset)),
  ];
}

function drawNote(
  h: Html.H<Msg>,
  index: number,
  kind: "note" | "caption",
  inset?: string,
) {
  return h.span
    .key(`note-${index}`)
    .class(`lf-code-${kind}`)
    .attr("data-lf-code-note", String(index))
    .attr("style", inset);
}

export const Code = Html.component({
  name: "Code",
  props: Props,
  model: Model,
  message: Message,
}).make({
  init: ({ props }) => ({
    colored: null,
    wrap: props.savedWrap === null ? null : props.savedWrap === "true",
    horizontal: 0,
    notesShown: props.savedNotes !== "hidden",
  }),
  update: {
    CompletedColorCode: ($, { lines }) => $.evolve({ colored: lines }),
    PressedWrap: ($) => $.run(ReadCodeWrap.make()),
    CompletedReadCodeWrap: ($, { wrapped, horizontal }) => {
      const offset = wrapped ? $.model.horizontal : horizontal;
      return $.evolve({ wrap: !wrapped, horizontal: offset }).run(
        KeepInTab.make({ key: wrapKey($.props.host.id), value: String(!wrapped) }),
        RefreshCodeLayout.make({ horizontal: wrapped ? offset : undefined }),
      );
    },
    PressedNotes: ($) => {
      const notesShown = !$.model.notesShown;
      return $.evolve({ notesShown }).run(
        KeepInTab.make({
          key: notesKey($.props.host.id),
          value: notesShown ? "shown" : "hidden",
        }),
        RefreshCodeLayout.make({}),
      );
    },
  },
  view: (h, { colored, wrap, notesShown }) => {
    const {
      host,
      source,
      language,
      lines,
      notes,
      hi,
      playhead,
      interactive,
      initialWrapTitle,
    } = h.props;
    if (colored === null && language)
      return h.span.attr("hidden", "").onMount(ColorCode({ host, source, language }));

    const { rows, last, foot } = rowsOf(
      colored ?? source.split("\n").map((text) => [{ text, style: "" }]),
      lines,
      notes,
    );
    const highlighted = addressedBy(hi);
    const marked = addressedBy(playhead ?? null);
    let markedAny = false;
    const hasNotesControl = interactive && notes.length > 0;
    const notesLabel = notesShown
      ? "Hide notes"
      : `Show ${notes.length} note${notes.length === 1 ? "" : "s"}`;

    return h.div
      .class("lf-code-frame")
      .children(
        h.pre
          .ref(Source)
          .class("lf-code-source")
          .attrs({
            "data-lf-reader-wrap": wrap === null ? undefined : wrap ? "wrap" : "scroll",
            "data-lf-code-folded": notesShown ? undefined : "",
            tabindex: "0",
            "data-lf-carry": "source",
            "data-lf-copy": "code",
            style: `--lf-code-digits: ${String(last).length}`,
          })
          .prop("lfCopy", () => source)
          .onMount(ConnectCode({ host, notes, playhead }))
          .children(
            ...rows.flatMap((row, index) => {
              const to = row.kind === "elided" ? row.to : row.from;
              const at = marked(row.from, to);
              const mark = at ? (markedAny ? "marked" : "first") : null;
              markedAny ||= at;
              return drawRow(h, row, index, highlighted(row.from, to), mark);
            }),
            ...foot.map((index) => drawNote(h, index, "note")),
          ),
        interactive
          ? h.div
              .attrs(offerAttributes("div", "lf-code-bar lf-mark-bar"))
              .attr("data-lf-joined", "")
              .children(
                hasNotesControl
                  ? actionPress(h, "mark", "lf-code-notes-toggle", notesLabel, {
                      action: notesShown ? "collapse-all" : "expand-all",
                    })
                  : null,
              )
          : null,
      )
      .onMount(
        Keys<Msg>({
          scope: {
            title: "On a code block",
            rows: [
              {
                id: "code.wrap",
                keys: ["w"],
                title:
                  wrap === null
                    ? initialWrapTitle
                    : wrap
                      ? "unwrap lines"
                      : "wrap lines",
                message: Message.PressedWrap(),
              },
              ...(hasNotesControl
                ? [
                    {
                      id: "code.notes",
                      keys: ["n"],
                      title: notesShown ? "hide notes" : "show notes",
                      control: ".lf-code-notes-toggle",
                      touch: false,
                      message: Message.PressedNotes(),
                    } satisfies DrawnRow<Msg>,
                  ]
                : []),
            ],
          },
        }),
      );
  },
});

const sourceSelector = ":scope > [data-lf-gen] > .lf-code-frame > .lf-code-source";

function notesOf(host: HTMLElement) {
  const undocked = [...host.querySelectorAll<HTMLElement>(":scope > lf-note")];
  const pre = host.querySelector(sourceSelector);
  if (!pre) return undocked;

  // A descendant can reconnect during docking and ask the adapter to reread. Keep
  // authored order whether a note is still at the host or already in its outlet.
  const placed = new Map<number, HTMLElement>();
  for (const outlet of pre.querySelectorAll<HTMLElement>(noteOutlets)) {
    const note = outlet.querySelector<HTMLElement>(":scope > lf-note");
    if (note) placed.set(Number(outlet.dataset.lfCodeNote), note);
  }
  let index = 0;
  return Array.from(
    { length: placed.size + undocked.length },
    (_, at) => placed.get(at) ?? undocked[index++],
  ).filter((node) => node !== undefined);
}

defineWidget("lf-code", Code, {
  properties: ["playhead"],
  inputs: (host) => ({
    host,
    source: bodyText(host),
    language: codeLanguage(host) ?? null,
    lines: host.getAttribute("lines"),
    hi: host.getAttribute("hi"),
    notes: notesOf(host).map((node) => ({ node, at: Number(node.getAttribute("at")) })),
    interactive: document.documentElement.hasAttribute("data-lf-interactive"),
    initialWrapTitle: () =>
      wraps(host.querySelector(sourceSelector)) ? "unwrap lines" : "wrap lines",
    savedWrap: tabStore.get(wrapKey(host.id)),
    savedNotes: tabStore.get(notesKey(host.id)),
  }),
});
