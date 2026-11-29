/* A code excerpt with numbered lines, highlighted ranges, and remarks docked at the
 * lines they name. Every number from the first shown line to the last addresses a
 * row, including omitted lines, which address the elision that stands for them.
 * Notes inside a gap caption the elision; notes outside the excerpt stand at its
 * foot. Shiki colors the whole source before tokenLines cuts the tokens at newlines,
 * so a string or comment that spans lines keeps its color.
 *
 * The authored pre supplies the source and each lf-note stays where it was written.
 * The view uses a shadow root to put a native slot between the lines a note reads
 * between. A light-DOM box before the notes could put them there visually, but
 * selection and passage quotes would see all the code before all the notes. The
 * source is ready for Leaf's first presentation once the coloring Mount leaves.
 * The package stylesheet styles the shadow parts, and a page can use ::part(line)
 * to set its initial wrapping.
 *
 * The reader's wrap (w) and notes (n, or the toolbar mark) choices last for the tab,
 * across revisions. Wrapping preserves the sideways reading position for when the
 * reader unwraps. Print always wraps and shows notes. Leaf contributes Copy to the
 * toolbar and reads the original source from lfCopy.
 *
 * playhead marks a range supplied by the widget named by for, or by a plain host.
 * Its first value only marks. Later values keep the first marked row between 15%
 * and 70% of its own scrolling pane. A gesture in that pane suspends following
 * until the reader acts on the followed widget. Following never scrolls the page. */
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
import { onUserInput, scrollersOf, tabStore } from "/runtime/portable-api.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { bodyText } from "/runtime/lib/data-body.js";
import { keeps } from "/runtime/lib/keeps.js";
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
  const placed = new Set<number>();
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
      for (const index of notes) placed.add(index);
      rows.push({ kind: "elided", from: last + 1, to: from - 1, notes });
    }
    const notes = byLine.get(from)?.map(({ index }) => index) ?? [];
    for (const index of notes) placed.add(index);
    rows.push({ kind: "line", from, tokens, indent: indentOf(tokens), notes });
    last = from;
  }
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
  ChangedPlayhead: { playhead: Schema.String },
});
type Msg = typeof Message.Type;

const Source = Html.ref("code-source", "pre");
const noteSlot = (index: number) => `note-${index}`;
const wrapKey = (id: string) => `code-wrap:${id}`;
const notesKey = (id: string) => `code-notes:${id}`;

// No preliminary set of rows: the slot shows the author's source and notes while
// the grammar loads. Removing that slot commits the colored view and ends the hold,
// including on failure or disconnect.
const ColorCode = Mount.make(
  "ColorCode",
  { args: { host: ElementNode, source: Schema.String, language: Schema.String } },
  (_slot: HTMLSlotElement, { host, source, language }) =>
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
    ...pre.querySelectorAll<HTMLElement>(".lf-code-line, .lf-code-elided"),
  ].filter(({ dataset }) =>
    dataset.lfLine === undefined
      ? includes(Number(dataset.lfFrom), Number(dataset.lfTo))
      : includes(Number(dataset.lfLine)),
  );
}

const ConnectCode = Mount.makeStream(
  "ConnectCode",
  { args: { host: ElementNode, ...ReadingProps } },
  (pre: HTMLPreElement, { host, notes, playhead }, changes) => {
    let arrived = playhead != null;
    let previous = playhead;
    const connect = Effect.acquireRelease(
      Effect.sync(() => {
        // The view places slots; only their authored light children are outside
        // its control. The slot attribute belongs to this connection.
        const slots = notes.map(({ node: note }, index) => {
          const original = note.getAttribute("slot");
          keeps(note, "slot", noteSlot(index));
          return original;
        });
        const bar = pre.parentElement?.querySelector<HTMLElement>(".lf-code-bar");
        if (bar) pre.lfBar = bar;
        host.classList.toggle("lf-rendered", true);
        declare(pre, { lfElementsFor: (key) => rowsAt(pre, key) });
        return slots;
      }),
      (slots) =>
        Effect.sync(() => {
          notes.forEach(({ node: note }, index) => keeps(note, "slot", slots[index]));
          host.classList.toggle("lf-rendered", false);
        }),
    );
    return Stream.unwrap(
      connect.pipe(
        Effect.as(
          changes.pipe(
            Stream.map((next) => {
              const moved = next.playhead !== previous;
              previous = next.playhead;
              const follows = arrived && moved;
              arrived ||= next.playhead != null;
              return follows && next.playhead != null
                ? Message.ChangedPlayhead({ playhead: next.playhead })
                : undefined;
            }),
            Stream.filter((message) => message !== undefined),
          ),
        ),
      ),
    );
  },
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

const FollowCodeLine = Command.make(
  "FollowCodeLine",
  { args: { host: ElementNode, playhead: Schema.String } },
  ({ host, playhead }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const pre = Option.getOrNull(yield* refs.lookup(Source));
      const row = pre && rowsAt(pre, playhead)[0];
      if (!row?.checkVisibility()) return Component.noop;
      const [scroller] = scrollersOf(row);
      if (!scroller || scroller === document.scrollingElement) return Component.noop;
      const root = host.getRootNode();
      const id = host.getAttribute("for");
      const followed =
        id && (root instanceof Document || root instanceof ShadowRoot)
          ? root.getElementById(id)
          : null;
      if ((hands.get(scroller) ?? 0) > (followed ? (hands.get(followed) ?? 0) : 0))
        return Component.noop;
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
      return Component.noop;
    }),
);

