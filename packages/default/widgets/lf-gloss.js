/* Compiled from lf-gloss.ts by build/typescript.mjs; edit that file. */ /* lf-gloss: a brief explanation at the phrase that needs it.
 *
 * The authored phrase and its popover card are drawn directly inside `<lf-gloss>` via
 * `Contents` and `drawSource`, and print places the explanation after the phrase. A
 * gloss with no popover child draws the phrase alone. The card is a popover, whose words
 * the page doesn't say (readings/passages.js, `says`): a quote or a search of the
 * sentence runs from the phrase straight on to the words after the gloss, and a
 * comment on words in the open card carries no passage.
 *
 * Pointing reads; pressing acts. A pointer resting on the phrase and a Tab onto it read
 * the explanation in the tooltip of the proxy button that stands for the phrase
 * (`.lf-gloss-mark`, `forParent`), which gives Tab, Enter and Space their native route. A
 * press pins the explanation's own card open, and a second press puts it away. The
 * phrase is the visible affordance, and the proxy's description is the card. A press on
 * the phrase or the card is the gloss's alone, inside a `<label>` too, so it ticks no
 * field. In a label with no `for`, a gloss stands after its field, since the label names
 * the first control inside it; one written before reports so as the page's error.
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
  defineWidget,
  drawSource,
  sourceText,
  widgetProps,


} from "/runtime/effect-widget.js";
import { aimedAt } from "/runtime/widget-api.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { tooltip } from "/runtime/lib/tooltip.js";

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
  { args: { cardKey: Schema.String } },
  (mark                   , _initial, changes) =>
    Stream.callback                     ((queue) =>
      Effect.gen(function* () {
        const host = mark.closest             ("lf-gloss") ;
        let controller                         = null;
        // A gloss before its field in a label with no `for` (the header).
        if (mark.closest("label")?.control === mark)
          reportFailure(
            host,
            new TypeError(
              "it stands before its field in a <label> without a for attribute, so the" +
                " label names the gloss's button rather than the field; put the field" +
                " first, or set the label's for to the field's id",
            ),
          );
        const release = () => {
          controller?.abort();
          controller = null;
          mark.ariaControlsElements = null;
        };
        yield* Effect.addFinalizer(() => Effect.sync(release));
        const bind = () => {
          const card = cardBeside(mark);
          if (!card) return release();
          mark.ariaControlsElements = [card];
          controller?.abort();
          controller = new AbortController();
          const { signal } = controller;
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
        yield* Stream.runForEach(changes, () => Effect.sync(bind));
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
  // Whether its card stands pinned, and whether the phrase is out of view meanwhile.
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
    const cardId = card?.attrs.id ?? `lf-gloss${h.id("card")}`;
    const rendered = children.map((node) => {
      if (node === card) {
        return drawSource(h, node, {
          attrs: {
            id: cardId,
            class: cardClass(node.attrs.class),
            role: node.attrs.role ?? "note",
            "data-lf-away": away ? "" : undefined,
          },
        });
      }
      return drawSource(h, node);
    });
    if (!card || words === null) return contents(h, rendered);
    return contents(h, [
      tooltip(
        h,
        h.button
          .ref(MarkRef)
          .attrs(pressAttributes("proxy", "lf-gloss-mark"))
          .attr("aria-label", `Explain “${phrase}”`)
          .attr("aria-expanded", open ? "true" : "false")
          .attr("aria-describedby", cardId)
          .onMount(Card({ cardKey: card.key })),
        // Nothing more to say while its card stands open.
        open
          ? { key: "mark" }
          : { key: "mark", forParent: true, name: phrase, detail: [words] },
      ),
      ...rendered,
    ]);
  },
});

export default defineWidget("lf-gloss", Gloss);
