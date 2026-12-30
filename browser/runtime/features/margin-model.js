/* Compiled from margin-model.ts by build/typescript.mjs; edit that file. */ /* What each margin cluster shows, chosen from values the browser captured.

   `marginRow` takes a target's margin contributions and the readings Leaf generated
   for it (threads and notices), and fixes its controls, reading choices and
   state once, from those alone. `clusterProjection` then picks
   what its cluster shows. At rest that is a primary control and one more: the single
   peer, or More when there are several. Expanded, it is up to six controls, the last
   of them a route to the Page Map when more remain. A failure, work in flight or an
   open interaction keeps the cluster's controls open (`entryEngaged`). When the user
   expands one contribution, only its controls show, and an open thread card keeps its
   Thread control within the six.

   A pin with no room on the page may fold to its options toggle alone (`canFold`),
   whose options are then every control, the primary first. The folded toggle shows
   the symbol of its primary contribution's declared `kind`; unfolded, it is More.
   Placement decides whether a pin folds, and the user's gesture opens it.

   A suggestion's own entries answer its question, so Leaf leaves out the "Waiting on me" it generates at the same target. A
   target's workflow receipt goes on its primary control, and every other control
   carries its own (`controlReceipt`). Whether a cluster is expanded and whether a
   thread is open arrive as arguments. This module reads no DOM and no
   registrations; layout and the retained controls read its values.
 */
import {
  KINDS,
  pluralKind,
  spokenSubject,
  contributionItemKey,
  compareContributions,
  compareContributionEntryRecords,
  contributionState,
  contributionEntryStateRank,
} from "../base/contribution-model.js";
import { threadLeading, threadWords } from "../records/thread/workflow.js";
import { leafSays, runOf, wordsText } from "../base/voice.js";









import { inlineText,             } from "../lib/inline.js";







/** What a press on an item does, which the item carries as data
 *  (features/annotation-inventory.js, `makeItemActs`): open its thread, resume its
 *  draft, or run its package's reading, each named by the item itself; walk to a
 *  question; or bring the entry's target into view with what to say there, a
 *  change's toggling its card first. A change is named by its place among the
 *  comparison's changes (`index`), which are made afresh each time the comparison is
 *  read, so a press acts on the change the comparison holds now. */












































































































const RESTING_MARGIN_ENTRY_BUDGET = 2;
// The options toggle uses the shared kind face when folded; each face retains identity.
const TOGGLE = Object.freeze({ action: "more", label: "More options" });
const EXPANDED_MARGIN_ENTRY_BUDGET = 6;

// A contributed native control represents its owner's generated reading. Complete
// views retain owned readings only while that owner supplies no visible control.
export function annotationItems                 (entry              ) {
  const represented = new Set(
    entry.offers.flatMap(({ reading }) =>
      reading.entries.filter((record) => record.visible).map((record) => record.owner),
    ),
  );
  return entry.items.filter((item) => !item.owner || !represented.has(item.owner));
}

const noticeItems =                  (entry              ) =>
  entry.offers.flatMap((offered) => {
    const notice = offered.reading.notice;
    if (!notice) return [];
    return [Object.freeze({ kind: "notice", key: offered, notice, offered })];
  });
// One target has one lifecycle reading. Failure outranks work in flight, which
// outranks an open interaction; the ordinary idle state never forces peers open.
// Generated acknowledgment readings are settled server facts, so only a face that
// explicitly declares an interaction state joins this axis.
const deriveEntryState = (entry                                       ) => {
  const states = [
    ...entry.offers.map(contributionState),
    ...entry.items.map((item) => item.state ?? item.workflowFace?.state ?? "idle"),
  ];
  return (
    states.sort(
      (left, right) =>
        contributionEntryStateRank(left) - contributionEntryStateRank(right),
    )[0] ?? "idle"
  );
};
// Every state but idle keeps the cluster open, so the reading is the absence of idle
// rather than a second list of states beside the grammar's.
const entryState =                  (entry              ) => entry.state;
export const entryEngaged =                  (entry              ) =>
  entry.state !== "idle";

