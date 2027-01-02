/* The window that holds the views of the page as a whole: one large dialog, opened from
 * About this page, which shows one view at a time and has a tab for each.
 *
 * `VIEWS` lists them, and adding one takes its entry there alone: About this page offers
 * each by its label, and the window gives each its tab. A view is a component in a module
 * of its own here, with no props, which loads as the user first opens it, so a page nobody
 * inspects loads none. It fills the window's stage, and scrolls inside itself. To
 * send the user to a thread or a place on the page it emits `Left`, and the window closes
 * and takes them there. What the page's past revisions said is `historyAtom`, and what
 * happened around them `pageLogAtom` (page-history.ts), which the views share.
 *
 * A view stays as the user left it, its model and its scroll, until the window closes: one
 * they have opened is kept drawn and hidden while another shows. So a view hears its box
 * shrink to nothing, and one that runs, as a playhead does, stops while it is hidden.
 *
 * Only the page's own server can read its history back, so a page published on leaf.page,
 * exported to a file or framed as a sample has no views (`VIEWS_STAND`). */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Schema,
  Tabs,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { inSample } from "../../base/sample-port.js";
import type { AtomRead } from "../../base/state-atom.js";
import type { KeyScope } from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { buttonAttributes } from "../../lib/controls.js";
import { contents, noop, objectRef } from "../../lib/effect-helpers.js";
import { type Recording, recorderAtom } from "../../host/recorder.js";
import { returnFocus } from "../../readings/focus-return.js";
import { AnchorTravel } from "../../records/app-services.js";
import {
  DialogEvents,
  EntryPlaceSchema,
  dialogHead,
  dialogSlot,
  handOn,
  keepPlace,
  modalDialog,
  placeHere,
} from "../../records/dialog-opening.js";
import { readDocumentConfig } from "../../state/context.js";
import {
  InteractionLog,
  type InteractionLogService,
} from "../../transport/interaction-log.js";
import {
  ServerClient,
  type ServerClientService,
} from "../../transport/server-client.js";

const ElementRefSchema = objectRef<Element>();
/** Where a view sends the user: an element on the page, or a thread by the id of one of
 *  its messages. */
export const Destination = Schema.Union([Schema.String, ElementRefSchema]);
/** What a view tells the window. */
export const ViewEvents = UiSchema.TaggedEnum({ Left: { to: Destination } });

export const VIEWS = [
  {
    key: "place",
    label: "Place",
    View: Component.lazy("PagePlace", () =>
      import("./place.js").then(({ PagePlace }) => PagePlace),
    ),
  },
  {
    key: "time",
    label: "Time",
    View: Component.lazy("PageTime", () =>
      import("./time.js").then(({ PageTime }) => PageTime),
    ),
  },
  {
    key: "life",
    label: "Life",
    View: Component.lazy("PageLife", () =>
      import("./life.js").then(({ PageLifeView }) => PageLifeView),
    ),
  },
  {
    key: "unseen",
    label: "Unseen",
    View: Component.lazy("PageUnseen", () =>
      import("./unseen.js").then(({ PageUnseen }) => PageUnseen),
    ),
  },
  {
    key: "playback",
    label: "Playback",
    View: Component.lazy("PagePlayback", () =>
      import("./playback.js").then(({ PagePlayback }) => PagePlayback),
    ),
  },
] as const;

const { delivery } = readDocumentConfig();
/** Whether this document has a page server of its own to read its history from. */
export const VIEWS_STAND = Boolean(delivery.runtime) && !delivery.release && !inSample;

const OpeningSchema = Schema.Struct({
  key: Schema.Number,
  view: Schema.String,
  returnTo: Schema.NullOr(ElementRefSchema),
  place: EntryPlaceSchema,
  /** The last half minute as the window opened, which a view opened later still plays. */
  recording: Schema.NullOr(objectRef<Recording>()),
});
type Opening = typeof OpeningSchema.Type;
const viewsOpening = Atom.make<Opening | null>(null).pipe(Atom.keepAlive);

/** Opens the window at `view`, a key of `VIEWS`. Leaving it puts the user back on
 *  `returnTo`. */
export const openPageView = (view: string, returnTo: Element | null) =>
  documentRuntime.registry.update(viewsOpening, (current) => ({
    key: (current?.key ?? 0) + 1,
    view,
    returnTo,
    place: placeHere(),
    recording: documentRuntime.registry.get(recorderAtom)?.() ?? null,
  }));
export const recordingAtom = Atom.map(
  viewsOpening,
  (opening) => opening?.recording ?? null,
);

const VIEWS_SCOPE: KeyScope = {
  scope: "page-views",
  title: "In the page’s views",
  stands: "around",
  rows: [
    {
      command: "page-views.close",
      title: "close the page’s views",
      keys: ["Escape"],
      does: "runs",
    },
  ],
};

