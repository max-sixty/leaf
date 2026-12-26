/**
 * Tests for `leaf-dev journey` (`run`, `chart`, `first-run`, `session`),
 * browser/HTTP release checks, reply phases, and harness terminal readers.
 */
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Clock, ConfigProvider, Effect } from "effect";
import type * as Playwright from "playwright";
import { afterEach, describe, expect, it, vi } from "vitest";
import { privateAppServer } from "../../../server/agents/app-server.ts";
import { inlineContext, pointerContext } from "../../../server/agents/delivery.ts";
import { NUDGE_OPENING } from "../../../server/agents/harnesses/types.ts";
import { ATTENTION_OPENING } from "../../../server/agents/hook-transport.ts";
import { titleEvent } from "../../../server/agents/thread-titles.ts";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { BROWSER_EXECUTABLE_VAR } from "../../../server/platform/playwright.ts";
import { type EventRecord, readEvents } from "../../../server/records/events.ts";
import { readObservations } from "../../../server/records/observations.ts";
import { composeDocument, deliveryAddress } from "../../../server/serving/delivery.ts";
import { parseSourceDocument } from "../../../server/source/html.ts";
import { kernelRegistry } from "../../../server/source/registry.ts";
import { sessionKey } from "../../../server/storage/state-home.ts";
import {
  claudeCodeDebugRecords,
  claudeCodeRecords,
  type ContentPart,
  instantUs,
  LEAF_WAKE,
  type PhaseRecord,
  pickupWait,
  replyBreakdown,
} from "../lib/reply-phases.ts";
import { REPO_ROOT } from "../lib/repo.ts";
import { Antigravity } from "./_journey/antigravity.ts";
import {
  chartMarkup,
  chartRows,
  type JourneySample,
  replyTable,
} from "./_journey/chart.ts";
import {
  asked,
  deliveryEnded,
  nativeRecords,
  readClaudeCodeState,
  runs,
  stopContinued,
} from "./_journey/claude-code.ts";
import { PiEventFold } from "./_journey/pi.ts";
import { executeJourneyRun } from "./_journey/run.ts";
import {
  AgentProfile,
  askUntilAnswered,
  awaitTitle,
  awaitTurn,
  boardNamesRelease,
  type BrowserSession,
  checkTurnAnswered,
  cleanEnv,
  clockS,
  copyPageLogs,
  deploymentAnswer,
  inputRows,
  leftRunningPidsFromPs,
  makeHttpEnd,
  makeLeafState,
  namesRelease,
  PageClient,
  postComment,
  prepareReviewPage,
  recordRunContext,
  releaseAsk,
  releaseWordsIn,
  runJourney,
  runLeaf,
  stillAnswering,
  stopLeftRunning,
  Terminal,
  type TerminalView,
  titleOf,
  turnFailed,
  User,
} from "./_journey/shared.ts";
import {
  awaitReplyShown,
  codexHome,
  makeBrowserEnd,
  withUserAt,
} from "./_journey/website.ts";

const LAUNCHER = path.join(REPO_ROOT, "dev/leaf-dev");
const tempDirs: Array<string> = [];

const makeTempDir = (prefix = "leaf-journey-test-"): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  vi.unstubAllEnvs();
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const runEffect = <A, E>(
  eff: Effect.Effect<A, E, BunServices.BunServices>,
): Promise<A> => Effect.runPromise(eff.pipe(Effect.provide(BunServices.layer)));

const runCli = (args: ReadonlyArray<string>, env?: Record<string, string>) =>
  spawnSync(LAUNCHER, ["journey", ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });

const at = (seconds: number): string => {
  const whole = Math.floor(seconds);
  const ms = Math.round((seconds - whole) * 1000);
  return `2026-10-08T09:00:${String(whole).padStart(2, "0")}.${String(ms).padStart(3, "0")}+00:00`;
};

const writeJsonl = (
  filePath: string,
  rows: ReadonlyArray<Record<string, unknown>>,
): void => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, rows.map((r) => `${JSON.stringify(r)}\n`).join(""));
};

const loggedPage = (
  dir: string,
  events: ReadonlyArray<Record<string, unknown>>,
): string => {
  writeJsonl(path.join(dir, "events.jsonl"), events);
  return dir;
};

const TURN_LOG: ReadonlyArray<Record<string, unknown>> = [
  {
    kind: "comment",
    id: "test-comment",
    seq: 1,
    author: "user",
    attention: true,
    ts: "2026-10-04T12:00:00.000-07:00",
  },
  {
    kind: "thread_title",
    id: "test-title",
    seq: 2,
    author: "agent",
    thread: "test-comment",
    title: "Deployment heading",
    ts: "2026-10-04T12:00:02.250-07:00",
  },
  {
    kind: "reply",
    id: "test-answer",
    seq: 3,
    author: "agent",
    parent: "test-comment",
    responds: "test-comment",
    text: "deployment verified",
    ts: "2026-10-04T12:00:12.500-07:00",
  },
];

describe("journey CLI smoke & flags", () => {
  it("prints help for journey and all subcommands", () => {
    for (const args of [
      ["--help"],
      ["run", "--help"],
      ["chart", "--help"],
      ["first-run", "--help"],
      ["session", "--help"],
    ]) {
      const res = runCli(args);
      expect(res.status, `${args.join(" ")}: ${res.stderr}`).toBe(0);
      expect(res.stdout).toContain("USAGE");
    }
  });

  it("refuses mismatched target flags", () => {
    const httpOnSite = runCli(["run", "website-adapter", "--http"]);
    expect(httpOnSite.status).not.toBe(0);
    expect(httpOnSite.stdout + httpOnSite.stderr).toContain(
      "a website's journey is its page in a browser",
    );

    const workingOnSite = runCli(["run", "website-adapter", "--case", "working"]);
    expect(workingOnSite.status).not.toBe(0);
    expect(workingOnSite.stdout + workingOnSite.stderr).toContain(
      "a website's journey has no terminal to start a turn",
    );

    const sandboxOnPi = runCli(["run", "pi", "--sandbox"]);
    expect(sandboxOnPi.status).not.toBe(0);
    expect(sandboxOnPi.stdout + sandboxOnPi.stderr).toContain(
      "--sandbox is an option of claude-code, codex and antigravity",
    );

    const bothEnds = runCli(["run", "claude-code", "--browser", "--http"]);
    expect(bothEnds.status).not.toBe(0);
    expect(bothEnds.stdout + bothEnds.stderr).toContain("not both");
  });
});

describe("release activation & board matching", () => {
  it("matches release words whatever joins them, in order only", () => {
    for (const written of [
      "valley-summit",
      "Valley Summit",
      "VALLEY_SUMMIT",
      "Valley–Summit",
    ]) {
      expect(namesRelease(`Release ${written} passed`, "valley-summit")).toBe(true);
    }
    expect(namesRelease("Summit valley passed", "valley-summit")).toBe(false);
    expect(namesRelease("Valley passed; summit next", "valley-summit")).toBe(false);
  });

  it("requires the marker in board markup, labels, and served source templates", async () => {
    const marker = "71b197da";
    let html =
      `<head><script src="/_leaf-release/${marker}/leaf.js"></script></head>` +
      "<body><main>Release board unchanged</main></body>";

    const mockSession = {
      context: {
        request: {
          get: async () => ({ ok: () => true, text: async () => html }),
        },
      },
      url: "https://leaf.page/",
      pause: () => Effect.void,
    } as unknown as BrowserSession;

    const end = makeBrowserEnd(mockSession, null);

    const active = { url: "revisions/2.html" };
    expect(await runEffect(end.names(active, marker))).toBe(false);
    html = html.replace("Release board unchanged", `Release ${marker} passed`);
    expect(await runEffect(end.names(active, marker))).toBe(true);
    html = `<main><lf-column label="Release ${marker}"></lf-column></main>`;
    expect(await runEffect(end.names(active, marker))).toBe(true);
    html = `<main><h2>Release ${marker.toUpperCase()} passed</h2></main>`;
    expect(await runEffect(end.names(active, marker))).toBe(true);

    // Ignores inline script and style text.
    const scripted =
      "<main>Release board unchanged" +
      `<script>const release = '${marker}'</script>` +
      `<style>.release { content: '${marker}' }</style>` +
      "</main>";
    expect(boardNamesRelease(scripted, marker)).toBe(false);

    // Reads <template id="lf-source"> and ignores rebased asset URLs.
    const authored =
      "<!doctype html><html><head><title>Board</title></head>" +
      '<body><main><img src="/page/chart.svg" alt="Chart">Release harbor-meadow passed</main></body></html>';
    const doc = parseSourceDocument(authored);
    const composed = composeDocument({
      document: doc,
      revision: 1,
      version: null,
      executable: "leaf",
      resources: new Map(),
      registry: kernelRegistry(),
      delivery: {
        pageRoot: "",
        address: deliveryAddress("", `/_leaf-release/${marker}`),
        runtime: "<script></script>",
      },
    });
    expect(composed).toContain('<template id="lf-source">');
    expect(composed).toContain(`/_leaf-release/${marker}`);
    expect(boardNamesRelease(composed, "harbor-meadow")).toBe(true);
    expect(boardNamesRelease(composed, marker)).toBe(false);
  });

  it("quotes where release words stand on a missing activation", () => {
    const marker = "nectar-harbor";
    const held = '<body><span title="Release Nectar Harbor passed">ok</span></body>';
    expect(boardNamesRelease(held, marker)).toBe(false);
    const found = releaseWordsIn(held, marker);
    expect(found.startsWith("its source holds the words 2 times: ")).toBe(true);
    expect(found).toContain('title="Release Nectar Harbor passed"');
    expect(releaseWordsIn("<body>Board</body>", marker)).toBe(
      "its source holds no ‘nectar’ or ‘harbor’",
    );
  });
});

