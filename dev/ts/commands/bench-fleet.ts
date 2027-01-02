/**
 * Live-server cross-page and SSE latency benchmark (`leaf-dev bench-fleet`).
 *
 * Times four paths that in-process `leaf-dev bench --read server` cannot observe
 * because they cross HTTP, `FileLock`, `listing-publisher`, `fs.watch`, and SSE:
 *
 * - `summary`: `POST /api/pages/:key/answer` on Fleet -> target listing write ->
 *   Fleet `event: pages` SSE
 * - `direct`: `POST /api/answer` on Target -> target listing write ->
 *   Fleet `event: pages` SSE
 * - `thread`: `leaf thread create` CLI on Target -> target listing write ->
 *   Fleet `event: pages` SSE (`threads.unread`)
 * - `draft`: `POST /api/draft` on Target -> Target `event: freshness` SSE draft version
 *
 * Runs against isolated temporary `XDG_STATE_HOME` / `pages` directories with
 * harness env vars stripped so answers never wake the calling agent session.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { median, quantile } from "d3";
import { Console, Effect, Option } from "effect";
import { Command, Flag } from "effect/cli";
import { Sse } from "effect/encoding";
import type { ChildProcessSpawner } from "effect/process";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { armLeafRunner, spawnTempServer } from "../lib/arms.ts";
import { asUserError, userError } from "../lib/cli.ts";
import { holdNeighborPages, seedNeighborListings } from "../lib/neighbor-listings.ts";
import { REPO_ROOT } from "../lib/repo.ts";

interface ListingQuestion {
  readonly id: string;
  readonly offer: {
    readonly reading: string;
    readonly choices: ReadonlyArray<{ readonly id: string }>;
  };
}

interface TraceEvent {
  readonly name: string;
  readonly dur?: number;
}

/** One timed trial, in ms from its request. */
interface Trial {
  readonly postMs?: number;
  readonly listingMs?: number;
  readonly sseAfterListing?: number;
  readonly sseMs: number;
}

const round1 = (ms: number): number => Math.round(ms * 10) / 10;

const apiUrl = (baseUrl: string, rel: string): URL => {
  const base = new URL(baseUrl);
  const target = new URL(rel, base);
  const token = base.searchParams.get("t");
  if (token !== null) target.searchParams.set("t", token);
  return target;
};

/** A reading no trial took is `undefined`, which JSON leaves out. */
const summarizeRoute = (rows: ReadonlyArray<Trial>) => {
  const at = (p: number, reading: keyof Trial) => {
    const ms = quantile(rows, p, (row) => row[reading]);
    return ms === undefined ? undefined : round1(ms);
  };
  return {
    n: rows.length,
    postMed: at(0.5, "postMs"),
    postP95: at(0.95, "postMs"),
    listingMed: at(0.5, "listingMs"),
    listingP95: at(0.95, "listingMs"),
    gapMed: at(0.5, "sseAfterListing"),
    gapP95: at(0.95, "sseAfterListing"),
    sseMin: at(0, "sseMs"),
    sseMed: at(0.5, "sseMs"),
    sseP95: at(0.95, "sseMs"),
    sseMax: at(1, "sseMs"),
    over250: rows.filter((row) => row.sseMs > 250).length,
  };
};

const waitForTargetKey = async (
  listingsDir: string,
  targetReal: string,
): Promise<string> => {
  for (let attempt = 0; attempt < 200; attempt++) {
    try {
      for (const name of fs.readdirSync(listingsDir)) {
        if (!name.endsWith(".json")) continue;
        const parsed = JSON.parse(
          fs.readFileSync(path.join(listingsDir, name), "utf8"),
        ) as { readonly page?: unknown };
        if (parsed.page === targetReal) return name.slice(0, -".json".length);
      }
    } catch {
      // Directory or file may still be initializing.
    }
    await Bun.sleep(50);
  }
  throw new Error("target listing never appeared");
};

