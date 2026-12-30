/* A list of lessons drawn from data, whose one verb keeps an answer for each: a press
 * moves that lesson to Tuesday, over the day the data gives it. */
import { Command, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  itemMarks,
  defineWidget,
  renderHost,
  InputReading,
  RecordAction,
  widgetProps,
} from "/runtime/effect-widget.js";

type Lessons = readonly { readonly key: string; readonly day: string }[];

const Message = UiSchema.TaggedEnum({ Moved: { lesson: Schema.String } });

const LessonDays = Html.component({
  name: "LessonDays",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(InputReading<Lessons>()),
  }),
  model: Schema.Null,
  message: Message,
}).make({
  init: () => null,
  update: {
    Moved: ($, { lesson }) =>
      $.run(
        RecordAction.make({
          verb: "move",
          detail: { lesson, day: "Tuesday" },
          summary: "moved it to Tuesday",
        }).pipe(Command.asNoop),
      ),
  },
  view: (h) => {
    const { value, state } = h.props;
    const moved = state?.["move"];
    const units = moved && "units" in moved ? moved.units : {};
    return renderHost(h, (root) =>
      root.children(
        (value?.value ?? []).map(({ key, day }) =>
          h.div
            .key(key)
            .attrs(itemMarks(key, value?.origin ?? null))
            .children(
              `Lesson ${key}: ${String(units[key]?.detail?.["day"] ?? day)} `,
              h.button
                .attr("type", "button")
                .on("click", Message.Moved({ lesson: key }))
                .children("Move to Tuesday"),
            ),
        ),
      ),
    );
  },
});

export default defineWidget("lf-lessons", LessonDays);
