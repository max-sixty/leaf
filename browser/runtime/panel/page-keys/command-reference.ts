/* The command reference behind `?`: the commands that work where the user pressed it,
   in a modal search.

   `?` lists only what works where it was pressed (the maintainer's pick). Each key a
   row shows is one whose press, made there, does what the row says, as the dispatcher
   resolves the press in one walk of the scopes (dom/keyboard/dispatch.js,
   `pressReading`): a key a nearer scope takes is left off the outer row that also
   declares it, and so is a key whose own command stands unavailable. A command the
   reference can run is listed from the declaration its id runs there; a row it can't
   run, a key the browser owns, is listed where a key of it works, and a gesture's row
   with its gesture. A command no key of its own reaches shows the door that does, as
   `g T`, where the door's own key works. Opened outside a thread it omits the thread's
   commands, and opened in one it lists them first, innermost scope first, each section
   where its first listed row stands.

   An opening is state (`referenceOpening`): the words to search for, a notice saying
   why it opened again, the control that dismissal hands the user back to (`returnTo`),
   and, once the reference has read it, what it read. The document's root draws
   `CommandReference` for each opening (document-root.js), and it stands open while it
   is drawn, as the guides' modal for a self-contained task does
   (`05_state/30_popups-and-modals.ts`). As it starts, its `CaptureReference` Command reads
   the register where the user stands, before the dialog takes focus, and sets what it
   read on the opening: the catalog, as data, with quick shortcuts on and off, so the
   preference's box switches between them at once; the place each listed command's
   declaration stands on, so a pick runs only there; where the user stood (`origin`),
   which a picked command runs from; and whether a passage the user holds keeps the
   selection. Its
   Model is what the user does there: the search's words, the command ↑↓ chooses, and
   the notice. It ranks the frozen catalog as the user types (`projectCommandReference`)
   and keys every row by its command, so filtering reorders the rows it drew.

   ↑ and ↓ choose a command, from the search or from a command, and Enter in the search
   presses the chosen one: each is the focused element's own `keydown`, gated on the
   commands the words show, and the search keeps a key its view prevented
   (dom/control-labels.js, `asSearchField`). `?` and Escape are rows of the register on
   the dialog (`REFERENCE_SCOPE`), since `?` stands against the page's own `?` and
   Escape behind a preview over the reference: `?` puts the user back in the search, as
   the quick shortcuts preference allows and wherever it isn't typing, and Escape and a
   press on the backdrop close the reference and hand the user back (`CloseReference`).
   A command pressed closes the reference, hands the user back to where they stood and
   runs there in the same task, only where its id still reaches a declaration on the
   place it was listed for; one that doesn't opens the reference again, saying so. The
   reference belongs to the place it opened on, so a navigation that commits a move
   elsewhere, as the browser's Back, ends the opening as it commits, and the navigation
   places the user (`KeepPlace`). The dialog's `close` event, whether the reference
   closed it or something else did, ends the opening.

   Every row wears one face. A row's description is its button's tooltip, and the meta
   line under the search shows it in place of the title for the row ↑↓ chooses, so the
   keyboard reaches it too. As a grey line under the title it made the catalog harder to
   scan for the few rows that have one, so that line shows only where there is no hover
   to raise the tooltip. The meta line keeps one line, cutting a long description short,
   as the chosen row does, so the results never move under the walk; a screen reader
   hears it whole.

   `?` opens it from anywhere a key reaches, and the page's controls carry the same
   door as their Keyboard shortcuts row (base/page-controls.js), for a pointer. That row
   and the menu's search for a command open it from where the user was before stepping
   into the panel (`openCommandReference`), and Escape returns to the panel's leaf. */
import {
  Atom,
  AtomRegistry,
  Command as UiCommand,
  Component,
  Effect,
  Html,
  Layer,
  HtmlCommand,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  Tooltip,
  UiSchema,
} from "/vendor/effect-ui.js";
import { labelWords } from "../../lib/words.js";
import { dismissPopovers } from "../../dom/layer-stack.js";
import {
  bindingEnabledFor,
  QuickShortcuts,
  quickShortcutsAtom,
  clampedRow,
  hasRows,
  commandPresentations,
  commandBinding,
  contextBindings,
  allBindings,
  declaredBindings,
  descriptionOf,
  titleOf,
  live,
  routedCommand,
  spell,
  spokenBinding,
} from "../../dom/keyboard/bindings.js";
import type { Command, CommandRoute } from "../../dom/keyboard/bindings.js";
import { beginWalk, listWalkPosition } from "../../records/walk-position.js";
import {
  completeRowKeySteps,
  completeRowSteps,
  stepText,
  keySequenceModel,
  KeySequence,
} from "../../dom/keyboard/key-sequence.js";
import type { KeySequenceStep } from "../../dom/keyboard/key-sequence.js";
import { handBack, layerLanding } from "../../dom/focus-layers.js";
import { focused } from "../../dom/focus.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import type { Caret } from "../../base/held-place.js";
import { asSearchField } from "../../dom/control-labels.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
  searchFieldMarks,
  searchFieldView,
} from "../../lib/controls.js";
import { actionClass } from "../../lib/control-faces.js";
import { contents, elementRef, noop, strictRef } from "../../lib/effect-helpers.js";
import { pageCommand } from "../../dom/keyboard/register.js";
import { PAGE_CONTROL_RANK, registerPageControl } from "../../base/page-controls.js";
import { settleKeys } from "../../dom/keyboard/scopes.js";
import { Keyboard } from "../../dom/keyboard/keyboard.js";
import {
  KeyPresses,
  KeyPressesMessage,
  KeyScopeRows,
} from "../../dom/keyboard/key-scopes.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import {
  KeyAddress,
  KeyInput,
  readKeys,
  sameAddress,
  type KeyCommand,
  type KeyReading,
  type KeyScope,
} from "../../dom/keyboard/key-reading.js";
import { keyReading } from "../../dom/keyboard/outside-keys.js";
import { keyboardAnswers } from "../../dom/keyboard/unported-keys.js";
import { pageSelection } from "../../annotations/composing/capture.js";
import { executeCommand, pressReading } from "../../dom/keyboard/dispatch.js";
import { pressThroughDoors } from "../../dom/keyboard/control-keys.js";
import { returnPlace } from "../../records/history.js";
import {
  CaretSchema,
  EntryPlaceSchema,
  handOn,
  keepPlace,
  placeHere,
} from "../../records/dialog-opening.js";
import type { WorkingPlace } from "../../base/held-place.js";
import { ReadingRegions } from "../../readings/reading-regions.js";

// ---------------------------------------------------------------------------
// The catalog: what works where `?` was pressed
// ---------------------------------------------------------------------------

