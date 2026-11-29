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
 * changes its markup, so the listeners belong to one mount's authored card.
 *
 * The Model holds whether the card is open, which the proxy says (`aria-expanded`). A
 * press asks for the other state, and the card's Mount keeps the card in step with the
 * Model; the browser opening the card, as a comment's link does, or dismissing it says
 * what it now is. */
import {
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
  Pressed: {},
  CardChanged: { open: Schema.Boolean },
});

const openCard = (card) => card.matches(":popover-open");

// The authored card, dressed as the gloss's and kept open while the Model says so. The
// phrase's click can follow native light dismissal of its own card, so the Mount hears
// the opening before it shows, but the dismissal at toggle, after that click: the click
// then asks to close a card already closed, rather than to open it again.
const Card = Mount.makeStream(
  "GlossCard",
  { args: { host: ElementNode, card: ElementNode, open: Schema.Boolean } },
  (mark, { host, card }, changes) =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        card.classList.add("lf-gloss-popover", "lf-popover");
        keeps(card, "role", "note");
        const controller = new AbortController();
        yield* Effect.addFinalizer(() => Effect.sync(() => controller.abort()));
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
        // A card already open as the widget mounts is the Model's to hold.
        if (openCard(card))
          Queue.offerUnsafe(queue, Message.CardChanged({ open: true }));
        yield* Stream.runForEach(Stream.drop(changes, 1), ({ open }) =>
          Effect.sync(() => {
            if (card.isConnected) card.togglePopover(open);
            // Opening ends a standing preview. Closing waits for the user's next aim.
            if (open)
              host.dispatchEvent(
                new CustomEvent("lf-preview", { bubbles: true, composed: true }),
              );
          }),
        );
      }),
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
    Pressed: ($) => $.set({ open: !$.model.open }),
    CardChanged: ($, { open }) => $.set({ open }),
  },
  view: (h, { open }) => {
    const { host, card, phrase } = h.props;
    if (!card) return h.span.attr("hidden", "");
    return h.button
      .attrs(pressAttributes("proxy", "lf-gloss-mark"))
      .attr("aria-label", `Explain “${phrase}”`)
      .prop("ariaControlsElements", [card])
      .prop("ariaDescribedByElements", [card])
      .attr("aria-expanded", String(open))
      .onMount(Card({ host, card, open }));
  },
});

defineWidget("lf-gloss", Gloss, {
  inputs: (host) => {
    const card = host.querySelector(":scope > [popover]");
    return { host, card, phrase: card ? named(host) : "" };
  },
});