// A target's agent work rides on its primary control (`workflowCarrier`); every other
// control shows the receipt its contribution gave it. Each control item carries the
// receipt this rule gives it, and every seat that shows the control paints that one.
const controlReceipt = (carrier                        , record             ) =>
  carrier?.key === record.key && carrier.owner === record.owner
    ? carrier.receipt
    : record.workflowReceipt;
const contributionItem =                  (
  offered   ,
  record             ,
  carrier                        ,
)                       =>
  Object.freeze({
    kind: "contribution",
    offered,
    record,
    receipt: controlReceipt(carrier, record),
  });
const visibleRecords =                  (offers              ) =>
  offers.flatMap((offered) =>
    offered.reading.entries
      .filter((record) => record.visible)
      .map((record) => ({ offered, record })),
  );
// Every control a target offers, before and after it alike, in canonical order, each
// with its receipt. The Page Map lists a target's controls so.
export const entryControls =                  (entry              ) =>
  [...entry.controls, ...entry.afterControls].sort(compareContributionEntryRecords);
export const choosePrimary =                  (entry              ) =>
  entry.controls[0] ?? null;
export const entryHasMarginHost =                  (entry              ) =>
  entry.hasMarginHost;
const readingKey = (entry                          , choice               ) =>
  JSON.stringify([entry.key, choice.key]);
const deriveReadingChoices = (
  items                           ,
)                           => {
  const threadList               = [];
  const choices                  = [];
  for (const item of items) {
    if (item.marker === false) continue;
    if (item.kind === "comment") threadList.push(item);
    else if (item.kind === "draft")
      choices.push({
        key: contributionItemKey(item),
        kind: "draft",
        items: [item],
        text: item.text,
      });
    else
      choices.push({
        key: contributionItemKey(item),
        kind: item.kind,
        items: [item],
        text: item.text,
      });
  }
  const [firstThread, ...otherThreads] = threadList;
  if (firstThread)
    choices.push({
      // One target owns one thread margin entry. Membership changes repaint its badge and
      // card without replacing the control that owns an open thread.
      key: "threadList",
      kind: "comment",
      items: [firstThread, ...otherThreads],
      text: firstThread.text,
    });
  return Object.freeze(
    choices
      .map((choice) => {
        Object.freeze(choice.items);
        return Object.freeze(choice);
      })
      .sort(
        (left, right) =>
          KINDS[left.kind].priority - KINDS[right.kind].priority ||
          left.items[0].id.localeCompare(right.items[0].id) ||
          left.key.localeCompare(right.key),
      ),
  );
};
/** The `<ThreadMark />` outlet owning `choice` when every item in the choice stands on
 *  that widget mark instead of the margin rail, else null. */
export function markedOutletOf(
  choice                                  ,
)                {
  if (!choice || !choice.items.length) return null;
  const outlet = choice.items[0].markOutlet;
  if (!outlet) return null;
  return choice.items.every((item) => item.markOutlet === outlet) ? outlet : null;
}
export const readingChoices =                  (entry              ) => entry.choices;
/** The reading choices that stand in the margin rail (excluding choices owned by a
 *  widget's `<ThreadMark />`, which stay in `entry.choices` for thread lookup and Page Map). */
export const railChoices =                  (entry              ) =>
  entry.choices.filter((choice) => markedOutletOf(choice) === null);
// Status-only margin kinds (`Question`, `Queued`, `Delivered`, `Stale`, `Working`):
// drawn in the open desktop right rail and omitted when a row would fall back to
// pinning over content off-rail (phone, narrow panes, workspaces, wide cards).
const STATUS_KINDS = new Set      ([
  "question",
  "sent",
  "pickup",
  "waiting",
  "activity",
]);
/** Whether `entry` carries only status/attention readings that draw in the open desktop
 *  rail and stay omitted off-rail (`place === "pin"`). Contributed controls, notices,
 *  threads, drafts, changes, and package readings still pin off-rail. */