const KeySequenceSchema = Schema.Struct({
  label: Schema.String,
  steps: Schema.Array(
    Schema.Struct({
      text: Schema.String,
      keys: Schema.Array(Schema.String),
      spoken: Schema.String,
      state: Schema.Literals(["neutral", "pressed"]),
    }),
  ),
});
const ReferenceEntrySchema = Schema.Struct({
  id: Schema.String,
  sectionId: Schema.String,
  sectionTitle: Schema.String,
  sequenceControl: Schema.Boolean,
  steps: Schema.Array(Schema.String),
  keySequence: Schema.NullOr(KeySequenceSchema),
  title: Schema.String,
  description: Schema.String,
  // Whether the reference runs it: a key the browser owns, or a gesture, is listed for
  // its keys alone.
  actionable: Schema.Boolean,
  bindingForms: Schema.Array(
    Schema.Struct({ display: Schema.String, spoken: Schema.String }),
  ),
  directWords: Schema.String,
  familyWords: Schema.String,
});
type ReferenceEntry = typeof ReferenceEntrySchema.Type;
const CatalogSchema = Schema.Struct({
  sections: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      words: Schema.String,
      entries: Schema.Array(ReferenceEntrySchema),
    }),
  ),
});
type ReferenceCatalog = typeof CatalogSchema.Type;

const commandReferenceWords = (value: string | null | undefined) =>
  labelWords(value).toLocaleLowerCase();

// A binding query retains a trailing separator: `g ` means the routes below the `g`
// prefix. Case is retained for the first rank so `g t` and `g T` remain distinct.
const commandReferenceBinding = (value: string | null | undefined) =>
  String(value ?? "")
    .replace(/^\s+/, "")
    .replace(/\s+/g, " ");

// Titles are written for the surface that shows them most: a compact lowercase word
// for a hint, a sentence for a route only the reference shows. Listed
// together, the reference starts every one with a capital, as a menu does.
const listedTitle = (title: string) =>
  `${title.charAt(0).toLocaleUpperCase()}${title.slice(1)}`;

const referenceKeySteps = (
  route: CommandRoute | null,
  keys: readonly (readonly string[])[],
  shown: readonly string[],
): KeySequenceStep[] => {
  const alternatives = route?.binding === undefined ? shown : [route.binding];
  const [binding, ...rest] = alternatives;
  const spokenIndex =
    binding !== undefined && !rest.length
      ? keys.map(stepText).lastIndexOf(spell(binding))
      : -1;
  return keys.map((one, index) => {
    const text = stepText(one);
    return {
      text,
      keys: one,
      spoken:
        index === spokenIndex && binding !== undefined ? spokenBinding(binding) : text,
      state: "neutral",
    };
  });
};

// Whether the reference can run a row is a fact of its declaration. It runs what the
// row's key runs (dom/keyboard/dispatch.js, `invocationFor`): its action, the command it
// routes to, or the press of the control it names, as `r` presses a thread's Resolve
// (dom/keyboard/bindings.js, `commandRun`).
const runsFromHere = (get: AtomRead, row: Command, route: CommandRoute | null) =>
  Boolean(
    (route?.run ||
      row.run ||
      (commandBinding(get, row, route) != null && row.runKey) ||
      routedCommand(route) ||
      (route?.control ?? row.control) !== undefined) &&
    (routedCommand(route)?.row ?? row).runFromCommandReference !== false,
  );

// One way the catalog could list a command: a row of a scope the user stands in, with
// the keys of it that work there (`keys`), whether those are every key it declares
// (`whole`), the keys of its aliases that run it from there (`others`), and for a command
// no key of its own reaches, the presses through a door that do (`door`).
type Candidate = {
  id: string;
  row: Command;
  route: CommandRoute | null;
  sectionTitle: string;
  keys: string[];
  whole: boolean;
  others: string[];
  keyless: boolean;
  door: string[];
  actionable: boolean;
};

// The catalog of what works where the user stands, read through `get`, whose quick
// shortcuts preference is `quick`, with the place each listed command runs on. Each key
// a row shows is one whose press there does what the row says (`pressReading`); a
// command the reference runs is listed from the declaration its id runs there, and a
// row it can't run where a key of it works. Each command id is listed once: from the
// row the reference runs, else from the innermost that lists it. A section stands where
// its first listed row does, and a way out reads after the interaction it exits.
function captureCatalog(get: AtomRead, quick: boolean) {
  const reading = pressReading(get);
  const candidates: Candidate[] = [];
  for (const { scope, rows } of reading.scopes) {
    // The boundary a native layer stands at holds only `?` itself.
    if (scope.escapeBoundary) continue;
    const sectionTitle = scope.title ?? "On this page";
    for (const { row, lands } of rows) {
      // A row that only says why its key does nothing here, as `r` on a resolved
      // thread says it's resolved already, answers no to `commandReferenceWhen`.
      if (!(row.commandReferenceWhen ? row.commandReferenceWhen() : live(get, row)))
        continue;
      const declared = allBindings(get, row);
      for (const { id, route: presented } of commandPresentations(get, row, declared, {
        includeUnavailable: true,
      })) {
        const [alias] = presented ? contextBindings(get, presented) : [];
        const route =
          presented && presented.binding === undefined && alias !== undefined
            ? { ...presented, binding: alias }
            : presented;
        const actionable = runsFromHere(get, row, route);
        if (actionable && reading.byId.get(id)?.row !== row) continue;
        // The keys a press of which can land on this row: its own, or its route's. A
        // contextual alias lands on the scope that carries it, which lists it there.
        const own =
          route?.binding === undefined ? declaredBindings(get, row) : [route.binding];
        const keys = own.filter((binding) => {
          if (!bindingEnabledFor(binding, quick)) return false;
          const landed = lands(binding);
          return actionable
            ? landed !== null && landed !== "unclaimed" && landed.id === id
            : landed !== null;
        });
        // An alias of this declaration elsewhere, as an obligation's digit, runs this
        // row's own command through the reference it carries (dispatch.js,
        // `referencedInvocation`), so its key runs this row from here too.
        const others = actionable
          ? (reading.presses.get(id) ?? [])
              .filter(({ runs }) => runs.declaredRow !== row && runs.row === row)
              .map(({ binding }) => binding)
          : [];
        // A row the reference can't run is listed for a key that works, or for the
        // gesture it names in place of one.
        if (!actionable && (declared.length ? !keys.length : route !== null)) continue;
        candidates.push({
          id,
          row,
          route,
          sectionTitle,
          keys,
          whole: keys.length === own.length,
          others,
          keyless: !declared.length,
          door: declared.length ? [] : (pressThroughDoors(get, row.id) ?? []),
          actionable,
        });
      }
    }
  }
  const chosen = new Map<string, Candidate>();
  for (const candidate of candidates) {
    const prior = chosen.get(candidate.id);
    if (!prior || (!prior.actionable && candidate.actionable))
      chosen.set(candidate.id, candidate);
  }
  const listed = candidates.filter(
    (candidate) => chosen.get(candidate.id) === candidate,
  );
  const exit = ({ keys }: Candidate) => (keys.includes("Escape") ? 1 : 0);
  const titles = [...new Set(listed.map(({ sectionTitle }) => sectionTitle))];
  const catalog: ReferenceCatalog = {
    sections: titles.map((title, index) => {
      const sectionId = `lf-command-reference-section-${index}`;
      return {
        id: sectionId,
        title,
        words: commandReferenceWords(title),
        entries: listed
          .filter(({ sectionTitle }) => sectionTitle === title)
          .sort((left, right) => exit(left) - exit(right))
          .map((candidate) => ({
            ...referenceEntry(get, candidate, quick),
            sectionId,
          })),
      };
    }),
  };
  const places = new Map(
    listed.flatMap(({ id, actionable }) => {
      const place = actionable ? reading.byId.get(id)?.attachment : undefined;
      return place ? [[id, place] as const] : [];
    }),
  );
  return { catalog, places };
}

