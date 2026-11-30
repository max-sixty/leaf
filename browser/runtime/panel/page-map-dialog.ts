/* The complete searchable Page Map dialog.

   The neutral annotation inventory supplies current target entries and live activation.
   The dialog is a list with a search above it, drawn by one Effect UI component
   (`PageMap`) that the owner mounts into the native dialog it keeps
   (readings/effect-root.ts), and which draws everything inside it: the head with Close,
   the search, the groups and their rows, and the line standing in their place. The
   component's props are what the owner derives from the entries; its Model is what the
   user types into the search. It filters the groups as the user types and keys each
   group and row by its entry, so a state refresh keeps the nodes it doesn't change and
   neither cancels a held pointer nor moves focus. It tells the owner of a row pressed or
   Close with its events, and the owner acts on the inventory and the contributions.
   Compact clusters use this same complete dialog for overflow.

   Where the user goes as the map opens and as they step from the search into the rows
   is the component's to say, with `HtmlCommand` on its refs, which runs once the draw
   the same message caused has committed. A refresh the entries start while the map
   stands is the owner's draw, so the owner holds the row the user is on, and their
   reading place in the list, around it, and lets go once that draw has committed
   (`afterDraw`). The view draws outside the tracking of the paint that refreshes the
   map, so what the owner gives it is read there, a thread's heading included, and a
   contributed control's host attributes, command scope and receipts, which the
   contribution owner's writers (features/contribution-controls.js) write as they do on
   the margin's retained controls, are written from each row's Mount, in an effect that
   follows what they read.

   A native dialog delivers `close` after it has hidden the dialog, a task later. A close
   overtaken by a reopen therefore leaves the new opening's target and focus route intact.
   Every way out declares its landing as it closes the dialog:
   cancellation by Escape or Close hands the user back to the opening focus, or
   their reading position when there was none. Record actions navigate separately.
   The `close` event places nothing.

   Up and Down walk its rows, Down or Enter in the search enters the list at the first
   match, and a row's Enter is its own press. A finger opens the map on its first row
   rather than in the search, since focusing the search raises a soft keyboard over the
   list the finger came to tap; that row is read from the groups before they are drawn,
   so where a package's styles hide it, the finger lands on Close. A disclosure's deferred child arrival yields to newer
   input while its revealed choices stay available.

   The map's draws land a microtask after the call that starts them, so a contributor
   that hands the user on to an entry the map hasn't drawn yet, through its activation's
   `focus(key)` on the map's surface, finds no control there (features/contributions.js,
   `arrive`): no contributor in the tree does, and a disclosure's revealed entries are
   the map's own to reach, a frame later.

   Boot supplies the inventory and current annotation focus capabilities. Its
   mount attaches the dialog, mounts the component and binds controls; importing the
   module does not install application callbacks or activate the map. Importing it does
   load Effect UI, so every page loads it as it boots. */

