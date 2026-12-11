/* The command reference: the complete command catalog behind `?` and its modal search
   context.

   Opening remembers the user's command context and cancellation destination, dismisses
   the auto and hint popovers that modal entry will close, then captures registered
   command vocabulary and executable routes
   before the native dialog moves focus. The resulting catalog contains evaluated display
   values and stable command ids, not callbacks or live predicates. Activation closes the
   dialog and resolves its id afresh in the same gesture, after returning focus to its
   command context. Escape and Close return to the opening control instead, when chrome
   opened the reference on behalf of another context. No deferred dispatch can
   reinterpret the command at a newer control or take that control's focus; a stale row
   cannot run.

   The dialog's contents are one Effect UI component (`CommandReference`), which the
   owner mounts into the native dialog it keeps (readings/effect-root.ts) as the page
   boots, so its search and Close stand before the first opening. Its props are the
   catalog an opening captured and whether quick shortcuts are on; its Model is what the
   user does there: the search's words, the command ↑↓ selects, and what the meta line
   says in place of the count. It ranks the frozen catalog as the user types
   (`projectCommandReference`) and keys every row by its command, under one parent, so
   filtering and promotion reorder the rows rather than drawing them again. It tells the
   owner of a command picked, quick shortcuts toggled and Close pressed with its events;
   an opening and a key of the reference's own reach it as messages the owner sends.
   Close is the control of the reference's Escape row, which names it with nothing to
   run, so Escape presses it (extending-leaf.md). The owner keeps the native dialog, the
   return place and the reading region the results scroll in, and modal entry follows
   the platform contract rather than rebuilding the popovers it dismisses.

   Every row wears one face, whether or not it can run from where the user is. Its
   section heading already says where it applies, and pressing one that cannot run says
   so in the meta line; muting those rows put most of a page's catalog in a second face
   that read as a different font beside the first.

   A row's description is its button's tooltip, and the meta line under the search
   shows it in place of the title for the row ↑↓ selects, so the keyboard reaches it
   too. As a grey line under the title it made the catalog harder to scan for the few
   rows that have one, so that line shows only where there is no hover to raise the
   tooltip. The meta line keeps one line, cutting a long description short, as the
   selected row does, so the results never move under the walk; a screen reader hears
   it whole. It once stacked every description, hidden, to stand as tall as the
   longest, which left the resting count over a blank line or two.

   The catalog is deliberately frozen while open. A command that becomes live waits until
   the next opening; one that becomes unavailable is rejected by fresh dispatch and causes
   the reference to reopen with an explanation.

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
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { labelWords } from "../../lib/words.js";
import { setScroll } from "../../dom/arrivals.js";
import {
  showNativeLayer,
  closeNativeLayer,
  dismissPopoversOutside,
  nativeLayers,
} from "../../dom/layer-stack.js";
import {
  bindings,
  declaredBindings,
  bindingEnabledFor,
  quickShortcutsAtom,
  setQuickShortcuts,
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
import { handBack, closeLayer, openLayer, openerOf } from "../../dom/focus-layers.js";
import { focused, currentLocationIn } from "../../dom/focus.js";
import { createStateAtom, readAtom, type AtomRead } from "../../base/state-atom.js";
import { blurFocused, fieldCaret } from "../../dom/focus-targets.js";
import { asSearchField } from "../../dom/control-labels.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
  searchFieldMarks,
  searchFieldView,
} from "../../lib/controls.js";
import { actionClass } from "../../lib/control-faces.js";
import { noop, strictRef } from "../../lib/effect-helpers.js";
import { renderedOrder } from "../../lib/shadow-tree.js";
import {
  ELEMENTS,
  pageCommand,
  pageScope,
  pageScopes,
} from "../../dom/keyboard/register.js";
import { doorSteps } from "../../dom/keyboard/control-keys.js";
import { PAGE_CONTROL_RANK, registerPageControl } from "../../base/page-controls.js";
import { EVERYTHING } from "../../dom/keyboard/text-entry.js";
import {
  pruneScopedElements,
  scopeRefs,
  scopesAt,
  scopesFor,
  settleKeys,
} from "../../dom/keyboard/scopes.js";
import { repaint } from "../../dom/repaint.js";
import { pageSelection } from "../../annotations/composing/capture.js";
import {
  availableCommandRoutes,
  executeCommand,
  userIn,
} from "../../dom/keyboard/dispatch.js";
import { returnPlace } from "../../records/history.js";
import { reachScrollers } from "../../dom/reach.js";
import {
  ReadingRegions,
  registerReadingRegion,
} from "../../readings/reading-regions.js";
import { mountChrome, type ChromeView } from "../../readings/effect-root.js";

export const commandReferenceDialog = document.createElement("dialog");
commandReferenceDialog.id = "lf-command-reference";
commandReferenceDialog.className = "lf-ui lf-command-reference";
commandReferenceDialog.setAttribute("aria-label", "Command reference");
commandReferenceDialog.setAttribute("closedby", "any");
// Focused on open, so the dialog is not silent to a screen reader.
commandReferenceDialog.tabIndex = -1;
let stopReferenceReading: (() => void) | null = null;

type ReferenceRow = { row: Command; sequence: Scope["sequence"] };
type ReferenceMetadata = {
  title?: Scope["title"] | undefined;
  reach?: Scope["reach"] | undefined;
  when?: Scope["when"] | undefined;
  at?: Scope["at"] | undefined;
  liveInCommandReference?: Scope["liveInCommandReference"] | undefined;
};
type ReferenceSection = ReferenceMetadata & {
  rows: Map<string | symbol, ReferenceRow>;
};
type ReferenceEntry = Readonly<{
  id: string;
  sectionId: string;
  sectionTitle: string;
  order: number;
  sequenceControl: boolean;
  steps: readonly string[];
  keySequence: ReturnType<typeof keySequenceModel> | null;
  title: string;
  description: string;
  actionable: boolean;
  available: boolean;
  unavailableMessage: string;
  bindingForms: readonly { display: string; spoken: string }[];
  directWords: string;
  familyWords: string;
}>;
type CatalogSection = Readonly<{
  id: string;
  title: string;
  words: string;
  order: number;
  entries: readonly ReferenceEntry[];
}>;
type ReferenceCatalog = Readonly<{
  total: number;
  entries: readonly ReferenceEntry[];
  sections: readonly CatalogSection[];
}>;
type InvokeCommand = (id: string) => boolean;

// Contributor scope liveness is joined; the innermost active contributor supplies each row.
const either = (left: Scope["when"], right: Scope["when"]) =>
  left && right ? (get: AtomRead) => left(get) || right(get) : undefined;
function merge(
  sections: Map<Scope["title"], ReferenceSection>,
  {
    title,
    reach,
    when,
    at,
    liveInCommandReference,
    rows,
  }: ReferenceMetadata & { rows: Iterable<readonly [string | symbol, ReferenceRow]> },
) {
  if (when && !when(readAtom)) return;
  const seen = sections.get(title);
  if (!seen) {
    sections.set(title, {
      title,
      reach,
      when,
      at,
      liveInCommandReference,
      rows: new Map(rows),
    });
    return;
  }
  for (const [key, row] of rows) seen.rows.set(key, row);
  seen.when = either(seen.when, when);
  seen.at = either(seen.at, at);
  seen.liveInCommandReference ||= liveInCommandReference;
}

// Every scope the page has, gathered by title, for the reference. This is not the current
// stack: the catalog answers what the user could do here, so it includes a card grip's
// commands even while that grip does not hold focus. Rows in the active scope still apply
// their liveness because a visible command must not promise a press that would be refused.
function declaredStack(origin: Element | null) {
  pruneScopedElements();
  const sections = new Map<Scope["title"], ReferenceSection>();
  // Capture this before the dialog takes focus. Repeated widgets share command ids, but
  // their words can name the particular thing in front of the user; active contributors
  // therefore get the last word in their section.
  const activeScopes = scopesFor(readAtom, origin);
  const named = (get: AtomRead, section: ReferenceSection) =>
    activeScopes.some(
      (scope) => scope.title === section.title && (!scope.when || scope.when(get)),
    );
  // Carry a scope's sequence down to each row before same-title sections merge. The prefix
  // belongs only to the rows that scope contributed.
  // Intrinsic and contextual presentations share a canonical command id, but must survive
  // the section merge independently until reachability chooses one. Internal map keys
  // occupy a separate identity space; no authored command id can collide with them.
  const contextualIds = new Map<string, symbol>();
  const referenceIdentity = (scope: Scope, row: Command) => {
    if (!scope.contextual) return row.id;
    let id = contextualIds.get(row.id);
    if (!id) {
      id = Symbol(row.id);
      contextualIds.set(row.id, id);
    }
    return id;
  };
  const referenceRows = (scope: Scope): [string | symbol, ReferenceRow][] => {
    const sequence = doorSteps(scope) ?? scope.sequence;
    return scope.rows.map((row) => [
      referenceIdentity(scope, row),
      // Presentation metadata belongs beside the registered row. Cloning a sequence
      // row loses the identity used by the dispatcher's route-availability snapshot.
      { row, sequence },
    ]);
  };
  for (const scope of pageScopes().toReversed()) {
    if (scope !== ELEMENTS) {
      merge(sections, { ...scope, rows: referenceRows(scope) });
      continue;
    }
    const declared = new Map<Scope["title"], ReferenceSection>();
    // Registration order follows asynchronous upgrade. Document order gives the reference
    // a stable shape across loads.
    const held = [...scopeRefs].flatMap((ref) => {
      const node = ref.deref();
      return node?.isConnected && scopesAt(node).some((scope) => scope.title)
        ? [node]
        : [];
    });
    held.sort(renderedOrder);
    const seen = new Set();
    for (const node of held) {
      for (const section of scopesAt(node)) {
        if (!section.title) continue;
        const identity = section.identity ?? section;
        if (seen.has(identity)) continue;
        seen.add(identity);
        merge(declared, { ...section, rows: referenceRows(section) });
      }
    }
    // Reapply the active path from outside in so the innermost live instance supplies
    // dynamic words for command ids shared by several instances.
    for (const section of activeScopes.toReversed())
      if (section.title) merge(declared, { ...section, rows: referenceRows(section) });
    for (const section of declared.values())
      merge(sections, { ...section, at: (get) => named(get, section) });
  }
  // A way out reads after the interaction it exits.
  const exit = (row: Command) => (bindings(readAtom, row).includes("Escape") ? 1 : 0);
  return [...sections.values()].map((section) => ({
    ...section,
    rows: [...section.rows.values()].sort(
      (left, right) => exit(left.row) - exit(right.row),
    ),
  }));
}

const EMPTY_CATALOG: ReferenceCatalog = Object.freeze({
  total: 0,
  entries: Object.freeze([]),
  sections: Object.freeze([]),
});

let catalogsAtOpen: { on: ReferenceCatalog; off: ReferenceCatalog } = {
  on: EMPTY_CATALOG,
  off: EMPTY_CATALOG,
};
let commandReferenceInvoke: InvokeCommand | null = null;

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

const availableWhere = (
  row: Command,
  scopeTitle: string,
  scopeReach: Scope["reach"],
) => {
  const place = word(readAtom, row.reach) ?? word(readAtom, scopeReach) ?? scopeTitle;
  return `Available ${place.charAt(0).toLocaleLowerCase()}${place.slice(1)}`;
};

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

// Evaluate every dynamic declaration once while opening. Search never calls back into the
// register, and rendered records retain no executable command or liveness function.
function captureCommandReferenceCatalog(
  stack: ReturnType<typeof declaredStack>,
  openRoutes: ReturnType<typeof availableCommandRoutes>,
  quick: boolean,
): ReferenceCatalog {
  const enabled = (binding: string) => bindingEnabledFor(binding, quick);
  const scopes = stack
    .map((scope) => {
      const active = userIn(readAtom, scope);
      const inScope = active || Boolean(scope.liveInCommandReference);
      const rows = scope.rows
        .filter(
          ({ row }) =>
            !inScope ||
            (row.commandReferenceWhen
              ? row.commandReferenceWhen()
              : live(readAtom, row)),
        )
        .map(({ row, sequence: prefix }) => {
          const sequence = [...(word(readAtom, prefix) ?? [])];
          const declared = [...allBindings(readAtom, row)];
          const shownBindings = declared.filter(enabled);
          const referenceRow = { ...row, keys: shownBindings };
          const rowBindings = [...declaredBindings(readAtom, row)];
          const baseTitle = titleOf(readAtom, row);
          const baseDescription = descriptionOf(readAtom, row);
          return {
            row,
            sequence,
            declared,
            rowBindings,
            referenceRow,
            baseTitle,
            baseDescription,
            familySteps: shownBindings.length
              ? [...sequence, ...completeRowSteps(referenceRow, null, quick)]
              : [],
            presentations: commandPresentations(readAtom, row, declared, {
              includeUnavailable: true,
            }).map(({ id, route }) => {
              const [binding] = route ? contextBindings(readAtom, route) : [];
              return {
                id,
                route:
                  route && route.binding === undefined && binding !== undefined
                    ? { ...route, binding }
                    : route,
              };
            }),
          };
        });
      return {
        scope,
        activeLocal: scope.title != null && Boolean(scope.at) && active,
        rows,
      };
    })
    .filter(({ rows }) => rows.length);
  // Active scopes stand above On this page, innermost first, so opening ? inside a widget,
  // thread, or mode puts the commands that apply right here at the top.
  const referenceScopes = [
    ...scopes.filter(({ activeLocal }) => activeLocal).toReversed(),
    ...scopes.filter(({ scope }) => scope.title == null),
    ...scopes.filter(({ scope, activeLocal }) => scope.title != null && !activeLocal),
  ];

  type RowInfo = (typeof referenceScopes)[number]["rows"][number];
  const available = (rowInfo: RowInfo, route: CommandRoute | null) => {
    const routes = openRoutes.get(rowInfo.row) ?? new Map();
    const alternatives = route ? [route.binding] : rowInfo.rowBindings;
    return rowInfo.declared.length === 0
      ? routes.has(undefined)
      : alternatives.some((binding) => routes.has(binding));
  };
  // Whether the reference can run a row is a fact of its declaration, and whether it
  // can run it now is `available`'s. It runs what the row's key runs (dom/keyboard/dispatch.js,
  // `invocationFor`): its action, the command it routes to, or the press of the control
  // it names, as `r` presses a thread's Resolve (dom/keyboard/bindings.js, `commandRun`).
  const actionable = (row: Command, route: CommandRoute | null) =>
    Boolean(
      (route?.run ||
        row.run ||
        (commandBinding(readAtom, row, route) != null && row.runKey) ||
        routedCommand(route) ||
        (route?.control ?? row.control) !== undefined) &&
      (routedCommand(route)?.row ?? row).runFromCommandReference !== false,
    );

  // One command id is one capability, with potentially several ways to reach it.
  // A control's native Enter/Space scope can name that capability without an action of
  // its own. Prefer a row the reference can invoke, then teach a keyboard route rather
  // than an unbound control; among keyboard routes,
  // prefer the reachable one (an obligation digit can replace a shadowed intrinsic key).
  // Invoking the reference names the capability, so any executable route makes the
  // entry available even when its displayed sequence has not been entered yet.
  const preferred = new Map<
    string,
    {
      row: Command;
      binding: string | null;
      available: boolean;
      actionable: boolean;
      keyed: boolean;
    }
  >();
  const executable = new Set<string>();
  for (const { rows } of referenceScopes)
    for (const rowInfo of rows)
      for (const { id, route } of rowInfo.presentations) {
        const candidate = {
          row: rowInfo.row,
          binding: route?.binding ?? null,
          available: available(rowInfo, route),
          actionable: actionable(rowInfo.row, route),
          keyed: rowInfo.declared.length > 0,
        };
        if (candidate.available) executable.add(id);
        const prior = preferred.get(id);
        if (
          !prior ||
          (!prior.actionable && candidate.actionable) ||
          (prior.actionable === candidate.actionable &&
            ((!prior.keyed && candidate.keyed) ||
              (prior.keyed === candidate.keyed &&
                !prior.available &&
                candidate.available)))
        )
          preferred.set(id, candidate);
      }

  const presented = new Set<string>();
  const sections: CatalogSection[] = [];
  const entries: ReferenceEntry[] = [];
  for (const { scope, rows } of referenceScopes) {
    const sectionOrder = sections.length;
    const sectionTitle = scope.title ?? "On this page";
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
        const title = listedTitle(route ? titleOf(readAtom, route) : rowInfo.baseTitle);
        const description =
          route?.description !== undefined
            ? descriptionOf(readAtom, route)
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
          : [];
        const steps = keySteps.map(stepText);
        const isAvailable = executable.has(id);
        const spokenSteps = referenceKeySteps(route, keySteps, rowInfo.declared);
        const entry: ReferenceEntry = Object.freeze({
          id,
          sectionId: `lf-command-reference-section-${sectionOrder}`,
          sectionTitle,
          order: sectionEntries.length,
          sequenceControl: Boolean(rowInfo.row.sequenceControl),
          steps: Object.freeze(steps),
          keySequence: steps.length ? keySequenceModel(spokenSteps) : null,
          title,
          description,
          actionable: actionable(rowInfo.row, route),
          available: isAvailable,
          unavailableMessage: availableWhere(rowInfo.row, sectionTitle, scope.reach),
          bindingForms: Object.freeze(
            alternatives.map((binding) =>
              Object.freeze({
                display: [...rowInfo.sequence, spell(binding)].join(" "),
                spoken: [...rowInfo.sequence, spokenBinding(binding)].join(" "),
              }),
            ),
          ),
          directWords: commandReferenceWords(
            `${id} ${sectionTitle} ${steps.join(" ")} ${title} ${description}`,
          ),
          familyWords: commandReferenceWords(
            `${rowInfo.row.id} ${rowInfo.familySteps.join(" ")} ${rowInfo.baseTitle} ${rowInfo.baseDescription}`,
          ),
        });
        entries.push(entry);
        sectionEntries.push(entry);
      }
    }
    sections.push(
      Object.freeze({
        id: `lf-command-reference-section-${sectionOrder}`,
        title: sectionTitle,
        words: commandReferenceWords(sectionTitle),
        order: sectionOrder,
        entries: Object.freeze(sectionEntries),
      }),
    );
  }
  return Object.freeze({
    total: entries.length,
    entries: Object.freeze(entries),
    sections: Object.freeze(sections),
  });
}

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
  ({ kind: "entry", key: `entry:${entry.id}`, entry, promoted, hidden }) as const;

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
// The component
// ---------------------------------------------------------------------------

// The catalog an opening captured, which no one decodes, compared as itself.
const CatalogSchema = strictRef<ReferenceCatalog>(
  (value): value is ReferenceCatalog => typeof value === "object" && value !== null,
);

const CommandReferenceProps = Schema.Struct({
  catalog: CatalogSchema,
  // Whether the page's quick shortcuts are on, which the preference's box says.
  quick: Schema.Boolean,
});
type Props = typeof CommandReferenceProps.Type;
const CommandReferenceModel = Schema.Struct({
  query: Schema.String,
  selectedCommandId: Schema.NullOr(Schema.String),
  // What the meta line says in place of the count: the selected command, or why a
  // pressed one can't run from here.
  metaOverride: Schema.NullOr(Schema.String),
  // How many steps ↑ and ↓ have taken, so each says where it landed (`PlaceWalk`).
  walked: Schema.Number,
});
type Model = typeof CommandReferenceModel.Type;

const CommandReferenceMessage = UiSchema.TaggedEnum({
  // The owner opened the reference, or asked again while it stood. A fresh opening
  // starts on `query`, saying `notice` where the command it last ran was refused, with
  // the user in the search, or on Close where `close`, so a passage they hold stays
  // selected; one asked again puts them back in the search.
  Opened: {
    fresh: Schema.Boolean,
    query: Schema.String,
    notice: Schema.NullOr(Schema.String),
    close: Schema.Boolean,
  },
  Searched: { query: Schema.String },
  ClearedSearch: {},
  // ↑ or ↓, from the command focus stands on, else from the search.
  Stepped: { step: Schema.Literals([-1, 1]), from: Schema.NullOr(Schema.String) },
  // A command's press: a click on its row, or Enter, from the row focus stands on
  // (`id`) or from the search (null).
  PressedCommand: { id: Schema.NullOr(Schema.String) },
  ToggledQuickShortcuts: { checked: Schema.Boolean },
  PressedClose: {},
});
type Msg = (typeof CommandReferenceMessage)["Type"];
type H = Html.H<Msg>;

const CommandReferenceEvents = UiSchema.TaggedEnum({
  Picked: { id: Schema.String },
  ToggledQuickShortcuts: { checked: Schema.Boolean },
  RequestedClose: {},
});
type Heard = (typeof CommandReferenceEvents)["Type"];

const SearchRef = Html.ref("CommandReference.search", "input");
const CloseRef = Html.ref("CommandReference.close", "button");
const ResultsRef = Html.ref("CommandReference.results", "div");
const RowRef = Html.ref("CommandReference.row", "button");

const SEARCH = searchFieldMarks("lf-command-reference-search", {
  name: "shortcut-search",
  label: "Search commands",
  placeholder: "Find a key or action…",
});

// The search: Leaf's search field (`asSearchField`), whose combobox relations to the
// results and the chosen command's row are element references read once each draw
// commits (`Renderer.Refs`).
export const WireSearch = Mount.make(
  "WireSearch",
  { args: { selected: Schema.NullOr(Schema.String) } },
  (
    search: HTMLInputElement,
    _args: unknown,
    changes: Stream.Stream<{ selected: string | null }>,
  ) =>
    Effect.gen(function* () {
      asSearchField(search);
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

// The command focus stands on, by its id.
const focusedCommand = (get: AtomRead) => {
  const at = focused(get);
  return at instanceof HTMLButtonElement ? (at.dataset.lfCommand ?? null) : null;
};

// A fresh opening shows the results from their top.
export const ShowTop = UiCommand.make("ShowTop", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const results = Option.getOrNull(yield* refs.lookup(ResultsRef));
    if (results) setScroll(results, { top: 0, behavior: "instant" });
    return Component.noop;
  }),
);

// A command is one option of the results' listbox, a row (control-faces.js,
// `ACTION_FACES`) holding its title, its keys and its description, so the whole row is
// the press and wears the row's wash and ring. One that can't run from the catalog, a
// gesture with no command to run, stands as a disabled option at the same face. The
// row's words are its accessible name, so every option says its keys and description
// to a screen reader whether or not it runs from here, and a voice-control user who
// says any of the words the row shows reaches it (WCAG 2.5.3, Label in Name). The
// results are one roving group: Tab reaches the selected command, or the first, and the
// arrows walk the rest. A row draws again only where its own facts change.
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
        .attr("data-lf-available", String(entry.available))
        .attr("data-lf-selected", String(selected))
        .attr("aria-selected", selected ? "true" : "false")
        .attr("tabindex", stop ? "0" : "-1")
        .prop("lfPreview", () => {
          const detail = [
            entry.description,
            entry.available ? "" : entry.unavailableMessage,
          ].filter(Boolean);
          return detail.length ? { detail } : null;
        })
        .on("click", CommandReferenceMessage.PressedCommand({ id: entry.id }))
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
}).make({
  init: () => ({ query: "", selectedCommandId: null, metaOverride: null, walked: 0 }),
  update: {
    Opened: ($, { fresh, query, notice, close }) =>
      fresh
        ? $.evolve({ query, selectedCommandId: null, metaOverride: notice })
            .run(ShowTop.make({}))
            .run(
              close
                ? HtmlCommand.focus(CloseRef, noop)
                : HtmlCommand.focus(SearchRef, noop),
            )
        : $.run(HtmlCommand.focus(SearchRef, noop)),
    // Filtering a selected command away clears the selection rather than reviving it
    // when a later query happens to include the command again.
    Searched: ($, { query }) => {
      const next = { ...$.model, query, metaOverride: null };
      const { selectedCommandId } = projectCommandReference($.props.catalog, next);
      return $.set({ ...next, selectedCommandId });
    },
    ClearedSearch: ($) => {
      const next = { ...$.model, query: "", metaOverride: null };
      const { selectedCommandId } = projectCommandReference($.props.catalog, next);
      return $.set({ ...next, selectedCommandId }).run(
        HtmlCommand.focus(SearchRef, noop),
      );
    },
    Stepped: ($, { step, from }) => {
      const shown = projectCommandReference($.props.catalog, $.model);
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
      ).run(HtmlCommand.scrollIntoView(RowRef.at(next.id), noop, { block: "nearest" }));
    },
    // The command pressed, else the one chosen, else the first shown. One that can't
    // run from where the user is says where it can, in the meta line; the owner runs
    // any other.
    PressedCommand: ($, { id }) => {
      const { visibleCommands, selectedCommandId } = projectCommandReference(
        $.props.catalog,
        $.model,
      );
      const pressed = id ?? selectedCommandId ?? visibleCommands[0]?.entry.id;
      const entry = visibleCommands.find(
        (record) => record.entry.id === pressed,
      )?.entry;
      if (!entry) return $.model;
      return entry.available
        ? $.emit(CommandReferenceEvents.Picked({ id: entry.id }))
        : $.evolve({ metaOverride: entry.unavailableMessage });
    },
    PressedClose: ($) => $.emit(CommandReferenceEvents.RequestedClose()),
    // The owner captures the catalog again with the other keys. The choice stands where
    // the new catalog still shows it, as every reading of it asks among the commands
    // shown (`projectCommandReference`).
    ToggledQuickShortcuts: ($, { checked }) =>
      $.emit(CommandReferenceEvents.ToggledQuickShortcuts({ checked })),
  },
  view: (h, model) => {
    const { catalog, quick } = h.props;
    const shown = projectCommandReference(catalog, model);
    return h.div.class("lf-command-reference-view").children(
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
            .on("click", CommandReferenceMessage.PressedClose()),
        ),
      h.label.class("lf-choice lf-command-reference-preference").children(
        h.input
          .attr("type", "checkbox")
          .attr("name", "quick-keyboard-shortcuts")
          .attr("autocomplete", "off")
          .attr("aria-labelledby", "lf-quick-keyboard-label")
          .attr("aria-describedby", "lf-quick-keyboard-help")
          .prop("checked", quick)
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
            .onMount(WireSearch({ selected: shown.selectedCommandId })),
        onClear: CommandReferenceMessage.ClearedSearch(),
      }),
      h.div
        .class("lf-command-reference-meta")
        .attr("aria-live", "polite")
        .children(shown.metadata),
      // The results scroll under their group headings, from a part's layer beside the
      // mount that places the walk.
      ReadingRegions(h, {
        key: "results",
        view: (regions) =>
          regions
            .region(h.div, { name: "" })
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
    );
  },
});

// ---------------------------------------------------------------------------
// The owner
// ---------------------------------------------------------------------------

let reference: ChromeView<Msg> | null = null;
// Whether the reference stands among the browser's layers, which its scope's `at` and
// rows read through `get`.
const standing = (get: AtomRead) =>
  nativeLayers(get).some(({ root }) => root === commandReferenceDialog);
// The catalog an opening captured, which the reference's keys read through `get`.
const catalog = createStateAtom<ReferenceCatalog>(EMPTY_CATALOG);
const referenceProps = Atom.make<Props>((get) => ({
  catalog: get(catalog.atom),
  quick: get(quickShortcutsAtom),
}));
let commandReferenceReturn: Element | null = null;

// What the component tells: a command picked, quick shortcuts toggled, or Close.
function heard(event: Heard) {
  if (event._tag === "Picked") activateCommand(event.id);
  else if (event._tag === "RequestedClose") closeCommandReference();
  else {
    setQuickShortcuts(event.checked);
    catalog.set(catalogsAtOpen[event.checked ? "on" : "off"]);
    repaint();
  }
}

// The command picked runs from where the reference opened, as its key would there.
function activateCommand(id: string) {
  // Native modal close and the origin handoff are synchronous, so fresh dispatch sees
  // the original gesture's context before another input can change it.
  const invokeCommand = commandReferenceInvoke;
  const origin = openerOf(commandReferenceDialog);
  const returnTo = commandReferenceReturn;
  closeLayer(
    () => closeCommandReference(false),
    () => handBack(origin),
  );
  if (invokeCommand?.(id)) return;
  // Complete native close before opening its replacement. This microtask still belongs
  // to the same input turn: no newer gesture can intervene as it could before a frame.
  queueMicrotask(() =>
    showCommandReference(
      true,
      true,
      invokeCommand,
      returnTo,
      "",
      "That command is no longer available",
    ),
  );
}

// Escape and a backdrop press both arrive here as a close request.
commandReferenceDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeCommandReference();
});

function showCommandReference(
  open: boolean,
  restoreFocus: boolean,
  invokeCommand: InvokeCommand | null,
  returnTo: Element | null,
  query = "",
  notice: string | null = null,
) {
  const fresh = open && !commandReferenceDialog.open;
  // Focusing a text input replaces the document selection. Keep a passage the user has
  // in hand and focus Close instead; an ordinary opening lands directly in search.
  const preserveSelection = fresh && Boolean(pageSelection());
  const handingBack =
    !open && restoreFocus && currentLocationIn(readAtom, commandReferenceDialog);
  const restore = handingBack ? commandReferenceReturn : null;
  if (fresh) {
    commandReferenceInvoke = invokeCommand;
    dismissPopoversOutside(commandReferenceDialog);
    // The origin is read off the scene the reference leaves behind: hiding a popover
    // hands focus back to where the user was when it opened, and that is the place
    // the reference owes them. A control, or nothing: a user working from the page
    // stands on `body`, which is not a place to be given back — focusing it resets the
    // browser's sequential focus navigation starting point to the top of the document,
    // and the user who opened the reference four screens down would Tab from there.
    // A popover opened while nothing held focus lets go as it closes (dom/layer-stack.js),
    // so that user reads as standing on `body` here too.
    openLayer(commandReferenceDialog);
    commandReferenceReturn = returnTo ?? openerOf(commandReferenceDialog);
    settleKeys();
    const stack = declaredStack(openerOf(commandReferenceDialog));
    catalogsAtOpen = {
      on: captureCommandReferenceCatalog(
        stack,
        availableCommandRoutes(readAtom, { commands: true, quick: true }),
        true,
      ),
      off: captureCommandReferenceCatalog(
        stack,
        availableCommandRoutes(readAtom, { commands: true, quick: false }),
        false,
      ),
    };
    catalog.set(catalogsAtOpen[readAtom(quickShortcutsAtom) ? "on" : "off"]);
    const results = commandReferenceDialog.querySelector(
      ".lf-command-reference-results",
    );
    if (results)
      stopReferenceReading = registerReadingRegion({
        id: "lf-region:command-reference",
        host: commandReferenceDialog,
        body: results,
      });
  }
  if (open) {
    const opened = reference?.send(
      CommandReferenceMessage.Opened({
        fresh,
        query,
        notice,
        close: preserveSelection,
      }),
    );
    if (!commandReferenceDialog.open) showNativeLayer(commandReferenceDialog);
    // The results are a real overflow region, so they take a Tab stop of their own,
    // read once the draw has filled them and placed the user.
    void opened?.then(() => {
      reachScrollers(commandReferenceDialog);
      repaint();
    });
    return;
  }
  // The reference is a bounded interaction rather than a level of the page: it claims the
  // whole keyboard while it stands and hands the user back itself, to the control the
  // press displaced, or to the page where that control has gone — the layer it stood in
  // may have closed under the user while the reference was up — which is where a user
  // who pressed `?` from the page was all along. A closed dialog's search box keeps focus
  // until the browser's next focus fixup, so the repaint below would read the user as
  // still typing there: the close releases it with the dialog, and hands the user back
  // once its repaint has run.
  stopReferenceReading?.();
  stopReferenceReading = null;
  closeLayer(
    () => {
      if (commandReferenceDialog.open) closeNativeLayer(commandReferenceDialog);
      if (currentLocationIn(readAtom, commandReferenceDialog)) blurFocused();
      repaint();
    },
    handingBack && (() => handBack(restore)),
  );
}

// The opening command supplies the action chosen from this particular reference. The
// rendered catalog retains only ids and sends one back through that injected authority.
const openCommandReference = (
  invokeCommand: InvokeCommand | null,
  returnTo: Element | null = null,
  query = "",
) => showCommandReference(true, true, invokeCommand, returnTo, query);
const closeCommandReference = (restoreFocus = true) =>
  showCommandReference(false, restoreFocus, null, null);

// Whether ↑, ↓ and Enter have a command to choose or press where the user stands in
// the reference: on one of its commands, or in its search while the words it holds show
// a command of the catalog, read again as the words change (`fieldCaret`).
const inReference = (get: AtomRead) => {
  if (!standing(get)) return false;
  if (focusedCommand(get) !== null) return true;
  const at = focused(get);
  if (
    !(
      at instanceof HTMLInputElement && at.matches(".lf-command-reference-search input")
    )
  )
    return false;
  fieldCaret(get, at);
  return rankCatalog(get(catalog.atom), at.value).visibleCommands.length > 0;
};
// ↑ or ↓ chooses the command after the one the user stands on (`PlaceWalk`).
const step = (by: -1 | 1) =>
  reference?.send(
    CommandReferenceMessage.Stepped({ step: by, from: focusedCommand(readAtom) }),
  );

// The dialog's own keys. It is a modal search context and claims the whole keyboard while
// it stands, so its rows are the only ones the user can reach; the boundary's one route
// through to another layer is the universal reference binding itself. ↑, ↓ and Enter
// answer in the search and on a command, where each tells the view which command the
// user stands on, if any, and the view decides from the commands it shows. They stand
// at their place in the page's keyboard rather than on a node the view draws, since
// they answer in the search too, whose keys are typing (`takesLetters`), and a scope
// around it would stand behind that typing. None of these runs from the reference,
// which is this dialog.
pageScope("command reference", {
  title: "In the command reference",
  escape: "inner",
  root: () => commandReferenceDialog,
  at: standing,
  claims: EVERYTHING,
  rows: [
    {
      id: "command.reference.command.next",
      touch: false,
      keys: ["ArrowDown"],
      title: "choose next",
      repeat: true,
      travels: true,
      runFromCommandReference: false,
      // The list is built before search receives focus, so physical liveness is false at
      // that instant even though the reference always lists this instruction.
      commandReferenceWhen: () => true,
      when: inReference,
      run: () => step(1),
    },
    {
      id: "command.reference.command.previous",
      touch: false,
      keys: ["ArrowUp"],
      title: "choose previous",
      repeat: true,
      travels: true,
      runFromCommandReference: false,
      commandReferenceWhen: () => true,
      when: inReference,
      run: () => step(-1),
    },
    {
      id: "command.reference.command.activate",
      touch: false,
      keys: ["Enter"],
      title: "activate",
      runFromCommandReference: false,
      commandReferenceWhen: () => true,
      when: inReference,
      run: () =>
        reference?.send(
          CommandReferenceMessage.PressedCommand({ id: focusedCommand(readAtom) }),
        ),
    },
    {
      id: "command.reference.close",
      touch: false,
      keys: ["Escape"],
      title: "close command reference",
      control: () =>
        commandReferenceDialog.querySelector<HTMLElement>(
          ".lf-command-reference-close",
        ),
      runFromCommandReference: false,
    },
  ],
});

// What a press must end before the reference opens over it, such as an armed Go-to
// sequence or react mode, which boot supplies (`mountCommandReference`). Boot also
// mounts the dialog's view, so its search and Close stand before the first opening.
let closeInteractions = () => {};
export function mountCommandReference({
  beforeOpening,
}: {
  beforeOpening: () => unknown;
}) {
  closeInteractions = beforeOpening;
  reference ??= mountChrome(CommandReference, commandReferenceDialog, referenceProps, {
    onEmit: heard,
  });
}
const openReference = (returnTo: Element | null = null, query = "") => {
  closeInteractions();
  openCommandReference((id) => executeCommand(id), returnTo, query);
};
// The reference opened on words already typed, as the leaf's menu passes on those its
// own search holds, so one catalog answers every search for a command.
export const findCommands = (query: string, returnTo: Element | null = null) =>
  openReference(returnTo, query);

// `?`, from wherever a key reaches.
pageCommand({
  id: "command.reference.open",
  touch: false,
  runFromCommandReference: false,
  keys: ["?"],
  title: "Command reference",
  run: () => openReference(),
});
// The row's press stands where the user pressed it, such as the floating panel's leaf,
// and is handed the location they had before stepping in. The reference opens from that
// place, so its commands act there, as `?` pressed there would; closing it unrun returns
// to the control that opened it.
registerPageControl({
  key: "keyboard",
  rank: PAGE_CONTROL_RANK.keyboard,
  label: "Keyboard shortcuts",
  shortcut: ["?"],
  group: "page",
  press: (held) => {
    const door = focused(readAtom);
    if (held) returnPlace(held);
    openReference(door);
  },
});
