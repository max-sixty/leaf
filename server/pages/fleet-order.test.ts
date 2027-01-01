/** Contract tests for `packages/fleet/scripts/order.ts`. */
import { BunHttpPlatform, BunServices } from "@effect/platform-bun";
import { assert, describe } from "@effect/vitest";
import { ConfigProvider, DateTime, Effect, Layer } from "effect";
import { Claims } from "../agents/claims";
import { LiveAgentsLayer } from "../agents/live-layer";
import { runProcess } from "../commands/cli-test-helpers";
import { FileLock } from "../platform/file-lock";
import { writeLeaseFd } from "../platform/fs-ops";
import { writeStub } from "../platform/launcher-test-helpers";
import { shellQuote } from "../platform/util";
import type { EventRecord } from "../records/events";
import { withPageTransaction } from "../records/transaction";
import { pageListingPath } from "../serving/listing-publisher";
import { startPageServer } from "../serving/page-server";
import { makeLivePageSource } from "../serving/page-source";
import { ServingRuntime } from "../serving/runtime";
import { NoopWakeLayer } from "../serving/serving-test-helpers";
import { DATA_SOURCE_RECORD } from "../source/data";
import {
  DATA_DIR,
  SERVER_LOCK,
  atomicReplaceFiles,
  canonicalPath,
  launcher,
} from "../storage/files";
import {
  BUN_SCRIPT_FLAGS,
  type FleetPage,
  anHourAgoIso,
  fleetScriptsDir,
  inTempDir,
  makeFleetPage,
  makeFleetRow,
} from "./fleet-test-helpers";
import { cmdInit } from "./vendoring";

const ORIGIN = "http://leaf.test:4000";
const CHANGED = "What waits on the user changed since you last looked:\n";
const textEncoder = new TextEncoder();

