/**
 * Behavioral unit tests for pure domain folds under `server/records/`:
 * - `work-status.ts`: status helpers & `leading` tie-breaking
 * - `threads.ts`: `InForce`, undo/reopen/resolve/invalidated, `ClosureHistory`,
 *   `activeSummaries`, `progressCompletions`, `settle`, `idSubject`, `sampleEvents`,
 *   all-digit ID order preservation
 * - `projection.ts`: `translatedRanks` across revisions, numeric card/column ID order,
 *   `id="constructor"` safety, `onceAsked`, `replacedBindings`
 * - `questions.ts`: `discussedBy`, `heldBy`
 * - `tasks.ts`, `goals.ts`, `read-state.ts`, `workflows.ts`: `TaskReading`, `goalSteps`, `goalLeads`,
 *   `answerRef`, `ownTaskIds`, `WorkReading.viewing`
 * - `activity.ts`: `claimantTurn`, `takesInput`, `nudgeDue`, `sourceHandedOff`,
 *   `canonicalActivity`, `workLists`, `viewThreadLeading`, `progressEnds`, `goneElement`
 * - `facts.ts`: `widgetFacts` (`diffArrays` + `\x1c`–`\x1f` whitespace), `actionSummary`,
 *   `anchorContext`
 */
import { Option, Result } from "effect";
import { describe, expect, test } from "vitest";
import { foldedRecordValue } from "../../browser/runtime/shared/question";
import { isReactionChip, outletOf } from "../../browser/runtime/shared/thread-readings";
import {
  collection,
  ended,
  isTask,
  on,
  rowList,
  waitsOnStep,
} from "../../browser/runtime/shared/work-status";
import { parseRfc3339DateTime } from "../platform/rfc3339";
import { parseSourceDocument } from "../source/html";
import {
  askingIds,
  createSourceReading,
  groupTags,
  widgetGroups,
} from "../source/reading";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  type RegistryObject,
  stateDefinition,
} from "../source/registry";
import {
  revisionEvents,
  revisionLabels,
  stampedVersion,
  versionDescriptors,
  versionRevisions,
} from "../source/revisions";
import {
  type PresenceReading,
  AWAITING_USER,
  answerCommand,
  canonicalActivity,
  claimantTurn,
  goneElement,
  handoff,
  lined,
  nudgeDue,
  progressEnds,
  servedWorkflows,
  sessionPhase,
  sourceHandedOff,
  startHolds,
  takesInput,
  turnOpen,
  viewThreadLeading,
  workLists,
  workState,
} from "./activity";
import { admitEvents, createMemoryPageView } from "./admission";
import {
  type EventMap,
  type EventRecord,
  UNNAMED_AGENT,
  agentName,
  toEventRecord,
} from "./events";
import {
  actionSummary,
  anchorContext,
  anchoredElement,
  eventFacts,
  widgetFacts,
} from "./facts";
import {
  AuthoredOrders,
  foldedPositions,
  onceAsked,
  pageReading,
  replacedBindings,
  stateProjection,
  threadMarkupReading,
  translatedRanks,
} from "./projection";
import { discussedBy, heldBy, threadQuestionReadings } from "./questions";
import {
  type WorkRecord,
  answered,
  eventReference,
  isOpen,
  leading,
  strength,
} from "./work-status";
import { goalLeads, goalSteps } from "./goals";
import { unreadContent } from "./read-state";
import { TaskReading, answerRef, ownTaskIds } from "./tasks";
import { WorkReading, pageWork } from "./workflows";
import {
  InForce,
  UndoReading,
  activeSummaries,
  buildThreads,
  idSubject,
  progressCompletions,
  sampleEvents,
  settle,
  threadNames,
  threadStructure,
} from "./threads";

const NOW = "2026-12-24T12:00:00.000+00:00";

const ev = (record: Record<string, unknown>): EventRecord =>
  toEventRecord({ attention: false, ...record });

const BOARD_AND_DRAFT_REG: ComposedRegistry = {
  ...EMPTY_COMPOSED_REGISTRY,
  "lf-board": {
    content: "members",
    attributes: { type: "object", properties: { id: { type: "string" } } },
    verbs: {
      move: { unit: "unit", record: { kind: "position", within: "lf-column" } },
    },
  },
  "lf-column": {
    owners: ["lf-board"],
    content: "members",
    attributes: { type: "object", properties: { id: { type: "string" } } },
  },
  "lf-card": {
    owners: ["lf-column"],
    content: "prose",
    attributes: {
      type: "object",
      properties: { id: { type: "string" }, label: { type: "string" } },
    },
  },
  "lf-draft": {
    content: "markdown",
    attributes: {
      type: "object",
      properties: { id: { type: "string" }, label: { type: "string" } },
    },
    verbs: {
      edit: {
        unit: "widget",
        record: { kind: "body" },
        detail: {
          type: "object",
          properties: { value: { type: "string" } },
          required: ["value"],
          additionalProperties: false,
        },
      },
    },
  },
  "lf-options": {
    content: "members",
    attributes: { type: "object", properties: { id: { type: "string" } } },
    question: "choose",
    verbs: {
      choose: {
        unit: "widget",
        record: { kind: "attribute", attr: "selected" },
        detail: {
          type: "object",
          properties: { value: { type: "array", items: { type: "string" } } },
          required: ["value"],
          additionalProperties: false,
        },
      },
    },
  },
  "lf-option": {
    owners: ["lf-options"],
    content: "prose",
    attributes: {
      type: "object",
      properties: { id: { type: "string" }, label: { type: "string" } },
    },
  },
};