export function railOnlyRow                 (entry              )          {
  if (
    entry.controls.length > 0 ||
    entry.afterControls.length > 0 ||
    noticeItems(entry).length > 0
  )
    return false;
  const choices = railChoices(entry);
  return (
    choices.length > 0 &&
    choices.every(
      (choice) =>
        STATUS_KINDS.has(choice.kind) &&
        choice.items.every((item) => item.act?.kind !== "reading"),
    )
  );
}
export const primaryReading =                  (entry              ) =>
  railChoices(entry)[0] ?? null;
export const threadReading =                  (entry              ) =>
  readingChoices(entry).find((choice) => choice.kind === "comment") ?? null;

// Matches an inventory thread item by its logged id, stable root key, or item id.
const matchesThread = (candidate            , idOrKey        ) =>
  candidate.thread.id === idOrKey ||
  candidate.thread.key === idOrKey ||
  candidate.id === idOrKey;

/** Finds the margin row, thread choice, item, and index holding `idOrKey`. */
export function findThreadEntry                     (
  inventory              ,
  idOrKey        ,
)                                                                             {
  for (const entry of inventory) {
    const choice = threadReading(entry);
    if (!choice) continue;
    const index = choice.items.findIndex((candidate) =>
      matchesThread(candidate, idOrKey),
    );
    const item = index >= 0 ? choice.items[index] : undefined;
    if (item) return { entry, choice, item, index };
  }
  return null;
}
const secondaryReadings =                  (
  entry              ,
  primaryControl                   ,
) => railChoices(entry).slice(primaryControl ? 0 : 1);

export const secondaryCount =                  (
  entry              ,
  primary                   ,
) =>
  secondaryReadings(entry, primary).length +
  entry.controls.length -
  Number(Boolean(primary)) +
  entry.afterControls.length;
// One peer is not overflow. It costs the same second entry as `…`, but the peer says
// what it does and is immediately usable. Ellipsis earns its place only from the third
// margin entry onward.
export const optionsOffered =                  (
  entry              ,
  primary                   ,
) => secondaryCount(entry, primary) > RESTING_MARGIN_ENTRY_BUDGET - 1;

// The words a reading's control shows: its kind's word, plural for several items, or
// the one item's own label where it has one (an item's question). Accessible names keep
// the kind's word and say the subject beside it.
export function readingLabel(choice                                  ) {
  const face = readingFace(choice);
  const items = choice?.items ?? [];
  if (items.length > 1) return pluralKind(face);
  return items[0]?.label || face.label;
}

export function markerFace                 (entry              ) {
  const kinds = kindsIn(entry, { markerOnly: true });
  const choice = primaryReading(entry);
  const face = readingFace(choice);
  const faceCount = choice?.items.length ?? 0;
  return {
    kinds,
    face,
    label: readingLabel(choice),
    // The badge describes this margin entry's result. Other readings live behind `…`
    // and must not make a thread margin entry appear to open more threadList than it does.
    count: faceCount,
  };
}

export function readingFace(choice                                  ) {
  return (
    (choice?.items.length === 1 && choice.items[0].workflowFace) ||
    (choice && KINDS[choice.kind]) ||
    KINDS.action
  );
}

export function readingState(choice                                  ) {
  return (
    (choice?.items ?? [])
      .map((item) => item.state ?? item.workflowFace?.state ?? "idle")
      .sort(
        (left, right) =>
          contributionEntryStateRank(left) - contributionEntryStateRank(right),
      )[0] ?? "idle"
  );
}

export const readingBehavior = (face          ) =>
  face.indication ? "status" : "disclosure";

// Each member already carries the record leading its thread. An aggregate keeps a
// concrete question ahead of a resend; it never re-derives that record from turns or
// workflow stages.
const userAttention = (items                           ) => {
  let first = null;
  for (const item of items) {
    const attention = item.userAttention;
    if (!attention) continue;
    if (attention.reason === "question") return attention;
    first ??= attention;
  }
  return first;
};
// Whether a reading waits on the user: on a question of the page's, or in a thread.
export const awaitingUser = (items                           ) =>
  items.some((item) => item.kind === "question" || Boolean(item.userAttention));
