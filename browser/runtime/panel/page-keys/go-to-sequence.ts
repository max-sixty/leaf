/* The Go-to sequence: `g`, then the key of a place or of a target on screen.

   Armed, it stands over whatever the user is in and claims every key. Before a target's
   letters begin, a key names a place: the page's edges (`g g`, `g G`), a focused thread's
   edges in its list, the page itself (`g p`), or a destination, which is a row its owner
   reports naming Go-to its door (`through`, dom/keyboard/key-reading.ts) and which
   Go-to passes the press on to. The lowercase mnemonics narrow the map to one kind of
   target, keeping every code and seat. Any other letter is a target's
   (go-to-targets.ts), or a miss, which closes the sequence and says so, so a mistyped
   key neither fires a page command nor leaves the next one to take a target. A key that
   writes nothing closes it quietly and keeps the browser's answer.

   Escape takes back a letter, then the filter, then the sequence. A place it opened is
   that place's own to leave. It also rests as focus enters a box, where a letter is a
   word, and as the document loses the keyboard. It has no timeout.

   `GoToSequence` writes the state (go-to-state.ts); its keys and chips are views the
   chrome draws. */
import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  Equal,
  Html,
  Layer,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { Margin } from "../../annotations/overlay.js";
import { objectIds } from "../../base/ids.js";
import { PAGE_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import type { AtomRead } from "../../base/state-atom.js";
import { letGo } from "../../dom/focus-layers.js";
import { takesLetters } from "../../dom/focus-targets.js";
import { documentHoldsKeysAtom, focused, onCurrentLocation } from "../../dom/focus.js";
import { spell } from "../../dom/keyboard/bindings.js";
import {
  GO_TO_OPEN,
  type KeyRow,
  type KeyScope,
} from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { keyReading, sayKeys } from "../../dom/keyboard/shown-keys.js";
import { contents, registered } from "../../lib/effect-helpers.js";
import { closestAcross } from "../../lib/shadow-tree.js";
import { counted } from "../../lib/words.js";
import {
  createHintSession,
  HINT_KEYS,
  hintChips,
  hintWalkRows,
} from "../../readings/key-badges/hints.js";
import type { ChipFace, HintMeasure } from "../../readings/key-badges/hints.js";
import { focusedThreadTarget } from "../../records/thread/focus.js";
import { Notifications } from "../../transport/notifications.js";
import { PageMapDoor } from "../page-map-dialog.js";
import { placeThreadEdge } from "../reading-steps.js";
import { edgeRow, jumpsAtom, PAGE_EDGES, stepToEdge } from "./go-to-jumps.js";
import {
  destinationRows,
  goToAtom,
  goToHintKeys,
  goToHints,
  MARGIN_TARGET_KIND,
  PressGoTo,
  type GoToCandidate,
  type ReachedKeys,
  type TargetFilter,
} from "./go-to-state.js";
import { reach, targetReading, targetSays } from "./go-to-targets.js";

// ---------- the keys ----------

// The key that arms the sequence, which every chip prints first.
const GO_TO_KEY = "g";
const GO_TO_CLOSE = "navigation.go-to.close";
const GO_TO_MISS = "navigation.go-to.miss";
const GO_TO_DOOR: KeyScope = {
  scope: "page",
  stands: "page",
  title: null,
  rows: [
    { command: GO_TO_OPEN, title: "go to", keys: [GO_TO_KEY], does: "runs" },
    {
      command: "navigation.page-map",
      title: "Page Map",
      keys: [],
      through: { command: GO_TO_OPEN, binding: "Shift+p" },
      does: "runs",
    },
  ],
};
const THREAD_EDGES = [
  {
    command: "navigation.thread.top",
    key: "k",
    edge: "start",
    title: "Scroll the focused thread to the top",
  },
  {
    command: "navigation.thread.bottom",
    key: "j",
    edge: "end",
    title: "Scroll the focused thread to the bottom",
  },
] as const;
const PAGE_RETURN_KEYS = ["p"];

const TARGET_FILTERS: readonly TargetFilter[] = [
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
    // A widget's `<ThreadMark />` carries its threads in place of a margin row.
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

// Every key a row of the sequence's own binds, the map's letters apart.
const ownKeys = (get: AtomRead): ReadonlySet<string> =>
  new Set([
    ...THREAD_EDGES.map(({ key }) => key),
    ...PAGE_RETURN_KEYS,
    ...PAGE_EDGES.map(({ binding }) => binding),
    ...TARGET_FILTERS.map(({ key }) => key),
    ...destinationRows(get).flatMap(({ through }) =>
      through ? [through.binding] : [],
    ),
    "Tab",
    "Shift+Tab",
    "Enter",
    "Escape",
  ]);

const goToWalkRows = hintWalkRows(goToHints);
const goToScopes = Atom.make((get): readonly KeyScope[] => {
  const goTo = get(goToAtom);
  if (!goTo) return [GO_TO_DOOR];
  const { filter } = goTo;
  const typed = get(goToHints.typed.atom);
  const back = Boolean(filter || typed);
  const there = (live: boolean): KeyRow["does"] => (live ? "runs" : "unavailable");
  const place = there(!back);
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
        ...THREAD_EDGES.map(({ command, key, title }) => ({
          command,
          title,
          keys: [key],
          does: there(!back && Boolean(focusedThreadTarget(get))),
          travels: true,
        })),
        {
          command: "navigation.page.focus",
          title: "back to the page",
          keys: PAGE_RETURN_KEYS,
          does: place,
        },
        // Every letter of the alphabet, whether a target has it or not, and the page
        // keys targets wear.
        {
          command: "navigation.target",
          title: "visible target",
          keys: [
            ...new Set([
              ...(typed ? HINT_KEYS : goToHintKeys(ownKeys(get))),
              ...get(goToHints.scene.atom).members.flatMap(
                ({ named }) => named?.binding ?? [],
              ),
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
          does: place,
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
                    does: back ? "unavailable" : does,
                    travels: true,
                    // The owner's row says it ran (keyboard.ts, `PressedKeys`).
                    through,
                  },
                ]
              : [],
        ),
        ...PAGE_EDGES.map((edge) => ({ ...edgeRow(edge), does: place })),
        {
          command: "navigation.go-to.back",
          title: typed ? "back one letter" : "all targets",
          keys: back ? ["Escape"] : [],
          does: there(back),
        },
        // Live at every step, so the panel's Close ends the sequence from any of them.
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

const GoToKeysMessage = UiSchema.TaggedEnum({
  Pressed: {
    scope: Schema.String,
    command: Schema.String,
    binding: Schema.NullOr(Schema.String),
  },
});
/** The sequence's keys, reported while the chrome draws them (document-root.ts). */
export const GoToKeys = Html.component({
  name: "GoToKeys",
  model: Schema.Null,
  message: GoToKeysMessage,
  reads: { scopes: UiAtom.share(goToScopes, { name: "GoToScopes" }) },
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

// ---------- the chips ----------

class GoToMeasure extends Context.Service<GoToMeasure, HintMeasure>()(
  "leaf/GoToMeasure",
) {}
/** The map's chips, which the chrome draws (document-root.ts). */
export const GoToHints = hintChips(
  "GoToHints",
  goToHints,
  "lf-ui lf-key-chips lf-go-to-hints",
  GoToMeasure,
);
const chipKey = objectIds();
const goToChip = ({ kind, member }: GoToCandidate): ChipFace => {
  const marginEntryKey = member.getAttribute("data-lf-margin-entry-key");
  const targetId =
    closestAcross(member, "[data-lf-margin-for]")?.getAttribute("data-lf-margin-for") ||
    member.id ||
    member.getAttribute("aria-controls");
  return {
    key: chipKey(member),
    className: "lf-go-to-hint",
    marks: {
      "data-lf-go-to-kind": kind,
      ...(marginEntryKey ? { "data-lf-go-to-margin-entry": marginEntryKey } : {}),
      ...(targetId ? { "data-lf-go-to-target": targetId } : {}),
    },
  };
};

// ---------- the sequence ----------

const sayGoToKeys = (get: AtomRead) => sayKeys(get, ({ scope }) => scope === "go-to");

type GoToOptions = Readonly<{
  /** Whether a mode's own controls hold `element`, as the panel's Close ends Go-to. */
  heldByMode: (element: Element) => boolean;
  /** The box `c` enters from where the user is. */
  commentBox: (get: AtomRead) => Element | null;
}>;

const makeGoToSequence = ({ heldByMode, commentBox }: GoToOptions) =>
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const read: AtomRead = (atom) => registry.get(atom);
    const say = yield* Notifications;
    const margin = yield* Margin;
    const pageMap = yield* PageMapDoor;

    const hints = createHintSession(goToHints, {
      read: targetReading({ read, say, margin, heldByMode, ownKeys }),
      kept: (target) =>
        read(goToAtom)?.filter?.matches(target, margin.marginEntryKind) ?? true,
      identity: ({ member }) => member,
      layout: (candidates) =>
        candidates.map((candidate) => ({
          candidate,
          face: goToChip(candidate),
          target: candidate.rect,
          // Beside a jump, whose symbol a chip at its corner would hide.
          placement: candidate.member.hasAttribute("data-lf-jump")
            ? "before"
            : "corner",
          left: candidate.at.left,
          top: candidate.at.top,
        })),
      take: (candidate) => {
        rest();
        candidate.go();
      },
      onMiss: (key) => {
        const filter = read(goToAtom)?.filter;
        const typed = read(goToHints.typed.atom);
        rest();
        hints.reportMiss(
          [spell(GO_TO_KEY), ...(filter ? [filter.key] : []), ...typed, key],
          say,
        );
      },
      words: {
        describe: (candidate) => `${candidate.kind}, ${targetSays(candidate)}`,
        all: "All go-to hints.",
      },
    });

    const readPageKeys = (): ReachedKeys => {
      const current = keyReading(read);
      const around = new Set(
        current?.input.scopes.flatMap(({ scope, stands }) =>
          stands === "around" ? [scope] : [],
        ),
      );
      const byCommand = Map.groupBy(
        current?.reading.bindings.map(({ binding, to }) => ({
          command: to.command,
          binding,
          around: around.has(to.scope) ? to.scope : null,
        })) ?? [],
        ({ command }) => command,
      );
      return { byCommand, entered: commentBox(read) };
    };
    // One change, so nothing reads an armed sequence whose map isn't yet waiting to be
    // read as one with no target.
    const arm = () =>
      Atom.batch(() => {
        const pageKeys = read(goToAtom)?.pageKeys ?? readPageKeys();
        registry.set(goToAtom, { pageKeys, filter: null });
        document.body.toggleAttribute(PAGE_PAINT_ATTRIBUTE.goto, true);
        void hints.arm((found) =>
          say.announce(
            (get) =>
              `Go to — ${found.length ? `${counted(found.length, "visible target")}.` : "No visible targets."} ${sayGoToKeys(get)}`,
          ),
        );
      });
    const rest = () =>
      Atom.batch(() => {
        registry.set(goToAtom, null);
        document.body.toggleAttribute(PAGE_PAINT_ATTRIBUTE.goto, false);
        hints.disarm();
      });
    const narrowTo = (filter: TargetFilter | null) => {
      registry.update(goToAtom, (goTo) => goTo && { ...goTo, filter });
      return hints.narrow().length;
    };

    const pressArmed = (command: string, binding: string | null) => {
      const thread = THREAD_EDGES.find((edge) => edge.command === command);
      if (thread) {
        const target = focusedThreadTarget(read);
        rest();
        return placeThreadEdge(target, thread.edge);
      }
      const filter = TARGET_FILTERS.find(
        ({ id }) => command === `navigation.target.filter.${id}`,
      );
      if (filter) {
        const found = narrowTo(filter);
        const [one, many] = filter.words;
        return say.announce(
          found
            ? (get) =>
                `${counted(found, `visible ${one}`, `visible ${many}`)}. ${sayGoToKeys(get)}`
            : `No visible ${many}`,
        );
      }
      switch (command) {
        case "navigation.page.focus":
          rest();
          return letGo();
        case "navigation.target":
          return binding !== null && hints.type(spell(binding), say);
        case "navigation.go-to.back":
          if (hints.backOneLetter(say)) return;
          narrowTo(null);
          return say.announce("All go-to targets.");
        case GO_TO_CLOSE:
          rest();
          return say.announce("Go to cancelled");
        // A page key typed before the map is drawn, which the map may yet answer, or a
        // miss. A key that writes nothing says none.
        case GO_TO_MISS:
          return binding === null ? rest() : hints.type(spell(binding), say);
      }
      if (hints.pressWalk(command, say)) return;
      if (binding) hints.confirm(spell(binding));
      // Before the travel, so its scrolling paints no chip.
      rest();
      if (!stepToEdge(command)) reach(command, binding);
    };

    const restIf = (when: () => boolean) => () => {
      if (read(goToAtom) && when()) rest();
    };
    yield* registered(() =>
      onCurrentLocation(restIf(() => takesLetters(focused(read)))),
    );
    yield* registered(() =>
      registry.subscribe(
        documentHoldsKeysAtom,
        restIf(() => !read(documentHoldsKeysAtom)),
      ),
    );
    // A jump can come or go with no scroll, and its chip with it.
    yield* registered(() => registry.subscribe(jumpsAtom, hints.measure.moved));

    return Layer.mergeAll(
      Layer.succeed(GoToSequence, { rest }),
      Layer.succeed(GoToMeasure, hints.measure),
      PressGoTo.toLayer(
        Effect.succeed(({ scope, command, binding }) =>
          Effect.sync(() => {
            if (scope !== GO_TO_DOOR.scope) pressArmed(command, binding);
            else if (command === GO_TO_OPEN) arm();
            else pageMap.open();
          }),
        ),
      ),
    );
  });

export class GoToSequence extends Context.Service<
  GoToSequence,
  Readonly<{
    /** Ends the sequence without a word. */
    rest: () => void;
  }>
>()("leaf/GoToSequence") {
  static readonly layer = (options: GoToOptions) =>
    Layer.unwrap(makeGoToSequence(options));
}
