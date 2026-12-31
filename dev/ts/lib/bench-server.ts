/**
 * Implementation of in-process Bun server microbenchmarks (`--cpu` and `--count`).
 *
 * Loaded dynamically by `dev/ts/bench-server.ts` so `--count` starts Bun's
 * `Profiler.startPreciseCoverage` before any `server/` module compiles.
 *
 * - `runCpuMode`: builds each page in `plan.directory` (prefix-sharing versions
 *   across sizes), copies each freshly built page to `<size>-count` for the
 *   counting pass, warms JSC JIT, and times every path with microsecond
 *   `process.cpuUsage()` (least of interleaved `rounds`).
 * - `runCountMode`: opens the pre-built `<size>-count` pages and runs one pass of
 *   each path under `Profiler.takePreciseCoverage`, returning deterministic total
 *   basic-block counts and per-function hottest-block counts (`KEPT` threshold).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BunHttpPlatform, BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Layer, Option } from "effect";
import { HttpEffect, HttpServerRequest } from "effect/http";
import { type Program, parseSync, Visitor } from "oxc-parser";
import { Delivery } from "../../../server/agents/delivery.ts";
import { LiveAgentsLayer } from "../../../server/agents/live-layer.ts";
import { Presence } from "../../../server/agents/presence.ts";
import { cmdPageState } from "../../../server/commands/page-state.ts";
import { cmdInit } from "../../../server/pages/vendoring.ts";
import { jsonlLine } from "../../../server/platform/command-result.ts";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { writeLeaseFd } from "../../../server/platform/fs-ops.ts";
import { SERVER_LOCK } from "../../../server/platform/leases.ts";
import { activateSource } from "../../../server/records/activation.ts";
import { loadPageSnapshotView } from "../../../server/records/admission.ts";
import {
  type EventRecord,
  readEvents,
  requiresAgentAttention,
} from "../../../server/records/events.ts";
import { described, widgetFacts } from "../../../server/records/facts.ts";
import { cmdDataSet } from "../../../server/records/page-data.ts";
import { pageReading } from "../../../server/records/projection.ts";
import { withPageTransaction } from "../../../server/records/transaction.ts";
import { writeDraft } from "../../../server/serving/drafts.ts";
import { makePageHttpApp } from "../../../server/serving/page-server.ts";
import { makeLivePageSource } from "../../../server/serving/page-source.ts";
import { ServingRuntime } from "../../../server/serving/runtime.ts";
import { OptInTracerLayer } from "../../../server/serving/tracer.ts";
import { bindFile } from "../../../server/source/file-bindings.ts";
import { canonicalPath } from "../../../server/storage/files.ts";
import { StateHome } from "../../../server/storage/state-home.ts";
import type { CoverageSession } from "../bench-server.ts";

export interface PageSpec {
  readonly size: number;
  readonly sources: ReadonlyArray<string>;
  readonly pageDir: string | null;
  readonly editableDir: string | null;
  readonly bindings: Readonly<Record<string, string>>;
  readonly data: Readonly<Record<string, unknown>>;
  readonly commands: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly listings?: number | undefined;
}

export interface BenchPlan {
  readonly directory: string;
  readonly packages: ReadonlyArray<string>;
  readonly pageFilesDir: string;
  readonly rounds: number;
  readonly keptFloor: number;
  readonly pages: ReadonlyArray<PageSpec>;
}

type PathName =
  | "append"
  | "state"
  | "listing"
  | "draft"
  | "delivery"
  | "agent"
  | "cold"
  | "thread"
  | "activate"
  | "neighbors"
  | "document";

const PHASES: ReadonlyArray<ReadonlyArray<PathName>> = [
  [
    "append",
    "state",
    "listing",
    "draft",
    "delivery",
    "agent",
    "cold",
    "thread",
    "neighbors",
    "document",
  ],
  ["activate"],
];

const LIVE_NEIGHBOR_CAP = 16;

const SELF_URLS = new Set([
  new URL("../bench-server.ts", import.meta.url).href,
  new URL("./bench-server.ts", import.meta.url).href,
]);

const digitsOut = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(digitsOut);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = digitsOut((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return typeof value === "string" ? value.replaceAll(/\d+/g, "#") : value;
};

const commandShape = (command: Readonly<Record<string, unknown>>): string =>
  JSON.stringify(digitsOut(command));

const collectStrings = (
  value: unknown,
  prefix = "",
  out: Array<readonly [string, string]> = [],
): ReadonlyArray<readonly [string, string]> => {
  if (typeof value === "string") {
    out.push([prefix, value]);
  } else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      collectStrings(value[i], `${prefix}[${i}]`, out);
    }
  } else if (value !== null && typeof value === "object") {
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      collectStrings((value as Record<string, unknown>)[key], `${prefix}.${key}`, out);
    }
  }
  return out;
};

const stringNames = (
  template: Readonly<Record<string, unknown>>,
  command: Readonly<Record<string, unknown>>,
): ReadonlyMap<string, string> => {
  const theirs = new Map(collectStrings(command));
  const renames = new Map<string, string>();
  for (const [loc, str] of collectStrings(template)) {
    const mapped = theirs.get(loc);
    if (mapped === undefined) {
      throw new Error(`shape mismatch at ${loc}`);
    }
    const prior = renames.get(str);
    if (prior !== undefined && prior !== mapped) {
      throw new Error(`${JSON.stringify(str)} maps to both ${prior} and ${mapped}`);
    }
    renames.set(str, mapped);
  }
  return renames;
};

const renamedValue = (
  value: unknown,
  renames: ReadonlyMap<string, string>,
): unknown => {
  if (typeof value === "string") return renames.get(value) ?? value;
  if (Array.isArray(value)) return value.map((item) => renamedValue(item, renames));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = renamedValue(item, renames);
    }
    return out;
  }
  return value;
};

const unstamped = ({
  id: _id,
  ts: _ts,
  seq: _seq,
  ...rest
}: Readonly<Record<string, unknown>>) => rest;

const sourcesStartWith = (
  sources: ReadonlyArray<string>,
  prefix: ReadonlyArray<string>,
): boolean =>
  prefix.length > 0 &&
  sources.length >= prefix.length &&
  prefix.every((text, i) => sources[i] === text);

const writeLog = Effect.fn("benchServer.writeLog")(function* (
  page: string,
  commands: ReadonlyArray<Readonly<Record<string, unknown>>>,
) {
  if (commands.length === 0) return;
  const events: Array<EventRecord> = [...(yield* readEvents(page))];
  const view = yield* loadPageSnapshotView(page, events, commands);
  const pageReadings = new Map<number, ReturnType<typeof pageReading>>();
  const readingFor = (rev: number) => {
    let cached = pageReadings.get(rev);
    if (cached === undefined) {
      const reg = view.registry(rev);
      if (reg === null) {
        throw new Error(`missing registry for revision ${rev}`);
      }
      cached = pageReading(view.reading(rev, reg), [], rev);
      pageReadings.set(rev, cached);
    }
    return cached;
  };
  const admitted = new Map<
    string,
    {
      readonly command: Readonly<Record<string, unknown>>;
      readonly record: EventRecord;
    }
  >();
  const lastIndex = new Map<string, number>();
  for (let i = 0; i < commands.length; i++) {
    lastIndex.set(commandShape(commands[i]!), i);
  }
  const copies: Array<string> = [];
  const logPath = path.join(page, "events.jsonl");

  const flush = () => {
    if (copies.length === 0) return;
    fs.appendFileSync(logPath, copies.join(""), "utf8");
    copies.length = 0;
  };

  const admit = (command: Readonly<Record<string, unknown>>) =>
    Effect.gen(function* () {
      flush();
      const { record } = yield* withPageTransaction(page, {}, (tx) =>
        tx.appendAdmitted(command),
      );
      events.push(record);
      return record;
    });

  for (let i = 0; i < commands.length; i++) {
    const command = commands[i]!;
    const key = commandShape(command);
    const first = admitted.get(key);
    if (first === undefined) {
      admitted.set(key, { command, record: yield* admit(command) });
      continue;
    }
    const renames = stringNames(first.command, command);
    const cloned = renamedValue(first.record, renames) as Record<string, unknown>;
    delete cloned["seq"];
    if ("facts" in cloned) {
      // Re-derive document facts for this copy's element/widget ids in O(1)
      // against the cached empty-log `pageReading`; the last copy of each shape
      // is verified byte-for-byte against full admission below.
      const pr = readingFor(Number(cloned["revision"]));
      if (cloned["kind"] === "action" || cloned["kind"] === "report") {
        cloned["facts"] = widgetFacts(
          cloned as unknown as Parameters<typeof widgetFacts>[0],
          pr.reading,
          pr.projection,
          0,
        );
      } else if (
        (cloned["kind"] === "comment" || cloned["kind"] === "reply") &&
        cloned["anchor"] !== null &&
        typeof cloned["anchor"] === "object"
      ) {
        const element = (cloned["anchor"] as Record<string, unknown>)["element"];
        if (typeof element === "string" && element.length > 0) {
          const desc = described(pr.reading, pr.projection, element);
          if (desc !== null && Object.keys(desc).length > 0) {
            cloned["facts"] = { element: desc };
          }
        }
      }
    }
    if (i === lastIndex.get(key)) {
      const made = yield* admit(command);
      if (!Bun.deepEquals(unstamped(made), unstamped(cloned))) {
        return yield* Effect.die(
          new Error(
            `admission made ${JSON.stringify(made)} of ${JSON.stringify(command)}, and its copy ${JSON.stringify(cloned)}`,
          ),
        );
      }
      continue;
    }
    const id =
      typeof command["id"] === "string"
        ? command["id"]
        : `e${i.toString(16).padStart(7, "0")}`;
    const nextSeq = (events[events.length - 1]?.seq ?? 0) + 1;
    const stored = { ...cloned, id };
    events.push({ ...stored, seq: nextSeq } as unknown as EventRecord);
    copies.push(`${jsonlLine(stored)}\n`);
  }
  flush();
});

const makeColdLayer = () =>
  LiveAgentsLayer.pipe(
    Layer.provideMerge(
      Layer.effect(
        FileSystem.FileSystem,
        Effect.gen(function* () {
          const fsService = yield* FileSystem.FileSystem;
          return { ...fsService };
        }),
      ),
    ),
    Layer.provideMerge(BunServices.layer),
  );

const interleaved = <T>(rounds: number, items: ReadonlyArray<T>): ReadonlyArray<T> => {
  const order: Array<T> = [];
  for (let r = 0; r < rounds; r++) {
    const step = r % 2 === 0 ? items : [...items].reverse();
    order.push(...step);
  }
  return order;
};

const BenchLayer = ServingRuntime.layer.pipe(
  Layer.provideMerge(LiveAgentsLayer),
  Layer.provideMerge(OptInTracerLayer),
  Layer.provideMerge(BunServices.layer),
);

interface MeasuredStep<T> {
  readonly run: () => Effect.Effect<T, unknown, never>;
}

type Runner<T> = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<T, E, R>;

const makePageSteps = <T>(
  plan: BenchPlan,
  pageDirFor: (size: number) => string,
  measure: Runner<T>,
  withSource: boolean,
) =>
  Effect.gen(function* () {
    const delivery = yield* Delivery;
    const presence = yield* Presence;
    const fileLock = yield* FileLock;
    const stateHome = yield* StateHome;
    const baseContext = yield* Effect.context<
      Effect.Services<typeof cmdPageState> | Delivery | Presence | FileLock | StateHome
    >();
    const provideBase = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideContext(baseContext as never)) as Effect.Effect<
        A,
        E,
        never
      >;

    const stepsBySize = new Map<number, Partial<Record<PathName, MeasuredStep<T>>>>();
    const eventsCount = new Map<number, number>();
    const sourcesBySize = new Map<
      number,
      Effect.Success<ReturnType<typeof makeLivePageSource>>
    >();
    // The bytes of the HTML a browser's load of each size is served.
    const documentKB = new Map<number, number>();

    for (const spec of plan.pages) {
      const page = pageDirFor(spec.size);
      const events = yield* readEvents(page);
      eventsCount.set(spec.size, events.length);
      const indexFile = path.join(page, "index.html");
      const authored = fs.readFileSync(indexFile, "utf8");
      const expectsDelivery = events.some(requiresAgentAttention);
      let saves = 0;
      let draftSerial = 0;
      let lastDraftAttempt: string | null = null;

      const steps: Partial<Record<PathName, MeasuredStep<T>>> = {
        draft: {
          run: () =>
            provideBase(
              Effect.suspend(() => {
                draftSerial += 1;
                const attempt = `bench_draft_${draftSerial}`;
                const expect = lastDraftAttempt === null ? [] : [lastDraftAttempt];
                lastDraftAttempt = attempt;
                return measure(
                  writeDraft(page, {
                    context: "bench",
                    expect,
                    record: { attempt, text: `Draft ${draftSerial}` },
                  }),
                );
              }),
            ),
        },
        delivery: {
          run: () =>
            provideBase(
              measure(
                withPageTransaction(page, {}, (tx) =>
                  Effect.gen(function* () {
                    const batch = yield* delivery.deliverable(tx);
                    if (batch.length > 0) {
                      const data = yield* delivery.batchData(page, tx, batch);
                      const recorded = yield* delivery.recordDelivery([data]);
                      if (recorded.batches.length === 0) {
                        return yield* Effect.die(
                          new Error(`empty delivery recorded on ${page}`),
                        );
                      }
                    } else if (expectsDelivery) {
                      return yield* Effect.die(
                        new Error(
                          `expected deliverable batch on ${page}, got 0 events`,
                        ),
                      );
                    }
                  }),
                ),
              ),
            ),
        },
        agent: { run: () => provideBase(measure(cmdPageState(page))) },
        cold: {
          run: () =>
            Effect.scoped(
              Effect.gen(function* () {
                const fresh = yield* Layer.build(makeColdLayer());
                return yield* measure(cmdPageState(page).pipe(Effect.provide(fresh)));
              }),
            ),
        },
        activate: {
          run: () =>
            provideBase(
              Effect.gen(function* () {
                saves += 1;
                fs.writeFileSync(
                  indexFile,
                  authored.replace("</h1>", `, saved ${saves}</h1>`),
                  "utf8",
                );
                return yield* measure(
                  Effect.gen(function* () {
                    const act = yield* activateSource(page);
                    if (act.error !== null || !act.created) {
                      return yield* Effect.die(
                        new Error(
                          `activate failed: error=${act.error} created=${act.created}`,
                        ),
                      );
                    }
                  }),
                );
              }),
            ),
        },
      };

      if (withSource) {
        const source = yield* makeLivePageSource(page);
        sourcesBySize.set(spec.size, source);
        steps.state = { run: () => measure(source.stateFor(undefined)) };
        steps.listing = { run: () => measure(source.pageListing) };
        // A browser's load of the page: the whole HTML response it is served.
        const served = yield* provideBase(makePageHttpApp({ pageDir: page }));
        const platform = yield* Layer.build(BunHttpPlatform.layer);
        const handle = HttpEffect.toWebHandler(
          Effect.provideContext(
            Effect.updateService(
              served.app,
              HttpServerRequest.HttpServerRequest,
              (req) => req.modify({ remoteAddress: Option.some("127.0.0.1") }),
            ),
            platform,
          ),
        );
        const address = `http://127.0.0.1${served.pageRoot}/?t=${served.token}`;
        steps.document = {
          run: () =>
            measure(
              Effect.promise(async () => {
                const response = await handle(
                  new Request(address, {
                    headers: { Accept: "text/html", Host: "127.0.0.1" },
                  }),
                );
                const body = await response.arrayBuffer();
                if (!response.ok)
                  throw new Error(`document of ${page} answered ${response.status}`);
                documentKB.set(spec.size, body.byteLength / 1000);
              }),
            ),
        };
      }

      if (spec.listings !== undefined && spec.listings > 0) {
        const total = spec.listings;
        const liveCount = Math.min(LIVE_NEIGHBOR_CAP, total);
        const liveDirs: Array<string> = [];
        for (let i = 0; i < liveCount; i++) {
          const rawDir = path.join(plan.directory, `neighbor-${spec.size}-${i}`);
          fs.mkdirSync(rawDir, { recursive: true });
          const dir = yield* canonicalPath(rawDir);
          const lease = yield* fileLock.acquire(path.join(dir, SERVER_LOCK));
          yield* writeLeaseFd(lease.fd, `bench-srv-${i}`);
          liveDirs.push(dir);
        }
        // Re-seed before each run so versions that delete stale listings and
        // versions that skip them both scan the same `spec.listings` files.
        const seedListings = () => {
          fs.rmSync(stateHome.pageListingsDir, {
            recursive: true,
            force: true,
          });
          fs.mkdirSync(stateHome.pageListingsDir, { recursive: true });
          const nowIso = "2026-12-30T12:00:00.000Z";
          for (let i = 0; i < liveDirs.length; i++) {
            const key = `${String(i).padStart(4, "0")}${"a".repeat(60)}`;
            fs.writeFileSync(
              path.join(stateHome.pageListingsDir, `${key}.json`),
              JSON.stringify({
                page: liveDirs[i],
                server_id: `bench-srv-${i}`,
                url: `http://127.0.0.1:${40000 + i}/${"b".repeat(16)}/?t=${"c".repeat(32)}`,
                title: `Neighbor ${i}`,
                claim_session: `bench-session-${i}`,
                session_name: `Bench Session ${i}`,
                session_cwd: "/tmp/bench",
                agent: "Claude",
                activity: {
                  presence: "away",
                  state: "idle",
                  reason: null,
                  intervention: null,
                  detail: "",
                  counts: {
                    running: 0,
                    waiting: 0,
                    stalled: 0,
                    undelivered: 0,
                  },
                  ts: nowIso,
                  next_transition_at: null,
                  step: null,
                },
                questions: [],
                threads: { open: 0, unread: 0 },
                unread_threads: [],
              }),
            );
          }
          for (let i = liveCount; i < total; i++) {
            const key = `${String(i).padStart(4, "0")}${"d".repeat(56)}@6`;
            fs.writeFileSync(
              path.join(stateHome.pageListingsDir, `${key}.json`),
              JSON.stringify({
                format: "leaf-page-listing/6",
                page: liveDirs[i % liveCount],
                server_id: `old-${i}`,
              }),
            );
          }
        };
        steps.neighbors = {
          run: () =>
            provideBase(
              Effect.sync(seedListings).pipe(
                Effect.andThen(measure(presence.otherPages(page))),
              ),
            ),
        };
      }

      if (spec.commands.length > 0) {
        const { id: _id, ...again } = spec.commands[spec.commands.length - 1]!;
        steps.append = {
          run: () =>
            provideBase(
              measure(withPageTransaction(page, {}, (tx) => tx.appendAdmitted(again))),
            ),
        };
      }
      const firstComment = events.find((event) => event.kind === "comment");
      if (firstComment !== undefined) {
        const threadId = firstComment.id;
        steps.thread = {
          run: () => provideBase(measure(cmdPageState(page, threadId))),
        };
      }
      stepsBySize.set(spec.size, steps);
    }

    return { stepsBySize, eventsCount, sourcesBySize, documentKB };
  });

const buildPages = Effect.fn("benchServer.buildPages")(function* (plan: BenchPlan) {
  const specs = [...plan.pages].sort((a, b) => a.size - b.size);
  let versionsDir = plan.directory;
  let built: ReadonlyArray<string> = [];

  for (const spec of specs) {
    if (!sourcesStartWith(spec.sources, built)) {
      versionsDir = path.join(plan.directory, `${spec.size}-versions`);
      built = [];
      fs.mkdirSync(versionsDir, { recursive: true });
    }
    for (const source of spec.sources.slice(built.length)) {
      fs.writeFileSync(path.join(versionsDir, "index.html"), source, "utf8");
      if (built.length === 0) {
        yield* cmdInit(versionsDir, { selected: plan.packages });
        if (spec.pageDir !== null) {
          fs.cpSync(spec.pageDir, path.join(versionsDir, "page"), {
            recursive: true,
          });
        }
      }
      const activation = yield* activateSource(versionsDir);
      if (activation.error !== null) {
        return yield* Effect.die(
          new Error(`activateSource failed: ${activation.error}`),
        );
      }
      built = [...built, source];
    }
    const page = path.join(plan.directory, String(spec.size));
    fs.cpSync(versionsDir, page, { recursive: true, verbatimSymlinks: true });
    if (spec.editableDir !== null) {
      const filesDir = path.join(page, plan.pageFilesDir);
      fs.cpSync(spec.editableDir, filesDir, { recursive: true });
      for (const [binding, rel] of Object.entries(spec.bindings)) {
        yield* bindFile(page, binding, path.join(filesDir, rel));
      }
    }
    for (const [srcName, value] of Object.entries(spec.data)) {
      yield* cmdDataSet(page, srcName, value);
    }
    yield* writeLog(page, spec.commands);
    // Snapshot the untouched built page so `--count` measures the exact initial
    // state without repeating revision activation or log construction.
    fs.cpSync(page, path.join(plan.directory, `${spec.size}-count`), {
      recursive: true,
      verbatimSymlinks: true,
    });
  }
});

const timeCpu: Runner<number> = (effect) =>
  Effect.gen(function* () {
    Bun.gc(true);
    const started = process.cpuUsage();
    yield* effect;
    const used = process.cpuUsage(started);
    return (used.user + used.system) / 1000;
  });

export const runCpuMode = (plan: BenchPlan) =>
  Effect.runPromise(
    Effect.gen(function* () {
      yield* buildPages(plan);
      return yield* Effect.scoped(
        Effect.gen(function* () {
          const { stepsBySize, eventsCount, documentKB } = yield* makePageSteps(
            plan,
            (size) => path.join(plan.directory, String(size)),
            timeCpu,
            true,
          );
          const orderedSizes = plan.pages.map((spec) => spec.size);
          const least = new Map<number, Record<string, number>>();
          for (const size of orderedSizes) least.set(size, {});

          for (const paths of PHASES) {
            // Warm JSC JIT across every size and path before timing rounds.
            for (const size of orderedSizes) {
              const steps = stepsBySize.get(size)!;
              for (const pathName of paths) {
                const step = steps[pathName];
                if (step !== undefined) yield* step.run();
              }
            }
            for (const size of interleaved(plan.rounds, orderedSizes)) {
              const steps = stepsBySize.get(size)!;
              const kept = least.get(size)!;
              for (const pathName of paths) {
                const step = steps[pathName];
                if (step === undefined) continue;
                const ms = yield* step.run();
                const prior = kept[pathName];
                kept[pathName] = prior === undefined ? ms : Math.min(prior, ms);
              }
            }
          }

          return orderedSizes.map((size) => ({
            n: size,
            events: eventsCount.get(size)!,
            ...least.get(size)!,
            ...(documentKB.has(size) ? { "document KB": documentKB.get(size)! } : {}),
          }));
        }),
      );
    }).pipe(Effect.provide(BenchLayer)),
  );

interface BlockSample {
  readonly blocks: number;
  readonly hottest: Readonly<Record<string, number>>;
}

interface AstFunctionNode {
  readonly name: string;
  readonly line: number;
  readonly children: Array<AstFunctionNode>;
}

interface CoverageFunctionLike {
  readonly ranges: ReadonlyArray<{
    readonly startOffset: number;
    readonly endOffset: number;
  }>;
}

interface CovTreeNode {
  readonly start: number;
  readonly end: number;
  readonly children: Array<CovTreeNode>;
}

const lineNumberAt = (source: string, offset: number): number => {
  let line = 1;
  const limit = Math.min(offset, source.length);
  for (let i = 0; i < limit; i++) {
    if (source.charCodeAt(i) === 10) line++;
  }
  return line;
};

const isHoistedClass = (stmt: Program["body"][number]): boolean => {
  const decl =
    stmt.type === "ClassDeclaration"
      ? stmt
      : (stmt.type === "ExportNamedDeclaration" ||
            stmt.type === "ExportDefaultDeclaration") &&
          stmt.declaration?.type === "ClassDeclaration"
        ? stmt.declaration
        : null;
  return decl !== null && decl.superClass === null;
};

const buildAstFunctionTree = (filePath: string, source: string): AstFunctionNode => {
  const { program } = parseSync(filePath, source, { sourceType: "module" });
  const root: AstFunctionNode = { name: "", line: 1, children: [] };
  const fnStack: Array<AstFunctionNode> = [root];
  const pendingNames: Array<string | undefined> = [undefined];

  const enterFn = (node: {
    readonly id?: { readonly name: string } | null;
    readonly body?: unknown;
    readonly start: number;
  }) => {
    if (!node.body) return;
    const entry: AstFunctionNode = {
      name: node.id?.name ?? pendingNames.at(-1) ?? "",
      line: lineNumberAt(source, node.start),
      children: [],
    };
    fnStack.at(-1)!.children.push(entry);
    fnStack.push(entry);
    pendingNames.push(undefined);
  };
  const exitFn = (node: { readonly body?: unknown }) => {
    if (!node.body) return;
    fnStack.pop();
    pendingNames.pop();
  };

  const pushKey = (n: {
    readonly computed?: boolean;
    readonly key: { readonly type: string; readonly name?: unknown };
  }) => {
    pendingNames.push(
      !n.computed && n.key.type === "Identifier" && typeof n.key.name === "string"
        ? n.key.name
        : undefined,
    );
  };
  const pushAnon = () => {
    pendingNames.push(undefined);
  };
  const pop = () => {
    pendingNames.pop();
  };

  const visitor = new Visitor({
    VariableDeclarator(n) {
      pendingNames.push(n.id.type === "Identifier" ? n.id.name : undefined);
    },
    "VariableDeclarator:exit": pop,
    MethodDefinition: pushKey,
    "MethodDefinition:exit": pop,
    PropertyDefinition: pushKey,
    "PropertyDefinition:exit": pop,
    Property: pushKey,
    "Property:exit": pop,
    AssignmentExpression(n) {
      pendingNames.push(n.left.type === "Identifier" ? n.left.name : undefined);
    },
    "AssignmentExpression:exit": pop,
    ObjectExpression: pushAnon,
    "ObjectExpression:exit": pop,
    ArrayExpression: pushAnon,
    "ArrayExpression:exit": pop,
    FunctionDeclaration: enterFn,
    "FunctionDeclaration:exit": exitFn,
    FunctionExpression: enterFn,
    "FunctionExpression:exit": exitFn,
    ArrowFunctionExpression: enterFn,
    "ArrowFunctionExpression:exit": exitFn,
  });

  // Bun hoists top-level `class` declarations without `extends` ahead of other
  // statements in its compiled module output, shifting their coverage spans first.
  program.body = [
    ...program.body.filter(isHoistedClass),
    ...program.body.filter((stmt) => !isHoistedClass(stmt)),
  ];
  visitor.visit(program);
  return root;
};

const buildCoverageTree = (
  functions: ReadonlyArray<CoverageFunctionLike>,
): CovTreeNode | null => {
  const items: Array<CovTreeNode> = functions
    .filter((fn) => fn.ranges.length > 0)
    .map((fn) => ({
      start: fn.ranges[0]!.startOffset,
      end: fn.ranges[0]!.endOffset,
      children: [],
    }))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  if (items.length === 0) return null;
  const root = items[0]!;
  const stack: Array<CovTreeNode> = [root];
  for (let i = 1; i < items.length; i++) {
    const item = items[i]!;
    while (stack.length > 1 && item.start >= stack.at(-1)!.end) stack.pop();
    stack.at(-1)!.children.push(item);
    stack.push(item);
  }
  return root;
};

/**
 * Pair Bun's V8 coverage function ranges with source AST function declarations by
 * matching their containment trees in order, avoiding transpiler offset drift.
 */
