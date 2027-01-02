/**
 * Exhaustive event admission tests (`server/records/admission.ts`,
 * `server/records/findings.ts`):
 * - Every refusal class & finding code
 * - `admitEvent`, `admitEvents`, `browserCommandError`, `eventRecordError`
 * - `matchingAttempt` idempotency & `attempt-conflict`
 * - `onThisPage` (including explicit `revision: null`), `voiced`, `attributeSlotErrors`
 * - `Object.prototype` safety (`kind: "constructor"`, `thread: "toString"`, `id="constructor"`)
 * - Bound files (`files.json` + host grants) and 16-hex `valueRevision`
 * - `writeRefusal` (`older-protocol`, `newer-protocol`) & `loadPageSnapshotView`
 */
import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, FileSystem, Layer, Path, Result } from "effect";
import { deriveEventId } from "../../browser/runtime/shared/event-id";
import { describe, expect, test } from "vitest";
import playgroundRegistry from "../../packages/playground/registry.json";
import tableRegistry from "../../packages/table/registry.json";
import { valueRevision } from "../source/data";
import { parseSourceDocument } from "../source/html";
import { createSourceReading } from "../source/reading";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  KERNEL_PROTOCOL,
  stateDefinition,
} from "../source/registry";
import { RevisionCache } from "../source/revisions";
import { EVENTS_FILE, canonicalPath } from "../storage/files";
import { pageKeyOfCanonical, sha256Hex } from "../storage/state-home";
import {
  admitEvent,
  admitEvents,
  browserCommandError,
  createMemoryPageView,
  eventRecordError,
  loadPageSnapshotView,
  matchingAttempt,
  onThisPage,
  voiced,
  writeRefusal,
} from "./admission";
import { composeDefaultLayer } from "../source/registry-test-helpers";
import { type EventRecord, toEventRecord } from "./events";
import { type RefusedError, toStructuredFinding } from "../platform/refusals";
import { personWords } from "./findings";
import { attributeSlotErrors } from "./markup-checks";
import { pageReading } from "./projection";
import { buildThreads, unansweredUpdates } from "./threads";

const NOW = "2026-12-24T12:00:00.000Z";

const ev = (record: Record<string, unknown>): EventRecord =>
  toEventRecord({ attention: false, ...record });

