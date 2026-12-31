/* lf-gloss: a brief explanation at the phrase that needs it.
 *
 * The gloss draws its own `<lf-gloss>`, and the authored phrase and its popover card
 * directly inside it via `renderSource`, and print places the explanation after the
 * phrase. A gloss with no popover child draws the phrase alone. The card is a popover,
 * whose words the page doesn't say (readings/passages.js, `says`): a quote or a search
 * of the sentence runs from the phrase straight on to the words after the gloss, and a
 * comment on words in the open card carries no passage.
 *
 * Pointing reads; pressing acts. The explanation has one drawing, the author's own
 * card, as a hover card's has (Base UI's `Popover` with `openOnHover`). A pointer resting
 * on the phrase, and a Tab onto the proxy button that stands for it (`.lf-gloss-mark`),
 * open the card for as long as the aim stays (`aims`, tooltip.js), and the pointer may
 * cross onto the card. A press pins the card open, and a second press puts it away; a
 * press on the card's own words pins it too, so selecting them keeps it. The proxy gives
 * Tab, Enter and Space their native route, and its description is the card. A press on
 * the phrase or the card is the gloss's alone, inside a `<label>` too, so it ticks no
 * field. In a label with no `for`, a gloss stands after its field, since the label names
 * the first control inside it; one written before reports so as the page's error.
 *
 * Single-tree Effect UI: `Gloss` parses `props.children` (`SourceNode[]`) for the phrase
 * and `[popover]` card, setting `.lf-gloss-popover lf-popover`, `role="note"`, and
 * `data-lf-away` on the card declaratively via `renderSource`. */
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
  type WidgetComponent,
  renderHost,
  renderSource,
  type SourceElement,
  type SourceNode,
  sourceInline,
  widgetProps,
  aimedAt,
} from "/runtime/leaf.js";
import { buttonAttributes } from "/runtime/lib/controls.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { inlineText, type Inline } from "/runtime/lib/inline.js";
import { aims } from "/runtime/lib/tooltip.js";

const Message = UiSchema.TaggedEnum({
  Pressed: { startedPinned: Schema.Boolean },
  CardChanged: { open: Schema.Boolean },
  AwayChanged: { away: Schema.Boolean },
});

const openCard = (card: HTMLElement) => card.matches(":popover-open");
// Whether an auto popover other than `card` stands open.
const standsOpen = (card: HTMLElement) =>
  [...document.querySelectorAll<HTMLElement>(":popover-open")].some(
    (other) => other !== card && other.popover === "auto",
  );

// Firefox before 163 leaves `position-visibility` off a box in the top layer (bug
// 2060883), so an open card whose phrase leaves the view stays drawn, pinned to the
// window's edge. There the gloss marks its inner wrapper out of view (`data-lf-away`),
// and gloss.css hides the card.
const firefox = /Firefox\/(\d+)/.exec(navigator.userAgent);
const drawsHiddenTopLayer = firefox !== null && Number(firefox[1]) < 163;

const isCardNode = (node: SourceNode): node is SourceElement =>
  typeof node !== "string" && Object.hasOwn(node.attrs, "popover");

function parseGloss(children: readonly SourceNode[] | undefined) {
  const list = children ?? [];
  const card = list.find(isCardNode) ?? null;
  return { card, phrase: card ? sourceInline(list) : ("" as Inline) };
}

// The author's popover card, drawn in the gloss's own `<lf-gloss>`.
const cardOf = (gloss: Element) =>
  gloss.querySelector<HTMLElement>(":scope > [popover]");

// The gloss's own `<lf-gloss>`, and the class of the phrase's proxy, which the view draws
// as its child.
const GlossRoot = Renderer.ref<HTMLElement>("Gloss.root");
const MARK = "lf-gloss-mark";

export const ToggleCard = Command.make(
  "ToggleGlossCard",
  { args: { startedPinned: Schema.Boolean } },
  ({ startedPinned }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const gloss = Option.getOrNull(yield* refs.lookup(GlossRoot));
      const card = gloss && cardOf(gloss);
      // Light dismissal can close the card between pointerdown and click.
      if (card?.isConnected) card.togglePopover(!startedPinned);
      return Component.noop;
    }),
);

