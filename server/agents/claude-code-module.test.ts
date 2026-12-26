/**
 * Leaf's Claude Code hooks module (`hooks/claude-code.ts`): band rendering and
 * keyboard actions, conversation row quieting, session renaming, hook/follower
 * pausing and recovery, step-limit env management, turn-end/line/summary/spawn
 * forks, and completion-backed thread titling.
 *
 * `tests/claude_code_driver.mjs` stands in for Claude Code around the real hook
 * module over real `bin/leaf` and live Effect server services.
 */
import { BunServices } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import {
  Cause,
  ConfigProvider,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Path,
  Queue,
  Scope,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import claudeCodeHooks from "../../hooks/hooks.json";
import { cmdPageState, type WholePageState } from "../commands/page-state";
import { LiveLayer } from "../live-layer";
import { startManagedPageServer } from "../pages/hosting";
import { FileLock } from "../platform/file-lock";
import { writeLeaseFd } from "../platform/fs-ops";
import { SCRUBBED_ENV, writeFile, writeStub } from "../platform/launcher-test-helpers";
import { SERVER_LOCK } from "../platform/leases";
import { readEnv } from "../platform/util";
import { withActivatedPage } from "../records/activation";
import { readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { cmdStamp } from "../records/stamping";
import { withPageTransaction } from "../records/transaction";
import { ServingRuntime } from "../serving/runtime";
import {
  PREVIEW,
  PREVIEW_FILE,
  SERVICE,
  SERVICE_FILE,
} from "../serving/service-record";
import { HandoverRunner, WakeNotifier } from "../serving/services";
import { payloadProvenance } from "../source/layer";
import { canonicalPath, KERNEL_PROTOCOL, launcher, pluginRoot } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { NUDGE_OPENING } from "./harnesses/types";
import { claimPage, createPage, makeHooksLayer } from "./hooks-test-helpers";
import { Sessions } from "./sessions";
import { Thread } from "./thread";

const TIMEOUT = "60 seconds" as const;
const HOOK = "hook --harness claude-code --if-claimed";
const LEAF_ENDED = 'printf . >> "$LEAF_RAN"';
const LIMIT = "CLAUDE_CODE_AUTO_BACKGROUND_TIMEOUT_MS";
const HANDED = JSON.stringify({
  hookSpecificOutput: { hookEventName: "E", additionalContext: "from Leaf" },
});
const FORK_USAGE = {
  input_tokens: 10,
  output_tokens: 20,
  cache_read_input_tokens: 1000,
  cache_creation_input_tokens: 0,
};
const ENDED = {
  answer: "Done.",
  durationMs: 1,
  isAborted: false,
  turnId: "t1",
} as const;
const STALE = "The cutoff now lives in jobs/cutoff.py:12, moved there in #881.";
const SCRUB: Readonly<Record<string, undefined>> = {
  ...SCRUBBED_ENV,
  SSH_CONNECTION: undefined,
  LEAF_RAN: undefined,
  CLAUDE_CODE_AUTO_BACKGROUND_TIMEOUT_MS: undefined,
};
const PAGE_HTML =
  '<!doctype html><html lang="en"><head><title>t</title></head><body><main>' +
  '<section id="plan"><h2>Plan</h2><p>The cutoff lives in ' +
  '<a href="https://example.test/jobs/backfill.py#L88"><code>jobs/backfill.py:88</code></a>.' +
  "</p></section></main></body></html>\n";
const utf8 = new TextEncoder();

type Obj = Record<string, unknown>;
type DrawnEl = {
  readonly tag: string;
  readonly props: Readonly<Obj>;
  readonly children: ReadonlyArray<DrawnNode>;
};
type DrawnNode = string | null | undefined | DrawnEl;
type BandPair = { readonly terminal: DrawnNode; readonly desktop: DrawnNode };
type TestEnv = Scope.Scope | BunServices.BunServices;

type TestStep = Effect.Effect<unknown, unknown, TestEnv>;

const eqJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const run = <A, E>(eff: Effect.Effect<A, E, TestEnv>) =>
  eff.pipe(Effect.scoped, Effect.provide(BunServices.layer));
const test = (name: string, f: () => Generator<TestStep, void, never>) =>
  it.live(name, () => run(Effect.gen(f)));
const testEach = <const T>(
  cases: ReadonlyArray<T>,
  name: string,
  f: (v: T) => Generator<TestStep, void, never>,
) => it.live.each(cases)(name, (v) => run(Effect.gen(() => f(v))));
const tempDir = FileSystem.FileSystem.use((fs) =>
  fs.makeTempDirectoryScoped({ prefix: "leaf-cc-" }),
);
const bounded = <A, E, R>(eff: Effect.Effect<A, E, R>, fail: string | (() => string)) =>
  eff.pipe(
    Effect.timeoutOrElse({
      duration: TIMEOUT,
      orElse: () => Effect.die(typeof fail === "function" ? fail() : fail),
    }),
  );

const makeInbox = <T>(name: string, stderr: () => string) =>
  Queue.unbounded<T>().pipe(
    Effect.map((q) => ({
      push: (v: T) => Queue.offer(q, v).pipe(Effect.asVoid),
      take: (what = name) =>
        bounded(Queue.take(q), () => {
          const err = stderr().trim();
          return err
            ? `timed out waiting for ${what}; stderr:\n${err}`
            : `timed out waiting for ${what}`;
        }),
      drain: () => Queue.clear(q),
    })),
  );
type Inbox<T> = Effect.Success<ReturnType<typeof makeInbox<T>>>;

const expectEmpty = <T>(box: Inbox<T>) =>
  box.drain().pipe(Effect.map((xs) => expect(xs).toEqual([])));
const expectOne = <T>(xs: ReadonlyArray<T>) => {
  expect(xs).toHaveLength(1);
  return xs[0]!;
};

const waitFor = <A, E, R>(
  read: Effect.Effect<A, E, R>,
  ok: (v: A) => boolean,
  fail: string,
) =>
  bounded(
    Effect.gen(function* () {
      while (true) {
        const v = yield* read;
        if (ok(v)) return v;
        yield* Effect.sleep("20 millis");
      }
    }),
    fail,
  );

const takeUntil = <T>(box: Inbox<T>, ok: (v: T) => boolean, fail: string) =>
  bounded(
    Effect.gen(function* () {
      while (true) {
        const v = yield* box.take(fail);
        if (ok(v)) return v;
      }
    }),
    fail,
  );

const isEl = (n: DrawnNode): n is DrawnEl =>
  typeof n === "object" && n !== null && "tag" in n;
const elements = (n: DrawnNode, tag: string): Array<DrawnEl> =>
  !isEl(n)
    ? []
    : [...(n.tag === tag ? [n] : []), ...n.children.flatMap((c) => elements(c, tag))];

/** Each page's line in the band, as its text and the addresses its links open. */
const bandLines = (band: DrawnNode, surface: "terminal" | "desktop") => {
  if (!isEl(band)) return [] as Array<Array<string>>;
  const md = (n: DrawnEl) => {
    const m = /^\[(.*)\]\((.*)\)$/.exec(String(n.props["text"] ?? ""));
    expect(m).not.toBeNull();
    return [m![1]!.replace(/\\(.)/g, "$1"), m![2]!] as const;
  };
  const text = (n: DrawnNode): string =>
    typeof n === "string"
      ? n
      : !isEl(n)
        ? ""
        : n.tag === "Markdown"
          ? md(n)[0]
          : n.children.map(text).join("");
  const href = (n: DrawnNode): Array<string> => {
    if (!isEl(n)) return [];
    if (n.tag === "Markdown") return [md(n)[1]];
    if (n.tag !== "Link") return n.children.flatMap(href);
    const t = String(n.props["href"] ?? "");
    return surface === "terminal" || /^(?:https:|http:\/\/localhost[:/])/.test(t)
      ? [t]
      : [];
  };
  return band.children
    .filter((l): l is Exclude<DrawnNode, null | undefined> => l != null)
    .map((l) => [text(l), ...href(l)]);
};

const startCC = Effect.fn(function* (
  session: string,
  options: Obj = {},
  stateHome?: string,
) {
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const driver = path.join(yield* pluginRoot(), "tests/claude_code_driver.mjs");
  const home = stateHome ?? path.join(yield* tempDir, "state");

  let stderr = "";
  const box = <T>(name: string) => makeInbox<T>(name, () => stderr);
  const answers = yield* box<Obj>("driver answer");
  const q = {
    diagnostics: yield* box<string>("diagnostic"),
    debug: yield* box<string>("debug log"),
    bands: yield* box<BandPair>("band"),
    pressed: yield* box<Obj>("press"),
    forks: yield* box<Obj>("fork"),
    steps: yield* box<Obj>("step"),
    completions: yield* box<Obj>("completion"),
    spawns: yield* box<Obj>("spawn"),
    environ: yield* box<Record<string, string | null>>("environ"),
    delivers: yield* box<string | null>("LEAF_DELIVERS"),
    commands: yield* box<Obj>("command"),
  };
  const stdinQ = yield* Queue.unbounded<Uint8Array, Cause.Done>();
  const handle = yield* spawner.spawn(
    ChildProcess.make("node", [driver, session, JSON.stringify(options)], {
      stdin: Stream.fromQueue(stdinQ),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...SCRUB, XDG_STATE_HOME: home },
      extendEnv: true,
    }),
  );

  yield* handle.stderr.pipe(
    Stream.decodeText(),
    Stream.runForEach((c) => Effect.sync(() => void (stderr += c))),
    Effect.ignore,
    Effect.forkScoped,
  );
  yield* handle.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.filter((l) => l.trim().length > 0),
    Stream.runForEach((line) => {
      const r = JSON.parse(line) as Obj;
      if ("diagnostic" in r) return q.diagnostics.push(String(r["diagnostic"]));
      if ("debug" in r) return q.debug.push(String(r["debug"]));
      if ("band" in r) return q.bands.push(r["band"] as BandPair);
      if ("forked" in r) return q.forks.push(r);
      if ("report" in r) return q.steps.push(r["report"] as Obj);
      if ("completed" in r) return q.completions.push(r["completed"] as Obj);
      if ("spawned" in r) return q.spawns.push(r["spawned"] as Obj);
      if ("command" in r) return q.commands.push(r["command"] as Obj);
      if ("copied" in r || "toast" in r) return q.pressed.push(r);
      if (typeof r["environ"] === "object" && r["environ"] !== null) {
        const e = r["environ"] as Record<string, string | null>;
        if ("LEAF_DELIVERS" in e) return q.delivers.push(e["LEAF_DELIVERS"] ?? null);
        return "LEAF_RAN" in e ? Effect.void : q.environ.push(e);
      }
      return answers.push(r);
    }),
    Effect.ignore,
    Effect.forkScoped,
  );

  let ended = false;
  const send = (line: Obj) =>
    Queue.offer(stdinQ, utf8.encode(`${JSON.stringify(line)}\n`)).pipe(Effect.asVoid);
  const read = () => answers.take();
  const emit = Effect.fnUntraced(function* (
    event: string,
    e: Obj | ReadonlyArray<Obj> = {},
  ) {
    yield* send({ emit: event, e });
    const answer = yield* read();
    expect(answer["event"]).toBe(event);
    return answer["result"];
  });
  const settle = () =>
    send({ flush: true }).pipe(
      Effect.andThen(read()),
      Effect.tap((ans) => Effect.sync(() => expect(ans).toEqual({ flushed: true }))),
      Effect.asVoid,
    );
  const quit = () =>
    ended
      ? Effect.void
      : Effect.suspend(() => {
          ended = true;
          return emit("session.end", { reason: "other", sessionId: session }).pipe(
            Effect.asVoid,
          );
        });

  // Run `session.end` before `spawner.spawn`'s finalizer kills the driver so followers exit cleanly.
  yield* Scope.addFinalizer(
    yield* Scope.Scope,
    quit().pipe(
      Effect.timeoutOption("5 seconds"),
      Effect.ignore,
      Effect.andThen(Queue.end(stdinQ).pipe(Effect.ignore)),
    ),
  );

  const pid = Number((yield* read())["pid"]);
  expect(Number.isInteger(pid) && pid > 0).toBe(true);
  const env = () => ({
    XDG_STATE_HOME: home,
    CLAUDE_CODE_SESSION_ID: session,
    CLAUDE_PID: String(pid),
  });
  return { ...q, session, pid, send, read, emit, settle, quit, env };
});

