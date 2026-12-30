/* The page edge and Page Map derive their choices from captured values, before any
   control exists. These cases intentionally import without the DOM test preload. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  KINDS,
  contributionEntry,
  countedKind,
  normalizeContributionReading,
  pluralKind,
} from "../../browser/runtime/base/contribution-model.js";
import {
  canFold,
  clusterProjection,
  marginRow,
  railOnlyRow,
  readingChoices,
  readingContext,
  secondaryCount,
  threadMarks,
  choosePrimary,
  entryHasMarginHost,
  awaitingUser,
  hasDrafts,
} from "../../browser/runtime/features/margin-model.js";
import { marginMapGroups } from "../../browser/runtime/features/margin-map-model.js";

const control = (key, options = {}) =>
  contributionEntry({ key, glyph: "+", label: key, ...options });
const offer = (key, entries, options = {}) => {
  const { readings, ...reading } = normalizeContributionReading(
    { entries, ...options },
    key,
  );
  return Object.freeze({
    key,
    reading: Object.freeze({ ...reading, hasReadings: readings.length > 0 }),
  });
};
const group = (options = {}) => ({
  key: "target",
  targetId: "target",
  title: "Decision",
  searchText: "Author's context",
  offers: [],
  items: [],
  workflowReceipt: null,
  ...options,
});
const inventory = (options) => marginRow(group(options));
const marker = (id, kind, options = {}) => ({
  id,
  kind,
  text: id,
  ...options,
});
const map = (entries) =>
  marginMapGroups(
    entries,
    (item) => KINDS[item.kind],
    new Map(entries.map((entry) => [entry.key, entry.searchText])),
  );
const choiceNames = (items) =>
  items.map(
    (item) =>
      item.record?.key ??
      (item.choice.kind === "comment" ? "threadList" : item.choice.items[0].id),
  );

test("one peer stays directly usable; two peers earn More", () => {
  const entryFor = (entries) => inventory({ offers: [offer("widget", entries)] });
  const two = clusterProjection(
    entryFor([control("save", { rank: "complete" }), control("cancel")]),
  );
  assert.equal(two.primary.record.key, "save");
  assert.equal(two.hasOptions, false);
  assert.equal(two.options.hidden, false);
  assert.deepEqual(choiceNames(two.options.visible), ["cancel"]);

  const threeEntry = entryFor([
    control("save", { rank: "complete" }),
    control("cancel"),
    control("details"),
  ]);
  const closed = clusterProjection(threeEntry);
  assert.equal(closed.hasOptions, true);
  assert.equal(closed.options.hidden, true);
  const open = clusterProjection(threeEntry, { expandedKey: threeEntry.key });
  assert.equal(open.options.hidden, false);
  assert.deepEqual(choiceNames(open.options.visible), ["cancel", "details"]);
});

test("a folded cluster stands as its toggle and opens to every control", () => {
  const entry = inventory({
    offers: [
      offer("widget", [control("accept", { rank: "complete" }), control("reject")], {
        kind: "change",
      }),
    ],
  });
  assert.equal(canFold(entry), true);
  const folded = clusterProjection(entry, { folded: true });
  assert.equal(folded.folded, true);
  assert.equal(folded.hasOptions, true);
  assert.equal(folded.hasPrimary, false);
  assert.deepEqual(folded.direct, []);
  assert.equal(folded.options.hidden, true);
  // Its toggle wears the face of the kind its contribution declares, and says it.
  assert.equal(folded.toggle, KINDS.change);
  assert.equal(folded.moreLabel, "Change, Decision");
  // Opened, the primary leads its options.
  const open = clusterProjection(entry, { folded: true, expandedKey: entry.key });
  assert.equal(open.options.hidden, false);
  assert.deepEqual(choiceNames(open.options.visible), ["accept", "reject"]);
  // Placement's fold is only a request: unfolded, the face is the pair.
  const whole = clusterProjection(entry);
  assert.equal(whole.folded, false);
  assert.deepEqual(whole.toggle, { action: "more", label: "More options" });
  assert.equal(whole.primary.record.key, "accept");
  assert.deepEqual(choiceNames(whole.options.visible), ["reject"]);
});

test("a folded contribution with no kind is an action, and an unknown kind refused", () => {
  const plain = inventory({
    offers: [offer("widget", [control("accept"), control("reject")])],
  });
  assert.equal(clusterProjection(plain, { folded: true }).toggle.symbol, "dot");
  assert.throws(
    () => offer("widget", [control("accept")], { kind: "suggestion" }),
    /Unknown contribution kind "suggestion"/,
  );
});

test("a cluster whose face is one control, a reading, or engaged does not fold", () => {
  const lone = inventory({ offers: [offer("widget", [control("edit")])] });
  assert.equal(canFold(lone), false);
  assert.equal(clusterProjection(lone, { folded: true }).folded, false);
  const read = inventory({
    offers: [offer("widget", [control("accept"), control("reject")])],
    items: [marker("thread", "comment")],
  });
  assert.equal(canFold(read), false);
  const busy = inventory({
    offers: [
      offer("widget", [control("accept"), control("reject")], { state: "busy" }),
    ],
  });
  assert.equal(canFold(busy), false);
});

test("interaction urgency outranks completion; completion leads equal-state peers", () => {
  const entryFor = (state) =>
    inventory({
      offers: [
        offer("finish", [control("save", { rank: "complete" })]),
        offer("retry", [control("retry")], { state }),
        offer("other", [control("details")]),
      ],
    });
  const idle = clusterProjection(entryFor("idle"));
  assert.equal(idle.primary.record.key, "save");
  assert.equal(idle.options.hidden, true);
  for (const state of ["engaged", "busy", "failed"]) {
    const active = clusterProjection(entryFor(state));
    assert.equal(active.primary.record.key, "retry", state);
    assert.equal(active.options.hidden, false, state);
    assert.equal(active.state, state);
  }
  const competing = clusterProjection(
    inventory({
      offers: [
        offer("busy", [control("save", { rank: "complete" })], { state: "busy" }),
        offer("failed", [control("retry")], { state: "failed" }),
      ],
    }),
  );
  assert.equal(competing.primary.record.key, "retry");
});

test("threads aggregate into one control and retain captured thread order", () => {
  const entry = inventory({
    items: [
      marker("z-newest", "comment"),
      marker("item", "question"),
      marker("a-older", "comment"),
      marker("revision", "change"),
    ],
  });
  const choices = readingChoices(entry);
  assert.deepEqual(
    choices.map((choice) => choice.kind),
    ["change", "comment", "question"],
  );
  assert.deepEqual(
    choices[1].items.map((item) => item.id),
    ["z-newest", "a-older"],
  );
  const cluster = clusterProjection(entry, { expandedKey: entry.key });
  assert.deepEqual(choiceNames(cluster.options.visible), ["threadList", "item"]);
});

test("an open thread stays reachable while Page Map retains every action in order", () => {
  const entry = inventory({
    offers: [
      offer("widget", [
        control("save", { rank: "complete" }),
        ...["a", "b", "c", "d", "e", "f"].map((key) => control(key)),
      ]),
    ],
    items: [marker("thread", "comment")],
  });
  const forced = clusterProjection(entry, {
    expandedKey: entry.key,
    forcedInlineKey: entry.key,
  });
  assert.ok(choiceNames(forced.options.visible).includes("threadList"));
  const [pageMap] = map([entry]);
  assert.deepEqual(
    pageMap.actions.map((action) => action.record?.key ?? action.item.id),
    ["thread", "save", "a", "b", "c", "d", "e", "f"],
  );
});

test("thread aggregation preserves canonical user attention and question precedence", () => {
  const recovery = marker("recovery", "comment", {
    userAttention: {
      word: { text: "Send it again", voice: "leaf" },
      reason: "resend",
    },
  });
  const item = marker("question", "comment", {
    userAttention: {
      word: { text: "Your turn", voice: "agent" },
      reason: "question",
    },
  });
  assert.equal(awaitingUser([recovery]), true);
  // A question of the page's waits on the user as a thread's does.
  assert.equal(awaitingUser([{ kind: "question" }]), true);
  assert.equal(readingContext({ items: [recovery] }).text, "Send it again");
  assert.equal(readingContext({ items: [recovery, item] }).text, "Your turn");
});

test("a thread's margin entry and Page Map row say the word Threads gives it", () => {
  // The record the server names for a thread an open own task holds once the reply it
  // answered has settled, and for one an agent is working on. Threads says Still to do
  // and Working on their cards; the margin and Page Map say the same of them.
  const working = Object.freeze({
    id: "w",
    state: "running",
    reason: null,
    delivered: true,
  });
  const thread = (leading, { workflows = [], unread = 0 } = {}) => ({
    resolved: null,
    workflows,
    leading,
    unread: Array.from({ length: unread }, (_, index) => ({ message: `m${index}` })),
  });
  // A record of `kind` on `next_actor`, standing as `standing` says
  // (`server/records/work-status.ts`).
  const record = (kind, next_actor, standing = {}) => ({
    id: `${kind}:r`,
    source: { kind, id: "r" },
    next_actor,
    state: "waiting",
    reason: null,
    outcome: null,
    prompt: { text: kind === "task" ? "Rebuild the banner quieter" : null },
    ...standing,
  });
  // Each line with who says it, on the margin entry and the Page Map row.
  const said = (held) => {
    const item = marker("thread", "comment", threadMarks(held, "Claude", false));
    const [row] = map([inventory({ items: [item] })])[0].actions;
    return [readingContext({ items: [item] }), row.context].map((line) =>
      line ? [line.text, line.voice] : null,
    );
  };
  const both = (text, voice) => [
    [text, voice],
    [text, voice],
  ];
  assert.deepEqual(said(thread(record("task", "agent"))), both("Still to do", "agent"));
  assert.deepEqual(
    said(thread(record("task", "agent", { state: "running" }), { unread: 1 })),
    both("On it", "agent"),
  );
  // A thread whose workflow is under way carries it as its receipt, which says it in
  // the workflow's own words; its line is what else it holds.
  const busy = thread(record("update", "agent", { state: "running", workflow: "w" }), {
    workflows: [working],
    unread: 2,
  });
  assert.equal(threadMarks(busy, "Claude", false).workflowReceipt, working);
  // What it holds unread is Leaf's news, which the Page Map row's dot says.
  assert.deepEqual(said(busy), [["2 unread", "leaf"], null]);
  // A stalled workflow paints no progress, so the line says Threads' word for it, in
  // Leaf's voice, since Leaf observed it.
  const stopped = Object.freeze({
    id: "s",
    state: "stalled",
    reason: "stopped",
    delivered: true,
  });
  assert.deepEqual(
    said(
      thread(
        record("update", "agent", {
          state: "stalled",
          reason: "stopped",
          workflow: "s",
        }),
        {
          workflows: [stopped],
        },
      ),
    ),
    both("Stopped", "leaf"),
  );
  const userTurn = thread(record("message", "user"), { unread: 1 });
  assert.deepEqual(threadMarks(userTurn, "Claude", false).userAttention, {
    word: { text: "Your turn", voice: "agent" },
    reason: "question",
  });
  assert.deepEqual(said(userTurn), both("Your turn", "agent"));
  // An update handed back is the user's to send again, in Leaf's voice.
  const failed = Object.freeze({
    id: "f",
    subject: { kind: "thread", id: "th" },
    state: "waiting",
    reason: "delivery_failed",
    delivered: true,
  });
  const handedBack = thread(
    record("update", "user", {
      state: "waiting",
      reason: "delivery_failed",
      workflow: "f",
    }),
    { workflows: [failed] },
  );
  assert.deepEqual(threadMarks(handedBack, "Claude", false).userAttention, {
    word: { text: "Send it again", voice: "leaf" },
    reason: "resend",
  });
  // An unsent draft says Draft in Leaf's voice on its own, and appends " · Draft"
  // after any leading turn or unread word, both on one thread and in an aggregate.
  const quiet = thread(null);
  assert.deepEqual(
    [
      threadMarks(quiet, "Claude", true).context,
      threadMarks(quiet, "Claude", true).mapContext,
    ].map((line) => [line.text, line.voice]),
    both("Draft", "leaf"),
  );
  assert.deepEqual(threadMarks(userTurn, "Claude", true).context, [
    { text: "Your turn", voice: "agent" },
    " · ",
    { text: "Draft", voice: "leaf" },
  ]);
  assert.deepEqual(threadMarks(thread(null, { unread: 1 }), "Claude", true).context, [
    { text: "1 unread", voice: "leaf" },
    " · ",
    { text: "Draft", voice: "leaf" },
  ]);
  const settled = { ...quiet, resolved: { seq: 2 } };
  assert.deepEqual(threadMarks(settled, "Claude", true).context, [
    { text: "Resolved", voice: "leaf" },
    " · ",
    { text: "Draft", voice: "leaf" },
  ]);
  const plainItem = marker("t1", "comment", threadMarks(quiet, "Claude", false));
  const draftedItem = marker("t2", "comment", {
    ...threadMarks(quiet, "Claude", true),
    drafted: true,
  });
  const userTurnItem = marker("t3", "comment", {
    ...threadMarks(userTurn, "Claude", true),
    drafted: true,
  });
  const standaloneDraft = marker("d1", "draft");
  assert.equal(hasDrafts([plainItem]), false);
  assert.equal(hasDrafts([plainItem, draftedItem]), true);
  assert.equal(hasDrafts([standaloneDraft]), true);
  assert.equal(readingContext({ items: [standaloneDraft] }), null);
  assert.deepEqual(readingContext({ items: [plainItem, draftedItem] }), {
    text: "Draft",
    voice: "leaf",
  });
  assert.deepEqual(readingContext({ items: [userTurnItem] }), [
    { text: "Your turn", voice: "agent" },
    " · ",
    { text: "Draft", voice: "leaf" },
  ]);
  assert.deepEqual(
    readingContext({
      items: [marker("u", "comment", { unread: 1 }), draftedItem],
    }),
    [{ text: "1 unread", voice: "leaf" }, " · ", { text: "Draft", voice: "leaf" }],
  );
});

test("a widget's own question reading folds only Leaf's Waiting on me", () => {
  const generated = [
    marker("question:ask", "question"),
    marker("thread", "comment"),
    marker("draft:here", "draft"),
    marker("change", "change"),
  ];
  const ids = (reading) =>
    inventory({ items: [reading, ...generated] })
      .items.map((item) => item.id)
      .sort();
  const reading = { marker: false, owner: "widget" };
  assert.deepEqual(ids(marker("question-face", "question", reading)), [
    "change",
    "draft:here",
    "question-face",
    "thread",
  ]);
});

test("a workflow carrier suppresses only the reading it carries", () => {
  const workflowReceipt = Object.freeze({ id: "claim" });
  const items = [
    marker("declared", "change", { marker: false, owner: "widget" }),
    marker("receipt", "activity", {
      workflowFace: KINDS.activity,
      carriesWorkflow: true,
    }),
    marker("other-work", "activity", { workflowFace: KINDS.activity }),
    marker("thread", "comment"),
  ];
  const reviewReceipt = Object.freeze({ id: "review" });
  const entry = inventory({
    items,
    workflowReceipt,
    offers: [
      offer("widget", [
        control("apply"),
        control("review", { workflowReceipt: reviewReceipt }),
      ]),
    ],
  });
  assert.deepEqual(
    entry.items.map((item) => item.id),
    ["declared", "thread", "other-work"],
  );
  assert.deepEqual(entry.workflowCarrier, {
    key: "apply",
    owner: "widget",
    receipt: workflowReceipt,
  });
  assert.deepEqual(
    map([entry])[0].actions.map((action) => [
      action.record?.key ?? action.item.id,
      action.receipt,
    ]),
    [
      ["thread", undefined],
      ["other-work", undefined],
      ["apply", workflowReceipt],
      ["review", reviewReceipt],
    ],
  );
  // A control's own receipt returns when another control takes the primary seat, and
  // the margin's cluster, its focused options, and the Page Map all read it the same.
  const displaced = inventory({
    items,
    workflowReceipt,
    offers: [
      offer("widget", [
        control("apply", { workflowReceipt: reviewReceipt }),
        control("approve", { rank: "complete" }),
      ]),
    ],
  });
  const expected = { approve: workflowReceipt, apply: reviewReceipt };
  const receipts = (controls) =>
    Object.fromEntries(controls.map((item) => [item.record.key, item.receipt]));
  assert.deepEqual(receipts(displaced.controls), expected);
  assert.deepEqual(
    receipts(
      clusterProjection(displaced, { expandedKey: "target", expandedOwner: "widget" })
        .options.items,
    ),
    expected,
  );
  assert.deepEqual(
    receipts(map([displaced])[0].actions.filter((action) => action.kind === "control")),
    expected,
  );
  const withoutControl = inventory({ items, workflowReceipt });
  assert.equal(withoutControl.workflowCarrier, null);
  assert.ok(withoutControl.items.some((item) => item.id === "receipt"));
});

test("Page Map uses opaque coordinates without delimiter collisions", () => {
  const entries = [
    group({ key: "a:b", offers: [offer("c", [control("d")])] }),
    group({
      key: "a",
      offers: [offer("b:c", [control("d")]), offer("b", [control("c:d")])],
    }),
  ].map(marginRow);
  const groups = map(entries);
  const actions = groups.flatMap((group) => group.actions);
  assert.equal(new Set(actions.map((action) => action.key)).size, 3);
  assert.equal(new Set(actions.map((action) => action.id)).size, 3);
  assert.equal(groups[0].search, "decision d author's context");
  assert.ok(Object.isFrozen(groups[0].actions));
  assert.ok(Object.isFrozen(actions[0]));
});

test("long subjects stay visible and searchable with identifiable spoken routes, and unread threads by their count", () => {
  const unread = marker("discussion", "comment", {
    thread: {},
    context: { text: "1 unread", voice: "leaf" },
    mapContext: null,
  });
  assert.ok(map([inventory({ items: [unread] })])[0].search.includes("1 unread"));
  for (const text of [
    "An explanation with words to keep together. ".repeat(10),
    `Paragraph · ${"説明文𠮷".repeat(90)}`,
    `Link · https://example.com/${"long".repeat(90)}`,
  ]) {
    const entry = inventory({
      title: text,
      items: [marker("discussion", "comment", { text })],
    });
    const cluster = clusterProjection(entry);
    const mapped = map([entry])[0];
    assert.equal(entry.title, text);
    assert.equal(mapped.actions[0].visibleLabel, text);
    assert.ok(mapped.search.includes(text.toLocaleLowerCase()));
    for (const [label, prefix] of [
      [cluster.label, "Page actions for "],
      [cluster.moreLabel, "More options for "],
      [cluster.options.label, "More options for "],
      [mapped.actions[0].label, "Open thread: "],
    ]) {
      assert.ok(label.startsWith(prefix));
      const subject = label.slice(prefix.length);
      assert.ok(subject.replace(/…$/, "").length > 0);
      assert.ok(text.startsWith(subject.replace(/…$/, "")));
    }
  }
});

test("placement counts every secondary control beside the primary", () => {
  const entry = inventory({
    offers: [
      offer("direct", [control("primary"), control("peer")]),
      offer("after", [control("after-peer")], { side: "after" }),
    ],
    items: [marker("item", "question")],
  });
  assert.equal(secondaryCount(entry, choosePrimary(entry)), 3);
  assert.equal(entryHasMarginHost(entry), true);
  const after = inventory({
    offers: [offer("after", [control("peer")], { side: "after" })],
  });
  assert.equal(choosePrimary(after), null);
  assert.equal(secondaryCount(after, null), 1);
});

test("focused owner exposes only its complete declared controls", () => {
  const entry = inventory({
    offers: [
      offer("main", [control("primary")]),
      offer(
        "reaction",
        Array.from({ length: 6 }, (_, index) => control(String(index))),
        { side: "after" },
      ),
    ],
    items: [marker("thread", "comment")],
  });
  const focused = clusterProjection(entry, {
    expandedKey: entry.key,
    expandedOwner: "reaction",
  });
  assert.equal(focused.primary, null);
  assert.deepEqual(choiceNames(focused.options.visible), [
    "0",
    "1",
    "2",
    "3",
    "4",
    "5",
  ]);
  assert.equal(focused.options.spill, null);
  assert.equal(focused.options.hidden, false);
});

test("reading IDs belong to their contribution in both margin and Page Map", () => {
  const entry = inventory({
    items: [null, "first", "second"].map((owner) =>
      marker("same", "question", { owner }),
    ),
  });
  const choices = readingChoices(entry);
  assert.equal(new Set(choices.map((choice) => choice.key)).size, 3);
  const cluster = clusterProjection(entry, { expandedKey: entry.key });
  assert.deepEqual(
    new Set(
      [choices[0], ...cluster.options.items.map((item) => item.choice)].map(
        (choice) => choice.items[0].owner,
      ),
    ),
    new Set([null, "first", "second"]),
  );
  const actions = map([entry])[0].actions;
  assert.equal(new Set(actions.map((action) => action.key)).size, 3);
  assert.deepEqual(
    actions.map((action) => action.item.owner),
    [null, "first", "second"],
  );
});

test("contribution admission rejects missing and duplicate reading identities", () => {
  for (const readings of [[{}], [{ id: "" }], [{ id: "same" }, { id: "same" }]]) {
    assert.throws(
      () => normalizeContributionReading({ readings }, "owner"),
      /Contribution reading IDs must be nonempty and unique/,
    );
  }
});

test("contribution reading projections contain data while producers retain activation", () => {
  const activate = () => {};
  const declaration = { readings: [{ id: "reading", text: "Open details", activate }] };
  const reading = normalizeContributionReading(declaration, "owner");
  assert.deepEqual(reading.readings, [{ id: "reading", text: "Open details" }]);
  assert.equal(declaration.readings[0].activate, activate);
  assert.ok(Object.isFrozen(reading.readings[0]));
});

test("a contribution reading keeps only the fields a reading declares", () => {
  const declared = { id: "inbox", text: "Inbox", kind: "question" };
  const reading = normalizeContributionReading(
    {
      readings: [
        {
          ...declared,
          unread: 3,
          userAttention: { word: "Answer", reason: "question" },
          marker: true,
          thread: { id: "t1" },
        },
      ],
    },
    "owner",
  );
  assert.deepEqual(reading.readings, [declared]);
});

test("Page Map orders waiting questions ahead of ordinary threads on the same target", () => {
  const entry = inventory({
    items: [
      marker("fyi", "comment", { text: "FYI note" }),
      marker("ask", "comment", {
        text: "Question",
        userAttention: {
          word: { text: "Your turn", voice: "agent" },
          reason: "question",
        },
      }),
      marker("question:q", "question", { text: "Waiting on me" }),
    ],
  });
  // Margin keeps comment disclosures ahead of question markers so threads never fold
  // behind …
  assert.deepEqual(
    entry.items.map((item) => item.id),
    ["fyi", "ask", "question:q"],
  );
  // Page Map lists every item and puts actionable questions ahead of ordinary threads.
  const [group0] = map([entry]);
  assert.deepEqual(
    group0.actions.map((action) => action.item.id),
    ["ask", "question:q", "fyi"],
  );
  assert.deepEqual(
    group0.actions.map((action) => action.label),
    ["Open thread: Question", "Waiting on me: Decision", "Open thread: FYI note"],
  );
  assert.deepEqual(
    group0.actions.map((action) => action.symbol),
    ["comment", "inbox", "comment"],
  );
  assert.equal(KINDS["question"].symbol, "inbox");
});

test("contribution kinds pluralize and count without appending raw s suffixes", () => {
  assert.equal(pluralKind(KINDS["question"]), "Questions");
  assert.equal(pluralKind(KINDS.sent), "Queued updates");
  assert.equal(countedKind(KINDS.comment, 2), "2 threads");
  assert.equal(countedKind(KINDS.invalidated, 2), "2 rewritten");
  assert.equal(countedKind(KINDS["question"], 2), "2 questions");
  assert.equal(countedKind(KINDS.user, 2), "2 of my changes");
  assert.equal(countedKind(KINDS.activity, 3), "3 working");
  const reported = inventory({
    items: [marker("r1", "reported", { text: "API latency" })],
  });
  assert.equal(map([reported])[0].actions[0].label, "Show API latency");
});

test("railOnlyRow identifies status-only rows while preserving interactive pins", () => {
  // Status-only rows stay rail-only (even alongside a widget-owned ThreadMark thread).
  for (const kind of ["question", "sent", "delivery", "waiting", "activity"]) {
    assert.equal(
      railOnlyRow(
        inventory({ items: [marker("s", kind, { act: { kind: "reveal" } })] }),
      ),
      true,
      kind,
    );
  }
  assert.equal(
    railOnlyRow(
      inventory({
        items: [
          marker("question:q", "question", { act: { kind: "question", id: "q" } }),
          marker("t1", "comment", {
            act: { kind: "thread" },
            markOutlet: "outlet-1",
          }),
        ],
      }),
    ),
    true,
  );
  // Threads, drafts, changes, contributed controls, notices, and package readings pin.
  for (const kind of ["comment", "draft", "change"]) {
    assert.equal(
      railOnlyRow(
        inventory({ items: [marker("i", kind, { act: { kind: "thread" } })] }),
      ),
      false,
      kind,
    );
  }
  assert.equal(
    railOnlyRow(
      inventory({
        items: [marker("r", "question", { act: { kind: "reading" } })],
      }),
    ),
    false,
  );
  assert.equal(
    railOnlyRow(
      inventory({
        offers: [offer("sug", [control("accept")])],
        items: [
          marker("question:q", "question", { act: { kind: "question", id: "q" } }),
        ],
      }),
    ),
    false,
  );
});