export const makeNameResolver = () => {
  const cache = new Map<
    string,
    { readonly base: string; readonly astRoot: AstFunctionNode }
  >();

  const load = (url: string) => {
    let entry = cache.get(url);
    if (entry === undefined) {
      const filePath = fileURLToPath(url);
      const source = fs.readFileSync(filePath, "utf8");
      entry = {
        base: path.basename(filePath),
        astRoot: buildAstFunctionTree(filePath, source),
      };
      cache.set(url, entry);
    }
    return entry;
  };

  return (
    url: string,
    functions: ReadonlyArray<CoverageFunctionLike>,
  ): ReadonlyMap<number, string> => {
    const { base, astRoot } = load(url);
    const labels = new Map<number, string>();
    const covRoot = buildCoverageTree(functions);
    if (covRoot === null) return labels;
    labels.set(covRoot.start, `(anon) ${base}:1`);
    const pair = (covNode: CovTreeNode, astNode: AstFunctionNode): void => {
      if (covNode.children.length === 0) return;
      if (covNode.children.length !== astNode.children.length) return;
      for (let i = 0; i < covNode.children.length; i++) {
        const covChild = covNode.children[i]!;
        const astChild = astNode.children[i]!;
        labels.set(
          covChild.start,
          `${astChild.name || "(anon)"} ${base}:${astChild.line}`,
        );
        pair(covChild, astChild);
      }
    };
    pair(covRoot, astRoot);
    return labels;
  };
};