type CC = Effect.Success<ReturnType<typeof startCC>>;

const pageState = (pageDir: string) =>
  cmdPageState(pageDir).pipe(Effect.map((s) => s as WholePageState));

/** Hold a live `server.lock` lease and matching `service.json` without an HTTP server. */
const serveFake = Effect.fn(function* (pageDir: string, port: number) {
  const path = yield* Path.Path;
  const serverId = `test-server-${port}`;
  const lease = yield* (yield* FileLock).acquire(path.join(pageDir, SERVER_LOCK));
  yield* writeLeaseFd(lease.fd, serverId);
  const runtimeInfo = yield* payloadProvenance({ includePath: true });
  yield* SERVICE.write(path.join(pageDir, SERVICE_FILE), {
    host: "127.0.0.1",
    bind: "127.0.0.1",
    port,
    enabled: true,
    lifetime: "persistent",
    runtime: { ...runtimeInfo, protocol: KERNEL_PROTOCOL },
    serverId,
  });
});

const publishListing = Effect.fn(function* (
  pageDir: string,
  url = "http://127.0.0.1:1/?t=fixture",
) {
  const canonical = yield* canonicalPath(pageDir);
  const state = yield* pageState(canonical);
  const serverId = yield* (yield* FileSystem.FileSystem).readFileString(
    (yield* Path.Path).join(canonical, SERVER_LOCK),
  );
  const listing = {
    page: state.page,
    server_id: serverId,
    url,
    title: state.title,
    activity: state.activity,
  };
  yield* writeFile(
    (yield* StateHome).pageListingPath(canonical),
    `${JSON.stringify(listing)}\n`,
  );
  return listing;
});

const waitBand = (cc: CC) =>
  takeUntil(cc.bands, (p) => bandLines(p.terminal, "terminal").length > 0, "band");

const holdingPage = Effect.fn(function* (cc: CC, pageDir: string, publish = false) {
  const services = yield* Layer.build(makeHooksLayer(cc.env()));
  yield* claimPage(pageDir).pipe(Effect.provide(services));
  yield* serveFake(pageDir, 1).pipe(Effect.provide(services));
  yield* cc.emit("prompt.submit", { text: "hi" });
  yield* cc.emit("session.start", { cwd: pageDir, isInteractive: true });
  const listing = publish
    ? yield* publishListing(pageDir).pipe(Effect.provide(services))
    : undefined;
  return { services, listing };
});

const admit = (pageDir: string, ev: Readonly<Obj>) =>
  withPageTransaction(pageDir, {}, (txn) =>
    txn.appendAdmitted({ revision: 1, ...ev }).pipe(Effect.map((r) => r.record)),
  );

const withHeldPage = Effect.fn(function* (
  session: string,
  options: Obj | ((pageDir: string) => Obj) = {},
  publish = false,
) {
  const dir = yield* tempDir;
  const pageDir = yield* createPage(dir, PAGE_HTML);
  const cc = yield* startCC(
    session,
    typeof options === "function" ? options(pageDir) : options,
    (yield* Path.Path).join(dir, "state"),
  );
  const { services } = yield* holdingPage(cc, pageDir, publish);
  if (publish) yield* waitBand(cc);
  return {
    pageDir,
    cc,
    admit: (ev: Readonly<Obj>) => admit(pageDir, ev).pipe(Effect.provide(services)),
    state: () => pageState(pageDir).pipe(Effect.provide(services)),
    queuedLines: () =>
      Sessions.use((s) => s.readState(cc.session)).pipe(
        Effect.provide(services),
        Effect.map((st) => st?.queuedLines ?? []),
      ),
  };
});

const withServedPage = Effect.fn(function* (
  session: string,
  options: Obj = {},
  cfg?: { readonly stamp?: string; readonly submitPrompt?: boolean },
) {
  const dir = yield* tempDir;
  const pageDir = yield* createPage(dir, PAGE_HTML);
  const cc = yield* startCC(session, options, (yield* Path.Path).join(dir, "state"));
  const base = LiveLayer.pipe(
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(cc.env()))),
    Layer.provideMerge(BunServices.layer),
  );
  const unread = Layer.succeed(HandoverRunner, {
    runRenderPass: () =>
      Effect.succeed({
        outcome: "unread",
        dataVersion: null,
        findings: [],
        visuals: {},
        findingCodes: [],
      }),
  });
  const services = yield* Layer.build(
    Layer.mergeAll(ServingRuntime.layer, WakeNotifier.liveLayer, unread).pipe(
      Layer.provideMerge(base),
    ),
  );
  yield* claimPage(pageDir).pipe(Effect.provide(services));
  if (cfg?.stamp) yield* cmdStamp(pageDir, cfg.stamp).pipe(Effect.provide(services));
  const server = yield* startManagedPageServer(pageDir, {
    host: "127.0.0.1",
    bind: "127.0.0.1",
    port: 0,
    lifetime: "persistent",
  }).pipe(Effect.provide(services));
  if (cfg?.submitPrompt) yield* cc.emit("prompt.submit", { text: "hi" });
  yield* cc.emit("session.start", { cwd: pageDir, isInteractive: true });
  return { pageDir, cc, services, server };
});

