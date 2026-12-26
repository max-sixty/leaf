/**
 * Served-reading fold contracts: summaries, message/reply/rewrite/reaction
 * withdrawals, ephemeral progress completions, resolve targets, default
 * "Agent" naming, non-holding board moves, multi-revision gesture sequences
 * & draft labels, thread/widget questions, and served-state tail diffing /
 * per-page memory isolation.
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, Path, Result } from "effect";
import { beforeAll, describe, expect, test } from "vitest";
import type {
  ServedReading,
  ServedTail,
  ServedThread,
} from "../../browser/types/contract";
import type { PagePresence } from "../agents/presence";
import { buildServedReading } from "../serving/served-page";
import { REMEMBERED, type TailPatchOp, makeTailStore } from "../serving/tail";
import { type StoredData, dataVersion, valueRevision } from "../source/data";
import { parseSourceDocument } from "../source/html";
import { composePageFromSnapshots, readLayerPackages } from "../source/layer";
import { createSourceReading } from "../source/reading";
import {
  type ComposedRegistry,
  type RegistryObject,
  kernelEventKinds,
} from "../source/registry";
import { type LoadedRevision, revisionLabels } from "../source/revisions";
import { pluginRoot } from "../storage/files";
import { workState } from "./activity";
import { admitEvent, createMemoryPageView } from "./admission";
import { type EventRecord, toEventRecord } from "./events";
import type { EventRefusedError } from "./findings";
import { pageReading, replaced } from "./projection";
import { answered } from "./standing";
import { withdrawnIds } from "./threads";

type Cmd = Record<string, unknown>;

const NOW = "2026-09-19T12:00:00+00:00";
const UNCLAIMED: PagePresence = {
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
const CLAIMED: PagePresence = {
  ...UNCLAIMED,
  session_alive: true,
  claim_session: "session-1",
  turn: "turn-1",
  turn_opened: NOW,
};
const AGENT = { author: "agent", agent: "Agent", session: "session-1" } as const;
const CODEX = { author: "agent", agent: "Codex", session: "session-1" } as const;
const CLAUDE = { author: "agent", agent: "Claude", session: "session-1" } as const;

const leafPage = (title: string, body: string): string =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head>` +
  `<body><main class="layout-column">${body}</main></body></html>`;

const HUB = leafPage(
  "command hub",
  '<h1 id="h">Atlas</h1><lf-test-plan id="atlas" label="Replace the parser">' +
    '<lf-test-task id="goal-parser" status="active" talk><strong>Replace the XML parser</strong></lf-test-task></lf-test-plan>',
);
const ROUTES_MSG =
  'Choose.\n\n<lf-options id="routes"><lf-option id="route-a">A</lf-option><lf-option id="route-b">B</lf-option></lf-options>';

const c = (text: string, x?: Cmd): Cmd => ({ kind: "comment", text, ...x });
const r = (parent: string, text: string, x?: Cmd): Cmd => ({
  kind: "reply",
  parent,
  text,
  ...x,
});
const a = (parent: string, text: string, x?: Cmd): Cmd => ({
  kind: "reply",
  ...AGENT,
  parent,
  text,
  ...x,
});
const ed = (message: string, text: string, x?: Cmd): Cmd => ({
  kind: "edit",
  message,
  text,
  ...x,
});
const un = (undoes: string, x?: Cmd): Cmd => ({ kind: "undo", undoes, ...x });
const sum = (from: string, through: string, text: string, x?: Cmd): Cmd => ({
  kind: "summary",
  ...AGENT,
  thread: "e1",
  from,
  through,
  text,
  ...x,
});
const act = (widget: string, verb: string, detail: Cmd, x?: Cmd): Cmd => ({
  kind: "action",
  widget,
  verb,
  detail,
  ...x,
});

let defaultRegistry: ComposedRegistry;
let hubRegistry: ComposedRegistry;

const composeLayer = (extra: ReadonlyArray<string>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = yield* pluginRoot();
      const packages = yield* readLayerPackages({ packages: [...extra] }, root);
      const { registry } = yield* composePageFromSnapshots({
        packages,
        packageNames: [...extra],
        rawPageRegistry: undefined,
        pageRegistryPath: "page/registry.json",
        pageWidgets: [],
        layerPath: path.join(root, "layer.json"),
      });
      return {
        ...registry,
        $layer: { packages: [...extra], identity: "0".repeat(16) },
      } as ComposedRegistry;
    }).pipe(Effect.provide(BunServices.layer)),
  );

beforeAll(async () => {
  defaultRegistry = await composeLayer(["default"]);
  hubRegistry = await composeLayer(["default", "./tests/fixtures/packages/work"]);
});

const servedData = (
  sources: Readonly<Record<string, readonly [run: string, value: unknown]>>,
  contract: string,
): StoredData => {
  const entries = Object.fromEntries(
    Object.entries(sources).map(([name, [run, value]]) => [
      name,
      { contract, revision: valueRevision(value), run, updated: NOW, value },
    ]),
  );
  return { version: dataVersion(entries), sources: entries };
};

interface FoldOpts {
  readonly registry?: ComposedRegistry;
  readonly viewRevision?: number;
  readonly presence?: PagePresence;
  readonly data?: StoredData;
}

const enc = new TextEncoder();

const foldResult = (
  documents: string | Readonly<Record<number, string>>,
  commands: ReadonlyArray<Cmd> = [],
  opts: FoldOpts = {},
): Result.Result<ServedReading, EventRefusedError> => {
  const docMap: Record<number, string> =
    typeof documents === "string" ? { 1: documents } : { ...documents };
  const registry = opts.registry ?? defaultRegistry;
  const presence = opts.presence ?? UNCLAIMED;
  const data: StoredData = opts.data ?? { version: "0".repeat(16), sources: {} };
  const revs = Object.keys(docMap)
    .map(Number)
    .sort((x, y) => x - y);
  const readings = new Map(
    revs.map(
      (n) =>
        [n, createSourceReading(parseSourceDocument(docMap[n]!), registry)] as const,
    ),
  );
  const view = createMemoryPageView({
    revisions: readings,
    sources: new Map(Object.entries(data.sources)),
  });

  const kinds = kernelEventKinds();
  const log: Array<EventRecord> = [];
  const pending = revs.slice(1);
  const activate = (through: number) => {
    while (pending.length > 0 && pending[0]! <= through) {
      const rev = pending.shift()!;
      const prev = revs.filter((n) => n < rev).at(-1)!;
      log.push(
        toEventRecord({
          id: `r${rev}`,
          seq: log.length + 1,
          ts: NOW,
          author: "page",
          kind: "activation",
          attention: false,
          revision: rev,
          activation: `r${rev}-${"0".repeat(16)}`,
          replaced: replaced(
            pageReading(readings.get(prev)!, log, prev),
            readings.get(rev)!,
          ),
        }),
      );
    }
  };

  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i]!;
    const kind = typeof cmd["kind"] === "string" ? cmd["kind"] : "";
    const props = (
      kinds[kind] as { readonly record?: { readonly properties?: Cmd } } | undefined
    )?.record?.properties;
    activate(typeof cmd["revision"] === "number" ? cmd["revision"] : 1);

    const stamped: Cmd = {
      id: `e${i + 1}`,
      ts: NOW,
      author: "user",
      ...(props && "revision" in props ? { revision: 1 } : {}),
      ...cmd,
    };
    if (
      stamped["kind"] === "edit" &&
      stamped["author"] === "user" &&
      !("base" in stamped) &&
      typeof stamped["message"] === "string"
    ) {
      const target = stamped["message"];
      const withdrawn = withdrawnIds(log);
      let ver = target;
      for (const e of log) {
        if (e.kind === "edit" && e.message === target && !withdrawn.has(e.id))
          ver = e.id;
      }
      stamped["base"] = ver;
    }
    const admitted = admitEvent(view, log, stamped, { now: NOW });
    if (Result.isFailure(admitted)) return Result.fail(admitted.failure);
    log.push(admitted.success);
  }
  activate(revs.at(-1)!);

  const activeRevision = revs.at(-1)!;
  const loadedRevs = new Map<number, LoadedRevision>(
    revs.map((n) => [
      n,
      {
        revision: n,
        name: `r${n}-${"0".repeat(16)}`,
        activatedAt: NOW,
        htmlRelPath: `revisions/r${n}.html`,
        executable: "0".repeat(64),
        artifact: {
          html: enc.encode(docMap[n]!),
          resources: new Map(),
          packages: [],
          hasLayerPackages: true,
          manifestBytes: new Uint8Array(),
          digest: `sha256:${"0".repeat(64)}`,
        },
        reading: readings.get(n)!,
      },
    ]),
  );
  const work = workState(
    "/tmp/folded-page",
    log,
    readings.get(activeRevision)!,
    activeRevision,
    presence,
    NOW,
  );
  return Result.succeed(
    buildServedReading({
      now: NOW,
      taken: log.length + 1,
      activeRevision,
      events: log,
      allRevisions: new Set(revs),
      revisions: loadedRevs,
      work,
      data,
      files: {},
      presence,
      viewRevision: opts.viewRevision ?? null,
    }),
  );
};

const fold = (
  docs: string | Readonly<Record<number, string>>,
  cmds: ReadonlyArray<Cmd> = [],
  opts: FoldOpts = {},
): ServedReading => {
  const res = foldResult(docs, cmds, opts);
  if (Result.isFailure(res))
    throw new Error(`Unexpected refusal: ${res.failure.message}`);
  return res.success;
};

const viewOf = (s: ServedReading, rev = s.active!.revision) =>
  s.browser!.views[String(rev)]!;
const threadsOf = (s: ServedReading): Record<string, ServedThread> =>
  Object.fromEntries(viewOf(s).thread.threads.map((t) => [t.id, t]));
const progressOf = (t: ServedThread): Record<string, string | null> =>
  Object.fromEntries(
    t.msgs
      .filter((m) => "completed_by" in m)
      .map((m) => [m.id, m.completed_by ?? null]),
  );
const userQs = (s: ServedReading) =>
  viewOf(s).questions.filter((q) => q.next_actor === "user");
const ownTasks = (s: ServedReading) =>
  viewOf(s).tasks.filter((t) => t.source.kind === "task");

describe("summaries, withdrawals, and settled turns", () => {
  test("overlapping summaries survive user rewrites, keep trailing messages, and leave folded questions owed", () => {
    const t = threadsOf(
      fold(HUB, [
        c("one"),
        r("e1", "two"),
        a("e2", "three"),
        r("e3", "four"),
        sum("e1", "e2", "First."),
        sum("e1", "e3", "Extended."),
        ed("e2", "two, revised", { author: "user" }),
      ]),
    )["e1"]!;
    expect(t.summaries.map((s) => [s.covers, s.text])).toEqual([
      [["e1", "e2", "e3"], "Extended."],
    ]);
    expect(t.msgs.map((m) => m.text)).toEqual(["one", "two, revised", "three", "four"]);

    const qFolded = fold(HUB, [
      c("Which route?", { author: "agent", question: true }),
      r("e1", "Checking.", { author: "agent" }),
      r("e1", "Found one lead.", { author: "agent" }),
      sum("e1", "e2", "Asked route; checking.", CODEX),
    ]);
    expect(userQs(qFolded).map((q) => q.message)).toEqual(["e1"]);
    expect(threadsOf(qFolded)["e1"]!.summaries[0]?.covers).toEqual(["e1", "e2"]);
  });

  test("withdrawn message drops earlier rewrite; undone retry restores failed answer; withdrawn reply reopens nothing", () => {
    const withdrawn = fold(HUB, [
      c("Ship it?"),
      a("e1", "Which?", { responds: "e1" }),
      r("e2", "The beta."),
      a("e3", "OK.", { responds: "e3" }),
      ed("e3", "The release."),
      un("e3"),
    ]);
    const taken = threadsOf(withdrawn)["e1"]!.msgs.find((m) => m.id === "e3")!;
    expect(taken.text).toBe("");
    expect(taken.withdrawn?.was).toBe("The beta.");
    expect("edited" in taken).toBe(false);
    expect(withdrawn.workflows).toEqual([]);

    const failed = fold(HUB, [
      c("Ship it?"),
      a("e1", "No answer.", { responds: "e1", failure: "turn_failed" }),
      r("e2", "Try again?"),
      un("e3"),
    ]);
    expect(failed.workflows.map((w) => w.input)).toEqual(["e1"]);

    const resolved = fold(HUB, [
      c("Ship it?"),
      a("e1", "Done.", { responds: "e1" }),
      { kind: "resolve", thread: "e1" },
      r("e2", "One more thing."),
      a("e4", "Noted.", { unannounced: true }),
      un("e4"),
    ]);
    const thread = threadsOf(resolved)["e1"]!;
    expect(thread.msgs.map((m) => m.id)).toEqual(["e1", "e2", "e4", "e5"]);
    expect(thread.resolved?.id).toBe("e3");
    expect(resolved.workflows).toEqual([]);
  });

  const ans = (parent: string, responds: string, x?: Cmd) =>
    a(parent, ".", { responds, ...x });
  const rx = (parent: string): Cmd => ({ kind: "reply", parent, emoji: "👍" });

  test.each<readonly [string, ReadonlyArray<Cmd>]>([
    ["answered message", [r("e1", "D?"), ans("e2", "e2"), un("e2")]],
    ["answered message without child", [r("e1", "D?"), ans("e1", "e2"), un("e2")]],
    [
      "message whose rewrite was answered",
      [r("e1", "D?"), ed("e2", "T?"), ans("e2", "e3"), un("e2")],
    ],
    ["answered rewrite", [r("e1", "D?"), ed("e2", "T?"), ans("e2", "e3"), un("e3")]],
    [
      "reaction the answer stands on",
      [r("e1", "D?"), rx("e2"), ans("e3", "e2"), un("e3")],
    ],
    [
      "turn taken back before answer",
      [r("e1", "D?"), r("e2", "T?"), un("e3"), ans("e2", "e2")],
    ],
    [
      "rewrite taken back before answer",
      [r("e1", "D?"), ed("e2", "T?"), un("e3"), ans("e2", "e2")],
    ],
    [
      "rewritten turn taken back before answer",
      [r("e1", "D?"), r("e2", "T?"), ed("e3", "B?"), un("e3"), ans("e2", "e2")],
    ],
    [
      "answered retry of failed answer",
      [
        ans("e1", "e1", { failure: "turn_failed" }),
        r("e2", "Retry?"),
        ans("e3", "e3"),
        un("e3"),
      ],
    ],
  ])("taking back %s leaves settled work settled", (_name, log) => {
    expect(fold(HUB, [c("Ship it?"), ...log]).workflows).toEqual([]);
  });
});

describe("ephemeral progress completions and unread tracking", () => {
  test("user reply holds prior step open until agent answers; completions survive edits and summaries", () => {
    const id = { ...CODEX, turn: "turn-1" };
    const log = [
      c("Check."),
      r("e1", "Mounts.", { ...id, ephemeral: true }),
      r("e1", "Camera?"),
      r("e1", "Checking camera.", { ...id, ephemeral: true }),
    ];
    const pending = threadsOf(fold(HUB, log, { presence: CLAIMED }))["e1"]!;
    expect(progressOf(pending)).toEqual({});
    expect(pending.unread).toEqual({});

    const done = threadsOf(
      fold(HUB, [...log, r("e1", "Both fit.", id)], { presence: CLAIMED }),
    )["e1"]!;
    expect(progressOf(done)).toEqual({ e2: "e5", e4: "e5" });
    expect(done.msgs.map((m) => m.text)).toEqual([
      "Check.",
      "Mounts.",
      "Camera?",
      "Checking camera.",
      "Both fit.",
    ]);
    expect(done.unread).toEqual({ e5: "e5" });

    const seq = [
      c("Check."),
      r("e1", "Mounts.", { ...CODEX, ephemeral: true }),
      r("e1", "Camera.", { ...CODEX, ephemeral: true }),
      r("e1", "Both fit.", CODEX),
    ];
    const edited = threadsOf(fold(HUB, [...seq, ed("e2", "Mounts checked.", CODEX)]))[
      "e1"
    ]!;
    expect(edited.summaries).toEqual([]);
    expect(progressOf(edited)).toEqual({ e2: "e3", e3: "e4" });
    expect(edited.msgs[1]!.text).toBe("Mounts checked.");
    expect(edited.unread).toEqual({ e4: "e4" });

    const summed = threadsOf(fold(HUB, [...seq, sum("e1", "e2", "Checked.", CODEX)]))[
      "e1"
    ]!;
    expect(summed.summaries.map((s) => [s.covers, s.text])).toEqual([
      [["e1", "e2"], "Checked."],
    ]);
    expect(progressOf(summed)).toEqual({ e2: "e3", e3: "e4" });
    expect(summed.unread).toEqual({ e4: "e4" });
  });

  test("unowed steps follow session generation or linked starts; emoji ends steps while other threads do not", () => {
    const gen: PagePresence = { ...CLAIMED, session_began: NOW };
    const ended: PagePresence = { ...gen, turn_closed: NOW, session_alive: false };
    const ends = (ev: ReadonlyArray<Cmd>, presence: PagePresence) =>
      progressOf(threadsOf(fold(HUB, ev, { presence }))["e1"]!);
    const cl = (p: string, t: string, x?: Cmd) => r(p, t, { ...CLAUDE, ...x });

    const step = [
      c("Which fork?"),
      cl("e1", "Its own.", { responds: "e1" }),
      cl("e1", "Recording.", { ephemeral: true, turn: "turn-1" }),
    ];
    expect(ends(step, gen)).toEqual({});
    expect(ends(step, { ...gen, turn_closed: NOW })).toEqual({});
    expect(ends(step, { ...gen, turn: "turn-2" })).toEqual({});
    expect(ends(step, ended)).toEqual({ e3: null });
    expect(
      ends(
        [
          ...step,
          r("e1", "Title?"),
          cl("e4", "Checking.", { ephemeral: true, turn: "turn-1" }),
        ],
        ended,
      ),
    ).toEqual({
      e3: null,
    });

    const todo = [
      c("Migrate."),
      cl("e1", "Will do.", { responds: "e1", task: { title: "Migrate" } }),
      cl("e2", "Running.", { ephemeral: true, start: { item: "e2" }, turn: "turn-1" }),
    ];
    expect(ends(todo, { ...gen, turn_closed: NOW })).toEqual({});
    expect(
      ends(
        [
          ...todo,
          { ...CLAUDE, kind: "task_status", item: "e2", state: "done", detail: "OK." },
        ],
        gen,
      ),
    ).toEqual({
      e3: null,
    });

    const pick = [
      c(ROUTES_MSG, CLAUDE),
      act("routes", "choose", { value: ["route-a"] }, { answered: true }),
      cl("e1", "Recording.", {
        ephemeral: true,
        start: { item: "e2" },
        turn: "turn-1",
      }),
    ];
    expect(ends(pick, gen)).toEqual({});
    expect(ends(pick, { ...gen, turn_closed: NOW })).toEqual({});
    expect(ends(pick, ended)).toEqual({ e3: null });
    expect(ends([...pick, cl("e1", "Recorded.", { responds: "e2" })], gen)).toEqual({
      e3: "e4",
    });

    const emojiLog: Array<Cmd> = [
      c("Schedule?"),
      r("e1", "Mounts.", { ...CODEX, ephemeral: true }),
      { kind: "reply", ...CODEX, parent: "e1", emoji: "👍" },
      r("e1", "Failed.", { ...CODEX, failure: "unavailable", responds: "e1" }),
      r("e1", "Retrying.", { ...CODEX, ephemeral: true }),
      c("Separate?"),
      r("e6", "Separate answer.", CODEX),
    ];
    const pending = threadsOf(fold(HUB, emojiLog))["e1"]!;
    expect(progressOf(pending)).toEqual({ e2: "e3", e5: null });
    expect(pending.unread).toEqual({ e3: "e3", e4: "e4" });

    const doneLog = [...emojiLog, r("e1", "Both fit.", CODEX)];
    const done = threadsOf(fold(HUB, doneLog))["e1"]!;
    expect(progressOf(done)).toEqual({ e2: "e3", e5: "e8" });
    expect(done.unread).toEqual({ e3: "e3", e4: "e4", e8: "e8" });

    const revised = threadsOf(
      fold(HUB, [
        ...doneLog,
        { kind: "read", messages: [{ message: "e8", version: "e8" }] },
        ed("e8", "One fits.", CODEX),
      ]),
    )["e1"]!;
    expect(revised.unread).toEqual({ e3: "e3", e4: "e4", e8: "e10" });
  });
});

describe("resolve, default Agent naming, non-holding moves, gestures, and questions", () => {
  test("resolve enforces thread id, unnamed agent defaults to 'Agent' across surfaces, and non-asking board moves do not hold", () => {
    const held = [
      c("Park.", { anchor: { element: "goal-parser" }, holds: "goal-parser" }),
      r("e1", "Ready.", { author: "agent" }),
    ];
    expect(
      threadsOf(fold(HUB, held, { registry: hubRegistry }))["e1"]!.resolved,
    ).toBeNull();
    const bad = foldResult(HUB, [...held, { kind: "resolve", thread: "e2" }], {
      registry: hubRegistry,
    });
    expect(Result.isFailure(bad) && bad.failure.message).toContain(
      "unknown thread 'e2'",
    );
    const ok = threadsOf(
      fold(HUB, [...held, { kind: "resolve", thread: "e1" }], {
        registry: hubRegistry,
      }),
    )["e1"]!;
    expect(ok.resolved?.kind === "resolve" ? ok.resolved.thread : null).toBe("e1");
    expect(ok.leading).toBeNull();

    const named = fold(
      leafPage("Route", '<h1 id="h">Route</h1><lf-activity id="feed"></lf-activity>'),
      [
        c("Way?", { anchor: { element: "h" } }),
        r("e1", "North.", { author: "agent" }),
        r("e2", "Or south.", CODEX),
        { kind: "resolve", author: "agent", thread: "e1" },
      ],
    );
    const t = threadsOf(named)["e1"]!;
    expect(t.msgs.map((m) => m.agent ?? null)).toEqual([null, "Agent", "Codex"]);
    expect(t.resolved?.agent).toBe("Agent");
    expect(named.browser!.history.map((x) => [x.id, x.agent])).toEqual([
      ["e4", "Agent"],
      ["e3", "Codex"],
      ["e2", "Agent"],
      ["e1", null],
    ]);

    const board = (defaultRegistry["lf-board"] as RegistryObject)["example"] as string;
    const moved = fold(HUB, [
      c("Lay out board."),
      r("e1", `Which first?\n\n${board}`, {
        author: "agent",
        responds: "e1",
        question: true,
      }),
      act("feeder-board", "move", {
        unit: "card-baffle",
        value: "col-doing",
        rank: "0i",
      }),
      c("And the heater?"),
    ]);
    expect(moved.workflows.map((w) => [w.id, w.thread, w.task])).toEqual([
      ["e4", "e4", "e4"],
    ]);
    expect(threadsOf(moved)["e1"]!.leading).toBe("message:e2");
    expect(threadsOf(moved)["e4"]!.leading).toBe("e4");
  });

  test("a press that asks for the agent opens a task of its own, and a quiet one none", () => {
    const verb = (unit: string, more = {}) => ({
      unit,
      detail: {
        type: "object",
        properties: { [unit]: { type: "string" } },
        additionalProperties: false,
      },
      ...more,
    });
    const registry = {
      ...defaultRegistry,
      "lf-tool": {
        ...(defaultRegistry["lf-tabs"] as RegistryObject),
        verbs: {
          launch: verb("request", { attention: true }),
          archive: verb("widget", { attention: true }),
          note: verb("widget"),
        },
      },
    } as unknown as ComposedRegistry;
    const page = leafPage("Tool", '<lf-tool id="tool"></lf-tool>');
    const tasks = (...cmds: ReadonlyArray<Cmd>) =>
      fold(page, cmds, { registry }).workflows.map(({ id, task }) => [id, task]);
    const launch = (request: string) => act("tool", "launch", { request });
    const done = (item: string) => ({
      kind: "task_status",
      author: "agent",
      item,
      state: "done",
    });

    expect(tasks(launch("a"), launch("b")).toSorted()).toEqual([
      ["e1", "e1"],
      ["e2", "e2"],
    ]);
    expect(tasks(launch("a"), launch("b"), done("e1"))).toEqual([["e2", "e2"]]);
    // A quiet press on the same widget ends nothing.
    expect(tasks(act("tool", "archive", {}), act("tool", "note", {}))).toEqual([
      ["e1", "e1"],
    ]);
    expect(tasks(act("tool", "note", {}))).toEqual([]);
    // Pressed again once done, it is asked again.
    expect(
      tasks(act("tool", "archive", {}), done("e1"), act("tool", "archive", {})),
    ).toEqual([["e3", "e3"]]);
  });

  test("gesture sequence preserves surviving edits, marks undone edit in_force: false, and labels draft revisions", () => {
    const docs: Record<number, string> = {
      1: leafPage("G", '<lf-draft id="draft-ops"><pre>Authored.</pre></lf-draft>'),
      2: leafPage(
        "G",
        '<lf-draft id="draft-ops" restated><pre>Rewritten.</pre></lf-draft>',
      ),
      3: leafPage("G", '<lf-draft id="draft-ops"><pre>Rewritten.</pre></lf-draft>'),
    };
    const de = (value: string) =>
      act("draft-ops", "edit", { value }, { answered: true });
    const undoE3 = un("e3", { answered: true });
    const cmds: ReadonlyArray<Cmd> = [
      de("First."),
      de("Second."),
      de("Authored."),
      undoE3,
      {
        kind: "version",
        author: "agent",
        text: "R",
        version: 1,
        revision: 2,
        restated: ["draft-ops"],
      },
      { kind: "version", author: "agent", text: "R", version: 2, revision: 3 },
    ];
    const states = [
      ...[0, 1, 2, 3, 4].map((n) => fold({ 1: docs[1]! }, cmds.slice(0, n))),
      fold({ 1: docs[1]!, 2: docs[2]! }, cmds.slice(0, 5)),
      fold(docs, cmds),
      fold(docs, cmds, { viewRevision: 1 }),
    ];

    const dup = foldResult({ 1: docs[1]! }, [...cmds.slice(0, 4), undoE3]);
    expect(Result.isFailure(dup) && dup.failure.finding.code).toBe("withdrawn-event");
    expect(states[4]!.revision_labels).toEqual({ "1": "Draft" });
    expect(states[5]!.revision_labels).toEqual({ "1": "Draft", "2": "v1" });
    expect(states[6]!.revision_labels).toEqual({ "1": "Draft", "2": "v1", "3": "v2" });

    const projs = states.map(
      (s, i) => viewOf(s, i === 7 ? 1 : s.active!.revision).document.projection,
    );
    const expected = [[], ["e1"], ["e2"], ["e3"], ["e2"], [], [], ["e2"]];
    expect(projs.map((p) => p.desired)).toEqual(expected);
    expect(projs.map((p) => p.actions)).toEqual(expected);
    expect(
      Object.fromEntries(projs[4]!.entries.map((e) => [e.event.id, e.in_force])),
    ).toEqual({
      e1: true,
      e2: true,
      e3: false,
    });

    const mk = (x: Cmd) =>
      toEventRecord({ ts: NOW, author: "agent", attention: false, ...x });
    expect(
      revisionLabels(
        [
          mk({
            kind: "version",
            id: "v1",
            seq: 1,
            revision: 2,
            version: 1,
            text: "v1",
          }),
          mk({
            kind: "version",
            id: "v2",
            seq: 2,
            revision: 5,
            version: 2,
            text: "v2",
          }),
          mk({
            kind: "activation",
            id: "a6",
            seq: 3,
            author: "page",
            revision: 6,
            activation: `r6-${"0".repeat(16)}`,
          }),
        ],
        [1, 2, 3, 4, 5, 6],
      ),
    ).toEqual({
      1: "Draft",
      2: "v1",
      3: "Draft after v1",
      4: "Draft after v1",
      5: "v2",
      6: "Draft after v2",
    });
  });

  test("thread questions settle one by one and thread widget questions hold attention without prose tasks", () => {
    const log: Array<Cmd> = [];
    const step = (cmd: Cmd) => (log.push(cmd), fold(HUB, log));

    step(c("Route?", { id: "first", author: "agent", question: true }));
    step(r("first", "Checking.", { id: "chk", author: "agent" }));
    step(r("first", "Still.", { id: "prog", author: "agent", ephemeral: true }));
    let s = step(r("first", "Hue?", { id: "second", author: "agent", question: true }));
    expect(ownTasks(s)).toEqual([]);
    expect(userQs(s).map((q) => q.id)).toEqual(["message:first", "message:second"]);

    s = step({
      kind: "reply",
      id: "react",
      author: "user",
      parent: "second",
      emoji: "👍",
    });
    expect(userQs(s)).toEqual([]);
    const [q1, q2] = viewOf(s).questions;
    expect(answered(q1!)).toBe(true);
    expect(answered(q2!)).toBe(true);
    expect(q1!.answer?.value).toEqual({ emoji: "👍" });
    expect(q2!.answer?.event?.id).toBe("react");

    step(r("first", "Size?", { id: "third", author: "agent", question: true }));
    s = step({ kind: "resolve", id: "close", author: "user", thread: "first" });
    expect(ownTasks(s)).toEqual([]);
    expect(userQs(s)).toEqual([]);
    expect(
      userQs(
        step({ kind: "reopen", id: "reopen", author: "user", thread: "first" }),
      ).map((q) => q.id),
    ).toEqual(["message:third"]);
    expect(userQs(step(un("reopen", { id: "u1", author: "user" })))).toEqual([]);
    expect(
      userQs(step(un("close", { id: "u2", author: "user" }))).map((q) => q.id),
    ).toEqual(["message:third"]);
    expect(userQs(step(r("first", "Medium", { id: "size", author: "user" })))).toEqual(
      [],
    );
    expect(
      userQs(step(ed("size", "", { id: "unsaid", author: "user" }))).map((q) => q.id),
    ).toEqual(["message:third"]);

    const wLog = [
      c(ROUTES_MSG, { author: "agent" }),
      r("e1", "Still checking.", { author: "agent" }),
    ];
    const openW = fold(HUB, wLog);
    expect(threadsOf(openW)["e1"]!.leading).toBe("widget:routes");
    expect(ownTasks(openW)).toEqual([]);
    expect(viewOf(openW).questions).toMatchObject([
      { id: "widget:routes", next_actor: "user" },
    ]);

    const picked = fold(HUB, [
      ...wLog,
      act("routes", "choose", { value: ["route-a"] }, { answered: true }),
    ]);
    expect(ownTasks(picked)).toEqual([]);
    expect(answered(viewOf(picked).questions[0]!)).toBe(true);
    expect(viewOf(picked).questions[0]!.answer?.value).toEqual(["route-a"]);
  });
});

describe("served-state tail patches and per-page memory isolation", () => {
  const keyOf = (d: Readonly<Record<string, unknown>>) =>
    (d["browser"] as { readonly basis: { readonly key: string } }).basis.key;
  const tailBetween = (before: ServedReading, after: ServedReading) =>
    Effect.gen(function* () {
      const store = yield* makeTailStore();
      const heldBasis = keyOf(yield* store.formatDelivery(before as unknown as Cmd));
      return (yield* store.formatDelivery(after as unknown as Cmd, {
        heldBasis,
      })) as unknown as ServedTail;
    });

  test("widget pick, thread reply, and per-source data write send only what changed regardless of size", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const pickPage = leafPage(
          "Tail",
          '<p id="p">One.</p><lf-group id="ask" label="Which?"><h2 id="ask-h">Which?</h2>' +
            '<lf-options id="pick"><lf-option id="one">One</lf-option><lf-option id="two">Two</lf-option></lf-options></lf-group>',
        );
        const pick = act(
          "pick",
          "choose",
          { value: ["one"] },
          { answered: true, attempt: "tail-pick-attempt-01" },
        );
        const pickTail = (n: number) => {
          const log = Array.from({ length: n }, (_, i) => [
            c(`Why ${i}?`),
            r(`e${2 * i + 1}`, "So.", { author: "agent" }),
          ]).flat();
          return tailBetween(fold(pickPage, log), fold(pickPage, [...log, pick]));
        };
        const fewP = yield* pickTail(2);
        const manyP = yield* pickTail(40);
        expect(fewP.patch.map((x) => x.at)).toEqual(manyP.patch.map((x) => x.at));
        expect(manyP.events.map((e) => e.attempt)).toEqual(["tail-pick-attempt-01"]);
        const byPath = new Map(manyP.patch.map((x) => [x.at.join("."), x] as const));
        expect(byPath.has("browser.views.1.thread.threads")).toBe(false);
        const qOp = byPath.get("browser.views.1.questions");
        expect(qOp && "changed" in qOp ? qOp.changed?.map(([k]) => k) : []).toEqual([
          "widget:pick",
        ]);
        const tOp = byPath.get("browser.views.1.tasks");
        const taskIds =
          tOp && "items" in tOp
            ? (tOp.items as ReadonlyArray<{ id: string }>).map((i) => i.id)
            : [];
        expect(taskIds).toEqual([manyP.events[0]!.id]);

        const plain = leafPage("Tail", '<p id="p">One.</p>');
        const replyChanges = (n: number) => {
          const base = [
            c("Why?"),
            ...Array.from({ length: n }, (_, i) =>
              i % 2 ? r("e1", `And ${i}?`) : r("e1", "So.", { author: "agent" }),
            ),
          ];
          return Effect.map(
            tailBetween(fold(plain, base), fold(plain, [...base, r("e1", "Thanks.")])),
            (tail) => {
              const op = tail.patch.find(
                (x) => x.at.join(".") === "browser.views.1.thread.threads",
              )!;
              expect(Object.keys(op).sort()).toEqual(["at", "by", "changed"]);
              const [name, changes] = ("changed" in op ? op.changed?.[0] : undefined)!;
              expect(name).toBe("e1");
              return changes;
            },
          );
        };
        const shortR = yield* replyChanges(4);
        const longR = yield* replyChanges(40);
        expect(shortR.map((x) => x.at)).toEqual(longR.map((x) => x.at));
        const msgsOp = longR.find((x) => x.at.join(".") === "msgs")!;
        expect(Object.keys(msgsOp).sort()).toEqual(["after", "at", "by", "items"]);
        const msgTexts =
          "items" in msgsOp
            ? (msgsOp.items as ReadonlyArray<{ text: string }>).map((m) => m.text)
            : [];
        expect(msgTexts).toEqual(["Thanks."]);

        const dataMap = (n: number, rewritten: string) => {
          const texts = Object.fromEntries(
            Array.from({ length: n }, (_, i) => [
              `s${i}`,
              ["first", `Line of ${i}.\n`.repeat(200)] as const,
            ]),
          );
          return Effect.map(
            tailBetween(
              fold(plain, [], { data: servedData(texts, "text-document") }),
              fold(plain, [], {
                data: servedData(
                  { ...texts, s1: ["second", rewritten] },
                  "text-document",
                ),
              }),
            ),
            (tail) =>
              new Map(
                (tail.patch as ReadonlyArray<TailPatchOp>).map((op) => [
                  op.at.join("."),
                  "value" in op ? op.value : undefined,
                ]),
              ),
          );
        };
        const fewD = yield* dataMap(2, "New.\n");
        const manyD = yield* dataMap(30, "New.\n");
        expect([...fewD.keys()]).toEqual([...manyD.keys()]);
        const dataKeys = new Set(
          [...manyD.keys()]
            .filter((k) => k.startsWith("data."))
            .map((k) => k.split(".").slice(0, 3).join(".")),
        );
        expect(dataKeys).toEqual(new Set(["data.version", "data.sources.s1"]));
        expect(manyD.get("data.sources.s1.value")).toBe("New.\n");

        const rerun = yield* dataMap(30, "Line of 1.\n".repeat(200));
        expect(rerun.has("data.sources.s1.run")).toBe(true);
        expect(rerun.has("data.sources.s1.value")).toBe(false);
      }),
    ));

  test("unknown keys or fresh stores return the whole reading and separate page tail stores never evict each other", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const plain = leafPage("Tail", '<p id="p">One.</p>');
        const first = fold(plain, [
          c("Why?", { attempt: "why-was-this-asked" }),
        ]) as unknown as Cmd;
        const later = fold(plain, [
          c("Why?", { attempt: "why-was-this-asked" }),
          c("And?"),
        ]) as unknown as Cmd;
        const pageStore = yield* makeTailStore();
        const sampleStore = yield* makeTailStore();
        const held = keyOf(yield* pageStore.formatDelivery(first));

        for (let i = 0; i < REMEMBERED + 2; i++) {
          yield* sampleStore.formatDelivery(
            fold(plain, [c(`Sample ${i}?`)]) as unknown as Cmd,
          );
        }
        expect(
          "since" in (yield* pageStore.formatDelivery(later, { heldBasis: held })),
        ).toBe(true);

        const freshStore = yield* makeTailStore();
        const whole = yield* freshStore.formatDelivery(first, { heldBasis: held });
        expect("since" in whole).toBe(false);
        expect(
          (whole["events"] as ReadonlyArray<{ id: string }>).map((e) => e.id),
        ).toEqual(["e1"]);
        expect(
          "since" in
            (yield* freshStore.formatDelivery(later, { heldBasis: keyOf(whole) })),
        ).toBe(true);
        expect(
          "since" in
            (yield* pageStore.formatDelivery(first, { heldBasis: "not a key" })),
        ).toBe(false);
      }),
    ));
});