describe("deploy gate & turn checks", () => {
  it("reports a turn that never answered with source validation details", async () => {
    const stalled = {
      state: {
        active: { revision: 1 },
        activity: { state: "stalled", reason: "stopped" },
        source_error: null,
      },
      activated: null,
      replies: [],
      answer: null,
    };
    const err = await runEffect(
      Effect.flip(
        checkTurnAnswered(
          "https://leaf.page/examples/triage-board/",
          "446b8fe9",
          stalled,
          1,
        ),
      ),
    );
    expect(err.message).toBe(
      "https://leaf.page/examples/triage-board/ agent did not publish a revision " +
        "naming ‘446b8fe9’; it reached revision 1 from 1 with the page reading stalled " +
        "and did not reply; source validation: no error",
    );

    const invalid = await runEffect(
      Effect.flip(
        checkTurnAnswered(
          "https://leaf.page/examples/triage-board/",
          "446b8fe9",
          {
            state: {
              active: { revision: 1 },
              activity: { state: "idle" },
              source_error: "unclosed <section>",
            },
            activated: null,
            replies: [{ text: "deployment verified" }],
            answer: { text: "deployment verified" },
          },
          1,
        ),
      ),
    );
    expect(invalid.message).toContain("it replied: deployment verified");
    expect(invalid.message).toContain("source validation: unclosed <section>");

    const ok = await runEffect(
      checkTurnAnswered(
        "https://leaf.page/examples/triage-board/",
        "446b8fe9",
        {
          state: {
            active: { revision: 2 },
            activity: { presence: "here", state: "idle" },
            source_error: null,
          },
          activated: { revision: 2 },
          replies: [{ text: "deployment verified" }],
          answer: { text: "deployment verified" },
        },
        1,
      ),
    );
    expect(ok[0]["revision"]).toBe(2);
  });

  it("checks stillAnswering, turnFailed, and wording-independent deploymentAnswer", () => {
    for (const [state, reason] of [
      ["waiting", null],
      ["stalled", "stopped"],
      ["stalled", "quiet"],
    ] as const) {
      expect(
        stillAnswering(
          { activity: { state, reason, answers: ["comment-id"] } },
          "comment-id",
        ),
      ).toBe(false);
    }
    for (const [state, reason] of [
      ["running", null],
      ["running", "terminal"],
    ] as const) {
      expect(
        stillAnswering(
          { activity: { state, reason, answers: ["comment-id"] } },
          "comment-id",
        ),
      ).toBe(true);
      expect(
        stillAnswering(
          { activity: { state, reason, answers: ["comment-id"] } },
          "another-event",
        ),
      ).toBe(false);
    }
    expect(stillAnswering({}, "comment-id")).toBe(false);

    const root = {
      kind: "comment",
      author: "user",
      id: "root",
      ts: at(0),
    } as unknown as EventRecord;
    for (const text of [
      "deployment verified",
      "The agent could not be started. Send it again to retry.",
      "This public demo is busy right now. Wait a minute, then send it again.",
    ]) {
      const answer = {
        kind: "reply",
        id: "reply-1",
        author: "agent",
        parent: "root",
        responds: "comment",
        text,
        ts: at(1),
      } as unknown as EventRecord;
      expect(deploymentAnswer([root, answer], "comment")?.["id"]).toBe("reply-1");
      expect(turnFailed([answer as unknown as Record<string, unknown>])).toBe(false);

      for (const failure of ["startup_failed", "rate_limited"]) {
        const failed = { ...answer, failure } as unknown as EventRecord;
        expect(deploymentAnswer([root, failed], "comment")).toBeNull();
        expect(turnFailed([failed as unknown as Record<string, unknown>])).toBe(true);
      }
    }
  });

  it("stops reading on a durable harness failure even while stillAnswering is true", async () => {
    for (const failure of ["startup_failed", "rate_limited"]) {
      let reads = 0;
      const working = {
        active: { revision: 1, url: "revisions/1.html" },
        activity: {
          presence: "here",
          state: "running",
          reason: null,
          answers: ["comment-id"],
        },
        events: [
          {
            kind: "reply",
            id: "reply-1",
            parent: "comment-id",
            author: "agent",
            responds: "comment-id",
            text: "A newly worded harness failure.",
            failure,
            ts: at(1),
          },
        ],
      };
      const session = {
        context: {
          request: {
            get: async (url: string) => {
              if (url.endsWith("/api/events")) {
                return {
                  ok: () => true,
                  status: () => 200,
                  json: async () => working.events,
                };
              }
              reads += 1;
              return { ok: () => true, status: () => 200, json: async () => working };
            },
          },
        },
        url: "https://leaf.page/examples/triage-board/",
        stateUrl: "https://leaf.page/examples/triage-board/api/state",
        headers: { "Leaf-Release": "release" },
        pause: () => Effect.void,
      } as unknown as BrowserSession;

      const turn = await runEffect(
        Effect.gen(function* () {
          return yield* awaitTurn(
            makeBrowserEnd(session, null),
            { id: "comment-id" },
            1,
            "abcd1234",
            null,
            (yield* clockS) + 30,
            new AgentProfile(),
          );
        }),
      );
      expect(reads).toBe(1);
      expect(stillAnswering(working, "comment-id")).toBe(true);
      expect(turn.answer).toBeNull();
      expect(turnFailed(turn.replies)).toBe(true);
    }
  });

  it("stops on the first failure in askUntilAnswered", async () => {
    let asksSent = 0;
    const end = {
      name: "http" as const,
      url: "https://leaf.page/examples/triage-board/",
      pause: () => Effect.void,
      state: Effect.succeed({
        active: { revision: 1, url: "revisions/1.html" },
        activity: { presence: "away", state: "idle", answers: [] },
      }),
      events: Effect.succeed([
        {
          kind: "comment",
          author: "user",
          id: "comment-1",
          ts: at(0),
        },
        {
          kind: "reply",
          id: "reply-1",
          parent: "comment-1",
          author: "agent",
          responds: "comment-1",
          text: "Failed to start.",
          failure: "startup_failed",
          ts: at(1),
        },
      ] as unknown as ReadonlyArray<EventRecord>),
      source: () => Effect.succeed(""),
      names: () => Effect.succeed(false),
      ask: () =>
        Effect.sync(() => {
          asksSent += 1;
          return { id: `comment-${asksSent}` };
        }),
      opening: Effect.succeed({}),
      closing: () => Effect.succeed({}),
      write: () => Effect.fail(new Error("unused") as never),
      wait: () => Effect.void,
      timings: () => Effect.succeed({}),
      reading: () => Effect.succeed({}),
      close: Effect.void,
    };
    const askedResult = await runEffect(askUntilAnswered(end, "abcd1234"));
    expect(asksSent).toBe(1);
    expect(askedResult.turn.answer).toBeNull();
    expect(askedResult.turn.replies[0]!["failure"]).toBe("startup_failed");
  });

  it("waits on a title written after the reply and opens thread news before showing reply", async () => {
    const dir = makeTempDir();
    const events: Array<Record<string, unknown>> = [
      {
        kind: "comment",
        id: "c1",
        author: "user",
        attention: true,
        text: "Is the release recorded?",
        ts: at(0),
      },
    ];
    loggedPage(dir, events);
    const paused: Array<number> = [];
    const end = makeHttpEnd("http://127.0.0.1:1/?t=t", dir, (s) =>
      Effect.sync(() => {
        if (paused.length === 0) {
          events.push({
            ...titleEvent("c1", "Release recorded", {
              agent: "Agent",
              session: "journey-title",
            }),
            id: "t1",
            ts: at(2.5),
          });
          loggedPage(dir, events);
        }
        paused.push(s);
      }),
    );

    expect(titleOf(await runEffect(end.events), "c1")).toBeNull();
    await runEffect(awaitTitle(end, "c1"));
    expect(paused).toEqual([1]);
    const rows = await runEffect(inputRows(dir, instantUs(at(10))));
    expect(rows["c1"]!.milestones["titled"]!.elapsed_s).toBe(2.5);
    expect(rows["c1"]!.milestones["activated"]).toBeUndefined();

    // Opening successive news buttons reveals the reply.
    let noticesClicked = 0;
    const mockPage = {
      evaluate: async () =>
        noticesClicked >= 2 ? { at: 5000, by: "message", message: 5000 } : null,
      $: async () =>
        noticesClicked < 2
          ? {
              isVisible: async () => true,
              click: async () => {
                noticesClicked += 1;
              },
            }
          : null,
    } as unknown as Playwright.Page;

    const shown = await runEffect(
      awaitReplyShown(
        {
          page: mockPage,
          url: "https://site-verifier.test/held-answer",
          pause: () => Effect.void,
        } as unknown as BrowserSession,
        { parent: "comment", id: "answer", ts: at(0) },
      ),
    );
    expect(shown.by).toBe("message");
    expect(noticesClicked).toBe(2);
  });
});

