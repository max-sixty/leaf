/* What New session holds: Leaf's comment field on the `launch` draft, and the choices that
 * have to be made before a session exists, which its harness and model are. The user's
 * words carry the rest, since a session can find a repository and a branch once it runs.
 *
 * The choices are the draft's `payload`, so they last and leave with its words. With none
 * made, a ⋯ before Send opens them in a line under the words, and the words alone decide.
 * One made stands there by name once the line is put away, and opens it again in the ⋯'s
 * place. Opened by key the line takes focus, and by a pointer it leaves the caret in the
 * words. Writing on puts it away. */
import { Html, Option, Schema, UiSchema } from "/vendor/effect-ui.js";
import { Draft, Focus, WidgetField, withKeys } from "/runtime/leaf.js";
import { actionPress, buttonAttributes, radioGroup } from "/runtime/lib/controls.js";
import { keepsFocus } from "/runtime/lib/effect-helpers.js";
import { symbolSvg } from "/runtime/lib/symbols.js";

const Harness = Schema.Literals(["claude-code", "codex", "antigravity"]);
type Harness = typeof Harness.Type;
/** What the user chose for a launch: nothing where the words decide. */
export const LaunchChoice = Schema.Struct({
  harness: Schema.optionalKey(Harness),
  model: Schema.optionalKey(Schema.String),
});
export type LaunchChoice = typeof LaunchChoice.Type;
const readChoice = Schema.decodeUnknownOption(LaunchChoice);

// Where a session starts when nothing says otherwise.
const USUAL: Harness = "claude-code";
const HARNESSES: readonly { readonly id: Harness; readonly name: string }[] = [
  { id: "claude-code", name: "Claude Code" },
  { id: "codex", name: "Codex" },
  { id: "antigravity", name: "Antigravity" },
];
// The models each harness offers, as it names them. Trial values: the harnesses' own lists
// are to come with `fleet-sessions`.
const named = (...pairs: readonly (readonly [string, string])[]) =>
  pairs.map(([id, name]) => ({ id, name }));
const MODELS: Readonly<Record<Harness, ReturnType<typeof named>>> = {
  "claude-code": named(
    ["opus", "Opus"],
    ["fable", "Fable"],
    ["sonnet", "Sonnet"],
    ["haiku", "Haiku"],
  ),
  codex: named(
    ["gpt-6.3-astra", "GPT-6.3 Astra"],
    ["gpt-6.2-sol", "GPT-6.2 Sol"],
    ["gpt-6.1-terra", "GPT-6.1 Terra"],
    ["gpt-6-luna", "GPT-6 Luna"],
  ),
  antigravity: named(
    ["gemini-4-neon-high", "Gemini Neon"],
    ["gemini-4-carbon-high", "Gemini Carbon"],
    ["gemini-helium-high", "Gemini Helium"],
    ["claude-opus-5-5-high", "Claude Opus 5.5"],
  ),
};

const launchDraft = (widget: string) => ({ id: widget, verb: "launch" });
const choiceIn = (draft: { readonly payload?: unknown } | null): LaunchChoice =>
  Option.getOrElse(readChoice(draft?.payload), () => ({}));

const Message = UiSchema.TaggedEnum({
  Pressed: { byKey: Schema.Boolean },
  Wrote: {},
  Left: {},
  Pointed: { pointed: Schema.Boolean },
  Chose: { choice: LaunchChoice, back: Schema.Boolean },
  Sent: { text: Schema.String, attempt: Schema.optional(Schema.String) },
});
const Events = UiSchema.TaggedEnum({
  Sent: { prompt: Schema.String, attempt: Schema.String, choice: LaunchChoice },
});

const BoxRef = Html.ref("Fleet.launchBox", "div");
const toWords = () =>
  Focus.make({ ref: BoxRef, selector: "leaf-text", cause: "return" });
const toChoices = () =>
  Focus.make({
    ref: BoxRef,
    selector: '[role="radio"][tabindex="0"]',
    cause: "move",
  });

