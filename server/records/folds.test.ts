/**
 * Behavioral unit tests for pure domain folds under `server/records/`:
 * - `standing.ts`: standing helpers & `leading` tie-breaking
 * - `threads.ts`: `InForce`, undo/reopen/resolve/restated/overruled, `ClosureHistory`,
 *   `activeSummaries`, `progressCompletions`, `settle`, `idSubject`, `sampleEvents`,
 *   `threadOutlet`, all-digit ID order preservation
 * - `projection.ts`: `translatedRanks` across revisions, numeric card/column ID order,
 *   `id="constructor"` safety, `canonicalReports`, `onceAsked`, `replacedBindings`
 * - `questions.ts`: `discussedBy`, `heldBy`
 * - `tasks-workflows.ts`: `TaskReading`, `goalSteps`, `goalLeads`,
 *   `waitsOnStep`, `answerRef`, `ownTaskIds`, `WorkReading.viewing`
 * - `activity.ts`: `claimantTurn`, `takesInput`, `nudgeDue`, `sourceHandedOver`,
 *   `canonicalActivity`, `workLists`, `viewThreadLeading`, `progressEnds`, `goneElement`
 * - `facts.ts`: `widgetFacts` (`diffArrays` + `\x1c`–`\x1f` whitespace), `actionSummary`,
 *   `anchorContext`, `constructedContent`
 */
import { Result } from "effect";
import { describe, expect, test } from "vitest";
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
  elementDeclaration,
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
  BACKGROUND_DETAIL,
  type PresenceReading,
  TERMINAL,
  WORKING,
  answerCommand,
  canonicalActivity,
  claimantTurn,
  formatMomentIso,
  goneElement,
  handover,
  lined,
  nudgeDue,
  parseMoment,
  progressEnds,
  rowList,
  servedWorkflows,
  sessionPhase,
  sourceHandedOver,
  startHolds,
  takesInput,
  turnOpen,
  unreadOpenThreads,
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
  constructedContent,
  eventFacts,
  eventOrigin,
  inputReadings,
  widgetFacts,
} from "./facts";
import {
  AuthoredOrders,
  canonicalReports,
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
  collection,
  ended,
  eventReference,
  isOpen,
  isTask,
  leading,
  on,
  strength,
} from "./standing";
import {
  TaskReading,
  WorkReading,
  answerRef,
  goalLeads,
  goalSteps,
  ownTaskIds,
  pageWork,
  unreadContent,
  waitsOnStep,
} from "./tasks-workflows";
import {
  InForce,
  UndoReading,
  activeSummaries,
  buildThreads,
  coordinateKey,
  idSubject,
  progressCompletions,
  sampleEvents,
  settle,
  threadNames,
  threadOutlet,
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
      sync: {
        unit: "widget",
        writer: "agent",
        detail: {
          type: "object",
          properties: { status: { type: "string" } },
          required: ["status"],
          additionalProperties: false,
        },
      },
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
    awaits: { value: "choose" },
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
    const threads = buildThreads(events, new Map());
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
      const threads = buildThreads(events, new Map(), structure);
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
    const threads = buildThreads(events, new Map());
    expect([...threads.keys()]).toEqual(["abcdef01", "12345678", "00000001", "9"]);
    expect([...threadNames(events).keys()]).toEqual([
      "abcdef01",
      "12345678",
      "00000001",
      "9",
    ]);
  });

  test("progressCompletions, settle, threadOutlet, idSubject, sampleEvents", () => {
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
        ephemeral: true,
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
    const threads = buildThreads(events, new Map());
    const t = threads.get("c1")!;
    expect(progressCompletions(t).get("p1")?.id).toBe("a1");
    expect(settle(t).waiting).toHaveLength(0);
    expect(threadOutlet(t)).toBe("w1");
    expect(idSubject(events, new Set(["w1"]), new Map(), new Map(), "c1")).toEqual({
      kind: "thread",
      id: "c1",
    });
    const sampleDoc = parseSourceDocument(`<main><div id="w1">Widget</div></main>`);
    expect(
      sampleEvents(sampleDoc, events, new Set(["c1"])).map((e) => e["id"]),
    ).toEqual(["c1", "p1", "a1"]);
  });
});

