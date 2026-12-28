/* The Page Map: a searchable dialog of every annotation on the page, grouped by the
   place each is about, which a compact cluster also opens for what it can't show.

   The document's root draws `PageMap` for each opening (`mapOpening`), which
   `PageMapDoor` records as the user asks for the map: the place it stands over, who to
   hand back to, and where in the map they go (`landingOf`). A cluster's opening goes to
   the row of what spilled; a finger's to the first row, since focusing the search would
   raise a keyboard over the list; any other to the search.

   The map reads one sheet (`sheetAtom`) and holds the row the user is on across each
   change to it (`HoldPlace`). A row's press closes the map and runs its act, except a
   disclosure's, which unfolds in place. Escape clears the search, then closes the map.
   Every close hands the user on once its draw has committed (records/dialog-opening.ts);
   a navigation ends the opening too, and keeps the search's words for the next one. */

import {
  Atom,
  AtomRegistry,
  Command as UiCommand,
  Component,
  Context,
  Effect,
  Html,
  HtmlCommand,
  Layer,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { elementRef, noop, registered, strictRef } from "../lib/effect-helpers.js";
import type { Caret } from "../base/held-place.js";
import { asReadingRegion } from "../readings/reading-regions.js";
import { blockAt, saysWith } from "../readings/passages.js";
import { handBack } from "../readings/let-go.js";
import { focusDestination, focused } from "../dom/focus.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import { symbolSvg } from "../lib/symbols.js";
import { drawInline } from "../lib/inline.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { askKey } from "../dom/keyboard/outside-keys.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { ScopeKeys } from "../dom/keyboard/shown-keys.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";
import { coarsePointer } from "../base/pointer.js";
import { keepSelectionAcross } from "../records/history.js";
import {
  landOn,
  listWalkPosition,
  walkKeys,
  walkTarget,
} from "../records/walk-position.js";
import {
  CaretSchema,
  EntryPlaceSchema,
  handOn,
  keepPlace,
  placeHere,
} from "../records/dialog-opening.js";
import { asSearchField } from "../dom/control-labels.js";
import {
  actionPress,
  pressAttributes,
  searchFieldMarks,
  searchFieldView,
} from "../lib/controls.js";
import { tooltip } from "../lib/tooltip.js";
import { PAGE_CONTROL_RANK, registerPageControl } from "../base/page-controls.js";
import {
  AskedControlFocus,
  contributionControl,
  contributionHostTag,
  landAsked,
  entryAttributes,
  receiptAttributes,
  requestControlFocus,
  standContributionControl,
  syncAgentArrival,
} from "../features/contribution-controls.js";
import { agentAtom } from "../state/semantic-state.js";
import { contributionItemKey, KINDS } from "../base/contribution-model.js";
import { marginMapGroups } from "../features/margin-map-model.js";
import { loadDraft } from "../records/drafts.js";
import { excerptWords } from "../lib/words.js";
import { threadHeadingNodes, threadHeadingWords } from "../records/thread/messages.js";
import { closestAcross, isHTML } from "../lib/shadow-tree.js";
import { flushSubscription } from "../readings/authored-tree.js";
import { holdUserPlace } from "../readings/user-place.js";
import { Margin } from "../annotations/overlay.js";
import { voicedNodes, wordsText } from "../base/voice.js";
import {
  annotationInventory,
  type AnnotationItem as Item,
  type InventoryRow as Entry,
  type PageMapCommands,
  type RunItemAct,
  type SpilledOption,
} from "../features/annotation-inventory.js";
import type { ContributionOffer as Offer } from "../features/contributions.js";

type Group = ReturnType<typeof marginMapGroups<Offer>>[number];
type Action = Group["actions"][number];
type ControlAction = Extract<Action, { kind: "control" }>;
type ItemAction = Extract<Action, { kind: "item" }>;
type Heading = ReturnType<typeof threadHeadingWords>;

// ---------------------------------------------------------------------------
// What the map reads
// ---------------------------------------------------------------------------

// The groups and their search words, what each thread's row names it, by the row's
// key, and what the page calls its agent, which a receipt's words take. The words each
// group's passage says are read from the page, and the sheet follows them, so a change
// to them refilters the search; a draft's row reads its words as the sheet is read, as
// every view of drafts does (records/drafts.js, the drafts list): no keystroke renews
// the inventory's items.
const sheetAtom = Atom.make((get) => {
  const { entries, targets } = get(annotationInventory.atom);
  const groups = marginMapGroups(
    entries,
    (item) => KINDS[item.kind],
    new Map(
      entries.map((entry) => {
        const passage = blockAt(targets.get(entry.key) ?? null);
        return [entry.key, passage ? saysWith(get, passage) : ""];
      }),
    ),
    (item) =>
      item.kind === "draft" && item.draft
        ? excerptWords(loadDraft(item.draft)?.text ?? "", 60)
        : null,
  );
  const headings: ReadonlyMap<string, Heading> = new Map(
    groups.flatMap((group) =>
      group.actions.flatMap((action) =>
        action.kind === "item" && action.item.thread
          ? [[action.key, threadHeadingWords(get, action.item.thread)] as const]
          : [],
      ),
    ),
  );
  return { targets, groups, headings, agent: get(agentAtom) };
});
export const PageMapSheet = UiAtom.share(sheetAtom, { name: "PageMapSheet" });

// The map's entries can change with no reading from the server behind them, as when a
// widget adds an entry once its own work finishes. Scroll anchoring holds only the
// first box the list shows, so an entry that joins between that box and the row the
// user is on would push the row down. So the map holds the user's place across each
// draw of a new sheet, as a reading's hold does (readings/user-place.js,
// `holdUserPlace`): `before` reads the place before the draw writes anything, and
// `after` puts it back once the draw has committed. The search and the walk leave the
// sheet as it is, so the hold never runs against them. A disclosure that unfolds in the
// map changes the sheet, and the hold keeps the row the user pressed where it stood.
// Where the draw also ends the map, its rows go with it, so `dispose` running the
// pending keep only lets go of the hold.
const HoldPlace = flushSubscription(
  "PageMap.holdPlace",
  () => {
    let keep: (() => void) | null = null;
    return {
      before: (changed: boolean) => {
        keep = changed ? holdUserPlace() : null;
      },
      after: () => {
        keep?.();
        keep = null;
      },
      dispose: () => keep?.(),
    };
  },
  sheetAtom,
);

// The row the user stands on, by its key, which no node outside the map wears.
const focusedRowAtom = Atom.make((get) => {
  const at = focused(get);
  return isHTML(at) ? (at.dataset.lfMapKey ?? null) : null;
});
export const PageMapFocusedRow = UiAtom.share(focusedRowAtom, {
  name: "PageMapFocusedRow",
});

// ---------------------------------------------------------------------------
// An opening
// ---------------------------------------------------------------------------

const ElementRefSchema = elementRef();
/** Where in the map an opening puts the user: on a row, by its key, in the search, or on
 *  Close where a finger's map has no row, with the group to bring into view. */
const LandingSchema = Schema.Struct({
  group: Schema.NullOr(Schema.String),
  to: Schema.Union([
    Schema.Struct({ row: Schema.String }),
    Schema.Literals(["search", "close"]),
  ]),
});
/** One opening of the map: the entry it opened on, by its key, who dismissal hands the
 *  user back to, where it puts them, the place it opened on, and the words its search
 *  starts on, with their selection. One a move ended (`ended`) keeps only those words,
 *  for the next opening. */
const MapOpeningSchema = Schema.Struct({
  key: Schema.Number,
  entry: Schema.NullOr(Schema.String),
  returnTo: Schema.NullOr(ElementRefSchema),
  landing: LandingSchema,
  place: EntryPlaceSchema,
  query: Schema.String,
  caret: Schema.NullOr(CaretSchema),
  ended: Schema.Boolean,
});
export type MapOpening = typeof MapOpeningSchema.Type;

/** The map's opening while it stands open, null while it doesn't, or `ended` where a
 *  move ended it with words typed in its search. The document's root draws `PageMap`
 *  from an opening that stands (document-root.js). */
export const mapOpening = Atom.make<MapOpening | null>(null).pipe(Atom.keepAlive);

const needle = (query: string) => query.trim().toLocaleLowerCase();
const shows = (group: Group, query: string) => !query || group.search.includes(query);
// The rows a walk or the search's keys land on: each pressable entry of the groups the
// search shows, in the order the list draws them. A status is words beside the rows,
// not a stop among them.
const pressable = (action: Action) =>
  action.kind === "item" || action.record.behavior !== "status";
const stopsOf = (groups: readonly Group[], query: string) =>
  groups.flatMap((group) =>
    shows(group, query) ? group.actions.filter(pressable) : [],
  );
const stopKeys = (groups: readonly Group[], query: string) =>
  stopsOf(groups, query).map(({ key }) => key);

/** Where an opening puts the user among `groups`: on the first option its cluster
 *  spilled, else on the first row of its entry's group, else, from a finger, on the
 *  first row the search shows. */
export function landingOf(
  groups: readonly Group[],
  {
    entry,
    spilled,
    coarse,
    query,
  }: {
    entry: string | null;
    spilled: SpilledOption | null;
    coarse: boolean;
    query: string;
  },
): typeof LandingSchema.Type {
  const group = groups.find(({ key }) => key === entry);
  const holds = (action: Action) =>
    !spilled ||
    (action.kind === "control"
      ? spilled.kind === "contribution" &&
        action.record.key === spilled.key &&
        action.record.owner === spilled.owner
      : spilled.kind === "reading" &&
        spilled.items.includes(contributionItemKey(action.item)));
  const row =
    group?.actions.find(holds)?.key ??
    (coarse ? stopKeys(groups, needle(query))[0] : undefined);
  return {
    group: group?.key ?? null,
    to: row === undefined ? (coarse ? "close" : "search") : { row },
  };
}

// The element the standing opening's entry is about.
const openTargetAtom = Atom.make((get) => {
  const opening = get(mapOpening);
  if (!opening?.entry || opening.ended) return null;
  return get(annotationInventory.atom).targets.get(opening.entry) ?? null;
});

export class PageMapDoor extends Context.Service<
  PageMapDoor,
  Readonly<{
    /** Opens the map, on `entry` and the option of it a cluster spilled if any, handing
     *  the user back to `invoker`, else to where they stand. One that names no entry
     *  starts on the words a move took from the last one's search, which could hide the
     *  group another names. */
    open: PageMapCommands["openPageMap"];
    /** Whether `node` stands in the map, opened on the entry about `candidate`. */
    contains: PageMapCommands["pageMapDialogContains"];
  }>
>()("leaf/PageMapDoor") {
  static readonly layer = Layer.unwrap(
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const read: AtomRead = (atom) => registry.get(atom);
      // What selects the user's words again, which holds page nodes, so it goes with
      // the opening.
      let reselect: () => void = noop;
      yield* registered(() =>
        registry.subscribe(mapOpening, (opening) => {
          if (!opening || opening.ended) reselect = noop;
        }),
      );
      const door = Layer.succeed(PageMapDoor, {
        open: (entry = null, { invoker = null, spilled = null } = {}) => {
          const last = registry.get(mapOpening);
          const { query, caret } =
            last?.ended && !entry ? last : { query: "", caret: null };
          const key = entry?.key ?? null;
          reselect = keepSelectionAcross();
          registry.set(mapOpening, {
            key: (last?.key ?? 0) + 1,
            entry: key,
            returnTo: invoker ?? focused(read),
            landing: landingOf(registry.get(sheetAtom).groups, {
              entry: key,
              spilled,
              coarse: coarsePointer.matches,
              query,
            }),
            place: placeHere(),
            query,
            caret,
            ended: false,
          });
        },
        contains: (candidate, node) =>
          candidate !== null &&
          registry.get(openTargetAtom) === candidate &&
          Boolean(node && closestAcross(node, "dialog.lf-page-map-dialog")),
      });
      const dismiss = DismissMap.toLayer(
        Effect.succeed(({ land }) =>
          handOn(read, DialogRef, () => {
            handBack(land);
            reselect();
          }),
        ),
      );
      return Layer.merge(door, dismiss);
    }),
  );
}

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

