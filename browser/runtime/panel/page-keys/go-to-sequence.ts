/* The Go-to sequence: `g` opens one prefix grammar, and this owner holds its vocabulary.

   Visible, visually discovered targets share one generated-letter namespace, whoever
   drew them: the page, a widget, or Leaf over the page, as the floating panel's tabs
   and a thread card's Resolve are. Links, tabs, folds, editable fields, native and
   ARIA controls alongside the presses a widget or Leaf built (`DIRECT_PRESSES`,
   `PRESSABLE`), visible margin entries and the ages an author wrote in the
   page (`pageAges`) are read together in screen order and receive short prefix-free
   labels. A target
   that a key of its own presses wears that key instead, so the user learns the one key
   (`namedKey`). That key may be one of the sequence's: a target that runs a named
   destination below says so, as the floating panel's On Me tab runs `g M`'s and its
   page comment field runs `g C`'s (`data-lf-command`, which the command reference's rows
   also carry), so On Me wears `M` and the comment box wears `C`; and a jump to an edge
   of its box wears `g` or `G` while that key moves that box.
   Or it may be the page's, a key that reached the target from where the user stood as
   they pressed `g`, as `r` presses the Resolve of the thread the user is in, `c` enters
   the box it writes in there and `/` runs a menu row's Search, so the chip teaches the
   key the user presses with no `g`
   at all. Only a target that taking presses or enters wears a page key, and one target
   each key. The
   map answers such a key as it answers a code, taking the target (`pageCodes`), so
   `g` and then the key does what a click on the target does, where the user stands
   now, and a key whose chip a filter or a typed letter hides takes nothing, as a
   hidden code takes nothing. A taken target holds focus, as every target does, where
   the key alone may land elsewhere, as a timeline's arrow lands on the step it shows.
   Each such letter leaves the generated alphabet while a target wears it. The user
   chose that rule: a set key, where one is available, always stands in place of a
   generated letter.
   `readings/key-badges/hints.js` owns that map — the codes, the typed prefix, the audible walk, the scroll freeze, the revalidation before
   activation, and the chips' seats — and this owner declares the map's state
   (`goToHints`), what the scene holds, what a chip says, and what taking one does. Its
   keys and its chips are views the chrome draws (`GoToKeys`, `GoToHints`), and a press
   reaches the sequence through a Command (`goToLayer`). The lowercase kind mnemonics are separate commands
   that filter the map: `g h` shows hyperlinks, `g f` folds, `g m` margin entries, `g t`
   threads. A filter narrows the complete map, as a typed letter does
   (readings/key-badges/hints.js, `kept`), so each member keeps its code and its chip's seat; codes are
   assigned here, over the complete map, rather than by the session.

   Lowercase `g`, `j`, `k`, and `p` retain their structural meanings, while `f`, `h`, `m`,
   and `t` name filters; `i` resumes writing, `b` goes back to the last thread
   (records/thread/destination.js), `v` restores selection and `z` aligns the current
   item at the top; these are excluded from the generated alphabet. `g g` and
   `g G` glide what `u` and `d` move, a workspace's pane as well as the page, to its
   edges (panel/navigation.js, `stepReading`); from a focused thread, `g k` and `g j` place
   its card at an edge of the list; `g p` returns focus to the page while leaving open
   surfaces in place. Uppercase mnemonics remain named global destinations: `g C` Comment
   field, `g T` Threads, `g M` On Me, `g A` On <agent>, `g P` the searchable Page Map and
   `g V` Versions, and one named view, `g H`, which hides or shows the annotation layer
   (annotations/annotation-layer.js). `g T`, `g M` and `g A` open the floating panel's
   view of that name, and `g V` its Versions, through the panel's own doors (`doors`,
   panel/floating-panel.js), as its Leaf icon, tabs and menu rows open them; `g C` opens and
   focuses the panel's comment field, leaving any open view or standing mode.
   Completing one that opens a surface leaves the user in that surface, whose own Escape
   step is the way out of it — the same step for a surface the user already had, and
   none of this sequence's to declare; completing the mnemonic again closes it.

   A named destination is a row of the page's that its owner reports with no key of its
   own, naming this sequence its door and the key that completes it (`through`,
   dom/keyboard/key-reading.ts), so the command reference writes `g C` beside it; armed,
   the sequence offers every such row under that key, and arming changes which keys
   reach it, not whether its capability exists. `TARGET_KINDS`
   declares the members, label, exposure rule, and activation for each visible target
   family. `TARGET_FILTERS` declares semantic subsets of that complete map. Exact duplicate
   activation elements collapse to one candidate, while distinct overlapping actions remain
   distinct.

   Arming paints `data-lf-go-to-active` on the body and puts an overlay hint on each
   visible target. Generated targets show only their suffix; the reference retains
   that shared prefix. A moving target cannot carry a readable opaque route, so the generated
   part of the map is withheld until the scene settles. Escape removes one typed letter,
   then a filter, then closes the sequence. Armed, the sequence is a mode
   (touch-controls.js): the panel's row names it Go to beside the ✕ that takes the
   sequence off from any step, so the next key's owner is named where the user reads.
   Every key is the sequence's while it stands. Any invalid or unavailable character
   shortcut — an unassigned hint letter, an unavailable destination, an unbound chord, or
   a miss inside a filter or prefix — is consumed, closes Go-to, and shows a brief panel
   notice with standard keycaps so a mistyped chord neither fires an unrelated page
   command nor lets the next keystroke accidentally fire a different Go-to target. Any
   other key it has no use for (a function key, an arrow, a modified browser shortcut)
   closes it quietly and keeps the browser's answer, as ↓ scrolls the page and ⌘C
   copies. Where Leaf has a command of its own for that key, as ↓ walks a row of
   Threads, the key's next press runs it.

   A press may deliberately leave layers standing while moving focus outside them. That is
   not an Escape rung, because it gives no layer back. The Go-to address states what
   remains open: `g p` returns to the document and keeps the panel's open view.

   A destination declares no way back. `g T`, `g M` and `g A` may exchange one of
   the panel's views for another, and the surface the user ends in owns the one step that
   takes it off again — the same step whichever door opened it, and the same for a
   surface they already had. Exchanging one for another is lateral, so the one replaced
   is not put back; the user reaches it the way they reached it the first time.

   The Go-to sequence has no timeout. The user is not charged a time limit for reading
   the hints just painted. */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Context,
  Effect,
  Equal,
  Html,
  Layer,
  Mount,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { contents } from "../../lib/effect-helpers.js";
