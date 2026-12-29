/**
 * One Bun process per Playwright test worker that serves its tests' pages,
 * runs the page, data, file and thread commands the harness needs, caches
 * `page init` templates per package selection, and drives the server-only
 * thread, delivery, and Codex-claim calls that have no CLI flag, through the modules
 * `bin/leaf` runs. A `leaf` process compiles Leaf's source and reads all it ships again each time
 * it starts, which took longer than most tests' own steps.
 *
 * Tests share only what no test can change: the loaded copy of Leaf and the serving
 * runtime prepared from it. Every service that holds a page, log, session or state home
 * is built anew for each request, from the environment the request brings
 * (`harness-isolation.spec.ts`). A program that Leaf starts from here has the worker's
 * environment instead, so a test of one gives its page a persistent lifetime, whose
 * server is a process of its own.
 *
 * `tests/e2e/harness/leaf-host.ts` starts it and asks it over a Node IPC channel. The
 * process ends when that channel closes.
 */
import fs from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import {
  Cause,
  ConfigProvider,
  DateTime,
  Effect,
  Exit,
  Layer,
  Option,
  Scope,
} from "effect";
import { Command } from "effect/cli";
import type {
  HostAnswer,
  HostComposedDoc,
  HostRequest,
  HostSessionEnv,
} from "./messages.ts";
import { userError } from "../../../dev/ts/lib/cli.ts";
import { composeProductDoc, mediaUrl } from "../../../dev/ts/lib/docs.ts";
import { pinnedAssets } from "../../../dev/ts/lib/leaf-assets.ts";
import {
  type LeafRunner,
  namedSource,
  preparePage,
  readFixture,
} from "../../../dev/ts/lib/page-fixtures.ts";
import { runChecked } from "../../../dev/ts/lib/process.ts";
import { Claims } from "../../../server/agents/claims.ts";
import { Delivery } from "../../../server/agents/delivery.ts";
import { Sessions } from "../../../server/agents/sessions.ts";
import { Thread } from "../../../server/agents/thread.ts";
import { dataCommand } from "../../../server/commands/data.ts";
import { fileCommand } from "../../../server/commands/file.ts";
import { pageCommand } from "../../../server/commands/page-events.ts";
import { threadCommand } from "../../../server/commands/thread.ts";
import { LiveLayer } from "../../../server/live-layer.ts";
import { startTemporaryPageServer } from "../../../server/pages/hosting.ts";
import { renewForCommand } from "../../../server/pages/renewal.ts";
import { runLeafCommand } from "../../../server/platform/cli-presenter.ts";
import { Leases, WAITER_LOCK } from "../../../server/platform/leases.ts";
import { SignalExit } from "../../../server/platform/run-main.ts";
import { randomHex, readEnv } from "../../../server/platform/util.ts";
import { initialTailState, readTail } from "../../../server/records/events.ts";
import { withPageTransaction } from "../../../server/records/transaction.ts";
import { outputFindings } from "../../../server/render/output-findings.ts";
import { ServingRuntime } from "../../../server/serving/runtime.ts";
import { WakeNotifier } from "../../../server/serving/services.ts";
import {
  type ComposedRegistry,
  HTML_NAME_RE,
} from "../../../server/source/registry.ts";
import { LoadedCopyLayer } from "../../../server/storage/loaded-copy.ts";
import { StateHome } from "../../../server/storage/state-home.ts";

const leafCommand = Command.make("leaf").pipe(
  Command.withSubcommands([pageCommand, dataCommand, fileCommand, threadCommand]),
);

const PageLayer = WakeNotifier.liveLayer.pipe(Layer.provideMerge(LiveLayer));

const shared = await Effect.runPromise(
  Layer.buildWithScope(
    ServingRuntime.layer.pipe(
      Layer.provideMerge(LoadedCopyLayer),
      Layer.provideMerge(BunServices.layer),
    ),
    Scope.makeUnsafe(),
  ),
);

/** Runs `effect` as a `leaf` process with `env` (or the worker's own env when
 *  omitted) would, over the shared copy of Leaf. */