describe("browser reload verification", () => {
  const makeStartup = (presentedAt: number) => ({
    first_byte: 100,
    document: 200,
    paint: { "first-contentful-paint": 250 },
    shifts: [],
    upgraded: { at: 300 },
    presented: {
      at: presentedAt,
      js_loaded: 275,
      js_requests: 16,
      js_bytes: 150 * 1024,
      code_requests: 20,
      code_bytes: 330 * 1024,
      requests: 24,
      bytes: 335 * 1024,
    },
  });

  const makeMockReloadPage = (opts: {
    readonly recorded: string;
    revision: number;
    readonly presentedAt: number;
    readonly initialPresentedAt?: number;
    readonly reloadOk?: boolean;
    readonly followsRevision?: boolean;
    readonly onFollow?: () => void;
    readonly presentationPending?: boolean;
    readonly reloadStalls?: boolean;
    readonly status?: string | null;
  }) => {
    let reloaded = false;
    const parseRev = (src: string, arg?: unknown): number => {
      const m = /revisionAtLeast\((\d+)\)/.exec(src);
      return m !== null ? Number(m[1]) : Number(arg);
    };
    const page = {
      on: () => undefined,
      off: () => undefined,
      reload: async () => {
        reloaded = true;
        return { ok: () => opts.reloadOk ?? true };
      },
      waitForFunction: async (fn: unknown, arg?: unknown) => {
        const src = String(fn);
        if (src.includes("revisionAtLeast")) {
          const want = parseRev(src, arg);
          if (opts.revision >= want && !opts.presentationPending) return;
          if (opts.followsRevision) {
            opts.revision = want;
            opts.onFollow?.();
            return;
          }
          throw new Error("Timeout waiting for revisionAtLeast");
        }
        if (reloaded && opts.reloadStalls) {
          throw new Error("Timeout waiting for presented");
        }
        return { jsonValue: async () => "ready", dispose: async () => undefined };
      },
      evaluate: async (fn: unknown, arg?: unknown) => {
        const src = String(fn);
        if (src.includes("__leafStartup")) {
          return makeStartup(
            reloaded ? opts.presentedAt : (opts.initialPresentedAt ?? opts.presentedAt),
          );
        }
        if (src.includes("replyShownAt")) {
          return { at: 12_600, by: "message", message: 12_600 };
        }
        if (src.includes("revisionAtLeast")) {
          return opts.revision >= parseRev(src, arg) && !opts.presentationPending;
        }
        if (src.includes(".revision()")) return String(opts.revision);
        if (src.includes(".status()")) return opts.status ?? null;
        if (src.includes("document.body.children")) return opts.recorded;
        if (src.includes("lfReadiness")) return "presented";
        return null;
      },
    } as unknown as Playwright.Page;
    return page;
  };

  it("profiles initial and reloaded pages and distinguishes reload faults", async () => {
    const release = "4ef93dd9" + "0".repeat(56);
    const makeSession = (page: Playwright.Page): BrowserSession => ({
      context: {
        request: {
          get: async (url: string) => ({
            ok: () => true,
            status: () => 200,
            json: async () =>
              url.endsWith("/api/events")
                ? TURN_LOG
                : {
                    active: { revision: 1, url: "revisions/1.html" },
                    release,
                    now: "2026-10-04T12:01:00.000-07:00",
                  },
          }),
        },
        close: async () => undefined,
      } as unknown as Playwright.BrowserContext,
      page,
      failures: [],
      url: "https://leaf.page/examples/triage-board/",
      stateUrl: "https://leaf.page/examples/triage-board/api/state",
      state: {},
      headers: { "Leaf-Release": release },
      afterPost: null,
      pause: () => Effect.void,
    });

    const profile = new AgentProfile(0);
    profile.visibleReplyStartedMs = 100;
    profile.acknowledged.push(0.25);
    profile.eventIds.push("test-comment");
    profile.activities.push(
      [0.25, "waiting", ""],
      [1.0, "running", "Editing the page"],
      [12.5, "idle", ""],
    );

    const askMock = () =>
      Effect.succeed({
        turn: {
          state: {
            active: { revision: 2 },
            activity: { state: "idle" },
            source_error: null,
          },
          activated: { revision: 2, url: "revisions/2.html" },
          replies: [{ kind: "reply", text: "deployment verified" }],
          answer: TURN_LOG.at(-1)!,
        },
        revision: 1,
        profile,
      });

    let nowMs = 40_000;
    const okPage = makeMockReloadPage({
      recorded: "Deployment summit-maple verified",
      revision: 1,
      presentedAt: 28_444,
      initialPresentedAt: 1400,
      followsRevision: true,
      onFollow: () => {
        nowMs += 2500;
      },
    });

    const benchmark = await runEffect(
      Effect.gen(function* () {
        const liveClock = yield* Clock.Clock;
        const steppingClock: Clock.Clock = Object.assign(Object.create(liveClock), {
          currentTimeMillis: Effect.sync(() => nowMs),
          currentTimeMillisUnsafe: () => nowMs,
        });
        return yield* runJourney(makeBrowserEnd(makeSession(okPage), null), release, {
          releaseName: () => "summit-maple",
          askUntilAnswered: askMock,
        }).pipe(Effect.provideService(Clock.Clock, steppingClock));
      }),
    );

    const comment = benchmark["comment"] as Record<string, unknown>;
    const milestones = comment["milestones"] as Record<string, { elapsed_s: number }>;
    expect(
      Object.fromEntries(Object.entries(milestones).map(([k, v]) => [k, v.elapsed_s])),
    ).toEqual({ titled: 2.25, first_reply: 12.5, answered: 12.5 });
    expect((comment["sinceSendMs"] as Record<string, unknown>)["responseVisible"]).toBe(
      12_500,
    );
    expect(
      (benchmark["changedPage"] as Record<string, unknown>)["followedRevisionMs"],
    ).toBe(2500);
    expect((benchmark["changedPage"] as Record<string, unknown>)["presentedMs"]).toBe(
      28_444,
    );

    // Failed HTTP reload.
    const refusedPage = makeMockReloadPage({
      recorded: "Deployment summit-maple verified",
      revision: 2,
      presentedAt: 28_444,
      reloadOk: false,
    });
    const refusedErr = await runEffect(
      Effect.flip(
        runJourney(makeBrowserEnd(makeSession(refusedPage), null), release, {
          releaseName: () => "summit-maple",
          askUntilAnswered: askMock,
        }),
      ),
    );
    expect(refusedErr.message).toContain("did not reload after its agent turn");

    // Stale revision vs presentation pending.
    const pendingPage = makeMockReloadPage({
      recorded: "Deployment summit-maple verified",
      revision: 2,
      presentedAt: 28_444,
      presentationPending: true,
    });
    const pendingErr = await runEffect(
      Effect.flip(
        runJourney(makeBrowserEnd(makeSession(pendingPage), null), release, {
          releaseName: () => "summit-maple",
          askUntilAnswered: askMock,
        }),
      ),
    );
    expect(pendingErr.message).toContain("did not finish presenting it");

    const stalePage = makeMockReloadPage({
      recorded: "Deployment summit-maple verified",
      revision: 1,
      presentedAt: 1400,
      status: "Claude is handling 1 update",
    });
    const staleErr = await runEffect(
      Effect.flip(
        runJourney(makeBrowserEnd(makeSession(stalePage), null), release, {
          releaseName: () => "summit-maple",
          askUntilAnswered: askMock,
        }),
      ),
    );
    expect(staleErr.message).toContain("stands on revision 1");
    expect(staleErr.message).toContain("Claude is handling 1 update");
  });
});