// What the catalog says of one listed command: its title, its keys and the words the
// search matches. A row all of whose keys work wears its own label for them, as `← →`;
// one only some of whose keys work shows those; and an alias's key that runs it, as an
// obligation's digit, stands beside them as one more way. A command with no key of
// its own may still be a door's destination, as `g T` opens Threads, and shows the
// presses that reach it from here, none where the door's own key is typed, as in a
// field.
function referenceEntry(
  get: AtomRead,
  {
    id,
    row,
    route,
    sectionTitle,
    keys,
    whole,
    others,
    keyless,
    door,
    actionable,
  }: Candidate,
  quick: boolean,
): Omit<ReferenceEntry, "sectionId"> {
  const title = listedTitle(titleOf(get, route ?? row));
  const description = descriptionOf(get, route?.description ? route : row);
  const keyed = { ...row, keys };
  const rowSteps =
    keys.length && !whole
      ? [keys.map(spell)]
      : keys.length || keyless
        ? completeRowKeySteps(keyed, keys.length ? route : null, quick)
        : [];
  const ownSteps = !others.length
    ? rowSteps
    : [...rowSteps.slice(0, -1), [...(rowSteps.at(-1) ?? []), ...others.map(spell)]];
  const doorKeys = door.map(spell);
  const keySteps = ownSteps.length ? ownSteps : doorKeys.map((step) => [step]);
  const steps = keySteps.map(stepText);
  const familySteps = !keys.length
    ? []
    : whole
      ? completeRowSteps(keyed, null, quick)
      : steps;
  return {
    id,
    sectionTitle,
    sequenceControl: Boolean(row.sequenceControl),
    steps,
    keySequence: steps.length
      ? keySequenceModel(referenceKeySteps(route, keySteps, [...keys, ...others]))
      : null,
    title,
    description,
    actionable,
    bindingForms: [
      ...[...keys, ...others].map((binding) => ({
        display: spell(binding),
        spoken: spokenBinding(binding),
      })),
      ...(doorKeys.length
        ? [{ display: doorKeys.join(" "), spoken: doorKeys.join(" ") }]
        : []),
    ],
    directWords: commandReferenceWords(
      `${id} ${sectionTitle} ${steps.join(" ")} ${title} ${description}`,
    ),
    familyWords: commandReferenceWords(
      `${row.id} ${familySteps.join(" ")} ${titleOf(get, row)} ${descriptionOf(get, row)}`,
    ),
  };
}

