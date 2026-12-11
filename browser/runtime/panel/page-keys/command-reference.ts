/* The command reference behind `?`: the commands that work where the user pressed it,
   in a modal search.

   `?` lists only what works where it was pressed (the maintainer's pick): the rows of
   the scopes the user stands in there, as a press would walk them (dom/keyboard/dispatch.js,
   `stack`), each a command that runs from there or a key the row names live there.
   Opened outside a thread it omits the thread's commands, and opened in one it lists
   them first, innermost scope first. Opening reads that catalog before the dialog takes
   focus, as data: display words and command ids, no callbacks or predicates. It reads
   it twice, with quick shortcuts on and off, so the preference's box switches between
   them without reading the register again.

   An opening is state (`referenceOpening`): the catalogs, the words to search for, a
   notice, whether a passage the user holds keeps the selection, and two places: where
   the user stood (`origin`), which a picked command runs from, and where Escape and
   Close hand them back (`returnTo`), the control that opened it where that is another
   place, as the page controls' row is. The document's root draws `CommandReference`
   for each opening (document-root.js), and it stands open while it is drawn, as the
   guides' modal for a self-contained task does (`05_state/30_popups-and-modals.ts`).
   Its Model is what the user does there: the search's words, the command ↑↓ chooses,
   and what the meta line says in place of the count. It ranks the frozen catalog as the
   user types (`projectCommandReference`) and keys every row by its command, under one
   parent, so filtering and promotion reorder the rows rather than drawing them again.

   ↑ and ↓ choose a command and Enter in the search presses it. On a command, ↑ and ↓
   are its own `keydown`'s, and so is `?`, which puts the user back in the search. In
   the search they are rows of the register standing on the field (`searchKeys`), since
   Leaf reads a key typed into its own fields at the field, after any handler of the
   view's. Escape is Close's row in the register, behind the preview standing over the
   reference (`REFERENCE_ESCAPE`), and a press on the backdrop is the dialog's
   `cancel`; either closes it and hands the user back (`CloseReference`). A command pressed closes the reference, hands the user back to
   where they stood and resolves its id afresh there, in the same task, so no newer
   input can reinterpret it; one that no longer runs there opens the reference again
   with that said.

   Every row wears one face. A row's description is its button's tooltip, and the meta
   line under the search shows it in place of the title for the row ↑↓ chooses, so the
   keyboard reaches it too. As a grey line under the title it made the catalog harder to
   scan for the few rows that have one, so that line shows only where there is no hover
   to raise the tooltip. The meta line keeps one line, cutting a long description short,
   as the chosen row does, so the results never move under the walk; a screen reader
   hears it whole.

   `?` opens it from anywhere a key reaches, and the page's controls carry the same
   door as their Keyboard shortcuts row (base/page-controls.js), for a pointer. That row
   opens it from where the user was before pressing it, and Escape returns to the row's
   door. */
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
  UiSchema,
} from "/vendor/effect-ui.js";
import { labelWords } from "../../lib/words.js";
import { closeNativeLayer, dismissPopovers } from "../../dom/layer-stack.js";
import {
  bindings,
  declaredBindings,
  bindingEnabledFor,
  QuickShortcuts,
  quickShortcutsAtom,
  clampedRow,
  hasRows,
  commandPresentations,
  commandBinding,
  contextBindings,
  allBindings,
  descriptionOf,
  titleOf,
  live,
  routedCommand,
  spell,
  spokenBinding,
  word,
} from "../../dom/keyboard/bindings.js";
import type { Command, CommandRoute, Scope } from "../../dom/keyboard/bindings.js";
import { beginWalk, listWalkPosition } from "../../records/walk-position.js";
import {
  completeRowKeySteps,
  completeRowSteps,
  stepText,
  keySequenceModel,
  KeySequence,
} from "../../dom/keyboard/key-sequence.js";
import type { KeySequenceStep } from "../../dom/keyboard/key-sequence.js";
import { closeLayer, handBack } from "../../dom/focus-layers.js";
import { focused, currentLocationIn } from "../../dom/focus.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import { blurFocused } from "../../dom/focus-targets.js";
import { asSearchField } from "../../dom/control-labels.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
  searchFieldMarks,
  searchFieldView,
} from "../../lib/controls.js";
import { actionClass } from "../../lib/control-faces.js";
import { elementRef, noop } from "../../lib/effect-helpers.js";
import { pageCommand } from "../../dom/keyboard/register.js";
import { commandSteps, doorSteps } from "../../dom/keyboard/control-keys.js";
import { PAGE_CONTROL_RANK, registerPageControl } from "../../base/page-controls.js";
import {
  DeclareKeys,
  settleKeys,
  standKeys,
  type DeclaredKeys,
  type DrawnScope,
} from "../../dom/keyboard/scopes.js";
import { repaint } from "../../dom/repaint.js";
import { pageSelection } from "../../annotations/composing/capture.js";
import {
  availableCommandRoutes,
  executeCommand,
  stack,
} from "../../dom/keyboard/dispatch.js";
import { returnPlace } from "../../records/history.js";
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
  order: Schema.Number,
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
  total: Schema.Number,
  entries: Schema.Array(ReferenceEntrySchema),
  sections: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      words: Schema.String,
      order: Schema.Number,
      entries: Schema.Array(ReferenceEntrySchema),
    }),
  ),
});
type ReferenceCatalog = typeof CatalogSchema.Type;
type CatalogSection = ReferenceCatalog["sections"][number];

