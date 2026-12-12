/* The complete searchable Page Map dialog.

   The annotations' pass publishes the inventory's entries, each with the element it is
   about (`presentPageMapEntries`, application.js), and the map reads them as one sheet
   (`sheetAtom`): the groups `marginMapGroups` derives, the words each group's passage
   says, which the search matches, and what each thread's row names it. A sheet is read
   only while a map stands open to draw it. An opening is state (`mapOpening`): the
   entry to bring into view, the control that opened it, whether a finger did, the
   place it opened on and the words its search starts on. The document's root draws
   `PageMap` for each opening (document-root.js), a `<dialog>` that stands open while
   it is drawn, as the command reference does (panel/page-keys/command-reference.js). It
   draws everything inside it: the head with Close, the search, the groups and their
   rows, and the line standing in their place. Its Model is what the user types into
   the search and where the walk over the rows stands. It filters the groups as the user
   types and keys each group and row by its entry, so a refresh keeps the nodes it
   doesn't change and neither cancels a held pointer nor moves focus, and scroll
   anchoring keeps the rows the user reads where they stand. A contributed control's
   host attributes, command scope and receipts, which the contribution owner's writers
   (features/contribution-controls.js) write as they do on the margin's controls, are
   written from each row's Mount, in an effect that follows what they read. Compact
   clusters use this same complete dialog for overflow.

   As the map opens, it reads where the user stands, before the dialog takes focus
   (`CaptureMap`), and draws once it has. Where the user goes then, and as they step
   from the search into the rows, is the component's to say, with `HtmlCommand` on its
   refs, which runs once the draw has committed. Every way out closes the dialog by its
   draw and says where the user lands once that draw has committed
   (records/dialog-opening.js, `handOn`). Escape, Close and the platform's close
   request, such as Android's back, hand the user back to the control that opened the
   map, else to where they stood, else to their reading position (`DismissMap`). A
   row's press lands where its act takes the user, running the act through the page's
   inventory and margin (`PressMapItem`), or, for a disclosure, unfolds within the
   map. The map belongs to the place it opened on, so a navigation that moves the user
   elsewhere, as the browser's Back, ends the opening as it commits, leaves the user to
   the navigation, and keeps the words typed into the search for the next opening
   (records/dialog-opening.js). The dialog's `close` event, whether the map closed it or
   the browser did, ends the opening.

   Up and Down walk its rows, Down or Enter in the search enters or opens the first
   match, Up on the first row and `/` anywhere in the map return to the search, Escape
   clears a live search before closing the dialog, and a row's Enter is its own press.
   The view declares these keys on the nodes it draws (dom/keyboard/scopes.ts,
   `DeclareKeys`), and the rows they reach are the ones the search shows, read from the
   groups rather than from the list as drawn. A finger opens the map on its first row
   rather than in the search, since focusing the search raises a soft keyboard over the
   list the finger came to tap. So a row a package's styles hide is still a stop: a
   finger's opening lands on Close, a step onto it leaves the user where they stood, and
   while it is the first the search's Down and Enter do nothing. No package in the tree
   hides one. A disclosure's deferred child arrival yields to newer input while its
   revealed choices stay available. */

import {
  Atom,
  Command as UiCommand,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  contents,
  elementRef,
  listenEvents,
  noop,
  strictRef,
} from "../lib/effect-helpers.js";
import type { Caret } from "../base/held-place.js";
import { asReadingRegion } from "../readings/reading-regions.js";
import { nextRender } from "../lib/frame-pass.js";
import { blockAt, says } from "../readings/passages.js";
import { handBack, layerLanding } from "../dom/focus-layers.js";
import { focusDestination, focused, onCurrentLocation } from "../dom/focus.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import { fieldCaret } from "../dom/focus-targets.js";
import { iconSvg } from "../lib/icon-paths.js";
import { DeclareKeys, standKeys, type DeclaredKeys } from "../dom/keyboard/scopes.js";
import { pressCommand } from "../dom/keyboard/dispatch.js";
import { coarsePointer } from "../base/pointer.js";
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
import { retainUserIntent } from "../dom/user-intent.js";
import { PAGE_CONTROL_RANK, registerPageControl } from "../base/page-controls.js";
import {
  contributionControl,
  presentContributionHost,
  presentContributionReceipts,
  trackContributionControl,
  untrackContributionControl,
} from "../features/contribution-controls.js";
import { railStands } from "../readings/content-layout.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { agentAtom } from "../state/semantic-state.js";