// The same catalog from the keyboard's reading where `?` was pressed
// (dom/keyboard/key-reading.ts), which says each command once, innermost scope first, with
// the keys that run it there.
function readingCatalog(commands: readonly KeyCommand[]): ReferenceCatalog {
  const titles = [...new Set(commands.map(({ section }) => section ?? "On this page"))];
  return {
    sections: titles.map((title, index) => {
      const sectionId = `lf-command-reference-section-${index}`;
      const exit = ({ keys }: KeyCommand) => (keys.includes("Escape") ? 1 : 0);
      return {
        id: sectionId,
        title,
        words: commandReferenceWords(title),
        entries: commands
          .filter(({ section }) => (section ?? "On this page") === title)
          .sort((left, right) => exit(left) - exit(right))
          .map((command) => {
            const { at, description, keys, through, label, runs } = command;
            const shown = through.map(spell);
            const keySteps = through.length
              ? shown.map((key) => [key])
              : label !== null
                ? [[label]]
                : keys.length
                  ? [keys.map(spell)]
                  : [];
            const steps = keySteps.map(stepText);
            const name = listedTitle(command.title);
            const words = commandReferenceWords(
              `${at.command} ${title} ${steps.join(" ")} ${name} ${description}`,
            );
            return {
              id: at.command,
              sectionId,
              sectionTitle: title,
              sequenceControl: false,
              steps,
              keySequence: steps.length
                ? keySequenceModel(referenceKeySteps(null, keySteps, keys))
                : null,
              title: name,
              description,
              actionable: runs,
              bindingForms: [
                ...keys.map((key) => ({
                  display: spell(key),
                  spoken: spokenBinding(key),
                })),
                ...(shown.length
                  ? [{ display: shown.join(" "), spoken: shown.join(" ") }]
                  : []),
              ],
              directWords: words,
              familyWords: words,
            };
          }),
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Ranking the catalog by the search's words
// ---------------------------------------------------------------------------

type ReferenceItem =
  | { kind: "heading"; key: string; id: string; title: string }
  | { kind: "entry"; key: string; entry: ReferenceEntry; promoted: boolean };
const BINDING_MATCHES = "lf-command-reference-binding-matches";
const headingItem = (key: string, id: string, title: string) =>
  ({ kind: "heading", key, id, title }) as const;
const commandItem = (entry: ReferenceEntry, promoted: boolean) =>
  ({ kind: "entry", key: `entry:${entry.id}`, entry, promoted }) as const;

// What the meta line says of the row ↑↓ selects. The row already shows its title.
const selectionMeta = (entry: ReferenceEntry) =>
  [entry.description || entry.title, entry.steps[0], "⏎ activate"]
    .filter(Boolean)
    .join(" · ");

// The frozen catalog ranked by the search's words, without reading its rendered rows:
// what the results show, in order, each row keyed by its command, and the commands among
// them.
function rankCatalog(catalog: ReferenceCatalog, words: string) {
  const query = commandReferenceWords(words);
  const bindingQuery = commandReferenceBinding(words);
  const foldedBindingQuery = bindingQuery.toLocaleLowerCase();
  const entries = catalog.sections.flatMap((section) => section.entries);
  const directMatch =
    Boolean(query) && entries.some((entry) => entry.directWords.includes(query));
  const scored = catalog.sections.map((section) => {
    const sectionMatch = Boolean(query) && section.words.includes(query);
    return {
      section,
      entries: section.entries.map((entry) => {
        const forms = entry.bindingForms;
        const rank = !query
          ? 0
          : forms.some(({ display }) => display.startsWith(bindingQuery))
            ? 0
            : forms.some(({ display }) =>
                  display.toLocaleLowerCase().startsWith(foldedBindingQuery),
                )
              ? 1
              : forms.some(({ spoken }) =>
                    spoken.toLocaleLowerCase().startsWith(foldedBindingQuery),
                  )
                ? 2
                : sectionMatch || entry.directWords.includes(query)
                  ? 3
                  : !directMatch && entry.familyWords.includes(query)
                    ? 4
                    : Infinity;
        return { entry, rank };
      }),
    };
  });
  // Sorts are stable, so ties keep the catalog's order.
  const bindingMatches = query
    ? scored
        .flatMap(({ entries: ranked }) => ranked)
        .filter(({ rank }) => rank <= 2)
        .sort((left, right) => left.rank - right.rank)
        .map(({ entry }) => entry)
    : [];
  const promoted = new Set(bindingMatches.map(({ id }) => id));
  const sections = scored
    .map(({ section, entries: ranked }) => {
      const matches = ranked
        .filter(({ entry, rank }) => Number.isFinite(rank) && !promoted.has(entry.id))
        .sort((left, right) => left.rank - right.rank);
      return {
        section,
        rank: matches[0]?.rank ?? Infinity,
        entries: matches.map(({ entry }) => entry),
      };
    })
    .sort((left, right) => left.rank - right.rank);
  // What the results show, in order: the commands whose keys the words begin, under a
  // heading of their own, then each section the words reach, under its own.
  const rows: ReferenceItem[] = [
    ...(bindingMatches.length
      ? [headingItem("heading:bindings", BINDING_MATCHES, "Matching shortcuts")]
      : []),
    ...bindingMatches.map((entry) => commandItem(entry, true)),
    ...sections.flatMap(({ section, entries: shown }) =>
      shown.length
        ? [
            headingItem(`heading:${section.id}`, section.id, section.title),
            ...shown.map((entry) => commandItem(entry, false)),
          ]
        : [],
    ),
  ];
  const listed = rows.flatMap((item) => (item.kind === "entry" ? [item.entry] : []));
  return {
    query,
    total: entries.length,
    rows,
    shown: listed.length,
    visibleCommands: listed.filter(({ actionable }) => actionable),
  };
}

// What the reference shows for what the user did in it: the ranking, the command chosen
// among those it shows, the results' one Tab stop, and the meta line, which says the
// chosen command, else the notice, else the count.
function projectCommandReference(catalog: ReferenceCatalog, state: Model) {
  const ranked = rankCatalog(catalog, state.query);
  const selected =
    ranked.visibleCommands.find(({ id }) => id === state.selectedCommandId) ?? null;
  return {
    ...ranked,
    metadata: selected
      ? selectionMeta(selected)
      : (state.notice ??
        (ranked.query
          ? `${ranked.shown} of ${ranked.total} commands · ↑↓ choose · ⏎ activate`
          : `${ranked.total} commands · ↑↓ choose · ⏎ activate`)),
    selectedCommandId: selected?.id ?? null,
    tabStopCommandId: selected?.id ?? ranked.visibleCommands[0]?.id ?? null,
  };
}

// ---------------------------------------------------------------------------
// An opening
// ---------------------------------------------------------------------------

const ElementRefSchema = elementRef();
const PlacesSchema = strictRef<ReadonlyMap<string, object>>(
  (value): value is ReadonlyMap<string, object> => value instanceof Map,
);
// What the reference read with one quick shortcuts preference.
const ReadingSchema = Schema.Struct({ catalog: CatalogSchema, places: PlacesSchema });
const PlaceSchema = strictRef<object>(
  (value): value is object => typeof value === "object" && value !== null,
);
const HeldSchema = strictRef<WorkingPlace>(
  (value): value is WorkingPlace => typeof value === "object" && value !== null,
);
/** One opening of the reference: the words its search starts on, a notice saying why it
 *  opened again, the place the user held before stepping into the panel, which it opens
 *  from (`held`), the control dismissal hands the user back to, where that isn't where
 *  they stood (`returnTo`), and what the reference read as it opened (`captured`): with
 *  quick shortcuts on and off, the catalog and the place each listed command runs on
 *  (`places`, dispatch.js, `pressReading`); where the user stood (`origin`), which a
 *  picked command runs from; and whether a passage the user holds keeps the selection
 *  (`close`, which starts them on Close rather than in the search). */
const ReferenceOpeningSchema = Schema.Struct({
  key: Schema.Number,
  query: Schema.String,
  // A navigation ended the opening, which holds the words typed into its search, with
  // their selection (`caret`), for the next opening to start on (`KeepPlace`).
  ended: Schema.Boolean,
  caret: Schema.NullOr(CaretSchema),
  notice: Schema.NullOr(Schema.String),
  // What the keyboard read where `?` was pressed, before the dialog took the user from it,
  // or null where the place's keys are still the old register's (`captured`).
  standing: Schema.NullOr(KeyInput),
  held: Schema.NullOr(HeldSchema),
  returnTo: Schema.NullOr(ElementRefSchema),
  captured: Schema.NullOr(
    Schema.Struct({
      on: ReadingSchema,
      off: ReadingSchema,
      origin: Schema.NullOr(ElementRefSchema),
      place: EntryPlaceSchema,
      close: Schema.Boolean,
    }),
  ),
});
export type ReferenceOpening = typeof ReferenceOpeningSchema.Type;

/** The reference's opening while it stands open, null while it doesn't, or `ended`
 *  where a navigation ended it with words typed in its search. The document's root
 *  draws `CommandReference` from an opening that stands (document-root.js). */
export const referenceOpening = Atom.make<ReferenceOpening | null>(null).pipe(
  Atom.keepAlive,
);
// An opening after `current`, with a key of its own, so it draws a reference of its own.
const opening =
  (fields: Pick<ReferenceOpening, "query" | "notice" | "held" | "returnTo">) =>
  (current: ReferenceOpening | null): ReferenceOpening => ({
    ...fields,
    query: fields.query || (current?.ended ? current.query : ""),
    caret: !fields.query && current?.ended ? current.caret : null,
    key: (current?.key ?? 0) + 1,
    standing: readAtom(keyboardAnswers) ? (keyReading(readAtom)?.input ?? null) : null,
    ended: false,
    captured: null,
  });

/** Open the reference: from the place the user held before stepping into the panel
 *  (`held`), where one is given, else from where they stand, with dismissal handing them
 *  back to `returnTo`, else to where they stood, and the search starting on `query`, as
 *  the leaf's menu passes on the words its own search holds, else on the words an
 *  opening a navigation ended held. */
export function openCommandReference({
  held = null,
  returnTo = null,
  query = "",
}: {
  held?: WorkingPlace | null;
  returnTo?: Element | null;
  query?: string;
} = {}) {
  documentRuntime.registry.update(
    referenceOpening,
    opening({ query, notice: null, held, returnTo }),
  );
}

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

const CommandReferenceProps = Schema.Struct({
  opening: ReferenceOpeningSchema,
});
const CommandReferenceModel = Schema.Struct({
  query: Schema.String,
  selectedCommandId: Schema.NullOr(Schema.String),
  // Why the reference opened again, said in place of the count.
  notice: Schema.NullOr(Schema.String),
  // How many steps ↑ and ↓ have taken, so each says where it landed (`PlaceWalk`).
  walked: Schema.Number,
  // Set once the reference closes, by a dismissal or a command, so the dialog leaves
  // the top layer in that draw.
  closing: Schema.Boolean,
  // The command picked, from the moment the user is back where they stood until its owner
  // offers it there again, or doesn't.
  picked: Schema.NullOr(KeyAddress),
  // The command whose description shows beside it.
  tip: Schema.NullOr(Schema.String),
});
type Model = typeof CommandReferenceModel.Type;

const CommandReferenceMessage = UiSchema.TaggedEnum({
  // The reference has read where the user stands, and draws.
  Read: { close: Schema.Boolean },
  Searched: { query: Schema.String },
  ClearedSearch: {},
  FocusedSearch: {},
  // ↑ or ↓, from the command focus stands on, else from the search.
  Stepped: {
    step: Schema.Literals([-1, 1]),
    from: Schema.NullOr(Schema.String),
  },
  // A command's press: a click on its row, or Enter in the search (null).
  PressedCommand: { id: Schema.NullOr(Schema.String) },
  ToggledQuickShortcuts: { checked: Schema.Boolean },
  // Escape, Close or a press on the backdrop.
  Dismissed: {},
  // The dialog closed: by the draw that closes it, or by the browser itself.
  Closed: {},
  // The reference has handed the user back to where they stood, to run the pick there.
  HandedBack: { picked: KeyAddress },
  // What the keys do has changed.
  ReadKeys: {},
  AskedTip: { id: Schema.NullOr(Schema.String) },
});
type Msg = (typeof CommandReferenceMessage)["Type"];
type H = Html.H<Msg>;

const CommandReferenceEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
});

const DialogRef = Html.ref("CommandReference.dialog", "dialog");
const SearchRef = Html.ref("CommandReference.search", "input");
const CloseRef = Html.ref("CommandReference.close", "button");
const ResultsRef = Html.ref("CommandReference.results", "div");
const RowRef = Html.ref("CommandReference.row", "button");

const SEARCH = searchFieldMarks("lf-command-reference-search", {
  name: "shortcut-search",
  label: "Search commands",
  placeholder: "Find a key or action…",
});

/** Read the register where the user stands, before the dialog takes focus, and set what
 *  it read on the opening `key`. A user who held a place before stepping into the panel
 *  is returned to it first, once the panel's own closing has run. Modal entry dismisses
 *  the auto and hint popovers standing, handing the user back from them, so the popovers
 *  go first and the catalog is read from where that leaves the user. A user working from
 *  the page stands on `body`, which is no place to hand back to: focusing it resets the
 *  browser's sequential focus navigation starting point to the top of the document, so
 *  closing lands them where they read (dom/focus-layers.js, `handBack`). */
export class CaptureReference extends UiCommand.Service<CaptureReference>()(
  "CommandReference.capture",
  { args: { key: Schema.Number } },
) {}

/** Hand the user back as the reference closes, its dialog closed by the draw that
 *  started this (records/dialog-opening.js, `handOn`): to `land`, else to the place
 *  they read (`handBack`). Where it closes to `run` a picked command, `land` is where the user stood, and the
 *  command runs there in the same task, so no newer input reinterprets it, only where
 *  its id still reaches a declaration on `place`, the place it was listed for; one that
 *  doesn't opens the reference again, saying so. An opening `key` that no longer stands
 *  has ended, as a navigation ends it (`KeepPlace`), so it runs nothing and hands nobody
 *  back. */
export class CloseReference extends UiCommand.Service<CloseReference>()(
  "CommandReference.close",
  {
    args: {
      key: Schema.Number,
      land: Schema.NullOr(ElementRefSchema),
      picked: Schema.NullOr(KeyAddress),
      run: Schema.NullOr(Schema.String),
      place: Schema.NullOr(PlaceSchema),
      returnTo: Schema.NullOr(ElementRefSchema),
    },
    success: Schema.NullOr(KeyAddress),
  },
) {}

/** Open the reference again, saying the command picked is offered no longer. */
export class ReopenReference extends UiCommand.Service<ReopenReference>()(
  "CommandReference.reopen",
  { args: { returnTo: Schema.NullOr(ElementRefSchema) } },
) {}

/** The reference's Commands, which read the register and set the opening through the
 *  registry of the document they run in. The document's root provides it
 *  (document-root.js). */
export const commandReferenceLayer = Layer.mergeAll(
  CaptureReference.toLayer(
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const get: AtomRead = (atom) => registry.get(atom);
      return ({ key }) =>
        Effect.sync(() => {
          const current = registry.get(referenceOpening);
          if (current?.key !== key) return;
          if (current.held) returnPlace(current.held);
          dismissPopovers();
          settleKeys();
          const at = focused(get);
          // The register as it stands, read with quick shortcuts `quick`, so the catalog
          // for the preference the user doesn't have yet lists the keys it would give.
          const reading =
            (quick: boolean): AtomRead =>
            (atom) =>
              (atom as unknown) === quickShortcutsAtom ? (quick as never) : get(atom);
          const on = captureCatalog(reading(true), true);
          const off = captureCatalog(reading(false), false);
          registry.set(referenceOpening, {
            ...current,
            captured: {
              on,
              off,
              origin: at && at !== document.body ? at : null,
              place: placeHere(),
              close: Boolean(pageSelection()),
            },
          });
        });
    }),
  ),
  CloseReference.toLayer(
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      return ({ key, land, picked, run, place, returnTo }) =>
        Effect.gen(function* () {
          const current = registry.get(referenceOpening);
          if (current?.key !== key || current.ended) return null;
          yield* handOn(
            (atom) => registry.get(atom),
            DialogRef,
            layerLanding(() => handBack(land)),
          );
          if (run !== null && !executeCommand(run, place ?? undefined))
            registry.update(referenceOpening, reopening(returnTo));
          return picked;
        });
    }),
  ),
  ReopenReference.toLayer(
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      return ({ returnTo }) =>
        Effect.sync(() => registry.update(referenceOpening, reopening(returnTo)));
    }),
  ),
);
const reopening = (returnTo: Element | null) =>
  opening({
    query: "",
    notice: "That command is no longer available",
    held: null,
    returnTo,
  });

