/* Shared stateless Effect UI helpers, schemas and mounts for the floating panel's
   views (`panel-view.ts`, `menu-view.ts`, `threads-list.ts`,
   `work-list-view.ts`, `errors-list.ts`, `versions-list.ts`):

   - `VoiceWord` / `StatusWord`: schemas for speaker-attributed runs (`base/voice.js`,
     `state/activity-words.js`) so panel views receive pure, structurally comparable
     props.
   - `ObserveFeedback` & `statusNodes`: observes exposure of the agent's status line
     with the shared read-tracking owner while a view draws it and releases it when the
     view stops drawing it.
   - `PanelAge`: draws a `<time>` element with its clock-time tooltip from pre-computed
     relative age text, computed in the reading that draws it, which follows the clock.
   - `BandedGroups`: draws a list's groups, each a sticky title band, or a foldable
     disclosure heading (`.lf-fp-settled`) with its count, followed by its rows. */
import type { View } from "effect/ui";
import { Effect, Html, Mount, Option, Renderer, Schema } from "/vendor/effect-ui.js";
import { voicedNodes } from "../base/voice.js";
import {
  KeySequence,
  keySequenceModel,
  neutralSteps,
} from "../dom/keyboard/key-sequence.js";
import { pressAttributes } from "../lib/controls.js";
import { ThreadActions } from "../records/thread/actions.js";
import { drawInline, InlineSchema, inlineText, type Inline } from "../lib/inline.js";
import { clockWords } from "../state/clock-words.js";

const ROW_REF_NAME = "FloatingPanel.row";
// Walk stops in the panel's lists span `<button>` and `<section>` (work-list cards).
// Both share one ref name so `HtmlCommand.focus` resolves any stop by key.
export const PanelRowRef = Html.ref(ROW_REF_NAME, "button");
export const PanelRowSectionRef = Html.ref(ROW_REF_NAME, "section");
export const PanelRowAnyRef = Renderer.ref<HTMLElement>(ROW_REF_NAME);
export const ListboxRef = Html.ref("FloatingPanel.listbox", "div");
export const keepsFocus = { preventDefault: "always" } as const;
// What a press on a row of a list its search field drives (`combobox`) keeps: the caret
// in the field. The row's tooltip hears the press before the list round it could, so
// the row keeps it itself.
export const holdsSearch = (combobox: boolean) => (combobox ? keepsFocus : {});

/** A row of a list's walk, by its walk key, and whether it is the list's one Tab stop. */
export const walkRow = (key: string, isStop: boolean) => ({
  "data-lf-walk-key": key,
  tabindex: isStop ? "0" : "-1",
});

/** Combobox option attributes shared across Menu and Threads rows. */
export const optionAttrs = (
  combobox: boolean,
  selected: boolean,
  disabled = false,
): Record<string, string | undefined> =>
  combobox
    ? {
        role: "option",
        ...(disabled ? {} : { "aria-selected": selected ? "true" : "false" }),
      }
    : {};

const SaidPart = Schema.Struct({
  text: Schema.String,
  voice: Schema.Literals(["agent", "leaf"]),
});
const KeyPart = Schema.Struct({
  keys: Schema.Array(Schema.String),
});
// An age a seat draws ticking (`voice.AgePart`), such as the one an On it carries.
const AgePart = Schema.Struct({ since: Schema.String });
const InlinePart = Schema.Struct({ inline: InlineSchema });
export const VoiceWord = Schema.Union([
  Schema.String,
  SaidPart,
  KeyPart,
  AgePart,
  InlinePart,
]);
export type VoiceWord = typeof VoiceWord.Type;

const StatusSource = Schema.Struct({
  item: Schema.String,
  event_id: Schema.String,
});

const StatusSaidPart = Schema.Struct({
  text: Schema.String,
  voice: Schema.Literals(["agent", "leaf"]),
  source: Schema.optional(Schema.NullOr(StatusSource)),
});
export const StatusWord = Schema.Union([
  Schema.String,
  StatusSaidPart,
  KeyPart,
  AgePart,
  InlinePart,
]);
export type StatusWord = typeof StatusWord.Type;

export const AgeProps = Schema.Struct({
  datetime: Schema.String,
  text: Schema.String,
});
export type AgeProps = typeof AgeProps.Type;

const FeedbackSpecSchema = Schema.Struct({
  input_id: Schema.String,
  reply_id: Schema.String,
  reply_kind: Schema.String,
  presentation_kind: Schema.String,
  surface: Schema.String,
});
export type FeedbackSpec = typeof FeedbackSpecSchema.Type;

// Each node of the agent's status line is observed while a view draws it, where the page
// keeps what the user has read (records/thread/read.js), and let go as it stops.
export const ObserveFeedback = Mount.make(
  "FloatingPanel.observeFeedback",
  { args: { feedback: FeedbackSpecSchema } },
  (node: Element, { feedback }: { feedback: FeedbackSpec }) =>
    Effect.gen(function* () {
      const actions = Option.getOrNull(yield* Effect.serviceOption(ThreadActions));
      const stop = actions?.commands.read.observeFeedback(node, feedback);
      return yield* Effect.never.pipe(Effect.ensuring(Effect.sync(() => stop?.())));
    }),
);

const isStatusWordList = (
  words: StatusWord | readonly StatusWord[],
): words is readonly StatusWord[] => Array.isArray(words);