import { contributionItemKey, KINDS } from "../base/contribution-model.js";
import { marginMapGroups } from "../features/margin-map-model.js";
import { loadDraft } from "../records/drafts.js";
import { excerptWords } from "../lib/words.js";
import { threadHeadingNodes, threadHeadingWords } from "../records/thread/messages.js";
import { closestAcross, isHTML } from "../lib/shadow-tree.js";
import { voicedNodes, wordsText } from "../base/voice.js";
import type {
  AnnotationItem as Item,
  InventoryEntry as Entry,
} from "../features/annotation-inventory.js";
import type { ContributionOffer as Offer } from "../features/contributions.js";

type Group = ReturnType<typeof marginMapGroups<Offer>>[number];
type Action = Group["actions"][number];
type ControlAction = Extract<Action, { kind: "control" }>;
type ItemAction = Extract<Action, { kind: "item" }>;
type Heading = ReturnType<typeof threadHeadingWords>;
type Spilled = NonNullable<Element["lfFirstSpilledOption"]>;

// ---------------------------------------------------------------------------
// What the map reads
// ---------------------------------------------------------------------------

/** An entry of the inventory and the element it is about. */
type Located = { readonly entry: Entry; readonly target: Element | null };

const pageMapEntriesAtom = Atom.make<readonly Located[]>([]).pipe(Atom.keepAlive);

/** Publish the inventory's entries, each with the element `targetFor` says it is about,
 *  as the annotations' pass collects them (application.js). */
export function presentPageMapEntries(
  entries: readonly Entry[],
  targetFor: (entry: Entry) => Element | null,
) {
  documentRuntime.registry.set(
    pageMapEntriesAtom,
    entries.map((entry) => ({ entry, target: targetFor(entry) })),
  );
}

