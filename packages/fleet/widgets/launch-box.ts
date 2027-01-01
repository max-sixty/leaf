/* What New session holds: Leaf's text box on the `launch` draft, and behind its ⋯ the
 * choices that have to be right before a session exists, which its harness and model are.
 * The user's words carry the rest, since a session can find a repository and a branch once
 * it runs.
 *
 * What the user chose is the draft's `payload`, so it lasts and leaves with its words, and
 * each new draft starts on the usual harness again: the user switches often, and a choice
 * kept from the last start would take words somewhere they didn't say. With nothing
 * chosen the words decide, as they do where the user names a harness in them. */
import { Html, Option, Schema, UiSchema } from "/vendor/effect-ui.js";
import { Draft, Focus, WidgetField } from "/runtime/leaf.js";
import { offerAttributes, radioGroup } from "/runtime/lib/controls.js";
import { keepsFocus } from "/runtime/lib/effect-helpers.js";

const Harness = Schema.Literals(["claude-code", "codex", "antigravity"]);
/** What the user chose for a launch: nothing where the words decide. */
export const LaunchChoice = Schema.Struct({
  harness: Schema.optionalKey(Harness),
  model: Schema.optionalKey(Schema.String),
});
export type LaunchChoice = typeof LaunchChoice.Type;
const readChoice = Schema.decodeUnknownOption(LaunchChoice);

const HARNESSES: readonly {
  readonly id: typeof Harness.Type;
  readonly name: string;
}[] = [
  { id: "claude-code", name: "Claude Code" },
  { id: "codex", name: "Codex" },
  { id: "antigravity", name: "Antigravity" },
];

const Props = Schema.Struct({
  widget: Schema.String,
  // The harness a session starts in when nothing says otherwise (`new-session.ts`).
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
  Chose: { choice: LaunchChoice },
  PickedModel: { model: Schema.String },
  Pointed: { pointed: Schema.Boolean },
  Sent: { text: Schema.String, attempt: Schema.optional(Schema.String) },
});
const Events = UiSchema.TaggedEnum({
  Sent: { prompt: Schema.String, attempt: Schema.String, choice: LaunchChoice },
});

const BoxRef = Html.ref("Fleet.launchBox", "div");

export const LaunchBox = Html.component({
  name: "FleetLaunchBox",
  props: Props,
  // Whether a pointer opened the list of models. The list took focus from the words, so
  // its pick gives it back; a key's pick may be one of several.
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
    Chose: ($, { choice }) =>
      $.run(
        Draft.set(launchDraft($.props.widget), {
          text: $.reads.draft?.text ?? "",
          payload: choice,
        }),
      ),
    PickedModel: ($, { model }) => {
      const { harness } = choiceIn($.reads.draft);
      const picked = $.run(
        Draft.set(launchDraft($.props.widget), {
          text: $.reads.draft?.text ?? "",
          payload: { ...(harness && { harness }), ...(model && { model }) },
        }),
      );
      return $.model.pointed
        ? picked.run(
            Focus.make({ ref: BoxRef, selector: "leaf-text", cause: "return" }),
          )
        : picked;
    },
    Pointed: ($, { pointed }) => $.evolve({ pointed }),
    Sent: ($, { text, attempt }) =>
      attempt
        ? $.emit(
            Events.Sent({ prompt: text, attempt, choice: choiceIn($.reads.draft) }),
          )
        : $.model,
  },
  view: (h) => {
    const { widget, usual, models } = h.props;
    const choice = choiceIn(h.reads.draft);
    const harness = choice.harness ?? usual;
    const offered = models[harness] ?? [];
    const chosen = [
      choice.harness && HARNESSES.find(({ id }) => id === harness)!.name,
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
          options: [
            radioGroup(h, {
              key: "harness",
              label: "Harness",
              items: HARNESSES,
              value: ({ id }) => id,
              checked: ({ id }) => id === harness,
              // A model belongs to its harness, so another one starts on its usual model.
              onPick: ({ id }) =>
                Message.Chose({ choice: id === usual ? {} : { harness: id } }),
              root: (group) => group.on("mousedown", () => undefined, keepsFocus),
              render: (button, { name }) => button.children(name),
            }),
            offered.length
              ? h.select
                  .key(`model:${harness}`)
                  .attrs(offerAttributes("select"))
                  .attr("aria-label", "Model")
                  .value(choice.model ?? "")
                  .on("pointerdown", () => Message.Pointed({ pointed: true }))
                  .on("keydown", () => Message.Pointed({ pointed: false }))
                  .on("change", ({ value }) => Message.PickedModel({ model: value }))
                  .children(
                    h.option.attr("value", "").children("Usual model"),
                    offered.map(({ id, name }) =>
                      h.option.key(id).attr("value", id).children(name),
                    ),
                  )
              : null,
          ],
        },
      }),
    );
  },
});