const leafPageHtml = (title: string, body: string, layout = "column") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>${title}</title></head>` +
  `<body><main class="layout-${layout}">${body}</main></body></html>\n`;

const makeLiveLayer = (stateHome: string) => {
  const envLayer = ConfigProvider.layer(
    ConfigProvider.fromEnvRecord({
      XDG_STATE_HOME: stateHome,
      CLAUDE_PID: String(process.pid),
    }),
  );
  const agents = LiveAgentsLayer.pipe(
    Layer.provideMerge(envLayer),
    Layer.provideMerge(BunServices.layer),
  );
  return Layer.mergeAll(
    BunHttpPlatform.layer,
    ServingRuntime.layer,
    NoopWakeLayer,
  ).pipe(Layer.provideMerge(agents));
};

const runOrder = (
  fleet: FleetPage,
  command: string,
  listings: ReadonlyArray<ReadonlyArray<unknown>>,
  stdin = "",
) =>
  Effect.gen(function* () {
    fleet.setListings(listings);
    const result = yield* fleet.run("order.ts", [command, fleet.directory], { stdin });
    assert.deepStrictEqual([result.exitCode, result.stderr], [0, ""]);
    return result.stdout;
  });

const runOrderRefused = (
  fleet: FleetPage,
  command: string,
  listings: ReadonlyArray<ReadonlyArray<unknown>>,
) =>
  Effect.gen(function* () {
    fleet.setListings(listings);
    const result = yield* fleet.run("order.ts", [command, fleet.directory]);
    assert.deepStrictEqual([result.exitCode, result.stdout], [1, ""]);
    return result.stderr;
  });

const GOAL = { id: "launch", title: "Launch it", says: "The posts are written." };

const ranked = (...numbers: ReadonlyArray<number>) =>
  JSON.stringify({ order: numbers.map((row) => ({ row, why: `Reason ${row}` })) });

const settleOrder = (fleet: FleetPage, rows: ReadonlyArray<unknown>) =>
  Effect.gen(function* () {
    yield* runOrder(fleet, "rows", [rows]);
    yield* runOrder(fleet, "set", [], ranked(...rows.map((_, i) => i + 1)));
  });

describe("packages/fleet/scripts/order.ts", () => {
  inTempDir(
    "follows the last order and marks new, changed, and gone sessions",
    function* ({ path, dir }) {
      const fleet = yield* makeFleetPage(path.join(dir, "fleet"));
      const ago = yield* anHourAgoIso;
      const asks = makeFleetRow(ORIGIN, "asks", "Asks", "Claude", 1, 0, ago);
      const gone = makeFleetRow(ORIGIN, "gone", "Gone", "Claude", 1, 0, ago);
      const still = makeFleetRow(ORIGIN, "still", "Still", "Codex", 0, 2, ago);

      const first = yield* runOrder(fleet, "rows", [[gone, still, asks]]);
      assert.include(first, "Order them from scratch");
      assert.notInclude(first, "(new)");
      assert.notInclude(first, "last reason");
      assert.deepStrictEqual(
        (yield* runOrder(fleet, "set", [], ranked(3, 1, 2))).trim().split("\n"),
        ["1. Asks | Reason 3", "2. Gone | Reason 1", "3. Still | Reason 2"],
      );

      const rows = [
        makeFleetRow(ORIGIN, "arrived", "Arrived", "Codex", 0, 1, ago),
        makeFleetRow(ORIGIN, "still", "Still", "Codex", 0, 1, ago),
        makeFleetRow(ORIGIN, "asks", "Asks", "Claude", 2, 0, ago, {
          state: "running",
          step: { kind: "working", since: ago },
        }),
      ];
      const listing = yield* runOrder(fleet, "rows", [rows]);
      assert.include(
        listing,
        'Gone since your last order (answered, quiet or ended): "Gone" ' +
          "(your last reason: Reason 1).",
      );
      assert.include(
        listing,
        "[1] (changed) Asks\n" +
          "    Claude · /Users/max/workspace/aviary.asks · working (began 1h ago)\n" +
          '    page "Asks"\n' +
          "      agent: has it in hand (last activity 1h ago)\n" +
          '      waiting on the user: "untitled"; "untitled"\n' +
          "    your last reason: Reason 3\n" +
          "[2] Still\n",
      );
      assert.include(listing, "[3] (new) Arrived");
      assert.include(listing, '      unread threads: "t0"\n');

      // Still keeps its last words. What waits in Asks changed, so its last ones go, and
      // the page's own check of the data refuses the order until it has new ones.
      const order = { order: [{ row: 3, why: "New" }, { row: 1 }, { row: 2 }] };
      assert.strictEqual(
        yield* runOrder(fleet, "set", [], JSON.stringify(order)),
        "1. Arrived | New\n2. Asks | \n3. Still | Reason 2\n",
      );
    },
  );

  inTempDir(
    "groups a session's pages into one row to rank and skips unclaimed pages",
    function* ({ path, dir }) {
      const fleet = yield* makeFleetPage(path.join(dir, "fleet"));
      const ago = yield* anHourAgoIso;
      const rows = [
        makeFleetRow(ORIGIN, "a", "Launch posts", "Claude", 1, 0, ago, {
          session: "p",
          name: "Prose",
        }),
        makeFleetRow(ORIGIN, "solo", "Solo", "Codex", 0, 0, ago),
        makeFleetRow(ORIGIN, "b", "Principles", "Claude", 1, 1, ago, { session: "p" }),
        makeFleetRow(ORIGIN, "copy", "Copy", "Agent", 1, 0, ago, { presence: "gone" }),
        ...["c", "d"].map((k) =>
          makeFleetRow(ORIGIN, k, k, "Codex", 0, 0, ago, { session: "q" }),
        ),
      ];
      const listing = yield* runOrder(fleet, "rows", [rows]);
      assert.include(listing, "There are 3 sessions; return all 3.");
      assert.include(
        listing,
        '[1] Prose\n    Claude · /Users/max/workspace/aviary.p\n    page "Launch',
      );
      assert.include(listing, '    page "Principles"\n');
      assert.include(listing, "[2] Solo\n");
      assert.include(listing, "[3] /Users/max/workspace/aviary.q\n");

      assert.strictEqual(
        yield* runOrder(
          fleet,
          "set",
          [],
          JSON.stringify({
            goals: [GOAL],
            order: [
              { row: 1, why: "Reason 1", goal: "launch" },
              ...[1, 3, 4, 0].map((row) => ({ row, why: `Reason ${row}` })),
            ],
          }),
        ),
        "1. Prose | Reason 1\n" +
          "2. /Users/max/workspace/aviary.q | Reason 3\n" +
          "Left out, so Fleet puts them after the ranked sessions: Solo\n",
      );
      const sources = yield* fleet.readSources;
      const orderEntries = (
        sources["fleet-order"] as {
          readonly value: { readonly order: ReadonlyArray<Record<string, unknown>> };
        }
      ).value.order;
      assert.strictEqual(orderEntries.length, 2);
      assert.deepStrictEqual(orderEntries[0], {
        session: "p",
        title: "Prose",
        why: "Reason 1",
        goal: "launch",
        waiting: { questions: ["a:w:0", "b:w:0"], unread: ["b:m0"] },
      });

      // The goals stand, each session under its own, until an order gives them again.
      const again = yield* runOrder(fleet, "rows", [rows]);
      assert.include(again, '- launch: "Launch it". The posts are written.\n');
      assert.include(
        again,
        "    your last reason: Reason 1\n    your last goal: launch",
      );
      yield* runOrder(fleet, "set", [], ranked(1, 2, 3));
      const kept = (yield* fleet.readSources)["fleet-order"] as {
        readonly value: {
          readonly goals: unknown;
          readonly order: ReadonlyArray<Record<string, unknown>>;
        };
      };
      assert.deepStrictEqual(kept.value.goals, [GOAL]);
      assert.deepStrictEqual(
        kept.value.order.map(({ goal }) => goal),
        ["launch", undefined, undefined],
      );
      yield* runOrder(fleet, "set", [], '{"order": [{"row": 1, "goal": null}]}');
      const left = (yield* fleet.readSources)["fleet-order"] as typeof kept;
      assert.isUndefined(left.value.order[0]!["goal"]);
    },
  );

  inTempDir(
    "keeps a session marked finished while each order says so and it does no more",
    function* ({ path, dir }) {
      const fleet = yield* makeFleetPage(path.join(dir, "fleet"));
      const ago = yield* anHourAgoIso;
      const rows = ["a", "b"].map((key) =>
        makeFleetRow(ORIGIN, key, key, "Claude", 0, 0, ago),
      );
      const marks = Effect.map(fleet.readSources, (sources) =>
        (
          sources["fleet-order"] as {
            readonly value: {
              readonly order: ReadonlyArray<Record<string, unknown>>;
            };
          }
        ).value.order.map(({ finished }) => finished),
      );
      yield* runOrder(fleet, "rows", [rows]);
      const order = [
        { row: 1, why: "merged", finished: true },
        { row: 2, why: "in review" },
      ];
      yield* runOrder(fleet, "set", [], JSON.stringify({ order }));
      assert.deepStrictEqual(yield* marks, [true, undefined]);
      const again = yield* runOrder(fleet, "rows", [rows]);
      assert.include(again, "    your last reason: merged (finished)\n");
      assert.include(again, "    your last reason: in review\n");
      yield* runOrder(fleet, "set", [], '{"order": [{"row": 1}, {"row": 2}]}');
      assert.deepStrictEqual(yield* marks, [undefined, undefined]);

      // One that works again loses its mark for good, though it stops once more.
      const both = [1, 2].map((row) => ({ row, why: "merged", finished: true }));
      yield* runOrder(fleet, "set", [], JSON.stringify({ order: both }));
      const stepping = makeFleetRow(ORIGIN, "a", "a", "Claude", 0, 0, ago, {
        step: { kind: "working", since: ago },
      });
      yield* runOrderRefused(fleet, "watch", [rows, [stepping, rows[1]], rows]);
      assert.deepStrictEqual(yield* marks, [undefined, true]);
      const handling = makeFleetRow(ORIGIN, "b", "b", "Codex", 0, 0, ago, {
        state: "running",
      });
      yield* runOrderRefused(fleet, "watch", [[rows[0], handling], rows]);
      assert.deepStrictEqual(yield* marks, [undefined, undefined]);
    },
  );

  inTempDir(
    "marks a reply after the user read its thread, and wakes the holder once one asks",
    function* ({ fs, path, dir }) {
      const scriptsDir = yield* fleetScriptsDir;
      const leafBin = yield* launcher();
      const stateHome = path.join(dir, "state");
      const fleetDir = path.join(dir, "fleet");
      const neighborDir = path.join(stateHome, "leaf", "pages", "neighbor");

      yield* Effect.gen(function* () {
        const claims = yield* Claims;
        const fileLock = yield* FileLock;

        yield* cmdInit(fleetDir, { selected: ["ui", "fleet"] });
        yield* fs.writeFileString(
          path.join(fleetDir, "index.html"),
          leafPageHtml(
            "Fleet",
            '<lf-fleet id="fleet" source="fleet-order"></lf-fleet>',
            "workspace",
          ),
        );
        const canonFleet = yield* canonicalPath(fleetDir);
        const fleetServer = yield* startPageServer({
          pageDir: canonFleet,
        });

        const listed = {
          page: canonFleet,
          url: `${fleetServer.origin}${fleetServer.pageRoot}/?t=${fleetServer.token}`,
          claim_session: null,
        };
        const door = yield* writeStub(
          path.join(dir, "leaf-door"),
          `if [ "$1" = "page" ] && [ "$2" = "list" ]; then
  printf '%s\\n' ${shellQuote(JSON.stringify({ pages: [listed] }))}
  exit 0