// The groups and their search words, and what each thread's row names it, by the row's
// key. The words each group's passage says are read from the page, and a draft's row
// reads its words as the sheet is read, as every view of drafts does (records/drafts.js,
// the drafts list): no keystroke renews the inventory's items.
const sheetAtom = Atom.make((get) => {
  const located = get(pageMapEntriesAtom);
  const groups = marginMapGroups(
    located.map(({ entry }) => entry),
    (item) => KINDS[item.kind],
    new Map(
      located.map(({ entry, target }) => {
        const passage = blockAt(target);
        return [entry.key, passage ? says(passage) : ""];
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
  return { located, groups, headings };
});
export const PageMapSheet = UiAtom.share(sheetAtom, { name: "PageMapSheet" });

// ---------------------------------------------------------------------------
// An opening
// ---------------------------------------------------------------------------

const ElementRefSchema = elementRef();
const SpilledSchema = strictRef<Spilled>(
  (value): value is Spilled => typeof value === "object" && value !== null,
);

/** One opening of the map: the entry to bring into view and put the user on, by its
 *  key, the control that opened it (`invoker`), whether it opened for the first option
 *  of a cluster's spill (`focusSpill`), whether a finger opened it, the place it opened
 *  on, and the words its search starts on, with their selection. An opening a move
 *  ended (`ended`) keeps only the words typed into its search, for the next opening. */
const MapOpeningSchema = Schema.Struct({
  key: Schema.Number,
  entry: Schema.NullOr(Schema.String),
  invoker: Schema.NullOr(ElementRefSchema),
  focusSpill: Schema.Boolean,
  coarse: Schema.Boolean,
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

/** Open the map: on `entry`'s group, putting the user on its first row, or, for a
 *  cluster's spill (`focusSpill`), on the first option the spill holds; dismissal hands
 *  the user back to `invoker`, else to where they stand. */
export function openPageMap(
  entry: Entry | null = null,
  {
    invoker = null,
    focusSpill = false,
  }: { invoker?: Element | null; focusSpill?: boolean } = {},
) {
  documentRuntime.registry.update(mapOpening, (current) => ({
    key: (current?.key ?? 0) + 1,
    entry: entry?.key ?? null,
    invoker,
    focusSpill,
    coarse: coarsePointer.matches,
    place: placeHere(),
    query: current?.ended ? current.query : "",
    caret: current?.ended ? current.caret : null,
    ended: false,
  }));
}

/** End the map's opening, landing nobody: the caller that closes it says where the user
 *  goes. */
export function leavePageMap() {
  documentRuntime.registry.update(mapOpening, (current) =>
    current?.ended ? current : null,
  );
}

// The element the standing opening's entry is about.
const openTargetAtom = Atom.make((get) => {
  const opening = get(mapOpening);
  if (!opening?.entry || opening.ended) return null;
  return (
    get(pageMapEntriesAtom).find(({ entry }) => entry.key === opening.entry)?.target ??
    null
  );
});

/** Whether `node` stands in the map, opened on the entry about `candidate`. */
export const pageMapDialogContains = (candidate: Element | null, node: Node | null) =>
  candidate !== null &&
  documentRuntime.registry.get(openTargetAtom) === candidate &&
  Boolean(node && closestAcross(node, "dialog.lf-page-map-dialog"));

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
  // Where the walk over the rows last stepped to, by its row's key, and how many steps
  // it has taken, so a step to the row it stands on lands it again (`Walk`).
  walk: Schema.NullOr(Schema.Struct({ key: Schema.String, step: Schema.Number })),
  // Whether the map has read where the user stood as it opened, which it draws after.
  captured: Schema.Boolean,
  // Where dismissal hands the user back: the control that opened the map, else where
  // they stood.
  returnTo: Schema.NullOr(ElementRefSchema),
  // Set once the map closes, so the dialog leaves the top layer in that draw.
  closing: Schema.Boolean,
});

const PageMapMessage = UiSchema.TaggedEnum({
  // The map has read where the user stood, and the first option of the spill it opened
  // for, and draws.
  Captured: {
    returnTo: Schema.NullOr(ElementRefSchema),
    spilled: Schema.NullOr(SpilledSchema),
  },
  Searched: { query: Schema.String },
  ClearedSearch: {},
  FocusedSearch: {},
  // Down or Enter in the search, on the first row it shows.
  SteppedIntoRows: {},
  // A key of the walk over the rows, from the row focus stands on, by its key.
  Walked: { binding: Schema.String, from: Schema.NullOr(Schema.String) },
  Pressed: { key: Schema.String },
  // Escape, Close or the platform's close request.
  Dismissed: {},
  // A draw took away the row the user stood on.
  LostRow: {},
  // The dialog closed: by the map, or by the browser itself.
  Closed: {},
});

const PageMapEvents = UiSchema.TaggedEnum({ RequestedClose: {} });
// The component's message, and the builder a view function draws with.
type Msg = (typeof PageMapMessage)["Type"];
type H = Html.H<Msg>;

const DialogRef = Html.ref("PageMap.dialog", "dialog");
const RowRef = Html.ref("PageMap.row", "button");
const GroupRef = Html.ref("PageMap.group", "section");
const SearchRef = Html.ref("PageMap.search", "input");
const CloseRef = Html.ref("PageMap.close", "button");

const SEARCH = searchFieldMarks("lf-page-map-search", {
  name: "page-map-search",
  label: "Find an action, status or location in Page Map",
  placeholder: "Find an action, status or location…",
});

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
// The row a walk steps from: the one focus stands on, by its key.
const focusedStop = () => {
  const at = focused(readAtom);
  return isHTML(at) ? (at.dataset.lfMapKey ?? null) : null;
};
// The row an opening on `entry` puts the user on: the first option of the spill it
// opened for, else the group's first row.
const openingRow = (
  groups: readonly Group[],
  entry: string | null,
  spilled: Spilled | null,
) => {
  const group = entry === null ? undefined : groups.find((one) => one.key === entry);
  const row = spilled
    ? group?.actions.find(
        (action) =>
          (action.kind === "control" &&
            spilled.kind === "contribution" &&
            action.record.key === spilled.record.key &&
            action.record.owner === spilled.record.owner) ||
          (action.kind === "item" &&
            spilled.kind === "reading" &&
            spilled.choice.items.some(
              (item) => contributionItemKey(action.item) === contributionItemKey(item),
            )),
      )
    : group?.actions[0];
  return { group: group?.key ?? null, row: row?.key ?? null };
};

/** Read where the user stands as the map opens, before the dialog takes focus: the
 *  control dismissal hands them back to, which a press names (`invoker`), else the node
 *  they stand on, and the first option of the spill the map opened for. A user working
 *  from the page stands on `body`, which is no place to hand back to: dismissal lands
 *  them where they read (dom/focus-layers.js, `handBack`). */
export const CaptureMap = UiCommand.make(
  "PageMap.capture",
  { args: { invoker: Schema.NullOr(ElementRefSchema), focusSpill: Schema.Boolean } },
  ({ invoker, focusSpill }) =>
    Effect.sync(() => {
      const at = focused(readAtom);
      const opener = invoker ?? (at && at !== document.body ? at : null);
      return PageMapMessage.Captured({
        returnTo: opener,
        spilled: (focusSpill && opener?.lfFirstSpilledOption) || null,
      });
    }),
);

/** Hand the user back to `land`, else to their reading position, as the map closes
 *  (records/dialog-opening.js, `handOn`). */
const DismissMap = UiCommand.make(
  "PageMap.dismiss",
  { args: { land: Schema.NullOr(ElementRefSchema) } },
  ({ land }) =>
    handOn(
      readAtom,
      DialogRef,
      layerLanding(() => handBack(land)),
    ).pipe(Effect.as(Component.noop)),
);

/** Run a row's act on an item as the map closes: land the user on the margin's place
 *  for its entry, else on the exact element a location without one is about, and
 *  activate the item, which may open a thread or an obligation of its own. The
 *  application provides it (`pageMapActions`, application.js), since its acts are the
 *  page's inventory's and margin's. */
export class PressMapItem extends UiCommand.Service<PressMapItem>()("PageMap.item", {
  args: {
    item: ItemSchema,
    entry: EntrySchema,
    target: Schema.NullOr(ElementRefSchema),
    returnTo: Schema.NullOr(ElementRefSchema),
  },
}) {}

/** `PressMapItem` acting through the page's acts on what a row names: activating an
 *  item of the inventory, letting go of the margin's own hold on an entry, and the
 *  margin's place for an entry, where a margin stands. */
export const pageMapActions = (actions: {
  activate: (item: Item) => unknown;
  release?: ((entry: Entry) => void) | undefined;
  destination?: ((entry: Entry) => Element | null) | undefined;
}) =>
  PressMapItem.toLayer(({ item, entry, target, returnTo }) =>
    Effect.gen(function* () {
      actions.release?.(entry);
      const destination = actions.destination?.(entry) ?? null;
      yield* handOn(
        readAtom,
        DialogRef,
        layerLanding(() =>
          !destination && target?.isConnected
            ? focusDestination(target, "move")
            : handBack(destination, returnTo),
        ),
      );
      actions.activate(item);
    }),
  );

/** Press a contributed row. A disclosure that owns another contributed control unfolds
 *  within the map: the first press can then reveal the exact second action without
 *  closing the only surface where a spilled contribution is reachable. Any other press
 *  runs the contribution as the map closes, handing the user back to `returnTo`. */
const PressMapControl = UiCommand.make(
  "PageMap.control",
  { args: { action: ActionSchema, returnTo: Schema.NullOr(ElementRefSchema) } },
  ({ action, returnTo }) =>
    Effect.gen(function* () {
      if (action.kind !== "control") return Component.noop;
      const { offered, record } = action;
      const control = contributionControl(offered.source(), record.key, "map");
      if (!control) return Component.noop;
      const relation = record.relation;
      if (relation?.kind === "entries") {
        const refs = yield* Renderer.Refs;
        const dialog = Option.getOrNull(yield* refs.lookup(DialogRef));
        const currentIntent = retainUserIntent({
          available: () => Boolean(dialog?.open),
        });
        offered.source().registration.activate(record.key, { origin: control });
        nextRender(() => {
          if (!currentIntent()) return;
          const revealed = relation.keys
            .map((key) => offered.source().registration.control(key, "map", true))
            .find((candidate) => candidate?.checkVisibility());
          focusDestination(revealed ?? control, "move");
        });
        return Component.noop;
      }
      yield* handOn(
        readAtom,
        DialogRef,
        layerLanding(() => handBack(returnTo)),
      );
      offered.source().registration.activate(record.key, { origin: control });
      return Component.noop;
    }),
);

// Each row's host attributes, scope and receipts, as the contribution owner writes
// them on every control it presents, before the draw that made the row commits, so
// focus that draw places finds them standing. A row with a workflow receipt subscribes
// to `agentAtom` so its description updates when the page's agent name arrives. A
// contributed row stands among its contribution's map controls while it is drawn.
const PresentRow = Mount.make(
  "PageMap.row",
  {
    args: {
      action: ActionSchema,
      related: Schema.Array(Schema.String),
    },
    beforeCommit: true,
  },
  (
    control: HTMLElement,
    _args: unknown,
    changes: Stream.Stream<{ action: Action; related: readonly string[] }>,
  ) => {
    let stop = () => {};
    let tracked: ControlAction | null = null;
    const untrack = () => {
      if (tracked)
        untrackContributionControl(
          tracked.offered.source(),
          "map",
          tracked.record.key,
          control,
        );
      tracked = null;
    };
    return Stream.runForEach(changes, ({ action, related }) =>
      Effect.sync(() => {
        stop();
        if (
          action.kind !== "control" ||
          action.offered.source() !== tracked?.offered.source() ||
          action.record.key !== tracked.record.key
        )
          untrack();
        if (action.kind === "control") tracked = action;
        presentRow(control, action, related);
        stop = action.receipt
          ? documentRuntime.registry.subscribe(agentAtom, () =>
              presentContributionReceipts(control, action.receipt, action.awaitsUser),
            )
          : () => {};
      }),
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          stop();
          untrack();
        }),
      ),
      Effect.as(Component.noop),
    );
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

// The search: Leaf's search field (`asSearchField`), starting on the selection the
// words it opens with had (`caret`), and its keys (`searchKeys`), stood here since its
// editor takes this one Mount. They reach the first row the search shows, `first`,
// through its ref, and are read again as each draw changes it.
const SearchField = Mount.makeStream(
  "PageMap.search",
  {
    args: { first: Schema.NullOr(ActionSchema), caret: Schema.NullOr(CaretSchema) },
  },
  (
    field: HTMLInputElement,
    { caret }: { caret: Caret | null },
    changes: Stream.Stream<{ first: Action | null }>,
  ) =>
    Stream.callback<Msg, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        asSearchField(field);
        if (caret) field.setSelectionRange(...caret);
        const refs = yield* Renderer.Refs;
        const send = (message: Msg) => void Queue.offerUnsafe(queue, message);
        let withdraw = () => {};
        yield* Effect.addFinalizer(() => Effect.sync(() => withdraw()));
        yield* Stream.runForEach(changes, ({ first }) =>
          Effect.gen(function* () {
            const row =
              first === null
                ? null
                : Option.getOrNull(yield* refs.lookup(RowRef.at(first.key)));
            withdraw();
            withdraw = standKeys(field, searchKeys(row), send);
          }),
        );
      }),
    ),
);

