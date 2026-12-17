/* The margin rail, drawn: one row per inventory entry that stands in the margin, each
   holding its direct entries, its marker, its options toggle (More), its options group and,
   for options past the cluster's budget, the route to them in the Page Map (the spill).
   The projection (margin-projection.js) owns what the rail reads and what its presses do;
   this module draws the rail and lands the user in it.

   Each row is a child the rail binds once (`rows`) and places where the margin's layout
   last stood it (margin-layout.js, `marginHomesAtom`): the rail's root lane, a pane's
   lane, the frames a sticky header cuts or a carrier, which the rail draws with the
   styles the layout measured for them (margin-carriers.js, `LaneHome`). A row the layout
   has yet to place stands at the root lane's end until it does. Moving a row's placement
   keeps the row, its Model and its nodes, and the layout is done once the rail has drawn
   where the pass stood each row (`homesDrawn`).

   The rail draws every control in a row, faces included (`entryFace`): the marker, More,
   the options group, each reading the options hold, the spill, and each contributed
   control. The contribution owner writes their host attributes and receipts from one
   Mount on each (`PresentEntry`, `PresentControl`), as the Page Map's rows take theirs,
   and a contributed control stands as the margin's control for its entry while it is
   drawn (features/contribution-controls.js, `trackContributionControl`).

   The view decides every landing in the rail, in the draw that shows its target:
   - A gesture that names where the user goes, and whose own draw puts that control up,
     posts it (`landing`): More's press and a keyboard arrival at a folded toggle opening
     the options, the fold's Escape handing the user back to the toggle, the card carrying
     its user to the control it now hangs from, and a surface that stood over the row
     handing its user back to the control they left from. The row it names, and only
     that row, reads it, and lands the user once its draw commits, while the gesture is
     still their latest (`landed`). A close posts only the landing `closeLayer` runs, so
     an outer close's landing still wins.
   - A draw that takes away the control the user is on (`at`) puts them on what stands
     in its place: the same control where it moved, else the primary, else the first
     option or entry, or the marker where the row has no options left (`restore`). It
     moves no one whose control still stands, nobody focus has left for somewhere else,
     and nobody a posted landing is taking on. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
  type Atom,
  type AtomRegistry,
} from "/vendor/effect-ui.js";
import {
  contributionEntry,
  countedKind,
  spokenSubject,
} from "../../base/contribution-model.js";
import {
  contributionHostTag,
  contributionTakesUserFrom,
  entryFace,
  presentContributionHost,
  presentContributionReceipts,
  trackContributionControl,
  untrackContributionControl,
} from "../../features/contribution-controls.js";
import {
  awaitingUser,
  clusterProjection,
  focusedOfferOf,
  hasDrafts,
  markerFace,
  primaryReading,
  readingBehavior,
  readingContext,
  readingFace,
  readingLabel,
  readingState,
  spokenContext,
  unreadIn,
  unreadOnUser,
} from "../../features/margin-model.js";
import { CHANGE_CARD } from "../../features/version.js";
import { THREAD_CARD } from "./margin-layout.js";
import { ROOT_LANE, type LaneHome } from "./margin-carriers.js";
import { clusterMarginEntries } from "./margin-roving.js";
import { offerAttributes, pressAttributes } from "../../lib/controls.js";
import { actionClass } from "../../lib/control-faces.js";
import { inlineText } from "../../lib/inline.js";
import { counted } from "../../lib/words.js";
import { focusDestination, focused, getLastLocation } from "../../dom/focus.js";
import { letGo } from "../../dom/focus-layers.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { readAtom } from "../../base/state-atom.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import type { ContributionEntry } from "../../base/contribution-model.js";
import type { InventoryEntry as Entry } from "../../features/annotation-inventory.js";
import type {
  AnnotationItem as Item,
  ReadingChoice as Choice,
} from "../../features/margin-model.js";
import type {
  ContributionOffer,
  ContributionSource,
} from "../../features/contributions.js";
import type { Workflow } from "../../../types/domain.js";
import type { View } from "effect/ui";

type Projection = ReturnType<typeof clusterProjection<ContributionOffer>>;
type ContributionItem = Extract<Projection["direct"][number], { kind: "contribution" }>;
type NoticeItem = Extract<Projection["direct"][number], { kind: "notice" }>;

/** Where a focused marker stands, which its name says: its place among the markers,
 *  and how far down the column its target stands, in whole percent. */
export type Place = { index: number; of: number; position: number | null };

/** What one row draws from, read through `get` (margin-projection.js, `rowReading`). */
export type RowReading = {
  readonly entry: Entry;
  readonly expandedKey: string | null;
  readonly expandedOwner: string | null;
  // The card's thread stands inline in this row (`forcedInlineKey`).
  readonly forced: boolean;
  readonly folded: boolean;
  readonly agent: string;
  // The kinds the page's current location selects at this row's target.
  readonly selected: readonly string[];
  // Which of this row's controls the card hangs from (`controlId`), if any.
  readonly opener: string | null;
  // The marker's place while it holds focus, which its name then says.
  readonly place: Place | null;
  // The receipt each of the entry's readings shows, by the reading's key.
  readonly receipts: ReadonlyMap<string, Workflow | null | undefined>;
};

