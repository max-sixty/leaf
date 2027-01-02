/* What New session holds: Leaf's text box on the `launch` draft, and behind its ⋯ the
 * choices that have to be right before a session exists, which its harness and model are.
 * The user's words carry the rest, since a session can find a repository and a branch once
 * it runs.
 *
 * What the user chose is the draft's `payload`, so it lasts and leaves with its words, and
 * each new draft starts on the usual harness again: the user switches often, and a choice
 * kept from the last start would take words somewhere they didn't say. With nothing
 * chosen the words decide, as they do where the user names a harness in them. */
import {
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { Draft, Focus, WidgetField } from "/runtime/leaf.js";
import { controlAttributes, radioGroup } from "/runtime/lib/controls.js";
import { keepsFocus } from "/runtime/lib/effect-helpers.js";
import { HARNESS_NAMES } from "./model.js";

/** The harnesses Fleet starts sessions in. */
export const Harness = Schema.Literals(["claude-code", "codex", "antigravity"]);
/** What the user chose for a launch: nothing where the words decide. */
export const LaunchChoice = Schema.Struct({
  harness: Schema.optionalKey(Harness),
  model: Schema.optionalKey(Schema.String),
});
export type LaunchChoice = typeof LaunchChoice.Type;
const readChoice = Schema.decodeUnknownOption(LaunchChoice);

const HARNESSES = Harness.literals.map((id) => ({ id, name: HARNESS_NAMES[id] }));

const Props = Schema.Struct({
  widget: Schema.String,
  // The harness a session starts in where the user picks none (`usualHarness`, listing.ts).
  usual: Harness,
  // The models each harness offers, as it names them.
  models: Schema.Record(
    Schema.String,
    Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  ),
});

const launchDraft = (widget: string) => ({ id: widget, verb: "launch" });
const choiceIn = (draft: { readonly payload?: unknown } | null): LaunchChoice =>
  Option.getOrElse(readChoice(draft?.payload), () => ({}));

const Message = UiSchema.TaggedEnum({
  Chose: { choice: LaunchChoice, last: Schema.Boolean },
  Pointed: {},
  Finished: {},
  Sent: { text: Schema.String, attempt: Schema.optional(Schema.String) },
});
const Events = UiSchema.TaggedEnum({
  Sent: { prompt: Schema.String, attempt: Schema.String, choice: LaunchChoice },
});

const BoxRef = Html.ref("Fleet.launchBox", "div");
// Which also closes the options, since it takes the user out of them.
const toWords = () =>
  Focus.make({ ref: BoxRef, selector: "leaf-text", cause: "return" });

// Return in the options goes back to the words, since an arrow has picked already. Heard on
// its way down, because the kit's radio keeps the key and does nothing with it.
const FinishOnReturn = Mount.makeStream(
  "Fleet.finishOnReturn",
  {},
  (options: HTMLElement) =>
    Stream.callback<typeof Message.Type>((queue) =>
      Effect.map(Effect.abortSignal, (signal) =>
        options.addEventListener(
          "keydown",
          (event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            event.stopPropagation();
            Queue.offerUnsafe(queue, Message.Finished());
          },
          { capture: true, signal },
        ),
      ),
    ),
);

export const LaunchBox = Html.component({
  name: "FleetLaunchBox",
  props: Props,
  // Whether a pointer opened the list of models, whose pick then goes back to the words the
  // list took focus from. A key's pick may be one of several, until Return.
  model: Schema.Struct({ pointed: Schema.Boolean }),
  message: Message,
  events: Events,
  reads: {
    draft: {
      provider: Draft,
      select: (_model, props) => launchDraft(props.widget),
    },
  },
}).make({
  init: () => ({ pointed: false }),
  update: {
    Chose: ($, { choice, last }) => {
      const chose = $.evolve({ pointed: false }).run(
        Draft.set(launchDraft($.props.widget), {
          text: $.reads.draft?.text ?? "",
          payload: choice,
        }),
      );
      return last ? chose.run(toWords()) : chose;
    },
    Pointed: ($) => $.evolve({ pointed: true }),
    Finished: ($) => $.run(toWords()),
    Sent: ($, { text, attempt }) =>
      attempt
        ? $.emit(
            Events.Sent({ prompt: text, attempt, choice: choiceIn($.reads.draft) }),
          )
        : $.model,
  },
  view: (h, { pointed }) => {
    const { widget, usual, models } = h.props;
    const choice = choiceIn(h.reads.draft);
    const harness = choice.harness ?? usual;
    const offered = models[harness] ?? [];
    const chosen = [
      harness !== usual && HARNESS_NAMES[harness],
      choice.model &&
        (offered.find(({ id }) => id === choice.model)?.name ?? choice.model),
    ].filter(Boolean);
    return h.div.ref(BoxRef).children(
      WidgetField(h, {
        key: "prompt",
        props: {
          widget,
          verb: "launch",
          name: "prompt",
          label: "Prompt",
          hint: "New session…",
          sends: "start session",
          chosen: chosen.join(" · "),
        },
        onEmit: {
          RequestedSend: ({ text, attempt }) => Message.Sent({ text, attempt }),
        },
        slots: {
          options: h.div
            .key("options")
            .class("lf-fleet-launch-options")
            .onMount(FinishOnReturn({}))
            .children(
              radioGroup(h, {
                key: "harness",
                label: "Harness",
                items: HARNESSES,
                value: ({ id }) => id,
                checked: ({ id }) => id === harness,
                // A model belongs to its harness, so another one starts on its usual model.
                onPick: ({ id }) =>
                  Message.Chose({
                    choice: id === usual ? {} : { harness: id },
                    last: false,
                  }),
                root: (group) => group.on("mousedown", () => undefined, keepsFocus),
                render: (button, { name }) => button.children(name),
              }),
              offered.length
                ? h.select
                    .key(`model:${harness}`)
                    .attrs(controlAttributes("select", "lf-fleet-launch-model"))
                    .attr("aria-label", "Model")
                    .value(choice.model ?? "")
                    .on("pointerdown", () => Message.Pointed())
                    .on("change", ({ value }) =>
                      Message.Chose({
                        choice: value
                          ? { harness, model: value }
                          : harness === usual
                            ? {}
                            : { harness },
                        last: pointed,
                      }),
                    )
                    .children(
                      h.option.attr("value", "").children("Usual model"),
                      offered.map(({ id, name }) =>
                        h.option.key(id).attr("value", id).children(name),
                      ),
                    )
                : null,
            ),
        },
      }),
    );
  },
});