// The search's keys stand on its editor, before its typing, which keeps Down and Enter
// as caret and form keys that do nothing in a one-line box. Down steps into the first
// row the search shows, and Enter clicks it, so the command the row runs runs in the
// gesture the key began. The first row isn't named as Enter's `control`
// (extending-leaf.md, "Commands and keyboard routes"), which would give that row Enter
// as a shortcut of its own (`aria-keyshortcuts`). The map's own scope answers wherever
// else the user is in the dialog: the walk over the rows, `/` to return to the search,
// and Escape to clear a live query before closing it.
const searchKeys =
  (first: HTMLElement | null): DeclaredKeys<Msg> =>
  (field, send) => ({
    at: field,
    title: "In the Page Map's search",
    rows: [
      {
        id: "map.search.enter",
        keys: ["ArrowDown"],
        title: "to the entries",
        when: () => Boolean(first?.checkVisibility()),
        run: () => send(PageMapMessage.SteppedIntoRows()),
      },
      {
        id: "map.search.open",
        keys: ["Enter"],
        title: "open first",
        // The row presses only while it is drawn available.
        when: () =>
          Boolean(
            first?.checkVisibility() &&
            first.matches(":not(:disabled, [aria-disabled='true'])"),
          ),
        run: () => first?.click(),
      },
    ],
  });