/** A row the rail drew, as its Mount registers it with the projection. */
export type RailRow = {
  readonly key: string;
  readonly element: HTMLElement;
  readonly marker: HTMLElement;
  readonly more: HTMLElement;
  readonly keyScope: string;
};

/** Where a gesture asks a row to put the user once its draw commits (header): on its
 *  first or last option, back on its toggle, on the control the card hangs from, or on
 *  one control by its id (`controlId`, `readingId`, `MARKER`). */
export type Landing = {
  readonly entry: string;
  readonly to: "first" | "last" | "toggle" | "thread" | "control";
  readonly control?: string;
};

/** What the rail asks of the projection that draws it, `Registered` being what a row
 *  registers (margin-projection.js, `registration`). */
export type RailHost<Registered = unknown> = {
  // The rows, in the inventory's order, and how many locations the inventory holds.
  readonly rows: Atom.Atom<{
    readonly keys: readonly string[];
    readonly count: number;
  }>;
  // Where the layout last stood each row, by its key.
  readonly homes: Atom.Atom<readonly LaneHome<string>[]>;
  // The rail has drawn the homes it read.
  readonly homesDrawn: () => void;
  // A frame or carrier box the rail draws for `key`, until the release it returns.
  readonly standHome: (key: string, box: HTMLElement) => () => void;
  readonly row: (key: string) => Atom.Atom<RowReading | null>;
  // The landing asked of the row for `key`, if any.
  readonly landing: (key: string) => Atom.Atom<Landing | null>;
  readonly mountRail: (toolbar: HTMLElement, nav: HTMLElement) => void;
  // What a drawn row registers, read through `get`, which the row follows (`RowMount`).
  readonly registration: (key: string) => Atom.Atom<Registered>;
  // Takes a drawn row up, until the release it returns, registering it again as what
  // it registers changes (`registered`).
  readonly follow: (row: RailRow) => {
    readonly registered: (now: Registered) => void;
    readonly release: () => void;
  };
  readonly pressMarker: (entry: string, marker: HTMLElement) => void;
  readonly pressReading: (entry: string, reading: string, control: HTMLElement) => void;
  readonly pressMore: (entry: string) => void;
  readonly pressSpill: (entry: string, spill: HTMLElement) => void;
  readonly pressControl: (control: HTMLElement) => void;
  // Whether the gesture that posted `landing` is still the user's latest, which a
  // landing that runs consumes.
  readonly landed: (landing: Landing) => boolean;
  // Whether a posted landing is still on its way to `entry`'s row.
  readonly landing$: (entry: string) => boolean;
  // The marker or a reading control of `entry`'s row (`id`) drawn, or taken away: the
  // controls the card hangs from and a reading entry names.
  readonly drew: (entry: string, id: string, node: HTMLElement, drawn: boolean) => void;
};

// The name a row's key scope carries, which a reading of where the user is reads
// (dom/keyboard/key-location.ts); an entry's key may hold a space, which a scope's list
// can't.
const rowScope = (key: string) => `margin-cluster-${encodeURIComponent(key)}`;
const optionsId = (key: string) => `lf-margin-options-${encodeURIComponent(key)}`;

// Each control of a row, by an id the row's readings and landings share: the marker,
// More, the spill, a reading by its key, and a contributed control by its owner and key.
export const MARKER = "marker";
const MORE = "more";
const SPILL = "spill";
export const readingId = (choice: Pick<Choice, "key">) => `reading:${choice.key}`;
// The id a contributed control's element wears, which a disclosure among its entries
// names in `aria-controls`.
const controlDomId = (row: string, record: { owner: string; key: string }) =>
  `lf-margin-control-${encodeURIComponent(JSON.stringify([row, record.owner, record.key]))}`;
export const controlId = (record: { owner: string; key: string }) =>
  `control:${JSON.stringify([record.owner, record.key])}`;
const noticeId = (offered: ContributionOffer) => `notice:${offered.key}`;

// A row's projection and what each of its controls says, from its reading alone.
export function rowFaces(reading: RowReading) {
  const { entry, expandedKey, expandedOwner, forced, folded } = reading;
  const cluster: Projection = clusterProjection(entry, {
    expandedKey,
    expandedOwner,
    forcedInlineKey: forced ? entry.key : null,
    folded,
  });
  const markerKinds = markerFace(entry).kinds;
  const markerShown =
    !focusedOfferOf(entry, expandedKey, expandedOwner) &&
    markerKinds.length > 0 &&
    !cluster.hasPrimary;
  const options = cluster.options.hidden ? [] : cluster.options.visible;
  return {
    cluster,
    markerKinds,
    markerShown,
    moreShown: cluster.hasOptions && !(cluster.optionsOpen && !cluster.folded),
    // The ids of the controls the row shows, in its order, by where they stand.
    direct: cluster.direct.flatMap((item) =>
      item.kind === "contribution" ? [controlId(item.record)] : [],
    ),
    options: [
      ...options.flatMap((item) =>
        item.kind === "contribution"
          ? [controlId(item.record)]
          : item.kind === "reading"
            ? [readingId(item.choice)]
            : [],
      ),
      ...(cluster.options.spill && !cluster.options.hidden ? [SPILL] : []),
    ],
  };
}

