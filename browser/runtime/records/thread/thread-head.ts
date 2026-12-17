/* A thread's resolution, held news and next unread reply. The card and floating
   panel place these controls on their own head lines, from the thread actually shown. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { ariaKeys, spell } from "../../dom/keyboard/bindings.js";
import { KeyScopeAddress } from "../../dom/keyboard/key-reading.js";
import { ScopeBindings } from "../../dom/keyboard/shown-keys.js";
import { actionPress } from "../../lib/controls.js";
import { iconSvg } from "../../lib/icon-paths.js";
import { PRESS } from "../../lib/keys.js";
import { newsNoticeView, type NewsNotice } from "./held-news.js";

// Resolve and Reopen are one toggle, so every surface draws it as one check, drawn
// done on a resolved thread (browser/AGENTS.md, "Controls are few and quiet"), in one
// corner: resolving or reopening moves nothing beside it. Rejected: a margin card saying Reopen as a
// word. It is one element whichever it says, so the press that resolves or reopens the thread keeps
// the user on it. Whoever draws it hears its press, by pointer or by the thread's key
// (thread-keys.ts, `resolutionRows`): a card as an event of its view, and the panel,
// which draws a whole thread's head apart, as its own.
const ResolutionProps = Schema.Struct({
  reopen: Schema.Boolean,
  label: Schema.String,
});
export type ResolutionProps = (typeof ResolutionProps)["Type"];

const NewsNoticeSchema = Schema.Struct({ text: Schema.String, label: Schema.String });
export const headControls = {
  news: Schema.NullOr(NewsNoticeSchema),
  resolution: Schema.NullOr(ResolutionProps),
  // null before this opening offers one; true while unread; false once read (hidden via
  // data-lf-unoffered).
  unread: Schema.NullOr(Schema.Boolean),
};
/** A thread's head as a surface that draws it apart from the thread draws it, from what
 *  the thread's cards show (card.ts): its controls, and whether it stands resolved. */
export const ThreadHead = Schema.Struct({ ...headControls, resolved: Schema.Boolean });
export type ThreadHead = typeof ThreadHead.Type;

export const headNewsView = <M>(
  h: Html.H<M>,
  news: NewsNotice,
  pressed: M,
  { key = "news", lands = true }: { key?: string; lands?: boolean } = {},
) => newsNoticeView(h, { news, pressed, primary: false, reflows: false, key, lands });

const ResolutionEvents = UiSchema.TaggedEnum({ Pressed: {} });
/** Resolve or Reopen, wherever a thread's drawing places it. Its key is the drawing's to
 *  run (thread-keys.ts, `resolutionRows`), in the scope `at` names; this says which key
 *  that is now, to a screen reader and in its preview. */
export const Resolution = Html.component({
  name: "ThreadResolution",
  props: Schema.Struct({
    at: KeyScopeAddress,
    reopen: Schema.Boolean,
    label: Schema.String,
  }),
  model: Schema.Null,
  message: ResolutionEvents,
  events: ResolutionEvents,
  reads: {
    bindings: { provider: ScopeBindings, select: (_model, { at }) => at },
  },
}).make({
  init: () => null,
  update: ($, pressed) => $.emit(pressed),
  view: (h) => {
    const { reopen, label } = h.props;
    const command = reopen ? "thread.resolution.reopen" : "thread.resolution.resolve";
    const keys = h.reads.bindings[command] ?? [];
    return actionPress(
      h,
      "symbol",
      reopen ? "lf-reopen" : "lf-resolve",
      label,
      {
        action: reopen ? "reopen" : "resolve",
        key: "resolution",
        keys: keys.map((key) => [spell(key)]),
      },
      (button) =>
        button
          .attr("data-lf-carry", "resolution")
          .attr("data-lf-disc", "")
          .attr("data-lf-tone", reopen ? "positive" : "ink")
          // The command its press runs, so Go-to's chip on it wears that command's key
          // (go-to-sequence.ts, `namedKey`) and a click says it ran (keyboard.ts).
          .attr("data-lf-command", command)
          .attr("aria-keyshortcuts", ariaKeys([...PRESS, ...keys]))
          .on("click", ResolutionEvents.Pressed()),
    );
  },
});

// Next unread, on a head line that holds a place for it (thread-card.js, the header):
// unoffered (`display: none`) once no reply is left unread so the title reclaims room.
export const nextUnreadView = <M>(
  h: Html.H<M>,
  left: boolean | null,
  pressed: M,
  key = "unread",
) =>
  left === null
    ? null
    : actionPress(h, "inline", "lf-next-unread", undefined, { key }, (press) =>
        press
          .attr("disabled", left ? undefined : "")
          .attr("data-lf-unoffered", left ? undefined : "")
          .on("click", pressed)
          .children(iconSvg(h, "down", "lf-action-icon"), "Next unread"),
      );
