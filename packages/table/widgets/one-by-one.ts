/* lf-table over rows the page binds as data: one row in view at a time, for outputs,
 * pictures or cases that each have to be looked at before they are answered.
 *
 * An answer shows the next row left, so most rows cost one key. The bar that holds the
 * answers stands over the row, and sticks there, so no row's length moves them. A reason is
 * typed before the answer it goes with: its words leave with whichever answer is pressed
 * next, or with Return, which keeps them on the row and gives the keys back.
 *
 * Pressing the answer a row has goes on to the next one left, where a table of rows clears
 * it, since here the user has come back to look and is moving on. Undo clears it.
 *
 * The user isn't shown a row's id, which may say what they are to judge without knowing,
 * such as the prompt that wrote an output. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Draft,
  Focus,
  itemMarks,
  Leaf,
  markdownSource,
  type RenderedKeys,
  renderHost,
  renderSource,
  scrollIntoView,
  type WidgetKeys,
  WidgetField,
  withKeys,
} from "/runtime/leaf.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import {
  answersOf,
  live,
  offeredIn,
  type Row,
  rule,
  send,
  standing,
  TableProps,
} from "./rulings.js";

const Model = Schema.Struct({
  /** The row the user is on, or null until they go to one: the first one left. */
  at: Schema.NullOr(Schema.String),
  /** Whether the field stands in place of the reason the row has. */
  editing: Schema.Boolean,
  /** The answer to Leaf's request to show a row, as its thread or Undo makes. */
  shown: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
  ),
});
type Model = typeof Model.Type;

const Message = UiSchema.TaggedEnum({
  Answered: { answer: Schema.String },
  Walked: { by: Schema.Number },
  Reasoned: { text: Schema.String, attempt: Schema.optional(Schema.String) },
  PressedReason: {},
  PressedDone: {},
  /** The rows whose answers went without the user giving another, as Undo takes one. */
  TookBack: { row: Schema.String },
  Asked: { id: Schema.Number, key: Schema.String },
});
type Message = typeof Message.Type;

const Root = Renderer.ref<HTMLElement>("OneByOne.root");
const Card = Html.ref("OneByOne.card", "div");
const Reason = Html.ref("OneByOne.reason", "div");
const DonePress = Html.ref("OneByOne.done", "button");

// A row read to its end leaves the page scrolled past the start of the next one.
const ToStart = Command.make("ShowRowFromItsStart", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const root = Option.getOrNull(yield* refs.lookup(Root));
    if (root && root.getBoundingClientRect().top < 0)
      scrollIntoView(root, { block: "start" });
  }),
);

function read(props: TableProps, at: string | null) {
  const answers = answersOf(props);
  const units = props.state?.mark?.units ?? {};
  const bound = props.bound?.value ?? [];
  const rows = bound.map(({ id }, index): Row => {
    const given = units[id]?.detail;
    return {
      id,
      name: `${index + 1} of ${bound.length}`,
      recommended: "",
      ruling: offeredIn(answers, given?.answer),
      ...(given?.reason && { reason: given.reason }),
    };
  });
  const now = standing(answers, rows, props.state);
  const found = rows.findIndex(({ id }) => id === at);
  const index = found < 0 ? Math.max(0, rows.indexOf(now.left[0]!)) : found;
  return { ...now, index, row: rows[index], body: bound[index]?.body ?? "" };
}

// A press on the page's own words leaves focus nowhere, where no widget has the keys. The
// user is still marking, so the card takes them back, unless they selected words or the
// page holds an earlier one of these.
const KeepKeys = Mount.make("KeepKeys", {}, (card: HTMLElement) =>
  Effect.map(Effect.abortSignal, (signal) => {
    document.addEventListener(
      "click",
      () => {
        if (document.activeElement !== document.body) return;
        if (!getSelection()?.isCollapsed) return;
        if (document.querySelector(".lf-one-card") === card) Focus.to(card, "press");
      },
      { signal },
    );
    return Component.noop;
  }),
);

const draftOf = (props: TableProps, at: string | null) => ({
  id: props.id ?? "",
  verb: "mark",
  unit: read(props, at).row?.id ?? "",
});