const withPlugin = Effect.fn(function* (
  session: string,
  setup: (
    dir: string,
  ) => Effect.Effect<unknown, unknown, FileSystem.FileSystem | Path.Path>,
  options: Obj = {},
  start = false,
) {
  const dir = yield* tempDir;
  yield* setup(dir);
  const cc = yield* startCC(session, { pluginRoot: dir, ...options });
  if (start) yield* cc.emit("session.start", { cwd: dir, isInteractive: true });
  return { dir, cc };
});

const eventsOf = (pageDir: string, kind: string) =>
  readEvents(pageDir).pipe(Effect.map((evs) => evs.filter((ev) => ev.kind === kind)));

const readIfExists = (file: string) =>
  FileSystem.FileSystem.use((fs) =>
    fs
      .exists(file)
      .pipe(
        Effect.flatMap((ok) => (ok ? fs.readFileString(file) : Effect.succeed(""))),
      ),
  );

const expectBand = (cc: CC, expected: Array<Array<string>>) =>
  takeUntil(
    cc.bands,
    (d) =>
      eqJson(bandLines(d.terminal, "terminal"), expected) &&
      eqJson(bandLines(d.desktop, "desktop"), expected),
    `band ${JSON.stringify(expected)}`,
  );

const waitPause = (
  cc: CC,
  says = "Leaf paused · Tries again at your next message or /reload-plugins.",
) => expectBand(cc, [[says]]);

const takeDebug = (cc: CC, prefix: string) =>
  takeUntil(cc.debug, (l) => l.startsWith(prefix), prefix);
const writeLeaf = (dir: string, body: string) =>
  Path.Path.use((p) => writeStub(p.join(dir, "bin/leaf"), body));
const stubPages = (dir: string, payload: Obj) =>
  writeLeaf(
    dir,
    `case "$*" in *--pages*)\n  echo '${JSON.stringify(payload)}'\n  exec sleep 60;;\nesac`,
  );

const recordLauncher = (root: string, then = "", waiting = false) =>
  writeLeaf(
    root,
    `payload=$(cat); printf '%s\\t%s\\n' "$*" "$payload" >> '${root}/launches'\n` +
      `case "$*" in *--pages*) ${waiting ? `echo '${JSON.stringify({ pages: [], do: [], waiting: true })}'; exec sleep 60` : "exit 0"};; esac\n${then}`,
  );

const readLaunches = Effect.fn(function* (root: string, follower = false) {
  const text = yield* readIfExists((yield* Path.Path).join(root, "launches"));
  return text
    .split("\n")
    .filter((l) => l.length > 0)
    .map((l) => {
      const i = l.indexOf("\t");
      return [l.slice(0, i), JSON.parse(l.slice(i + 1)) as Obj] as const;
    })
    .filter(([args]) => args.endsWith("--pages") === follower);
});
const launchArgs = (root: string) =>
  readLaunches(root).pipe(Effect.map((ls) => ls.map(([a]) => a)));

const call = (command: string, toolUseId = "u", more: Obj = {}): Obj => ({
  tool: "Bash",
  command,
  tool_use_id: toolUseId,
  ...more,
});

const staleFinding = (page: string) => ({
  kind: "stale",
  page,
  summary: STALE,
  quote: "The cutoff is in jobs/cutoff.py now.",
  edit: null,
});

const samplePage = (overrides: Obj & { readonly activity?: Obj } = {}) => ({
  page_key: "k",
  url: "http://127.0.0.1:1/?t=k",
  title: "Release",
  questions: 0,
  question_names: [] as Array<string>,
  threads: { open: 0, unread: 0 },
  preview: false,
  ...overrides,
  activity: {
    presence: "here",
    state: "waiting",
    reason: null,
    intervention: null,
    detail: "",
    ...overrides.activity,
  },
});

