/* A code excerpt with numbered lines, highlighted ranges, and remarks docked at the
 * lines they name. Every number from the first shown line to the last addresses a
 * row, including omitted lines, which address the elision that stands for them.
 * Notes inside a gap caption the elision; notes outside the excerpt stand at its
 * foot. Shiki colors the whole source before tokenLines cuts the tokens at newlines,
 * so a string or comment that spans lines keeps its color.
 *
 * The view places an outlet between the lines a note reads between, where the
 * adapter's `Outlet` places the authored lf-note, keeping code and prose in one native
 * selection range.
 * The authored pre stays visible while the coloring query first loads, and
 * `HoldPresentation` holds Leaf's presentation while any coloring loads.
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
  AsyncResult,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Query,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  authoredChildren,
  declare,
  defineWidget,
  HoldPresentation,
  Contribute,
  Members,
  Outlet,
  type DrawnRow,
  widgetProps,
} from "/runtime/effect-widget.js";
import { onUserInput, scrollersOf } from "/runtime/portable-api.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { bodyText } from "/runtime/lib/data-body.js";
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

const Playhead = Schema.optional(Schema.NullOr(Schema.String));
const Props = Schema.Struct({
  // Each authored note's line, and its place among the author's children
  // (`authoredChildren`), where its outlet finds it.
  notes: Schema.Array(Schema.Struct({ at: Schema.Number, place: Schema.Number })),
  playhead: Playhead,
  source: Schema.String,
  language: Schema.NullOr(Schema.String),
  lines: Schema.NullOr(Schema.String),
  hi: Schema.NullOr(Schema.String),
  interactive: Schema.Boolean,
  initialWrapTitle: Schema.declare(
    (value): value is () => string => typeof value === "function",
  ),
  kept: widgetProps.kept,
});
const Model = Schema.Struct({
  wrap: Schema.NullOr(Schema.Boolean),
  horizontal: Schema.Number,
  notesShown: Schema.Boolean,
});
const Message = UiSchema.TaggedEnum({
  PressedWrap: {},
  CompletedReadCodeWrap: { wrapped: Schema.Boolean, horizontal: Schema.Number },
  PressedNotes: {},
});
type Msg = typeof Message.Type;

const Source = Html.ref("code-source", "pre");
const PlayheadRow = Html.ref("code-playhead", "span");

/** The source's lines, each a run of tokens whose `style` is Shiki's declarations. */
export class ColorCode extends Query.Service<ColorCode>()("lf-code/ColorCode", {
  args: { source: Schema.String, language: Schema.String },
  success: Lines,
  staleTime: "Infinity",
}) {}