// The map's own scope on the dialog: the walk over the rows, `/` to return to search,
// and Escape clearing a live query before closing the dialog. Both Escape rows share
// one scope with mutually exclusive liveness so `escapeTakesAStep()` stays live across
// the transition and a rapid second Escape closes the dialog without waiting a frame.
const MAP_KEYS: DeclaredKeys<Msg> = (dialog, send) => {
  // Whether the search holds words, read again as they change (`fieldCaret`).
  const hasQuery = (get: AtomRead) => {
    const search = dialog.querySelector<HTMLInputElement>(".lf-page-map-search input");
    if (search) fieldCaret(get, search);
    return Boolean(search?.value);
  };
  return {
    at: dialog,
    title: "In the Page Map",
    rows: [
      ...walkKeys({
        id: "map",
        noun: "Entry",
        plural: "entries",
        step: (binding) =>
          send(PageMapMessage.Walked({ binding, from: focusedStop() })),
      }),
      {
        id: "map.search.focus",
        keys: ["/"],
        title: "find in Page Map",
        run: () => send(PageMapMessage.FocusedSearch()),
      },
      {
        id: "map.search.clear",
        keys: ["Escape"],
        title: "clear search",
        when: hasQuery,
        run: () => send(PageMapMessage.ClearedSearch()),
      },
      {
        id: "map.close",
        keys: ["Escape"],
        title: "close Page Map",
        when: (get) => !hasQuery(get),
        run: () => send(PageMapMessage.Dismissed()),
      },
    ],
  };
};

