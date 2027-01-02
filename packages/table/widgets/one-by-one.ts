/* lf-table over rows the page binds as data: one row in view at a time, for outputs,
 * pictures or cases that each have to be looked at before they are answered.
 *
 * An answer leaves the user on the row, where its key still changes or clears it. The
 * field for the reason takes the keys only once the user goes there, and then everything
 * they type is words. What they type stays Leaf's draft until they leave the row, and is
 * then the row's reason. Back on the row, the field holds it again to edit.
 *
 * Every row is drawn, as one of the widget's views, so Undo and a comment's thread go to a
 * row out of view as they go to a closed tab, and paper and an exported copy hold every
 * row with its answer and reason.
 *
 * The user isn't shown a row's id, which may say what they are to judge without knowing,
 * such as the prompt that wrote an output. */
import {
  Command,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Draft,
  Focus,
  itemMarks,
  markdownSource,
  type RenderedKeys,
  renderHost,
  renderSource,
  scrollIntoView,
  viewsOf,
  type WidgetKeys,
  WidgetField,
  withKeys,
} from "/runtime/leaf.js";
import { buttonView, controlAttributes } from "/runtime/lib/controls.js";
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
  /** The row the user is on, or null until the widget opens on one. */
  at: Schema.NullOr(Schema.String),
  /** Whether the field holds the row's reason, so that an empty one takes it away. */
  held: Schema.Boolean,
});
type Model = typeof Model.Type;

const Message = UiSchema.TaggedEnum({
  Answered: { answer: Schema.String },
  Explained: {},
  LeftField: {},
  Stepped: { by: Schema.Number },
  WentOn: {},
  PressedDone: {},
  /** Leaf opens the widget on a row, or travel goes to one. */
  Revealed: { row: Schema.NullOr(Schema.String) },
  Arrived: {},
});
type Message = typeof Message.Type;

const Root = Renderer.ref<HTMLElement>("OneByOne.root");
const Card = Html.ref("OneByOne.card", "div");
const Reason = Html.ref("OneByOne.reason", "div");
const DonePress = Html.ref("OneByOne.done", "button");

const cardId = (props: TableProps, row: string) => `${props.id}:${row}`;
const rowOf = (card: Element | null) => card?.getAttribute("data-lf-item") ?? null;

// Tells Leaf which row shows, which the tab keeps. The last row may have left the page
// scrolled past the start of this one, and a small window may not show its end.
const ShowRow = Command.make("ShowRow", { args: { card: Schema.String } }, ({ card }) =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const root = Option.getOrNull(yield* refs.lookup(Root));
    if (!root) return Message.Arrived();
    const views = viewsOf(root);
    yield* views.show(views.members.find(({ id }) => id === card) ?? null);
    const block = root.getBoundingClientRect().top < 0 ? "start" : "nearest";
    scrollIntoView(root, { block });
    return Message.Arrived();
  }),
);

const FollowViews = Mount.makeStream("FollowRows", {}, (root: HTMLElement) => {
  const views = viewsOf(root);
  return Stream.concat(Stream.fromEffect(views.opening()), views.reveals).pipe(
    Stream.map((card) => Message.Revealed({ row: rowOf(card) })),
  );
});

function read(props: TableProps, at: string | null) {
  const answers = answersOf(props);
  const units = props.state?.mark?.units ?? {};
  const bound = props.bound?.value ?? [];
  const rows = bound.map(({ id }, index): Row => {
    const given = units[id]?.detail;
    const ruling = offeredIn(answers, given?.answer);
    return {
      id,
      name: `${index + 1} of ${bound.length}`,
      recommended: "",
      ruling,
      stands: ruling ? "answered" : "left",
      ...(ruling && given?.reason && { reason: given.reason }),
    };
  });
  const now = standing(answers, rows, props.state);
  const found = rows.findIndex(({ id }) => id === at);
  const index = found >= 0 ? found : Math.max(0, rows.indexOf(now.left[0]!));
  return { ...now, bound, index, row: rows[index] };
}

const draftOf = (props: TableProps, unit: string) => ({
  id: props.id ?? "",
  verb: "mark",
  unit,
});

type Typed = { readonly text: string; readonly attempt: string } | null;

