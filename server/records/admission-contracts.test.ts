/**
 * Contract tests for event admission, instance contracts, served history/undo
 * wording, HTTP undo & concurrent double-undo serialization, reactions, and
 * recorded dependencies.
 */
import { BunServices } from "@effect/platform-bun";
import { Deferred, Effect, FileSystem, Layer, Path, Ref, Result } from "effect";
import { describe, expect, it } from "vitest";
import browserRegistryJson from "../../browser/registry.json";
import defaultPackageRegistryJson from "../../packages/default/registry.json";
import type { PagePresence } from "../agents/presence";
import { Thread } from "../agents/thread";
import { cmdInit } from "../pages/vendoring";
import { FileLock, type HeldLock } from "../platform/file-lock";
import { startPageServer } from "../serving/page-server";
import { buildBrowserState } from "../serving/served-page";
import stateSchema from "../serving/state.schema.json";
import { parseSourceDocument } from "../source/html";
import { enclosingIds } from "../source/passages";
import { createSourceReading, type SourceReading } from "../source/reading";
import type { ComposedRegistry, RegistryObject } from "../source/registry";
import { type JsonSchema, dereferenceSchema } from "../source/schema";
import { EVENTS_FILE, canonicalPath } from "../storage/files";
import { activateSource } from "./activation";
import { workState } from "./activity";
import { type PageView, admitEvent, createMemoryPageView } from "./admission";
import { composeDefaultLayer, makeServingTestLayer } from "./contract-test-helpers";
import { type EventRecord, readEvents, toEventRecord } from "./events";
import type { EventRefusedError } from "./findings";
import { markupFindings } from "./markup-checks";
import { pageReading, retirementOutcomes } from "./projection";
import { contents, coordinateKey, restatedUnder } from "./threads";
import { withPageTransaction } from "./transaction";

const NOW = "2026-09-19T12:00:00+00:00";

const BASE_REGISTRY = composeDefaultLayer();
const STATE_DEREF = dereferenceSchema(stateSchema as JsonSchema);
const HISTORY_ROW_SCHEMA = (
  (STATE_DEREF.root as Record<string, unknown>)["$defs"] as Record<string, JsonSchema>
)["HistoryRow"]!;

const IDLE_PRESENCE: PagePresence = {
  handover: {},
  listening: false,
  unanswered_wake: null,
  session_alive: null,
  live_turn: null,
  session_name: null,
  input_wakes: false,
  cursor: 0,
  user_unacknowledged: 0,
  agent: "Agent",
  claim_session: null,
  turn: null,
  turn_closed: null,
  turn_opened: null,
  session_began: null,
  claimed_at: null,
  turn_takes_input: false,
  session_cwd: null,
};

const leafPage = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head><body><main>${body}</main></body></html>`;

const STATED_KIT = leafPage(
  "Kit",
  `<lf-sample id="last-year" label="the kit we took last year"><lf-options id="quoted-pick">
  <lf-option id="quoted-paper" label="Paper maps"><strong>Paper maps</strong> Nothing to charge.</lf-option>
  <lf-option id="quoted-gps" label="Dedicated GPS"><strong>Dedicated GPS</strong> Offline maps.</lf-option>
</lf-options></lf-sample>
<lf-group id="kit-decision" label="Which navigation kit this year?"><h2 id="kit-decision-h">Which navigation kit this year?</h2>
  <lf-options id="live-pick">
    <lf-option id="live-paper" label="Paper maps"><strong>Paper maps</strong> Nothing to charge.</lf-option>
    <lf-option id="live-gps" label="Dedicated GPS"><strong>Dedicated GPS</strong> Offline maps.</lf-option>
  </lf-options></lf-group>`,
);

const STATED_QUEUE = leafPage(
  "Triage",
  `<section id="triage-decision"><h2>Which follow-ups should we keep?</h2><lf-board id="triage">
  <lf-column id="queue" label="Queued">
    <lf-card id="card-a" label="Rolling expiry"><strong>Rolling expiry</strong></lf-card>
    <lf-card id="card-b" label="Bounded fallback"><strong>Bounded fallback</strong></lf-card>
  </lf-column><lf-column id="keep" label="Kept"></lf-column></lf-board></section>`,
);

const BASIC_PAGE = leafPage(
  "Plan",
  `<section id="plan"><h2>Plan</h2><p>Ship dark mode.</p>
