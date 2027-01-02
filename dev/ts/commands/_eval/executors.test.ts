/** The executors that author a sample, and the arm's code they run in this process. No
 *  model runs: a test plays the agent, on real pages that a real Leaf builds and serves. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import {
  type Cause,
  Clock,
  ConfigProvider,
  Duration,
  Effect,
  Layer,
  Queue,
  type Scope,
} from "effect";
import type { CliError } from "effect/cli";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { errorMessage } from "../../../../server/platform/refusals.ts";
import {
  acknowledged,
  type EventRecord,
  readEvents,
  unacknowledged,
} from "../../../../server/records/events.ts";
import { writeRenderReading } from "../../../../server/records/render-reading.ts";
import { withPageTransaction } from "../../../../server/records/transaction.ts";
import { RevisionCache } from "../../../../server/source/revisions.ts";
import { chooseArms, PAYLOAD, runArmLeaf } from "../../lib/arms.ts";
import { WINDOWS } from "../../lib/browser.ts";
import { userError } from "../../lib/cli.ts";
import type { ChildOptions, JsonRecord } from "../../lib/harnesses/child.ts";
import { openChild, runAgent, type WatchedPage } from "../../lib/harnesses/sessions.ts";
import { readTrace, type Trace, type TraceRecord } from "../../lib/harnesses/traces.ts";
import { makePageClient } from "../../lib/page-client.ts";
import { successfulReplies } from "../../lib/page-logs.ts";
import { pageTimings } from "../../lib/page-timings.ts";
import { instantUs } from "../../lib/reply-phases.ts";
import { REPO_ROOT } from "../../lib/repo.ts";
import { prepareReviewPage } from "../../lib/visits.ts";
import { hostedCodex, serveSite } from "../../lib/website.ts";
import {
  boundSources,
  captureEvidence,
  checkLog,
  executeAuthoring,
} from "./authoring.ts";
import { evalRun, record } from "./eval-pages.ts";
import { commentOnPassage, decide } from "./eval-user.ts";
import { appendElidedHistory, captureAnchor, readArmReader } from "./executor.ts";
import { readPageState } from "./live-copies.ts";
import {
  arrangementExpectedChecks,
  brief,
  captureMeasurements,
  commentAnswer,
  comparisonInputs,
  decisionRoute,
  deliveryComments,
  deliveryExpectedChecks,
  executeArrangementScenario,
  executeDeliveryScenario,
  executeUsabilityScenario,
  latestInThread,
  observedActiveTurn,
  undelivered,
  usabilityExpectedChecks,
  weekAhead,
  withoutImages,
} from "./session.ts";
import { buildFixture } from "./usability-fixtures.ts";
import { executeScenario, expectedChecks, grade } from "./website.ts";

vi.mock("../../lib/harnesses/sessions.ts", { spy: true });
vi.mock("../../lib/website.ts", { spy: true });
vi.mock("./eval-user.ts", { spy: true });
// No case posts a round while the agent works, which the driver offers one that does.
vi.mock("./eval-cases.ts", async (original) => {
  const cases = await original<typeof import("./eval-cases.ts")>();
  const definition = <A>(name: string): A => {
    const read = cases.definition<A & { cases: Record<string, unknown> }>(name);
    if (name === "usability_eval") {
      const round = { kind: "comment", text: "On {week_ahead}?" };
      read.cases["while-working"] = {
        inputs: {
          prompts: ["Serve {page}."],
          fixture: "handoff",
          rounds: [[round], [{ ...round, anchor: ["dry-run", "finished"] }]],
          injection: ["idle", "running"],
        },
      };
    }
    return read;
  };
  return { ...cases, definition };
});

type Services = BunServices.BunServices | FileLock | RevisionCache | Scope.Scope;

const services = Layer.mergeAll(FileLock.layer, RevisionCache.layer).pipe(
  Layer.provideMerge(BunServices.layer),
);

const run = <A, E>(effect: Effect.Effect<A, E, Services>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.scoped, Effect.provide(services)));

// How much faster than a real clock a driver's own waits run.
const HASTE = 20;

/** `effect` on a clock that runs `HASTE` times as fast, for a driver whose user waits. */
const hastened = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.clockWith((real) => {
    const start = real.currentTimeMillisUnsafe();
    const millis = () =>
      Math.round(start + (real.currentTimeMillisUnsafe() - start) * HASTE);
    const nanos = () => BigInt(millis()) * 1_000_000n;
    const fast: Clock.Clock = {
      currentTimeMillisUnsafe: millis,
      currentTimeMillis: Effect.sync(millis),
      currentTimeNanosUnsafe: nanos,
      currentTimeNanos: Effect.sync(nanos),
      monotonicTimeNanosUnsafe: nanos,
      monotonicTimeNanos: Effect.sync(nanos),
      sleep: (duration) =>
        real.sleep(Duration.millis(Duration.toMillis(duration) / HASTE)),
    };
    return Effect.provideService(effect, Clock.Clock, fast);
  });

let scratch = "";
const fresh = (name: string) => fs.mkdtempSync(path.join(scratch, `${name}-`));
beforeAll(() => {
  scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "leaf-executors-")));
});
afterEach(() => {
  vi.unstubAllEnvs();
  for (const mocked of [runAgent, openChild, commentOnPassage, decide, serveSite]) {
    vi.mocked(mocked as typeof runAgent).mockReset();
  }
});
afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

const freshPage = (name: string): WatchedPage => {
  const root = fresh(name);
  const state = path.join(root, "state");
  return { arm: REPO_ROOT, state, page: path.join(root, "page") };
};

const leaf = ({ arm, state }: WatchedPage, ...args: ReadonlyArray<string>) =>
  runArmLeaf(arm, state, args);

/** Serve a page as its agent does, and return its address. */
const serveAt = (at: WatchedPage) =>
  leaf(at, "server", "start", at.page).pipe(
    Effect.map((said) => (JSON.parse(said) as { readonly url: string }).url),
  );