const TEST_REGISTRY: ComposedRegistry = {
  ...EMPTY_COMPOSED_REGISTRY,
  $data: {
    description: "",
    contracts: {
      metrics: {
        description: "",
        schema: {
          type: "object",
          properties: { count: { type: "integer" } },
          required: ["count"],
        },
      },
      "text-document": {
        description: "",
        schema: {
          type: "object",
          properties: {
            key: { type: "string" },
            name: { type: "string" },
            text: { type: "string" },
            revision: { type: "string" },
          },
          required: ["key", "name", "text", "revision"],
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
        words: true,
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
  "lf-text-document": {
    content: "empty",
    attributes: {
      type: "object",
      properties: { id: { type: "string" }, source: { type: "string" } },
    },
    inputs: { file: { source: "source", contract: "text-document" } },
  },
  "lf-sample": {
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
    supplied: new Set(["sales", "broken"]),
    sources: new Map([
      [
        "sales",
        {
          contract: "metrics",
          revision: "0123456789abcdef",
          updated: NOW,
          value: { count: 42 },
        },
      ],
      [
        "broken",
        {
          contract: "metrics",
          revision: "fedcba9876543210",
          updated: NOW,
          error: "invalid count",
        },
      ],
    ]),
    ...overrides,
  });

const expectRefused = (
  result: Result.Result<EventRecord, RefusedError>,
  expectedCode: string,
): void => {
  expect(Result.isFailure(result)).toBe(true);
  if (Result.isFailure(result)) {
    expect(result.failure.findings![0]!.code).toBe(expectedCode);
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

test.each(["on the page once it is settled", "in a thread once that has closed"])(
  "tells the agent of an answer cleared %s",
  (where) => {
    const inThread = where.startsWith("in a thread");
    const registry = composeDefaultLayer();
    const question = (settled = "") =>
      `<lf-options id="date"${settled}><lf-option id="sat" label="Sat">Sat</lf-option></lf-options>`;
    const view = createMemoryPageView({
      revisions: new Map(
        [question(), question(" settled")].map((html, at) => [
          at + 1,
          createSourceReading(
            parseSourceDocument(`<main>${inThread ? "<p>Hi.</p>" : html}</main>`),
            registry,
          ),
        ]),
      ),
    });
    const log: Array<EventRecord> = [];
    const append = (event: Record<string, unknown>) => {
      const { success } = admit(view, log, { author: "user", ...event }) as {
        readonly success: EventRecord;
      };
      log.push(success);
      return success;
    };
    const choose = (revision: number, value: ReadonlyArray<string> | null) =>
      append({
        ...{ kind: "action", revision, widget: "date", verb: "choose" },
        detail: { value },
      });
    const asked = inThread
      ? append({ kind: "comment", author: "agent", revision: 1, text: question() })
      : null;
    const picked = choose(1, ["sat"]);
    append(
      asked
        ? { kind: "resolve", author: "agent", thread: asked.id }
        : { kind: "task_status", author: "agent", item: picked.id, state: "done" },
    );

    const cleared = choose(2, null);
    expect(cleared.attention).toBe(true);
    expect(append({ kind: "undo", undoes: cleared.id }).attention).toBe(true);
  },
);

test.each([
  ["settled", ' settled=""', "", true],
  ["still asking", "", "", false],
  ["settled in a sample", ' settled=""', "interactive", false],
])(
  "tells the agent of a cleared answer that only the markup held where the question is %s",
  (_, settled, sample, told) => {
    const registry = composeDefaultLayer();
    const options = `<lf-options id="date"${settled}><lf-option id="sat" label="Sat" selected>Sat</lf-option></lf-options>`;
    const html = sample
      ? `<lf-sample id="kit" label="Kit" ${sample}>${options}</lf-sample>`
      : options;
    const reading = createSourceReading(
      parseSourceDocument(`<main>${html}</main>`),
      registry,
    );
    const cleared = admit(
      createMemoryPageView({ revisions: new Map([[1, reading]]) }),
      [],
      {
        ...{ kind: "action", author: "user", revision: 1, widget: "date" },
        ...{ verb: "choose", detail: { value: null } },
      },
    );
    expect(cleared).toMatchObject({ success: { attention: told } });
  },
);

describe("Event admission refusal classes & enrichment", () => {
  test("schema, unknown-kind, unknown-revision, activation-owner, and browserCommandError", () => {
    const view = makeView();
    expectRefused(
      admit(view, [], { kind: "not-a-kind", author: "user" }),
      "unknown-kind",
    );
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
    const candView = makeView({ isCandidate: true });
    const activated = admit(candView, [], {
      kind: "activation",
      author: "page",
      revision: 1,
      activation: "r1-0123456789abcdef",
    });
    expect(Result.isSuccess(activated)).toBe(true);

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
    const badAttempt = browserCommandError(
      "comment",
      {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "hi",
        attempt: "short",
      },
      NOW,
    );
    expect(badAttempt?.code).toBe("invalid-event");
    expect(badAttempt?.text).toContain(" at /attempt:");
    expect(eventRecordError("unknown-kind", { kind: "unknown-kind" })?.code).toBe(
      "unknown-kind",
    );
  });

  test("Object.prototype safety: kind='constructor', thread='toString', id='constructor'", () => {
    const ctorDoc = parseSourceDocument(
      `<main><section id="constructor"><h2>Ctor</h2><p>Body words</p></section></main>`,
    );
    const view = makeView({ document: ctorDoc });

    // `kind: "constructor"` refuses cleanly instead of touching Object.prototype.constructor
    expect(browserCommandError("constructor", { kind: "constructor" }, NOW)?.code).toBe(
      "unknown-kind",
    );
    expect(eventRecordError("constructor", { kind: "constructor" })?.code).toBe(
      "unknown-kind",
    );
    expectRefused(
      admit(view, [], { kind: "constructor", author: "user" }),
      "unknown-kind",
    );

    // `thread: "toString"` / `"constructor"` refuse cleanly as `missing-thread`
    for (const badThread of ["toString", "constructor", "__proto__"]) {
      expectRefused(
        admit(view, [], { kind: "resolve", author: "user", thread: badThread }),
        "missing-thread",
      );
      expectRefused(
        admit(view, [], { kind: "reopen", author: "user", thread: badThread }),
        "missing-thread",
      );
      expectRefused(
        admit(view, [], {
          kind: "task",
          author: "agent",
          title: "Task",
          subject: { kind: "thread", id: badThread },
        }),
        "missing-thread",
      );
    }

    // Commenting on `<section id="constructor">` succeeds without throwing
    const commentOnCtor = admit(view, [], {
      kind: "comment",
      author: "user",
      revision: 1,
      text: "About constructor section",
      anchor: { element: "constructor" },
    });
    expect(Result.isSuccess(commentOnCtor)).toBe(true);
    if (Result.isSuccess(commentOnCtor)) {
      expect(commentOnCtor.success.facts?.element?.name).toBe("Ctor");
    }

    // An element's words are cut to 400 characters past its name, an emoji counting once.
    const long = parseSourceDocument(
      `<main><section id="s"><h2>${"🍃".repeat(9)}</h2><p>${"😀 ".repeat(205)}</p></section></main>`,
    );
    const onLong = admit(
      createMemoryPageView({ document: long, registry: TEST_REGISTRY }),
      [],
      {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "About a long section",
        anchor: { element: "s" },
      },
    );
    expect(Result.getOrThrow(onLong).facts?.element?.excerpt).toBe(
      `${"🍃".repeat(9)}${" 😀".repeat(199)}…`,
    );
  });

  test("widget action gates: sender, verb, detail, demo, members, positions, slots", () => {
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
        widget: "pick",
        verb: "nonexistent",
        detail: {},
      }),
      "undeclared-verb",
    );
    const badDetail = admit(view, [], {
      kind: "action",
      author: "user",
      revision: 1,
      widget: "pick",
      verb: "choose",
      detail: { value: "not-an-array" },
    });
    expectRefused(badDetail, "invalid-detail");
    if (Result.isFailure(badDetail)) {
      expect(badDetail.failure.findings![0]!.text).toContain(" at /value:");
    }
    expectRefused(
      admit(view, [], {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "quoted-pick",
        verb: "choose",
        detail: { value: ["q-opt"] },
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
        detail: { value: ["opt-a", "stranger"] },
      }),
      "unknown-members",
    );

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

    const nestedReg: ComposedRegistry = {
      ...EMPTY_COMPOSED_REGISTRY,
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
    const nestedView = createMemoryPageView({
      document: nestedDoc,
      registry: nestedReg,
    });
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

    const slotErrors = attributeSlotErrors(
      BASE_DOC.lfElements,
      BASE_DOC.byId,
      TEST_REGISTRY,
    );
    expect(slotErrors.some((e) => e.code === "member-record-slot")).toBe(true);
  });

  test("stale-decision and left-out-widget across revisions", () => {
    const doc1 = parseSourceDocument(
      `<main><lf-board id="b"><lf-column id="c1"><lf-card id="k1">1</lf-card><lf-card id="k2">2</lf-card></lf-column><lf-column id="c2"></lf-column></lf-board><lf-draft id="d-invalidated"><pre>v1</pre></lf-draft><lf-draft id="d"><pre>v1</pre></lf-draft></main>`,
    );
    const doc2 = parseSourceDocument(
      `<main><lf-board id="b"><lf-column id="c1"><lf-card id="k2">2</lf-card><lf-card id="k1">1</lf-card></lf-column></lf-board><lf-draft id="d-invalidated" invalidated><pre>v2</pre></lf-draft></main>`,
    );
    const multiView = createMemoryPageView({
      revisions: new Map([
        [1, createSourceReading(doc1, TEST_REGISTRY)],
        [2, createSourceReading(doc2, TEST_REGISTRY)],
      ]),
    });
    const rev2Log: Array<EventRecord> = [
      ev({
        kind: "activation",
        id: "r2",
        seq: 1,
        ts: NOW,
        author: "page",
        revision: 2,
        invalidated: ["d-invalidated"],
        activation: "r2-0000000000000000",
      }),
    ];
    expectRefused(
      admit(multiView, rev2Log, {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "b",
        verb: "move",
        detail: { unit: "k1", value: "c2", rank: "i" },
      }),
      "left-out-widget",
    );
    // A board renamed around the same columns no longer holds the move's.
    const renamed = createMemoryPageView({
      revisions: new Map([
        [1, createSourceReading(doc1, TEST_REGISTRY)],
        [
          2,
          createSourceReading(
            parseSourceDocument(
              `<main><lf-board id="b2"><lf-column id="c1"><lf-card id="k1">1</lf-card></lf-column><lf-column id="c2"></lf-column></lf-board></main>`,
            ),
            TEST_REGISTRY,
          ),
        ],
      ]),
    });
    expectRefused(
      admit(renamed, rev2Log, {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "b",
        verb: "move",
        detail: { unit: "k1", value: "c2", rank: "i" },
      }),
      "left-out-widget",
    );
    expectRefused(
      admit(multiView, rev2Log, {
        kind: "action",
        author: "user",
        revision: 1,
        widget: "d-invalidated",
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
    // Another browser's unread edit doesn't hide what the agent did since.
    const drafts = createMemoryPageView({ document: doc1, registry: TEST_REGISTRY });
    for (const [widget, code] of [
      ["d-invalidated", "stale-decision"],
      ["d", "left-out-widget"],
    ] as const) {
      const edit = (browser: string, value: string) => ({
        kind: "action",
        author: "user",
        revision: 1,
        widget,
        verb: "edit",
        detail: { value },
        attempt: browser.repeat(64),
        through_seq: 0,
      });
      const laptop = Result.getOrThrow(admit(drafts, [], edit("a", "Laptop")));
      const log = [laptop, { ...rev2Log[0]!, seq: 2 }];
      expectRefused(admit(multiView, log, edit("b", "Phone")), code);
    }
  });

  test("a pick whose every option a revision invalidated gives way to the markup", () => {
    const page = (felt = "", steel = "") =>
      parseSourceDocument(
        `<main><lf-options id="roof"><lf-option id="felt"${felt}>Felt</lf-option><lf-option id="steel"${steel}>Steel</lf-option></lf-options></main>`,
      );
    const documents = [page(), page(" invalidated", " selected")];
    const view = createMemoryPageView({
      revisions: new Map(
        documents.map((document, at) => [
          at + 1,
          createSourceReading(document, TEST_REGISTRY),
        ]),
      ),
    });
    const pick = {
      kind: "action",
      author: "user",
      revision: 1,
      widget: "roof",
      verb: "choose",
    } as const;
    const rewritten = ev({
      kind: "activation",
      id: "r2",
      seq: 2,
      ts: NOW,
      author: "page",
      revision: 2,
      invalidated: ["felt"],
      activation: "r2-0000000000000000",
    });
    const reads = (
      ...picks: Array<{ value: Array<string>; words?: Array<string> }>
    ) => {
      const log: Array<EventRecord> = [];
      for (const detail of picks) {
        const logged = admit(view, log, { ...pick, detail });
        if (Result.isFailure(logged)) throw logged.failure;
        log.push(logged.success);
      }
      const { projection } = pageReading(
        createSourceReading(documents[1]!, TEST_REGISTRY),
        [...log, { ...rewritten, seq: log.length + 1 }],
        2,
      );
      return [...projection.actions.values()].map(({ event }) => event.detail);
    };
    expect(reads({ value: ["felt"] })).toEqual([]);
    expect(reads({ value: ["steel"] }, { value: ["felt"] })).toEqual([]);
    expect(reads({ value: ["felt", "steel"] })).toEqual([{ value: ["steel"] }]);
    expect(reads({ value: ["felt"], words: ["Slate"] })).toEqual([
      { value: [], words: ["Slate"] },
    ]);
    // A pick the user emptied themselves is still their answer.
    expect(reads({ value: ["felt"] }, { value: [] })).toEqual([{ value: [] }]);
    // From a tab still showing the revision it was rewritten on.
    expectRefused(
      admit(view, [rewritten], { ...pick, detail: { value: ["felt"] } }),
      "stale-decision",
    );
  });

  test("unread-action: only over another's later action on the same thing", () => {
    const view = makeView();
    const act = (widget: string, verb: string, detail: object, more: object = {}) => ({
      kind: "action",
      author: "user",
      revision: 1,
      widget,
      verb,
      detail,
      ...more,
    });
    const logged = (result: ReturnType<typeof admit>) => {
      if (Result.isFailure(result)) throw new Error(result.failure.message);
      return result.success;
    };
    // An attempt is its browser's id and then the gesture's own.
    const by = (browser: string, gesture: string) => ({
      attempt: browser.repeat(32) + gesture.repeat(32),
    });
    const edit = (value: string, more: object) =>
      act("draft1", "edit", { value }, more);
    const laptop = logged(admit(view, [], edit("Laptop", by("a", "1"))));
    const log = [laptop];
    expectRefused(
      admit(view, log, edit("Phone", { ...by("b", "1"), through_seq: 0 })),
      "unread-action",
    );
    // Read, sent by any tab of this browser, by one that keeps no id, or from a writer
    // that says nothing of its reading.
    for (const more of [
      { ...by("b", "1"), through_seq: 1 },
      { ...by("a", "2"), through_seq: 0 },
      { attempt: "3".repeat(32), through_seq: 0 },
      by("b", "1"),
    ])
      expect(logged(admit(view, log, edit("Phone", more)))).not.toHaveProperty(
        "through_seq",
      );
    // One whose browser keeps no id is still another browser's.
    const nameless = [
      logged(admit(view, [], edit("Laptop", { attempt: "3".repeat(32) }))),
    ];
    expectRefused(
      admit(view, nameless, edit("Phone", { ...by("b", "1"), through_seq: 0 })),
      "unread-action",
    );
    // An action no browser sent refuses nobody.
    const unsigned = [logged(admit(view, [], edit("Script", {})))];
    logged(admit(view, unsigned, edit("Phone", { ...by("b", "1"), through_seq: 0 })));
    // Sent again, the action the log holds is the answer, whatever came after it.
    const again = matchingAttempt(
      log,
      edit("Laptop", { ...by("a", "1"), through_seq: 0 }),
    );
    expect(Result.getOrThrow(again)?.id).toBe(laptop.id);

    // Each card is a thing of its own.
    const move = (unit: string, more: object = {}) =>
      act("board1", "move", { unit, value: "col-b", rank: "zi" }, more);
    const moved = [logged(admit(view, [], move("card-1", by("a", "1"))))];
    const phone = { ...by("b", "1"), through_seq: 0 };
    logged(admit(view, moved, move("card-2", phone)));
    expectRefused(admit(view, moved, move("card-1", phone)), "unread-action");

    // Taken back, an action refuses nobody.
    const undo = { kind: "undo", author: "user", undoes: moved[0]!.id };
    const undone = [...moved, logged(admit(view, moved, undo))];
    logged(admit(view, undone, move("card-1", phone)));

    // Done on a table sets every row, one it left alone too.
    const table = createMemoryPageView({
      document: parseSourceDocument(
        `<main><lf-table id="t" answers="Yes, No"><table><tbody><tr id="row-1" data-recommended="No"><td>First</td></tr></tbody></table></lf-table></main>`,
      ),
      registry: composeDefaultLayer([tableRegistry], ["widgets/lf-table.js"]),
    });
    const done = act(
      "t",
      "done",
      { answered: {}, changed: [], left: { "row-1": "No" } },
      by("a", "1"),
    );
    expectRefused(
      admit(
        table,
        [logged(admit(table, [], done))],
        act("t", "mark", { row: "row-1", answer: "Yes" }, phone),
      ),
      "unread-action",
    );

    // A form's settings and its answer are each refused over another's of the same kind.
    const form = createMemoryPageView({
      document: parseSourceDocument(
        `<main><lf-playground id="p"><form><input name="note"><button>Send</button></form></lf-playground></main>`,
      ),
      registry: composeDefaultLayer([playgroundRegistry], ["widgets/lf-playground.js"]),
    });
    const tune = (more: object) => act("p", "tune", { values: { note: "x" } }, more);
    const send = (more: object) =>
      act("p", "choose", { values: { note: "x" }, changed: ["note"] }, more);
    for (const first of [tune, send])
      for (const late of [tune, send]) {
        const result = admit(
          form,
          [logged(admit(form, [], first(by("a", "1"))))],
          late(phone),
        );
        if (first === late) expectRefused(result, "unread-action");
        else logged(result);
      }
  });

  test("anchors: item-unbound-source, item-unsupplied-source, item-undrawn-source, hold-target, part-with-passage, undeclared-part", () => {
    const view = makeView();
    expectRefused(
      admit(view, [], {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "unbound",
        anchor: {
          element: "chart1",
          item: "42",
          source: "other-src",
          source_revision: "0123456789abcdef",
        },
      }),
      "item-unbound-source",
    );

    const unsuppliedView = makeView({ supplied: new Set(), sources: new Map() });
    expectRefused(
      admit(unsuppliedView, [], {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "unsupplied",
        anchor: {
          element: "chart1",
          item: "42",
          source: "sales",
          source_revision: "0123456789abcdef",
        },
      }),
      "item-unsupplied-source",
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
          item: "42",
          source: "broken",
          source_revision: "fedcba9876543210",
        },
      }),
      "item-undrawn-source",
    );

    expect(
      Result.isSuccess(
        admit(view, [], {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "good datum",
          anchor: {
            element: "chart1",
            item: "42",
            source: "sales",
            source_revision: "0123456789abcdef",
          },
        }),
      ),
    ).toBe(true);

    expect(
      Result.isSuccess(
        admit(view, [], {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "held, pressed on its picture",
          holds: "chart1",
          anchor: { element: "chart1", shown: { excerpt: "Pressed here" } },
        }),
      ),
    ).toBe(true);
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

  test("threads, parents, edits, summaries, read, undo, tasks, and goals", () => {
    const view = makeView();
    const batch = admitEvents(
      view,
      [],
      [
        {
          kind: "comment",
          id: "c1",
          author: "user",
          revision: 1,
          text: "Root question",
        },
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

    expectRefused(
      admit(view, log, {
        kind: "reply",
        author: "user",
        parent: "nope",
        revision: 1,
        text: "hi",
      }),
      "unknown-parent",
    );
    const undoReact = admit(view, log, {
      kind: "undo",
      id: "u1",
      author: "user",
      undoes: "react1",
    });
    expect(Result.isSuccess(undoReact)).toBe(true);
    const logWithUndo = Result.isSuccess(undoReact) ? [...log, undoReact.success] : log;
    const late = { kind: "reply", parent: "react1", revision: 1 };
    expectRefused(
      admit(view, logWithUndo, { ...late, author: "agent", text: "too late" }),
      "withdrawn-parent",
    );
    expectRefused(
      admit(view, logWithUndo, { ...late, author: "user", emoji: "👍" }),
      "withdrawn-parent",
    );
    const typed = admit(view, logWithUndo, { ...late, author: "user", text: "mine" });
    expect(Result.isSuccess(typed)).toBe(true);

    expectRefused(
      admit(view, log, {
        kind: "edit",
        author: "user",
        message: "nope",
        base: "nope",
        text: "x",
      }),
      "unknown-message",
    );
    expectRefused(
      admit(view, log, {
        kind: "edit",
        author: "user",
        message: "r1",
        base: "r1",
        text: "x",
      }),
      "foreign-message",
    );
    expectRefused(
      admit(view, log, {
        kind: "edit",
        author: "user",
        message: "react1",
        base: "react1",
        text: "x",
      }),
      "wordless-message",
    );
    const undoC1 = admit(view, log, {
      kind: "undo",
      id: "u-c1",
      author: "user",
      undoes: "c1",
    });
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
      admit(view, log, {
        kind: "edit",
        author: "user",
        message: "c1",
        base: "wrong",
        text: "new",
      }),
      "stale-edit",
    );
    expectRefused(
      admit(view, log, {
        kind: "edit",
        author: "user",
        message: "c1",
        base: "c1",
        text: "Root question",
      }),
      "unchanged-edit",
    );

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
    const seenRes = admit(view, log, {
      kind: "seen",
      id: "seen1",
      author: "user",
      revision: 1,
    });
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
        blocks: ["widget:missing"],
      }),
      "unknown-gate-target",
    );
    expectRefused(
      admit(view, log, {
        kind: "task_status",
        author: "agent",
        item: "nope",
        state: "running",
        detail: "working",
      }),
      "not-pending-start",
    );
    expectRefused(
      admit(view, log, {
        kind: "task_status",
        author: "agent",
        item: "nope",
        state: "done",
      }),
      "unknown-task",
    );
    const widgetTask = admit(view, log, {
      kind: "task",
      id: "task1",
      author: "agent",
      title: "Fix pick",
      subject: { kind: "widget", id: "pick" },
      blocks: ["widget:pick"],
    });
    expect(Result.isSuccess(widgetTask)).toBe(true);
    if (Result.isSuccess(widgetTask)) {
      expect(widgetTask.success.revision).toBe(1);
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
      "not-pending-update",
    );
  });

  test("voiced, onThisPage (including revision: null), and matchingAttempt", () => {
    const v = voiced(
      { kind: "handoff", author: "agent" },
      { agent: "Claude", session: "s1" },
    );
    expect(v["agent"]).toBe("Claude");
    expect(v["session"]).toBe("s1");
    const explicit = voiced(
      { kind: "handoff", author: "agent", agent: "Other" },
      { agent: "Claude", session: "s1" },
    );
    expect(explicit["agent"]).toBe("Other");
    expect(explicit["session"]).toBeUndefined();

    // onThisPage rebases stale revision, explicit `revision: null`, & orphaned worded reply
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

    const nullRev = onThisPage([1, 2], [], {
      kind: "comment",
      author: "user",
      revision: null,
      text: "Message with null revision",
    });
    expect(nullRev["revision"]).toBe(2);

    const logged: Array<EventRecord> = [
      ev({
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
      }),
    ];
    const match = matchingAttempt(logged, {
      kind: "comment",
      author: "user",
      revision: 2,
      text: "Same",
      attempt: "attempt-000000000002",
    });
    expect(Result.isSuccess(match)).toBe(true);
    if (Result.isSuccess(match)) expect(match.success?.id).toBe("c1");

    const conflict = matchingAttempt(logged, {
      kind: "comment",
      author: "user",
      revision: 1,
      text: "Changed",
      attempt: "attempt-000000000002",
    });
    expect(Result.isFailure(conflict)).toBe(true);
    if (Result.isFailure(conflict)) {
      expect(conflict.failure.findings![0]!.code).toBe("attempt-conflict");
      expect(conflict.failure.message).toContain("attempt-000000000002");
    }
  });

  test("writeRefusal, bound files (files.json + host grants), and data-source valueRevision", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          const olderDir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-old-" });
          yield* fs.writeFileString(
            path.join(olderDir, "layer.json"),
            JSON.stringify({
              format: "leaf-layer/0.1",
              packages: ["default"],
            }),
          );
          expect((yield* writeRefusal(olderDir))?.code).toBe("older-protocol");

          const newerDir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-new-" });
          yield* fs.writeFileString(
            path.join(newerDir, "layer.json"),
            JSON.stringify({
              format: "leaf-layer/999.0",
              packages: ["default"],
            }),
          );
          expect((yield* writeRefusal(newerDir))?.code).toBe("newer-protocol");

          // Page with data/sales.json (valid), data/broken.json (invalid value),
          // and files.json binding an in-page file, a host-granted external file,
          // and an ungranted external file.
          const stateRoot = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-state-",
          });
          const externalDir = yield* fs.makeTempDirectoryScoped({
            prefix: "leaf-ext-",
          });
          const pageDir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-snap-" });
          const resolvedPageDir = yield* canonicalPath(pageDir);
          const resolvedExternalDir = yield* canonicalPath(externalDir);

          const grantedFile = path.join(resolvedExternalDir, "granted.txt");
          const ungrantedFile = path.join(resolvedExternalDir, "ungranted.txt");
          yield* fs.writeFileString(grantedFile, "external line 1\n");
          yield* fs.writeFileString(ungrantedFile, "secret\n");
          yield* fs.writeFileString(
            path.join(resolvedPageDir, "notes.md"),
            "line 1\nline 2\n",
          );

          yield* fs.writeFileString(
            path.join(resolvedPageDir, "layer.json"),
            JSON.stringify({
              format: `leaf-layer/${KERNEL_PROTOCOL}`,
              packages: ["default"],
            }),
          );
          yield* fs.writeFileString(path.join(resolvedPageDir, EVENTS_FILE), "");
          yield* fs.makeDirectory(path.join(resolvedPageDir, "data"), {
            recursive: true,
          });
          const brokenValue = { count: "not-an-integer" };
          yield* fs.writeFileString(
            path.join(resolvedPageDir, "data", "sales.json"),
            JSON.stringify({
              contract: "metrics",
              run: "r-1",
              updated: NOW,
              value: { count: 9 },
            }),
          );
          yield* fs.writeFileString(
            path.join(resolvedPageDir, "data", "broken.json"),
            JSON.stringify({
              contract: "metrics",
              run: "r-2",
              updated: NOW,
              value: brokenValue,
            }),
          );
          yield* fs.writeFileString(
            path.join(resolvedPageDir, "data", "torn.json"),
            '{"contract": "metrics",',
          );
          yield* fs.writeFileString(
            path.join(resolvedPageDir, "files.json"),
            JSON.stringify({
              bindings: {
                notes: { path: "notes.md", text: true },
                outside: { path: grantedFile, text: true },
                denied: { path: ungrantedFile, text: true },
              },
            }),
          );

          const hostGrantsDir = path.join(stateRoot, "leaf", "file-bindings");
          yield* fs.makeDirectory(hostGrantsDir, { recursive: true });
          yield* fs.writeFileString(
            path.join(hostGrantsDir, `${pageKeyOfCanonical(resolvedPageDir)}.json`),
            JSON.stringify({
              bindings: { outside: { path: grantedFile, text: true } },
            }),
          );

          expect(yield* writeRefusal(resolvedPageDir)).toBeNull();

          const doc = parseSourceDocument(
            `<main>` +
              `<lf-chart id="chart1" data="sales"></lf-chart>` +
              `<lf-chart id="badchart" data="broken"></lf-chart>` +
              `<lf-chart id="tornchart" data="torn"></lf-chart>` +
              `<lf-text-document id="doc1" source="notes"></lf-text-document>` +
              `<lf-text-document id="doc2" source="outside"></lf-text-document>` +
              `<lf-text-document id="doc3" source="denied"></lf-text-document>` +
              `</main>`,
          );
          const candidateReading = createSourceReading(doc, TEST_REGISTRY);
          const snap = yield* loadPageSnapshotView(
            resolvedPageDir,
            [],
            ["sales", "broken", "torn"].map((source) => ({ anchor: { source } })),
            {
              candidate: { revision: 1, reading: candidateReading },
            },
          ).pipe(
            Effect.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateRoot }),
              ),
            ),
          );

          // 16-hex `valueRevision` (no `sha256:` prefix)
          expect(snap.source("sales", TEST_REGISTRY)?.revision).toBe(
            valueRevision({ count: 9 }),
          );
          expect(snap.source("sales", TEST_REGISTRY)?.revision).toMatch(
            /^[0-9a-f]{16}$/,
          );
          expect(valueRevision({ count: 42 })).toBe(
            sha256Hex(JSON.stringify({ count: 42 })).slice(0, 16),
          );

          // Commenting on broken data source with its exact `valueRevision` is refused as `item-undrawn-source`
          const brokenReading = snap.source("broken", TEST_REGISTRY);
          expect(brokenReading?.error).toBeDefined();
          expect(brokenReading?.revision).toBe(valueRevision(brokenValue));
          expectRefused(
            admitEvent(
              snap,
              [],
              {
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Broken datum",
                anchor: {
                  element: "badchart",
                  item: "count",
                  source: "broken",
                  source_revision: valueRevision(brokenValue),
                },
              },
              { now: NOW },
            ),
            "item-undrawn-source",
          );

          // Bound in-page file & host-granted external file are admitted; ungranted external file is refused
          expect([...snap.supplied].sort()).toEqual([
            "broken",
            "notes",
            "outside",
            "sales",
            "torn",
          ]);

          // A comment on a source whose file is torn just now is kept
          expect(
            Result.isSuccess(
              admitEvent(
                snap,
                [],
                {
                  kind: "comment",
                  author: "user",
                  revision: 1,
                  text: "Comment while the file was torn",
                  anchor: {
                    element: "tornchart",
                    item: "count",
                    source: "torn",
                    source_revision: "0000000000000000",
                  },
                },
                { now: NOW },
              ),
            ),
          ).toBe(true);
          expect(snap.source("notes", TEST_REGISTRY)).toBeNull();
          expect(snap.source("outside", TEST_REGISTRY)).toBeNull();

          expect(
            Result.isSuccess(
              admitEvent(
                snap,
                [],
                {
                  kind: "comment",
                  author: "user",
                  revision: 1,
                  text: "Comment on bound file line",
                  anchor: {
                    element: "doc1",
                    item: "line 1",
                    source: "notes",
                    source_revision: "0000000000000000",
                  },
                },
                { now: NOW },
              ),
            ),
          ).toBe(true);

          expect(
            Result.isSuccess(
              admitEvent(
                snap,
                [],
                {
                  kind: "comment",
                  author: "user",
                  revision: 1,
                  text: "Comment on host-granted file",
                  anchor: {
                    element: "doc2",
                    item: "external line 1",
                    source: "outside",
                    source_revision: "0000000000000000",
                  },
                },
                { now: NOW },
              ),
            ),
          ).toBe(true);

          expectRefused(
            admitEvent(
              snap,
              [],
              {
                kind: "comment",
                author: "user",
                revision: 1,
                text: "Ungranted file",
                anchor: {
                  element: "doc3",
                  item: "secret",
                  source: "denied",
                  source_revision: "0000000000000000",
                },
              },
              { now: NOW },
            ),
            "item-unsupplied-source",
          );
        }),
      ).pipe(Effect.provide(Layer.mergeAll(BunServices.layer, RevisionCache.layer))),
    );
  });
});

