/* Shared stateless Effect UI helpers, schemas and mounts for the floating panel's
   views (`panel-view.ts`, `pages-list.ts`, `menu-view.ts`, `threads-list.ts`,
   `queue-view.ts`, `errors-list.ts`, `versions-list.ts`):

   - `VoiceWord` / `StatusWord`: schemas for speaker-attributed runs (`base/voice.js`,
     `state/activity-words.js`) so panel views receive pure, structurally comparable
     props.
   - `StopPips`: a walk's stops as pips, which lead the panel's fields while the walk stands.
   - `ObserveFeedback` & `statusNodes`: observes exposure of the agent's status sentence
     with the shared read-tracking owner while a view draws it and releases it when the
     view stops drawing it.
   - `PanelAge`: draws a `<time>` element with its clock-time tooltip from pre-computed
     relative age text (computed inside the owner's frame atom so clock ticks stay
     subscribed).
   - `BandedGroups`: draws a list's groups, each a sticky count band, or a foldable
     disclosure heading (`.lf-fp-settled`), followed by its rows. */
import type { View } from "effect/ui";
import {
  Component,
  Effect,
  Html,
  Mount,
  Renderer,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
import { voicedNodes } from "../base/voice.js";
import { type WalkStops, walkPositionLabel } from "../records/walk-position.js";
import {
  KeySequence,
  keySequenceModel,
  neutralSteps,
} from "../dom/keyboard/key-sequence.js";
import { pressAttributes } from "../lib/controls.js";
import { strictRef } from "../lib/effect-helpers.js";
import { clockWords } from "../state/clock-words.js";

const ROW_REF_NAME = "FloatingPanel.row";
// Walk stops in the panel's lists span `<button>`, `<section>` (On cards), and `<a>`
// (neighbour pages). All share one ref name so `PanelWalk` and `HtmlCommand.focus`
// resolve any stop by key.
export const PanelRowRef = Html.ref(ROW_REF_NAME, "button");
export const PanelRowSectionRef = Html.ref(ROW_REF_NAME, "section");
export const PanelRowLinkRef = Html.ref(ROW_REF_NAME, "a");
export const PanelRowAnyRef = Renderer.ref<HTMLElement>(ROW_REF_NAME);
export const ListboxRef = Html.ref("FloatingPanel.listbox", "div");
export const keepsFocus = { preventDefault: "always" } as const;
// What a press on a row of a list its search field drives (`combobox`) keeps: the caret
// in the field. The row's tooltip hears the press before the list round it could, so
// the row keeps it itself.
export const holdsSearch = (combobox: boolean) => (combobox ? keepsFocus : {});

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

export const SaidPart = Schema.Struct({
  text: Schema.String,
  voice: Schema.Literals(["agent", "leaf"]),
});
const KeyPart = Schema.Struct({
  keys: Schema.Array(Schema.String),
});
// An age a seat draws ticking (`voice.AgePart`), such as the one an On it carries.
const AgePart = Schema.Struct({ since: Schema.String });
export const VoiceWord = Schema.Union([Schema.String, SaidPart, KeyPart, AgePart]);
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

export type ObserveFeedbackFn = (node: Element, feedback: FeedbackSpec) => () => void;

export const ObserveFeedbackFnSchema = strictRef<ObserveFeedbackFn>(
  (value): value is ObserveFeedbackFn => typeof value === "function",
);

// Each node of the agent's status sentence is observed while a view draws it, and let
// go as it stops.
export const ObserveFeedback = Mount.make(
  "FloatingPanel.observeFeedback",
  {
    args: {
      feedback: FeedbackSpecSchema,
      observe: Schema.NullOr(ObserveFeedbackFnSchema),
    },
  },
  (node: Element, _args, changes): Effect.Effect<typeof Component.noop> => {
    let stop: (() => void) | null = null;
    return Stream.runForEach(changes, ({ feedback, observe }) =>
      Effect.sync(() => {
        stop?.();
        stop = observe ? observe(node, feedback) : null;
      }),
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          stop?.();
        }),
      ),
      Effect.as(Component.noop),
    );
  },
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
  observe: ObserveFeedbackFn | null,
): (string | View.Content<Msg>)[] => {
  const parts: readonly StatusWord[] = isStatusWordList(words) ? words : [words];
  const nodes: (string | View.Content<Msg>)[] = [];
  for (const part of parts) {
    if (typeof part === "object" && "keys" in part) {
      nodes.push(KeySequence(h, keySequenceModel(neutralSteps(part.keys))));
    } else if (typeof part === "string" || "since" in part || !part.source) {
      nodes.push(...voicedNodes(h, part));
    } else {
      nodes.push(
        h.span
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
              observe,
            }),
          )
          .children(part.text),
      );
    }
  }
  return nodes;
};

