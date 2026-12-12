/* What pointing at the page's own words reads, before a press goes where they lead
   (browser/AGENTS.md, "Pointing reads; pressing acts"): the place a link into the page
   names (`LinkPreview`), and the threads on commented words (`WordsPreview`). The chrome
   draws one card of each (document-root.js), and the kit's `PreviewCard` opens, places
   and dismisses it in the one face every preview wears (lib/tooltip.js). A control draws
   its own tooltip where a view builds it, and a widget's part in the widget's view.

   A link is the kit's detached trigger (`PreviewCardTrigger`), worn by each link the
   page's tree draws whose `href` is a fragment (readings/authored-tree.js), which names
   itself to the card by its `id`. Commented words are highlights, with no element of
   their own, so their owner, which hit-tests them, says which threads the pointer rests
   on and by which line (`pointedWords`, annotations/anchor-paint.js), and this keeps the
   waits a trigger would: a resting pointer opens the card, and one that left has time to
   reach it.

   A card reads as it opens: a link's place once, a thread's lines as they change. */
import {
  Command,
  Component,
  Effect,
  Html,
  Positioning,
  PreviewCard,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import { contents, strictRef } from "../lib/effect-helpers.js";
import { LINK_PREVIEW, readPointedAt, REST, TOOLTIP_PLACE } from "../lib/tooltip.js";
import { createStateAtom, readAtom, type AtomRead } from "../base/state-atom.js";
import { currentLocationThreadId } from "../records/thread/focus.js";
import { ThreadsSay } from "../records/thread/messages.js";
import { pageScope } from "../dom/keyboard/register.js";
import { nativeLayers } from "../dom/layer-stack.js";
import { onPress } from "../dom/press.js";
import {
  linkedPlace,
  placeFace,
  readPlace,
  type PlaceReading,
} from "./place-preview.js";

// The card's box in the top layer, and its face.
const CARD = "lf-preview-layer";
const cardView = <Msg, R = never>(
  h: Html.H<Msg>,
  card: Component.Headless.Parts<typeof PreviewCard>,
  face: View.Input<Msg, R>,
  { excerpt = false, entered }: { excerpt?: boolean; entered?: Msg } = {},
) =>
  card
    .portal(h.div.class(CARD))
    ?.children(
      card
        .positioner(
          h.div
            .class("lf-preview")
            .attr("data-lf-face", excerpt ? "excerpt" : undefined),
        )
        .children(
          card
            .popup(h.div.class("lf-preview-face").on("pointerenter", () => entered))
            .children(face),
        ),
    ) ?? contents(h, []);

const Place = strictRef<PlaceReading>(
  (value): value is PlaceReading => typeof value === "object" && value !== null,
);
const LinkPreviewMessage = UiSchema.TaggedEnum({
  RequestedOpen: { link: Schema.NullOr(Schema.String) },
  Read: { link: Schema.String, place: Schema.NullOr(Place) },
  RequestedClose: {},
});
/** Reads the place `link` names, where the user is pointing at the link (lib/tooltip.js,
 *  `readPointedAt`), and opens the card in the answer. */
const ReadLinkedPlace = Command.make(
  "LinkPreview.readPlace",
  { args: { link: Schema.String } },
  ({ link }) =>
    Effect.gen(function* () {
      const node = document.getElementById(link);
      if (!node || !(yield* readPointedAt(node))) return Component.noop;
      const place = linkedPlace(node);
      return LinkPreviewMessage.Read({ link, place: place && readPlace(place) });
    }),
);
export const LinkPreview = Html.component({
  name: "leaf/LinkPreview",
  model: Schema.Struct({
    link: Schema.NullOr(Schema.String),
    place: Schema.NullOr(Place),
  }),
  message: LinkPreviewMessage,
  restore: false,
}).make({
  init: () => ({ link: null, place: null }),
  update: {
    RequestedOpen: ($, { link }) =>
      link === null ? $.model : $.run(ReadLinkedPlace.make({ link })),
    Read: ($, read) => $.evolve(read),
    // The card keeps its place by the link through its close.
    RequestedClose: ($) => $.evolve({ place: null }),
  },
  view: (h, { link, place }) =>
    PreviewCard(h, {
      props: {
        ...TOOLTIP_PLACE,
        id: LINK_PREVIEW,
        open: place !== null,
        triggerId: link,
      },
      onEmit: {
        RequestedOpen: ({ triggerId }) =>
          LinkPreviewMessage.RequestedOpen({ link: triggerId }),
        RequestedClose: () => LinkPreviewMessage.RequestedClose(),
        Settled: () => undefined,
      },
      view: (card) =>
        cardView(h, card, place && placeFace(h, place), { excerpt: true }),
    }),
});

const WordsSchema = Schema.Struct({
  threads: Schema.Array(Schema.String),
  at: Positioning.Rect,
});
type PointedWords = typeof WordsSchema.Type;
const sameThreads = Schema.toEquivalence(WordsSchema.fields.threads);
const pointed = createStateAtom<PointedWords | null>(null);
/** The threads on the commented words the pointer rests on, in reading order, and the
 *  box of the line it is on, or null where it rests on none. */
export const pointedWords = (words: PointedWords | null) => {
  const here = words && currentLocationThreadId();
  // A thread the user is in is in front of them already.
  pointed.set(here && words.threads.includes(here) ? null : words);
};
const Pointed = UiAtom.share(pointed.atom, { name: "PointedWords" });

// The kit's own wait once a pointer has left a trigger.
const LEAVE = 300;
const WordsPreviewMessage = UiSchema.TaggedEnum({
  Pointed: { words: Schema.NullOr(WordsSchema) },
  Rested: {},
  Left: {},
  EnteredCard: {},
  RequestedClose: { leftCard: Schema.Boolean },
});
const Wait = Command.make(
  "WordsPreview.wait",
  { args: { ms: Schema.Number, then: WordsPreviewMessage }, mode: "switch" },
  ({ ms, then }) => Effect.as(Effect.sleep(ms), then),
);
export const WordsPreview = Html.component({
  name: "leaf/WordsPreview",
  // The words whose card stands, and whether the pointer went onto the card.
  model: Schema.Struct({ shown: Schema.NullOr(WordsSchema), onCard: Schema.Boolean }),
  message: WordsPreviewMessage,
  reads: {
    words: {
      provider: Pointed,
      onChange: (words: PointedWords | null) => WordsPreviewMessage.Pointed({ words }),
    },
  },
  restore: false,
}).make({
  init: () => ({ shown: null, onCard: false }),
  update: {
    Pointed: ($, { words }) => {
      const { shown, onCard } = $.model;
      if (words)
        return shown && sameThreads(shown.threads, words.threads)
          ? $.run(Command.interrupt(Wait))
          : $.evolve({ shown: null, onCard: false }).run(
              Wait.make({ ms: REST, then: WordsPreviewMessage.Rested() }),
            );
      return shown && !onCard
        ? $.run(Wait.make({ ms: LEAVE, then: WordsPreviewMessage.Left() }))
        : $.run(Command.interrupt(Wait));
    },
    Rested: ($) => $.evolve({ shown: $.reads.words }),
    Left: ($) => $.evolve({ shown: null }),
    EnteredCard: ($) => $.evolve({ onCard: true }).run(Command.interrupt(Wait)),
    // The kit asks to close once the pointer has left the card, which it may have done
    // back onto the words.
    RequestedClose: ($, { leftCard }) =>
      leftCard && $.reads.words
        ? $.evolve({ onCard: false })
        : $.evolve({ shown: null, onCard: false }).run(Command.interrupt(Wait)),
  },
  view: (h, { shown }) =>
    PreviewCard(h, {
      props: {
        ...TOOLTIP_PLACE,
        positionMethod: "fixed",
        open: shown !== null,
        ...(shown && { anchor: shown.at }),
      },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: ({ reason }) =>
          WordsPreviewMessage.RequestedClose({ leftCard: reason === "trigger-hover" }),
        Settled: () => undefined,
      },
      view: (card) =>
        cardView(
          h,
          card,
          shown && ThreadsSay(h, { props: { threads: shown.threads } }),
          { entered: WordsPreviewMessage.EnteredCard() },
        ),
    }),
});