import { nativePress, spell } from "../../dom/keyboard/bindings.js";
import {
  GO_TO_OPEN,
  type KeyRow,
  type KeyScope,
} from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows, SayRan } from "../../dom/keyboard/key-scopes.js";
import { scopesAround } from "../../dom/keyboard/key-location.js";
import { askKey } from "../../dom/keyboard/outside-keys.js";
import { keyReading, sayKeys } from "../../dom/keyboard/shown-keys.js";
import { keyBadgePlacement } from "../../readings/key-badges/key-badge-placement.js";
import { drawnBox, layoutWindow, shownWindow } from "../../dom/geometry.js";
import { overlaps } from "../../lib/rect.js";
import {
  createHintSession,
  HINT_KEYS,
  codedHints,
  hintChips,
  hintState,
  hintWalkRows,
} from "../../readings/key-badges/hints.js";
import type {
  ChipFace,
  HintMeasure,
  HintSessionOptions,
} from "../../readings/key-badges/hints.js";
import { objectIds } from "../../base/ids.js";
import { PAGE_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import { drawnByWidget, PRESSABLE } from "../../dom/widget-elements.js";
import {
  DIRECT_PRESSES,
  MEDIA_ZOOM_IMAGE,
  TEXT_BOX,
} from "../../dom/control-selectors.js";
import { beginReplyAt } from "../../records/thread/replies.js";
import { takesNoWords } from "../../records/comment-field.js";
import { labelText } from "../../dom/control-labels.js";
import { actionClass } from "../../lib/control-faces.js";
import { actionPress } from "../../lib/controls.js";
import { actionName } from "../../lib/icon-paths.js";
import { layoutPx } from "../../lib/keeps.js";
import { generatedOver, inChrome } from "../../base/ui-marks.js";
import { focusedThreadTarget } from "../../records/thread/focus.js";
import { focusBox } from "../../dom/focus-box.js";
import { focusDestination, focused, onCurrentLocation } from "../../dom/focus.js";
import { createStateAtom, readAtom, type AtomRead } from "../../base/state-atom.js";
import { letGo } from "../../dom/focus-layers.js";
import {
  onDocumentKeyboardFocus,
  takesLetters,
  typesText,
} from "../../dom/focus-targets.js";
import { addressableSays } from "../../readings/addressable-names.js";
import {
  Notifications,
  type NotificationsService,
} from "../../transport/notifications.js";
import { getService } from "../../base/document-context.js";
import { inPage, pageQueryAll } from "../../readings/passages.js";
import { readingRegionFor } from "../../readings/reading-regions.js";

import { repaint } from "../../dom/repaint.js";
import { landGlides } from "../../dom/scrolling.js";
import { hearScrollsAround } from "../../dom/arrivals.js";
import { counted, labelWords } from "../../lib/words.js";
import { closestAcross, drawn } from "../../lib/shadow-tree.js";
import { scrollToElement } from "../../features/anchor-travel.js";
import { placeThreadEdge, readingStepAt, stepReading } from "../navigation.js";

// The key that arms the sequence, which every chip prints first.
const GO_TO_KEY = "g";

// Construct the command vocabulary once; boot mounts the viewport listeners after
// the chrome is attached. Panel, margin, and scroll effects enter as capabilities.
type TargetMember = {
  kind: string;
  member: Element;
  go: () => unknown;
  exposure: "self" | "across";
  presses: boolean;
};

// `words` names one target it keeps and many, as `counted` takes them (lib/words.js).
type TargetFilter = {
  id: string;
  key: string;
  words: [string, string];
  // Whether the filter keeps `target`, with `entryKind` saying a margin entry's kind.
  matches: (
    target: TargetMember,
    entryKind: (member: Element) => string | null,
  ) => boolean;
};

type NamedKey = {
  code: string;
  binding?: string;
  presses?: boolean;
};

type Placed = {
  rect: { top: number; left: number };
  order: number;
};

// A member of the map: a visible target, where its chip asks to stand, and its code.
type GoToCandidate = TargetMember & {
  code: string;
  order: number;
  rect: NonNullable<ReturnType<ReturnType<typeof keyBadgePlacement>["badgeBox"]>>;
  at: { left: number; top: number };
  named: NamedKey | null;
};
// The map Go-to's keys and chips read (readings/key-badges/hints.js, `hintState`).
const goToHints = hintState<GoToCandidate>({
  id: "navigation.target",
  choose: { title: "go to target" },
});
/** The measuring of the go-to map's scene, which the sequence's session does
 *  (`createGoToSequence`) and the application provides (`goToLayer`). */
class GoToMeasure extends Context.Service<GoToMeasure, HintMeasure>()(
  "leaf/GoToMeasure",
) {}
/** The eye's copy of the go-to map, which the chrome draws (document-root.js). The live
 *  region and the Tab walk give the same map. */
export const GoToHints = hintChips(
  "GoToHints",
  goToHints,
  "lf-ui lf-key-chips lf-go-to-hints",
  GoToMeasure,
);
// Whether the sequence is armed, which its scope's `at` and its rows' `when` read
// through `get`, so the keys follow it as it arms and rests.
const armed = createStateAtom(false);
// The kind filter the user has asked for, which the sequence's rows and words read
// through `get`, as they read the letters typed (`goToHints`).
const targetFilter = createStateAtom<TargetFilter | null>(null);
/** What the field says while the sequence waits for a key and its map holds no member,
 *  the page's targets or a filter's being out of view, or null: useful state for as
 *  long as the sequence waits, not a four-second event, since without it the next key
 *  would go to Go-to with nothing on screen saying so. Whether the map holds a member is
 *  the map's own answer from the reading it already holds (hints.js, `offered`), which
 *  until the map is read is that it may, so the field says nothing yet. */
export const goToWords = (get: AtomRead) =>
  get(armed.atom) && !get(goToHints.offered)
    ? `No visible ${get(targetFilter.atom)?.words[1] ?? "targets"}`
    : null;
// The page keys targets have worn as their codes since the sequence armed
// (`namedKey`), which the map answers beside its letters (`navigation.target`). Until
// the map is read none is (hints.js, `arm`); a key typed sooner enters `onGoToMiss`,
// which reads the map synchronously (`hints.ready`) so a fast page-keyed press still
// takes its target before reporting a miss.
const pageCodes = createStateAtom<readonly string[]>([], {
  equals: (a, b) => a.length === b.length && a.every((code, at) => code === b[at]),
});

type GoToOptions = {
  heldByMode: (element: Element) => boolean;
  openPageMap: () => unknown;
  marginEntries: {
    visibleMarginEntries: () => HTMLElement[];
    activateMarginEntry: (element: HTMLElement) => unknown;
    marginEntryKind: (element: Element) => string | null;
  } | null;
  // The box `c` enters from where the user is (annotations/composing/surface.ts,
  // `commentBadge`), which wears `c`'s key.
  commentBox: (get: AtomRead) => Element | null;
};

// ---------- the sequence's keys ----------
// One-off direct travel is one vocabulary too. Each destination is a row of the page's
// that its owner reports and runs, naming Go-to its door (`through`), such as the
// floating panel's views and Resume writing: Go-to offers every such row the keyboard
// holds, whoever reports it, so the mnemonic does what the owner's own press does: it
// completes the navigation step or closes the named panel already open, with the
// liveness, landing and close its owner keeps: Go-to's row passes the press on to the
// owner's (`passes`, dom/keyboard/key-reading.ts), which the keyboard presses in its
// place, and rests. The Page Map is Go-to's own.
const PAGE_MAP: KeyRow = {
  command: "navigation.page-map",
  title: "Page Map dialog",
  keys: [],
  through: { command: GO_TO_OPEN, binding: "Shift+p" },
  does: "runs",
};
// Read from the scopes the keyboard holds (shown-keys.ts, `keyReading`), which Go-to's
// own scope joins as it arms; the equality stops that at this reading, which no row of
// Go-to's own changes.
const reportedDestinations = Atom.make((get): readonly KeyRow[] =>
  (keyReading(get)?.input.scopes ?? []).flatMap(({ stands, rows }) =>
    stands === "page"
      ? rows.filter(({ through }) => through?.command === GO_TO_OPEN)
      : [],
  ),
).pipe(Atom.withEquality(Equal.equals));
const destinationRows = (get: AtomRead) => get(reportedDestinations);
// Ask for the destination `command` as its own row, where it reports one.
const reach = (command: string, binding: string | null) =>
  askKey({ scope: "page", command }, binding);

// `g g` and `g G` take the box the user reads to its edges, and the page shows each
// where it goes: a jump at that box's corner, as a thread's jumps over its messages
// stand in its box (records/thread/thread-view.js, `jump`), wearing its key as its
// chip (`namedKey`). A jump stands while the sequence does, on a box of the page's
// own, and only where its step would move that box, as a thread's shows only while
// messages stand past its edge. In Leaf's own surfaces, as a thread's view, the
// surface's own jumps stand there already, and the one whose box the step moves wears
// the key in place of a generated letter. A press on one does what its key does
// and keeps focus where it was. A pointer press is an act like any other, so it ends
// the region the reading keys chose (readings/reading-regions.ts,
// `chooseReadingRegion`), and where that region stood beside a page that scrolls, the
// press may take another box than the one the jump stood at. That rare path keeps the
// press to the key's one route. Rejected: a press stepping the box the jump stood at,
// which needed care of its own where that box had since stopped scrolling, and
// skipped the region choice the key records.
const PAGE_EDGES = [
  { id: "navigation.page.top", binding: "g", amount: -Infinity, action: "top" },
  {
    id: "navigation.page.bottom",
    binding: "Shift+g",
    amount: Infinity,
    action: "bottom",
  },
];
const edgeRow = ({ id, binding, action }: (typeof PAGE_EDGES)[number]): KeyRow => ({
  command: id,
  title: actionName(action),
  keys: [binding],
  does: "runs",
  travels: true,
});

const MARGIN_TARGET_KIND = "Margin entry";
const TARGET_FILTERS: TargetFilter[] = [
  {
    id: "margin-entries",
    key: "m",
    words: ["margin entry", "margin entries"],
    matches: ({ kind }) => kind === MARGIN_TARGET_KIND,
  },
  {
    id: "threads",
    key: "t",
    words: ["thread", "threads"],
    // A widget's `<ThreadMark />` carries its threads in place of a margin row
    // (threads.ts), so a mark holding threads is a thread as a comment row is.
    matches: ({ kind, member }, entryKind) =>
      kind === MARGIN_TARGET_KIND
        ? entryKind(member) === "comment"
        : member.matches("[data-lf-thread-mark][data-lf-has-threads]"),
  },
  {
    id: "hyperlinks",
    key: "h",
    words: ["hyperlink", "hyperlinks"],
    matches: ({ kind }) => kind === "Link",
  },
  {
    id: "folds",
    key: "f",
    words: ["fold", "folds"],
    matches: ({ kind }) => kind === "Fold",
  },
];
const THREAD_EDGE_KEYS = ["k", "j"];
const PAGE_RETURN_KEYS = ["p"];
const PAGE_EDGE_KEYS = PAGE_EDGES.map(({ binding }) => binding);
const FILTER_KEYS = TARGET_FILTERS.map(({ key }) => key);
// Every key a row of the sequence's own declares, the map's letters apart: each
// destination's among them, as its row names Go-to its door.
const ownKeys = (get: AtomRead) =>
  new Set([
    ...THREAD_EDGE_KEYS,
    ...PAGE_RETURN_KEYS,
    ...PAGE_EDGE_KEYS,
    ...FILTER_KEYS,
    ...destinationRows(get).flatMap(({ through }) =>
      through ? [through.binding] : [],
    ),
    "Tab",
    "Shift+Tab",
    "Enter",
    "Escape",
  ]);
// The map's letters: the alphabet's but those a row of the sequence's own binds.
const goToHintKeys = (own: ReadonlySet<string>) =>
  HINT_KEYS.filter((key) => !own.has(key));
// Every complete route starts with the same stable prefix. A partial generated hint is
// added to the live sequence so the chips can paint how far it has advanced.
const sequenceKeys = (get: AtomRead) => [
  spell(GO_TO_KEY),
  ...filterKeys(get),
  ...get(goToHints.typed.atom),
];
const filterKeys = (get: AtomRead) => {
  const filter = get(targetFilter.atom);
  return filter ? [filter.key] : [];
};

const atGoToTargets = (get: AtomRead) =>
  !get(targetFilter.atom) && !get(goToHints.typed.atom);
// Whether Escape has a letter or a filter to take back before it closes the sequence.
const stepsBack = (get: AtomRead) => !atGoToTargets(get);

// The way in to the sequence, which the page answers wherever the user is, and Go-to's
// own destination, the Page Map. The `g` the user presses is the letter every chip
// prints first.
const GO_TO_DOOR: KeyScope = {
  scope: "page",
  stands: "page",
  title: null,
  rows: [
    {
      command: GO_TO_OPEN,
      title: "go to",
      description: "Show hints for targets, panels and page edges",
      keys: [GO_TO_KEY],
      does: "runs",
    },
    PAGE_MAP,
  ],
};
const goToWalkRows = hintWalkRows(goToHints);
// Armed, the sequence is one scope standing over whatever the user is in: generated
// visible targets, named destinations, structural placements, and its own way out.
// Structural and named rows stand only before a hint prefix; once a generated route
// has begun, only valid continuations, audible browsing, activation, and backing
// remain. It claims every key, so a key no row binds is its miss
// (`navigation.go-to.miss`) and closes the sequence rather than falling through to a
// page command whose letter happened to match it; `?` still answers. A row that can't
// run keeps its key all the same, so its miss is reported too.
const GO_TO_CLOSE = "navigation.go-to.close";
const GO_TO_MISS = "navigation.go-to.miss";
const goToScopes = Atom.make((get): readonly KeyScope[] => {
  if (!get(armed.atom)) return [GO_TO_DOOR];
  const at = atGoToTargets(get);
  const typed = get(goToHints.typed.atom);
  const back = stepsBack(get);
  const filter = get(targetFilter.atom);
  const there = (live: boolean): KeyRow["does"] => (live ? "runs" : "unavailable");
  return [
    GO_TO_DOOR,
    {
      scope: "go-to",
      stands: "over",
      title: "Go to",
      claims: "all",
      mode: {
        says: filter ? `Go to · ${filter.words[1]}` : "Go to",
        exit: GO_TO_CLOSE,
      },
      rows: [
        // A focused thread is one place, so its two placements complete the sequence
        // without naming a list or taking a digit: k/j place the card inside its panel
        // rather than moving the document to the passage the card is about.
        ...THREAD_EDGES.map(({ command, key, title }) => ({
          command,
          title,
          keys: [key],
          does: there(at && Boolean(focusedThreadTarget(get))),
          travels: true,
        })),
        // This changes focus without unwinding an open surface.
        {
          command: "navigation.page.focus",
          title: "page",
          keys: PAGE_RETURN_KEYS,
          does: there(at),
        },
        // Every letter of the scene's alphabet stands while the map does, and a page
        // key a target wears is answered as its code, spelled as its chip spells it.
        {
          command: "navigation.target",
          title: "visible target",
          keys: [
            ...new Set([
              ...(typed ? HINT_KEYS : goToHintKeys(ownKeys(get))),
              ...get(pageCodes.atom),
            ]),
          ],
          label: "letters",
          does: "runs",
          travels: true,
          listed: "keys",
        },
        ...TARGET_FILTERS.map(({ id, key, words }) => ({
          command: `navigation.target.filter.${id}`,
          title: `Show only visible ${words[1]}`,
          keys: [key],
          does: there(at),
        })),
        ...goToWalkRows(get),
        ...destinationRows(get).flatMap(
          ({ command, title, description, through, does }) =>
            through
              ? [
                  {
                    command,
                    title,
                    ...(description !== undefined && { description }),
                    keys: [through.binding],
                    does: at ? does : "unavailable",
                    travels: true,
                    // A copy of the owner's row, which the press passes on to
                    // and which says it ran (keyboard.ts, `PressedKeys`).
                    through,
                  },
                ]
              : [],
        ),
        ...PAGE_EDGES.map((edge) => ({ ...edgeRow(edge), does: there(at) })),
        {
          command: "navigation.go-to.back",
          title: typed ? "back one letter" : "all targets",
          keys: back ? ["Escape"] : [],
          does: there(back),
        },
        // The mode's way out, live at every step so the panel's Close takes the
        // sequence off from any of them; Escape reaches it once nothing is left to back.
        {
          command: GO_TO_CLOSE,
          title: "close Go to",
          keys: back ? [] : ["Escape"],
          does: "runs",
        },
        {
          command: GO_TO_MISS,
          title: "no such target",
          keys: [],
          does: "runs",
          misses: true,
          listed: "never",
        },
      ],
    },
  ];
}).pipe(Atom.withEquality(Equal.equals));
const THREAD_EDGES = [
  {
    command: "navigation.thread.top",
    key: "k",
    edge: "start",
    title: "Put the focused thread at the top of its list",
  },
  {
    command: "navigation.thread.bottom",
    key: "j",
    edge: "end",
    title: "Put the focused thread at the bottom of its list",
  },
] as const;

const GoToScopes = UiAtom.share(goToScopes, { name: "GoToScopes" });
/** A press of one of the sequence's rows, with the key that pressed it. */
class PressGoTo extends Command.Service<PressGoTo>()("leaf/PressGoTo", {
  args: {
    scope: Schema.String,
    command: Schema.String,
    binding: Schema.NullOr(Schema.String),
  },
}) {}
/** The sequence's Command and the measuring of its map's scene, which the application
 *  provides. The sequence is the chrome's (`createGoToSequence`), which the application
 *  makes once the document's root has mounted, after the root's layers are built, so
 *  each asks for it as it runs, and the map's layer, which draws from the root's first
 *  draw, measures nothing before the sequence stands. A key a row holds while its input
 *  arrives, as `g V` before the saved reading, is no miss. */
export const goToLayer = (
  sequence: () =>
    | Pick<ReturnType<typeof createGoToSequence>, "pressRow" | "measureHints">
    | undefined,
) =>
  Layer.mergeAll(
    Layer.succeed(GoToMeasure, {
      drawn: () => sequence()?.measureHints.drawn(),
      moved: () => sequence()?.measureHints.moved(),
    }),
    PressGoTo.toLayer(
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        const say = yield* Notifications;
        return ({ scope, command, binding }) =>
          Effect.sync(() => {
            const held = registry
              .get(goToScopes)
              .some(({ rows }) =>
                rows.some(
                  ({ does, keys }) =>
                    does === "pending" && binding !== null && keys.includes(binding),
                ),
              );
            if (command === GO_TO_MISS && held) return;
            sequence()?.pressRow(scope, command, binding, say);
          });
      }),
    ),
  );