// The most stops the strip draws as a pip each: past it a stop's share of the strip's
// 180px (floating-panel.css, `.lf-stops`) falls under 4px, too narrow to tell one from
// the next.
const PIPS_AT_MOST = 45;
// The track's fill: a band of colour per run of stops that share a mark, in the ink the
// mark's pips take (floating-panel.css, `--lf-stop-ink-*`), each as wide as its stops'
// share of the track, in the walk's order from the line's start (floating-panel.css
// turns it for a right-to-left page).
const trackFill = (stops: WalkStops["stops"]) => {
  const bands: string[] = [];
  let from = 0;
  stops.forEach((stop, index) => {
    if (stops[index + 1]?.mark === stop.mark) return;
    const pct = (at: number) => `${((at / stops.length) * 100).toFixed(3)}%`;
    bands.push(`var(--lf-stop-ink-${stop.mark}) ${pct(from)} ${pct(index + 1)}`);
    from = index + 1;
  });
  return `linear-gradient(to right, ${bands.join(", ")})`;
};

/** A walk's stops as pips (records/walk-position.js, `WalkStops`), each marked for the
 *  theme to colour (floating-panel.css), the one the user is at among them, with news's
 *  one dot on a stop holding unread news. The pips stand in for the walk's position in
 *  words, so a reader who can't see them hears those words as the strip's name. A walk
 *  of more stops than the strip can draw a pip each for (`PIPS_AT_MOST`) draws a track
 *  instead, coloured by its stops' marks, with the stop the user is at on it and the
 *  place in figures after it, "37 of 240", since a step moves that stop by less than a
 *  pixel. It keeps in view where the stops of each standing lie across the whole walk,
 *  which a window of the pips around the user's place would hide past its ends, and
 *  shows a long walk the way a short one shows, where words past some count would show
 *  a walk two ways. */
export const StopPips = <Msg>(h: Html.H<Msg>, { stops, at, label }: WalkStops) => {
  const strip = h.span
    .key("pips")
    .class("lf-stops")
    .attr("role", "img")
    .attr("aria-label", label);
  if (stops.length > PIPS_AT_MOST) {
    const here = stops[at];
    return strip.attr("data-lf-track", "").children([
      h.span
        .class("lf-stops-track")
        .attr("style", `--lf-track-fill: ${trackFill(stops)}`)
        .children(
          here
            ? h.span
                .class("lf-stop")
                .attr("data-lf-stop", here.mark)
                .attr("data-lf-current", "")
                .attr(
                  "style",
                  `--lf-stop-at: ${((at + 0.5) / stops.length).toFixed(4)}`,
                )
            : null,
        ),
      h.span
        .class("lf-stops-place")
        .children(walkPositionLabel(null, at + 1, stops.length)),
    ]);
  }
  return strip.attr("style", `--lf-stops: ${stops.length}`).children(
    stops.map((stop, index) =>
      h.span
        .class("lf-stop")
        .attr("data-lf-stop", stop.mark)
        .attr("data-lf-current", index === at ? "" : undefined)
        .attr("data-lf-working", stop.working ? "" : undefined)
        .children(
          stop.unread
            ? h.span
                .class("lf-unread-dot")
                .attr("data-lf-turn", stop.mark === "user" ? "user" : undefined)
            : null,
        ),
    ),
  );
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
  readonly title: string;
  readonly items: readonly T[];
  readonly count?: number | string;
  readonly folds?: boolean;
  readonly open?: boolean;
}

/** Groups of rows, each opened by its sticky count band, with foldable groups wearing a
 *  `.lf-fp-settled` disclosure press, for a list that holds them as `.lf-rows-group`.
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
  options?: { readonly listbox?: boolean },
) => {
  const listbox = Boolean(options?.listbox);
  return groups.flatMap<View.Content<Msg, R>>((group) => {
    const count = group.count ?? group.items.length;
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
              .attr("data-lf-walk-key", `group:${group.key}`)
              .attr("data-lf-band", "")
              .attr("aria-expanded", isOpen ? "true" : "false")
              .on("click", () => onToggle?.(group.key))
              .children(
                h.span.class("lf-row-main").children(group.title),
                h.span.class("lf-row-end").children(String(count)),
              )
          : [
              h.span.class("lf-row-main").children(group.title),
              h.span.class("lf-row-end").children(String(count)),
            ],
      );
    const rows = folded ? [] : group.items.map((item) => renderRow(item, group));
    return listbox
      ? [
          h.div
            .key(group.key)
            .class("lf-rows-group")
            .attr("role", "group")
            .attr("aria-label", group.title)
            .children(band, rows),
        ]
      : [band, ...rows];
  });
};
