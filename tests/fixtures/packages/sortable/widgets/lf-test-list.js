// A list the user reorders, which is its own position container: a pointer drag or
// Alt+ArrowUp/Down on the focused entry records `move` with the list's own id as the
// destination, and `props.state` places the entries in the recorded order.
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  RecordAction,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { focusDestination } from "/runtime/widget-api.js";
import { rankAt } from "/runtime/lib/rank.js";

/** @typedef {import("/runtime/effect-widget.js").SourceElement} SourceElement */
/** @typedef {import("/runtime/effect-widget.js").SourceNode} SourceNode */

const ENTRY = "lf-test-entry";

/** @type {ReturnType<typeof Renderer.ref<HTMLElement>>} */
const ListRoot = Renderer.ref("TestList.root");

const DragState = Schema.Struct({
  unit: Schema.String,
  index: Schema.Number,
});

const Message = UiSchema.TaggedEnum({
  Stepped: { delta: Schema.Literals([-1, 1]) },
  MovedKey: { unit: Schema.String, delta: Schema.Literals([-1, 1]) },
  Dragged: { unit: Schema.String, index: Schema.Number },
  Dropped: { unit: Schema.String, index: Schema.Number, changed: Schema.Boolean },
});
/** @typedef {typeof Message.Type} Msg */

const TestListPropsSchema = Schema.Struct({ ...widgetProps });
/** @typedef {typeof TestListPropsSchema.Type} TestListProps */

/** @param {readonly SourceNode[] | undefined} children */
const authoredEntriesOf = (children) =>
  (children ?? []).filter(
    /** @returns {node is SourceElement} */
    (node) => typeof node !== "string" && node.tag === ENTRY,
  );

// The list's own move state, which orders its entries, where it holds one.
/** @param {TestListProps} props */
const position = (props) => {
  const move = props.state?.move;
  return move && "ranks" in move ? move : null;
};

/**
 * @param {TestListProps} props
 * @param {typeof DragState.Type | null} dragging
 */
function orderedEntries(props, dragging) {
  const entries = authoredEntriesOf(props.children);
  const id = props.id ?? "";
  const recorded = position(props)?.value[id] ?? [];
  const byId = new Map(entries.map((entry) => [entry.attrs.id ?? "", entry]));
  /** @type {SourceElement[]} */
  const ordered = [];
  /** @type {Set<string>} */
  const seen = new Set();
  for (const entryId of recorded) {
    const entry = byId.get(entryId);
    if (entry && !seen.has(entryId)) {
      seen.add(entryId);
      ordered.push(entry);
    }
  }
  for (const entry of entries) {
    const entryId = entry.attrs.id ?? "";
    if (!seen.has(entryId)) {
      seen.add(entryId);
      ordered.push(entry);
    }
  }
  if (dragging) {
    const from = ordered.findIndex((entry) => (entry.attrs.id ?? "") === dragging.unit);
    if (from >= 0) {
      const moved = ordered.splice(from, 1);
      const target = Math.max(0, Math.min(ordered.length, dragging.index));
      ordered.splice(target, 0, ...moved);
    }
  }
  return ordered;
}

const ResolveKeyStep = Command.make(
  "ResolveTestListStep",
  { args: { delta: Schema.Literals([-1, 1]) } },
  ({ delta }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(ListRoot));
      const entry = document.activeElement?.closest(ENTRY);
      if (!host || !entry || entry.closest("lf-test-list") !== host || !entry.id)
        return Component.noop;
      return Message.MovedKey({ unit: entry.id, delta });
    }),
);

const FocusEntry = Command.make(
  "FocusTestListEntry",
  { args: { unit: Schema.String } },
  ({ unit }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(ListRoot));
      const entry = host?.querySelector(`#${CSS.escape(unit)}`);
      if (entry instanceof HTMLElement) focusDestination(entry, "move");
      return Component.noop;
    }),
);