// Agent messages the user has not taken in, across every thread a reading
// carries: each Thread's canonical `unread`, summed rather than re-derived.
export const unreadIn = (items                           ) =>
  items.reduce((sum, item) => sum + (item.unread ?? 0), 0);
// Whether any unread thread a reading carries also waits on the user: kept per item
// so a read thread that waits on the user, beside an unread one on the same target that
// doesn't, leaves the unread dot blue, matching the icon.
export const unreadUserTurn = (items                           ) =>
  items.some((item) => (item.unread ?? 0) > 0 && Boolean(item.userAttention));
// Whether a reading carries an unsent draft the user put away: a standalone draft, or
// a thread holding a reply or rewrite draft (records/draft-editors.js, `putAwayDraftsAtom`).
export const hasDrafts = (items                           ) =>
  items.some((item) => item.kind === "draft" || Boolean(item.drafted));

const withDraft = (line              , draft         )               => {
  if (!draft) return line;
  const mark = leafSays("Draft");
  return line ? Object.freeze([...runOf(line), " · ", mark]) : mark;
};

// What a thread's margin item and its Page Map row carry of it beside its name and
// place, from the one reading of the thread's state (`threadLeading`, `threadWords`)
// that Threads paints as its status: whose turn it is; the workflow its progress
// decoration paints while the thread waits on the agent, saying that workflow's word
// (`workflowWord`); and its line, the thread's word wherever no such receipt says it,
// else in the margin how many of its messages the user has not read, which the row's dot
// says, with Draft appended while a reply or edit the user put away waits. A stalled
// receipt, or one waiting on a dialog in the agent's window, paints no progress
// (`progressFace`), so the line says its word.
export function threadMarks(thread              , agent        , hasDraft         ) {
  const leading = threadLeading(thread, agent);
  const isUserTurn = leading?.turn === "user";
  const receipt = leading?.turn === "agent" ? leading.workflow : null;
  const unread = thread.unread.length;
  // The thread's word, said by whoever says it, with its On it's age (`threadWords`).
  const word =
    !receipt || receipt.state === "stalled" || receipt.reason !== null
      ? threadWords(thread, agent)
      : null;
  return {
    userAttention: isUserTurn
      ? {
          word: leading.word,
          reason: thread.leading?.source.kind === "update" ? "resend" : "question",
        }
      : null,
    unread,
    context: withDraft(
      word || (unread ? leafSays(`${unread} unread`) : null),
      hasDraft,
    ),
    mapContext: withDraft(word, hasDraft),
    workflowReceipt: receipt,
  };
}

// A reading of one item says that item's own line, as a thread's says its word or its
// unread count, plus Draft while a reply or edit the user put away waits
// (`threadMarks`); an aggregate says the turn it owes the user, else what its threads
// hold unread, plus Draft while any thread holds such a draft. Each line is said by whoever
// says it (base/voice.js).
export function readingContext(choice                                  ) {
  const items = choice?.items ?? [];
  const attention = userAttention(items);
  if (attention) return withDraft(attention.word, hasDrafts(items));
  if (items.length === 1) return items[0].context ?? null;
  const unread = unreadIn(items);
  return withDraft(unread ? leafSays(`${unread} unread`) : null, hasDrafts(items));
}

// The line a reading's name says too: a thread's, which is its word or what it holds
// unread plus Draft while a reply or edit the user put away waits (`threadMarks`), and an
// aggregate's turn, unread count, or Draft. Another reading's line, such as a change's
// offer, is said by its control.
export const spokenContext = (choice                                  ) => {
  const items = choice?.items ?? [];
  return choice?.kind === "comment" || awaitingUser(items) || unreadIn(items)
    ? wordsText(readingContext(choice) ?? "") || null
    : null;
};

function kindsIn(
  entry             ,
  { markerOnly = false }                           = {},
) {
  const counts = new Map              ();
  for (const item of entry.items) {
    if (!markerOnly || (item.marker !== false && !item.markOutlet))
      counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
  }
  return [...counts].map(([kind, count]) => ({ kind, count, ...KINDS[kind] }));
}

