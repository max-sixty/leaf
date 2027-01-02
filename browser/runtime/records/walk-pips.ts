/* A walk's stops as the strip in the floating panel's fields draws them: a pip each,
   marked by the stop's standing, or a track with a count where there are too many
   (`StopPips`). A press belongs to the stop the pip showed. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { selectableAttributes } from "../lib/controls.js";
import { keepsFocus } from "../lib/effect-helpers.js";
import { renderInline, InlineSchema, inlineText, joinInline } from "../lib/inline.js";
import { tooltip } from "../lib/tooltip.js";

/** One stop of a walk as its pip marks it, in Leaf's marks (tokens.css, "Leaf's own
 *  marks"): what it is (`mark`), one waiting on the user, an open thread whose turn is
 *  the agent's or no one's, a draft the user hasn't sent, a resolved thread that still
 *  stands on the page, as while it holds a draft (`settled`), or a stop with no standing,
 *  as a search's match has (`plain`); whether it holds news the user hasn't read; and,
 *  while the agent works on it, the work's newest step (thread/workflow.ts, `threadStep`),
 *  else null. */
const StopMarkSchema = Schema.Struct({
  mark: Schema.Literals(["user", "thread", "draft", "settled", "plain"]),
  unread: Schema.Boolean,
  step: Schema.NullOr(Schema.Number),
  label: Schema.optional(InlineSchema),
});
export type StopMark = typeof StopMarkSchema.Type;
/** A stop that has just left the walk (walk-position.ts, `stopsLeft`): its key, its mark,
 *  whether the user was at it, and the key of the stop it stood ahead of, which may have
 *  left too, or null for the last. */
const LeftStopSchema = Schema.Struct({
  key: Schema.String,
  stop: StopMarkSchema,
  current: Schema.Boolean,
  before: Schema.NullOr(Schema.String),
});
export type LeftStop = typeof LeftStopSchema.Type;
/** A walk's stops as a pip each, in the list's order, the one the user is at (`at`,
 *  from 0, or -1 when standing before stepping), the walk's words for a reader who can't
 *  see them (`label`), the walk's key (`walk`), each clickable pip's destination, and the
 *  stops dropping out from among them (`left`). */
export const WalkStopsSchema = Schema.Struct({
  walk: Schema.String,
  stops: Schema.Array(StopMarkSchema),
  at: Schema.Number,
  label: Schema.String,
  destinations: Schema.optional(Schema.Array(Schema.String)),
  waiting: Schema.optional(Schema.Number),
  left: Schema.optional(Schema.Array(LeftStopSchema)),
});
export type WalkStops = typeof WalkStopsSchema.Type;

export const PLAIN: StopMark = Object.freeze({
  mark: "plain",
  unread: false,
  step: null,
});
// The most stops the strip draws as a pip each: past it a stop's share of the strip's
// 180px (floating-panel.css, `.lf-stops`) falls under 4px, too narrow to tell one from
// the next.
const PIPS_AT_MOST = 45;
// The most stops drawn as clickable pip buttons in `slot="start"` before falling back
// to the read-only track + count so narrow strips stay hit-testable.
export const CLICKABLE_PIPS_AT_MOST = 15;

// The track's fill: a band of color per run of stops that share a mark, in the ink the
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

const stopBar = <Msg>(h: Html.H<Msg>, stop: StopMark, current: boolean) =>
  h.span
    .class("lf-stop")
    .attr("data-lf-stop", stop.mark)
    .attr("data-lf-current", current ? "" : undefined)
    .children(
      // The halo, round the pip rather than under the dot on its corner.
      stop.step === null
        ? null
        : h.span
            .key(`step:${stop.step}`)
            .class("lf-stop-halo")
            .attr("data-lf-step", String(stop.step)),
      stop.unread
        ? h.span
            .class("lf-unread-dot")
            .attr("data-lf-turn", stop.mark === "user" ? "user" : undefined)
        : null,
    );

// A stop that has left, as the pip it was, which drops out (floating-panel.css).
const leftBar = <Msg>(h: Html.H<Msg>, { key, stop, current }: LeftStop) =>
  h.span
    .key(`left:${key}`)
    .class("lf-stop-left")
    .attr("aria-hidden", "true")
    .children(stopBar(h, { ...stop, unread: false, step: null }, current));