// What the sheet holds, which no one decodes, so each Schema checks only its shape;
// `ActionSchema` compares Mount args by identity (`strictRef`).
const isAction = (value: unknown): value is Action =>
  typeof value === "object" && value !== null;
const ActionSchema = strictRef(isAction);
const ItemSchema = strictRef<Item>(
  (value): value is Item => typeof value === "object" && value !== null,
);
const EntrySchema = strictRef<Entry>(
  (value): value is Entry => typeof value === "object" && value !== null,
);

const PageMapProps = Schema.Struct({ opening: MapOpeningSchema });
const PageMapModel = Schema.Struct({
  query: Schema.String,
  // Set once the map closes, so the dialog leaves the top layer in that draw.
  closing: Schema.Boolean,
});

const PageMapMessage = UiSchema.TaggedEnum({
  Searched: { query: Schema.String },
  ClearedSearch: {},
  FocusedSearch: {},
  // Down or Enter in the search, on the first row it shows.
  SteppedIntoRows: {},
  // A key of the walk over the rows.
  Walked: { binding: Schema.String },
  Pressed: { key: Schema.String },
  // Escape, Close or the platform's close request.
  Dismissed: {},
  // The entries, or what their rows say, changed.
  Refreshed: {},
  // A contribution asked for the user on an entry whose row the map stands.
  Asked: {},
  // The dialog closed: by the map, or by the browser itself.
  Closed: {},
});