/** Draws status words in their speakers' faces, drawing inline key sequences as standard
 *  keycaps (`KeySequence`) and observing exposure of any agent sentence carrying response
 *  identity (`source`). */
export const statusNodes = <Msg>(
  h: Html.H<Msg>,
  words: StatusWord | readonly StatusWord[],
): (string | View.Content<Msg>)[] => {
  const parts: readonly StatusWord[] = isStatusWordList(words) ? words : [words];
  const nodes: (string | View.Content<Msg>)[] = [];
  for (const part of parts) {
    if (typeof part === "object" && "keys" in part) {
      nodes.push(KeySequence(h, keySequenceModel(neutralSteps(part.keys))));
    } else if (
      typeof part === "string" ||
      "since" in part ||
      "inline" in part ||
      !part.source
    ) {
      for (const node of voicedNodes(h, part)) if (node !== null) nodes.push(node);
    } else {
      nodes.push(
        h.span
          .key(`feedback:${part.source.event_id}`)
          .class("lf-fp-status-feedback")
          .attr("data-lf-voice", part.voice)
          .onMount(
            ObserveFeedback({
              feedback: {
                input_id: part.source.item,
                reply_id: part.source.event_id,
                reply_kind: "work",
                presentation_kind: "status_words",
                surface: "panel",
              },
            }),
          )
          .children(part.text),
      );
    }
  }
  return nodes;
};

/** An age the panel shows, whose tooltip is the clock time behind it as every age's is
 *  (`state/clock-words.js`): short in `.lf-fp-age` at a line's end, or in Leaf's voice
 *  inside a sentence Leaf says (`spoken`). `key` tells the ages one view draws apart; an
 *  age without one stands in a row whose own tooltip says that time. */
export const PanelAge = <Msg>(
  h: Html.H<Msg>,
  age: AgeProps,
  {
    key,
    face = "lf-fp-age",
    spoken = false,
  }: { key?: string; face?: string | null; spoken?: boolean } = {},
) => {
  const className = spoken || !face ? undefined : face;
  const node =
    key === undefined
      ? h.time.class(className).attr("datetime", age.datetime).children(age.text)
      : clockWords(h, {
          key: `age:${key}`,
          datetime: age.datetime,
          className,
          words: age.text,
        });
  return spoken ? h.span.attr("data-lf-voice", "leaf").children(node) : node;
};

export interface BandedGroup<T> {
  readonly key: string;
  readonly title: Inline;
  readonly items: readonly T[];
  readonly count?: number | string;
  readonly folds?: boolean;
  readonly open?: boolean;
}

/** Groups of rows, each opened by its sticky band, with foldable groups wearing a
 *  `.lf-fp-settled` disclosure press that counts its rows, for a list that
 *  holds them as `.lf-rows-group`.
 *  Every row stands beside the bands in that one list rather than inside a box of its
 *  group's, so a row keeps its node as the groups around it change, as when an item
 *  arriving above heads a group of its own or splits the one the row stood in, and the
 *  browser's scroll anchoring keeps the row where the reader had it
 *  (readings/user-place.js). A combobox listbox (`listbox: true`) holds only options
 *  and their groups, so there each group's band and options stand in a group of the
 *  group's own, named by its title, which takes no layout box (controls.css), and a
 *  band that is no press stands out of the accessibility tree. */
export const BandedGroups = <Msg, T, R = never>(
  h: Html.H<Msg>,
  groups: readonly BandedGroup<T>[],
  renderRow: (item: T, group: BandedGroup<T>) => View.Content<Msg, R>,
  onToggle?: (key: string) => Msg,
  options?: { readonly listbox?: boolean; readonly stop?: string | null },
) => {
  const listbox = Boolean(options?.listbox);
  return groups.flatMap<View.Content<Msg, R>>((group) => {
    const folds = Boolean(group.folds);
    const isOpen = Boolean(group.open);
    const folded = folds && !isOpen;
    const band = h.h3
      .key(`band:${group.key}`)
      .class("lf-rows-head")
      .attr("aria-hidden", listbox && !folds ? "true" : undefined)
      .children(
        folds
          ? h.button
              .ref(PanelRowRef.at(`group:${group.key}`))
              .attrs(pressAttributes("row", "lf-fp-settled lf-disclosure-marker"))
              .attrs(
                walkRow(`group:${group.key}`, options?.stop === `group:${group.key}`),
              )
              .attr("data-lf-band", "")
              .attr("aria-expanded", isOpen ? "true" : "false")
              .on("click", () => onToggle?.(group.key))
              .children(
                // A folded title opens with Leaf's own word in a `bdi`, which WebKit
                // passes over for `dir` and not for `unicode-bidi: plaintext`.
                h.span
                  .class("lf-row-main")
                  .attr("dir", "auto")
                  .children(
                    drawInline(h, group.title),
                    group.count === undefined ? null : "\u00a0",
                  ),
                group.count === undefined
                  ? null
                  : h.span.class("lf-row-end").children(String(group.count)),
              )
          : h.span.class("lf-row-main").children(drawInline(h, group.title)),
      );
    const rows = folded ? [] : group.items.map((item) => renderRow(item, group));
    return listbox
      ? [
          h.div
            .key(group.key)
            .class("lf-rows-group")
            .attr("role", "group")
            .attr("aria-label", inlineText(group.title))
            .children(band, rows),
        ]
      : [band, ...rows];
  });
};