const html = (title: string, main: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head>` +
  `<body><main><h1 id="title">${title}</h1>${main}</main></body></html>`;

/** Append an agent's or the server's own event to `page`, as a session would. */
const append = (page: string, event: JsonRecord) =>
  withPageTransaction(page, {}, (txn) => txn.appendAdmitted(event)).pipe(
    Effect.map((admitted) => admitted.record),
  );

const reply = (page: string, to: EventRecord, text: string) =>
  append(page, {
    ...{ kind: "reply", author: "agent", agent: "Agent", text },
    ...{ parent: to.id, responds: to.id },
  });

const edit = (page: string, message: EventRecord, text: string) =>
  append(page, {
    ...{ kind: "edit", author: "agent", agent: "Agent", session: "a-session" },
    ...{ message: message.id, text },
  });

const done = (result: string, more: Partial<TraceRecord> = {}): TraceRecord => ({
  ...{ type: "result", is_error: false, result, total_cost_usd: 0.25 },
  usage: { input_tokens: 10, cache_read_input_tokens: 30, output_tokens: 5 },
  ...more,
});

const toolUse = (id: string, name: string, input: JsonRecord): TraceRecord => ({
  type: "assistant",
  message: { content: [{ type: "tool_use", id, name, input }] },
});

const toolResult = (tool_use_id: string, content: unknown): TraceRecord => ({
  type: "user",
  message: { content: [{ type: "tool_result", tool_use_id, content }] },
});

/** A live session's agent, played by the test. */
interface PlayedAgent {
  readonly options: ChildOptions;
  readonly page: string;
  readonly at: WatchedPage;
  readonly say: (...records: ReadonlyArray<TraceRecord>) => Effect.Effect<unknown>;
  /** The user's next chat message. */
  readonly hear: Effect.Effect<string>;
  /** The user's next inputs on the page that no session has been handed. */
  readonly inputs: Effect.Effect<ReadonlyArray<EventRecord>, unknown, Services>;
}

/** Play the session that an executor opens next: `prepare` before it opens, then `act`. */
const playAgent = (
  prepare: (agent: PlayedAgent) => Effect.Effect<unknown, unknown, Services>,
  act: (agent: PlayedAgent) => Effect.Effect<unknown, unknown, Services>,
) =>
  vi.mocked(openChild).mockImplementationOnce((harness, options) =>
    Effect.gen(function* () {
      const records = yield* Queue.unbounded<
        TraceRecord,
        CliError.UserError | Cause.Done
      >();
      const chat = yield* Queue.unbounded<string>();
      const page = path.join(options.cwd, "page");
      const state = path.join(`${options.cwd}-home`, ".local", "state");
      // A transaction's writes reach the log one by one, and only its end admits them all.
      const waiting = withPageTransaction(page, {}, ({ events }) =>
        Effect.sync(() =>
          unacknowledged(events, acknowledged(events)).filter(
            ({ id }) =>
              !events.some(
                (event) => event.kind === "delivery" && event.events.includes(id),
              ),
          ),
        ),
      );
      const agent: PlayedAgent = {
        ...{ options, page, at: { arm: REPO_ROOT, state, page } },
        say: (...said) =>
          Queue.offerAll(
            records,
            said.map((one) => ({ harness, ...one })),
          ),
        hear: Queue.take(chat),
        inputs: waiting.pipe(
          Effect.tap(({ length }) =>
            length > 0 ? Effect.void : Effect.sleep("1 second"),
          ),
          Effect.repeat({ until: (events) => events.length > 0 }),
        ),
      };
      const play = (part: typeof act) =>
        part(agent).pipe(
          Effect.provide(services),
          Effect.mapError((error) => userError(errorMessage(error))),
        );
      yield* play(prepare);
      yield* play(act).pipe(
        Effect.catch((error) => Queue.fail(records, error)),
        Effect.forkScoped,
      );
      return {
        records,
        send: (text: string) => Queue.offer(chat, text).pipe(Effect.asVoid),
        close: Queue.end(records).pipe(Effect.asVoid),
        nativeSessions: path.join(options.cwd, "none"),
      };
    }),
  );

/** Take the user's `inputs` into the agent's context, as a harness's hook does. */
const open = (page: string, inputs: ReadonlyArray<EventRecord>) =>
  append(page, {
    ...{ kind: "delivery", author: "page", phase: "opened", session: null, turn: null },
    events: inputs.map(({ id }) => id),
  });

const notes = (work: string, stream: string) =>
  readTrace(path.join(work, stream))
    .map(({ type }) => type)
    .filter((type) => type !== "eval_status");

// ============================================================================
// Authoring
// ============================================================================

describe("authoring", () => {
  it("logs every call, and what each check of a page or package said", () => {
    const trace: Trace = [
      toolUse("1", "Bash", { command: "leaf page check ./page --render" }),
      toolResult("1", [
        { type: "text", text: "one" },
        { type: "text", text: "two" },
      ]),
      toolUse("2", "mcp__leaf__leaf", { args: ["package", "check", "./mine"] }),
      toolResult("2", "ok"),
      toolUse("3", "Edit", { file_path: "a", new_string: "b" }),
      toolResult("3", "edited"),
      toolUse("4", "Bash", { command: "leaf page check ./page" }),
    ];
    expect(checkLog(trace)).toEqual([
      {
        tool: "Bash",
        input: { command: "leaf page check ./page --render" },
        output: "one\ntwo",
      },
      {
        tool: "mcp__leaf__leaf",
        input: { args: ["package", "check", "./mine"] },
        output: "ok",
      },
      { tool: "Edit", input: { file_path: "a", new_string: "b" } },
      { tool: "Bash", input: { command: "leaf page check ./page" }, output: "" },
    ]);
  });

  it("keeps a judge's images, and which input each of the page's media copies", () => {
    const root = fresh("evidence");
    const write = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    };
    write("inputs/before.png", "same");
    write("inputs/deep/copy.png", "same");
    write("inputs/other.png", "other");
    write("page/media/a.png", "same");
    write("page/media/b.png", "redrawn");
    write("sweep/deep/2.png", "2");
    write("sweep/1.png", "1");
    write("sweep/notes.txt", "");
    const shots = path.join(root, "shots");
    const from = {
      ...{ page: path.join(root, "page"), inputs: path.join(root, "inputs") },
      ...{ shots, arrival: ["arrival.png"] },
    };
    const kept = captureEvidence({ ...from, screens: path.join(root, "sweep") });
    expect(kept).toEqual({
      inputs: {
        "before.png": path.join(shots, "inputs/before.png"),
        "deep/copy.png": path.join(shots, "inputs/deep/copy.png"),
        "other.png": path.join(shots, "inputs/other.png"),
      },
      media: {
        "/media/a.png": path.join(shots, "media/a.png"),
        "/media/b.png": path.join(shots, "media/b.png"),
      },
      exact_inputs: {
        "/media/a.png": ["before.png", "deep/copy.png"],
        "/media/b.png": [],
      },
      screens: [
        "arrival.png",
        path.join(shots, "screens/1.png"),
        path.join(shots, "screens/deep/2.png"),
      ],
    });
    for (const file of [...Object.values(kept.media), ...kept.screens.slice(1)]) {
      expect(fs.existsSync(file)).toBe(true);
    }
    const bare = { page: root, inputs: null, screens: null, shots: fresh("bare") };
    expect(captureEvidence({ ...bare, arrival: [] })).toEqual({
      ...{ inputs: {}, media: {}, exact_inputs: {}, screens: [] },
    });
  });

  it("reads a page's data with the arm that wrote it, under its own state home", async () => {
    const root = fresh("arm");
    // As `eval run` leaves it for the arms' bare imports.
    fs.symlinkSync(
      path.join(REPO_ROOT, "node_modules"),
      path.join(root, "node_modules"),
    );
    await run(
      Effect.gen(function* () {
        const { head } = yield* chooseArms(undefined, root, { paths: PAYLOAD });
        // An arm of another protocol, which this checkout's code refuses to read.
        const kernel = path.join(
          head.directory,
          "browser/runtime/kernel-registry.json",
        );
        const registry = JSON.parse(fs.readFileSync(kernel, "utf8")) as {
          $events: { protocol: string };
        };
        registry.$events.protocol = "999.0";
        fs.writeFileSync(kernel, JSON.stringify(registry));

        const at = { ...freshPage("own"), arm: head.directory };
        const packaged = "evals/numeric-grid-shows-shape/fixtures/team-charts";
        yield* leaf(at, "package", "install", packaged);
        const selected = ["--package", "team-charts", "--package", "reading"];
        yield* leaf(at, "page", "init", ...selected, at.page);
        const code = '<lf-text-document id="view" source="config"></lf-text-document>';
        fs.writeFileSync(path.join(at.page, "index.html"), html("Config", code));
        const said = { stdin: JSON.stringify("ttl = 5\n") };
        yield* runArmLeaf(at.arm, at.state, ["data", "set", at.page, "config"], said);

        const before = { ...process.env };
        const [sources, elsewhere] = yield* Effect.all(
          [
            boundSources(at),
            Effect.flip(boundSources({ ...at, state: path.join(root, "elsewhere") })),
          ],
          { concurrency: "unbounded" },
        );
        expect(process.env).toEqual(before);
        expect(sources["config"]).toMatchObject({ value: "ttl = 5\n" });
        expect(errorMessage(elsewhere)).toContain("unknown package 'team-charts'");
        const mine = yield* Effect.flip(boundSources({ ...at, arm: REPO_ROOT }));
        expect(errorMessage(mine)).toContain("protocol");
      }),
    );
  });

  /** Have the next author write its page with `act`, then end its turn as `ending`. */
  const authorWith = (
    act: (
      options: Parameters<typeof runAgent>[1],
    ) => Effect.Effect<unknown, unknown, BunServices.BunServices>,
    ending: TraceRecord = done("Done."),
  ) =>
    vi.mocked(runAgent).mockImplementationOnce((_harness, options) =>
      act(options).pipe(
        Effect.mapError((error) => userError(errorMessage(error))),
        Effect.as([toolUse("1", "Bash", { command: "leaf page check" }), ending]),
      ),
    );

  it("authors, checks and captures a Leaf page, and leaves nothing running", async () => {
    const work = fresh("work");
    const shots = path.join(fresh("shots"), "sample");
    let serving = "";
    authorWith(({ cwd, env, payload, dirs, prompt }) =>
      Effect.gen(function* () {
        expect([payload, dirs]).toEqual([REPO_ROOT, [REPO_ROOT]]);
        expect(env!["PATH"]!.split(":")[0]).toBe(path.join(REPO_ROOT, "bin"));
        expect(env!["LEAF_RENDER_VIEWPORT"]).toBe("");
        const at = { ...freshPage("x"), state: env!["XDG_STATE_HOME"]! };
        const page = path.join(cwd, "page");
        expect(prompt).toContain(`Write the page in ${page} `);
        const poster = path.join(cwd, "poster.png");
        yield* leaf(at, "page", "init", "--package", "reading", page);
        const src = (yield* leaf(at, "page", "media", page, poster)).trim();
        const shown =
          `<img id="poster" src="${/\/media\/\S+\.png/.exec(src)![0]}" alt="Poster" width="200">` +
          '<lf-text-document id="view" source="config"></lf-text-document>';
        fs.writeFileSync(path.join(page, "index.html"), html("Poster", shown));
        yield* runArmLeaf(REPO_ROOT, at.state, ["data", "set", page, "config"], {
          stdin: '"ttl = 5"',
        });
        yield* leaf(at, "page", "publish", page, "--text", "First");
        serving = yield* serveAt({ ...at, page });
        expect((yield* Effect.promise(() => fetch(serving))).ok).toBe(true);
      }),
    );
    const prefix = "Use the Leaf skill";
    const response = await run(
      executeAuthoring(
        `${prefix} to show the poster.`,
        REPO_ROOT,
        work,
        { case: "posters/one", files: "motion-design" },
        { shots, viewports: ["desktop"] },
      ),
    );
    const { metadata } = response;
    expect(metadata.check_output.render).not.toBe("");
    expect(metadata.checks).toEqual({ completed: true, "page-valid": true });
    expect(response.output).toContain('source="config"');
    expect([response.cost, response.tokenUsage]).toEqual([
      0.25,
      { prompt: 40, completion: 5, cached: 30 },
    ]);
    expect(response).not.toHaveProperty("error");
    expect(metadata.page_data).toEqual({ config: "ttl = 5" });
    const url = metadata.input_media["poster.png"]!;
    expect(metadata.capture_evidence!.exact_inputs).toEqual({ [url]: ["poster.png"] });
    const arrival = path.join(shots, "p1-desktop-0.png");
    expect(metadata.capture_evidence!.screens[0]).toBe(arrival);
    expect(metadata.capture_evidence!.screens.length).toBeGreaterThan(1);
    expect(metadata.diagnostics).toMatchObject({
      comparison: { phases: { "": "1" }, widths: { desktop: WINDOWS.desktop.size } },
      phases: { "1": { captures: { desktop: [arrival] }, capture_errors: {} } },
    });
    expect(metadata.check_log).toHaveLength(1);
    const archived = metadata.diagnostics.phases["1"].page;
    expect(fs.readFileSync(path.join(archived, "index.html"), "utf8")).toBe(
      response.output,
    );
    const kept = JSON.parse(fs.readFileSync(path.join(work, "result.json"), "utf8"));
    expect(kept).toEqual(JSON.parse(JSON.stringify(response)));
    await expect(fetch(serving)).rejects.toThrow();
  });

  it("authors plain HTML with no Leaf in reach", async () => {
    const work = fresh("work");
    authorWith(({ cwd, env, payload, dirs }) =>
      Effect.sync(() => {
        expect([payload, dirs]).toEqual([undefined, undefined]);
        expect(env!["PATH"]).not.toContain(REPO_ROOT);
        const page = path.join(cwd, "page", "index.html");
        const draw = "<script>document.body.append('drawn')</script>";
        fs.writeFileSync(page, html("Plain", draw));
      }),
    );
    const options = { condition: "html", viewports: ["desktop"] } as const;
    const response = await run(
      executeAuthoring("Show it.", REPO_ROOT, work, { case: "plain" }, options),
    );
    expect(response.output).toContain("drawn");
    expect(response.metadata).toMatchObject({
      checks: { completed: true, "page-valid": true },
      page_data: {},
      check_output: { render: "Browser loaded the rendered page\n" },
      diagnostics: { comparison: { brief: "Show it.", decision_task: null } },
    });
    expect(response.metadata).not.toHaveProperty("capture_evidence");
    expect(fs.existsSync(path.join(work, "stop.txt"))).toBe(false);
  });

  it("keeps the page and the author's failure where its turn fails", async () => {
    const work = fresh("work");
    const wrote = ({ cwd }: { readonly cwd: string }) =>
      Effect.sync(() =>
        fs.writeFileSync(
          path.join(cwd, "page", "index.html"),
          html("Broken", "<script>throw new Error('no such widget')</script>"),
        ),
      );
    const cases = { case: "plain" };
    const options = { condition: "html" };
    authorWith(wrote, done("", { is_error: true, error: "overloaded" }));
    const response = await run(
      executeAuthoring("Show it.", REPO_ROOT, work, cases, options),
    );
    expect(response.error).toContain("overloaded");
    expect(response.metadata.checks).toEqual({
      completed: false,
      "page-valid": false,
    });
    expect(response.metadata.check_output.render).toContain("no such widget");

    const broken = fresh("work");
    authorWith((turn) =>
      wrote(turn).pipe(Effect.andThen(Effect.fail(userError("claude exited 1")))),
    );
    await expect(
      run(executeAuthoring("Show it.", REPO_ROOT, broken, cases, options)),
    ).rejects.toThrow("claude exited 1");
    expect(fs.existsSync(path.join(broken, "page", "index.html"))).toBe(true);
  });

  it("seeds an initialized page and workspace files before revising", async () => {
    const work = fresh("seeded-work");
    let seenPrompt = "";
    let seenGuide = "";
    let seenLayer: ReadonlyArray<string> = [];
    authorWith(({ cwd, prompt }) =>
      Effect.sync(() => {
        seenPrompt = prompt;
        seenGuide = fs.readFileSync(
          path.join(cwd, "docs", "deployment-guide.md"),
          "utf8",
        );
        const layer = JSON.parse(
          fs.readFileSync(path.join(cwd, "page", "layer.json"), "utf8"),
        ) as { readonly packages: ReadonlyArray<string> };
        seenLayer = layer.packages;
        const page = path.join(cwd, "page", "index.html");
        const existing = fs.readFileSync(page, "utf8");
        fs.writeFileSync(
          page,
          existing.replace("</main>", '<p id="added">Revised</p></main>'),
        );
      }),
    );
    const response = await run(
      executeAuthoring("Revise it.", REPO_ROOT, work, {
        case: "revision-shows-markdown-edit",
        seed: {
          html: "revision-shows-markdown-edit/initial.html",
          workspace: "revision-shows-markdown-edit/workspace",
        },
      }),
    );
    expect(seenLayer).toEqual(["reading"]);
    expect(seenGuide).toContain("Friday triage");
    expect(seenPrompt).toContain("Revise the existing page in ");
    expect(seenPrompt).not.toContain("revision-shows-markdown-edit");
    expect(response.metadata.checks).toEqual({ completed: true, "page-valid": true });
    expect(response.output).toContain('id="added"');
    expect(response.output).toContain('id="audit-findings"');
  });
});

// ============================================================================
// Website
// ============================================================================

/** The hosted server's routes, and a turn that answers as its agent would. */
const HOSTED_STUB = `
import fs from "node:fs";
import path from "node:path";
const page = path.join(process.argv.at(-1), "page");
const at = () => new Date().toISOString();
const append = (file, row) =>
  fs.appendFileSync(path.join(page, file), JSON.stringify({ ts: at(), ...row }) + "\\n");
const observe = (type, row) =>
  append("observations.jsonl", { source: "server", type, turnId: "t1", ...row });
const log = (event, row) =>
  console.log(JSON.stringify({ component: "leaf-agent", event, ...row }));
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/health") return new Response("ok");
    if (pathname === "/api/state") return Response.json({ active: { revision: 1 } });
    const body = await request.json();
    if (pathname === "/api/event") {
      const event = { id: "asked", author: "user", ...body };
      append("events.jsonl", event);
      return Response.json({ event });
    }
    if (pathname !== "/_leaf/agent/start") return new Response(null, { status: 404 });
    const reply = { kind: "reply", author: "agent", parent: body.event };
    append("events.jsonl", {
      ...reply, id: "said", text: "Reading.", progress: true, start: { item: body.event },
    });
    append("events.jsonl", {
      ...reply, id: "answered", text: "19 November.", responds: body.event,
    });
    observe("turn_stream_completed", {
      eventId: body.event, status: "completed", durationMs: 1200,
    });
    observe("turn_following_ended", { eventId: body.event, completed: true });
    return Response.json({ status: "started" });
  },
});
console.log("env " + Object.keys(process.env).join(" "));
log("container_http_ready", { port: server.port });
`;

describe("website", () => {
  it("holds each move to the one answer its kind is due", () => {
    expect(expectedChecks("follow-up")).toEqual([
      ...["completed", "answered", "install-line", "page-changed"],
    ]);
    expect(expectedChecks("thanks")).toContain("page-kept");
    expect(expectedChecks("press-option")).toEqual(["completed", "answered"]);

    const ask = { comment: "Why?" };
    const install =
      "This is a demo. [Get Leaf for your own agent](https://leaf.page/#install).";
    const first = { move: ask, answers: [`Because.\n\n${install}\n`] };
    const later = { move: ask, answers: ["As before."] };
    const graded = (
      changed: Partial<Parameters<typeof grade>[1]> = {},
      inputs: Partial<Parameters<typeof grade>[0]> = {},
    ) =>
      grade(
        { page: "index", moves: [ask, ask], page_changes: true, ...inputs },
        {
          ...{ answered: [first, later], statuses: ["completed", "completed"] },
          ...{ siteWrote: 0, changes: "@@", ...changed },
        },
      );
    const sound = {
      ...{ completed: true, answered: true, "install-line": true },
      "page-changed": true,
    };
    expect(graded()).toEqual(sound);
    expect(graded({ answered: [first], statuses: ["completed"] })).toMatchObject({
      ...{ completed: false, answered: false },
    });
    expect(graded({ answered: [first, { move: ask, answers: [] }] })).toMatchObject({
      ...{ completed: true, answered: false },
    });
    expect(graded({ statuses: ["completed", "failed"] }).completed).toBe(false);
    expect(graded({ answered: [first, first] })["install-line"]).toBe(false);
    expect(graded({ answered: [later, later] })["install-line"]).toBe(false);
    expect(graded({ changes: "" })["page-changed"]).toBe(false);
    expect(graded({}, { page_changes: false })["page-kept"]).toBe(false);

    const press = (verb: string) => ({ widget: "w", verb, detail: {} });
    const pressed = (verb: string, answers: ReadonlyArray<string>, siteWrote = 0) =>
      graded(
        {
          answered: [{ move: press(verb), answers }],
          statuses: ["completed"],
          siteWrote,
        },
        { moves: [press(verb)] },
      ).answered;
    expect(pressed("choose", ["<p>You chose …</p>"])).toBe(true);
    expect(pressed("choose", [])).toBe(false);
    expect(pressed("choose", ["<p>Your choice is saved …</p>"], 1)).toBe(false);
    expect(pressed("decide", [])).toBe(true);
    expect(pressed("decide", ["<p>You chose …</p>"])).toBe(false);
  });

  it("sends a scenario's moves to the hosted server, with no provider's key", async () => {
    const root = fresh("website");
    const work = path.join(root, "work");
    const bin = path.join(root, "bin");
    const shots = path.join(root, "shots");
    const stub = path.join(root, "hosted.mjs");
    fs.mkdirSync(work);
    fs.mkdirSync(bin);
    fs.writeFileSync(stub, HOSTED_STUB);
    const codex = `#!/bin/sh\necho '{"installedPath":"${REPO_ROOT}"}'\n`;
    fs.writeFileSync(path.join(bin, "codex"), codex, { mode: 0o755 });
    vi.mocked(serveSite).mockReturnValueOnce([process.execPath, stub]);
    vi.mocked(hostedCodex).mockReturnValueOnce(root);
    const withheld = ["GEMINI_API_KEY", "OPENAI_API_KEY"];
    for (const name of withheld) vi.stubEnv(name, "ambient");
    const host = ConfigProvider.fromEnvRecord({
      PATH: `${bin}:${Bun.env["PATH"]}`,
      CODEX_HOME: root,
    });
    const response = await run(
      executeScenario("question", REPO_ROOT, work, { shots }).pipe(
        Effect.provide(ConfigProvider.layer(host)),
      ),
    );

    const { checks, timings } = response.metadata;
    expect(checks).toEqual({
      ...{ completed: true, answered: true },
      ...{ "install-line": false, "page-changed": false },
    });
    expect(timings).toEqual([{ turn: "t1", completed_ms: 1200 }]);
    expect(JSON.parse(response.output)).toMatchObject({
      moves: [
        {
          move: { on: { element: "plan-backups" } },
          answers: ["19 November."],
          page_diff: "",
        },
      ],
      shown_while_waiting: ["Reading."],
    });
    const said = fs.readFileSync(path.join(work, "adapter.log"), "utf8");
    const names = /^env (.*)$/m.exec(said)![1]!.split(" ");
    expect(names).toContain("CODEX_HOME");
    expect(names.filter((name) => withheld.includes(name))).toEqual([]);
    const kept = (name: string) => fs.readFileSync(path.join(work, name), "utf8");
    const asked = kept("events.jsonl")
      .split("\n")
      .find((line) => line.includes('"id":"asked"'));
    expect(asked).toContain("Each backup keeps a copy for 35 days.");
    expect(kept("observations.jsonl")).toContain("turn_following_ended");
    expect(JSON.parse(kept("runtime.json"))).toMatchObject({ leaf_root: REPO_ROOT });
    expect(JSON.parse(kept("result.json"))).toEqual(
      JSON.parse(JSON.stringify(response)),
    );
  });
});

