/* The version picker's immutable presentation model, for the floating panel's Versions
 * list (panel/versions-list.js), menu, field and keys (panel/keys.js), and page controls
 * (`versions`, `latest`).
 *
 * The picker paints its immutable reading from what it reads of the application's
 * publication and comparison signals. The picker owns the complete version list,
 * where each version older than the one shown offers a Compare that marks what
 * changed since it, and names the revision the user last saw (host/since-seen.js)
 * "Your last visit" while the page has changed since it, in a row of its own unless it is
 * an older version's. Versions opens on the revision it
 * offers (`selection.offered`), whose Compare Versions' `v` presses
 * (panel/keys.ts). A lit Compare clears the comparison. The
 * picker's presentation needs no application capability, so it lives at module scope,
 * one per document, and other surfaces import its readers directly.
 *
 * Each press runs version travel's act (features/version.js, `showVersion`,
 * `showLatest`, `pressComparison`). This owner never fetches a document, chooses a
 * revision, or decides what a comparison means. `versionsOffered` controls the
 * destination and the Versions row.
 */
import { Atom, AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { type AtomRead } from "../base/state-atom.js";
import { registerPageControl } from "../base/page-controls.js";
import { registered } from "../lib/effect-helpers.js";
import { capitalized } from "../lib/text-format.js";
import { LIVE_ROOT, runtimeAtoms, shownActive } from "../state/context.js";
import { agentAtom } from "../state/semantic-state.js";
import { Errors } from "../transport/errors.js";
import {
  Versions,
  lastSeenAtom,
  revisionWaits,
  selectedBaseAtom,
  versionToken,
} from "./version.js";
import type { BaseRevision, ComparisonBase } from "./version-comparison.js";
import type { ServedState } from "../../types/contract.js";

const LATEST_FAILED = "Latest edit couldn’t be shown";

type VersionRow = {
  revision: number;
  version: number | null;
  name: string;
  note: string | null;
  ts: string | null;
  current: boolean;
  active: boolean;
  comparable: boolean;
  /** The user's visit, which can share the live page's revision. */
  visit?: true;
};

// The latest control's words, or null while it isn't offered: the save hasn't failed
// and the page isn't behind.
const latestVersionLabel = ({
  failed,
  behind,
  version,
}: {
  failed: boolean;
  behind: boolean;
  version: number | null;
}): string | null =>
  failed
    ? LATEST_FAILED
    : behind
      ? `Open latest${version === null ? "" : ` · v${version}`}`
      : null;

// Whether a revision can be compared with the one being read: any earlier one, which
// is which rows the menu builds a press onto.
export const comparableAt = (revision: number, currentRevision: number | null) =>
  currentRevision !== null && revision < currentRevision;
/** Whether the page being read has changed since the base the user last saw: by a revision,
 *  or by its data alone. */
export const sinceSeen = (
  seen: Pick<BaseRevision, "revision" | "moved">,
  currentRevision: number | null,
) =>
  comparableAt(seen.revision, currentRevision) ||
  (Boolean(seen.moved) && seen.revision === currentRevision);
export const comparable = (get: AtomRead, revision: number) =>
  comparableAt(revision, get(runtimeAtoms.revision));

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
// Keep it to one stable version token (or Current) through disclosure and comparison;
// those states remain in the menu, class, title, and accessible name. A state arriving
// with the news therefore cannot resize this control and displace controls to its left.
// The visible label prefixes this token with Showing; comparisons keep the bare token
// (features/version.js, `versionToken`).

// Whether there is a menu to open is not whether there is anywhere to walk: a first
// revision has no neighbor, but its menu still explains that revision. The browser
// owns dismissal; Leaf enables its version-walk bindings only when a neighboring
// destination exists.
const draftRevisionsFor = (
  currentStamp: number | null,
  currentRevision: number | null,
  active: Atom.Type<typeof runtimeAtoms.active>,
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
// "v2 of 3", or an unpublished revision the agent has since revised.
const shownBehind = (
  active: NonNullable<Atom.Type<typeof runtimeAtoms.active>>,
  currentStamp: number | null,
) =>
  currentStamp === null
    ? "An earlier edit"
    : active.version === null
      ? `v${currentStamp}`
      : `v${currentStamp} of ${active.version}`;

// The base the user last saw (version.js, `sawLast`) while the page being read is newer than it, which Versions offers first,
// or null.
const seenBaseFor = (seen: BaseRevision | null, currentRevision: number | null) =>
  seen && sinceSeen(seen, currentRevision) ? seen : null;
// What a version's name says it is after its number, as in "v3 (your last visit)". It is
// the latest only while it is the page Open latest opens, not once an edit follows it.
const parenthesized = (roles: (string | false)[]) => {
  const said = roles.filter(Boolean);
  return said.length ? ` (${said.join(", ")})` : "";
};

type PickerInputs = {
  waits: boolean;
  state: ServedState | null;
  active: Atom.Type<typeof runtimeAtoms.active>;
  browser: Atom.Type<typeof runtimeAtoms.browser>;
  revision: number | null;
  currentStamp: number | null;
  currentLabel: string | null;
  versions: Atom.Type<typeof runtimeAtoms.versions>;
  revisionLabels: Readonly<Record<number, string>> | undefined;
  lastSeen: BaseRevision | null;
  base: ComparisonBase | null;
};

function menuRows(
  state: ServedState,
  notes: Readonly<Record<string, string>>,
  active: NonNullable<Atom.Type<typeof runtimeAtoms.active>>,
  {
    currentRevision,
    currentStamp,
    currentLabel,
    revisionLabels,
    seen,
    drafts,
    failed,
  }: {
    currentRevision: number | null;
    currentStamp: number | null;
    currentLabel: string | null;
    revisionLabels: Readonly<Record<number, string>> | undefined;
    seen: BaseRevision | null;
    drafts: ReadonlySet<number>;
    failed: boolean;
  },
) {
  const latest = state.versions.at(-1)?.version;
  const entries: VersionRow[] = state.versions.map((entry) => ({
    revision: entry.revision,
    version: entry.version,
    name: `v${entry.version}${parenthesized([
      entry.version === latest && entry.revision === active.revision && "latest",
      (entry.revision !== currentRevision &&
        entry.revision === seen?.revision &&
        seen.visit) ||
        false,
    ])}`,
    note: notes[entry.version] ?? null,
    ts: entry.ts,
    current: entry.version === currentStamp,
    active: entry.revision === active.revision,
    comparable: comparableAt(entry.revision, currentRevision),
  }));
  // A last-visit row records when the user saw the revision, not when it went live
  // (`activated_at`), so leave its timestamp blank rather than showing the wrong date.
  if (
    seen?.visit &&
    !entries.some((entry) => entry.comparable && entry.revision === seen.revision)
  )
    entries.push({
      revision: seen.revision,
      version: null,
      name: capitalized(seen.visit),
      note: null,
      ts: null,
      current: false,
      active: false,
      comparable: true,
      visit: true,
    });
  // While the latest save can't be shown, Versions says so over the rows, and the live
  // page is the one before that edit rather than the current one.
  for (const revision of drafts) {
    const isActive = revision === active.revision;
    entries.push({
      revision,
      version: null,
      name: isActive
        ? failed
          ? "Before that edit"
          : `Current${latest === undefined ? "" : ` · edited since v${latest}`}`
        : `This view · ${currentLabel ?? revisionLabels?.[revision]}`,
      note: null,
      ts: isActive ? active.activated_at : null,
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
  versions: Atom.Type<typeof runtimeAtoms.versions>,
  revision: number | null,
) =>
  (
    base ??
    seenBaseFor(seen, revision) ??
    versions.findLast((entry) => comparableAt(entry.revision, revision))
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
    base,
  } = inputs;
  const shown = shownActive(active, revision);
  const drafts = draftRevisionsFor(currentStamp, revision, active);
  const offered = state !== null && versions.length + drafts.size > 0;
  // On the live page a newer revision stands behind it only while it waits for the user
  // (features/version.js, `revisionWaits`); one their hands alone hold is on its way.
  const behind =
    active !== null &&
    revision !== null &&
    shown === null &&
    (inputs.waits || !LIVE_ROOT);
  const sourceFailed = LIVE_ROOT && Boolean(state?.source_error);
  const seen = seenBaseFor(inputs.lastSeen, revision);
  const offeredRev = offeredRevision(base, inputs.lastSeen, versions, revision);
  return Object.freeze({
    picker: Object.freeze({
      offered,
      token: versionToken(currentStamp, shown !== null),
    }),
    latest: Object.freeze({
      // The agent's latest save failed its check, so the page shows the last one that
      // passed; `error` is what the check said.
      failed: sourceFailed,
      error: state && sourceFailed ? state.source_error : null,
      disabled: sourceFailed,
      label: latestVersionLabel({
        failed: sourceFailed,
        behind,
        version: behind ? active.version : null,
      }),
      shown: behind ? shownBehind(active, currentStamp) : null,
      // The panel says what is ready, by its number where it has one, and Open latest
      // takes it. An unpublished revision is a newer page here, since the user's own unsent words can
      // stand beside it.
      ready:
        behind && LIVE_ROOT
          ? `${active.version === null ? "A newer page" : `v${active.version}`} is ready`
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
            failed: sourceFailed,
          }),
    selection: Object.freeze({
      // The base's revision, which each row of the menu names it by.
      base: base?.revision ?? null,
      offered: offeredRev,
    }),
  });
}

// The revision Versions offers to compare with, which it opens at: the base, else the
// one the user last saw while the page has changed since, else the newest version
// older than the one being read; null where none is older.
export const offeredVersion = (get: AtomRead) => get(versionsAtom).selection.offered;

// The page before its first accepted state has a null `runtimeAtoms.state`. Version controls
// read the immutable document revision and the accepted root.
// The agent's latest save failing its check is an error the user should see wherever
// they are (transport/errors.js), held while the page shows the last one that passed and
// for as long as a live page's root stands. Only the agent can mend it, so the error says
// to ask; Versions holds what the check found, which is worded for the agent.
export const holdFailedSave = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const hold = (yield* Errors).holdingError();
    const failure = Atom.make((get) =>
      get(versionsAtom).latest.failed
        ? `Latest edit not shown — ask ${get(agentAtom)} to fix it`
        : null,
    );
    yield* Effect.acquireRelease(
      Effect.sync(() => registry.subscribe(failure, hold, { immediate: true })),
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
  return pickerModel({
    waits: get(revisionWaits),
    state: get(runtimeAtoms.state),
    active: get(runtimeAtoms.active),
    browser: get(runtimeAtoms.browser),
    revision: get(runtimeAtoms.revision),
    currentStamp: get(runtimeAtoms.currentStamp),
    currentLabel: get(runtimeAtoms.currentLabel),
    versions: get(runtimeAtoms.versions),
    revisionLabels: get(runtimeAtoms.revisionLabels),
    lastSeen: get(lastSeenAtom),
    base: get(selectedBaseAtom),
  });
});

/** Whether the live latest revision is on offer, from an older one. */
export const latestOffered = ({ latest }: VersionsReading) =>
  latest.shown !== null && !latest.disabled;

// Versions, a list of the floating panel's own, and a newer page to open, as rows of the
// page's controls.
registerPageControl({
  key: "versions",
  label: "Versions",
  value: (get) => get(versionsAtom).picker.token,
  command: "version.open",
  disabled: (get) => !get(versionsAtom).picker.offered,
});

/** The "Open latest" row of the page's controls, for as long as the page stands. */
export const latestVersionRow = Layer.effectDiscard(
  Effect.gen(function* () {
    const versions = yield* Versions;
    yield* registered(() =>
      registerPageControl({
        key: "latest",
        // Read only while offered, when the latest reading has words.
        label: (get) => get(versionsAtom).latest.label ?? "",
        offered: (get) => get(versionsAtom).latest.news,
        disabled: (get) => get(versionsAtom).latest.disabled,
        urgent: "new",
        press: versions.showLatest,
      }),
    );
  }),
);