const PageMapEvents = UiSchema.TaggedEnum({ RequestedClose: {} });
// The component's message, and the builder a view function draws with.
type Msg = (typeof PageMapMessage)["Type"];
type H = Html.H<Msg>;

const DialogRef = Html.ref("PageMap.dialog", "dialog");
const RowRef = Html.ref("PageMap.row", "button");
const GroupRef = Html.ref("PageMap.group", "div");
const SearchRef = Html.ref("PageMap.search", "input");
const CloseRef = Html.ref("PageMap.close", "button");

const SEARCH = searchFieldMarks("lf-page-map-search", {
  name: "page-map-search",
  label: "Find an action, status or location in Page Map",
});

/** Hand the user back to `land`, else to their reading position, as the map closes
 *  (records/dialog-opening.js, `handOn`), with the words they had selected as it
 *  opened. */
class DismissMap extends UiCommand.Service<DismissMap>()("PageMap.dismiss", {
  args: { land: Schema.NullOr(ElementRefSchema) },
}) {}

/** Run a row's act on an item as the map closes. An act that goes to a thread, a draft or
 *  a question lands the user itself, and reads where they were for Back as it leaves, so
 *  it runs from where the map opened. Any other runs from the margin's place for the
 *  entry, else from the exact element a location without one is about. The
 *  application provides it from the owners that run the acts and the margin
 *  (`pressMapItemLayer`). */