type ReferenceRow = { row: Command; sequence: Scope["sequence"] };

// The scopes the user stands in, innermost first, as a press walks them, each title one
// section: a scope's rows join the first section of its title, and a row an inner scope
// already gave keeps its place, so a command shared by nested instances lists once, in
// the words of the innermost. A scope without a title is the page's own. The boundary a
// native layer stands at holds only `?` itself, which the page's own keys list.
function sectionsInForce(get: AtomRead) {
  const sections = new Map<string | null, Map<string | symbol, ReferenceRow>>();
  // A contextual alias, such as an obligation's digit, shares its command's id but is
  // another way to reach it, so it keeps a place of its own until the presentations
  // choose between them. Internal keys stand in a separate identity space; no authored
  // command id can collide with them.
  const contextualIds = new Map<string, symbol>();
  const identity = (scope: Scope, row: Command) => {
    if (!scope.contextual) return row.id;
    let id = contextualIds.get(row.id);
    if (!id) contextualIds.set(row.id, (id = Symbol(row.id)));
    return id;
  };
  for (const scope of stack(get)) {
    if (scope.escapeBoundary) continue;
    const title = scope.title ?? null;
    const rows = sections.get(title) ?? new Map<string | symbol, ReferenceRow>();
    sections.set(title, rows);
    // A scope's sequence prefix belongs to the rows that scope gave.
    const sequence = doorSteps(scope, get) ?? scope.sequence;
    for (const row of scope.rows) {
      const key = identity(scope, row);
      if (!rows.has(key)) rows.set(key, { row, sequence });
    }
  }
  // A way out reads after the interaction it exits.
  const exit = (row: Command) => (bindings(get, row).includes("Escape") ? 1 : 0);
  return [...sections].map(([title, rows]) => ({
    title,
    rows: [...rows.values()].sort((left, right) => exit(left.row) - exit(right.row)),
  }));
}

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
  declared: readonly string[],
): KeySequenceStep[] => {
  const alternatives = route?.binding === undefined ? declared : [route.binding];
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

// The catalog of what works where the user stands, with quick shortcuts `quick`, read
// once as the reference opens. A command the reference runs is listed where it runs
// from here, which `availableCommandRoutes` answers as a press would; a row it can't run,
// a key the browser owns or a gesture, where its row is live. Search never calls back
// into the register, and the catalog holds no executable command or predicate.
function captureCatalog(get: AtomRead, quick: boolean): ReferenceCatalog {
  const openRoutes = availableCommandRoutes(get, { commands: true, quick });
  const enabled = (binding: string) => bindingEnabledFor(binding, quick);
  const scopes = sectionsInForce(get)
    .map(({ title, rows }) => ({
      title: title ?? "On this page",
      rows: rows
        // A row that only says why its key does nothing here, as `r` on a resolved
        // thread says it's resolved already, answers no to `commandReferenceWhen`.
        .filter(({ row }) =>
          row.commandReferenceWhen ? row.commandReferenceWhen() : live(get, row),
        )
        .map(({ row, sequence: prefix }) => {
          const sequence = [...(word(get, prefix) ?? [])];
          const declared = [...allBindings(get, row)];
          const shownBindings = declared.filter(enabled);
          const referenceRow = { ...row, keys: shownBindings };
          const baseTitle = titleOf(get, row);
          const baseDescription = descriptionOf(get, row);
          return {
            row,
            sequence,
            declared,
            // A command with no key of its own may still be a door's destination, as
            // `g T` opens Threads, whose keys it shows as the page's menu does.
            doorKeys: declared.length ? [] : commandSteps(row.id, get),
            rowBindings: [...declaredBindings(get, row)],
            referenceRow,
            baseTitle,
            baseDescription,
            familySteps: shownBindings.length
              ? [...sequence, ...completeRowSteps(referenceRow, null, quick)]
              : [],
            presentations: commandPresentations(get, row, declared, {
              includeUnavailable: true,
            }).map(({ id, route }) => {
              const [binding] = route ? contextBindings(get, route) : [];
              return {
                id,
                route:
                  route && route.binding === undefined && binding !== undefined
                    ? { ...route, binding }
                    : route,
              };
            }),
          };
        }),
    }))
    .filter(({ rows }) => rows.length);

  type RowInfo = (typeof scopes)[number]["rows"][number];
  const runsHere = (rowInfo: RowInfo, route: CommandRoute | null) => {
    const routes = openRoutes.get(rowInfo.row) ?? new Map();
    const alternatives = route ? [route.binding] : rowInfo.rowBindings;
    return rowInfo.declared.length === 0
      ? routes.has(undefined)
      : alternatives.some((binding) => routes.has(binding));
  };
  // Whether the reference can run a row is a fact of its declaration. It runs what the
  // row's key runs (dom/keyboard/dispatch.js, `invocationFor`): its action, the command
  // it routes to, or the press of the control it names, as `r` presses a thread's
  // Resolve (dom/keyboard/bindings.js, `commandRun`).
  const actionable = (row: Command, route: CommandRoute | null) =>
    Boolean(
      (route?.run ||
        row.run ||
        (commandBinding(get, row, route) != null && row.runKey) ||
        routedCommand(route) ||
        (route?.control ?? row.control) !== undefined) &&
      (routedCommand(route)?.row ?? row).runFromCommandReference !== false,
    );

  // One command id is one capability, with potentially several ways to reach it. A
  // control's native Enter/Space scope can name that capability without an action of
  // its own. Prefer a row the reference can invoke, then teach a keyboard route rather
  // than an unbound control.
  const preferred = new Map<
    string,
    {
      row: Command;
      binding: string | null;
      actionable: boolean;
      keyed: boolean;
    }
  >();
  for (const { rows } of scopes)
    for (const rowInfo of rows)
      for (const { id, route } of rowInfo.presentations) {
        const candidate = {
          row: rowInfo.row,
          binding: route?.binding ?? null,
          actionable: actionable(rowInfo.row, route),
          keyed: rowInfo.declared.length > 0,
        };
        // A command listed to be run runs from here, or isn't listed.
        if (candidate.actionable && !runsHere(rowInfo, route)) continue;
        const prior = preferred.get(id);
        if (
          !prior ||
          (!prior.actionable && candidate.actionable) ||
          (prior.actionable === candidate.actionable && !prior.keyed && candidate.keyed)
        )
          preferred.set(id, candidate);
      }

  const presented = new Set<string>();
  const sections: CatalogSection[] = [];
  const entries: ReferenceEntry[] = [];
  for (const { title: sectionTitle, rows } of scopes) {
    const sectionOrder = sections.length;
    const sectionEntries: ReferenceEntry[] = [];
    for (const rowInfo of rows) {
      for (const { id, route } of rowInfo.presentations) {
        const chosen = preferred.get(id);
        if (
          chosen?.row !== rowInfo.row ||
          chosen.binding !== (route?.binding ?? null) ||
          presented.has(id)
        )
          continue;
        presented.add(id);
        const title = listedTitle(route ? titleOf(get, route) : rowInfo.baseTitle);
        const description =
          route?.description !== undefined
            ? descriptionOf(get, route)
            : rowInfo.baseDescription;
        const alternatives = (
          route?.binding === undefined ? rowInfo.declared : [route.binding]
        ).filter(enabled);
        const ownSteps =
          alternatives.length || rowInfo.declared.length === 0
            ? completeRowKeySteps(rowInfo.referenceRow, route, quick)
            : [];
        const keySteps = ownSteps.length
          ? [...rowInfo.sequence.map((step) => [step]), ...ownSteps]
          : rowInfo.doorKeys.map((step) => [step]);
        const steps = keySteps.map(stepText);
        const spokenSteps = referenceKeySteps(route, keySteps, rowInfo.declared);
        const doorForm = rowInfo.doorKeys.length
          ? [
              {
                display: rowInfo.doorKeys.join(" "),
                spoken: rowInfo.doorKeys.join(" "),
              },
            ]
          : [];
        const entry: ReferenceEntry = {
          id,
          sectionId: `lf-command-reference-section-${sectionOrder}`,
          sectionTitle,
          order: sectionEntries.length,
          sequenceControl: Boolean(rowInfo.row.sequenceControl),
          steps,
          keySequence: steps.length ? keySequenceModel(spokenSteps) : null,
          title,
          description,
          actionable: chosen.actionable,
          bindingForms: [
            ...alternatives.map((binding) => ({
              display: [...rowInfo.sequence, spell(binding)].join(" "),
              spoken: [...rowInfo.sequence, spokenBinding(binding)].join(" "),
            })),
            ...doorForm,
          ],
          directWords: commandReferenceWords(
            `${id} ${sectionTitle} ${steps.join(" ")} ${title} ${description}`,
          ),
          familyWords: commandReferenceWords(
            `${rowInfo.row.id} ${rowInfo.familySteps.join(" ")} ${rowInfo.baseTitle} ${rowInfo.baseDescription}`,
          ),
        };
        entries.push(entry);
        sectionEntries.push(entry);
      }
    }
    if (!sectionEntries.length) continue;
    sections.push({
      id: `lf-command-reference-section-${sectionOrder}`,
      title: sectionTitle,
      words: commandReferenceWords(sectionTitle),
      order: sectionOrder,
      entries: sectionEntries,
    });
  }
  return { total: entries.length, entries, sections };
}

// ---------------------------------------------------------------------------
// Ranking the catalog by the search's words
// ---------------------------------------------------------------------------

type ReferenceItem =
  | { kind: "heading"; key: string; id: string; title: string; hidden: boolean }
  | {
      kind: "entry";
      key: string;
      entry: ReferenceEntry;
      promoted: boolean;
      hidden: boolean;
    };
const BINDING_MATCHES = "lf-command-reference-binding-matches";
const headingItem = (key: string, id: string, title: string, hidden = false) =>
  ({ kind: "heading", key, id, title, hidden }) as const;
const commandItem = (entry: ReferenceEntry, promoted: boolean, hidden = false) =>
  ({
    kind: "entry",
    key: `entry:${entry.id}`,
    entry,
    promoted,
    hidden,
  }) as const;

// What the meta line says of the row ↑↓ selects. The row already shows its title.
const selectionMeta = (entry: ReferenceEntry) =>
  [entry.description || entry.title, entry.steps[0], "⏎ activate"]
    .filter(Boolean)
    .join(" · ");

// The frozen catalog ranked by the search's words, without reading or moving its
// rendered rows: what the results show, in order, the commands among them, and every
// row of the catalog, the shown ones in their order and the rest hidden after them,
// all under one keyed parent, so filtering and promotion reorder the rows the reference
// drew rather than drawing them again.
function rankCatalog(catalog: ReferenceCatalog, words: string) {
  const query = commandReferenceWords(words);
  const bindingQuery = commandReferenceBinding(words);
  const foldedBindingQuery = bindingQuery.toLocaleLowerCase();
  const directMatch =
    Boolean(query) &&
    catalog.entries.some((entry) => entry.directWords.includes(query));
  const scored = catalog.sections.map((section) => {
    const sectionMatch = Boolean(query) && section.words.includes(query);
    const entries = section.entries.map((entry) => {
      const exactBinding =
        Boolean(bindingQuery) &&
        entry.bindingForms.some(({ display }) => display.startsWith(bindingQuery));
      const foldedBinding =
        Boolean(foldedBindingQuery) &&
        entry.bindingForms.some(({ display }) =>
          display.toLocaleLowerCase().startsWith(foldedBindingQuery),
        );
      const spokenPrefix =
        Boolean(foldedBindingQuery) &&
        entry.bindingForms.some(({ spoken }) =>
          spoken.toLocaleLowerCase().startsWith(foldedBindingQuery),
        );
      const rank = !query
        ? 0
        : exactBinding
          ? 0
          : foldedBinding
            ? 1
            : spokenPrefix
              ? 2
              : sectionMatch || entry.directWords.includes(query)
                ? 3
                : !directMatch && entry.familyWords.includes(query)
                  ? 4
                  : Infinity;
      return { entry, section, rank };
    });
    return { section, entries };
  });
  const ranked = scored.flatMap(({ entries }) => entries);
  const bindingMatches = query
    ? ranked
        .filter(({ rank }) => rank <= 2)
        .sort(
          (left, right) =>
            left.rank - right.rank ||
            left.section.order - right.section.order ||
            left.entry.order - right.entry.order,
        )
    : [];
  const promoted = new Set(bindingMatches.map(({ entry }) => entry.id));
  const sections = scored
    .map(({ section, entries }) => {
      const matches = entries
        .filter(
          (candidate) =>
            Number.isFinite(candidate.rank) && !promoted.has(candidate.entry.id),
        )
        .sort(
          (left, right) =>
            left.rank - right.rank || left.entry.order - right.entry.order,
        );
      return {
        ...section,
        rank: matches[0]?.rank ?? Infinity,
        entries: matches.map(({ entry }) => entry),
      };
    })
    .sort((left, right) => left.rank - right.rank || left.order - right.order);
  const visibleEntries = [
    ...bindingMatches.map(({ entry }) => ({ entry, promoted: true })),
    ...sections.flatMap(({ entries: visible }) =>
      visible.map((entry) => ({ entry, promoted: false })),
    ),
  ];
  const visibleCommands = visibleEntries.filter(({ entry }) => entry.actionable);
  const shown = ranked.filter(({ rank }) => Number.isFinite(rank)).length;
  // What the results show, in order: the commands whose keys the words begin, under a
  // heading of their own, then each section the words reach, under its own.
  const items: ReferenceItem[] = [
    ...(bindingMatches.length
      ? [headingItem("heading:bindings", BINDING_MATCHES, "Matching shortcuts")]
      : []),
    ...bindingMatches.map(({ entry }) => commandItem(entry, true)),
    ...sections.flatMap((section) =>
      section.entries.length
        ? [
            headingItem(`heading:${section.id}`, section.id, section.title),
            ...section.entries.map((entry) => commandItem(entry, false)),
          ]
        : [],
    ),
  ];
  const keys = new Set(items.map(({ key }) => key));
  const rest = [
    headingItem("heading:bindings", BINDING_MATCHES, "Matching shortcuts", true),
    ...catalog.sections.map((section) =>
      headingItem(`heading:${section.id}`, section.id, section.title, true),
    ),
    ...catalog.entries.map((entry) => commandItem(entry, false, true)),
  ];
  return {
    query,
    shown,
    rows: [...items, ...rest.filter(({ key }) => !keys.has(key))],
    visibleCommands,
  };
}

// What the reference shows for what the user did in it: the ranking, the command chosen
// among those it shows, the results' one Tab stop, and the meta line.
function projectCommandReference(catalog: ReferenceCatalog, state: Model) {
  const ranked = rankCatalog(catalog, state.query);
  const selectedCommandId =
    ranked.visibleCommands.find(({ entry }) => entry.id === state.selectedCommandId)
      ?.entry.id ?? null;
  return {
    ...ranked,
    metadata:
      state.metaOverride ??
      (ranked.query
        ? `${ranked.shown} of ${catalog.total} commands · ↑↓ choose · ⏎ activate`
        : `${catalog.total} commands · ↑↓ choose · ⏎ activate`),
    selectedCommandId,
    tabStopCommandId: selectedCommandId ?? ranked.visibleCommands[0]?.entry.id ?? null,
  };
}

// ---------------------------------------------------------------------------
// An opening
// ---------------------------------------------------------------------------

const ElementRefSchema = elementRef();
/** One opening of the reference: the catalogs read where the user stood, with quick
 *  shortcuts on and off, the words its search starts on, a notice saying why it opened
 *  again, whether a passage the user holds keeps the selection (`close`, which starts
 *  them on Close rather than in the search), where they stood (`origin`, which a picked
 *  command runs from) and where closing hands them back (`returnTo`). Each is data but
 *  the two places, which are the controls focus returns to. */
const ReferenceOpeningSchema = Schema.Struct({
  key: Schema.Number,
  catalogs: Schema.Struct({ on: CatalogSchema, off: CatalogSchema }),
  query: Schema.String,
  notice: Schema.NullOr(Schema.String),
  close: Schema.Boolean,
  origin: Schema.NullOr(ElementRefSchema),
  returnTo: Schema.NullOr(ElementRefSchema),
});
export type ReferenceOpening = typeof ReferenceOpeningSchema.Type;

let openings = 0;
/** The reference's opening while it stands open, null while it doesn't. The document's
 *  root draws `CommandReference` from it (document-root.js). */
export const referenceOpening = Atom.make<ReferenceOpening | null>(null).pipe(
  Atom.keepAlive,
);

// The register as it stands, read with quick shortcuts `quick`, so the catalog for the
// preference the user doesn't have yet reads the keys it would give.
const withQuick =
  (quick: boolean): AtomRead =>
  (atom) =>
    (atom as unknown) === quickShortcutsAtom ? (quick as never) : readAtom(atom);

/** Open the reference from where the user stands. Modal entry dismisses the auto and
 *  hint popovers standing, handing the user back from them, so the popovers go first and
 *  the catalog is read from where that leaves the user, before the dialog takes focus.
 *  A user working from the page stands on `body`, which is no place to hand back to:
 *  focusing it resets the browser's sequential focus navigation starting point to the top
 *  of the document, so closing lands them where they read (dom/focus-layers.js, `handBack`). */
function openCommandReference({
  returnTo = null,
  query = "",
  notice = null,
}: {
  returnTo?: Element | null;
  query?: string;
  notice?: string | null;
}) {
  dismissPopovers();
  settleKeys();
  const at = focused(readAtom);
  const origin = at && at !== document.body ? at : null;
  documentRuntime.registry.set(referenceOpening, {
    key: (openings += 1),
    catalogs: {
      on: captureCatalog(withQuick(true), true),
      off: captureCatalog(withQuick(false), false),
    },
    query,
    notice,
    close: Boolean(pageSelection()),
    origin,
    returnTo: returnTo ?? origin,
  });
}

/** The reference opened on words already typed, as the leaf's menu passes on those its
 *  own search holds, so one catalog answers every search for a command. */
export const findCommands = (query: string, returnTo: Element | null = null) =>
  openCommandReference({ returnTo, query });

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

const CommandReferenceProps = Schema.Struct({
  opening: ReferenceOpeningSchema,
});
const CommandReferenceModel = Schema.Struct({
  query: Schema.String,
  selectedCommandId: Schema.NullOr(Schema.String),
  // What the meta line says in place of the count: the selected command, or why the
  // reference opened again.
  metaOverride: Schema.NullOr(Schema.String),
  // How many steps ↑ and ↓ have taken, so each says where it landed (`PlaceWalk`).
  walked: Schema.Number,
  // Set once the reference closes, by a dismissal or a command, so the dialog leaves
  // the top layer in that draw.
  closing: Schema.Boolean,
});
type Model = typeof CommandReferenceModel.Type;

const CommandReferenceMessage = UiSchema.TaggedEnum({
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
  // The browser closed the dialog itself.
  ClosedByBrowser: {},
  Closed: {},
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

/** Close the reference and hand the user back, as one act (dom/focus-layers.js,
 *  `closeLayer`): to `land`, else to the place they read (`handBack`). A closed dialog's
 *  search box keeps focus until the browser's next focus fixup, so the repaint would
 *  read the user as still typing there: the close lets go of it with the dialog, and
 *  lands the user once the repaint has run. Where it closes to `run` a picked command,
 *  `land` is where the user stood, and the command's id is resolved afresh there in the
 *  same task, so no newer input reinterprets it; one that no longer runs there opens the
 *  reference again, saying so. */
export const CloseReference = UiCommand.make(
  "CommandReference.close",
  {
    args: {
      land: Schema.NullOr(ElementRefSchema),
      run: Schema.NullOr(Schema.String),
      returnTo: Schema.NullOr(ElementRefSchema),
    },
  },
  ({ land, run, returnTo }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const dialog = Option.getOrNull(yield* refs.lookup(DialogRef));
      closeLayer(
        () => {
          if (dialog?.open) closeNativeLayer(dialog);
          if (currentLocationIn(readAtom, dialog)) blurFocused();
          repaint();
        },
        () => handBack(land),
      );
      if (run !== null && !executeCommand(run))
        openCommandReference({
          returnTo,
          notice: "That command is no longer available",
        });
      return CommandReferenceMessage.Closed();
    }),
);
// The search: Leaf's search field (`asSearchField`), whose combobox relations to the
// results and the chosen command's row are element references read once each draw
// commits (`Renderer.Refs`). Its keys stand on the field while the words show a
// command (`searchKeys`), stood here since the field takes this one Mount.
export const WireSearch = Mount.makeStream(
  "WireSearch",
  {
    args: { selected: Schema.NullOr(Schema.String), anyShown: Schema.Boolean },
  },
  (
    search: HTMLInputElement,
    _args: unknown,
    changes: Stream.Stream<{ selected: string | null; anyShown: boolean }>,
  ) =>
    Stream.callback<Msg, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        asSearchField(search);
        const refs = yield* Renderer.Refs;
        const send = (message: Msg) => void Queue.offerUnsafe(queue, message);
        const results = Option.getOrNull(yield* refs.lookup(ResultsRef));
        if (results) search.ariaControlsElements = [results];
        let withdraw = () => {};
        let stood = false;
        yield* Effect.addFinalizer(() => Effect.sync(() => withdraw()));
        yield* Stream.runForEach(changes, ({ selected, anyShown }) =>
          Effect.gen(function* () {
            const row = selected
              ? Option.getOrNull(yield* refs.lookup(RowRef.at(selected)))
              : null;
            if (search.ariaActiveDescendantElement !== row)
              search.ariaActiveDescendantElement = row;
            if (anyShown === stood) return;
            stood = anyShown;
            withdraw();
            withdraw = anyShown ? standKeys(search, searchKeys, send) : () => {};
          }),
        );
      }),
    ),
);

