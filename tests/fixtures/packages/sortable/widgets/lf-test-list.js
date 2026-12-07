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
  Contribute,
  defineWidget,
  drawSource,
  RecordAction,
  widgetProps,
} from "/runtime/effect-widget.js";
import { focusDestination } from "/runtime/widget-api.js";
import { afterCommit } from "/runtime/lib/effect-helpers.js";
import { rankAt } from "/runtime/lib/rank.js";

const ENTRY = "lf-test-entry";

const ListRef = Html.ref("TestList.box", "div");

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

const authoredEntriesOf = (children) =>
  (children ?? []).filter((node) => typeof node !== "string" && node.tag === ENTRY);

function orderedEntries(props, dragging) {
  const entries = authoredEntriesOf(props.children);
  const id = props.id ?? "";
  const recorded = props.state?.move?.value?.[id] ?? [];
  const byId = new Map(entries.map((entry) => [entry.attrs.id ?? "", entry]));
  const ordered = [];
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
      const [moved] = ordered.splice(from, 1);
      const target = Math.max(0, Math.min(ordered.length, dragging.index));
      ordered.splice(target, 0, moved);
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
      const box = Option.getOrNull(yield* refs.lookup(ListRef));
      const host = box?.closest("lf-test-list");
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
      const box = Option.getOrNull(yield* refs.lookup(ListRef));
      const host = box?.closest("lf-test-list");
      yield* afterCommit;
      const entry = host?.querySelector(`#${CSS.escape(unit)}`);
      if (entry instanceof HTMLElement) focusDestination(entry, "move");
      return Component.noop;
    }),
);

const DragEntries = Mount.makeStream("DragTestListEntries", {}, (box) =>
  Stream.callback((queue) =>
    Effect.gen(function* () {
      const host = box.closest("lf-test-list");
      if (!host) return;
      const controller = new AbortController();
      yield* Effect.addFinalizer(() => Effect.sync(() => controller.abort()));
      const entriesIn = () =>
        [...box.querySelectorAll(ENTRY)].filter(
          (el) => el.closest("lf-test-list") === host,
        );
      box.addEventListener(
        "pointerdown",
        (event) => {
          if (event.button !== 0 || !(event.target instanceof Element)) return;
          const entry = event.target.closest(ENTRY);
          if (!entry || entry.closest("lf-test-list") !== host || !entry.id) return;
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
        { signal: controller.signal },
      );
    }),
  ),
);

const commitMove = (props, unit, index) => {
  const id = props.id ?? "";
  if (!id || !props.state?.move) return null;
  return RecordAction.make({
    verb: "move",
    detail: {
      unit,
      value: id,
      rank: rankAt(props.state.move, id, index, unit),
    },
  }).pipe(Command.asNoop);
};

const TestList = Html.component({
  name: "TestList",
  props: Schema.Struct({ ...widgetProps }),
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
    return h.div
      .style({ display: "contents" })
      .onMount(
        Contribute({
          keys: {
            title: "In a list",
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
          },
        }),
      )
      .children([
        h.div
          .ref(ListRef)
          .attr("data-lf-authored", "")
          .style({ display: "contents" })
          .onMount(DragEntries())
          .children(
            ordered.map((entry) => drawSource(h, entry, { attrs: { tabindex: "0" } })),
          ),
      ]);
  },
});

export default defineWidget("lf-test-list", TestList);
