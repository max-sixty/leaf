/* Shared draft protocol, CAS concurrency, replaced-store recovery, held sends,
   refusal recovery, held replies, and undo word return. */
import assert from "node:assert/strict";
import { Effect } from "/vendor/effect-ui.js";
import { readAtom } from "/runtime/base/state-atom.js";
import {
  PAGE_DRAFT,
  RESUME_WRITING,
  activeDraftRecord,
  anchoredCommentBoxCtx,
  anchoredCommentBoxPayload,
  clearDraft,
  currentWritingPlace,
  draftsAtom,
  loadDraft,
  moveDraft,
  replyContext,
  resumeWritingPlace,
  rewriteContext,
  saveDraft,
  undoneDraft,
  widgetDraft,
  writingCaret,
} from "/runtime/records/drafts.js";
import {
  hasEditorsForContext,
  registerDraftEditor,
  rememberWriting,
} from "/runtime/records/draft-editors.js";
import { discardDraft } from "/runtime/records/draft-delivery.js";
import { errorFace, errorsAtom } from "/runtime/transport/errors.js";
import { effectTest } from "./effect-test.mjs";
import { clearBrowserStorage, createPageServer, openTab } from "./in-process-page.mjs";

const LONG_HTML =
  '<main><h1>Long</h1><p id="p1">First paragraph.</p><p id="p3">Third paragraph.</p><p id="p9">Ninth paragraph.</p></main>';

const JOURNEY_HTML =
  '<main><h1>Journey</h1><p id="p-filler">Filler paragraph.</p>' +
  '<lf-draft id="draft-ops"><pre>Authored words.</pre></lf-draft></main>';

const QUESTION_HTML =
  '<main><h1>Jobs</h1><p id="mounts-p">Mounts note.</p>' +
  '<lf-group id="jobs-ask" label="Which jobs?"><lf-options id="jobs" multiple>' +
  '<lf-option id="job-mounts">Mounts</lf-option><lf-option id="job-heater">Heater</lf-option>' +
  "</lf-options></lf-group>" +
  '<lf-draft id="note"><pre>Saved words.</pre></lf-draft></main>';

const passageAnchor = (element = "p3") => ({ element, quote: "Third paragraph." });
const passageCtx = (element = "p3") => anchoredCommentBoxCtx(passageAnchor(element));
const passagePayload = (element = "p3") =>
  anchoredCommentBoxPayload(passageAnchor(element));

const expectDistinctAttempts = (events, count) => {
  assert.equal(events.length, count);
  const attempts = events.map((e) => e.attempt);
  assert.ok(attempts.every(Boolean));
  assert.equal(new Set(attempts).size, count);
};

// ---------- shared-drafts protocol ----------

effectTest("one shared draft edit is appended once across tabs", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: JOURNEY_HTML });
    const tab = yield* openTab(server);
    const ctx = widgetDraft("draft-ops", "edit");
    const text = "One absolute edit from the shared draft generation.";
    saveDraft(ctx, text, { over: "Authored words." });
    yield* tab.settle();
    const sharedAttempt = server.readDrafts().drafts[ctx].attempt;

    const held = tab.hold("/api/event");
    tab.sendWidgetEdit("draft-ops");
    const firstReq = yield* Effect.promise(() => held.next());
    // Second tab sends the exact same draft generation before first tab's POST finishes.
    const [peerStatus] = server
      .peer()
      .action("draft-ops", "edit", { value: text }, { attempt: sharedAttempt });
    assert.equal(peerStatus, 200);

    firstReq.continue();
    held.release();
    yield* tab.settle();

    const edits = server.events.filter((e) => e.kind === "action" && e.verb === "edit");
    assert.deepEqual(
      edits.map((e) => e.detail.value),
      [text],
    );
    assert.equal(edits[0].attempt, sharedAttempt);
    assert.equal(server.readDrafts().drafts[ctx], undefined);
    assert.equal(tab.draft(ctx), null);
  }),
);

effectTest("typing saves a draft about once a second", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const tab = yield* openTab(server);
    yield* tab.settle();
    const saves = () => tab.requests.filter((r) => r.path === "/api/draft").length;
    const opening = saves();

    const words = "Fit the south bracket.";
    for (let typed = 1; typed <= words.length; typed++) {
      saveDraft(PAGE_DRAFT, words.slice(0, typed));
      yield* tab.advance(100);
    }
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, words);
    const typing = saves() - opening;
    assert.ok(
      typing <= 4,
      `${words.length} letters in 2.2 seconds took ${typing} saves`,
    );
  }),
);

effectTest(
  "a draft's end, a move, a widget's field cleared and a page hidden wait for no gap between saves",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: LONG_HTML });
      const tab = yield* openTab(server);
      const stored = (ctx) => server.readDrafts().drafts[ctx]?.text;
      const ctx = passageCtx();
      saveDraft(ctx, "Kept earlier.", passagePayload());
      yield* tab.settle();

      // The words a draft takes in stand on the server as soon as the draft they leave ends.
      saveDraft(PAGE_DRAFT, "T");
      yield* tab.advance(0);
      saveDraft(PAGE_DRAFT, "Typed");
      moveDraft(ctx, PAGE_DRAFT, "Typed\n\nKept earlier.");
      yield* tab.advance(0);
      assert.equal(stored(ctx), undefined);
      assert.equal(stored(PAGE_DRAFT), "Typed\n\nKept earlier.");
      yield* tab.settle();

      // So do words moved into a draft whose own words are on their way, whatever the user
      // types after them.
      saveDraft(ctx, "Kept too.", passagePayload());
      yield* tab.settle();
      const sending = tab.hold("/api/draft");
      saveDraft(PAGE_DRAFT, "Typed on");
      const typed = yield* Effect.promise(() => sending.next());
      moveDraft(ctx, PAGE_DRAFT, "Typed on\n\nKept too.");
      yield* tab.advance(0);
      saveDraft(PAGE_DRAFT, "Typed on\n\nKept too. X");
      yield* tab.advance(0);
      assert.equal(stored(ctx), "Kept too.");
      typed.continue();
      sending.release();
      yield* tab.advance(0);
      assert.equal(stored(ctx), undefined);
      assert.equal(stored(PAGE_DRAFT), "Typed on\n\nKept too. X");
      yield* tab.settle();

      // A draft put away while its words are on their way goes once they arrive.
      const hold = tab.hold("/api/draft");
      saveDraft(PAGE_DRAFT, "Put away");
      const out = yield* Effect.promise(() => hold.next());
      clearDraft(PAGE_DRAFT);
      out.continue();
      hold.release();
      yield* tab.advance(0);
      assert.equal(stored(PAGE_DRAFT), undefined);
      yield* tab.settle();

      // A widget's field cleared once its words are saved elsewhere, as a file editor's
      // are in the file, leaves its words as they were, so a page opened meanwhile
      // doesn't take the field up.
      const file = widgetDraft("notes", "file", "a");
      const fields = () => server.readDrafts().drafts[file]?.payload;
      saveDraft(file, "", { here: { text: "Two and a half" } });
      yield* tab.advance(0);
      saveDraft(file, "", {});
      yield* tab.advance(0);
      assert.deepEqual(fields(), {});
      yield* tab.settle();

      saveDraft(PAGE_DRAFT, "A");
      yield* tab.advance(0);
      saveDraft(PAGE_DRAFT, "A phrase");
      yield* tab.advance(0);
      assert.equal(stored(PAGE_DRAFT), "A");
      tab.setHidden(true);
      yield* tab.advance(0);
      assert.equal(stored(PAGE_DRAFT), "A phrase");
    }),
);