class PressMapItem extends UiCommand.Service<PressMapItem>()("PageMap.item", {
  args: {
    item: ItemSchema,
    entry: EntrySchema,
    target: Schema.NullOr(ElementRefSchema),
    returnTo: Schema.NullOr(ElementRefSchema),
  },
}) {}

/** `PressMapItem` running the item's act (features/annotation-inventory.js,
 *  `createItemActs`), with what the margin does where it stands: letting go of its own
 *  hold on the entry, and its place for the entry, which the user lands on. */
export const pressMapItemLayer = (act: RunItemAct) =>
  PressMapItem.toLayer(
    Effect.map(
      Margin,
      ({ releaseForMap, mapFocusTarget }) =>
        ({ item, entry, target, returnTo }) =>
          Effect.gen(function* () {
            releaseForMap(entry);
            const goes = ["thread", "draft", "question"].includes(item.act.kind);
            yield* handOn(readAtom, DialogRef, () =>
              handBack(goes ? null : (mapFocusTarget(entry) ?? target), returnTo),
            );
            act(item, entry);
          }),
    ),
  );

/** Press a contributed row: run its contribution as the map closes, handing the user back
 *  to `returnTo`. A disclosure of other entries unfolds in the map, which may be the only
 *  place they are reachable: the user stands on it, then, where the press opens it, on
 *  the first it names once that row is drawn (`LandAsked`). */
const PressMapControl = UiCommand.make(
  "PageMap.control",
  { args: { action: ActionSchema, returnTo: Schema.NullOr(ElementRefSchema) } },
  ({ action, returnTo }) =>
    Effect.gen(function* () {
      if (action.kind !== "control") return Component.noop;
      const { key, relation } = action.record;
      const source = action.offered.source();
      const control = contributionControl(source, key, "map");
      if (!control) return Component.noop;
      if (relation?.kind === "entries") {
        focusDestination(control, "move");
        if (!relation.expanded)
          requestControlFocus(source, relation.keys[0]!, "move", "map");
      } else yield* handOn(readAtom, DialogRef, () => handBack(returnTo));
      source.registration.activate(key, { origin: control });
      return Component.noop;
    }),
);

// Lands the focus a contribution asked for on the map's row for it, once the draw that
// stands that row has committed (features/contribution-controls.js, `landAsked`).
const LandAsked = UiCommand.make("PageMap.landAsked", { args: {} }, () =>
  Effect.sync(() => {
    landAsked("map");
    return Component.noop;
  }),
);