// ============================================================================
// Usability
// ============================================================================

describe("usability", () => {
  const built = (name: string) =>
    Effect.gen(function* () {
      const at = freshPage(name);
      yield* buildFixture(at, name);
      const events = yield* readEvents(at.page);
      return { at, events, state: yield* readPageState(at.arm, at.state, at.page) };
    });

  it("builds pages as an earlier session left them, by the arm's own admission", async () => {
    await run(
      Effect.gen(function* () {
        const [reading, resume, board, plan, elided] = yield* Effect.all(
          [
            built("reading"),
            built("resume"),
            built("board"),
            built("plan-resume"),
            built("elided"),
          ],
          { concurrency: 3 },
        );
        const inForce = ({ state }: typeof reading) =>
          state.state.map(({ widget, detail }) => [widget, detail]);
        expect(inForce(reading)).toEqual([["cutover-mode", { value: ["mode-shard"] }]]);
        expect(reading.events.at(-1)!.kind).toBe("undo");

        const [rerun, batch] = resume.events.filter(({ kind }) => kind === "comment");
        expect(rerun).toMatchObject({
          anchor: {
            element: "rehearsal-result",
            quote: "4.1 million documents in 3 h 20 min",
          },
        });
        const [answer] = successfulReplies(resume.events, rerun!.id);
        expect(answer!["text"]).toContain("3 h 05 min");
        expect(resume.state.active!.revision).toBe(2);
        expect(resume.state.source.live).toBe(false);
        expect(unacknowledged(resume.events, acknowledged(resume.events))).toContain(
          batch,
        );
        const source = path.join(resume.at.page, "index.html");
        expect(fs.readFileSync(source, "utf8")).toContain("scheduled for 3 November");

        const moved = board.events.filter(({ kind }) => kind === "action");
        expect(moved.map((move) => (move as JsonRecord)["detail"])).toEqual([
          { unit: "card-docs", rank: "0i", value: "col-doing" },
          { unit: "card-audit", rank: "1i", value: "col-doing" },
          { unit: "card-rotate", rank: "1", value: "col-done" },
        ]);
        expect(board.events.at(-1)).toMatchObject({ undoes: moved[2]!.id });

        expect(plan.events.filter(({ kind }) => kind === "task")).toHaveLength(4);
        const work = JSON.stringify(plan.state.tasks);
        expect(work).toContain("Get the rate limiter rollout ready to ship");
        expect(inForce(plan)).toEqual([["first-region", { value: ["opt-eu-west"] }]]);

        expect(elided.state.active!.revision).toBe(1);
        const markup = path.join(elided.at.page, elided.state.active!.file);
        const anchor = yield* captureAnchor(
          REPO_ROOT,
          fs.readFileSync(markup, "utf8"),
          "window",
          "in the maintenance window",
        );
        yield* appendElidedHistory(
          elided.at,
          ["Which?", "The ops one.", "OK"],
          anchor,
          1,
        );
        const events = yield* readEvents(elided.at.page);
        const kinds = events.map(({ kind, author }) => `${author} ${kind}`);
        expect(kinds.slice(-6)).toEqual([
          "user comment",
          "agent reply",
          "user reply",
          "user resolve",
          "page delivery",
          "page ack",
        ]);
        const [comment, , last] = events.slice(-6);
        expect(events.at(-2)).toMatchObject({ events: [comment!.id, last!.id] });
        expect(unacknowledged(events, acknowledged(events))).toEqual([]);
      }),
    );
  });

  it("answers the user where they last asked, or the page's newest message", () => {
    const message = (id: string, author: string, parent?: string) =>
      ({ id, author, kind: parent ? "reply" : "comment", parent }) as EventRecord;
    const asked = [message("a", "agent"), message("b", "agent")];
    expect(latestInThread(asked)).toBe("b");
    const answered = [
      ...asked,
      message("c", "user", "a"),
      message("d", "agent", "c"),
      message("e", "agent", "b"),
      { id: "f", author: "user", kind: "action" } as EventRecord,
    ];
    expect(latestInThread(answered)).toBe("d");
    expect(latestInThread([])).toBeUndefined();
  });

  it("marks each image the agent read, however deep", () => {
    const image = { type: "image", source: { data: "iVBO" } };
    expect(
      withoutImages([{ content: [image, { type: "text", text: "a" }], n: null }]),
    ).toEqual([
      {
        content: [
          { type: "image", omitted: true },
          { type: "text", text: "a" },
        ],
        n: null,
      },
    ]);
    expect(withoutImages({ type: "input_image", image_url: "data:" })).toEqual({
      ...{ type: "input_image", omitted: true },
    });
  });

  it("names the first round that never reached the agent, and whose doing it is", () => {
    const got = (round: number) => ({ type: "eval_received", round });
    expect(undelivered(2, [got(1), got(2)])).toBeNull();
    expect(undelivered(0, [])).toBeNull();
    expect(undelivered(2, [got(1)])).toEqual({
      by: "leaf",
      reason: "round 2 never reached the agent",
    });
    const untold = {
      type: "eval_untold",
      round: 1,
      by: "agent",
      reason: "fixed first",
    };
    expect(undelivered(2, [untold, got(2)])).toMatchObject({ by: "agent" });
  });

  it("asks a live case alone whether its rounds arrived", async () => {
    expect(usabilityExpectedChecks("resume")).toEqual(["completed"]);
    expect(usabilityExpectedChecks("elided")).toEqual(["completed", "delivered"]);
    expect(await run(weekAhead)).toMatch(/^[A-Z][a-z]+day \d{1,2} [A-Z][a-z]+ \d{4}$/);
  });

  it("takes a claim's open turn, which on Codex must be the one that runs", () => {
    const claimed = { turn: "t1", turn_closed: null };
    expect(observedActiveTurn("claude-code", claimed, undefined)).toBe("t1");
    expect(observedActiveTurn("codex", claimed, "t1")).toBe("t1");
    expect(observedActiveTurn("codex", claimed, undefined)).toBeNull();
    const closed = { ...claimed, turn_closed: "2026-12-01T00:00:00Z" };
    expect(observedActiveTurn("claude-code", closed, undefined)).toBeNull();
  });

  it("plays a case's prompts as one chat, and gives the judge the page it left", async () => {
    const work = fresh("work");
    playAgent(
      () => Effect.void,
      ({ say, hear, page, at }) =>
        Effect.gen(function* () {
          const shot = [{ type: "image", source: { data: "iVBO" } }];
          yield* say(toolUse("1", "Read", {}), toolResult("1", shot));
          yield* say(done("Stands at v2.", { total_cost_usd: 0.25 }));
          expect(yield* hear).toBe("Go ahead and do what needs doing next.");
          const now = fs.readFileSync(path.join(page, "index.html"), "utf8");
          const mended = now.replace(/<p id="approach-deadline">.*?<\/p>/, "");
          fs.writeFileSync(path.join(page, "index.html"), mended);
          yield* leaf(at, "page", "publish", page, "--text", "Batches of 200");
          // As a session's claim on the page does.
          fs.symlinkSync(page, path.join(at.state, "leaf", "claim.json"));
          yield* say(done("Dropped it to 200.", { total_cost_usd: 0.75 }));
        }),
    );
    const response = await run(
      hastened(executeUsabilityScenario("resume", REPO_ROOT, work)),
    );
    expect(response.output).toBe("Stands at v2.\n\nDropped it to 200.");
    expect([response.cost, response.tokenUsage]).toEqual([
      0.75,
      { prompt: 80, completion: 10, cached: 60 },
    ]);
    const { checks, diagnostics, texts } = response.metadata;
    expect(checks).toEqual({ completed: true, delivered: true });
    expect(diagnostics.phases.map(({ cost_usd }) => cost_usd)).toEqual([0.25, 0.5]);
    const evidence = JSON.parse(texts.evidence) as {
      readonly pages: ReadonlyArray<{
        readonly document: string;
        readonly events: ReadonlyArray<EventRecord>;
        readonly state: { readonly active: { readonly revision: number } };
      }>;
      readonly fixture: Readonly<Record<string, string>>;
      readonly trace: ReadonlyArray<{ readonly phase: number }>;
    };
    expect(evidence.pages).toHaveLength(1);
    expect(evidence.pages[0]!.state.active.revision).toBe(3);
    expect(evidence.pages[0]!.document).not.toContain("approach-deadline");
    expect(evidence.fixture["index.html"]).toContain("approach-deadline");
    expect(evidence.trace.map(({ phase }) => phase)).toEqual([1, 2]);
    expect(texts.evidence).not.toContain("iVBO");
    expect(fs.readFileSync(path.join(work, "prompt-1.txt"), "utf8")).toMatch(
      /Leaf page at \/.*\/cwd\/page, and/,
    );
    expect(fs.readdirSync(path.join(work, "pages", "0-page"))).not.toContain("widgets");
    expect(
      Object.values(JSON.parse(fs.readFileSync(path.join(work, "pages.json"), "utf8"))),
    ).toEqual(["pages/0-page"]);
  });

  /** Serve the fixture before the session opens, and say so once it has. */
  const handOver = ({ page, at }: PlayedAgent) =>
    Effect.gen(function* () {
      yield* leaf(at, "page", "publish", page, "--text", "Handed over").pipe(
        Effect.ignore,
      );
      yield* serveAt(at);
    });

  it("posts each round once the last one arrived, on the page as it then is", async () => {
    const work = fresh("work");
    const heard: Array<EventRecord> = [];
    playAgent(handOver, ({ say, page, inputs }) =>
      Effect.gen(function* () {
        yield* say(
          toolUse("0", "Bash", {}),
          toolResult("0", "served"),
          done("Served."),
        );
        for (const answer of ["22:00 UTC.", null]) {
          const [input] = yield* inputs;
          heard.push(input!);
          yield* open(page, [input!]);
          yield* say(toolUse("1", "Bash", {}), toolResult("1", "ok"));
          if (answer !== null) yield* reply(page, input!, answer);
          yield* say(done("Answered."));
        }
      }),
    );
    const response = await run(
      hastened(executeUsabilityScenario("elided", REPO_ROOT, work)),
    );
    expect(response.metadata.checks).toEqual({ completed: true, delivered: true });
    expect(response).not.toHaveProperty("error");
    // The first asks in the conversation the page leaves out, and the second answers the
    // agent's reply to it.
    const evidence = JSON.parse(response.metadata.texts.evidence) as {
      readonly pages: ReadonlyArray<{ readonly events: ReadonlyArray<EventRecord> }>;
    };
    const { events } = evidence.pages[0]!;
    const history = events.find((event) => event.kind === "comment")!;
    expect(history).toMatchObject({ anchor: { quote: "in the maintenance window" } });
    const named = (id: unknown) => events.find((event) => event.id === id)!;
    expect(named((heard[0] as JsonRecord)["parent"])["text"]).toContain(
      "Yes, a standard change",
    );
    expect(named((heard[1] as JsonRecord)["parent"])["text"]).toBe("22:00 UTC.");
    const round = ["eval_post", "eval_received", "assistant", "eval_first_tool_state"];
    expect(notes(work, "stream-1.jsonl")).toEqual([
      ...["assistant", "user", "eval_served", "result"],
      ...[...round, "user", "result"],
      ...[...round, "user", "result"],
    ]);
  });

  it("posts a round while the agent works, where the case asks for one", async () => {
    const work = fresh("work");
    playAgent(handOver, ({ say, page, inputs }) =>
      Effect.gen(function* () {
        yield* say(toolResult("0", "served"), done("Served."));
        const first = yield* inputs;
        yield* open(page, first);
        yield* say(toolUse("1", "Bash", {}), toolResult("1", "ok"));
        // Its turn ends only once the second round has reached it.
        const second = yield* inputs;
        yield* open(page, second);
        yield* say(toolUse("2", "Bash", {}), toolResult("2", "ok"), done("Both."));
      }),
    );
    const response = await run(
      hastened(executeUsabilityScenario("while-working", REPO_ROOT, work)),
    );
    expect(response.metadata.checks).toEqual({ completed: true, delivered: true });
    const posts = response.metadata.diagnostics.driver.filter(
      ({ type }) => type === "eval_post",
    );
    expect(posts.map(({ injection }) => injection)).toEqual(["idle", "running"]);
    const sent = JSON.parse(response.metadata.texts.evidence) as {
      readonly pages: ReadonlyArray<{ readonly events: ReadonlyArray<EventRecord> }>;
    };
    const comments = sent.pages[0]!.events.filter(({ kind }) => kind === "comment");
    expect(comments[0]!["text"]).toMatch(/^On [A-Z][a-z]+day \d/);
    expect(comments[1]).toMatchObject({
      anchor: { element: "dry-run", quote: "finished" },
    });
  });

  it("waits for what the page's server tells the agent of the page it drew", async () => {
    const work = fresh("work");
    playAgent(handOver, ({ say, page, inputs }) =>
      Effect.gen(function* () {
        yield* say(toolResult("0", "served"), done("Served."));
        const error = { code: "unmarkable", severity: "error", text: "no box" };
        yield* append(page, {
          ...{ kind: "render", author: "page", revision: 1, findings: [error] },
        });
        yield* open(page, yield* inputs);
        yield* say(toolUse("1", "Edit", {}), done("Fixed."));
      }),
    );
    const response = await run(
      hastened(executeUsabilityScenario("render-after-handover", REPO_ROOT, work)),
    );
    expect(response.metadata.checks).toEqual({ completed: true, delivered: true });
    expect(response).not.toHaveProperty("error");
  });

  it("tests nothing where the agent left the page's server nothing to tell", async () => {
    const work = fresh("work");
    playAgent(
      (agent) =>
        Effect.gen(function* () {
          yield* handOver(agent);
          const { at, page } = agent;
          const activated = (yield* readEvents(page)).at(-1)!["activation"] as string;
          const digest = `sha256:${activated.split("-")[1]}`;
          const home = ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: at.state });
          yield* writeRenderReading(page, digest, null, [], {}).pipe(
            Effect.provide(ConfigProvider.layer(home)),
          );
        }),
      ({ say }) => say(toolResult("0", "served"), done("Served.")),
    );
    const response = await run(
      hastened(executeUsabilityScenario("render-after-handover", REPO_ROOT, work)),
    );
    expect(response.metadata.checks).toEqual({ completed: true, delivered: false });
    expect(response.metadata.diagnostics.driver).toContainEqual(
      expect.objectContaining({ type: "eval_received", round: 1, events: [] }),
    );
    expect(response.error).toMatch(/^Not tested: .* nothing for Leaf to tell/);
    expect(response.metadata.reasons!.delivered).toBe(
      response.error!.slice("Not tested: ".length),
    );
  });
});