// A refresh that takes away or hides the row the user stands on, as one that turns an
// action into a status, or into a group the search's words no longer match, does,
// tells the map, which hands them to the search: the browser lets go of such a node's
// focus, and a modal dialog gives it nowhere else to go.
const FollowsUser = Mount.makeStream("PageMap.user", {}, (body: HTMLElement) =>
  listenEvents<Msg>((send) => {
    let on: Element | null = null;
    const follow = onCurrentLocation((node) => {
      if (node instanceof Element && body.contains(node)) on = node;
    });
    const lost = new MutationObserver(() => {
      if (!on || (on.isConnected && on.checkVisibility())) return;
      const gone = on;
      on = null;
      const at = focused(readAtom);
      if (!at || at === gone || at === body.ownerDocument.body)
        send(PageMapMessage.LostRow());
    });
    lost.observe(body, { childList: true, subtree: true, attributeFilter: ["hidden"] });
    return () => {
      follow();
      lost.disconnect();
    };
  }),
);

// The map belongs to the place it opened on, and a move elsewhere ends it
// (records/dialog-opening.js), keeping the words in its search for the next opening.
const KeepPlace = keepPlace("PageMap.place", mapOpening, {
  dialog: DialogRef,
  search: SearchRef,
  place: (current) => current.place,
  end: (current, { query, caret }) =>
    query ? { ...current, query, caret, ended: true } : null,
});