export const runCountMode = (plan: BenchPlan, coverage: CoverageSession) => {
  const resolveScript = makeNameResolver();
  const countBlocks: Runner<BlockSample> = (effect) =>
    Effect.gen(function* () {
      // Drain prior coverage counters so this span counts only `effect`.
      yield* Effect.promise(() => coverage.take());
      yield* effect;
      const scripts = yield* Effect.promise(() => coverage.take());
      let blocks = 0;
      const hottest: Record<string, number> = {};
      for (const script of scripts) {
        if (!script.url.startsWith("file://") || SELF_URLS.has(script.url)) continue;
        let labels: ReadonlyMap<number, string> | undefined;
        for (const fn of script.functions) {
          let most = 0;
          for (const range of fn.ranges) {
            blocks += range.count;
            if (range.count > most) most = range.count;
          }
          if (most >= plan.keptFloor && fn.ranges.length > 0) {
            labels ??= resolveScript(script.url, script.functions);
            const start = fn.ranges[0]!.startOffset;
            const label =
              labels.get(start) ??
              `(anon) ${path.basename(fileURLToPath(script.url))}:@${start}`;
            hottest[label] = (hottest[label] ?? 0) + most;
          }
        }
      }
      return { blocks, hottest };
    });

  return Effect.runPromise(
    Effect.gen(function* () {
      const orderedSizes = plan.pages.map((spec) => spec.size);
      const blocksBySize: Record<string, Record<string, number>> = {};
      const functionsBySize: Record<
        string,
        Record<string, Readonly<Record<string, number>>>
      > = {};
      for (const size of orderedSizes) {
        blocksBySize[String(size)] = {};
        functionsBySize[String(size)] = {};
      }

      // Count `append` and `state` per size with a scoped live `PageSource`,
      // closing its file watcher before the remaining paths run so watch fibers
      // cannot fire asynchronously during `delivery`, `agent`, `cold`, `thread`,
      // or `activate`.
      const countDir = (n: number) => path.join(plan.directory, `${n}-count`);
      const record = (size: number, pathName: PathName, sample: BlockSample) => {
        blocksBySize[String(size)]![`${pathName} blocks`] = sample.blocks;
        functionsBySize[String(size)]![pathName] = sample.hottest;
      };

      // Warm every path once on a throwaway copy of the smallest fixture before
      // counting any size so one-off initialization cannot inflate size 0 and
      // flatten its path-level growth fit.
      const firstSpec = plan.pages[0];
      if (firstSpec !== undefined) {
        const warmDir = path.join(plan.directory, `${firstSpec.size}-warm`);
        const runWarm: Runner<void> = (effect) => Effect.asVoid(effect);
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* Effect.acquireRelease(
              Effect.sync(() => {
                fs.cpSync(countDir(firstSpec.size), warmDir, {
                  recursive: true,
                  verbatimSymlinks: true,
                });
                return warmDir;
              }),
              (dir) =>
                Effect.sync(() => fs.rmSync(dir, { recursive: true, force: true })),
            );
            const warmPlan: BenchPlan = { ...plan, pages: [firstSpec] };
            yield* Effect.scoped(
              Effect.gen(function* () {
                const { stepsBySize, sourcesBySize } = yield* makePageSteps(
                  warmPlan,
                  () => warmDir,
                  runWarm,
                  true,
                );
                yield* sourcesBySize.get(firstSpec.size)!.stateFor(undefined);
                const steps = stepsBySize.get(firstSpec.size)!;
                for (const pathName of [
                  "append",
                  "state",
                  "listing",
                  "document",
                ] as const) {
                  const step = steps[pathName];
                  if (step !== undefined) yield* step.run();
                }
              }),
            );
            yield* Effect.scoped(
              Effect.gen(function* () {
                const { stepsBySize } = yield* makePageSteps(
                  warmPlan,
                  () => warmDir,
                  runWarm,
                  false,
                );
                const steps = stepsBySize.get(firstSpec.size)!;
                for (const pathName of [
                  "draft",
                  "delivery",
                  "agent",
                  "cold",
                  "thread",
                  "neighbors",
                  "activate",
                ] as const) {
                  const step = steps[pathName];
                  if (step !== undefined) yield* step.run();
                }
              }),
            );
          }),
        );
      }

      for (const spec of plan.pages) {
        const size = spec.size;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { stepsBySize, sourcesBySize } = yield* makePageSteps(
              { ...plan, pages: [spec] },
              countDir,
              countBlocks,
              true,
            );
            yield* sourcesBySize.get(size)!.stateFor(undefined);
            const steps = stepsBySize.get(size)!;
            for (const pathName of [
              "append",
              "state",
              "listing",
              "document",
            ] as const) {
              const step = steps[pathName];
              if (step !== undefined) record(size, pathName, yield* step.run());
            }
          }),
        );
      }

      // Count the non-serving paths with zero live file watchers open.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { stepsBySize } = yield* makePageSteps(
            plan,
            countDir,
            countBlocks,
            false,
          );
          for (const size of orderedSizes) {
            const steps = stepsBySize.get(size)!;
            for (const pathName of [
              "draft",
              "delivery",
              "agent",
              "cold",
              "thread",
              "neighbors",
              "activate",
            ] as const) {
              const step = steps[pathName];
              if (step !== undefined) record(size, pathName, yield* step.run());
            }
          }
        }),
      );

      return { blocks: blocksBySize, functions: functionsBySize };
    }).pipe(Effect.provide(BenchLayer)),
  );
};