const GoToKeysMessage = UiSchema.TaggedEnum({
  Pressed: {
    scope: Schema.String,
    command: Schema.String,
    binding: Schema.NullOr(Schema.String),
  },
});
/** The sequence's keys, reported while the chrome draws them (document-root.js). */
export const GoToKeys = Html.component({
  name: "GoToKeys",
  model: Schema.Null,
  message: GoToKeysMessage,
  reads: { scopes: GoToScopes },
}).make({
  init: () => null,
  update: {
    Pressed: ($, press) => $.run(PressGoTo.make(press)),
  },
  view: (h) =>
    contents(
      h,
      h.reads.scopes.map((scope) =>
        KeyScopeRows(h, {
          key: scope.scope,
          props: { scope },
          onEmit: {
            Pressed: ({ command, binding }) =>
              GoToKeysMessage.Pressed({ scope: scope.scope, command, binding }),
          },
        }),
      ),
    ),
});

// The page's jumps the view drew (`GoToJumps`), by the command of the edge each takes
// the page to, which the sequence stands while it does (`standPageJumps`). A jump drawn
// stands out of sight until the sequence stands it.
const drawnJumps = new Map<string, HTMLElement>();
const StandJump = Mount.make(
  "GoToJumps.stand",
  { args: { command: Schema.String }, beforeCommit: true },
  // Stands for as long as the view draws the jump, and leaves the map as it goes. It
  // asks for no Scope, which a Mount running before the commit can't take.
  (jump: HTMLElement, { command }) =>
    Effect.suspend(() => {
      jump.style.display = "none";
      drawnJumps.set(command, jump);
      return Effect.never.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (drawnJumps.get(command) === jump) drawnJumps.delete(command);
          }),
        ),
      );
    }).pipe(Effect.as(Component.noop)),
);
const JumpsMessage = UiSchema.TaggedEnum({ Pressed: { command: Schema.String } });
/** The page's jumps to its top and bottom, which the chrome draws before the chips
 *  that name them, so those anchor to them (document-root.js). A press does what the
 *  edge's key does and keeps focus where it was. It runs the edge's command as a press
 *  on any command's button does: under no key, and without the confirmation that
 *  answers the key (`confirmKey`). */