// Each row's Mount: the arrival of the receipt it shows, and a contributed row standing
// among its contribution's map controls while it is drawn, before the draw that made the
// row commits, so focus that draw places finds it standing
// (features/contribution-controls.js, `standContributionControl`).
const PresentRow = Mount.make(
  "PageMap.row",
  { args: { action: ActionSchema }, beforeCommit: true },
  (control: HTMLElement, _args: unknown, changes: Stream.Stream<{ action: Action }>) =>
    standContributionControl("map", control, changes, ({ action }) => {
      syncAgentArrival(control, action.receipt);
      return action.kind === "control"
        ? { offered: action.offered.source(), key: action.record.key }
        : null;
    }),
);

// The first row the search shows, by its key, and whether it presses.
type First = { readonly key: string; readonly available: boolean };

// The search: Leaf's search field (`asSearchField`), starting on the selection the
// words it opens with had (`caret`).
const SearchField = Mount.make(
  "PageMap.search",
  { args: { caret: Schema.NullOr(CaretSchema) } },
  (field: HTMLInputElement, { caret }: { caret: Caret | null }) =>
    Effect.sync(() => {
      asSearchField(field);
      if (caret) field.setSelectionRange(...caret);
      return Component.noop;
    }),
);

// The search's keys stand on its field, before its typing, which keeps Down and Enter
// as caret and form keys that do nothing in a one-line box. Down steps into the first
// row the search shows, and Enter presses it. The first row shows no Enter of its own
// (`aria-keyshortcuts`), since Enter there is the search's.
const SEARCH_KEYS = "page-map-search";
const searchKeys = (first: First | null): KeyScope => ({
  scope: SEARCH_KEYS,
  stands: "around",
  title: "In the Page Map's search",
  rows: [
    {
      command: "map.search.enter",
      keys: ["ArrowDown"],
      title: "to the entries",
      does: first ? "runs" : "unavailable",
    },
    {
      command: "map.search.open",
      keys: ["Enter"],
      title: "open first",
      does: first?.available ? "runs" : "unavailable",
    },
  ],
});
const searchPressed = ({ command }: { command: string }, first: First | null) =>
  command === "map.search.enter"
    ? PageMapMessage.SteppedIntoRows()
    : first
      ? PageMapMessage.Pressed({ key: first.key })
      : undefined;

// The map's own scope on the dialog, which answers wherever else the user is in it: the
// walk over the rows, `/` to return to the search, and Escape, which clears the search's
// words before it closes the dialog.
const MAP_KEYS = "page-map";
const WALK_ROWS = walkKeys({ id: "map", noun: "Entry" });
const mapKeys = (query: string): KeyScope => ({
  scope: MAP_KEYS,
  stands: "around",
  title: "In the Page Map",
  rows: [
    ...WALK_ROWS,
    {
      command: "map.search.focus",
      keys: ["/"],
      title: "find in Page Map",
      does: "runs",
    },
    {
      command: "map.search.clear",
      keys: ["Escape"],
      title: "clear search",
      does: query ? "runs" : "unavailable",
    },
    {
      command: "map.close",
      keys: ["Escape"],
      title: "close Page Map",
      does: query ? "unavailable" : "runs",
    },
  ],
});
const mapPressed = ({ command }: { command: string }) => {
  const walk = WALK_ROWS.find((row) => row.command === command);
  if (walk?.keys[0]) return PageMapMessage.Walked({ binding: walk.keys[0] });
  return command === "map.search.focus"
    ? PageMapMessage.FocusedSearch()
    : command === "map.search.clear"
      ? PageMapMessage.ClearedSearch()
      : PageMapMessage.Dismissed();
};

// The map belongs to the place it opened on, and a move elsewhere ends it
// (records/dialog-opening.js), keeping the words in its search for the next opening.
const KeepPlace = keepPlace("PageMap.place", mapOpening, {
  dialog: DialogRef,
  search: SearchRef,
  place: (current) => current.place,
  end: (current, { query, caret }) =>
    query ? { ...current, query, caret, ended: true } : null,
});

