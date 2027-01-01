/** What the page's server notes of the agent and its checkout as they change. */
import { expect, it } from "@effect/vitest";
import { DateTime, Effect } from "effect";
import type { ResolvedClaim } from "../agents/schemas";
import { Sessions } from "../agents/sessions";
import { Workspace } from "../agents/test-helpers";
import { cmdInit } from "../pages/vendoring";
import { readObservations } from "../records/observations";
import { canonicalPath } from "../storage/files";
import type { PageListingPayload } from "./listing-publisher";
import { servingWorkspaceLayer } from "./serving-test-helpers";
import { surroundingsNoter } from "./surroundings";

const listing = (
  cwd: string,
  step: "working" | "awaiting_user" | null,
): PageListingPayload => ({
  title: "Page",
  claim_session: "s1",
  session_name: null,
  session_cwd: cwd,
  agent: "Claude",
  activity: {
    presence: "here",
    state: "idle",
    reason: null,
    intervention: null,
    detail: "",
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
    "notes each move of the agent's activity, and the code under each revision",
    () =>
      Effect.gen(function* () {
        const { at, dir, fs, path } = yield* Workspace;
        const git = (...args: ReadonlyArray<string>) =>
          Bun.spawnSync(
            ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
            { cwd: repo },
          )
            .stdout.toString()
            .trim();
        const repo = yield* canonicalPath(at("repo"));
        yield* fs.makeDirectory(repo);
        git("init", "-q", "-b", "trial");
        git("commit", "-q", "--allow-empty", "-m", "first");
        const commit = git("rev-parse", "HEAD");

        const sessions = yield* Sessions;
        const owner = { kind: "pid", pid: process.pid } as const;
        const transcript = path.join(dir, "chat.jsonl");
        const answer = (model: string, rest = {}) =>
          `${JSON.stringify({ type: "assistant", message: { model }, ...rest })}\n`;
        yield* fs.writeFileString(transcript, answer("claude-test"));
        const session = yield* sessions.recordTranscript(
          yield* sessions.ensure("s1", owner),
          transcript,
        );
        const pageDir = yield* canonicalPath(at("page"));
        yield* cmdInit(pageDir, { selected: [] });
        const claim: ResolvedClaim = {
          claim: {
            page: pageDir,
            ts: yield* DateTime.now,
            id: "s1",
            generation: session!.generation,
            acquisition: "a1",
            harness: "claude-code",
            agent: "Claude",
            cwd: repo,
          },
          session,
        };
        const rows = readObservations(pageDir, { types: ["activity", "code"] }).pipe(
          Effect.map((all) => all.map(({ ts: _, source: _source, ...row }) => row)),
        );
        const at1 = {
          ...{ session: "s1", presence: "here", state: "idle", reason: null },
          turn_open: true,
        };
        const code = {
          type: "code",
          session: "s1",
          worktree: repo,
          repository: path.join(repo, ".git"),
          commit,
          branch: "trial",
        };

        const note = yield* surroundingsNoter(pageDir);
        yield* note({ listing: listing(repo, "working"), revision: 1, claim });
        yield* note({ listing: listing(repo, "working"), revision: 1, claim });
        yield* note({ listing: listing(repo, "awaiting_user"), revision: 1, claim });
        yield* note({ listing: listing(repo, null), revision: 1, claim });
        expect(yield* rows).toEqual([
          { type: "activity", ...at1, step: "working" },
          { ...code, revision: 1, changed: false },
          { type: "activity", ...at1, step: "awaiting_user" },
          { type: "activity", ...at1, step: null, model: "claude-test", failed: null },
        ]);

        // The next turn runs out of quota, over a file not yet committed.
        yield* fs.writeFileString(path.join(repo, "new.txt"), "draft");
        yield* fs.writeFileString(
          transcript,
          answer("<synthetic>", { isApiErrorMessage: true, error: "rate_limit" }),
          { flag: "a" },
        );
        yield* note({ listing: listing(repo, "working"), revision: 2, claim });
        yield* note({ listing: listing(repo, null), revision: 2, claim });
        expect((yield* rows).slice(4)).toEqual([
          { type: "activity", ...at1, step: "working" },
          { ...code, revision: 2, changed: true },
          {
            type: "activity",
            ...at1,
            step: null,
            model: "claude-test",
            failed: "rate_limit",
          },
        ]);

        // A session outside Git names no code.
        yield* note({ listing: listing(dir, null), revision: 3, claim });
        expect(yield* rows).toHaveLength(7);
      }),
  );
});
