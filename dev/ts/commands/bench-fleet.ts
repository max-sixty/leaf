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
import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Console, Effect, Option } from "effect";
import { Command, Flag } from "effect/cli";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { writeLeaseFd } from "../../../server/platform/fs-ops.ts";
import { SERVER_LOCK } from "../../../server/platform/leases.ts";
import { asUserError, userError } from "../lib/cli.ts";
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

interface SummaryStats {
  readonly n: number;
  readonly postMed?: number;
  readonly postP95?: number;
  readonly listingMed?: number;
  readonly listingP95?: number;
  readonly gapMed?: number;
  readonly gapP95?: number;
  readonly sseMin: number;
  readonly sseMed: number;
  readonly sseP95: number;
  readonly sseMax: number;
  readonly over250: number;
}

const quantile = (sorted: ReadonlyArray<number>, p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))]!;

const round1 = (ms: number): number => Math.round(ms * 10) / 10;

const cleanEnv = (stateHome: string): Record<string, string | undefined> => {
  const env: Record<string, string | undefined> = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) =>
        !k.startsWith("ANTIGRAVITY_") &&
        !k.startsWith("CLAUDE") &&
        !k.startsWith("CODEX") &&
        !k.startsWith("LEAF_"),
    ),
  );
  env["XDG_STATE_HOME"] = stateHome;
  return env;
};

const apiUrl = (baseUrl: string, rel: string): URL => {
  const base = new URL(baseUrl);
  const target = new URL(rel, base);
  const token = base.searchParams.get("t");
  if (token !== null) target.searchParams.set("t", token);
  return target;
};

