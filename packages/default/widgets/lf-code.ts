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
 * `Kept.set`, and `Seat` owns `data-lf-rendered` on `<lf-code>`. */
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
  declare,
  defineWidget,
  drawSource,
  HoldPresentation,
  Contribute,
  Kept,
  type DrawnRow,
  type SourceElement,
  type SourceNode,
  widgetProps,
} from "/runtime/effect-widget.js";
import { onUserInput, scrollersOf } from "/runtime/portable-api.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";
import { syntaxLanguageNames } from "/runtime/lib/syntax-languages.js";
import { syntax, tokenLines } from "/runtime/lib/syntax-tokens.js";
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

const LANGUAGE_CLASS = /(?:^|\s)language-(\S+)/;
const classLanguage = (cls: string | undefined): string | null | undefined => {
  const name = cls?.match(LANGUAGE_CLASS)?.[1];
  if (!name) return undefined;
  return Object.hasOwn(syntaxLanguageNames, name) ? syntaxLanguageNames[name] : null;
};

const preLanguageCache = new WeakMap<SourceElement, string | null | undefined>();
function preCodeLanguage(pre: SourceElement): string | null | undefined {
  if (preLanguageCache.has(pre)) return preLanguageCache.get(pre);
  let found: string | null | undefined;
  if (pre.markup !== undefined) {
    const scratch = document.createElement("pre");
    scratch.innerHTML = pre.markup;
    found = classLanguage(
      scratch.querySelector(":scope > code")?.getAttribute("class") ?? undefined,
    );
  } else {
    const code = pre.children.find(
      (node): node is SourceElement => typeof node !== "string" && node.tag === "code",
    );
    found = classLanguage(code?.attrs.class);
  }
  preLanguageCache.set(pre, found);
  return found;
}

function sourceCodeLanguage(
  attrs: Readonly<Record<string, string>> | undefined,
  children: readonly SourceNode[] | undefined,
): string | null {
  const pre = children?.find(
    (node): node is SourceElement => typeof node !== "string" && node.tag === "pre",
  );
  const fromPre = pre ? preCodeLanguage(pre) : undefined;
  const resolved = fromPre === undefined ? classLanguage(attrs?.class) : fromPre;
  return resolved ?? null;
}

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
  ...widgetProps,
  value: Schema.optional(Schema.NullOr(Schema.String)),
  playhead: Playhead,
});
const Model = Schema.Struct({
  wrap: Schema.NullOr(Schema.Boolean),
  horizontal: Schema.Number,
  notesShown: Schema.Boolean,
  interactive: Schema.Boolean,
});
const Message = UiSchema.TaggedEnum({
  PressedWrap: {},
  CompletedReadCodeWrap: { wrapped: Schema.Boolean, horizontal: Schema.Number },
  PressedNotes: {},
  SetInteractive: { interactive: Schema.Boolean },
});
type Msg = typeof Message.Type;

const Source = Html.ref("code-source", "pre");
const PlayheadRow = Html.ref("code-playhead", "span");

const mountedPreByKey = new Map<string, HTMLPreElement>();
const initialWrapTitleCallbacks = new Map<string, () => string>();
const initialWrapTitleFor = (key: string): (() => string) => {
  let fn = initialWrapTitleCallbacks.get(key);
  if (!fn) {
    fn = () => (wraps(mountedPreByKey.get(key)) ? "unwrap lines" : "wrap lines");
    initialWrapTitleCallbacks.set(key, fn);
  }
  return fn;
};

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

const ConnectCode = Mount.makeStream(
  "ConnectCode",
  { args: { playhead: Playhead, instanceKey: Schema.String } },
  (pre: HTMLPreElement, { playhead, instanceKey }, changes) =>
    Stream.callback<Msg, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        const host = (pre.closest("[data-lf-seat]")?.parentElement ??
          pre.closest("lf-code")) as HTMLElement;
        const interactive =
          pre.ownerDocument.documentElement.hasAttribute("data-lf-interactive");
        if (!interactive) {
          Queue.offerUnsafe(queue, Message.SetInteractive({ interactive: false }));
        }
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            mountedPreByKey.set(instanceKey, pre);
            const bar = pre.parentElement?.querySelector<HTMLElement>(
              ":scope > .lf-code-bar",
            );
            if (bar) pre.lfBar = bar;
            const undeclare = declare(pre, {
              lfElementsFor: (key) => rowsAt(pre, key),
            });
            return () => {
              if (mountedPreByKey.get(instanceKey) === pre)
                mountedPreByKey.delete(instanceKey);
              undeclare();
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
        }).pipe(Effect.forkScoped);
      }),
    ),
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
  notes: readonly { at: number; node: SourceElement }[],
) {
  const { from, notes: noteIndices } = row;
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
        .children(
          noteIndices.map((idx) => drawNote(h, idx, "caption", notes[idx]?.node)),
        ),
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
}).make({
  init: ({ props }) => ({
    wrap: typeof props.kept?.wrap === "boolean" ? props.kept.wrap : null,
    horizontal: 0,
    notesShown: props.kept?.notesShown !== false,
    interactive: true,
  }),
  update: {
    SetInteractive: ($, { interactive }) =>
      interactive === $.model.interactive ? $ : $.evolve({ interactive }),
    PressedWrap: ($) => $.run(ReadCodeWrap.make()),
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
  subscriptions: ({ queries }) => [queries.colored.waiting && HoldPresentation()],
  view: (h, { wrap, notesShown, interactive }) => {
    const props = h.props;
    const source = sourceOf(props.value);
    const language = sourceCodeLanguage(props.attrs, props.children);
    const lines = props.attrs?.lines ?? null;
    const hi = props.attrs?.hi ?? null;
    const notes = notesOf(props.children);
    const playhead = props.playhead;
    const colored = h.queries.colored;
    if (language && AsyncResult.isInitial(colored)) {
      const pre = props.children?.find(
        (node): node is SourceElement => typeof node !== "string" && node.tag === "pre",
      );
      return pre ? drawSource(h, pre) : h.text("");
    }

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
    const instanceKey = `${props.scope ?? "page"}:${props.id ?? ""}`;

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
          .onMount(ConnectCode({ playhead, instanceKey }))
          .children(
            rows.flatMap((row, index) => {
              const to = row.kind === "elided" ? row.to : row.from;
              const at = marked(row.from, to);
              const mark = at ? (markedAny ? "marked" : "first") : null;
              markedAny ||= at;
              return drawRow(h, row, index, highlighted(row.from, to), mark, notes);
            }),
            foot.map((index) => drawNote(h, index, "note", notes[index]?.node)),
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
                    ? initialWrapTitleFor(instanceKey)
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
                    } satisfies DrawnRow<Msg>,
                  ]
                : []),
            ],
          },
        }),
      );
  },
});

export default defineWidget("lf-code", Component.provide(Code, colorCode), {
  kept: ["wrap", "notesShown"],
});
