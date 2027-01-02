/* lf-table over rows the page binds as data: one row in view at a time, for outputs,
 * pictures or cases that each have to be looked at before they are answered.
 *
 * An answer leaves the row in view, so the user can say why, change it, or press Enter for
 * the next row left. What they type stays Leaf's draft until they go on, and is then the
 * row's reason.
 *
 * The user isn't shown a row's id, which may say what they are to judge without knowing,
 * such as the prompt that wrote an output. */
import {
  Atom,
  Command,
  Effect,
  Html,
  Option,
  Renderer,
  Schema,
  UiAtom,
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
  /** The row the user is on, or null until they go to one. */
  at: Schema.NullOr(Schema.String),
  /** The answer to Leaf's request to show a row, as its thread or Undo makes. */
  shown: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
  ),
});
type Model = typeof Model.Type;

const Message = UiSchema.TaggedEnum({
  Answered: { answer: Schema.String },
  WentBack: {},
  WentOn: {},
  PressedDone: {},
  /** An answer went without the user giving another, as Undo takes one. */
  TookBack: { row: Schema.String },
  Asked: { id: Schema.Number, key: Schema.String },
});
type Message = typeof Message.Type;

const Root = Renderer.ref<HTMLElement>("OneByOne.root");
const Card = Html.ref("OneByOne.card", "div");
const Reason = Html.ref("OneByOne.reason", "div");
const DonePress = Html.ref("OneByOne.done", "button");

// The last row may have left the page scrolled past the start of this one, and a small
// window may not show its end.
const ShowRow = Command.make("ShowRow", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const root = Option.getOrNull(yield* refs.lookup(Root));
    if (!root) return;
    const block = root.getBoundingClientRect().top < 0 ? "start" : "nearest";
    scrollIntoView(root, { block });
  }),
);
const toRow = () => ShowRow.make({}).pipe(Command.asNoop);

/** The words typed on each row and not yet its reason. */
const Typed = UiAtom.family(
  ({ id, rows }: { readonly id: string; readonly rows: readonly string[] }) =>
    Atom.make((get) =>
      Object.fromEntries(
        rows.flatMap((unit) => {
          const draft = get(Draft.family({ id, verb: "mark", unit }));
          return draft ? [[unit, draft]] : [];
        }),
      ),
    ),
  { name: "leaf-table/Typed" },
);
type Typed = Readonly<
  Record<string, { readonly text: string; readonly attempt: string }>
>;

function read(props: TableProps, typed: Typed, at: string | null) {
  const answers = answersOf(props);
  const units = props.state?.mark?.units ?? {};
  const bound = props.bound?.value ?? [];
  const rows = bound.map(({ id }, index): Row => {
    const given = units[id]?.detail;
    const words = typed[id]?.text.trim();
    // An answer's key alone is no reason: the user, in the field, is changing the answer.
    const changed = answers[Number(words) - 1];
    const reason = changed ? "" : (words ?? given?.reason);
    return {
      id,
      name: `${index + 1} of ${bound.length}`,
      recommended: "",
      ruling: changed ?? offeredIn(answers, given?.answer),
      ...(reason && { reason }),
    };
  });
  const now = standing(answers, rows, props.state);
  const found = [at, ...Object.keys(typed)]
    .map((id) => rows.findIndex((row) => row.id === id))
    .find((index) => index >= 0);
  const index = found ?? Math.max(0, rows.indexOf(now.left[0]!));
  /** Records what the user typed on each answered row. */
  const keep = () =>
    now.answered.flatMap((row) =>
      typed[row.id] ? rule(props, row, row.ruling, typed[row.id]!.attempt) : [],
    );
  return { ...now, keep, index, row: rows[index], body: bound[index]?.body ?? "" };
}

const keysOf = (answers: readonly string[], first: boolean): RenderedKeys<Message> => ({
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
      id: "table.next",
      keys: ["Enter"],
      title: "Next one left",
      travels: true,
      message: Message.WentOn(),
    },
    {
      id: "table.back",
      keys: ["ArrowLeft"],
      title: "Back",
      travels: true,
      when: !first,
      message: Message.WentBack(),
    },
  ],
});

