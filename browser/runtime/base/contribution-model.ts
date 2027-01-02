/* The contribution grammar: what an entry and a reading default to, their order and their
   labels, without browser dependencies. */

import { actionSymbol } from "../lib/symbols.js";
import { excerptWords } from "../lib/text-format.js";
import type { Voice, Words } from "./voice.js";
import type { Workflow } from "../../types/domain.js";

const RANK_PRIORITY = Object.freeze({
  complete: 0,
  escape: 1,
  primary: 2,
  secondary: 3,
  reading: 4,
  overflow: 5,
});
const STATE_PRIORITY = Object.freeze({ idle: 3, engaged: 2, busy: 1, failed: 0 });
type Tone = "neutral" | "positive" | "negative";
type Rank = keyof typeof RANK_PRIORITY;
export type ContributionState = keyof typeof STATE_PRIORITY;
export type ContributionKind = keyof typeof kinds;
type EntryRelation =
  | { kind: "entries"; keys: readonly string[]; expanded?: boolean; popup?: null }
  | { kind: "element"; id: string; expanded?: boolean; popup?: string | null };
type EntryFields = {
  key: string;
  label: string;
  /** Who says the label, where a speaker says it, as a lone receipt says its word
   *  (`workflowWord`); null where it is a name. Its line may be said too (voice.js). */
  voice: Voice | null;
  accessibleLabel: string;
  context: Words | null;
  tone: Tone;
  rank: Rank;
  state: ContributionState;
  visible: boolean;
  disabled: boolean;
  count: number;
  pressed: boolean | null;
  workflowReceipt: Workflow | null | undefined;
  relation: EntryRelation | null;
  title: string | null;
  /** The command of its source's question it answers, and the keys that run that
   *  command where the user is now, which it names, and wears where `showsKeys` says
   *  the page shows keys; Leaf's own contributors give them from the reading their view
   *  draws (`withKeys`' `keys`, dom/keyboard/shown-keys.ts `AdvertisesKeys`). */
  command: string | null;
  keys: readonly string[];
  showsKeys: boolean;
};
/** An entry as its contributor declares it, with one face: a glyph, the symbol of the
 *  action it does (symbols.js, `ACTIONS`), or, for one that shows what it holds, such as
 *  a margin entry's kind, a symbol. */
export type EntryInput = Pick<EntryFields, "key" | "label"> &
  Partial<EntryFields> & {
    glyph?: string | null;
    action?: string | null;
    symbol?: string | null;
    behavior?: "action" | "disclosure" | "status";
    activation?: string;
  };
export type ContributionEntry = Readonly<EntryFields> & {
  readonly glyph: string | null;
  readonly symbol: string | null;
} & (
    | { readonly behavior: "status"; readonly activation: null }
    | { readonly behavior: "action" | "disclosure"; readonly activation: string }
  );
export type OwnedEntry = ContributionEntry & { owner: string };
type ReadingInput = {
  id: string;
  text: string;
  kind?: ContributionKind;
  activate?: () => unknown;
};
export type ReadingOptions = {
  kind?: ContributionKind | null;
  subject?: string | null;
  state?: ContributionState;
  side?: "before" | "after";
  entries?: readonly EntryInput[];
  readings?: readonly ReadingInput[];
};
export type ContributionReading = ReturnType<typeof normalizeContributionReading>;
export type ContributionModel = {
  key: string;
  reading: Omit<ContributionReading, "readings"> & { hasReadings: boolean };
};
// What a contribution reading or contribution is, and the face and word it wears. A
// kind whose word is Leaf's account of an update on its way to the agent says so in
// its `voice`, as each of its receipts does alone (`workflowWord`).
const kinds = {
  action: { label: "Action", symbol: "dot", priority: -1 },
  change: { label: "Change", symbol: "change", priority: 0 },
  invalidated: {
    label: "Rewritten",
    plural: "Rewritten",
    symbol: "change",
    priority: 0,
    indication: true,
  },
  comment: { label: "Thread", symbol: "comment", priority: 1 },
  // Words the user wrote about a place and hasn't sent (records/drafts.js, the drafts list),
  // in a draft's gray (controls.css). It follows a thread on the same place, which
  // stays the entry's face.
  draft: { label: "Draft", symbol: "comment", priority: 1.5 },
  question: {
    label: "Question",
    symbol: "inbox",
    priority: 2,
  },
  sent: {
    label: "Queued",
    plural: "Queued updates",
    symbol: "sent",
    priority: 3,
    indication: true,
    voice: "leaf",
  },
  delivery: {
    label: "Delivered",
    plural: "Delivered updates",
    symbol: "delivered",
    priority: 3,
    indication: true,
    voice: "leaf",
  },
  // Every receipt whose progress stopped short: one past the pickup grace, one
  // whose turn ended or went quiet, one the harness failed. A single receipt reads
  // under its own label; this names a group of them.
  waiting: {
    label: "Stalled update",
    symbol: "waiting",
    priority: 3,
    indication: true,
    voice: "leaf",
  },
  user: {
    label: "My change",
    symbol: "change",
    priority: 4,
    indication: true,
  },
  activity: {
    label: "Working",
    plural: "Working",
    symbol: "activity",
    priority: 4,
  },
} satisfies Record<string, KindFace>;
for (const face of Object.values(kinds)) Object.freeze(face);
export type KindFace = {
  label: string;
  plural?: string;
  symbol: string;
  priority: number;
  indication?: boolean;
  voice?: Voice;
};
export const pluralKind = (face: KindFace) => face.plural ?? `${face.label}s`;
export function countedKind(face: KindFace, count: number) {
  if (count <= 1) return face.label;
  return `${count} ${face === kinds.user ? "of my changes" : pluralKind(face).toLowerCase()}`;
}
export const KINDS: { readonly [K in keyof typeof kinds]: Readonly<KindFace> } =
  Object.freeze(kinds);