export const LaunchBox = Html.component({
  name: "FleetLaunchBox",
  props: Schema.Struct({ widget: Schema.String }),
  // The words the options were opened on, which they stand open for, or null.
  // Whether the user opened the model list by pointer, whose pick returns them to the
  // words, since the list took the focus there.
  model: Schema.Struct({
    openOn: Schema.NullOr(Schema.String),
    pointed: Schema.Boolean,
  }),
  message: Message,
  events: Events,
  reads: {
    draft: {
      provider: Draft,
      select: (_model, props) => launchDraft(props.widget),
      onChange: () => Message.Wrote(),
    },
  },
}).make({
  init: () => ({ openOn: null, pointed: false }),
  update: {
    Pressed: ($, { byKey }) => {
      const open = $.model.openOn === null;
      const next = $.evolve({
        openOn: open ? ($.reads.draft?.text ?? "") : null,
      });
      return byKey ? next.run(open ? toChoices() : toWords()) : next;
    },
    Wrote: ($) =>
      $.model.openOn === ($.reads.draft?.text ?? "")
        ? $.model
        : $.evolve({ openOn: null }),
    Left: ($) => $.evolve({ openOn: null }).run(toWords()),
    Pointed: ($, { pointed }) => $.evolve({ pointed }),
    Chose: ($, { choice, back }) => {
      const next = $.run(
        Draft.set(launchDraft($.props.widget), {
          text: $.reads.draft?.text ?? "",
          payload: choice,
        }),
      );
      return back ? next.run(toWords()) : next;
    },
    Sent: ($, { text, attempt }) =>
      attempt
        ? $.evolve({ openOn: null }).emit(
            Events.Sent({
              prompt: text,
              attempt,
              choice: choiceIn($.reads.draft),
            }),
          )
        : $.model,
  },
  view: (h, { openOn, pointed }) => {
    const { widget } = h.props;
    const open = openOn !== null;
    const choice = choiceIn(h.reads.draft);
    const harness = choice.harness ?? USUAL;
    const offered = MODELS[harness];
    const chosen = [
      choice.harness && HARNESSES.find(({ id }) => id === harness)!.name,
      offered.find(({ id }) => id === choice.model)?.name,
    ].filter(Boolean);
    const more = actionPress(
      h,
      "symbol",
      undefined,
      "Options",
      { action: "more", key: "more" },
      (press) =>
        press
          .attr("data-lf-disc", "")
          .attr("aria-expanded", open ? "true" : "false")
          .on("mousedown", () => undefined, keepsFocus)
          .on("click", ({ pointerType }) =>
            Message.Pressed({ byKey: pointerType === "" }),
          ),
    );
    const field = WidgetField(h, {
      key: "prompt",
      props: {
        widget,
        verb: "launch",
        name: "prompt",
        label: "Prompt",
        hint: "New session…",
        sends: "start session",
        framed: false,
      },
      // One opener at a time: a choice made opens the options from its own words.
      slots: { trailing: open || !chosen.length ? more : null },
      onEmit: {
        RequestedSend: ({ text, attempt }) => Message.Sent({ text, attempt }),
      },
    });
    const options = h.div
      .key("options")
      .class("lf-fleet-launch-options")
      .attr("role", "group")
      .attr("aria-label", "Options")
      .children(
        radioGroup(h, {
          key: "harness",
          className: "lf-fleet-launch-harness",
          label: "Harness",
          items: HARNESSES,
          value: ({ id }) => id,
          checked: ({ id }) => id === harness,
          // A model belongs to its harness, so another one starts on its usual model.
          onPick: ({ id }) =>
            Message.Chose({
              choice: id === USUAL ? {} : { harness: id },
              back: false,
            }),
          root: (group) => group.on("mousedown", () => undefined, keepsFocus),
          render: (button, { name }) => button.children(name),
        }),
        h.span
          .key(`model:${harness}`)
          .class("lf-fleet-launch-model")
          .children(
            h.select
              .attr("aria-label", "Model")
              .value(choice.model ?? "")
              .attr("data-lf-fleet-chosen", choice.model ? "" : undefined)
              .on("pointerdown", () => Message.Pointed({ pointed: true }))
              .on("keydown", () => Message.Pointed({ pointed: false }))
              .on("change", ({ value }) =>
                Message.Chose({
                  choice: {
                    ...(choice.harness && { harness: choice.harness }),
                    ...(value && { model: value }),
                  },
                  back: pointed,
                }),
              )
              .children(
                h.option.attr("value", "").children("Usual model"),
                offered.map(({ id, name }) =>
                  h.option.key(id).attr("value", id).children(name),
                ),
              ),
            symbolSvg(h, "down", "lf-action-symbol"),
          ),
      );
    const kept = h.div
      .key("kept")
      .class("lf-fleet-launch-options")
      .children(
        h.button
          .attrs(buttonAttributes("inline", "lf-fleet-launch-kept"))
          .attr("aria-label", `Options: ${chosen.join(", ")}`)
          .on("mousedown", () => undefined, keepsFocus)
          .on("click", ({ pointerType }) =>
            Message.Pressed({ byKey: pointerType === "" }),
          )
          .children(chosen.join(" · ")),
      );
    return withKeys(
      h,
      {
        title: "In New session’s options",
        rows: [
          {
            id: "fleet.options.close",
            title: "Close options",
            keys: ["Escape"],
            when: open,
            message: Message.Left(),
          },
        ],
      },
      (keys) =>
        keys
          .scope(h.div)
          .ref(BoxRef)
          .class("lf-fleet-launch")
          .attr("data-lf-focus-face", "")
          .children(field, open ? options : chosen.length ? kept : null),
    );
  },
});