effectTest("one shared options answer is recorded once across tabs", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: QUESTION_HTML });
    const tab = yield* openTab(server);
    tab.act("jobs", "choose", { value: ["job-mounts"] });
    yield* tab.settle();
    const earlier = server.events.length;

    const ctx = widgetDraft("jobs", "choose");
    const text = "Use a heated camera sleeve";
    saveDraft(ctx, text);
    yield* tab.settle();
    const sharedAttempt = server.readDrafts().drafts[ctx].attempt;

    const held = tab.hold("/api/event");
    tab.sendOptionsWords("jobs", { value: ["job-mounts"] });
    const firstReq = yield* Effect.promise(() => held.next());
    server
      .peer()
      .action(
        "jobs",
        "choose",
        { value: ["job-mounts"], words: [text] },
        { attempt: sharedAttempt },
      );
    firstReq.continue();
    held.release();
    yield* tab.settle();

    const added = server.events
      .slice(earlier)
      .filter((e) => e.kind === "action")
      .map((e) => e.detail);
    assert.deepEqual(added, [{ value: ["job-mounts"], words: [text] }]);
    assert.equal(tab.draft(ctx), null);
  }),
);

effectTest("words sent while the server refuses drafts settle when it answers", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const peer = server.peer();
    const predecessor =
      "The predecessor the server holds while the local tab can't write.";
    peer.writeDraft(PAGE_DRAFT, predecessor);

    const tab = yield* openTab(server);
    assert.equal(tab.draft(PAGE_DRAFT)?.text, predecessor);
    const stopRefuse = tab.refuse("/api/draft");

    const first = "The first comment sent while no draft write gets through.";
    const second = "The second comment sent the same way.";
    saveDraft(PAGE_DRAFT, first);
    tab.sendComment(PAGE_DRAFT);
    yield* tab.settle();
    assert.equal(tab.draft(PAGE_DRAFT), null);

    saveDraft(PAGE_DRAFT, second);
    tab.sendComment(PAGE_DRAFT);
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, predecessor);

    const comments = server.events.filter((e) => e.kind === "comment");
    assert.deepEqual(
      comments.map((e) => e.text),
      [first, second],
    );
    expectDistinctAttempts(comments, 2);

    stopRefuse();
    tab.services.drafts.catchUp();
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT], undefined);
  }),
);

effectTest("a stale question reply cannot append across tabs", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: QUESTION_HTML });
    const root = server.append({
      kind: "comment",
      text: "Which job?",
      anchor: { element: "jobs" },
    }).id;
    const ctx = replyContext(root);
    const raw = "  Keep one exact first answer.  ";
    const peer = server.peer();
    const sharedAttempt = peer.attempt();
    peer.writeDraft(ctx, raw, { attempt: sharedAttempt });

    const tab = yield* openTab(server);
    assert.equal(tab.draft(ctx)?.text, raw);
    // Cut off tab from stream/drafts so it stays stale while peer sends the shared generation.
    tab.refuse("/api/stream");
    tab.refuse("/api/drafts");
    tab.refuse("/api/state");
    server.dropStreams();

    const [peerStatus] = peer.reply(root, raw, { attempt: sharedAttempt });
    assert.equal(peerStatus, 200);
    assert.equal(tab.draft(ctx)?.text, raw);

    tab.sendReply(root);
    yield* tab.settle();
    assert.equal(tab.draft(ctx), null);
    const replies = server.events.filter((e) => e.kind === "reply");
    assert.deepEqual(
      replies.map((e) => [e.parent, e.text]),
      [[root, raw]],
    );
  }),
);

for (const newer of [null, "A newer thought must survive."]) {
  effectTest(
    `a late refusal cannot restore an attempt another tab settled (newer=${newer === null ? "none" : "typed"})`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: QUESTION_HTML });
        const root = server.append({
          kind: "comment",
          text: "Which job?",
          anchor: { element: "jobs" },
        }).id;
        const ctx = replyContext(root);
        const raw = "The shared generation one tab will accept.";

        const tab = yield* openTab(server);
        saveDraft(ctx, raw);
        yield* tab.settle();
        const sharedAttempt = server.readDrafts().drafts[ctx].attempt;

        const heldEvent = tab.hold("/api/event");
        const heldState = tab.hold("/api/state");
        tab.sendReply(root);
        const firstReq = yield* Effect.promise(() => heldEvent.next());

        // Second tab accepts the same generation and settles the draft.
        const [status] = server.peer().reply(root, raw, { attempt: sharedAttempt });
        assert.equal(status, 200);
        yield* tab.settle();
        assert.equal(tab.draft(ctx), null);
        if (newer !== null) {
          saveDraft(ctx, newer);
          yield* tab.settle();
        }

        // First tab's earlier POST now returns a late 400 refusal for `sharedAttempt`.
        firstReq.fulfill(400, {
          ok: false,
          final: true,
          attempt: sharedAttempt,
          error: "the earlier execution was refused",
        });
        yield* tab.settle();
        assert.equal(tab.draft(ctx)?.text ?? null, newer);
        assert.ok(tab.errors().some((e) => e.message.includes("Reply not saved")));

        // Once the first tab's send settles, its deferred `/api/state` read runs.
        const stateReq = yield* Effect.promise(() => heldState.next());
        stateReq.continue();
        heldState.release();
        heldEvent.release();
        yield* tab.settle();
        assert.equal(tab.draft(ctx)?.text ?? null, newer);
      }),
  );
}

effectTest("a question reply can send when the server refuses draft writes", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: QUESTION_HTML });
    const root = server.append({
      kind: "comment",
      text: "Which job?",
      anchor: { element: "jobs" },
    }).id;
    const ctx = replyContext(root);
    const tab = yield* openTab(server);
    tab.refuse("/api/draft");
    const raw = "  Send even though this draft cannot reach the server.  ";
    saveDraft(ctx, raw);
    tab.sendReply(root);
    yield* tab.settle();
    const replies = server.events.filter((e) => e.kind === "reply");
    assert.deepEqual(
      replies.map((e) => e.text),
      [raw],
    );
  }),
);

effectTest("an older settlement cannot erase a newer unsaved edit", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: QUESTION_HTML });
    const root = server.append({
      kind: "comment",
      text: "Which job?",
      anchor: { element: "jobs" },
    }).id;
    const ctx = replyContext(root);
    const old = "The older saved answer.";
    const peer = server.peer();
    const oldAttempt = peer.attempt();
    peer.writeDraft(ctx, old, { attempt: oldAttempt });

    const tab = yield* openTab(server);
    assert.equal(tab.draft(ctx)?.text, old);
    tab.refuse("/api/draft");

    const newer = "The newer local answer the server hasn't taken.";
    saveDraft(ctx, "A first unsaved edit on the same branch.");
    saveDraft(ctx, newer);
    yield* tab.settle();

    // Peer sends `old` and settles it on the server.
    peer.reply(root, old, { attempt: oldAttempt });
    yield* tab.settle();
    assert.equal(tab.draft(ctx)?.text, newer);

    tab.sendReply(root);
    yield* tab.settle();
    const replies = server.events.filter((e) => e.kind === "reply");
    assert.deepEqual(
      replies.map((e) => e.text),
      [old, newer],
    );
    expectDistinctAttempts(replies, 2);
  }),
);

effectTest("an accepted unsaved branch cannot settle a newer shared generation", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: QUESTION_HTML });
    const root = server.append({
      kind: "comment",
      text: "Which job?",
      anchor: { element: "jobs" },
    }).id;
    const ctx = replyContext(root);

    const tab = yield* openTab(server);
    const stopRefuse = tab.refuse("/api/draft");
    const old = "The older unsaved answer already in flight.";
    const newer = "The newer saved answer survives the older response.";
    saveDraft(ctx, old);

    const held = tab.hold("/api/event");
    tab.sendReply(root);
    const req = yield* Effect.promise(() => held.next());

    server.peer().writeDraft(ctx, newer);
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[ctx]?.text, newer);

    req.continue();
    held.release();
    stopRefuse();
    yield* tab.settle();
    assert.equal(tab.draft(ctx)?.text, newer);
    assert.equal(server.readDrafts().drafts[ctx]?.text, newer);
    assert.deepEqual(
      server.events.filter((e) => e.kind === "reply").map((e) => e.text),
      [old],
    );
  }),
);

