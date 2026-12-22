/* Compiled from tooltip-keys.ts by build/typescript.mjs; edit that file. */ /* Escape's first step while a tooltip stands (lib/tooltip.js): the page's side of
   `StandingTooltips`, which each root that draws tooltips provides, the document's
   (document-root.js), each of the chrome's own (readings/effect-root.js) and each thread
   card's (records/thread/card.js).

   Every tooltip under a root says whether it stands, and the root tells the page whether
   one does. While one stands anywhere, the document's root draws `HintKeys`, which offers
   putting them away at the keyboard's `hint` place, ahead of every other step, and Escape
   does nothing else (browser/AGENTS.md, "Pointing reads; pressing acts"); while none
   does, nothing of theirs reports to the keyboard. A press of it counts one more putting
   away at each root where a tooltip stands, and every tooltip standing there then
   closes, so the kit's own Escape never meets one: the keyboard takes the key first. So
   does a pointer's press anywhere but on a tooltip, one Leaf takes for its own included,
   as Alt and a click that comments, which no tooltip's own trigger hears. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Queue,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { createStateAtom } from "../base/state-atom.js";
import { contents } from "../lib/effect-helpers.js";
import { StandingTooltips } from "../lib/tooltip.js";
import { KEY_SCOPE } from "./keyboard/key-location.js";
import { KeyScope } from "./keyboard/key-reading.js";
import { KeyScopeRows } from "./keyboard/key-scopes.js";
import { onPress } from "./press.js";

const HINT           = {
  scope: "hint",
  stands: "over",
  title: "A tooltip",
  rows: [
    {
      command: "hint.dismiss",
      title: "put the tooltip away",
      keys: ["Escape"],
      does: "runs",
    },
  ],
};

// The roots under which a tooltip stands, and how many times each root's have been put
// away, which the root shares with its tooltips.
const standing = createStateAtom                     (new Set());
const stand = (root        , stands         ) => {
  const now = standing.peek();
  if (now.has(root) === stands) return;
  const next = new Set(now);
  if (stands) next.add(root);
  else next.delete(root);
  standing.set(next);
};
// A root's count stands while its provider reads it, and goes with the root.
const putAwayCounts = Atom.family((_root        ) => Atom.make(0));
const PutAwayCounts = UiAtom.family(putAwayCounts, { name: "TooltipsPutAway" });
const Standing = UiAtom.share(
  Atom.make((get) => get(standing.atom).size > 0),
  { name: "TooltipsStanding" },
);

const Stand = Command.make(
  "Tooltips.stand",
  { args: { root: Schema.Number, stands: Schema.Boolean } },
  ({ root, stands }) =>
    Effect.sync(() => {
      stand(root, stands);
      return Component.noop;
    }),
);
const PutAway = Command.make("Tooltips.putAway", {}, () =>
  Effect.sync(() => {
    const { registry } = documentRuntime;
    for (const root of standing.peek())
      registry.set(putAwayCounts(root), registry.get(putAwayCounts(root)) + 1);
    return Component.noop;
  }),
);

const RootMessage = UiSchema.TaggedEnum({ Reported: {} });

let roots = 0;
/** The tooltips standing under a root, and how many times they have been put away. Its
 *  Model is the root's number. */
export const TooltipDismissal = Component.define({
  name: "StandingTooltips",
  model: Schema.Number,
  message: RootMessage,
  reads: { putAway: { provider: PutAwayCounts, select: (root) => root } },
  shares: {
    key: StandingTooltips,
    schema: Schema.Number,
    value: ({ reads }) => reads.putAway,
    collects: { schema: Schema.Boolean, onChange: () => RootMessage.Reported() },
  },
  restore: false,
}).make({
  init: () => (roots += 1),
  update: {
    Reported: ($) =>
      $.run(Stand.make({ root: $.model, stands: $.collected.some(Boolean) })),
  },
  // A root that closes takes its tooltips with it.
  subscriptions: ({ model }) => [
    Subscription.make("standing", model, (root) =>
      Stream.callback       (() =>
        Effect.addFinalizer(() => Effect.sync(() => stand(root, false))),
      ),
    ),
  ],
});

const HintMessage = UiSchema.TaggedEnum({ Pressed: {} });
// Whether a press starts on a tooltip's box (lib/tooltip.js, `tooltipBox`), which the
// pointer can cross onto; a press anywhere else puts the standing ones away (the header).
const onTooltip = (path                        ) =>
  path.some(
    (node) => node instanceof Element && node.getAttribute(KEY_SCOPE) === HINT.scope,
  );
const PressAway = Subscription.make("press-away", null, () =>
  Stream.callback                         ((queue) =>
    Effect.acquireRelease(
      Effect.sync(() =>
        onPress((_start, path) => {
          if (standing.peek().size && !onTooltip(path))
            Queue.offerUnsafe(queue, HintMessage.Pressed());
        }),
      ),
      (stop) => Effect.sync(() => void stop()),
    ),
  ),
);
/** Escape's step that puts the standing tooltips away, while one stands, and a press
 *  off them. */
export const HintKeys = Html.component({
  name: "HintKeys",
  model: Schema.Null,
  message: HintMessage,
  reads: { standing: Standing },
}).make({
  init: () => null,
  update: { Pressed: ($) => $.run(PutAway.make()) },
  subscriptions: () => [PressAway],
  view: (h) =>
    contents(h, [
      h.reads.standing
        ? KeyScopeRows(h, {
            key: "hint",
            props: { scope: HINT },
            onEmit: { Pressed: () => HintMessage.Pressed() },
          })
        : null,
    ]),
});