// ↑, ↓ and Enter choose and press a command while the words show one; otherwise they
// move the caret, as in any field. Leaf reads a key typed into its own fields at the
// field (base/field-keys.js), so these stand on the field itself, ahead of its typing,
// and its keys reach Leaf once.
const searchKeys: DeclaredKeys<Msg> = (field, send) => ({
  at: field,
  title: null,
  rows: [
    {
      id: "command.reference.command.next",
      keys: ["ArrowDown"],
      title: "choose next",
      repeat: true,
      travels: true,
      run: () => send(CommandReferenceMessage.Stepped({ step: 1, from: null })),
    },
    {
      id: "command.reference.command.previous",
      keys: ["ArrowUp"],
      title: "choose previous",
      repeat: true,
      travels: true,
      run: () => send(CommandReferenceMessage.Stepped({ step: -1, from: null })),
    },
    {
      id: "command.reference.command.activate",
      keys: ["Enter"],
      title: "activate",
      run: () => send(CommandReferenceMessage.PressedCommand({ id: null })),
    },
  ],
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

// Escape closes the reference, as Close does, which names it. Escape's order among the
// steps standing, a preview over the reference first, is still the register's
// (dom/keyboard/dispatch.js, `escapeOrder`), so the row stands there; taking the key
// there also keeps it from a search field's own Escape, which would clear the words.
const REFERENCE_ESCAPE: DrawnScope<Msg> = {
  title: "In the command reference",
  escape: "inner",
  rows: [
    {
      id: "command.reference.close",
      keys: ["Escape"],
      title: "close command reference",
      control: CloseRef,
      runFromCommandReference: false,
      message: CommandReferenceMessage.Dismissed(),
    },
  ],
};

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
// `?` on a control of the reference puts the user back in its search, the one key that
// reaches through a modal surface (dom/keyboard/register.js, `allButCommandReference`).
const asksAgain = (key: Html.KeyPayload) =>
  key.key === "?" && !key.ctrl && !key.alt && !key.meta && !key.composing;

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
  hidden: boolean,
  selected: boolean,
  stop: boolean,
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
  const row = entry.actionable
    ? h.button
        .ref(RowRef.at(entry.id))
        .attrs(pressAttributes("row", `${rowClass} lf-command-reference-command`))
        .attr("role", "option")
        .attr("data-lf-command", entry.id)
        .attr("data-lf-selected", String(selected))
        .attr("aria-selected", selected ? "true" : "false")
        .attr("tabindex", stop ? "0" : "-1")
        .prop("lfPreview", () =>
          entry.description ? { detail: [entry.description] } : null,
        )
        .on("click", CommandReferenceMessage.PressedCommand({ id: entry.id }))
        .on(
          "keydown",
          (key) => {
            const step = stepOf(key);
            if (step) return CommandReferenceMessage.Stepped({ step, from: entry.id });
            if (asksAgain(key)) return CommandReferenceMessage.FocusedSearch();
            return undefined;
          },
          { preventDefault: true },
        )
        .children(cells)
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
    .attr("hidden", hidden ? "" : undefined)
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
    .attr("hidden", item.hidden ? "" : undefined)
    .children(h.span.class("lf-row-main").children(item.title));

export const CommandReference = Html.component({
  name: "CommandReference",
  props: CommandReferenceProps,
  model: CommandReferenceModel,
  message: CommandReferenceMessage,
  events: CommandReferenceEvents,
  reads: { quick: QuickShortcuts },
}).make({
  // An opening starts on its words, saying its notice, with the user in the search, or
  // on Close where a passage they hold keeps the selection, since focusing a text input
  // replaces the document's selection.
  init: ($) =>
    $.set({
      query: $.props.opening.query,
      selectedCommandId: null,
      metaOverride: $.props.opening.notice,
      walked: 0,
      closing: false,
    }).run(
      $.props.opening.close
        ? HtmlCommand.focus(CloseRef, noop)
        : HtmlCommand.focus(SearchRef, noop),
    ),
  update: {
    // Filtering a selected command away clears the selection rather than reviving it
    // when a later query happens to include the command again.
    Searched: ($, { query }) => {
      const next = { ...$.model, query, metaOverride: null };
      const { selectedCommandId } = projectCommandReference(catalogOf($), next);
      return $.set({ ...next, selectedCommandId });
    },
    ClearedSearch: ($) => {
      const next = { ...$.model, query: "", metaOverride: null };
      const { selectedCommandId } = projectCommandReference(catalogOf($), next);
      return $.set({ ...next, selectedCommandId }).run(
        HtmlCommand.focus(SearchRef, noop),
      );
    },
    FocusedSearch: ($) => $.run(HtmlCommand.focus(SearchRef, noop)),
    Stepped: ($, { step, from }) => {
      const shown = projectCommandReference(catalogOf($), $.model);
      const records = shown.visibleCommands;
      if (!hasRows(records)) return $.model;
      const current = records.find(
        ({ entry }) => entry.id === (from ?? shown.selectedCommandId),
      );
      const next = clampedRow(records, current, step).entry;
      const chosen = $.evolve({
        selectedCommandId: next.id,
        metaOverride: selectionMeta(next),
        walked: $.model.walked + 1,
      });
      return (
        from ? chosen.run(HtmlCommand.focus(RowRef.at(next.id), noop)) : chosen
      ).run(
        HtmlCommand.scrollIntoView(RowRef.at(next.id), noop, {
          block: "nearest",
        }),
      );
    },
    // The command pressed, else the one chosen, else the first shown, runs from where
    // the user stood.
    PressedCommand: ($, { id }) => {
      if ($.model.closing) return $.model;
      const { visibleCommands, selectedCommandId } = projectCommandReference(
        catalogOf($),
        $.model,
      );
      const pressed = id ?? selectedCommandId ?? visibleCommands[0]?.entry.id;
      const entry = visibleCommands.find(
        (record) => record.entry.id === pressed,
      )?.entry;
      if (!entry) return $.model;
      const { origin, returnTo } = $.props.opening;
      return $.evolve({ closing: true }).run(
        CloseReference.make({ land: origin, run: entry.id, returnTo }),
      );
    },
    // The other catalog the opening read shows at once. The choice stands where it still
    // shows, as every reading of it asks among the commands shown
    // (`projectCommandReference`).
    ToggledQuickShortcuts: ($, { checked }) => $.run(QuickShortcuts.set(checked)),
    Dismissed: ($) =>
      $.model.closing
        ? $.model
        : $.evolve({ closing: true }).run(
            CloseReference.make({
              land: $.props.opening.returnTo,
              run: null,
              returnTo: $.props.opening.returnTo,
            }),
          ),
    // A dialog the browser closed hands nobody back; the browser has placed focus.
    ClosedByBrowser: ($) =>
      $.model.closing
        ? $.model
        : $.evolve({ closing: true }).emit(CommandReferenceEvents.RequestedClose()),
    Closed: ($) => $.emit(CommandReferenceEvents.RequestedClose()),
  },
  view: (h, model) => {
    const shown = projectCommandReference(
      h.props.opening.catalogs[h.reads.quick ? "on" : "off"],
      model,
    );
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
        .on("close", CommandReferenceMessage.ClosedByBrowser())
        .onMount(DeclareKeys({ keys: REFERENCE_ESCAPE }))
        .on(
          "keydown",
          (key) =>
            asksAgain(key) ? CommandReferenceMessage.FocusedSearch() : undefined,
          { preventDefault: true },
        )
        .children(
          h.div.class("lf-command-reference-view").children(
            h.div
              .class("lf-dialog-head lf-command-reference-head")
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
                  .onMount(
                    WireSearch({ selected: shown.selectedCommandId, anyShown }),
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
                      ids: shown.visibleCommands.map(({ entry }) => entry.id),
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
                            item.hidden,
                            item.entry.id === shown.selectedCommandId,
                            item.entry.id === shown.tabStopCommandId,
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

// The catalog the reference shows: the opening's, with quick shortcuts as the preference
// stands.
function catalogOf($: {
  props: { opening: ReferenceOpening };
  reads: { quick: boolean };
}) {
  return $.props.opening.catalogs[$.reads.quick ? "on" : "off"];
}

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
      openCommandReference({});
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
      if (held) returnPlace(held);
      openCommandReference({ returnTo: door });
    },
  });
}