export const OneByOne = Html.component({
  name: "OneByOne",
  props: TableProps,
  model: Model,
  message: Message,
  reads: {
    typed: {
      provider: Typed,
      select: (_model: Model, props) => ({
        id: props.id ?? "",
        rows: (props.bound?.value ?? []).map(({ id }) => id),
      }),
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
  init: () => ({ at: null, shown: null }),
  // An undone answer may have been on a row no longer drawn, so Leaf can't go to it.
  onPropsChange: (props, previous) => {
    const before = read(previous, {}, null).answered;
    const now = read(props, {}, null).left;
    const lost = before.find(({ id }) => now.some((row) => row.id === id));
    return lost ? Message.TookBack({ row: lost.id }) : undefined;
  },
  update: {
    Answered: ($, { answer }) => {
      const { props } = $;
      const { row } = read(props, $.reads.typed, $.model.at);
      if (!row || !live(props)) return $.model;
      const given = answer === row.ruling ? null : answer;
      const stays = $.evolve({ at: row.id }).run(
        ...rule(props, row, given, $.reads.typed[row.id]?.attempt),
      );
      // A finger's keyboard would cover the row, so it waits to be asked for.
      return given && matchMedia("(pointer: fine)").matches
        ? stays.run(Focus.make({ ref: Reason, selector: "leaf-text", cause: "move" }))
        : stays;
    },
    WentBack: ($) => {
      const { list: rows, index, keep } = read($.props, $.reads.typed, $.model.at);
      const to = rows[index - 1];
      return to ? $.evolve({ at: to.id }).run(...keep(), toRow()) : $.model;
    },
    WentOn: ($) => {
      const {
        row,
        left,
        list: rows,
        index,
        keep,
      } = read($.props, $.reads.typed, $.model.at);
      const others = left.filter((each) => each !== row);
      const next = others.find((each) => rows.indexOf(each) > index) ?? others[0];
      // Words typed before an answer wait for it.
      const to = row?.reason && !row.ruling ? row : next;
      const on = $.run(...keep());
      return to
        ? on
            .evolve({ at: to.id })
            .run(Focus.make({ ref: Card, cause: "return" }), toRow())
        : on.run(Focus.make({ ref: DonePress, cause: "move" }));
    },
    PressedDone: ($) => {
      const now = read($.props, $.reads.typed, $.model.at);
      return now.answered.length && !now.done
        ? $.run(...now.keep(), ...send($.props, now))
        : $.model;
    },
    TookBack: ($, { row }) => $.evolve({ at: row }),
    Asked: ($, { id, key }) => {
      const known = read($.props, {}, null).list.some((row) => row.id === key);
      return known
        ? $.evolve({ at: key, shown: { id, at: key } })
        : $.evolve({ shown: { id, at: null } });
    },
  },
  view: (h, { at }) => {
    const { props } = h;
    const now = read(props, h.reads.typed, at);
    const { answers, index, row, body, left, answered, done } = now;
    if (!row)
      return renderHost(h, (root) =>
        root.children(h.p.children("Nothing to mark yet")),
      );
    const takes = live(props);
    const answerPress = (keys: WidgetKeys, answer: string, place: number) => {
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
            .attr("aria-pressed", row.ruling === answer ? "true" : "false")
            .attr("aria-disabled", takes ? undefined : "true")
            .on("click", Message.Answered({ answer }))
            .children(keys.badge(h.kbd, id), answer),
      );
    };
    const bar = (keys: WidgetKeys) =>
      h.div
        .key("bar")
        .attrs(offerAttributes("div", "lf-one-bar"))
        .children(
          answers.map((answer, place) => answerPress(keys, answer, place)),
          h.div
            .key("field")
            .ref(Reason)
            .class("lf-one-field")
            .children(
              WidgetField(h, {
                key: row.id,
                props: {
                  widget: props.id ?? "",
                  verb: "mark",
                  unit: row.id,
                  name: "reason",
                  label: "Why",
                  hint: "Why, if it needs saying…",
                  sends: "go on",
                  words: props.state?.mark?.units?.[row.id]?.detail?.reason ?? "",
                  refusesMedia: "Images can’t go in a reason",
                  cornerAtRest: false,
                  busy: !takes,
                },
                onEmit: { RequestedSend: () => Message.WentOn() },
              }),
            ),
          actionPress(
            h,
            "commit",
            undefined,
            undefined,
            { key: "table.next" },
            (press) =>
              keys
                .control(press, "table.next")
                .on("click", Message.WentOn())
                .children("Next"),
          ),
          h.div.class("lf-one-place").children(
            actionPress(
              h,
              "symbol",
              undefined,
              "Back",
              { action: "previous", key: "table.back" },
              (press) =>
                keys
                  .control(press, "table.back")
                  .attr("aria-disabled", index ? undefined : "true")
                  .on("click", Message.WentBack()),
            ),
            h.span
              .attr("role", "status")
              .children(`${row.name} · ${done ? "Sent" : `${left.length} left`}`),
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
    const card = itemMarks(h.div.key("card"), row.id, props.bound?.origin ?? null, {
      label: row.name,
    })
      .ref(Card)
      .class("lf-one-card")
      .attr("data-lf-authored", "")
      .attr("tabindex", props.readonly ? undefined : "-1")
      // The page is for this, so its keys work as it opens.
      .attr("autofocus", props.readonly ? undefined : "")
      .children(markdownSource(body, row.id).map((node) => renderSource(h, node)));
    return renderHost(h, (root) =>
      root
        .ref(Root)
        .children(
          withKeys(h, keysOf(takes ? answers : [], index === 0), (keys) => [
            card,
            bar(keys),
          ]),
        ),
    );
  },
});
