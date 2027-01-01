/* The page's views, opened from About this page: one large dialog, whose view loads as
 * the user opens it, so a page nobody inspects pays nothing. A view that sends the user
 * to a place on the page emits `Left`, which closes the dialog, and issues the travel
 * itself. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { readAtom } from "../../base/state-atom.js";
import type { KeyScope } from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { contents, noop } from "../../lib/effect-helpers.js";
import { returnFocus } from "../../readings/focus-return.js";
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

const PageTime = Component.lazy("PageTime", () =>
  import("./time.js").then((module) => module.PageTime),
);

const OpeningSchema = Schema.Struct({ key: Schema.Number, place: EntryPlaceSchema });
const viewsOpening = Atom.make<typeof OpeningSchema.Type | null>(null).pipe(
  Atom.keepAlive,
);
// Where dismissal hands the user back to: a live node, so it stays out of the opening.
const viewsReturn = Atom.make<Element | null>(null).pipe(Atom.keepAlive);

/** Opens the page's views, handing the user back to `returnTo` as they close. */
export const openPageViews = (returnTo: Element | null) => {
  documentRuntime.registry.set(viewsReturn, returnTo);
  documentRuntime.registry.update(viewsOpening, (current) => ({
    key: (current?.key ?? 0) + 1,
    place: placeHere(),
  }));
};

const VIEWS_SCOPE: KeyScope = {
  scope: "page-views",
  title: "In Time",
  stands: "around",
  rows: [
    {
      command: "page-views.close",
      title: "close Time",
      keys: ["Escape"],
      does: "runs",
    },
  ],
};

const ViewsMessage = UiSchema.TaggedEnum({ Dismissed: {}, Closed: {} });
const DialogRef = Html.ref("PageViews.dialog", "dialog");
const CloseRef = Html.ref("PageViews.close", "button");
const KeepPlace = keepPlace("PageViews.place", viewsOpening);
const Dismiss = Command.make("PageViews.dismiss", { args: {} }, () =>
  handOn(readAtom, DialogRef, () => returnFocus(readAtom(viewsReturn))).pipe(
    Effect.as(Component.noop),
  ),
);

const PageViews = Html.component({
  name: "PageViews",
  props: Schema.Struct({ opening: OpeningSchema }),
  model: Schema.Struct({ closing: Schema.Boolean }),
  message: ViewsMessage,
  events: DialogEvents,
}).make({
  init: ($) => $.set({ closing: false }).run(HtmlCommand.focus(CloseRef, noop)),
  update: {
    Dismissed: ($) =>
      $.model.closing ? $.model : $.set({ closing: true }).run(Dismiss.make({})),
    Closed: ($) => $.emit(DialogEvents.RequestedClose()),
  },
  view: (h, { closing }) =>
    modalDialog(h, {
      ref: DialogRef,
      className: "lf-page-views",
      label: "Time",
      scope: VIEWS_SCOPE.scope,
      open: !closing,
      onCancel: ViewsMessage.Dismissed(),
      onClose: ViewsMessage.Closed(),
      place: KeepPlace({ key: h.props.opening.key }),
    }).children(
      KeyScopeRows(h, {
        key: "keys",
        props: { scope: VIEWS_SCOPE },
        onEmit: { Pressed: () => ViewsMessage.Dismissed() },
      }),
      dialogHead(h, "Time", (press) =>
        press.ref(CloseRef).on("click", ViewsMessage.Dismissed()),
      ),
      h.div.class("lf-page-views-stage").children(
        PageTime(h, {
          props: {},
          onEmit: { Left: () => ViewsMessage.Dismissed() },
          fallback: (result) =>
            contents(h, result._tag === "Failure" ? ["This view could not load."] : []),
        }),
      ),
    ),
});

export const PageViewsDialog = dialogSlot("PageViewsOpening", viewsOpening, PageViews);
