/** Shared test fixtures for pure record/serving tests under `server/`. */
import { BunServices } from "@effect/platform-bun";
import { DateTime, Effect, Path } from "effect";
import type { PagePresence } from "../agents/presence";
import { randomHex } from "../platform/util";
import {
  LAYER_FILE,
  composePageFromSnapshots,
  readLayerPackages,
} from "../source/layer";
import type { ComposedRegistry } from "../source/registry";
import { pluginRoot } from "../storage/files";
import { loggedIds, toEventRecord } from "./events";
import { withPageTransaction } from "./transaction";

export const UNCLAIMED: PagePresence = {
  handover: {},
  listening: false,
  unanswered_wake: null,
  cursor: 0,
  user_unacknowledged: 0,
  agent: "Agent",
  session_alive: null,
  live_turn: null,
  claim_session: null,
  session_name: null,
  turn: null,
  turn_closed: null,
  turn_opened: null,
  session_began: null,
  claimed_at: null,
  turn_takes_input: false,
  input_wakes: false,
  session_cwd: null,
};

export const loadComposedRegistry = (
  packageNames: ReadonlyArray<string>,
): Promise<ComposedRegistry> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const pathService = yield* Path.Path;
      const root = yield* pluginRoot();
      const packages = yield* readLayerPackages({ packages: packageNames }, root);
      const { registry } = yield* composePageFromSnapshots({
        packages,
        packageNames,
        pageRegistryPath: "page/registry.json",
        pageWidgets: [],
        layerPath: pathService.join(root, LAYER_FILE),
      });
      return registry;
    }).pipe(Effect.provide(BunServices.layer)),
  );

export const appendEvent = (
  pageDir: string,
  event: Readonly<Record<string, unknown>>,
  ts?: string,
) =>
  withPageTransaction(
    pageDir,
    ts !== undefined ? { now: Effect.succeed(ts) } : {},
    (txn) => txn.appendAdmitted(event).pipe(Effect.map(({ record }) => record)),
  );

export const appendRawRecord = (
  pageDir: string,
  event: Readonly<Record<string, unknown>>,
) =>
  withPageTransaction(pageDir, {}, (txn) =>
    DateTime.now.pipe(
      Effect.flatMap((now) => {
        const used = loggedIds(txn.events);
        let id = randomHex(4);
        while (used.has(id)) id = randomHex(4);
        return txn.appendRecords([
          toEventRecord(
            { id, ts: DateTime.formatIso(now), ...event },
            txn.events.length + 1,
          ),
        ]);
      }),
      Effect.map(([record]) => record!),
    ),
  );

export const appendComment = (
  pageDir: string,
  text: string,
  idOrExtra?: string | Readonly<Record<string, unknown>>,
) =>
  appendEvent(pageDir, {
    kind: "comment",
    author: "user",
    revision: 1,
    text,
    ...(typeof idOrExtra === "string" ? { id: idOrExtra } : idOrExtra),
  });

export const appendUserReply = (
  pageDir: string,
  parent: string,
  text: string,
  extra?: Readonly<Record<string, unknown>>,
) =>
  appendEvent(pageDir, {
    kind: "reply",
    author: "user",
    parent,
    revision: 1,
    text,
    ...extra,
  });