effectTest("unsaved words join another tab's later words in every tab", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: QUESTION_HTML });
    const root = server.append({
      kind: "comment",
      text: "Which job?",
      anchor: { element: "jobs" },
    }).id;
    const ctx = replyContext(root);

    const tab = yield* openTab(server);
    const stopRefuse = tab.refuse("/api/draft");
    const old = "The local write failed before the server held anything.";
    const newer = "The later saved generation.";
    saveDraft(ctx, old);
    yield* tab.settle();
    server.peer().writeDraft(ctx, newer);

    stopRefuse();
    tab.services.drafts.catchUp();
    yield* tab.settle();

    const both = `${newer}\n\n${old}`;
    assert.equal(tab.draft(ctx)?.text, both);
    assert.equal(server.readDrafts().drafts[ctx]?.text, both);
  }),
);

for (const end of ["sends", "clears"]) {
  effectTest(`words another tab ${end} as they join this tab's stay gone`, () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: QUESTION_HTML });
      const root = server.append({
        kind: "comment",
        text: "Which job?",
        anchor: { element: "jobs" },
      }).id;
      const ctx = replyContext(root);

      const tab = yield* openTab(server);
      const stopNews = tab.refuse("/api/stream");
      server.dropStreams();

      const peer = server.peer();
      const peerAttempt = peer.attempt();
      peer.writeDraft(ctx, "Fit the bracket.", { attempt: peerAttempt });

      const draftHold = tab.hold("/api/draft");
      saveDraft(ctx, "Run the cable.");
      const writeReq = yield* Effect.promise(() => draftHold.next());
      // Server executes the conflicting write while peer still holds "Fit the bracket.",
      // then peer finishes ("sends" or "clears") before the tab hears that conflicting answer.
      const conflictingAnswer = server.writeDraft(writeReq.body, { broadcast: false });
      assert.equal(conflictingAnswer.written, false);
      if (end === "sends") {
        peer.reply(root, "Fit the bracket.", { attempt: peerAttempt });
      } else {
        // Clearing a field in Leaf writes an empty active generation (`saveDraft(ctx, "")`),
        // NOT `settled: true`, so the server holds an empty record at the new version!
        peer.writeDraft(ctx, "", { expect: [peerAttempt] });
      }

      writeReq.fulfill(200, conflictingAnswer);
      draftHold.release();
      stopNews();
      yield* tab.settle();

      assert.equal(server.readDrafts().drafts[ctx]?.text, "Run the cable.");
      assert.equal(tab.draft(ctx)?.text, "Run the cable.");
    }),
  );
}

effectTest("a stale tab sends what it shows and the newer words stay a draft", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: QUESTION_HTML });
    const root = server.append({
      kind: "comment",
      text: "Which job?",
      anchor: { element: "jobs" },
    }).id;
    const ctx = replyContext(root);

    const tab = yield* openTab(server);
    const old = "The stale tab's older generation.";
    const newer = "The newer shared generation.";
    saveDraft(ctx, old);
    yield* tab.settle();
    const oldAttempt = server.readDrafts().drafts[ctx].attempt;

    // Deafen tab before peer overwrites draft with `newer`.
    tab.refuse("/api/stream");
    server.dropStreams();
    server.peer().writeDraft(ctx, newer, { expect: [oldAttempt] });
    assert.equal(tab.draft(ctx)?.text, old);

    tab.sendReply(root);
    yield* tab.settle();
    assert.equal(tab.draft(ctx)?.text, newer);
    assert.equal(server.readDrafts().drafts[ctx]?.text, newer);
    assert.deepEqual(
      server.events.filter((e) => e.kind === "reply").map((e) => e.text),
      [old],
    );
  }),
);

effectTest("a stale cancel cannot settle a newer durable generation", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: JOURNEY_HTML });
    const ctx = widgetDraft("draft-ops", "edit");
    const tab = yield* openTab(server);
    const old = "The older edit visible in the stale tab.";
    const newer = "The newer edit the server now holds.";
    saveDraft(ctx, old, { over: "Authored words." });
    yield* tab.settle();
    const oldAttempt = server.readDrafts().drafts[ctx].attempt;

    tab.refuse("/api/stream");
    server.dropStreams();
    server.peer().writeDraft(ctx, newer, {
      expect: [oldAttempt],
      payload: { over: "Authored words." },
    });

    discardDraft(ctx);
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[ctx]?.text, newer);
    assert.equal(tab.draft(ctx)?.text, newer);
  }),
);

effectTest("a lost save answer cannot bring cancelled words back", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: JOURNEY_HTML });
    const ctx = widgetDraft("draft-ops", "edit");
    const tab = yield* openTab(server);
    const stopNews = tab.refuse("/api/stream");
    server.dropStreams();

    const original = "The edit the other tab will discard.";
    const draftHold = tab.hold(
      "/api/draft",
      (req) => req.body?.record?.text === original,
    );
    saveDraft(ctx, original, { over: "Authored words." });
    const first = yield* Effect.promise(() => draftHold.next());
    const attempt = first.body.record.attempt;
    first.continueWithoutAnswer();
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[ctx]?.text, original);

    // Another tab discards `original` and writes `newer`.
    const peer = server.peer();
    peer.clearDraft(ctx, attempt);
    const newer = "A new edit in the other tab.";
    const newerRes = peer.writeDraft(ctx, newer, {
      payload: { over: "Authored words." },
    });
    const sentinel = "A reply in the same drafts reading as the new edit.";
    peer.writeDraft("reply:sentinel", sentinel);

    // Tab catches up and retries its original write under the same attempt.
    stopNews();
    tab.services.drafts.catchUp();
    const retry = yield* Effect.promise(() => draftHold.next());
    assert.equal(retry.body.record.attempt, attempt);
    const retryAnswer = server.writeDraft(retry.body, { broadcast: false });
    assert.equal(retryAnswer.record.text, newer);

    // Before retry answer returns, peer writes `latest` and tab reads it via /api/drafts.
    const latest = "Words saved after the server answered the retry.";
    peer.writeDraft(ctx, latest, {
      expect: [newerRes.record.attempt],
      payload: { over: "Authored words." },
    });
    tab.services.drafts.syncDrafts({
      store: server.drafts.store,
      version: server.drafts.version,
    });
    yield* tab.settle();

    retry.fulfill(200, retryAnswer);
    draftHold.release();
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[ctx]?.text, latest);
    assert.equal(tab.draft(ctx)?.text, latest);
  }),
);

for (const end of ["sent", "discarded"]) {
  effectTest(`${end} words stay out of their box after a save lost its answer`, () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: JOURNEY_HTML });
      const ctx = end === "sent" ? PAGE_DRAFT : widgetDraft("draft-ops", "edit");
      const tab = yield* openTab(server);
      const stopNews = tab.refuse("/api/stream");
      server.dropStreams();

      let saves = 0;
      const draftHold = tab.hold("/api/draft");
      saveDraft(
        ctx,
        "Fit the",
        end === "discarded" ? { over: "Authored words." } : undefined,
      );
      const first = yield* Effect.promise(() => draftHold.next());
      saves += 1;
      first.continueWithoutAnswer();
      yield* tab.settle();
      assert.equal(server.readDrafts().drafts[ctx]?.text, "Fit the");

      saveDraft(
        ctx,
        "Fit the bracket.",
        end === "discarded" ? { over: "Authored words." } : undefined,
      );
      const second = yield* Effect.promise(() => draftHold.next());
      saves += 1;
      second.fail("refused");
      yield* tab.settle();
      assert.equal(saves, 2);

      if (end === "sent") {
        tab.sendComment(PAGE_DRAFT);
      } else {
        discardDraft(ctx);
      }
      draftHold.release();
      stopNews();
      yield* tab.settle();
      tab.services.drafts.catchUp();
      yield* tab.settle();

      assert.equal(server.readDrafts().drafts[ctx], undefined);
      assert.equal(tab.draft(ctx), null);
    }),
  );
}

