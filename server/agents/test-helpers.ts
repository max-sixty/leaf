/** What the agent and serving suites share: a scratch directory, a claimed page and its log. */
import { BunServices } from "@effect/platform-bun";
import {
  ConfigProvider,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Path,
  Schedule,
} from "effect";
import { LiveLayer } from "../live-layer";
import { withPageTransaction } from "../records/transaction";
import { canonicalPath } from "../storage/files";
import { Claims } from "./claims";
import type { HarnessName } from "./harnesses/types";
import type { SessionOwner } from "./schemas";
import { Sessions } from "./sessions";

export type Obj = Record<string, unknown>;

export const withDir = <A, E, R>(
  prefix: string,
  fn: (dir: string, fs: FileSystem.FileSystem, p: Path.Path) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const [fs, p] = [yield* FileSystem.FileSystem, yield* Path.Path];
    return yield* fn(yield* fs.makeTempDirectoryScoped({ prefix }), fs, p);
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

export const append = (page: string, ev: Readonly<Obj>) =>
  withPageTransaction(page, {}, (tx) => tx.appendAdmitted(ev)).pipe(
    Effect.map((r) => r.record),
  );
export const comment = (page: string, text: string, extra: Readonly<Obj> = {}) =>
  append(page, { kind: "comment", author: "user", revision: 1, text, ...extra });

/** Claim `dir` for the session `id`, and give the page's canonical path. */
export const claimPage = Effect.fnUntraced(function* (
  dir: string,
  id: string,
  harness: HarnessName = "claude-code",
  agent = "Claude",
  owner: SessionOwner = { kind: "pid", pid: process.pid },
) {
  const page = yield* canonicalPath(dir);
  const { generation } = yield* (yield* Sessions).ensure(id, owner);
  yield* (yield* Claims).publish(page, {
    page,
    ts: yield* DateTime.now,
    id,
    generation,
    acquisition: `acq-${id}`,
    harness,
    agent,
    cwd: (yield* Path.Path).dirname(page),
  });
  return page;
});

/** Wait for `read` to answer something, however long that takes. */
export const eventually = <A, E, R>(read: Effect.Effect<A | undefined, E, R>) =>
  read.pipe(
    Effect.repeat({
      until: (value) => value !== undefined,
      schedule: Schedule.spaced("25 millis"),
    }),
    Effect.map((value) => value as A),
  );

/** Fast `LiveLayer` bound to an isolated environment map. */
export const makeFastLayer = (env: Readonly<Record<string, string | undefined>>) =>
  LiveLayer.pipe(
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
    Layer.provideMerge(BunServices.layer),
  );

/** Reserve and immediately release an ephemeral loopback TCP port. */
export const freeLoopbackPort = (): number => {
  const probe = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(),
  });
  const port = probe.port!;
  void probe.stop(true);
  return port;
};
