/* What the modal dialogs the document's root draws for an opening share: About this page
   (panel/page-about.ts), the command reference (panel/page-keys/command-reference.ts),
   the Page Map (panel/page-map-dialog.ts) and the image viewer (records/media.ts).

   Each is a native modal `<dialog>`, which the browser holds modal while the view says
   so (Effect UI's `.modal`), and not the kit's `Dialog`, which stands as a manual
   popover: every engine leaves a popover outside an open modal inert, and these open
   over whatever the page shows, a page's own modal dialog included. Escape is a
   row of each dialog's own key scope on the dialog, which the modal's boundary leaves
   every other key to (dom/keyboard/key-reading.ts).

   A dialog closes by its view: an update marks it closing, and the draw that update
   causes shows it no longer modal. As that draw closes the dialog, the browser returns
   the user to where they stood as it opened, which every reader of where the user is
   hears as a return (dom/focus.js, `onLocationChange`). A Command the update issues
   hands the user on once that draw has committed (`handOn`), so a landing finds the page
   no longer inert. A dismissal hands them back to where the browser returned them, so
   the readers hear it once, across both draws; where that place has gone, the landing
   is the only one. A press whose act takes the user on lands them where the close puts
   them, and the act's own move follows, as a Page Map thread row's opening does.

   Every view that closes a layer lands the user this way: the update that handles the
   gesture issues the close's one landing, and a close drawn inside an outer close's
   draw issues none, so the outer landing wins. Code beside the view closes the margin's
   card, the comment box and the page modes. Such a close writes where it hands the user
   on (`Leaving`) into the record its owner keeps of what the layer stands for. The view
   hears only that the layer closed, from state it already reads, and issues the
   owner's Command (`leaveCommand`), which reads that record once the closing draw has
   committed. A landing's places are live nodes and its intent a function, so they stay
   in host code and out of every view's props, messages and Command args. The
   layer-returns lint holds a hand-back to `handOn`'s `land`, since lint can't tell a
   Command issued for the user's gesture from one issued for a reading or a mount
   (eslint.config.mjs).

   Each belongs to the place it opened on, and its opening records the history entry the
   user stood on (`placeHere`). A navigation that commits a move to another entry, as the
   browser's Back or a page's push of a fragment, ends the opening in its own task, and
   so does one made before the dialog's `keepPlace` Mount starts, as its search takes
   focus. The dialog closes, the platform returning the user to where they stood as it
   opened, and the opening ends, so nothing it offered runs on the place they left, and
   the navigation places them. The words in the dialog's search and their selection, read
   from the field as it closes, go to the ended opening, since the user didn't put them
   away, and the next opening starts with them.
   A write to the entry's own address (`replaceState`) or state (`updateCurrentEntry`), or
   a navigation the page cancels, leaves the opening standing. */