effectTest("the log taking an older attempt leaves a newer generation standing", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: QUESTION_HTML });
    const root = server.append({
      kind: "comment",
      text: "Which job?",
      anchor: { element: "jobs" },
    }).id;
    const ctx = replyContext(root);
    const tab = yield* openTab(server);
    const old = "The accepted generation the stale tab still shows.";
    const newer = "The newer generation written before the older one was accepted.";
    saveDraft(ctx, old);
    yield* tab.settle();
    const oldAttempt = server.readDrafts().drafts[ctx].attempt;

    const stopNews = tab.refuse("/api/stream");
    server.dropStreams();
    server.peer().writeDraft(ctx, newer, { expect: [oldAttempt] });
    server.append({
      kind: "reply",
      author: "user",
      revision: 1,
      parent: root,
      text: old,
      attempt: oldAttempt,
    });

    stopNews();
    tab.services.drafts.syncDrafts({
      store: server.drafts.store,
      version: server.drafts.version,
    });
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[ctx]?.text, newer);
    assert.equal(tab.draft(ctx)?.text, newer);
  }),
);

effectTest("a sent draft does not return in another tab", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: QUESTION_HTML });
    const root = server.append({
      kind: "comment",
      text: "Which job?",
      anchor: { element: "jobs" },
    }).id;
    const ctx = replyContext(root);
    const raw = "A sent draft must not return.";

    const first = yield* openTab(server);
    saveDraft(ctx, raw);
    first.sendReply(root);
    yield* first.settle();
    yield* first.close();

    const second = yield* openTab(server);
    yield* second.settle();
    assert.equal(second.draft(ctx), null);
    assert.deepEqual(
      server.events.filter((e) => e.kind === "reply").map((e) => e.text),
      [raw],
    );
  }),
);

effectTest("an intentional later identical reply gets a fresh attempt", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: QUESTION_HTML });
    const root = server.append({
      kind: "comment",
      text: "Repeat the confirmation if it remains true.",
      anchor: { element: "jobs" },
    }).id;
    const ctx = replyContext(root);
    const tab = yield* openTab(server);
    const text = "Still true.";
    for (let i = 0; i < 2; i += 1) {
      saveDraft(ctx, text);
      tab.sendReply(root);
      yield* tab.settle();
      assert.equal(tab.draft(ctx), null);
    }
    const replies = server.events.filter((e) => e.kind === "reply");
    assert.deepEqual(
      replies.map((e) => e.text),
      [text, text],
    );
    expectDistinctAttempts(replies, 2);
  }),
);

effectTest("an unsent draft outlives the tab it was typed in", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const first = yield* openTab(server);
    const typed = "Half a thought, and then the tab went.";
    saveDraft(PAGE_DRAFT, typed);
    yield* first.settle();
    yield* first.close({ pagehide: true });

    const again = yield* openTab(server);
    yield* again.settle();
    assert.equal(again.draft(PAGE_DRAFT)?.text, typed);
  }),
);

effectTest("a save no write carries outlives the box it was typed in", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: QUESTION_HTML });
    const tab = yield* openTab(server);
    const ctx = passageCtx("mounts-p");
    const payload = passagePayload("mounts-p");
    const words = "Fit the south bracket instead.";

    // Open a real registered editor box, save while `/api/draft` fails, then close
    // and detach the box before `pagehide` and `catchUp`.
    const box = document.createElement("textarea");
    tab.host.append(box);
    const stopEditor = registerDraftEditor(ctx, { input: box });
    assert.equal(hasEditorsForContext(ctx), true);

    const stopRefuse = tab.refuse("/api/draft");
    saveDraft(ctx, words, payload);
    yield* tab.settle();

    stopEditor();
    box.remove();
    assert.equal(hasEditorsForContext(ctx), false);

    // Stranded write still prevents beforeunload after the box closes.
    const beforeEvt = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(beforeEvt);
    assert.equal(beforeEvt.defaultPrevented, true);

    // pagehide attempts a keepalive resend even though the box is gone.
    window.dispatchEvent(new Event("pagehide"));
    yield* tab.settle();
    assert.ok(
      tab.requests.some(
        (r) => r.path === "/api/draft" && r.keepalive && r.body?.record?.text === words,
      ),
    );

    // Once the server is reachable, catchUp lands the words and clears unload guard.
    stopRefuse();
    tab.services.drafts.catchUp();
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[ctx]?.text, words);
    const afterEvt = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(afterEvt);
    assert.equal(afterEvt.defaultPrevented, false);
  }),
);

effectTest("words typed while a write is out survive the page going away", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const tab = yield* openTab(server);
    saveDraft(PAGE_DRAFT, "Fit the south bracket.");
    yield* tab.settle();
    assert.equal(
      server.readDrafts().drafts[PAGE_DRAFT]?.text,
      "Fit the south bracket.",
    );

    const draftHold = tab.hold("/api/draft");
    saveDraft(PAGE_DRAFT, "Fit the south bracket. O");
    const firstOut = yield* Effect.promise(() => draftHold.next());
    const words = "Fit the south bracket. Or the east.";
    saveDraft(PAGE_DRAFT, words);

    firstOut.continueWithoutAnswer();
    window.dispatchEvent(new Event("pagehide"));
    const resend = yield* Effect.promise(() => draftHold.next());
    assert.equal(resend.keepalive, true);
    assert.equal(resend.body.record.text, words);
    resend.continue();
    draftHold.release();
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, words);
  }),
);

effectTest("a save given up on stays out once the comment it was for is sent", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const tab = yield* openTab(server);
    const draftHold = tab.hold("/api/draft");
    saveDraft(PAGE_DRAFT, "Fit the s");
    const firstReq = yield* Effect.promise(() => draftHold.next());
    const firstPayload = firstReq.body;
    firstReq.fail("refused");
    draftHold.release();
    yield* tab.settle();

    saveDraft(PAGE_DRAFT, "Fit the south bracket.");
    yield* tab.settle();
    assert.equal(
      server.readDrafts().drafts[PAGE_DRAFT]?.text,
      "Fit the south bracket.",
    );
    tab.sendComment(PAGE_DRAFT);
    yield* tab.settle();

    // Late replay of the abandoned first write is refused by the server's `cancelled` set.
    const lateAnswer = server.writeDraft(firstPayload);
    assert.equal(lateAnswer.written, false);
    assert.equal(lateAnswer.record, null);
    assert.deepEqual(server.readDrafts().drafts, {});
    assert.equal(tab.draft(PAGE_DRAFT), null);
  }),
);

effectTest("words typed on a reload stand over a write taken as it was served", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const first = yield* openTab(server);
    saveDraft(PAGE_DRAFT, "K");
    yield* first.settle();
    const staleDraftsSnapshot = server.readDrafts();

    const draftHold = first.hold("/api/draft");
    saveDraft(PAGE_DRAFT, "Kept");
    const keptWrite = yield* Effect.promise(() => draftHold.next());
    keptWrite.continue();
    draftHold.release();
    yield* first.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, "Kept");
    yield* first.close({ pagehide: true });

    // Reloaded document carries the stale `<script id="lf-drafts">` from before "Kept" landed.
    let readsHold;
    const reloaded = yield* openTab(server, {
      initialDrafts: staleDraftsSnapshot,
      beforeStart: (http) => {
        readsHold = http.hold("/api/drafts");
      },
    });
    assert.equal(reloaded.draft(PAGE_DRAFT)?.text, "Kept");
    saveDraft(PAGE_DRAFT, "Kept words");
    yield* reloaded.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, "Kept words");
    readsHold.release();
    yield* reloaded.settle();
    assert.equal(reloaded.draft(PAGE_DRAFT)?.text, "Kept words");
  }),
);

effectTest("words sent just before a reload do not come back with it", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const first = yield* openTab(server);
    saveDraft(PAGE_DRAFT, "Kept");
    yield* first.settle();
    const staleDrafts = server.readDrafts();
    first.sendComment(PAGE_DRAFT);
    yield* first.settle();
    yield* first.close({ pagehide: true });

    const reloaded = yield* openTab(server, { initialDrafts: staleDrafts });
    yield* reloaded.settle();
    assert.equal(reloaded.draft(PAGE_DRAFT), null);
    assert.deepEqual(
      server.events.filter((e) => e.kind === "comment").map((e) => e.text),
      ["Kept"],
    );
  }),
);

effectTest("a draft follows the user to another device", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const laptop = yield* openTab(server);
    const started = "Started on the laptop.";
    saveDraft(PAGE_DRAFT, started);
    yield* laptop.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, started);

    const phone = server.peer();
    const finished = `${started} Finished on the phone.`;
    phone.writeDraft(PAGE_DRAFT, finished);
    yield* laptop.settle();
    assert.equal(laptop.draft(PAGE_DRAFT)?.text, finished);
  }),
);