/** A walk's stops as pips (`WalkStops`), drawn in `slot="start"` ahead of the field's
 *  placeholder words, each marked for the theme to color (floating-panel.css), the one
 *  the user is at among them, with news's one dot on a stop holding unread news. The pips
 *  stand in for the walk's position in words, so a reader who can't see them hears those
 *  words as the strip's name. When `destinations` and `onPress` are supplied and the walk
 *  has at most `CLICKABLE_PIPS_AT_MOST` stops, each pip sits inside a transparent button
 *  wrapper with Leaf's tooltip so clicking jumps straight to that stop without focusing
 *  the editor. A walk of more stops than the strip can draw a pip each for (`PIPS_AT_MOST`,
 *  or `CLICKABLE_PIPS_AT_MOST` when interactive) draws a track instead, colored by its
 *  stops' marks, with the stop the user is at on it and the place in figures after it,
 *  "37 of 240", since a step moves that stop by less than a pixel. It keeps in view where
 *  the stops of each standing lie across the whole walk, which a window of the pips around
 *  the user's place would hide past its ends, and shows a long walk the way a short one
 *  shows, where words past some count would show a walk two ways. */
export const StopPips = <Msg>(
  h: Html.H<Msg>,
  { walk, stops, at, label, destinations, waiting, left = [] }: WalkStops,
  onPress: (destination: string) => Msg,
) => {
  const strip = h.span
    .key("pips")
    .class("lf-stops")
    .attr("slot", "start")
    .attr("aria-label", label)
    .attr("data-lf-walk", walk);
  const limit = destinations ? CLICKABLE_PIPS_AT_MOST : PIPS_AT_MOST;
  if (stops.length > limit) {
    const here = at >= 0 ? stops[at] : null;
    return strip
      .attr("role", "img")
      .attr("data-lf-track", "")
      .children([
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
          .children(
            waiting !== undefined
              ? `${waiting} left`
              : at >= 0
                ? `${at + 1} of ${stops.length}`
                : `${stops.length}`,
          ),
      ]);
  }
  if (destinations) {
    const leftAhead = (of: string | null): ReturnType<typeof leftBar<Msg>>[] =>
      left
        .filter(({ before }) => before === of)
        .flatMap((gone) => [...leftAhead(gone.key), leftBar(h, gone)]);
    return strip
      .attr("data-lf-interactive", "")
      .attr("role", "group")
      .attr("style", `--lf-stops: ${stops.length}`)
      .children([
        ...destinations.flatMap((destination, index) => {
          const stop = stops[index]!;
          const prefix = `${index + 1} of ${stops.length}`;
          const title = stop.label ? joinInline([prefix, stop.label], " · ") : prefix;
          const pip = tooltip(
            h,
            h.button
              .attrs(selectableAttributes("button", "lf-stop-press", "inline"))
              .attr("type", "button")
              .attr("data-lf-bare", "")
              .attr("tabindex", "-1")
              .attr("aria-label", inlineText(title))
              .attr("aria-current", index === at ? "true" : undefined)
              .on("mousedown", () => undefined, keepsFocus)
              .on("click", onPress(destination))
              .children(stopBar(h, stop, index === at)),
            { key: destination, name: renderInline(h, title) },
          );
          return [...leftAhead(destination), pip];
        }),
        ...leftAhead(null),
      ]);
  }
  return strip
    .attr("role", "img")
    .attr("style", `--lf-stops: ${stops.length}`)
    .children(stops.map((stop, index) => stopBar(h, stop, index === at)));
};

/** The walk's stops as pips, each marked by its standing where the walk's stops have
 *  one, else plain (header). */
export const walkStops = (walk: {
  readonly kind: string;
  readonly marks: readonly StopMark[] | null;
  readonly position: number;
  readonly total: number;
  readonly text: string;
  readonly destinations?: readonly string[] | undefined;
  readonly waiting?: number | undefined;
  readonly left?: readonly LeftStop[];
}): WalkStops =>
  Object.freeze({
    walk: walk.kind,
    stops: walk.marks ?? Array.from({ length: walk.total }, () => PLAIN),
    at: walk.position - 1,
    label: walk.text,
    ...(walk.waiting !== undefined && { waiting: walk.waiting }),
    ...(walk.destinations && { destinations: walk.destinations }),
    ...(walk.left?.length && { left: walk.left }),
  });