fi
exec ${shellQuote(leafBin)} "$@"`,
        );

        yield* cmdInit(neighborDir, { selected: [] });
        yield* fs.writeFileString(
          path.join(neighborDir, "index.html"),
          leafPageHtml("Neighbor", "<p>hi</p>"),
        );
        const canonNeighbor = yield* canonicalPath(neighborDir);
        const harness = {
          name: "claude-code" as const,
          session: "s1",
          agent: "Claude",
        };
        yield* claims.publish(
          canonNeighbor,
          yield* claims.prepare(harness, canonNeighbor, dir),
        );
        const neighborLease = yield* fileLock.acquire(
          path.join(canonNeighbor, SERVER_LOCK),
        );
        yield* writeLeaseFd(neighborLease.fd, "fixture-server");
        const neighborSource = yield* makeLivePageSource(canonNeighbor);
        const neighborListingFile = yield* pageListingPath(canonNeighbor);
        yield* fs.makeDirectory(path.dirname(neighborListingFile), { recursive: true });

        const say = (event: Record<string, unknown>) =>
          Effect.gen(function* () {
            const ts = DateTime.formatIso(yield* DateTime.now);
            yield* withPageTransaction(canonNeighbor, {}, (txn) =>
              txn.appendRecords([{ ts, ...event } as EventRecord]),
            );
            const { listing } = yield* neighborSource.pageListing;
            yield* atomicReplaceFiles([
              {
                path: neighborListingFile,
                data: textEncoder.encode(
                  `${JSON.stringify({
                    page: canonNeighbor,
                    server_id: "fixture-server",
                    url: "http://127.0.0.1:1/neighbor/?t=tok",
                    ...listing,
                  })}\n`,
                ),
              },
            ]);
          });

        const run = (command: string, stdin = "") =>
          runProcess(
            process.execPath,
            [
              ...BUN_SCRIPT_FLAGS,
              path.join(scriptsDir, "order.ts"),
              command,
              canonFleet,
            ],
            { cwd: dir, env: { LEAF_BIN: door, XDG_STATE_HOME: stateHome }, stdin },
          );
        const said = (command: string, stdin = "") =>
          run(command, stdin).pipe(
            Effect.map((result) => {
              assert.strictEqual(result.exitCode, 0, result.stderr);
              return result.stdout;
            }),
          );

        const agent = { author: "agent", agent: "Claude", session: "s1" };
        const reply = (id: string, text: string, asks?: { question: true }) =>
          say({ kind: "reply", id, parent: "t", text, ...agent, ...asks });
        const read = (message: string) =>
          say({
            kind: "read",
            author: "user",
            messages: [{ message, version: message }],
          });

        yield* say({
          kind: "comment",
          id: "t",
          text: "Green, nothing to do",
          ...agent,
        });
        yield* reply("r0", "The numbers are below");
        yield* said("rows");

        assert.strictEqual(
          yield* said("set", JSON.stringify({ order: [{ row: 1, why: "FYI only" }] })),
          "1. Neighbor | FYI only\n",
        );
        const blank = yield* run(
          "set",
          JSON.stringify({ order: [{ row: 1, why: " " }] }),
        );
        assert.strictEqual(blank.exitCode, 1);
        assert.include(blank.stderr, "fleet-order");

        const listing = yield* said("rows");
        assert.include(listing, "[1] Neighbor\n");
        assert.include(listing, "    your last reason: FYI only");

        yield* read("t");
        yield* read("r0");
        yield* reply("r", "The numbers are in");
        assert.include(yield* said("rows"), "[1] (changed) Neighbor\n");

        yield* reply("r2", "Which column?", { question: true });
        const woken = yield* said("watch");
        assert.isTrue(
          woken.startsWith(`${CHANGED}- Neighbor: a question asked, `),
          woken,
        );
        assert.include(woken, 'new messages in "an untitled thread"');
      }).pipe(Effect.provide(makeLiveLayer(stateHome)));
    },
  );

  inTempDir(
    "stores data a script hands to real `bin/leaf` over a socket stdin",
    function* ({ fs, path, dir }) {
      const scriptsDir = yield* fleetScriptsDir;
      const leafBin = yield* launcher();
      const stateHome = path.join(dir, "state");
      const pageDir = path.join(dir, "fleet");

      yield* cmdInit(pageDir, { selected: ["ui", "fleet"] }).pipe(
        Effect.provide(makeLiveLayer(stateHome)),
      );
      yield* fs.writeFileString(
        path.join(pageDir, "index.html"),
        leafPageHtml(
          "Fleet",
          '<lf-fleet id="fleet" source="fleet-order"></lf-fleet>',
          "workspace",
        ),
      );
      const value = { goals: [], order: [] };
      const harnessesPath = path.join(scriptsDir, "lib", "harnesses.ts");
      const probeScript = `
