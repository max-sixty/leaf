/* Shared stateless Effect UI helpers, schemas and mounts for the floating panel's
   views (`panel-view.ts`, `pages-list.ts`, `menu-view.ts`, `threads-list.ts`,
   `queue-view.ts`, `errors-list.ts`, `versions-list.ts`):

   - `VoiceWord` / `StatusWord`: schemas for speaker-attributed runs (`base/voice.js`,
     `state/activity-words.js`) so panel views receive pure, structurally comparable
     props.
   - `ObserveFeedback` & `statusNodes`: observes exposure of the agent's status sentence
     with the shared read-tracking owner while a view draws it and releases it when the
     view stops drawing it.
   - `LiveAge` & `PanelAge`: draws a `<time>` element carrying `agePreview` whose
     relative age text updates in its own signal effect as the page's clock ticks,
     without re-running the floating panel's full paint.
   - `BandedGroups`: draws keyed `.lf-rows-group` sections with sticky count bands and
     optional foldable disclosure headings (`.lf-fp-settled`). */
import type { View } from "@effect/ui";
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import { effect } from "/vendor/signals-core.js";
import { voicedNodes } from "../base/voice.js";
import { pressAttributes } from "../lib/controls.js";
import { strictRef } from "../lib/effect-helpers.js";
import { keepsText } from "../lib/keeps.js";
import { agePreview, ago, shortAgo } from "../state/presence.js";

export const SaidPart = Schema.Struct({
  text: Schema.String,
  voice: Schema.Literals(["agent", "leaf"]),
});
export const VoiceWord = Schema.Union([Schema.String, SaidPart]);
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
export const StatusWord = Schema.Union([Schema.String, StatusSaidPart]);
export type StatusWord = typeof StatusWord.Type;

export const AgeProps = Schema.Struct({
  datetime: Schema.String,
  long: Schema.optional(Schema.Boolean),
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

/** Draws status words in their speakers' faces, observing exposure of any agent
 *  sentence carrying response identity (`source`). */
export const statusNodes = <Msg>(
  h: Html.H<Msg>,
  words: StatusWord | readonly StatusWord[],
  observe: ObserveFeedbackFn | null,
): (string | View.Content<Msg>)[] => {
  const parts: readonly StatusWord[] =
    typeof words === "string" || "voice" in words ? [words] : words;
  const nodes: (string | View.Content<Msg>)[] = [];
  for (const part of parts) {
    if (typeof part === "string" || !part.source) {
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

// Keeps a panel `<time>` element's relative age words current as the page's clock ticks,
// scoped to the node itself so minute ticks do not trigger a full floating-panel paint.
export const LiveAge = Mount.make(
  "FloatingPanel.liveAge",
  {
    args: {
      datetime: Schema.String,
      long: Schema.Boolean,
    },
    beforeCommit: true,
  },
  (node: HTMLElement, _args, changes): Effect.Effect<typeof Component.noop> => {
    let stop: (() => void) | null = null;
    return Stream.runForEach(changes, ({ datetime, long }) =>
      Effect.sync(() => {
        stop?.();
        stop = effect(() => {
          keepsText(node, long ? ago(datetime) : shortAgo(datetime));
        });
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

/** An age the panel shows, which previews the clock time behind it as every age does
 *  (`state/presence.js`, `agePreview`): short in `.lf-fp-age` at a line's end, or in
 *  Leaf's voice inside a sentence Leaf says (`spoken`). */
export const PanelAge = <Msg>(
  h: Html.H<Msg>,
  age: AgeProps,
  {
    face = "lf-fp-age",
    spoken = false,
  }: { face?: string | null; spoken?: boolean } = {},
) => {
  const base = h.time
    .attr("datetime", age.datetime)
    .prop("lfPreview", agePreview)
    .onMount(LiveAge({ datetime: age.datetime, long: Boolean(age.long) }));
  const node = !spoken && face ? base.class(face) : base;
  return spoken ? h.span.attr("data-lf-voice", "leaf").children(node) : node;
};

export interface BandedGroup<T> {
  readonly key: string;
  readonly title: string;
  readonly items: readonly T[];
  readonly count?: number;
  readonly folds?: boolean;
  readonly open?: boolean;
}

/** Groups of rows, each in a keyed `.lf-rows-group` section opened by its sticky count
 *  band, with foldable groups wearing a `.lf-fp-settled` disclosure press. */
export const BandedGroups = <Msg, T>(
  h: Html.H<Msg>,
  groups: readonly BandedGroup<T>[],
  renderRow: (item: T, group: BandedGroup<T>) => View.Input<Msg>,
  onToggle?: (key: string) => Msg,
) =>
  groups.map((group) => {
    const count = group.count ?? group.items.length;
    const folds = Boolean(group.folds);
    const isOpen = Boolean(group.open);
    const folded = folds && !isOpen;
    return h.section
      .key(group.key)
      .class("lf-rows-group")
      .children(
        h.h3
          .key("head")
          .class("lf-rows-head")
          .children(
            folds
              ? h.button
                  .attrs(pressAttributes("row", "lf-fp-settled lf-disclosure-marker"))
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
          ),
        ...(folded ? [] : group.items.map((item) => renderRow(item, group))),
      );
  });