describe("a comment taken back after the agent posted a progress line", () => {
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
    ephemeral: true,
    session: "s1",
    turn: "t1",
  });
  const undo = said("undo", "u1", 9, "user", { undoes: "c1" });
  const messages = (events: ReadonlyArray<EventRecord>) =>
    buildThreads(events, new Map())
      .get("c1")
      ?.msgs.map((message) => [message.id, message.withdrawn !== undefined]);

  test("the line doesn't hold the thread, and leaves the agent no work there", () => {
    expect(messages([comment, line])).toEqual([
      ["c1", false],
      ["p1", false],
    ]);
    expect(messages([comment, line, undo])).toBeUndefined();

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
      handover: {},
      unanswered_wake: null,
      live_turn: { state: "busy", since: "2026-12-24T11:58:00.000+00:00" },
      cursor: 10,
    };
    const source = createSourceReading(
      parseSourceDocument("<main><p>Words</p></main>"),
      BOARD_AND_DRAFT_REG,
    );
    const pickup = said("pickup", "k1", 1.5, "page", {
      phase: "opened",
      events: ["c1"],
      session: "s1",
      turn: "t1",
    });
    const work = (events: ReadonlyArray<EventRecord>) =>
      workState("/tmp/p", events, source, 1, present, NOW);
    expect(work([comment, pickup, line]).answers.map((item) => item.input)).toEqual([
      "c1",
    ]);
    const after = work([comment, pickup, line, undo]);
    expect(after.answers).toEqual([]);
    expect(after.workflows).toEqual([]);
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

describe("projection: translatedRanks, numeric card/column IDs, constructor ID, canonicalReports", () => {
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

  test("canonicalReports classifies effective, outranked, and settled", () => {
    const doc = parseSourceDocument(`<main><lf-board id="b"></lf-board></main>`);
    const reading = createSourceReading(doc, BOARD_AND_DRAFT_REG);
    const syncSpec = (
      (BOARD_AND_DRAFT_REG["lf-board"] as RegistryObject)["verbs"] as Record<
        string,
        Record<string, unknown>
      >
    )["sync"]!;
    const meaning = {
      scope: "page",
      unit: "b",
      depends: ["b"],
      state: stateDefinition(
        "lf-board",
        BOARD_AND_DRAFT_REG["lf-board"] as RegistryObject,
        syncSpec,
      ),
    };
    const events: Array<EventRecord> = [
      ev({
        kind: "report",
        id: "rep1",
        seq: 1,
        ts: NOW,
        author: "agent",
        revision: 1,
        widget: "b",
        verb: "sync",
        detail: { status: "first" },
        meaning,
        attention: true,
      }),
      ev({
        kind: "report",
        id: "rep2",
        seq: 2,
        ts: NOW,
        author: "agent",
        revision: 1,
        widget: "b",
        verb: "sync",
        detail: { status: "second" },
        meaning,
        attention: true,
      }),
    ];
    const proj = stateProjection(
      events,
      doc.byId,
      reading.spoken,
      BOARD_AND_DRAFT_REG,
      1,
    );
    const reports = canonicalReports(proj);
    expect(reports.map((r) => [r.id, r.disposition])).toEqual([
      ["rep1", "outranked"],
      ["rep2", "effective"],
    ]);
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
        kind: "start",
        id: "st1",
        seq: 3,
        ts: NOW,
        author: "agent",
        item: "abcd1234",
        text: "Building",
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

  test("claimantTurn, sourceHandedOver, canonicalActivity interventions, workLists, and viewThreadLeading", () => {
    const now = parseMoment(NOW)!;
    expect(formatMomentIso(now)).toBe("2026-12-24T12:00:00.000+00:00");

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
      handover: {},
      unanswered_wake: null,
      live_turn: { state: TERMINAL, since: "2026-12-24T11:58:00.000+00:00" },
      cursor: 10,
    };
    const termTurn = claimantTurn(terminalPresent, [], now);
    expect(termTurn.running).toBe(true);
    expect(termTurn.step).toBe(TERMINAL);
    expect(takesInput(terminalPresent, termTurn)).toBe(true);
    expect(nudgeDue(terminalPresent, termTurn)).toBe(false);
    expect(turnOpen(terminalPresent, "t1")).toBe(true);

    const bgPresent: PresenceReading = {
      ...terminalPresent,
      turn_closed: "2026-12-24T11:56:00.000+00:00",
      live_turn: { state: "busy", since: "2026-12-24T11:55:00.000+00:00" },
    };
    const bgTurn = claimantTurn(bgPresent, [], now);
    expect(bgTurn.running).toBe(false);
    expect(bgTurn.step).toBe(WORKING);
    expect(nudgeDue(bgPresent, bgTurn)).toBe(true);
    expect(
      sourceHandedOver(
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
          kind: "pickup",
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
        { kind: "handover", id: "h1", author: "agent", session: "s1" },
      ],
      { now: "2026-12-24T11:50:00.000+00:00" },
    );
    expect(Result.isSuccess(admitted)).toBe(true);
    const events = Result.isSuccess(admitted) ? admitted.success : [];
    expect(handover(events)).toEqual({ ts: "2026-12-24T11:50:00.000+00:00" });

    const work = pageWork(events, reading, 1);
    const bgAct = canonicalActivity("/tmp/p", bgPresent, work, now, bgTurn, new Map());
    expect(bgAct.state).toBe("running");
    expect(bgAct.observed).toBe(BACKGROUND_DETAIL);

    const termWs = workState("/tmp/p", events, reading, 1, terminalPresent, NOW);
    expect(termWs.activity.intervention).toBe("terminal");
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

  test("widgetFacts computes paragraph diffs via diffArrays (including \\x1c-\\x1f whitespace), plus actionSummary, anchorContext, constructedContent", () => {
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
    const threads = buildThreads(events, reading.within);
    expect(anchorContext(threads.get("c1")!)).toBeNull();

    const constructed = constructedContent({
      document: doc,
      projection: page.projection,
      spoken: reading.spoken,
      registry: BOARD_AND_DRAFT_REG,
      stored: { sources: {} },
      pageDir: "/tmp/p",
      files: {},
      outcomes: new Map(),
      retired: new Set(),
      thread: "c1",
    });
    expect(Array.isArray(constructed)).toBe(true);
    expect(anchoredElement({ element: "d1" })).toBe("d1");
    expect(eventOrigin(ed1)).toEqual({
      kind: "action",
      event: "ed1",
      seq: 1,
      author: "user",
      revision: 1,
    });
    expect(
      inputReadings(
        doc.byId.get("d1")!.attrs,
        elementDeclaration(BOARD_AND_DRAFT_REG, "lf-draft"),
        { sources: {} },
        "/tmp/p",
        {},
      ),
    ).toEqual({});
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
      { version: 1, revision: 1, url: "/versions/v1.html" },
    ]);
    expect(revisionLabels(revLog, [1, 2])).toEqual({
      1: "v1",
      2: "Draft after v1",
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
    const undo = new UndoReading(uEvents);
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
      handover: {},
      unanswered_wake: null,
    };
    expect(startHolds({ ts: NOW, turn: "t1" }, livePresent)).toBe(true);
    expect(lined(new Map())).toEqual(new Map());
    expect(servedWorkflows([], () => null, { all: [] })).toEqual([]);
    expect(
      rowList({
        id: "r1",
        source: { kind: "widget", id: "w1" },
        thread: null,
        message: null,
        prompt: { text: null, target: null },
        answer: null,
        end: null,
        ...on("user"),
      }),
    ).toBe("questions");
    expect(unreadOpenThreads([{ resolved: null, unread: { m1: "v1" } }])).toHaveLength(
      1,
    );
  });

  test("reconciled main behaviors: unsent tracks only changes since last whole-widget send (#11299), and eventFacts carries withdrawn + empty picked (#11309)", () => {
    const reg: ComposedRegistry = {
      ...EMPTY_COMPOSED_REGISTRY,
      "lf-playground": {
        content: "members",
        attributes: { type: "object", properties: { id: { type: "string" } } },
        verbs: {
          tune: {
            unit: "widget",
            unsent: true,
            detail: {
              type: "object",
              properties: {
                values: {
                  type: "object",
                  propertyNames: { type: "string" },
                  additionalProperties: { type: "number" },
                },
              },
              required: ["values"],
              additionalProperties: false,
            },
          },
          send: {
            unit: "widget",
            detail: {
              type: "object",
              properties: {
                values: {
                  type: "object",
                  propertyNames: { type: "string" },
                  additionalProperties: { type: "number" },
                },
              },
              required: ["values"],
              additionalProperties: false,
            },
          },
          launch: {
            unit: "unit",
            detail: {
              type: "object",
              properties: { unit: { type: "string" } },
              required: ["unit"],
              additionalProperties: false,
            },
          },
        },
      },
      "lf-slot": {
        owners: ["lf-playground"],
        content: "prose",
        attributes: { type: "object", properties: { id: { type: "string" } } },
      },
      "lf-checklist": {
        content: "members",
        attributes: { type: "object", properties: { id: { type: "string" } } },
        awaits: { value: "choose", all: "done" },
        verbs: {
          choose: {
            unit: "widget",
            unsent: true,
            record: { kind: "attribute", attr: "selected" },
            detail: {
              type: "object",
              properties: { value: { type: "array", items: { type: "string" } } },
              required: ["value"],
              additionalProperties: false,
            },
          },
          done: {
            unit: "widget",
            detail: { type: "object", properties: {}, additionalProperties: false },
          },
        },
      },
      "lf-check-item": {
        owners: ["lf-checklist"],
        content: "prose",
        attributes: { type: "object", properties: { id: { type: "string" } } },
      },
    };
    const doc = parseSourceDocument(
      `<main>` +
        `<lf-playground id="pg"><lf-slot id="s1">Slot 1</lf-slot></lf-playground>` +
        `<lf-checklist id="cl"><lf-check-item id="i1">Item 1</lf-check-item></lf-checklist>` +
        `</main>`,
    );
    const reading = createSourceReading(doc, reg);
    const view = createMemoryPageView({ document: doc, registry: reg });

    const res = admitEvents(
      view,
      [],
      [
        {
          kind: "action",
          id: "t1",
          author: "user",
          revision: 1,
          widget: "pg",
          verb: "tune",
          detail: { values: { a: 1, b: 2 } },
        },
        // Single-unit act is NOT a whole-widget send, so `t1` stays unsent
        {
          kind: "action",
          id: "l1",
          author: "user",
          revision: 1,
          widget: "pg",
          verb: "launch",
          detail: { unit: "s1" },
        },
        {
          kind: "comment",
          id: "c-before-send",
          author: "user",
          revision: 1,
          text: "Before send",
          anchor: { element: "pg" },
        },
        // Whole-widget send clears unsent work
        {
          kind: "action",
          id: "send1",
          author: "user",
          revision: 1,
          widget: "pg",
          verb: "send",
          detail: { values: { a: 1, b: 2 } },
        },
        {
          kind: "comment",
          id: "c-after-send",
          author: "user",
          revision: 1,
          text: "After send",
          anchor: { element: "pg" },
        },
        // One more tune after send keeps only the changed key `b`
        {
          kind: "action",
          id: "t2",
          author: "user",
          revision: 1,
          widget: "pg",
          verb: "tune",
          detail: { values: { a: 1, b: 9 } },
        },
        {
          kind: "comment",
          id: "c-after-tune2",
          author: "user",
          revision: 1,
          text: "After tune2",
          anchor: { element: "pg" },
        },
        // Undoing `send1` restores the full `t2` values as unsent
        { kind: "undo", id: "u-send", author: "user", undoes: "send1" },
        {
          kind: "comment",
          id: "c-after-undo",
          author: "user",
          revision: 1,
          text: "After undo send",
          anchor: { element: "pg" },
        },
        // Done with nothing picked records `picked: []` and its undo preserves both `picked: []` & `withdrawn`
        {
          kind: "action",
          id: "done-empty",
          author: "user",
          revision: 1,
          widget: "cl",
          verb: "done",
          detail: {},
          answered: true,
          says: "Marked answered",
        },
        {
          kind: "undo",
          id: "u-done",
          author: "user",
          undoes: "done-empty",
          answered: false,
        },
      ],
      { now: NOW },
    );
    expect(Result.isSuccess(res)).toBe(true);
    const events = Result.isSuccess(res) ? res.success : [];
    const byId = new Map(events.map((e) => [e.id, e]));

    expect(byId.get("c-before-send")?.facts?.unsent).toEqual([
      expect.objectContaining({ id: "t1", detail: { values: { a: 1, b: 2 } } }),
    ]);
    expect(byId.get("c-after-send")?.facts?.unsent).toBeUndefined();
    expect(byId.get("c-after-tune2")?.facts?.unsent).toEqual([
      expect.objectContaining({ id: "t2", detail: { values: { b: 9 } } }),
    ]);
    expect(byId.get("c-after-undo")?.facts?.unsent).toEqual([
      expect.objectContaining({ id: "t2", detail: { values: { a: 1, b: 9 } } }),
    ]);

    const work = pageWork(events, reading, 1);
    const facts = eventFacts(work, events);
    expect(facts.get("done-empty")?.["picked"]).toEqual([]);
    const undoDoneFacts = facts.get("u-done");
    expect(undoDoneFacts?.["picked"]).toEqual([]);
    const withdrawn = undoDoneFacts?.["withdrawn"] as Record<string, unknown>;
    expect(withdrawn["id"]).toBe("done-empty");
    expect(withdrawn["kind"]).toBe("action");
    expect(withdrawn["widget"]).toBe("cl");
    for (const kept of ["attempt", "attention", "facts", "meaning", "says"]) {
      expect(Object.hasOwn(withdrawn, kept)).toBe(false);
    }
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
        awaits: { value: "pick" },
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
          answered: true,
        },
        {
          kind: "action",
          id: "a2",
          author: "user",
          revision: 1,
          widget: "q1",
          verb: "pick",
          detail: { value: "b" },
          answered: true,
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
        awaits: { value: "pick" },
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
          answered: true,
        },
        {
          kind: "action",
          id: "a2",
          author: "user",
          revision: 1,
          widget: "q1",
          verb: "pick",
          detail: { value: "wait" },
          answered: true,
        },
        {
          kind: "undo",
          id: "u1",
          author: "user",
          undoes: "a2",
          answered: false,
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

  test.each([
    {
      at: "a row the asking widget draws",
      element: "choice",
      datum: "1",
      holds: false,
    },
    {
      at: "a part the asking widget draws",
      element: "choice",
      part: "1",
      holds: false,
    },
    { at: "words in the asking widget", element: "choice", quote: "Two", holds: true },
    { at: "a row in one of its options", element: "option", datum: "1", holds: true },
    {
      at: "a row of the evidence beside it",
      element: "chart",
      datum: "1",
      holds: true,
    },
  ])("a thread on $at holds the question: $holds", ({ at: _, holds, ...anchor }) => {
    expect(heldBy([choice], within)(anchor)).toEqual(holds ? [choice] : []);
    expect(discussedBy([choice], within)(anchor)).toEqual([choice]);
  });

  test("a thread on something around the question leaves it with the user", () => {
    expect(discussedBy([choice], within)({ element: "case" })).toEqual([choice]);
    expect(discussedBy([choice], within)({ element: "tabs" })).toEqual([]);
  });
});

describe("InForce, ClosureHistory, and ThreadAnswers boundary behavior", () => {
  const optionsState = stateDefinition(
    "lf-options",
    BOARD_AND_DRAFT_REG["lf-options"] as RegistryObject,
    (
      (BOARD_AND_DRAFT_REG["lf-options"] as RegistryObject)["verbs"] as Record<
        string,
        Record<string, unknown>
      >
    )["choose"]!,
  );
  const draftState = stateDefinition(
    "lf-draft",
    BOARD_AND_DRAFT_REG["lf-draft"] as RegistryObject,
    (
      (BOARD_AND_DRAFT_REG["lf-draft"] as RegistryObject)["verbs"] as Record<
        string,
        Record<string, unknown>
      >
    )["edit"]!,
  );
  const sendState = {
    unit: "widget" as const,
    detail: {
      type: "object",
      properties: {
        values: {
          type: "object",
          propertyNames: { type: "string" },
          additionalProperties: { type: "number" },
        },
      },
      required: ["values"],
      additionalProperties: false,
    },
  };

  test("InForce handles repeated admit, middle/tail withdraw, in-place and removing restate, and winners/unsent order", () => {
    const within = new Map<string, ReadonlyArray<string>>([
      ["o1", ["o1"]],
      ["o1-a", ["o1", "o1-a"]],
      ["o1-b", ["o1", "o1-b"]],
      ["d1", ["d1"]],
      ["pg", ["pg"]],
    ]);
    const walk = new InForce(within);
    const choose = (id: string, seq: number, value: ReadonlyArray<string>, rev = 1) =>
      ev({
        kind: "action",
        id,
        seq,
        ts: NOW,
        author: "user",
        revision: rev,
        widget: "o1",
        verb: "choose",
        detail: { value },
        meaning: {
          scope: "page",
          unit: "o1",
          depends: ["o1", ...value],
          state: optionsState,
        },
      });
    const draft = (id: string, seq: number, value: string, rev = 1) =>
      ev({
        kind: "action",
        id,
        seq,
        ts: NOW,
        author: "user",
        revision: rev,
        widget: "d1",
        verb: "edit",
        detail: { value },
        meaning: { scope: "page", unit: "d1", depends: ["d1"], state: draftState },
      });
    const tune = (id: string, seq: number, values: Record<string, number>) =>
      ev({
        kind: "action",
        id,
        seq,
        ts: NOW,
        author: "user",
        revision: 1,
        widget: "pg",
        verb: "tune",
        detail: { values },
        facts: { sent: false },
        meaning: { scope: "page", unit: "pg", depends: ["pg"], state: sendState },
      });
    const send = (id: string, seq: number, values: Record<string, number>) =>
      ev({
        kind: "action",
        id,
        seq,
        ts: NOW,
        author: "user",
        revision: 1,
        widget: "pg",
        verb: "send",
        detail: { values },
        meaning: { scope: "page", unit: "pg", depends: ["pg"], state: sendState },
      });

    walk.step(choose("a1", 1, ["o1-a", "o1-b"]));
    walk.step(draft("d-act", 2, "hello"));
    walk.step(choose("a2", 3, ["o1-a"]));
    walk.step(choose("a3", 4, ["o1-a", "o1-b"]));
    expect([...walk.winners().keys()]).toEqual([
      coordinateKey(["o1", "o1", "choose"]),
      coordinateKey(["d1", "d1", "edit"]),
    ]);
    expect(walk.winner(["o1", "o1", "choose"])?.id).toBe("a3");

    // Middle withdrawal keeps tail winner unchanged.
    expect(
      walk.step(
        ev({ kind: "undo", id: "u2", seq: 5, ts: NOW, author: "user", undoes: "a2" }),
      ),
    ).toEqual([]);
    expect(walk.winner(["o1", "o1", "choose"])?.id).toBe("a3");

    // Restating an option updates `a1` (non-tail) and `a3` (tail) in place.
    const restateOption = walk.step(
      ev({
        kind: "activation",
        id: "act2",
        seq: 6,
        ts: NOW,
        author: "page",
        revision: 2,
        activation: "r2",
        restated: ["o1-b"],
      }),
    );
    expect(restateOption).toHaveLength(1);
    expect(restateOption[0]!.after?.id).toBe("a3");
    expect(restateOption[0]!.after?.detail["value"]).toEqual(["o1-a"]);

    // Withdrawing tail `a3` skips already-withdrawn `a2` and lands on updated `a1`.
    const withdrawTail = walk.step(
      ev({ kind: "undo", id: "u3", seq: 7, ts: NOW, author: "user", undoes: "a3" }),
    );
    expect(withdrawTail).toHaveLength(1);
    expect(withdrawTail[0]!.before?.id).toBe("a3");
    expect(withdrawTail[0]!.after?.id).toBe("a1");
    expect(withdrawTail[0]!.after?.detail["value"]).toEqual(["o1-a"]);

    // Restating `d1` removes `d-act` (non-attribute record returns null reading).
    const restateDraft = walk.step(
      ev({
        kind: "activation",
        id: "act3",
        seq: 8,
        ts: NOW,
        author: "page",
        revision: 3,
        activation: "r3",
        restated: ["d1"],
      }),
    );
    expect(restateDraft).toHaveLength(1);
    expect(restateDraft[0]!.before?.id).toBe("d-act");
    expect(restateDraft[0]!.after).toBeNull();
    expect(walk.winner(["d1", "d1", "edit"])).toBeNull();

    // Emptying `o1` and re-admitting starts cleanly.
    walk.step(
      ev({ kind: "undo", id: "u1", seq: 9, ts: NOW, author: "user", undoes: "a1" }),
    );
    expect(walk.winner(["o1", "o1", "choose"])).toBeNull();
    walk.step(choose("a4", 10, ["o1-a"], 3));
    expect(walk.winner(["o1", "o1", "choose"])?.id).toBe("a4");

    // Sent stack tracks prior sent action after tail withdrawal so unsent diffs accurately.
    walk.step(send("s1", 11, { a: 1, b: 2 }));
    walk.step(send("s2", 12, { a: 1, b: 9 }));
    walk.step(tune("t1", 13, { a: 1, b: 9, c: 3 }));
    expect(walk.unsent().map((u) => [u.id, u.detail["values"]])).toEqual([
      ["t1", { c: 3 }],
    ]);
    walk.step(
      ev({ kind: "undo", id: "u-s2", seq: 14, ts: NOW, author: "user", undoes: "s2" }),
    );
    expect(walk.unsent().map((u) => [u.id, u.detail["values"]])).toEqual([
      ["t1", { b: 9, c: 3 }],
    ]);
  });

  test("ClosureHistory handles interleaved put/out, out-of-order revival, and duplicate withdrawal", () => {
    const answerAction = (id: string, seq: number, value: ReadonlyArray<string>) =>
      ev({
        kind: "action",
        id,
        seq,
        ts: NOW,
        author: "user",
        revision: 1,
        widget: "o1",
        verb: "choose",
        detail: { value },
        meaning: {
          scope: "page",
          unit: "o1",
          depends: ["o1", ...value],
          answer: "c1",
          state: optionsState,
        },
      });
    const base: Array<EventRecord> = [
      ev({
        kind: "comment",
        id: "c1",
        seq: 1,
        ts: NOW,
        author: "user",
        revision: 1,
        text: "Open",
      }),
      answerAction("a1", 2, ["o1-a"]),
      ev({
        kind: "reply",
        id: "r1",
        seq: 3,
        ts: NOW,
        author: "user",
        parent: "c1",
        revision: 1,
        text: "More",
      }),
      // `a2` supersedes `a1` (`out: [a1]`, `put: [a2]`).
      answerAction("a2", 4, ["o1-b"]),
      // Undoing `a2` withdraws `a2` (listed twice in `out`) and revives `a1` at out-of-order `place = 2`.
      ev({ kind: "undo", id: "u2", seq: 5, ts: NOW, author: "user", undoes: "a2" }),
    ];
    const openThread = buildThreads(base, new Map([["o1", ["o1"]]])).get("c1")!;
    // `a1` sits at seq 2 before `r1` at seq 3, so `r1` leaves the thread open while `a1` remains in closings.
    expect(openThread.resolved).toBeNull();
    expect(openThread.closings.map((c) => c.id)).toEqual(["a1"]);

    // Undoing `r1` removes the reopening reply, making revived `a1` the standing closing again.
    const resolvedThread = buildThreads(
      [
        ...base,
        ev({ kind: "undo", id: "ur1", seq: 6, ts: NOW, author: "user", undoes: "r1" }),
      ],
      new Map([["o1", ["o1"]]]),
    ).get("c1")!;
    expect(resolvedThread.resolved?.id).toBe("a1");
    expect(resolvedThread.answered_by?.id).toBe("a1");
    expect(resolvedThread.closings.map((c) => c.id)).toEqual(["a1"]);
  });

  test("threadQuestionReadings handles ThreadAnswers binary search boundaries for replies and closings", () => {
    const events: Array<EventRecord> = [
      ev({
        kind: "comment",
        id: "c1",
        seq: 1,
        ts: NOW,
        author: "agent",
        agent: "Codex",
        revision: 1,
        text: "Before first user reply?",
        question: true,
      }),
      ev({
        kind: "reply",
        id: "ep1",
        seq: 2,
        ts: NOW,
        author: "user",
        parent: "c1",
        revision: 1,
        text: "Typing",
        ephemeral: true,
      }),
      ev({
        kind: "reply",
        id: "u1",
        seq: 3,
        ts: NOW,
        author: "user",
        parent: "c1",
        revision: 1,
        text: "Answer 1",
      }),
      ev({
        kind: "reply",
        id: "q2",
        seq: 4,
        ts: NOW,
        author: "agent",
        agent: "Codex",
        parent: "c1",
        revision: 1,
        text: "Between user replies?",
        question: true,
      }),
      ev({
        kind: "reply",
        id: "u2",
        seq: 5,
        ts: NOW,
        author: "user",
        parent: "c1",
        revision: 1,
        text: "Answer 2",
      }),
      ev({
        kind: "resolve",
        id: "res1",
        seq: 6,
        ts: NOW,
        author: "user",
        thread: "c1",
        revision: 1,
      }),
      ev({
        kind: "reopen",
        id: "reo1",
        seq: 7,
        ts: NOW,
        author: "agent",
        thread: "c1",
        revision: 1,
      }),
      ev({
        kind: "reply",
        id: "q3",
        seq: 8,
        ts: NOW,
        author: "agent",
        agent: "Codex",
        parent: "c1",
        revision: 1,
        text: "Closed before reply?",
        question: true,
      }),
      ev({
        kind: "resolve",
        id: "res2",
        seq: 9,
        ts: NOW,
        author: "user",
        thread: "c1",
        revision: 1,
      }),
      ev({
        kind: "reopen",
        id: "reo2",
        seq: 10,
        ts: NOW,
        author: "agent",
        thread: "c1",
        revision: 1,
      }),
      ev({
        kind: "reply",
        id: "u3",
        seq: 11,
        ts: NOW,
        author: "user",
        parent: "c1",
        revision: 1,
        text: "After close",
      }),
      ev({
        kind: "reply",
        id: "q4",
        seq: 12,
        ts: NOW,
        author: "agent",
        agent: "Codex",
        parent: "c1",
        revision: 1,
        text: "After last user reply?",
        question: true,
      }),
    ];
    const structure = threadStructure(events);
    const threads = buildThreads(events, new Map(), structure);
    const reading = threadMarkupReading(events, EMPTY_COMPOSED_REGISTRY, structure);
    // Also exercise unsorted closings and an exact-boundary closing (`seq === asked`) on `q4`.
    const thread = threads.get("c1")!;
    thread.closings = [
      ...thread.closings.slice().reverse(),
      ev({
        kind: "resolve",
        id: "res-exact",
        seq: 12,
        ts: NOW,
        author: "user",
        thread: "c1",
        revision: 1,
      }),
    ];

    const byId = new Map(
      threadQuestionReadings(events, EMPTY_COMPOSED_REGISTRY, threads, reading).map(
        (q) => [q.id, q],
      ),
    );
    expect(byId.get("message:c1")?.answer?.event?.id).toBe("u1");
    expect(byId.get("message:c1")?.state).toBe("ended");
    expect(byId.get("message:q2")?.answer?.event?.id).toBe("u2");
    expect(byId.get("message:q2")?.state).toBe("ended");
    // `res2` (seq 9) precedes `u3` (seq 11), so `q3` (seq 8) is not settled by `u3` and has no next_actor.
    expect(byId.get("message:q3")?.answer).toBeNull();
    expect(byId.get("message:q3")?.next_actor).toBeNull();
    // `q4` (seq 12) has no later user reply and exact-seq closing (seq 12) does not close it.
    expect(byId.get("message:q4")?.answer).toBeNull();
    expect(byId.get("message:q4")?.next_actor).toBe("user");
  });
});
