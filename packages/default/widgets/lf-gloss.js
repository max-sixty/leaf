/* Compiled from lf-gloss.ts by build/typescript.mjs; edit that file. */ /* lf-gloss: a brief explanation at the phrase that needs it.
 *
 * The gloss draws its own `<lf-gloss>`, and the authored phrase and its popover card
 * directly inside it via `drawSource`, and print places the explanation after the
 * phrase. A gloss with no popover child draws the phrase alone. The card is a popover,
 * whose words the page doesn't say (readings/passages.js, `says`): a quote or a search
 * of the sentence runs from the phrase straight on to the words after the gloss, and a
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
  Component,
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
  drawRoot,
  drawSource,


  widgetProps,
} from "/runtime/effect-widget.js";
import { aimedAt, phrasing } from "/runtime/widget-api.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import { reportFailure } from "/runtime/lib/failure.js";
import {
  drawInline,
  inlineFromSource,
  inlineText,

} from "/runtime/lib/inline.js";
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

const isBlockNode = (node               ) => !phrasing(node);

function parseGloss(children                                   ) {
  const list = children ?? [];
  const card = list.find(isCardNode) ?? null;
  if (!card)
    return {
      card: null,
      phrase: "",
      phraseInline: ""          ,
      words: null                 ,
    };
  const phraseInline = inlineFromSource(
    list.filter((node) => node !== card),
    { isBlock: isBlockNode },
  );
  const words = inlineFromSource(card, { isBlock: isBlockNode });
  return { card, phrase: inlineText(phraseInline), phraseInline, words };
}

// The author's popover card, drawn in the gloss's own `<lf-gloss>`.
const cardOf = (gloss         ) =>
  gloss.querySelector             (":scope > [popover]");

// The gloss's own `<lf-gloss>`, and the class of the phrase's proxy, which the view draws
// as its child.
const GlossRoot = Renderer.ref             ("Gloss.root");
const MARK = "lf-gloss-mark";

export const ToggleCard = Command.make(
  "ToggleGlossCard",
  { args: { startedOpen: Schema.Boolean } },
  ({ startedOpen }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const gloss = Option.getOrNull(yield* refs.lookup(GlossRoot));
      const card = gloss && cardOf(gloss);
      // Light dismissal can close the card between pointerdown and click.
      if (card?.isConnected) card.togglePopover(!startedOpen && !openCard(card));
      return Component.noop;
    }),
);

// On the gloss's own `<lf-gloss>`: a press on the phrase or its proxy, the card's
// toggle, and whether the phrase is out of view while the card stands open.
const Card = Mount.makeStream(
  "GlossCard",
  { args: { cardKey: Schema.String } },
  (host             , _initial, changes) =>
    Stream.callback                     ((queue) =>
      Effect.gen(function* () {
        let controller                         = null;
        // The phrase's proxy, which a press may aim at as it aims at the gloss.
        const isMark = (at                ) =>
          at?.parentElement === host && at.classList.contains(MARK);
        // A gloss before its field in a label with no `for` (the header): the label
        // names the gloss's proxy, the first control inside it.
        const label = host.closest("label");
        if (label?.control && host.contains(label.control))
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
        };
        yield* Effect.addFinalizer(() => Effect.sync(release));
        const bind = () => {
          const card = cardOf(host);
          if (!card) return release();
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
              if (at !== host && !isMark(at)) return;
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
    Pressed: ($, { startedOpen }) => $.run(ToggleCard.make({ startedOpen })),
    CardChanged: ($, { open }) => (open === $.model.open ? $ : $.evolve({ open })),
    AwayChanged: ($, { away }) => (away === $.model.away ? $ : $.evolve({ away })),
  },
  view: (h, { open, away }) => {
    const children = h.props.children ?? [];
    const { card, phrase, phraseInline, words } = parseGloss(children);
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
    if (!card || words === null)
      return drawRoot(h, (root) => root.ref(GlossRoot).children(rendered));
    return drawRoot(h, (root) =>
      root
        .ref(GlossRoot)
        .attr("data-lf-focus-face", "")
        .onMount(Card({ cardKey: card.key }))
        .children(
          tooltip(
            h,
            h.button
              .attrs(pressAttributes("proxy", MARK))
              .attr("data-lf-focus-face", "control")
              .attr("aria-label", `Explain “${phrase}”`)
              .attr("aria-expanded", open ? "true" : "false")
              .attr("aria-controls", cardId)
              .attr("aria-describedby", cardId),
            // Nothing more to say while its card stands open.
            open
              ? { key: "mark" }
              : {
                  key: "mark",
                  forParent: true,
                  name: drawInline(h, phraseInline),
                  detail: [drawInline(h, words)],
                },
          ),
          rendered,
        ),
    );
  },
});

export default defineWidget("lf-gloss", Gloss);