const ViewsMessage = UiSchema.TaggedEnum({
  /** `to` is null where the user goes back to where they were. */
  Dismissed: { to: Schema.NullOr(Destination) },
  Closed: {},
  Turned: { view: Schema.String },
});
const DialogRef = Html.ref("PageViews.dialog", "dialog");
const CloseRef = Html.ref("PageViews.close", "button");
const KeepPlace = keepPlace("PageViews.place", viewsOpening);
class Dismiss extends Command.Service<Dismiss>()("PageViews.dismiss", {
  args: {
    returnTo: Schema.NullOr(ElementRefSchema),
    to: Schema.NullOr(Destination),
  },
}) {}

/** The tab's interaction log, which a view that reads the page's trace sends first. */
export const interactionLogAtom = Atom.make<InteractionLogService | null>(null).pipe(
  Atom.keepAlive,
);
/** The page's server, which the views' atoms ask, each as it is first read. */
export const pageServerAtom = Atom.make<ServerClientService | null>(null).pipe(
  Atom.keepAlive,
);

export const pageViewsLayer = Dismiss.toLayer(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const { arrive, openPageThread } = yield* AnchorTravel;
    registry.set(pageServerAtom, yield* ServerClient);
    registry.set(interactionLogAtom, yield* InteractionLog);
    const read: AtomRead = (atom) => registry.get(atom);
    return ({ returnTo, to }) =>
      handOn(read, DialogRef, () => {
        returnFocus(returnTo);
        if (to === null) return;
        const intent = retainUserIntent();
        void (typeof to === "string"
          ? openPageThread(to, { intent })
          : arrive(() => ({ where: to, focus: to, scroll: [{ at: to }] }), { intent }));
      });
  }),
);

const PageViews = Html.component({
  name: "PageViews",
  props: Schema.Struct({ opening: OpeningSchema }),
  model: Schema.Struct({
    closing: Schema.Boolean,
    view: Schema.String,
    /** The views opened so far. */
    opened: Schema.Array(Schema.String),
  }),
  message: ViewsMessage,
  events: DialogEvents,
}).make({
  init: ($) =>
    $.set({
      closing: false,
      view: $.props.opening.view,
      opened: [$.props.opening.view],
    }).run(HtmlCommand.focus(CloseRef, noop)),
  update: {
    Dismissed: ($, { to }) =>
      $.model.closing
        ? $.model
        : $.evolve({ closing: true }).run(
            Dismiss.make({ returnTo: $.props.opening.returnTo, to }),
          ),
    Closed: ($) => $.emit(DialogEvents.RequestedClose()),
    Turned: ($, { view }) =>
      $.evolve({ view, opened: [...new Set([...$.model.opened, view])] }),
  },
  view: (h, { closing, view, opened }) =>
    modalDialog(h, {
      ref: DialogRef,
      className: "lf-page-views",
      label: "This page",
      scope: VIEWS_SCOPE.scope,
      open: !closing,
      onCancel: ViewsMessage.Dismissed({ to: null }),
      onClose: ViewsMessage.Closed(),
      place: KeepPlace({ key: h.props.opening.key }),
    }).children(
      KeyScopeRows(h, {
        key: "keys",
        props: { scope: VIEWS_SCOPE },
        onEmit: { Pressed: () => ViewsMessage.Dismissed({ to: null }) },
      }),
      dialogHead(h, "This page", (press) =>
        press.ref(CloseRef).on("click", ViewsMessage.Dismissed({ to: null })),
      ),
      Tabs(h, {
        key: "views",
        props: {
          value: view,
          tabs: VIEWS.map(({ key }) => ({
            value: key,
            keepMounted: opened.includes(key),
          })),
          activateOnFocus: true,
        },
        onEmit: { Selected: ({ value }) => ViewsMessage.Turned({ view: value }) },
        view: (tabs) =>
          tabs.root(h.div.class("lf-page-views-body")).children(
            tabs
              .list(h.div.class("lf-radio-group lf-page-views-tabs"))
              .attr("aria-label", "Views")
              .children(
                VIEWS.map(({ key, label }) =>
                  tabs
                    .tab({
                      element: h.button.attrs(buttonAttributes("word")),
                      value: key,
                    })
                    .key(key)
                    .children(label),
                ),
              ),
            VIEWS.map(({ key, View }) =>
              tabs
                .panel({ element: h.div.class("lf-page-views-stage"), value: key })
                ?.key(`view:${key}`)
                // What it holds takes the keys.
                .attr("tabindex", undefined)
                .children(
                  View(h, {
                    props: {},
                    onEmit: { Left: ({ to }) => ViewsMessage.Dismissed({ to }) },
                    fallback: ({ _tag }) =>
                      contents(
                        h,
                        _tag === "Failure" ? ["This view could not load."] : [],
                      ),
                  }),
                ),
            ),
          ),
      }),
    ),
});

export const PageViewsDialog = dialogSlot("PageViewsOpening", viewsOpening, PageViews);
