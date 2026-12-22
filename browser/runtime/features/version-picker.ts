/* The version picker's commands and immutable presentation model, for the floating
 * panel's Versions list (panel/versions-list.js), menu, field and keys (panel/keys.js),
 * and page controls (`versions`, `latest`).
 *
 * The picker paints its immutable reading from what it reads of the application's
 * publication and comparison signals. The picker owns the complete version list,
 * where each version older than the one shown offers a Compare that marks what
 * changed since it, and names the version the user last saw (host/since-seen.js)
 * "last seen" while the page has changed since it, or lists the draft they left as "Your
 * last visit" where no version is that old. Versions opens on the revision it
 * offers (`selection.offered`), whose Compare Versions' `v` presses
 * (panel/keys.ts). A lit Compare clears the comparison. The
 * picker's presentation needs no application capability, so it lives at module scope,
 * one per document, and other surfaces import its readers directly.
 *
 * Version travel supplies stable commands, which `versionPicker` holds for the panel.
 * This owner never fetches a document, chooses a revision, or decides what a
 * comparison means. `versionsOffered` controls the destination and the Versions row.
 */
import { Atom, AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { type AtomRead, createStateAtom } from "../base/state-atom.js";
import { PAGE_CONTROL_RANK, registerPageControl } from "../base/page-controls.js";
import { LIVE_ROOT, runtime, runtimeAtoms } from "../state/context.js";
import { Errors } from "../transport/errors.js";
import type { ServedRevision, ServedState } from "../../types/contract.js";

const LATEST_FAILED = "Latest edit couldn't be shown";

// A revision a comparison can start from: a stamped version, or a draft the user saw,
// which `visit` names by when.
export type BaseRevision = Pick<ServedRevision, "revision" | "version" | "url"> & {
  visit?: "your last visit" | "an earlier visit";
};

export type VersionRow = {
  revision: number;
  version: number | null;
  name: string;
  note: string | null;
  current: boolean;
  active: boolean;
  comparable: boolean;
};

// What showing a revision reads of its row.
type Shown = Readonly<Pick<VersionRow, "revision" | "current" | "active">>;
type VersionCommands = {
  activate: (entry: Shown) => unknown;
  compare: (revision: number) => unknown;
  latest: () => unknown;
};

class VersionPicker {
  #activate: VersionCommands["activate"] | null = null;
  #compare: VersionCommands["compare"] | null = null;
  #latest: VersionCommands["latest"] | null = null;

  // Holds the commands until what this returns lets them go.
  configure({ activate, compare, latest }: VersionCommands) {
    this.#activate = activate;
    this.#compare = compare;
    this.#latest = latest;
    return () => {
      this.#activate = this.#compare = this.#latest = null;
    };
  }

  activate(entry: Shown) {
    this.#activate?.(entry);
  }
  compare(revision: number) {
    this.#compare?.(revision);
  }
  latest() {
    this.#latest?.();
  }
}

export const versionPicker = new VersionPicker();

// The latest control's words, or null while it isn't offered: the save hasn't failed
// and the page isn't behind.
const latestVersionLabel = ({
  failed,
  activeLabel,
}: {
  failed: boolean;
  activeLabel: string | null;
}): string | null =>
  failed ? LATEST_FAILED : activeLabel ? `Open latest · ${activeLabel}` : null;

// A comparison's base: the revision the page is compared with, its document's address,
// and its name in what the comparison says.
export const revisionBase = ({ revision, version, url, visit }: BaseRevision) =>
  Object.freeze({ revision, url, visit, name: visit ?? `v${version}` });

export type ComparisonBase = ReturnType<typeof revisionBase>;

// Whether a revision can be compared with the one being read: any earlier one, which
// is which rows the menu builds a press onto.
export const comparableAt = (revision: number, currentRevision: number | null) =>
  currentRevision !== null && revision < currentRevision;
export const comparable = (get: AtomRead, revision: number) =>
  comparableAt(revision, get(runtimeAtoms.revision));

export type ComparisonSelection = Readonly<{
  base: ComparisonBase | null;
  on: boolean;
}>;
const NO_COMPARISON: ComparisonSelection = Object.freeze({ base: null, on: false });

// Live comparison selection, bound by `features/version.js` so the picker reads the
// active comparison without a cycle back into it.
const boundComparisonAtom = Atom.make<Atom.Atom<ComparisonSelection> | null>(null).pipe(
  Atom.keepAlive,
);
export const bindComparisonSelection = (selection: Atom.Atom<ComparisonSelection>) => {
  documentRuntime.registry.set(boundComparisonAtom, selection);
};

// The version picker: a press that says which revision this is, and a menu that says
// what each one was and what it changed. Rejected: a <select>, whose two costs are
// both the control's rather than the styling's. A select takes its inner
// height from Chrome's own metrics and refuses line-height, so it can never stand
// level with the buttons beside it; and its closed label is its selected option's whole
// text, so the note has to be in both places or neither, which makes it the widest
// control on the row for a note it then cuts short. A press
// states the version alone, and the menu is the only place the notes are, where a row
// can wrap and carry one whole.
//
// Rejected: the diff as a second press beside it, since everything the two share is in
// the menu already. A control with one label can offer one base, such as the previous
// version, and the previous version is the least useful of them on a page that
// ships a version whenever the work moves: what the user wants marked is what has
// changed since they last looked, which is as far back as they were away. The base is
// the menu's to say, so every version older than this one offers itself as one.
//
// The closed control is a destination, not the menu's account of the working document.
// Keep it to one stable version token (or Draft) through disclosure and comparison;
// those states remain in the menu, class, title, and accessible name. A state arriving
// with the news therefore cannot resize this control and displace controls to its left.
// The visible label prefixes this token with Showing; comparisons keep the bare token.
export const versionToken = (currentStamp: number | null) =>
  currentStamp === null ? "Draft" : `v${currentStamp}`;

// Whether there is a menu to open is not whether there is anywhere to walk: a first
// revision has no neighbour, but its menu still explains that revision. The browser
// owns dismissal; Leaf enables its version-walk bindings only when a neighbouring
// destination exists.
const draftRevisionsFor = (
  currentStamp: number | null,
  currentRevision: number | null,
  active: typeof runtime.active,
) => {
  const revisions = new Set<number>();
  if (currentStamp === null && currentRevision !== null) revisions.add(currentRevision);
  if (active?.version === null) revisions.add(active.revision);
  return revisions;
};
export const versionsOffered = (get: AtomRead) =>
  get(runtimeAtoms.versions).length +
    draftRevisionsFor(
      get(runtimeAtoms.currentStamp),
      get(runtimeAtoms.revision),
      get(runtimeAtoms.active),
    ).size >
  0;
// Which revision a page behind the latest shows, in the few words the floating panel's
// field says before the status: the version and the latest one's number, as in
// "v2 of 3", or a draft the agent has since revised.
const shownBehind = (
  active: NonNullable<typeof runtime.active>,
  currentStamp: number | null,
) =>
  currentStamp === null
    ? "An older draft"
    : active.version === null
      ? `v${currentStamp}`
      : `v${currentStamp} of ${active.version}`;

// The version the user last saw, or the draft they left where no version is that old, as
// their arrival found it (host/since-seen.js, `sawLast`).
const lastSeen = createStateAtom<BaseRevision | null>(null);
export const sawLast = (base: BaseRevision | null) => {
  lastSeen.set(base);
};
// A row of Versions older than the one shown, by its revision.
export const listed = (revision: number) =>
  [...runtime.versions, lastSeen.peek()].find((entry) => entry?.revision === revision);
// The base above while the page being read is newer than it, which Versions offers first,
// or null.
const seenBaseFor = (seen: BaseRevision | null, currentRevision: number | null) =>
  seen && currentRevision !== null && seen.revision < currentRevision ? seen : null;
// What a version's name says it is after its number, as in "v3 (latest version, last
// seen)".
const parenthesized = (roles: (string | false)[]) => {
  const said = roles.filter(Boolean);
  return said.length ? ` (${said.join(", ")})` : "";
};

type PickerInputs = {
  state: ServedState | null;
  active: typeof runtime.active;
  browser: typeof runtime.browser;
  revision: number | null;
  currentStamp: number | null;
  currentLabel: string | null;
  versions: typeof runtime.versions;
  revisionLabels: Readonly<Record<number, string>> | undefined;
  lastSeen: BaseRevision | null;
  comparison: ComparisonSelection;
};

function menuRows(
  state: ServedState,
  notes: Readonly<Record<string, string>>,
  active: NonNullable<typeof runtime.active>,
  {
    currentRevision,
    currentStamp,
    currentLabel,
    revisionLabels,
    seen,
    drafts,
  }: {
    currentRevision: number | null;
    currentStamp: number | null;
    currentLabel: string | null;
    revisionLabels: Readonly<Record<number, string>> | undefined;
    seen: BaseRevision | null;
    drafts: ReadonlySet<number>;
  },
) {
  const latest = state.versions.at(-1)?.version;
  const entries: VersionRow[] = state.versions.map((entry) => ({
    revision: entry.revision,
    version: entry.version,
    name: `v${entry.version}${parenthesized([
      entry.version === latest && "latest version",
      entry.revision === seen?.revision && "last seen",
    ])}`,
    note: notes[entry.version] ?? null,
    current: entry.version === currentStamp,
    active: entry.revision === active.revision,
    comparable: currentRevision !== null && entry.revision < currentRevision,
  }));
  if (seen?.visit)
    entries.push({
      revision: seen.revision,
      version: null,
      name: seen.visit.charAt(0).toUpperCase() + seen.visit.slice(1),
      note: null,
      current: false,
      active: false,
      comparable: true,
    });
  for (const revision of drafts) {
    const isActive = revision === active.revision;
    entries.push({
      revision,
      version: null,
      name: `${isActive ? "Current" : "This view"} · ${
        revision === currentRevision
          ? (currentLabel ?? revisionLabels?.[revision])
          : active.label
      }`,
      note: null,
      current: revision === currentRevision,
      active: isActive,
      comparable: false,
    });
  }
  entries.sort(
    (left, right) =>
      right.revision - left.revision ||
      (right.version ?? Infinity) - (left.version ?? Infinity),
  );
  return Object.freeze(entries.map((entry) => Object.freeze(entry)));
}

// One immutable, complete presentation reading for the native picker surfaces. The
// view deliberately retains the rows it is already showing while its popover stands;
// the candidate rows below keep advancing, so dismissal can commit them without
// replaying an accepted state or consulting the rendered DOM as authority.
const offeredRevision = (
  base: ComparisonBase | null,
  seen: BaseRevision | null,
  versions: typeof runtime.versions,
  revision: number | null,
) =>
  (
    base ??
    seenBaseFor(seen, revision) ??
    versions.findLast((entry) => revision !== null && entry.revision < revision)
  )?.revision ?? null;

function pickerModel(inputs: PickerInputs) {
  const {
    state,
    active,
    browser,
    revision,
    currentStamp,
    currentLabel,
    versions,
    revisionLabels,
  } = inputs;
  const shownActive = active && revision === active.revision ? active : null;
  const drafts = draftRevisionsFor(currentStamp, revision, active);
  const offered = state !== null && versions.length + drafts.size > 0;
  const behind = active !== null && revision !== null && shownActive === null;
  const sourceFailed = LIVE_ROOT && Boolean(state?.source_error);
  const { base, on } = inputs.comparison;
  const seen = seenBaseFor(inputs.lastSeen, revision);
  const offeredRev = offeredRevision(base, inputs.lastSeen, versions, revision);
  return Object.freeze({
    picker: Object.freeze({ offered, token: versionToken(currentStamp) }),
    latest: Object.freeze({
      // The agent's latest save failed its check, so the page shows the last one that
      // passed; `error` is what the check said.
      failed: sourceFailed,
      error: state && sourceFailed ? state.source_error : null,
      disabled: sourceFailed,
      label: latestVersionLabel({
        failed: sourceFailed,
        activeLabel: behind ? active.label : null,
      }),
      shown: behind ? shownBehind(active, currentStamp) : null,
      // On the live page a newer revision stands behind it only while it waits for the
      // user (features/version.js, `prepareActivation`), so the panel says what is ready,
      // by its number where it has one, and Open latest takes it. A draft is a newer page
      // here, since the user's own unsent words can stand beside it.
      ready:
        behind && LIVE_ROOT
          ? `${active.version === null ? "A newer page" : versionToken(active.version)} is ready`
          : null,
      news: sourceFailed || behind,
    }),
    rows:
      state === null || active === null
        ? Object.freeze([])
        : menuRows(state, browser?.version_notes ?? {}, active, {
            currentRevision: revision,
            currentStamp,
            currentLabel,
            revisionLabels,
            seen,
            drafts,
          }),
    selection: Object.freeze({
      // The base's revision, which each row of the menu names it by.
      base: base?.revision ?? null,
      on,
      offered: offeredRev,
    }),
  });
}

// The revision Versions offers to compare with, which it opens at: the base, else the
// one the user last saw while the page has changed since, else the newest version
// older than the one being read; null where none is older.
export const offeredVersion = (get: AtomRead) => get(versionsAtom).selection.offered;

// The page before its first accepted state has a null `runtime.state`. Version controls
// read the immutable document revision and the accepted root.
// The agent's latest save failing its check is an error the user should see wherever
// they are (transport/errors.js), held while the page shows the last one that passed and
// for as long as a live page's root stands; Versions says what the check found.
export const holdFailedSave = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const hold = (yield* Errors).holdingError();
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        registry.subscribe(
          versionsAtom,
          (model) =>
            hold(
              model.latest.failed
                ? "Latest edit not shown: it failed its check (see Versions)"
                : null,
            ),
          { immediate: true },
        ),
      ),
      (stop) =>
        Effect.sync(() => {
          stop();
          hold(null);
        }),
    );
  }),
);