// The preview standing on top, a tooltip's box or a card's, as the layer stack has it.
const standing = (get: AtomRead) =>
  nativeLayers(get).findLast(({ root }) =>
    root.matches(".lf-preview, .lf-preview-layer"),
  )?.root ?? null;
const putAway = () =>
  void document.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
  );
/** Puts a standing preview away on an Escape and on a press the kit can't hear. The kit
 *  hears both at the document, after Leaf's own reading of the key on the root, and never
 *  hears an Escape typed in a Leaf field, which stops there (base/field-keys.js), or a
 *  press Leaf takes for its own, as Alt and a click that comments. So while a preview
 *  stands, its step is Escape's first (dom/keyboard/register.js, `STACK`), and taking it,
 *  or a press beside the preview, hands the document the Escape that the kit, or the
 *  preview's drawer, closes on. */
export const declarePreviewDismissal = () => {
  onPress((_start, path) => {
    const preview = standing(readAtom);
    if (preview && !path.includes(preview)) putAway();
  });
  pageScope("preview", {
    title: "A preview",
    escape: "inner",
    root: (get) => standing(get) ?? document,
    at: (get) => standing(get) !== null,
    rows: [
      {
        id: "preview.dismiss",
        keys: ["Escape"],
        title: "put the preview away",
        touch: false,
        run: putAway,
      },
    ],
  });
};