// Each step of the walk lands on the row it names (`walk`), and the panel says where it
// stands among the rows the search shows (`stops`) for as long as the walk stands, as
// the search narrows them or entries arrive (records/walk-position.js, `landOn`).
const Walk = Mount.make(
  "PageMap.walk",
  {
    args: {
      stops: Schema.Array(Schema.String),
      walk: Schema.NullOr(Schema.Struct({ key: Schema.String, step: Schema.Number })),
    },
  },
  (
    _head: HTMLElement,
    args: { stops: readonly string[]; walk: { key: string; step: number } | null },
    changes: Stream.Stream<typeof args>,
  ) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const row = (key: string | undefined) =>
        key === undefined
          ? Effect.succeed(null)
          : Effect.map(refs.lookup(RowRef.at(key)), Option.getOrNull);
      let latest = args;
      // A walk the Mount found standing as it started has landed already.
      let landed = args.walk?.step;
      yield* Stream.runForEach(changes, (next) =>
        Effect.gen(function* () {
          latest = next;
          const { walk, stops } = next;
          if (!walk || walk.step === landed) return;
          landed = walk.step;
          const at = yield* row(walk.key);
          const ends = [yield* row(stops[0]), yield* row(stops.at(-1))];
          if (at)
            landOn(at, {
              id: "map",
              noun: "Entry",
              position: () => listWalkPosition(latest.stops, focusedStop()),
              list: () => ends,
            });
        }),
      );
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
      action.icon
        ? iconSvg(h, action.icon, "lf-margin-kind")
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
    .on("click", PageMapMessage.Pressed({ key: action.key }))
    .onMount(PresentRow({ action, related: [] }))
    .children(rowFace(h, action, heading));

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
        .class("lf-page-map-action lf-row-plain")
        .attrs(marks)
        .onMount(present)
        .children(face)
    : h.button
        .key(action.key)
        .ref(RowRef.at(action.key))
        .attrs(pressAttributes("row", "lf-page-map-action"))
        .attrs(marks)
        .on("click", PageMapMessage.Pressed({ key: action.key }))
        .onMount(present)
        .children(face);
};

// A group's rows depend on the group and the headings alone, which the sheet replaces
// only when the entries change, so a search keystroke updates each section's `hidden`
// and leaves its rows alone.
const groupRows = (h: H, group: Group, headings: ReadonlyMap<string, Heading>) =>
  h.div
    .class("lf-page-map-actions lf-rows")
    .children(
      group.actions.map((action) =>
        action.kind === "item"
          ? itemRow(h, action, headings.get(action.key))
          : controlRow(h, action, group.actions),
      ),
    );

// A group's band cuts its location's name where the band ends (controls.css,
// `.lf-rows-group`), in a part with no space around it, so the heading reads as the
// name alone.
const groupView = (
  h: H,
  group: Group,
  headings: ReadonlyMap<string, Heading>,
  query: string,
) =>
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

const searchView = (h: H, value: string, first: Action | null, caret: Caret | null) =>
  searchFieldView(h, SEARCH, {
    value,
    input: (field) =>
      field
        .ref(SearchRef)
        .value(value)
        .on("input", ({ value: query }) => PageMapMessage.Searched({ query }))
        .onMount(SearchField({ first, caret })),
    onClear: PageMapMessage.ClearedSearch(),
  });