// Each step of the walk lands on the row it names, and the panel says where the user
// stands among the rows the search shows for as long as the walk stands, as entries
// arrive (records/walk-position.js, `landOn`). The position reads those rows from the
// sheet under the words the search field holds.
const LandOnRow = UiCommand.make(
  "PageMap.walk",
  { args: { key: Schema.String } },
  ({ key }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const row = (at: string | undefined) =>
        at === undefined
          ? Effect.succeed(null)
          : Effect.map(refs.lookup(RowRef.at(at)), Option.getOrNull);
      const search = Option.getOrNull(yield* refs.lookup(SearchRef));
      const stops = (get: AtomRead) =>
        stopKeys(get(sheetAtom).groups, needle(search?.value ?? ""));
      const to = yield* row(key);
      if (!to) return Component.noop;
      const shown = stops(readAtom);
      const ends = [yield* row(shown[0]), yield* row(shown.at(-1))];
      landOn(to, {
        id: "map",
        noun: "Entry",
        // The sheet is read only while the user is on a row, and so while the map
        // stands to draw it; the search's words change only while the user is in the
        // search, off every row.
        position: (get) => {
          const at = get(focusedRowAtom);
          return at === null ? null : listWalkPosition(stops(get), at);
        },
        list: () => ends,
      });
      return Component.noop;
    }),
);

// A row's kind leads it, its name follows, and what it says of its state, such as
// whose turn a thread is, ends it, where Threads says the same. A thread's row names
// it as Threads does (`threadHeadingNodes`).
const rowFace = (h: H, action: Action, heading: Heading | undefined) => [
  h.span
    .class("lf-row-lead")
    .children(
      action.symbol
        ? symbolSvg(h, action.symbol, "lf-margin-kind")
        : h.span.class("lf-margin-kind").children(action.glyph),
    ),
  h.span
    .class("lf-page-map-action-label-word lf-row-main")
    .children(
      heading
        ? threadHeadingNodes(h, heading)
        : voicedNodes(
            h,
            (action.kind === "item" ? action.visibleWords : undefined) ??
              action.visibleLabel,
          ),
    ),
  action.context
    ? h.span
        .class("lf-page-map-action-context lf-row-end")
        .children(voicedNodes(h, action.context))
    : null,
];

const itemRow = (
  h: H,
  action: ItemAction,
  heading: Heading | undefined,
  agent: string,
) =>
  tooltip(
    h,
    h.button
      .ref(RowRef.at(action.key))
      .attrs(pressAttributes("row", "lf-page-map-action"))
      .attrs(
        receiptAttributes(action.receipt, { awaitsUser: action.awaitsUser, agent }),
      )
      .attr("data-lf-map-key", action.key)
      .attr("data-lf-map-item", action.item.id)
      .attr(
        "aria-label",
        [action.label, wordsText(action.context ?? "")].filter(Boolean).join(", "),
      )
      .on("click", PageMapMessage.Pressed({ key: action.key }))
      .onMount(PresentRow({ action }))
      .children(rowFace(h, action, heading)),
    { key: action.key, side: "inline-end" },
  );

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

// A contributed row says its entry's context line in its name, and its tooltip, not the
// browser's, names it.
const controlRow = (
  h: H,
  action: ControlAction,
  actions: readonly Action[],
  agent: string,
) => {
  const { record } = action;
  const marks = {
    ...entryAttributes(record, {
      label: [record.accessibleLabel, wordsText(record.context ?? "")]
        .filter(Boolean)
        .join(", "),
      related: relatedControlIds(action, actions),
      titled: false,
      receipt: action.receipt,
      awaitsUser: action.awaitsUser,
      agent,
    }),
    [KEY_SCOPE]: action.offered.question ?? undefined,
    id: action.id,
    "data-lf-map-key": action.key,
    "data-lf-map-margin-entry": action.key,
  };
  const present = PresentRow({ action });
  const face = rowFace(h, action, undefined);
  return contributionHostTag(record) === "span"
    ? h.span
        .key(action.key)
        .class("lf-page-map-action lf-row-plain")
        .attrs(marks)
        .onMount(present)
        .children(face)
    : tooltip(
        h,
        h.button
          .ref(RowRef.at(action.key))
          .attrs(pressAttributes("row", "lf-page-map-action"))
          .attrs(marks)
          .on("click", PageMapMessage.Pressed({ key: action.key }))
          .onMount(present)
          .children(face),
        { key: action.key, side: "inline-end" },
      );
};

// A group's rows depend on the group, the headings and the agent's name alone, which the
// sheet replaces only when the entries change, so a search keystroke updates each
// section's `hidden` and leaves its rows alone.
const groupRows = (
  h: H,
  group: Group,
  headings: ReadonlyMap<string, Heading>,
  agent: string,
) =>
  h.div
    .class("lf-page-map-actions lf-rows")
    .children(
      group.actions.map((action) =>
        action.kind === "item"
          ? itemRow(h, action, headings.get(action.key), agent)
          : controlRow(h, action, group.actions, agent),
      ),
    );