import {
  Cause,
  Component,
  Effect,
  Equal,
  Html,
  HtmlCommand,
  Mount,
  Queue,
  Schema,
  Scope,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { closeNativeLayer, showNativeLayer } from "../dom/keyboard/layer-stack.js";
import { registerReadingRegion } from "../readings/reading-regions.js";
import { holdUserPlace } from "../readings/user-place.js";
import { nextRender } from "../lib/frame-pass.js";
import { blockAt, says } from "../readings/passages.js";
import {
  closeLayer,
  focusDestination,
  focused,
  handBack,
  holdFocus,
  openLayer,
  openerOf,
} from "../dom/focus.js";
import { iconAttributes, iconMarkup } from "../lib/icon-paths.js";
import { keys, paintKeys, paintKeysWithin } from "../dom/keyboard/scopes.js";
import { coarsePointer } from "../base/pointer.js";
import { rowWalk } from "../records/walk-position.js";
import { asSearchField } from "../dom/control-labels.js";
import { searchFieldMarks } from "../lib/controls.js";
import { actionPress, pressAttributes } from "../lib/controls.js";
import { retainUserIntent } from "../dom/user-intent.js";
import {
  PAGE_CONTROL_RANK,
  pageControlsChanged,
  registerPageControl,
} from "../base/page-controls.js";
import {
  clearContributionControls,
  contributionControl,
  presentContributionHost,
  presentContributionReceipts,
  trackContributionControl,
} from "../features/contribution-controls.js";
import { railStands } from "../readings/content-layout.js";
import { afterDraw, mountRoot } from "../readings/effect-root.js";
import type { Renderer } from "@effect/ui";
import { effect as watch } from "/vendor/signals-core.js";

import { contributionItemKey, KINDS } from "../base/contribution-model.js";
import { marginMapGroups } from "../features/margin-map-model.js";
import { loadDraft } from "../records/drafts.js";
import { excerptWords } from "../lib/words.js";
import { threadHeadingNodes, threadHeadingWords } from "../records/thread/messages.js";
import { isHTML } from "../lib/shadow-tree.js";
import { voicedNodes, wordsText } from "../base/voice.js";
import type {
  AnnotationItem as Item,
  InventoryEntry as Entry,
  createAnnotationInventory,
} from "../features/annotation-inventory.js";
import type {
  ContributionOffer as Offer,
  ContributionSource,
} from "../features/contributions.js";

type Group = ReturnType<typeof marginMapGroups<Offer>>[number];
type Action = Group["actions"][number];
type ControlAction = Extract<Action, { kind: "control" }>;
type ItemAction = Extract<Action, { kind: "item" }>;
type Heading = ReturnType<typeof threadHeadingWords>;
type Headings = ReadonlyMap<string, Heading>;

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

// What the owner derives, which no one decodes, so each Schema checks only its shape.
const GroupsSchema = Schema.declare<readonly Group[]>(
  (value): value is readonly Group[] => Array.isArray(value),
);
const ActionSchema = Schema.declare<Action>(
  (value): value is Action => typeof value === "object" && value !== null,
);
const HeadingsSchema = Schema.declare<Headings>(
  (value): value is Headings => value instanceof Map,
);
// Mount args compared as themselves: Effect UI compares args that differ by reference
// with `Equal.equals`, which would walk an entry's records and the elements they hold.
const itself = <T>(schema: Schema.declare<T>) =>
  schema.annotate({ toEquivalence: () => (a: T, b: T) => a === b });

const PageMapProps = Schema.Struct({
  // The groups `marginMapGroups` derives, compared as themselves, and what each
  // thread's row names it, by the row's key (`deriveSheet`).
  groups: GroupsSchema,
  headings: HeadingsSchema,
  // Whether the map has entries, open or not, which its search's keys read.
  hasEntries: Schema.Boolean,
});
const PageMapModel = Schema.Struct({ query: Schema.String });

const PageMapMessage = UiSchema.TaggedEnum({
  // The owner opened the map, or opened it again on another entry while it stood. A
  // fresh opening empties the search; `group` is the entry's group to bring into
  // view, and `row` the row to put the user on, else the first row for a finger and
  // the search for anyone else.
  Opened: {
    fresh: Schema.Boolean,
    group: Schema.NullOr(Schema.String),
    row: Schema.NullOr(Schema.String),
    coarse: Schema.Boolean,
  },
  Searched: { query: Schema.String },
  // Down or Enter in the search, on the first row it shows.
  SteppedIntoRows: { key: Schema.String },
  OpenedFirst: { key: Schema.String },
  Pressed: { key: Schema.String, keyboard: Schema.Boolean },
  PressedClose: {},
});

const PageMapEvent = UiSchema.TaggedEnum({
  Pressed: { key: Schema.String, keyboard: Schema.Boolean },
  Closed: {},
});
type PageMapEventType = (typeof PageMapEvent)["Type"];
// The component's message, and the builder a view function draws with.
type Msg = (typeof PageMapMessage)["Type"];
type H = Html.H<Msg>;

// A row's ref, a button's or a status's, by its key; both name one ref.
const RowRef = Html.ref("PageMap.row", "button");
const StatusRef = Html.ref("PageMap.row", "span");
const GroupRef = Html.ref("PageMap.group", "section");
const SearchRef = Html.ref("PageMap.search", "wa-input");
const WaInput = Html.customElement({ tag: "wa-input" });
const CloseRef = Html.ref("PageMap.close", "button");

const SEARCH = searchFieldMarks("lf-page-map-search", {
  name: "page-map-search",
  label: "Find an action, status or location in Page Map",
  placeholder: "Find an action, status or location…",
});

const needle = (query: string) => query.trim().toLocaleLowerCase();
const shows = (group: Group, query: string) => !query || group.search.includes(query);
// The rows a walk or the search's keys can land on: every pressable entry the search
// and the page's styles leave shown, as the list draws them. A status is words beside
// the rows, not a stop among them.
const shownRows = (list: ParentNode | null | undefined) =>
  [...(list?.querySelectorAll("button.lf-page-map-action") ?? [])]
    .filter((row): row is HTMLButtonElement => isHTML(row, "button"))
    .filter((row) => row.checkVisibility());
// The first of them in a fresh opening, read from the groups before they are drawn.
const pressable = (action: Action) =>
  action.kind === "item" || action.record.behavior !== "status";
const firstRow = (groups: readonly Group[]) =>
  groups.find((group) => group.actions.some(pressable))?.actions.find(pressable)?.key ??
  null;

const noop = () => Component.noop;

// Each row's host attributes, scope and receipts, as the contribution owner writes
// them on every control it presents, before the draw that made the row commits, so
// focus that draw places finds them standing. The writers read the page's state, such
// as the agent's name a receipt says, and the draw runs outside the tracking of the
// paint that gave the view its rows, so each row's writers follow what they read.
const PresentRow = Mount.make(
  "PageMap.row",
  {
    args: { action: itself(ActionSchema), related: Schema.Array(Schema.String) },
    beforeCommit: true,
  },
  (
    control: HTMLElement,
    _args: unknown,
    changes: Stream.Stream<{ action: Action; related: readonly string[] }>,
  ) => {
    let stop = () => {};
    return Stream.runForEach(changes, ({ action, related }) =>
      Effect.sync(() => {
        stop();
        stop = watch(() => presentRow(control, action, related));
      }),
    ).pipe(Effect.ensuring(Effect.sync(() => stop())), Effect.as(Component.noop));
  },
);

function presentRow(control: HTMLElement, action: Action, related: readonly string[]) {
  if (action.kind === "control") {
    const { offered, record } = action;
    presentContributionHost(control, record, {
      accessibleLabel: [record.accessibleLabel, wordsText(record.context ?? "")]
        .filter(Boolean)
        .join(", "),
      relatedControlIds: related,
    });
    trackContributionControl(offered.source(), "map", record.key, control);
  }
  presentContributionReceipts(control, action.receipt, action.awaitsUser);
}

// The search: Leaf's search field (`asSearchField`), whose words reach the Model as
// the user types, and its own keys, declared on the editor inside it so they stand
// before its typing, which keeps Down and Enter as caret and form keys that do nothing
// in a one-line box. Escape stays the dialog's. Each key reads the rows the list shows
// as it is pressed, the list being the search's sibling.
const SearchField = Mount.makeStream(
  "PageMap.search",
  { args: { hasEntries: Schema.Boolean } },
  (
    field: HTMLElementTagNameMap["wa-input"],
    args: { hasEntries: boolean },
    changes: Stream.Stream<{ hasEntries: boolean }>,
  ) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        let latest = args;
        asSearchField(field, SEARCH);
        const typed = () =>
          Queue.offerUnsafe(
            queue,
            PageMapMessage.Searched({ query: field.value ?? "" }),
          );
        field.addEventListener("input", typed);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => field.removeEventListener("input", typed)),
        );
        yield* Effect.forkScoped(
          Stream.runForEach(changes, (next) =>
            Effect.sync(() => {
              latest = next;
            }),
          ),
        );
        yield* Effect.promise(() => field.updateComplete);
        const first = () =>
          shownRows(field.parentElement?.querySelector(".lf-page-map-list"))[0];
        const onFirst = (message: (fields: { key: string }) => Msg) => () => {
          const key = first()?.dataset.lfMapKey;
          if (key !== undefined) Queue.offerUnsafe(queue, message({ key }));
        };
        keys(
          field.input,
          "In the Page Map's search",
          [
            {
              id: "map.search.enter",
              keys: ["ArrowDown"],
              title: "to the entries",
              when: () => Boolean(first()),
              run: onFirst(PageMapMessage.SteppedIntoRows),
            },
            {
              id: "map.search.open",
              keys: ["Enter"],
              title: "open first",
              when: () => Boolean(first()),
              run: onFirst(PageMapMessage.OpenedFirst),
            },
          ],
          () => latest.hasEntries,
        );
      }),
    ),
);

