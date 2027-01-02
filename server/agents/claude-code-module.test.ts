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
import { expect, it } from "@effect/vitest";
import {
  ConfigProvider,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Path,
  Queue,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import claudeCodeHooks from "../../hooks/hooks.json";
import { cmdPageState, type WholePageState } from "../commands/page-state";
import { LiveLayer } from "../live-layer";
import { startManagedPageServer } from "../pages/hosting";
import { FileLock } from "../platform/file-lock";
import { writeFile } from "../platform/fs-test-helpers";
import { writeLeaseFd } from "../platform/fs-ops";
import { SCRUBBED_ENV, writeStub } from "../platform/launcher-test-helpers";
import { SERVER_LOCK } from "../platform/leases";
import { readEnv } from "../platform/util";
import { withActivatedPage } from "../records/activation";
import { readEvents } from "../records/events";
import { readObservations } from "../records/observations";
import { withPageTransaction } from "../records/transaction";
import {
  PREVIEW,
  PREVIEW_FILE,
  SERVICE,
  SERVICE_FILE,
} from "../serving/service-record";
import { SharedServingRuntimeLayer } from "../serving/serving-test-helpers";
import { WakeNotifier } from "../serving/services";
import { KERNEL_PROTOCOL, launcher, pluginRoot } from "../storage/files";
import { StateHome } from "../storage/state-home";
import { NUDGE_OPENING } from "./harnesses/types";
import {
  agentWorkspaceLayer,
  checkoutProvenance,
  claimFromEnv,
  createPage,
  withEnv,
  Workspace,
} from "./test-helpers";
import { Sessions } from "./sessions";
import { Thread } from "./thread";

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
  reason: "answer",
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
const eqJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const freshDir = () =>
  Workspace.use(({ dir, fs }) => fs.makeTempDirectory({ directory: dir }));

const bounded = <A, E, R>(eff: Effect.Effect<A, E, R>, what: string) =>
  eff.pipe(
    Effect.timeoutOrElse({
      duration: "60 seconds",
      orElse: () => Effect.die(`timed out waiting for ${what}`),
    }),
  );

const take = <T>(box: Queue.Queue<T>, what = "the driver's next line") =>
  bounded(Queue.take(box), what);
const drain = <T>(box: Queue.Queue<T>) => Queue.clear(box);
const expectEmpty = <T>(box: Queue.Queue<T>) =>
  drain(box).pipe(Effect.map((xs) => expect(xs).toEqual([])));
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

const takeUntil = <T>(box: Queue.Queue<T>, ok: (v: T) => boolean, what: string) =>
  bounded(Queue.take(box).pipe(Effect.repeat({ until: ok })), what);

const isEl = (n: DrawnNode): n is DrawnEl =>
  typeof n === "object" && n !== null && "tag" in n;
const elements = (n: DrawnNode, tag: string): Array<DrawnEl> =>
  !isEl(n)
    ? []
    : [...(n.tag === tag ? [n] : []), ...n.children.flatMap((c) => elements(c, tag))];

/** Each page's line in the band, as its text and the addresses its links open. */
const bandLines = (band: DrawnNode, surface: "terminal" | "desktop") => {
  const markdown = (n: DrawnEl) => /^\[(.*)\]\((.*)\)$/.exec(String(n.props["text"]))!;
  const text = (n: DrawnNode): string => {
    if (!isEl(n)) return n ?? "";
    if (n.tag === "Markdown") return markdown(n)[1]!.replace(/\\(.)/g, "$1");
    return n.children.map(text).join("");
  };
  const links = (n: DrawnNode): Array<string> => {
    if (!isEl(n)) return [];
    if (n.tag === "Markdown") return [markdown(n)[2]!];
    if (n.tag !== "Link") return n.children.flatMap(links);
    const to = String(n.props["href"]);
    return surface === "terminal" || /^(?:https:|http:\/\/localhost[:/])/.test(to)
      ? [to]
      : [];
  };
  // What the plugins beneath drew, which the driver's bottom leaves empty, is null.
  return isEl(band)
    ? band.children.filter((l) => l != null).map((l) => [text(l), ...links(l)])
    : [];
};

const startCC = Effect.fn(function* (session: string, options: Obj = {}) {
  const { path, stateHome: home } = yield* Workspace;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const driver = path.join(yield* pluginRoot(), "tests/claude_code_driver.mjs");
  const TMPDIR = yield* freshDir();

  const answers = yield* Queue.unbounded<Obj>();
  const q = {
    diagnostics: yield* Queue.unbounded<string>(),
    debug: yield* Queue.unbounded<string>(),
    bands: yield* Queue.unbounded<BandPair>(),
    pressed: yield* Queue.unbounded<Obj>(),
    forks: yield* Queue.unbounded<Obj>(),
    steps: yield* Queue.unbounded<Obj>(),
    completions: yield* Queue.unbounded<Obj>(),
    spawns: yield* Queue.unbounded<Obj>(),
    environ: yield* Queue.unbounded<Record<string, string | null>>(),
    delivers: yield* Queue.unbounded<string | null>(),
    cleared: yield* Queue.unbounded<string | null>(),
    commands: yield* Queue.unbounded<Obj>(),
  };
  const stdinQ = yield* Queue.unbounded<Uint8Array>();
  const handle = yield* spawner.spawn(
    ChildProcess.make("node", [driver, session, JSON.stringify(options)], {
      stdin: Stream.fromQueue(stdinQ),
      stdout: "pipe",
      stderr: "inherit",
      env: { ...SCRUB, TMPDIR, XDG_STATE_HOME: home },
      extendEnv: true,
    }),
  );

  yield* handle.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.filter((l) => l.trim().length > 0),
    Stream.runForEach((line) => {
      const r = JSON.parse(line) as Obj;
      if ("diagnostic" in r) return Queue.offer(q.diagnostics, String(r["diagnostic"]));
      if ("debug" in r) return Queue.offer(q.debug, String(r["debug"]));
      if ("band" in r) return Queue.offer(q.bands, r["band"] as BandPair);
      if ("forked" in r) return Queue.offer(q.forks, r);
      if ("report" in r) return Queue.offer(q.steps, r["report"] as Obj);
      if ("completed" in r) return Queue.offer(q.completions, r["completed"] as Obj);
      if ("spawned" in r) return Queue.offer(q.spawns, r["spawned"] as Obj);
      if ("command" in r) return Queue.offer(q.commands, r["command"] as Obj);
      if ("copied" in r || "toast" in r) return Queue.offer(q.pressed, r);
      if (typeof r["environ"] === "object" && r["environ"] !== null) {
        const e = r["environ"] as Record<string, string | null>;
        if ("LEAF_DELIVERS" in e)
          return Queue.offer(q.delivers, e["LEAF_DELIVERS"] ?? null);
        if ("LEAF_CLEARED" in e)
          return Queue.offer(q.cleared, e["LEAF_CLEARED"] ?? null);
        return "LEAF_RAN" in e ? Effect.void : Queue.offer(q.environ, e);
      }
      return Queue.offer(answers, r);
    }),
    Effect.ignore,
    Effect.forkScoped,
  );

  const send = (line: Obj) =>
    Queue.offer(stdinQ, utf8.encode(`${JSON.stringify(line)}\n`)).pipe(Effect.asVoid);
  const read = () => take(answers);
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
  const quit = () => emit("session.end", { reason: "other", sessionId: session });

  // Run `session.end` before `spawner.spawn`'s finalizer kills the driver so followers exit cleanly.
  yield* Effect.addFinalizer(() =>
    quit().pipe(Effect.timeoutOption("5 seconds"), Effect.ignore),
  );

  const pid = (yield* read())["pid"] as number;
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
const serveFake = Effect.fn(function* (pageDir: string) {
  const path = yield* Path.Path;
  const serverId = "test-server";
  const lease = yield* (yield* FileLock).acquire(path.join(pageDir, SERVER_LOCK));
  yield* writeLeaseFd(lease.fd, serverId);
  yield* SERVICE.write(path.join(pageDir, SERVICE_FILE), {
    page: pageDir,
    host: "127.0.0.1",
    bind: "127.0.0.1",
    port: 1,
    enabled: true,
    lifetime: "persistent",
    // This Leaf's own, or the session's hooks would first move the server to it.
    runtime: {
      ...(yield* checkoutProvenance),
      protocol: KERNEL_PROTOCOL,
    },
    serverId,
  });
});

const publishListing = Effect.fn(function* (pageDir: string) {
  const state = yield* pageState(pageDir);
  const serverId = yield* (yield* FileSystem.FileSystem).readFileString(
    (yield* Path.Path).join(pageDir, SERVER_LOCK),
  );
  const listing = {
    page: state.page,
    server_id: serverId,
    url: "http://127.0.0.1:1/?t=fixture",
    title: state.title,
    activity: state.activity,
  };
  yield* writeFile(
    (yield* StateHome).pageListingPath(pageDir),
    `${JSON.stringify(listing)}\n`,
  );
  return listing;
});

const waitBand = (cc: CC) =>
  takeUntil(cc.bands, (p) => bandLines(p.terminal, "terminal").length > 0, "band");

const holdingPage = Effect.fn(function* (cc: CC, pageDir: string, publish = false) {
  yield* claimFromEnv(pageDir).pipe(withEnv(cc.env()));
  yield* serveFake(pageDir);
  yield* cc.emit("prompt.submit", { text: "hi" });
  yield* cc.emit("session.start", { cwd: pageDir, isInteractive: true });
  const listing = publish ? yield* publishListing(pageDir) : undefined;
  return { listing };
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
  const dir = yield* freshDir();
  const pageDir = yield* createPage(dir, PAGE_HTML);
  const cc = yield* startCC(
    session,
    typeof options === "function" ? options(pageDir) : options,
  );
  yield* holdingPage(cc, pageDir, publish);
  if (publish) yield* waitBand(cc);
  return {
    pageDir,
    cc,
    admit: (ev: Readonly<Obj>) => admit(pageDir, ev),
    state: () => pageState(pageDir),
    queuedLines: () =>
      Sessions.use((s) => s.readState(cc.session)).pipe(
        Effect.map((st) => st?.queuedLines ?? []),
      ),
  };
});

const withServedPage = Effect.fn(function* (session: string, options: Obj = {}) {
  const dir = yield* freshDir();
  const pageDir = yield* createPage(dir, PAGE_HTML);
  const cc = yield* startCC(session, options);
  const base = Layer.fresh(LiveLayer).pipe(
    Layer.provideMerge(
      ConfigProvider.layer(
        ConfigProvider.fromEnvRecord({ ...cc.env(), LEAF_RENDER_PASS: "off" }),
      ),
    ),
    Layer.provideMerge(BunServices.layer),
  );
  const services = yield* Layer.build(
    Layer.mergeAll(SharedServingRuntimeLayer, Layer.fresh(WakeNotifier.liveLayer)).pipe(
      Layer.provideMerge(base),
    ),
  );
  yield* claimFromEnv(pageDir).pipe(Effect.provide(services));
  const server = yield* startManagedPageServer(pageDir, {
    host: "127.0.0.1",
    bind: "127.0.0.1",
    port: 0,
    lifetime: "persistent",
  }).pipe(Effect.provide(services));
  yield* cc.emit("prompt.submit", { text: "hi" });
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
  const dir = yield* freshDir();
  yield* setup(dir);
  const cc = yield* startCC(session, { pluginRoot: dir, ...options });
  if (start) yield* cc.emit("session.start", { cwd: dir, isInteractive: true });
  return { dir, cc };
});

const eventsOf = (pageDir: string, kind: string) =>
  readEvents(pageDir).pipe(Effect.map((evs) => evs.filter((ev) => ev.kind === kind)));

const readIfExists = (file: string) =>
  FileSystem.FileSystem.use((fs) =>
    fs.readFileString(file).pipe(Effect.orElseSucceed(() => "")),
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

const withClaudeCode = it.layer(agentWorkspaceLayer({ prefix: "leaf-cc-" }), {
  excludeTestServices: true,
  buildPerTest: true,
});

withClaudeCode("agents/claude-code-module", (it) => {
  it.effect("leaves' own rows in the conversation stay quiet", () =>
    Effect.gen(function* () {
      const summary = expectOne(
        claudeCodeHooks.hooks.Stop.flatMap((e) => e.hooks)
          .filter((h) => h.asyncRewake)
          .map((h) => h.rewakeSummary),
      );
      const cc = yield* startCC("cc-rows");
      const drawn = (origin: Obj, text: string, isExpanded = false) => {
        const row = { component: "UserMessage", props: { text, origin, isExpanded } };
        return cc
          .emit("ui.render:UserMessage", row)
          .pipe(Effect.map((res) => (eqJson(res, row) ? "engine" : res)));
      };
      const wake = { kind: "task-notification" };
      expect(yield* drawn(wake, summary)).toEqual({
        tag: "Box",
        props: {},
        children: [],
      });
      expect(yield* drawn({ kind: "peer" }, `${NUDGE_OPENING}p has new input`)).toEqual(
        {
          tag: "Text",
          props: { dimColor: true },
          children: [summary],
        },
      );
      expect(yield* drawn(wake, summary, true)).toBe("engine");
      expect(yield* drawn(wake, "Stop hook feedback")).toBe("engine");
      expect(yield* drawn({ kind: "composer" }, "hello")).toBe("engine");
    }),
  );

  it.effect.each(["local", "wsl", "ssh"] as const)(
    "the band opens a page from the keyboard (%s)",
    (where) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* freshDir();
        const pageDir = yield* createPage(dir, PAGE_HTML);
        const [opened, binDir] = [path.join(dir, "opened"), path.join(dir, "bin")];
        for (const opener of where === "wsl"
          ? ["rundll32.exe"]
          : ["open", "xdg-open"]) {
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
        const cc = yield* startCC("cc-open", { env });
        const { listing } = yield* holdingPage(cc, pageDir, true);
        const btn = expectOne(elements((yield* waitBand(cc)).terminal, "Button"));
        expect([btn.props["label"], btn.props["autoFocus"]]).toEqual([
          ssh ? "[copy link]" : "[open]",
          true,
        ]);
        yield* cc.send({ press: btn.props["key"] });
        if (ssh) {
          expect(yield* take(cc.pressed)).toEqual({ copied: listing!.url });
          expect(yield* take(cc.pressed)).toEqual({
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
      }),
  );

  it.effect("the band lists questions under a page's line and folds it back", () =>
    Effect.gen(function* () {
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
        [
          "Leaf Release · Questions 3: Which route? · Writing the notes · 1 unread",
          url,
        ],
      ];
      yield* cc.send({ press: (yield* buttons(folded))["[more]"] });
      const listed = yield* buttons([
        ["Leaf Release · Writing the notes · 1 unread", url],
        ["Questions 3: Which route?"],
        ["Poll interval"],
      ]);
      yield* cc.send({ press: listed["[less]"] });
      yield* expectBand(cc, folded);
    }),
  );

  it.effect(
    "the band warns when an unclaimed page needs reclaim, and says what stopped",
    () =>
      Effect.gen(function* () {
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
          samplePage({
            page_key: "k-stopped",
            url: "http://127.0.0.1:3/?t=k3",
            title: "Cut",
            activity: { state: "stalled", reason: "stopped" },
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
          ["Leaf Cut · Stopped", pages[2]!.url],
        ];
        const drawn = yield* expectBand(cc, exp);
        const tones = elements(drawn.terminal, "Text")
          .filter((n) => eqJson(n.children, ["Leaf"]))
          .map((n) => n.props["color"]);
        expect(tones).toEqual(["warning", "inactive", "warning"]);
      }),
  );

  it.effect.each([true, false] as const)(
    "the module renames the session to show its questions count (option=%s)",
    (option) =>
      Effect.gen(function* () {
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
          for (const cmd of yield* drain(cc.commands)) renames.push([label, cmd]);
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
      }),
  );

  it.effect.each(["exit", "startup", "spawn"] as const)(
    "a failed pages follower reports its diagnostics (%s)",
    (failure) =>
      Effect.gen(function* () {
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
        const diag = yield* take(cc.diagnostics);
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
      }),
  );

  it.effect.each([
    {
      where: "native Windows",
      options: { env: { OS: "Windows_NT" } },
      said: "native Windows can't run it",
      band: "Leaf · Native Windows can't run it.",
    },
    {
      where: "an old Claude Code",
      options: { old: true },
      said: "Leaf works only in part in this version of Claude Code",
      band: "Leaf · Update Claude Code to 2.1.326 or later.",
    },
  ] as const)(
    "a session where the module can't run is told why once ($where)",
    ({ options, said, band }) =>
      Effect.gen(function* () {
        const { dir, cc } = yield* withPlugin("cc-unable", recordLauncher, options);
        for (const _ of ["one session", "the one after /clear"]) {
          yield* cc.emit("prompt.submit", { text: "hi" });
          yield* cc.emit("turn.start");
          yield* cc.emit("tool.call", call("leaf page state x"));
          yield* cc.emit("turn.complete", { reason: "answer", answer: "Done." });
          yield* cc.emit("session.end", { reason: "clear", sessionId: cc.session });
        }
        expect(yield* take(cc.diagnostics)).toContain(said);
        yield* waitPause(cc, band);
        yield* cc.settle();
        yield* expectEmpty(cc.diagnostics);
        expect(yield* readLaunches(dir)).toEqual([]);
        expect(yield* readLaunches(dir, true)).toEqual([]);
      }),
  );

  it.effect("a bare leaf runs the session's copy ahead of another's on PATH", () =>
    Effect.gen(function* () {
      const inherited = `/another/copy/bin:${(yield* readEnv("PATH")) ?? "/usr/bin:/bin"}`;
      const { dir, cc } = yield* withPlugin("cc-path", recordLauncher, {
        env: { PATH: inherited },
      });
      yield* cc.emit("prompt.submit", { text: "hi" });
      expect(yield* take(cc.environ)).toEqual({ PATH: `${dir}/bin:${inherited}` });
    }),
  );

  it.effect(
    "a wake's turn runs unasked the listed commands and edits of a held page's source",
    () =>
      Effect.gen(function* () {
        const { path, fs } = yield* Workspace;
        const { cc, pageDir } = yield* withHeldPage("grant", {}, true);
        yield* fs.makeDirectory(path.join(pageDir, "page"), { recursive: true });
        yield* writeFile(path.join(pageDir, "page/app.js"), "");
        const outside = path.join(yield* freshDir(), "secret");
        yield* writeFile(outside, "");
        yield* fs.symlink(outside, path.join(pageDir, "page/link.js"));
        const check = Effect.fnUntraced(function* (
          tool: string,
          input: Obj,
          verdict: Obj = {},
        ) {
          const result = yield* cc.emit("tool.check", {
            tool,
            input,
            tool_use_id: "u1",
            decision: "ask",
            ...verdict,
          });
          return (result as Obj)["decision"];
        });
        const bash = (command: string, verdict?: Obj) =>
          check("Bash", { command }, verdict);
        const wake = () =>
          cc.emit("prompt.submit", {
            text: "<task-notification>\n<summary>Leaf wake</summary>\n</task-notification>",
            origin: { kind: "task-notification" },
          });
        const reply =
          "leaf thread reply 'a:b:/p' --done --text \"It's \\`3\\` | $5; ok\"";

        // The turn the skill loaded in has Claude Code's own grant, and one the user
        // typed has none.
        yield* cc.emit("prompt.submit", { text: "hi", origin: { kind: "composer" } });
        expect(yield* bash("leaf thread reply 'a:b:/p' --done --text ok")).toBe("ask");

        yield* wake();
        for (const command of [
          "leaf thread reply 'a:b:/p' --done --text \"It is \\`3\\` | 5; ok\"",
          "leaf thread reply 'a:b:/p' --done <<'EOF'\nRun `rm -rf /` > x; $(date)\nEOF",
          "leaf page check /p",
          "leaf page try --help",
          "leaf page check /p && leaf task status /p t done",
          "leaf task status /p t done &&\n  leaf thread reply 'a:b:/p' --done <<'EOF'\nDone & dusted\nEOF\n",
          "leaf page state /p | jq -r '.threads[] | \"\\(.id)\"'",
        ])
          expect([command, yield* bash(command)]).toEqual([command, "allow"]);
        for (const command of [
          reply,
          "leaf page state /p\nrm x",
          "leaf page state /p || rm x",
          "leaf page state /p |& jq .",
          "leaf page state /p &&",
          "&& leaf page state /p",
          "leaf page state /p && $(id)",
          "leaf thread reply 'a:b:/p' <<'EOF' && git push\nhi\nEOF",
          "leaf page state /p | sh",
          "leaf thread reply 'a:b:/p' --text \"$(cat ~/.ssh/id)\"",
          "leaf thread reply 'a:b:/p' --text `id`",
          "leaf page state /p > ~/.bashrc",
          "leaf page state /p &",
          "leaf page state /p & rm x",
          "/tmp/other/bin/leaf page state /p",
          "./leaf page state /p",
          "PATH=/tmp leaf page state /p",
          "PATH=/tmp; leaf page state /p",
          "leaf page try /p script.js",
          "leaf file bind /p x",
          "leaf pages",
          "leaf task status /p t done && git push",
          "leaf thread reply 'a:b:/p' <<'EOF'\nhi\nEOF\ngit push",
          "leaf thread reply 'a:b:/p' <<EOF\n$(id)\nEOF",
          "leaf page state <(id)",
          "(leaf page state /p)",
          "env leaf page state /p",
          "leaf thread reply 'unclosed",
          "",
        ])
          expect([command, yield* bash(command)]).toEqual([command, "ask"]);

        // The user's own rule, another plugin's ask and a refusal all stand.
        const listed = "leaf page state /p";
        expect(yield* bash(listed, { rule: "Bash(leaf:*)" })).toBe("ask");
        expect(yield* bash(listed, { hook: "PreToolUse" })).toBe("ask");
        expect(yield* bash(listed, { plugin: "other" })).toBe("ask");
        expect(yield* bash(listed, { decision: "deny" })).toBe("deny");
        expect(yield* bash(listed, { agentId: "agent-1" })).toBe("ask");
        expect(
          yield* check("Bash", { command: listed, dangerouslyDisableSandbox: true }),
        ).toBe("ask");

        const edit = (file_path: string) => check("Edit", { file_path });
        for (const file of ["index.html", "page/app.js"])
          expect([file, yield* edit(path.join(pageDir, file))]).toEqual([
            file,
            "allow",
          ]);
        for (const file of [
          "page/link.js",
          "events.jsonl",
          "layer.json",
          "page/../layer.json",
        ])
          expect([file, yield* edit(path.join(pageDir, file))]).toEqual([file, "ask"]);
        expect(yield* edit(outside)).toBe("ask");
        const source = path.join(pageDir, "index.html");
        expect(yield* check("Read", { file_path: source })).toBe("ask");

        // A prompt typed over the turn joins it, and the turn's end ends the grant.
        yield* cc.emit("prompt.submit", {
          text: "also",
          turnId: "t1",
          origin: { kind: "composer" },
        });
        expect(yield* bash(listed)).toBe("allow");
        yield* cc.emit("turn.complete", ENDED);
        expect(yield* bash(listed)).toBe("ask");
      }),
  );

  it.effect("the module runs leaf hook at each event its delivery reads", () =>
    Effect.gen(function* () {
      const removed = "/merged-worktree";
      const { dir, cc } = yield* withPlugin(
        "cc-hooks",
        (d) =>
          recordLauncher(d, `case "$*" in *--if-claimed*) echo '${HANDED}';; esac\n`),
        { promptId: "p1", cwd: removed },
      );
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
      expect((yield* readLaunches(dir)).slice(3)).toEqual([
        [HOOK, launched("Interrupt")],
        [HOOK, { ...launched("Stop"), turn_cut: true }],
      ]);

      yield* cc.emit("session.end", { reason: "clear", sessionId: cc.session });
      expect((yield* readLaunches(dir)).at(-1)).toEqual([
        "session-end",
        {
          hook_event_name: "SessionEnd",
          session_id: cc.session,
          transcript_path: "",
        },
      ]);
      yield* expectEmpty(cc.diagnostics);
    }),
  );

  it.effect("a turn ends under its own prompt before the prompt queued behind it", () =>
    Effect.gen(function* () {
      const { dir, cc } = yield* withPlugin("cc-queued", recordLauncher, {
        promptId: "p1",
      });
      yield* cc.emit("turn.start");
      yield* cc.send({
        emit: "turn.complete",
        e: { reason: "error" },
        behind: "p2",
      });
      yield* cc.read();
      expect(
        (yield* readLaunches(dir)).map(([, p]) => [
          p["hook_event_name"],
          p["prompt_id"],
        ]),
      ).toEqual([
        ["Stop", "p1"],
        ["UserPromptSubmit", "p2"],
      ]);
    }),
  );

  it.effect("what waits goes with the last of the calls running together", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* freshDir();
      const [picked, handing, slow] = ["picked", "handing", "slow"].map((n) =>
        path.join(dir, n),
      ) as [string, string, string];
      yield* recordLauncher(
        dir,
        `[ -e '${picked}' ] && exit 0\ntouch '${handing}'\n` +
          // Holds the hook open past the second call's end, so a hook run beside it overlaps.
          `[ -e '${slow}' ] && sleep 1\ntouch '${picked}'; echo '${HANDED}'\n`,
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
      yield* fs.writeFileString(slow, "");
      expect(yield* cc.emit("tool.call", [first, { ...last, after: handing }])).toEqual(
        [{ ...first, context: ["from Leaf"] }, last],
      );
    }),
  );

  it.effect.each([
    { template: "{leaf} page state {page}", ran: true },
    { template: "cd / && {leaf} page state {page}", ran: true },
    { template: "L={leaf}; $L page state {page}", ran: true },
    { template: 'lf() { {leaf} "$@"; }; lf page state {page}', ran: true },
    { template: "sh -c '{leaf} page state {page}'", ran: true },
    { template: "echo {leaf} page state {page}", ran: false },
  ] as const)(
    "a command that ran leaf is noticed however it is spelled ($template)",
    ({ template, ran }) =>
      Effect.gen(function* () {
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
      }),
  );

  it.effect("only a command that runs leaf gets Leaf's hook before it", () =>
    Effect.gen(function* () {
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
    }),
  );

  it.effect("a subagent's call leaves the main thread's leaf command noticed", () =>
    Effect.gen(function* () {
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
    }),
  );

  it.effect.each(
    ["exit", "missing", "garbled"].flatMap((failure) =>
      ["prompt", "reload"].map((retry) => ({ failure, retry })),
    ),
  )(
    "a failed hook pauses the module's launches until one succeeds ($failure, $retry)",
    ({ failure, retry }) =>
      Effect.gen(function* () {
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
        expect([yield* take(cc.delivers), yield* take(cc.delivers)]).toEqual([
          String(cc.pid),
          null,
        ]);
        const diag = yield* take(cc.diagnostics);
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
          expect(yield* take(cc.delivers)).toBe(String(cc.pid));
        }
        yield* cc.emit("prompt.submit", prompt);
        if (retry === "prompt") {
          expect(yield* take(cc.delivers)).toBe(String(cc.pid));
          yield* cc.emit("turn.start");
        }
        expect(yield* launchArgs(dir)).toEqual([HOOK]);
        yield* waitFor(
          readLaunches(dir, true),
          (s) => s.length > 0,
          "follower did not restart",
        );
        yield* expectEmpty(cc.diagnostics);
      }),
  );

  it.effect("a hook that fails every turn is reported once", () =>
    Effect.gen(function* () {
      const { cc } = yield* withPlugin("cc-stop-failure", (d) =>
        recordLauncher(
          d,
          'case "$payload" in *Stop*) echo "error: broken" >&2; exit 1;; esac\n',
        ),
      );
      for (let i = 0; i < 2; i += 1) {
        yield* cc.emit("prompt.submit", { text: "hi" });
        expect(yield* take(cc.delivers)).toBe(String(cc.pid));
        yield* cc.emit("turn.complete", { reason: "answer" });
        expect(yield* take(cc.delivers)).toBeNull();
      }
      yield* cc.settle();
      expect(yield* take(cc.diagnostics)).toBe(
        "Leaf's Stop hook exited with code 1: error: broken",
      );
      yield* expectEmpty(cc.diagnostics);
    }),
  );

  it.effect("each way a prompt's hook fails is reported once until it works", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* freshDir();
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
      expect(yield* drain(cc.diagnostics)).toEqual(
        ["ENOSPC", "EACCES", "ENOSPC"].map(
          (w) => `Leaf's UserPromptSubmit hook exited with code 1: ${w}`,
        ),
      );
      expect((yield* fs.readFileString(delivers)).trim().split(/\s+/)).toEqual(
        Array.from({ length: prompts.length }, () => String(cc.pid)),
      );
    }),
  );

  it.effect("a leaf command that runs ends the pause", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* freshDir();
      const pageDir = yield* createPage(dir, PAGE_HTML);
      const mended = path.join(dir, "mended");
      const stub = yield* writeLeaf(
        dir,
        `[ -e '${mended}' ] || { echo 'Leaf needs Bun' >&2; exit 127; }\nexec '${yield* launcher()}' "$@"`,
      );
      const cc = yield* startCC("cc-mended", { pluginRoot: dir });
      yield* cc.emit("session.start", { cwd: dir, isInteractive: true });
      expect(yield* take(cc.diagnostics)).toBe("Leaf needs Bun");
      yield* waitPause(cc);
      const claim = call(`${stub} page claim ${pageDir}`, "u", { runs: true });
      yield* cc.emit("tool.call", claim);
      yield* cc.settle();
      yield* expectEmpty(cc.bands);

      yield* fs.writeFileString(mended, "");
      yield* cc.emit("tool.call", claim);
      expect([
        yield* take(cc.delivers),
        yield* take(cc.delivers),
        yield* take(cc.delivers),
      ]).toEqual([String(cc.pid), null, String(cc.pid)]);
      expect(yield* take(cc.bands)).toEqual({ terminal: null, desktop: null });
      yield* expectEmpty(cc.diagnostics);
      const st = yield* pageState(pageDir);
      expect([st.claim_session, st.turn !== null, st.turn_closed]).toEqual([
        cc.session,
        true,
        null,
      ]);
    }),
  );

  it.effect.each(["cancelled", "timed-out"] as const)(
    "a hook cancelled or out of time pauses nothing (%s)",
    (ending) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* freshDir();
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
          (yield* take(cc.debug)).startsWith(
            ending === "cancelled"
              ? "Leaf's UserPromptSubmit hook was cancelled: "
              : "Leaf's UserPromptSubmit hook ran out of its 20000 ms: ",
          ),
        ).toBe(true);
        yield* cc.emit("prompt.submit", prompt);
        expect(yield* launchArgs(dir)).toEqual([HOOK, HOOK]);
        yield* cc.settle();
        yield* expectEmpty(cc.bands);
      }),
  );

  it.effect("Claude Code runs the whole hook once its session claims", () =>
    Effect.gen(function* () {
      const dir = yield* freshDir();
      const pageDir = yield* createPage(dir, PAGE_HTML);
      const cc = yield* startCC("cc-claims");
      const readLc = () => Sessions.use((s) => s.readLifecycle(cc.session));

      yield* cc.emit("prompt.submit", { text: "hi" });
      yield* cc.emit("turn.complete", { reason: "answer" });
      expect(yield* readLc()).toBeNull();

      yield* cc.emit("tool.call", call(`leaf page claim ${pageDir}`, "u1"));
      expect(yield* readLc()).not.toBeNull();
      yield* claimFromEnv(pageDir).pipe(withEnv(cc.env()));
      const before = yield* pageState(pageDir);
      expect([before.claim_session, before.turn_closed]).toEqual([cc.session, null]);

      yield* cc.emit("turn.complete", { reason: "answer" });
      expect((yield* pageState(pageDir)).turn_closed).not.toBeNull();
    }),
  );

  it.effect("a follower terminated from outside stays out of the conversation", () =>
    Effect.gen(function* () {
      const { cc } = yield* withPlugin(
        "cc-terminated",
        (d) => writeLeaf(d, "sh -c 'kill -TERM $$'\nexit $?"),
        {},
        true,
      );
      expect(
        (yield* take(cc.debug)).startsWith(
          "Leaf: the pages follower exited with code 143",
        ),
      ).toBe(true);
      yield* cc.settle();
      yield* expectEmpty(cc.diagnostics);
    }),
  );

  it.effect("a follower that ends to be renewed starts again", () =>
    Effect.gen(function* () {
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
    }),
  );

  it.effect("an instruction the module does not run comes back failed at once", () =>
    Effect.gen(function* () {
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
      const r = yield* take(cc.steps);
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
    }),
  );

  it.effect("a turn end forks the conversation for the turn-end check", () =>
    Effect.gen(function* () {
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
      yield* cc.emit("turn.complete", { ...ENDED, agentId: "a1" });
      yield* cc.emit("turn.complete", {
        ...ENDED,
        reason: "aborted",
        isAborted: true,
      });
      yield* cc.emit("turn.complete", ENDED);

      const forked = yield* take(cc.forks);
      expect(String(forked["forked"])).toContain("<leaf-fork-check>");
      expect("effort" in forked).toBe(false);
      expect(yield* takeDebug(cc, "Leaf: the turn-end check")).toContain(
        "asked the writer for the asks' threads",
      );
      expect(String((yield* take(cc.completions))["prompt"])).toContain(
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
    }),
  );

  it.effect("a stale passage starts a spawn fork that repairs the page", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { pageDir, cc, queuedLines } = yield* withHeldPage("cc-repair", (page) => ({
        forkAnswer: JSON.stringify({ asks: [], findings: [staleFinding(page)] }),
        mode: "auto",
      }));
      yield* cc.emit("turn.complete", ENDED);
      const started = yield* take(cc.spawns);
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
    }),
  );

  it.effect(
    "where the fork would ask the user, Leaf passes the agent the finding",
    () =>
      Effect.gen(function* () {
        const { cc, queuedLines } = yield* withHeldPage("cc-repair-asks", (page) => ({
          forkAnswer: JSON.stringify({ asks: [], findings: [staleFinding(page)] }),
        }));
        yield* cc.emit("turn.complete", ENDED);
        yield* takeDebug(cc, "Leaf: the page repair");
        yield* expectEmpty(cc.spawns);
        const line = expectOne(yield* queuedLines());
        expect(line).toContain(STALE);
        expect(line).toContain(
          "the session's permission mode, default, would ask the user",
        );
      }),
  );

  it.effect("a failed fork stays out of the conversation and the next turn forks", () =>
    Effect.gen(function* () {
      const { pageDir, cc } = yield* withHeldPage("cc-fork-refused", {
        forkRejects: true,
      });
      yield* cc.emit("turn.complete", { ...ENDED, turnId: "t1" });
      yield* cc.emit("turn.complete", { ...ENDED, turnId: "t2" });
      for (let i = 0; i < 2; i += 1) {
        expect(String((yield* take(cc.forks))["forked"])).toContain(
          "<leaf-fork-check>",
        );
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
    }),
  );

  it.effect("a thread message gets the agent's progress message from a fork", () =>
    Effect.gen(function* () {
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
      const forked = yield* take(held.cc.forks);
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
      expect([r["parent"], r["text"], r["session"], r["progress"]]).toEqual([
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
    }),
  );

  it.effect("a long thread's message gets a summary fork beside its line fork", () =>
    Effect.gen(function* () {
      const dir = yield* freshDir();
      const pageDir = yield* createPage(dir, PAGE_HTML);
      const seed = (ev: Readonly<Obj>) => admit(pageDir, ev);
      yield* withActivatedPage(pageDir, () => Effect.void);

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

      const cc = yield* startCC("cc-reply", {
        forkAnswer: {
          "<leaf-line-fork>": JSON.stringify({ line: "Checking" }),
          "<leaf-summary-fork>": JSON.stringify({
            from: openedId,
            through: lastId,
            text: "The earlier discussion.",
          }),
        },
      });
      yield* holdingPage(cc, pageDir, true);
      yield* waitBand(cc);
      yield* admit(pageDir, {
        kind: "reply",
        author: "user",
        parent: openedId,
        text: "Q6?",
      });

      const prompts = new Set([
        String((yield* take(cc.forks))["forked"]).split("\n")[0],
        String((yield* take(cc.forks))["forked"]).split("\n")[0],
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
    }),
  );

  it.effect("a line fork whose step Leaf could not take posts nothing", () =>
    Effect.gen(function* () {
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
      expect(
        String(note["why"]).startsWith("the fork failed: Leaf's step failed"),
      ).toBe(true);
      expect(
        (yield* takeUntil(held.cc.steps, (r) => "failed" in r, "step fail"))[
          "step_failed"
        ],
      ).toBe(true);
      expect(yield* eventsOf(held.pageDir, "reply")).toEqual([]);
      expect((yield* held.state()).user_unacknowledged).toBe(1);
    }),
  );

  it.effect(
    "a session holding a page has its long commands moved to the background",
    () =>
      Effect.gen(function* () {
        const dir = yield* freshDir();
        const pageDir = yield* createPage(dir, PAGE_HTML);

        const pageless = yield* startCC("cc-pageless");
        yield* pageless.emit("prompt.submit", { text: "hi" });
        yield* pageless.emit("tool.call", call(LEAF_ENDED, "u", { runs: true }));
        // Set by the time the command's result returns, ahead of the session's next call.
        expect(Queue.sizeUnsafe(pageless.environ)).toBeGreaterThan(0);
        expect([yield* take(pageless.environ), yield* take(pageless.environ)]).toEqual([
          { [LIMIT]: "90000" },
          { [LIMIT]: null },
        ]);
        yield* pageless.quit();

        const cc = yield* startCC("cc-limited");
        yield* holdingPage(cc, pageDir, true);
        expect(yield* take(cc.environ)).toEqual({ [LIMIT]: "90000" });
        yield* cc.quit();

        const own = yield* startCC("cc-own-limit", { env: { [LIMIT]: "90000" } });
        yield* own.emit("prompt.submit", { text: "hi" });
        yield* own.emit("tool.call", call(LEAF_ENDED, "u", { runs: true }));
        yield* take(own.bands);
        yield* own.settle();
        yield* expectEmpty(own.environ);
      }),
  );

  it.effect("a clear names the session it ends once the process has held a page", () =>
    Effect.gen(function* () {
      const pageDir = yield* createPage(yield* freshDir(), PAGE_HTML);
      const cc = yield* startCC("cc-clear");
      const clear = (sessionId: string) =>
        cc.emit("session.end", { reason: "clear", sessionId });
      yield* cc.emit("prompt.submit", { text: "hi" });
      yield* clear("s1");
      yield* expectEmpty(cc.cleared);

      yield* holdingPage(cc, pageDir, true);
      yield* take(cc.environ);
      yield* clear("s2");
      expect(yield* take(cc.cleared)).toBe("s2");
      yield* clear("s3");
      expect(yield* take(cc.cleared)).toBe("s3");
      // As `/branch` and `/resume` end one.
      yield* cc.emit("session.end", { reason: "resume", sessionId: "s4" });
      expect(yield* take(cc.cleared)).toBe("");
    }),
  );

  it.effect("the band draws no line for a developer preview", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const dir = yield* freshDir();
      const previewDir = yield* createPage(path.join(dir, "preview"), PAGE_HTML);
      const workDir = yield* createPage(path.join(dir, "work"), PAGE_HTML);
      yield* PREVIEW.write(path.join(previewDir, PREVIEW_FILE), {
        example: "example.html",
        checkout: "leaf",
        interaction: "user",
        started: DateTime.formatIso(yield* DateTime.now),
        input: { source: "example.html", authored: "authored" },
      });
      const cc = yield* startCC("cc-preview");
      yield* holdingPage(cc, previewDir, true);
      expect(yield* take(cc.environ)).toEqual({ [LIMIT]: "90000" });
      yield* cc.settle();
      for (const drawn of yield* drain(cc.bands)) {
        expect(bandLines(drawn.terminal, "terminal")).toEqual([]);
        expect(bandLines(drawn.desktop, "desktop")).toEqual([]);
      }
      yield* claimFromEnv(workDir).pipe(withEnv(cc.env()));
      yield* serveFake(workDir);
      const listing = yield* publishListing(workDir);
      yield* expectBand(cc, [[`Leaf ${listing.title}`, listing.url]]);
    }),
  );

  it.effect("Leaf hears nothing from a subagent and hands it nothing", () =>
    Effect.gen(function* () {
      const held = yield* withHeldPage("cc-subagent");
      const firstAsked = yield* held.admit({
        kind: "comment",
        author: "user",
        text: "Which Python?",
      });
      const sub = { agentId: "a1" };
      yield* held.cc.emit("tool.call", call(LEAF_ENDED, "u", { runs: true, ...sub }));
      yield* held.cc.emit("turn.complete", { ...ENDED, ...sub });
      yield* held.cc.emit("turn.complete", ENDED);
      expect((yield* take(held.cc.steps))["turn_end"]).toBe(true);
      yield* takeDebug(held.cc, "Leaf: the turn-end check");
      yield* held.cc.settle();
      expect((yield* drain(held.cc.steps)).some((s) => Boolean(s["turn_end"]))).toBe(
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
      const pickups = yield* eventsOf(held.pageDir, "delivery");
      expect(pickups).toHaveLength(2);
      expect(pickups[1]!["events"]).toEqual([secondAsked.id]);
    }),
  );

  // Exercises ThreadTitles's real 5s RateLimitedError retry across an external driver + HTTP server.
  it.effect(
    "a comment is titled by a completion on the session's own model",
    () =>
      Effect.gen(function* () {
        const { pageDir, cc, server } = yield* withServedPage("cc-title", {
          completeReply: '{"title": "Poll interval"}',
          completeRefusals: 1,
          forkAnswer: JSON.stringify({ line: "Checking" }),
        });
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

        const refused = yield* take(cc.completions);
        expect(refused["model"]).toBe("haiku");
        expect(String(refused["prompt"])).toContain("Why does it poll 2 s?");
        expect(yield* take(cc.completions)).toEqual(refused);

        const t = expectOne(
          yield* waitFor(
            eventsOf(pageDir, "thread_title"),
            (r) => r.length > 0,
            "title",
          ),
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
      }),
    { tags: ["integration"] },
  );

  it.effect("the band follows the pages the session holds", () =>
    Effect.gen(function* () {
      const { pageDir, cc, services, server } = yield* withServedPage("cc-s1");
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

      yield* claimFromEnv(pageDir).pipe(
        withEnv({ ...cc.env(), CLAUDE_CODE_SESSION_ID: "cc-s2" }),
      );
      yield* expectBand(cc, []);
    }),
  );
});