/** The row's reason as the field now has it, and the acts that record it. */
function keep(props: TableProps, row: Row | undefined, draft: Typed, held: boolean) {
  const before = row?.reason ?? "";
  const reason = draft ? draft.text.trim() : held ? "" : before;
  if (!row?.ruling || reason === before)
    return {
      reason: before,
      acts: row?.ruling && draft ? [Draft.set(draftOf(props, row.id), null)] : [],
    };
  return {
    reason,
    acts: rule(props, row, row.ruling, { reason, attempt: draft?.attempt }),
  };
}

const keysOf = (answers: readonly string[], rows: number): RenderedKeys<Message> => ({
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
    ...(["Back", "Forward"] as const).map((title, index) => ({
      id: `table.${title.toLowerCase()}`,
      keys: [index ? "ArrowRight" : "ArrowLeft"],
      title,
      travels: true,
      when: rows > 1,
      message: Message.Stepped({ by: index ? 1 : -1 }),
    })),
  ],
});
// On the row itself, so Tab goes on from a press and the field as it does anywhere.
const rowKeys: RenderedKeys<Message> = {
  title: "One by one",
  key: "row",
  rows: [
    {
      id: "table.why",
      keys: ["Tab"],
      title: "Say why",
      itself: true,
      message: Message.Explained(),
    },
  ],
};

const fieldKeys: RenderedKeys<Message> = {
  title: "One by one",
  key: "field",
  rows: [
    {
      id: "table.row",
      keys: ["Escape"],
      title: "Back to the row",
      message: Message.LeftField(),
    },
  ],
};

