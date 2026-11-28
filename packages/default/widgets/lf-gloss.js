// Compiled from lf-gloss.ts by build/typescript.mjs; edit that file.
/* lf-gloss: a brief explanation at the phrase that needs it.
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
 * changes its markup, so the listeners belong to one mount's authored card. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { declare, defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { aimedAt, named, says } from "/runtime/widget-api.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import { keeps } from "/runtime/lib/keeps.js";

const ElementNode = Schema.instanceOf(HTMLElement);
const glossNodes = { host: ElementNode, card: ElementNode };
const Message = UiSchema.TaggedEnum({
  Attached: { open: Schema.Boolean },
  Pressed: {},
  CardChanged: { open: Schema.Boolean },
});

const PrepareCard = Command.make(
  "PrepareGlossCard",
  { args: { card: ElementNode } },
  ({ card }) =>
    Effect.sync(() => {
      const classes = ["lf-gloss-popover", "lf-popover"];
      if (!classes.every((name) => card.classList.contains(name)))
        card.classList.add(...classes);
      keeps(card, "role", "note");
      return Component.noop;
    }),
);

const SetCard = Command.make(
  "SetGlossCard",
  { args: { card: ElementNode, open: Schema.Boolean } },
  ({ card, open }) =>
    Effect.sync(() => {
      if (card.isConnected) card.togglePopover(open);
      return Component.noop;
    }),
);

const RefreshPreview = Command.make(
  "RefreshGlossPreview",
  { args: { host: ElementNode } },
  ({ host }) =>
    Effect.sync(() => {
      host.dispatchEvent(
        new CustomEvent("lf-preview", { bubbles: true, composed: true }),
      );
      return Component.noop;
    }),
);

const openCard = (card) => card.matches(":popover-open");

// The phrase's click can follow native light dismissal of its own card. Hear the
// opening before it shows, but hear the dismissal at toggle, after that click.
const Listen = Mount.makeStream(
  "ListenToGloss",
  { args: glossNodes },
  (mark, { host, card }) =>
    Stream.callback((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const controller = new AbortController();
          const { signal } = controller;
          declare(mark, {
            lfPreview: () =>
              openCard(card) ? false : { name: named(host), detail: [says(card)] },
          });
          host.addEventListener(
            "click",
            (event) => {
              if (event.defaultPrevented) return;
              const at = aimedAt(event, host);
              if ((at !== host && at !== mark) || event.composedPath().includes(card))
                return;
              event.preventDefault();
              Queue.offerUnsafe(queue, Message.Pressed());
            },
            { signal },
          );
          card.addEventListener(
            "beforetoggle",
            (event) => {
              if (event.newState === "open")
                Queue.offerUnsafe(queue, Message.CardChanged({ open: true }));
            },
            { signal },
          );
          card.addEventListener(
            "toggle",
            (event) => {
              if (event.newState === "closed" && !openCard(card))
                Queue.offerUnsafe(queue, Message.CardChanged({ open: false }));
            },
            { signal },
          );
          Queue.offerUnsafe(queue, Message.Attached({ open: openCard(card) }));
          return controller;
        }),
        (controller) => Effect.sync(() => controller.abort()),
      ),
    ),
);

export const Gloss = Html.component({
  name: "Gloss",
  props: Schema.Struct({
    ...widgetProps,
    host: ElementNode,
    card: Schema.NullOr(ElementNode),
    phrase: Schema.String,
    cardRef: Schema.Array(ElementNode),
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ open: false }),
  update: {
    Attached: ($, { open }) =>
      $.props.card
        ? (open ? $.set({ open }) : $).run(PrepareCard.make({ card: $.props.card }))
        : $.model,
    Pressed: ($) =>
      $.props.card
        ? $.run(SetCard.make({ card: $.props.card, open: !$.model.open }))
        : $.model,
    CardChanged: ($, { open }) => {
      if ($.model.open === open) return $.model;
      const next = $.set({ open });
      // Opening ends a standing preview. Closing waits for the user's next aim.
      return open ? next.run(RefreshPreview.make({ host: $.props.host })) : next;
    },
  },
  view: (h, model) => {
    const { host, card, phrase, cardRef } = h.props;
    if (!card) return h.span.attr("hidden", "");
    return h.button
      .attrs(pressAttributes("proxy", "lf-gloss-mark"))
      .attr("aria-label", `Explain “${phrase}”`)
      .prop("ariaControlsElements", cardRef)
      .prop("ariaDescribedByElements", cardRef)
      .attr("aria-expanded", String(model.open))
      .onMount(Listen({ host, card }));
  },
});

defineWidget("lf-gloss", Gloss, {
  inputs: (host) => {
    const card = host.querySelector(":scope > [popover]");
    return {
      host,
      card,
      phrase: card ? named(host) : "",
      cardRef: card ? [card] : [],
    };
  },
});