const inSession = <A, E, R>(
  env: HostSessionEnv | undefined,
  effect: Effect.Effect<A, E, R>,
) =>
  effect.pipe(
    // Otherwise a layer that the shared runtime was built from, such as the revision
    // cache, would come from there.
    Effect.provideService(Layer.CurrentMemoMap, Layer.makeMemoMapUnsafe()),
    env === undefined
      ? (e) => e
      : Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromEnvRecord(env),
        ),
    Effect.provideContext(shared),
  );

const withLive = <A, E, R>(env: HostSessionEnv, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(LiveLayer), (provided) => inSession(env, provided));

const servers = new Map<string, Scope.Closeable>();
const waitLeases = new Map<string, Scope.Closeable>();

const runInProcess = (env: HostSessionEnv | undefined, args: ReadonlyArray<string>) => {
  const out: Array<string> = [];
  const say = (line: string) => Effect.sync(() => void out.push(line));
  return runLeafCommand(leafCommand, args, {
    writeStdout: say,
    writeStderr: say,
  }).pipe(
    Effect.provideService(
      SignalExit,
      SignalExit.of({
        setExitCode: () => Effect.void,
        receivedSignal: Effect.undefined,
      }),
    ),
    (command) => inSession(env, command),
    Effect.flatMap(({ exitCode }) =>
      exitCode === 0
        ? Effect.succeed(out.join("\n"))
        : Effect.fail(`exit code ${exitCode}\n${out.join("\n")}`),
    ),
  );
};

// Worker-scoped cache of `leaf page init` templates, keyed by package selection,
// stored alongside the worker's `XDG_STATE_HOME` so worker teardown removes it.
const workerStateHome = await Effect.runPromise(readEnv("XDG_STATE_HOME"));
const templatesDir = path.join(path.dirname(workerStateHome!), "templates");
const templates = new Map<string, Promise<string>>();
let templateCounter = 0;

const isNamedSelection = (selection: ReadonlyArray<string>): boolean => {
  if (selection.length === 1 && selection[0] === "--no-packages") return true;
  if (selection.length === 0 || selection.length % 2 !== 0) return false;
  for (let i = 0; i < selection.length; i += 2) {
    if (selection[i] !== "--package" || !HTML_NAME_RE.test(selection[i + 1]!)) {
      return false;
    }
  }
  return true;
};

const copyTemplate = (
  selection: ReadonlyArray<string>,
  destination: string,
): Effect.Effect<void, unknown> =>
  Effect.tryPromise(async () => {
    const key = JSON.stringify(selection);
    let pending = templates.get(key);
    if (!pending) {
      fs.mkdirSync(templatesDir, { recursive: true });
      const templateDir = path.join(templatesDir, `tpl-${templateCounter++}`);
      pending = Effect.runPromise(
        runInProcess(undefined, ["page", "init", ...selection, templateDir]),
      ).then(
        () => templateDir,
        (err) => {
          templates.delete(key);
          throw err;
        },
      );
      templates.set(key, pending);
    }
    const templateDir = await pending;
    fs.cpSync(templateDir, destination, { recursive: true });
  });

const resolveAuthored = (source: string) =>
  fs.existsSync(source) ? Effect.succeed(source) : namedSource(source);

const closing = (scopes: Map<string, Scope.Closeable>, key: string) => {
  const scope = scopes.get(key);
  scopes.delete(key);
  return scope === undefined
    ? Effect.succeed("")
    : Scope.close(scope, Exit.void).pipe(Effect.as(""));
};