// The search: Leaf's search field (`asSearchField`), whose combobox relations to the
// results and the chosen command's row are element references read once each draw
// commits (`Renderer.Refs`).
export const WireSearch = Mount.make(
  "WireSearch",
  {
    args: { selected: Schema.NullOr(Schema.String), caret: Schema.NullOr(CaretSchema) },
  },
  (
    search: HTMLInputElement,
    { caret }: { caret: Caret | null },
    changes: Stream.Stream<{ selected: string | null }>,
  ) =>
    Effect.gen(function* () {
      asSearchField(search);
      if (caret) search.setSelectionRange(...caret);
      const refs = yield* Renderer.Refs;
      const results = Option.getOrNull(yield* refs.lookup(ResultsRef));
      if (results) search.ariaControlsElements = [results];
      yield* Stream.runForEach(changes, ({ selected }) =>
        Effect.gen(function* () {
          const row = selected
            ? Option.getOrNull(yield* refs.lookup(RowRef.at(selected)))
            : null;
          if (search.ariaActiveDescendantElement !== row)
            search.ariaActiveDescendantElement = row;
        }),
      );
      return Component.noop;
    }),
);

// The reference belongs to the place it read its catalog at, and a move elsewhere ends
// it (records/dialog-opening.js): no pick runs on the place the user left, and the words in
// its search wait on the ended opening, where the next `?` starts with them.
export const KeepPlace = keepPlace("CommandReference.place", referenceOpening, {
  dialog: DialogRef,
  search: SearchRef,
  place: (current) => current.captured?.place,
  end: ({ key }, { query, caret }) =>
    query
      ? {
          key,
          query,
          caret,
          ended: true,
          standing: null,
          notice: null,
          held: null,
          returnTo: null,
          captured: null,
        }
      : null,
});

