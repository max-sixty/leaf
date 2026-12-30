/**
 * Recorded-state declaration, admission, composition, and revision-history contracts.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path, Result } from "effect";
import defaultJson from "../../packages/default/registry.json";
import workJson from "../../tests/fixtures/packages/work/registry.json";
import { parseSourceDocument } from "../source/html";
import { createSourceReading } from "../source/reading";
import {
  type ComposedRegistry,
  declarationWarnings,
  elementDeclaration,
  validateRegistry,
} from "../source/registry";
import {
  CLOSED,
  composeBase,
  DEL,
  type Obj,
  ok,
  patch,
  refuseRegistry as refuseReg,
  stateful,
  STR,
  TestLayer,
  writeFile,
  writeJson,
  writePage,
} from "../source/registry-test-helpers";
import { latestRevision, loadRevision } from "../source/revisions";
import { activateCheckedEvent, activateSource } from "./activation";
import {
  admitEvent,
  admitEvents,
  createMemoryPageView,
  type PageView,
} from "./admission";
import { type EventRecord, readEvents, unacknowledged } from "./events";
import { actionSummary } from "./facts";
import type { RefusedError } from "../platform/refusals";
import { markupFindings } from "./markup-checks";
import { AuthoredOrders, foldedPositions, pageReading } from "./projection";
import { checkSource } from "./source-checks";
import { coordinateKey } from "./threads";
import { withPageTransaction } from "./transaction";

const NOW = "2026-12-25T12:00:00.000+00:00";
const BOOL = { type: "boolean" } as const;

const refuseEvent = (
  res: Result.Result<unknown, RefusedError>,
  code?: string,
  values?: Obj,
) => {
  assert.isTrue(Result.isFailure(res));
  if (Result.isFailure(res)) {
    if (code !== undefined) assert.strictEqual(res.failure.findings![0]!.code, code);
    for (const [k, v] of Object.entries(values ?? {})) {
      assert.deepStrictEqual(res.failure.findings![0]!.values?.[k], v);
    }
  }
};

const admit = (view: PageView, ev: Obj, log: ReadonlyArray<EventRecord> = []) =>
  admitEvent(view, log, ev, { now: NOW });
const act = (widget: string, verb: string, detail: Obj, extra: Obj = {}): Obj => ({
  kind: "action",
  author: "user",
  revision: 1,
  widget,
  verb,
  detail,
  ...extra,
});
const decl = (extra: Obj = {}): Obj => ({
  description: "Test.",
  verbatim: true,
  ...extra,
});
const auditReg = (decls: Obj) =>
  composeBase(
    decls,
    Object.keys(decls).map((t) => `widgets/${t}.js`),
  );
const memView = (html: string, registry: ComposedRegistry = composeBase()) =>
  createMemoryPageView({ document: parseSourceDocument(html), registry });
const appendOne = (dir: string, event: Obj) =>
  withPageTransaction(dir, {}, (tx) => tx.appendAdmitted(event)).pipe(
    Effect.map((r) => r.record),
  );
const stamp = Effect.fnUntraced(function* (
  dir: string,
  version: number,
  text = "Release.",
) {
  return yield* withPageTransaction(dir, {}, (tx) =>
    Effect.gen(function* () {
      const checked = yield* checkSource(dir, tx.events);
      assert.deepStrictEqual(checked.errors, []);
      return yield* activateCheckedEvent(tx, checked, {
        kind: "version",
        author: "agent",
        version,
        text,
      });
    }),
  );
});

const AUDIT_BOARD = decl({
  content: "members",
  verbs: { move: { record: { kind: "position", within: "lf-audit-zone" } } },
});
const AUDIT_CARD = decl({
  owners: ["lf-audit-zone"],
  attributes: { properties: { selected: BOOL, phase: STR, invalidated: BOOL } },
  verbs: { phase: { record: { kind: "value", attr: "phase" } } },
});

describe("records/recorded-state declarations", () => {
  it("fixes fold units, refuses overrides/non-string attrs/browser bindings, enforces unique slots, and completes defaults", () => {
    const unitCases: ReadonlyArray<readonly [string, string, string, string, string]> =
      [
        ["lf-options", "mark", "unit", "attribute", "widget"],
        ["lf-draft", "edit", "unit", "body", "widget"],
        ["lf-test-task", "status", "unit", "value", "widget"],
        ["lf-board", "move", "widget", "position", "unit"],
      ];
    for (const [tag, verb, badUnit, kind, unit] of unitCases) {
      refuseReg({ [`${tag}.verbs.${verb}.unit`]: badUnit }, "record-unit", tag, {
        verb,
        kind,
        unit,
      });
    }
    const posVerb = {
      unit: "widget",
      record: { kind: "position", within: "lf-column" },
    };
    refuseReg({ "lf-options.verbs.move": posVerb }, "record-unit", "lf-options", {
      verb: "move",
      kind: "position",
      unit: "unit",
    });

    const overrides: ReadonlyArray<Record<string, unknown>> = [
      { "lf-board.verbs.move.detail": CLOSED },
      { "lf-board.verbs.move.record.value": "custom" },
      { "lf-board.verbs.move.record.rank": "custom" },
      { "lf-test-worker.verbs.state.text": "doing" },
    ];
    for (const ops of overrides) refuseReg(ops, "invalid-declaration");

    refuseReg(
      { "lf-test-worker.attributes.properties.state": { type: "integer", minimum: 0 } },
      "record-type",
      "lf-test-worker",
      { attr: "state" },
    );

    const browserBindings = [
      { kind: "value", attr: "value", property: "value" },
      { kind: "value", attr: "value", property: "currentValue", event: "sl-change" },
      { kind: "value", attr: "value", event: "change" },
      { kind: "body", property: "value" },
    ];
    for (const record of browserBindings) {
      const d = {
        description: "x",
        verbatim: true,
        attributes: { ...CLOSED, properties: { value: STR } },
        verbs: { first: { unit: "widget", record } },
      };
      refuseReg({ "lf-local": d }, "invalid-declaration");
    }

    const slotCases: ReadonlyArray<readonly [string, string, string, string | null]> = [
      ["lf-draft", "edit", "body", null],
      ["lf-board", "move", "position", null],
      ["lf-test-task", "status", "value", "status"],
      ["lf-options", "mark", "attribute", "selected"],
    ];
    for (const [tag, verb, kind, attr] of slotCases) {
      refuseReg(
        (r) => {
          const verbs = (r[tag] as Obj)["verbs"] as Obj;
          verbs["parallel"] = structuredClone(verbs[verb]);
        },
        "shared-slot",
        tag,
        { verbs: ["parallel", verb], kind, attr },
      );
    }

    // Only a quiet user verb may write where the answer stands, whatever order they come in.
    const options = composeBase()["lf-options"] as Obj;
    const { mark, choose } = options["verbs"] as { mark: Obj; choose: Obj };
    for (const verbs of [
      { mark, choose, parallel: mark },
      { choose, mark, parallel: mark },
      { choose, parallel: { unit: "widget", record: mark["record"], writer: "agent" } },
    ]) {
      refuseReg(
        (r) => {
          (r["lf-options"] as Obj)["verbs"] = structuredClone(verbs);
        },
        "shared-slot",
        "lf-options",
        { kind: "attribute", attr: "selected" },
      );
    }

    const written = composeBase();
    assert.strictEqual(
      elementDeclaration(written, "lf-suggestion")!.verbs!["decide"]!.unit,
      "widget",
    );
    assert.strictEqual(
      elementDeclaration(written, "lf-test-task")!.verbs!["status"]!.record!.kind,
      "value",
    );
    assert.strictEqual(
      elementDeclaration(written, "lf-board")!.verbs!["move"]!.unit,
      "unit",
    );

    const boardDecl = structuredClone((defaultJson as Obj)["lf-board"]) as Obj;
    const colDecl = structuredClone((defaultJson as Obj)["lf-column"]) as Obj;
    boardDecl["verbs"] = {
      move: { record: { kind: "position", within: "lf-column" } },
    };
    colDecl["verbs"] = { sort: { record: { kind: "position", within: "lf-card" } } };
    const nestedReg = composeBase({ "lf-board": boardDecl, "lf-column": colDecl }, [
      "widgets/lf-column.js",
    ]);
    const [advice] = declarationWarnings(
      { "lf-board": nestedReg["lf-board"] },
      nestedReg,
      "test",
    );
    assert.strictEqual(advice?.code, "position-container");
    assert.deepStrictEqual((advice?.values as Obj)["containers"], ["lf-board"]);
  });
});

describe("records/recorded-state admission & composition", () => {
  it("validates fixed payloads, owned member sets (user & agent), scalar schemas, and report text", () => {
    const base = composeBase();
    const view = memView(
      '<main><lf-options id="picks"><lf-option id="first">First</lf-option></lf-options>' +
        '<lf-draft id="draft"><pre>Initial words</pre></lf-draft>' +
        '<lf-board id="board"><lf-column id="todo" label="Todo"><lf-card id="card">Card</lf-card></lf-column>' +
        '<lf-column id="done" label="Done"></lf-column></lf-board></main>',
      base,
    );
    const moveBad: ReadonlyArray<Obj> = [
      { unit: "card", value: "done" },
      { card: "card", to: "done", rank: "0i" },
      { unit: 1, value: "done", rank: "0i" },
      { unit: "card", value: 1, rank: "0i" },
      { unit: "card", value: "done", rank: 1 },
      { unit: "card", value: "done", rank: "!" },
      { unit: "missing", value: "done", rank: "0i" },
      { unit: "card", value: "missing", rank: "0i" },
    ];
    const cases: ReadonlyArray<
      readonly [string, string, Obj, ReadonlyArray<Obj>, string]
    > = [
      [
        "picks",
        "choose",
        { value: ["first"] },
        [
          {},
          { options: ["first"] },
          { value: "first" },
          { value: [1] },
          { value: ["first"], animate: true },
          { value: ["missing"] },
        ],
        "picks",
      ],
      [
        "draft",
        "edit",
        { value: "New words" },
        [{}, { text: "New words" }, { value: 1 }, { value: "New words", text: "news" }],
        "draft",
      ],
      ["board", "move", { unit: "card", value: "done", rank: "0i" }, moveBad, "card"],
    ];
    for (const [widget, verb, valid, invalid, unit] of cases) {
      const admitted = Result.getOrThrow(admit(view, act(widget, verb, valid)));
      if (admitted.kind === "action") {
        assert.deepStrictEqual(admitted.detail, valid);
        assert.strictEqual(admitted.meaning.unit, unit);
      }
      for (const req of ["widget", "verb", "detail", "revision"] as const) {
        const missing = act(widget, verb, valid);
        delete missing[req];
        refuseEvent(admit(view, missing), undefined, { rule: "required" });
      }
      for (const detail of invalid) refuseEvent(admit(view, act(widget, verb, detail)));
    }

    // Owned member sets for both user and agent writers.
    const ownedHtml =
      '<main><lf-options id="owned" multiple><lf-option id="first">First</lf-option><lf-option id="second">Second</lf-option></lf-options>' +
      '<lf-options id="elsewhere"><lf-option id="foreign">Foreign</lf-option></lf-options></main>';
    for (const writer of ["user", "agent"] as const) {
      const reg = structuredClone(base) as Obj;
      if (writer === "agent") {
        patch(reg, {
          "lf-options.question": DEL,
          "lf-options.verbs.choose.writer": "agent",
          "lf-options.verbs.choose.words": DEL,
          "lf-options.verbs.mark": DEL,
        });
      }
      ok(validateRegistry(reg, "test registry"));
      const ownedView = memView(ownedHtml, reg as ComposedRegistry);
      const evBase: Obj = {
        kind: writer === "user" ? "action" : "report",
        author: writer,
        revision: 1,
        widget: "owned",
        verb: "choose",
      };
      for (const value of [[], ["first"], ["first", "second"]]) {
        const res = Result.getOrThrow(
          admit(ownedView, { ...evBase, detail: { value } }),
        );
        if (res.kind === "action" || res.kind === "report") {
          assert.deepStrictEqual(res.detail, { value });
          assert.deepStrictEqual(
            new Set(res.meaning.depends),
            new Set(["owned", ...value]),
          );
        }
      }
      for (const value of [
        ["foreign"],
        ["missing"],
        ["first", "foreign"],
        ["first", "first"],
      ]) {
        refuseEvent(admit(ownedView, { ...evBase, detail: { value } }));
      }
    }

    // Scalar value record inherits destination attribute schema (`enum` + `maxLength`).
    const scalarDecl = stateful();
    patch(scalarDecl, {
      "attributes.properties.value": {
        type: "string",
        enum: ["next", "forbidden"],
        maxLength: 4,
      },
    });
    const scalarView = memView(
      '<main><lf-local id="local" value="next">Local</lf-local></main>',
      composeBase({ "lf-local": scalarDecl }, ["page/widgets/lf-local.js"]),
    );
    assert.isTrue(
      Result.isSuccess(admit(scalarView, act("local", "first", { value: "next" }))),
    );
    for (const bad of ["forbidden", "other", 1]) {
      refuseEvent(admit(scalarView, act("local", "first", { value: bad })));
    }

    // Report `text: true` vs textless report.
    const workerHtml =
      '<main><lf-test-worker id="agent" state="working">Agent</lf-test-worker></main>';
    const workerView = memView(workerHtml, base);
    const rep = (detail: Obj, extra: Obj = {}): Obj => ({
      kind: "report",
      author: "agent",
      revision: 1,
      widget: "agent",
      verb: "state",
      detail,
      ...extra,
    });
    const withText = { value: "waiting", text: "Ready for review." };
    assert.isTrue(Result.isSuccess(admit(workerView, rep(withText))));
    for (const bad of [
      { value: "waiting" },
      { value: "waiting", text: "" },
      { value: "waiting", text: null },
    ]) {
      refuseEvent(admit(workerView, rep(bad)));
    }
    refuseEvent(admit(workerView, rep(withText, { kind: "action", author: "user" })));

    const textless = structuredClone((workJson as Obj)["lf-test-worker"]) as Obj;
    patch(textless, { "verbs.state.text": DEL });
    const textlessView = memView(
      workerHtml,
      composeBase({ "lf-test-worker": textless }),
    );
    assert.isTrue(Result.isSuccess(admit(textlessView, rep({ value: "waiting" }))));
    refuseEvent(admit(textlessView, rep(withText)));
  });

  it("supports self-ordering widgets, nearest position-recording ownership, and nested member record composition", () => {
    // 1. Self-ordering widget (`within` = own tag).
    const selfReg = auditReg({
      "lf-audit-list": decl({
        content: "members",
        verbs: { move: { record: { kind: "position", within: "lf-audit-list" } } },
      }),
      "lf-audit-entry": decl({
        owners: ["lf-audit-list"],
        attributes: { properties: { invalidated: BOOL } },
      }),
    });
    const selfDoc = parseSourceDocument(
      '<main><lf-audit-list id="list"><lf-audit-entry id="a">A</lf-audit-entry><lf-audit-entry id="b">B</lf-audit-entry></lf-audit-list></main>',
    );
    const selfView = createMemoryPageView({ document: selfDoc, registry: selfReg });
    const moved = Result.getOrThrow(
      admit(selfView, act("list", "move", { unit: "a", value: "list", rank: "3" })),
    );
    if (moved.kind === "action") {
      assert.deepStrictEqual(actionSummary(moved), { form: "move", unit: "A" });
      const reading = createSourceReading(selfDoc, selfReg);
      const pos = foldedPositions(
        "list",
        "move",
        { kind: "position", within: "lf-audit-list" },
        AuthoredOrders.read(reading),
        pageReading(reading, [moved], 1).projection,
      );
      assert.deepStrictEqual(Object.fromEntries(pos), { list: ["b", "a"] });
    }

    // 2. Nearest position-recording container ownership -> `outside-destination`.
    const nearestReg = auditReg({
      "lf-audit-board": AUDIT_BOARD,
      "lf-audit-lane": decl({
        content: "members",
        owners: ["lf-audit-board"],
        verbs: { sort: { record: { kind: "position", within: "lf-audit-lane" } } },
      }),
      "lf-audit-zone": decl({
        content: "members",
        owners: ["lf-audit-board", "lf-audit-lane"],
      }),
      "lf-audit-card": decl({ owners: ["lf-audit-zone"] }),
    });
    const nearestView = memView(
      '<main><lf-audit-board id="board"><lf-audit-zone id="near"><lf-audit-card id="card">Card</lf-audit-card></lf-audit-zone>' +
        '<lf-audit-lane id="lane"><lf-audit-zone id="far"></lf-audit-zone></lf-audit-lane></lf-audit-board></main>',
      nearestReg,
    );
    refuseEvent(
      admit(
        nearestView,
        act("board", "move", { unit: "card", value: "far", rank: "1" }),
      ),
      "outside-destination",
    );

    // 3. Independent nested member records compose without claiming each other's state.
    const compReg = auditReg({
      "lf-audit-board": AUDIT_BOARD,
      "lf-audit-zone": decl({
        owners: ["lf-audit-board"],
        content: "members",
        verbs: { choose: { record: { kind: "attribute", attr: "selected" } } },
      }),
      "lf-audit-card": AUDIT_CARD,
    });
    const compDoc = parseSourceDocument(
      '<main><lf-audit-board id="outer"><lf-audit-zone id="one"><lf-audit-card id="card" selected phase="idle">' +
        '<lf-audit-board id="inner"><lf-audit-zone id="inner-zone"><lf-audit-card id="inner-card" selected phase="idle">Inner</lf-audit-card>' +
        '</lf-audit-zone></lf-audit-board></lf-audit-card></lf-audit-zone><lf-audit-zone id="two"></lf-audit-zone></lf-audit-board></main>',
    );
    const compView = createMemoryPageView({ document: compDoc, registry: compReg });
    const compReading = createSourceReading(compDoc, compReg);

    const standingAfter = (commands: ReadonlyArray<Obj>) =>
      Result.map(admitEvents(compView, [], commands, { now: NOW }), (events) => {
        const { projection } = pageReading(compReading, events, 1);
        const places = foldedPositions(
          "outer",
          "move",
          { kind: "position", within: "lf-audit-zone" },
          AuthoredOrders.read(compReading),
          projection,
        );
        return {
          places: Object.fromEntries(places),
          standing: [...projection.desired.values()].map(({ event }) => event.id),
        };
      });

    const cmds: Array<Obj> = [
      act("one", "choose", { value: ["card"] }, { id: "e1" }),
      act("card", "phase", { value: "running" }, { id: "e2" }),
      act("outer", "move", { unit: "card", value: "two", rank: "1" }, { id: "e3" }),
    ];
    assert.deepStrictEqual(Result.getOrThrow(standingAfter(cmds)), {
      places: { one: [], two: ["card"] },
      standing: ["e1", "e2", "e3"],
    });
    const undone = [...cmds, { id: "e4", kind: "undo", author: "user", undoes: "e3" }];
    assert.deepStrictEqual(Result.getOrThrow(standingAfter(undone)), {
      places: { one: ["card"], two: [] },
      standing: ["e1", "e2"],
    });
    refuseEvent(
      standingAfter([...cmds, act("one", "choose", { value: ["card"] }, { id: "e5" })]),
      "unknown-members",
    );
    const foreign: ReadonlyArray<readonly [string, string, Obj]> = [
      ["one", "choose", { value: ["inner-card"] }],
      ["outer", "move", { unit: "inner-card", value: "two", rank: "1" }],
      ["outer", "move", { unit: "card", value: "inner-zone", rank: "1" }],
    ];
    for (const [w, v, d] of foreign) refuseEvent(admit(compView, act(w, v, d)));

    // 4. Member scalar and parent selection cannot share an attribute (static & dynamic on move).
    const staticClash = structuredClone(compReg) as Obj;
    patch(staticClash, { "lf-audit-zone.verbs.choose.record.attr": "phase" });
    ok(validateRegistry(staticClash, "static clash"));
    const staticCodes = markupFindings(compDoc, staticClash as ComposedRegistry).map(
      (f) => f.code,
    );
    assert.deepStrictEqual(new Set(staticCodes), new Set(["member-record-slot"]));

    const movableReg = auditReg({
      "lf-audit-board": AUDIT_BOARD,
      "lf-audit-left": decl({
        content: "members",
        owners: ["lf-audit-board"],
        verbs: { choose: { record: { kind: "attribute", attr: "selected" } } },
      }),
      "lf-audit-right": decl({
        content: "members",
        owners: ["lf-audit-board"],
        verbs: { choose: { record: { kind: "attribute", attr: "phase" } } },
      }),
      "lf-audit-zone": decl({
        content: "members",
        owners: ["lf-audit-left", "lf-audit-right"],
      }),
      "lf-audit-card": AUDIT_CARD,
    });
    const movableDoc = parseSourceDocument(
      '<main><lf-audit-board id="board"><lf-audit-left id="left"><lf-audit-zone id="one">' +
        '<lf-audit-card id="card" phase="idle">Card</lf-audit-card></lf-audit-zone></lf-audit-left>' +
        '<lf-audit-right id="right"><lf-audit-zone id="two"></lf-audit-zone></lf-audit-right></lf-audit-board></main>',
    );
    assert.deepStrictEqual(markupFindings(movableDoc, movableReg), []);
    const movView = createMemoryPageView({
      document: movableDoc,
      registry: movableReg,
    });
    refuseEvent(
      admit(movView, act("board", "move", { unit: "card", value: "two", rank: "1" })),
      "member-record-slot",
      { owner: "right" },
    );
  });
});

describe("records/vocabulary history, wakeups, and revised state definitions", () => {
  it.live(
    "a late gesture quiet on its own version stays quiet, and one the newest version no longer hears wakes nobody",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-late-" });
        const html =
          '<!doctype html><html><head><title>Choice</title></head><body><main><lf-group id="ask" label="Which pick?"><lf-pick id="choice" value="author">Pick</lf-pick></lf-group></main></body></html>';
        const matrix: ReadonlyArray<readonly [boolean, "question" | "task"]> = [
          [true, "question"],
          [false, "question"],
          [true, "task"],
          [false, "task"],
        ];

        for (const [declares, declaration] of matrix) {
          const dir = path.join(tmp, `${declares}-${declaration}`);
          yield* writePage(dir, {
            html,
            files: { "page/widgets/lf-pick.js": "export function upgrade() {}\n" },
          });
          const publish = Effect.fnUntraced(function* (declared: boolean, ver: number) {
            const pick = stateful();
            if (declared && declaration === "question") pick["question"] = "first";
            else if (declared) patch(pick, { "verbs.first.task": true });
            yield* writeJson(dir, "page/registry.json", { "lf-pick": pick });
            yield* stamp(dir, ver);
          });
          yield* publish(!declares, 1);
          const original = latestRevision(yield* readEvents(dir))!;
          yield* publish(declares, 2);
          assert.isAbove(latestRevision(yield* readEvents(dir))!, original);

          const action = yield* appendOne(
            dir,
            act("choice", "first", { value: "user" }, { revision: original }),
          );
          assert.isFalse(action.attention);
          assert.strictEqual(action["facts"]?.sent, declares ? false : undefined);
          assert.strictEqual(
            action.kind === "action" && Object.hasOwn(action.meaning, "answer"),
            !declares && declaration === "question",
          );
          assert.deepStrictEqual(unacknowledged(yield* readEvents(dir), 0), []);
        }
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "wakes with recorded identity after undo and keeps captured history across verb rename and widget removal",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-hist-" });
        const baseHtml =
          '<!doctype html><html><head><title>Hist</title></head><body><main><section id="s1"><p>Hi</p></section></main></body></html>';
        const localHtml =
          '<!doctype html><html><head><title>Local</title></head><body><main><section id="s1"><lf-local id="local-choice" value="author">Local</lf-local></section></main></body></html>';

        // 1. Wakeup uses recorded identity after undoing a reaction with explicit id.
        const wakeDir = path.join(tmp, "wake");
        yield* writePage(wakeDir, { html: baseHtml });
        yield* stamp(wakeDir, 1);
        const reaction = yield* appendOne(wakeDir, {
          id: "pending",
          kind: "comment",
          author: "user",
          revision: 1,
          emoji: "✂️",
        });
        yield* appendOne(wakeDir, {
          kind: "undo",
          author: "user",
          undoes: reaction.id,
        });
        const fresh = yield* appendOne(wakeDir, {
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Fresh input",
        });
        assert.notStrictEqual(fresh.id, reaction.id);
        assert.isTrue(fresh.attention);
        assert.deepStrictEqual(
          unacknowledged(yield* readEvents(wakeDir), fresh.seq - 1),
          [fresh],
        );

        // 2. Verb rename keeps old actions in r1 history (undo restores first) and activates r2.
        const renameDir = path.join(tmp, "rename");
        const local = stateful();
        yield* writePage(renameDir, {
          html: localHtml,
          files: {
            "page/widgets/lf-local.js": "export function upgrade() {}\n",
            "page/registry.json": JSON.stringify({ "lf-local": local }),
          },
        });
        yield* stamp(renameDir, 1);
        const first = yield* appendOne(
          renameDir,
          act("local-choice", "first", { value: "first" }),
        );
        const second = yield* appendOne(
          renameDir,
          act("local-choice", "first", { value: "second" }),
        );
        const evs = yield* readEvents(renameDir);
        const r1 = yield* loadRevision(renameDir, 1, evs);
        const undo: EventRecord = {
          kind: "undo",
          id: "undo-second",
          seq: evs.length + 1,
          ts: NOW,
          author: "user",
          attention: false,
          undoes: second.id,
        };
        const desired = [
          ...pageReading(r1.reading, [...evs, undo], 1).projection.desired.values(),
        ];
        assert.strictEqual(desired[0]?.event.id, first.id);

        const verbs = local["verbs"] as Obj;
        verbs["second"] = verbs["first"];
        delete verbs["first"];
        yield* writeJson(renameDir, "page/registry.json", { "lf-local": local });
        assert.deepStrictEqual(yield* activateSource(renameDir), {
          revision: 2,
          error: null,
          created: true,
        });

        // 3. Removing an invalidated page widget & module activates r3 while r1 history keeps the action.
        const remDir = path.join(tmp, "remove");
        yield* writePage(remDir, {
          html: localHtml,
          files: {
            "page/widgets/lf-local.js": "export function upgrade() {}\n",
            "page/registry.json": JSON.stringify({ "lf-local": stateful() }),
          },
        });
        yield* stamp(remDir, 1);
        const kept = yield* appendOne(
          remDir,
          act("local-choice", "first", { value: "user" }),
        );
        yield* writeFile(
          remDir,
          "index.html",
          localHtml.replace('value="author"', 'value="author-next" invalidated'),
        );
        assert.deepStrictEqual((yield* stamp(remDir, 2, "Retract.")).invalidated, [
          "local-choice",
        ]);

        yield* writeJson(remDir, "page/registry.json", {});
        yield* fs.remove(path.join(remDir, "page", "widgets", "lf-local.js"));
        yield* writeFile(remDir, "index.html", baseHtml);
        assert.deepStrictEqual(yield* activateSource(remDir), {
          revision: 3,
          error: null,
          created: true,
        });

        const remEvs = yield* readEvents(remDir);
        const remR1 = yield* loadRevision(remDir, 1, remEvs);
        const coord = coordinateKey(["local-choice", "local-choice", "first"]);
        assert.strictEqual(
          pageReading(remR1.reading, remEvs, 1).projection.desired.get(coord)?.event.id,
          kept.id,
        );
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "keeps r1 history and admits new typed state across all revised state definitions",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-def-" });
        const html =
          '<!doctype html><html><head><title>Def</title></head><body><main><section id="s1">' +
          '<lf-local id="local-choice" value="old" target="new">Local</lf-local></section></main></body></html>';
        const coord = coordinateKey(["local-choice", "local-choice", "first"]);
        const edits: ReadonlyArray<
          readonly [string, Record<string, unknown>, boolean, boolean]
        > = [
          ["slot", { "verbs.first.record.attr": "target" }, false, false],
          ["enum", { "attributes.properties.value.enum": ["new"] }, false, false],
          [
            "pattern",
            { "attributes.properties.value": { type: "string", pattern: "^new$" } },
            false,
            false,
          ],
          [
            "description",
            { "attributes.properties.value.description": "Clarified." },
            true,
            true,
          ],
          [
            "broaden",
            { "attributes.properties.value.enum": ["old", "new", "later"] },
            true,
            false,
          ],
        ];

        for (const [change, ops, keepsAction, sameState] of edits) {
          const dir = path.join(tmp, change);
          const local = stateful();
          patch(local, {
            "attributes.properties.value": {
              type: "string",
              enum: ["old", "new"],
              description: "Original.",
            },
            "attributes.properties.target": STR,
          });
          yield* writePage(dir, {
            html,
            files: {
              "page/widgets/lf-local.js": "export function upgrade() {}\n",
              "page/registry.json": JSON.stringify({ "lf-local": local }),
            },
          });
          yield* stamp(dir, 1);

          const orig = yield* appendOne(
            dir,
            act("local-choice", "first", { value: "old" }),
          );
          if (orig.kind === "action") {
            assert.deepStrictEqual(orig.meaning.state?.record, {
              kind: "value",
              attr: "value",
            });
          }

          patch(local, ops);
          yield* writeJson(dir, "page/registry.json", { "lf-local": local });
          yield* writeFile(
            dir,
            "index.html",
            html.replace('value="old"', 'value="new"'),
          );
          assert.deepStrictEqual(yield* activateSource(dir), {
            revision: 2,
            error: null,
            created: true,
          });

          const evsR2 = yield* readEvents(dir);
          const r2 = yield* loadRevision(dir, 2, evsR2);
          const r1 = yield* loadRevision(dir, 1, evsR2);
          assert.strictEqual(
            pageReading(r2.reading, evsR2, 2).projection.actions.size > 0,
            keepsAction,
            change,
          );
          assert.strictEqual(
            pageReading(r1.reading, evsR2, 1).projection.desired.get(coord)?.event.id,
            orig.id,
          );

          const revised = yield* appendOne(
            dir,
            act("local-choice", "first", { value: "new" }, { revision: 2 }),
          );
          const all = yield* readEvents(dir);
          const r2Details = [
            ...pageReading(r2.reading, all, 2).projection.actions.values(),
          ].map((e) => e.event.detail);
          assert.deepStrictEqual(r2Details, [{ value: "new" }]);
          if (orig.kind === "action" && revised.kind === "action") {
            assert.strictEqual(
              JSON.stringify(revised.meaning.state) ===
                JSON.stringify(orig.meaning.state),
              sameState,
              change,
            );
          }
          assert.isTrue(all.some((e) => e.id === orig.id));
        }
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it("re-offering a removed enum option restores the standing answer and undo stack", () => {
    const makeReg = (offered: ReadonlyArray<string>): ComposedRegistry => {
      const local = stateful();
      patch(local, {
        "attributes.properties.value": { type: "string", enum: [...offered] },
      });
      return composeBase({ "lf-local": local }, ["page/widgets/lf-local.js"]);
    };
    const doc = parseSourceDocument(
      '<main><lf-local id="checkout">Local</lf-local></main>',
    );
    const regs = [
      makeReg(["later", "accept"]),
      makeReg(["later", "leave"]),
      makeReg(["later", "accept"]),
      makeReg(["later", "leave"]),
    ];
    const view = createMemoryPageView({
      revisions: new Map(
        regs.map((registry, i) => [i + 1, createSourceReading(doc, registry)]),
      ),
    });
    const log = Result.getOrThrow(
      admitEvents(
        view,
        [],
        [
          act("checkout", "first", { value: "later" }),
          act("checkout", "first", { value: "accept" }),
        ],
        { now: NOW },
      ),
    );
    const stands = (rev: number, evs: ReadonlyArray<EventRecord>) => {
      const proj = pageReading(
        createSourceReading(doc, regs[rev - 1]!),
        evs,
        rev,
      ).projection;
      return {
        state: [...proj.actions.values()].map((e) => e.event.detail["value"]),
        inForce: [...proj.inForce.values()].map((e) => e.detail["value"]),
      };
    };

    assert.deepStrictEqual(stands(2, log), { state: [], inForce: [] });
    assert.deepStrictEqual(stands(3, log), {
      state: ["accept"],
      inForce: ["later", "accept"],
    });
    const leave = Result.getOrThrow(
      admit(view, act("checkout", "first", { value: "leave" }, { revision: 4 }), log),
    );
    assert.deepStrictEqual(stands(4, [...log, leave]), {
      state: ["leave"],
      inForce: ["leave"],
    });
  });
});