describe("agents/claude-code-module", () => {
  test("leaves' own rows in the conversation stay quiet", function* () {
    const summary = expectOne(
      claudeCodeHooks.hooks.Stop.flatMap((e) => e.hooks)
        .filter((h) => h.asyncRewake)
        .map((h) => h.rewakeSummary),
    );
    const cc = yield* startCC("cc-rows");
    const drawn = (origin: Obj, text: string, isExpanded = false) =>
      cc
        .emit("ui.render:UserMessage", {
          component: "UserMessage",
          props: { text, origin, isExpanded },
        })
        .pipe(
          Effect.map((res) =>
            eqJson(res, {
              component: "UserMessage",
              props: { text, origin, isExpanded },
            })
              ? "engine"
              : res,
          ),
        );
    const wake = { kind: "task-notification" };
    expect(yield* drawn(wake, summary)).toEqual({
      tag: "Box",
      props: {},
      children: [],
    });
    expect(yield* drawn({ kind: "peer" }, `${NUDGE_OPENING}p has new input`)).toEqual({
      tag: "Text",
      props: { dimColor: true },
      children: [summary],
    });
    expect(yield* drawn(wake, summary, true)).toBe("engine");
    expect(yield* drawn(wake, "Stop hook feedback")).toBe("engine");
    expect(yield* drawn({ kind: "composer" }, "hello")).toBe("engine");
  });

  testEach(
    ["local", "wsl", "ssh"] as const,
    "the band opens a page from the keyboard (%s)",
    function* (where) {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* tempDir;
      const pageDir = yield* createPage(dir, PAGE_HTML);
      const [opened, binDir] = [path.join(dir, "opened"), path.join(dir, "bin")];
      for (const opener of where === "wsl" ? ["rundll32.exe"] : ["open", "xdg-open"]) {
        yield* writeStub(
          path.join(binDir, opener),
          `for last; do :; done\nprintf %s "$last" > '${opened}'`,
        );
      }
      const ssh = where === "ssh";
      const env: Record<string, string> = {
        PATH: `${binDir}:${(yield* readEnv("PATH")) ?? "/usr/bin:/bin"}`,
        ...(ssh ? { SSH_CONNECTION: "192.0.2.1 50000 192.0.2.2 22" } : {}),
      };
      const cc = yield* startCC("cc-open", { env }, path.join(dir, "state"));
      const { listing } = yield* holdingPage(cc, pageDir, true);
      const btn = expectOne(elements((yield* waitBand(cc)).terminal, "Button"));
      expect([btn.props["label"], btn.props["autoFocus"]]).toEqual([
        ssh ? "[copy link]" : "[open]",
        true,
      ]);
      yield* cc.send({ press: btn.props["key"] });
      if (ssh) {
        expect(yield* cc.pressed.take()).toEqual({ copied: listing!.url });
        expect(yield* cc.pressed.take()).toEqual({
          toast: `Copied the link to ${listing!.title}`,
        });
        expect(yield* fs.exists(opened)).toBe(false);
      } else {
        yield* waitFor(
          readIfExists(opened),
          (a) => a === listing!.url,
          "opened nothing",
        );
        yield* expectEmpty(cc.pressed);
      }
    },
  );

  test("the band lists questions under a page's line and folds it back", function* () {
    const url = "http://127.0.0.1:1/?t=k";
    const page = samplePage({
      url,
      questions: 3,
      question_names: ["Which route?", "Poll interval"],
      threads: { open: 2, unread: 1 },
      activity: { state: "running", detail: "Writing the notes" },
    });
    const { cc } = yield* withPlugin(
      "cc-listed",
      (d) => stubPages(d, { pages: [page], do: [] }),
      {},
      true,
    );
    const buttons = (exp: Array<Array<string>>) =>
      expectBand(cc, exp).pipe(
        Effect.map((d) =>
          Object.fromEntries(
            elements(d.terminal, "Button").map((b) => [
              String(b.props["label"]),
              String(b.props["key"]),
            ]),
          ),
        ),
      );
    const folded = [
      ["Leaf Release · Questions 3: Which route? · Writing the notes · 1 unread", url],
    ];
    yield* cc.send({ press: (yield* buttons(folded))["[more]"] });
    const listed = yield* buttons([
      ["Leaf Release · Writing the notes · 1 unread", url],
      ["Questions 3: Which route?"],
      ["Poll interval"],
    ]);
    yield* cc.send({ press: listed["[less]"] });
    yield* expectBand(cc, folded);
  });

  test("the band warns when an unheld page needs reclaim", function* () {
    const pages = [
      samplePage({
        page_key: "k-reclaim",
        url: "http://127.0.0.1:1/?t=k1",
        title: "Reclaim",
        activity: { presence: "gone", intervention: "reclaim" },
      }),
      samplePage({
        page_key: "k-idle",
        url: "http://127.0.0.1:2/?t=k2",
        title: "Idle",
        activity: { presence: "gone", state: "idle" },
      }),
    ];
    const { cc } = yield* withPlugin(
      "cc-reclaim",
      (d) => stubPages(d, { pages, do: [] }),
      {},
      true,
    );
    const exp = [
      ["Leaf Reclaim", pages[0]!.url],
      ["Leaf Idle", pages[1]!.url],
    ];
    const drawn = yield* takeUntil(
      cc.bands,
      (p) => eqJson(bandLines(p.terminal, "terminal"), exp),
      "reclaim",
    );
    const tones = elements(drawn.terminal, "Text")
      .filter((n) => eqJson(n.children, ["Leaf"]))
      .map((n) => n.props["color"]);
    expect(tones).toEqual(["warning", "inactive"]);
  });

  testEach(
    [true, false] as const,
    "the module renames the session to show its questions count (option=%s)",
    function* (option) {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const page = samplePage({
        questions: 2,
        question_names: ["Which route?", "Poll interval"],
      });
      const [bare, title] = ["Release notes", "🍃2 Release notes"];
      const steps: ReadonlyArray<string | readonly [string, string | null]> = [
        ["Release one", title],
        ["Release two", title],
        ["Release three", null],
        "turn.start",
        ["Release four", bare],
        ["Release five", null],
        "turn.complete",
        "turn.start",
        ["Release six", bare],
        "turn.complete",
        ["Release seven", null],
        ["Release eight", title],
      ];
      const listings = steps.filter(
        (s): s is readonly [string, string | null] => typeof s !== "string",
      );
      const { dir, cc } = yield* withPlugin(
        "cc-titled",
        (d) => {
          const lines = ['case "$*" in *--pages*)'];
          for (const [n, [shown, name]] of listings.entries()) {
            const listed = {
              pages: [{ ...page, title: shown }],
              do: [],
              ...(name ? { title: name } : {}),
            };
            if (n > 0)
              lines.push(
                `  while [ ! -e '${path.join(d, String(n))}' ]; do sleep 0.02; done`,
              );
            lines.push(`  echo '${JSON.stringify(listed)}'`);
          }
          return writeLeaf(d, [...lines, "  exec sleep 60;;", "esac"].join("\n"));
        },
        { pluginOptions: { questions_in_title: option } },
        true,
      );
      const renames: Array<readonly [string, Obj]> = [];
      for (const step of steps) {
        if (typeof step === "string") {
          yield* cc.emit(step, step === "turn.complete" ? { reason: "aborted" } : {});
        } else {
          const n = listings.indexOf(step);
          if (n > 0) yield* fs.writeFileString(path.join(dir, String(n)), "");
          yield* takeUntil(
            cc.bands,
            (p) =>
              bandLines(p.terminal, "terminal").some((l) =>
                l[0]!.startsWith(`Leaf ${step[0]}`),
              ),
            step[0],
          );
        }
        yield* cc.settle();
        const label = typeof step === "string" ? step : step[0];
        for (const cmd of yield* cc.commands.drain()) renames.push([label, cmd]);
      }
      expect(renames).toEqual(
        option
          ? [
              ["Release one", { command: "rename", args: title }],
              ["turn.complete", { command: "rename", args: bare }],
              ["Release eight", { command: "rename", args: title }],
            ]
          : [],
      );
    },
  );

  testEach(
    ["exit", "startup", "spawn"] as const,
    "a failed pages follower reports its diagnostics (%s)",
    function* (failure) {
      const { cc } = yield* withPlugin(
        "cc-failure",
        (d) =>
          failure === "exit"
            ? writeLeaf(
                d,
                "printf 'error: launcher failed\\nhint: try\\n' >&2\nexit 255",
              )
            : Effect.void,
        { throwSpawn: failure === "spawn" },
        true,
      );
      const diag = yield* cc.diagnostics.take();
      if (failure === "spawn")
        expect(diag).toBe(
          "the pages follower could not start: Error: host cannot spawn",
        );
      else if (failure === "startup") {
        expect(diag.startsWith("the pages follower failed: ")).toBe(true);
        expect(diag).toContain("bin/leaf");
      } else
        expect(diag).toBe(
          "the pages follower exited with code 255: error: launcher failed\nhint: try",
        );
      yield* waitPause(cc);
    },
  );

  test("native Windows is told that Leaf cannot run there", function* () {
    const { dir, cc } = yield* withPlugin(
      "cc-windows",
      recordLauncher,
      { env: { OS: "Windows_NT" } },
      true,
    );
    yield* cc.emit("prompt.submit", { text: "hi" });
    yield* cc.emit("prompt.submit", { text: "hi" });
    expect(yield* cc.diagnostics.take()).toContain("native Windows can't run it");
    yield* waitPause(cc, "Leaf paused · Native Windows can't run it.");
    yield* cc.settle();
    yield* expectEmpty(cc.diagnostics);
    expect(yield* readLaunches(dir)).toEqual([]);
    expect(yield* readLaunches(dir, true)).toEqual([]);
  });

  test("the module runs leaf hook at each event its delivery reads", function* () {
    const dir = yield* tempDir;
    yield* recordLauncher(
      dir,
      `case "$*" in *--if-claimed*) echo '${HANDED}';; esac\n`,
    );
    const removed = (yield* Path.Path).join(dir, "merged-worktree");
    const cc = yield* startCC("cc-hooks", {
      pluginRoot: dir,
      promptId: "p1",
      cwd: removed,
    });
    const launched = (ev: string) => ({
      hook_event_name: ev,
      session_id: cc.session,
      transcript_path: "",
      cwd: removed,
      prompt_id: "p1",
    });
    expect(
      yield* cc.emit("prompt.submit", { text: "hi", context: ["beneath"] }),
    ).toEqual({
      text: "hi",
      context: ["beneath", "from Leaf"],
    });
    expect(yield* readLaunches(dir)).toEqual([[HOOK, launched("UserPromptSubmit")]]);

    yield* cc.emit("tool.call", call("ls"));
    expect(yield* readLaunches(dir)).toHaveLength(1);

    const cmd = call(`leaf() { ${LEAF_ENDED}; }\nleaf page state x`, "u", {
      runs: true,
    });
    expect(yield* cc.emit("tool.call", cmd)).toEqual({
      ...cmd,
      context: ["from Leaf"],
    });
    expect((yield* readLaunches(dir)).slice(1)).toEqual([
      ["hook --harness claude-code", launched("PreToolUse")],
      [HOOK, launched("PostToolBatch")],
    ]);

    for (const reason of ["aborted", "error"])
      yield* cc.emit("turn.complete", { reason });
    expect((yield* readLaunches(dir)).slice(3)).toEqual([[HOOK, launched("Stop")]]);

    yield* cc.emit("session.end", { reason: "clear", sessionId: cc.session });
    expect((yield* readLaunches(dir)).at(-1)).toEqual([
      "session-end",
      { hook_event_name: "SessionEnd", session_id: cc.session },
    ]);
    yield* expectEmpty(cc.diagnostics);
  });

  test("a turn ends under its own prompt before the prompt queued behind it", function* () {
    const { dir, cc } = yield* withPlugin("cc-queued", recordLauncher, {
      promptId: "p1",
    });
    yield* cc.emit("turn.start");
    yield* cc.send({ emit: "turn.complete", e: { reason: "error" }, behind: "p2" });
    yield* cc.read();
    expect(
      (yield* readLaunches(dir)).map(([, p]) => [p["hook_event_name"], p["prompt_id"]]),
    ).toEqual([
      ["Stop", "p1"],
      ["UserPromptSubmit", "p2"],
    ]);
  });

  test("what waits goes with the last of the calls running together", function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* tempDir;
    const [picked, handing, hold, released] = [
      "picked",
      "handing",
      "hold",
      "released",
    ].map((n) => path.join(dir, n)) as [string, string, string, string];
    yield* recordLauncher(
      dir,
      `[ -e '${picked}' ] && exit 0\ntouch '${handing}'\n` +
        `if [ -e '${hold}' ]; then until [ -e '${released}' ]; do sleep 0.01; done; fi\n` +
        `touch '${picked}'; echo '${HANDED}'\n`,
      true,
    );
    const cc = yield* startCC("cc-waits", { pluginRoot: dir });
    yield* cc.emit("session.start", {});
    yield* waitFor(
      cc.emit("tool.call", call("ls")).pipe(Effect.map((r) => r as Obj)),
      (r) => eqJson(r["context"], ["from Leaf"]),
      "call never brought listing",
    );

    const before = (yield* readLaunches(dir)).length;
    yield* fs.remove(picked);
    const [first, last] = [call("ls", "u1"), call("pwd", "u2")];
    const brought = yield* cc.emit("tool.call", [first, last]);
    expect(
      eqJson(brought, [{ ...first, context: ["from Leaf"] }, last]) ||
        eqJson(brought, [first, { ...last, context: ["from Leaf"] }]),
    ).toBe(true);
    expect(yield* readLaunches(dir)).toHaveLength(before + 1);

    for (const u of [
      call("ls", "u", { deny: "refused" }),
      call("ls", "u", { agentId: "a1" }),
    ])
      expect(yield* cc.emit("tool.call", u)).toEqual(u);
    expect(yield* readLaunches(dir)).toHaveLength(before + 1);

    yield* fs.remove(picked);
    yield* fs.remove(handing);
    yield* fs.writeFileString(hold, "");
    const second = call(`touch '${released}'`, "u2", { runs: true });
    expect(yield* cc.emit("tool.call", [first, { ...second, after: handing }])).toEqual(
      [{ ...first, context: ["from Leaf"] }, second],
    );
  });

  testEach(
    [
      { template: "{leaf} page state {page}", ran: true },
      { template: "cd / && {leaf} page state {page}", ran: true },
      { template: "L={leaf}; $L page state {page}", ran: true },
      { template: 'lf() { {leaf} "$@"; }; lf page state {page}', ran: true },
      { template: "sh -c '{leaf} page state {page}'", ran: true },
      { template: "echo {leaf} page state {page}", ran: false },
    ] as const,
    "a command that ran leaf is noticed however it is spelled ($template)",
    function* ({ template, ran }) {
      const { dir, cc } = yield* withPlugin("cc-spelled", recordLauncher);
      const pageDir = yield* createPage(dir, PAGE_HTML);
      yield* cc.emit("turn.start");
      const followers = yield* waitFor(
        readLaunches(dir, true),
        (s) => s.length > 0,
        "no follower",
      );
      const line = template
        .replaceAll("{leaf}", yield* launcher())
        .replaceAll("{page}", pageDir);
      yield* cc.emit("tool.call", call(line, "u", { runs: true }));
      yield* cc.emit("tool.call", call("ls"));
      expect((yield* launchArgs(dir)).filter((a) => a === HOOK)).toEqual(
        ran ? [HOOK] : [],
      );
      if (ran)
        yield* waitFor(
          readLaunches(dir, true),
          (s) => s.length > followers.length,
          "no new follower",
        );
    },
  );

  test("only a command that runs leaf gets Leaf's hook before it", function* () {
    const { dir, cc } = yield* withPlugin("cc-matcher", recordLauncher);
    const runs = [
      "leaf page state x",
      "cd /x && leaf page claim p",
      '"$CLAUDE_PLUGIN_ROOT/bin/leaf" hook',
      "x=$(leaf page state p)",
      "echo a | leaf wait",
      "leaf",
    ];
    const mentions = [
      "rg leaf src",
      'git commit -m "fix leaf hook"',
      "ls ~/leaf",
      "leafy",
    ];
    for (const [i, cmd] of [...runs, ...mentions].entries())
      yield* cc.emit("tool.call", call(cmd, `u${i}`));
    expect(
      (yield* launchArgs(dir)).filter((a) => !a.includes("--if-claimed")),
    ).toHaveLength(runs.length);
  });

  test("a subagent's call leaves the main thread's leaf command noticed", function* () {
    const path = yield* Path.Path;
    const { dir, cc } = yield* withPlugin("cc-beside", recordLauncher);
    yield* cc.emit("prompt.submit", { text: "hi" });
    const before = yield* launchArgs(dir);
    const [wrote, seen, launches] = ["wrote", "seen", "launches"].map((n) =>
      path.join(dir, n),
    );
    // `s1` starts once `leaf` wrote `LEAF_RAN`; its `noticeLeaf` starts the first
    // follower (`--pages` in `launches`), proving `s1` read `LEAF_RAN` before `m1` ends.
    yield* cc.emit("tool.call", [
      call(
        `${LEAF_ENDED}; touch '${wrote}'; until [ -e '${seen}' ]; do sleep 0.01; done`,
        "m1",
        {
          runs: true,
        },
      ),
      call("true", "s1", { agentId: "a1", after: wrote }),
      call(
        `until grep -q -- --pages '${launches}' 2>/dev/null; do sleep 0.01; done; touch '${seen}'`,
        "s2",
        { agentId: "a1", after: wrote, runs: true },
      ),
    ]);
    expect(yield* launchArgs(dir)).toEqual([...before, HOOK]);
  });

  testEach(
    [
      "exit/prompt",
      "exit/reload",
      "missing/prompt",
      "missing/reload",
      "garbled/prompt",
      "garbled/reload",
    ] as const,
    "a failed hook pauses the module's launches until one succeeds (%s)",
    function* (pair) {
      const [failure, retry] = pair.split("/") as [
        "exit" | "missing" | "garbled",
        "prompt" | "reload",
      ];
      const fs = yield* FileSystem.FileSystem;
      const { dir, cc } = yield* withPlugin("cc-hook-failure", (d) =>
        failure === "exit"
          ? recordLauncher(d, "echo 'error: broken' >&2\nexit 1\n")
          : failure === "garbled"
            ? recordLauncher(d, "echo 'not a hook output'\n")
            : Effect.void,
      );
      const prompt = { text: "hi" };
      expect(yield* cc.emit("prompt.submit", prompt)).toEqual(prompt);
      expect([yield* cc.delivers.take(), yield* cc.delivers.take()]).toEqual([
        String(cc.pid),
        null,
      ]);
      const diag = yield* cc.diagnostics.take();
      if (failure === "exit")
        expect(diag).toBe(
          "Leaf's UserPromptSubmit hook exited with code 1: error: broken",
        );
      else {
        expect(diag.startsWith("Leaf's UserPromptSubmit hook failed: ")).toBe(true);
        if (failure === "missing") expect(diag).toContain("bin/leaf");
      }
      yield* waitPause(cc);

      expect(yield* cc.emit("prompt.submit", prompt)).toEqual(prompt);
      const manual = call("leaf --help");
      expect(yield* cc.emit("tool.call", manual)).toEqual(manual);
      yield* cc.emit("turn.start");
      yield* cc.emit("turn.complete", { reason: "answer" });
      yield* cc.settle();
      expect(yield* readLaunches(dir)).toHaveLength(failure === "missing" ? 0 : 2);
      expect(yield* readLaunches(dir, true)).toEqual([]);
      yield* expectEmpty(cc.steps);

      yield* fs.remove((yield* Path.Path).join(dir, "launches"), { force: true });
      yield* recordLauncher(dir);
      yield* expectEmpty(cc.delivers);
      if (retry === "reload") {
        const req = { command: "reload-plugins", args: "--force" };
        expect(yield* cc.emit("command.run", req)).toEqual(req);
        expect(yield* cc.delivers.take()).toBe(String(cc.pid));
      }
      yield* cc.emit("prompt.submit", prompt);
      if (retry === "prompt") {
        expect(yield* cc.delivers.take()).toBe(String(cc.pid));
        yield* cc.emit("turn.start");
      }
      expect(yield* launchArgs(dir)).toEqual([HOOK]);
      yield* waitFor(
        readLaunches(dir, true),
        (s) => s.length > 0,
        "follower did not restart",
      );
      yield* expectEmpty(cc.diagnostics);
    },
  );

  test("a hook that fails every turn is reported once", function* () {
    const { cc } = yield* withPlugin("cc-stop-failure", (d) =>
      recordLauncher(
        d,
        'case "$payload" in *Stop*) echo "error: broken" >&2; exit 1;; esac\n',
      ),
    );
    for (let i = 0; i < 2; i += 1) {
      yield* cc.emit("prompt.submit", { text: "hi" });
      expect(yield* cc.delivers.take()).toBe(String(cc.pid));
      yield* cc.emit("turn.complete", { reason: "answer" });
      expect(yield* cc.delivers.take()).toBeNull();
    }
    yield* cc.settle();
    expect(yield* cc.diagnostics.take()).toBe(
      "Leaf's Stop hook exited with code 1: error: broken",
    );
    yield* expectEmpty(cc.diagnostics);
  });

  test("each way a prompt's hook fails is reported once until it works", function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* tempDir;
    const [fault, delivers] = [path.join(dir, "fault"), path.join(dir, "delivers")];
    yield* recordLauncher(
      dir,
      `echo "$LEAF_DELIVERS" >> '${delivers}'\n[ ! -e '${fault}' ] || { cat '${fault}' >&2; exit 1; }\n`,
    );
    const cc = yield* startCC("cc-failures", { pluginRoot: dir });
    const prompts = ["ENOSPC", "ENOSPC", "EACCES", "EACCES", null, "ENOSPC", null];
    for (const why of prompts) {
      if (why !== null) yield* fs.writeFileString(fault, why);
      else yield* fs.remove(fault, { force: true });
      yield* cc.emit("prompt.submit", { text: "hi" });
    }
    yield* cc.settle();
    expect(yield* cc.diagnostics.drain()).toEqual(
      ["ENOSPC", "EACCES", "ENOSPC"].map(
        (w) => `Leaf's UserPromptSubmit hook exited with code 1: ${w}`,
      ),
    );
    expect((yield* fs.readFileString(delivers)).trim().split(/\s+/)).toEqual(
      Array.from({ length: prompts.length }, () => String(cc.pid)),
    );
  });

  test("a leaf command that runs ends the pause", function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* tempDir;
    const pageDir = yield* createPage(dir, PAGE_HTML);
    const mended = path.join(dir, "mended");
    const stub = yield* writeLeaf(
      dir,
      `[ -e '${mended}' ] || { echo 'Leaf needs bun' >&2; exit 127; }\nexec '${yield* launcher()}' "$@"`,
    );
    const cc = yield* startCC(
      "cc-mended",
      { pluginRoot: dir },
      path.join(dir, "state"),
    );
    const services = yield* Layer.build(makeHooksLayer(cc.env()));
    yield* cc.emit("session.start", { cwd: dir, isInteractive: true });
    expect(yield* cc.diagnostics.take()).toBe(
      "the pages follower exited with code 127: Leaf needs bun",
    );
    yield* waitPause(cc);
    const claim = call(`${stub} page claim ${pageDir}`, "u", { runs: true });
    yield* cc.emit("tool.call", claim);
    yield* cc.settle();
    yield* expectEmpty(cc.bands);

    yield* fs.writeFileString(mended, "");
    yield* cc.emit("tool.call", claim);
    expect([
      yield* cc.delivers.take(),
      yield* cc.delivers.take(),
      yield* cc.delivers.take(),
    ]).toEqual([String(cc.pid), null, String(cc.pid)]);
    expect(yield* cc.bands.take()).toEqual({ terminal: null, desktop: null });
    yield* expectEmpty(cc.diagnostics);
    const st = yield* pageState(pageDir).pipe(Effect.provide(services));
    expect([st.claim_session, st.turn !== null, st.turn_closed]).toEqual([
      cc.session,
      true,
      null,
    ]);
  });

  testEach(
    ["cancelled", "timed-out"] as const,
    "a hook cancelled or out of time pauses nothing (%s)",
    function* (ending) {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* tempDir;
      const started = (yield* Path.Path).join(dir, "started");
      yield* recordLauncher(
        dir,
        `[ -e '${started}' ] || { touch '${started}'; exec sleep 60; }\n`,
      );
      const cc = yield* startCC(`cc-${ending}`, { pluginRoot: dir });
      const prompt = { text: "hi" };
      yield* cc.send({ emit: "prompt.submit", e: prompt });
      yield* waitFor(fs.exists(started), (ok) => ok, "prompt hook never started");
      yield* cc.send(ending === "cancelled" ? { cancel: true } : { elapse: 20_000 });
      expect(yield* cc.read()).toEqual({ event: "prompt.submit", result: prompt });
      expect(
        (yield* cc.debug.take()).startsWith(
          ending === "cancelled"
            ? "Leaf's UserPromptSubmit hook was cancelled: "
            : "Leaf's UserPromptSubmit hook ran out of its 20000 ms: ",
        ),
      ).toBe(true);
      yield* cc.emit("prompt.submit", prompt);
      expect(yield* launchArgs(dir)).toEqual([HOOK, HOOK]);
      yield* cc.settle();
      yield* expectEmpty(cc.bands);
    },
  );

  test("Claude Code runs the whole hook once its session claims", function* () {
    const dir = yield* tempDir;
    const pageDir = yield* createPage(dir, PAGE_HTML);
    const cc = yield* startCC("cc-claims", {}, (yield* Path.Path).join(dir, "state"));
    const services = yield* Layer.build(makeHooksLayer(cc.env()));
    const readLc = () =>
      Sessions.use((s) => s.readLifecycle(cc.session)).pipe(Effect.provide(services));

    yield* cc.emit("prompt.submit", { text: "hi" });
    yield* cc.emit("turn.complete", { reason: "answer" });
    expect(yield* readLc()).toBeNull();

    yield* cc.emit("tool.call", call(`leaf page claim ${pageDir}`, "u1"));
    expect(yield* readLc()).not.toBeNull();
    yield* claimPage(pageDir).pipe(Effect.provide(services));
    const before = yield* pageState(pageDir).pipe(Effect.provide(services));
    expect([before.claim_session, before.turn_closed]).toEqual([cc.session, null]);

    yield* cc.emit("turn.complete", { reason: "answer" });
    expect(
      (yield* pageState(pageDir).pipe(Effect.provide(services))).turn_closed,
    ).not.toBeNull();
  });

  test("a follower terminated from outside stays out of the conversation", function* () {
    const { cc } = yield* withPlugin(
      "cc-terminated",
      (d) => writeLeaf(d, "sh -c 'kill -TERM $$'\nexit $?"),
      {},
      true,
    );
    expect(
      (yield* cc.debug.take()).startsWith(
        "Leaf: the pages follower exited with code 143",
      ),
    ).toBe(true);
    yield* cc.settle();
    yield* expectEmpty(cc.diagnostics);
  });

  test("a follower that ends to be renewed starts again", function* () {
    const path = yield* Path.Path;
    const { dir, cc } = yield* withPlugin(
      "cc-renewed",
      (d) => {
        const s = path.join(d, "starts");
        return writeLeaf(
          d,
          `[ "$1" = session-end ] && exit 0\necho started >> '${s}'\n` +
            `echo '${JSON.stringify({ pages: [samplePage()], do: [] })}'\n` +
            `[ "$(wc -l < '${s}')" -gt 1 ] && exec sleep 60\nexit 75`,
        );
      },
      {},
      true,
    );
    yield* waitFor(
      readIfExists(path.join(dir, "starts")),
      (t) => (t.match(/started/g) ?? []).length === 2,
      "restart",
    );
    yield* cc.settle();
    yield* expectEmpty(cc.diagnostics);
  });

  test("an instruction the module does not run comes back failed at once", function* () {
    const { cc } = yield* withPlugin(
      "cc-unknown",
      (d) =>
        stubPages(d, {
          pages: [],
          do: [{ id: "x1", do: "frobnicate", basis: { kind: "line" } }],
        }),
      {},
      true,
    );
    const r = yield* cc.steps.take();
    expect({
      done: r["done"],
      do: r["do"],
      basis: r["basis"],
      failed: r["failed"],
    }).toEqual({
      done: "x1",
      do: "frobnicate",
      basis: { kind: "line" },
      failed: 'the hooks module runs no "frobnicate"',
    });
    yield* cc.settle();
    yield* expectEmpty(cc.steps);
    yield* expectEmpty(cc.diagnostics);
  });

  test("a turn end forks the conversation for the turn-end check", function* () {
    const msg = "Should the retry limit be 3 or 5?";
    const { pageDir, cc } = yield* withHeldPage(
      "cc-fork",
      (page) => ({
        forkAnswer: JSON.stringify({
          asks: [
            {
              page,
              title: "The retry limit",
              text: "Ask whether the retry limit should be 3 or 5.",
              passage: "",
              again: "",
              quote: msg,
            },
          ],
          findings: [],
        }),
        completeReply: `=== 1: The retry limit for uploads\n${msg}\n`,
      }),
      true,
    );
    yield* cc.emit("turn.complete", { ...ENDED, reason: "answer", agentId: "a1" });
    yield* cc.emit("turn.complete", { ...ENDED, reason: "aborted", isAborted: true });
    yield* cc.emit("turn.complete", { ...ENDED, reason: "answer" });

    const forked = yield* cc.forks.take();
    expect(String(forked["forked"])).toContain("<leaf-fork-check>");
    expect("effort" in forked).toBe(false);
    expect(yield* takeDebug(cc, "Leaf: the turn-end check")).toContain(
      "asked the writer for the asks' threads",
    );
    expect(String((yield* cc.completions.take())["prompt"])).toContain(
      "Ask whether the retry limit should be 3 or 5.",
    );
    expect(yield* takeDebug(cc, "Leaf: the turn-end check")).toContain(
      "wrote 1 record, changed 0 passages and told the agent 1 line",
    );
    yield* expectEmpty(cc.forks);

    const a = expectOne(yield* eventsOf(pageDir, "comment"));
    expect([a["author"], a["title"], a["text"], a["question"]]).toEqual([
      "agent",
      "The retry limit for uploads",
      msg,
      true,
    ]);
    const note = expectOne(
      yield* readObservations(pageDir, { types: ["turn_end_check"] }),
    );
    expect(note["usage"]).toEqual(FORK_USAGE);
    expect(Number(note["elapsedMs"])).toBeGreaterThanOrEqual(0);
  });

  test("a stale passage starts a spawn fork that repairs the page", function* () {
    const fs = yield* FileSystem.FileSystem;
    const { pageDir, cc, queuedLines } = yield* withHeldPage("cc-repair", (page) => ({
      forkAnswer: JSON.stringify({ asks: [], findings: [staleFinding(page)] }),
      mode: "auto",
    }));
    yield* cc.emit("turn.complete", { ...ENDED, reason: "answer" });
    const started = yield* cc.spawns.take();
    expect(Object.keys(started).sort()).toEqual([
      "description",
      "prompt",
      "subagentType",
    ]);
    expect(started["subagentType"]).toBe("fork");
    expect(String(started["prompt"])).toContain(STALE);

    const editCheck = {
      tool: "Edit",
      input: {},
      isReadOnly: false,
      agentId: "agent-1",
    };
    expect(yield* cc.emit("tool.check", editCheck)).toEqual(editCheck);

    yield* cc.emit("turn.start", { turnId: "t2" });
    const idx = (yield* Path.Path).join(pageDir, "index.html");
    yield* fs.writeFileString(
      idx,
      (yield* fs.readFileString(idx)).replace(
        "backfill.py:88</code></a>.",
        "cutoff.py:12</code></a>, since #881.",
      ),
    );
    yield* cc.emit("turn.complete", {
      ...ENDED,
      reason: "answer",
      answer: JSON.stringify({ undone: null }),
      agentId: "agent-1",
    });
    expect(yield* takeDebug(cc, "Leaf: the page repair")).toContain(
      "changed 1 passage",
    );
    expect(
      expectOne(yield* queuedLines()).startsWith(
        'Leaf\'s turn-end check changed "jobs/backfill.py:88." to "jobs/cutoff.py:12, since #881." in ',
      ),
    ).toBe(true);
  });

  test("where the fork would ask the user, Leaf passes the agent the finding", function* () {
    const { cc, queuedLines } = yield* withHeldPage("cc-repair-asks", (page) => ({
      forkAnswer: JSON.stringify({ asks: [], findings: [staleFinding(page)] }),
    }));
    yield* cc.emit("turn.complete", { ...ENDED, reason: "answer" });
    yield* takeDebug(cc, "Leaf: the page repair");
    yield* expectEmpty(cc.spawns);
    const line = expectOne(yield* queuedLines());
    expect(line).toContain(STALE);
    expect(line).toContain(
      "the session's permission mode, default, would ask the user",
    );
  });

  test("a failed fork stays out of the conversation and the next turn forks", function* () {
    const { pageDir, cc } = yield* withHeldPage("cc-fork-refused", {
      forkRejects: true,
    });
    yield* cc.emit("turn.complete", { ...ENDED, reason: "answer", turnId: "t1" });
    yield* cc.emit("turn.complete", { ...ENDED, reason: "answer", turnId: "t2" });
    for (let i = 0; i < 2; i += 1) {
      expect(String((yield* cc.forks.take())["forked"])).toContain("<leaf-fork-check>");
      expect(yield* takeDebug(cc, "Leaf: the turn-end check")).toContain(
        "gave no answer (Error: the model refused the request)",
      );
    }
    yield* cc.settle();
    yield* expectEmpty(cc.forks);
    yield* expectEmpty(cc.diagnostics);
    const notes = yield* readObservations(pageDir, { types: ["turn_end_check"] });
    expect(notes.map((n) => n["failed"])).toEqual([
      "Error: the model refused the request",
      "Error: the model refused the request",
    ]);
    expect(yield* eventsOf(pageDir, "comment")).toEqual([]);
  });

  test("a thread message gets the agent's progress message from a fork", function* () {
    const said = "Checking why the poll is 2 s";
    const held = yield* withHeldPage(
      "cc-reply",
      { forkAnswer: JSON.stringify({ line: said }) },
      true,
    );
    const asked = yield* held.admit({
      kind: "comment",
      author: "user",
      text: "Why 2 s?",
    });
    const forked = yield* held.cc.forks.take();
    const prompt = String(forked["forked"]);
    expect(prompt.startsWith("<leaf-line-fork>")).toBe(true);
    expect(prompt).toContain("Why 2 s?");
    expect("effort" in forked).toBe(false);
    expect(yield* takeDebug(held.cc, "Leaf: the line fork for thread")).toBe(
      `Leaf: the line fork for thread ${asked.id}: posted`,
    );
    const r = expectOne(
      (yield* eventsOf(held.pageDir, "reply")).filter((e) => e["author"] === "agent"),
    );
    expect([r["parent"], r["text"], r["session"], r["ephemeral"]]).toEqual([
      asked.id,
      said,
      "cc-reply",
      true,
    ]);
    const note = expectOne(
      yield* readObservations(held.pageDir, { types: ["fork_outcome"] }),
    );
    expect(note["usage"]).toEqual(FORK_USAGE);
    expect(Number(note["elapsedMs"])).toBeGreaterThanOrEqual(0);
    yield* expectEmpty(held.cc.diagnostics);
  });

  test("a long thread's message gets a summary fork beside its line fork", function* () {
    const dir = yield* tempDir;
    const stateHome = (yield* Path.Path).join(dir, "state");
    const pageDir = yield* createPage(dir, PAGE_HTML);
    const seedSvc = yield* Layer.build(makeHooksLayer({ XDG_STATE_HOME: stateHome }));
    const seed = (ev: Readonly<Obj>) =>
      admit(pageDir, ev).pipe(Effect.provide(seedSvc));
    yield* withActivatedPage(pageDir, () => Effect.void).pipe(Effect.provide(seedSvc));

    let openedId = "";
    let lastId = "";
    for (let n = 0; n <= 5; n += 1) {
      const asked = yield* seed(
        n === 0
          ? { kind: "comment", author: "user", text: "Q0?" }
          : { kind: "reply", author: "user", parent: openedId, text: `Q${n}?` },
      );
      if (n === 0) openedId = asked.id;
      lastId = asked.id;
      yield* seed({
        kind: "reply",
        author: "agent",
        agent: "Claude",
        parent: openedId,
        responds: asked.id,
        text: `A${n}.`,
      });
    }

    const cc = yield* startCC(
      "cc-reply",
      {
        forkAnswer: {
          "<leaf-line-fork>": JSON.stringify({ line: "Checking" }),
          "<leaf-summary-fork>": JSON.stringify({
            from: openedId,
            through: lastId,
            text: "The earlier discussion.",
          }),
        },
      },
      stateHome,
    );
    const { services } = yield* holdingPage(cc, pageDir, true);
    yield* waitBand(cc);
    yield* admit(pageDir, {
      kind: "reply",
      author: "user",
      parent: openedId,
      text: "Q6?",
    }).pipe(Effect.provide(services));

    const prompts = new Set([
      String((yield* cc.forks.take())["forked"]).split("\n")[0],
      String((yield* cc.forks.take())["forked"]).split("\n")[0],
    ]);
    expect(prompts).toEqual(new Set(["<leaf-line-fork>", "<leaf-summary-fork>"]));
    expect(yield* takeDebug(cc, "Leaf: the summary fork for thread")).toBe(
      `Leaf: the summary fork for thread ${openedId}: summarized`,
    );
    const s = expectOne(yield* eventsOf(pageDir, "summary"));
    expect([s["from"], s["through"], s["text"]]).toEqual([
      openedId,
      lastId,
      "The earlier discussion.",
    ]);
    const note = expectOne(
      yield* readObservations(pageDir, { types: ["summary_fork"] }),
    );
    expect(note["usage"]).toEqual(FORK_USAGE);
    yield* expectEmpty(cc.diagnostics);
  });

  test("a line fork whose step Leaf could not take posts nothing", function* () {
    const held = yield* withHeldPage(
      "cc-unrouted",
      {
        forkAnswer: JSON.stringify({ line: "Checking the version" }),
        stepFails: { do: "light-fork", failed: null },
      },
      true,
    );
    yield* held.admit({ kind: "comment", author: "user", text: "Which Python?" });
    const note = expectOne(
      yield* waitFor(
        readObservations(held.pageDir, { types: ["fork_outcome"] }),
        (r) => r.length > 0,
        "routed",
      ),
    );
    expect(note["outcome"]).toBe("failed");
    expect(String(note["why"]).startsWith("the fork failed: Leaf's step failed")).toBe(
      true,
    );
    expect(
      (yield* takeUntil(held.cc.steps, (r) => "failed" in r, "step fail"))[
        "step_failed"
      ],
    ).toBe(true);
    expect(yield* eventsOf(held.pageDir, "reply")).toEqual([]);
    expect((yield* held.state()).user_unacknowledged).toBe(1);
  });

  test("a session holding a page has its long commands moved to the background", function* () {
    const dir = yield* tempDir;
    const pageDir = yield* createPage(dir, PAGE_HTML);
    const stateHome = (yield* Path.Path).join(dir, "state");

    const pageless = yield* startCC("cc-pageless", {}, stateHome);
    yield* pageless.emit("prompt.submit", { text: "hi" });
    yield* pageless.emit("tool.call", call(LEAF_ENDED, "u", { runs: true }));
    expect([yield* pageless.environ.take(), yield* pageless.environ.take()]).toEqual([
      { [LIMIT]: "90000" },
      { [LIMIT]: null },
    ]);
    yield* pageless.quit();

    const cc = yield* startCC("cc-limited", {}, stateHome);
    yield* holdingPage(cc, pageDir, true);
    expect(yield* cc.environ.take()).toEqual({ [LIMIT]: "90000" });
    yield* cc.quit();

    const own = yield* startCC(
      "cc-own-limit",
      { env: { [LIMIT]: "90000" } },
      stateHome,
    );
    yield* own.emit("prompt.submit", { text: "hi" });
    yield* own.emit("tool.call", call(LEAF_ENDED, "u", { runs: true }));
    yield* own.bands.take();
    yield* own.settle();
    yield* expectEmpty(own.environ);
  });

  test("the band draws no line for a developer preview", function* () {
    const path = yield* Path.Path;
    const dir = yield* tempDir;
    const previewDir = yield* createPage(path.join(dir, "preview"), PAGE_HTML);
    const workDir = yield* createPage(path.join(dir, "work"), PAGE_HTML);
    yield* PREVIEW.write(path.join(previewDir, PREVIEW_FILE), {
      example: "example.html",
      checkout: "leaf",
      interaction: "user",
      started: DateTime.formatIso(yield* DateTime.now),
      input: { source: "example.html", authored: "authored" },
    });
    const cc = yield* startCC("cc-preview", {}, path.join(dir, "state"));
    const { services } = yield* holdingPage(cc, previewDir, true);
    expect(yield* cc.environ.take()).toEqual({ [LIMIT]: "90000" });
    yield* cc.settle();
    for (const drawn of yield* cc.bands.drain()) {
      expect(bandLines(drawn.terminal, "terminal")).toEqual([]);
      expect(bandLines(drawn.desktop, "desktop")).toEqual([]);
    }
    yield* claimPage(workDir).pipe(Effect.provide(services));
    yield* serveFake(workDir, 2).pipe(Effect.provide(services));
    const listing = yield* publishListing(workDir).pipe(Effect.provide(services));
    yield* expectBand(cc, [[`Leaf ${listing.title}`, listing.url]]);
  });

  test("Leaf hears nothing from a subagent and hands it nothing", function* () {
    const held = yield* withHeldPage("cc-subagent");
    const firstAsked = yield* held.admit({
      kind: "comment",
      author: "user",
      text: "Which Python?",
    });
    const sub = { agentId: "a1" };
    yield* held.cc.emit("tool.call", call(LEAF_ENDED, "u", { runs: true, ...sub }));
    yield* held.cc.emit("turn.complete", { ...ENDED, reason: "answer", ...sub });
    yield* held.cc.emit("turn.complete", { ...ENDED, reason: "answer" });
    expect((yield* held.cc.steps.take())["turn_end"]).toBe(true);
    yield* takeDebug(held.cc, "Leaf: the turn-end check");
    yield* held.cc.settle();
    expect((yield* held.cc.steps.drain()).some((s) => Boolean(s["turn_end"]))).toBe(
      false,
    );

    const promptRes = (yield* held.cc.emit("prompt.submit", { text: "go on" })) as {
      readonly context?: ReadonlyArray<string>;
    };
    expect(expectOne(promptRes.context ?? [])).toContain(String(firstAsked["text"]));

    const secondAsked = yield* held.admit({
      kind: "comment",
      author: "user",
      text: "And which uv?",
    });
    const secondText = String(secondAsked["text"]);
    const handed = (more: Obj = {}) =>
      held.cc
        .emit("tool.call", call("ls", "u", more))
        .pipe(Effect.map((r) => JSON.stringify((r as Obj)["context"] ?? "")));
    yield* waitFor(
      Effect.gen(function* () {
        expect(yield* handed({ agentId: "a1" })).not.toContain(secondText);
        return yield* handed();
      }),
      (ctx) => ctx.includes(secondText),
      "main thread calls never brought message",
    );
    const pickups = yield* eventsOf(held.pageDir, "pickup");
    expect(pickups).toHaveLength(2);
    expect(pickups[1]!["events"]).toEqual([secondAsked.id]);
  });

  test("a comment is titled by a completion on the session's own model", function* () {
    const { pageDir, cc, server } = yield* withServedPage(
      "cc-title",
      {
        completeReply: '{"title": "Poll interval"}',
        completeRefusals: 1,
        forkAnswer: JSON.stringify({ line: "Checking" }),
      },
      { stamp: "first" },
    );
    yield* waitBand(cc);
    const res = yield* Effect.promise(() =>
      fetch(server.url.replace("?", "api/event?"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "comment",
          revision: 1,
          text: "Why does it poll 2 s?",
        }),
      }),
    );
    const raw = yield* Effect.promise(() => res.text());
    expect(res.status, raw).toBe(200);
    const body = JSON.parse(raw) as { readonly event: { readonly id: string } };

    const refused = yield* cc.completions.take();
    expect(refused["model"]).toBe("haiku");
    expect(String(refused["prompt"])).toContain("Why does it poll 2 s?");
    expect(yield* cc.completions.take()).toEqual(refused);

    const t = expectOne(
      yield* waitFor(eventsOf(pageDir, "thread_title"), (r) => r.length > 0, "title"),
    );
    expect([t["thread"], t["title"], t["session"]]).toEqual([
      body.event.id,
      "Poll interval",
      "cc-title",
    ]);
    const logged = expectOne(
      yield* waitFor(
        readObservations(pageDir, { types: ["thread_title_generated"] }),
        (r) => r.length > 0,
        "obs",
      ),
    );
    expect([logged["refusals"], logged["inputTokens"]]).toEqual([1, 300]);
    expect(Number(logged["apiDurationMs"])).toBeGreaterThanOrEqual(0);
    yield* expectEmpty(cc.diagnostics);
  });

  test("the band follows the pages the session holds", function* () {
    const { pageDir, cc, services, server } = yield* withServedPage(
      "cc-s1",
      {},
      { submitPrompt: true },
    );
    const { title } = yield* pageState(pageDir).pipe(Effect.provide(services));
    const url = server.url;

    yield* expectBand(cc, [[`Leaf ${title}`, url]]);
    yield* cc.emit("session.end", { reason: "clear", sessionId: cc.session });
    yield* expectBand(cc, []);
    yield* cc.emit("prompt.submit", { text: "Carry on." });
    yield* cc.emit("turn.start", { text: "", turnId: "t" });
    yield* expectBand(cc, [[`Leaf ${title}`, url]]);

    const created = yield* Thread.use((t) =>
      t.cmdComment(pageDir, "Because.", { title: "Why it polls" }),
    ).pipe(Effect.provide(services));
    yield* expectBand(cc, [[`Leaf ${title} · 1 unread`, url]]);
    yield* Thread.use((t) =>
      t.postReply(
        pageDir,
        { parent: created.id },
        { text: "Can you try it?", question: true },
      ),
    ).pipe(Effect.provide(services));
    yield* expectBand(cc, [
      [`Leaf ${title} · Questions 1: Why it polls · 1 unread`, url],
    ]);

    const other = yield* Layer.build(
      makeHooksLayer({ ...cc.env(), CLAUDE_CODE_SESSION_ID: "cc-s2" }),
    );
    yield* claimPage(pageDir).pipe(Effect.provide(other));
    yield* expectBand(cc, []);
  });
});