describe("steps, comments, forks, and chart", () => {
  it("declares automation after a user preview starts", async () => {
    const dir = makeTempDir();
    const pageDir = path.join(dir, "page");
    const evidence = path.join(dir, "run-evidence");
    fs.mkdirSync(pageDir, { recursive: true });
    fs.mkdirSync(evidence, { recursive: true });
    writeJsonl(path.join(pageDir, "events.jsonl"), []);

    await runEffect(
      Effect.scoped(
        Effect.gen(function* () {
          yield* recordRunContext(pageDir, { purpose: "user-review", run: pageDir });
          const place = {
            root: dir,
            state: dir,
            work: dir,
            page: pageDir,
            payload: dir,
            evidence,
            env: {},
            leaf: {
              runningServer: () =>
                Effect.succeed({
                  url: "http://127.0.0.1:1/?t=t",
                  server_id: "s1",
                  service: {} as never,
                }),
            } as never,
          };
          const terminal = new (class extends Terminal {
            override hear() {
              return Effect.void;
            }
            override idle() {
              return Effect.succeed(true);
            }
            override say() {
              return Effect.void;
            }
            override work() {
              return Effect.void;
            }
            override passed() {
              return Effect.void;
            }
          })(place.leaf);
          yield* withUserAt(null, place, terminal, yield* clockS);
          const contexts = yield* readObservations(pageDir, { types: ["run_context"] });
          expect(contexts.map((c) => c["purpose"])).toEqual([
            "user-review",
            "automated",
          ]);
          expect(contexts.at(-1)!["run"]).toBe(path.resolve(evidence));
        }),
      ),
    );
  });

  it.each(["http", "browser"] as const)(
    "times each step's comments from the log and in %s mode splits prompted rows",
    async (endKind) => {
      const dir = makeTempDir();
      const events = [
        { kind: "comment", id: "c1", author: "user", attention: true, ts: at(0) },
        {
          kind: "pickup",
          author: "page",
          id: "p1",
          phase: "opened",
          events: ["c1"],
          ts: at(1),
        },
        {
          kind: "reply",
          author: "agent",
          id: "r1",
          parent: "c1",
          responds: "c1",
          text: "Two items block it.",
          session: "s",
          ts: at(9),
        },
      ];
      const pageDir = loggedPage(path.join(dir, "page"), events);
      const trace: Array<PhaseRecord> = [
        { type: "user", message: { content: [] }, received_at: at(0.5) },
        {
          type: "assistant",
          message: {
            content: [{ type: "tool_use", id: "t", name: "Bash", input: {} }],
          },
          received_at: at(3),
        },
        {
          type: "user",
          message: { content: [{ type: "tool_result", tool_use_id: "t" }] },
          received_at: at(4),
        },
      ];
      const terminal: TerminalView = {
        session: "s",
        approved: [],
        records: Effect.succeed(trace),
      };
      const shownCalls: Array<string> = [];
      const mockPage = {
        evaluate: async (expr: unknown) => {
          const match = /replyShownAt\((.*)\)/.exec(String(expr));
          const parsed = JSON.parse(match![1]!) as { readonly id: string };
          shownCalls.push(parsed.id);
          const message = shownCalls.length > 1 ? 1_000_000 + 9_520 : null;
          return { at: 1_000_000 + 9_500, by: "row", message };
        },
      } as unknown as Playwright.Page;

      const sample = await runEffect(
        Effect.gen(function* () {
          const end =
            endKind === "browser"
              ? makeBrowserEnd(
                  {
                    context: {
                      close: async () => undefined,
                    } as unknown as Playwright.BrowserContext,
                    page: mockPage,
                    failures: [],
                    url: "http://127.0.0.1:1/?t=token",
                    stateUrl: "http://127.0.0.1:1/api/state?t=token",
                    state: {},
                    headers: {},
                    afterPost: null,
                    pause: () => Effect.void,
                  },
                  pageDir,
                )
              : makeHttpEnd("http://127.0.0.1:1/?t=token", pageDir, () => Effect.void);
          const user = new User(end, "v", pageDir, terminal);
          user.releaseReading = {
            version: "v",
            comment: {
              eventIds: ["c0"],
              milestones: { answered: { elapsed_s: 12 } },
              sinceSendMs: {},
            },
          };
          const nowS = (yield* Clock.currentTimeMillis) / 1000;
          terminal.approved.push("Do you want to make this edit to index.html?");
          yield* user.passed("release", nowS);
          const profile = new AgentProfile();
          profile.eventIds.push("c1");
          if (endKind === "browser") {
            profile.visibleReplyStartedMs = 1_000_000;
            profile.acknowledged.push(0.04);
          }
          user.ids["mid-turn"] = "c1";
          user.profiles["mid-turn"] = profile;
          user.sent = ["mid-turn"];
          terminal.approved.push("Do you want to proceed?");
          yield* user.passed("mid-turn", nowS - 6);
          return yield* user.sample();
        }),
      );

      expect(sample["userEnd"]).toBe(endKind);
      expect((sample["comment"] as Record<string, unknown>)["approved"]).toEqual([
        "Do you want to make this edit to index.html?",
      ]);
      const [releaseStep, step] = sample["steps"] as Array<Record<string, unknown>>;
      expect(releaseStep!["comments"]).toEqual({});
      expect(step!["step"]).toBe("mid-turn");
      expect(step!["approved"]).toEqual(["Do you want to proceed?"]);
      expect(Number(step!["seconds"])).toBeGreaterThanOrEqual(5.9);
      const reading = (step!["comments"] as Record<string, Record<string, unknown>>)[
        "mid-turn"
      ]!;
      expect(reading["approved"]).toEqual(["Do you want to proceed?"]);
      const ms = reading["milestones"] as Record<string, { elapsed_s: number }>;
      expect(ms["opened"]!.elapsed_s).toBe(1);
      expect(ms["answered"]!.elapsed_s).toBe(9);
      if (endKind === "browser") {
        const sinceSend = reading["sinceSendMs"] as Record<string, unknown>;
        expect(sinceSend["responseVisible"]).toBe(9500);
        expect(reading["responseShownBy"]).toBe("row");
        expect(sinceSend["responseMessageVisible"]).toBe(9520);
        expect(shownCalls).toEqual(["r1", "r1"]);
      } else {
        expect("sinceSendMs" in reading).toBe(false);
        expect(shownCalls).toEqual([]);
      }
      const phases = (reading["reply"] as { phases: Array<Record<string, unknown>> })
        .phases;
      expect(phases.map((p) => p["phase"])).toEqual([
        "delivery",
        "model",
        "tool",
        "model",
      ]);
      expect(phases[0]).toEqual({ phase: "delivery", startMs: 0, ms: 1000 });
      expect(terminal.approved).toEqual([]);

      const prompted = {
        ...sample,
        target: "claude-code",
        version: "old",
      } as unknown as JourneySample;
      const later = {
        ...sample,
        target: "claude-code",
        comment: { ...(sample["comment"] as Record<string, unknown>), approved: [] },
      } as unknown as JourneySample;
      const rows = chartRows([
        prompted,
        later,
        { ...later, comment: sample["comment"] as JourneySample["comment"] },
      ]);
      const over = endKind === "http" ? " over HTTP" : "";
      expect(new Set(rows.map((r) => r.row))).toEqual(
        new Set([
          `Claude Code${over} at v`,
          `Claude Code${over} after a permission prompt at v`,
        ]),
      );
    },
  );

  it("keeps line fork records on comments and formats timing summaries", async () => {
    const dir = makeTempDir();
    const events = [
      { kind: "comment", id: "c1", author: "user", attention: true, ts: at(0) },
      {
        kind: "pickup",
        author: "page",
        id: "p1",
        phase: "opened",
        events: ["c1"],
        ts: at(2),
      },
      {
        kind: "reply",
        author: "agent",
        id: "r1",
        parent: "c1",
        responds: "c1",
        text: "Served.",
        session: "s",
        ts: at(4),
      },
      { kind: "comment", id: "c2", author: "user", attention: true, ts: at(10) },
      {
        kind: "pickup",
        author: "page",
        id: "p2",
        phase: "opened",
        events: ["c2"],
        ts: at(20),
      },
      {
        kind: "reply",
        author: "agent",
        id: "r2",
        parent: "c2",
        responds: "c2",
        text: "Renamed.",
        session: "s",
        ts: at(30),
      },
    ];
    const usage = {
      input_tokens: 12,
      output_tokens: 80,
      cache_read_input_tokens: 9000,
    };
    const forks = [
      {
        ts: at(4),
        source: "cli",
        type: "fork_outcome",
        thread: "c1",
        inputs: ["c1"],
        outcome: "posted",
        text: "Looking at how it is served.",
        line: "w1",
        elapsedMs: 3200.0,
        usage,
      },
      {
        ts: at(12),
        source: "cli",
        type: "fork_outcome",
        thread: "c2",
        inputs: ["c2"],
        outcome: "dropped",
        why: "the agent spoke in the thread, or a turn joined its round, first",
        text: "Renaming it.",
        elapsedMs: 2100.0,
      },
    ];
    const pageDir = loggedPage(path.join(dir, "page"), events);
    writeJsonl(path.join(pageDir, "observations.jsonl"), forks);
    const terminal: TerminalView = {
      session: "s",
      approved: [],
      records: Effect.succeed([]),
    };

    const [t1, t2, sample] = await runEffect(
      Effect.gen(function* () {
        const end = makeHttpEnd("http://127.0.0.1:1/?t=t", pageDir, () => Effect.void);
        const user = new User(end, "v", pageDir, terminal);
        for (const [name, comment] of [
          ["mid-turn", "c1"],
          ["ending", "c2"],
        ] as const) {
          const p = new AgentProfile();
          p.eventIds.push(comment);
          user.ids[name] = comment;
          user.profiles[name] = p;
          user.sent.push(name);
        }
        const firstTiming = yield* user.timing("mid-turn");
        const secondTiming = yield* user.timing("ending");
        yield* user.passed("forks", (yield* Clock.currentTimeMillis) / 1000);
        return [firstTiming, secondTiming, yield* user.sample()] as const;
      }),
    );

    expect(t1).toBe(
      "`mid-turn` picked up after 2.0 s, answered after 4.0 s; a fork's posted " +
        'after 3200 ms on 12 in, 80 out, 9000 cache read tokens: "Looking at how it is served."',
    );
    expect(t2).toBe(
      "`ending` picked up after 10.0 s, answered after 20.0 s; a fork's dropped " +
        "after 2100 ms: the agent spoke in the thread, or a turn joined its round, " +
        'first: "Renaming it."',
    );
    const step = (sample["steps"] as Array<Record<string, unknown>>)[0]!;
    const comments = step["comments"] as Record<string, Record<string, unknown>>;
    expect(comments["mid-turn"]!["fork"]).toEqual({
      outcome: "posted",
      elapsedMs: 3200.0,
      usage,
    });
    expect(comments["ending"]!["fork"]).toEqual({
      outcome: "dropped",
      why: "the agent spoke in the thread, or a turn joined its round, first",
      elapsedMs: 2100.0,
    });
  });

  it("charts each target's latest version from kept samples and tabulates replies", () => {
    const state = makeTempDir();
    const mkSample = (
      target: string,
      version: string,
      titled: number,
      pickedUp: number,
      progress: number | null,
      replied: number,
      extra: Record<string, unknown> = {},
    ): JourneySample => ({
      target,
      version,
      ...extra,
      comment: {
        milestones: Object.fromEntries(
          [
            ["opened", pickedUp],
            ["titled", titled],
            ["progress", progress],
            ["activated", replied - 500],
            ["answered", replied],
          ]
            .filter(([, ms]) => ms !== null)
            .map(([k, ms]) => [k, { elapsed_s: Number(ms) / 1000 }]),
        ),
      },
    });
    const oldV = "a".repeat(40);
    const newV = `${"b".repeat(40)}+working-tree`;
    const samples: Array<JourneySample> = [
      mkSample("claude-code", oldV, 1800, 7000, null, 17500),
      mkSample("codex", oldV, 4700, 200, null, 69600),
      mkSample("claude-code", newV, 1300, 7000, 6900, 18600),
      mkSample("codex", oldV, 4600, 300, null, 102900),
      mkSample("claude-code", oldV, 1300, 7000, 6900, 15000, { userEnd: "http" }),
      mkSample("website-adapter", oldV, 900, 300, null, 30000),
      mkSample("website-adapter", newV, 800, 300, null, 25000),
    ];
    const unread = {
      target: "pi",
      version: newV,
      comment: { sinceAdmissionMs: { replied: 9000 } },
    } as unknown as JourneySample;

    const keptPath = path.join(state, "leaf", "journey.jsonl");
    writeJsonl(keptPath, [...samples, unread] as unknown as ReadonlyArray<
      Record<string, unknown>
    >);

    const res = runCli(["chart"], { XDG_STATE_HOME: state });
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout.startsWith('<lf-chart id="journey-signs"')).toBe(true);
    const rows = chartRows([...samples, unread]);
    expect(new Set(rows.map((r) => r.row))).toEqual(
      new Set([
        "Claude Code at bbbbbbbb+working-tree",
        "Claude Code over HTTP at aaaaaaaa",
        "Codex at aaaaaaaa",
        "website-adapter at bbbbbbbb+working-tree",
      ]),
    );
    expect(
      rows
        .filter((r) => r.sign === "reply")
        .map((r) => r.s)
        .sort((a, b) => a - b),
    ).toEqual([15.0, 18.6, 25.0, 69.6, 102.9]);
    expect(rows.filter((r) => r.sign === "progress").map((r) => r.row)).toEqual([
      "Claude Code at bbbbbbbb+working-tree",
      "Claude Code over HTTP at aaaaaaaa",
    ]);
    expect(res.stdout).toContain(JSON.stringify(rows));
    expect(chartMarkup(rows)).toContain("ariaLabel:");

    // Reply breakdown table.
    const withReply: JourneySample = {
      target: "claude-code",
      version: newV,
      case: "waiting",
      userEnd: "http",
      comment: {
        milestones: { answered: { elapsed_s: 10 } },
        reply: {
          wholeMs: 10_000,
          leafMs: 1000,
          busyMs: 0,
          deliveryMs: 500,
          leafCommandsMs: 300,
          leafHooksMs: 200,
          harnessMs: 100,
          modelMs: 8500,
          waitMs: 2000,
          generationMs: 6500,
          otherToolsMs: 400,
          idleMs: 0,
          outputTokens: 120,
          modelCalls: [{ ms: 8500, calls: [] }],
        },
      },
    };
    const md = replyTable([withReply]);
    expect(md).toContain("Claude Code over HTTP, waiting");
    expect(md).toContain("**10.0** (10.0)");
    expect(md).toContain("120");

    // Empty milestones file errors cleanly.
    writeJsonl(keptPath, [unread as unknown as Record<string, unknown>]);
    const empty = runCli(["chart"], { XDG_STATE_HOME: state });
    expect(empty.status).not.toBe(0);
    expect(empty.stdout + empty.stderr).toContain("holds no sample with milestones");

    // --since without timezone fails cleanly.
    const badSince = runCli(["chart", "--since", "2026-10-20T18:10"], {
      XDG_STATE_HOME: state,
    });
    expect(badSince.status).not.toBe(0);
    expect(badSince.stdout + badSince.stderr).toContain("timezone");
  });
});