for (const subject of ["letter", "comment"]) {
  effectTest(
    `words refused on one device join those another is typing (${subject})`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: JOURNEY_HTML });
        const said = server.append({
          kind: "comment",
          revision: 1,
          text: "Fit the north bracket.",
        }).id;
        const ctx =
          subject === "letter"
            ? widgetDraft("draft-ops", "edit")
            : rewriteContext(said);
        const payload =
          subject === "letter" ? { over: "Authored words." } : { over: said };

        const phone = yield* openTab(server);
        const writesHold = phone.hold("/api/draft");
        const eventsHold = phone.hold("/api/event");
        saveDraft(ctx, "Saved on the phone.", payload);
        if (subject === "letter") phone.sendWidgetEdit("draft-ops");
        else phone.sendEdit(said, { base: said });
        const refusedReq = yield* Effect.promise(() => eventsHold.next());

        // Laptop saves its own edit first, then begins typing a new draft.
        const laptop = server.peer();
        if (subject === "letter") {
          laptop.action("draft-ops", "edit", { value: "Saved on the laptop." });
        } else {
          laptop.edit(said, "Saved on the laptop.", said);
        }
        const typing = "Typed on the laptop.";
        laptop.writeDraft(ctx, typing);

        writesHold.release();
        yield* phone.settle();
        assert.equal(phone.draft(ctx)?.text, typing);

        // Phone's stale edit is refused by the real server (`Changed elsewhere` / base mismatch).
        refusedReq.continue();
        eventsHold.release();
        yield* phone.settle();

        const both = `Saved on the phone.\n\n${typing}`;
        assert.equal(phone.draft(ctx)?.text, both);
        assert.equal(server.readDrafts().drafts[ctx]?.text, both);
      }),
  );
}

effectTest(
  "a letter typed on one device outlasts an edit another took back offline",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: JOURNEY_HTML });
      const ctx = widgetDraft("draft-ops", "edit");

      // Phone types a draft on the server while laptop is offline.
      const laptop = yield* openTab(server);
      laptop.setOffline(true);
      server.peer().writeDraft(ctx, "Typed on the phone.", {
        payload: { over: "Authored words." },
      });

      // Laptop saves and immediately undoes offline -> undone words wait in `undoneDraft`,
      // leaving the shared `widget:edit:draft-ops` slot untouched for the phone.
      saveDraft(ctx, "Taken back on the laptop.", { over: "Authored words." });
      laptop.sendWidgetEdit("draft-ops");
      yield* laptop.settle();
      const editAttempt = laptop.unresolved()[0].event.attempt;
      yield* laptop.undoLast();
      yield* laptop.settle();

      laptop.setOffline(false);
      laptop.services.drafts.catchUp();
      yield* laptop.advance(2500);
      assert.equal(server.readDrafts().drafts[ctx]?.text, "Typed on the phone.");
      const waitingCtx = undoneDraft(ctx, { attempt: editAttempt });
      assert.equal(laptop.draft(waitingCtx)?.text, "Taken back on the laptop.");
    }),
);

effectTest(
  "a letter typed on outlasts a save of it that another device took back",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: JOURNEY_HTML });
      const ctx = widgetDraft("draft-ops", "edit");

      const phone = yield* openTab(server);
      saveDraft(ctx, "Typed on the phone.", { over: "Authored words." });
      yield* phone.settle();
      const firstAttempt = server.readDrafts().drafts[ctx].attempt;

      phone.setOffline(true);
      saveDraft(ctx, "Typed on the phone. And typed on.", { over: "Authored words." });

      // Laptop saves "Typed on the phone." and undoes it.
      const laptop = server.peer();
      const [, saveBody] = laptop.action(
        "draft-ops",
        "edit",
        { value: "Typed on the phone." },
        { attempt: firstAttempt },
      );
      laptop.undo(saveBody.event.id);

      phone.setOffline(false);
      phone.services.drafts.catchUp();
      yield* phone.settle();
      assert.match(
        server.readDrafts().drafts[ctx]?.text ?? "",
        /Typed on the phone\. And typed on\.\s*$/,
      );
    }),
);

effectTest("a tab gives its words to a store that replaced its own", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const tab = yield* openTab(server);
    const typed = "Words the first store held.";
    saveDraft(PAGE_DRAFT, typed);
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, typed);

    server.replaceDraftsStore();
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, typed);
    assert.equal(tab.draft(PAGE_DRAFT)?.text, typed);
  }),
);

effectTest(
  "a reload into a replaced store keeps its words beside another device's",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: LONG_HTML });
      const tab = yield* openTab(server);
      const typed = "Words the first store held.";
      saveDraft(PAGE_DRAFT, typed);
      yield* tab.settle();
      tab.refuse("/api/stream");
      server.dropStreams();

      server.replaceDraftsStore({ broadcast: false });
      const elsewhere = "Words another device wrote into the new store.";
      server.peer().writeDraft(PAGE_DRAFT, elsewhere, { broadcast: false });
      yield* tab.close({ pagehide: true });

      const reloaded = yield* openTab(server);
      yield* reloaded.settle();
      const both = `${elsewhere}\n\n${typed}`;
      assert.equal(reloaded.draft(PAGE_DRAFT)?.text, both);
      assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, both);
    }),
);

effectTest("a message a replaced store never took goes as the page opens again", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const tab = yield* openTab(server);
    saveDraft(PAGE_DRAFT, "Kept");
    yield* tab.settle();
    tab.refuse("/api/stream");
    server.dropStreams();

    const held = tab.hold("/api/event");
    tab.sendComment(PAGE_DRAFT);
    yield* Effect.promise(() => held.next());
    server.replaceDraftsStore({ broadcast: false });
    yield* tab.close({ pagehide: true });
    held.release();

    const reloaded = yield* openTab(server);
    yield* reloaded.settle();
    assert.equal(reloaded.draft(PAGE_DRAFT), null);
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT], undefined);
    assert.deepEqual(
      server.events.filter((e) => e.kind === "comment").map((e) => e.text),
      ["Kept"],
    );
  }),
);

for (const [label, replaced] of [
  ["same store", false],
  ["new store", true],
]) {
  effectTest(
    `a send the log took as its page went leaves its box empty (${label})`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: LONG_HTML });
        const tab = yield* openTab(server);
        saveDraft(PAGE_DRAFT, "Kept");
        yield* tab.settle();
        const held = tab.hold("/api/event");
        tab.sendComment(PAGE_DRAFT);
        const req = yield* Effect.promise(() => held.next());
        req.continueWithoutAnswer();
        if (replaced) server.replaceDraftsStore({ broadcast: false });
        yield* tab.close({ pagehide: true });
        held.release();

        const reloaded = yield* openTab(server);
        yield* reloaded.settle();
        assert.equal(reloaded.draft(PAGE_DRAFT), null);
        assert.equal(server.readDrafts().drafts[PAGE_DRAFT], undefined);
        assert.deepEqual(
          server.events.filter((e) => e.kind === "comment").map((e) => e.text),
          ["Kept"],
        );
      }),
  );
}

