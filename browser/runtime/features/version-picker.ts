/* The version picker's commands and immutable presentation model, for the floating
 * panel's Versions list (panel/floating-panel.js), menu, field, keyboard controller,
 * and page controls (`versions`, `latest`).
 *
 * The picker paints its immutable reading from what it reads of the application's
 * publication and comparison signals. The picker owns the complete version list,
 * where each version older than the one shown offers a Compare that marks what
 * changed since it, and names the version the user last saw (host/since-seen.js)
 * "last seen" while the page has changed since it. Versions opens on the version it
 * offers (`selection.offered`), whose Compare Versions' `v` presses
 * (panel/panel-keyboard-controller.ts). A lit Compare clears the comparison. The
 * picker's presentation needs no application capability, so it lives at module scope,
 * one per document, and other surfaces import its readers directly.
 *
 * Version travel supplies stable commands, which `versionPicker` holds for the panel.
 * This owner never fetches a document, chooses a version, or decides what a
 * comparison means. `versionsOffered` controls the destination and the Versions row.
 */
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { createStateAtom } from "../base/state-atom.js";
import { PAGE_CONTROL_RANK, registerPageControl } from "../base/page-controls.js";
import { repaint } from "../dom/repaint.js";
import { LIVE_ROOT, runtime, runtimeAtoms } from "../state/context.js";
import { holdingError } from "../transport/errors.js";
import type { ServedReading, ServedState } from "../../types/contract.js";

const LATEST_FAILED = "Latest edit couldn't be shown";

type StampedVersion = ServedReading["versions"][number];

export type VersionRow = {
  revision: number;
  version: number | null;
  name: string;
  note: string | null;
  current: boolean;
  active: boolean;
  comparable: boolean;
};

// What showing a version reads of its row.
type Shown = Readonly<Pick<VersionRow, "version" | "current" | "active">>;
type VersionCommands = {
  activate: (entry: Shown) => unknown;
  compare: (version: number | null) => unknown;
  latest: () => unknown;
};

class VersionPicker {
  #activate: VersionCommands["activate"] | null = null;
  #compare: VersionCommands["compare"] | null = null;
  #latest: VersionCommands["latest"] | null = null;

  configure({ activate, compare, latest }: VersionCommands) {
    this.#activate = activate;
    this.#compare = compare;
    this.#latest = latest;
  }