describe("standing & events helpers", () => {
  test("agentName, standing states, strength, leading, and collection", () => {
    expect(agentName({ author: "user" })).toBeNull();
    expect(agentName({ author: "agent" })).toBe(UNNAMED_AGENT);
    expect(agentName({ author: "agent", agent: "Codex" })).toBe("Codex");

    const q = {
      id: "widget:q1",
      source: { kind: "widget", id: "q1" },
      thread: null,
      message: null,
      prompt: { text: "Pick?", target: "q1" },
      answer: null,
      end: null,
      ...on("user"),
    };
    const t = {
      id: "t1",
      source: { kind: "task", id: "t1", subject: { kind: "page" as const } },
      thread: null,
      message: null,
      prompt: { text: "Do thing", target: null },
      answer: null,
      end: null,
      ...on("agent"),
      state: "running" as const,
      seq: 2,
    };
    const doneQ = { ...q, id: "widget:q2", ...ended("done") };
    expect(isOpen(q)).toBe(true);
    expect(isOpen(doneQ)).toBe(false);
    expect(answered(doneQ)).toBe(true);
    expect(isTask(t)).toBe(true);
    expect(isTask(q)).toBe(false);
    expect(strength(t)).toEqual([4, 0]);
    expect(leading([t, q, doneQ])?.id).toBe("widget:q1");
    expect(leading([doneQ])).toBeNull();

    const col = collection([q, t, doneQ]);
    expect(col.all).toHaveLength(3);
    expect(col.user.map((r) => r.id)).toEqual(["widget:q1"]);
    expect(col.unanswered.map((r) => r.id)).toEqual(["widget:q1", "t1"]);
    const rawReply = {
      id: "e1",
      kind: "reply",
      seq: 5,
      ts: NOW,
      author: "agent",
      extra: 1,
    };
    expect(eventReference(rawReply)).toEqual({
      id: "e1",
      kind: "reply",
      seq: 5,
      ts: NOW,
      author: "agent",
    });
  });
});