// The id of the control in an entry's row that the entry's threads open from: the
// marker, while it shows a thread reading, else the thread reading among the options.
export function threadControl(entry: Entry, faces: ReturnType<typeof rowFaces>) {
  if (faces.markerShown && primaryReading(entry)?.kind === "comment") return MARKER;
  const choice = entry.choices.find((one) => one.kind === "comment");
  return choice ? readingId(choice) : null;
}

// A marker's name: what it holds and its subject, and, only while it holds focus, where
// it stands (`place`). Where it stands changes for every marker whenever a marker joins
// or leaves or the page's height changes, so naming every marker with it would read
// every target's box on each such change, a cost in every comment's send that grows with
// the page. A listener hears the place as they land on a marker, by any route; one
// reading the markers without moving focus hears each one's subject alone.
function markerName(entry: Entry, place: Place | null) {
  const choice = primaryReading(entry);
  const face = markerFace(entry).face;
  const count = choice?.items.length ?? 0;
  const userContext = spokenContext(choice);
  const lone = choice?.items.length === 1 ? choice.items[0] : null;
  // A workflow item says what the work is about, which its target's title doesn't,
  // without the workflow's word, which the face says.
  const subject = lone?.subject ?? inlineText(entry.title);
  // A lone item's own words, such as a to-do's title, which its subject does not say.
  const own = lone?.label ?? null;
  const said = own && !subject.includes(own) ? `, ${own}` : "";
  const reading = `${countedKind(face, count)}${said}${userContext ? `, ${userContext}` : ""}`;
  const down =
    place?.position == null
      ? ""
      : `, ${Math.max(0, Math.min(100, place.position))} percent down`;
  const where = place ? `, ${place.index + 1} of ${place.of}${down}` : "";
  return `${reading}${where}, ${spokenSubject(subject)}`;
}

// A reading's entry record: the marker's for the entry's primary reading, an option's
// for its own. Threads and drafts are labelled by their kind alone, so the entry's title
// says whose turn they are and what they are about.
function readingRecord(
  entry: Entry,
  choice: Choice | null | undefined,
  accessibleLabel: string | null,
) {
  const face = readingFace(choice);
  return contributionEntry({
    key: `reading:${choice?.key ?? "none"}`,
    icon: face.icon,
    label: readingLabel(choice),
    title:
      choice?.kind === "comment" || choice?.kind === "draft"
        ? markerName(entry, null)
        : null,
    // A lone receipt's label is its workflow's word, said by whoever says it; a group's
    // is its kind's name.
    voice: face.voice ?? null,
    context: readingContext(choice),
    behavior: readingBehavior(face),
    rank: "reading",
    state: readingState(choice),
    count: choice?.items.length ?? 0,
    accessibleLabel,
  });
}

// The card a Change reading's item discloses, where the comparison has one to show, and
// whether it stands open, as the collection read it (features/version.js, `changeCard`).
const disclosedBy = (item: Item | null | undefined) =>
  item?.act.kind === "change" && item.cardOpen !== undefined
    ? { id: CHANGE_CARD, open: item.cardOpen }
    : null;
// What a reading's control says it opens: a thread reading the card, where the card hangs
// from it, and a single item that names a node and which way it stands, the Change
// reading's inline text diff. An item answering nothing promises nothing.
function relation(choice: Choice | null | undefined, opens: boolean) {
  const aria = (open: boolean) => (open ? "true" : "false") as "true" | "false";
  if (choice?.kind === "comment")
    return { "aria-controls": THREAD_CARD, "aria-expanded": aria(opens) };
  const disclosed = choice?.items.length === 1 ? disclosedBy(choice.items[0]) : null;
  return disclosed
    ? { "aria-controls": disclosed.id, "aria-expanded": aria(disclosed.open) }
    : { "aria-controls": undefined, "aria-expanded": undefined };
}

// The marks of one of the rail's own entries: its role's face, Leaf's generated mark and
// the class every margin entry wears. The contribution owner writes its offer, role
// and tab stop with the rest of its host attributes (`PresentEntry`).
const withoutOffer = ({ "data-lf-offer": _offer, ...marks }: Record<string, string>) =>
  marks;
const readingAttributes = (className: string) =>
  withoutOffer(
    offerAttributes("span", `${actionClass("entry", className)} lf-margin-entry`),
  );

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;
const Declared = Schema.declare(isObject);

// The user's place in the row, as its controls' focus moves (`Entered`): the control and
// where it stood, which tells an option the draw dropped from the primary it took.
const At = Schema.Struct({
  id: Schema.String,
  in: Schema.Literals(["direct", "marker", "more", "options"]),
});
type At = typeof At.Type;

const RowMessage = UiSchema.TaggedEnum({
  Redrawn: {},
  Asked: {},
  Entered: { at: At },
  Left: {},
  PressedMarker: {},
  PressedReading: { reading: Schema.String },
  PressedMore: {},
  PressedSpill: {},
  PressedControl: { id: Schema.String },
});