// Each step of ↑ and ↓ (`walked`) has the panel say where the chosen command stands
// among the commands the search shows, once the draw that chose it has committed, and
// go on saying it as the search narrows them, while that command stays chosen
// (records/walk-position.js, `beginWalk`).
export const PlaceWalk = Mount.make(
  "CommandReference.walk",
  {
    args: {
      ids: Schema.Array(Schema.String),
      chosen: Schema.NullOr(Schema.String),
      walked: Schema.Number,
    },
  },
  (
    _results: HTMLElement,
    args: { ids: readonly string[]; chosen: string | null; walked: number },
    changes: Stream.Stream<typeof args>,
  ) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const row = (id: string | undefined) =>
        id === undefined
          ? Effect.succeed(null)
          : Effect.map(refs.lookup(RowRef.at(id)), Option.getOrNull);
      let latest = args;
      let placed = args.walked;
      yield* Stream.runForEach(changes, (next) =>
        Effect.gen(function* () {
          latest = next;
          if (next.walked === placed || next.chosen === null) return;
          placed = next.walked;
          const ends = [yield* row(next.ids[0]), yield* row(next.ids.at(-1))];
          beginWalk(
            "shortcut-command",
            "Command",
            () => listWalkPosition(latest.ids, latest.chosen),
            { list: () => ends },
          );
        }),
      );
      return Component.noop;
    }),
);

// The reference's keys that stand against the page's. `?` puts the user back in the
// search, in place of the page's `?`, and Escape closes the reference, as Close does,
// which names it, behind a preview standing over the reference. Both are rows of the
// register (dom/keyboard/dispatch.js), which keeps `?` to the quick shortcuts preference
// and leaves it to the search while the user types there, and orders Escape's one step.
const REFERENCE_SCOPE: KeyScope = {
  scope: "command-reference",
  title: "In the command reference",
  stands: "around",
  // A modal: no key reaches the page behind it.
  claims: "all",
  rows: [
    {
      command: "command.reference.search",
      title: "search commands",
      keys: ["?"],
      does: "runs",
      listed: "never",
    },
    {
      command: "command.reference.close",
      title: "close command reference",
      keys: ["Escape"],
      does: "runs",
      listed: "never",
    },
  ],
};
// A description showing over the reference is Escape's first step.
const TIP_SCOPE: KeyScope = {
  scope: "hint",
  title: "A preview",
  stands: "over",
  rows: [
    {
      command: "preview.dismiss",
      title: "put the preview away",
      keys: ["Escape"],
      does: "runs",
      listed: "never",
    },
  ],
};

const handedBack = UiCommand.map((picked: KeyAddress | null) =>
  picked ? CommandReferenceMessage.HandedBack({ picked }) : Component.noop,
);
// Ask the pick's owner to run it once it offers it, where the user now stands.
const offered = (reading: KeyReading, picked: KeyAddress) =>
  reading.commands.some(({ at, runs }) => runs && sameAddress(at, picked));
const ask = (picked: KeyAddress) =>
  KeyPressesMessage.Pressed({ to: picked, binding: null });

const unmodified = (key: Html.KeyPayload) =>
  !key.shift && !key.ctrl && !key.alt && !key.meta && !key.composing;
// A step of ↑ or ↓ that `key` makes, or none.
const stepOf = (key: Html.KeyPayload) =>
  !unmodified(key)
    ? null
    : key.key === "ArrowDown"
      ? 1
      : key.key === "ArrowUp"
        ? -1
        : null;

// A command is one option of the results' listbox, a row (control-faces.js,
// `ACTION_FACES`) holding its title, its keys and its description, so the whole row is
// the press and wears the row's wash and ring. One the reference can't run, a key the
// browser owns or a gesture, stands as a disabled option at the same face. The row's
// words are its accessible name, so every option says its keys and description to a
// screen reader, and a voice-control user who says any of the words the row shows
// reaches it (WCAG 2.5.3, Label in Name). The results are one roving group: Tab reaches
// the selected command, or the first, and the arrows walk the rest. A row draws again
// only where its own facts change.
const EntryView = (
  h: H,
  entry: ReferenceEntry,
  promoted: boolean,
  selected: boolean,
  stop: boolean,
  tip: boolean,
) => {
  // Whitespace in these cells is observable to accessibility and command consumers.
  const cells = [
    h.span
      .class("lf-command-reference-action")
      .children(
        h.span.class("lf-command-reference-title-words").children(entry.title),
        promoted
          ? h.span.class("lf-command-reference-scope").children(entry.sectionTitle)
          : null,
      ),
    h.span
      .class("lf-command-reference-key")
      .children(entry.keySequence ? KeySequence(h, entry.keySequence) : null),
    entry.description
      ? h.span.class("lf-command-reference-description").children(entry.description)
      : null,
  ];
  const rowClass = `lf-command-reference-row${entry.sequenceControl ? " lf-sequence-command" : ""}`;
  // Its description is its tooltip, which the keyboard closes as it closes the reference.
  const told = (row: ReturnType<typeof drawRow>) =>
    entry.description
      ? Tooltip(h, {
          key: "tip",
          props: { open: tip },
          onEmit: {
            RequestedOpen: () => CommandReferenceMessage.AskedTip({ id: entry.id }),
            RequestedClose: () => CommandReferenceMessage.AskedTip({ id: null }),
          },
          view: (parts) =>
            contents(h, [
              parts.trigger(row),
              parts
                .positioner(h.div)
                .class("lf-ui lf-command-reference-tip")
                .children(
                  parts
                    .popup(h.div)
                    .class("lf-preview-face")
                    .children(entry.description),
                ),
            ]),
        })
      : row;
  const drawRow = () =>
    h.button
      .ref(RowRef.at(entry.id))
      .attrs(pressAttributes("row", `${rowClass} lf-command-reference-command`))
      .attr("role", "option")
      .attr("data-lf-command", entry.id)
      .attr("aria-selected", selected ? "true" : "false")
      .attr("tabindex", stop ? "0" : "-1")
      .on("click", CommandReferenceMessage.PressedCommand({ id: entry.id }))
      .on(
        "keydown",
        (key) => {
          const step = stepOf(key);
          return step
            ? CommandReferenceMessage.Stepped({ step, from: entry.id })
            : undefined;
        },
        { preventDefault: true },
      )
      .children(cells);
  const row = entry.actionable
    ? told(drawRow())
    : h.div
        .attrs(offerAttributes("div", actionClass("row", rowClass)))
        .attr("role", "option")
        .attr("data-lf-command", entry.id)
        .attr("aria-disabled", "true")
        .children(cells);
  return h.div
    .key(`entry:${entry.id}`)
    .attr("role", "group")
    .attr("aria-labelledby", promoted ? BINDING_MATCHES : entry.sectionId)
    .class(promoted && BINDING_MATCHES)
    .children(row);
};