const readingItem =                  (entry              , choice               ) =>
  Object.freeze({
    kind: "reading",
    key: `reading:${readingKey(entry, choice)}`,
    entry,
    choice,
  });

function optionItems                 (
  entry              ,
  primary                   ,
  focusedOffer           = null,
)


    {
  if (focusedOffer) {
    return focusedOffer.reading.entries
      .filter((record) => record.visible)
      .map((record) => contributionItem(focusedOffer, record, entry.workflowCarrier));
  }
  return [
    ...entry.controls.slice(primary ? 1 : 0),
    ...secondaryReadings(entry, primary).map((choice) => readingItem(entry, choice)),
    ...entry.afterControls,
  ];
}

function optionGroupProjection                 (
  entry              ,
  primary                   ,
  optionsOpen         ,
  focusedOffer           = null,
  forcedInlineKey                = null,
  folded          = false,
) {
  const items = optionItems(entry, primary, focusedOffer);
  // Peers may use the whole cluster budget only when no margin entry stands outside this
  // group. Reaction mode is the common case: it has neither a primary nor a reading
  // marker, so its six declared choices fit exactly. A reading-only target keeps its
  // marker visible, and that margin entry counts just as a contributed primary would.
  const peerCapacity = Math.max(
    0,
    EXPANDED_MARGIN_ENTRY_BUDGET -
      (!focusedOffer && (primary || railChoices(entry).length) ? 1 : 0),
  );
  const needsSpill = items.length > peerCapacity;
  // The spill route consumes the last visible margin entry; it does not increase the
  // cluster beyond its budget. A fully expanded cluster is therefore either one
  // primary plus five peers, or one primary plus four peers plus the Page Map route.
  const visibleCapacity = needsSpill ? peerCapacity - 1 : peerCapacity;
  const hidden = Math.max(0, items.length - visibleCapacity);
  const direct = items.slice(0, visibleCapacity);
  const forcedThread =
    forcedInlineKey === entry.key
      ? items.find((item) => item.kind === "reading" && item.choice.kind === "comment")
      : null;
  // An open thread card keeps its owning Thread control on the page edge. When the
  // ordinary order would put it beyond the six-control budget, spill the last unrelated
  // peer in its place; the Page Map still retains every action in canonical order.
  if (forcedThread && direct.length && !direct.includes(forcedThread))
    direct[direct.length - 1] = forcedThread;
  const firstSpilled = items.find((item) => !direct.includes(item));
  return Object.freeze({
    entry,
    entryKey: entry.key,
    label: `${entryEngaged(entry) || folded ? "Actions" : "More options"} for ${spokenSubject(inlineText(entry.title))}`,
    hidden: !optionsOpen || direct.length === 0,
    items: Object.freeze(items),
    spill: needsSpill
      ? Object.freeze({
          count: hidden,
          first: firstSpilled,
          label: `Show ${hidden} more in Page Map`,
        })
      : null,
    visible: Object.freeze(direct),
  });
}

export const focusedOfferOf =                  (
  entry              ,
  expandedKey                           ,
  expandedOwner                           ,
) =>
  expandedKey === entry.key && expandedOwner
    ? (entry.offers.find((offered) => offered.key === expandedOwner) ?? null)
    : null;

// Whether a cluster may stand folded: its resting face is a contributed primary and one
// more control, a peer or More, and nothing else, so folding it trades exactly one of
// them for the toggle. A cluster that shows a reading or a notice, or is engaged, keeps
// its face, since what it shows there is what the user returns to.
export function canFold                 (
  entry              ,
  { expandedKey = null, expandedOwner = null }                    = {},
) {
  if (focusedOfferOf(entry, expandedKey, expandedOwner)) return false;
  const primary = choosePrimary(entry);
  return (
    Boolean(primary) &&
    secondaryCount(entry, primary) > 0 &&
    railChoices(entry).length === 0 &&
    noticeItems(entry).length === 0 &&
    !entryEngaged(entry)
  );
}