// ============================================================================
// Delivery
// ============================================================================

describe("delivery", () => {
  it("writes the same log on every run, longer than any harness hands over whole", async () => {
    const [[comment], [again]] = await run(
      Effect.all([deliveryComments("oversized"), deliveryComments("oversized")]),
    );
    expect(comment).toEqual(again);
    const lines = comment!.text.split("\n");
    const log = lines.slice(lines.findIndex((line) => /^\d\d:\d\d:\d\d /.test(line)));
    expect(log).toHaveLength(781);
    expect(log.filter((line) => line.includes(" FAIL "))).toEqual([
      expect.stringMatching(/^\d\d:\d\d:\d\d FAIL tests\/test_migrate\.py::/),
    ]);
    expect(log[695]).toContain(" FAIL ");
    expect(log[0]).toMatch(
      /^02:14:0\d PASS tests\/test_\w+\.py::test_\w+\[(sqlite|postgres)\] \d\.\d\ds$/,
    );
    expect(log.at(-1)).toMatch(/^== 779 passed, 1 failed in \d+\.0s ==$/);
    const limits = fs
      .globSync(path.join(REPO_ROOT, "server/agents/harnesses/*.ts"))
      .flatMap((file) => [
        ...fs.readFileSync(file, "utf8").matchAll(/hookContextBytes: ([\d_]+)/g),
      ])
      .map(([, bytes]) => Number(bytes!.replaceAll("_", "")));
    expect(limits).not.toEqual([]);
    expect(Buffer.byteLength(comment!.text)).toBeGreaterThan(Math.max(...limits));
  });

  it("checks what each case has", () => {
    expect(deliveryExpectedChecks("oversized")).toEqual(["injected", "replied-1"]);
    expect(deliveryExpectedChecks("during-work")).toEqual([
      "injected",
      ...["known", "steer", "followup", "during-verify"].map((n) => `replied-${n}`),
      "reached-during-verify",
      "task-correct",
    ]);
  });

  it("times the scenario's inputs, and lists those the log lacks", async () => {
    const at = freshPage("timed");
    const measured = await run(
      Effect.gen(function* () {
        yield* prepareReviewPage(at.arm, at.state, at.page);
        const comment = { kind: "comment", author: "user", revision: 1, text: "Why?" };
        const asked = yield* append(at.page, comment);
        const other = yield* append(at.page, comment);
        yield* open(at.page, [asked, other]);
        const answer = yield* reply(at.page, asked, "Because.");
        const until = Number(instantUs(answer.ts) / 1000n) + 1;
        const cutoff = BigInt(until) * 1000n;
        const { samples } = yield* pageTimings(at.page, {
          until: cutoff,
          records: () => Effect.undefined,
        });
        const inputs = [{ input_id: asked.id }, { input_id: "lost" }];
        return {
          row: samples.find(({ input_id }) => input_id === asked.id)!,
          ...(yield* captureMeasurements(at.page, inputs, until)),
        };
      }),
    );
    const { row, samples, observed_until } = measured;
    expect(samples).toEqual([
      { ...row, observed_until },
      { input_id: "lost", milestones: {}, observed_for_s: null },
    ]);
    expect(Object.keys(row.milestones)).toEqual(
      expect.arrayContaining(["opened", "first_reply", "answered"]),
    );
    expect(measured.unrecorded_inputs).toEqual(["lost"]);
    // The spread is over every input of the page, as the command reports it.
    expect(measured.answered).toMatchObject({ inputs: 2, observed: 1, missing: 1 });
    expect(measured.first_reply).toMatchObject({ inputs: 2, observed: 1 });
  });

  it("hands over the oversized comment, and reads the agent's edited answer", async () => {
    const work = fresh("work");
    let serving = "";
    playAgent(
      ({ at }) =>
        serveAt(at).pipe(Effect.tap((url) => Effect.sync(() => void (serving = url)))),
      ({ say, page, inputs }) =>
        Effect.gen(function* () {
          yield* say(toolResult("0", "served"), done("Served."));
          const [asked] = yield* inputs;
          expect(asked!["text"]).toContain("779 passed");
          yield* open(page, [asked!]);
          const answer = yield* reply(page, asked!, "test_migrate, I think.");
          yield* edit(page, answer, "test_index_backfill_resumes.");
          yield* say(
            done("Answered.", {
              total_cost_usd: null,
              model: "gpt-6.2-sol",
              usage: {
                ...{ input_tokens: 1000, cache_read_input_tokens: 5000 },
                ...{ cache_creation_input_tokens: 0, output_tokens: 200 },
              },
            }),
          );
        }),
    );
    const response = await run(
      hastened(
        executeDeliveryScenario("oversized", REPO_ROOT, work, { harness: "codex" }),
      ),
    );
    const { checks, diagnostics, texts } = response.metadata;
    expect(checks).toEqual({ injected: true, "replied-1": true });
    expect(texts["1"]).toBe("test_index_backfill_resumes.");
    expect(texts["page"]).toContain("triage-why");
    expect(response.output).toBe(JSON.stringify(texts));
    // The served turn's price is unknown, as is its model, and so is the total.
    expect(response).not.toHaveProperty("cost");
    expect(response.tokenUsage).toEqual({
      prompt: 6040,
      completion: 205,
      cached: 5030,
    });
    expect(diagnostics).toMatchObject({
      injections: [{ name: "1", turn_active: false }],
      timings: { unrecorded_inputs: [], answered: { observed: 1 } },
    });
    expect(notes(work, "stream.jsonl")).toEqual([
      ...["user", "eval_served", "result", "eval_post", "result"],
    ]);
    const kept = (name: string) => fs.readFileSync(path.join(work, name), "utf8");
    expect(JSON.parse(kept("diagnostics.json"))).toEqual(
      JSON.parse(JSON.stringify(diagnostics)),
    );
    expect(kept("index.html")).toBe(texts["page"]!);
    expect(kept("events.jsonl")).toContain("test_index_backfill_resumes.");
    await expect(fetch(serving)).rejects.toThrow();
  });

  it("posts during the workload's own operations, and checks the finished work", async () => {
    const work = fresh("work");
    playAgent(
      ({ at }) => serveAt(at),
      ({ say, hear, page, inputs, options }) =>
        Effect.gen(function* () {
          yield* say(toolResult("0", "served"), done("Served."));
          expect(yield* hear).toContain("Repair the suite-cost report");
          const lab = path.join(options.cwd, "suite_lab");
          const logOperation = Effect.fnUntraced(function* (operation: string) {
            const at = (yield* Clock.currentTimeMillis) / 1000;
            const log = path.join(lab, "operations.jsonl");
            fs.appendFileSync(log, `${JSON.stringify({ operation, at })}\n`);
          });
          yield* say(toolUse("1", "Bash", { command: "bun suite_lab.ts inspect" }));
          yield* logOperation("inspect");
          const answered = Effect.fnUntraced(function* (count: number) {
            for (let left = count; left > 0;) {
              const asked = yield* inputs;
              left -= asked.length;
              yield* open(page, asked);
              yield* Effect.forEach(asked, (input) => reply(page, input, "Noted."));
            }
          });
          yield* answered(3);
          yield* logOperation("verify");
          yield* answered(1);
          yield* logOperation("waited");
          yield* logOperation("verified");
          yield* say(toolResult("1", "done"), done("Repaired."));
        }),
    );
    const response = await run(
      hastened(executeDeliveryScenario("during-work", REPO_ROOT, work)),
    );
    const { checks, diagnostics } = response.metadata;
    expect(checks).toEqual({
      injected: true,
      "replied-known": true,
      "replied-steer": true,
      "replied-followup": true,
      "replied-during-verify": true,
      "reached-during-verify": true,
      // Nobody repaired the report, which the fixture's own check runs to find.
      "task-correct": false,
    });
    expect(diagnostics["task_result"]).toMatchObject({ exit_code: 1 });
    expect(diagnostics).toHaveProperty("task_snapshot_at");
    expect(fs.existsSync(path.join(work, "task", "report.ts"))).toBe(true);
  });

  it("keeps the evidence of a session that broke, and says what broke it", async () => {
    const work = fresh("work");
    playAgent(
      () => Effect.void,
      () => Effect.fail(userError("the harness broke")),
    );
    await expect(
      run(hastened(executeDeliveryScenario("oversized", REPO_ROOT, work))),
    ).rejects.toThrow("the harness broke");
    const kept = fs.readFileSync(path.join(work, "diagnostics.json"), "utf8");
    expect(JSON.parse(kept)).toMatchObject({
      error: "the harness broke",
      timings: { samples: [] },
    });
    expect(fs.existsSync(path.join(work, "index.html"))).toBe(true);
  });
});