// A group's band cuts its location's name where the band ends (controls.css,
// `.lf-rows-group`), in a part with no space around it, so the heading reads as the
// name alone.
const groupView = (
  h: H,
  group: Group,
  { headings, agent }: { headings: ReadonlyMap<string, Heading>; agent: string },
  query: string,
) =>
  h.div
    .key(group.key)
    .ref(GroupRef.at(group.key))
    .class("lf-page-map-group lf-rows-group")
    .attr("data-lf-map-group", group.key)
    .attr("hidden", shows(group, query) ? undefined : "")
    .children(
      h.h3
        .class("lf-rows-head")
        .children(
          h.span.class("lf-row-main").children(drawInline(h, group.entry.title)),
        ),
      h.lazy(groupRows, group, headings, agent),
    );

// The field names the keys its scope runs there now (`aria-keyshortcuts`).
const searchView = (h: H, value: string, caret: Caret | null) =>
  ScopeKeys(h, {
    key: "search-keyed",
    props: { scope: SEARCH_KEYS },
    view: (keys) =>
      searchFieldView(h, SEARCH, {
        value,
        input: (field) =>
          keys.control(
            field
              .ref(SearchRef)
              .value(value)
              .attr(KEY_SCOPE, SEARCH_KEYS)
              .on("input", ({ value: query }) => PageMapMessage.Searched({ query }))
              .onMount(SearchField({ caret })),
          ),
        onClear: PageMapMessage.ClearedSearch(),
      }),
  });

// The first row the search shows, which its keys reach.
const firstOf = (first: Action | undefined): First | null =>
  first
    ? {
        key: first.key,
        available: !(first.kind === "control" && first.record.disabled),
      }
    : null;

