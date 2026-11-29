// The merge film's frame decorates an authored list whose step descriptions can take
// comments. The step buttons invoke the film's --seek command. Pressing another part
// of the row activates the same button. Leaf replaces the widget when a revision edits
// its list, so the Mount follows the same authored nodes for its lifetime.

import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget } from "/runtime/effect-widget.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";

const AuthoredNode = Schema.instanceOf(HTMLElement).pipe(
  Schema.overrideToEquivalence(() => (first, second) => first === second),
);
const Button = Schema.instanceOf(HTMLButtonElement).pipe(
  Schema.overrideToEquivalence(() => (first, second) => first === second),
);
const Steps = Schema.Array(
  Schema.Struct({ row: AuthoredNode, button: Button, line: AuthoredNode }),
);
const State = Schema.Literals(["run", "skip", "fail", "unreached"]);
const Tone = Schema.Literals(["ink", "ok", "bad"]);
const Frame = Schema.optional(
  Schema.NullOr(
    Schema.Struct({
      chapter: Schema.String,
      caption: Schema.String,
      captionTone: Tone,
      status: Schema.Record(Schema.String, State),
    }),
  ),
);

const Message = UiSchema.TaggedEnum({ PressedRow: { button: Button } });
const Seek = Command.make("SeekMergeStep", { args: { button: Button } }, ({ button }) =>
  Effect.sync(() => {
    button.click();
    return Component.noop;
  }),
);

const FollowFilm = Mount.makeStream(
  "FollowMergeFilm",
  { args: { list: AuthoredNode, steps: Steps, frame: Frame } },
  (_anchor, { list, steps }, changes) =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            // The author places each caption slot beside its step description.
            // Effect UI has no portal into those slots, so the Mount fills them.
            for (const { line } of steps) {
              keeps(line, "data-lf-gen", "1");
              line.toggleAttribute("data-lf-said", true);
            }
            const controller = new AbortController();
            list.addEventListener(
              "click",
              ({ target }) => {
                if (!(target instanceof Element) || target.closest("button")) return;
                const row = target.closest("li");
                const step = steps.find((step) => step.row === row);
                if (step)
                  Queue.offerUnsafe(queue, Message.PressedRow({ button: step.button }));
              },
              { signal: controller.signal },
            );
            return controller;
          }),
          (controller) => Effect.sync(() => controller.abort()),
        );
        yield* Stream.runForEach(changes, ({ frame }) =>
          Effect.sync(() => {
            for (const { row, button, line } of steps) {
              const key = button.value;
              const now = key === frame?.chapter;
              const state = frame?.status[key] ?? "run";
              keeps(row, "data-state", state);
              keeps(button, "disabled", state === "unreached" ? "" : null);
              row.toggleAttribute("data-now", now);
              // The row already names the step. Show the rest of the caption only
              // where it says what the step list doesn't, such as why a hook failed.
              const telling = key === "setup" || key === "end" || state !== "run";
              keepsText(
                line,
                frame && now && telling
                  ? frame.caption.replace(/^\d · [^—]+— /, "")
                  : "",
              );
              keeps(line, "data-tone", frame?.captionTone ?? null);
            }
          }),
        );
      }),
    ),
);

const MergeSteps = Html.component({
  name: "MergeSteps",
  props: Schema.Struct({
    list: Schema.NullOr(AuthoredNode),
    steps: Steps,
    frame: Frame,
  }),
  model: Schema.Struct({}),
  message: Message,
}).make({
  init: () => ({}),
  update: { PressedRow: ($, { button }) => $.run(Seek.make({ button })) },
  view: (h) => {
    const { list, steps, frame } = h.props;
    const anchor = h.span.attr("hidden", "");
    return list ? anchor.onMount(FollowFilm({ list, steps, frame })) : anchor;
  },
});

defineWidget("lf-merge-steps", MergeSteps, {
  properties: ["frame"],
  inputs: (host) => {
    const list = host.querySelector(":scope > ol");
    if (!(list instanceof HTMLOListElement)) return { list: null, steps: [] };
    const steps = [...list.children].flatMap((row) => {
      const button = row.querySelector(":scope > h3 > button");
      const line = row.querySelector(":scope > .this-run");
      return row instanceof HTMLLIElement &&
        button instanceof HTMLButtonElement &&
        line instanceof HTMLElement
        ? [{ row, button, line }]
        : [];
    });
    return { list, steps };
  },
});