import {
  type Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { closeNativeLayer, handBack, letGo } from "../readings/let-go.js";
import { blurFocused, readCaret, type FocusDestination } from "../dom/focus-targets.js";
import { isLocationWithin } from "../dom/focus.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { clearSelection } from "../dom/native-selection.js";
import type { UserIntent } from "../dom/user-intent.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import { actionPress } from "../lib/controls.js";
import { contents } from "../lib/effect-helpers.js";
import { onPressOutside } from "../lib/press-outside.js";
import { CaretSchema, type Caret } from "../base/held-place.js";

export { CaretSchema };

/** The key of the history entry the user stands on. */
export const EntryPlaceSchema = Schema.NullOr(Schema.String);
type EntryPlace = typeof EntryPlaceSchema.Type;

export const placeHere = (): EntryPlace => window.navigation?.currentEntry?.key ?? null;

/** The event every modal dialog emits once its native `<dialog>` has closed. */
export const DialogEvents = UiSchema.TaggedEnum({ RequestedClose: {} });

/** Hand the user on from `layer`, which the update that issued this drew closed or away,
 *  read through `get`: once that draw has committed, let go of a field in it that still
 *  holds focus, since the browser's focus fixup comes later, and `land` them. A `null`
 *  layer is one whose drawing owner, another view, removed its nodes in that draw, so
 *  nothing is left to blur, as the margin's row does the reactions it stood in place of
 *  a cluster's choices (annotations/reactions.js). */
export const handOn = <L extends Element>(
  get: AtomRead,
  layer: Renderer.Ref<L> | null,
  land: () => unknown,
) =>
  Effect.gen(function* () {
    if (layer) {
      const refs = yield* Renderer.Refs;
      const shown = Option.getOrNull(yield* refs.lookup(layer));
      if (isLocationWithin(get, shown)) blurFocused();
      // Firefox leaves a collapsed selection beside the field that held focus. Removing
      // its layer moves that caret and resets where Tab starts, even after a landing
      // in the page. Release only a caret the layer will take away with it.
      const selection = getSelection();
      if (selection?.isCollapsed && shown?.contains(selection.anchorNode))
        clearSelection(selection);
    }
    land();
  });

/** Where a close made beside the view that draws a layer hands on the user the layer
 *  held, once the draw that took it away has committed: back to the first of `places`
 *  that takes focus, else onto the page (readings/let-go.js, `handBack`), or, where it
 *  names no place, onto the page beside `from` (`letGo`), while the gesture that closed
 *  it is still their latest (`intent`). `after` then puts back what the layer took, such
 *  as the words the user had selected. Host code alone holds one, in the record of what
 *  the layer stands for, where the close writes it and every write that stands the layer
 *  again writes `null`. */
export type Leaving = {
  readonly places: readonly (FocusDestination | null)[];
  readonly from: Element | null;
  readonly intent: UserIntent;
  readonly after?: (() => void) | null;
};

/** Makes the Command, named `name`, that hands on the user a layer held once a close
 *  made beside its view has taken it away. It lands them as the landing in the owner's
 *  record says (`owed`), from `layer` where the view still draws one (`handOn`). The
 *  view issues it from the update that hears the layer close, so it runs once that
 *  close's draw has committed; `handOn` itself waits for nothing. A user whom a newer
 *  gesture, or the close's own act, has placed stays where they were placed.
 *
 *  It reads the record and takes nothing from it, so it needs no consume step: only a
 *  close issues it, every write that stands the layer again records no landing, and a
 *  layer closes again only after it has stood again. What it reads is therefore either
 *  what the close it follows recorded or the `null` written when the layer last stood. */
export const leaveCommand = <L extends Element>(
  name: string,
  owed: () => Leaving | null,
  layer: Renderer.Ref<L> | null = null,
) =>
  Command.make(name, { args: {} }, () =>
    Effect.gen(function* () {
      const leaving = owed();
      if (leaving?.intent())
        yield* handOn(readAtom, layer, () => {
          if (leaving.places.length) handBack(...leaving.places);
          else letGo(leaving.from);
          leaving.after?.();
        });
      return Component.noop;
    }),
  );

/** Host-side handles for an opening of a modal dialog, keyed by its opening key, so
 *  live DOM elements and callbacks stay out of Effect UI Atoms, Models, Props and
 *  Command args (mirroring `Leaving`). */
export interface OpeningHandles<T> {
  readonly open: (value: T) => number;
  readonly get: (key: number) => T | undefined;
  readonly update: (key: number, f: (current: T) => T) => void;
  readonly clear: (key?: number) => void;
}

export function openingHandles<T>(): OpeningHandles<T> {
  let next = 0;
  const entries = new Map<number, T>();
  return {
    open(value) {
      const key = ++next;
      entries.clear();
      entries.set(key, value);
      return key;
    },
    get: (key) => entries.get(key),
    update(key, f) {
      const current = entries.get(key);
      if (current !== undefined) entries.set(key, f(current));
    },
    clear(key) {
      if (key === undefined) entries.clear();
      else entries.delete(key);
    },
  };
}

/** The words a dialog's search held as a move ended its opening, with their selection. */
type HeldWords = { readonly query: string; readonly caret: Caret | null };

/** A Mount, named `name`, placed on a modal `<dialog>` that ends the opening keyed
 *  `key` of `opening` once a committed move takes the user off the place it opened on
 *  (`place`, defaulting to `opening.place`): it closes the `<dialog>` and sets the
 *  opening to what `end` makes of it and the words in its `search` (defaulting to
 *  `null`). It also cancels the `<dialog>` at the click of a press outside it
 *  (lib/press-outside.js), and clears `handles` for `key` when the dialog unmounts. */
export const keepPlace = <
  O extends { readonly key: number; readonly place?: EntryPlace },
>(
  name: string,
  opening: Atom.Writable<O | null>,
  {
    search,
    place = (current) => current.place,
    end = () => null,
    handles,
  }: {
    readonly search?: Renderer.Ref<HTMLInputElement>;
    readonly place?: (current: O) => EntryPlace | undefined;
    readonly end?: (current: O, words: HeldWords) => O | null;
    readonly handles?: Pick<OpeningHandles<never>, "clear">;
  } = {},
) =>
  Mount.make(
    name,
    { args: { key: Schema.Number } },
    (dialog: HTMLDialogElement, { key }: { key: number }) =>
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        const field = search
          ? Option.getOrNull(yield* (yield* Renderer.Refs).lookup(search))
          : null;
        const current = registry.get(opening);
        const at = current?.key === key ? place(current) : null;
        const { navigation } = window;
        const left = () => {
          if (!at || at === placeHere()) return;
          navigation.removeEventListener("currententrychange", left);
          const words = { query: field?.value ?? "", caret: readCaret(field) };
          closeNativeLayer(dialog);
          registry.update(opening, (now) => (now?.key !== key ? now : end(now, words)));
        };
        navigation?.addEventListener("currententrychange", left);
        // A press outside puts the dialog away as Escape does, through its `cancel`.
        onPressOutside(
          dialog,
          () => dialog.dispatchEvent(new Event("cancel", { cancelable: true })),
          yield* Effect.abortSignal,
        );
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            navigation?.removeEventListener("currententrychange", left);
            handles?.clear(key);
          }),
        );
        left();
        return Component.noop;
      }),
  );