describe("journey run target wiring", () => {
  it("starts no browser for a harness target over HTTP, launches one with --browser, closes end, and appends samples", async () => {
    const dir = makeTempDir();
    const samplesFile = path.join(dir, "journey.jsonl");
    const launched: Array<boolean> = [];
    const entered: Array<Playwright.Browser | null> = [];
    const closed: Array<boolean> = [];
    const fakeBrowser = { fake: true } as unknown as Playwright.Browser;

    const makeDeps = () => ({
      headlessShell: Effect.sync(() => {
        launched.push(true);
        return fakeBrowser;
      }),
      samplesPath: () => Effect.succeed(samplesFile),
      targetSession: (browser: Playwright.Browser | null, target: string) => {
        entered.push(browser);
        const end = {
          name: (browser === null ? "http" : "browser") as "http" | "browser",
          url: "u",
          pause: () => Effect.void,
          state: Effect.succeed({}),
          events: Effect.succeed([]),
          source: () => Effect.succeed(""),
          names: () => Effect.succeed(true),
          ask: () => Effect.succeed({}),
          opening: Effect.succeed({}),
          closing: () => Effect.succeed({}),
          write: () => Effect.fail(new Error("unused") as never),
          wait: () => Effect.void,
          timings: () => Effect.succeed({}),
          reading: () => Effect.succeed({}),
          close: Effect.sync(() => {
            closed.push(true);
          }),
        };
        return Effect.succeed([
          new User(end, "v"),
          { target },
          () => Effect.void,
        ] as const);
      },
    });

    const httpSample = await runEffect(
      executeJourneyRun(
        {
          target: "claude-code",
          release: null,
          sandbox: false,
          case: "waiting",
          browser: null,
        },
        makeDeps(),
      ),
    );
    expect(httpSample["userEnd"]).toBe("http");
    expect(launched).toEqual([]);
    expect(entered).toEqual([null]);

    const browserSample = await runEffect(
      executeJourneyRun(
        {
          target: "claude-code",
          release: null,
          sandbox: false,
          case: "waiting",
          browser: true,
        },
        makeDeps(),
      ),
    );
    expect(browserSample["userEnd"]).toBe("browser");
    expect(launched).toEqual([true]);
    expect(entered).toEqual([null, fakeBrowser]);
    expect(closed).toEqual([true, true]);
    const kept = fs
      .readFileSync(samplesFile, "utf8")
      .trim()
      .split("\n")
      .map((l) => (JSON.parse(l) as Record<string, unknown>)["userEnd"]);
    expect(kept).toEqual(["http", "browser"]);
  });
});