effectTest("a reload gives a replaced store its words with a write or two each", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const tab = yield* openTab(server);
    const kept = "A reply the old store held.";
    server.peer().writeDraft("reply:elsewhere", kept);
    yield* tab.settle();
    assert.equal(tab.draft("reply:elsewhere")?.text, kept);

    for (const words of ["H", "He", "Held"]) {
      saveDraft(PAGE_DRAFT, words);
      yield* tab.settle();
    }
    tab.refuse("/api/stream");
    server.dropStreams();

    const writesHold = tab.hold("/api/draft");
    saveDraft(PAGE_DRAFT, "Held, and waiting");
    const waitingWrite = yield* Effect.promise(() => writesHold.next());
    server.replaceDraftsStore({ broadcast: false });
    waitingWrite.fail("refused");
    writesHold.release();
    yield* tab.close({ pagehide: true });

    const reloaded = yield* openTab(server);
    yield* reloaded.settle();
    assert.equal(reloaded.draft(PAGE_DRAFT)?.text, "Held, and waiting");
    const stored = Object.fromEntries(
      Object.entries(server.readDrafts().drafts).map(([ctx, rec]) => [ctx, rec.text]),
    );
    assert.deepEqual(stored, {
      general: "Held, and waiting",
      "reply:elsewhere": kept,
    });
    const draftPosts = () =>
      reloaded.requests.filter((r) => r.method === "POST" && r.path === "/api/draft")
        .length;
    assert.ok(draftPosts() <= 5, `expected <= 5 draft posts, got ${draftPosts()}`);

    const after = "Held, and waiting, and typed after the reload";
    saveDraft(PAGE_DRAFT, after);
    yield* reloaded.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, after);
    assert.ok(draftPosts() <= 6, `expected <= 6 draft posts, got ${draftPosts()}`);
  }),
);

effectTest("a reading older than a write's answer leaves the words typed since", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const tab = yield* openTab(server);
    saveDraft(PAGE_DRAFT, "Zero.");
    yield* tab.settle();

    const readsHold = tab.hold("/api/drafts");
    const elsewhere = "Another draft moves the version.";
    server.peer().writeDraft("reply:elsewhere", elsewhere);
    const firstRead = yield* Effect.promise(() => readsHold.next());
    const staleSnapshot = server.readDrafts();

    saveDraft(PAGE_DRAFT, "Zero. One.");
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, "Zero. One.");

    const writesHold = tab.hold("/api/draft");
    saveDraft(PAGE_DRAFT, "Zero. One. Two.");
    const heldWrite = yield* Effect.promise(() => writesHold.next());
    firstRead.fulfill(200, staleSnapshot);
    yield* tab.settle();
    assert.equal(tab.draft("reply:elsewhere")?.text, elsewhere);
    assert.equal(tab.draft(PAGE_DRAFT)?.text, "Zero. One. Two.");

    heldWrite.continue();
    writesHold.release();
    readsHold.release();
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, "Zero. One. Two.");
  }),
);

effectTest("a failed concurrent question send keeps the accepted attempt", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: QUESTION_HTML });
    const root = server.append({
      kind: "comment",
      text: "Which job?",
      anchor: { element: "jobs" },
    }).id;
    const ctx = replyContext(root);
    const raw = "  Retry this exact answer.  ";

    const first = yield* openTab(server);
    saveDraft(ctx, raw);
    yield* first.settle();
    const sharedAttempt = server.readDrafts().drafts[ctx].attempt;

    const held = first.hold("/api/event");
    first.sendReply(root);
    const firstReq = yield* Effect.promise(() => held.next());

    // Peer gets the same attempt accepted while first tab's POST fails with network error.
    server.peer().reply(root, raw, { attempt: sharedAttempt });
    firstReq.fail("network error");
    held.release();
    yield* first.advance(2500);

    assert.equal(first.draft(ctx), null);
    assert.equal(first.errors().length, 0);
    const replies = server.events.filter((e) => e.kind === "reply");
    assert.deepEqual(
      replies.map((e) => e.text),
      [raw],
    );
  }),
);

effectTest("two passages hold two independent anchored comment box drafts", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const early = "This paragraph buries the point.";
    const late = "And this one repeats it.";
    const ctx3 = passageCtx("p3");
    const ctx9 = passageCtx("p9");

    const tab1 = yield* openTab(server);
    saveDraft(ctx3, early, passagePayload("p3"));
    yield* tab1.settle();
    server.peer().writeDraft(ctx9, late, { payload: passagePayload("p9") });
    yield* tab1.settle();
    assert.equal(tab1.draft(ctx3)?.text, early);
    assert.equal(tab1.draft(ctx9)?.text, late);
    yield* tab1.close({ pagehide: true });

    const tab3 = yield* openTab(server);
    yield* tab3.settle();
    assert.equal(tab3.draft(ctx3)?.text, early);
    assert.equal(tab3.draft(ctx9)?.text, late);
  }),
);

// ---------- Held sends, refusals, held replies, masked sends, and undo words ----------

effectTest("a held general send preserves a newer exact draft", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const tab = yield* openTab(server);
    const old = "The general comment already in flight.";
    const newer = "  The newer general thought keeps its spaces.  ";
    saveDraft(PAGE_DRAFT, old);
    const held = tab.hold("/api/event");
    tab.sendComment(PAGE_DRAFT);
    const req = yield* Effect.promise(() => held.next());
    saveDraft(PAGE_DRAFT, newer);

    req.continue();
    held.release();
    yield* tab.settle();
    assert.equal(tab.draft(PAGE_DRAFT)?.text, newer);
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, newer);
    assert.deepEqual(
      server.events.filter((e) => e.kind === "comment").map((e) => e.text),
      [old],
    );
  }),
);

effectTest("a held thread send cannot clear a newer raw draft", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: QUESTION_HTML });
    const root = server.append({
      kind: "comment",
      text: "What should the order be?",
      anchor: { element: "jobs" },
    }).id;
    const ctx = replyContext(root);
    const tab = yield* openTab(server);
    const sentRaw = "  Send this part first.  ";
    const newerRaw = "  A later thought stays raw.  ";
    saveDraft(ctx, sentRaw);
    yield* tab.settle();

    const held = tab.hold("/api/event");
    tab.sendReply(root);
    const req = yield* Effect.promise(() => held.next());
    server.peer().writeDraft(ctx, newerRaw);
    yield* tab.settle();
    assert.equal(tab.draft(ctx)?.text, newerRaw);

    req.continue();
    held.release();
    yield* tab.settle();
    assert.equal(tab.draft(ctx)?.text, newerRaw);
    assert.equal(server.readDrafts().drafts[ctx]?.text, newerRaw);
    assert.deepEqual(
      server.events.filter((e) => e.kind === "reply").map((e) => e.text),
      [sentRaw],
    );
  }),
);

effectTest("a held selection comment preserves a newer exact draft", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const tab = yield* openTab(server);
    const ctx = passageCtx("p3");
    const old = "The selected passage needs this first comment.";
    const newer = "  A newer selection comment remains in the anchored comment box.  ";
    saveDraft(ctx, old, passagePayload("p3"));
    const held = tab.hold("/api/event");
    tab.sendComment(ctx, { anchor: passageAnchor("p3") });
    const req = yield* Effect.promise(() => held.next());
    saveDraft(ctx, newer, passagePayload("p3"));

    req.continue();
    held.release();
    yield* tab.settle();
    assert.equal(tab.draft(ctx)?.text, newer);
    assert.deepEqual(
      server.events.filter((e) => e.kind === "comment").map((e) => e.text),
      [old],
    );
  }),
);

effectTest(
  "a refused selection comment leaves words on their passage with Resume writing",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: LONG_HTML });
      const tab = yield* openTab(server);
      const ctx = passageCtx("p3");
      const words = "The selection comment the server will refuse.";
      saveDraft(ctx, words, passagePayload("p3"));
      const held = tab.hold("/api/event");
      tab.sendComment(ctx, { anchor: passageAnchor("p3"), back: () => false });
      const req = yield* Effect.promise(() => held.next());
      req.fulfill(400, {
        ok: false,
        final: true,
        attempt: req.body.attempt,
        error: "refused before append",
      });
      held.release();
      yield* tab.settle();

      assert.equal(tab.draft(ctx)?.text, words);
      assert.equal(resumeWritingPlace()?.context, ctx);
      assert.deepEqual(writingCaret(ctx, words), [words.length, words.length]);
      const err = readAtom(errorsAtom)[0];
      assert.ok(err);
      const away = errorFace(err, true);
      assert.equal(
        away.message,
        "Comment not saved — refused before append. Draft kept",
      );
      assert.equal(away.press, RESUME_WRITING);
      assert.equal(server.events.filter((e) => e.text === words).length, 0);
    }),
);

