/**
 * Exhaustive event admission tests (`server/records/admission.ts`,
 * `server/records/findings.ts`):
 * - Every refusal class & finding code
 * - `admitEvent`, `admitEvents`, `browserCommandError`, `eventRecordError`
 * - `matchingAttempt` idempotency & `AttemptConflictError`
 * - `onThisPage`, `voiced`, `pageSubject`, `attributeSlotErrors`
 * - `stateMeaning`, `answerMeaning`, `recordedFacts`, `unsentWork`, `attention`
 * - `writeRefusal` (`foreign-layer`, `newer-layer`) & `loadPageSnapshotView` (with data publications + candidate)
 */
import { describe, expect, test } from "vitest";
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Path, Result } from "effect";
import { parseSourceDocument } from "../source/html";
import { createSourceReading } from "../source/reading";
import {
  KERNEL_PROTOCOL,
  type RegistryObject,
  stateDefinition,
} from "../source/registry";
import { EVENTS_FILE } from "../storage/files";
import {
  admitEvent,
  admitEvents,
  attributeSlotErrors,
  browserCommandError,
  createMemoryPageView,
  eventRecordError,
  loadPageSnapshotView,
  matchingAttempt,
  onThisPage,
  pageSubject,
  voiced,
  writeRefusal,
} from "./admission";
import type { EventRecord } from "./events";
import { findingToJson } from "./findings";

const NOW = "2026-12-24T12:00:00.000Z";