describe("Claude Code, Pi, and reply-phase readers", () => {
  it("extracts the last permission question from a tmux screen", () => {
    const prompt =
      "\n Bash command\n\n Do you want to proceed?\n ❯ 1. Yes\n Esc to cancel\n";
    for (const q of [
      "Do you want to proceed?",
      "Do you want to make this edit to index.html?",
      "Do you want to create notes.md?",
    ]) {
      const screen =
        "⏺ I can make the change.\n  Do you want to rename it too?\n" +
        prompt.replace("Do you want to proceed?", q);
      expect(asked(screen)).toBe(q);
    }
  });

  it("finds a running command only among a pane's own descendants", async () => {
    const marker = `leaf_journey_proc_${process.pid}_${Math.random().toString(36).slice(2)}`;
    const pane = spawn("sh", ["-c", `sh -c 'sleep 10; : ${marker}'; true`], {
      stdio: "ignore",
    });
    const neighbour = spawn("sh", ["-c", "sh -c 'sleep 10; :'; true"], {
      stdio: "ignore",
    });
    try {
      let found = false;
      const deadline = performance.now() + 5000;
      while (!found && performance.now() < deadline) {
        found = await runEffect(runs(pane.pid!, marker));
        if (!found) await Bun.sleep(100);
      }
      expect(found).toBe(true);
      expect(await runEffect(runs(neighbour.pid!, marker))).toBe(false);
    } finally {
      pane.kill("SIGKILL");
      neighbour.kill("SIGKILL");
    }
  });

  it("parses Claude Code transcripts tolerating partial UTF-8 trailing lines and U+2028", () => {
    const home = makeTempDir();
    const session = "6f1c";
    const file = path.join(
      home,
      ".claude",
      "projects",
      "-private-work",
      `${session}.jsonl`,
    );
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const lines = [
      {
        type: "user",
        timestamp: at(1),
        turnPosition: { promptIndex: 1, turnIndex: 1 },
        message: { content: "Serve\u2028it." },
      },
      { type: "attachment", timestamp: at(1.5), attachment: {} },
      {
        type: "assistant",
        timestamp: at(2),
        message: {
          id: "m1",
          content: [{ type: "tool_use", id: "b", name: "Bash", input: {} }],
          usage: { output_tokens: 120 },
        },
      },
      { type: "system", timestamp: at(2.5), subtype: "stop_hook_summary" },
      { type: "system", timestamp: at(3), subtype: "turn_duration" },
      {
        type: "user",
        timestamp: at(4),
        isCompactSummary: true,
        turnPosition: { promptIndex: 1, turnIndex: 1 },
        message: { content: "Summary." },
      },
    ];
    const partial = Buffer.from('{"type": "assistant", "text": "é');
    fs.writeFileSync(
      file,
      Buffer.concat([
        Buffer.from(lines.map((l) => `${JSON.stringify(l)}\n`).join("")),
        partial.subarray(0, partial.length - 1),
      ]),
    );
    expect(claudeCodeRecords(nativeRecords(home, session))).toEqual([
      { type: "turn_start", received_at: at(1) },
      {
        type: "user",
        message: { content: [{ type: "text", text: "Serve\u2028it." }] },
        received_at: at(1),
      },
      {
        type: "assistant",
        message: { content: [{ type: "tool_use", id: "b", name: "Bash", input: {} }] },
        received_at: at(2),
      },
      { type: "model_response", received_at: at(2), outputTokens: 120 },
      { type: "turn_end", received_at: at(3) },
      {
        type: "user",
        message: { content: [{ type: "text", text: "Summary." }] },
        received_at: at(4),
      },
    ]);
  });

  it("reads Claude Code session registry rewrites immediately with no cache", async () => {
    const configDir = makeTempDir();
    const sessionsDir = path.join(configDir, "sessions");
    fs.mkdirSync(sessionsDir, { recursive: true });
    const file = path.join(sessionsDir, `${process.pid}.json`);
    const write = (status: string, updatedAt: number) =>
      fs.writeFileSync(
        file,
        JSON.stringify({
          pid: process.pid,
          sessionId: "s",
          status,
          statusUpdatedAt: updatedAt,
        }),
      );
    write("idle", 1);
    expect(await runEffect(readClaudeCodeState(configDir, "s"))).toBe("idle");
    write("busy", 2);
    expect(await runEffect(readClaudeCodeState(configDir, "s"))).toBe("busy");
    write("waiting", 3);
    expect(await runEffect(readClaudeCodeState(configDir, "s"))).toBe("terminal");
  });

  it("detects Stop hook deliveries (inline and pointer) and turn-end after delivery", () => {
    const delivery = {
      id: "0123456789abcdef",
      batches: [{ page: "p", events: [{ kind: "resolve", id: "f4a21046" }] }],
    };
    const hook = (event: string, content: string) => ({
      type: "attachment",
      attachment: {
        type: "hook_additional_context",
        hookEvent: event,
        content: [content],
      },
    });
    for (const handOver of [inlineContext, pointerContext]) {
      const quiet = [
        hook("Stop", `${ATTENTION_OPENING}\n- reply to f4a21046`),
        hook("UserPromptSubmit", handOver(delivery)),
      ];
      expect(stopContinued(quiet)).toBe(false);
      expect(stopContinued([...quiet, hook("Stop", handOver(delivery))])).toBe(true);
    }

    const records: Array<Record<string, unknown>> = [
      { type: "system", subtype: "turn_duration" },
      { type: "user", message: { content: "<task-notification>" } },
      hook("UserPromptSubmit", inlineContext(delivery)),
    ];
    expect(deliveryEnded(records, "f4a21046")).toBe(false);
    records.push({ type: "system", subtype: "turn_duration" });
    expect(deliveryEnded(records, "f4a21046")).toBe(true);
    expect(deliveryEnded(records, "a-comment-never-sent")).toBe(false);
  });

  it("splits turns, busy waits, pickup causes, debug logs, and Pi RPC events", () => {
    const rec = (seconds: number, type: string, part: ContentPart): PhaseRecord => ({
      type,
      message: { content: [part] },
      received_at: at(seconds),
    });
    const midCall = [
      rec(1, "assistant", {
        type: "tool_use",
        id: "s",
        name: "Bash",
        input: { command: "sleep 4" },
      }),
      rec(5, "user", { type: "tool_result", tool_use_id: "s" }),
    ];
    expect(replyBreakdown(midCall, [], at(0), at(3), at(6)).phases).toEqual([
      { phase: "delivery", startMs: 0, ms: 3000 },
      { phase: "tool", startMs: 3000, ms: 2000, calls: ["sleep 4"] },
      { phase: "model", startMs: 5000, ms: 1000 },
    ]);

    // Working reply breakdown + pointer ack + idle gap + interrupted call.
    const use = (s: number, id: string, cmd: string) =>
      rec(
        s,
        "assistant",
        cmd === "Edit"
          ? { type: "tool_use", id, name: "Edit", input: {} }
          : { type: "tool_use", id, name: "Bash", input: { command: cmd } },
      );
    const result = (s: number, id: string) =>
      rec(s, "user", { type: "tool_result", tool_use_id: id });
    const responded = (s: number, outputTokens?: number): PhaseRecord => ({
      type: "model_response",
      received_at: at(s),
      ...(outputTokens !== undefined ? { outputTokens } : {}),
    });

    const workingRecords: ReadonlyArray<PhaseRecord> = [
      { type: "turn_start", received_at: at(0.2) },
      use(0.5, "s", "sleep 4"),
      result(5, "s"),
      use(7, "a", "cd /tmp && leaf task start . c1"),
      use(7, "b", "cat index.html"),
      responded(7),
      result(7.4, "a"),
      result(7.5, "b"),
      use(9, "c", "Edit"),
      result(9.1, "c"),
      use(9.3, "d", "/x/bin/leaf page check ."),
      responded(9.35),
      result(10, "d"),
      responded(12),
      use(12, "e", "leaf thread reply c1"),
    ];
    const commands = [
      { started: at(0), ts: at(20) },
      { started: at(2), ts: at(4) },
      { started: at(7), ts: at(7.4) },
      { started: at(7.1), ts: at(7.3) },
      { started: at(9.3), ts: at(10) },
      { started: at(12), ts: at(12.8) },
    ];
    const reply = replyBreakdown(workingRecords, commands, at(1), at(5.2), at(12.5))!;
    const { phases: _phases, ...parts } = reply;
    expect(parts).toEqual({
      wholeMs: 11500,
      leafMs: 1800,
      busyMs: 4000,
      deliveryMs: 200,
      leafCommandsMs: 1600,
      leafHooksMs: 0,
      harnessMs: 0,
      modelMs: 5500,
      waitMs: 0,
      generationMs: 0,
      otherToolsMs: 200,
      idleMs: 0,
      outputTokens: null,
      modelCalls: [
        { ms: 1800, calls: ["leaf task start . c1", "cat index.html"] },
        { ms: 1700, calls: ["Edit", "/x/bin/leaf page check ."] },
        { ms: 2000, calls: ["leaf thread reply c1"] },
      ],
    });

    // Pickup wait causes.
    const native = (s: number, origin: string, text: string) => ({
      type: "user",
      timestamp: at(s),
      turnPosition: { promptIndex: 1, turnIndex: 1 },
      turnOrigin: origin,
      message: { content: text },
    });
    const waitRecs = claudeCodeRecords([
      native(0, "human", "Serve the page."),
      {
        type: "assistant",
        timestamp: at(1),
        message: {
          content: [
            {
              type: "tool_use",
              id: "t",
              name: "Bash",
              input: { command: "pnpm test" },
            },
          ],
        },
      },
      {
        type: "user",
        timestamp: at(9),
        message: { content: [{ type: "tool_result", tool_use_id: "t" }] },
      },
      { type: "system", subtype: "turn_duration", timestamp: at(10) },
      native(12, "task_notification", `<summary>${LEAF_WAKE}</summary>`),
      { type: "system", subtype: "turn_duration", timestamp: at(14) },
      native(20, "task_notification", "<summary>Agent done</summary>"),
      { type: "system", subtype: "turn_duration", timestamp: at(22) },
      native(30, "human", "check the leaf"),
      { type: "system", subtype: "turn_duration", timestamp: at(32) },
      native(40, "human", `${NUDGE_OPENING}page has new input`),
    ]);
    expect(pickupWait(waitRecs, at(2), at(9.2))).toEqual({
      ms: 7200,
      missedTurns: 0,
      cause: "working",
      calls: ["pnpm test"],
    });
    expect(pickupWait(waitRecs, at(11), at(12.3)).cause).toBe("woken");
    const prompted = pickupWait(waitRecs, at(15), at(30.5));
    expect([prompted.cause, prompted.missedTurns]).toEqual(["prompted", 1]);
    expect(pickupWait(waitRecs.slice(2), at(0.5), at(12.3)).cause).toBe("started");
    expect(pickupWait(waitRecs, at(33), at(40.4)).cause).toBe("nudged");

    // Debug log attribution adds up to wholeMs.
    const dbg = [
      `${at(0.6)} [DEBUG] [API REQUEST] /v1/messages x=1 source=repl_main_thread`,
      `${at(1.6)} [DEBUG] [API:timing] first byte after 1000ms`,
      `${at(4.2)} [DEBUG] Hooks: PreToolUse:Bash ["/x/bin/leaf" hook] (plugin leaf@inline) finished with status 0 (150ms)`,
      `${at(4.75)} [DEBUG] Hooks: PostToolBatch ["/x/bin/leaf" hook] (plugin leaf@inline) finished with status 0 (200ms)`,
      `${at(4.75)} [DEBUG] Hooks: PostToolBatch ["/x/bin/other"] (plugin other@inline) finished with status 0 (300ms)`,
      `${at(4.7)} [DEBUG] [API REQUEST] /v1/messages x=1 source=prompt_suggestion`,
      `${at(4.8)} [DEBUG] [API REQUEST] /v1/messages x=1 source=repl_main_thread`,
      `${at(5.5)} [DEBUG] [API:timing] first byte after 800ms`,
      `${at(7.3)} [DEBUG] Hooks: PostToolBatch ["/x/bin/leaf" hook] (plugin leaf@inline) finished with status 0 (200ms)`,
      `${at(7.3)} [DEBUG] [API REQUEST] /v1/messages x=1 source=repl_main_thread`,
      `${at(8.3)} [DEBUG] [API:timing] first byte after 1000ms`,
    ].join("\n");
    const dbgRecs: ReadonlyArray<PhaseRecord> = [
      { type: "turn_start", received_at: at(0.5) },
      use(4, "a", "leaf thread reply c1 --ephemeral"),
      responded(4, 200),
      result(4.5, "a"),
      use(7, "b", "Edit"),
      responded(7, 300),
      result(7.05, "b"),
      use(10, "c", "leaf thread reply c1 --done"),
      responded(10, 150),
      ...claudeCodeDebugRecords(dbg),
    ].sort((a, b) => a.received_at.localeCompare(b.received_at));
    const dbgReply = replyBreakdown(
      dbgRecs,
      [
        { started: at(4.2), ts: at(4.5) },
        { started: at(10), ts: at(10.4) },
      ],
      at(0),
      at(0.5),
      at(10.3),
    )!;
    expect(dbgReply.outputTokens).toBe(650);
    const unsplit = dbgReply.modelMs - dbgReply.waitMs - dbgReply.generationMs;
    expect(unsplit).toBe(2200);
    expect(dbgReply.wholeMs).toBe(
      unsplit +
        dbgReply.deliveryMs +
        dbgReply.leafCommandsMs +
        dbgReply.leafHooksMs +
        dbgReply.harnessMs +
        dbgReply.waitMs +
        dbgReply.generationMs +
        dbgReply.otherToolsMs,
    );

    // Pi RPC events -> replyBreakdown phases & model calls.
    const pi = new PiEventFold();
    const assistant = { role: "assistant", usage: { output: 90 } };
    for (const [sec, ev] of [
      [3, { type: "agent_start" }],
      [3, { type: "message_start", message: { role: "user" } }],
      [4, { type: "message_start", message: assistant }],
      [4, { type: "message_end", message: assistant }],
      [
        5,
        {
          type: "tool_execution_start",
          toolCallId: "s",
          toolName: "bash",
          args: { command: "sleep 1" },
        },
      ],
      [6, { type: "tool_execution_end", toolCallId: "s" }],
      [7, { type: "turn_end" }],
      [7, { type: "leaf_watch_closed", code: 0 }],
      [8, { type: "agent_settled" }],
    ] as const) {
      pi.hear(ev, at(sec));
    }
    expect(pi.commands).toEqual(["sleep 1"]);
    expect(pi.runningCommands.size).toBe(0);
    expect([pi.closedWatches, !pi.running]).toEqual([1, true]);
    expect(pi.trace.map((r) => r.type)).toEqual([
      "turn_start",
      "first_output",
      "assistant",
      "user",
      "model_response",
      "turn_end",
    ]);
    const piBreakdown = replyBreakdown(pi.trace, [], at(0), at(2), at(9))!;
    expect(piBreakdown.phases).toEqual([
      { phase: "delivery", startMs: 0, ms: 2000 },
      { phase: "model", startMs: 2000, ms: 3000 },
      { phase: "tool", startMs: 5000, ms: 1000, calls: ["sleep 1"] },
      { phase: "model", startMs: 6000, ms: 2000 },
      { phase: "idle", startMs: 8000, ms: 1000 },
    ]);
    expect(piBreakdown.modelCalls).toEqual([
      {
        ms: 3000,
        waitMs: 2000,
        generationMs: 1000,
        outputTokens: 90,
        calls: ["sleep 1"],
      },
      { ms: 2000, calls: [] },
    ]);
  });
});