void stateDefinition;

// Data written since the action may hold what it said, which only the agent can take
// back. Data written before it, a source in error and an act that records nothing leave
// the undo as quiet as the action was.
describe("an undo of an action the agent wasn't told of", () => {
  const before = "2026-09-19T12:00:00+00:00";
  const during = "2026-09-19T12:01:00+00:00";
  const after = "2026-09-19T12:02:00+00:00";
  const detail = { properties: { lesson: { type: "string" } } };
  const registry: ComposedRegistry = {
    ...TEST_REGISTRY,
    "lf-lessons": {
      content: "empty",
      attributes: {
        properties: {
          id: { type: "string" },
          source: { type: "string" },
          day: { type: "string" },
        },
      },
      inputs: { days: { source: "source", contract: "metrics" } },
      verbs: {
        move: { unit: "lesson", detail },
        set: { unit: "widget", record: { kind: "value", attr: "day" } },
      },
    },
  };
  const lessons = '<lf-lessons id="lessons" source="days"></lf-lessons>';

  test.each([
    { data: "written since", updated: after, told: true },
    { data: "written since, in a message", updated: after, said: true, told: true },
    { data: "written before", updated: before, told: false },
    { data: "in error", updated: after, value: { count: "gone" }, told: false },
    {
      data: "written since an act that records nothing",
      updated: after,
      act: { verb: "move", detail: { lesson: "1" } },
      told: false,
    },
    { data: "never written", told: false },
  ])(
    "tells the agent ($told) with the widget's data $data",
    ({
      updated,
      value = { count: 1 },
      act = { verb: "set", detail: { value: "Tue" } },
      said = false,
      told,
    }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const pageDir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-undo-" });
        yield* fs.makeDirectory(path.join(pageDir, "data"));
        if (updated !== undefined) {
          yield* fs.writeFileString(
            path.join(pageDir, "data", "days.json"),
            JSON.stringify({
              contract: "metrics",
              run: "r-1",
              updated,
              value,
            }),
          );
        }
        const reading = createSourceReading(
          parseSourceDocument(`<main>${said ? "" : lessons}</main>`),
          registry,
        );
        const admitted = Effect.fnUntraced(function* (
          log: ReadonlyArray<EventRecord>,
          event: Record<string, unknown>,
        ) {
          const view = yield* loadPageSnapshotView(pageDir, log, [event], {
            candidate: { revision: 1, reading },
          });
          return yield* Effect.fromResult(
            admitEvent(view, log, event, { now: during }),
          );
        });

        const message = ev({
          kind: "comment",
          id: "c1",
          seq: 1,
          ts: before,
          author: "agent",
          revision: 1,
          text: lessons,
        });
        const log = said ? [message] : [];
        const move = yield* admitted(log, {
          kind: "action",
          author: "user",
          revision: 1,
          widget: "lessons",
          ...act,
        });
        expect(move.attention).toBe(false);
        const undo = { kind: "undo", author: "user", undoes: move.id };
        expect((yield* admitted([...log, move], undo)).attention).toBe(told);
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.mergeAll(BunServices.layer, RevisionCache.layer)),
        Effect.runPromise,
      ),
  );

  // One widget of each record kind, with the act on it and that act written in.
  const widgets = {
    "value record": {
      authored: '<lf-lessons id="w" label="Beta"></lf-lessons>',
      act: { verb: "set", detail: { value: "Tue" } },
      holding: '<lf-lessons id="w" label="Beta" day="Tue"></lf-lessons>',
    },
    "position record": {
      authored:
        '<lf-board id="w"><lf-column id="a"><lf-card id="k">One</lf-card></lf-column><lf-column id="b" label="Beta"></lf-column></lf-board>',
      act: { verb: "move", detail: { unit: "k", value: "b", rank: "i" } },
      holding:
        '<lf-board id="w"><lf-column id="a"></lf-column><lf-column id="b" label="Beta"><lf-card id="k">One</lf-card></lf-column></lf-board>',
    },
    "position record within its container": {
      authored:
        '<lf-board id="w"><lf-column id="a" label="Beta"><lf-card id="j">Two</lf-card><lf-card id="k">One</lf-card></lf-column></lf-board>',
      act: { verb: "move", detail: { unit: "k", value: "a", rank: "a" } },
      holding:
        '<lf-board id="w"><lf-column id="a" label="Beta"><lf-card id="k">One</lf-card><lf-card id="j">Two</lf-card></lf-column></lf-board>',
    },
    "body record": {
      authored: '<lf-draft id="w" label="Beta"><pre>Hello.</pre></lf-draft>',
      act: { verb: "edit", detail: { value: "Hi." } },
      holding: '<lf-draft id="w" label="Beta"><pre>Hi.</pre></lf-draft>',
    },
  };
  type Written = (
    widget: Readonly<{ authored: string; holding: string }>,
  ) => ReadonlyArray<string>;
  const relabeled = (html: string) => html.replace('label="Beta"', 'label="Gamma"');
  const versions: Readonly<Record<string, readonly [Written, boolean]>> = {
    "holds the act": [({ holding }) => [holding], true],
    "still holds it a version later": [
      ({ holding }) => [holding, relabeled(holding)],
      true,
    ],
    "holds it no more": [({ authored, holding }) => [holding, authored], false],
    "changed only beside the widget": [
      ({ authored }) => [`<p>New</p>${authored}`],
      false,
    ],
    "changed only in a label": [({ authored }) => [relabeled(authored)], false],
  };

  test.each(
    Object.entries(widgets).flatMap(([kind, widget]) =>
      Object.entries(versions).map(([markup, [written, told]]) => ({
        ...{ kind, widget, markup, told, later: written(widget) },
      })),
    ),
  )("tells the agent ($told) of a $kind where the markup $markup", (written) => {
    const { widget, later, told } = written;
    const after = (html: ReadonlyArray<string>) =>
      createMemoryPageView({
        revisions: new Map(
          [widget.authored, ...html].map((source, at) => [
            at + 1,
            createSourceReading(
              parseSourceDocument(`<main>${source}</main>`),
              registry,
            ),
          ]),
        ),
      });
    const act = admit(after([]), [], {
      ...{ kind: "action", author: "user", revision: 1, widget: "w", ...widget.act },
    }) as { readonly success: EventRecord };
    expect(act.success.attention).toBe(false);
    expect(
      admit(after(later), [act.success], {
        ...{ kind: "undo", author: "user", undoes: act.success.id },
      }),
    ).toMatchObject({ success: { attention: told } });
  });

  test("a rewrite lands only on the words it was written over, back to an undone one", () => {
    const view = makeView();
    const log: Array<EventRecord> = [];
    const append = (event: Record<string, unknown>) => {
      const { success } = admit(view, log, { author: "user", ...event }) as {
        readonly success: EventRecord;
      };
      log.push(success);
      return success;
    };
    const said = append({ kind: "comment", revision: 1, text: "North." });
    const edit = (text: string, base: EventRecord) => ({
      ...{ kind: "edit", author: "user", message: said.id },
      ...{ text, base: base.id },
    });
    const messages = () => buildThreads(log, { within: new Map() }).get(said.id)!;

    const south = append(edit("South.", said));
    const west = append(edit("West.", south));
    expect(messages().msgs[0]).toMatchObject({
      text: "West.",
      edited: { was: "South." },
    });
    append({ kind: "undo", undoes: west.id });
    const { id, seq, ts } = south;
    expect(messages().msgs[0]).toMatchObject({
      text: "South.",
      edited: { id, seq, ts, was: "North." },
    });
    const stale = admit(view, log, edit("East.", west));
    expectRefused(stale, "stale-edit");
    expect(
      Result.isFailure(stale) &&
        personWords(toStructuredFinding(stale.failure.findings![0]!)),
    ).toBe("The message changed while I edited it; edit it again");

    // Answered or not, a rewrite taken back leaves nothing owed, and the agent hears.
    const answer = (turn: EventRecord, text: string) =>
      append({
        ...{ kind: "reply", author: "agent", agent: "Codex", parent: said.id },
        ...{ responds: turn.id, text },
      });
    answer(south, "Heading south.");
    const east = append(edit("East.", south));
    answer(east, "Heading east.");
    expect(append({ kind: "undo", undoes: east.id }).attention).toBe(true);
    expect(messages().msgs.map((m) => m.text)).toEqual([
      "South.",
      "Heading south.",
      "Heading east.",
    ]);
    expect(unansweredUpdates(messages())).toEqual([]);
  });

  test("a thread's title is one line of the agent's words on a thread there is", () => {
    const view = makeView();
    const root = admit(view, [], {
      ...{ kind: "comment", author: "user", revision: 1, text: "Where?" },
    }) as { readonly success: EventRecord };
    const titled = (changed: Record<string, unknown>) =>
      Result.isSuccess(
        admit(view, [root.success], {
          ...{ kind: "thread_title", author: "agent", agent: "Codex", session: "s" },
          ...{ thread: root.success.id, title: "Venue", ...changed },
        }),
      );
    expect(titled({})).toBe(true);
    for (const title of ["", "   ", "Two\nlines", "Trailing\n", "Two\rlines"]) {
      expect(titled({ title }), JSON.stringify(title)).toBe(false);
    }
    expect(titled({ thread: "missing-thread" })).toBe(false);
    expect(titled({ author: "user" })).toBe(false);
  });

  test("user events with an attempt take their id from it; agent and attempt-free events get a random one", () => {
    const view = makeView();
    const log: Array<EventRecord> = [];
    const append = (input: Record<string, unknown>) => {
      const r = admit(view, log, input);
      expect(Result.isSuccess(r)).toBe(true);
      if (Result.isFailure(r)) throw new Error("unexpected refusal");
      log.push(r.success);
      return r.success;
    };

    const commentAttempt = "browser-attempt-comment-1";
    const comment = append({
      kind: "comment",
      author: "user",
      revision: 1,
      text: "Check the boundary.",
      attempt: commentAttempt,
    });
    expect(comment.id).toBe(deriveEventId(commentAttempt));

    // Chained reply, edit, resolve, and undo targeting the attempt-derived id work directly.
    const replyAttempt = "browser-attempt-reply-1";
    const reply = append({
      kind: "reply",
      author: "user",
      revision: 1,
      parent: deriveEventId(commentAttempt),
      text: "And the edge case.",
      attempt: replyAttempt,
    });
    expect(reply.id).toBe(deriveEventId(replyAttempt));

    const editAttempt = "browser-attempt-edit-1";
    const edit = append({
      kind: "edit",
      author: "user",
      message: deriveEventId(replyAttempt),
      base: deriveEventId(replyAttempt),
      text: "And the UTF-8 edge case.",
      attempt: editAttempt,
    });
    expect(edit.id).toBe(deriveEventId(editAttempt));

    const undoAttempt = "browser-attempt-undo-1";
    const undo = append({
      kind: "undo",
      author: "user",
      undoes: deriveEventId(editAttempt),
      attempt: undoAttempt,
    });
    expect(undo.id).toBe(deriveEventId(undoAttempt));

    // Duplicate attempt matches idempotently; conflicting payload refuses attempt-conflict.
    const retry = matchingAttempt(log, {
      kind: "comment",
      author: "user",
      revision: 1,
      text: "Check the boundary.",
      attempt: commentAttempt,
    });
    expect(Result.isSuccess(retry) && retry.success?.id).toBe(comment.id);
    const conflict = matchingAttempt(log, {
      kind: "comment",
      author: "user",
      revision: 1,
      text: "Different words.",
      attempt: commentAttempt,
    });
    expect(Result.isFailure(conflict)).toBe(true);
    if (Result.isFailure(conflict)) {
      expect(conflict.failure.findings![0]!.code).toBe("attempt-conflict");
    }

    // Agent events (even carrying an attempt, like website failure replies) and user events
    // without an attempt keep random 8-hex IDs.
    const agentWithAttempt = append({
      kind: "reply",
      author: "agent",
      agent: "Claude",
      parent: comment.id,
      responds: comment.id,
      text: "Could not answer.",
      failure: "unavailable",
      attempt: `website-agent-${comment.id}`,
    });
    expect(agentWithAttempt.id).toMatch(/^[0-9a-f]{8}$/);
    expect(agentWithAttempt.id).not.toBe(deriveEventId(`website-agent-${comment.id}`));

    const userNoAttempt = append({
      kind: "comment",
      author: "user",
      revision: 1,
      text: "CLI comment without attempt.",
    });
    expect(userNoAttempt.id).toMatch(/^[0-9a-f]{8}$/);
  });
});
