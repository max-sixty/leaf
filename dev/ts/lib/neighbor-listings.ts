/**
 * Other pages' listings for a benchmark to read past: some live, each with its
 * `server.lock` held by this process, and some an older Leaf left (`@6`).
 */
import fs from "node:fs";
import path from "node:path";
import { Effect } from "effect";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { writeLeaseFd } from "../../../server/platform/fs-ops.ts";
import { SERVER_LOCK } from "../../../server/platform/leases.ts";

const serverId = (i: number): string => `bench-srv-${i}`;

/** Make `count` page folders under `root`, each live until the scope closes, since
 *  this process holds its server's lease. */
export const holdNeighborPages = Effect.fn("neighborListings.holdNeighborPages")(
  function* (root: string, count: number) {
    const fileLock = yield* FileLock;
    const held: Array<string> = [];
    for (let i = 0; i < count; i++) {
      const dir = path.join(root, `neighbor-${i}`);
      fs.mkdirSync(dir, { recursive: true });
      const lease = yield* fileLock.acquire(path.join(dir, SERVER_LOCK));
      yield* writeLeaseFd(lease.fd, serverId(i));
      held.push(fs.realpathSync(dir));
    }
    return held;
  },
);

/** Write a listing for each of `live` and `stale` old ones into `listingsDir`. */
export const seedNeighborListings = (
  listingsDir: string,
  live: ReadonlyArray<string>,
  stale: number,
): void => {
  const write = (key: string, listing: Readonly<Record<string, unknown>>) =>
    fs.writeFileSync(path.join(listingsDir, `${key}.json`), JSON.stringify(listing));
  const nth = (i: number) => String(i).padStart(4, "0");
  for (const [i, page] of live.entries())
    write(`${nth(i)}${"a".repeat(60)}`, {
      page,
      server_id: serverId(i),
      url: `http://127.0.0.1:${40000 + i}/${"b".repeat(16)}/?t=${"c".repeat(32)}`,
      title: `Neighbor ${i}`,
      claim_session: `bench-session-${i}`,
      session_name: `Bench Session ${i}`,
      session_cwd: "/tmp/bench",
      agent: "Claude",
      opened: true,
      activity: {
        presence: "away",
        state: "idle",
        reason: null,
        intervention: null,
        detail: "",
        counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
        ts: "2026-12-30T12:00:00.000Z",
        next_transition_at: null,
        step: null,
      },
      questions: [],
      threads: { open: 0, unread: 0 },
      unread_threads: [],
    });
  for (let i = 0; i < stale; i++)
    write(`${nth(i)}${"d".repeat(56)}@6`, {
      format: "leaf-page-listing/6",
      page: live[i % live.length] ?? "/gone",
      server_id: `old-${i}`,
    });
};