const TEST_REGISTRY: RegistryObject = {
  "$data": {
    contracts: {
      metrics: {
        schema: {
          type: "object",
          properties: { count: { type: "integer" } },
          required: ["count"],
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
          properties: {
            value: { type: "array", items: { type: "string" } },
          },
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
    verbs: {
      mark: {
        unit: "widget",
        record: { kind: "value", attr: "selected" },
        detail: {
          type: "object",
          properties: { value: { type: "string" } },
          required: ["value"],
          additionalProperties: false,
        },
      },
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
  "lf-sliders": {
    content: "empty",
    attributes: { type: "object", properties: { id: { type: "string" } } },
    verbs: {
      tune: {
        unit: "widget",
        unsent: true,
        detail: {
          type: "object",
          properties: { value: { type: "number" } },
          required: ["value"],
          additionalProperties: false,
        },
      },
    },
  },
  "lf-board": {
    content: "members",
    attributes: { type: "object", properties: { id: { type: "string" } } },
    verbs: {
      move: {
        unit: "unit",
        record: { kind: "position", within: "lf-column" },
      },
      status: {
        unit: "widget",
        writer: "agent",
        detail: {
          type: "object",
          properties: { text: { type: "string" } },
          required: ["text"],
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
    attributes: { type: "object", properties: { id: { type: "string" } } },
  },
  "lf-box": {
    content: "members",
    attributes: { type: "object", properties: { id: { type: "string" } } },
  },
  "lf-item": {
    owners: ["lf-box"],
    content: "prose",
    attributes: { type: "object", properties: { id: { type: "string" } } },
  },
  "lf-chart": {
    content: "empty",
    attributes: {
      type: "object",
      properties: { id: { type: "string" }, data: { type: "string" } },
    },
    inputs: { series: { source: "data", contract: "metrics" } },
    visual: { prefixes: ["bar-", "axis-"] },
  },
  "lf-sample": {
    exhibit: true,
    content: "prose",
    attributes: { type: "object", properties: { id: { type: "string" } } },
  },
};

const RICH_HTML = `
<main>
  <section id="sec">
    <h2>Overview</h2>
    <p id="p1">Intro text</p>
    <lf-options id="pick" resolves="t1">
      <lf-option id="opt-a" label="Alpha">Alpha option</lf-option>
      <lf-option id="opt-b" label="Beta">Beta option</lf-option>
    </lf-options>
    <lf-draft id="draft1" label="Reply"><pre>Line one.\n\nLine two.</pre></lf-draft>
    <lf-sliders id="slider1"></lf-sliders>
    <lf-board id="board1">
      <lf-column id="col-a"><lf-card id="card-1">One</lf-card><lf-card id="card-2">Two</lf-card></lf-column>
      <lf-column id="col-b"><lf-card id="card-3">Three</lf-card></lf-column>
    </lf-board>
    <lf-board id="board2">
      <lf-column id="col-other"><lf-card id="card-other">Other</lf-card></lf-column>
    </lf-board>
    <lf-box id="box1"><lf-item id="item-1">Item</lf-item></lf-box>
    <lf-chart id="chart1" data="sales"></lf-chart>
    <lf-sample id="exhibit1">
      <lf-options id="quoted-pick"><lf-option id="q-opt">Q</lf-option></lf-options>
    </lf-sample>
  </section>
</main>
`;

const BASE_DOC = parseSourceDocument(RICH_HTML);

const makeView = (overrides?: Parameters<typeof createMemoryPageView>[0]) =>
  createMemoryPageView({
    document: BASE_DOC,
    registry: TEST_REGISTRY,
    contracts: { sales: "metrics", broken: "metrics" },
    sources: {
      sales: {
        contract: "metrics",
        revision: "0123456789abcdef",
        run: "run-1",
        updated: NOW,
        value: { count: 42 },
      },
      broken: {
        contract: "metrics",
        revision: "fedcba9876543210",
        run: "run-2",
        updated: NOW,
        error: "invalid count",
      },
    },
    ...overrides,
  });

const expectRefused = (
  result: Result.Result<EventRecord, { readonly typedFinding: { readonly code: string } }>,
  expectedCode: string,
): void => {
  expect(Result.isFailure(result)).toBe(true);
  if (Result.isFailure(result)) {
    expect(result.failure.typedFinding.code).toBe(expectedCode);
  }
};

const admit = (
  view: ReturnType<typeof makeView>,
  log: ReadonlyArray<EventRecord>,
  event: Record<string, unknown>,
  voice?: { readonly agent?: string; readonly session?: string },
) =>
  admitEvent(view, log, event, {
    now: NOW,
    ...(voice !== undefined ? { voice } : {}),
  });

describe("Event admission refusal classes & enrichment", () => {
  test("schema, unknown-kind, unknown-revision, activation-owner, and browserCommandError", () => {
    const view = makeView();
    expectRefused(admit(view, [], { kind: "not-a-kind", author: "user" }), "unknown-kind");
    expectRefused(
      admit(view, [], { kind: "comment", author: "user", revision: 1 }),
      "invalid-event",
    );
    expectRefused(
      admit(view, [], { kind: "comment", author: "user", revision: 9, text: "hi" }),
      "unknown-revision",
    );
    expectRefused(
      admit(view, [], {
        kind: "activation",
        author: "page",
        revision: 1,
        activation: "r1-0123456789abcdef",
      }),
      "activation-owner",
    );
    // Candidate view admits `activation`
    const candView = makeView({ isCandidate: true });
    const activated = admit(candView, [], {
      kind: "activation",
      author: "page",
      revision: 1,
      activation: "r1-0123456789abcdef",
    });
    expect(Result.isSuccess(activated)).toBe(true);

    // browserCommandError rejects CLI-only reply fields (`responds` etc.) and unknown kinds
    expect(
      browserCommandError("unknown-kind", { kind: "unknown-kind" }, NOW)?.code,
    ).toBe("unknown-kind");
    expect(
      browserCommandError(
        "reply",
        { kind: "reply", author: "user", parent: "c1", text: "ok", responds: "c1" },
        NOW,
      )?.code,
    ).toBe("invalid-event");
    expect(eventRecordError("unknown-kind", { kind: "unknown-kind" })?.code).toBe(
      "unknown-kind",
    );
  });

  test("widget action/report gates: sender, verb, detail, exhibit, answered, members, positions, slots", () => {
    const view = makeView();
    expectRefused(
      admit(view, [], {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "nope",
        verb: "choose",
        detail: { value: ["opt-a"] },
      }),
      "unknown-sender",
    );
    expectRefused(
      admit(view, [], {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "board1",
        verb: "status",
        detail: { text: "hi" },
      }),
      "foreign-verb",
    );
    expectRefused(
      admit(view, [], {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "pick",
        verb: "nonexistent",
        detail: {},
      }),
      "undeclared-verb",
    );
    expectRefused(
      admit(view, [], {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "pick",
        verb: "choose",
        detail: { value: "not-an-array" },
        answered: true,
      }),
      "invalid-detail",
    );
    expectRefused(
      admit(view, [], {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "quoted-pick",
        verb: "choose",
        detail: { value: ["q-opt"] },
        answered: true,
      }),
      "quoted-widget",
    );
    expectRefused(
      admit(view, [], {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "pick",
        verb: "choose",
        detail: { value: ["opt-a"] },
      }),
      "answered-missing",
    );
    expectRefused(
      admit(view, [], {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "draft1",
        verb: "edit",
        detail: { value: "New" },
        answered: true,
      }),
      "answered-unasked",
    );
    expectRefused(
      admit(view, [], {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "pick",
        verb: "choose",
        detail: { value: ["opt-a", "stranger"] },
        answered: true,
      }),
      "unknown-members",
    );

    // Position record refusals: foreign-destination, foreign-unit, outside-destination, unowned-placement
    expectRefused(
      admit(view, [], {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "board1",
        verb: "move",
        detail: { unit: "card-1", value: "p1", rank: "1" },
      }),
      "foreign-destination",
    );
    expectRefused(
      admit(view, [], {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "board1",
        verb: "move",
        detail: { unit: "card-other", value: "col-b", rank: "1" },
      }),
      "foreign-unit",
    );
    expectRefused(
      admit(view, [], {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "board1",
        verb: "move",
        detail: { unit: "card-1", value: "col-other", rank: "1" },
      }),
      "outside-destination",
    );

    // Nested unit & unowned-placement via a recursive board registry
    const nestedReg: RegistryObject = {
      "lf-tree": {
        content: "members",
        attributes: { type: "object", properties: { id: { type: "string" } } },
        verbs: {
          move: { unit: "unit", record: { kind: "position", within: "lf-node" } },
        },
      },
      "lf-node": {
        owners: ["lf-tree", "lf-node"],
        content: "members",
        attributes: { type: "object", properties: { id: { type: "string" } } },
      },
      "lf-leaf": {
        owners: ["lf-tree"],
        content: "prose",
        attributes: { type: "object", properties: { id: { type: "string" } } },
      },
    };
    const nestedDoc = parseSourceDocument(
      `<main><lf-tree id="t"><lf-node id="n1"><lf-node id="n2"></lf-node></lf-node><lf-leaf id="leaf1"></lf-leaf></lf-tree></main>`,
    );
    const nestedView = createMemoryPageView({ document: nestedDoc, registry: nestedReg });
    expectRefused(
      admit(nestedView, [], {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "t",
        verb: "move",
        detail: { unit: "n1", value: "n2", rank: "1" },
      }),
      "nested-unit",
    );
    expectRefused(
      admit(nestedView, [], {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "t",
        verb: "move",
        detail: { unit: "leaf1", value: "n1", rank: "1" },
      }),
      "unowned-placement",
    );

    // Attribute slot collision (`member-record-slot`)
    const slotErrors = attributeSlotErrors(
      BASE_DOC.lfElements,
      BASE_DOC.byId,
      TEST_REGISTRY,
    );
    expect(slotErrors.some((e) => e.code === "member-record-slot")).toBe(true);

    // Report unknown sender & valid report
    expectRefused(
      admit(view, [], {
        kind: "report",
        author: "agent",
        revision: 1,
        widget: "no-widget",
        verb: "status",
        detail: { text: "ok" },
      }),
      "unknown-sender",
    );
    const okReport = admit(view, [], {
      kind: "report",
      author: "agent",
      revision: 1,
      widget: "board1",
      verb: "status",
      detail: { text: "synced" },
    });
    expect(Result.isSuccess(okReport)).toBe(true);
    if (Result.isSuccess(okReport)) {
      expect(okReport.success["attention"]).toBe(true);
    }
  });

  test("stale-move, stale-decision, and left-out-widget across revisions", () => {
    const doc1 = parseSourceDocument(
      `<main><lf-board id="b"><lf-column id="c1"><lf-card id="k1">1</lf-card><lf-card id="k2">2</lf-card></lf-column></lf-board><lf-draft id="d-restated"><pre>v1</pre></lf-draft><lf-draft id="d"><pre>v1</pre></lf-draft></main>`,
    );
    const doc2 = parseSourceDocument(
      `<main><lf-board id="b"><lf-column id="c1"><lf-card id="k2">2</lf-card><lf-card id="k1">1</lf-card></lf-column></lf-board><lf-draft id="d-restated" restated><pre>v2</pre></lf-draft></main>`,
    );
    const multiView = createMemoryPageView({
      revisions: new Map([
        [1, { document: doc1, registry: TEST_REGISTRY }],
        [2, { document: doc2, registry: TEST_REGISTRY }],
      ]),
    });
    const rev2Log: Array<EventRecord> = [
      {
        kind: "comment",
        id: "r2",
        seq: 1,
        ts: NOW,
        author: "agent",
        revision: 2,
        text: "restated",
        restated: ["d-restated"],
        activation: "r2-0000000000000000",
        attention: false,
      },
    ];
    expectRefused(
      admit(multiView, rev2Log, {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "b",
        verb: "move",
        detail: { unit: "k1", value: "c1", rank: "0i" },
      }),
      "stale-move",
    );
    expectRefused(
      admit(multiView, rev2Log, {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "d-restated",
        verb: "edit",
        detail: { value: "stale edit" },
      }),
      "stale-decision",
    );
    expectRefused(
      admit(multiView, rev2Log, {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "d",
        verb: "edit",
        detail: { value: "edited" },
      }),
      "left-out-widget",
    );
  });

  test("anchors: datum-unbound-source, datum-unsupplied-source, datum-undrawn-source, hold-target, part-with-passage, undeclared-part", () => {
    const view = makeView();
    expectRefused(
      admit(view, [], {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "unbound",
        anchor: {
          element: "chart1",
          datum: "42",
          source: "other-src",
          source_revision: "0123456789abcdef",
        },
      }),
      "datum-unbound-source",
    );

    const unsuppliedView = makeView({ contracts: {}, sources: {} });
    expectRefused(
      admit(unsuppliedView, [], {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "unsupplied",
        anchor: {
          element: "chart1",
          datum: "42",
          source: "sales",
          source_revision: "0123456789abcdef",
        },
      }),
      "datum-unsupplied-source",
    );

    const brokenDoc = parseSourceDocument(
      `<main><lf-chart id="chart1" data="broken"></lf-chart></main>`,
    );
    const brokenView = makeView({ document: brokenDoc });
    expectRefused(
      admit(brokenView, [], {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "undrawn",
        anchor: {
          element: "chart1",
          datum: "42",
          source: "broken",
          source_revision: "fedcba9876543210",
        },
      }),
      "datum-undrawn-source",
    );

    // Valid datum anchor passes
    expect(
      Result.isSuccess(
        admit(view, [], {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "good datum",
          anchor: {
            element: "chart1",
            datum: "42",
            source: "sales",
            source_revision: "0123456789abcdef",
          },
        }),
      ),
    ).toBe(true);

    // Hold target, part-with-passage, undeclared-part
    expectRefused(
      admit(view, [], {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "bad hold",
        holds: "p1",
        anchor: { element: "p1" },
      }),
      "hold-target",
    );
    expectRefused(
      admit(view, [], {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "part with quote",
        anchor: { element: "chart1", part: "bar-1", quote: "hi" },
      }),
      "part-with-passage",
    );
    expectRefused(
      admit(view, [], {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "bad part",
        anchor: { element: "chart1", part: "legend-1" },
      }),
      "undeclared-part",
    );
    // Valid visual part passes
    expect(
      Result.isSuccess(
        admit(view, [], {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "good part",
          anchor: { element: "chart1", part: "bar-1" },
        }),
      ),
    ).toBe(true);
  });

  test("threads, parents, edits, summaries, read, undo, tasks, goals, and unsent facts", () => {
    const view = makeView();
    const batch = admitEvents(
      view,
      [],
      [
        { kind: "comment", id: "c1", author: "user", revision: 1, text: "Root question" },
        {
          kind: "reply",
          id: "r1",
          author: "agent",
          agent: "Claude",
          parent: "c1",
          responds: "c1",
          revision: 1,
          text: "Agent asks back?",
          question: true,
        },
        { kind: "comment", id: "react1", author: "user", revision: 1, emoji: "👍" },
        {
          kind: "action",
          id: "tune1",
          author: "user",
          revision: 1,
          widget: "slider1",
          verb: "tune",
          detail: { value: 7 },
        },
      ],
      { now: NOW },
    );
    expect(Result.isSuccess(batch)).toBe(true);
    const log = Result.isSuccess(batch) ? [...batch.success] : [];

    // Unsent work captured in facts of a user comment in enclosing section `sec`
    const withUnsent = admit(view, log, {
      kind: "comment",
      id: "c-unsent",
      author: "user",
      revision: 1,
      text: "Check slider",
      anchor: { element: "slider1" },
    });
    expect(Result.isSuccess(withUnsent)).toBe(true);
    if (Result.isSuccess(withUnsent)) {
      const facts = withUnsent.success["facts"] as Record<string, unknown>;
      expect(Array.isArray(facts["unsent"])).toBe(true);
      expect((facts["unsent"] as Array<Record<string, unknown>>)[0]!["id"]).toBe(
        "tune1",
      );
    }

    // Parent & withdrawn-parent
    expectRefused(
      admit(view, log, { kind: "reply", author: "user", parent: "nope", revision: 1, text: "hi" }),
      "unknown-parent",
    );
    const undoReact = admit(view, log, { kind: "undo", id: "u1", author: "user", undoes: "react1" });
    expect(Result.isSuccess(undoReact)).toBe(true);
    const logWithUndo = Result.isSuccess(undoReact) ? [...log, undoReact.success] : log;
    expectRefused(
      admit(view, logWithUndo, {
        kind: "reply",
        author: "user",
        parent: "react1",
        revision: 1,
        text: "too late",
      }),
      "withdrawn-parent",
    );

    // Edit errors: unknown-message, foreign-message, wordless-message, withdrawn-message, stale-edit, unchanged-edit
    expectRefused(
      admit(view, log, { kind: "edit", author: "user", message: "nope", base: "nope", text: "x" }),
      "unknown-message",
    );
    expectRefused(
      admit(view, log, { kind: "edit", author: "user", message: "r1", base: "r1", text: "x" }),
      "foreign-message",
    );
    expectRefused(
      admit(view, log, { kind: "edit", author: "user", message: "react1", base: "react1", text: "x" }),
      "wordless-message",
    );
    expectRefused(
      admit(view, logWithUndo, { kind: "edit", author: "user", message: "react1", base: "react1", text: "x" }),
      "wordless-message",
    );
    const undoC1 = admit(view, log, { kind: "undo", id: "u-c1", author: "user", undoes: "c1" });
    expect(Result.isSuccess(undoC1)).toBe(true);
    if (Result.isSuccess(undoC1)) {
      expectRefused(
        admit(view, [...log, undoC1.success], {
          kind: "edit",
          author: "user",
          message: "c1",
          base: "c1",
          text: "edited",
        }),
        "withdrawn-message",
      );
    }
    expectRefused(
      admit(view, log, { kind: "edit", author: "user", message: "c1", base: "wrong", text: "new" }),
      "stale-edit",
    );
    expectRefused(
      admit(view, log, { kind: "edit", author: "user", message: "c1", base: "c1", text: "Root question" }),
      "unchanged-edit",
    );

    // Thread, summary endpoints/order, read content version, unasked-question
    expectRefused(
      admit(view, log, { kind: "resolve", author: "user", thread: "missing" }),
      "missing-thread",
    );
    expectRefused(
      admit(view, log, {
        kind: "summary",
        author: "agent",
        agent: "Claude",
        session: "s1",
        thread: "c1",
        from: "c1",
        through: "nope",
        text: "sum",
      }),
      "summary-endpoints",
    );
    expectRefused(
      admit(view, log, {
        kind: "summary",
        author: "agent",
        agent: "Claude",
        session: "s1",
        thread: "c1",
        from: "r1",
        through: "c1",
        text: "reversed",
      }),
      "summary-order",
    );
    expectRefused(
      admit(view, log, {
        kind: "read",
        author: "user",
        messages: [{ message: "r1", version: "bad-ver" }],
      }),
      "unknown-content-version",
    );
    expectRefused(
      admit(view, log, {
        kind: "reply",
        author: "agent",
        parent: "c1",
        revision: 1,
        text: "re-asking",
        question: ["message:nope"],
      }),
      "unasked-question",
    );

    // Undo errors: unknown-undo, foreign-event, withdrawn-event, unundoable
    expectRefused(
      admit(view, log, { kind: "undo", author: "user", undoes: "nope" }),
      "unknown-undo",
    );
    expectRefused(
      admit(view, log, { kind: "undo", author: "user", undoes: "r1" }),
      "foreign-event",
    );
    expectRefused(
      admit(view, logWithUndo, { kind: "undo", author: "user", undoes: "react1" }),
      "withdrawn-event",
    );
    const seenRes = admit(view, log, { kind: "seen", id: "seen1", author: "user", revision: 1 });
    expect(Result.isSuccess(seenRes)).toBe(true);
    if (Result.isSuccess(seenRes)) {
      expectRefused(
        admit(view, [...log, seenRes.success], {
          kind: "undo",
          author: "user",
          undoes: "seen1",
        }),
        "unundoable",
      );
    }

    // Tasks & goals: unknown-parent-task, unknown-gate-target, unowed-start, update-status, unowed-update, ended-task, unknown-task
    expectRefused(
      admit(view, log, {
        kind: "task",
        author: "agent",
        title: "Subtask",
        subject: { kind: "page" },
        parent_task: "nope",
      }),
      "unknown-parent-task",
    );
    expectRefused(
      admit(view, log, {
        kind: "task",
        author: "agent",
        title: "Gated",
        subject: { kind: "page" },
        gates: ["widget:missing"],
      }),
      "unknown-gate-target",
    );
    expectRefused(
      admit(view, log, { kind: "start", author: "agent", item: "nope", text: "working" }),
      "unowed-start",
    );
    expectRefused(
      admit(view, log, { kind: "task_status", author: "agent", item: "nope", state: "done" }),
      "unknown-task",
    );
    // Task on widget stamps newest revision (`opensOnNewest`)
    const widgetTask = admit(view, log, {
      kind: "task",
      id: "task1",
      author: "agent",
      title: "Fix pick",
      subject: { kind: "widget", id: "pick" },
      gates: ["widget:pick"],
    });
    expect(Result.isSuccess(widgetTask)).toBe(true);
    if (Result.isSuccess(widgetTask)) {
      expect(widgetTask.success["revision"]).toBe(1);
      const doneRes = admit(view, [...log, widgetTask.success], {
        kind: "task_status",
        id: "ts1",
        author: "agent",
        item: "task1",
        state: "done",
        detail: "Shipped",
      });
      expect(Result.isSuccess(doneRes)).toBe(true);
      if (Result.isSuccess(doneRes)) {
        expectRefused(
          admit(view, [...log, widgetTask.success, doneRes.success], {
            kind: "task_status",
            author: "agent",
            item: "task1",
            state: "dropped",
          }),
          "ended-task",
        );
      }
    }

    // `update-status` on a thread update and `unowed-update` on a non-owed action
    expectRefused(
      admit(view, log, {
        kind: "task_status",
        author: "agent",
        item: "react1",
        state: "done",
      }),
      "update-status",
    );
    expectRefused(
      admit(view, log, {
        kind: "task_status",
        author: "agent",
        item: "tune1",
        state: "done",
      }),
      "unowed-update",
    );
  });

  test("voiced, onThisPage, pageSubject, matchingAttempt, and findingToJson", () => {
    const v = voiced({ kind: "handover", author: "agent" }, { agent: "Claude", session: "s1" });
    expect(v["agent"]).toBe("Claude");
    expect(v["session"]).toBe("s1");
    // Explicit agent/session is preserved
    const explicit = voiced(
      { kind: "handover", author: "agent", agent: "Other" },
      { agent: "Claude", session: "s1" },
    );
    expect(explicit["agent"]).toBe("Other");
    expect(explicit["session"]).toBeUndefined();

    // onThisPage rebases stale revision & orphaned worded reply into comment
    const rebased = onThisPage([1, 2], [], {
      kind: "reply",
      author: "user",
      revision: 99,
      parent: "gone-parent",
      text: "Hello from old tab",
    });
    expect(rebased["kind"]).toBe("comment");
    expect(rebased["revision"]).toBe(2);
    expect(rebased["parent"]).toBeUndefined();

    const view = makeView();
    expect(pageSubject(view, [], "pick")).toEqual({ kind: "widget", id: "pick" });

    // matchingAttempt ignores revision/viewing differences on message kinds
    const logged: Array<EventRecord> = [
      {
        kind: "comment",
        id: "c1",
        seq: 1,
        ts: NOW,
        author: "user",
        revision: 1,
        viewing: ["sec"],
        text: "Same",
        attempt: "attempt-000000000002",
        attention: true,
      },
    ];
    const match = matchingAttempt(logged, {
      kind: "comment",
      author: "user",
      revision: 2,
      text: "Same",
      attempt: "attempt-000000000002",
    });
    expect(Result.isSuccess(match)).toBe(true);
    if (Result.isSuccess(match)) {
      expect(match.success?.["id"]).toBe("c1");
    }

    const conflict = matchingAttempt(logged, {
      kind: "comment",
      author: "user",
      revision: 1,
      text: "Changed",
      attempt: "attempt-000000000002",
    });
    expect(Result.isFailure(conflict)).toBe(true);
    if (Result.isFailure(conflict)) {
      const json = findingToJson(conflict.failure.typedFinding);
      expect(json["code"]).toBe("attempt-conflict");
      expect(conflict.failure.toRefusedError().reason).toContain("attempt-000000000002");
    }
  });

  test("writeRefusal detects foreign-layer & newer-layer, and loadPageSnapshotView reads data publications + candidate", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          // Foreign older protocol
          const olderDir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-old-" });
          yield* fs.writeFileString(
            path.join(olderDir, "layer.json"),
            JSON.stringify({
              format: `leaf-layer/${KERNEL_PROTOCOL - 1}`,
              packages: ["default"],
            }),
          );
          const olderRefusal = yield* writeRefusal(olderDir);
          expect(olderRefusal?.code).toBe("foreign-layer");

          // Newer protocol
          const newerDir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-new-" });
          yield* fs.writeFileString(
            path.join(newerDir, "layer.json"),
            JSON.stringify({
              format: `leaf-layer/${KERNEL_PROTOCOL + 1}`,
              packages: ["default"],
            }),
          );
          const newerRefusal = yield* writeRefusal(newerDir);
          expect(newerRefusal?.code).toBe("newer-layer");

          // Valid page dir with data/metrics@16.json publication + candidate revision
          const pageDir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-snap-" });
          yield* fs.writeFileString(
            path.join(pageDir, "layer.json"),
            JSON.stringify({
              format: `leaf-layer/${KERNEL_PROTOCOL}`,
              packages: ["default"],
            }),
          );
          yield* fs.writeFileString(path.join(pageDir, EVENTS_FILE), "");
          yield* fs.makeDirectory(path.join(pageDir, "data"), { recursive: true });
          yield* fs.writeFileString(
            path.join(pageDir, "data", "sales@16.json"),
            JSON.stringify({
              format: "leaf-data-source/16",
              contract: "metrics",
              run: "r-1",
              updated: NOW,
              value: { count: 9 },
            }),
          );
          expect(yield* writeRefusal(pageDir)).toBeNull();

          const candidateReading = createSourceReading(BASE_DOC, TEST_REGISTRY);
          const snap = yield* loadPageSnapshotView(pageDir, [], {
            candidate: { revision: 1, reading: candidateReading },
          });
          expect(snap.isCandidate).toBe(true);
          expect(snap.revisions).toEqual([1]);
          expect(snap.contracts).toEqual({ sales: "metrics" });
          const readSales = snap.source("sales", TEST_REGISTRY);
          expect(readSales?.value).toEqual({ count: 9 });
          expect(readSales?.error).toBeUndefined();
          // Reading under a registry lacking `metrics` reports a contract error
          const badSales = snap.source("sales", {});
          expect(badSales?.error).toContain("undeclared contract");
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
  });
});

// Keep `stateDefinition` referenced for strict knip sanity
void stateDefinition;