const DragEntries = Mount.makeStream(
  "DragTestListEntries",
  {},
  /** @param {HTMLElement} host */
  (host) =>
    Stream.callback(
      /** @param {Queue.Queue<Msg, import("/vendor/effect-ui.js").Cause.Done>} queue */
      (queue) =>
        Effect.gen(function* () {
          const mountSignal = yield* Effect.abortSignal;
          const entriesIn = () =>
            [...host.querySelectorAll(ENTRY)].filter(
              (el) => el.closest("lf-test-list") === host,
            );
          host.addEventListener(
            "pointerdown",
            (event) => {
              if (event.button !== 0 || !(event.target instanceof Element)) return;
              const entry = event.target.closest(ENTRY);
              if (
                !(entry instanceof HTMLElement) ||
                entry.closest("lf-test-list") !== host ||
                !entry.id
              )
                return;
              const initial = entriesIn();
              const start = initial.indexOf(entry);
              if (start < 0) return;
              let current = start;
              try {
                entry.setPointerCapture(event.pointerId);
              } catch {
                // Synthetic pointer events in tests may not have an active pointer id.
              }
              const gesture = new AbortController();
              const { signal } = gesture;
              /** @param {PointerEvent} moved */
              const follow = (moved) => {
                const others = entriesIn().filter((el) => el !== entry);
                const at = others.findIndex((el) => {
                  const rect = el.getBoundingClientRect();
                  return moved.clientY < rect.top + rect.height / 2;
                });
                const next = at < 0 ? others.length : at;
                if (next !== current) {
                  current = next;
                  Queue.offerUnsafe(
                    queue,
                    Message.Dragged({ unit: entry.id, index: next }),
                  );
                }
              };
              const finish = () => {
                gesture.abort();
                Queue.offerUnsafe(
                  queue,
                  Message.Dropped({
                    unit: entry.id,
                    index: current,
                    changed: current !== start,
                  }),
                );
              };
              entry.addEventListener("pointermove", follow, { signal });
              entry.addEventListener("pointerup", finish, { signal });
              entry.addEventListener("pointercancel", finish, { signal });
            },
            { signal: mountSignal },
          );
        }),
    ),
);

/**
 * @param {TestListProps} props
 * @param {string} unit
 * @param {number} index
 */
const commitMove = (props, unit, index) => {
  const id = props.id ?? "";
  const move = position(props);
  if (!id || !move) return null;
  return RecordAction.make({
    verb: "move",
    detail: {
      unit,
      value: id,
      rank: rankAt(move, id, index, unit),
    },
  }).pipe(Command.asNoop);
};

const TestList = Html.component({
  name: "TestList",
  props: TestListPropsSchema,
  model: Schema.Struct({ dragging: Schema.NullOr(DragState) }),
  message: Message,
}).make({
  init: () => ({ dragging: null }),
  update: {
    Stepped: ($, { delta }) => $.run(ResolveKeyStep.make({ delta })),
    MovedKey: ($, { unit, delta }) => {
      const list = orderedEntries($.props, null);
      const from = list.findIndex((entry) => (entry.attrs.id ?? "") === unit);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= list.length) return $.model;
      const record = commitMove($.props, unit, to);
      return record ? $.run(record, FocusEntry.make({ unit })) : $.model;
    },
    Dragged: ($, { unit, index }) => $.evolve({ dragging: { unit, index } }),
    Dropped: ($, { unit, index, changed }) => {
      const cleared = $.evolve({ dragging: null });
      if (!changed) return cleared;
      const record = commitMove($.props, unit, index);
      return record ? cleared.run(record) : cleared;
    },
  },
  view: (h, model) => {
    const ordered = orderedEntries(h.props, model.dragging);
    const keys = {
      title: "In a list",
      at: /** @type {const} */ ("host"),
      rows: [
        {
          id: "list.up",
          keys: ["Alt+ArrowUp"],
          title: "move entry up",
          message: Message.Stepped({ delta: -1 }),
        },
        {
          id: "list.down",
          keys: ["Alt+ArrowDown"],
          title: "move entry down",
          message: Message.Stepped({ delta: 1 }),
        },
      ],
    };
    return drawRoot(h, (root) =>
      root
        .ref(ListRoot)
        .onMount(DragEntries())
        .children(
          withKeys(h, keys, () =>
            ordered.map((entry) => drawSource(h, entry, { attrs: { tabindex: "0" } })),
          ),
        ),
    );
  },
});

export default defineWidget("lf-test-list", TestList);