// The keys of the dialog, its search and its rows read the rows each draw leaves, so
// each draw marks them to be read again on the next frame.
const Repaint = Mount.make(
  "PageMap.repaint",
  {
    args: {
      groups: itself(GroupsSchema),
      query: Schema.String,
      hasEntries: Schema.Boolean,
    },
  },
  (body: HTMLElement, _args: unknown, changes: Stream.Stream<unknown>) =>
    Stream.runForEach(changes, () =>
      Effect.sync(() => paintKeysWithin(body.parentNode ?? body)),
    ).pipe(Effect.as(Component.noop)),
);

const pressed = (key: string) => (press: { pointerType: string }) =>
  // A press no pointer made, a key's or a script's, as the search's Enter makes.
  PageMapMessage.Pressed({ key, keyboard: press.pointerType === "" });

// A row's kind leads it, its name follows, and what it says of its state, such as
// whose turn a thread is, ends it, where Threads says the same. A thread's row names
// it as Threads does (`threadHeading`).
const rowFace = (h: H, action: Action, heading: Heading | undefined) => [
  h.span
    .class("lf-row-lead")
    .children(
      action.icon
        ? h.svg
            .attrs(iconAttributes(action.icon, "lf-margin-kind"))
            .prop("innerHTML", iconMarkup(action.icon))
        : h.span.class("lf-margin-kind").children(action.glyph),
    ),
  h.span
    .class("lf-page-map-action-label-word lf-row-main")
    .children(
      ...(heading
        ? threadHeadingNodes(h, heading)
        : voicedNodes(
            h,
            (action.kind === "item" ? action.visibleWords : undefined) ??
              action.visibleLabel,
          )),
    ),
  action.context
    ? h.span
        .class("lf-page-map-action-context lf-row-end")
        .children(...voicedNodes(h, action.context))
    : null,
];

