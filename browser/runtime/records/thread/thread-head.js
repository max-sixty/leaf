/* Compiled from thread-head.ts by build/typescript.mjs; edit that file. */ /* A thread's settlement, held news and next unread reply. The card and floating
   panel place these controls on their own head lines, from the thread actually shown. */
import { Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import { standKeys } from "../../dom/keyboard/scopes.js";
import { actionPress, pressAttributes } from "../../lib/controls.js";
import { iconSvg } from "../../lib/icon-paths.js";
import { PRESS } from "../../lib/keys.js";
import { newsNoticeView,                 } from "./held-news.js";

// Resolve and Reopen are one toggle, so every surface draws it as one check, drawn
// done on a resolved thread (browser/AGENTS.md, "Controls are few and quiet"), in one
// corner: settling moves nothing beside it. Rejected: a margin card saying Reopen as a
// word. It is one element whichever it says, so the press that settles the thread keeps
// the user on it.
// Its press, by pointer or key, runs `press` on the button itself; `BindSettlement`
// wires the click listener and declares its Enter/Space keyboard row on the button.
const PressFn = Schema.declare(
  (value)                      => typeof value === "function",
);

const SettlementProps = Schema.Struct({
  reopen: Schema.Boolean,
  label: Schema.String,
  press: PressFn,
});


const settlementScope = (button         , reopen         ) => {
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

const BindSettlement = Mount.makeStream(
  "BindSettlement",
  { args: { reopen: Schema.Boolean, press: PressFn } },
  (node             , initial, changes) =>
    Stream.callback       (() =>
      Effect.gen(function* () {
        let press = initial.press;
        const onClick = () => press();
        yield* Effect.acquireRelease(
          Effect.sync(() => node.addEventListener("click", onClick)),
          () => Effect.sync(() => node.removeEventListener("click", onClick)),
        );
        let withdraw = () => {};
        yield* Effect.addFinalizer(() => Effect.sync(() => withdraw()));
        yield* Stream.runForEach(changes, ({ reopen, press: next }) =>
          Effect.sync(() => {
            press = next;
            withdraw();
            withdraw = standKeys(
              node,
              () => settlementScope(node, reopen),
              () => {},
            );
          }),
        );
      }),
    ),
);

export const headControls = {
  news: Schema.NullOr(
    Schema.declare(
      (value)                      => typeof value === "object" && value !== null,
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


export const headNewsView =    (h           , news            ) =>
  newsNoticeView(h, { news, primary: false, reflows: false, header: null }).key("news");

export const settlementView =    (
  h           ,
  { reopen, label, press }                 ,
) =>
  actionPress(h, "symbol", reopen ? "lf-reopen" : "lf-resolve", label, {
    action: reopen ? "reopen" : "resolve",
  })
    .key("settlement")
    .attr("data-lf-carry", "settlement")
    .attr("data-lf-disc", "")
    .attr("data-lf-tone", reopen ? "positive" : "ink")
    .onMount(BindSettlement({ reopen, press }));

// Next unread, on a head line that holds a place for it (thread-card.js, the header):
// unoffered once no reply is left unread, so reading moves nothing beside it.
export const nextUnreadView =    (h           , left                , press   ) =>
  left === null
    ? null
    : h.button
        .key("unread")
        .attrs(pressAttributes("inline", "lf-next-unread"))
        .attr("disabled", left ? undefined : "")
        .attr("data-lf-unoffered", left ? undefined : "")
        .on("click", press)
        .children(iconSvg(h, "down", "lf-action-icon"), "Next unread");