const keysOf = (
  answers: readonly string[],
  { first, last }: { first: boolean; last: boolean },
): RenderedKeys<Message> => ({
  title: "One by one",
  at: "host",
  rows: [
    ...answers.map((answer, index) => ({
      id: `table.answer-${index + 1}`,
      answer: true,
      title: answer,
      message: Message.Answered({ answer }),
    })),
    {
      id: "table.reason",
      keys: ["r"],
      title: "Say why",
      when: answers.length > 0,
      message: Message.PressedReason(),
    },
    {
      id: "table.back",
      keys: ["ArrowLeft"],
      title: "Back",
      travels: true,
      when: !first,
      message: Message.Walked({ by: -1 }),
    },
    {
      id: "table.forward",
      keys: ["ArrowRight"],
      title: "Next",
      travels: true,
      when: !last,
      message: Message.Walked({ by: 1 }),
    },
  ],
});

export const OneByOne = Html.component({
  name: "OneByOne",
  props: TableProps,
  model: Model,
  message: Message,
  reads: {
    draft: {
      provider: Draft,
      select: (model: Model, props) => draftOf(props, model.at),
    },
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Show" ? Message.Asked({ id: ask.id, key: ask.key }) : undefined,
      report: (model: Model) => ({ shown: model.shown }),
    },
  },
}).make({
  init: () => ({ at: null, editing: false, shown: null }),
  // An undone answer may have been on a row no longer drawn, so Leaf can't go to it.
  onPropsChange: (props, previous) => {
    const before = read(previous, null).answered;
    const now = read(props, null).left;
    const lost = before.find(({ id }) => now.some((row) => row.id === id));
    return lost ? Message.TookBack({ row: lost.id }) : undefined;
  },
  update: {
    Answered: ($, { answer }) => {
      const { props, model } = $;
      const { row, list: rows, index, sent } = read(props, model.at);
      if (!row || !live(props)) return $.model;
      const draft = $.reads.draft;
      const words = draft?.text.trim();
      const same = answer === row.ruling && !words;
      // The next one left after this, or else the first before it.
      const left = rows.filter((each) => !each.ruling && each.id !== row.id);
      const next = left.find((each) => rows.indexOf(each) > index) ?? left[0];
      const gone = $.evolve({ at: next?.id ?? row.id, editing: false }).run(
        ...(same
          ? []
          : rule(
              props,
              sent,
              words ? { ...row, reason: words } : row,
              answer,
              words ? draft?.attempt : undefined,
            )),
      );
      return next
        ? gone.run(ToStart.make({}).pipe(Command.asNoop))
        : gone.run(Focus.make({ ref: DonePress, cause: "move" }));
    },
    Walked: ($, { by }) => {
      const { list: rows, index } = read($.props, $.model.at);
      const to = rows[index + by];
      return to
        ? $.evolve({ at: to.id, editing: false }).run(
            ToStart.make({}).pipe(Command.asNoop),
          )
        : $.model;
    },
    Reasoned: ($, { text, attempt }) => {
      const { row, sent } = read($.props, $.model.at);
      if (!row) return $.model;
      return $.evolve({ at: row.id, editing: false }).run(
        ...rule(
          $.props,
          sent,
          { ...row, reason: text.trim() },
          row.ruling || null,
          attempt,
        ),
        Focus.make({ ref: Card, cause: "return" }),
      );
    },
    PressedReason: ($) => {
      const { row } = read($.props, $.model.at);
      if (!row || !live($.props)) return $.model;
      const draft = draftOf($.props, $.model.at);
      return $.evolve({ at: row.id, editing: true }).run(
        ...(row.reason && !$.reads.draft ? [Draft.set(draft, row.reason)] : []),
        Focus.make({ ref: Reason, selector: "leaf-text", cause: "move" }),
      );
    },
    PressedDone: ($) => {
      const now = read($.props, $.model.at);
      return now.answered.length && !now.done ? $.run(...send($.props, now)) : $.model;
    },
    TookBack: ($, { row }) => $.evolve({ at: row, editing: false }),
    Asked: ($, { id, key }) => {
      const known = read($.props, null).list.some((row) => row.id === key);
      return known
        ? $.evolve({ at: key, editing: false, shown: { id, at: key } })
        : $.evolve({ shown: { id, at: null } });
    },
  },
  view: (h, { at, editing }) => {
    const { props } = h;
    const now = read(props, at);
    const { answers, list: rows, index, row, body, left, answered, done } = now;
    if (!row)
      return renderHost(h, (root) =>
        root.children(h.p.class("lf-one-empty").children("Nothing to mark yet")),
      );
    const takes = live(props);
    const ends = { first: index === 0, last: index === rows.length - 1 };

    const step = (keys: WidgetKeys, id: string, title: string, by: 1 | -1) => {
      const stops = by < 0 ? ends.first : ends.last;
      return actionPress(
        h,
        "symbol",
        "lf-one-step",
        title,
        { action: by < 0 ? "previous" : "next", key: id },
        (press) =>
          keys
            .control(press, id)
            .attr("aria-disabled", stops ? "true" : undefined)
            .on("click", Message.Walked({ by })),
      );
    };
    const answerPress = (keys: WidgetKeys, answer: string, place: number) => {
      const picked = row.ruling === answer;
      const id = `table.answer-${place + 1}`;
      return actionPress(
        h,
        "answer",
        "lf-one-answer",
        undefined,
        { key: id },
        (press) =>
          keys
            .control(press, id)
            .attr("aria-pressed", picked ? "true" : "false")
            .attr("aria-disabled", takes ? undefined : "true")
            .on("click", Message.Answered({ answer }))
            .children(keys.badge(h.kbd, id), answer),
      );
    };
    const reason = (keys: WidgetKeys) =>
      row.reason && !editing && !h.reads.draft?.text
        ? actionPress(
            h,
            "word",
            "lf-one-reason",
            undefined,
            { key: "reason" },
            (press) =>
              keys
                .control(press, "table.reason")
                .attr("aria-label", `Change the reason: ${row.reason}`)
                .attr("aria-disabled", takes ? undefined : "true")
                .on("click", Message.PressedReason())
                .children(row.reason),
          )
        : h.div
            .key("field")
            .ref(Reason)
            .class("lf-one-field")
            .children(
              keys.badge(h.kbd, "table.reason"),
              WidgetField(h, {
                key: row.id,
                props: {
                  widget: props.id ?? "",
                  verb: "mark",
                  unit: row.id,
                  name: "reason",
                  label: "Why",
                  hint: "Why, if it needs saying…",
                  sends: "keep the reason",
                  refusesMedia: "Images can’t go in a reason",
                  cornerAtRest: false,
                  busy: !takes,
                },
                onEmit: {
                  RequestedSend: ({ text, attempt }) =>
                    Message.Reasoned({ text, attempt }),
                },
              }),
            );

    const count = left.length
      ? `${done ? "Sent, " : ""}${left.length} left`
      : done
        ? "Sent, none left"
        : "None left";
    const bar = (keys: WidgetKeys) =>
      h.div
        .key("bar")
        .attrs(offerAttributes("div", "lf-one-bar"))
        .children(
          h.div
            .class("lf-one-answers")
            .children(answers.map((answer, place) => answerPress(keys, answer, place))),
          reason(keys),
          h.div.class("lf-one-place").children(
            step(keys, "table.back", "Back", -1),
            h.span
              .class("lf-one-count")
              .attr("role", "status")
              .children(`${row.name} · ${count}`),
            step(keys, "table.forward", "Next", 1),
            actionPress(
              h,
              "commit",
              "lf-one-done",
              undefined,
              { key: "done" },
              (press) =>
                press
                  .ref(DonePress)
                  .attr("aria-pressed", done ? "true" : "false")
                  .attr("aria-disabled", takes && answered.length ? undefined : "true")
                  .on("click", Message.PressedDone())
                  .children("Done"),
            ),
          ),
        );
    return renderHost(h, (root) =>
      root.ref(Root).children(
        withKeys(h, keysOf(takes ? answers : [], ends), (keys) => [
          bar(keys),
          itemMarks(h.div.key("card"), row.id, props.bound?.origin ?? null, {
            label: row.name,
          })
            .ref(Card)
            .class("lf-one-card")
            .onMount(KeepKeys({}))
            .attr("data-lf-authored", "")
            .attr("tabindex", props.readonly ? undefined : "-1")
            // The page is for this, so its keys work as it opens.
            .attr("autofocus", props.readonly ? undefined : "")
            .children(
              markdownSource(body, row.id).map((node) => renderSource(h, node)),
            ),
        ]),
      ),
    );
  },
});