// On the gloss's own `<lf-gloss>`: the aim at the phrase, a press on the phrase or its
// proxy, the card's toggle, and whether the phrase is out of view while the card stands
// open. The card stands pinned from the press that pins it until it closes.
const Card = Mount.makeStream(
  "GlossCard",
  { args: { cardKey: Schema.String } },
  (host: HTMLElement, _initial, changes) => {
    let pinned = false;
    // The aim opens the card unpinned, and its leaving puts away a card no press pinned.
    // Aiming alone puts away no other auto popover, such as another gloss's pinned card
    // or a menu the user opened, as opening this one would.
    const aimed = (at: Element | null) => {
      const card = cardOf(host);
      if (!card?.isConnected || pinned) return;
      if (at && !openCard(card) && !standsOpen(card)) card.showPopover();
      else if (!at && openCard(card)) card.hidePopover();
    };
    const pressed = Stream.callback<typeof Message.Type>((queue) =>
      Effect.gen(function* () {
        let controller: AbortController | null = null;
        // The phrase's proxy, which a press may aim at as it aims at the gloss.
        const isMark = (at: Element | null) =>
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
          let pressedPinned = false;
          // Ahead of the aim's own hearing of the press, which ends the aim: a press
          // keeps the card it lands on open.
          host.addEventListener(
            "pointerdown",
            (event) => {
              if (!event.isPrimary || event.button !== 0) return;
              pressedPinned = pinned && openCard(card);
              if (openCard(card)) pinned = true;
            },
            { signal, capture: true },
          );
          host.addEventListener(
            "click",
            (event) => {
              const startedPinned =
                event.detail > 0 ? pressedPinned : pinned && openCard(card);
              if (event.defaultPrevented) return;
              const at = aimedAt(event, host);
              if (at !== host && !isMark(at)) return;
              // A press on the card's own words acts on nothing, not even on the field
              // a label around the gloss names.
              event.preventDefault();
              if (event.composedPath().includes(card)) return;
              pinned = !startedPinned;
              Queue.offerUnsafe(queue, Message.Pressed({ startedPinned }));
            },
            { signal },
          );
          const away = (out: boolean) =>
            Queue.offerUnsafe(queue, Message.AwayChanged({ away: out }));
          const sight = drawsHiddenTopLayer
            ? new IntersectionObserver(
                (entries) => away(entries.at(-1)!.intersectionRatio === 0),
                { threshold: Number.EPSILON },
              )
            : null;
          signal.addEventListener("abort", () => {
            sight?.disconnect();
            away(false);
          });
          const reportCard = () => {
            const open = openCard(card);
            if (!open) pinned = false;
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
    );
    return Stream.merge(
      pressed,
      Stream.drain(Stream.mapEffect(aims(host), (at) => Effect.sync(() => aimed(at)))),
    );
  },
);

const cardClass = (existing: string | undefined) => {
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
    Pressed: ($, { startedPinned }) => $.run(ToggleCard.make({ startedPinned })),
    CardChanged: ($, { open }) => (open === $.model.open ? $ : $.evolve({ open })),
    AwayChanged: ($, { away }) => (away === $.model.away ? $ : $.evolve({ away })),
  },
  view: (h, { open, away }) => {
    const children = h.props.children ?? [];
    const { card, phrase } = parseGloss(children);
    const cardId = card?.attrs.id ?? `lf-gloss${h.id("card")}`;
    const rendered = children.map((node) => {
      if (node === card) {
        return renderSource(h, node, {
          attrs: {
            id: cardId,
            class: cardClass(node.attrs.class),
            role: node.attrs.role ?? "note",
            "data-lf-away": away ? "" : undefined,
          },
        });
      }
      return renderSource(h, node);
    });
    if (!card) return renderHost(h, (root) => root.ref(GlossRoot).children(rendered));
    return renderHost(h, (root) =>
      root
        .ref(GlossRoot)
        .attr("data-lf-focus-face", "")
        .onMount(Card({ cardKey: card.key }))
        .children(
          h.button
            .key("mark")
            .attrs(buttonAttributes("proxy", MARK))
            .attr("data-lf-focus-face", "control")
            .attr("aria-label", `Explain “${inlineText(phrase)}”`)
            .attr("aria-expanded", open ? "true" : "false")
            .attr("aria-controls", cardId)
            .attr("aria-describedby", cardId),
          rendered,
        ),
    );
  },
});

export default Gloss satisfies WidgetComponent;
