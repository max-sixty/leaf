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
   on and by which line (`pointedWords`, annotations/comment-marks.js), and this keeps the
   waits a trigger would: a resting pointer opens the card, and one that left has time to
   reach it.

   A card reads as it opens: a link's place once, a thread's lines as they change.

   While a card stands, putting it away is Escape's first step, at the keyboard's
   `preview` place, unless the user is typing in a field, which Escape leaves first
   (dom/keyboard/key-reading.ts, `POINTED`). So is a press beside it, one Leaf takes for its own included, as Alt
   and a click that comments, which the kit never hears. Either closes the card through
   its own state, as a close the kit asks for does. A press on a link also suppresses
   hover-triggered opens until the pointer leaves the link, so clicking a link in a
   sticky bar never pops its card over the place the reader jumped to while keyboard
   focus opens stay intact. */
import {
  Command,
  Component,
  Effect,
  Html,
  Positioning,
  PreviewCard,
  Schema,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import { contents, listenEvents, strictRef } from "../lib/effect-helpers.js";
import { LEAVE, LINK_PREVIEW, REST, TOOLTIP_GAP } from "../lib/tooltip.js";
import { createStateAtom } from "../base/state-atom.js";
import { currentLocationThreadId } from "../records/thread/focus.js";
import { ThreadsSay } from "../records/thread/messages.js";
import { steppedOnto } from "../dom/focus.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { onPress } from "../dom/press.js";
import {
  linkedPlace,
  placeFace,
  readPlace,
  type PlaceReading,
} from "./place-preview.js";

// The card's box in the top layer, and the attribute marking a link trigger.
const CARD = "lf-preview-layer";
const LINK_TRIGGER = `[data-preview-card-trigger="${LINK_PREVIEW}"]`;

// Putting a standing card away (the header), for the card `of` names.
const dismissal = (of: string): KeyScope => ({
  scope: "preview",
  of,
  stands: "over",
  title: "A preview",
  rows: [
    {
      command: "preview.dismiss",
      title: "put the preview away",
      keys: ["Escape"],
      does: "runs",
    },
  ],
});
const dismissed = <Msg>(h: Html.H<Msg>, of: string, message: Msg) =>
  KeyScopeRows(h, {
    key: "keys",
    props: { scope: dismissal(of) },
    onEmit: { Pressed: () => message },
  });
const pressAway = <Msg>(message: Msg) =>
  Subscription.make("press-away", null, () =>
    listenEvents<Msg>((send) =>
      onPress((_start, path) => {
        const onCard = path.some(
          (node) => node instanceof Element && node.classList.contains(CARD),
        );
        if (!onCard) send(message);
      }),
    ),
  );
const cardView = <Msg, R = never>(
  h: Html.H<Msg>,
  card: Component.Headless.Parts<typeof PreviewCard>,
  face: View.Input<Msg, R>,
  { excerpt = false, entered }: { excerpt?: boolean; entered?: Msg } = {},
) =>
  card.portal(h.div.class(CARD))?.children(
    card
      .positioner(
        h.div
          .class("lf-preview")
          .attr("data-lf-face", excerpt ? "excerpt" : undefined)
          // The keyboard's place for the card, so its Escape comes first in a modal it
          // stands within (dom/keyboard/key-location.ts).
          .attr(KEY_SCOPE, "preview"),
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
  RequestedOpen: { link: Schema.NullOr(Schema.String), focused: Schema.Boolean },
  Read: { link: Schema.String, place: Schema.NullOr(Place) },
  Suppressed: { link: Schema.String },
  Released: {},
  RequestedClose: {},
});
// Reports non-touch presses on link triggers so hover-triggered previews stay quiet
// until the pointer leaves that trigger.
const pressLink = Subscription.make("press-link", null, () =>
  listenEvents<typeof LinkPreviewMessage.Type>((send) =>
    onPress((start, path) => {
      if (start.pointerType === "touch") return;
      const trigger = path.find(
        (node): node is Element =>
          node instanceof Element && node.matches(LINK_TRIGGER),
      );
      if (trigger?.id) send(LinkPreviewMessage.Suppressed({ link: trigger.id }));
    }),
  ),
);
// Reports when a non-touch pointer moves off the pressed trigger `link` or leaves the
// viewport; mounted only while a trigger is suppressed so unmount leaves no listeners.
const leaveLink = (link: string) =>
  Subscription.make("leave-link", link, () =>
    listenEvents<typeof LinkPreviewMessage.Type>((send, signal) => {
      const over = (event: PointerEvent) => {
        if (event.pointerType === "touch") return;
        const onLink = event
          .composedPath()
          .some(
            (node) =>
              node instanceof Element && node.id === link && node.matches(LINK_TRIGGER),
          );
        if (!onLink) send(LinkPreviewMessage.Released());
      };
      const left = (event: PointerEvent) => {
        if (event.pointerType !== "touch") send(LinkPreviewMessage.Released());
      };
      document.addEventListener("pointerover", over, {
        capture: true,
        passive: true,
        signal,
      });
      document.documentElement.addEventListener("pointerleave", left, {
        passive: true,
        signal,
      });
    }),
  );
/** Reads the place `link` names, and opens the card in the answer: on a resting pointer,
 *  or on focus a Tab put on the link (`focused`), never on focus a command placed. */
const ReadLinkedPlace = Command.make(
  "LinkPreview.readPlace",
  { args: { link: Schema.String, focused: Schema.Boolean } },
  ({ link, focused }) =>
    Effect.gen(function* () {
      const node = document.getElementById(link);
      if (!node || (focused && !(yield* Effect.promise(() => steppedOnto(node)))))
        return Component.noop;
      const place = linkedPlace(node);
      return LinkPreviewMessage.Read({ link, place: place && readPlace(place) });
    }),
);
export const LinkPreview = Html.component({
  name: "leaf/LinkPreview",
  model: Schema.Struct({
    link: Schema.NullOr(Schema.String),
    place: Schema.NullOr(Place),
    suppressed: Schema.NullOr(Schema.String),
  }),
  message: LinkPreviewMessage,
  restore: false,
}).make({
  init: () => ({ link: null, place: null, suppressed: null }),
  update: {
    RequestedOpen: ($, { link, focused }) =>
      link === null || (!focused && link === $.model.suppressed)
        ? $
        : (link === $.model.suppressed ? $ : $.evolve({ suppressed: null })).run(
            ReadLinkedPlace.make({ link, focused }),
          ),
    Read: ($, read) => $.evolve(read),
    Suppressed: ($, { link }) =>
      $.evolve({ place: null, suppressed: link }).run(
        Command.interrupt(ReadLinkedPlace),
      ),
    Released: ($) => $.evolve({ suppressed: null }),
    // The card keeps its place by the link through its close.
    RequestedClose: ($) =>
      $.evolve({ place: null }).run(Command.interrupt(ReadLinkedPlace)),
  },
  subscriptions: ($) => [
    pressLink,
    $.model.suppressed !== null && leaveLink($.model.suppressed),
    $.model.place && pressAway(LinkPreviewMessage.RequestedClose()),
  ],
  view: (h, { link, place }) =>
    contents(h, [
      place && dismissed(h, "link", LinkPreviewMessage.RequestedClose()),
      PreviewCard(h, {
        props: {
          sideOffset: TOOLTIP_GAP,
          id: LINK_PREVIEW,
          open: place !== null,
          triggerId: link,
        },
        onEmit: {
          RequestedOpen: ({ triggerId, reason }) =>
            LinkPreviewMessage.RequestedOpen({
              link: triggerId,
              focused: reason === "trigger-focus",
            }),
          RequestedClose: () => LinkPreviewMessage.RequestedClose(),
          Settled: () => undefined,
        },
        view: (card) =>
          cardView(h, card, place && placeFace(h, place), { excerpt: true }),
      }),
    ]),
});

const WordsSchema = Schema.Struct({
  threads: Schema.Array(Schema.String),
  at: Positioning.Rect,
});
type PointedWords = typeof WordsSchema.Type;
const sameThreads = Schema.toEquivalence(WordsSchema.fields.threads);
type Pointing = { words: PointedWords | null; carried: boolean };
const pointed = createStateAtom<Pointing>({ words: null, carried: false });
/** The threads on the commented words the pointer rests on, in reading order, and the
 *  box of the line it is on, or null where it rests on none; `carried` where a scroll
 *  carried the words from under the still pointer, so no one is on the way to the card. */
export const pointedWords = (words: PointedWords | null, { carried = false } = {}) => {
  const here = words && currentLocationThreadId();
  // A thread the user is in is in front of them already.
  pointed.set({ words: here && words.threads.includes(here) ? null : words, carried });
};
const Pointed = UiAtom.share(pointed.atom, { name: "PointedWords" });

const WordsPreviewMessage = UiSchema.TaggedEnum({
  Pointed: { words: Schema.NullOr(WordsSchema), carried: Schema.Boolean },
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
      onChange: ({ words, carried }: Pointing) =>
        WordsPreviewMessage.Pointed({ words, carried }),
    },
  },
  restore: false,
}).make({
  init: () => ({ shown: null, onCard: false }),
  update: {
    // The card stands by the line of the words it tells of, as a scroll moves them too.
    Pointed: ($, { words, carried }) => {
      const { shown, onCard } = $.model;
      if (words)
        return shown && sameThreads(shown.threads, words.threads)
          ? $.evolve({ shown: words }).run(Command.interrupt(Wait))
          : $.evolve({ shown: null, onCard: false }).run(
              Wait.make({ ms: REST, then: WordsPreviewMessage.Rested() }),
            );
      if (!shown || onCard) return $.run(Command.interrupt(Wait));
      return carried
        ? $.evolve({ shown: null }).run(Command.interrupt(Wait))
        : $.run(Wait.make({ ms: LEAVE, then: WordsPreviewMessage.Left() }));
    },
    Rested: ($) => $.evolve({ shown: $.reads.words.words }),
    Left: ($) => $.evolve({ shown: null }),
    EnteredCard: ($) => $.evolve({ onCard: true }).run(Command.interrupt(Wait)),
    // The kit asks to close once the pointer has left the card, which it may have done
    // back onto the words.
    RequestedClose: ($, { leftCard }) =>
      leftCard && $.reads.words.words
        ? $.evolve({ onCard: false })
        : $.evolve({ shown: null, onCard: false }).run(Command.interrupt(Wait)),
  },
  subscriptions: ($) =>
    $.model.shown
      ? [pressAway(WordsPreviewMessage.RequestedClose({ leftCard: false }))]
      : [],
  view: (h, { shown }) =>
    contents(h, [
      shown &&
        dismissed(h, "words", WordsPreviewMessage.RequestedClose({ leftCard: false })),
      PreviewCard(h, {
        props: {
          sideOffset: TOOLTIP_GAP,
          positionMethod: "fixed",
          open: shown !== null,
          ...(shown && { anchor: shown.at }),
        },
        onEmit: {
          RequestedOpen: () => undefined,
          RequestedClose: ({ reason }) =>
            WordsPreviewMessage.RequestedClose({
              leftCard: reason === "trigger-hover",
            }),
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
    ]),
});