describe("isolation cleanup and environment hygiene", () => {
  it("ignores `-e HOME=<root>` tmux argv flags while matching real env vars", () => {
    const root = makeTempDir("leaf-ps-parse-");
    const home = path.join(root, "home");
    const state = path.join(root, "state");
    const other = makeTempDir("leaf-ps-other-");
    const psOut = [
      ` 1001 tmux new-session -d -s leaf-journey -e HOME=${home} -e XDG_STATE_HOME=${state} bash ${root}/claude.sh PATH=/usr/bin HOME=${other}`,
      ` 1002 /usr/local/bin/bun -e console.log(1) PATH=/usr/bin HOME=${home}`,
      ` 1003 /usr/local/bin/leaf server run PATH=/usr/bin XDG_STATE_HOME=${state} HOME=${other}`,
      ` 1004 /usr/local/bin/bun -e console.log(2) PATH=/usr/bin HOME=${other}`,
    ].join("\n");
    expect(leftRunningPidsFromPs(psOut, root, 9999)).toEqual([
      { pid: 1002, name: "bun" },
      { pid: 1003, name: "leaf" },
    ]);
  });

  it("finds and stops only processes whose HOME lies under the isolated root", async () => {
    const root = makeTempDir("leaf-stop-root-");
    const insideHome = path.join(root, "home");
    const outsideHome = makeTempDir("leaf-stop-other-");
    fs.mkdirSync(insideHome, { recursive: true });
    // Spawn Bun (non-SIP on macOS, matching claude/codex/pi/leaf) so `ps axeww` exposes HOME.
    const inside = spawn(process.execPath, ["-e", "await Bun.sleep(30_000)"], {
      env: { ...process.env, HOME: insideHome },
      stdio: "ignore",
    });
    const outside = spawn(process.execPath, ["-e", "await Bun.sleep(30_000)"], {
      env: { ...process.env, HOME: outsideHome },
      stdio: "ignore",
    });
    const isAlive = (pid: number): boolean => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    try {
      await Bun.sleep(200);
      expect(isAlive(inside.pid!)).toBe(true);
      expect(isAlive(outside.pid!)).toBe(true);
      const stopped = await runEffect(stopLeftRunning(root));
      expect(stopped.some((entry) => entry.includes(`pid ${inside.pid}`))).toBe(true);
      expect(stopped.some((entry) => entry.includes(`pid ${outside.pid}`))).toBe(false);
      expect(isAlive(inside.pid!)).toBe(false);
      expect(isAlive(outside.pid!)).toBe(true);
    } finally {
      inside.kill("SIGKILL");
      outside.kill("SIGKILL");
    }
  });

  it("isolates privateAppServer from parent harness identity env vars when extendEnv is false", async () => {
    const dir = makeTempDir("leaf-app-server-env-");
    const homeDir = path.join(dir, "home");
    const envOut = path.join(dir, "child-env.json");
    const stubPath = path.join(dir, "fake-codex");
    fs.mkdirSync(homeDir, { recursive: true });
    fs.writeFileSync(
      stubPath,
      `#!/usr/bin/env sh
exec "${process.execPath}" -e '
  const fs = require("node:fs");
  const idx = process.argv.indexOf("--listen");
  const sock = process.argv[idx + 1].replace(/^unix:\\/\\//, "");
  fs.writeFileSync(${JSON.stringify(envOut)}, JSON.stringify(process.env));
  const server = Bun.listen({ unix: sock, socket: { data() {} } });
  setTimeout(() => { server.stop(); process.exit(0); }, 5000);
' "$@"
`,
      { mode: 0o700 },
    );

    vi.stubEnv("CLAUDE_CODE_SESSION_ID", "parent-session-should-not-leak");
    vi.stubEnv("CLAUDE_PID", "99999");
    vi.stubEnv("CLAUDE_CODE_MESSAGING_TOKEN", "secret-token-should-not-leak");

    const pinned = cleanEnv({ HOME: homeDir }, { base: { PATH: "/usr/bin:/bin" } });
    expect(pinned[BROWSER_EXECUTABLE_VAR]).toContain("headless");

    const cleaned = cleanEnv({ HOME: homeDir });
    await runEffect(
      Effect.scoped(
        privateAppServer(stubPath, {
          cwd: dir,
          env: cleaned,
          extendEnv: false,
          startTimeout: "10 seconds",
        }),
      ),
    );
    const childEnv = JSON.parse(fs.readFileSync(envOut, "utf8")) as Record<
      string,
      string | undefined
    >;
    expect(childEnv["HOME"]).toBe(homeDir);
    expect(childEnv["CLAUDE_CODE_SESSION_ID"]).toBeUndefined();
    expect(childEnv["CLAUDE_PID"]).toBeUndefined();
    expect(childEnv["CLAUDE_CODE_MESSAGING_TOKEN"]).toBeUndefined();
  });

  it("reports a JSON-formatted held adapter lease as live", async () => {
    const state = makeTempDir("leaf-adapter-lease-");
    const sessionId = "codex-json-lease-test";
    const leasePath = path.join(
      state,
      "leaf",
      "sessions",
      `${sessionKey(sessionId)}.adapter`,
    );
    fs.mkdirSync(path.dirname(leasePath), { recursive: true });
    await runEffect(
      Effect.scoped(
        Effect.gen(function* () {
          const leaf = yield* makeLeafState({ XDG_STATE_HOME: state });
          expect(yield* leaf.adapterIsLive(sessionId)).toBe(false);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const locks = yield* FileLock;
              yield* locks.supersede(
                leasePath,
                JSON.stringify({ pid: process.pid, host: "127.0.0.1" }),
              );
              expect(yield* leaf.adapterIsLive(sessionId)).toBe(true);
            }).pipe(Effect.provide(FileLock.layer)),
          );
          expect(yield* leaf.adapterIsLive(sessionId)).toBe(false);
        }),
      ),
    );
  });

  it("reads Antigravity idle and listening from page state", async () => {
    const dir = makeTempDir("leaf-agy-state-");
    const state = path.join(dir, "state");
    const pageDir = path.join(dir, "page");
    await runEffect(prepareReviewPage(REPO_ROOT, state, pageDir));
    const stubExe = path.join(dir, "agentapi");
    fs.writeFileSync(stubExe, "#!/bin/sh\nexit 0\n", { mode: 0o755 });

    const sessionId = "agy-journey-state-test";
    const stateFile = path.join(
      state,
      "leaf",
      "sessions",
      `${sessionKey(sessionId)}.state@1.json`,
    );
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(
      stateFile,
      JSON.stringify({
        format: "leaf-session-state/1",
        antigravityEndpoint: {
          address: "127.0.0.1:1",
          token: "",
          pid: process.pid,
          exe: stubExe,
        },
      }),
    );

    const agyEnv = cleanEnv({
      XDG_STATE_HOME: state,
      ANTIGRAVITY_CONVERSATION_ID: sessionId,
      ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:1",
      ANTIGRAVITY_CSRF_TOKEN: "",
      ANTIGRAVITY_AGENTAPI_EXE: stubExe,
    });
    await runEffect(
      Effect.scoped(
        Effect.gen(function* () {
          yield* runLeaf(REPO_ROOT, state, ["page", "claim", pageDir], {
            env: agyEnv,
            check: true,
          });
          yield* runLeaf(REPO_ROOT, state, ["hook", "--harness", "antigravity"], {
            env: agyEnv,
            input: JSON.stringify({
              hookEventName: "PreInvocation",
              conversationId: sessionId,
              invocationNum: 0,
            }),
            check: true,
          });
          const leaf = yield* makeLeafState(agyEnv);
          const agy = new Antigravity(leaf, pageDir, {} as never);
          agy.session = sessionId;

          expect(yield* agy.idle()).toBe(false);
          expect(yield* agy.listening()).toBe(false);

          yield* runLeaf(REPO_ROOT, state, ["hook", "--harness", "antigravity"], {
            env: agyEnv,
            input: JSON.stringify({
              hookEventName: "Stop",
              conversationId: sessionId,
            }),
            check: true,
          });
          const sessionsEntries = fs.readdirSync(path.join(state, "leaf", "sessions"));
          expect(sessionsEntries.some((f) => f.endsWith(".antigravity"))).toBe(false);
          expect(yield* agy.idle()).toBe(true);
          expect(yield* agy.listening()).toBe(true);

          fs.unlinkSync(stateFile);
          expect(yield* agy.listening()).toBe(false);
        }),
      ),
    );
  });

  it("preloads http_transport.cjs via BUN_OPTIONS and emits Playwright socket diagnostics without secrets", () => {
    const transport = path.join(REPO_ROOT, "dev", "leaf_dev", "http_transport.cjs");
    const helpRes = runCli(["--help"], { BUN_OPTIONS: `--preload=${transport}` });
    expect(helpRes.status, helpRes.stderr).toBe(0);
    const enabledLines = helpRes.stderr
      .split("\n")
      .filter((l) => l.startsWith('{"component":"leaf-http-transport"'))
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(enabledLines.some((r) => r["event"] === "enabled")).toBe(true);

    // Exercise BUN_OPTIONS=--preload + Playwright APIRequestContext against a
    // loopback HTTP server with socket reuse, a single ECONNRESET retry, cf-ray,
    // and secret headers/query/cookies.
    const probe = spawnSync(
      process.execPath,
      [
        "--no-install",
        "--no-env-file",
        "--config=/dev/null",
        `--tsconfig-override=${path.join(REPO_ROOT, "dev", "tsconfig.json")}`,
        "-e",
        `
import * as http from "node:http";
import * as pw from "playwright";

let stateAttempts = 0;
const server = http.createServer((req, res) => {
  if (req.url === "/state") {
    stateAttempts += 1;
    if (stateAttempts === 1) {
      req.socket.resetAndDestroy();
      return;
    }
  }
  res.writeHead(200, {
    "content-type": "application/json",
    "cf-ray": "a5154cdb1f254a77-LHR",
    "set-cookie": "credential=secret-response-cookie",
  });
  res.end(JSON.stringify({ revision: "current" }));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const api = await pw.request.newContext();
const origin = "http://127.0.0.1:" + port;
const headers = { Authorization: "Bearer secret-auth", Cookie: "secret-cookie" };
await api.get(origin + "/secret-path?token=secret-query", { headers });
await api.get(origin + "/secret-path?token=secret-query", { headers });
const retried = await api.get(origin + "/state", { headers, maxRetries: 1 });
console.log(JSON.stringify({ port, status: retried.status(), stateAttempts }));
await api.dispose();
server.close();
`,
      ],
      {
        cwd: REPO_ROOT,
        encoding: "utf8",
        env: { ...process.env, BUN_OPTIONS: `--preload=${transport}` },
      },
    );
    expect(probe.status, probe.stderr).toBe(0);
    const meta = JSON.parse(probe.stdout.trim()) as {
      readonly port: number;
      readonly status: number;
      readonly stateAttempts: number;
    };
    expect(meta.status).toBe(200);
    expect(meta.stateAttempts).toBe(2);
    expect(probe.stderr).not.toContain("secret-");
    const records = probe.stderr
      .split("\n")
      .filter((l) => l.startsWith('{"component":"leaf-http-transport"'))
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(records.some((r) => r["event"] === "enabled")).toBe(true);
    expect(
      records.some((r) => r["event"] === "connect" && r["remotePort"] === meta.port),
    ).toBe(true);
    const responses = records.filter((r) => r["event"] === "response");
    expect(responses).toHaveLength(3);
    expect(responses[1]!["socket"]).toBe(responses[0]!["socket"]);
    expect(responses[1]!["reused"]).toBe(true);
    expect(responses[1]!["ray"]).toBe("a5154cdb1f254a77-LHR");
    expect(
      records.filter(
        (r) => r["event"] === "request-error" && r["code"] === "ECONNRESET",
      ),
    ).toHaveLength(1);
  });
});

