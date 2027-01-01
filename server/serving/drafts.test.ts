/**
 * User drafts on the page's server (`server/serving/drafts.ts`): optimistic
 * generation expectations, store identity across replacement, cancellation and
 * held-reply preservation, log-settled attempts, and SSE news / HTTP endpoints.
 */
import { assert, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import { Workspace } from "../agents/test-helpers";
import { runMainCli } from "../commands/cli-test-helpers";
import { DRAFTS_RECORD } from "../records/drafts-record";
import { withPageTransaction } from "../records/transaction";
import { DRAFTS_FILE } from "../storage/files";
import { readDrafts, writeDraft } from "./drafts";
import {
  activatedPage,
  servePage,
  servingWorkspaceLayer,
} from "./serving-test-helpers";

const context = "general";

/** One tab's writes to the drafts of the page at `dir`. */
const tab = (dir: string) => ({
  write: (
    expect: ReadonlyArray<string>,
    attempt: string,
    text = "Words",
    held?: { readonly held: string; readonly heldAttempt: string },
  ) => writeDraft(dir, { context, expect, record: { attempt, text, ...held } }),
  cancel: (expect: ReadonlyArray<string>, attempt: string, heldAttempt?: string) =>
    writeDraft(dir, {
      context,
      expect,
      record: { attempt, settled: true, ...(heldAttempt && { heldAttempt }) },
    }),
});

it.layer(servingWorkspaceLayer({ prefix: "leaf-drafts-" }), {
  excludeTestServices: true,
  buildPerTest: true,
})("server/serving/drafts", (it) => {
  it.effect("a draft write takes only the generation it names", () =>
    Effect.gen(function* () {
      const { dir } = yield* Workspace;
      const { cancel, write } = tab(dir);
      assert.isTrue((yield* write([], "a1")).written);
      const refused = yield* write([], "a2");
      assert.isFalse(refused.written);
      assert.strictEqual(refused.record?.attempt, "a1");
      assert.isTrue((yield* write(["a1"], "a2", "Newer words")).written);
      assert.isTrue((yield* cancel(["a2"], "a2")).written);
      assert.deepStrictEqual((yield* readDrafts(dir)).drafts, {});

      // A tab that never heard of the settled generation starts the next one.
      assert.isTrue((yield* write([], "a3", "A new thought")).written);
      // A tab still holding the settled generation's predecessor hears the new one back.
      const stale = yield* write(["a1"], "a4");
      assert.isFalse(stale.written);
      assert.strictEqual(stale.record?.text, "A new thought");
      const reading = yield* readDrafts(dir);
      assert.strictEqual(reading.version, 4);
      assert.deepInclude(reading.drafts[context], { attempt: "a3", version: 4 });

      // A write that can't know which of two generations the store holds names both.
      assert.isTrue((yield* write(["a2", "a3"], "a5")).written);
    }),
  );

  it.effect("a write keeps what a later minor version added beside the words", () =>
    Effect.gen(function* () {
      const { dir } = yield* Workspace;
      const fs = yield* FileSystem.FileSystem;
      const file = `${dir}/${DRAFTS_FILE}`;
      const held = { attempt: "a1", text: "Words", version: 1, pinned: true };
      const store = {
        store: "s",
        version: 1,
        drafts: { held },
        cancelled: {},
        order: 3,
      };
      yield* fs.writeFileString(file, JSON.stringify(store));
      assert.isTrue((yield* tab(dir).write([], "b1")).written);
      const written = JSON.parse(yield* fs.readFileString(file)) as typeof store;
      assert.strictEqual(written.order, 3);
      assert.deepStrictEqual(written.drafts.held, held);
    }),
  );

  it.effect("a store keeps its identity until its file is replaced", () =>
    Effect.gen(function* () {
      const { dir } = yield* Workspace;
      const { store, version } = yield* readDrafts(dir);
      assert.strictEqual(version, 0);
      assert.strictEqual((yield* tab(dir).write([], "a1")).store, store);
      assert.strictEqual((yield* readDrafts(dir)).store, store);

      yield* DRAFTS_RECORD.remove(`${dir}/${DRAFTS_FILE}`);
      const replaced = yield* readDrafts(dir);
      assert.notStrictEqual(replaced.store, store);
      assert.deepStrictEqual(replaced.drafts, {});
    }),
  );

  it.effect("a late write leaves cancelled words put away", () =>
    Effect.gen(function* () {
      const { dir } = yield* Workspace;
      const { cancel, write } = tab(dir);
      const late = (expect: ReadonlyArray<string>) =>
        write(expect, "a1", "Cancelled words");
      assert.isTrue((yield* late([])).written);
      const { record, version } = yield* cancel(["a1"], "a1");
      assert.isNull(record);
      assert.deepInclude(yield* late([]), { settled: true, record: null, version });
      assert.deepStrictEqual((yield* readDrafts(dir)).drafts, {});

      const next = yield* write(["a1"], "a2", "New words");
      assert.isTrue(next.written);
      assert.deepInclude(yield* late(["a2"]), {
        settled: true,
        record: next.record,
        version: next.version,
      });
      assert.deepStrictEqual((yield* readDrafts(dir)).drafts[context], next.record);

      assert.isNull((yield* cancel(["a2"], "a2")).record);
      assert.isTrue((yield* late([])).settled);
      assert.deepStrictEqual((yield* readDrafts(dir)).drafts, {});
    }),
  );

  it.effect(
    "putting a draft away refuses the generation it went over only where told to",
    () =>
      Effect.gen(function* () {
        const { dir } = yield* Workspace;
        const { write } = tab(dir);
        const putAway = (attempt: string, unanswered: ReadonlyArray<string>) =>
          writeDraft(dir, {
            context,
            expect: ["a1"],
            unanswered,
            record: { attempt, settled: true },
          });
        // The tab is still sending the first, whose words come back if it never lands.
        assert.isTrue((yield* write([], "a1", "An answer")).written);
        assert.isNull((yield* putAway("a2", [])).record);
        assert.isTrue((yield* write([], "a1", "An answer")).written);

        assert.isNull((yield* putAway("a3", ["a1"])).record);
        assert.isTrue((yield* write([], "a1", "An answer")).settled);
      }),
  );

  it.effect("cancelling a draft keeps a reply a later refusal returns", () =>
    Effect.gen(function* () {
      const { dir } = yield* Workspace;
      const { cancel, write } = tab(dir);
      const holding = (heldAttempt: string) =>
        write([], "a1", "Words", { held: "Reply", heldAttempt });

      assert.isTrue((yield* holding("reply-1")).written);
      assert.isNull((yield* cancel(["a1"], "a1", "reply-1")).record);
      assert.isTrue((yield* holding("reply-1")).settled);

      const { record, written } = yield* holding("reply-2");
      assert.isTrue(written);
      assert.deepStrictEqual((yield* cancel(["a1"], "a1", "reply-1")).record, record);
      assert.deepStrictEqual((yield* write(["a1"], "a1")).record, record);
      assert.isNull((yield* cancel(["a1"], "a1", "reply-2")).record);
      assert.isTrue((yield* holding("reply-2")).settled);
    }),
  );

  it.effect("a cancel preserves a held reply missing from the tab's edit", () =>
    Effect.gen(function* () {
      const { dir } = yield* Workspace;
      const { cancel, write } = tab(dir);
      const { record } = yield* write([], "a1", "Words", {
        held: "A reply the other tab kept",
        heldAttempt: "reply-1",
      });
      assert.deepStrictEqual((yield* cancel(["a1"], "a2")).record, record);
      assert.isTrue((yield* write(["a1"], "a2")).settled);
      assert.deepStrictEqual((yield* readDrafts(dir)).drafts[context], record);
    }),
  );

  it.effect(
    "admitting a send settles the generation it carries and notifies open tabs",
    () =>
      Effect.gen(function* () {
        const { dir } = yield* Workspace;
        const { get, openNews, post } = yield* servePage(yield* activatedPage(dir));
        const attempt = "sent-attempt-00001";
        for (const [context, sent] of [
          ["general", attempt],
          ["reply:other", "kept-attempt-00001"],
        ]) {
          const record = { attempt: sent, text: "Words" };
          const [status] = yield* post("api/draft", { context, expect: [], record });
          assert.strictEqual(status, 200);
        }
        const nextNews = yield* openNews;
        const before = (yield* nextNews).drafts;
        const comment = { kind: "comment", revision: 1, text: "Words", attempt };
        assert.strictEqual((yield* post("api/event", comment))[0], 200);

        // Every tab hears the send settle its draft in its news.
        let after = before;
        while (after.version === before.version) after = (yield* nextNews).drafts;
        assert.strictEqual(after.store, before.store);
        assert.isAbove(after.version, before.version);

        const answer = yield* get("/api/drafts");
        const { drafts } = JSON.parse(yield* Effect.promise(() => answer.text()));
        assert.deepStrictEqual(Object.keys(drafts), ["reply:other"]);
      }),
  );

  it.effect("a draft moves the tab's news and nothing the page or agent reads", () =>
    Effect.gen(function* () {
      const { dir, env } = yield* Workspace;
      const pageDir = yield* activatedPage(dir);
      const { get, openNews, post } = yield* servePage(pageDir);
      const text = "A thought the user hasn't sent.";
      const nextNews = yield* openNews;
      const { drafts, reading } = yield* nextNews;
      const record = { attempt: "a1", text };
      const [status] = yield* post("api/draft", { context, expect: [], record });
      assert.strictEqual(status, 200);
      assert.deepInclude(yield* nextNews, {
        reading,
        drafts: { store: drafts.store, version: drafts.version + 1 },
      });

      const page = yield* get("/");
      const document = yield* Effect.promise(() => page.text());
      assert.include(document, 'id="lf-drafts"');
      assert.include(document, text);

      const state = yield* runMainCli(["page", "state", pageDir], { env });
      assert.strictEqual(state.exitCode, 0, state.stderr);
      assert.notInclude(state.stdout, text);
    }),
  );

  it.effect("a draft of the wrong shape is refused with 400", () =>
    Effect.gen(function* () {
      const { dir } = yield* Workspace;
      const { post } = yield* servePage(yield* activatedPage(dir));
      const record = { text: "No attempt" };
      const [status, answer] = yield* post("api/draft", { context, record });
      assert.strictEqual(status, 400);
      assert.include(answer["error"], "invalid draft");
    }),
  );

  it.effect("a joined draft gives up each part the log takes, and nothing else", () =>
    Effect.gen(function* () {
      const { dir } = yield* Workspace;
      const pageDir = yield* activatedPage(dir);
      const [first, second, joined] = [
        "joined-attempt-001",
        "joined-attempt-002",
        "joined-attempt-003",
      ];
      const send = (attempt: string, text: string) =>
        withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({
            kind: "comment",
            author: "user",
            revision: 1,
            text,
            attempt,
          }),
        );
      const record = {
        attempt: joined,
        text: "Fit it.\n\nRun it. Typed since.",
        parts: [
          { attempt: first, start: 0, end: 7 },
          { attempt: second, start: 9, end: 16 },
        ],
      };

      // One sent before the join reached the store, and one after.
      yield* send(first, "Fit it.");
      const answer = yield* writeDraft(pageDir, { context, expect: [], record });
      assert.isTrue(answer.written);
      assert.deepStrictEqual(answer.record, {
        attempt: joined,
        text: "Run it. Typed since.",
        parts: [{ attempt: second, start: 0, end: 7 }],
        version: answer.version,
      });
      yield* send(second, "Run it.");
      assert.deepStrictEqual(yield* readDrafts(pageDir), {
        store: answer.store,
        version: answer.version + 1,
        drafts: {
          [context]: {
            attempt: joined,
            text: "Typed since.",
            parts: [],
            version: answer.version + 1,
          },
        },
      });
    }),
  );

  it.effect("the log settles every generation it admitted across many sends", () =>
    Effect.gen(function* () {
      const { dir } = yield* Workspace;
      const pageDir = yield* activatedPage(dir);
      const { write } = tab(pageDir);
      const send = (...attempts: ReadonlyArray<string>) =>
        withPageTransaction(pageDir, {}, (tx) =>
          Effect.forEach(attempts, (attempt) =>
            tx.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              text: "Sent",
              attempt,
            }),
          ),
        );
      const sent = Array.from({ length: 100 }, (_, n) => `sent-attempt-${1000 + n}`);
      const [a1, a2, a3] = [
        "draft-attempt-001",
        "draft-attempt-002",
        "draft-attempt-003",
      ];

      assert.isTrue((yield* write([], a1)).written);
      yield* send(...sent);
      assert.deepInclude(yield* write([a1], sent[0]!), {
        written: true,
        record: null,
      });
      assert.deepStrictEqual((yield* readDrafts(pageDir)).drafts, {});

      const { store, version } = yield* write([], a2, "Words another tab shows");
      yield* send(a2);
      assert.deepStrictEqual(yield* readDrafts(pageDir), {
        store,
        version: version + 1,
        drafts: {},
      });

      const { record, written } = yield* write([], a3, "A new thought");
      assert.isTrue(written);
      // A reload's write of the sent words finds what another device has written since.
      assert.deepInclude(yield* write([], a2, "Words another tab shows"), {
        written: false,
        settled: true,
        record,
      });
      assert.deepInclude(yield* write([a3], sent[99]!), {
        written: true,
        record: null,
      });
    }),
  );
});