effectTest(
  "a refused selection comment written past is where resume writing goes",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: LONG_HTML });
      const tab = yield* openTab(server);
      const ctx = passageCtx("p3");
      const words = "The selection comment the server will refuse.";
      const later = "A page comment written while the first was in flight.";
      saveDraft(ctx, words, passagePayload("p3"));
      const held = tab.hold("/api/event");
      tab.sendComment(ctx, { anchor: passageAnchor("p3"), back: () => false });
      const req = yield* Effect.promise(() => held.next());
      saveDraft(PAGE_DRAFT, later);
      rememberWriting(null, PAGE_DRAFT);
      yield* tab.settle();

      req.fulfill(400, {
        ok: false,
        final: true,
        attempt: req.body.attempt,
        error: "refused before append",
      });
      held.release();
      yield* tab.settle();

      assert.equal(tab.draft(ctx)?.text, words);
      assert.equal(tab.draft(PAGE_DRAFT)?.text, later);
      assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, later);
      assert.equal(resumeWritingPlace()?.context, ctx);
      assert.equal(currentWritingPlace()?.context, ctx);
    }),
);

for (const replySent of [true, false]) {
  for (const edited of [false, true]) {
    effectTest(
      `a reply under a refused parent comes back with it (replySent=${replySent}, edited=${edited})`,
      () =>
        Effect.gen(function* () {
          clearBrowserStorage();
          const server = createPageServer({ html: LONG_HTML });
          const tab = yield* openTab(server);
          const parent = "The parent the server will refuse.";
          const reply = "A reply written while the parent was in flight.";
          saveDraft(PAGE_DRAFT, parent);
          const held = tab.hold("/api/event");
          const sent = tab.sendComment(PAGE_DRAFT);
          const parentReq = yield* Effect.promise(() => held.next());
          const attempt = parentReq.body.attempt;
          assert.equal(sent.attempt, attempt);

          const rCtx = replyContext(sent.id);
          saveDraft(rCtx, reply);
          if (replySent) tab.sendReply(sent.id, rCtx);

          parentReq.fulfill(400, {
            ok: false,
            final: true,
            attempt,
            error: "refused before append",
          });
          yield* tab.settle();

          assert.equal(tab.draft(PAGE_DRAFT)?.text, parent);
          assert.equal(tab.draft(rCtx), null);
          assert.equal(server.readDrafts().drafts[rCtx], undefined);
          assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.held, reply);
          const err = tab.errors()[0];
          assert.ok(err.message.includes("Reply kept"), err.message);

          const text = edited ? `${parent} Edited.` : parent;
          if (edited) saveDraft(PAGE_DRAFT, text);
          const resentSent = tab.sendComment(PAGE_DRAFT);
          const resent = yield* Effect.promise(() => held.next());
          assert.equal(resent.body.attempt === attempt, !edited);
          resent.continue();
          held.release();
          yield* tab.settle();

          const admitted = server.events.find((e) => e.text === text);
          assert.ok(admitted);
          assert.equal(admitted.attempt, resentSent.attempt);
          assert.equal(admitted.id, resentSent.id);
          assert.equal(tab.draft(replyContext(admitted.id))?.text, reply);
        }),
    );
  }
}

effectTest("a refused reply comes back after a later one from its box is sent", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const root = server.append({ kind: "comment", text: "Parent." }).id;
    const ctx = replyContext(root);
    const tab = yield* openTab(server);
    const held = tab.hold("/api/event");

    saveDraft(ctx, "The first reply.");
    tab.sendReply(root);
    const firstReq = yield* Effect.promise(() => held.next());
    saveDraft(ctx, "The second reply.");
    tab.sendReply(root);
    assert.equal(loadDraft(ctx), null);
    assert.equal(tab.rawDraft(ctx)?.sending, true);

    firstReq.fulfill(400, {
      ok: false,
      final: true,
      attempt: firstReq.body.attempt,
      error: "refused",
    });
    const secondReq = yield* Effect.promise(() => held.next());
    assert.equal(tab.draft(ctx)?.text, "The first reply.");
    secondReq.continue();
    held.release();
    yield* tab.settle();

    assert.equal(server.events.at(-1)?.text, "The second reply.");
    assert.equal(tab.draft(ctx)?.text, "The first reply.");
  }),
);

effectTest(
  "a refused passage comment and options answer come back ahead of newer words",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: QUESTION_HTML });
      const tab = yield* openTab(server);
      const held = tab.hold("/api/event");

      // Passage comment refused while newer words are written.
      const pCtx = passageCtx("mounts-p");
      saveDraft(pCtx, "First draft", passagePayload("mounts-p"));
      tab.sendComment(pCtx, { anchor: passageAnchor("mounts-p") });
      const pReq = yield* Effect.promise(() => held.next());
      saveDraft(pCtx, "First step", passagePayload("mounts-p"));
      pReq.fulfill(400, {
        ok: false,
        final: true,
        attempt: pReq.body.attempt,
        error: "refused",
      });
      yield* tab.settle();
      assert.equal(tab.draft(pCtx)?.text, "First draft\n\nFirst step");
      assert.equal(tab.draft(pCtx)?.ahead, "First draft\n\n");

      // Options answer in words refused while another is written.
      const oCtx = widgetDraft("jobs", "choose");
      saveDraft(oCtx, "Insulate the camera battery");
      tab.sendOptionsWords("jobs");
      const oReq = yield* Effect.promise(() => held.next());
      assert.equal(loadDraft(oCtx), null);
      assert.equal(tab.rawDraft(oCtx)?.sending, true);
      saveDraft(oCtx, "Move the heater");
      oReq.fulfill(400, {
        ok: false,
        final: true,
        attempt: oReq.body.attempt,
        error: "refused",
      });
      held.release();
      yield* tab.settle();
      assert.equal(
        tab.draft(oCtx)?.text,
        "Insulate the camera battery\n\nMove the heater",
      );
      assert.equal(tab.draft(oCtx)?.ahead, "Insulate the camera battery\n\n");
      assert.deepEqual(tab.widgetState("jobs").choose?.detail?.words ?? [], []);
    }),
);

effectTest("a reply held by a twice-refused comment is the one last written", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const tab = yield* openTab(server);
    const held = tab.hold("/api/event");

    saveDraft(PAGE_DRAFT, "The parent.");
    const s1 = tab.sendComment(PAGE_DRAFT);
    saveDraft(replyContext(s1.id), "Child 1");
    const r1 = yield* Effect.promise(() => held.next());
    r1.fulfill(400, {
      ok: false,
      final: true,
      attempt: s1.attempt,
      error: "refused",
    });
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.held, "Child 1");

    const s2 = tab.sendComment(PAGE_DRAFT);
    const r2 = yield* Effect.promise(() => held.next());
    assert.equal(tab.draft(replyContext(s2.id))?.text, "Child 1");
    saveDraft(replyContext(s2.id), "Corrected");
    r2.fulfill(400, {
      ok: false,
      final: true,
      attempt: s2.attempt,
      error: "refused",
    });
    held.release();
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.held, "Corrected");
  }),
);

effectTest("a reply erased under a second refused comment leaves the first", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const tab = yield* openTab(server);
    const held = tab.hold("/api/event");

    saveDraft(PAGE_DRAFT, "Comment 1.");
    const s1 = tab.sendComment(PAGE_DRAFT);
    saveDraft(replyContext(s1.id), "Child 1");
    saveDraft(PAGE_DRAFT, "Comment 2.");
    const s2 = tab.sendComment(PAGE_DRAFT);
    saveDraft(replyContext(s2.id), "Child 2");
    clearDraft(replyContext(s2.id));

    const r1 = yield* Effect.promise(() => held.next());
    r1.fulfill(400, { ok: false, final: true, attempt: s1.attempt, error: "refused" });
    const r2 = yield* Effect.promise(() => held.next());
    r2.fulfill(400, { ok: false, final: true, attempt: s2.attempt, error: "refused" });
    held.release();
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.held, "Child 1");
  }),
);

