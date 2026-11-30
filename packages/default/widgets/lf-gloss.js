/* Compiled from lf-gloss.ts by build/typescript.mjs; edit that file. */ /* lf-gloss: a brief explanation at the phrase that needs it.
 *
 * The body stays where the author put it: the phrase, then the explanation the author
 * wrote in a child element marked with HTML's `popover` attribute, which the platform
 * keeps out of the sentence until it is shown. Both are the page's authored words, so
 * the user selects, quotes and comments on the explanation as on the phrase, and
 * Python's reading of the file holds them where the page shows them. Paper places the
 * explanation after the phrase. A gloss with no such child is the phrase alone.
 *
 * Pointing reads; pressing acts. A pointer resting on the phrase, keyboard focus on it
 * and a finger holding it read the explanation as the phrase's preview, in the face
 * every preview wears (`lfPreview`, module-previews.md). A press pins the
 * explanation's own card open, where its words can be selected and commented on, and a
 * second press puts it away. The phrase is the visible affordance; a proxy at the same place
 * (control-faces.js, `proxy`) gives Tab, Enter, and Space their native route without
 * adding a second mark to the prose, and its description is the card, which a screen
 * reader hears on focus, bound directly to the authored node. An auto popover owns
 * the card's top-layer lifecycle and light dismissal; scoped CSS anchors keep the
 * card with its own phrase. Leaf replaces the widget when an authored revision
 * changes its markup, so the listeners belong to one mount's authored card.
 *
 * The browser owns whether the card is open. The Model reflects that state in
 * `aria-expanded`. A press requests a toggle, and the card's Mount reports native
 * changes, including opening from a comment link and light dismissal. */
import {
  Command,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { declare, defineWidget } from "/runtime/effect-widget.js";
import { aimedAt, named, says } from "/runtime/widget-api.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import { keeps } from "/runtime/lib/keeps.js";

const ElementNode = Schema.instanceOf(HTMLElement);
const Message = UiSchema.TaggedEnum({
  Pressed: { startedOpen: Schema.Boolean },
  CardChanged: { open: Schema.Boolean },
});

const openCard = (card             ) => card.matches(":popover-open");

export const ToggleCard = Command.make(
  "ToggleGlossCard",
  { args: { card: ElementNode, startedOpen: Schema.Boolean } },
  ({ card, startedOpen }) =>
    Effect.sync(() => {
      // Light dismissal can close the card between pointerdown and click.
      if (card.isConnected) card.togglePopover(!startedOpen && !openCard(card));
      return Message.CardChanged({ open: openCard(card) });
    }),
);

const Card = Mount.makeStream(
  "GlossCard",
  { args: { host: ElementNode, card: ElementNode } },
  (mark                   , { host, card }) =>
    Stream.callback                     ((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          for (const name of ["lf-gloss-popover", "lf-popover"])
            card.classList.toggle(name, true);
          keeps(card, "role", "note");
          const controller = new AbortController();
          const { signal } = controller;
          declare(mark, {
            lfPreview: () =>
              openCard(card) ? false : { name: named(host), detail: [says(card)] },
          });
          // Each pointer type has its own primary gesture. A touch can begin while
          // the mouse is down, and each click needs its own starting state.
          const pressedOpen = new Map                ();
          host.addEventListener(
            "pointerdown",
            (event) => {
              if (!event.isPrimary || event.button !== 0) return;
              if (openCard(card)) pressedOpen.set(event.pointerType, event.pointerId);
              else pressedOpen.delete(event.pointerType);
            },
            { signal },
          );
          host.addEventListener(
            "click",
            (event) => {
              const startedOpen =
                event.detail > 0 &&
                pressedOpen.get(event.pointerType) === event.pointerId;
              if (startedOpen) pressedOpen.delete(event.pointerType);
              if (event.defaultPrevented) return;
              const at = aimedAt(event, host);
              if ((at !== host && at !== mark) || event.composedPath().includes(card))
                return;
              event.preventDefault();
              Queue.offerUnsafe(queue, Message.Pressed({ startedOpen }));
            },
            { signal },
          );
          const reportCard = () => {
            const open = openCard(card);
            Queue.offerUnsafe(queue, Message.CardChanged({ open }));
            // Opening ends a standing preview. Closing waits for the user's next aim.
            if (open)
              host.dispatchEvent(
                new CustomEvent("lf-preview", { bubbles: true, composed: true }),
              );
          };
          card.addEventListener("toggle", reportCard, { signal });
          reportCard();
          return controller;
        }),
        (controller) => Effect.sync(() => controller.abort()),
      ),
    ),
);

export const Gloss = Html.component({
  name: "Gloss",
  props: Schema.Struct({
    host: ElementNode,
    card: Schema.NullOr(ElementNode),
    phrase: Schema.String,
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ open: false }),
  update: {
    Pressed: ($, { startedOpen }) =>
      $.props.card
        ? $.run(ToggleCard.make({ card: $.props.card, startedOpen }))
        : $.model,
    CardChanged: ($, { open }) => $.evolve({ open }),
  },
  view: (h, { open }) => {
    const { host, card, phrase } = h.props;
    if (!card) return h.span.attr("hidden", "");
    return h.button
      .attrs(pressAttributes("proxy", "lf-gloss-mark"))
      .attr("aria-label", `Explain “${phrase}”`)
      .props({
        ariaControlsElements: [card],
        ariaDescribedByElements: [card],
      })
      .attr("aria-expanded", open ? "true" : "false")
      .onMount(Card({ host, card }));
  },
});

defineWidget("lf-gloss", Gloss, {
  inputs: (host) => {
    const card = host.querySelector             (":scope > [popover]");
    return { host, card, phrase: card ? named(host) : "" };
  },
});