// A section's band names the group of each command under it (`aria-labelledby`), as
// a listbox holds only options and their groups, so it stands out of the
// accessibility tree itself. It stands beside the rows, under their one parent
// (`rankCatalog`), as a list of groups holds its bands (controls.css, `.lf-rows-group`).
// The band's words stand in a part of their own, which cuts them where the band
// ends, with no space around them, so the heading reads as its title alone.
const HeadingView = (h: H, item: Extract<ReferenceItem, { kind: "heading" }>) =>
  h.h3
    .key(item.key)
    .class("lf-rows-head")
    .attr("id", item.id)
    .attr("aria-hidden", "true")
    .children(h.span.class("lf-row-main").children(item.title));

// The catalog the reference shows, with the quick shortcuts preference as it stands:
// from the keyboard's reading where `?` was pressed, else from the old register's, with
// the place each of its commands runs on.
const shownOf = (
  opening: ReferenceOpening,
  quick: boolean,
): { catalog: ReferenceCatalog; places: ReadonlyMap<string, object> } => {
  const captured = opening.captured!;
  const { standing } = opening;
  return standing
    ? { catalog: readingCatalog(readKeys(standing, quick).commands), places: new Map() }
    : quick
      ? captured.on
      : captured.off;
};

export const CommandReference = Html.component({
  name: "CommandReference",
  props: CommandReferenceProps,
  model: CommandReferenceModel,
  message: CommandReferenceMessage,
  events: CommandReferenceEvents,
  reads: {
    quick: QuickShortcuts,
    keyboard: {
      provider: Keyboard,
      onChange: () => CommandReferenceMessage.ReadKeys(),
    },
  },
}).make({
  // An opening starts on its words, saying its notice, and reads where the user stands
  // before drawing.
  init: ($) =>
    $.set({
      query: $.props.opening.query,
      selectedCommandId: null,
      notice: $.props.opening.notice,
      walked: 0,
      closing: false,
      picked: null,
      tip: null,
    }).run(CaptureReference.make({ key: $.props.opening.key })),
  // Once read, the reference draws, with the user in the search, or on Close where a
  // passage they hold keeps the selection, since focusing a text input replaces the
  // document's selection.
  onPropsChange: (props, previous) =>
    props.opening.captured && !previous.opening.captured
      ? CommandReferenceMessage.Read({ close: props.opening.captured.close })
      : undefined,
  update: {
    Read: ($, { close }) =>
      $.run(
        close ? HtmlCommand.focus(CloseRef, noop) : HtmlCommand.focus(SearchRef, noop),
      ),
    // Filtering a selected command away clears the selection rather than reviving it
    // when a later query happens to include the command again.
    Searched: ($, { query }) => {
      const next = { ...$.model, query, notice: null };
      const { catalog } = shownOf($.props.opening, $.reads.quick);
      const { selectedCommandId } = projectCommandReference(catalog, next);
      return $.set({ ...next, selectedCommandId });
    },
    ClearedSearch: ($) => {
      const next = { ...$.model, query: "", notice: null };
      const { catalog } = shownOf($.props.opening, $.reads.quick);
      const { selectedCommandId } = projectCommandReference(catalog, next);
      return $.set({ ...next, selectedCommandId }).run(
        HtmlCommand.focus(SearchRef, noop),
      );
    },
    FocusedSearch: ($) => $.run(HtmlCommand.focus(SearchRef, noop)),
    Stepped: ($, { step, from }) => {
      const { catalog } = shownOf($.props.opening, $.reads.quick);
      const shown = projectCommandReference(catalog, $.model);
      const records = shown.visibleCommands;
      if (!hasRows(records)) return $.model;
      const current = records.find(
        ({ id }) => id === (from ?? shown.selectedCommandId),
      );
      const next = clampedRow(records, current, step);
      const chosen = $.evolve({
        selectedCommandId: next.id,
        walked: $.model.walked + 1,
      });
      return (
        from ? chosen.run(HtmlCommand.focus(RowRef.at(next.id), noop)) : chosen
      ).run(HtmlCommand.scrollIntoView(RowRef.at(next.id), noop, { block: "nearest" }));
    },
    // The command pressed, else the one chosen, else the first shown, runs from where
    // the user stood.
    PressedCommand: ($, { id }) => {
      const { captured, returnTo } = $.props.opening;
      if ($.model.closing || !captured) return $.model;
      const { catalog, places } = shownOf($.props.opening, $.reads.quick);
      const { standing } = $.props.opening;
      const { visibleCommands, selectedCommandId } = projectCommandReference(
        catalog,
        $.model,
      );
      const pressed = id ?? selectedCommandId ?? visibleCommands[0]?.id;
      const entry = visibleCommands.find((one) => one.id === pressed);
      if (!entry) return $.model;
      return $.evolve({ closing: true }).run(
        CloseReference.make({
          key: $.props.opening.key,
          land: captured.origin,
          picked: standing
            ? (readKeys(standing, $.reads.quick).commands.find(
                ({ at }) => at.command === entry.id,
              )?.at ?? null)
            : null,
          run: standing ? null : entry.id,
          place: places.get(entry.id) ?? null,
          returnTo: returnTo ?? captured.origin,
        }).pipe(handedBack),
      );
    },
    // A pick runs on the thread or control it was listed for, once the user is back on it
    // and its owner offers it there, which follows from the return in the same task. The
    // dialog's own `close` is the next one, so a command its owner hasn't offered by then
    // is offered no longer.
    HandedBack: ($, { picked }) =>
      offered($.reads.keyboard.reading, picked)
        ? $.send(KeyPresses, ask(picked))
        : $.evolve({ picked }),
    ReadKeys: ($) => {
      const { picked } = $.model;
      return picked && offered($.reads.keyboard.reading, picked)
        ? $.evolve({ picked: null }).send(KeyPresses, ask(picked))
        : $.model;
    },
    AskedTip: ($, { id }) => $.evolve({ tip: id }),
    // The other catalog the opening read shows at once. The choice stands where it still
    // shows, as every reading of it asks among the commands shown
    // (`projectCommandReference`).
    ToggledQuickShortcuts: ($, { checked }) => $.run(QuickShortcuts.set(checked)),
    Dismissed: ($) => {
      const { captured, returnTo } = $.props.opening;
      const back = returnTo ?? captured?.origin ?? null;
      return $.model.closing
        ? $.model
        : $.evolve({ closing: true }).run(
            CloseReference.make({
              key: $.props.opening.key,
              land: back,
              picked: null,
              run: null,
              place: null,
              returnTo: back,
            }).pipe(handedBack),
          );
    },
    // The dialog's `close`, which the draw that closes it brings, as does the browser
    // closing it itself, when it hands nobody back: the browser has placed focus.
    Closed: ($) => {
      const { captured, returnTo } = $.props.opening;
      return $.model.picked
        ? $.evolve({ picked: null }).run(
            ReopenReference.make({ returnTo: returnTo ?? captured?.origin ?? null }),
          )
        : $.emit(CommandReferenceEvents.RequestedClose());
    },
  },
  view: (h, model) => {
    if (!h.props.opening.captured) return contents(h, []);
    const { catalog } = shownOf(h.props.opening, h.reads.quick);
    const shown = projectCommandReference(catalog, model);
    const closesNow =
      h.reads.keyboard.reading.closes?.command === "command.reference.close";
    const anyShown = shown.visibleCommands.length > 0;
    return (
      h.dialog
        .ref(DialogRef)
        .attr("id", "lf-command-reference")
        .class("lf-ui lf-command-reference")
        .attr("aria-label", "Command reference")
        .attr("closedby", "any")
        // Focused as it opens, so the dialog is not silent to a screen reader.
        .attr("tabindex", "-1")
        .modal(!model.closing)
        .on("cancel", CommandReferenceMessage.Dismissed(), {
          preventDefault: "always",
        })
        .on("close", CommandReferenceMessage.Closed())
        .attr(KEY_SCOPE, REFERENCE_SCOPE.scope)
        .children(
          KeyScopeRows(h, {
            key: "keys",
            props: { scope: REFERENCE_SCOPE },
            onEmit: {
              Pressed: ({ command }) =>
                command === "command.reference.close"
                  ? CommandReferenceMessage.Dismissed()
                  : CommandReferenceMessage.FocusedSearch(),
            },
          }),
          model.tip !== null && !model.closing
            ? KeyScopeRows(h, {
                key: "tip-keys",
                props: { scope: TIP_SCOPE },
                onEmit: {
                  Pressed: () => CommandReferenceMessage.AskedTip({ id: null }),
                },
              })
            : null,
          h.div.class("lf-command-reference-view").children(
            h.div
              .class("lf-dialog-head lf-command-reference-head")
              .onMount(KeepPlace({ key: h.props.opening.key }))
              .children(
                h.div.class("lf-dialog-title").children("Command reference"),
                actionPress(
                  h,
                  "symbol",
                  "lf-command-reference-close",
                  "Close the command reference",
                  { action: "close" },
                )
                  .ref(CloseRef)
                  .attr("aria-keyshortcuts", closesNow ? "Escape" : undefined)
                  .on("click", CommandReferenceMessage.Dismissed()),
              ),
            h.label.class("lf-choice lf-command-reference-preference").children(
              h.input
                .attr("type", "checkbox")
                .attr("name", "quick-keyboard-shortcuts")
                .attr("autocomplete", "off")
                .attr("aria-labelledby", "lf-quick-keyboard-label")
                .attr("aria-describedby", "lf-quick-keyboard-help")
                .prop("checked", h.reads.quick)
                .on("change", ({ checked }) =>
                  CommandReferenceMessage.ToggledQuickShortcuts({ checked }),
                ),
              h.span
                .attr("id", "lf-quick-keyboard-label")
                .children("Quick keyboard shortcuts"),
              h.small
                .class("lf-command-reference-help")
                .attr("id", "lf-quick-keyboard-help")
                .children("Use letters, numbers and symbols for Leaf actions."),
            ),
            searchFieldView(h, SEARCH, {
              value: model.query,
              input: (field) =>
                field
                  .ref(SearchRef)
                  .attrs({
                    role: "combobox",
                    "aria-autocomplete": "list",
                    "aria-expanded": "true",
                    "aria-haspopup": "listbox",
                  })
                  .value(model.query)
                  .on("input", ({ value: query }) =>
                    CommandReferenceMessage.Searched({ query }),
                  )
                  // ↑, ↓ and Enter choose and press a command while the words show one;
                  // otherwise they move the caret, as in any field. Enter presses only
                  // as it goes down, so an Enter held from the control that opened the
                  // reference runs nothing as it repeats; the arrows repeat.
                  .on(
                    "keydown",
                    (key) => {
                      if (!anyShown) return undefined;
                      const step = stepOf(key);
                      if (step)
                        return CommandReferenceMessage.Stepped({ step, from: null });
                      return key.key === "Enter" && unmodified(key) && !key.repeat
                        ? CommandReferenceMessage.PressedCommand({ id: null })
                        : undefined;
                    },
                    { preventDefault: true },
                  )
                  .onMount(
                    WireSearch({
                      selected: shown.selectedCommandId,
                      caret: h.props.opening.caret,
                    }),
                  ),
              onClear: CommandReferenceMessage.ClearedSearch(),
            }),
            h.div
              .class("lf-command-reference-meta")
              .attr("aria-live", "polite")
              .children(shown.metadata),
            // The results scroll under their group headings, a reading region of their
            // own, which takes a Tab stop where it has something out of sight.
            ReadingRegions(h, {
              view: (regions) =>
                regions
                  .region(h.div, { name: "command-reference" })
                  .ref(ResultsRef)
                  .attr("id", "lf-command-reference-results")
                  .class("lf-command-reference-results lf-rows-group")
                  .attr("role", "listbox")
                  .attr("aria-label", "Command reference")
                  .onMount(
                    PlaceWalk({
                      ids: shown.visibleCommands.map(({ id }) => id),
                      chosen: shown.selectedCommandId,
                      walked: model.walked,
                    }),
                  )
                  .children([
                    ...shown.rows.map((item) =>
                      item.kind === "heading"
                        ? HeadingView(h, item)
                        : h.lazy(
                            EntryView,
                            item.entry,
                            item.promoted,
                            item.entry.id === shown.selectedCommandId,
                            item.entry.id === shown.tabStopCommandId,
                            item.entry.id === model.tip && !model.closing,
                          ),
                    ),
                    h.div
                      .key("empty")
                      .class("lf-rows-empty")
                      .attr("role", "option")
                      .attr("aria-disabled", "true")
                      .attr("hidden", shown.shown !== 0 ? "" : undefined)
                      .children("No matching commands."),
                  ]),
            }),
          ),
        )
    );
  },
});

// ---------------------------------------------------------------------------
// The doors
// ---------------------------------------------------------------------------

/** Declare the reference's doors: `?` from wherever a key reaches, and the page's
 *  Keyboard shortcuts row. `beforeOpening` ends what a press must end before the
 *  reference opens over it, such as an armed Go-to sequence or react mode, so the
 *  catalog lists what works once it has. */
export function declareCommandReference({
  beforeOpening,
}: {
  beforeOpening: () => unknown;
}) {
  pageCommand({
    id: "command.reference.open",
    touch: false,
    runFromCommandReference: false,
    keys: ["?"],
    title: "Command reference",
    run: () => {
      beforeOpening();
      openCommandReference();
    },
  });
  // The row's press stands where the user pressed it, such as the floating panel's leaf,
  // and is handed the location they had before stepping in. The reference opens from
  // that place, so its commands act there, as `?` pressed there would; closing it unrun
  // returns to the control that opened it.
  registerPageControl({
    key: "keyboard",
    rank: PAGE_CONTROL_RANK.keyboard,
    label: "Keyboard shortcuts",
    shortcut: ["?"],
    group: "page",
    press: (held) => {
      const door = focused(readAtom);
      beforeOpening();
      openCommandReference({ held, returnTo: door });
    },
  });
}