export const GoToJumps = Html.component({
  name: "GoToJumps",
  model: Schema.Null,
  message: JumpsMessage,
}).make({
  init: () => null,
  update: {
    Pressed: ($, { command }) => {
      const edge = PAGE_EDGES.find(({ id }) => id === command);
      return edge
        ? $.run(SayRan.make({ row: edgeRow(edge), binding: null })).run(
            PressGoTo.make({ scope: "go-to", command, binding: null }),
          )
        : $.model;
    },
  },
  view: (h) =>
    h.div.class("lf-ui lf-go-to-jumps").children(
      PAGE_EDGES.map((edge) =>
        actionPress(
          h,
          "mark",
          "lf-page-jump",
          undefined,
          { action: edge.action, key: edge.id },
          (press) =>
            press
              .attr("data-lf-bar", "")
              .attr("data-lf-command", edge.id)
              .attr("data-lf-jump", edge.amount < 0 ? "start" : "end")
              .on("mousedown", () => undefined, { preventDefault: "always" })
              .on("click", JumpsMessage.Pressed({ command: edge.id }))
              .onMount(StandJump({ command: edge.id })),
        ),
      ),
    ),
});

export function createGoToSequence({
  heldByMode,
  openPageMap,
  marginEntries,
  commentBox,
}: GoToOptions) {
  // ---------- the g sequence: visible targets ----------
  // These queries declare which actions join the generated namespace, read across the
  // whole document: the page's own, the apparatus a widget generated, as lf-toc's map of
  // links is, and Leaf's chrome over the page, as a link in an agent's message or the
  // floating panel's tabs and Close are. What the user can't see or press stays out of
  // the map by the visibility and exposure tests every member passes
  // (`visibleCandidates`), so a surface Leaf keeps closed or covered adds no hint. So
  // does the part of the panel's row Go-to holds while it stands, its ✕ and the field's
  // Close (`heldByMode`), which would only end Go-to, as Escape does.
  const links = (): HTMLAnchorElement[] => pageQueryAll<HTMLAnchorElement>("a[href]");
  // The tabs rather than their panels: the visible choice is what wears the hint and
  // what the user is on afterwards. `role=tab` is the platform vocabulary, so an
  // authored tab pattern and lf-tabs take the same route without naming a widget family.
  const tabs = (): HTMLElement[] => pageQueryAll<HTMLElement>('[role="tab"]');
  // The summaries rather than the boxes they head: a summary is what the user is on,
  // what a chip sits beside, and the only part of a disclosure the platform gives a key to —
  // so a <details> whose author wrote no summary has no visible target here. Every
  // disclosure and not the shut ones, for the reason above: a list counting what is shut
  // means a different section the moment one of them opens.
  const disclosures = (): HTMLElement[] =>
    pageQueryAll<HTMLElement>("details > summary");
  // The ages an author wrote in the page's own content, the `lf-age` elements in the
  // page outside what a widget wrote, which is words a module marks as its own
  // (`generatedOver`) and the body of a widget that draws all its content
  // (dom/widget-elements.js, `drawnByWidget`), and the time in each message's head. Neither
  // takes focus, so this is the keyboard's way to when it was. A row the panel or an
  // activity list draws adds no hints. Arriving stands in for Tab (`step`), so the time
  // shows its clock time at once, which is what the user went there for.
  const pageAges = (): Element[] => [
    ...pageQueryAll("lf-age").filter(
      (age) => inPage(age) && !generatedOver(age, null) && !drawnByWidget(age),
    ),
    ...pageQueryAll(".lf-msg-meta > time"),
  ];
  // Controls across the page, widgets and Leaf chrome share the canonical native/ARIA
  // press vocabulary (`DIRECT_PRESSES`) beside declared `PRESSABLE` hosts, excluding text
  // fields (owned by `Field`, so read-only text boxes never fall through here) and gutter
  // line buttons (which stand for diff lines owned by Select mode, control-faces.js).
  const gutterClass = actionClass("gutter");
  const controls = (): HTMLElement[] =>
    pageQueryAll(`${DIRECT_PRESSES}, ${PRESSABLE}, ${MEDIA_ZOOM_IMAGE}`).filter(
      (control): control is HTMLElement =>
        control instanceof HTMLElement &&
        !control.classList.contains(gutterClass) &&
        !typesText(control),
    );
  // Editable text fields — thread reply boxes, the anchored comment box, search fields and authored
  // inputs — read from the canonical `typesText` contract, excluding nested
  // contenteditable descendants and read-only fields, so Go-to can land the caret
  // directly in a reply or filter box. A wired Leaf field temporarily closed by a
  // mode (`takesNoWords`, such as the floating panel's comment or reply box while
  // Go-to stands) stays in the map because taking it leaves the mode and opens it.
  const FIELD_SELECTOR =
    `${TEXT_BOX}, input, ` +
    '[contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"]';
  const editableField = (field: Element): field is HTMLElement =>
    field instanceof HTMLElement &&
    typesText(field) &&
    !(field.isContentEditable && field.parentElement?.isContentEditable) &&
    (!("readOnly" in field && field.readOnly) || takesNoWords(readAtom, field)) &&
    !field.hasAttribute("readonly") &&
    field.getAttribute("aria-readonly") !== "true";
  const fields = (): HTMLElement[] =>
    pageQueryAll(FIELD_SELECTOR).filter(editableField);

  // A link keeps the platform activation that its author wrote. Fragment travel owns
  // arrival for every activation route; the sequence only names the new tab a link's
  // `target` opens. A cancelled click has replaced that navigation step with one of its
  // own.
  function followLink(link: HTMLAnchorElement) {
    const activation = { prevented: false };
    link.addEventListener(
      "click",
      (event) => (activation.prevented = event.defaultPrevented),
      {
        capture: true,
        once: true,
      },
    );
    link.click();
    if (activation.prevented) return;
    if (link.target === "_blank") {
      const name =
        link.getAttribute("aria-label")?.trim() || addressableSays(link) || "Link";
      getService(Notifications).announce(`Opened ${name} in a new tab`);
    }
  }

  // A press hint is an activation and an arrival. Reveal first so a nested control can open
  // the panel that holds it, then focus and use its native activation: `<select>` opens
  // its picker, range/slider/media controls focus for their own keyboard step, and every
  // other press runs its click path so pointer and keyboard remain one behavior.
  const FOCUS_ONLY_CONTROLS =
    'audio[controls], video[controls], [role="slider"], [role="spinbutton"], [role="separator"]';
  function press(control: HTMLElement) {
    scrollToElement(control, undefined, "nearest");
    focusDestination(control, "press");
    if (control instanceof HTMLSelectElement) {
      try {
        control.showPicker?.();
      } catch {
        // Focus still lands on the select so Space or Arrow keys open it.
      }
      return;
    }
    if (
      (control instanceof HTMLInputElement && control.type === "range") ||
      control.matches(FOCUS_ONLY_CONTROLS)
    )
      return;
    nativePress(control)?.();
  }
  function enterField(field: HTMLElement) {
    const id = field.getAttribute("data-lf-command");
    const destination =
      id && destinationRows(readAtom).find((row) => row.command === id);
    if (destination && destination.does === "runs") {
      reach(destination.command, null);
      return;
    }
    scrollToElement(field, undefined, "nearest");
    focusDestination(field, "press");
    beginReplyAt(field);
  }

  const goToEdge = (edge: (typeof PAGE_EDGES)[number]) => {
    setGoToSequence(false); // before the travel, so the arrival's own scrolling paints nothing
    stepReading(edge.amount, "page");
  };
  // The step each edge's key would take, read as the scene is (`standPageJumps`).
  let edgeSteps: Map<
    (typeof PAGE_EDGES)[number],
    ReturnType<typeof readingStepAt> | null
  > = new Map();
  // Stands each jump the view drew (`GoToJumps`) at its corner of what the window shows
  // of the box its step would move, in the room the chrome leaves in the jump's column,
  // as the writing beacon stands (annotations/annotation-overlay/writing-beacon.js): one
  // margin in from each edge, the top's below the head room and any sticky header the
  // page declares (`--lf-top-covered`) and the bottom's above the device's safe area, so
  // the bottom's sits over the floating panel only where the panel covers that column. A
  // jump stands only where that room holds it, margin included. Hides the rest. Read
  // with the scene the sequence maps (`visibleCandidates`), so a scroll or a resize
  // under the sequence moves them as it moves the chips. It writes only their styles.
  function standPageJumps() {
    const view = layoutWindow();
    edgeSteps = new Map(
      PAGE_EDGES.map((edge) => [
        edge,
        armed.peek() ? readingStepAt(edge.amount) : null,
      ]),
    );
    for (const edge of PAGE_EDGES) {
      const jump = drawnJumps.get(edge.id);
      if (!jump) continue;
      const step = edgeSteps.get(edge);
      const room = step && !inChrome(step.box) && jumpRoom(jump, step.shown);
      jump.style.display = room ? "" : "none";
      if (!room) continue;
      jump.style.right = layoutPx(view.right - room.right);
      if (edge.amount < 0)
        jump.style.top = `max(var(--lf-top-covered), ${layoutPx(room.top)})`;
      else
        jump.style.bottom = `max(var(--lf-safe-bottom), ${layoutPx(view.bottom - room.bottom)})`;
    }
  }
  // The room `jump` has at the corners of `shown`, or null where it can't hold the jump.
  function jumpRoom(
    jump: HTMLElement,
    shown: NonNullable<ReturnType<typeof readingStepAt>>["shown"],
  ) {
    const style = getComputedStyle(jump);
    const reach =
      parseFloat(style.width) +
      parseFloat(style.marginLeft) +
      parseFloat(style.marginRight);
    const room = shownWindow({
      within: shown,
      across: { left: shown.right - reach, right: shown.right },
    });
    return room.height >= reach ? room : null;
  }

  const EDGE_TARGET_KIND = "Page edge";
  const PRESSING: Set<unknown> = new Set([press, followLink, enterField]);
  /* Each declaration binds native activation to its actual selected element before
   * heterogeneous target families join the shared map. A member `presses` where taking
   * it activates or enters it (a control, link, tab, or field), so a page key that
   * reaches it can be its code (`namedKey`); a fold taken is only revealed and focused,
   * and an age focused. */
  const targetKind = <E extends Element>(
    kind: string,
    list: () => E[],
    go: (element: E) => unknown,
    exposure: "self" | "across" = "across",
  ) => ({
    list: (): TargetMember[] =>
      list().map((member) => ({
        kind,
        member,
        go: () => go(member),
        exposure,
        presses: PRESSING.has(go),
      })),
  });
  const TARGET_KINDS = [
    targetKind(
      EDGE_TARGET_KIND,
      // Every jump drawn; the scene keeps those standing, as it keeps any shown target.
      () => [...drawnJumps.values()],
      // Taking a target has put the sequence away already (`take`).
      (jump) => {
        const edge = PAGE_EDGES.find(({ id }) => drawnJumps.get(id) === jump);
        if (edge) stepReading(edge.amount, "page");
      },
    ),
    ...(marginEntries
      ? [
          targetKind(
            MARGIN_TARGET_KIND,
            marginEntries.visibleMarginEntries,
            marginEntries.activateMarginEntry,
            "self",
          ),
        ]
      : []),
    targetKind("Tab", tabs, press),
    targetKind("Link", links, followLink),
    targetKind("Fold", disclosures, (summary) => {
      scrollToElement(summary.parentElement, undefined, "nearest");
      focusDestination(summary, "move");
    }),
    targetKind("Field", fields, enterField),
    targetKind("Control", controls, press),
    targetKind("Time", pageAges, (age) => focusDestination(age, "step")),
  ];
  // The keys that reach the page's commands from where the user stood as they pressed
  // `g`, read from the keyboard's reading before the sequence takes the keyboard, and the
  // box `c` entered from there; null while it rests. Each key is kept by its command,
  // with the scope that took it where that scope works only in the element carrying its
  // name (`around`), as a thread's does: a key in it presses the control of that drawing
  // alone, so another drawing's control naming the same command wears no key of it.
  type PageKey = { binding: string; around: string | null };
  let pageKeys: {
    byCommand: ReadonlyMap<string, readonly PageKey[]>;
    entered: Element | null;
  } | null = null;
  const readPageKeys = (get: AtomRead) => {
    const current = keyReading(get);
    const around = new Set(
      current?.input.scopes.flatMap(({ scope, stands }) =>
        stands === "around" ? [scope] : [],
      ),
    );
    const byCommand = new Map<string, PageKey[]>();
    for (const { binding, to } of current?.reading.bindings ?? [])
      byCommand.set(to.command, [
        ...(byCommand.get(to.command) ?? []),
        { binding, around: around.has(to.scope) ? to.scope : null },
      ]);
    return { byCommand, entered: commentBox(get) };
  };
  // Whether a target may wear `binding`, a page key that reaches it: a key a chip
  // spells as one keycap, which the map answers as it answers a code's letter, and
  // which no row of the sequence's own declares (`own`).
  const wearable = (binding: string, own: ReadonlySet<string>) =>
    [...spell(binding)].length === 1 && !own.has(binding);

  const visibleWords = (member: Element) =>
    member instanceof HTMLElement ? labelWords(member.innerText) : "";
  const placeholderWords = (member: Element) =>
    member.getAttribute("placeholder")?.trim() || "";
  /* Anchor a field's Go-to chip at the start of its text area inside its padding and
   * border, so a chip centered on `at` stays inside the field and its surrounding card
   * regardless of whether the field is empty, drafted, or a closed shadow component. */
  const fieldAnchor = (
    member: Element,
    rect: { left: number; top: number; right: number; bottom: number },
  ) => {
    const inner = member.shadowRoot?.querySelector("input, textarea") ?? member;
    const style = getComputedStyle(inner);
    const box = inner === member ? rect : inner.getBoundingClientRect();
    const padLeft =
      (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.borderLeftWidth) || 0);
    const padTop =
      (parseFloat(style.paddingTop) || 0) + (parseFloat(style.borderTopWidth) || 0);
    return {
      left: Math.min(rect.right, Math.max(rect.left, box.left + padLeft)),
      top: Math.min(rect.bottom, Math.max(rect.top, box.top + padTop)),
    };
  };
  const nativeInputWords = (member: Element) => {
    if (!(member instanceof HTMLInputElement)) return "";
    if (member.type === "image") return member.alt.trim();
    if (member.type === "button" || member.type === "submit" || member.type === "reset")
      return member.value.trim();
    return "";
  };
  // What the walk says a target is (`describe`): the label its author or the platform
  // gives it, else its words, else its kind. Read as the walk reaches the target rather
  // than as the map is read, since reading words can walk the passage a target stands
  // in, and the map is read on every press of `g`.
  const saysOf = ({ member, kind }: { member: Element; kind: string }) =>
    member.getAttribute("aria-label")?.trim() ||
    labelText(member) ||
    nativeInputWords(member) ||
    addressableSays(member) ||
    placeholderWords(member) ||
    visibleWords(member) ||
    kind;

  function visibleCandidates() {
    standPageJumps();
    const own = ownKeys(readAtom);
    const alphabet = goToHintKeys(own);
    const placement = keyBadgePlacement();
    const view = layoutWindow();
    const seen: Set<Element> = new Set();
    const found = [];
    for (const [order, entry] of TARGET_KINDS.entries())
      for (const candidate of entry.list()) {
        const { member } = candidate;
        // A role=tab anchor or link is one activation surface, not two: TARGET_KINDS
        // orders the more specific meaning first, so skip already-claimed or detached
        // elements before paying for layout or visibility checks.
        if (seen.has(member) || !member.isConnected) continue;
        // Before any test of view, so a member out of view is heard too
        // (dom/arrivals.js, `hearScrollsAround`).
        hearScrollsAround(member);
        // A member whose box shares no pixel with the window is unseen, as `badgeBox`
        // would find, and reading its box costs less than any test below, each of which
        // reads its ancestors or the rendered stack: so those tests run for what the
        // window shows, not for every member of the page. Its box is read at once rather
        // than from an observer, which answers a frame late for a member shown in this
        // very reading, as a page jump standing again here is. A member in content the
        // browser skips, as in a closed tab, is unseen too, and is asked first, since
        // reading its box would make the browser lay out what it skips
        // (lib/shadow-tree.js, `drawn`).
        if (!drawn(member) || !overlaps(member.getBoundingClientRect(), view)) continue;
        // A transparent control is unseen, though it takes the pointer, as a message's
        // controls do until the pointer or focus is on the message, unless it delegates
        // its visual box to a visible `data-lf-focus-face` face (as `.lf-fp-chooser > select`
        // sits invisibly over the panel's Arrange icon).
        const opaque = member.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        });
        const face = opaque
          ? member
          : member.checkVisibility({ visibilityProperty: true })
            ? focusBox(member)
            : null;
        const unavailable =
          !(
            opaque ||
            face?.checkVisibility({
              opacityProperty: true,
              visibilityProperty: true,
            })
          ) ||
          member.matches(":disabled") ||
          member.getAttribute("aria-disabled") === "true" ||
          closestAcross(member, "[inert]") ||
          heldByMode(member);
        if (unavailable) continue;
        const rect = placement.badgeBox(member);
        if (!rect || !placement.exposes(member, rect, candidate.exposure)) continue;
        // A chip hangs off the corner of what its target draws in that box, its words or
        // glyph, rather than the box's, which can begin in padding nearer a neighbour's.
        // Editable fields anchor uniformly at their text-area start corner inside their
        // padding, so empty, drafted, and shadow fields stay inside their frame.
        const { left, top } =
          candidate.kind === "Field"
            ? fieldAnchor(member, rect)
            : (drawnBox(face ?? member, rect) ?? rect);
        // The chip hangs off this corner, so the user must see it too: a cover can leave a
        // wide member's middle in view and hide where its words and chip stand. Asked a
        // step in, inside a round member's shape, no more than 8px so a tall field is
        // asked near its corner.
        const step = Math.min(
          8,
          0.3 * Math.min(rect.right - rect.left, rect.bottom - rect.top),
        );
        const corner = {
          left,
          top,
          right: Math.min(left + 2 * step, rect.right),
          bottom: Math.min(top + 2 * step, rect.bottom),
        };
        if (!placement.exposes(member, corner, candidate.exposure)) continue;
        seen.add(member);
        const named = namedKey(member, candidate.presses, own);
        found.push({ ...candidate, order, rect, at: { left, top }, named });
      }
    const screenOrder = (left: Placed, right: Placed) =>
      left.rect.top - right.rect.top ||
      left.rect.left - right.rect.left ||
      left.order - right.order;
    found.sort(screenOrder);
    // One target wears each page key's chip, so each code names one target: the control
    // the key presses before one naming its command, else the first in screen order.
    const wearer: Map<string, (typeof found)[number]> = new Map();
    for (const one of found) {
      const code = one.named?.binding && one.named.code;
      const held = code && wearer.get(code);
      if (code && (!held || (one.named?.presses && !held.named?.presses)))
        wearer.set(code, one);
    }
    const worn = found.map((one) =>
      one.named?.binding && wearer.get(one.named.code) !== one
        ? { ...one, named: null }
        : one,
    );
    const lettersLeft = (scene: { named: { code: string } | null }[]) =>
      alphabet.filter((key) => !scene.some(({ named }) => named?.code === key));
    // A code grows from two letters at least (`codedHints`): where the page's keys would
    // leave fewer, its letters are the map's again.
    const scene =
      lettersLeft(worn).length < 2
        ? worn.map((one) =>
            one.named?.binding && alphabet.includes(one.named.code)
              ? { ...one, named: null }
              : one,
          )
        : worn;
    // A key stays claimed until the sequence rests, so one whose target the scene has
    // since lost reports the miss, as a retired letter does.
    pageCodes.set([
      ...new Set([
        ...pageCodes.peek(),
        ...scene.flatMap(({ named }) => named?.binding ?? []),
      ]),
    ]);
    return [
      ...codedHints(
        scene.filter(({ named }) => named === null),
        lettersLeft(scene).join(""),
      ),
      ...scene.flatMap((one) => (one.named ? [{ ...one, code: one.named.code }] : [])),
    ].sort(screenOrder);
  }
  // The key a target answers to, as its chip spells it, or null: the named destination or
  // page edge it runs, which its own row answers; else, for a target whose taking
  // activates or enters it (`pressed`, including fields), the page's first key that
  // reaches it (`wearable`), with that key's `binding`, which the map answers
  // (`pageCodes`), and whether a row names the target its `control` (`presses`) rather
  // than the target naming the key's command (`data-lf-command`). Each is
  // read from what stood before the sequence took the keyboard, rather than from the keys
  // reachable now, which a typed letter or a filter stands down, so reading the map again
  // mid-route recodes nothing. A destination's key is a capital or one the generated
  // alphabet leaves out, and a page's letter leaves it (`visibleCandidates`), so no
  // generated code begins with one.
  function namedKey(
    member: Element,
    pressed: boolean,
    own: ReadonlySet<string>,
  ): NamedKey | null {
    const id = member.getAttribute("data-lf-command");
    const edge = PAGE_EDGES.find((one) => one.id === id) ?? edgeJumpedNow(member);
    if (edge) return { code: spell(edge.binding) };
    const destination =
      id && destinationRows(readAtom).find((row) => row.command === id);
    if (destination)
      return destination.does === "runs" && destination.through
        ? { code: spell(destination.through.binding) }
        : null;
    if (!pressed || !pageKeys) return null;
    const command = member === pageKeys.entered ? "comment.create" : id;
    const keys = (command && pageKeys.byCommand.get(command)) || [];
    const names = keys.some(({ around }) => around) ? scopesAround(member) : null;
    const binding = keys.find(
      ({ binding, around }) =>
        (around === null || names?.has(around)) && wearable(binding, own),
    )?.binding;
    return binding === undefined ? null : { code: spell(binding), binding };
  }
  // The page edge whose key now moves the box a jump moves (`data-lf-jump`), the body of
  // the reading region it stands in, as a thread's jumps move its messages, which the
  // key moves once the user is in that thread; or undefined, where the jump wears a
  // generated letter.
  function edgeJumpedNow(member: Element) {
    const to = member.getAttribute("data-lf-jump");
    const edge = to && PAGE_EDGES.find((one) => one.amount < 0 === (to === "start"));
    const box = edge && readingRegionFor(member)?.body;
    return box && edgeSteps.get(edge)?.box === box ? edge : undefined;
  }

  // Each candidate's chip keeps its seat from one paint to the next by an opaque number
  // for its member.
  const hintRenderKey = objectIds();
  // A chip names its target's kind, and the margin entry or the element it stands for,
  // which readers of the map find it by.
  const goToChip = (
    candidate: ReturnType<typeof visibleCandidates>[number],
  ): ChipFace => {
    const marginEntryKey = candidate.member.getAttribute("data-lf-margin-entry-key");
    const targetId =
      closestAcross(candidate.member, "[data-lf-margin-for]")?.getAttribute(
        "data-lf-margin-for",
      ) ||
      candidate.member.id ||
      candidate.member.getAttribute("data-lf-margin-for") ||
      candidate.member.getAttribute("aria-controls");
    return {
      key: hintRenderKey(candidate.member),
      className: "lf-go-to-hint",
      marks: {
        "data-lf-go-to-kind": candidate.kind,
        ...(marginEntryKey ? { "data-lf-go-to-margin-entry": marginEntryKey } : {}),
        ...(targetId ? { "data-lf-go-to-target": targetId } : {}),
      },
    };
  };

  // The armed window owns every key wherever focus sits. The shared hint session holds
  // the map, the typed prefix, the audible walk, and the scroll freeze; this owner holds
  // only which kind filter the user has asked for.
  // A generated label over an inline link must not become a span the passage walk then
  // has to understand, so the chips are chrome and the scene is read rather than marked.
  const hintOptions: HintSessionOptions<GoToCandidate> = {
    read: visibleCandidates,
    kept: (candidate) =>
      targetFilter
        .peek()
        ?.matches(
          candidate,
          (member) => marginEntries?.marginEntryKind(member) ?? null,
        ) ?? true,
    identity: (candidate) => candidate.member,
    layout: (candidates) =>
      candidates.map((candidate) => ({
        candidate,
        face: goToChip(candidate),
        target: candidate.rect,
        // A jump's chip stands beside it, where a corner chip would hide its symbol.
        placement: candidate.member.hasAttribute("data-lf-jump") ? "before" : "corner",
        left: candidate.at.left,
        top: candidate.at.top,
      })),
    take: (candidate) => {
      setGoToSequence(false);
      candidate.go();
    },
    onMiss: (key, say) => bounceMiss([...sequenceKeys(readAtom), key], say),
    words: {
      describe: (candidate) => `${candidate.kind}, ${saysOf(candidate)}`,
      all: "All go-to hints.",
    },
  };
  const hints = createHintSession(goToHints, hintOptions);
  // Highlight only a hint chip that was already visibly standing on screen.
  const confirmKey = (binding: string) => {
    hints.confirm(spell(binding));
  };

  // The sequence arms or rests as one change, so its words (`goToWords`) never read an
  // armed sequence whose map is not yet waiting to be read as one holding no target.
  function setGoToSequence(on: boolean) {
    Atom.batch(() => armOrRest(on));
  }
  function armOrRest(on: boolean) {
    // The map waits for a still scene, so the glides under way land at once, where the
    // map typed after them would read the page (dom/scrolling.js, `landGlides`); stopped
    // where they stood, `g` pressed as `t` set off left the page short of the thread.
    if (on) landGlides();
    if (on && !armed.peek()) pageKeys = readPageKeys(readAtom);
    armed.set(on);
    document.body.toggleAttribute(PAGE_PAINT_ATTRIBUTE.goto, on);
    targetFilter.set(null);
    // The page's jumps stand as the sequence arms and go as it rests, so the map read
    // for a key before the scene is drawn (hints.js, `arm`) moves none: a key that read
    // and took a target in one press would stand a jump and put it away again.
    standPageJumps();
    if (!on) {
      pageKeys = null;
      pageCodes.set([]);
      hints.disarm();
      return repaint();
    }
    // The chips are the eye's copy; the sequence itself is spoken, or the context change is silent
    // to exactly the user who cannot see them.
    hints.arm((found) =>
      getService(Notifications).announce(
        (get) =>
          `Go to — ${found.length ? `${counted(found.length, "visible target")}.` : "No visible targets."} ${sayGoToKeys(get)}`,
      ),
    );
    repaint();
  }

  function filterTargets(binding: string, say: NotificationsService) {
    const chosen = TARGET_FILTERS.find(({ key }) => key === binding);
    if (!chosen) return;
    targetFilter.set(chosen);
    // The narrowed hints show the eye what the filter found, so a listener alone is
    // told; with none, the field says so while the filter stands (`goToWords`).
    const found = hints.narrow();
    say.announce(
      found.length
        ? (get: AtomRead) =>
            `${counted(found.length, ...visible(chosen))}. ${sayGoToKeys(get)}`
        : `No visible ${chosen.words[1]}`,
    );
  }
  const visible = ({ words: [one, many] }: TargetFilter): [string, string] => [
    `visible ${one}`,
    `visible ${many}`,
  ];

  function pressArmed(
    command: string,
    binding: string | null,
    say: NotificationsService,
  ) {
    const thread = THREAD_EDGES.find((edge) => edge.command === command);
    if (thread) {
      const target = focusedThreadTarget(readAtom);
      setGoToSequence(false);
      return placeThreadEdge(target, thread.edge);
    }
    const edge = PAGE_EDGES.find(({ id }) => id === command);
    if (edge) {
      if (binding) confirmKey(binding);
      return goToEdge(edge);
    }
    const filter = TARGET_FILTERS.find(
      ({ id }) => command === `navigation.target.filter.${id}`,
    );
    if (filter) return filterTargets(filter.key, say);
    switch (command) {
      case "navigation.page.focus":
        setGoToSequence(false);
        return letGo();
      case "navigation.target":
        return binding && hints.type(spell(binding), say);
      case "navigation.go-to.back":
        if (hints.backOneLetter(say)) return;
        targetFilter.set(null);
        hints.narrow();
        return say.announce("All go-to targets.");
      case GO_TO_CLOSE:
        setGoToSequence(false);
        return say.announce("Go to cancelled");
      case GO_TO_MISS:
        return binding === null ? setGoToSequence(false) : onGoToMiss(binding, say);
    }
    if (hints.pressWalk(command, say)) return;
    // A destination is its owner's row, which the press passes on to once the sequence
    // rests, and which says it ran.
    if (binding) confirmKey(binding);
    setGoToSequence(false);
    reach(command, binding);
  }
  // A press of one of the sequence's rows (`GoToKeys`): of the page's, the way in or the
  // Page Map; else a step of the armed sequence.
  function pressRow(
    scope: string,
    command: string,
    binding: string | null,
    say: NotificationsService,
  ) {
    if (scope !== GO_TO_DOOR.scope) return pressArmed(command, binding, say);
    if (command === GO_TO_OPEN) setGoToSequence(true);
    else openPageMap();
  }
  // What a listener hears of the sequence's keys: each key that runs one of its rows now.
  const sayGoToKeys = (get: AtomRead) => sayKeys(get, ({ scope }) => scope === "go-to");

  function bounceMiss(steps: readonly string[], say: NotificationsService) {
    setGoToSequence(false);
    hints.reportMiss(steps, say);
  }

  // Reading the map before checking `pageCodes` lets a fast page-keyed press (`g /`,
  // `g .`, `g 1`) typed before `armingDrawn` still land.
  function onGoToMiss(binding: string, say: NotificationsService) {
    hints.ready();
    const key = spell(binding);
    if (pageCodes.peek().includes(binding)) {
      hints.type(key, say);
      return;
    }
    bounceMiss([...sequenceKeys(readAtom), key], say);
  }

  // The sequence rests where a letter would be a word, once focus enters a box, and
  // where the document loses the keyboard. A chrome placement handing the user straight
  // back to the node it moved moves no one, so it publishes nothing to rest it
  // (dom/focus.js, `onCurrentLocation`).
  function mountGoToSequence() {
    onCurrentLocation(() => {
      if (armed.peek() && takesLetters(focused(readAtom))) setGoToSequence(false);
    });
    onDocumentKeyboardFocus((held) => {
      if (!held && armed.peek()) setGoToSequence(false);
    });
  }

  return {
    setGoToSequence,
    measureHints: hints.measure,
    mountGoToSequence,
    pressRow,
  };
}
