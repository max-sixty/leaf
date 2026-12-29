/**
 * Server/agent journey tests for indirect thread resolution membership (exact
 * history matching `leaf wait`) and Codex title App Server teardown on `SIGTERM`.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { cmdPageState, type WholePageState } from "../commands/page-state";
import { writeStub } from "../platform/launcher-test-helpers";
import { ProcessInfo } from "../platform/process-info";
import { activateSource, withActivatedPage } from "../records/activation";
import { readEvents } from "../records/events";
import { appendEvent } from "../records/test-helpers";
import {
  threadMemberships,
  threadNames,
  threadStructure,
  threadWidgets,
} from "../records/threads";
import { enclosingIds } from "../source/passages";
import {
  SETTLING_ACCEPT,
  createJourneyPage,
  leafOk,
  receiveThrough,
  runningServerUrl,
  serverPidsFor,
  setupSettlingPage,
  stopOnScopeExit,
  waitEmitted,
  withJourney,
} from "./journeys-test-helpers";
import { Sessions } from "./sessions";
import { claimSession, eventually } from "./test-helpers";

describe("agents/threads-journeys", () => {
  it.live("exact thread history and wait share indirect resolution events", () =>
    withJourney("leaf-thread-reading-", ({ root, p, fs }) =>
      Effect.gen(function* () {
        const { page } = yield* setupSettlingPage(p.join(root, "page"));
        yield* claimSession(page);
        yield* (yield* Sessions).recordHookSeen("s1");

        const accepted = yield* appendEvent(page, SETTLING_ACCEPT);
        yield* receiveThrough(page, accepted.seq);

        const rejected = yield* appendEvent(page, {
          ...SETTLING_ACCEPT,
          detail: { outcome: "reject" },
        });
        const w1 = yield* waitEmitted(page);
        assert.strictEqual(w1.exitCode, 0);
        assert.deepStrictEqual(
          w1.batch!.threads.map((t) => t.id),
          ["c1"],
        );

        yield* receiveThrough(page, rejected.seq);
        const undone = yield* appendEvent(page, {
          kind: "undo",
          author: "user",
          undoes: rejected.id,
          answered: true,
        });
        const w2 = yield* waitEmitted(page);
        assert.strictEqual(w2.exitCode, 0);
        assert.deepStrictEqual(
          w2.batch!.threads.map((t) => t.id),
          ["c1"],
        );

        const indexPath = p.join(page, "index.html");
        const nextHtml = (yield* fs.readFileString(indexPath)).replace(
          '<lf-suggestion id="sug-refill" resolves="c1">',
          '<lf-suggestion id="sug-refill" resolves="c1" restated>',
        );
        yield* fs.writeFileString(indexPath, nextHtml);
        yield* activateSource(page);
        const restated = (yield* readEvents(page)).at(-1)!;

        const records = yield* withActivatedPage(page, ({ tx, activeReading }) => {
          const names = threadNames(tx.events);
          const memberships = threadMemberships(
            tx.events,
            names,
            threadWidgets(threadStructure(tx.events), names),
            enclosingIds(activeReading!.reading.document),
          );
          const thread = names.get("c1")!;
          const ids = tx.events
            .filter((e) => memberships.get(e.id)?.includes(thread))
            .map((e) => e.id);
          return Effect.succeed(ids);
        });
        assert.deepStrictEqual(records, [
          "c1",
          accepted.id,
          rejected.id,
          undone.id,
          restated.id,
        ]);
        const state = (yield* cmdPageState(page)) as WholePageState;
        assert.isNull(state.threads[0]!.resolved);
      }),
    ),
  );

  it.live(
    "a terminated page server stops its spawned Codex title App Server",
    () =>
      withJourney("leaf-thread-titles-", ({ root, env, p, fs }) =>
        Effect.gen(function* () {
          const binDir = p.join(root, "title-codex");
          const pidFile = p.join(root, "title-server.pid");
          yield* writeStub(
            p.join(binDir, "codex"),
            `exec ${JSON.stringify(process.execPath)} --no-install -e '
const a = Bun.argv.slice(1);
if (a[0] !== "app-server") process.exit(1);
Bun.listen({ unix: a[2].replace(/^unix:\\/\\//, ""), socket: { data() {} } });
await Bun.write(${JSON.stringify(pidFile)}, String(process.pid));
await new Promise(() => {});
' "$@"`,
          );

          const page = yield* createJourneyPage(p.join(root, "page"));
          yield* stopOnScopeExit(page);
          yield* leafOk(["server", "start", page], {
            ...env,
            PATH: `${binDir}:${env["PATH"]}`,
          });
          yield* claimSession(page, { id: "codex-thread", harness: "codex" });

          const eventUrl = new URL((yield* runningServerUrl(page))!);
          eventUrl.pathname = "/api/event";
          const body = JSON.stringify({
            kind: "comment",
            revision: 1,
            text: "Name this new thread.",
          });
          const res = yield* Effect.promise(() =>
            fetch(eventUrl.toString(), {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body,
            }),
          );
          assert.strictEqual(res.status, 200, yield* Effect.promise(() => res.text()));

          const titlePid = yield* eventually(
            fs.readFileString(pidFile).pipe(
              Effect.map((s) => Number.parseInt(s.trim(), 10) || undefined),
              Effect.orElseSucceed(() => undefined),
            ),
          );
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              try {
                process.kill(titlePid, "SIGTERM");
              } catch {
                // Process already exited.
              }
            }),
          );

          const [pageServerPid] = yield* serverPidsFor(page);
          assert.isDefined(pageServerPid);
          process.kill(pageServerPid!, "SIGTERM");

          const proc = yield* ProcessInfo;
          const dead = (pid: number) =>
            proc.pidAlive(pid).pipe(Effect.map((a) => (a ? undefined : true)));
          yield* eventually(dead(pageServerPid!));
          yield* eventually(dead(titlePid));
        }),
      ),
    { tags: ["integration"] },
  );
});
