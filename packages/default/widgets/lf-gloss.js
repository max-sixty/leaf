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
 * every preview wears (`lfPreview`, extending-leaf.md). A press pins the
 * explanation's own card open, where its words can be selected and commented on, and a
 * second press puts it away. The phrase is the visible affordance; a proxy at the same place
 * (control-faces.js, `proxy`) gives Tab, Enter, and Space their native route without
 * adding a second mark to the prose, and its description is the card, which a screen
 * reader hears on focus, bound directly to the authored node. An auto popover owns
 * the card's top-layer lifecycle and light dismissal; scoped CSS anchors keep the
 * card with its own phrase. The props hold the phrase and the card's words, and the
 * proxy's Mount finds the card beside the proxy: its listeners, the proxy's
 * description and `lfPreview` bind afresh as the card's words change, as when a card
 * with other words replaces it, and withdraw when the card is removed. A revision that
 * changes the card replaces the gloss whole, so only a page's script can swap the card
 * for one with the same words, which leaves them on the old card until the words
 * change.
 *
 * The browser owns whether the card is open. The Model reflects that state in
 * `aria-expanded`. A press requests a toggle, and the card's Mount reports native
 * changes, including opening from a comment link and light dismissal. */
import {
  Command,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { declare, defineWidget } from "/runtime/effect-widget.js";
import { aimedAt, named, says } from "/runtime/widget-api.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import { keeps } from "/runtime/lib/keeps.js";

const Message = UiSchema.TaggedEnum({
  Pressed: { startedOpen: Schema.Boolean },
  CardChanged: { open: Schema.Boolean },
});

const openCard = (card             ) => card.matches(":popover-open");

// Firefox before 163 leaves `position-visibility` off a box in the top layer (bug
// 2060883), so an open card whose phrase leaves the view stays drawn, pinned to the
// window's edge. There the gloss marks its phrase out of view (`data-lf-away`), and
// gloss.css hides the card, as the anchor's visibility hides it elsewhere.
const firefox = /Firefox\/(\d+)/.exec(navigator.userAgent);
const drawsHiddenTopLayer = firefox !== null && Number(firefox[1]) < 163;

// The author's card in the gloss whose view drew `mark`.
const cardBeside = (mark         ) =>
  mark.closest("lf-gloss")?.querySelector             (":scope > [popover]") ?? null;

// The phrase's proxy, beside which the press's Command finds the card.
const MarkRef = Html.ref("Gloss.mark", "button");

export const ToggleCard = Command.make(
  "ToggleGlossCard",
  { args: { startedOpen: Schema.Boolean } },
  ({ startedOpen }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const mark = Option.getOrNull(yield* refs.lookup(MarkRef));
      const card = mark && cardBeside(mark);
      // Light dismissal can close the card between pointerdown and click.
      if (card?.isConnected) card.togglePopover(!startedOpen && !openCard(card));
      return Message.CardChanged({ open: Boolean(card && openCard(card)) });
    }),
);

const Card = Mount.makeStream(
  "GlossCard",
  { args: { phrase: Schema.String, words: Schema.String } },
  (mark                   , _initial, changes) =>
    Stream.callback                     ((queue) =>
      Effect.gen(function* () {
        const host = mark.closest             ("lf-gloss") ;
        let controller                         = null;
        let undeclare                      = null;
        const release = () => {
          controller?.abort();
          controller = null;
          undeclare?.();
          undeclare = null;
          mark.ariaControlsElements = mark.ariaDescribedByElements = null;
        };
        yield* Effect.addFinalizer(() => Effect.sync(release));
        const bind = ({ phrase, words }                                   ) => {
          const card = cardBeside(mark);
          if (!card) return release();
          for (const name of ["lf-gloss-popover", "lf-popover"])
            card.classList.toggle(name, true);
          keeps(card, "role", "note");
          mark.ariaControlsElements = mark.ariaDescribedByElements = [card];
          const previousController = controller;
          const previousUndeclare = undeclare;
          const nextController = new AbortController();
          const { signal } = nextController;
          controller = nextController;
          // Install the replacement before withdrawing the previous call so
          // `lfPreview` never drops across a popover swap.
          undeclare = declare(mark, {
            lfPreview: () =>
              openCard(card) ? false : { name: phrase, detail: [words] },
          });
          previousController?.abort();
          previousUndeclare?.();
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
          const away = (out         ) => host.toggleAttribute("data-lf-away", out);
          // A phrase that only touches the edge of the view shows nothing, so a
          // positive threshold reports it too, as an intersection of no area.
          const sight = drawsHiddenTopLayer
            ? new IntersectionObserver(
                (entries) => away(entries.at(-1) .intersectionRatio === 0),
                { threshold: Number.EPSILON },
              )
            : null;
          signal.addEventListener("abort", () => {
            sight?.disconnect();
            away(false);
          });
          const reportCard = () => {
            const open = openCard(card);
            Queue.offerUnsafe(queue, Message.CardChanged({ open }));
            // Opening ends a standing preview. Closing waits for the user's next aim.
            if (open)
              host.dispatchEvent(
                new CustomEvent("lf-preview", { bubbles: true, composed: true }),
              );
            if (!sight) return;
            if (open) sight.observe(host);
            else {
              sight.unobserve(host);
              away(false);
            }
          };
          card.addEventListener("toggle", reportCard, { signal });
          reportCard();
        };
        yield* Stream.runForEach(changes, (next) => Effect.sync(() => bind(next)));
      }),
    ),
);

export const Gloss = Html.component({
  name: "Gloss",
  props: Schema.Struct({
    // The phrase, and the words of the card that explains it, or null where the gloss
    // holds no card.
    phrase: Schema.String,
    words: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ open: false }),
  update: {
    Pressed: ($, { startedOpen }) =>
      $.props.words === null ? $.model : $.run(ToggleCard.make({ startedOpen })),
    CardChanged: ($, { open }) => $.evolve({ open }),
  },
  view: (h, { open }) => {
    const { phrase, words } = h.props;
    if (words === null) return h.span.attr("hidden", "");
    return h.button
      .ref(MarkRef)
      .attrs(pressAttributes("proxy", "lf-gloss-mark"))
      .attr("aria-label", `Explain “${phrase}”`)
      .attr("aria-expanded", open ? "true" : "false")
      .onMount(Card({ phrase, words }));
  },
});

defineWidget("lf-gloss", Gloss, {
  inputs: (host, { get }) => {
    const card = host.querySelector             (":scope > [popover]");
    return card
      ? { phrase: named(get, host), words: says(get, card) }
      : { phrase: "", words: null };
  },
});