export function clusterProjection                 (
  entry              ,
  {
    expandedKey = null,
    expandedOwner = null,
    forcedInlineKey = null,
    folded = false,
  }                    = {},
) {
  const focusedOffer = focusedOfferOf(entry, expandedKey, expandedOwner);
  const primary = focusedOffer ? null : choosePrimary(entry);
  const folds = folded && canFold(entry, { expandedKey, expandedOwner });
  // Folded, the primary stands among the options, first, behind the toggle.
  const shown = folds ? null : primary;
  const subject = spokenSubject(inlineText(entry.title));
  const secondaries = focusedOffer
    ? focusedOffer.reading.entries.filter((record) => record.visible).length
    : secondaryCount(entry, primary);
  const hasOptions =
    folds || secondaries > (focusedOffer ? 0 : RESTING_MARGIN_ENTRY_BUDGET - 1);
  const optionsOpen =
    secondaries > 0 &&
    (!hasOptions || expandedKey === entry.key || entryEngaged(entry));
  // A contribution that declares no kind is an action, as a reading with none is.
  const kind = folds && primary ? (primary.offered.reading.kind ?? "action") : null;
  return Object.freeze({
    primary,
    hasOptions,
    optionsOpen,
    folded: folds,
    options: optionGroupProjection(
      entry,
      shown,
      optionsOpen,
      focusedOffer,
      forcedInlineKey,
      folds,
    ),
    direct: Object.freeze([...(shown ? [shown] : []), ...noticeItems(entry)]),
    entry,
    kind: "page",
    label: `Page actions for ${subject}`,
    toggle: kind ? KINDS[kind] : TOGGLE,
    moreLabel: kind
      ? `${KINDS[kind].label}, ${subject}`
      : `More options for ${subject}`,
    offers: entry.offers,
    hasPrimary: Boolean(shown),
    state: entryState(entry),
    target: entry.targetId || entry.key,
  });
}

// Inputs are captured by the browser adapter. DOM targets, registrations, and activation
// callbacks stay there; an entry owns only values.
export function marginRow                 (
  group                ,
)                         {
  const represented = group.items.some(
    (item) => item.marker === false && item.kind === "question",
  );
  let items = group.items
    .filter((item) => !represented || item.marker === false || item.kind !== "question")
    .sort(
      (left, right) =>
        KINDS[left.kind].priority - KINDS[right.kind].priority ||
        (left.kind === "comment" ? 0 : left.id.localeCompare(right.id)),
    );
  const direct = group.offers.filter(
    (offered) => offered.reading.side === "before" || offered.reading.hasReadings,
  );
  const after = group.offers
    .filter(
      (offered) => offered.reading.side === "after" && !offered.reading.hasReadings,
    )
    .sort(compareContributions);
  const directRecords = visibleRecords(direct).sort(compareContributionEntryRecords);
  const primary = directRecords[0];
  const receipt = group.workflowReceipt;
  const workflowCarrier =
    primary && receipt
      ? Object.freeze({
          key: primary.record.key,
          owner: primary.record.owner,
          receipt,
        })
      : null;
  const controlsFrom = (records                                       ) =>
    records.map(({ offered, record }) =>
      contributionItem(offered, record, workflowCarrier),
    );
  const controls = Object.freeze(controlsFrom(directRecords));
  const afterControls = Object.freeze(
    after.flatMap((offered) =>
      controlsFrom(visibleRecords([offered]).sort(compareContributionEntryRecords)),
    ),
  );
  if (workflowCarrier)
    items = items.filter((item) => !(item.workflowFace && item.carriesWorkflow));
  return Object.freeze({
    ...group,
    items: Object.freeze(items),
    controls,
    afterControls,
    choices: deriveReadingChoices(items),
    state: deriveEntryState({ offers: group.offers, items }),
    hasMarginHost:
      controls.length > 0 ||
      afterControls.length > 0 ||
      items.some((item) => item.marker !== false && !item.markOutlet),
    workflowCarrier,
  });
}