// The picker's reading for another presentation of the same versions, the floating
// panel's Versions view, derived where it is read so that paint follows its inputs.
export type VersionsReading = ReturnType<typeof pickerModel>;
export const versionsAtom: Atom.Atom<VersionsReading> = Atom.make((get) => {
  const bound = get(boundComparisonAtom);
  return pickerModel({
    state: get(runtimeAtoms.state),
    active: get(runtimeAtoms.active),
    browser: get(runtimeAtoms.browser),
    revision: get(runtimeAtoms.revision),
    currentStamp: get(runtimeAtoms.currentStamp),
    currentLabel: get(runtimeAtoms.currentLabel),
    versions: get(runtimeAtoms.versions),
    revisionLabels: get(runtimeAtoms.revisionLabels),
    lastSeen: get(lastSeen.atom),
    comparison: bound ? get(bound) : NO_COMPARISON,
  });
});

/** Whether the live latest revision is on offer, from an older one. */
export const latestOffered = ({ latest }: VersionsReading) =>
  latest.shown !== null && !latest.disabled;

// Versions, a list of the floating panel's own, and a newer page to open, as rows of the
// page's controls.
registerPageControl({
  key: "versions",
  rank: PAGE_CONTROL_RANK.versions,
  label: "Versions",
  value: (get) => get(versionsAtom).picker.token,
  command: "version.open",
  disabled: (get) => !get(versionsAtom).picker.offered,
  group: "page",
});
registerPageControl({
  key: "latest",
  rank: PAGE_CONTROL_RANK.latest,
  // Read only while offered, when the latest reading has words.
  label: (get) => get(versionsAtom).latest.label ?? "",
  offered: (get) => get(versionsAtom).latest.news,
  disabled: (get) => get(versionsAtom).latest.disabled,
  urgent: "new",
  press: () => versionPicker.latest(),
  group: "page",
});