/** Read each `name` event of the stream at `url`, as `read` takes it, with its arrival. */
const openSse = async <T>(url: URL, name: string, read: (data: string) => T) => {
  const res = await fetch(url);
  if (!res.ok || res.body === null)
    throw new Error(`${url.pathname} answered ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const seen: Array<{ readonly ts: number; readonly value: T }> = [];
  let arrived = Promise.withResolvers<void>();

  const parser = Sse.makeParser((frame) => {
    if (frame._tag !== "Event" || frame.event !== name) return;
    seen.push({ ts: performance.now(), value: read(frame.data) });
    arrived.resolve();
    arrived = Promise.withResolvers();
  });
  const ended = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new Error(`${url.pathname} ended before the run did`);
      const tooLarge = parser.feed(decoder.decode(value, { stream: true }));
      if (tooLarge !== undefined) throw tooLarge;
    }
  })();
  // A failure with nobody waiting is the next `waitFor`'s to report.
  ended.catch(() => {});

  return {
    /** When the first event `match` takes arrived, whether it has yet or not. Fails once
     *  the stream has ended without one. */
    waitFor: async (match: (value: T) => boolean): Promise<number> => {
      while (true) {
        const hit = seen.find(({ value }) => match(value));
        if (hit !== undefined) return hit.ts;
        await Promise.race([arrived.promise, ended]);
      }
    },
    close: () => reader.cancel().catch(() => {}),
  };
};

/** What a listing says of the target that a trial moves. */
interface ListingCounts {
  readonly title?: string;
  readonly questions?: ReadonlyArray<unknown>;
  readonly threads?: { readonly unread?: number };
}

const readTraceSummary = (fleetTracePath: string, targetTracePath: string) => {
  const load = (file: string): ReadonlyArray<TraceEvent> =>
    (
      JSON.parse(fs.readFileSync(file, "utf8")) as {
        readonly traceEvents: ReadonlyArray<TraceEvent>;
      }
    ).traceEvents;
  const fTrace = load(fleetTracePath);
  const tTrace = load(targetTracePath);
  const count = (evs: ReadonlyArray<TraceEvent>, name: string) =>
    evs.filter((e) => e.name === name).length;
  const medDur = (evs: ReadonlyArray<TraceEvent>, name: string) => {
    const d = median(
      evs.filter((e) => e.name === name),
      (e) => e.dur,
    );
    return d === undefined ? null : round1(d / 1000);
  };
  return {
    fleet_otherPages: count(fTrace, "Presence.otherPages"),
    fleet_otherPage: count(fTrace, "Presence.otherPage"),
    fleet_readPageListing: count(fTrace, "presence.readPageListing"),
    fleet_postMed: medDur(fTrace, "POST /api/pages/:key/answer"),
    target_atomicReplaceMed: medDur(tTrace, "files.atomicReplaceFiles"),
    target_liveFacts: count(tTrace, "Presence.liveFacts"),
    target_readTail: count(tTrace, "events.readTail"),
    target_canonicalPath: count(tTrace, "files.canonicalPath"),
    target_pageStamps: count(tTrace, "pageInputs.pageStamps"),
    target_fileLock: count(tTrace, "FileLock.acquire"),
  };
};

/** Times `act` until the target's listing file, and then `pagesSse`, first `shows` its
 *  result. `listingMs` is left out where the stream outran the poll. */
const timeTrial = async (
  listingFile: string,
  pagesSse: { waitFor: (match: (value: ListingCounts) => boolean) => Promise<number> },
  shows: (listing: ListingCounts) => boolean,
  act: () => Promise<unknown>,
): Promise<Trial & { readonly postMs: number }> => {
  let listingAt: number | undefined;
  let polling = true;
  const t0 = performance.now();
  const acted = act().then(() => performance.now());
  const poll = (async () => {
    while (polling && listingAt === undefined) {
      try {
        const listing = JSON.parse(
          fs.readFileSync(listingFile, "utf8"),
        ) as ListingCounts;
        if (shows(listing)) listingAt = performance.now();
      } catch {
        // Target may be replacing the listing file.
      }
      await Bun.sleep(1);
    }
  })();
  try {
    const [sseAt, actedAt] = await Promise.all([pagesSse.waitFor(shows), acted]);
    return {
      postMs: round1(actedAt - t0),
      ...(listingAt !== undefined
        ? {
            listingMs: round1(listingAt - t0),
            sseAfterListing: round1(sseAt - listingAt),
          }
        : {}),
      sseMs: round1(sseAt - t0),
    };
  } finally {
    polling = false;
    await poll;
  }
};

const postJson = async (url: URL, body: unknown): Promise<void> => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok)
    throw new Error(`POST ${url.pathname} failed (${res.status}): ${await res.text()}`);
};

const runFleetBench = Effect.fn("benchFleet.run")(function* (options: {
  readonly leafBin: string;
  readonly live: number;
  readonly stale: number;
  readonly trials: number;
  readonly trace: boolean;
}) {
  // The launcher's own checkout, which a symlink on `PATH` may lead to.
  const arm = path.dirname(path.dirname(fs.realpathSync(options.leafBin)));
  const services = yield* Effect.context<ChildProcessSpawner.ChildProcessSpawner>();
  const tmpRoot = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "leaf-bench-fleet-"))),
    (dir) => Effect.sync(() => fs.rmSync(dir, { recursive: true, force: true })),
  );
  const stateHome = path.join(tmpRoot, "state");
  const pagesDir = path.join(tmpRoot, "pages");
  const fleetDir = path.join(pagesDir, "fleet");
  const targetDir = path.join(pagesDir, "target");
  fs.mkdirSync(fleetDir, { recursive: true });
  fs.mkdirSync(targetDir, { recursive: true });
  const questionTotal = options.trials * 2;
  const fleetTrace = options.trace ? path.join(tmpRoot, "fleet.trace.json") : undefined;
  const targetTrace = options.trace
    ? path.join(tmpRoot, "target.trace.json")
    : undefined;

  const qs = Array.from(
    { length: questionTotal },
    (_, i) =>
      `<lf-group id="q${i + 1}-g"><h2>Q${i + 1}?</h2>` +
      `<lf-options id="q${i + 1}" no-other>` +
      `<lf-option id="q${i + 1}-a" label="A"><strong>A</strong></lf-option>` +
      `<lf-option id="q${i + 1}-b" label="B"><strong>B</strong></lf-option>` +
      `</lf-options></lf-group>`,
  ).join("\n");

  fs.writeFileSync(
    path.join(fleetDir, "index.html"),
    `<!doctype html><html class="fleet-page"><head><meta charset="utf-8"><title>Fleet</title></head>` +
      `<body><main class="layout-workspace"><lf-fleet id="fleet"></lf-fleet></main></body></html>`,
  );
  fs.writeFileSync(
    path.join(targetDir, "index.html"),
    `<!doctype html><html><head><meta charset="utf-8"><title>Target</title></head>` +
      `<body><main>${qs}</main></body></html>`,
  );

  const leaf = armLeafRunner(arm, stateHome);
  yield* leaf(["page", "init", "--package", "fleet", "--package", "ui", fleetDir]);
  yield* leaf(["page", "init", targetDir]);
  const neighbors = yield* holdNeighborPages(pagesDir, options.live - 2);

  const loadAvg = () =>
    os
      .loadavg()
      .map((v) => v.toFixed(1))
      .join(" ");
  const loadStart = loadAvg();
  const result = yield* Effect.scoped(
    Effect.gen(function* () {
      const serve = (pageDir: string, traceFile: string | undefined) =>
        spawnTempServer(arm, stateHome, pageDir, { traceFile, lifetime: "persistent" });
      const [fleetUrl, targetUrl] = yield* Effect.all(
        [serve(fleetDir, fleetTrace), serve(targetDir, targetTrace)],
        { concurrency: "unbounded" },
      );
      return yield* Effect.tryPromise({
        try: async () => {
          const listingsDir = path.join(stateHome, "leaf", "page-listings");
          const targetKey = await waitForTargetKey(
            listingsDir,
            fs.realpathSync(targetDir),
          );
          const listingFile = path.join(listingsDir, `${targetKey}.json`);
          seedNeighborListings(listingsDir, neighbors, options.stale);

          const pagesSse = await openSse(
            apiUrl(fleetUrl, "api/stream?pages=1"),
            "pages",
            (data): ListingCounts =>
              (
                JSON.parse(data) as { readonly pages: ReadonlyArray<ListingCounts> }
              ).pages.find((p) => p.title === "Target") ?? {},
          );
          const draftSse = await openSse(
            apiUrl(targetUrl, "api/stream"),
            "freshness",
            (data) =>
              (JSON.parse(data) as { readonly drafts: { readonly version: number } })
                .drafts.version,
          );
          try {
            await pagesSse.waitFor((page) => page.questions?.length === questionTotal);
            const { questions } = JSON.parse(fs.readFileSync(listingFile, "utf8")) as {
              readonly questions: ReadonlyArray<ListingQuestion>;
            };
            const listingCountAfterInit = fs
              .readdirSync(listingsDir)
              .filter((name) => name.endsWith(".json")).length;

            const answerRows: Array<Trial> = [];
            for (const [i, { id, offer }] of questions.entries()) {
              const url =
                i < options.trials
                  ? apiUrl(fleetUrl, `api/pages/${targetKey}/answer`)
                  : apiUrl(targetUrl, "api/answer");
              const left = questionTotal - i - 1;
              answerRows.push(
                await timeTrial(
                  listingFile,
                  pagesSse,
                  (page) => page.questions?.length === left,
                  () =>
                    postJson(url, {
                      question: id,
                      choice: offer.choices[0]!.id,
                      reading: offer.reading,
                    }),
                ),
              );
              await Bun.sleep(100 + (((i + 1) * 197) % 300));
            }

            const threadRows: Array<Trial> = [];
            for (let i = 1; i <= Math.min(options.trials, 5); i++) {
              const { postMs: _cli, ...row } = await timeTrial(
                listingFile,
                pagesSse,
                (page) => page.threads?.unread === i,
                () =>
                  Effect.runPromiseWith(services)(
                    leaf([
                      "thread",
                      "create",
                      targetDir,
                      "--title",
                      `Bench thread ${i}`,
                      "--text",
                      `bench-msg-${i}`,
                    ]),
                  ),
              );
              threadRows.push(row);
            }

            const draftRows: Array<Trial> = [];
            for (let i = 1; i <= options.trials; i++) {
              const t0 = performance.now();
              await postJson(apiUrl(targetUrl, "api/draft"), {
                context: "bench",
                expect: i === 1 ? [] : [`bench_draft_${i - 1}`],
                record: { attempt: `bench_draft_${i}`, text: `Draft ${i}` },
              });
              const tPost = performance.now();
              const sseAt = await draftSse.waitFor((version) => version >= i);
              draftRows.push({ postMs: round1(tPost - t0), sseMs: round1(sseAt - t0) });
            }

            return {
              leafBin: options.leafBin,
              loadStart,
              loadEnd: loadAvg(),
              liveRequested: options.live,
              staleRequested: options.stale,
              listingCountAfterInit,
              summary: summarizeRoute(answerRows.slice(0, options.trials)),
              direct: summarizeRoute(answerRows.slice(options.trials)),
              thread: summarizeRoute(threadRows),
              draft: summarizeRoute(draftRows),
            };
          } finally {
            await pagesSse.close();
            await draftSse.close();
          }
        },
        catch: asUserError,
      });
    }),
  );

  // The servers' scope has closed, so both have exited and written their traces.
  const spans =
    fleetTrace !== undefined && targetTrace !== undefined
      ? yield* Effect.try({
          try: () => readTraceSummary(fleetTrace, targetTrace),
          catch: asUserError,
        })
      : undefined;
  return spans !== undefined ? { ...result, spans } : result;
});

export default Command.make(
  "bench-fleet",
  {
    leafBin: Flag.String("leaf").pipe(
      Flag.optional,
      Flag.withMetavar("BIN"),
      Flag.withDescription("Leaf launcher binary [default: this repo's bin/leaf]."),
    ),
    live: Flag.Int("live").pipe(
      Flag.withDefault(29),
      Flag.withDescription("Total live page listings including Fleet and Target."),
    ),
    stale: Flag.Int("stale").pipe(
      Flag.withDefault(43),
      Flag.withDescription("Stale @6 listing files seeded into page-listings/."),
    ),
    trials: Flag.Int("trials").pipe(
      Flag.withDefault(15),
      Flag.withDescription("Trials per route (thread caps at 5 CLI calls)."),
    ),
    trace: Flag.Boolean("trace").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Collect LEAF_TRACE_FILE span counts (adds overhead)."),
    ),
  },
  Effect.fn(function* (args) {
    if (args.live < 2) return yield* userError("--live must be at least 2");
    if (args.stale < 0) return yield* userError("--stale must be >= 0");
    if (args.trials < 1) return yield* userError("--trials must be at least 1");
    const leafBin =
      Option.getOrUndefined(args.leafBin) ?? path.join(REPO_ROOT, "bin", "leaf");
    if (!fs.existsSync(leafBin))
      return yield* userError(
        `--leaf wants a launcher's path; no file is at ${leafBin}`,
      );
    const report = yield* runFleetBench({
      leafBin: path.resolve(leafBin),
      live: args.live,
      stale: args.stale,
      trials: args.trials,
      trace: args.trace,
    }).pipe(Effect.scoped, Effect.provide(FileLock.layer));
    yield* Console.log(JSON.stringify(report, null, 2));
  }),
).pipe(
  Command.withDescription(
    "Measure live-server Fleet answer, thread, and draft SSE latencies.\n\n" +
      "Runs isolated Fleet and Target servers with seeded live and stale listings, " +
      "timing Summary (`POST /api/pages/:key/answer`), Direct (`POST /api/answer`), " +
      "`leaf thread create`, and `POST /api/draft` through SSE delivery.",
  ),
);