/** What a row is judged by, apart so that a press draws none of the others again. */
const Body = Html.component({
  name: "OneByOneBody",
  props: Schema.Struct({ id: Schema.String, body: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div.children(
      markdownSource(h.props.body, h.props.id).map((node) => renderSource(h, node)),
    ),
});

export const OneByOne = Html.component({
  name: "OneByOne",
  props: TableProps,
  model: Model,
  message: Message,
  reads: {
    draft: {
      provider: Draft,
      select: ({ at }: Model, props) => draftOf(props, read(props, at).row?.id ?? ""),
    },
  },
}).make({
  init: () => ({ at: null, held: false }),
  update: {
    Answered: ($, { answer }) => {
      const { row } = read($.props, $.model.at);
      if (!row || !live($.props)) return $.model;
      return $.evolve({ at: row.id, held: false }).run(
        ...rule($.props, row, answer === row.ruling ? null : answer),
        Focus.make({ ref: Card, cause: "return" }),
      );
    },
    Explained: ($) =>
      $.run(Focus.make({ ref: Reason, selector: "leaf-text", cause: "move" })),
    LeftField: ($) => $.run(Focus.make({ ref: Card, cause: "return" })),
    Stepped: ($, { by }) => {
      const { list, index, row } = read($.props, $.model.at);
      const to = list.at((index + by) % list.length);
      if (!to) return $.model;
      const { acts } = keep($.props, row, $.reads.draft, $.model.held);
      return $.evolve({ at: to.id, held: false }).run(
        ...acts,
        ShowRow.make({ card: cardId($.props, to.id) }),
        Focus.make({ ref: Card, cause: "return" }),
      );
    },
    WentOn: ($) => {
      const { row, left, list, index } = read($.props, $.model.at);
      const { acts } = keep($.props, row, $.reads.draft, $.model.held);
      const others = left.filter((each) => each !== row);
      const to = others.find((each) => list.indexOf(each) > index) ?? others[0];
      return to
        ? $.evolve({ at: to.id, held: false }).run(
            ...acts,
            ShowRow.make({ card: cardId($.props, to.id) }),
            Focus.make({ ref: Card, cause: "return" }),
          )
        : $.run(...acts, Focus.make({ ref: DonePress, cause: "move" }));
    },
    PressedDone: ($) => {
      const now = read($.props, $.model.at);
      const { row } = now;
      const { acts, reason } = keep($.props, row, $.reads.draft, $.model.held);
      if (!row || !now.answered.length || (now.done && !acts.length)) return $.model;
      const withReason = (each: Row) => (each === row ? { ...each, reason } : each);
      return $.evolve({ at: row.id, held: false }).run(
        ...acts,
        ...send($.props, { ...now, answered: now.answered.map(withReason) }),
        ShowRow.make({ card: cardId($.props, row.id) }),
      );
    },
    Revealed: ($, { row: id }) => {
      const { row } = read($.props, $.model.at);
      const to = id ?? row?.id;
      if (!to || to === $.model.at) return $.model;
      const { acts } = keep($.props, row, $.reads.draft, $.model.held);
      return $.evolve({ at: to, held: false }).run(
        ...($.model.at ? acts : []),
        ShowRow.make({ card: cardId($.props, to) }),
      );
    },
    Arrived: ($) => {
      const { row } = read($.props, $.model.at);
      if (!row?.reason || $.props.readonly) return $.model;
      const held = $.evolve({ held: true });
      return $.reads.draft
        ? held
        : held.run(Draft.set(draftOf($.props, row.id), { text: row.reason }));
    },
  },
  view: (h, { at }) => {
    const { props } = h;
    const now = read(props, at);
    const { answers, list, bound, row, left, answered, done } = now;
    if (!row)
      return renderHost(h, (root) =>
        root.children(h.p.children("Nothing to mark yet")),
      );
    const takes = live(props);
    const card = (each: Row, place: number, keys: WidgetKeys) => {
      const shows = each === row;
      const drawn = itemMarks(
        h.div.key(each.id),
        each.id,
        props.bound?.origin ?? null,
        { label: each.name },
      )
        .attr("id", cardId(props, each.id))
        .class("lf-one-card")
        .attr("data-lf-view", "")
        .attr("hidden", shows ? undefined : "")
        .attr("tabindex", props.readonly ? undefined : "-1")
        // The page is for this, so its keys work as it opens.
        .attr("autofocus", shows && !props.readonly ? "" : undefined)
        .children(
          Body(h, {
            key: "body",
            props: { id: each.id, body: bound[place]?.body ?? "" },
          }),
          // What paper and a copy say in place of the presses.
          h.p
            .class("lf-one-said")
            .attr("data-lf-gen", "1")
            .children(
              h.strong.children(each.ruling || "Not answered"),
              each.reason ? `: ${each.reason}` : null,
            ),
        );
      return shows ? keys.scope(drawn.ref(Card)) : drawn;
    };
    const step = (keys: WidgetKeys, action: "previous" | "next", id: string) =>
      buttonView(
        h,
        "symbol",
        undefined,
        action === "next" ? "Forward" : "Back",
        { action, key: id },
        (press) =>
          keys
            .control(press, id)
            .on("click", Message.Stepped({ by: action === "next" ? 1 : -1 })),
      );
    const bar = (keys: WidgetKeys, why: WidgetKeys, field: WidgetKeys) =>
      h.div
        .key("bar")
        .attrs(controlAttributes("div", "lf-one-bar"))
        .attr("data-lf-sticks", "")
        .children(
          answers.map((answer, place) => {
            const id = `table.answer-${place + 1}`;
            return buttonView(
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
          }),
          field.scope(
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
                    sends: "save",
                    refusesMedia: "Images can’t go in a reason",
                    cornerAtRest: false,
                    busy: !takes,
                  },
                  onEmit: { RequestedSend: () => Message.WentOn() },
                }),
                h.reads.draft ? null : why.badge(h.kbd, "table.why"),
              ),
          ),
          h.div.class("lf-one-place").children(
            list.length > 1 ? step(keys, "previous", "table.back") : null,
            h.span.attr("role", "status").children(row.name),
            list.length > 1 ? step(keys, "next", "table.forward") : null,
            left.length && takes
              ? buttonView(
                  h,
                  "commit",
                  "lf-one-left",
                  undefined,
                  { key: "left" },
                  (press) =>
                    keys
                      .control(press, "table.next")
                      .attr("title", "Next one left")
                      .on("click", Message.WentOn())
                      .children(`${left.length} left`),
                )
              : h.span.children(done ? "Sent" : `${left.length} left`),
            buttonView(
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
      root
        .ref(Root)
        .onMount(FollowViews({}))
        .children(
          withKeys(h, keysOf(takes ? answers : [], list.length), (keys) => [
            withKeys(h, rowKeys, (why) =>
              withKeys(h, fieldKeys, (field) => [
                // Where Leaf looks for the widget's views.
                h.div
                  .key("rows")
                  .attr("data-lf-authored", "")
                  .children(list.map((each, place) => card(each, place, why))),
                props.readonly ? null : bar(keys, why, field),
              ]),
            ),
          ]),
        ),
    );
  },
});