import { setData } from ${JSON.stringify(harnessesPath)};
const probe = 'console.log(require("node:fs").fstatSync(0).isSocket())';
await Bun.write(Bun.stdout, Bun.spawnSync([process.execPath, "-e", probe], { stdin: Buffer.from("x") }).stdout);
setData(${JSON.stringify(pageDir)}, "fleet-order", ${JSON.stringify(JSON.stringify(value))});
`;
      const stored = yield* runProcess(
        process.execPath,
        [...BUN_SCRIPT_FLAGS, "-e", probeScript],
        {
          env: {
            LEAF_BIN: leafBin,
            XDG_STATE_HOME: stateHome,
            BUN_FEATURE_FLAG_DISABLE_MEMFD: "1",
          },
        },
      );
      assert.deepStrictEqual(
        [stored.exitCode, stored.stdout],
        [0, "true\n"],
        stored.stderr,
      );
      const storedPub = yield* DATA_SOURCE_RECORD.read(
        path.join(pageDir, DATA_DIR, "fleet-order.json"),
      );
      assert.deepStrictEqual(storedPub?.value, value);
    },
  );

  inTempDir(
    "wakes only for a question on another session's page, and then tells all that changed",
    function* ({ path, dir }) {
      const fleet = yield* makeFleetPage(path.join(dir, "fleet"));
      const ago = yield* anHourAgoIso;
      yield* settleOrder(fleet, [
        makeFleetRow(ORIGIN, "mine", "Mine", "Claude", 0, 0, ago),
        makeFleetRow(ORIGIN, "stopped", "Stopped", "Claude", 1, 0, ago),
        makeFleetRow(ORIGIN, "read", "Read", "Claude", 0, 1, ago),
        makeFleetRow(ORIGIN, "asks", "Asks", "Claude", 1, 0, ago),
      ]);
      yield* fleet.serve(
        fleet.port,
        { page_key: "mine", claim_session: "holder" },
        { page_key: "stopped", claim_session: "holder" },
        { page_key: "asks", claim_session: "session-asks" },
      );

      const asks = makeFleetRow(ORIGIN, "asks", "Asks", "Claude", 2, 0, ago);
      (asks["questions"] as Array<Record<string, unknown>>)[1]!["title"] =
        "Which column?";
      const rows = [
        makeFleetRow(ORIGIN, "mine", "Mine", "Claude", 1, 0, ago),
        makeFleetRow(ORIGIN, "read", "Read", "Claude", 0, 0, ago),
        asks,
      ];
      assert.strictEqual(
        yield* runOrder(fleet, "watch", [rows]),
        `${CHANGED}- Asks: a question asked, "Which column?"\n`,
      );
      const answered = makeFleetRow(ORIGIN, "asks", "Asks", "Claude", 0, 0, ago);
      const replied = makeFleetRow(ORIGIN, "read", "Read", "Claude", 0, 1, ago);
      (replied["unread_threads"] as Array<Record<string, unknown>>)[0]!["last_unread"] =
        "m9";
      assert.include(
        yield* runOrderRefused(fleet, "watch", [rows, [answered, replied]]),
        "server stopped",
      );
      const other = makeFleetRow(ORIGIN, "other", "Other", "Codex", 1, 0, ago);
      assert.strictEqual(
        yield* runOrder(fleet, "watch", [
          [answered, replied],
          [answered, replied, other],
        ]),
        `${CHANGED}- Asks: 2 questions left the queue\n` +
          '- Read: new messages in "an untitled thread"\n' +
          '- Other: a question asked, "untitled"\n',
      );
    },
  );

  inTempDir(
    "wakes no one when a row temporarily drops out of the listing",
    function* ({ path, dir }) {
      const fleet = yield* makeFleetPage(path.join(dir, "fleet"));
      const ago = yield* anHourAgoIso;
      const a = makeFleetRow(ORIGIN, "a", "A", "Claude", 1, 0, ago);
      const b = makeFleetRow(ORIGIN, "b", "B", "Codex", 0, 0, ago);
      const bAsks = makeFleetRow(ORIGIN, "b", "B", "Codex", 1, 0, ago);
      (bAsks["questions"] as Array<Record<string, unknown>>)[0]!["title"] =
        "Which column?";
      yield* settleOrder(fleet, [a, b]);

      assert.include(
        yield* runOrderRefused(fleet, "watch", [[a, b], [b], [], [a]]),
        "server stopped",
      );
      assert.strictEqual(
        yield* runOrder(fleet, "watch", [[bAsks]]),
        `${CHANGED}- B: a question asked, "Which column?"\n`,
      );
      assert.include(
        yield* runOrderRefused(fleet, "watch", [[a, bAsks]]),
        "server stopped",
      );
    },
  );

  inTempDir(
    "wakes no one for an unclaimed page until a session holds it again",
    function* ({ path, dir }) {
      const fleet = yield* makeFleetPage(path.join(dir, "fleet"));
      const ago = yield* anHourAgoIso;
      const copy = makeFleetRow(ORIGIN, "copy", "Launch", "Agent", 0, 0, ago);
      const copyAsks = makeFleetRow(ORIGIN, "copy", "Launch", "Agent", 2, 0, ago, {
        presence: "gone",
      });
      const heldAsks = makeFleetRow(ORIGIN, "copy", "Launch", "Agent", 2, 0, ago);
      const other = makeFleetRow(ORIGIN, "other", "Other", "Codex", 0, 0, ago);
      const otherAsks = makeFleetRow(ORIGIN, "other", "Other", "Codex", 1, 0, ago);
      yield* settleOrder(fleet, [copy, other]);

      assert.include(
        yield* runOrderRefused(fleet, "watch", [[copyAsks, other]]),
        "server stopped",
      );
      assert.strictEqual(
        yield* runOrder(fleet, "watch", [[copyAsks, otherAsks]]),
        `${CHANGED}- Other: a question asked, "untitled"\n`,
      );
      assert.strictEqual(
        yield* runOrder(fleet, "watch", [
          [copyAsks, otherAsks],
          [heldAsks, otherAsks],
        ]),
        `${CHANGED}- Launch: a question asked, "untitled"; a question asked, "untitled"\n`,
      );
    },
  );
});