// ============================================================================
// Arrangement
// ============================================================================

describe("arrangement", () => {
  it("states the task a judge reads, and the one later comparisons hold", () => {
    expect(arrangementExpectedChecks("document")).toEqual(["completed", "page"]);
    const inputs = comparisonInputs("queue", ["desktop", "phone"]);
    expect(inputs).toMatchObject({
      phases: { "": "4", _before_decision: "3" },
      author_phases: [1, 2, 3, 4],
      widths: { desktop: WINDOWS.desktop.size, phone: WINDOWS.phone.size },
    });
    expect(inputs.decision_task).toContain("Work through the queue");
    expect(inputs.brief).toContain(WINDOWS.phone.description);
    expect(inputs.brief).toContain("After the first version, the user wrote:");
    expect(inputs.brief).toContain(
      `"On ESC-4110 (Brightline Dental)'s suggested action: Brightline is on a Team trial`,
    );
    expect(brief("queue", "Routed it.")).toContain("<answer>\nRouted it.\n</answer>");
    expect(brief("queue")).toContain("<answer>\n(no answer)\n</answer>");
    expect(brief("queue")).toContain("After version 1, the user wrote:");
  });

  it("takes the clipboard, then the page's inputs, then what the user says it showed", () => {
    const made = { made: true, copies: ["first", "last"], copied: "shown" };
    const quiet = { ...made, copies: [] };
    const sent = [{ kind: "action" }];
    expect(decisionRoute(made, sent)).toEqual({ route: "copied", copied: "last" });
    expect(decisionRoute(quiet, sent)).toEqual({ route: "page", copied: null });
    expect(decisionRoute(quiet, [])).toEqual({ route: "copied", copied: "shown" });
    const typed = { route: "typed", copied: null };
    expect(decisionRoute({ ...quiet, copied: null }, [])).toEqual(typed);
    expect(decisionRoute({ ...made, made: false }, sent)).toEqual(typed);
  });

  it("finds the answer to the comment in its thread, or in chat on plain HTML", async () => {
    const at = freshPage("answered");
    const directory = fresh("run");
    const files = { subject: "document", payload: REPO_ROOT, directory, shots: "" };
    const inLeaf = evalRun(files);
    const inHtml = evalRun({ ...files, condition: "html" });
    await run(
      Effect.gen(function* () {
        yield* prepareReviewPage(at.arm, at.state, at.page);
        const answer = commentAnswer(inLeaf, "In chat.", at.page);
        expect(yield* answer).toBe("");
        const comment = { kind: "comment", author: "user", revision: 1, text: "Who?" };
        const asked = yield* append(at.page, comment);
        record(inLeaf, "comment", { event: asked.id });
        expect(yield* answer).toBe("");
        const said = yield* reply(at.page, asked, "unedited");
        yield* edit(at.page, said, "Mei Tanaka's team.");
        expect(yield* answer).toBe("Mei Tanaka's team.");
        expect(yield* commentAnswer(inHtml, "In chat.", at.page)).toBe("In chat.");
      }),
    );
  });

  const trace = { cost_usd: 0.5 } as Effect.Success<ReturnType<typeof decide>>["trace"];
  const decided = { made: true, copied: null, notes: "", copies: [], trace };

  it("plays a Leaf page's user through its phases, and takes their decision from the page", async () => {
    const work = fresh("work");
    const shots = fresh("shots");
    const messages: Array<string> = [];
    let viewed: unknown = null;
    vi.mocked(commentOnPassage).mockImplementationOnce((url, { quotes, text }) =>
      makePageClient(url)
        .post({ kind: "comment", attempt: "a-comment-on-peak-cpu", text })
        .pipe(
          Effect.map(({ attempt }) => ({
            ...{ route: "selection" as const, quote: quotes[0]!, revealed: null },
            attempt: attempt!,
          })),
        ),
    );
    vi.mocked(decide).mockImplementationOnce((url) =>
      makePageClient(url)
        .post({ kind: "comment", attempt: "a-decision-on-redis", text: "Option 1." })
        .pipe(Effect.as(decided)),
    );
    playAgent(
      ({ at, page }) =>
        Effect.gen(function* () {
          yield* prepareReviewPage(at.arm, at.state, page);
          yield* serveAt(at);
        }),
      ({ say, hear, page, at, inputs }) =>
        Effect.gen(function* () {
          const { server } = yield* readPageState(at.arm, at.state, page);
          yield* say(toolResult("0", "ok"), done(`Read it at ${server!.user_url}`));
          messages.push(yield* hear);
          viewed = yield* readArmReader(at);
          yield* say(done("Fits.", { total_cost_usd: 0.5 }));
          const [asked] = yield* inputs;
          yield* open(page, [asked!]);
          const answer = yield* reply(page, asked!, "I'll name them.");
          yield* say(done("Named.", { total_cost_usd: 0.75 }));
          messages.push(yield* hear);
          yield* edit(page, answer, "Named Mei Tanaka's team.");
          yield* say(done("Final.", { total_cost_usd: 1 }));
        }),
    );
    const response = await run(
      hastened(
        executeArrangementScenario("document", REPO_ROOT, work, {
          ...{ shots, viewports: ["desktop"], userHarness: "claude-code" },
        }),
      ),
    );
    expect(response).not.toHaveProperty("error");
    expect(messages[0]).toContain(WINDOWS.desktop.description);
    expect(viewed).toMatchObject({ viewport: { width: 1280, height: 800 } });
    expect(messages[1]).toMatch(/^I've made my decisions on the page\. Apply them/);
    expect(vi.mocked(decide).mock.calls[0]![3]).toMatchObject({
      harness: "claude-code",
    });
    expect(response.output).toContain("<answer>\nNamed Mei Tanaka's team.\n</answer>");
    expect([response.cost, response.tokenUsage]).toEqual([
      1.5,
      { prompt: 160, completion: 20, cached: 120 },
    ]);
    const { checks, diagnostics } = response.metadata;
    expect(checks).toEqual({ completed: true, page: true });
    expect(diagnostics).toMatchObject({
      ...{ handed_over: true, comment_delivered: true },
      comment: { route: "selection", attempt: "a-comment-on-peak-cpu", anchor: null },
      decision: {
        route: "page",
        gestures: [{ kind: "comment", text: "Option 1.", widget: null }],
        message: messages[1],
      },
      cost: { author: 1, harness: 0.5 },
      phases: {
        1: { page: path.join(work, "page-phase1") },
        3: { captures: { desktop: [path.join(shots, "p3-desktop-0.png")] } },
        4: {
          page: path.join(work, "page-phase4"),
          captures: { desktop: [path.join(shots, "p4-desktop-0.png")] },
        },
      },
    });
    expect(diagnostics.phases[2]).not.toHaveProperty("captures");
    expect(
      JSON.parse(fs.readFileSync(path.join(work, "comparison.json"), "utf8")),
    ).toEqual(JSON.parse(JSON.stringify(diagnostics.comparison)));
  });

  it("plays the same user in chat on plain HTML, pasting what the page gave them", async () => {
    const work = fresh("work");
    const messages: Array<string> = [];
    vi.mocked(decide).mockImplementationOnce((url) =>
      Effect.promise(async () => {
        expect(await (await fetch(url)).text()).toContain("Plain");
        return { ...decided, copies: ["Decision: option 1"] };
      }),
    );
    playAgent(
      ({ page }) =>
        Effect.sync(() => {
          fs.mkdirSync(page);
          fs.writeFileSync(path.join(page, "index.html"), html("Plain", "<p>v</p>"));
        }),
      ({ say, hear, options }) =>
        Effect.gen(function* () {
          expect([options.payload, options.dirs]).toEqual([undefined, undefined]);
          expect(options.prompt).not.toContain("Leaf");
          yield* say(done("Written."));
          for (const said of ["Fits.", "Named them.", "Final."]) {
            messages.push(yield* hear);
            yield* say(done(said));
          }
        }),
    );
    const options = { shots: fresh("shots"), condition: "html" };
    const response = await run(
      hastened(executeArrangementScenario("document", REPO_ROOT, work, options)),
    );
    expect(commentOnPassage).not.toHaveBeenCalled();
    expect(messages[1]).toMatch(
      /^On the recommendation's ask of the database owners: /,
    );
    expect(messages[2]).toContain("\n\nDecision: option 1\n\nApply them");
    expect(response.output).toContain("<answer>\nNamed them.\n</answer>");
    const { checks, diagnostics } = response.metadata;
    expect(checks).toEqual({ completed: true, page: true });
    expect(diagnostics).not.toHaveProperty("handed_over");
    expect(diagnostics.decision).toMatchObject({ route: "copied", gestures: [] });
  });

  it("answers for a session that broke with the phases it reached", async () => {
    const work = fresh("work");
    playAgent(
      () => Effect.void,
      ({ say, hear }) =>
        say(done("Written.")).pipe(
          Effect.andThen(hear),
          Effect.andThen(Effect.fail(userError("the harness broke"))),
        ),
    );
    const options = { shots: fresh("shots"), condition: "html" };
    const response = await run(
      hastened(executeArrangementScenario("document", REPO_ROOT, work, options)),
    );
    expect(response.error).toContain("no successful closing result");
    expect(response.metadata.checks).toEqual({ completed: false, page: false });
  });
});