const answer = (request: HostRequest): Effect.Effect<string, unknown> => {
  switch (request.op) {
    case "run":
      return runInProcess(request.env, request.args);
    case "initTemplate":
      return copyTemplate(request.selection, request.pageDir).pipe(Effect.as(""));
    case "authoredSource":
      return withLive(request.env, resolveAuthored(request.source));
    case "events":
      return inSession(
        request.env,
        readTail(`${request.pageDir}/events.jsonl`, initialTailState(), 0),
      ).pipe(Effect.map(({ events }) => JSON.stringify(events)));
    case "serve": {
      const scope = Scope.makeUnsafe();
      const start = renewForCommand(request.pageDir).pipe(
        Effect.andThen(
          startTemporaryPageServer(request.pageDir, {
            token: request.token,
            port: request.port,
            publication: request.publication,
          }),
        ),
      );
      // The page's services live in its server's scope, since a running page works on in
      // theirs, as when Leaf names a thread.
      return Layer.buildWithScope(PageLayer, scope).pipe(
        Effect.flatMap((services) => Effect.provideContext(start, services)),
        Scope.provide(scope),
        (serving) => inSession(request.env, serving),
        Effect.map(({ url }) => {
          servers.set(url, scope);
          return url;
        }),
      );
    }
    case "outputFindings":
      return Effect.succeed(
        JSON.stringify(
          outputFindings(request.outputs, request.registry as ComposedRegistry),
        ),
      );
    case "stop":
      return closing(servers, request.url);
    case "postReply":
      return withLive(
        request.env,
        Thread.use((t) =>
          t.postReply(request.pageDir, request.address, request.options),
        ),
      ).pipe(Effect.map((record) => JSON.stringify(record)));
    case "failAnswer":
      return withLive(
        request.env,
        Thread.use((t) =>
          t.failAnswer(
            request.pageDir,
            request.responds,
            "turn_failed",
            "The agent's turn ended without an answer to this message. Send it again to retry.",
            { attempt: "the-failed-attempt" },
          ),
        ),
      ).pipe(Effect.map((record) => JSON.stringify(record)));
    case "freezeEvent":
      return withLive(
        request.env,
        Delivery.use((delivery) =>
          withPageTransaction(request.pageDir, {}, (txn) =>
            delivery.batchData(request.pageDir, txn, [
              txn.events.find((e) => e.id === request.eventId)!,
            ]),
          ),
        ),
      ).pipe(Effect.map((batch) => JSON.stringify(batch)));
    case "pickUp":
      return withLive(
        request.env,
        Delivery.use((delivery) =>
          withPageTransaction(request.pageDir, {}, (txn) =>
            delivery.recordPickup(
              txn,
              request.eventIds.map((id) => txn.events.find((e) => e.id === id)!),
              request.failure
                ? { phase: "failed", failure: request.failure }
                : undefined,
            ),
          ),
        ),
      ).pipe(Effect.as(""));
    case "prepareAuthored": {
      const asUser = (args: ReadonlyArray<string>) => (cause: unknown) =>
        userError(`leaf ${args.join(" ")} failed: ${String(cause)}`);
      const runInProcessAsUser = (args: ReadonlyArray<string>) =>
        runInProcess(request.env, args).pipe(Effect.mapError(asUser(args)));
      const runSubprocess = (args: ReadonlyArray<string>, stdin?: string) =>
        runChecked(path.resolve("bin/leaf"), args, {
          env: request.env,
          label: `leaf ${args.join(" ")}`,
          ...(stdin === undefined ? {} : { stdin }),
        });
      const runLeaf: LeafRunner = (args, stdin) => {
        if (args[0] === "page" && args[1] === "init" && args.length >= 3) {
          const selection = args.slice(2, -1);
          const dest = args.at(-1)!;
          if (isNamedSelection(selection)) {
            return copyTemplate(selection, dest).pipe(
              Effect.as(""),
              Effect.mapError(asUser(args)),
            );
          }
        }
        if (args[0] === "data" && args[1] === "set" && stdin !== undefined) {
          const nextArgs: Array<string> = [];
          for (let i = 0; i < args.length; i += 1) {
            if (args[i] === "--file" && args[i + 1] === "-") {
              i += 1;
              continue;
            }
            nextArgs.push(args[i]!);
          }
          return runInProcessAsUser([...nextArgs, `--text=${stdin}`]);
        }
        if (args[0] === "package" && args[1] === "run") {
          const [, , pkg, script, ...rest] = args;
          const scriptPath =
            pkg !== undefined &&
            script !== undefined &&
            HTML_NAME_RE.test(pkg) &&
            script.endsWith(".ts")
              ? path.resolve("packages", pkg, "scripts", script)
              : undefined;
          if (scriptPath !== undefined && fs.existsSync(scriptPath)) {
            return runChecked(
              process.execPath,
              [
                "--no-install",
                "--no-env-file",
                "--config=/dev/null",
                "--tsconfig-override=/dev/null",
                scriptPath,
                "--",
                ...rest,
              ],
              {
                env: { ...request.env, LEAF_BIN: path.resolve("bin/leaf") },
                label: `leaf ${args.join(" ")}`,
                ...(stdin === undefined ? {} : { stdin }),
              },
            );
          }
          return runSubprocess(args, stdin);
        }
        if (stdin !== undefined) return runSubprocess(args, stdin);
        return runInProcessAsUser(args);
      };
      return withLive(
        request.env,
        Effect.gen(function* () {
          const source = yield* resolveAuthored(request.source);
          const rawFixture = yield* readFixture(source, { runLeaf });
          const fixture =
            request.log === false ? { ...rawFixture, seed: null } : rawFixture;
          const { versions } = yield* preparePage(request.pageDir, fixture, runLeaf, {
            currentNote: "t",
            ...(request.html !== undefined ? { composedMarkup: request.html } : {}),
          });
          return String(versions);
        }),
      );
    }
    case "composeDoc":
      return withLive(
        request.env,
        Effect.gen(function* () {
          const markup = fs.readFileSync(request.source, "utf8");
          const html = yield* composeProductDoc(request.source, markup);
          const media = fs
            .globSync(path.join(yield* pinnedAssets(), "examples", "example-*.jpg"))
            .map((file) => [mediaUrl(file), file] as const)
            .filter(([url]) => html.includes(url));
          const composed: HostComposedDoc = { html, media: Object.fromEntries(media) };
          return JSON.stringify(composed);
        }),
      );
    case "takeWaitLease": {
      const scope = Scope.makeUnsafe();
      return withLive(
        request.env,
        Leases.use((leases) =>
          leases.takeLease(path.join(request.pageDir, WAITER_LOCK)),
        ),
      ).pipe(
        Scope.provide(scope),
        Effect.flatMap(Effect.fromOption),
        Effect.map(() => {
          waitLeases.set(request.pageDir, scope);
          return "";
        }),
      );
    }
    case "releaseWaitLease":
      return closing(waitLeases, request.pageDir);
    case "claimCodex": {
      const scope = servers.get(request.url)!;
      const acquire = Effect.gen(function* () {
        const sessions = yield* Sessions;
        const claims = yield* Claims;
        const leases = yield* Leases;
        const home = yield* StateHome;
        const session = yield* sessions.ensure("codex-thread", {
          kind: "pid",
          pid: process.pid,
        });
        yield* claims.publish(request.pageDir, {
          page: request.pageDir,
          id: "codex-thread",
          harness: "codex",
          agent: "Codex",
          cwd: process.cwd(),
          ts: yield* DateTime.now,
          generation: session.generation,
          acquisition: randomHex(16),
        });
        Option.getOrThrow(
          yield* leases.takeLease(home.sessionLeasePath("codex-thread", "wait")),
        );
        yield* withPageTransaction(request.pageDir, {}, (txn) =>
          txn.appendAdmitted(
            { kind: "handover", author: "agent" },
            { voice: { agent: "Codex", session: "codex-thread" } },
          ),
        );
      });
      return Layer.buildWithScope(LiveLayer, scope).pipe(
        Effect.flatMap((services) => Effect.provideContext(acquire, services)),
        Scope.provide(scope),
        (claiming) => inSession(request.env, claiming),
        Effect.as(""),
      );
    }
  }
};

const toAnswer = (id: number, exit: Exit.Exit<string, unknown>): HostAnswer =>
  Exit.isSuccess(exit)
    ? { id, value: exit.value }
    : { id, error: Cause.pretty(exit.cause) };

process.on("disconnect", () => process.exit());
process.on("message", (request: HostRequest) => {
  void Effect.runPromiseExit(answer(request)).then((exit) =>
    process.send!(toAnswer(request.id, exit)),
  );
});