const runLeafSync = (
  leafBin: string,
  args: ReadonlyArray<string>,
  env: Record<string, string | undefined>,
): string => {
  const proc = Bun.spawnSync([leafBin, ...args], {
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    throw new Error(
      `leaf ${args.join(" ")} failed (${proc.exitCode}): ${proc.stderr.toString()}`,
    );
  }
  return proc.stdout.toString().trim();
};

const waitForExit = (proc: ChildProcess): Promise<void> =>
  proc.exitCode !== null || proc.signalCode !== null
    ? Promise.resolve()
    : new Promise((resolve) => {
        proc.once("exit", () => resolve());
      });

const runLeafAsync = (
  leafBin: string,
  args: ReadonlyArray<string>,
  env: Record<string, string | undefined>,
): Promise<string> =>
  new Promise((resolve, reject) => {
    const proc = spawn(leafBin, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    proc.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    proc.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    proc.on("error", reject);
    proc.on("exit", (code) => {
      if (code === 0) {
        resolve(stdout.trim());
      } else {
        reject(new Error(`leaf ${args.join(" ")} failed (${code}): ${stderr}`));
      }
    });
  });

const startServer = (
  leafBin: string,
  pageDir: string,
  env: Record<string, string | undefined>,
  tracePath: string | null,
): { readonly proc: ChildProcess; readonly ready: Promise<string> } => {
  const childEnv =
    tracePath !== null ? { ...env, LEAF_TRACE_FILE: tracePath } : { ...env };
  const proc = spawn(leafBin, ["server", "run", pageDir], {
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let buf = "";
  let err = "";
  const ready = new Promise<string>((resolve, reject) => {
    let settled = false;
    proc.stdout?.on("data", (chunk: Buffer) => {
      if (settled) return;
      buf += chunk.toString();
      for (const line of buf.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("{")) continue;
        try {
          const parsed = JSON.parse(trimmed) as { readonly url?: unknown };
          if (typeof parsed.url === "string") {
            settled = true;
            resolve(parsed.url);
            return;
          }
        } catch {
          // Wait for the complete JSON startup line.
        }
      }
    });
    proc.stderr?.on("data", (chunk: Buffer) => {
      err += chunk.toString();
    });
    proc.on("exit", (code) => {
      if (!settled) {
        settled = true;
        reject(new Error(`server exited ${code}: ${err}\n${buf}`));
      }
    });
  });
  return { proc, ready };
};

const summarizeRoute = (
  rows: ReadonlyArray<{
    readonly postMs?: number;
    readonly listingMs?: number;
    readonly sseAfterListing?: number;
    readonly sseMs: number;
  }>,
): SummaryStats => {
  const sorted = (values: ReadonlyArray<number>) => [...values].sort((a, b) => a - b);
  const sse = sorted(rows.map((r) => r.sseMs));
  const posts = sorted(rows.flatMap((r) => (r.postMs !== undefined ? [r.postMs] : [])));
  const listings = sorted(
    rows.flatMap((r) => (r.listingMs !== undefined ? [r.listingMs] : [])),
  );
  const gaps = sorted(
    rows.flatMap((r) => (r.sseAfterListing !== undefined ? [r.sseAfterListing] : [])),
  );
  return {
    n: rows.length,
    ...(posts.length > 0
      ? { postMed: quantile(posts, 0.5), postP95: quantile(posts, 0.95) }
      : {}),
    ...(listings.length > 0
      ? { listingMed: quantile(listings, 0.5), listingP95: quantile(listings, 0.95) }
      : {}),
    ...(gaps.length > 0
      ? { gapMed: quantile(gaps, 0.5), gapP95: quantile(gaps, 0.95) }
      : {}),
    sseMin: sse[0]!,
    sseMed: quantile(sse, 0.5),
    sseP95: quantile(sse, 0.95),
    sseMax: sse.at(-1)!,
    over250: sse.filter((v) => v > 250).length,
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

const openPagesSse = async (fleetUrl: string) => {
  const res = await fetch(apiUrl(fleetUrl, "api/stream?pages=1"));
  if (!res.ok || res.body === null) {
    throw new Error(`fleet SSE failed: ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const seen: Array<{
    readonly ts: number;
    readonly qCount: number;
    readonly unread: number;
  }> = [];
  const waiterRef: {
    current: {
      readonly match: (ev: {
        readonly ts: number;
        readonly qCount: number;
        readonly unread: number;
      }) => boolean;
      readonly resolve: (ev: {
        readonly ts: number;
        readonly qCount: number;
        readonly unread: number;
      }) => void;
    } | null;
  } = { current: null };

  const pump = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const frames = buf.split("\n\n");
      buf = frames.pop() ?? "";
      for (const frame of frames) {
        if (!frame.includes("event: pages")) continue;
        const dataLine = frame.split("\n").find((l) => l.startsWith("data: "));
        if (dataLine === undefined) continue;
        const payload = JSON.parse(dataLine.slice(6)) as {
          readonly pages: ReadonlyArray<{
            readonly title?: string;
            readonly questions?: ReadonlyArray<unknown>;
            readonly threads?: { readonly unread?: number };
          }>;
        };
        const target = payload.pages.find((p) => p.title === "Target");
        if (target === undefined) continue;
        const ev = {
          ts: performance.now(),
          qCount: target.questions?.length ?? 0,
          unread: target.threads?.unread ?? 0,
        };
        seen.push(ev);
        const w = waiterRef.current;
        if (w !== null && w.match(ev)) {
          waiterRef.current = null;
          w.resolve(ev);
        }
      }
    }
  })();

  const waitFor = (
    match: (ev: {
      readonly ts: number;
      readonly qCount: number;
      readonly unread: number;
    }) => boolean,
  ) =>
    new Promise<{
      readonly ts: number;
      readonly qCount: number;
      readonly unread: number;
    }>((resolve) => {
      const hit = seen.find(match);
      if (hit !== undefined) {
        resolve(hit);
        return;
      }
      waiterRef.current = { match, resolve };
    });

  return {
    seen,
    waitFor,
    close: async () => {
      await reader.cancel().catch(() => {});
      await pump.catch(() => {});
    },
  };
};

const openDraftNewsSse = async (targetUrl: string) => {
  const res = await fetch(apiUrl(targetUrl, "api/stream"));
  if (!res.ok || res.body === null) {
    throw new Error(`target SSE failed: ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let latestVersion = -1;
  const waiterRef: {
    current: {
      readonly version: number;
      readonly resolve: (ts: number) => void;
    } | null;
  } = { current: null };

  const pump = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const frames = buf.split("\n\n");
      buf = frames.pop() ?? "";
      for (const frame of frames) {
        if (!frame.includes("event: freshness")) continue;
        const dataLine = frame.split("\n").find((l) => l.startsWith("data: "));
        if (dataLine === undefined) continue;
        const payload = JSON.parse(dataLine.slice(6)) as {
          readonly drafts?: { readonly version?: number };
        };
        const version = payload.drafts?.version;
        if (typeof version !== "number") continue;
        latestVersion = version;
        const w = waiterRef.current;
        if (w !== null && version >= w.version) {
          waiterRef.current = null;
          w.resolve(performance.now());
        }
      }
    }
  })();

  const waitVersion = (version: number) =>
    new Promise<number>((resolve) => {
      if (latestVersion >= version) {
        resolve(performance.now());
        return;
      }
      waiterRef.current = { version, resolve };
    });

  return {
    waitVersion,
    close: async () => {
      await reader.cancel().catch(() => {});
      await pump.catch(() => {});
    },
  };
};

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
    const d = evs
      .filter((e) => e.name === name && typeof e.dur === "number")
      .map((e) => e.dur! / 1000)
      .sort((a, b) => a - b);
    return d.length > 0 ? round1(quantile(d, 0.5)) : null;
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

const pollListingUntil = async (
  listingFile: string,
  matches: (doc: {
    readonly questions?: ReadonlyArray<unknown>;
    readonly threads?: { readonly unread?: number };
  }) => boolean,
  stopRef: { stopped: boolean },
): Promise<number | undefined> => {
  while (!stopRef.stopped) {
    try {
      const parsed = JSON.parse(fs.readFileSync(listingFile, "utf8")) as {
        readonly questions?: ReadonlyArray<unknown>;
        readonly threads?: { readonly unread?: number };
      };
      if (matches(parsed)) return performance.now();
    } catch {
      // Target may be replacing the listing file.
    }
    await Bun.sleep(1);
  }
  return undefined;
};

const runFleetBench = Effect.fn("benchFleet.run")(function* (options: {
  readonly leafBin: string;
  readonly live: number;
  readonly stale: number;
  readonly trials: number;
  readonly trace: boolean;
}) {
  const fileLock = yield* FileLock;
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
  const env = cleanEnv(stateHome);
  const questionTotal = options.trials * 2;
  const dummyCount = Math.max(0, options.live - 2);
  const fleetTrace = options.trace ? path.join(tmpRoot, "fleet.trace.json") : null;
  const targetTrace = options.trace ? path.join(tmpRoot, "target.trace.json") : null;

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

  yield* Effect.try({
    try: () => {
      runLeafSync(
        options.leafBin,
        ["page", "init", "--package", "fleet", "--package", "ui", fleetDir],
        env,
      );
      runLeafSync(options.leafBin, ["page", "init", targetDir], env);
    },
    catch: asUserError,
  });

  // Hold dummy `server.lock` leases in this process so child leaf servers see
  // them as live via kernel flock(2) without spawning an external locker.
  const dummyDirs: Array<string> = [];
  for (let i = 0; i < dummyCount; i++) {
    const dir = path.join(pagesDir, `dummy-${i}`);
    fs.mkdirSync(dir, { recursive: true });
    const lease = yield* fileLock
      .acquire(path.join(dir, SERVER_LOCK))
      .pipe(Effect.mapError(asUserError));
    yield* writeLeaseFd(lease.fd, `dummy-server-${i}`).pipe(
      Effect.mapError(asUserError),
    );
    dummyDirs.push(fs.realpathSync(dir));
  }

  const loadStart = os
    .loadavg()
    .map((v) => v.toFixed(1))
    .join(" ");
  const result = yield* Effect.scoped(
    Effect.gen(function* () {
      const started = yield* Effect.acquireRelease(
        Effect.sync(() => ({
          fleet: startServer(options.leafBin, fleetDir, env, fleetTrace),
          target: startServer(options.leafBin, targetDir, env, targetTrace),
        })),
        ({ fleet, target }) =>
          Effect.promise(async () => {
            fleet.proc.kill("SIGTERM");
            target.proc.kill("SIGTERM");
            await Promise.all([waitForExit(fleet.proc), waitForExit(target.proc)]);
          }),
      );
      return yield* Effect.tryPromise({
        try: async () => {
          const [fleetUrl, targetUrl] = await Promise.all([
            started.fleet.ready,
            started.target.ready,
          ]);
          const listingsDir = path.join(stateHome, "leaf", "page-listings");
          const targetReal = fs.realpathSync(targetDir);
          const targetKey = await waitForTargetKey(listingsDir, targetReal);
          const listingFile = path.join(listingsDir, `${targetKey}.json`);
          const nowIso = "2026-12-30T12:00:00.000Z";

          for (let i = 0; i < dummyDirs.length; i++) {
            const fakeKey = `${String(i).padStart(4, "0")}${"a".repeat(60)}`;
            fs.writeFileSync(
              path.join(listingsDir, `${fakeKey}.json`),
              JSON.stringify({
                page: dummyDirs[i],
                server_id: `dummy-server-${i}`,
                url: `http://127.0.0.1:${40000 + i}/${"b".repeat(16)}/?t=${"c".repeat(32)}`,
                title: `Dummy Page ${i}`,
                claim_session: `dummy-session-${i}`,
                session_name: `Dummy Session ${i}`,
                session_cwd: "/tmp/dummy",
                agent: "Claude",
                opened: true,
                activity: {
                  presence: "away",
                  state: "idle",
                  reason: null,
                  intervention: null,
                  detail: "",
                  counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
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
          for (let i = 0; i < options.stale; i++) {
            const targetRef =
              dummyDirs.length > 0 ? dummyDirs[i % dummyDirs.length] : targetReal;
            fs.writeFileSync(
              path.join(
                listingsDir,
                `${String(i).padStart(4, "0")}${"d".repeat(56)}@6.json`,
              ),
              JSON.stringify({
                format: "leaf-page-listing/6",
                page: targetRef,
                server_id: `old-${i}`,
              }),
            );
          }

          const pagesSse = await openPagesSse(fleetUrl);
          const draftSse = await openDraftNewsSse(targetUrl);
          try {
            await pagesSse.waitFor((ev) => ev.qCount === questionTotal);
            const initialListing = JSON.parse(fs.readFileSync(listingFile, "utf8")) as {
              readonly questions: ReadonlyArray<ListingQuestion>;
            };
            const listingCountAfterInit = fs
              .readdirSync(listingsDir)
              .filter((name) => name.endsWith(".json")).length;

            const summaryRows: Array<{
              postMs: number;
              listingMs?: number;
              sseAfterListing?: number;
              sseMs: number;
            }> = [];
            const directRows: Array<{
              postMs: number;
              listingMs?: number;
              sseAfterListing?: number;
              sseMs: number;
            }> = [];
            for (let i = 1; i <= questionTotal; i++) {
              const qRow = initialListing.questions[i - 1]!;
              const body = JSON.stringify({
                question: qRow.id,
                choice: qRow.offer.choices[0]!.id,
                reading: qRow.offer.reading,
              });
              const viaFleet = i <= options.trials;
              const postUrl = viaFleet
                ? apiUrl(fleetUrl, `api/pages/${targetKey}/answer`)
                : apiUrl(targetUrl, "api/answer");
              const expected = questionTotal - i;
              const stopRef = { stopped: false };
              const listingPromise = pollListingUntil(
                listingFile,
                (doc) => (doc.questions?.length ?? -1) === expected,
                stopRef,
              );
              const ssePromise = pagesSse.waitFor((ev) => ev.qCount === expected);
              const t0 = performance.now();
              const res = await fetch(postUrl, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body,
              });
              const tPost = performance.now();
              if (!res.ok) {
                throw new Error(
                  `POST ${i} failed (${res.status}): ${await res.text()}`,
                );
              }
              const sseEv = await ssePromise;
              stopRef.stopped = true;
              const listingAt = await listingPromise;
              const row = {
                postMs: round1(tPost - t0),
                ...(listingAt !== undefined
                  ? {
                      listingMs: round1(listingAt - t0),
                      sseAfterListing: round1(sseEv.ts - listingAt),
                    }
                  : {}),
                sseMs: round1(sseEv.ts - t0),
              };
              (viaFleet ? summaryRows : directRows).push(row);
              await Bun.sleep(100 + ((i * 197) % 300));
            }

            const threadRows: Array<{
              listingMs?: number;
              sseAfterListing?: number;
              sseMs: number;
            }> = [];
            const threadTrials = Math.min(options.trials, 5);
            for (let i = 1; i <= threadTrials; i++) {
              const stopRef = { stopped: false };
              const listingPromise = pollListingUntil(
                listingFile,
                (doc) => (doc.threads?.unread ?? -1) === i,
                stopRef,
              );
              const ssePromise = pagesSse.waitFor((ev) => ev.unread === i);
              const t0 = performance.now();
              const cliDone = runLeafAsync(
                options.leafBin,
                [
                  "thread",
                  "create",
                  targetDir,
                  "--title",
                  `Bench thread ${i}`,
                  "--text",
                  `bench-msg-${i}`,
                ],
                env,
              );
              const sseEv = await ssePromise;
              await cliDone;
              stopRef.stopped = true;
              const listingAt = await listingPromise;
              threadRows.push({
                ...(listingAt !== undefined
                  ? {
                      listingMs: round1(listingAt - t0),
                      sseAfterListing: round1(sseEv.ts - listingAt),
                    }
                  : {}),
                sseMs: round1(sseEv.ts - t0),
              });
            }

            const draftRows: Array<{ postMs: number; sseMs: number }> = [];
            let lastAttempt: string | null = null;
            for (let i = 1; i <= options.trials; i++) {
              const attempt = `bench_draft_${i}`;
              const body = JSON.stringify({
                context: "bench",
                expect: lastAttempt === null ? [] : [lastAttempt],
                record: { attempt, text: `Draft ${i}` },
              });
              lastAttempt = attempt;
              const ssePromise = draftSse.waitVersion(i);
              const t0 = performance.now();
              const res = await fetch(apiUrl(targetUrl, "api/draft"), {
                method: "POST",
                headers: { "content-type": "application/json" },
                body,
              });
              const tPost = performance.now();
              if (!res.ok) {
                throw new Error(
                  `draft POST ${i} failed (${res.status}): ${await res.text()}`,
                );
              }
              const sseAt = await ssePromise;
              draftRows.push({
                postMs: round1(tPost - t0),
                sseMs: round1(sseAt - t0),
              });
            }

            return {
              leafBin: options.leafBin,
              loadStart,
              loadEnd: os
                .loadavg()
                .map((v) => v.toFixed(1))
                .join(" "),
              liveRequested: options.live,
              staleRequested: options.stale,
              listingCountAfterInit,
              summary: summarizeRoute(summaryRows),
              direct: summarizeRoute(directRows),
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

  // `started`'s scope has exited and both server processes flushed their traces.
  const spans =
    options.trace && fleetTrace !== null && targetTrace !== null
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