<lf-group id="plan-choice-decision" label="Which plan should lead?"><h3 id="plan-choice-question">Which plan should lead?</h3>
  <lf-options id="picks">
    <lf-option id="flag-first" label="Flag first"><strong>Flag first</strong></lf-option>
    <lf-option id="ship-all" label="Ship all"><strong>Ship all</strong></lf-option>
  </lf-options></lf-group></section>`,
);

const STATED_LOG: ReadonlyArray<EventRecord> = [
  toEventRecord({
    kind: "comment",
    id: "c1",
    seq: 1,
    ts: NOW,
    author: "user",
    revision: 1,
    text: "Which one did we take?",
    attention: true,
  }),
];

const admit = (
  view: PageView,
  log: ReadonlyArray<EventRecord>,
  event: Record<string, unknown>,
) => admitEvent(view, log, { author: "user", ...event }, { now: NOW });

const ok = (r: Result.Result<EventRecord, EventRefusedError>): EventRecord => {
  if (Result.isFailure(r))
    throw new Error(`${r.failure.finding.code}: ${r.failure.message}`);
  return r.success;
};

const refused = (r: Result.Result<EventRecord, EventRefusedError>) => {
  if (Result.isSuccess(r))
    throw new Error(`Expected refusal, admitted ${r.success.id}`);
  return r.failure.finding;
};

const servedReading = (
  source: string | Readonly<Record<number, string>>,
  commands: ReadonlyArray<Readonly<Record<string, unknown>>>,
  registry: ComposedRegistry = BASE_REGISTRY,
) => {
  const docs = typeof source === "string" ? { 1: source } : source;
  const revNumbers = Object.keys(docs)
    .map(Number)
    .sort((a, b) => a - b);
  const revisions = new Map<
    number,
    {
      readonly document: ReturnType<typeof parseSourceDocument>;
      readonly registry: ComposedRegistry;
    }
  >();
  const readings = new Map<number, SourceReading>();
  for (const rev of revNumbers) {
    const document = parseSourceDocument(docs[rev]!);
    revisions.set(rev, { document, registry });
    readings.set(rev, createSourceReading(document, registry));
  }
  const view = createMemoryPageView({ revisions });
  const events: Array<EventRecord> = [];
  commands.forEach((cmd, idx) => {
    const seq = idx + 1;
    const raw: Record<string, unknown> = {
      author: "user",
      ...(cmd["kind"] !== "undo" && cmd["revision"] === undefined
        ? { revision: 1 }
        : {}),
      ...cmd,
      id: cmd["id"] ?? `e${seq}`,
    };
    events.push(toEventRecord({ ...ok(admit(view, events, raw)), seq }, seq));
  });
  const activeRev = revNumbers[revNumbers.length - 1]!;
  const work = workState(
    "/tmp/model-page",
    events,
    readings.get(activeRev)!,
    activeRev,
    IDLE_PRESENCE,
    NOW,
  );
  return {
    events,
    browser: buildBrowserState(readings, events, activeRev, new Set([activeRev]), work),
  };
};

const makeInstanceInputRegistry = (): ComposedRegistry =>
  composeDefaultLayer(
    [
      {
        "lf-input-box": {
          description: "Generic custom payload with instance-selected schemas.",
          verbatim: true,
          attributes: {
            type: "object",
            properties: { restated: { type: "boolean" }, shape: { type: "string" } },
            additionalProperties: false,
          },
          verbs: {
            submit: {
              unit: "widget",
              contract: { field: "payload", attribute: "shape" },
              detail: {
                type: "object",
                properties: { payload: { type: "object" } },
                required: ["payload"],
                additionalProperties: false,
              },
            },
          },
        },
        $data: {
          contracts: Object.fromEntries(
            (
              [
                ["small", 2],
                ["large", 9],
              ] as const
            ).map(([name, maximum]) => [
              name,
              {
                description: `A count no larger than ${maximum}.`,
                schema: {
                  $defs: { count: { type: "integer", maximum } },
                  type: "object",
                  properties: { count: { $ref: "#/$defs/count" } },
                  required: ["count"],
                  additionalProperties: false,
                },
              },
            ]),
          ),
        },
      },
    ],
    ["widgets/lf-input-box.js"],
  );

describe("Event admission contracts", () => {
  it("keeps non-decision outcome fields out of $decisions and lets ordinary outcomes answer without withdrawing proposals", () => {
    for (const unit of ["row", "widget"] as const) {
      const reviewEntry = (
        extraVerb: Record<string, unknown> = {},
      ): RegistryObject => ({
        "lf-review": {
          description: "Domain review widget.",
          verbatim: true,
          attributes: {
            type: "object",
            properties: { restated: { type: "boolean" } },
            additionalProperties: false,
          },
          verbs: {
            review: {
              unit,
              detail: {
                type: "object",
                properties: {
                  row: { type: "string" },
                  outcome: { enum: ["pass", "fail"] },
                },
                required: ["row", "outcome"],
                additionalProperties: false,
              },
              ...extraVerb,
            },
          },
        },
      });
      const registry = composeDefaultLayer([reviewEntry()], ["widgets/lf-review.js"]);
      expect("lf-review" in registry.$decisions).toBe(false);

      const doc = parseSourceDocument('<lf-review id="review"></lf-review>');
      const action = ok(
        admit(createMemoryPageView({ document: doc, registry }), [], {
          kind: "action",
          revision: 1,
          id: "e1",
          widget: "review",
          verb: "review",
          detail: { row: "test-row", outcome: "pass" },
        }),
      );
      const reading = pageReading(createSourceReading(doc, registry), [action], 1);
      expect([...reading.projection.actions.keys()]).toEqual([
        coordinateKey(["review", unit === "row" ? "test-row" : "review", "review"]),
      ]);
      expect(retirementOutcomes(reading.projection.actions).size).toBe(0);
      expect(
        action.kind === "action" &&
          (action.meaning.state as Record<string, unknown>)?.["decides"],
      ).toBe(false);

      const revised = composeDefaultLayer(
        [reviewEntry({ unit: "widget", decides: true })],
        ["widgets/lf-review.js"],
      );
      expect(
        pageReading(createSourceReading(doc, revised), [action], 1).projection.actions
          .size,
      ).toBe(0);
    }

    const suggestionDecl = (browserRegistryJson as RegistryObject)[
      "lf-suggestion"
    ] as RegistryObject;
    const suggestionVerbs = suggestionDecl["verbs"] as Record<string, RegistryObject>;
    const {
      decides: _d,
      withdraws: _w,
      ...ordinaryReview
    } = suggestionVerbs["decide"]!;
    const reviewRegistry = composeDefaultLayer([
      {
        "lf-suggestion": {
          ...suggestionDecl,
          verbs: { ...suggestionVerbs, review: ordinaryReview },
        },
      },
    ]);
    const source = leafPage(
      "Proposal",
      '<lf-suggestion id="proposal" resolves="e1"><lf-new><p id="new">Proposed work.</p></lf-new></lf-suggestion>',
    );
    const commands: Array<Record<string, unknown>> = [
      { kind: "comment", text: "Review it." },
    ];
    for (const [outcome, answers] of [
      ["accept", false],
      ["reject", true],
    ] as const) {
      commands.push({
        kind: "action",
        widget: "proposal",
        verb: "review",
        detail: { outcome },
        answered: answers,
      });
      const last = servedReading(source, commands, reviewRegistry).events.at(-1)!;
      expect(last.kind === "action" && "answer" in last.meaning).toBe(answers);
      if (answers && last.kind === "action") expect(last.meaning.answer).toBe("e1");
    }
  });

  it("validates instance contracts at admission, rechecks across revisions, and follows thread markup", () => {
    const registry = makeInstanceInputRegistry();
    const doc = parseSourceDocument(
      '<lf-input-box id="small" shape="small"></lf-input-box><lf-input-box id="large" shape="large"></lf-input-box><lf-input-box id="open"></lf-input-box>',
    );
    const view = createMemoryPageView({ document: doc, registry });
    const submit = (widget: string, payload: unknown) =>
      admit(view, [], {
        kind: "action",
        revision: 1,
        widget,
        verb: "submit",
        detail: { payload },
      });

    expect(ok(submit("small", { count: 2 }))["detail"]).toEqual({
      payload: { count: 2 },
    });
    expect(ok(submit("large", { count: 7 }))["detail"]).toEqual({
      payload: { count: 7 },
    });
    expect(ok(submit("open", { unconstrained: true }))["detail"]).toEqual({
      payload: { unconstrained: true },
    });

    for (const [payload, field] of [
      [{ count: 7 }, "/payload/count"],
      [{ count: "two" }, "/payload/count"],
      [{}, "/payload"],
      [{ count: 2, extra: true }, "/payload"],
    ] as const) {
      const f = refused(submit("small", payload));
      expect([f.code, f.values["field"]]).toEqual(["invalid-detail", field]);
    }

    const unknownDoc = parseSourceDocument(
      '<lf-input-box id="unknown" shape="missing"></lf-input-box>',
    );
    expect(
      markupFindings(unknownDoc, registry).find((f) => f.code === "instance-contract")
        ?.values["contract"],
    ).toBe("missing");

    // Multi-revision domain change: r1=large -> r2=small -> r3=large.
    const large = parseSourceDocument(
      '<lf-input-box id="input" shape="large"></lf-input-box>',
    );
    const small = parseSourceDocument(
      '<lf-input-box id="input" shape="small"></lf-input-box>',
    );
    const multiView = createMemoryPageView({
      revisions: new Map([
        [1, { document: large, registry }],
        [2, { document: small, registry }],
        [3, { document: large, registry }],
      ]),
    });
    const action = ok(
      admit(multiView, [], {
        kind: "action",
        revision: 1,
        id: "e1",
        widget: "input",
        verb: "submit",
        detail: { payload: { count: 7 } },
      }),
    );
    for (const [revision, docAtRev, remains] of [
      [1, large, true],
      [2, small, false],
      [3, large, true],
    ] as const) {
      expect(
        pageReading(createSourceReading(docAtRev, registry), [action], revision)
          .projection.actions.size > 0,
      ).toBe(remains);
    }
    expect(
      refused(
        admit(multiView, [], {
          kind: "action",
          revision: 2,
          widget: "input",
          verb: "submit",
          detail: { payload: { count: 7 } },
        }),
      ).code,
    ).toBe("invalid-detail");

    // Thread reply markup instance contract.
    const threadBase = [
      { kind: "comment", text: "Choose a count." },
      {
        kind: "reply",
        author: "agent",
        parent: "e1",
        revision: 1,
        text: 'Choose here:\n\n<lf-input-box id="thread-input" shape="large"></lf-input-box>',
      },
    ];
    const threadAction = servedReading(
      leafPage("T", "<p>Page</p>"),
      [
        ...threadBase,
        {
          kind: "action",
          widget: "thread-input",
          verb: "submit",
          detail: { payload: { count: 7 } },
        },
      ],
      registry,
    ).events.at(-1)!;
    expect(
      threadAction.kind === "action" && [
        threadAction.meaning.scope,
        threadAction.detail,
      ],
    ).toEqual(["thread", { payload: { count: 7 } }]);
    expect(() =>
      servedReading(
        leafPage("T", "<p>Page</p>"),
        [
          ...threadBase,
          {
            kind: "action",
            widget: "thread-input",
            verb: "submit",
            detail: { payload: { count: 10 } },
          },
        ],
        registry,
      ),
    ).toThrow(/invalid-detail/);
  });

  it("enforces options words/members, answered flags on actions and undos, queue-emptying moves, and captured ownership independence", () => {
    const withoutOwnership: ComposedRegistry = {
      ...BASE_REGISTRY,
      $events: { ...BASE_REGISTRY.$events },
    };
    delete (withoutOwnership.$events as unknown as Record<string, unknown>)[
      "ownership"
    ];
    const kitView = createMemoryPageView({
      document: parseSourceDocument(STATED_KIT),
      registry: withoutOwnership,
    });
    const pick = (
      detail: Record<string, unknown>,
      extra: Record<string, unknown> = { answered: true },
    ) =>
      admit(kitView, STATED_LOG, {
        kind: "action",
        revision: 1,
        widget: "live-pick",
        verb: "choose",
        detail,
        ...extra,
      });

    const strangers = refused(pick({ value: ["live-mine"], words: ["My own way"] }));
    expect([strangers.code, strangers.values["strangers"]]).toEqual([
      "unknown-members",
      ["live-mine"],
    ]);

    const own = { value: [], words: ["My own way", "live-gps"] };
    const ownEv = ok(pick(own));
    expect([ownEv["detail"], ownEv.kind === "action" && ownEv.meaning.depends]).toEqual(
      [own, ["live-pick"]],
    );
    for (const badWords of ["My own way", [""], ["Twice", "Twice"]]) {
      expect(Result.isFailure(pick({ value: [], words: badWords }))).toBe(true);
    }

    // `answered` required on asking widget's action & undo.
    expect(refused(pick({ value: ["live-gps"] }, {})).code).toBe("answered-missing");
    const pickLog = [
      ...STATED_LOG,
      toEventRecord({ ...ok(pick({ value: ["live-gps"] })), id: "p1", seq: 2 }, 2),
    ];
    expect(refused(admit(kitView, pickLog, { kind: "undo", undoes: "p1" })).code).toBe(
      "answered-missing",
    );
    ok(admit(kitView, pickLog, { kind: "undo", undoes: "p1", answered: false }));

    // `answered` refused on non-asking board's action & undo.
    const queueView = createMemoryPageView({
      document: parseSourceDocument(STATED_QUEUE),
      registry: BASE_REGISTRY,
    });
    const baseMove = {
      kind: "action",
      revision: 1,
      widget: "triage",
      verb: "move",
      detail: { unit: "card-a", value: "keep", rank: "0i" },
    };
    expect(refused(admit(queueView, [], { ...baseMove, answered: true })).code).toBe(
      "answered-unasked",
    );
    const moveLog = [
      toEventRecord({ ...ok(admit(queueView, [], baseMove)), id: "s1", seq: 1 }, 1),
    ];
    expect(
      refused(
        admit(queueView, moveLog, { kind: "undo", undoes: "s1", answered: false }),
      ).code,
    ).toBe("answered-unasked");

    // Queue-emptying board answers on last card and refuses unknown unit.
    const queueRegistry = composeDefaultLayer([
      {
        "lf-board": {
          ...((defaultPackageRegistryJson as RegistryObject)[
            "lf-board"
          ] as RegistryObject),
          awaits: { value: "move" },
        },
      },
    ]);
    const askingQueueView = createMemoryPageView({
      document: parseSourceDocument(STATED_QUEUE),
      registry: queueRegistry,
    });
    const first = ok(admit(askingQueueView, [], { ...baseMove, answered: false }));
    expect(
      first.kind === "action" && [first.meaning.unit, "answer" in first.meaning],
    ).toEqual(["card-a", false]);
    const qLog = [toEventRecord({ ...first, id: "q1", seq: 1 }, 1)];
    const last = ok(
      admit(askingQueueView, qLog, {
        ...baseMove,
        detail: { unit: "card-b", value: "keep", rank: "0r" },
        answered: true,
      }),
    );
    expect(last.kind === "action" && last.meaning.answer).toBeNull();
    const foreign = refused(
      admit(askingQueueView, qLog, {
        ...baseMove,
        detail: { unit: "not-a-card", value: "keep", rank: "0r" },
        answered: true,
      }),
    );
    expect([foreign.code, foreign.values["unit"]]).toEqual([
      "foreign-unit",
      "not-a-card",
    ]);
  });

  it("words served history and undo rows accurately across removed questions, own words, value records, and Done", () => {
    const checkHistory = (rows: ReadonlyArray<unknown>) =>
      rows.forEach((row) =>
        expect(STATE_DEREF.validateSubschema(HISTORY_ROW_SCHEMA, row)).toBeNull(),
      );

    const optsHtml = (attrs = "", wrapped = false) => {
      const inner = `<lf-options id="route"${attrs}><lf-option id="fast" label="Fast path"><strong>Fast path</strong> Ships on Friday.</lf-option><lf-option id="slow">Slow path</lf-option></lf-options>`;
      return leafPage(
        "Route",
        `<h1>Route</h1>${wrapped ? `<lf-group id="q" label="Which routes?">${inner}</lf-group>` : inner}<lf-activity id="feed"></lf-activity>`,
      );
    };

    // 1. Pick across removed question keeps option label & withdrawn marker.
    const retired = servedReading(
      {
        1: optsHtml(),
        2: leafPage("Route", '<h1>Route</h1><lf-activity id="feed"></lf-activity>'),
      },
      [
        {
          kind: "action",
          widget: "route",
          verb: "choose",
          detail: { value: ["fast"] },
          answered: true,
        },
        {
          kind: "action",
          widget: "route",
          verb: "choose",
          detail: { value: ["slow"] },
          answered: true,
        },
        { kind: "undo", undoes: "e2", answered: true },
      ],
    ).browser;
    checkHistory(retired.history);
    expect(retired.history.map((r) => [r.id, r.action, r.withdrawn])).toEqual([
      ["e2", { form: "choice", chosen: ["Slow path"] }, true],
      ["e1", { form: "choice", chosen: ["Fast path"] }, false],
    ]);

    // 2. User's own words beside picks and on Done.
    const words = ["**Ask** Ana first", "fast"];
    const wordsBrowser = servedReading(optsHtml(" multiple", true), [
      {
        kind: "action",
        widget: "route",
        verb: "choose",
        detail: { value: ["fast"], words },
        answered: false,
      },
      { kind: "action", widget: "route", verb: "answer", detail: {}, answered: true },
      {
        kind: "action",
        widget: "route",
        verb: "choose",
        detail: { value: ["fast"] },
        answered: true,
      },
    ]).browser;
    checkHistory(wordsBrowser.history);
    expect(wordsBrowser.history.map((r) => r.action)).toEqual([
      { form: "choice", chosen: ["Fast path"] },
      { form: "answer", chosen: ["Fast path", ...words] },
      { form: "choice", chosen: ["Fast path", ...words] },
    ]);

    // 3. Value records say raw value (not inner option text) in history and undo.
    const valWidget = (verb: string) => ({
      description: "Value widget.",
      attributes: {
        type: "object",
        properties: { value: { type: "string" } },
        required: ["id"],
        additionalProperties: false,
      },
      verbs: { [verb]: { unit: "widget", record: { kind: "value", attr: "value" } } },
    });
    const valReg = composeDefaultLayer(
      [{ "lf-select": valWidget("choose"), "lf-level": valWidget("set") }],
      ["widgets/lf-select.js", "widgets/lf-level.js"],
    );
    const valBrowser = servedReading(
      leafPage(
        "Plan",
        '<lf-select id="plan"><demo-select><demo-option value="starter">Starter</demo-option><demo-option value="team">Team</demo-option></demo-select></lf-select><lf-level id="detail" value="3"></lf-level><lf-activity id="feed"></lf-activity>',
      ),
      [
        { kind: "action", widget: "plan", verb: "choose", detail: { value: "team" } },
        { kind: "action", widget: "detail", verb: "set", detail: { value: "7" } },
      ],
      valReg,
    ).browser;
    checkHistory(valBrowser.history);
    expect(valBrowser.history.map((r) => [r.id, r.action])).toEqual([
      ["e2", { form: "set", value: "7" }],
      ["e1", { form: "set", value: "team" }],
    ]);
    expect(valBrowser.views["1"]?.undo[0]?.action).toEqual({ form: "set", value: "7" });

    // 4. Done (`answer`) names options from the pick it confirmed in both history and undo.
    const doneBrowser = servedReading(optsHtml(" multiple"), [
      {
        kind: "action",
        widget: "route",
        verb: "choose",
        detail: { value: ["fast", "slow"] },
        answered: false,
      },
      { kind: "action", widget: "route", verb: "answer", detail: {}, answered: true },
    ]).browser;
    checkHistory(doneBrowser.history);
    const answered = { form: "answer", chosen: ["Fast path", "Slow path"] };
    expect(doneBrowser.history[0]?.action).toEqual(answered);
    expect(doneBrowser.views["1"]?.undo[0]?.action).toEqual(answered);
  });

  it("enforces HTTP undo ownership/schema, serializes concurrent double-undos, validates full reaction matrix, and preserves named dependencies", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const temp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-admit-" });
          const pageDir = path.join(temp, "page");

          // Hook FileLock so two concurrent undos contend deterministically on events.jsonl.
          const realLock = yield* FileLock;
          const raceActive = yield* Ref.make(false);
          const lockCalls = yield* Ref.make(0);
          const secondArrived = yield* Deferred.make<void>();
          const contendedLock = Layer.succeed(FileLock, {
            ...realLock,
            withLock: <A, E, R>(
              lockPath: string,
              use: (lock: HeldLock) => Effect.Effect<A, E, R>,
              options?: Parameters<typeof realLock.withLock>[2],
            ) =>
              Effect.gen(function* () {
                if (!(yield* Ref.get(raceActive)) || !lockPath.endsWith(EVENTS_FILE)) {
                  return yield* realLock.withLock(lockPath, use, options);
                }
                const call = yield* Ref.updateAndGet(lockCalls, (n) => n + 1);
                if (call === 2) yield* Deferred.succeed(secondArrived, undefined);
                return yield* realLock.withLock(
                  lockPath,
                  (lock: HeldLock) =>
                    Effect.gen(function* () {
                      if (call === 1) yield* Deferred.await(secondArrived);
                      return yield* use(lock);
                    }),
                  options,
                );
              }),
          });

          const layer = Layer.merge(
            makeServingTestLayer(path.join(temp, "state"), {
              LEAF_SESSION_ID: "worker-1",
              LEAF_AGENT: "",
            }),
            contendedLock,
          );

          yield* Effect.gen(function* () {
            yield* cmdInit(pageDir, { selected: [] });
            yield* fs.writeFileString(path.join(pageDir, "index.html"), BASIC_PAGE);
            expect((yield* activateSource(pageDir)).error).toBeNull();
            const canonDir = yield* canonicalPath(pageDir);

            // Empty LEAF_AGENT falls back to harness default ("Codex").
            const thread = yield* Thread;
            const workerComment = yield* thread.cmdComment(
              canonDir,
              "Which worker said this?",
              { title: "Worker" },
            );
            expect([workerComment["agent"], workerComment["session"]]).toEqual([
              "Codex",
              "worker-1",
            ]);

            const server = yield* startPageServer({ mode: "live", pageDir: canonDir });
            const cookie = `${server.cookieName}=${server.token}`;
            const post = (body: Record<string, unknown>) =>
              Effect.promise(async () => {
                const res = await fetch(
                  `${server.origin}${server.pageRoot}/api/event`,
                  {
                    method: "POST",
                    headers: { Cookie: cookie, "Content-Type": "application/json" },
                    body: JSON.stringify(body),
                  },
                );
                return [
                  res.status,
                  (await res.json()) as Record<string, unknown>,
                ] as const;
              });
            const findingOf = (body: Record<string, unknown>) =>
              (body["findings"] as ReadonlyArray<Record<string, unknown>>)[0]!;

            // 1. Undo ownership, schema, double-undo refusal, and unundoable undo.
            const posted = (yield* post({
              kind: "comment",
              revision: 1,
              text: "hi",
            }))[1]["event"] as EventRecord;
            const resolved = (yield* post({ kind: "resolve", thread: posted.id }))[1][
              "event"
            ] as EventRecord;
            const agentClosed = (yield* withPageTransaction(canonDir, {}, (tx) =>
              tx.appendAdmitted({
                kind: "resolve",
                author: "agent",
                thread: posted.id,
              }),
            )).record;

            for (const [bad, text] of [
              [{ kind: "undo", undoes: "nope" }, "unknown"],
              [{ kind: "undo", undoes: agentClosed.id }, "not the user's own event"],
              [{ kind: "undo" }, "required property"],
              [{ kind: "undo", undoes: resolved.id, widget: "x" }, "widget"],
            ] as const) {
              const [status, ans] = yield* post(bad);
              expect([status, ans["ok"], ans["final"]]).toEqual([400, false, true]);
              expect(String(ans["error"])).toContain(text);
            }

            const [u1Status, u1Body] = yield* post({
              kind: "undo",
              undoes: resolved.id,
            });
            expect(u1Status).toBe(200);
            const tookBack = u1Body["event"] as EventRecord;

            const [u2Status, u2Body] = yield* post({
              kind: "undo",
              undoes: resolved.id,
            });
            expect([u2Status, findingOf(u2Body)["code"], u2Body["error"]]).toEqual([
              400,
              "withdrawn-event",
              "This has already been undone",
            ]);
            const u2State = u2Body["state"] as {
              events: ReadonlyArray<Record<string, unknown>>;
              browser: { basis: { through_seq: number } };
            };
            expect(u2State.events.some((e) => e["id"] === tookBack.id)).toBe(true);
            expect(u2State.browser.basis.through_seq).toBeGreaterThanOrEqual(
              tookBack.seq,
            );

            const [u3Status, u3Body] = yield* post({
              kind: "undo",
              undoes: tookBack.id,
            });
            expect([
              u3Status,
              findingOf(u3Body)["code"],
              (findingOf(u3Body)["values"] as Record<string, unknown>)["target"],
            ]).toEqual([400, "unundoable", "undo"]);

            // 2. Concurrent double-undo serialization under real lock contention.
            const rComment = (yield* post({
              kind: "comment",
              revision: 1,
              text: "close this",
            }))[1]["event"] as EventRecord;
            const rTarget = (yield* post({ kind: "resolve", thread: rComment.id }))[1][
              "event"
            ] as EventRecord;
            yield* Ref.set(lockCalls, 0);
            yield* Ref.set(raceActive, true);
            const [resA, resB] = yield* Effect.all(
              [
                post({
                  kind: "undo",
                  undoes: rTarget.id,
                  attempt: "concurrent-undo-000001",
                }),
                post({
                  kind: "undo",
                  undoes: rTarget.id,
                  attempt: "concurrent-undo-000002",
                }),
              ],
              { concurrency: 2 },
            ).pipe(Effect.ensuring(Ref.set(raceActive, false)));

            expect(yield* Ref.get(lockCalls)).toBeGreaterThanOrEqual(2);
            expect(new Set([resA[0], resB[0]])).toEqual(new Set([200, 400]));
            const raceRefusal = resA[0] === 400 ? resA[1] : resB[1];
            expect([raceRefusal["final"], findingOf(raceRefusal)["code"]]).toEqual([
              true,
              "withdrawn-event",
            ]);
            expect(
              (yield* readEvents(canonDir)).filter(
                (e) => e.kind === "undo" && e.undoes === rTarget.id,
              ),
            ).toHaveLength(1);

            // 3. Full reaction matrix from both sides, text XOR emoji, undo, and thread survival.
            const root = (yield* post({
              kind: "comment",
              revision: 1,
              text: "why?",
            }))[1]["event"] as EventRecord;
            for (const author of ["user", "agent"] as const) {
              for (const emoji of ["👍", "✂️", "👍🏽", "🇬🇧", "👨‍👩‍👧‍👦", "1️⃣"]) {
                const ev = (yield* withPageTransaction(canonDir, {}, (tx) =>
                  tx.appendAdmitted({ kind: "reply", author, parent: root.id, emoji }),
                )).record;
                expect(ev["emoji"]).toBe(emoji);
              }
              for (const bad of ["ok", "👍👍", "👍 "]) {
                const err = yield* withPageTransaction(canonDir, {}, (tx) =>
                  tx.appendAdmitted({
                    kind: "reply",
                    author,
                    parent: root.id,
                    emoji: bad,
                  }),
                ).pipe(Effect.flip);
                expect(err._tag).toBe("EventRefusedError");
              }
            }
            for (const bad of [
              { kind: "comment", revision: 1, emoji: "ok" },
              { kind: "comment", revision: 1, emoji: "👍", text: "and" },
              { kind: "comment", revision: 1 },
              { kind: "comment", revision: 1, emoji: "👍", suggestion: true },
              { kind: "comment", revision: 1, emoji: "👍", holds: "picks" },
              { kind: "reply", revision: 1, parent: root.id, emoji: "👍👍" },
            ]) {
              expect((yield* post(bad))[0]).toBe(400);
            }

            const reaction = (yield* post({
              kind: "comment",
              revision: 1,
              emoji: "🤷🏽‍♀️",
              anchor: { element: "plan", quote: "Ship dark" },
            }))[1]["event"] as EventRecord;
            expect([reaction.author, "text" in reaction]).toEqual(["user", false]);
            const nod = (yield* post({
              kind: "reply",
              revision: 1,
              parent: root.id,
              emoji: "👍",
            }))[1]["event"] as EventRecord;
            expect([nod["emoji"], nod["parent"]]).toEqual(["👍", root.id]);

            expect((yield* post({ kind: "undo", undoes: nod.id }))[0]).toBe(200);
            const [nod2Status, nod2Body] = yield* post({
              kind: "undo",
              undoes: nod.id,
            });
            expect([
              nod2Status,
              nod2Body["final"],
              findingOf(nod2Body)["code"],
            ]).toEqual([400, true, "withdrawn-event"]);
            const [wpStatus, wpBody] = yield* post({
              kind: "reply",
              revision: 1,
              parent: nod.id,
              emoji: "👍",
            });
            expect([wpStatus, findingOf(wpBody)["code"], wpBody["error"]]).toEqual([
              400,
              "withdrawn-parent",
              "The message this answers was deleted",
            ]);

            yield* post({
              kind: "reply",
              revision: 1,
              parent: reaction.id,
              emoji: "👍",
            });
            yield* thread.postReply(
              canonDir,
              { parent: reaction.id },
              { text: "Which part is long?" },
            );
            expect((yield* post({ kind: "undo", undoes: reaction.id }))[0]).toBe(200);
            expect(
              (yield* thread.postReply(
                canonDir,
                { parent: reaction.id },
                { text: "Keeping it as it is, then." },
              )).kind,
            ).toBe("reply");

            // 4. Dependencies, attention override, retry idempotency, restatedUnder, and appendAllAdmitted chaining.
            const pickCmd = {
              kind: "action",
              revision: 1,
              widget: "picks",
              verb: "choose",
              detail: { value: ["flag-first"] },
              answered: true,
              attempt: "named-dependencies-01",
              attention: false,
            };
            const [pStatus, pBody] = yield* post(pickCmd);
            expect(pStatus).toBe(200);
            const accepted = pBody["event"] as EventRecord;
            expect(accepted.attention).toBe(true);
            expect(((yield* post(pickCmd))[1]["event"] as EventRecord).id).toBe(
              accepted.id,
            );
            if (accepted.kind === "action") {
              expect(new Set(accepted.meaning.depends)).toEqual(
                new Set(["picks", "flag-first"]),
              );
              const within = enclosingIds(parseSourceDocument(BASIC_PAGE));
              expect(
                restatedUnder(accepted, new Map([["flag-first", 2]]), contents(within)),
              ).toEqual(["flag-first"]);
              const moved = new Map(within);
              moved.set("flag-first", ["elsewhere", "flag-first"]);
              expect(
                restatedUnder(accepted, new Map([["flag-first", 2]]), contents(moved)),
              ).toEqual([]);
            }

            const landed = yield* withPageTransaction(canonDir, {}, (tx) =>
              tx.appendAllAdmitted([
                {
                  kind: "comment",
                  id: "aabb0011",
                  author: "user",
                  revision: 1,
                  text: "One",
                },
                { kind: "reply", author: "user", parent: "aabb0011", text: "Two" },
              ]),
            );
            expect(landed.map((e) => e.kind)).toEqual(["comment", "reply"]);
          }).pipe(Effect.provide(layer));
        }),
      ).pipe(Effect.provide(Layer.mergeAll(BunServices.layer, FileLock.layer))),
    );
  });
});
