/* A code excerpt with numbered lines, highlighted ranges, and remarks docked at the
 * lines they name. Every number from the first shown line to the last addresses a
 * row, including omitted lines, which address the elision that stands for them.
 * Notes inside a gap caption the elision; notes outside the excerpt stand at its
 * foot. Shiki colors the whole source before tokenLines cuts the tokens at newlines,
 * so a string or comment that spans lines keeps its color.
 *
 * Single-tree Effect UI: `Code` reads `widgetProps` (`id`, `attrs`, `children`, `kept`,
 * `scope`), `value` (from `content: data`), and `playhead` (from `inputs.playhead`).
 * Authored `<lf-note>` children are drawn inline between lines via `drawSource` inside
 * `[data-lf-authored]` spans (zero `Outlet`), `wrap` and `notesShown` persist via
 * `Kept.set`, and the view draws `<lf-code>` itself (`drawRoot`), with the keys and
 * the toolbar on it. */
import {
  AsyncResult,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Query,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Busy,
  defineWidget,
  type DrawnRow,
  drawRoot,
  drawSource,
  InputReading,
  Kept,
  quietWord,
  ReadingRegions,
  type SourceElement,
  type SourceNode,
  widgetProps,
  WidgetReveal,
  withKeys,
} from "/runtime/effect-widget.js";
import { onUserInput, scrollersOf } from "/runtime/widget-api.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";
import {
  hangColumns,
  sourceCodeLanguage,
  syntax,
  tokenLines,
} from "/runtime/lib/syntax-tokens.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import { copyMark, PressCopy } from "./copy-mark.js";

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

const notesOf = (children: readonly SourceNode[] | undefined) =>
  (children ?? []).flatMap((node) =>
    typeof node !== "string" && node.tag === "lf-note"
      ? [{ at: Number(node.attrs.at), node }]
      : [],
  );

const sourceOf = (value: string | null | undefined) =>
  (value ?? "").replace(/^\n+/, "").trimEnd();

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

type Row =
  | {
      kind: "line";
      from: number;
      tokens: Lines[number];
      hang: number;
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
    const hang = hangColumns(tokens.map(({ text }) => text).join(""), 8);
    add({ kind: "line", from, tokens, hang, notes });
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

// A row's address: its line's number, or the run of lines it stands for.
const addressOf = (row: Row) =>
  row.kind === "line" ? String(row.from) : `${row.from}-${row.to}`;

const plain = (source: string): Lines =>
  source.split("\n").map((text) => [{ text, style: "" }]);

// The address of the first row holding a line of `key`, such as `3-5`.
function addressed(props: Props, key: string) {
  const includes = addressedBy(key);
  const { rows } = rowsOf(
    plain(sourceOf(props.value)),
    props.attrs?.lines ?? null,
    notesOf(props.children),
  );
  const row = rows.find((row) =>
    row.kind === "line" ? includes(row.from) : includes(row.from, row.to),
  );
  return row ? addressOf(row) : null;
}

const Props = Schema.Struct({
  ...widgetProps,
  value: Schema.optional(Schema.NullOr(Schema.String)),
  playhead: Schema.optional(InputReading<string>()),
});
type Props = typeof Props.Type;
const Model = Schema.Struct({
  wrap: Schema.NullOr(Schema.Boolean),
  horizontal: Schema.Number,
  notesShown: Schema.Boolean,
  interactive: Schema.Boolean,
  // Whether a playhead has stood in the source, so a later move follows it.
  arrived: Schema.Boolean,
  // The answer to the last trip to a line here (`WidgetReveal`).
  shown: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
  ),
});
const Message = UiSchema.TaggedEnum({
  PressedWrap: {},
  CompletedReadCodeWrap: { wrapped: Schema.Boolean, horizontal: Schema.Number },
  PressedNotes: {},
  PressedCopy: {},
  SetInteractive: { interactive: Schema.Boolean },
  MovedPlayhead: { playhead: Schema.NullOr(Schema.String) },
  Asked: { id: Schema.Number, key: Schema.String },
});
type Msg = typeof Message.Type;

const Source = Html.ref("code-source", "pre");
const PlayheadRow = Html.ref("code-playhead", "span");
const Copy = Html.ref("code-copy", "button");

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

// The source's own `<pre>`: whether the page runs Leaf.
const ConnectCode = Mount.makeStream("ConnectCode", {}, (pre: HTMLPreElement) =>
  Stream.callback<Msg>((queue) =>
    Effect.sync(() => {
      if (!pre.ownerDocument.documentElement.hasAttribute("data-lf-interactive"))
        Queue.offerUnsafe(queue, Message.SetInteractive({ interactive: false }));
    }),
  ),
);