const itemRow = (h: H, action: ItemAction, heading: Heading | undefined) =>
  h.button
    .key(action.key)
    .ref(RowRef.at(action.key))
    .attrs(pressAttributes("row", "lf-page-map-action"))
    .attr("data-lf-map-key", action.key)
    .attr("data-lf-map-item", action.item.id)
    .attr(
      "aria-label",
      [action.label, wordsText(action.context ?? "")].filter(Boolean).join(", "),
    )
    .on("click", pressed(action.key))
    .onMount(PresentRow({ action, related: [] }))
    .children(...rowFace(h, action, heading));

// The ids of the controls a disclosure owns, which its `aria-controls` names.
const relatedControlIds = (action: ControlAction, actions: readonly Action[]) => {
  if (action.record.relation?.kind !== "entries") return [];
  const related = new Set(action.record.relation.keys);
  return actions.flatMap((candidate) =>
    candidate.kind === "control" &&
    candidate.offered === action.offered &&
    related.has(candidate.record.key)
      ? [candidate.id]
      : [],
  );
};

const controlRow = (h: H, action: ControlAction, actions: readonly Action[]) => {
  const marks = {
    id: action.id,
    "data-lf-map-key": action.key,
    "data-lf-map-margin-entry": action.key,
  };
  const present = PresentRow({ action, related: relatedControlIds(action, actions) });
  const face = rowFace(h, action, undefined);
  return action.record.behavior === "status"
    ? h.span
        .key(action.key)
        .ref(StatusRef.at(action.key))
        .class("lf-page-map-action lf-row-plain")
        .attrs(marks)
        .onMount(present)
        .children(...face)
    : h.button
        .key(action.key)
        .ref(RowRef.at(action.key))
        .attrs(pressAttributes("row", "lf-page-map-action"))
        .attrs(marks)
        .on("click", pressed(action.key))
        .onMount(present)
        .children(...face);
};