describe("threads: summaries, progress completions, settle, outlets, sampleEvents, numeric ID order", () => {
  test("overlapping activeSummaries select non-overlapping newest winners", () => {
    const events: Array<EventRecord> = [
      ev({
        kind: "comment",
        id: "m1",
        seq: 1,
        ts: NOW,
        author: "user",
        revision: 1,
        text: "One",
      }),
      ev({
        kind: "reply",
        id: "m2",
        seq: 2,
        ts: NOW,
        author: "agent",
        parent: "m1",
        revision: 1,
        text: "Two",
      }),
      ev({
        kind: "reply",
        id: "m3",
        seq: 3,
        ts: NOW,
        author: "user",
        parent: "m1",
        revision: 1,
        text: "Three",
      }),
      ev({
        kind: "reply",
        id: "m4",
        seq: 4,
        ts: NOW,
        author: "agent",
        parent: "m1",
        revision: 1,
        text: "Four",
      }),
      ev({
        kind: "summary",
        id: "s1",
        seq: 5,
        ts: NOW,
        author: "agent",
        thread: "m1",
        from: "m1",
        through: "m2",
        text: "Old 1-2",
        agent: "A",
        session: "s",
      }),
      ev({
        kind: "summary",
        id: "s2",
        seq: 6,
        ts: NOW,
        author: "agent",
        thread: "m1",
        from: "m2",
        through: "m3",
        text: "New 2-3",
        agent: "A",
        session: "s",
      }),
      ev({
        kind: "summary",
        id: "s3",
        seq: 7,
        ts: NOW,
        author: "agent",
        thread: "m1",
        from: "m4",
        through: "m4",
        text: "Just 4",
        agent: "A",
        session: "s",
      }),
    ];
    const threads = buildThreads(events, { within: new Map() });
    const sums = activeSummaries(events, threads).get("m1")!;
    expect(sums.map((s) => s.id)).toEqual(["s2", "s3"]);
  });

  test("the user's reply reads what came before it, and their edit reads nothing", () => {
    const thread = [
      { id: "c1", kind: "comment", author: "user", text: "Which first?" },
      { id: "a1", kind: "reply", author: "agent", parent: "c1", text: "The mounts." },
      { id: "r1", kind: "reply", author: "user", parent: "a1", text: "Thanks." },
      { id: "a2", kind: "reply", author: "agent", parent: "r1", text: "Done." },
    ];
    const unread = (log: ReadonlyArray<Record<string, unknown>>) => {
      const events = log.map((record, at) =>
        ev({ seq: at + 1, revision: 1, ...record }),
      );
      const structure = threadStructure(events);
      const threads = buildThreads(events, { within: new Map() }, structure);
      const reading = threadMarkupReading(events, EMPTY_COMPOSED_REGISTRY, structure);
      return Object.fromEntries(unreadContent(events, threads, reading).get("c1")!);
    };
    expect(unread(thread)).toEqual({ a2: "a2" });
    const edit = { kind: "edit", author: "user", base: "r1", text: "Thank you." };
    expect(unread([...thread, { ...edit, id: "e1", message: "r1" }])).toEqual({
      a2: "a2",
    });
    const resolve = { id: "s1", kind: "resolve", author: "user", thread: "c1" };
    expect(unread([...thread, resolve])).toEqual({});
  });

  test("preserves exact log insertion order for all-digit 8-hex thread IDs", () => {
    const events: Array<EventRecord> = [
      ev({
        kind: "comment",
        id: "abcdef01",
        seq: 1,
        ts: NOW,
        author: "user",
        revision: 1,
        text: "First hex",
      }),
      ev({
        kind: "comment",
        id: "12345678",
        seq: 2,
        ts: NOW,
        author: "user",
        revision: 1,
        text: "All digits",
      }),
      ev({
        kind: "comment",
        id: "00000001",
        seq: 3,
        ts: NOW,
        author: "user",
        revision: 1,
        text: "Zero-padded",
      }),
      ev({
        kind: "comment",
        id: "9",
        seq: 4,
        ts: NOW,
        author: "user",
        revision: 1,
        text: "Single digit",
      }),
    ];
    const threads = buildThreads(events, { within: new Map() });
    expect([...threads.keys()]).toEqual(["abcdef01", "12345678", "00000001", "9"]);
    expect([...threadNames(events).keys()]).toEqual([
      "abcdef01",
      "12345678",
      "00000001",
      "9",
    ]);
  });

  test("progressCompletions, settle, outletOf, idSubject, sampleEvents", () => {
    const events: Array<EventRecord> = [
      ev({
        kind: "comment",
        id: "c1",
        seq: 1,
        ts: NOW,
        author: "user",
        revision: 1,
        text: "Help",
        holds: "w1",
        anchor: { element: "w1" },
      }),
      ev({
        kind: "reply",
        id: "p1",
        seq: 2,
        ts: NOW,
        author: "agent",
        parent: "c1",
        revision: 1,
        text: "Checking...",
        progress: true,
      }),
      ev({
        kind: "reply",
        id: "a1",
        seq: 3,
        ts: NOW,
        author: "agent",
        parent: "c1",
        responds: "c1",
        revision: 1,
        text: "Fixed!",
      }),
    ];
    const threads = buildThreads(events, { within: new Map() });
    const t = threads.get("c1")!;
    expect(progressCompletions(t).get("p1")?.id).toBe("a1");
    expect(settle(t).waiting).toHaveLength(0);
    expect(outletOf({ anchor: t.anchor, about: t.root.about })).toBe("w1");
    expect(idSubject(events, new Set(["w1"]), new Map(), new Map(), "c1")).toEqual({
      kind: "thread",
      id: "c1",
    });
    const sampleDoc = parseSourceDocument(`<main><div id="w1">Widget</div></main>`);
    expect(
      sampleEvents(sampleDoc, events, new Set(["c1"])).map((e) => e["id"]),
    ).toEqual(["c1", "p1", "a1"]);
  });

  test("shared cross-runtime predicates: isReactionChip, outletOf, foldedRecordValue", () => {
    expect(isReactionChip({ kind: "comment", author: "user", emoji: "👍" })).toBe(
      false,
    );
    expect(isReactionChip({ kind: "reply", author: "agent", emoji: "👍" })).toBe(false);
    expect(outletOf({ anchor: { element: "w1" }, about: "design" })).toBeNull();
    const shown = { excerpt: "Pressed at (1, 2) of 3 × 4 on revision 1" };
    expect(outletOf({ anchor: { element: "w1", shown }, about: null })).toBe("w1");
    expect(
      outletOf({ anchor: { element: "w1", quote: "hi" }, about: null }),
    ).toBeNull();
    expect(foldedRecordValue({ value: ["b", "a"] }, { kind: "attribute" })).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("a comment the agent posted a progress line under", () => {
  const said = (
    kind: string,
    id: string,
    seq: number,
    author: string,
    rest: Record<string, unknown>,
  ) => ev({ kind, id, seq, ts: NOW, author, revision: 1, ...rest });
  const comment = said("comment", "c1", 1, "user", {
    text: "Which one?",
    attention: true,
  });
  const line = said("reply", "p1", 2, "agent", {
    parent: "c1",
    text: "Looking",
    progress: true,
    session: "s1",
    turn: "t1",
  });
  const undo = said("undo", "u1", 9, "user", { undoes: "c1" });
  const present: PresenceReading = {
    session_alive: true,
    listening: false,
    turn_takes_input: true,
    input_wakes: false,
    claim_session: "s1",
    claimed_at: "2026-12-24T11:00:00.000+00:00",
    session_began: "2026-12-24T11:00:00.000+00:00",
    turn: "t1",
    turn_opened: "2026-12-24T11:55:00.000+00:00",
    turn_closed: null,
    handoff: {},
    unanswered_wake: null,
    live_turn: { state: "busy", since: "2026-12-24T11:58:00.000+00:00" },
    cursor: 10,
  };
  const source = createSourceReading(
    parseSourceDocument("<main><p>Words</p></main>"),
    BOARD_AND_DRAFT_REG,
  );
  const pickup = said("delivery", "k1", 1.5, "page", {
    phase: "opened",
    events: ["c1"],
    session: "s1",
    turn: "t1",
  });
  const messages = (events: ReadonlyArray<EventRecord>) =>
    buildThreads(events, { within: new Map() })
      .get("c1")
      ?.msgs.map((message) => [message.id, message.withdrawn !== undefined]);

  test("taken back, the line doesn't hold the thread, and leaves the agent no work there", () => {
    expect(messages([comment, line])).toEqual([
      ["c1", false],
      ["p1", false],
    ]);
    expect(messages([comment, line, undo])).toBeUndefined();

    const work = (events: ReadonlyArray<EventRecord>) =>
      workState("/tmp/p", events, source, 1, present, NOW);
    expect(work([comment, pickup, line]).answers.map((item) => item.input)).toEqual([
      "c1",
    ]);
    const after = work([comment, pickup, line, undo]);
    expect(after.answers).toEqual([]);
    expect(after.workflows).toEqual([]);
  });

  test("an update under the line waits on a dialog the claimant's terminal shows", () => {
    const standing = (state: "busy" | "awaiting_user") =>
      workState(
        "/tmp/p",
        [comment, pickup, line],
        source,
        1,
        { ...present, live_turn: { ...present.live_turn!, state } },
        NOW,
      ).workflows.map((item) => [item.state, item.reason]);
    expect(standing("busy")).toEqual([["running", null]]);
    expect(standing("awaiting_user")).toEqual([["running", "awaiting_user"]]);
  });

  const task = said("task", "k1", 2, "agent", {
    title: "Ship it",
    subject: { kind: "page" },
    state: "running",
    detail: "waiting for the link check in CI",
    session: "s1",
    turn: "t1",
    ts: "2026-12-24T11:57:00.000+00:00",
  });
  const activityOf = (events: ReadonlyArray<EventRecord>, rest: object) =>
    workState("/tmp/p", events, source, 1, { ...present, ...rest }, NOW).activity;
  const calledAt = (since: string, open = true) => ({
    doing: {
      text: "Push the branch",
      since: `2026-12-24T${since}:00.000Z`,
      open,
    },
  });

  test("the newer of a task's line and the turn's call says what the agent is doing", () => {
    const activity = activityOf([task], calledAt("11:58"));
    expect(activity.doing?.text).toBe("Push the branch");
    expect(activity.detail).toBe("waiting for the link check in CI");
    expect(activityOf([task], calledAt("11:56")).doing).toBeNull();
  });

  test("an update no turn has taken in waits on the call the session is making", () => {
    const asked = said("comment", "c1", 2, "user", { text: "Stop" });
    const waitsOn = (events: ReadonlyArray<EventRecord>, rest: object) =>
      activityOf(events, rest).workflows.find((item) => item.input === "c1")?.waits_on;
    expect(waitsOn([task, asked], calledAt("11:50"))).toEqual({
      call: "Push the branch",
      interruptible: false,
    });
    expect(
      waitsOn([task, asked], { ...calledAt("11:50"), interruptible: true }),
    ).toMatchObject({ interruptible: true });
    expect(waitsOn([task, asked], calledAt("11:50", false))).toMatchObject({
      call: null,
    });
    // A page with no work in hand names no call, since anyone with its link can read it.
    expect(waitsOn([asked], calledAt("11:50"))).toMatchObject({ call: null });
    const turn_closed = "2026-12-24T11:59:00.000+00:00";
    expect(waitsOn([task, asked], { ...calledAt("11:50"), turn_closed })).toBeNull();
  });

  test("a page with no work in hand says nothing of the session's call", () => {
    const activity = activityOf([], calledAt("11:58"));
    expect([activity.step?.kind, activity.doing]).toEqual(["working", null]);
  });

  test("a dialog is not said to be about the turn's last call", () => {
    const live_turn = {
      state: "awaiting_user",
      since: "2026-12-24T11:59:00.000+00:00",
    };
    const activity = activityOf([task], { ...calledAt("11:58"), live_turn });
    expect([activity.step?.kind, activity.doing]).toEqual(["awaiting_user", null]);
  });

  test("once only background work is left, the agent's line says what it waits on", () => {
    const turn_closed = "2026-12-24T11:59:00.000+00:00";
    const activity = activityOf([task], { ...calledAt("11:58"), turn_closed });
    expect([activity.step?.kind, activity.doing, activity.detail]).toEqual([
      "background",
      null,
      "waiting for the link check in CI",
    ]);
  });

  test("a real reply holds the thread, and so does the user's reply to the line", () => {
    const answer = said("reply", "a1", 3, "agent", { parent: "c1", text: "This one." });
    expect(messages([comment, line, answer, undo])).toEqual([
      ["c1", true],
      ["p1", false],
      ["a1", false],
    ]);
    const more = said("reply", "r1", 3, "user", { parent: "p1", text: "The blue one" });
    expect(messages([comment, line, more, undo])).toEqual([
      ["c1", true],
      ["p1", false],
      ["r1", false],
    ]);
  });
});

describe("projection: translatedRanks, numeric card/column IDs, constructor ID", () => {
  test("preserves authored order for numeric column/card IDs (25, 7, 18) and handles id='constructor'", () => {
    const doc = parseSourceDocument(
      `<main><lf-board id="board">` +
        `<lf-column id="25"><lf-card id="250">A</lf-card><lf-card id="constructor">Ctor</lf-card></lf-column>` +
        `<lf-column id="7"><lf-card id="70">B</lf-card></lf-column>` +
        `<lf-column id="18"><lf-card id="180">C</lf-card></lf-column>` +
        `</lf-board></main>`,
    );
    const reading = createSourceReading(doc, BOARD_AND_DRAFT_REG);
    const orders = AuthoredOrders.read(reading);
    const spec = (
      (BOARD_AND_DRAFT_REG["lf-board"] as RegistryObject)["verbs"] as Record<
        string,
        { readonly record: { readonly kind: "position"; readonly within: string } }
      >
    )["move"]!;
    expect([...orders.of("board", spec.record).keys()]).toEqual(["25", "7", "18"]);

    const projection = stateProjection(
      [],
      doc.byId,
      reading.spoken,
      BOARD_AND_DRAFT_REG,
      1,
    );
    const folded = foldedPositions("board", "move", spec.record, orders, projection);
    expect([...folded.keys()]).toEqual(["25", "7", "18"]);
    expect(folded.get("25")).toEqual(["250", "constructor"]);
  });

  test("translatedRanks preserves relative gap when revision reorders cards", () => {
    const doc1 = parseSourceDocument(
      `<main><lf-board id="b"><lf-column id="col"><lf-card id="a">A</lf-card><lf-card id="b1">B</lf-card><lf-card id="c">C</lf-card></lf-column></lf-board></main>`,
    );
    const doc2 = parseSourceDocument(
      `<main><lf-board id="b"><lf-column id="col"><lf-card id="x">X</lf-card><lf-card id="a">A</lf-card><lf-card id="b1">B</lf-card><lf-card id="c">C</lf-card></lf-column></lf-board></main>`,
    );
    const r1 = createSourceReading(doc1, BOARD_AND_DRAFT_REG);
    const r2 = createSourceReading(doc2, BOARD_AND_DRAFT_REG);

    const moveSpec = (BOARD_AND_DRAFT_REG["lf-board"] as RegistryObject)[
      "verbs"
    ] as Record<string, Record<string, unknown>>;
    const events: Array<EventRecord> = [
      ev({
        kind: "action",
        id: "mv1",
        seq: 1,
        ts: NOW,
        author: "user",
        revision: 1,
        widget: "b",
        verb: "move",
        detail: { unit: "c", value: "col", rank: "0i" },
        meaning: {
          scope: "page",
          unit: "c",
          depends: ["b", "c", "col"],
          state: stateDefinition(
            "lf-board",
            BOARD_AND_DRAFT_REG["lf-board"] as RegistryObject,
            moveSpec["move"]!,
          ),
        },
      }),
    ];
    const prevPage = pageReading(r1, events, 1);
    const tr = translatedRanks(prevPage, r2);
    expect(tr.get("mv1")).toBeDefined();
    expect(tr.get("mv1")).not.toBe("0i");
  });

  test("onceAsked and replacedBindings read activation records", () => {
    const events: Array<EventRecord> = [
      ev({
        kind: "activation",
        id: "act2",
        seq: 1,
        ts: NOW,
        author: "page",
        revision: 2,
        activation: "r2-0000000000000000",
        replaced: {
          asked: ["q-old"],
          ids: ["old-el"],
          bindings: { chart1: "old-src" },
          ranks: {},
        },
      }),
    ];
    expect(onceAsked(events, 2)).toEqual(new Set(["q-old"]));
    expect(replacedBindings(events)).toEqual(new Map([["chart1", "old-src"]]));
  });
});

describe("tasks, goals, workflows, activity, and facts", () => {
  test("answerRef segment percent-encoding, TaskReading, goalLeads with all-digit task IDs", () => {
    const ref = answerRef("/tmp/a b!(c)", "inp1", "sess-1");
    expect(ref.endsWith(":/tmp/a%20b%21%28c%29")).toBe(true);

    const events: Array<EventRecord> = [
      ev({
        kind: "task",
        id: "12345678",
        seq: 1,
        ts: NOW,
        author: "agent",
        title: "Parent Goal",
        subject: { kind: "page" },
      }),
      ev({
        kind: "task",
        id: "abcd1234",
        seq: 2,
        ts: NOW,
        author: "agent",
        title: "Child Step",
        subject: { kind: "page" },
        parent_task: "12345678",
      }),
      ev({
        kind: "task_status",
        id: "st1",
        seq: 3,
        ts: NOW,
        author: "agent",
        item: "abcd1234",
        state: "running",
        detail: "Building",
        session: "s1",
        turn: "t1",
      }),
    ];
    expect(ownTaskIds(events)).toEqual(new Set(["12345678", "abcd1234"]));
    const tr = new TaskReading(events);
    expect(tr.openOwnTasks).toHaveLength(2);
    const steps = goalSteps(events, [], new Map());
    expect(steps).toEqual(new Map([["12345678", ["abcd1234"]]]));
    const runningChild = { ...tr.openOwnTasks[1]!, state: "running" as const };
    const leads = goalLeads(steps, [tr.openOwnTasks[0]!, runningChild]);
    expect(leads.get("12345678")).toBe("abcd1234");
    expect(waitsOnStep({ state: "waiting", leading: "abcd1234" })).toBe(true);
    expect(waitsOnStep({ state: "running", leading: "abcd1234" })).toBe(false);
  });

  test("claimantTurn, sourceHandedOff, canonicalActivity interventions, workLists, and viewThreadLeading", () => {
    const now = Option.getOrThrow(parseRfc3339DateTime(NOW));

    const terminalPresent: PresenceReading = {
      session_alive: true,
      listening: false,
      turn_takes_input: true,
      input_wakes: false,
      claim_session: "s1",
      claimed_at: "2026-12-24T11:00:00.000+00:00",
      session_began: "2026-12-24T11:00:00.000+00:00",
      turn: "t1",
      turn_opened: "2026-12-24T11:55:00.000+00:00",
      turn_closed: null,
      handoff: {},
      unanswered_wake: null,
      live_turn: { state: AWAITING_USER, since: "2026-12-24T11:58:00.000+00:00" },
      cursor: 10,
    };
    const termTurn = claimantTurn(terminalPresent, [], now);
    expect(termTurn.running).toBe(true);
    expect(termTurn.step?.kind).toBe("awaiting_user");
    expect(takesInput(terminalPresent, termTurn)).toBe(true);
    expect(nudgeDue(terminalPresent, termTurn)).toBe(false);
    expect(turnOpen(terminalPresent, "t1")).toBe(true);

    // Rolled-over calendar dates are rejected rather than rolling to March 3.
    expect(() =>
      workState("/page", [], null, null, terminalPresent, "2026-02-31T00:00:00Z"),
    ).toThrow("Invalid RFC 3339 timestamp: 2026-02-31T00:00:00Z");

    const bgPresent: PresenceReading = {
      ...terminalPresent,
      turn_closed: "2026-12-24T11:56:00.000+00:00",
      live_turn: { state: "busy", since: "2026-12-24T11:55:00.000+00:00" },
    };
    const bgTurn = claimantTurn(bgPresent, [], now);
    expect(bgTurn.running).toBe(false);
    expect(bgTurn.step?.kind).toBe("background");
    expect(nudgeDue(bgPresent, bgTurn)).toBe(true);
    expect(
      sourceHandedOff(
        bgPresent,
        bgTurn,
        BigInt(Date.UTC(2026, 11, 24, 12)) * 1_000_000n,
      ),
    ).toBe(true);

    const doc = parseSourceDocument(
      `<main><section id="s"><h2>Choice</h2><lf-options id="q"><lf-option id="a" label="A">A</lf-option></lf-options></section></main>`,
    );
    const reading = createSourceReading(doc, BOARD_AND_DRAFT_REG);
    const view = createMemoryPageView({ document: doc, registry: BOARD_AND_DRAFT_REG });
    const admitted = admitEvents(
      view,
      [],
      [
        {
          kind: "comment",
          id: "c1",
          author: "user",
          revision: 1,
          text: "Please check",
          anchor: { element: "q" },
        },
        {
          kind: "delivery",
          id: "pk1",
          author: "page",
          phase: "opened",
          events: ["c1"],
          session: "s1",
          turn: "t1",
        },
        {
          kind: "comment",
          id: "reactThread",
          author: "agent",
          agent: "Claude",
          revision: 1,
          text: "Done.",
        },
        {
          kind: "reply",
          id: "reactChip",
          author: "user",
          parent: "reactThread",
          revision: 1,
          emoji: "👍",
        },
        { kind: "handoff", id: "h1", author: "agent", session: "s1" },
      ],
      { now: "2026-12-24T11:50:00.000+00:00" },
    );
    expect(Result.isSuccess(admitted)).toBe(true);
    const events = Result.isSuccess(admitted) ? admitted.success : [];
    expect(handoff(events)).toEqual({ ts: "2026-12-24T11:50:00.000+00:00" });

    const work = pageWork(events, reading, 1);
    const bgAct = canonicalActivity("/tmp/p", bgPresent, work, now, bgTurn, new Map());
    expect(bgAct.state).toBe("waiting");
    expect(bgAct.step?.kind).toBe("background");

    // A hookless or first-turn session (turn_takes_input: false) that wakes once
    // its active turn ends (input_wakes: true, e.g. T3 Code or first-turn Antigravity)
    // stays `here` mid-turn rather than stalling a fresh comment at t = 0.
    const freshAdmitted = admitEvents(
      view,
      [],
      [
        {
          kind: "comment",
          id: "cFresh",
          author: "user",
          revision: 1,
          text: "Mid-turn note",
          anchor: { element: "q" },
        },
      ],
      { now: "2026-12-24T11:59:30.000+00:00" },
    );
    expect(Result.isSuccess(freshAdmitted)).toBe(true);
    const freshEvents = Result.isSuccess(freshAdmitted) ? freshAdmitted.success : [];
    const freshWork = pageWork(freshEvents, reading, 1);
    const hooklessWorkingPresent: PresenceReading = {
      ...terminalPresent,
      listening: false,
      turn_takes_input: false,
      input_wakes: true,
      live_turn: { state: "busy", since: "2026-12-24T11:55:00.000+00:00" },
    };
    const hooklessWorkingTurn = claimantTurn(hooklessWorkingPresent, freshEvents, now);
    const hooklessAct = canonicalActivity(
      "/tmp/p",
      hooklessWorkingPresent,
      freshWork,
      now,
      hooklessWorkingTurn,
      new Map(),
    );
    expect(hooklessAct.presence).toBe("here");
    expect(hooklessAct.state).toBe("waiting");
    expect(hooklessAct.reason).toBeNull();
    expect(hooklessAct.intervention).toBeNull();
    expect(hooklessAct.workflows[0]!.state).toBe("waiting");
    expect(hooklessAct.workflows[0]!.reason).toBeNull();

    // Same hookless busy turn past WORKING_GRACE still stays `here` while live_turn is busy.
    const longBusyPresent: PresenceReading = {
      ...hooklessWorkingPresent,
      turn_opened: "2026-12-24T11:30:00.000+00:00",
      live_turn: { state: "busy", since: "2026-12-24T11:30:00.000+00:00" },
    };
    const longBusyTurn = claimantTurn(longBusyPresent, freshEvents, now);
    const longBusyAct = canonicalActivity(
      "/tmp/p",
      longBusyPresent,
      freshWork,
      now,
      longBusyTurn,
      new Map(),
    );
    expect(longBusyAct.presence).toBe("here");
    expect(longBusyAct.state).toBe("waiting");
    expect(longBusyAct.intervention).toBeNull();

    // Once that session ends without input_wakes, the unpicked comment stalls immediately.
    const endedUnwakingPresent: PresenceReading = {
      ...hooklessWorkingPresent,
      input_wakes: false,
      turn_closed: "2026-12-24T11:59:00.000+00:00",
      live_turn: { state: "idle", since: "2026-12-24T11:59:00.000+00:00" },
    };
    const endedUnwakingTurn = claimantTurn(endedUnwakingPresent, freshEvents, now);
    const endedUnwakingAct = canonicalActivity(
      "/tmp/p",
      endedUnwakingPresent,
      freshWork,
      now,
      endedUnwakingTurn,
      new Map(),
    );
    expect(endedUnwakingAct.presence).toBe("away");
    expect(endedUnwakingAct.state).toBe("stalled");
    expect(endedUnwakingAct.reason).toBe("undelivered");
    expect(endedUnwakingAct.intervention).toBe("nudge");

    const termWs = workState("/tmp/p", events, reading, 1, terminalPresent, NOW);
    expect(termWs.activity.step?.kind).toBe("awaiting_user");
    expect(termWs.replyOwed("c1")?.kind).toBe("reply");
    expect(answerCommand(termWs.answers[0]!.answer, "/tmp/p", true)).toContain(
      "leaf thread reply",
    );

    const allRecords = [...termWs.durable.questions.all, ...termWs.tasks];
    const servedThreads = [...termWs.durable.threads.entries()].map(([id, t]) => ({
      id,
      resolved: t.resolved,
    }));
    const leadingMap = viewThreadLeading(
      allRecords,
      servedThreads,
      termWs.durable.threads,
      termWs.workflows,
    );
    expect(leadingMap.get("reactThread")).toBeNull();
    expect(leadingMap.get("c1")).toBe("c1");

    const wl = workLists(
      termWs.workflows,
      allRecords,
      termWs.durable.threads,
      termWs.durable.within,
    );
    expect(wl.tasks.some((r) => r.id === "c1")).toBe(true);

    const rawC1 = termWs.durable.threads.get("c1")!;
    expect(progressEnds(rawC1, null, () => false)).toEqual(new Map());
    expect(goneElement(rawC1, termWs.durable.within)).toBeNull();
    expect(goneElement(rawC1, new Map())).not.toBeNull();

    expect(work.viewing(work.page!)).toBe(work);
    const otherPage = pageReading(reading, events, 1);
    const viewed = work.viewing(otherPage);
    expect(viewed.threads).toBe(work.threads);
    expect(viewed.log).toBe(work.log);
  });

  test("widgetFacts computes paragraph diffs via diffArrays (including \\x1c-\\x1f whitespace), plus actionSummary, anchorContext", () => {
    const doc = parseSourceDocument(
      `<main><section id="sec"><h2>Draft</h2><lf-draft id="d1" label="Memo"><pre>Paragraph one.\n\nParagraph two.\n\nParagraph three.</pre></lf-draft></section></main>`,
    );
    const reading = createSourceReading(doc, BOARD_AND_DRAFT_REG);
    const view = createMemoryPageView({ document: doc, registry: BOARD_AND_DRAFT_REG });
    const res = admitEvents(
      view,
      [],
      [
        {
          kind: "action",
          id: "ed1",
          author: "user",
          revision: 1,
          widget: "d1",
          verb: "edit",
          detail: {
            value:
              "\x1cParagraph one.\n\x1e\nParagraph TWO changed.\n\nParagraph three.\n\x1f\nParagraph four.\x1d",
          },
        },
        {
          kind: "comment",
          id: "c1",
          author: "user",
          revision: 1,
          text: "Note on draft",
          anchor: { element: "d1", quote: "Paragraph one." },
        },
      ],
      { now: NOW },
    );
    expect(Result.isSuccess(res)).toBe(true);
    const events = Result.isSuccess(res) ? res.success : [];
    const ed1 = events[0]! as EventMap["action"];
    expect(ed1.facts?.names?.["d1"]).toBe("Memo");
    expect(ed1.facts?.words).toEqual(["Paragraph TWO changed.", "Paragraph four."]);

    const page = pageReading(reading, events, 1);
    const directFacts = widgetFacts(ed1, reading, page.projection, 0);
    expect((directFacts["names"] as Record<string, string>)["d1"]).toBe("Memo");
    expect(actionSummary(ed1)).toEqual({ form: "edit" });
    const threads = buildThreads(events, reading);
    expect(anchorContext(threads.get("c1")!)).toBeNull();

    expect(anchoredElement({ element: "d1" })).toBe("d1");
  });

  test("revisions, source reading groups, UndoReading, and activity predicates", () => {
    const revLog: Array<EventRecord> = [
      ev({
        kind: "activation",
        id: "a1",
        seq: 1,
        ts: NOW,
        author: "page",
        revision: 1,
        activation: "r1-0000000000000000",
      }),
      ev({
        kind: "version",
        id: "v1",
        seq: 2,
        ts: NOW,
        author: "agent",
        revision: 1,
        version: 1,
        text: "First",
      }),
      ev({
        kind: "activation",
        id: "a2",
        seq: 3,
        ts: NOW,
        author: "page",
        revision: 2,
        activation: "r2-0000000000000000",
      }),
    ];
    expect(revisionEvents(revLog).size).toBe(2);
    expect(versionRevisions(revLog).get(1)).toBe(1);
    expect(stampedVersion(revLog, 1)).toBe(1);
    expect(stampedVersion(revLog, 2)).toBeNull();
    expect(versionDescriptors(revLog)).toEqual([
      { version: 1, revision: 1, url: "/versions/v1.html", ts: NOW },
    ]);
    expect(revisionLabels(revLog, [1, 2])).toEqual({
      1: "v1",
      2: "Edited since v1",
    });

    const groupReg: ComposedRegistry = {
      ...BOARD_AND_DRAFT_REG,
      "lf-group": { "reading-role": "group" },
    };
    const gDoc = parseSourceDocument(
      `<main><lf-group id="g1"><lf-options id="q1"><lf-option id="o1">O</lf-option></lf-options></lf-group></main>`,
    );
    const gReading = createSourceReading(gDoc, groupReg);
    expect(groupTags(groupReg)).toEqual(["lf-group"]);
    expect(
      widgetGroups(gDoc, groupReg).some(
        ([el, g]) => el.attrs["id"] === "q1" && g?.attrs["id"] === "g1",
      ),
    ).toBe(true);
    expect(askingIds(gReading.questionSources, groupReg)).toEqual(new Set(["q1"]));

    const uEvents: Array<EventRecord> = [
      ev({
        kind: "comment",
        id: "c1",
        seq: 1,
        ts: NOW,
        author: "user",
        revision: 1,
        text: "Hi",
      }),
      ev({ kind: "undo", id: "u1", seq: 2, ts: NOW, author: "user", undoes: "c1" }),
    ];
    const undo = new UndoReading(uEvents, EMPTY_COMPOSED_REGISTRY);
    expect(undo.withdrawn.has("c1")).toBe(true);
    expect(undo.error({ kind: "undo", author: "user", undoes: "c1" })?.code).toBe(
      "withdrawn-event",
    );

    expect(sessionPhase(null)).toBeNull();
    expect(sessionPhase({ ended: NOW })).toBe("ended");
    expect(sessionPhase({ turn_closed: NOW })).toBe("closed");
    expect(sessionPhase({ turn: "t1", turn_closed: null })).toBe("open");
    expect(sessionPhase({ turn: null, turn_closed: null })).toBe("unstarted");

    const livePresent: PresenceReading = {
      session_alive: true,
      listening: true,
      turn_takes_input: true,
      input_wakes: true,
      claim_session: "s1",
      session_began: "2026-12-24T11:00:00.000+00:00",
      turn: "t1",
      handoff: {},
      unanswered_wake: null,
    };
    expect(startHolds({ ts: NOW, turn: "t1" }, livePresent)).toBe(true);
    expect(lined(new Map())).toEqual(new Map());
    expect(servedWorkflows([], () => null, { all: [] })).toEqual([]);
    expect(rowList({ source: { kind: "widget" }, ...on("user") })).toBe("questions");
  });

  test("an undo names the act it took back, and says where the user had not sent it", () => {
    const detail = { type: "object", additionalProperties: false } as const;
    const reg: ComposedRegistry = {
      ...EMPTY_COMPOSED_REGISTRY,
      "lf-form": {
        content: "empty",
        attributes: { type: "object", properties: { id: { type: "string" } } },
        question: "send",
        verbs: { tune: { unit: "widget", detail }, send: { unit: "widget", detail } },
      },
    };
    const doc = parseSourceDocument('<main><lf-form id="form"></lf-form></main>');
    const act = (id: string, verb: string) => ({
      kind: "action",
      id,
      author: "user",
      revision: 1,
      widget: "form",
      verb,
      detail: {},
    });
    const events = Result.getOrThrow(
      admitEvents(
        createMemoryPageView({ document: doc, registry: reg }),
        [],
        [
          act("tuned", "tune"),
          { kind: "undo", id: "untuned", author: "user", undoes: "tuned" },
          act("sent", "send"),
          { kind: "undo", id: "unsent", author: "user", undoes: "sent" },
        ],
        { now: NOW },
      ),
    );
    const facts = eventFacts(
      pageWork(events, createSourceReading(doc, reg), 1),
      events,
    );
    expect(facts.get("untuned")?.["sent"]).toBe(false);
    expect(facts.get("unsent")).not.toHaveProperty("sent");
    const { ts, seq, ...withdrawn } = facts.get("unsent")?.["withdrawn"] as Record<
      string,
      unknown
    >;
    expect([ts, seq]).toEqual([NOW, 3]);
    expect(withdrawn).toEqual(act("sent", "send"));
  });

  test("renaming an answer's value leaves the coordinate empty instead of reviving an earlier replaced answer (#11377)", () => {
    const makeReg = (allowed: ReadonlyArray<string>): ComposedRegistry => ({
      ...EMPTY_COMPOSED_REGISTRY,
      "lf-choice": {
        content: "empty",
        attributes: {
          type: "object",
          properties: {
            id: { type: "string" },
            picked: { type: "string", enum: [...allowed] },
          },
        },
        question: "pick",
        verbs: {
          pick: {
            unit: "widget",
            record: { kind: "value", attr: "picked" },
          },
        },
      },
    });
    const r1Reg = makeReg(["a", "b"]);
    const r2Reg = makeReg(["a", "b-renamed"]);
    const doc = parseSourceDocument(
      '<main><lf-choice id="q1" label="Pick one"></lf-choice></main>',
    );
    const view = createMemoryPageView({
      revisions: new Map([
        [1, createSourceReading(doc, r1Reg)],
        [2, createSourceReading(doc, r2Reg)],
      ]),
    });
    const admitted = admitEvents(
      view,
      [],
      [
        {
          kind: "action",
          id: "a1",
          author: "user",
          revision: 1,
          widget: "q1",
          verb: "pick",
          detail: { value: "a" },
        },
        {
          kind: "action",
          id: "a2",
          author: "user",
          revision: 1,
          widget: "q1",
          verb: "pick",
          detail: { value: "b" },
        },
      ],
      { now: NOW },
    );
    expect(Result.isSuccess(admitted)).toBe(true);
    const events = Result.isSuccess(admitted) ? admitted.success : [];
    const r2Reading = createSourceReading(doc, r2Reg);
    const r2Work = pageWork(events, r2Reading, 2);
    // Latest action "b" is no longer in r2's enum ["a", "b-renamed"]; the older
    // replaced action "a" must NOT revive, so the question opens again.
    expect(r2Work.page!.projection.actions.size).toBe(0);
    expect(r2Work.page!.projection.inForce.size).toBe(0);
    expect(r2Work.questions.all).toHaveLength(1);
    expect(answered(r2Work.questions.all[0]!)).toBe(false);
    expect(r2Work.questions.all[0]?.state).toBe("waiting");
    expect(r2Work.questions.all[0]?.next_actor).toBe("user");
  });

  test("undoing the newest action on an older version restores the earlier answered word (#11388)", () => {
    const reg: ComposedRegistry = {
      ...EMPTY_COMPOSED_REGISTRY,
      "lf-choice": {
        content: "empty",
        attributes: {
          type: "object",
          properties: {
            id: { type: "string" },
            picked: { type: "string", enum: ["now", "wait"] },
          },
        },
        question: "pick",
        verbs: {
          pick: {
            unit: "widget",
            record: { kind: "value", attr: "picked" },
          },
        },
      },
    };
    const doc = parseSourceDocument(
      '<main><lf-choice id="q1" label="When"></lf-choice></main>',
    );
    const view = createMemoryPageView({
      revisions: new Map([
        [1, createSourceReading(doc, reg)],
        [2, createSourceReading(doc, reg)],
      ]),
    });
    const admitted = admitEvents(
      view,
      [],
      [
        {
          kind: "action",
          id: "a1",
          author: "user",
          revision: 2,
          widget: "q1",
          verb: "pick",
          detail: { value: "now" },
        },
        {
          kind: "action",
          id: "a2",
          author: "user",
          revision: 1,
          widget: "q1",
          verb: "pick",
          detail: { value: "wait" },
        },
        {
          kind: "undo",
          id: "u1",
          author: "user",
          undoes: "a2",
        },
      ],
      { now: NOW },
    );
    expect(Result.isSuccess(admitted)).toBe(true);
    const events = Result.isSuccess(admitted) ? admitted.success : [];
    const r2Work = pageWork(events, createSourceReading(doc, reg), 2);
    expect(r2Work.questions.all).toHaveLength(1);
    expect(answered(r2Work.questions.all[0]!)).toBe(true);
    expect(r2Work.questions.all[0]?.state).toBe("ended");
  });
});

void AuthoredOrders;
void WorkReading;

describe("pageWork", () => {
  test("reads a log's own last event, not one another log held in its place under the same id", () => {
    const reading = createSourceReading(
      parseSourceDocument("<main><p>Words</p></main>"),
      BOARD_AND_DRAFT_REG,
    );
    const root = { kind: "comment", id: "c1", seq: 1, author: "user", revision: 1 };
    const said = (text: string) =>
      pageWork([ev({ ...root, text })], reading, 1).threads.get("c1")?.root.text;
    expect(said("Refused")).toBe("Refused");
    expect(said("Admitted")).toBe("Admitted");
  });
});

describe("questions a thread holds", () => {
  const within = new Map([
    ["tabs", ["tabs"]],
    ["case", ["tabs", "case"]],
    ["choice", ["tabs", "case", "choice"]],
    ["option", ["tabs", "case", "choice", "option"]],
    ["chart", ["tabs", "case", "chart"]],
  ]);
  const choice: WorkRecord = {
    id: "widget:choice",
    source: { kind: "widget", id: "choice", tag: "lf-options" },
    thread: null,
    message: null,
    prompt: { text: "Which?", target: "case" },
    answer: null,
    end: null,
    ...on("user"),
  };

  // Each row of a table has an answer of its own, and the options of a choice share one.
  const registry = {
    "lf-options": { verbs: { choose: { unit: "widget" } } },
    "lf-table": { verbs: { mark: { unit: "row" }, done: { unit: "widget" } } },
  } as unknown as Parameters<typeof heldBy>[2];

  test.each([
    { tag: "lf-options", element: "option", holds: true },
    { tag: "lf-table", element: "option", holds: false },
    { tag: "lf-table", element: "choice", holds: true },
    { tag: "lf-table", element: "case", holds: true },
  ])(
    "a thread on $element of $tag holds the question: $holds",
    ({ tag, element, holds }) => {
      const asked = { ...choice, source: { ...choice.source, tag } } as WorkRecord;
      expect(heldBy([asked], within, registry)({ element })).toEqual(
        holds ? [asked] : [],
      );
    },
  );

  test.each([
    {
      at: "a row the asking widget draws",
      element: "choice",
      item: "1",
      holds: false,
    },
    {
      at: "a part the asking widget draws",
      element: "choice",
      part: "1",
      holds: false,
    },
    { at: "words in the asking widget", element: "choice", quote: "Two", holds: true },
    { at: "a row in one of its options", element: "option", item: "1", holds: true },
    {
      at: "a row of the evidence beside it",
      element: "chart",
      item: "1",
      holds: true,
    },
  ])("a thread on $at holds the question: $holds", ({ at: _, holds, ...anchor }) => {
    expect(heldBy([choice], within, registry)(anchor)).toEqual(holds ? [choice] : []);
    expect(discussedBy([choice], within)(anchor)).toEqual([choice]);
  });

  test("a thread on something around the question leaves it with the user", () => {
    expect(discussedBy([choice], within)({ element: "case" })).toEqual([choice]);
    expect(discussedBy([choice], within)({ element: "tabs" })).toEqual([]);
  });
});

describe("what an undo or a later message leaves standing", () => {
  const base = { ts: NOW, author: "user", revision: 1 };
  const pick = (id: string, seq: number) =>
    ev({
      ...base,
      kind: "action",
      id,
      seq,
      widget: "o1",
      verb: "choose",
      detail: { value: [] },
      meaning: { scope: "page", unit: "o1", depends: ["o1"], answer: "c1" },
    });
  const undo = (undoes: string, seq: number) =>
    ev({ ...base, kind: "undo", id: `u-${undoes}`, seq, undoes });
  const comment = ev({ ...base, kind: "comment", id: "c1", seq: 1, text: "Which?" });
  const reply = (id: string, seq: number, more: Record<string, unknown> = {}) =>
    ev({ ...base, kind: "reply", id, seq, parent: "c1", text: id, ...more });

  test("undoing the newest pick uncovers the newest still standing", () => {
    const walk = new InForce(new Map());
    for (const event of [pick("a1", 1), pick("a2", 2), pick("a3", 3), undo("a2", 4)]) {
      walk.step(event);
    }
    expect(walk.step(undo("a3", 5)).map(({ after }) => after?.id)).toEqual(["a1"]);
  });

  test("an answer an undo restores takes its own place in the thread", () => {
    const events = [
      comment,
      pick("a1", 2),
      reply("r1", 3),
      pick("a2", 4),
      undo("a2", 5),
    ];
    const thread = buildThreads(events, { within: new Map() }).get("c1")!;
    expect(thread.resolved).toBeNull();
    expect(thread.closings.map(({ id }) => id)).toEqual(["a1"]);
  });

  test("the user's first words after a question answer it", () => {
    const asks = { author: "agent", agent: "Codex", question: true };
    const events = [comment, reply("q", 2, asks), reply("r1", 3), reply("r2", 4)];
    const structure = threadStructure(events);
    const [question] = threadQuestionReadings(
      events,
      EMPTY_COMPOSED_REGISTRY,
      buildThreads(events, { within: new Map() }, structure),
      threadMarkupReading(events, EMPTY_COMPOSED_REGISTRY, structure),
    );
    expect(question!.answer?.event?.id).toBe("r1");
  });
});