  activate(entry: Shown) {
    this.#activate?.(entry);
  }
  compare(version: number | null) {
    this.#compare?.(version);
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
  failed
    ? LATEST_FAILED
    : activeLabel
      ? `New page available → open ${activeLabel}`
      : null;

// Version facts are selectors of the accepted application reading.
export const stamped = (version: number) =>
  runtime.versions.find((candidate) => candidate.version === version);

// A comparison's base, built from a stamped version's entry: the revision the page is
// compared with, its document's address, and its name in what the comparison says.
export const revisionBase = ({ revision, version, url }: StampedVersion) =>
  Object.freeze({ revision, url, name: `v${version}` });

export type ComparisonBase = ReturnType<typeof revisionBase>;

// Whether a revision can be compared with the one being read: any earlier one, which
// is which stamped rows the menu builds a press onto.
export const comparable = (revision: number) =>
  runtime.currentRevision !== null && revision < runtime.currentRevision;

export type ComparisonSelection = Readonly<{
  base: ComparisonBase | null;
  on: boolean;
}>;
const NO_COMPARISON: ComparisonSelection = Object.freeze({ base: null, on: false });

// Live comparison selection, bound by `features/version.js` so the picker reads the
// active comparison without a cycle back into it. `versionsAtom` reads `atom` directly;
// legacy Preact readers (`versionsReading`, `offeredVersion`) call `read`.
let readComparisonSelection: () => ComparisonSelection = () => NO_COMPARISON;
const boundComparisonAtom = Atom.make<Atom.Atom<ComparisonSelection> | null>(null).pipe(
  Atom.keepAlive,
);
export const bindComparisonSelection = (selection: {
  read: () => ComparisonSelection;
  atom: Atom.Atom<ComparisonSelection>;
}) => {
  readComparisonSelection = selection.read;
  documentRuntime.registry.set(boundComparisonAtom, selection.atom);
};

// The version picker: a press that says which version this is, and a menu that says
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
// on the poll therefore cannot resize this control and displace controls to its left.
// The visible label prefixes this token with Showing; comparisons keep the bare token.
const versionToken = (currentStamp: number | null) =>
  currentStamp === null ? "Draft" : `v${currentStamp}`;
export const currentVersionToken = () => versionToken(runtime.currentStamp);

// Whether there is a menu to open is not whether there is anywhere to walk: a first
// version has no neighbour, but its menu still explains that version. The browser owns
// dismissal; Leaf enables its version-walk bindings only when a neighbouring destination
// exists.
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
export const versionsOffered = () =>
  runtime.versions.length +
    draftRevisionsFor(runtime.currentStamp, runtime.currentRevision, runtime.active)
      .size >
  0;
// Which version a page behind the latest shows, in the few words the floating panel's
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

// The version the user last saw, as their arrival found it (host/since-seen.js, `sawLast`).
const lastSeen = createStateAtom<StampedVersion | null>(null);
export const sawLast = (version: StampedVersion | null) => {
  lastSeen.set(version);
};
// The version the user last saw while the page being read is newer than it, which
// Versions names "last seen" and offers first, or null.
const seenBaseFor = (seen: StampedVersion | null, currentRevision: number | null) =>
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
  lastSeen: StampedVersion | null;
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
    seen: number | undefined;
    drafts: ReadonlySet<number>;
  },
) {
  const latest = state.versions.at(-1)?.version;
  const entries: VersionRow[] = state.versions.map((entry) => ({
    revision: entry.revision,
    version: entry.version,
    name: `v${entry.version}${parenthesized([
      entry.version === latest && "latest version",
      entry.revision === seen && "last seen",
    ])}`,
    note: notes[entry.version] ?? null,
    current: entry.version === currentStamp,
    active: entry.revision === active.revision,
    comparable: currentRevision !== null && entry.revision < currentRevision,
  }));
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
  const offeredRev =
    (
      base ??
      seen ??
      versions.findLast((entry) => revision !== null && entry.revision < revision)
    )?.revision ?? null;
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
            seen: seen?.revision,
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

// The version Versions offers to compare with, which it opens at: the base, else the
// version the user last saw while the page has changed since, else the newest version
// older than the one being read; null where none is older.
export const offeredVersion = () =>
  (
    readComparisonSelection().base ??
    seenBaseFor(lastSeen.read(), runtime.currentRevision) ??
    runtime.versions.findLast((entry) => comparable(entry.revision))
  )?.revision ?? null;

const currentPickerInputs = (): PickerInputs => ({
  state: runtime.state,
  active: runtime.active,
  browser: runtime.browser,
  revision: runtime.currentRevision,
  currentStamp: runtime.currentStamp,
  currentLabel: runtime.currentLabel,
  versions: runtime.versions,
  revisionLabels: runtime.state?.revision_labels,
  lastSeen: lastSeen.read(),
  comparison: readComparisonSelection(),
});

// The page before its first accepted state has a null `runtime.state`. Version controls
// read the immutable document revision and the accepted root.
// The agent's latest save failing its check is an error the user should see wherever
// they are (transport/errors.js), held while the page shows the last one that passed; Versions
// says what the check found.
const holdFailedSave = holdingError();
export function paintPicker(model = pickerModel(currentPickerInputs())) {
  holdFailedSave(
    model.latest.failed
      ? "Latest edit not shown: it failed its check (see Versions)"
      : null,
  );
  repaint();
}

// The picker's reading for another presentation of the same versions, the floating
// panel's Versions view, derived where it is read so that paint follows its inputs.
export const versionsReading = () => pickerModel(currentPickerInputs());
export const versionsAtom: Atom.Atom<ReturnType<typeof pickerModel>> = Atom.make(
  (get) => {
    const bound = get(boundComparisonAtom);
    const active = get(runtimeAtoms.active);
    const revision = get(runtimeAtoms.revision);
    const live = get(runtimeAtoms.live);
    const stamp = get(runtimeAtoms.stamp);
    const shownActive = active && revision === active.revision ? active : null;
    const currentStamp = live && shownActive ? shownActive.version : stamp;
    const currentLabel =
      live && shownActive
        ? shownActive.label
        : currentStamp === null
          ? null
          : `v${currentStamp}`;
    return pickerModel({
      state: get(runtimeAtoms.state),
      active,
      browser: get(runtimeAtoms.browser),
      revision,
      currentStamp,
      currentLabel,
      versions: get(runtimeAtoms.versions),
      revisionLabels: get(runtimeAtoms.revisionLabels),
      lastSeen: get(lastSeen.atom),
      comparison: bound ? get(bound) : NO_COMPARISON,
    });
  },
);

// Whether Versions stands open, as the floating panel says (`createVersionController`).
let versionsStand = () => false;
export const bindVersionsShown = (shows: () => boolean) => {
  versionsStand = shows;
};
export const versionsShown = () => versionsStand();

// Versions, a list of the floating panel's own, and a newer page to open, as rows of the
// page's controls.
registerPageControl({
  key: "versions",
  rank: PAGE_CONTROL_RANK.versions,
  label: "Versions",
  value: () => versionsReading().picker.token,
  command: "version.open",
  disabled: () => !versionsReading().picker.offered,
  group: "page",
});
registerPageControl({
  key: "latest",
  rank: PAGE_CONTROL_RANK.latest,
  // Read only while offered, when the latest reading has words.
  label: () => versionsReading().latest.label ?? "",
  offered: () => versionsReading().latest.news,
  disabled: () => versionsReading().latest.disabled,
  urgent: "new",
  press: () => versionPicker.latest(),
  group: "page",
});