/** The native modal `<dialog>` shell shared by Leaf's chrome dialogs: their one look
 *  (`lf-dialog`, chrome.css) unless it `fills` the window, `aria-label`, key scope,
 *  `.modal(open)`, intercepted `cancel`, `close`, and `keepPlace` mounted directly on the
 *  `<dialog>`. Returns the element builder so callers chain dialog-specific attributes
 *  and `.children(...)`. */
export function modalDialog<Msg, R = never>(
  h: Html.H<Msg>,
  {
    ref,
    className,
    fills = false,
    label,
    scope,
    open,
    onCancel,
    onClose,
    place,
  }: {
    readonly ref: Renderer.Ref<HTMLDialogElement>;
    readonly className: string;
    readonly fills?: boolean;
    readonly label: string;
    readonly scope: string;
    readonly open: boolean;
    readonly onCancel: Msg;
    readonly onClose: Msg;
    readonly place: Mount.Issued<Component.Noop, R, HTMLDialogElement>;
  },
) {
  return h.dialog
    .ref(ref)
    .class(`lf-ui ${fills ? "" : "lf-dialog "}${className}`)
    .attr("aria-label", label)
    .attr(KEY_SCOPE, scope)
    .modal(open)
    .on("cancel", onCancel, { preventDefault: "always" })
    .on("close", onClose)
    .onMount(place);
}

/** A dialog's head: its `name`, then its Close, which `close` gives a ref and a press. */
export const dialogHead = <Msg>(
  h: Html.H<Msg>,
  name: string,
  close: Parameters<typeof actionPress<Msg>>[5],
) =>
  h.div
    .class("lf-dialog-head")
    .children(
      h.strong.class("lf-dialog-title").children(name),
      actionPress(
        h,
        "symbol",
        "",
        `Close ${name}`,
        { key: "close", action: "close" },
        close,
      ),
    );

const SlotMessage = UiSchema.TaggedEnum({
  Closed: { key: Schema.Number },
});

/** Hosts a modal dialog's opening atom in `ChromeRoot`: draws one keyed instance of
 *  `Dialog` for each standing opening (`!opening.ended`) and clears the atom when that
 *  instance emits `DialogEvents.RequestedClose`, leaving a newer or navigation-ended
 *  opening untouched. */
export function dialogSlot<
  O extends { readonly key: number; readonly ended?: boolean },
  R,
>(
  name: string,
  opening: Atom.Writable<O | null>,
  Dialog: Component.Mountable<{ readonly opening: O }, typeof DialogEvents.Type, R>,
) {
  const Opening = UiAtom.share(opening, { name });
  return Html.component({
    name,
    model: Schema.Null,
    message: SlotMessage,
    reads: { opening: Opening },
  }).make({
    init: () => null,
    update: {
      Closed: ($, { key }) =>
        $.reads.opening?.key === key && !$.reads.opening.ended
          ? $.run(Opening.set(null))
          : $.model,
    },
    view: (h) => {
      const current = h.reads.opening;
      return current && !current.ended
        ? Dialog(h, {
            key: String(current.key),
            props: { opening: current },
            onEmit: {
              RequestedClose: () => SlotMessage.Closed({ key: current.key }),
            },
          })
        : contents(h, []);
    },
  });
}
