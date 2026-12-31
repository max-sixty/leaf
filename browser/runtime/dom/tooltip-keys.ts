/* Escape's first step while a tooltip stands (lib/tooltip.js): the page's side of
   `OpenTooltips`, which each root that draws tooltips provides, the document's
   (document-root.js) and each thread card's (records/thread/card.js).

   Every tooltip under a root reports its turn while it stands, and the root tells the
   page whether one does. The root shares the turn below which its tooltips are put away.
   When a second one stands, the root moves that turn up to the newer one's, so the older
   closes. While one stands anywhere, the document's root draws `HintKeys`, which offers
   putting them away at the keyboard's `hint` place, ahead of every other step, and Escape
   does nothing else (browser/AGENTS.md, "Pointing reads; pressing acts"); while none
   does, nothing of theirs reports to the keyboard. A press of it moves the turn past
   every tooltip's at each root where one stands, and every tooltip standing there then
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
import { contents, registered } from "../lib/effect-helpers.js";
import { nextTurn, OpenTooltips } from "../lib/tooltip.js";
import { KEY_SCOPE } from "./keyboard/key-location.js";
import { KeyScope } from "./keyboard/key-reading.js";
import { KeyScopeRows } from "./keyboard/key-scopes.js";
import { onPress, standsForPlace } from "./press.js";

const HINT: KeyScope = {
  scope: "hint",
  stands: "over",
  title: "A tooltip",
  rows: [
    {
      command: "hint.dismiss",
      title: "dismiss tooltip",
      keys: ["Escape"],
      does: "runs",
    },
  ],
};

// The roots under which a tooltip stands, and the turn below which each root's are put
// away, which the root shares with its tooltips.
const standing = createStateAtom<ReadonlySet<number>>(new Set());
const stand = (root: number, stands: boolean) => {
  const now = standing.peek();
  if (now.has(root) === stands) return;
  const next = new Set(now);
  if (stands) next.add(root);
  else next.delete(root);
  standing.set(next);
};
// A root's turn stands while its provider reads it, and goes with the root.
const putAwayBelow = Atom.family((_root: number) => Atom.make(0));
const PutAwayBelow = UiAtom.family(putAwayBelow, { name: "TooltipsPutAway" });
const Standing = UiAtom.share(
  Atom.make((get) => get(standing.atom).size > 0),
  { name: "OpenTooltipsAtom" },
);

// Whether a tooltip stands under `root`, and, where two do, puts away all but the newest.
const Stand = Command.make(
  "Tooltips.stand",
  { args: { root: Schema.Number, turns: Schema.Array(Schema.Number) } },
  ({ root, turns }) =>
    Effect.sync(() => {
      const shown = turns.filter((turn) => turn > 0);
      stand(root, shown.length > 0);
      if (shown.length > 1)
        documentRuntime.registry.set(putAwayBelow(root), Math.max(...shown));
      return Component.noop;
    }),
);
const PutAway = Command.make("Tooltips.putAway", {}, () =>
  Effect.sync(() => {
    for (const root of standing.peek())
      documentRuntime.registry.set(putAwayBelow(root), nextTurn());
    return Component.noop;
  }),
);

const RootMessage = UiSchema.TaggedEnum({ Reported: {} });

let roots = 0;
/** Roots count again from the first, for the server's render, which draws each page's
 *  root as the page's boot first does (server-render.js), in one realm. */
export const restartRoots = () => {
  roots = 0;
};
/** The tooltips standing under a root, and the turn below which they are put away. Its
 *  Model is the root's number. */
export const TooltipDismissal = Component.define({
  name: "OpenTooltips",
  model: Schema.Number,
  message: RootMessage,
  reads: { putAway: { provider: PutAwayBelow, select: (root) => root } },
  shares: {
    key: OpenTooltips,
    schema: Schema.Number,
    value: ({ reads }) => reads.putAway,
    collects: { schema: Schema.Number, onChange: () => RootMessage.Reported() },
  },
  restore: false,
}).make({
  init: () => (roots += 1),
  update: {
    Reported: ($) => $.run(Stand.make({ root: $.model, turns: $.collected })),
  },
  // A root that closes takes its tooltips with it.
  subscriptions: ({ model }) => [
    Subscription.make("standing", model, (root) =>
      Stream.callback<never>(() =>
        Effect.addFinalizer(() => Effect.sync(() => stand(root, false))),
      ),
    ),
  ],
});

const HintMessage = UiSchema.TaggedEnum({ Pressed: {} });
// Whether a press starts on a tooltip's box (lib/tooltip.js, `tooltipBox`), which the
// pointer can cross onto, or on a stand-in acting for current focus (such as a panel
// rest press, `StandsWhereTheUserIs`), which must run before a chart tooltip dismisses
// its selected point. A press anywhere else puts the standing ones away (the header).
const onTooltip = (path: readonly EventTarget[]) =>
  path.some(
    (node) => node instanceof Element && node.getAttribute(KEY_SCOPE) === HINT.scope,
  );
const PressAway = Subscription.make("press-away", null, () =>
  Stream.callback<typeof HintMessage.Type>((queue) =>
    registered(() =>
      onPress((_start, path) => {
        if (
          standing.peek().size &&
          !onTooltip(path) &&
          !standsForPlace(path)?.matches(":focus-within")
        )
          Queue.offerUnsafe(queue, HintMessage.Pressed());
      }),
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