export function contributionEntry({
  glyph = null,
  action = null,
  symbol = null,
  behavior = "action",
  ...declared
}: EntryInput): ContributionEntry {
  const fields = {
    voice: null,
    accessibleLabel: declared.label,
    context: null,
    tone: "neutral",
    rank: "primary",
    state: "idle",
    visible: true,
    disabled: false,
    count: 1,
    pressed: null,
    workflowReceipt: undefined,
    relation: null,
    title: null,
    command: null,
    keys: [],
    showsKeys: false,
    ...declared,
    glyph,
    symbol: action ? actionSymbol(action) : symbol,
  } as const;
  return behavior === "status"
    ? { ...fields, behavior, activation: null }
    : { ...fields, behavior, activation: declared.activation ?? declared.key };
}

export function normalizeContributionReading(
  {
    kind = null,
    subject = null,
    state = "idle",
    side = "before",
    entries = [],
    readings = [],
  }: ReadingOptions,
  owner: string,
) {
  const keys = new Set<string>();
  const owned = entries.map((entry): OwnedEntry => {
    if (keys.has(entry.key))
      throw new TypeError(
        `Duplicate contribution entry key "${entry.key}" in contribution "${owner}"`,
      );
    keys.add(entry.key);
    return { ...contributionEntry(entry), owner };
  });
  if (new Set(readings.map(({ id }) => id)).size !== readings.length)
    throw new TypeError(`Duplicate contribution reading ID in contribution "${owner}"`);
  return {
    kind,
    subject,
    state,
    side,
    entries: owned,
    // A reading carries only the fields a reading declares. The margin item made from
    // it (features/annotation-inventory.js) also holds what only Leaf's own readings
    // say, such as a thread's `unread` and `userAttention`, so a contributed field of
    // that name would paint Leaf's marks.
    readings: readings.map(({ id, text, kind }) => ({
      id,
      text,
      ...(kind !== undefined && { kind }),
    })),
  };
}

export const contributionEntryStateRank = (state: ContributionState) =>
  STATE_PRIORITY[state];
export const contributionState = (offered: ContributionModel) => offered.reading.state;

export function compareContributions(
  left: ContributionModel,
  right: ContributionModel,
) {
  const state =
    STATE_PRIORITY[left.reading.state] - STATE_PRIORITY[right.reading.state];
  return state || left.key.localeCompare(right.key);
}

export function compareContributionEntryRecords(
  left: { offered: ContributionModel; record: OwnedEntry },
  right: { offered: ContributionModel; record: OwnedEntry },
) {
  const state =
    STATE_PRIORITY[left.offered.reading.state] -
    STATE_PRIORITY[right.offered.reading.state];
  if (state) return state;
  const rank = RANK_PRIORITY[left.record.rank] - RANK_PRIORITY[right.record.rank];
  if (rank) return rank;
  const contribution = left.offered.key.localeCompare(right.offered.key);
  return contribution || left.record.key.localeCompare(right.record.key);
}

// A disclosure's label says it opens with a trailing ellipsis, unless the label already
// ends in a stop of its own: an ellipsis, or a question's mark, which would read as
// "?…".
export const visibleContributionEntryLabel = ({
  behavior,
  label,
}: Pick<ContributionEntry, "behavior" | "label">) =>
  behavior !== "disclosure" || /[…?]$/.test(label) ? label : `${label}…`;

// A contribution owns its reading IDs; generated readings have no owner.
export const contributionItemKey = (item: { owner?: string; id: string }) =>
  JSON.stringify([item.owner ?? null, item.id]);

// Spoken names have a listening budget, independent of the space CSS gives the
// visible label. Only accessibility presentations use this excerpt; inventory and
// search retain the complete text.
const SPOKEN_SUBJECT_CAP = 120;
export const spokenSubject = (value: string) => excerptWords(value, SPOKEN_SUBJECT_CAP);