const colorCode = ColorCode.toLayer(({ source, language }) =>
  Effect.promise(() => syntax(source, language)).pipe(
    Effect.map(({ tokens }) =>
      tokenLines(tokens).map((line) =>
        line.map(({ text, style }) => ({
          text,
          style: Object.entries(style)
            .map(([name, value]) => `${name}: ${value}`)
            .join("; "),
        })),
      ),
    ),
  ),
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

const ConnectCode = Mount.make(
  "ConnectCode",
  { args: { playhead: Playhead } },
  (pre: HTMLPreElement, { playhead }, changes) =>
    Effect.gen(function* () {
      // The block: the frame, the view's own node, stands in the box defineWidget
      // draws the view in, directly in the block, whatever tag defines it.
      const host = pre.closest(".lf-code-frame")!.parentElement!
        .parentElement as HTMLElement;
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const bar = pre.parentElement?.querySelector<HTMLElement>(
            ":scope > .lf-code-bar",
          );
          if (bar) pre.lfBar = bar;
          const undeclare = declare(pre, { lfElementsFor: (key) => rowsAt(pre, key) });
          host.classList.toggle("lf-rendered", true);
          return () => {
            undeclare();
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
  places: readonly number[],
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
        .children(notes.map((index) => drawNote(h, index, "caption", places[index]))),
    ];
  }
  return [
    drawn
      .attr("data-lf-line", String(from))
      .attr("style", inset)
      .children(
        row.tokens.map(({ text, style }) =>
          style
            ? h.span.attr("data-lf-syn", "").attr("style", style).children(text)
            : text,
        ),
        "\n",
      ),
    ...notes.map((index) => drawNote(h, index, "note", places[index], inset)),
  ];
}

// A note's outlet, between the lines the note reads between, where the adapter's
// `Outlet` places the authored note, at `place` among the author's children.
function drawNote(
  h: Html.H<Msg>,
  index: number,
  kind: "note" | "caption",
  place: number | undefined,
  inset?: string,
) {
  return h.span
    .key(`note-${index}`)
    .class(`lf-code-${kind}`)
    .attr("style", inset)
    .onMount(Outlet({ children: place === undefined ? [] : [place] }));
}

export const Code = Html.component({
  name: "Code",
  props: Props,
  model: Model,
  message: Message,
  queries: {
    colored: {
      query: ColorCode,
      args: ({ props: { source, language } }) =>
        language ? { source, language } : undefined,
    },
  },
  reads: {
    members: {
      owner: Members,
      optional: true,
      // How the reader set the block to read, which the tab keeps.
      report: ({ wrap, notesShown }) => ({ wrap: wrap ?? undefined, notesShown }),
    },
  },
}).make({
  init: ({ props }) => ({
    wrap: typeof props.kept?.wrap === "boolean" ? props.kept.wrap : null,
    horizontal: 0,
    notesShown: props.kept?.notesShown !== false,
  }),
  update: {
    PressedWrap: ($) => $.run(ReadCodeWrap.make()),
    CompletedReadCodeWrap: ($, { wrapped, horizontal }) => {
      const offset = wrapped ? $.model.horizontal : horizontal;
      return $.evolve({ wrap: !wrapped, horizontal: offset }).run(
        RefreshCodeLayout.make({ horizontal: wrapped ? offset : undefined }),
      );
    },
    PressedNotes: ($) => {
      const notesShown = !$.model.notesShown;
      return $.evolve({ notesShown }).run(RefreshCodeLayout.make({}));
    },
  },
  subscriptions: ({ queries }) => [queries.colored.waiting && HoldPresentation()],
  view: (h, { wrap, notesShown }) => {
    const {
      source,
      language,
      lines,
      notes,
      hi,
      playhead,
      interactive,
      initialWrapTitle,
    } = h.props;
    const colored = h.queries.colored;
    if (language && AsyncResult.isInitial(colored)) return h.text("");

    // A source colored before draws plain, in the same nodes, while its new
    // coloring loads.
    const { rows, last, foot } = rowsOf(
      AsyncResult.isSuccess(colored) && !colored.waiting
        ? colored.value
        : source.split("\n").map((text) => [{ text, style: "" }]),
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
            "data-lf-scroll": "",
            "data-lf-reader-wrap": wrap === null ? undefined : wrap ? "wrap" : "scroll",
            "data-lf-code-folded": notesShown ? undefined : "",
            tabindex: "0",
            "data-lf-carry": "source",
            "data-lf-copy": "code",
            style: `--lf-code-digits: ${String(last).length}`,
          })
          .prop("lfCopy", () => source)
          .onMount(ConnectCode({ playhead }))
          .children(
            rows.flatMap((row, index) => {
              const to = row.kind === "elided" ? row.to : row.from;
              const at = marked(row.from, to);
              const mark = at ? (markedAny ? "marked" : "first") : null;
              markedAny ||= at;
              return drawRow(
                h,
                row,
                index,
                highlighted(row.from, to),
                mark,
                notes.map(({ place }) => place),
              );
            }),
            foot.map((index) => drawNote(h, index, "note", notes[index]?.place)),
          ),
        interactive
          ? h.div
              .attrs(offerAttributes("div", "lf-code-bar lf-mark-bar"))
              .attr("data-lf-joined", "")
              .children(
                hasNotesControl
                  ? actionPress(h, "mark", "lf-code-notes-toggle", notesLabel, {
                      action: notesShown ? "collapse-all" : "expand-all",
                    }).on("click", Message.PressedNotes())
                  : null,
              )
          : null,
      )
      .onMount(
        Contribute<Msg>({
          keys: {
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

// The authored notes, in authored order, wherever the outlets hold them: each one's
// line, and its place among the author's children.
const notesOf = (host: HTMLElement) =>
  authoredChildren(host).flatMap((node, place) =>
    node instanceof HTMLElement && node.localName === "lf-note"
      ? [{ at: Number(node.getAttribute("at")), place }]
      : [],
  );

defineWidget("lf-code", Component.provide(Code, colorCode), {
  properties: ["playhead"],
  members: { wrap: { kept: true }, notesShown: { kept: true } },
  inputs: (host) => ({
    source: bodyText(host),
    language: codeLanguage(host) ?? null,
    lines: host.getAttribute("lines"),
    hi: host.getAttribute("hi"),
    notes: notesOf(host),
    interactive: document.documentElement.hasAttribute("data-lf-interactive"),
    initialWrapTitle: () =>
      wraps(host.querySelector(sourceSelector)) ? "unwrap lines" : "wrap lines",
  }),
});