// A group's rows depend on the group and the headings alone, which `deriveSheet`
// replaces only when the entries change, so a search keystroke updates each section's
// `hidden` and leaves its rows alone.
const groupRows = (h: H, group: Group, headings: Headings) =>
  h.div
    .class("lf-page-map-actions lf-rows")
    .children(
      ...group.actions.map((action) =>
        action.kind === "item"
          ? itemRow(h, action, headings.get(action.key))
          : controlRow(h, action, group.actions),
      ),
    );

// A group's band cuts its location's name where the band ends (controls.css,
// `.lf-rows-group`), in a part with no space around it, so the heading reads as the
// name alone.
const groupView = (h: H, group: Group, headings: Headings, query: string) =>
  h.section
    .key(group.key)
    .ref(GroupRef.at(group.key))
    .class("lf-page-map-group lf-rows-group")
    .attr("data-lf-map-group", group.key)
    .attr("hidden", shows(group, query) ? undefined : "")
    .children(
      h.h3
        .class("lf-rows-head")
        .children(h.span.class("lf-row-main").children(group.entry.title)),
      h.lazy(groupRows, group, headings),
    );

const searchView = (h: H, value: string, hasEntries: boolean) =>
  WaInput(h)
    .ref(SearchRef)
    .attrs(SEARCH.attributes)
    .prop("value", value)
    .onMount(SearchField({ hasEntries }));

export const PageMap = Html.component({
  name: "PageMap",
  props: PageMapProps,
  model: PageMapModel,
  message: PageMapMessage,
  events: PageMapEvent,
}).make({
  init: () => ({ query: "" }),
  update: {
    Opened: ($, { fresh, group, row, coarse }) => {
      let step = fresh ? $.evolve({ query: "" }) : $;
      // A finger's opening, the search emptied, lands on the first row.
      const to = row ?? (coarse && fresh ? firstRow($.props.groups) : null);
      // At once, as the reveal within the list did, so focus lands on a row in view.
      if (group)
        step = step.run(
          HtmlCommand.scrollIntoView(GroupRef.at(group), noop, {
            block: "nearest",
            behavior: "instant",
          }),
        );
      return step.run(
        to
          ? HtmlCommand.focus(RowRef.at(to), noop)
          : coarse
            ? HtmlCommand.focus(CloseRef, noop)
            : HtmlCommand.focus(SearchRef, noop),
      );
    },
    Searched: ($, { query }) => $.evolve({ query }),
    SteppedIntoRows: ($, { key }) =>
      $.run(HtmlCommand.focus(RowRef.at(key), noop)).run(
        HtmlCommand.scrollIntoView(RowRef.at(key), noop, { block: "nearest" }),
      ),
    OpenedFirst: ($, { key }) => $.emit(PageMapEvent.Pressed({ key, keyboard: true })),
    Pressed: ($, { key, keyboard }) => $.emit(PageMapEvent.Pressed({ key, keyboard })),
    PressedClose: ($) => $.emit(PageMapEvent.Closed()),
  },
  view: (h, model) => {
    const { groups, headings } = h.props;
    const query = needle(model.query);
    const shown = groups.filter((group) => shows(group, query)).length;
    return h.div
      .class("lf-page-map-body")
      .onMount(Repaint({ groups, query, hasEntries: h.props.hasEntries }))
      .children(
        h.div
          .class("lf-dialog-head")
          .children(
            h.strong.class("lf-dialog-title").children("Page Map"),
            actionPress(h, "symbol", "", "Close Page Map", { action: "close" })
              .ref(CloseRef)
              .on("click", PageMapMessage.PressedClose()),
          ),
        searchView(h, model.query, h.props.hasEntries),
        h.div
          .class("lf-page-map-list")
          .attr("data-lf-scroll", "")
          .children(...groups.map((group) => groupView(h, group, headings, query))),
        h.p
          .class("lf-rows-empty")
          .attr("role", "status")
          .attr("hidden", shown ? "" : undefined)
          .children(
            query
              ? "No matching actions, statuses or locations."
              : "No margin controls, status indicators or locations yet.",
          ),
      );
  },
});