export function createMarginRail<Registered>(host: RailHost<Registered>) {
  const Rows = UiAtom.share(host.rows, { name: "MarginRail.rows" });
  const Homes = UiAtom.share(host.homes, { name: "MarginRail.homes" });
  const Row = UiAtom.family(host.row, { name: "MarginRail.row" });
  const Landings = UiAtom.family(host.landing, { name: "MarginRail.landing" });

  const RowRef = Html.ref("MarginRow.row", "div");
  const MarkerRef = Html.ref("MarginRow.marker", "span");
  const MoreRef = Html.ref("MarginRow.more", "button");
  const SpillRef = Html.ref("MarginRow.spill", "button");
  const OptionsRef = Html.ref("MarginRow.options", "div");
  const ReadingRef = Html.ref("MarginRow.reading", "span");
  const ControlRef = Html.ref("MarginRow.control", "button");

  // The row's registrations: the projection's directory and the layout and roving it
  // hands the row to, as it moves the row from its seat into the rail's root lane; and,
  // as it goes, the row back into its seat (header).
  const RowMount = Mount.make(
    "MarginRow.row",
    { args: { key: Schema.String }, beforeCommit: true },
    (element: HTMLElement, { key }) => {
      const part = (selector: string) => element.querySelector<HTMLElement>(selector)!;
      const followed = host.follow({
        key,
        element,
        marker: part(":scope > .lf-margin-marker"),
        more: part(":scope > .lf-margin-more"),
        keyScope: rowScope(key),
      });
      const stop = documentRuntime.registry.subscribe(
        host.registration(key),
        followed.registered,
        { immediate: true },
      );
      return Effect.never.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            stop();
            followed.release();
          }),
        ),
      );
    },
  );

  // One of the rail's own entries: the contribution owner's host attributes and receipts
  // on it, before the draw commits so a landing in that draw finds them. The marker and a
  // reading are told to the projection as they come and go (`drew`), which the card's
  // opener and a reading entry read.
  const PresentEntry = Mount.make(
    "MarginRow.entry",
    {
      args: {
        entry: Schema.String,
        id: Schema.String,
        record: Declared,
        writesSeat: Schema.Boolean,
        // The receipt and turn a reading shows, where it shows them.
        receipts: Schema.Boolean,
        receipt: Schema.NullOr(Declared),
        awaitsUser: Schema.Boolean,
        agent: Schema.String,
      },
      beforeCommit: true,
    },
    (control: HTMLElement, first, changes) => {
      const listed = first.id !== MORE && first.id !== SPILL;
      return Stream.runForEach(changes, (args) =>
        Effect.sync(() => {
          presentContributionHost(control, args.record as ContributionEntry, {
            writesRelation: false,
            writesSeat: args.writesSeat,
          });
          if (args.receipts)
            presentContributionReceipts(
              control,
              args.receipt as Workflow | null,
              args.awaitsUser,
            );
          if (listed) host.drew(first.entry, first.id, control, true);
        }),
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => listed && host.drew(first.entry, first.id, control, false)),
        ),
        Effect.as(Component.noop),
      );
    },
  );

  // A contributed control the row draws: the contribution owner's host attributes and
  // receipt on it, before the draw commits so a landing in that draw finds them, and the
  // control standing as the margin's for its entry while it is drawn.
  const PresentControl = Mount.make(
    "MarginRow.control",
    {
      args: {
        // The contribution's offer as its latest reading publishes it, a new one for
        // each reading and each registration.
        offer: Declared,
        record: Declared,
        receipt: Schema.NullOr(Declared),
        related: Schema.Array(Schema.String),
      },
      beforeCommit: true,
    },
    (control: HTMLElement, _first, changes) => {
      let tracked: { offered: ContributionSource; key: string } | null = null;
      const untrack = () => {
        if (tracked)
          untrackContributionControl(tracked.offered, "margin", tracked.key, control);
        tracked = null;
      };
      return Stream.runForEach(changes, (args) =>
        Effect.sync(() => {
          const offered = (args.offer as ContributionOffer).source();
          const record = args.record as ContributionEntry & { owner: string };
          if (tracked?.offered !== offered || tracked.key !== record.key) untrack();
          presentContributionHost(control, record, { relatedControlIds: args.related });
          presentContributionReceipts(control, args.receipt as Workflow | null, false);
          trackContributionControl(offered, "margin", record.key, control);
          tracked = { offered, key: record.key };
        }),
      ).pipe(Effect.ensuring(Effect.sync(untrack)), Effect.as(Component.noop));
    },
  );

  // The rail's lanes and the margin's layout, once the rail's nav and toolbar stand.
  const RailMount = Mount.make(
    "MarginRail.nav",
    { args: {}, beforeCommit: true },
    (nav: HTMLElement) =>
      Effect.sync(() => {
        host.mountRail(
          nav.querySelector<HTMLElement>(":scope > .lf-margin-toolbar")!,
          nav,
        );
        return Component.noop;
      }),
  );

  // Lands the user on the row's control the commit put up, as a posted landing asks
  // (`landed`). first and last take the first or last option standing, else that end
  // of the whole row; the toggle hands the user back to More, letting go where it is
  // gone; the thread takes them to the control the card hangs from.
  const Land = Command.make(
    "MarginRow.land",
    {
      args: {
        entry: Schema.String,
        to: Schema.Literals(["first", "last", "toggle", "thread", "control"]),
        control: Schema.NullOr(Schema.String),
      },
    },
    ({ entry, to, control: id }) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const found = <N extends Element>(ref: Renderer.Ref<N>) =>
          Effect.map(refs.lookup(ref), Option.getOrNull);
        const row = yield* found(RowRef);
        if (!row || !host.landed({ entry, to, ...(id !== null && { control: id }) }))
          return Component.noop;
        if (to === "control") {
          const control = id === null ? null : yield* drawnControl(id);
          if (control?.checkVisibility()) focusDestination(control, "return");
          return Component.noop;
        }
        if (to === "toggle") {
          const more = yield* found(MoreRef);
          if (more?.checkVisibility()) focusDestination(more, "return");
          else letGo();
          return Component.noop;
        }
        if (to === "thread") {
          // The control the card hangs from as this commit drew it.
          const reading = readAtom(host.row(entry));
          const thread = reading
            ? threadControl(reading.entry, rowFaces(reading))
            : null;
          const control = thread ? yield* drawnControl(thread) : null;
          if (control?.checkVisibility()) focusDestination(control, "return");
          return Component.noop;
        }
        const options = clusterMarginEntries(yield* found(OptionsRef));
        const whole = clusterMarginEntries(row);
        const next =
          (to === "last" ? options.at(-1) : options[0]) ??
          (to === "last" ? whole.at(-1) : whole[0]);
        // The arrival unfolding the cluster carries on to the action it lands on.
        if (next) focusDestination(next, "return");
        return Component.noop;
      }),
  );

  // A control of the row by its id, as the commit drew it.
  const drawnControl = (id: string) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const found = <N extends Element>(ref: Renderer.Ref<N>) =>
        Effect.map(refs.lookup(ref), Option.getOrNull);
      if (id === MARKER) return yield* found(MarkerRef);
      if (id === MORE) return yield* found(MoreRef);
      if (id === SPILL) return yield* found(SpillRef);
      if (id.startsWith("reading:")) return yield* found(ReadingRef.at(id));
      return yield* found(ControlRef.at(id));
    });

  // Puts the user a draw dropped back on the first of `to` that stands: a control by its
  // id, the first option or the first entry. A user standing on anything, wherever, stays.
  const Restore = Command.make(
    "MarginRow.restore",
    { args: { entry: Schema.String, to: Schema.Array(Schema.String) } },
    ({ entry, to }) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const found = <N extends Element>(ref: Renderer.Ref<N>) =>
          Effect.map(refs.lookup(ref), Option.getOrNull);
        const row = yield* found(RowRef);
        const at = focused(readAtom);
        const dropped =
          !at || at === document.body || !at.isConnected || !at.checkVisibility();
        // A contributed control's own contribution places a user it owes a place
        // (features/contribution-controls.js, `contributionTakesUserFrom`).
        if (
          !row ||
          !dropped ||
          host.landing$(entry) ||
          contributionTakesUserFrom(getLastLocation())
        )
          return Component.noop;
        for (const id of to) {
          const control =
            id === "first-option"
              ? clusterMarginEntries(yield* found(OptionsRef))[0]
              : id === "first-entry"
                ? clusterMarginEntries(row)[0]
                : yield* drawnControl(id);
          if (control instanceof HTMLElement && control.checkVisibility()) {
            focusDestination(control, "return");
            break;
          }
        }
        return Component.noop;
      }),
  );

  // A press on one of the row's own controls, run by the projection with the node pressed.
  const Press = Command.make(
    "MarginRow.press",
    {
      args: {
        entry: Schema.String,
        on: Schema.Literals(["marker", "more", "spill", "reading", "control"]),
        id: Schema.NullOr(Schema.String),
      },
    },
    ({ entry, on, id }) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const found = <N extends Element>(ref: Renderer.Ref<N>) =>
          Effect.map(refs.lookup(ref), Option.getOrNull);
        if (on === "more") host.pressMore(entry);
        else if (on === "marker") {
          const marker = yield* found(MarkerRef);
          if (marker) host.pressMarker(entry, marker);
        } else if (on === "spill") {
          const spill = yield* found(SpillRef);
          if (spill) host.pressSpill(entry, spill);
        } else if (on === "control" && id) {
          const control = yield* found(ControlRef.at(id));
          if (control) host.pressControl(control);
        } else if (id) {
          const control = yield* found(ReadingRef.at(readingId({ key: id })));
          if (control) host.pressReading(entry, id, control);
        }
        return Component.noop;
      }),
  );

  // What a draw that took the user's control away puts them on (header).
  function restoreTo(at: At, faces: ReturnType<typeof rowFaces>) {
    const stands =
      at.id === MARKER
        ? faces.markerShown
        : at.id === MORE
          ? faces.moreShown
          : faces.direct.includes(at.id) || faces.options.includes(at.id);
    const now = faces.direct.includes(at.id)
      ? "direct"
      : faces.options.includes(at.id)
        ? "options"
        : at.in;
    // Still standing, though perhaps in the other list, where the draw moved its node.
    if (stands) return now === at.in ? null : [at.id];
    const primary = faces.cluster.hasPrimary ? (faces.direct[0] ?? null) : null;
    const options = at.in === "options" || at.id === SPILL;
    if (!faces.cluster.hasOptions && (at.in === "more" || options))
      return [primary, faces.markerShown ? MARKER : null].filter((id) => id !== null);
    if (at.in === "more")
      return ["first-option", primary, "first-entry"].filter((id) => id !== null);
    return [primary, "first-option", "first-entry"].filter((id) => id !== null);
  }

  const MarginRow = Html.component({
    name: "MarginRow",
    props: Schema.Struct({ key: Schema.String }),
    model: Schema.Struct({ at: Schema.NullOr(At) }),
    message: RowMessage,
    reads: {
      row: {
        provider: Row,
        select: (_model, props) => props.key,
        onChange: () => RowMessage.Redrawn(),
      },
      landing: {
        provider: Landings,
        select: (_model, props) => props.key,
        onChange: () => RowMessage.Asked(),
      },
    },
  }).make({
    init: () => ({ at: null }),
    update: {
      Entered: ($, { at }) => $.evolve({ at }),
      Left: ($) => ($.model.at ? $.evolve({ at: null }) : $.model),
      // The user leaves the row with the control the draw took, whether Restore puts
      // them back on one of its controls or leaves them to another owner: Firefox fires
      // no focusout for a removed node, so a user kept here would be pulled back by a
      // later draw from wherever they had gone.
      Redrawn: ($) => {
        const reading = $.reads.row;
        const at = $.model.at;
        if (!reading || !at) return $.model;
        const to = restoreTo(at, rowFaces(reading));
        return to?.length
          ? $.evolve({ at: null }).run(Restore.make({ entry: $.props.key, to }))
          : $.model;
      },
      Asked: ($) => {
        const landing = $.reads.landing;
        return landing
          ? $.run(
              Land.make({
                entry: landing.entry,
                to: landing.to,
                control: landing.control ?? null,
              }),
            )
          : $.model;
      },
      PressedMarker: ($) =>
        $.run(Press.make({ entry: $.props.key, on: "marker", id: null })),
      PressedReading: ($, { reading }) =>
        $.run(Press.make({ entry: $.props.key, on: "reading", id: reading })),
      PressedMore: ($) =>
        $.run(Press.make({ entry: $.props.key, on: "more", id: null })),
      PressedSpill: ($) =>
        $.run(Press.make({ entry: $.props.key, on: "spill", id: null })),
      PressedControl: ($, { id }) =>
        $.run(Press.make({ entry: $.props.key, on: "control", id })),
    },
    view: (h) => {
      const reading = h.reads.row;
      // A row the inventory no longer holds is drawn no more by the rail.
      if (!reading) return h.div.style({ display: "none" });
      const { entry, agent, receipts } = reading;
      const key = entry.key;
      const faces = rowFaces(reading);
      const { cluster } = faces;
      const entered = (id: string, where: At["in"]) =>
        RowMessage.Entered({ at: { id, in: where } });

      // One of the row's readings, the marker's or an option's: its face, the
      // reading's relation, and the selection the page's current location paints on it.
      const readingParts = (choice: Choice | null | undefined, id: string) => {
        const items = choice?.items ?? [];
        return {
          relation: relation(choice, reading.opener === id),
          selected: choice && reading.selected.includes(choice.kind) ? "" : undefined,
          face: {
            unread: unreadIn(items) > 0,
            unreadOnUser: unreadOnUser(items),
            draft: hasDrafts(items),
          },
          receipt: (choice ? receipts.get(choice.key) : null) ?? null,
          awaitsUser: awaitingUser(items),
        };
      };

      const drawnIds = new Set([...faces.direct, ...faces.options]);
      const contribution = (
        item: ContributionItem,
        primary: boolean,
        where: At["in"],
      ) => {
        const { record } = item;
        const id = controlId(record);
        const tag = contributionHostTag(record);
        const attrs = {
          id: controlDomId(key, record),
          "data-lf-margin-entry-primary": primary ? "" : undefined,
        };
        const present = PresentControl({
          offer: item.offered,
          record,
          receipt: item.receipt ?? null,
          // The entries it relates to that this row draws, not one spilled to the Page Map.
          related:
            record.relation?.kind === "entries"
              ? record.relation.keys
                  .map((related) => ({ owner: record.owner, key: related }))
                  .filter((related) => drawnIds.has(controlId(related)))
                  .map((related) => controlDomId(key, related))
              : [],
        });
        const face = entryFace(h, record);
        // A status presses nothing, so nothing lands on it either.
        return tag === "span"
          ? h.span
              .key(id)
              .attrs(offerAttributes("span", actionClass("entry", "lf-margin-entry")))
              .attrs(attrs)
              .on("focusin", entered(id, where))
              .onMount(present)
              .children(face)
          : h.button
              .key(id)
              .ref(ControlRef.at(id))
              .attrs(pressAttributes("entry", "lf-margin-entry"))
              .attrs(attrs)
              .on("focusin", entered(id, where))
              .on("click", RowMessage.PressedControl({ id }))
              .onMount(present)
              .children(face);
      };
      const notice = (item: NoticeItem) =>
        h.span
          .key(noticeId(item.offered))
          .class("lf-margin-receipt")
          .attr("data-lf-margin-receipt", item.notice.tone)
          .children(item.notice.text);

      const readingOption = (choice: Choice) => {
        const id = readingId(choice);
        const face = readingFace(choice);
        const userContext = spokenContext(choice);
        const record = readingRecord(
          entry,
          choice,
          `${countedKind(face, choice.items.length)} for ${spokenSubject(inlineText(entry.title))}${userContext ? `, ${userContext}` : ""}`,
        );
        const parts = readingParts(choice, id);
        return h.span
          .key(id)
          .ref(ReadingRef.at(id))
          .attrs({
            ...readingAttributes("lf-margin-reading-option"),
            "data-lf-kinds": choice.kind,
            "data-lf-target-selected": parts.selected,
            ...parts.relation,
          })
          .on("focusin", entered(id, "options"))
          .on(
            "click",
            record.behavior === "status"
              ? () => undefined
              : RowMessage.PressedReading({ reading: choice.key }),
          )
          .onMount(
            PresentEntry({
              entry: key,
              id,
              record,
              writesSeat: true,
              receipts: true,
              receipt: parts.receipt,
              awaitsUser: parts.awaitsUser,
              agent,
            }),
          )
          .children(entryFace(h, record, parts.face));
      };

      const direct = cluster.direct.map((item, index) =>
        item.kind === "contribution"
          ? contribution(item, cluster.hasPrimary && index === 0, "direct")
          : notice(item),
      );

      const primary = primaryReading(entry);
      const markerRecord = readingRecord(
        entry,
        primary,
        markerName(entry, reading.place),
      );
      const markerParts = readingParts(primary, MARKER);
      const marker = h.span
        .key(MARKER)
        .ref(MarkerRef)
        .attrs({
          ...readingAttributes("lf-margin-marker"),
          [KEY_SCOPE]: "margin.marker",
          hidden: faces.markerShown ? undefined : "",
          "data-lf-kinds": faces.markerKinds.map(({ kind }) => kind).join(" "),
          "data-lf-target-selected": markerParts.selected,
          ...markerParts.relation,
        })
        .on("focusin", entered(MARKER, "marker"))
        .on(
          "click",
          markerRecord.behavior === "status"
            ? () => undefined
            : RowMessage.PressedMarker(),
        )
        .onMount(
          PresentEntry({
            entry: key,
            id: MARKER,
            record: markerRecord,
            writesSeat: false,
            receipts: true,
            receipt: markerParts.receipt,
            awaitsUser: markerParts.awaitsUser,
            agent,
          }),
        )
        .children(entryFace(h, markerRecord, markerParts.face));

      const toggle = cluster.toggle;
      const moreRecord = contributionEntry({
        key: "options",
        action: "action" in toggle ? toggle.action : null,
        icon: "icon" in toggle ? toggle.icon : null,
        label: toggle.label,
        accessibleLabel: cluster.moreLabel,
        behavior: "disclosure",
        rank: "overflow",
      });
      const more = h.button
        .key(MORE)
        .ref(MoreRef)
        .attrs({
          ...withoutOffer(pressAttributes("entry", "lf-margin-more lf-margin-entry")),
          // Folded, the toggle stays while its options are open, after them: a pin
          // unfolds leftward from its right edge, so the toggle stays under the press.
          hidden: faces.moreShown ? undefined : "",
          "aria-controls": optionsId(key),
          "aria-expanded": cluster.optionsOpen ? "true" : "false",
        })
        .on("focusin", entered(MORE, "more"))
        .on("click", RowMessage.PressedMore())
        .onMount(
          PresentEntry({
            entry: key,
            id: MORE,
            record: moreRecord,
            writesSeat: true,
            receipts: false,
            receipt: null,
            awaitsUser: false,
            agent,
          }),
        )
        .children(entryFace(h, moreRecord));

      const spill = cluster.options.spill;
      const spillRecord = spill
        ? contributionEntry({
            key: "all-options",
            icon: "all",
            label: spill.label,
            behavior: "disclosure",
            rank: "overflow",
            state: "idle",
          })
        : null;
      const options = h.div
        .key("options")
        .ref(OptionsRef)
        .class("lf-margin-options")
        .attrs({
          id: optionsId(key),
          role: "group",
          "aria-label": cluster.options.label,
          hidden: cluster.options.hidden ? "" : undefined,
        })
        .children(
          cluster.options.visible.map((item) =>
            item.kind === "contribution"
              ? contribution(item, false, "options")
              : readingOption(item.choice),
          ),
          spill && spillRecord
            ? h.button
                .key(SPILL)
                .ref(SpillRef)
                .attrs({
                  ...withoutOffer(
                    pressAttributes("entry", "lf-margin-spill lf-margin-entry"),
                  ),
                  "data-lf-spill-count": String(spill.count),
                })
                .on("focusin", entered(SPILL, "options"))
                .on("click", RowMessage.PressedSpill())
                .onMount(
                  PresentEntry({
                    entry: key,
                    id: SPILL,
                    record: spillRecord,
                    writesSeat: true,
                    receipts: false,
                    receipt: null,
                    awaitsUser: false,
                    agent,
                  }),
                )
                .children(entryFace(h, spillRecord))
            : null,
        );

      return h.div
        .ref(RowRef)
        .attrs({
          class: "lf-ui lf-margin-cluster",
          "data-lf-gen": "1",
          role: "group",
          [KEY_SCOPE]: rowScope(key),
          "data-lf-margin-for": cluster.target,
          "aria-label": cluster.label,
          "data-lf-options-open": cluster.optionsOpen ? "" : undefined,
          "data-lf-options-expanded": cluster.optionsExpanded ? "" : undefined,
          "data-lf-folded": cluster.folded ? "" : undefined,
          "data-lf-state": cluster.state,
        })
        .on("focusout", ({ within }) => (within ? undefined : RowMessage.Left()))
        .onMount(RowMount({ key }))
        .children(direct, marker, cluster.folded ? [options, more] : [more, options]);
    },
  });

  // A frame or carrier the rail draws, standing as its key's box for the layout, which
  // writes where it stands (margin-carriers.js, `standHome`).
  const StandHome = Mount.make(
    "MarginRail.home",
    { args: { key: Schema.String }, beforeCommit: true },
    (box: HTMLElement, { key }) => {
      const release = host.standHome(key, box);
      return Effect.never.pipe(
        Effect.ensuring(Effect.sync(release)),
        Effect.as(Component.noop),
      );
    },
  );

  // The rail has drawn the homes the layout last published, which ends the layout's pass.
  const Placed = Command.make("MarginRail.placed", { args: {} }, () =>
    Effect.sync(() => {
      host.homesDrawn();
      return Component.noop;
    }),
  );
  const RailMessage = UiSchema.TaggedEnum({ Placed: {} });
  type RailMsg = typeof RailMessage.Type;
  type RailContent = View.Content<RailMsg, AtomRegistry.AtomRegistry>;
  type RailChildren = View.Children<RailMsg, AtomRegistry.AtomRegistry>;

  // The rail, each of its rows bound once and placed in its home.
  const RailView = Html.component({
    name: "MarginRailView",
    props: Schema.Struct({ keys: Schema.Array(Schema.String), count: Schema.Number }),
    model: Schema.Null,
    message: RailMessage,
    reads: { homes: { provider: Homes, onChange: () => RailMessage.Placed() } },
    children: ($) => ({
      rows: Component.childMany(MarginRow, {
        keys: $.props.keys,
        props: (key) => ({ key }),
      }),
    }),
  }).make({
    init: () => null,
    update: { Placed: ($) => $.run(Placed.make({})) },
    view: (h) => {
      const { keys, count } = h.props;
      const placed = new Set<string>();
      const row = (key: string) => {
        placed.add(key);
        return h.children.rows(key);
      };
      // The frames, outermost first, the innermost holding `inner`.
      const chain = (
        className: string,
        frames: readonly string[],
        inner: RailChildren,
      ): RailContent | null => {
        let node: RailContent | null = null;
        for (const frame of frames.toReversed())
          node = h.div
            .key(frame)
            .class(className)
            .onMount(StandHome({ key: frame }))
            .children(node ?? inner);
        return node;
      };
      const items = (list: LaneHome<string>["items"]): RailChildren =>
        list.map((item) =>
          item.kind === "row"
            ? row(item.row)
            : item.kind === "carrier"
              ? h.div
                  .key(item.key)
                  .class("lf-ui lf-margin-carrier")
                  .onMount(StandHome({ key: item.key }))
                  .children(item.rows.map(row))
              : chain("lf-margin-cut", item.frames, items(item.items)),
        );
      const lanes = h.reads.homes;
      const panes = lanes
        .filter((lane) => lane.key !== ROOT_LANE)
        .map((lane) => chain("lf-margin-lane", lane.frames, items(lane.items)));
      const root = items(lanes.find((lane) => lane.key === ROOT_LANE)?.items ?? []);
      // A row the layout has yet to place, which its registration brings a pass for.
      const fresh = keys.filter((key) => !placed.has(key)).map(row);
      return h.nav
        .attrs({
          class: "lf-ui lf-margin-projection",
          "data-lf-gen": "1",
          [KEY_SCOPE]: "margin",
          "aria-label": `Page Map, ${counted(count, "location")}`,
          hidden: count === 0 ? "" : undefined,
        })
        .onMount(RailMount({}))
        .children(
          // A group, not a toolbar: a toolbar is one tab stop walked across, while each
          // entry an open cluster shows takes Tab of its own and the markers walk up and
          // down.
          h.div
            .key("toolbar")
            .attrs({
              class: "lf-margin-toolbar",
              role: "group",
              "aria-label":
                "Changes, threads, items on me, delivery status, and activity",
            })
            .children(root, fresh),
          panes,
        );
    },
  });

  const MarginRail = Html.component({
    name: "MarginRail",
    props: Schema.Struct({}),
    model: Schema.Null,
    message: Schema.Never,
    reads: { rows: Rows },
  }).make({
    init: () => null,
    update: {},
    view: (h) => {
      const { keys, count } = h.reads.rows;
      return RailView(h, { key: "rail", props: { keys, count } });
    },
  });

  return { MarginRail };
}
