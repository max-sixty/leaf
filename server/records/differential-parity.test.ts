/**
 * Differential parity test comparing TypeScript domain folds against Python
 * across real pages in `examples/` and `docs/`.
 *
 * Uses `leaf_dev.page_fixtures.prepare_page` once in a Python oracle subprocess
 * to build real initialized page directories (with `layer.json`, `revisions/`,
 * `data/`, and admitted `events.jsonl`), computes Python's ground-truth fold
 * readings across multiple presence regimes, then loads the exact same page
 * directories in TypeScript via `loadPageSnapshotView` + `parseEvents` and
 * asserts deep equality across:
 * - `threads` (`buildThreads` + `settle` + `threadMemberships`)
 * - `projection` (`foldedPositions`, `foldedValue`, `questionValue`, `canonicalReports`, `replaced`)
 * - `questions` (`WorkReading.questions`, `DocumentReading.questions`)
 * - `tasks` (`TaskReading.ownTasks`, `goalSteps`)
 * - `workflows` (`WorkReading.workflows`, `WorkReading.updates`, `attentionReading`)
 * - `activity` & `WorkState` across `gone`, `here`, `away`, `terminal`, and `quiet` presence regimes
 * - `workLists` (`questions`, `tasks`, `done`) & `viewThreadLeading`
 * - `history`, `eventFacts`, `unreadContent`, `seenRevision`, and `data` source revision hashes
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Path, Predicate, Result } from "effect";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { stateSpecs } from "../source/registry";
import { latestRevision, listRevisions } from "../source/revisions";
import { EVENTS_FILE } from "../storage/files";
import {
  type PresenceReading,
  viewThreadLeading,
  workLists,
  workState,
} from "./activity";
import { admitEvents, createMemoryPageView, loadPageSnapshotView } from "./admission";
import { type EventRecord, parseEvents } from "./events";
import { eventFacts, history } from "./facts";
import {
  AuthoredOrders,
  NO_RECORD,
  canonicalReports,
  foldedPositions,
  foldedValue,
  pageReading,
  replaced,
} from "./projection";
import { answered } from "./standing";
import {
  attentionReading,
  pageWork,
  seenRevision,
  unreadContent,
} from "./tasks-workflows";

const REPO_ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");

const PAGES: ReadonlyArray<string> = [
  "examples/ship-review.html",
  "examples/edit-a-draft.html",
  "examples/review-a-plan.html",
  "examples/review-parts.html",
  "examples/drawer.html",
  "examples/jpeg.html",
  "examples/queue.html",
  "examples/orders-store.html",
  "examples/payment-retry.html",
  "examples/data-explorer.html",
  "examples/triage-board.html",
  "examples/developer/work-review.html",
  "examples/developer/feature-gallery.html",
  "examples/developer/diff-thread-gallery.html",
  "examples/developer/thread-panel-gallery.html",
  "docs/index.html",
  "docs/how-it-works.html",
];

const NOW_ISO = "2026-12-24T12:00:00.000+00:00";

const PRESENCE_REGIMES: Readonly<Record<string, PresenceReading>> = {
  gone: {
    session_alive: false,
    listening: false,
    turn_takes_input: false,
    input_wakes: false,
    claim_session: null,
    claimed_at: null,
    session_began: null,
    turn: null,
    turn_opened: null,
    turn_closed: null,
    handover: {},
    unanswered_wake: null,
    live_turn: null,
    cursor: 0,
  },
  here: {
    session_alive: true,
    listening: true,
    turn_takes_input: true,
    input_wakes: true,
    claim_session: "parity-session",
    claimed_at: "2026-01-01T00:00:00.000+00:00",
    session_began: "2026-01-01T00:00:00.000+00:00",
    turn: "turn-1",
    turn_opened: "2026-12-24T11:55:00.000+00:00",
    turn_closed: null,
    handover: { ts: "2026-12-24T11:50:00.000+00:00" },
    unanswered_wake: null,
    live_turn: { state: "busy", since: "2026-12-24T11:55:00.000+00:00" },
    cursor: 99999,
  },
  away: {
    session_alive: true,
    listening: false,
    turn_takes_input: false,
    input_wakes: false,
    claim_session: "parity-session",
    claimed_at: "2026-01-01T00:00:00.000+00:00",
    session_began: "2026-01-01T00:00:00.000+00:00",
    turn: "turn-1",
    turn_opened: "2026-12-24T11:00:00.000+00:00",
    turn_closed: "2026-12-24T11:10:00.000+00:00",
    handover: { ts: "2026-12-24T11:10:00.000+00:00" },
    unanswered_wake: null,
    live_turn: { state: "idle", since: "2026-12-24T11:10:00.000+00:00" },
    cursor: 99999,
  },
  terminal: {
    session_alive: true,
    listening: false,
    turn_takes_input: true,
    input_wakes: false,
    claim_session: "parity-session",
    claimed_at: "2026-01-01T00:00:00.000+00:00",
    session_began: "2026-01-01T00:00:00.000+00:00",
    turn: "turn-2",
    turn_opened: "2026-12-24T11:55:00.000+00:00",
    turn_closed: null,
    handover: {},
    unanswered_wake: null,
    live_turn: { state: "terminal", since: "2026-12-24T11:58:00.000+00:00" },
    cursor: 99999,
  },
  quiet: {
    session_alive: true,
    listening: false,
    turn_takes_input: true,
    input_wakes: false,
    claim_session: "parity-session",
    claimed_at: "2026-01-01T00:00:00.000+00:00",
    session_began: "2026-01-01T00:00:00.000+00:00",
    turn: "turn-3",
    turn_opened: "2026-12-24T11:00:00.000+00:00",
    turn_closed: null,
    handover: {},
    unanswered_wake: null,
    live_turn: null,
    cursor: 99999,
  },
};

const PYTHON_ORACLE = `
import json, sys
from pathlib import Path
from leaf.base.event_reader import read_events
from leaf.base.files import latest_revision, list_revisions
from leaf.base.standing import answered
from leaf.log.history import history
from leaf.log.projection import (
    NO_RECORD, AuthoredOrders, canonical_reports, folded_positions, folded_value, page_reading
)
from leaf.log.replaced_revisions import replaced
from leaf.records.event_facts import event_facts
from leaf.records.read_state import seen_revision, unread_content
from leaf.records.work_reading import page_work
from leaf.records.work_state import work_state
from leaf.records.workflows import attention_reading
from leaf.serving.served_state.browser import _view_threads
from leaf.serving.served_state.work_lists import work_lists
from leaf.source.data import read_contracts, source_reading
from leaf.source.registry.contract import state_specs
from leaf.source.revision_artifact import read_revision
from leaf_dev.page_fixtures import leaf_in_process, prepare_page, read_fixture

root = Path(sys.argv[1])
work_root = Path(sys.argv[2])
pages = json.loads(sys.argv[3])
now_iso = sys.argv[4]
regimes = json.loads(sys.argv[5])

out = {}
for rel in pages:
    page_dir = work_root / rel.replace("/", "_").replace(".html", "")
    page_dir.mkdir(parents=True, exist_ok=True)
    fixture = read_fixture(root / rel)
    prepare_page(page_dir, fixture, leaf_in_process)
    events = read_events(page_dir)
    rev = latest_revision(page_dir)
    source = read_revision(page_dir, rev)
    work = page_work(events, source, rev)

    contracts = read_contracts(page_dir)
    source_revisions = {}
    for sname in sorted(contracts):
        sr = source_reading(page_dir, sname, source.registry)
        if sr is not None:
            source_revisions[sname] = sr["revision"]

    page_proj = work.page.projection
    orders = AuthoredOrders.read(source)
    values = {
        ":".join(coord): ("__NO_RECORD__" if (v := folded_value(ev, spec)) is NO_RECORD else v)
        for coord, (ev, spec) in sorted(page_proj.actions.items())
    }
    positions = {}
    for wid, rec in sorted(source.document.by_id.items()):
        entry = source.registry.get(rec["tag"])
        if not isinstance(entry, dict):
            continue
        for verb, spec in state_specs(entry):
            if (spec.get("record") or {}).get("kind") == "position":
                positions[f"{wid}:{verb}"] = folded_positions(
                    wid, verb, spec["record"], orders, page_proj
                )

    replaced_summary = None
    revs = list_revisions(page_dir)
    if len(revs) >= 2:
        prev = page_reading(read_revision(page_dir, revs[-2]), events, revs[-2])
        replaced_summary = replaced(prev, source)

    by_regime = {}
    for name, present in regimes.items():
        ws = work_state(page_dir, events, source, rev, present, now_iso)
        q_records = [{**r, "answered": answered(r)} for r in ws.durable.questions["all"]]
        t_records = [{**r, "answered": answered(r)} for r in ws.tasks]
        all_records = [*q_records, *t_records]
        served_threads = [{"id": tid, "resolved": t["resolved"]} for tid, t in ws.durable.threads.items()]
        leading_map = {
            t["id"]: t["leading"]
            for t in _view_threads(all_records, served_threads, ws.durable.threads, ws.workflows)
        }
        wl = work_lists(ws.workflows, all_records, ws.durable.threads, ws.durable.within)
        act = {k: v for k, v in ws.activity.items() if k not in ("workflows", "own_tasks", "records", "answers")}
        by_regime[name] = {
            "activity_headline": act,
            "answers": ws.answers,
            "workflows": ws.workflows,
            "tasks": ws.tasks,
            "work_lists": wl,
            "thread_leading": leading_map,
        }

    threads_summary = {
        tid: {
            "id": t["id"],
            "title": t["title"],
            "msg_ids": [m["id"] for m in t["msgs"]],
            "resolved": t["resolved"]["id"] if t["resolved"] else None,
            "answered_by": t["answered_by"]["id"] if t["answered_by"] else None,
            "closed_by_user": t["closed_by_user"],
            "anchor": t["anchor"],
        }
        for tid, t in work.threads.items()
    }

    out[rel] = {
        "page_dir": str(page_dir),
        "revision": rev,
        "contracts": contracts,
        "source_revisions": source_revisions,
        "threads": threads_summary,
        "memberships": work.memberships,
        "questions": work.questions["all"],
        "own_tasks": work.log.own_tasks,
        "steps": work.steps,
        "updates": work.updates["all"],
        "attention_reading": attention_reading(type("R", (), {"work": work})()),
        "unread": unread_content(events, work.threads, work.thread),
        "seen": seen_revision(events),
        "history": history(events, work.threads, work.thread.thread_by_name, work.thread.thread_by_widget),
        "event_facts": event_facts(work, events),
        "canonical_reports": canonical_reports(page_proj),
        "folded_values": values,
        "folded_positions": positions,
        "replaced": replaced_summary,
        "regimes": by_regime,
    }

print(json.dumps(out))
`;

interface OraclePageResult {
  readonly page_dir: string;
  readonly revision: number;
  readonly contracts: Record<string, string>;
  readonly source_revisions: Record<string, string>;
  readonly threads: Record<string, unknown>;
  readonly memberships: Record<string, ReadonlyArray<string>>;
  readonly questions: ReadonlyArray<Record<string, unknown>>;
  readonly own_tasks: ReadonlyArray<Record<string, unknown>>;
  readonly steps: Record<string, ReadonlyArray<string>>;
  readonly updates: ReadonlyArray<Record<string, unknown>>;
  readonly attention_reading: Record<string, unknown>;
  readonly unread: Record<string, Record<string, string>>;
  readonly seen: number | null;
  readonly history: ReadonlyArray<Record<string, unknown>>;
  readonly event_facts: Record<string, Record<string, unknown>>;
  readonly canonical_reports: ReadonlyArray<Record<string, unknown>>;
  readonly folded_values: Record<string, unknown>;
  readonly folded_positions: Record<string, Record<string, ReadonlyArray<string>>>;
  readonly replaced: Record<string, unknown> | null;
  readonly regimes: Record<
    string,
    {
      readonly activity_headline: Record<string, unknown>;
      readonly answers: ReadonlyArray<Record<string, unknown>>;
      readonly workflows: ReadonlyArray<Record<string, unknown>>;
      readonly tasks: ReadonlyArray<Record<string, unknown>>;
      readonly work_lists: Record<string, unknown>;
      readonly thread_leading: Record<string, string | null>;
    }
  >;
}

let tempRoot = "";
let oracle: Record<string, OraclePageResult> = {};

const runEffect = <A, E>(
  eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
): Promise<A> => Effect.runPromise(eff.pipe(Effect.provide(BunServices.layer)));

describe("Differential parity: TS folds vs Python across real examples/ & docs/", () => {
  beforeAll(async () => {
    tempRoot = await runEffect(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        return yield* fs.makeTempDirectory({ prefix: "leaf-parity-" });
      }),
    );
    const proc = Bun.spawn(
      [
        "uv",
        "run",
        "--frozen",
        "python",
        "-c",
        PYTHON_ORACLE,
        REPO_ROOT,
        tempRoot,
        JSON.stringify(PAGES),
        NOW_ISO,
        JSON.stringify(PRESENCE_REGIMES),
      ],
      {
        cwd: REPO_ROOT,
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (exitCode !== 0) {
      throw new Error(`Python oracle exited ${exitCode}:\n${stderr}`);
    }
    oracle = JSON.parse(stdout) as Record<string, OraclePageResult>;
  }, 60_000);

  afterAll(async () => {
    if (tempRoot.length > 0) {
      await runEffect(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* fs.remove(tempRoot, { recursive: true, force: true });
        }),
      );
    }
  });

  for (const rel of PAGES) {
    test(`full fold parity: ${rel}`, async () => {
      const py = oracle[rel]!;
      expect(py).toBeDefined();

      const { events, view } = await runEffect(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const raw = yield* fs.readFile(path.join(py.page_dir, EVENTS_FILE));
          const evs = parseEvents(raw);
          const revs = listRevisions(evs);
          const needed = revs.length >= 2 ? [revs[revs.length - 2]!] : [];
          const snapshot = yield* loadPageSnapshotView(py.page_dir, evs, needed);
          return { events: evs, view: snapshot };
        }),
      );

      const rev = latestRevision(events);
      expect(rev).toBe(py.revision);
      const reg = view.registry(rev)!;
      const source = view.reading(rev!, reg);
      const work = pageWork(events, source, rev!);

      // 0. Data source contracts & exact Python 16-hex valueRevision hashes
      expect(Object.fromEntries(view.contracts)).toEqual(py.contracts);
      const tsSourceRevs: Record<string, string> = {};
      for (const sname of [...view.contracts.keys()].sort()) {
        const sr = view.source(sname, reg);
        if (sr !== null) tsSourceRevs[sname] = sr.revision;
      }
      expect(tsSourceRevs).toEqual(py.source_revisions);

      // 1. Threads & memberships
      const threadsSummary: Record<string, unknown> = {};
      for (const [tid, t] of work.threads) {
        threadsSummary[tid] = {
          id: t.id,
          title: t.title,
          msg_ids: t.msgs.map((m) => m.id),
          resolved: t.resolved ? t.resolved.id : null,
          answered_by: t.answered_by ? t.answered_by.id : null,
          closed_by_user: t.closed_by_user,
          anchor: t.anchor,
        };
      }
      expect(threadsSummary).toEqual(py.threads);
      expect(Object.fromEntries(work.memberships)).toEqual(py.memberships);

      // 2. Questions, tasks, goals, updates, attentionReading, unread, seen
      expect(work.questions.all).toEqual(py.questions as never);
      expect(work.log.ownTasks).toEqual(py.own_tasks as never);
      expect(Object.fromEntries(work.steps)).toEqual(py.steps);
      expect(work.updates.all).toEqual(py.updates as never);
      expect(attentionReading(work)).toEqual(py.attention_reading as never);
      const unreadObj = Object.fromEntries(
        [...unreadContent(events, work.threads, work.thread).entries()].map(
          ([tid, per]) => [tid, Object.fromEntries(per)],
        ),
      );
      expect(unreadObj).toEqual(py.unread);
      expect(seenRevision(events)).toBe(py.seen);

      // 3. History & eventFacts
      expect(
        history(
          events,
          work.threads,
          work.thread.threadByName,
          work.thread.threadByWidget,
        ),
      ).toEqual(py.history as never);

      const pageProj = work.page!.projection;
      expect(Object.fromEntries(eventFacts(work, events))).toEqual(py.event_facts);

      // 4. Projection: foldedValue, foldedPositions, canonicalReports, replaced
      const orders = AuthoredOrders.read(source);
      const values: Record<string, unknown> = {};
      for (const { coordinate, event, spec } of pageProj.actions.values()) {
        const v = foldedValue(event, spec);
        values[coordinate.join(":")] = v === NO_RECORD ? "__NO_RECORD__" : v;
      }
      const positions: Record<string, Record<string, ReadonlyArray<string>>> = {};
      for (const [wid, rec] of [...source.document.byId.entries()].sort(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
      )) {
        const entry = source.registry[rec.tag];
        if (!Predicate.isObject(entry)) continue;
        for (const [verb, spec] of stateSpecs(entry as never)) {
          if (spec.record?.kind === "position") {
            positions[`${wid}:${verb}`] = Object.fromEntries(
              foldedPositions(wid, verb, spec.record, orders, pageProj),
            );
          }
        }
      }
      expect(canonicalReports(pageProj)).toEqual(py.canonical_reports as never);
      expect(values).toEqual(py.folded_values);
      expect(positions).toEqual(py.folded_positions);

      if (view.revisions.length >= 2) {
        const prevRev = view.revisions[view.revisions.length - 2]!;
        const prevSource = view.reading(prevRev, view.registry(prevRev)!);
        const prevPage = pageReading(prevSource, events, prevRev);
        expect(replaced(prevPage, source)).toEqual(py.replaced as never);
      } else {
        expect(py.replaced).toBeNull();
      }

      // 5. WorkState, activity, workLists, viewThreadLeading across all 5 presence regimes
      for (const [regimeName, present] of Object.entries(PRESENCE_REGIMES)) {
        const pyRegime = py.regimes[regimeName]!;
        const ws = workState(py.page_dir, events, source, rev, present, NOW_ISO);
        const {
          workflows: _wf,
          own_tasks: _ownTasks,
          records: _rec,
          answers: _ans,
          ...headline
        } = ws.activity;
        expect(headline).toEqual(pyRegime.activity_headline as never);
        expect(ws.answers).toEqual(pyRegime.answers as never);
        expect(ws.workflows).toEqual(pyRegime.workflows as never);
        expect(ws.tasks).toEqual(pyRegime.tasks as never);

        const qRecords = ws.durable.questions.all.map((r) => ({
          ...r,
          answered: answered(r),
        }));
        const tRecords = ws.tasks.map((r) => ({
          ...r,
          answered: answered(r),
        }));
        const allRecords = [...qRecords, ...tRecords];
        const servedThreads = [...ws.durable.threads.entries()].map(([id, t]) => ({
          id,
          resolved: t.resolved,
        }));
        expect(
          Object.fromEntries(
            viewThreadLeading(
              allRecords,
              servedThreads,
              ws.durable.threads,
              ws.workflows,
            ),
          ),
        ).toEqual(pyRegime.thread_leading);
        expect(
          workLists(ws.workflows, allRecords, ws.durable.threads, ws.durable.within),
        ).toEqual(pyRegime.work_lists as never);
      }

      // 6. Re-admit every non-activation event cleanly through TS `admitEvents`
      if (view.revisions.length === 1) {
        const nonActivation = events.filter((e) => !Object.hasOwn(e, "activation"));
        const activations = events.filter((e) => Object.hasOwn(e, "activation"));
        const stripped = nonActivation.map((e) => {
          const { seq: _s, meaning: _m, facts: _f, attention: _a, ...cmd } = e;
          return cmd;
        });
        const reView = createMemoryPageView({
          revisions: new Map([[1, { document: source.document, registry: reg }]]),
          contracts: view.contracts,
          sources: new Map(
            [...view.contracts.keys()].map((name) => [
              name,
              (r) => view.source(name, r),
            ]),
          ),
        });
        const reAdmitted = admitEvents(reView, activations, stripped, {
          now: NOW_ISO,
        });
        expect(Result.isSuccess(reAdmitted)).toBe(true);
        if (Result.isSuccess(reAdmitted)) {
          const stripSeq = (event: EventRecord) => {
            const { seq: _seq, ...rest } = event;
            return rest;
          };
          expect(reAdmitted.success.map(stripSeq)).toEqual(nonActivation.map(stripSeq));
        }
      }
    });
  }
});