// ---------------------------------------------------------------------------
// The owner
// ---------------------------------------------------------------------------

const dialog = document.createElement("dialog");
dialog.className = "lf-ui lf-page-map-dialog";
dialog.setAttribute("aria-label", "Page Map");
// While the map stands its list scrolls on its own, so it is a reading region then, as
// the command reference's list is: the list is what scrolls a row, and what keeps the
// row the user is on where it stood as the sheet re-renders (readings/user-place.js,
// `holdUserPlace`).
let stopListReading: (() => void) | null = null;
dialog.addEventListener("close", () => {
  stopListReading?.();
  stopListReading = null;
});

export function createPageMapDialog({
  inventory,
  activeInAnnotations,
  releaseAnnotations,
  annotationFocus,
}: {
  inventory: ReturnType<typeof createAnnotationInventory>;
  activeInAnnotations?: (() => boolean) | undefined;
  releaseAnnotations?: ((entry: Entry) => void) | undefined;
  annotationFocus?: ((entry: Entry) => Element | null) | undefined;
}) {
  const { targetFor } = inventory;
  let entries: readonly Entry[] = [];
  let groups: readonly Group[] = [];
  let headings: Headings = new Map();
  let actions = new Map<string, Action>();
  let target: Element | null = null;
  let trackedOffers = new Set<ContributionSource>();
  // The component, and the nodes its first draw made that the owner reads: the list,
  // which scrolls, and the search, where focus goes when a refresh takes the row the
  // user was on.
  let view: Renderer.Root<
    typeof PageMapModel.Type,
    typeof PageMapMessage.Type,
    typeof PageMapProps.Type
  > | null = null;
  let list: HTMLElement = dialog;
  let search: HTMLElement = dialog;
  // The Map is a row of the page's controls while it has entries, which a keyboard
  // reaches by `g P` (page-keys/go-to-sequence.js). Beside the rail, whose markers show
  // the page's annotations where they stand, it is a keyboard's convenience; where the
  // window has no room for the rail, the markers are pins over the content, and the
  // map is where a reader surveys them, so Navigate offers it to a mouse too.
  registerPageControl({
    key: "map",
    rank: PAGE_CONTROL_RANK.map,
    label: "Page Map",
    value: () => String(entries.length),
    command: "navigation.page-map",
    offered: () => entries.length > 0,
    group: () => (railStands() ? "keys" : "navigate"),
    press: () => openPageMap(),
  });

  const pageMapIsActive = () => dialog.open || Boolean(activeInAnnotations?.());

  const mapRows = () => shownRows(list);

  function activateItem(item: Item, entry: Entry) {
    releaseAnnotations?.(entry);
    const destination = annotationFocus?.(entry);
    const authoredTarget = targetFor(entry);
    // A location without a presented annotation lands on its exact authored target.
    // Commands that open a Thread or obligation retain their own navigation capability.
    closeLayer(leavePageMap, () =>
      !destination && authoredTarget?.isConnected
        ? focusDestination(authoredTarget, "move")
        : handBack(destination, openerOf(dialog)),
    );
    inventory.activate(item);
  }

  function pageMapDialogContains(candidate: Element | null, node: Node | null) {
    return dialog.open && target === candidate && dialog.contains(node);
  }

  function activateSheetControl(action: ControlAction, keyboard: boolean) {
    const { offered, record } = action;
    if (record.behavior === "status" || record.disabled) return;
    const control = contributionControl(offered.source(), record.key, "map");
    if (!control) return;
    const input = keyboard ? "keyboard" : "pointer";
    const relation = record.relation;
    // A disclosure that owns another contributed control unfolds within the map.
    // The first press can then reveal the exact second action without closing the
    // only surface where a spilled contribution is reachable.
    if (relation?.kind === "entries") {
      const currentIntent = retainUserIntent({ available: () => dialog.open });
      offered
        .source()
        .registration.activate(record.key, { origin: control, surface: "map", input });
      nextRender(() => {
        if (!currentIntent()) return;
        const revealed = relation.keys
          .map((key) => offered.source().registration.control(key, "map", true))
          .find((candidate) => candidate?.checkVisibility());
        focusDestination(revealed ?? control, "move");
      });
      return;
    }
    const returnTo = openerOf(dialog);
    closeLayer(
      () => closeNativeLayer(dialog),
      () => handBack(returnTo),
    );
    offered
      .source()
      .registration.activate(record.key, { origin: control, surface: "map", input });
  }

  // What the component tells: a row pressed, by its key, or Close. It hears them in
  // the component's update, where a throw would close the component for good, so a
  // contributor's failing activation is reported as a click listener's would be.
  function heard(event: PageMapEventType) {
    try {
      if (event._tag === "Closed") return cancelPageMap();
      const action = actions.get(event.key);
      if (action?.kind === "item") activateItem(action.item, action.entry);
      else if (action) activateSheetControl(action, event.keyboard);
    } catch (error) {
      reportError(error);
    }
  }

  const present = () =>
    view?.setProps({ groups, headings, hasEntries: entries.length > 0 });

  // The groups and their search text depend on the entries alone, so they are derived
  // when the entries change or the map opens, and a keystroke in the search, the
  // component's own, only filters them. Each derivation is a new list, compared as
  // itself, since comparing groups by value would walk the elements their entries hold.
  // A thread's heading reads the page's claim, so it is read here, in the paint that
  // follows what it reads, rather than in the view's later draw.
  function deriveSheet() {
    const searchTextByKey = new Map(
      entries.map((entry) => {
        const passage = blockAt(targetFor(entry));
        return [entry.key, passage ? says(passage) : ""];
      }),
    );
    // A draft's row reads its words as the map opens, as every view of drafts does
    // (records/drafts.js, the drafts list): no keystroke renews the inventory's items.
    groups = marginMapGroups(
      entries,
      (item) => KINDS[item.kind],
      searchTextByKey,
      (item) =>
        item.draft ? excerptWords(loadDraft(item.draft)?.text ?? "", 60) : null,
    );
    Equal.byReferenceUnsafe(groups);
    actions = new Map(
      groups.flatMap((group) => group.actions.map((action) => [action.key, action])),
    );
    headings = new Map(
      [...actions.values()].flatMap((action) =>
        action.kind === "item" && action.item.thread
          ? [[action.key, threadHeadingWords(action.item.thread)]]
          : [],
      ),
    );
    present();
    const liveOffers = new Set(
      groups.flatMap(({ entry }) => entry.offers.map((offer) => offer.source())),
    );
    for (const offered of trackedOffers)
      if (!liveOffers.has(offered))
        clearContributionControls(offered, "map", new Set());
    for (const group of groups) {
      for (const offered of group.entry.offers)
        clearContributionControls(
          offered.source(),
          "map",
          new Set(
            group.controls
              .filter((candidate) => candidate.offered === offered)
              .map(({ record }) => record.key),
          ),
        );
    }
    trackedOffers = liveOffers;
  }

  function renderPageMapDialog(nextEntries: readonly Entry[]) {
    const had = entries.length > 0;
    if (nextEntries.length !== entries.length) pageControlsChanged();
    entries = nextEntries;
    if (!dialog.open) {
      if (had !== entries.length > 0) present();
      return;
    }
    // What the map lists can change with no reading behind it, as a widget's own
    // contribution does once its work finishes, so the map keeps the row the user is on
    // across that as a reading does (readings/user-place.js, `holdUserPlace`). A
    // control the refresh removed hands the user to the search.
    const keep = holdUserPlace();
    const restoreFocus = holdFocus(dialog);
    deriveSheet();
    afterDraw(() => {
      restoreFocus?.(search);
      keep();
    });
  }

  function openPageMap(
    entry: Entry | null = null,
    {
      invoker = null,
      focusSpill = false,
    }: { invoker?: Element | null; focusSpill?: boolean } = {},
  ) {
    const openedFrom = invoker ?? focused();
    target = entry ? targetFor(entry) : null;
    const fresh = !dialog.open;
    if (fresh) {
      openLayer(dialog, openedFrom);
      stopListReading ??= registerReadingRegion({
        id: "lf-region:page-map",
        host: dialog,
        body: list,
      });
    }
    deriveSheet();
    const index = entry
      ? entries.findIndex((candidate) => candidate.key === entry.key)
      : -1;
    const group = index < 0 ? undefined : groups[index];
    const spilled = focusSpill ? openedFrom?.lfFirstSpilledOption : null;
    const spilledAction = focusSpill
      ? group?.actions.find(
          (action) =>
            (action.kind === "control" &&
              spilled?.kind === "contribution" &&
              action.record.key === spilled.record.key &&
              action.record.owner === spilled.record.owner) ||
            (action.kind === "item" &&
              spilled?.kind === "reading" &&
              spilled.choice.items.some(
                (item) =>
                  contributionItemKey(action.item) === contributionItemKey(item),
              )),
        )
      : group?.actions[0];
    view?.send(
      PageMapMessage.Opened({
        fresh,
        group: group?.key ?? null,
        row: spilledAction?.key ?? null,
        coarse: coarsePointer.matches,
      }),
    );
    if (fresh) showNativeLayer(dialog);
    paintKeys();
  }

  // Focus belongs to the visible control in this native layer. A contributor closing
  // its disclosure can use the registration's surface reading to return here.
  function leavePageMap() {
    if (!dialog.open) return;
    closeLayer(() => closeNativeLayer(dialog));
  }

  function cancelPageMap() {
    const returnTo = openerOf(dialog);
    closeLayer(leavePageMap, () => handBack(returnTo));
  }

  // The page has the map's keys while the map has entries, open or not, so the command
  // reference can say what the dialog's keys do before the user opens it; they answer
  // only from inside it, where focus puts the user.
  const mapHasEntries = () => entries.length > 0;

  function mount(root: Element) {
    keys(
      dialog,
      "In the Page Map",
      rowWalk({ id: "map", noun: "Entry", plural: "entries", rows: mapRows }),
      mapHasEntries,
    );
    // Escape and Close return to the opening focus or the prior reading position.
    // Leaf performs the whole step instead of landing the user from the `close` event:
    // that event arrives a task later, and a user whose next
    // press is `g` would arm the sequence before the focus moved and disarm it on
    // arrival.
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      cancelPageMap();
    });
    dialog.addEventListener("close", () => {
      if (dialog.open) return;
      target = null;
      paintKeys();
    });
    root.append(dialog);
    // The dialog stands for the page's life, and its view with it.
    view = Effect.runSync(
      mountRoot(PageMap, { groups, headings, hasEntries: false }, dialog, {
        key: "page-map",
        onEmit: heard,
        fallback: (failure, h) => {
          queueMicrotask(() => reportError(Cause.squash(failure.cause)));
          return h.span;
        },
      }).pipe(Scope.provide(Scope.makeUnsafe())),
    );
    list = dialog.querySelector<HTMLElement>(".lf-page-map-list") ?? dialog;
    search = dialog.querySelector<HTMLElement>(".lf-page-map-search") ?? dialog;
  }

  return {
    pageMapIsActive,
    pageMapDialogContains,
    renderPageMapDialog,
    openPageMap,
    leavePageMap,
    mount,
  };
}
