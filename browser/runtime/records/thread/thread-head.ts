/* A thread's settlement, held news and next unread reply. The card and floating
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
// corner: settling moves nothing beside it. Rejected: a margin card saying Reopen as a
// word. It is one element whichever it says, so the press that settles the thread keeps
// the user on it. A card hears its press, by pointer or by the thread's key
// (thread-keys.ts, `settlementRows`), as an event of its view; the panel, which draws a
// whole thread's head apart, runs the `press` its head carries.
const SettlementProps = Schema.Struct({
  reopen: Schema.Boolean,
  label: Schema.String,
});
export type SettlementProps = (typeof SettlementProps)["Type"];

export const headControls = {
  news: Schema.NullOr(
    Schema.declare(
      (value): value is NewsNotice => typeof value === "object" && value !== null,
    ),
  ),
  settlement: Schema.NullOr(SettlementProps),
  // No button before this opening offers one. Once offered, the seat stays when read.
  unread: Schema.NullOr(Schema.Boolean),
};
// Only the runtime's panel can draw a whole thread's head separately.
export const drawThreadHead = Symbol("drawThreadHead");

export const DrawnThreadHead = Schema.Struct({
  ...headControls,
  settlement: Schema.NullOr(
    Schema.Struct({
      ...SettlementProps.fields,
      press: Schema.declare(
        (value): value is () => void => typeof value === "function",
      ),
    }),
  ),
  resolved: Schema.Boolean,
});
export type DrawnThreadHead = typeof DrawnThreadHead.Type;

export const headNewsView = <M>(h: Html.H<M>, news: NewsNotice, key = "news") =>
  newsNoticeView(h, { news, primary: false, reflows: false, key });

const SettlementEvents = UiSchema.TaggedEnum({ Pressed: {} });
/** Resolve or Reopen, wherever a thread's drawing places it. Its key is the drawing's to
 *  run (thread-keys.ts, `settlementRows`), in the scope `at` names; this says which key
 *  that is now, to a screen reader and in its preview. */
export const Settlement = Html.component({
  name: "ThreadSettlement",
  props: Schema.Struct({
    at: KeyScopeAddress,
    reopen: Schema.Boolean,
    label: Schema.String,
  }),
  model: Schema.Null,
  message: SettlementEvents,
  events: SettlementEvents,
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
        key: "settlement",
        keys: keys.map((key) => [spell(key)]),
      },
      (button) =>
        button
          .attr("data-lf-carry", "settlement")
          .attr("data-lf-disc", "")
          .attr("data-lf-tone", reopen ? "positive" : "ink")
          // The command its press runs, so Go-to's chip on it wears that command's key
          // (go-to-sequence.ts, `namedKey`) and a click says it ran (keyboard.ts).
          .attr("data-lf-command", command)
          .attr("aria-keyshortcuts", ariaKeys([...PRESS, ...keys]))
          .on("click", SettlementEvents.Pressed()),
    );
  },
});

// Next unread, on a head line that holds a place for it (thread-card.js, the header):
// unoffered once no reply is left unread, so reading moves nothing beside it.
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
