/** What the page's server notes of the agent and its checkout as they change. */
import { expect, it } from "@effect/vitest";
import { DateTime, Effect } from "effect";
import type { TurnState } from "../agents/schemas";
import { Sessions } from "../agents/sessions";
import { Workspace } from "../agents/test-helpers";
import { cmdInit } from "../pages/vendoring";
import { readObservations } from "../records/observations";
import { canonicalPath } from "../storage/files";
import type { PageListingPayload } from "./listing-publisher";
import { servingWorkspaceLayer } from "./serving-test-helpers";
import { surroundingsNoter } from "./surroundings";

const LIVE_SINCE = "2026-05-01T10:00:00.000Z";

const listing = (
  cwd: string,
  step: "working" | "awaiting_user" | null,
): PageListingPayload => ({
  title: "Page",
  claim_session: "s1",
  session_name: null,
  session_cwd: cwd,
  turn: null,
  agent: "Claude",
  opened: true,
  activity: {
    presence: "here",
    state: "idle",
    reason: null,
    intervention: null,
    detail: "",
    doing: null,
    counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
    ts: null,
    next_transition_at: null,
    step: step && { kind: step, since: null },
  },
  questions: [],
  threads: { open: 0, unread: 0 },
  unread_threads: [],
});

// The trace rotates by the day its file was written, so these rows need the real clock.
it.layer(servingWorkspaceLayer({ prefix: "leaf-surroundings-" }), {
  excludeTestServices: true,
})((it) => {
  it.effect(
    "notes how each of the agent's turns went, and the code under each revision",
    () =>
      Effect.gen(function* () {
        const { at, dir, fs, path } = yield* Workspace;
        const repository = Effect.fnUntraced(function* (name: string) {
          const root = yield* canonicalPath(at(name));
          yield* fs.makeDirectory(root);
          const git = (...args: ReadonlyArray<string>) =>
            Bun.spawnSync(
              ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
              { cwd: root },
            )
              .stdout.toString()
              .trim();
          git("init", "-q", "-b", "trial");
          git("commit", "-q", "--allow-empty", "-m", name);
          return [root, git("rev-parse", "HEAD")] as const;
        });
        const [repo, commit] = yield* repository("repo");
        const [other, otherCommit] = yield* repository("other");

        const sessions = yield* Sessions;
        const owner = { kind: "pid", pid: process.pid } as const;
        const transcript = path.join(dir, "chat.jsonl");
        const answer = (timestamp: string, model: string, rest = {}) =>
          fs.writeFileString(
            transcript,
            `${JSON.stringify({ type: "assistant", timestamp, message: { model }, ...rest })}\n`,
            { flag: "a" },
          );
        const session = (yield* sessions.recordTranscript(
          yield* sessions.ensure("s1", owner),
          transcript,
        ))!;
        const pageDir = yield* canonicalPath(at("page"));
        yield* cmdInit(pageDir, { selected: [] });
        const claimed = {
          page: pageDir,
          ts: yield* DateTime.now,
          id: "s1",
          generation: session.generation,
          acquisition: "a1",
          harness: "claude-code",
          agent: "Claude",
          cwd: repo,
        } as const;
        const noter = yield* surroundingsNoter(pageDir);
        const note = (
          step: "working" | "awaiting_user" | null,
          turn: TurnState,
          revision: number,
          cwd = repo,
        ) =>
          noter({
            listing: listing(cwd, step),
            active: { revision, activatedAt: LIVE_SINCE },
            claim: {
              claim: claimed,
              session: { ...session, turn },
            },
          });
        const open = (at: string): TurnState => ({
          kind: "open",
          id: at,
          openedAt: DateTime.makeUnsafe(at),
        });
        const close = (at: string, closedAt: string): TurnState => ({
          kind: "closed",
          id: at,
          openedAt: DateTime.makeUnsafe(at),
          closedAt: DateTime.makeUnsafe(closedAt),
        });
        const rows = (type: string) =>
          readObservations(pageDir, { types: [type] }).pipe(
            Effect.map((all) =>
              all.map(({ ts: _, source: _source, type: _type, ...row }) => row),
            ),
          );

        // A turn that is answered, one the quota ends, which the transcript holds before the
        // first is noted as closed, and a third that says nothing.
        yield* note("working", open("2026-05-01T10:00:00.000Z"), 1);
        yield* note("working", open("2026-05-01T10:00:00.000Z"), 1);
        yield* note("awaiting_user", open("2026-05-01T10:00:00.000Z"), 1);
        yield* answer("2026-05-01T10:05:00.000Z", "claude-test");
        yield* answer("2026-05-01T11:01:00.000Z", "<synthetic>", {
          isApiErrorMessage: true,
          error: "rate_limit",
        });
        yield* note(
          null,
          close("2026-05-01T10:00:00.000Z", "2026-05-01T10:06:00.000Z"),
          1,
        );
        yield* note(
          null,
          close("2026-05-01T11:00:00.000Z", "2026-05-01T11:02:00.000Z"),
          1,
        );
        yield* note(null, open("2026-05-01T12:00:00.000Z"), 1);
        yield* note(
          null,
          close("2026-05-01T12:00:00.000Z", "2026-05-01T12:01:00.000Z"),
          1,
        );
        const same = { session: "s1", presence: "here", state: "idle", reason: null };
        const first = { ...same, turn_opened: "2026-05-01T10:00:00.000Z" };
        const third = { ...same, turn_opened: "2026-05-01T12:00:00.000Z" };
        expect(yield* rows("activity")).toEqual([
          { ...first, step: "working", turn_closed: null },
          { ...first, step: "awaiting_user", turn_closed: null },
          {
            ...first,
            step: null,
            turn_closed: "2026-05-01T10:06:00.000Z",
            model: "claude-test",
            failed: null,
            why: null,
          },
          {
            ...same,
            step: null,
            turn_opened: "2026-05-01T11:00:00.000Z",
            turn_closed: "2026-05-01T11:02:00.000Z",
            model: null,
            failed: "rate_limit",
            why: null,
          },
          { ...third, step: null, turn_closed: null },
          { ...third, step: null, turn_closed: "2026-05-01T12:01:00.000Z" },
        ]);

        // The session's own directory, until it names the worktrees its work is in.
        const stands = (root: string, commit: string, changed: boolean) => ({
          worktree: root,
          repository: path.join(root, ".git"),
          commit,
          branch: "trial",
          changed,
        });
        const code = { session: "s1", live_since: LIVE_SINCE };
        const turn = open("2026-05-01T13:00:00.000Z");
        yield* fs.writeFileString(path.join(other, "new.txt"), "draft");
        yield* sessions.updateChanges("s1", () => ({
          session: "s1",
          worktrees: [other],
          branches: [],
          seen: null,
        }));
        yield* note("working", turn, 2);
        expect(yield* rows("code")).toEqual([
          { ...code, revision: 1, checkouts: [stands(repo, commit, false)] },
          { ...code, revision: 2, checkouts: [stands(other, otherCommit, true)] },
        ]);

        // A session outside Git names no code.
        yield* sessions.updateChanges("s1", () => ({
          session: "s1",
          worktrees: [],
          branches: [],
          seen: null,
        }));
        yield* note("working", turn, 3, dir);
        expect(yield* rows("code")).toHaveLength(2);
      }),
  );
});
