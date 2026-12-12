/* A thread's settlement, held news and next unread reply. The card and floating
   panel place these controls on their own head lines, from the thread actually shown. */
import { Html, Schema } from "/vendor/effect-ui.js";
import { DeclareKeys, type DeclaredKeys } from "../../dom/keyboard/scopes.js";
import { actionPress } from "../../lib/controls.js";
import { iconSvg } from "../../lib/icon-paths.js";
import { PRESS } from "../../lib/keys.js";
import { newsNoticeView, type NewsNotice } from "./held-news.js";

// Resolve and Reopen are one toggle, so every surface draws it as one check, drawn
// done on a resolved thread (browser/AGENTS.md, "Controls are few and quiet"), in one
// corner: settling moves nothing beside it. Rejected: a margin card saying Reopen as a
// word. It is one element whichever it says, so the press that settles the thread keeps
// the user on it.
// Its press, by pointer or key, runs `press` via `.on("click", ...)`; `DeclareKeys`
// declares its Enter/Space keyboard row on the button.
const PressFn = Schema.declare(
  (value): value is () => void => typeof value === "function",
);

const SettlementProps = Schema.Struct({
  reopen: Schema.Boolean,
  label: Schema.String,
  press: PressFn,
});
export type SettlementProps = (typeof SettlementProps)["Type"];

const settlementKeys =
  (reopen: boolean): DeclaredKeys =>
  (button) => {
    const word = reopen ? "Reopen" : "Resolve";
    return {
      at: button,
      title: `On a thread's ${word} button`,
      rows: [
        {
          id: reopen ? "thread.reopen" : "thread.resolve",
          keys: PRESS,
          title: word.toLowerCase(),
          control: button,
        },
      ],
    };
  };
const SETTLEMENT_KEYS = {
  resolve: settlementKeys(false),
  reopen: settlementKeys(true),
};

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
  resolved: Schema.Boolean,
});
export type DrawnThreadHead = typeof DrawnThreadHead.Type;

export const headNewsView = <M>(h: Html.H<M>, news: NewsNotice, key = "news") =>
  newsNoticeView(h, { news, primary: false, reflows: false, key });

export const settlementView = <M>(
  h: Html.H<M>,
  { reopen, label, press }: SettlementProps,
  key = "settlement",
) =>
  actionPress(
    h,
    "symbol",
    reopen ? "lf-reopen" : "lf-resolve",
    label,
    {
      action: reopen ? "reopen" : "resolve",
      key,
    },
    (button) =>
      button
        .attr("data-lf-carry", "settlement")
        .attr("data-lf-disc", "")
        .attr("data-lf-tone", reopen ? "positive" : "ink")
        .on("click", () => {
          press();
          return undefined;
        })
        .onMount(
          DeclareKeys({
            declared: reopen ? SETTLEMENT_KEYS.reopen : SETTLEMENT_KEYS.resolve,
          }),
        ),
  );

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