effectTest("replies under two refused page comments both come back", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const tab = yield* openTab(server);
    const held = tab.hold("/api/event");

    saveDraft(PAGE_DRAFT, "Comment 1.");
    const s1 = tab.sendComment(PAGE_DRAFT);
    saveDraft(replyContext(s1.id), "Child 1");
    saveDraft(PAGE_DRAFT, "Comment 2.");
    const s2 = tab.sendComment(PAGE_DRAFT);
    saveDraft(replyContext(s2.id), "Child 2");

    const r1 = yield* Effect.promise(() => held.next());
    r1.fulfill(400, { ok: false, final: true, attempt: s1.attempt, error: "refused" });
    const r2 = yield* Effect.promise(() => held.next());
    r2.fulfill(400, { ok: false, final: true, attempt: s2.attempt, error: "refused" });
    held.release();
    yield* tab.settle();

    const general = server.readDrafts().drafts[PAGE_DRAFT];
    assert.deepEqual(general.text.split("\n\n").sort(), ["Comment 1.", "Comment 2."]);
    assert.deepEqual(general.held.split("\n\n").sort(), ["Child 1", "Child 2"]);
  }),
);

effectTest("a refused anchored comment's reply comes back with its resend", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: LONG_HTML });
    const tab = yield* openTab(server);
    const ctx = passageCtx("p3");
    const anchor = passageAnchor("p3");
    const parent = "The anchored parent the server will refuse.";
    const reply = "A reply under the anchored parent.";
    saveDraft(ctx, parent, passagePayload("p3"));
    const held = tab.hold("/api/event");
    const s1 = tab.sendComment(ctx, { anchor });
    const r1 = yield* Effect.promise(() => held.next());

    const rCtx = replyContext(s1.id);
    saveDraft(rCtx, reply);
    tab.sendReply(s1.id, rCtx);

    r1.fulfill(400, { ok: false, final: true, attempt: s1.attempt, error: "refused" });
    yield* tab.settle();
    assert.equal(activeDraftRecord(ctx)?.held, reply);

    tab.sendComment(ctx, { anchor });
    const r2 = yield* Effect.promise(() => held.next());
    r2.continue();
    held.release();
    yield* tab.settle();

    const admitted = server.events.find((e) => e.text === parent);
    assert.deepEqual(admitted.anchor, anchor);
    assert.equal(tab.draft(replyContext(admitted.id))?.text, reply);
  }),
);

effectTest(
  "a reply kept under a refused comment stands in Drafts once the comment is erased",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: LONG_HTML });
      const tab = yield* openTab(server);
      const ctx = passageCtx("p3");
      const anchor = passageAnchor("p3");
      const reply = "The reply the user typed under it.";
      saveDraft(ctx, "Refused.", passagePayload("p3"));
      const held = tab.hold("/api/event");
      const s1 = tab.sendComment(ctx, { anchor });
      const r1 = yield* Effect.promise(() => held.next());
      saveDraft(replyContext(s1.id), reply);

      r1.fulfill(400, {
        ok: false,
        final: true,
        attempt: s1.attempt,
        error: "refused",
      });
      yield* tab.settle();

      // Erasing the refused comment's words while offline still prevents unload because `held` stands.
      const stopDraftRefuse = tab.refuse("/api/draft");
      saveDraft(ctx, "", passagePayload("p3"));
      yield* tab.settle();
      const unloadEvt = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(unloadEvt);
      assert.equal(unloadEvt.defaultPrevented, true);
      stopDraftRefuse();
      tab.services.drafts.catchUp();
      yield* tab.settle();

      const listed = readAtom(draftsAtom);
      assert.equal(listed.length, 1);
      assert.equal(listed[0].context, ctx);
      assert.equal(listed[0].held, reply);

      saveDraft(ctx, "Said another way.", passagePayload("p3"));
      tab.sendComment(ctx, { anchor });
      const r2 = yield* Effect.promise(() => held.next());
      r2.continue();
      held.release();
      yield* tab.settle();

      const admitted = server.events.at(-1);
      assert.equal(admitted.text, "Said another way.");
      assert.equal(tab.draft(replyContext(admitted.id))?.text, reply);
    }),
);

effectTest(
  "a refused comment removes pending thread, announces Message added on send, and masks second send",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: LONG_HTML });
      const tab = yield* openTab(server);
      const held = tab.hold("/api/event");
      const words = "The comment the server will refuse.";
      saveDraft(PAGE_DRAFT, words);
      tab.sendComment(PAGE_DRAFT);
      yield* tab.advance(30);
      assert.equal(tab.announcement()?.words, "Message added");
      const req = yield* Effect.promise(() => held.next());
      assert.equal(tab.threads().length, 1);

      req.fulfill(400, {
        ok: false,
        final: true,
        attempt: req.body.attempt,
        error: "refused before append",
      });
      yield* tab.settle();
      assert.equal(tab.threads().length, 0);
      assert.equal(tab.draft(PAGE_DRAFT)?.text, words);
      assert.equal(
        errorFace(tab.errors()[0], false).message,
        "Comment not saved — refused before append",
      );

      // Two queued replies: first answer leaves second send's words masked (`loadDraft === null`).
      const root = server.append({ kind: "comment", text: "Root thread." }).id;
      yield* tab.settle();
      const rCtx = replyContext(root);
      saveDraft(rCtx, "First reply.");
      tab.sendReply(root);
      const req1 = yield* Effect.promise(() => held.next());
      saveDraft(rCtx, "Second reply.");
      tab.sendReply(root);
      assert.equal(loadDraft(rCtx), null);

      req1.continue();
      const req2 = yield* Effect.promise(() => held.next());
      assert.equal(loadDraft(rCtx), null);
      req2.continue();
      held.release();
      yield* tab.settle();
      assert.deepEqual(
        server.events.filter((e) => e.kind === "reply").map((e) => e.text),
        ["First reply.", "Second reply."],
      );
    }),
);

effectTest("taking back messages and widget words puts them back in their drafts", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: QUESTION_HTML });
    const tab = yield* openTab(server);

    // Comment + reply undone -> reply merges into comment draft on comment undo.
    const comment = "The comment that opens a thread.";
    const reply = "A reply under it.";
    saveDraft(PAGE_DRAFT, comment);
    tab.sendComment(PAGE_DRAFT);
    yield* tab.settle();
    const rootEvent = server.events.find((e) => e.text === comment);
    const rootReplyCtx = replyContext(rootEvent.id);
    saveDraft(rootReplyCtx, reply);
    tab.sendReply(rootEvent.id, rootReplyCtx);
    yield* tab.settle();

    yield* tab.undoLast();
    yield* tab.settle();
    assert.equal(tab.draft(rootReplyCtx)?.text, reply);
    yield* tab.undoLast();
    yield* tab.settle();
    assert.equal(tab.draft(PAGE_DRAFT)?.text, `${comment}\n\n${reply}`);
    assert.equal(tab.draft(rootReplyCtx), null);
    clearDraft(PAGE_DRAFT);
    yield* tab.settle();

    // lf-draft two edits undone -> restores authored body and keeps words in draft.
    const draftCtx = widgetDraft("note", "edit");
    const words = "Words the user wrote, then took back.";
    for (const saved of ["Words first saved.", words]) {
      saveDraft(draftCtx, saved, { over: "Saved words." });
      tab.sendWidgetEdit("note");
      yield* tab.settle();
    }
    yield* tab.undoLast();
    yield* tab.settle();
    assert.equal(tab.widgetState("note").edit?.value, "Words first saved.");
    yield* tab.undoLast();
    yield* tab.settle();
    assert.equal(tab.widgetState("note").edit?.value, "Saved words.");
    const undoneSecond = undoneDraft(
      draftCtx,
      server.events.find((e) => e.detail?.value === words),
    );
    assert.equal(tab.draft(undoneSecond)?.text, words);

    // lf-options answer in words undone -> clears option words and returns them to box draft.
    const optCtx = widgetDraft("jobs", "choose");
    saveDraft(optCtx, words);
    tab.sendOptionsWords("jobs");
    yield* tab.settle();
    assert.deepEqual(tab.widgetState("jobs").choose?.detail?.words, [words]);
    yield* tab.undoLast();
    yield* tab.settle();
    assert.deepEqual(tab.widgetState("jobs").choose?.detail?.words ?? [], []);
    assert.equal(tab.draft(optCtx)?.text, words);
  }),
);