export const PageMap = Html.component({
  name: "PageMap",
  props: PageMapProps,
  model: PageMapModel,
  message: PageMapMessage,
  events: PageMapEvents,
  reads: {
    sheet: { provider: PageMapSheet, onChange: () => PageMapMessage.Refreshed() },
    row: PageMapFocusedRow,
    asked: {
      provider: AskedControlFocus,
      onChange: (asked) =>
        asked?.stands.some(({ surface }) => surface === "map")
          ? PageMapMessage.Asked()
          : undefined,
    },
  },
}).make({
  subscriptions: () => [HoldPlace],
  init: ($) => {
    const { query, landing } = $.props.opening;
    const { group, to } = landing;
    const opened = $.set({ query, closing: false });
    return (
      group
        ? opened.run(
            HtmlCommand.scrollIntoView(GroupRef.at(group), noop, { block: "nearest" }),
          )
        : opened
    ).run(
      to === "search"
        ? HtmlCommand.focus(SearchRef, noop)
        : to === "close"
          ? HtmlCommand.focus(CloseRef, noop)
          : HtmlCommand.focus(RowRef.at(to.row), noop),
    );
  },
  update: {
    Searched: ($, { query }) => $.evolve({ query }),
    ClearedSearch: ($) =>
      $.evolve({ query: "" }).run(HtmlCommand.focus(SearchRef, noop)),
    FocusedSearch: ($) => $.run(HtmlCommand.focus(SearchRef, noop)),
    SteppedIntoRows: ($) => {
      const key = stopsOf($.reads.sheet.groups, needle($.model.query))[0]?.key;
      return key === undefined
        ? $.model
        : $.run(HtmlCommand.focus(RowRef.at(key), noop)).run(
            HtmlCommand.scrollIntoView(RowRef.at(key), noop, { block: "nearest" }),
          );
    },
    Walked: ($, { binding }) => {
      const from = $.reads.row;
      const stops = stopKeys($.reads.sheet.groups, needle($.model.query));
      if (binding === "ArrowUp" && from !== null && from === stops[0])
        return $.run(HtmlCommand.focus(SearchRef, noop));
      const key = walkTarget(stops, from, binding);
      return key === undefined ? $.model : $.run(LandOnRow.make({ key }));
    },
    Pressed: ($, { key }) => {
      if ($.model.closing) return $.model;
      const { groups, targets } = $.reads.sheet;
      const action = groups
        .flatMap((group) => group.actions)
        .find((candidate) => candidate.key === key);
      if (!action) return $.model;
      const { returnTo } = $.props.opening;
      if (action.kind === "item")
        return $.evolve({ closing: true }).run(
          PressMapItem.make({
            item: action.item,
            entry: action.entry,
            target: targets.get(action.entry.key) ?? null,
            returnTo,
          }),
        );
      const { record } = action;
      if (record.behavior === "status" || record.disabled) return $.model;
      const unfolds = record.relation?.kind === "entries";
      return (unfolds ? $ : $.evolve({ closing: true })).run(
        PressMapControl.make({ action, returnTo }),
      );
    },
    Dismissed: ($) =>
      $.model.closing
        ? $.model
        : $.evolve({ closing: true }).run(
            DismissMap.make({ land: $.props.opening.returnTo }),
          ),
    // A refresh that takes away the row the user stands on, as one that turns an action
    // into a status, or moves it to a group the search's words don't match, hands them
    // to the search: the browser lets go of such a node's focus, and a modal dialog
    // gives it nowhere else to go.
    Refreshed: ($) => {
      const { row, sheet } = $.reads;
      const lost =
        row !== null &&
        !stopsOf(sheet.groups, needle($.model.query)).some(({ key }) => key === row);
      return lost && !$.model.closing
        ? $.run(HtmlCommand.focus(SearchRef, noop))
        : $.model;
    },
    Asked: ($) => ($.model.closing ? $.model : $.run(LandAsked.make({}))),
    // The dialog's `close`, which the map's own close brings, as does the browser
    // closing it itself, when it hands nobody back: the browser has placed focus.
    Closed: ($) => $.emit(PageMapEvents.RequestedClose()),
  },
  view: (h, model) => {
    const { sheet } = h.reads;
    const { groups } = sheet;
    const query = needle(model.query);
    const shown = groups.filter((group) => shows(group, query)).length;
    const stops = stopsOf(groups, query);
    const first = firstOf(stops[0]);
    return h.dialog
      .ref(DialogRef)
      .class("lf-ui lf-page-map-dialog")
      .attr("aria-label", "Page Map")
      .attr("data-lf-scroll-host", "page-map")
      .modal(!model.closing)
      .on("cancel", PageMapMessage.Dismissed(), { preventDefault: "always" })
      .on("close", PageMapMessage.Closed())
      .attr(KEY_SCOPE, MAP_KEYS)
      .children(
        KeyScopeRows(h, {
          key: "keys",
          props: { scope: mapKeys(model.query) },
          onEmit: { Pressed: mapPressed },
        }),
        KeyScopeRows(h, {
          key: "search-keys",
          props: { scope: searchKeys(first) },
          onEmit: { Pressed: (pressed) => searchPressed(pressed, first) },
        }),
        h.div
          .class("lf-page-map-body")
          .onMount(KeepPlace({ key: h.props.opening.key }))
          .children(
            h.div.class("lf-dialog-head").children(
              h.strong.class("lf-dialog-title").children("Page Map"),
              actionPress(
                h,
                "symbol",
                "",
                "Close Page Map",
                { key: "close", action: "close" },
                (press) => press.ref(CloseRef).on("click", PageMapMessage.Dismissed()),
              ),
            ),
            searchView(h, model.query, h.props.opening.caret),
            // The list scrolls a reading region hosted by `dialog`.
            h.div
              .class("lf-page-map-list")
              .pipe(asReadingRegion({ name: "page-map" }))
              .children(groups.map((group) => groupView(h, group, sheet, query))),
            h.p
              .class("lf-rows-empty")
              .attr("role", "status")
              .attr("hidden", shown ? "" : undefined)
              .children(query ? "Nothing matches." : "Nothing here yet."),
          ),
      );
  },
});

// ---------------------------------------------------------------------------
// The door
// ---------------------------------------------------------------------------

/** The map's row of the page's controls, for as long as a live page's root stands:
 *  offered under Navigate while the map has entries, which a keyboard reaches by `g P`
 *  (page-keys/go-to-sequence.js) and a pointer reaches from the menu whether or not the
 *  margin rail stands beside the page. */
export const pageMapRow = Layer.effectDiscard(
  registered(() =>
    registerPageControl({
      key: "map",
      rank: PAGE_CONTROL_RANK.map,
      label: "Page Map",
      value: (get) => String(get(annotationInventory.atom).entries.length),
      command: "navigation.page-map",
      offered: (get) => get(annotationInventory.atom).entries.length > 0,
      group: "navigate",
      // Go-to holds the map's door at the page, and opens it as any press of it would.
      press: () => askKey({ scope: "page", command: "navigation.page-map" }),
    }),
  ),
);