function drawRow(
  h: Html.H<Msg>,
  row: Row,
  hi: boolean,
  at: boolean,
  reading: string,
  folded: boolean,
) {
  const { from, notes } = row;
  const elided = row.kind === "elided";
  const part = [
    elided ? "row elided" : "row line",
    hi && "hi",
    at && "at",
    !elided && folded && notes.length > 0 && "folded",
    !elided && reading,
  ]
    .filter(Boolean)
    .join(" ");
  const inset = !elided && row.indent ? `--lf-code-indent: ${row.indent}` : undefined;
  const drawn = h.span
    .key(elided ? `gap-${from}` : `line-${from}`)
    .class(elided ? "lf-code-elided" : "lf-code-line")
    .attr("part", part)
    .attrs({
      "data-lf-hi": hi ? "" : undefined,
      "data-lf-quiet": hi ? "highlighted" : undefined,
      "data-lf-at": at ? "" : undefined,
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
        .children(...notes.map((index) => drawNote(h, index, folded, "caption"))),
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
    ...notes.map((index) => drawNote(h, index, folded, "note", inset)),
  ];
}

function drawNote(
  h: Html.H<Msg>,
  index: number,
  folded: boolean,
  part: "note" | "caption",
  inset?: string,
) {
  const name = noteSlot(index);
  return h.span
    .key(name)
    .class(`lf-code-${part}`)
    .attr("part", folded ? `${part} folded` : part)
    .attr("style", inset)
    .children(h.slot.attr("name", name));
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
    ChangedPlayhead: ($, { playhead }) =>
      $.run(FollowCodeLine.make({ host: $.props.host, playhead })),
  },
  view: (h, { colored, wrap, notesShown }) => {
    const { host, source, language, lines, notes, hi, playhead, interactive } = h.props;
    const frame = h.div.class("lf-code-frame").attr("part", "frame");
    if (colored === null && language)
      return frame.children(h.slot.onMount(ColorCode({ host, source, language })));

    const { rows, last, foot } = rowsOf(
      colored ?? source.split("\n").map((text) => [{ text, style: "" }]),
      lines,
      notes,
    );
    const highlighted = addressedBy(hi);
    const marked = addressedBy(playhead ?? null);
    const reading = wrap === null ? "" : wrap ? "wrap" : "scroll";
    const hasNotesControl = interactive && notes.length > 0;
    const notesLabel = notesShown
      ? "Hide notes"
      : `Show ${notes.length} note${notes.length === 1 ? "" : "s"}`;

    return frame
      .children(
        h.pre
          .ref(Source)
          .class("lf-code-source")
          .attrs({
            part: "source",
            tabindex: "0",
            "data-lf-carry": "source",
            "data-lf-copy": "code",
            style: `--lf-code-digits: ${String(last).length}`,
          })
          .prop("lfCopy", () => source)
          .onMount(ConnectCode({ host, notes, playhead }))
          .children(
            ...rows.flatMap((row) => {
              const to = row.kind === "elided" ? row.to : row.from;
              return drawRow(
                h,
                row,
                highlighted(row.from, to),
                marked(row.from, to),
                reading,
                !notesShown,
              );
            }),
            ...foot.map((index) => drawNote(h, index, !notesShown, "note")),
          ),
        interactive
          ? h.div
              .attrs(offerAttributes("div", "lf-code-bar lf-mark-bar"))
              .attr("part", "bar")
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
                title: () =>
                  wraps(host.shadowRoot?.querySelector(".lf-code-source"))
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

defineWidget("lf-code", Code, {
  shadow: true,
  properties: ["playhead"],
  inputs: (host) => {
    const notes = [...host.querySelectorAll<HTMLElement>(":scope > lf-note")];
    return {
      host,
      source: bodyText(host),
      language: codeLanguage(host) ?? null,
      lines: host.getAttribute("lines"),
      hi: host.getAttribute("hi"),
      notes: notes.map((node) => ({ node, at: Number(node.getAttribute("at")) })),
      interactive: document.documentElement.hasAttribute("data-lf-interactive"),
      savedWrap: tabStore.get(wrapKey(host.id)),
      savedNotes: tabStore.get(notesKey(host.id)),
    };
  },
});