// Brings the playhead's row into the source's view, unless the reader took the pane
// from the widget it follows (`follow`); `followed` is the id the block's `for` names.
const FollowPlayhead = Command.make(
  "FollowCodePlayhead",
  { args: { followed: Schema.NullOr(Schema.String) } },
  ({ followed }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const row = Option.getOrNull(yield* refs.lookup(PlayheadRow));
      if (row) follow(row, followed);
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

function follow(row: HTMLSpanElement, id: string | null) {
  if (!row.checkVisibility()) return;
  const [scroller] = scrollersOf(row);
  if (!scroller || scroller === document.scrollingElement) return;
  const root = row.getRootNode();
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
  notes: readonly { at: number; node: SourceElement }[],
) {
  const { from, notes: noteIndices } = row;
  const elided = row.kind === "elided";
  const inset = elided ? undefined : `--lf-code-hang: ${row.hang}`;
  const span = h.span.attr("data-lf-address", addressOf(row));
  const drawn = (mark === "first" ? span.ref(PlayheadRow) : span)
    .key(`row-${index}`)
    .class(elided ? "lf-code-elided" : "lf-code-line")
    .attrs({
      "data-lf-hi": hi ? "" : undefined,
      "data-lf-at": mark ? "" : undefined,
    });
  const quiet = quietWord(h, hi ? "highlighted" : null);
  if (elided) {
    const count = row.to - from + 1;
    return [
      drawn.attr("data-lf-elided", `${count} line${count === 1 ? "" : "s"}`).children(
        quiet,
        noteIndices.map((idx) => drawNote(h, idx, "caption", notes[idx]?.node)),
      ),
    ];
  }
  return [
    drawn
      .attr("data-lf-line", String(from))
      .attr("style", inset)
      .children(
        quiet,
        row.tokens.map(({ text, style }) =>
          style
            ? h.span.attr("data-lf-syn", "").attr("style", style).children(text)
            : text,
        ),
        "\n",
      ),
    ...noteIndices.map((idx) => drawNote(h, idx, "note", notes[idx]?.node, inset)),
  ];
}

// An authored `<lf-note>` drawn directly inside its docked container via `drawSource`.
function drawNote(
  h: Html.H<Msg>,
  index: number,
  kind: "note" | "caption",
  note: SourceElement | undefined,
  inset?: string,
) {
  return h.span
    .key(`note-${index}`)
    .class(`lf-code-${kind}`)
    .attr("data-lf-authored", "")
    .attr("style", inset)
    .children(note ? drawSource(h, note) : null);
}

export const Code = Html.component({
  name: "Code",
  props: Props,
  model: Model,
  message: Message,
  queries: {
    colored: {
      query: ColorCode,
      args: ({ props }) => {
        const language = sourceCodeLanguage(props.attrs, props.children);
        return language ? { source: sourceOf(props.value), language } : undefined;
      },
    },
  },
  reads: {
    reveal: {
      provider: WidgetReveal,
      optional: true,
      onChange: (trip) => (trip ? Message.Asked(trip) : undefined),
      report: (model) => model.shown,
    },
  },
}).make({
  init: ({ props }) => ({
    wrap: typeof props.kept?.wrap === "boolean" ? props.kept.wrap : null,
    horizontal: 0,
    notesShown: props.kept?.notesShown !== false,
    interactive: true,
    arrived: (props.playhead?.value ?? null) !== null,
    shown: null,
  }),
  // The playhead the block's input names moves as a prop; its first arrival only marks
  // it, and each later move brings its row into view.
  onPropsChange: (props, previous) => {
    const playhead = props.playhead?.value ?? null;
    return playhead === (previous.playhead?.value ?? null)
      ? undefined
      : Message.MovedPlayhead({ playhead });
  },
  update: {
    MovedPlayhead: ($, { playhead }) =>
      playhead === null
        ? $
        : !$.model.arrived
          ? $.evolve({ arrived: true })
          : $.run(FollowPlayhead.make({ followed: $.props.attrs?.for ?? null })),
    Asked: ($, { id, key }) =>
      $.evolve({ shown: () => ({ id, at: addressed($.props, key) }) }),
    SetInteractive: ($, { interactive }) =>
      interactive === $.model.interactive ? $ : $.evolve({ interactive }),
    PressedWrap: ($) => $.run(ReadCodeWrap.make()),
    PressedCopy: ($) => $.run(PressCopy.make({ ref: Copy })),
    CompletedReadCodeWrap: ($, { wrapped, horizontal }) => {
      const nextWrap = !wrapped;
      const offset = wrapped ? $.model.horizontal : horizontal;
      return $.evolve({ wrap: nextWrap, horizontal: offset }).run(
        RefreshCodeLayout.make({ horizontal: wrapped ? offset : undefined }),
        Kept.set(
          { id: $.props.id ?? "", name: "wrap", scope: $.props.scope },
          nextWrap,
        ),
      );
    },
    PressedNotes: ($) => {
      const notesShown = !$.model.notesShown;
      return $.evolve({ notesShown }).run(
        RefreshCodeLayout.make({}),
        Kept.set(
          { id: $.props.id ?? "", name: "notesShown", scope: $.props.scope },
          notesShown,
        ),
      );
    },
  },
  view: (h, { wrap, notesShown, interactive }) => {
    const props = h.props;
    const source = sourceOf(props.value);
    const language = sourceCodeLanguage(props.attrs, props.children);
    const lines = props.attrs?.lines ?? null;
    const hi = props.attrs?.hi ?? null;
    const notes = notesOf(props.children);
    const playhead = props.playhead?.value ?? null;
    const colored = h.queries.colored;
    const hold = colored.waiting && Busy(h, {});
    if (language && AsyncResult.isInitial(colored)) {
      const pre = props.children?.find(
        (node): node is SourceElement => typeof node !== "string" && node.tag === "pre",
      );
      return drawRoot(h, (root) =>
        root.children(hold, pre ? drawSource(h, pre) : h.text("")),
      );
    }

    // A source colored before draws plain, in the same nodes, while its new
    // coloring loads.
    const { rows, last, foot } = rowsOf(
      AsyncResult.isSuccess(colored) && !colored.waiting
        ? colored.value
        : plain(source),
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

    const rowsOfKeys: DrawnRow<Msg>[] = [
      {
        id: "code.wrap",
        keys: ["w"],
        // Before the reader turns it, the page's styles decide whether the lines wrap.
        title:
          wrap === null ? "wrap or unwrap lines" : wrap ? "unwrap lines" : "wrap lines",
        message: Message.PressedWrap(),
      },
      ...(hasNotesControl
        ? [
            {
              id: "code.notes",
              keys: ["n"],
              title: notesShown ? "hide notes" : "show notes",
              message: Message.PressedNotes(),
            },
          ]
        : []),
      // Enter copies where the source shows its Copy; a link or button in a note keeps
      // its own Enter.
      ...(interactive
        ? [
            {
              id: "code.copy",
              keys: ["Enter"],
              title: "copy code",
              message: Message.PressedCopy(),
            },
          ]
        : []),
    ];
    // The keys stand on the block's own element, so they work wherever in it the user is.
    return drawRoot(h, (root) =>
      root.class("lf-code-frame").children(
        withKeys(
          h,
          { title: "On a code block", rows: rowsOfKeys, at: "host" },
          (keys) => [
            hold,
            // The listing scrolls its long lines sideways, from a part's layer beside the
            // mount that connects it.
            ReadingRegions(h, {
              key: "source",
              view: (regions) =>
                keys
                  .control(regions.region(h.pre, { name: "" }), "code.copy")
                  .ref(Source)
                  .class("lf-code-source")
                  .attrs({
                    // Drawn, not authored: the reading faces' `pre` rules stop here
                    // and leave the source its own frame and gutter.
                    "data-lf-gen": "1",
                    "data-lf-reader-wrap":
                      wrap === null ? undefined : wrap ? "wrap" : "scroll",
                    "data-lf-code-folded": notesShown ? undefined : "",
                    tabindex: "0",
                    "data-lf-carry": "source",
                    style: `--lf-code-digits: ${String(last).length}`,
                  })
                  .onMount(ConnectCode())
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
                        notes,
                      );
                    }),
                    foot.map((index) => drawNote(h, index, "note", notes[index]?.node)),
                  ),
            }),
            // Notes first, then Copy, last in the block's toolbar.
            interactive
              ? h.div
                  .attrs(offerAttributes("div", "lf-code-bar lf-mark-bar"))
                  .attr("data-lf-joined", "")
                  .children(
                    hasNotesControl
                      ? actionPress(
                          h,
                          "mark",
                          "lf-code-notes-toggle",
                          notesLabel,
                          {
                            key: "notes",
                            action: notesShown ? "collapse-all" : "expand-all",
                          },
                          (press) =>
                            keys
                              .control(press, "code.notes")
                              .on("click", Message.PressedNotes()),
                        )
                      : null,
                    copyMark(h, { noun: "code", value: source, ref: Copy }),
                  )
              : null,
          ],
        ),
      ),
    );
  },
});

export default defineWidget("lf-code", Component.provide(Code, colorCode), {
  kept: ["wrap", "notesShown"],
});