describe("live HTTP release journey against local server", () => {
  it("runs the shared release check over HTTP against a temporary Leaf server", async () => {
    const dir = makeTempDir();
    const state = path.join(dir, "state");
    const pageDir = path.join(dir, "page");
    const version = `abcd1234${"0".repeat(32)}`;
    await runEffect(prepareReviewPage(REPO_ROOT, state, pageDir));

    const serverProc = spawn(
      path.join(REPO_ROOT, "bin", "leaf"),
      ["server", "run", "--lifetime", "temporary", pageDir],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, XDG_STATE_HOME: state },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    try {
      const url = await new Promise<string>((resolve, reject) => {
        let buf = "";
        serverProc.stdout.on("data", (chunk: Buffer) => {
          buf += chunk.toString("utf8");
          const nl = buf.indexOf("\n");
          if (nl !== -1) {
            try {
              const info = JSON.parse(buf.slice(0, nl)) as { readonly url: string };
              resolve(info.url);
            } catch (e) {
              reject(e);
            }
          }
        });
        serverProc.on("exit", (code) =>
          reject(new Error(`temporary server exited ${code}`)),
        );
      });

      let pauses = 0;
      const [reading, stepId, events] = await runEffect(
        Effect.gen(function* () {
          const pause = () =>
            Effect.gen(function* () {
              pauses += 1;
              if (pauses > 1) return;
              const current = yield* readEvents(pageDir);
              const comment = current.find((e) => e.kind === "comment")!;
              const idxPath = path.join(pageDir, "index.html");
              fs.writeFileSync(
                idxPath,
                fs
                  .readFileSync(idxPath, "utf8")
                  .replace("</main>", "<p>Release summit-maple passed.</p></main>"),
              );
              yield* runLeaf(
                REPO_ROOT,
                state,
                ["page", "stamp", pageDir, "--text", "Recorded."],
                { check: true },
              );
              const agentEnv = {
                ...cleanEnv({ XDG_STATE_HOME: state }),
                CLAUDE_CODE_SESSION_ID: "journey-http-test",
                CLAUDE_PID: String(process.pid),
              };
              yield* runLeaf(REPO_ROOT, state, ["page", "claim", pageDir], {
                check: true,
                env: agentEnv,
              });
              const waitOut = yield* runLeaf(REPO_ROOT, state, ["wait", pageDir], {
                check: true,
                env: agentEnv,
              });
              const delivered = JSON.parse(waitOut.stdout) as {
                readonly batches: ReadonlyArray<{
                  readonly events: ReadonlyArray<{
                    readonly id: string;
                    readonly answer?: { readonly ref?: string };
                  }>;
                }>;
              };
              const answerRef = delivered.batches
                .flatMap((b) => b.events)
                .find((e) => e.id === comment.id)!.answer!.ref!;
              yield* runLeaf(
                REPO_ROOT,
                state,
                ["thread", "edit", pageDir, comment.id, "--title", "Release recorded"],
                { check: true, env: agentEnv },
              );
              yield* runLeaf(
                REPO_ROOT,
                state,
                ["thread", "reply", answerRef, "--done", "--text", "Recorded."],
                { check: true, env: agentEnv },
              );
            }).pipe(Effect.mapError((e) => e as never));
          const end = makeHttpEnd(url, pageDir, pause);
          const out = yield* runJourney(end, version, {
            releaseName: () => "summit-maple",
          });
          const ending = yield* postComment(url, "ending");
          const allEvents = yield* readEvents(pageDir);
          return [out, ending, allEvents] as const;
        }),
      );

      expect(reading["change"]).toEqual({
        marker: "summit-maple",
        revision: 2,
        reply: "Recorded.",
      });
      expect(new Set(Object.keys(reading))).toEqual(
        new Set(["version", "comment", "change"]),
      );
      const commentReading = reading["comment"] as Record<string, unknown>;
      const milestones = commentReading["milestones"] as Record<string, unknown>;
      expect("titled" in milestones).toBe(true);
      expect("activated" in milestones).toBe(true);
      expect("answered" in milestones).toBe(true);
      expect("sinceSendMs" in commentReading).toBe(false);
      const askedEvent = events.find((e) => e.attempt === "journey-step-release");
      expect(askedEvent?.text).toBe(releaseAsk("summit-maple"));
      const anchored = events.find((e) => e.id === stepId);
      expect(
        (anchored?.anchor as Record<string, unknown> | undefined)?.["element"],
      ).toBe("triage-why");
      // PageClient sanity check on the same server.
      const st = await runEffect(new PageClient(url).state());
      expect((st["active"] as Record<string, unknown>)["revision"]).toBe(2);
    } finally {
      serverProc.kill("SIGTERM");
    }
  });
});

describe("codexHome and copyPageLogs cleanups", () => {
  it("codexHome succeeds when host Codex auth.json is absent and symlinks it when present", async () => {
    const tmp = makeTempDir("leaf-codex-home-");
    const emptyHost = path.join(tmp, "no-codex");
    const destNoAuth = path.join(tmp, "dest-no-auth");
    await runEffect(
      codexHome(destNoAuth, 'model = "test"\n').pipe(
        Effect.provide(
          ConfigProvider.layer(ConfigProvider.fromEnvRecord({ CODEX_HOME: emptyHost })),
        ),
      ),
    );
    expect(fs.readFileSync(path.join(destNoAuth, "config.toml"), "utf8")).toBe(
      'model = "test"\n',
    );
    expect(fs.existsSync(path.join(destNoAuth, "auth.json"))).toBe(false);

    const hostWithAuth = path.join(tmp, "with-codex");
    fs.mkdirSync(hostWithAuth, { recursive: true });
    fs.writeFileSync(path.join(hostWithAuth, "auth.json"), '{"token":"ok"}');
    const destWithAuth = path.join(tmp, "dest-with-auth");
    await runEffect(
      codexHome(destWithAuth, "").pipe(
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromEnvRecord({ CODEX_HOME: hostWithAuth }),
          ),
        ),
      ),
    );
    expect(fs.lstatSync(path.join(destWithAuth, "auth.json")).isSymbolicLink()).toBe(
      true,
    );
    expect(fs.readFileSync(path.join(destWithAuth, "auth.json"), "utf8")).toBe(
      '{"token":"ok"}',
    );
  });

  it("copyPageLogs copies present logs and archives while skipping absent entries cleanly", async () => {
    const tmp = makeTempDir("leaf-copy-logs-");
    const pageDir = path.join(tmp, "page");
    const evidence = path.join(tmp, "evidence");
    fs.mkdirSync(path.join(pageDir, "observations"), { recursive: true });
    fs.mkdirSync(evidence, { recursive: true });
    fs.writeFileSync(path.join(pageDir, "events.jsonl"), '{"kind":"comment"}\n');
    fs.writeFileSync(
      path.join(pageDir, "observations", "old.jsonl"),
      '{"type":"tick"}\n',
    );
    // observations.jsonl intentionally absent
    await runEffect(copyPageLogs(pageDir, evidence));
    expect(fs.readFileSync(path.join(evidence, "events.jsonl"), "utf8")).toBe(
      '{"kind":"comment"}\n',
    );
    expect(fs.existsSync(path.join(evidence, "observations.jsonl"))).toBe(false);
    expect(
      fs.readFileSync(path.join(evidence, "observations", "old.jsonl"), "utf8"),
    ).toBe('{"type":"tick"}\n');
  });
});
