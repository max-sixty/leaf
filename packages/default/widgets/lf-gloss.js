/* Compiled from lf-gloss.ts by build/typescript.mjs; edit that file. */ /* lf-gloss: a brief explanation at the phrase that needs it.
 *
 * The authored phrase and its popover card are drawn directly inside `<lf-gloss>` via
 * `Contents` and `drawSource`, and print places the explanation after the phrase. A
 * gloss with no popover child draws the phrase alone. The card is a popover, whose words
 * the page doesn't say (readings/passages.js, `says`): a quote or a search of the
 * sentence runs from the phrase straight on to the words after the gloss, and a
 * comment on words in the open card carries no passage.
 *
 * Pointing reads; pressing acts. A pointer resting on the phrase, keyboard focus on it
 * and a finger holding it read the explanation as the phrase's preview (`lfPreview`).
 * A press pins the explanation's own card open, and a second press puts it away. The
 * phrase is the visible affordance; a proxy (`.lf-gloss-mark`) with a button's role gives
 * Tab, Enter and Space their route (lib/controls.js, `ROLE_BUTTON_OFFER`), and its
 * description is the card. The proxy is a span, not a `<button>`: a `<label>` with no
 * `for` names the first button inside it, so a gloss on a field's words, written before
 * the field as a label's words usually are, would take the field's name and its clicks.
 *
 * Single-tree Effect UI: `Gloss` parses `props.children` (`SourceNode[]`) for the phrase
 * and `[popover]` card, setting `.lf-gloss-popover lf-popover`, `role="note"`, and
 * `data-lf-away` on the card declaratively via `drawSource`. */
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
import {
  declare,
  defineWidget,
  drawSource,
  sourceText,
  widgetProps,


} from "/runtime/effect-widget.js";
import { aimedAt, named, readAtom, says } from "/runtime/widget-api.js";
import { selectableAttributes } from "/runtime/lib/controls.js";
import { contents } from "/runtime/lib/effect-helpers.js";

const Message = UiSchema.TaggedEnum({
  Pressed: { startedOpen: Schema.Boolean },
  CardChanged: { open: Schema.Boolean },
  AwayChanged: { away: Schema.Boolean },
});

const openCard = (card             ) => card.matches(":popover-open");

// Firefox before 163 leaves `position-visibility` off a box in the top layer (bug
// 2060883), so an open card whose phrase leaves the view stays drawn, pinned to the
// window's edge. There the gloss marks its inner wrapper out of view (`data-lf-away`),
// and gloss.css hides the card.
const firefox = /Firefox\/(\d+)/.exec(navigator.userAgent);
const drawsHiddenTopLayer = firefox !== null && Number(firefox[1]) < 163;

const isCardNode = (node            )                        =>
  typeof node !== "string" && Object.hasOwn(node.attrs, "popover");

const collapseWords = (text        ) => text.replace(/\s+/g, " ").trim();

function parseGloss(children                                   ) {
  const list = children ?? [];
  const card = list.find(isCardNode) ?? null;
  if (!card) return { card: null, phrase: "", words: null                  };
  const phrase = collapseWords(
    list
      .filter((node) => node !== card)
      .map(sourceText)
      .join(""),
  );
  const words = collapseWords(sourceText(card));
  return { card, phrase, words };
}

// The author's popover card drawn beside `mark` inside the `<lf-gloss>` host.
const cardBeside = (mark         ) =>
  mark.closest("lf-gloss")?.querySelector             (":scope > [popover]") ?? null;

// The phrase's proxy, beside which the press's Command finds the card.
const MarkRef = Html.ref("Gloss.mark", "span");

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
  { args: { phrase: Schema.String, words: Schema.String, cardKey: Schema.String } },
  (mark             , _initial, changes) =>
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
              openCard(card)
                ? false
                : {
                    name: named(readAtom, host) || phrase,
                    detail: [says(readAtom, card) || words],
                  },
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
              if (at !== host && at !== mark) return;
              // A press on the card's own words acts on nothing, not even on the field
              // a label around the gloss names.
              event.preventDefault();
              if (event.composedPath().includes(card)) return;
              Queue.offerUnsafe(queue, Message.Pressed({ startedOpen }));
            },
            { signal },
          );
          const away = (out         ) =>
            Queue.offerUnsafe(queue, Message.AwayChanged({ away: out }));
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

const cardClass = (existing                    ) => {
  const tokens = new Set((existing ?? "").split(/\s+/).filter(Boolean));
  tokens.add("lf-gloss-popover");
  tokens.add("lf-popover");
  return [...tokens].join(" ");
};

export const Gloss = Html.component({
  name: "Gloss",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ open: Schema.Boolean, away: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ open: false, away: false }),
  update: {
    Pressed: ($, { startedOpen }) => {
      const { words } = parseGloss($.props.children);
      return words === null ? $.model : $.run(ToggleCard.make({ startedOpen }));
    },
    CardChanged: ($, { open }) => (open === $.model.open ? $ : $.evolve({ open })),
    AwayChanged: ($, { away }) => (away === $.model.away ? $ : $.evolve({ away })),
  },
  view: (h, { open, away }) => {
    const children = h.props.children ?? [];
    const { card, phrase, words } = parseGloss(children);
    const rendered = children.map((node) => {
      if (node === card) {
        return drawSource(h, node, {
          attrs: {
            class: cardClass(node.attrs.class),
            role: node.attrs.role ?? "note",
            "data-lf-away": away ? "" : undefined,
          },
        });
      }
      return drawSource(h, node);
    });
    return contents(h, [
      card && words !== null
        ? h.span
            .ref(MarkRef)
            .attrs(selectableAttributes("button", "lf-gloss-mark", "proxy"))
            .attr("tabindex", "0")
            .attr("aria-label", `Explain “${phrase}”`)
            .attr("aria-expanded", open ? "true" : "false")
            .onMount(Card({ phrase, words, cardKey: card.key }))
        : null,
      ...rendered,
    ]);
  },
});

export default defineWidget("lf-gloss", Gloss);