export const PageMap = Html.component({
  name: "PageMap",
  props: PageMapProps,
  model: PageMapModel,
  message: PageMapMessage,
  events: PageMapEvents,
  reads: { sheet: PageMapSheet },
}).make({
  // An opening starts on its words and reads where the user stands before drawing.
  init: ($) =>
    $.set({
      query: $.props.opening.query,
      walk: null,
      captured: false,
      returnTo: null,
      closing: false,
    }).run(
      CaptureMap.make({
        invoker: $.props.opening.invoker,
        focusSpill: $.props.opening.focusSpill,
      }),
    ),
  update: {
    // Once read, the map draws, bringing the entry it opened on into view at once, so
    // focus lands on a row in view: on the row the opening names, else on the first
    // row for a finger, the search emptied, and in the search for anyone else.
    Captured: ($, { returnTo, spilled }) => {
      const { opening } = $.props;
      const { groups } = $.reads.sheet;
      const { group, row } = openingRow(groups, opening.entry, spilled);
      const to =
        row ??
        (opening.coarse
          ? (stopsOf(groups, needle($.model.query))[0]?.key ?? null)
          : null);
      const shown = $.evolve({ captured: true, returnTo });
      const placed = group
        ? shown.run(
            HtmlCommand.scrollIntoView(GroupRef.at(group), noop, {
              block: "nearest",
              behavior: "instant",
            }),
          )
        : shown;
      return placed.run(
        to
          ? HtmlCommand.focus(RowRef.at(to), noop)
          : opening.coarse
            ? HtmlCommand.focus(CloseRef, noop)
            : HtmlCommand.focus(SearchRef, noop),
      );
    },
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
    Walked: ($, { binding, from }) => {
      const stops = stopsOf($.reads.sheet.groups, needle($.model.query)).map(
        ({ key }) => key,
      );
      if (binding === "ArrowUp" && from !== null && from === stops[0])
        return $.run(HtmlCommand.focus(SearchRef, noop));
      const key = walkTarget(stops, from, binding);
      return key === undefined
        ? $.model
        : $.evolve({ walk: { key, step: ($.model.walk?.step ?? 0) + 1 } });
    },
    Pressed: ($, { key }) => {
      if ($.model.closing) return $.model;
      const { groups, located } = $.reads.sheet;
      const action = groups
        .flatMap((group) => group.actions)
        .find((candidate) => candidate.key === key);
      if (!action) return $.model;
      const { returnTo } = $.model;
      if (action.kind === "item")
        return $.evolve({ closing: true }).run(
          PressMapItem.make({
            item: action.item,
            entry: action.entry,
            target:
              located.find(({ entry }) => entry.key === action.entry.key)?.target ??
              null,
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
        : $.evolve({ closing: true }).run(DismissMap.make({ land: $.model.returnTo })),
    LostRow: ($) =>
      $.model.closing ? $.model : $.run(HtmlCommand.focus(SearchRef, noop)),
    // The dialog's `close`, which the map's own close brings, as does the browser
    // closing it itself, when it hands nobody back: the browser has placed focus.
    Closed: ($) => $.emit(PageMapEvents.RequestedClose()),
  },
  view: (h, model) => {
    if (!model.captured) return contents(h, []);
    const { groups, headings } = h.reads.sheet;
    const query = needle(model.query);
    const shown = groups.filter((group) => shows(group, query)).length;
    const stops = stopsOf(groups, query);
    return h.dialog
      .ref(DialogRef)
      .class("lf-ui lf-page-map-dialog")
      .attr("aria-label", "Page Map")
      .attr("data-lf-scroll-host", "page-map")
      .modal(!model.closing)
      .on("cancel", PageMapMessage.Dismissed(), { preventDefault: "always" })
      .on("close", PageMapMessage.Closed())
      .onMount(DeclareKeys({ declared: MAP_KEYS }))
      .children(
        h.div
          .class("lf-page-map-body")
          .onMount(FollowsUser({}))
          .children(
            // The walk lands rows through their refs, so it stands on the head and
            // leaves the list's one mount to its reading region.
            h.div
              .class("lf-dialog-head")
              .onMount(Walk({ stops: stops.map(({ key }) => key), walk: model.walk }))
              .children(
                h.strong
                  .class("lf-dialog-title")
                  .onMount(KeepPlace({ key: h.props.opening.key }))
                  .children("Page Map"),
                actionPress(h, "symbol", "", "Close Page Map", { action: "close" })
                  .ref(CloseRef)
                  .on("click", PageMapMessage.Dismissed()),
              ),
            searchView(h, model.query, stops[0] ?? null, h.props.opening.caret),
            // The list scrolls a reading region hosted by `dialog`.
            h.div
              .class("lf-page-map-list")
              .pipe(asReadingRegion({ name: "page-map" }))
              .children(groups.map((group) => groupView(h, group, headings, query))),
            h.p
              .class("lf-rows-empty")
              .attr("role", "status")
              .attr("hidden", shown ? "" : undefined)
              .children(
                query
                  ? "No matching actions, statuses or locations."
                  : "No margin controls, status indicators or locations yet.",
              ),
          ),
      );
  },
});

// ---------------------------------------------------------------------------
// The door
// ---------------------------------------------------------------------------

/** Declare the map's row of the page's controls, offered while the map has entries,
 *  which a keyboard reaches by `g P` (page-keys/go-to-sequence.js). Beside the rail,
 *  whose markers show the page's annotations where they stand, it is a keyboard's
 *  convenience; where the window has no room for the rail, the markers are pins over
 *  the content, and the map is where a reader surveys them, so Navigate offers it to a
 *  mouse too. */
export function declarePageMap() {
  registerPageControl({
    key: "map",
    rank: PAGE_CONTROL_RANK.map,
    label: "Page Map",
    value: (get) => String(get(pageMapEntriesAtom).length),
    command: "navigation.page-map",
    offered: (get) => get(pageMapEntriesAtom).length > 0,
    group: () => (railStands() ? "keys" : "navigate"),
    press: () => pressCommand("navigation.page-map"),
  });
}
