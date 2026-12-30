/* In-flight & chained undo, refusal rollback, multi-tab undo convergence,
   `through_seq` act-over-unseen-changes isolation, pinned cross-version undo,
   and ordered draft edit / version round-trip contracts. */
import assert from "node:assert/strict";
import { Effect, Fiber } from "/vendor/effect-ui.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { nextRender } from "/runtime/lib/frame-pass.js";
import {
  PAGE_DRAFT,
  anchoredCommentBoxCtx,
  anchoredCommentBoxPayload,
  replyContext,
  rewriteContext,
  saveDraft,
  widgetDraft,
} from "/runtime/records/drafts.js";
import { stayingError } from "/runtime/transport/errors.js";
import { effectTest } from "./effect-test.mjs";
import { clearBrowserStorage, createPageServer, openTab } from "./in-process-page.mjs";

const POLICY_HTML =
  "<h1>Policy</h1><p id='keep'>Logs are kept for seven years.</p>" +
  '<lf-group id="ship"><h2>Ship it now?</h2><lf-options id="pick">' +
  '<lf-option id="pick-a">Ship it</lf-option><lf-option id="pick-b">Hold it</lf-option>' +
  "</lf-options></lf-group>";

const VAN_HTML =
  POLICY_HTML +
  '<lf-playground id="van" label="Which van?"><form><label>' +
  '<input type="checkbox" name="lift"> Tail lift</label>' +
  "<button>Book it</button></form></lf-playground>";

const BOARD_HTML =
  '<h1>Board</h1><lf-board id="board">' +
  '<lf-column id="col-todo" label="To do">' +
  '<lf-card id="card-heater" label="Heater">Heater</lf-card>' +
  '<lf-card id="card-baffle" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>' +
  '</lf-column><lf-column id="col-done" label="Done"></lf-column></lf-board>';

const UNDO_HTML =
  '<h1>Undo</h1><lf-group id="choices"><h2>Pick</h2><lf-options id="picks">' +
  '<lf-option id="opt-a">A</lf-option><lf-option id="opt-b" selected>B</lf-option>' +
  "</lf-options></lf-group>" +
  '<lf-draft id="note-cli"><pre>First line.\n\nSecond line.</pre></lf-draft>';

const JOURNEY_V1 =
  '<main><h1>Journey</h1><p id="intro">Run 0041 before deploying.</p>' +
  '<lf-board id="board"><lf-column id="col-todo"><lf-card id="card-x">Card X</lf-card></lf-column>' +
  '<lf-column id="col-done"></lf-column></lf-board>' +
  '<lf-draft id="draft-ops"><pre>Run the migration before deploying.</pre></lf-draft></main>';

const JOURNEY_V2 = JOURNEY_V1.replace("<h1>Journey</h1>", "<h1>Journey v2</h1>");

const SEATS_DECL = {
  "lf-seats": {
    description: "Who sits at the far table.",
    attributes: { properties: {}, required: ["id"] },
    content: "empty",
    verbs: {
      seat: {
        detail: {
          properties: { far: { type: "array", items: { type: "string" } } },
          required: ["far"],
        },
      },
    },
  },
};

const DINNER_HTML =
  '<h1>Dinner</h1><lf-seats id="seats"></lf-seats>' +
  '<lf-group id="ask"><h2>Which dishes?</h2><lf-table id="menu" answers="Yes, No"><table>' +
  "<thead><tr><th>Dish</th></tr></thead>" +
  '<tbody><tr id="soup"><td>Soup</td></tr><tr id="tart"><td>Tart</td></tr></tbody>' +
  "</table></lf-table></lf-group>";

const ASKED = "Is seven years right?";

const takenKinds = (server) =>
  server.events
    .filter((e) => e.kind === "undo")
    .map((u) => server.events.find((e) => e.id === u.undoes)?.kind);

const undoneIds = (server) =>
  server.events.filter((e) => e.kind === "undo").map((u) => u.undoes);

const standingMsgs = (tab, threadId) => {
  const thread = tab.threads().find((t) => t.id === threadId || t.key === threadId);
  return thread ? thread.msgs.filter((m) => !m.withdrawing) : [];
};

const allMsgs = (tab, threadId) => {
  const thread = tab.threads().find((t) => t.id === threadId || t.key === threadId);
  return thread ? thread.msgs : [];
};

const sendReply = (tab, threadKey, text, threadId = threadKey) => {
  const ctx = replyContext(threadKey);
  saveDraft(ctx, text);
  return tab.sendReply(threadId, ctx);
};

const sendEdit = (tab, msgId, text, base) => {
  saveDraft(rewriteContext(msgId), text, { over: base ?? msgId });
  return tab.sendEdit(msgId, { base });
};

const sendComment = (tab, ctx, text, anchor) => {
  saveDraft(ctx, text, anchor ? anchoredCommentBoxPayload(anchor) : undefined);
  return tab.sendComment(ctx, { anchor });
};

const refuseEvent = (req) =>
  req.fulfill(200, {
    ok: false,
    attempt: req.body.attempt,
    error: "refused before append",
    final: true,
  });

const moveSeat = (tab, guest) => {
  const cur = tab.widgetState("seats").seat?.detail?.far ?? [];
  const next = cur.includes(guest) ? cur.filter((g) => g !== guest) : [...cur, guest];
  return tab.act("seats", "seat", { far: next }, { summary: `Moved ${guest}` });
};

// ---------- In-flight & chained undo ----------

effectTest(
  "undo takes a reply back as its comment's answer arrives, and keeps its words",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const tab = yield* openTab(server);
      const held = tab.hold("/api/event");

      const sentComment = sendComment(tab, PAGE_DRAFT, ASKED);
      const commentReq = yield* Effect.promise(() => held.next());
      const rCtx = replyContext(sentComment.attempt);
      sendReply(tab, sentComment.attempt, "Make it five.", sentComment.id);
      // Hold requestAnimationFrame and register a pending render callback (as the reply's
      // view does when drawing the optimistic reply) so `afterOwedFrame()` buffers the
      // comment's answer state behind the frame boundary while the reply POST starts and
      // undo fires (#11992).
      const queuedFrames = [];
      const realRaf = globalThis.requestAnimationFrame;
      globalThis.requestAnimationFrame = (cb) => queuedFrames.push(cb);
      try {
        nextRender(() => {});
        commentReq.continue();
        const replyReq = yield* Effect.promise(() => held.next());
        // `undoLast` runs `withdraw` synchronously before yielding on `nextDraw` (rAF),
        // so fork it, assert the restored draft before frames flush, then release rAF.
        const undoing = yield* Effect.forkChild(tab.undoLast());
        yield* Effect.yieldNow;
        assert.equal(tab.draft(rCtx)?.text, "Make it five.");
        globalThis.requestAnimationFrame = realRaf;
        for (const cb of queuedFrames) realRaf(cb);
        yield* Fiber.join(undoing);

        replyReq.continue();
        held.release();
        yield* tab.settle();
        assert.deepEqual(takenKinds(server), ["reply"]);
        assert.equal(tab.draft(rCtx)?.text, "Make it five.");
      } finally {
        globalThis.requestAnimationFrame = realRaf;
      }
    }),
);

effectTest("undo takes a comment back before the log answers, with its thread", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: POLICY_HTML });
    const tab = yield* openTab(server);
    const held = tab.hold("/api/event");
    const anchor = { element: "keep", quote: "Logs are kept for seven years." };
    const ctx = anchoredCommentBoxCtx(anchor);
    sendComment(tab, ctx, "Why seven?", anchor);
    assert.equal(tab.threads().length, 1);

    yield* tab.undoLast();
    assert.equal(tab.threads().length, 0);
    assert.equal(tab.draft(ctx)?.text, "Why seven?");

    held.release();
    yield* tab.settle();
    assert.deepEqual(takenKinds(server), ["comment"]);
    assert.equal(tab.threads().length, 0);
    assert.equal(tab.draft(ctx)?.text, "Why seven?");
  }),
);

effectTest("undo takes an edit back before the log answers", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: POLICY_HTML });
    const root = server.append({
      kind: "comment",
      text: ASKED,
      anchor: { element: "keep" },
    }).id;
    const tab = yield* openTab(server);
    const held = tab.hold("/api/event");

    sendEdit(tab, root, "Is five years right?", root);
    assert.equal(allMsgs(tab, root)[0].text, "Is five years right?");
    yield* tab.undoLast();
    assert.equal(allMsgs(tab, root)[0].text, ASKED);
    assert.equal(tab.draft(rewriteContext(root))?.text, "Is five years right?");

    held.release();
    yield* tab.settle();
    assert.deepEqual(takenKinds(server), ["edit"]);
    assert.equal(allMsgs(tab, root)[0].text, ASKED);
    assert.equal(Boolean(allMsgs(tab, root)[0].edited), false);
    assert.equal(tab.draft(rewriteContext(root))?.text, "Is five years right?");
  }),
);

for (const gesture of ["resolve", "reopen"]) {
  effectTest(`undo takes a ${gesture} back before the log answers`, () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const root = server.append({
        kind: "comment",
        text: ASKED,
        anchor: { element: "keep" },
      }).id;
      if (gesture === "reopen") server.append({ kind: "resolve", thread: root });
      const tab = yield* openTab(server);
      const held = tab.hold("/api/event");

      tab.threadActions.setResolved(root, gesture === "resolve");
      assert.equal(Boolean(tab.threads()[0].resolved), gesture === "resolve");
      yield* tab.undoLast();
      assert.equal(Boolean(tab.threads()[0].resolved), gesture === "reopen");
      assert.deepEqual(
        tab.travel.openedThreads.map(({ id }) => id),
        [root],
      );

      held.release();
      yield* tab.settle();
      assert.deepEqual(takenKinds(server), [gesture]);
      assert.equal(Boolean(tab.threads()[0].resolved), gesture === "reopen");
    }),
  );
}

effectTest(
  "two quick undos take a resolve still being sent, then the reply before it",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const root = server.append({ kind: "comment", text: ASKED }).id;
      const tab = yield* openTab(server);
      sendReply(tab, root, "Make it five.");
      yield* tab.settle();

      const held = tab.hold("/api/event");
      tab.threadActions.setResolved(root, true);
      yield* tab.undoLast();
      yield* tab.undoLast();
      assert.equal(Boolean(tab.threads()[0].resolved), false);
      assert.equal(standingMsgs(tab, root).length, 1);

      held.release();
      yield* tab.settle();
      assert.deepEqual(takenKinds(server), ["resolve", "reply"]);
      assert.equal(Boolean(tab.threads()[0].resolved), false);
      assert.equal(allMsgs(tab, root).length, 1);
      assert.equal(tab.draft(replyContext(root))?.text, "Make it five.");
    }),
);

effectTest(
  "two quick undos take two replies the log holds, past a message read between them",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const root = server.append({ kind: "comment", text: ASKED }).id;
      const tab = yield* openTab(server);
      sendReply(tab, root, "Make it five.");
      yield* tab.settle();
      const agentReply = server.append({
        kind: "reply",
        author: "agent",
        agent: "Agent",
        parent: root,
        text: "Noted.",
      });
      server.append({
        kind: "read",
        messages: [{ message: agentReply.id, version: agentReply.id }],
      });
      yield* tab.settle();
      sendReply(tab, root, "Or six.");
      yield* tab.settle();

      const held = tab.hold("/api/event");
      yield* tab.undoLast();
      yield* tab.undoLast();
      assert.equal(standingMsgs(tab, root).length, 2);
      assert.equal(tab.draft(replyContext(root))?.text, "Make it five.\n\nOr six.");

      held.release();
      yield* tab.settle();
      assert.deepEqual(takenKinds(server), ["reply", "reply"]);
      assert.equal(allMsgs(tab, root).length, 2);
      assert.equal(allMsgs(tab, root).at(-1).text, "Noted.");
      assert.equal(tab.draft(replyContext(root))?.text, "Make it five.\n\nOr six.");
    }),
);

for (const answers of [
  [0, 0, 0, 0],
  [2, 0, 1, 2],
]) {
  effectTest(
    `four undos take back four gestures of different kinds (${answers.join(",")})`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: POLICY_HTML });
        const root = server.append({ kind: "comment", text: ASKED }).id;
        const tab = yield* openTab(server);
        const held = tab.hold("/api/event");

        tab.act("pick", "choose", { value: ["pick-a"] });
        sendReply(tab, root, "Make it five.");
        sendEdit(tab, root, "Is six years right?", root);
        tab.threadActions.setResolved(root, true);

        const checks = [
          () => assert.equal(Boolean(tab.threads()[0].resolved), false),
          () => assert.equal(allMsgs(tab, root)[0].text, ASKED),
          () => {
            assert.equal(standingMsgs(tab, root).length, 1);
            assert.equal(tab.draft(replyContext(root))?.text, "Make it five.");
          },
          () => assert.deepEqual(tab.widgetState("pick").choose?.value ?? [], []),
        ];

        for (const [press, count] of answers.entries()) {
          for (let i = 0; i < count; i += 1) {
            const req = yield* Effect.promise(() => held.next());
            req.continue();
            yield* tab.settle();
          }
          yield* tab.undoLast();
          for (const check of checks.slice(0, press + 1)) check();
        }
        held.release();
        yield* tab.settle();
        assert.deepEqual(takenKinds(server), ["resolve", "edit", "reply", "action"]);
        for (const check of checks) check();
        assert.equal(allMsgs(tab, root).length, 1);
        assert.equal(tab.draft(replyContext(root))?.text, "Make it five.");
        assert.equal(tab.draft(rewriteContext(root))?.text, "Is six years right?");
      }),
  );
}

effectTest(
  "words sent again before their undo is answered never stand beside the withdrawn reply",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const root = server.append({ kind: "comment", text: ASKED }).id;
      const tab = yield* openTab(server);
      const held = tab.hold("/api/event");

      sendReply(tab, root, "Typo reply.");
      yield* tab.undoLast();
      assert.equal(tab.draft(replyContext(root))?.text, "Typo reply.");
      sendReply(tab, root, "Fixed reply.");

      let sawTypo = false;
      const checkStanding = () => {
        if (standingMsgs(tab, root).some((m) => m.text.includes("Typo reply.")))
          sawTypo = true;
      };
      checkStanding();
      for (let i = 0; i < 3; i += 1) {
        const req = yield* Effect.promise(() => held.next());
        req.continue();
        yield* tab.settle();
        checkStanding();
      }
      held.release();
      yield* tab.settle();
      assert.equal(sawTypo, false);
      assert.deepEqual(takenKinds(server), ["reply"]);
      assert.deepEqual(
        allMsgs(tab, root).map((m) => m.text),
        [ASKED, "Fixed reply."],
      );
      assert.equal(tab.draft(replyContext(root)), null);
    }),
);

effectTest(
  "a reload before the server's answer keeps the words of a logged reply taken back",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const root = server.append({ kind: "comment", text: ASKED }).id;
      const tab = yield* openTab(server);
      sendReply(tab, root, "Make it five.");
      yield* tab.settle();

      const held = tab.hold("/api/event");
      yield* tab.undoLast();
      assert.equal(standingMsgs(tab, root).length, 1);
      assert.equal(tab.draft(replyContext(root))?.text, "Make it five.");
      const undoReq = yield* Effect.promise(() => held.next());
      // Server takes the undo, and the page reloads before hearing the answer.
      undoReq.continueWithoutAnswer();
      held.release();
      yield* tab.settle();
      assert.deepEqual(takenKinds(server), ["reply"]);
      yield* tab.close({ pagehide: true });

      const reloaded = yield* openTab(server);
      yield* reloaded.settle();
      assert.equal(allMsgs(reloaded, root).length, 1);
      assert.equal(reloaded.draft(replyContext(root))?.text, "Make it five.");
    }),
);

effectTest(
  "an options answer in words comes back to its field in the press, once",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const tab = yield* openTab(server);
      const ctx = widgetDraft("pick", "choose");
      saveDraft(ctx, "Ship half");
      tab.sendOptionsWords("pick");
      yield* tab.settle();
      assert.deepEqual(tab.widgetState("pick").choose?.detail?.words, ["Ship half"]);

      const held = tab.hold("/api/event");
      yield* tab.undoLast();
      assert.deepEqual(tab.widgetState("pick").choose?.detail?.words ?? [], []);
      assert.equal(tab.draft(ctx)?.text, "Ship half");
      saveDraft(ctx, "Ship half on Friday");
      held.release();
      yield* tab.settle();
      assert.deepEqual(takenKinds(server), ["action"]);
      assert.equal(tab.draft(ctx)?.text, "Ship half on Friday");
    }),
);

effectTest("three undos take a pick, logged reply, and logged edit", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: POLICY_HTML });
    const root = server.append({ kind: "comment", text: ASKED }).id;
    const tab = yield* openTab(server);
    sendEdit(tab, root, "Is six years right?", root);
    yield* tab.settle();
    sendReply(tab, root, "Make it five.");
    yield* tab.settle();

    const held = tab.hold("/api/event");
    tab.act("pick", "choose", { value: ["pick-a"] });
    yield* tab.undoLast();
    yield* tab.undoLast();
    yield* tab.undoLast();
    assert.deepEqual(tab.widgetState("pick").choose?.value ?? [], []);
    assert.equal(standingMsgs(tab, root).length, 1);
    assert.equal(standingMsgs(tab, root)[0].text, ASKED);
    assert.equal(tab.draft(replyContext(root))?.text, "Make it five.");

    held.release();
    yield* tab.settle();
    assert.deepEqual(takenKinds(server), ["action", "reply", "edit"]);
    assert.equal(allMsgs(tab, root).length, 1);
  }),
);

effectTest(
  "a reply the agent answered is marked withdrawing in the press, then deleted",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const root = server.append({ kind: "comment", text: ASKED }).id;
      const tab = yield* openTab(server);
      sendReply(tab, root, "Make it five.");
      yield* tab.settle();
      const replyId = server.events.findLast((e) => e.kind === "reply").id;
      server.append({
        kind: "reply",
        author: "agent",
        agent: "Agent",
        parent: replyId,
        text: "Five it is.",
      });
      yield* tab.settle();
      assert.equal(allMsgs(tab, root).length, 3);

      const held = tab.hold("/api/event");
      yield* tab.undoLast();
      assert.equal(allMsgs(tab, root)[1].withdrawing, true);
      assert.equal(tab.draft(replyContext(root))?.text, "Make it five.");
      held.release();
      yield* tab.settle();
      assert.deepEqual(takenKinds(server), ["reply"]);
      assert.equal(Boolean(allMsgs(tab, root)[1].withdrawn), true);
      assert.equal(allMsgs(tab, root).length, 3);
    }),
);

effectTest(
  "a thread another tab resolves stays resolved while a reply in it is taken back",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const root = server.append({ kind: "comment", text: ASKED }).id;
      const tab = yield* openTab(server);
      const held = tab.hold("/api/event");
      sendReply(tab, root, "Make it five.");
      yield* tab.undoLast();
      assert.equal(tab.draft(replyContext(root))?.text, "Make it five.");
      const replyReq = yield* Effect.promise(() => held.next());
      replyReq.continue();
      const undoReq = yield* Effect.promise(() => held.next());
      server.peer().resolve(root);
      // Apply the peer's resolve while the undo is still in flight and verify the
      // thread stays resolved both before and after the undo answers.
      yield* tab.services.stateApplication.receiveState(server.state());
      yield* tab.settle();
      assert.equal(Boolean(tab.threads()[0].resolved), true);
      undoReq.continue();
      held.release();
      yield* tab.settle();
      assert.equal(Boolean(tab.threads()[0].resolved), true);
    }),
);

for (const heard of [false, true]) {
  effectTest(
    `two tabs taking the same reply back give its words back once (heard=${heard})`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: POLICY_HTML });
        const root = server.append({ kind: "comment", text: ASKED }).id;
        const tab = yield* openTab(server);
        sendReply(tab, root, "Make it five.");
        yield* tab.settle();
        const replyId = server.events.findLast((e) => e.kind === "reply").id;
        const rCtx = replyContext(root);

        if (heard) {
          // Peer has already put "Make it five." into the shared reply draft before this tab presses undo.
          server.peer().writeDraft(rCtx, "Make it five.");
          yield* tab.settle();
        }
        const held = tab.hold("/api/event");
        const heldDraft = !heard ? tab.hold("/api/draft") : null;
        yield* tab.undoLast();
        assert.equal(tab.draft(rCtx)?.text, "Make it five.");
        // Peer also undoes the same reply and writes its restored draft BEFORE this
        // tab's draft write reaches the server (genuine concurrent write race when !heard).
        const peerResult = server.peer().undo(replyId);
        assert.equal(peerResult[0], 200);
        if (!heard) {
          server.peer().writeDraft(rCtx, "Make it five.", { expect: [] });
          heldDraft.release();
        }
        held.release();
        yield* tab.settle();
        assert.equal(tab.draft(rCtx)?.text, "Make it five.");
        assert.equal(server.readDrafts().drafts[rCtx]?.text, "Make it five.");
        assert.deepEqual(takenKinds(server), ["reply"]);
      }),
  );
}

effectTest(
  "words typed around an undo still being sent stay beside the ones it gives back",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const root = server.append({ kind: "comment", text: ASKED }).id;
      const tab = yield* openTab(server);
      const held = tab.hold("/api/event");
      const rCtx = replyContext(root);

      sendReply(tab, root, "Make it five.");
      saveDraft(rCtx, "Or six.");
      yield* tab.undoLast();
      assert.equal(tab.draft(rCtx)?.text, "Make it five.\n\nOr six.");
      const all = "Make it five.\n\nOr six. Or ten.";
      saveDraft(rCtx, all);
      held.release();
      yield* tab.settle();
      assert.deepEqual(takenKinds(server), ["reply"]);
      assert.equal(tab.draft(rCtx)?.text, all);
    }),
);

effectTest(
  "the log refusing a reply already taken back leaves its words in the box once",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const root = server.append({ kind: "comment", text: ASKED }).id;
      const tab = yield* openTab(server);
      sendReply(tab, root, "Make it five.");
      yield* tab.settle();

      const held = tab.hold("/api/event");
      sendReply(tab, root, "Or six.");
      yield* tab.undoLast();
      refuseEvent(yield* Effect.promise(() => held.next()));
      held.release();
      yield* tab.settle();
      assert.equal(tab.draft(replyContext(root))?.text, "Or six.");
      assert.equal(allMsgs(tab, root).length, 2);
      assert.deepEqual(takenKinds(server), []);
    }),
);

for (const [label, before, typed, left] of [
  ["none", "", "", null],
  ["typed since", "", " Or six.", "Make it five. Or six."],
  ["held before", "Or six.", "", "Or six."],
]) {
  effectTest(`the log refusing an undo leaves the reply standing (${label})`, () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const root = server.append({ kind: "comment", text: ASKED }).id;
      const tab = yield* openTab(server);
      const rCtx = replyContext(root);
      const held = tab.hold("/api/event");

      sendReply(tab, root, "Make it five.");
      if (before) saveDraft(rCtx, before);
      yield* tab.undoLast();
      const back = before ? `Make it five.\n\n${before}` : "Make it five.";
      assert.equal(tab.draft(rCtx)?.text, back);
      if (typed) saveDraft(rCtx, back + typed);

      (yield* Effect.promise(() => held.next())).continue();
      refuseEvent(yield* Effect.promise(() => held.next()));
      held.release();
      yield* tab.settle();
      assert.equal(allMsgs(tab, root).length, 2);
      assert.equal(tab.draft(rCtx)?.text ?? null, left);
      assert.deepEqual(takenKinds(server), []);
    }),
  );
}

effectTest("a comment edited on another device stands over an undo made offline", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: POLICY_HTML });
    const tab = yield* openTab(server);
    const anchor = { element: "keep", quote: "Logs are kept for seven years." };
    const ctx = anchoredCommentBoxCtx(anchor);
    sendComment(tab, ctx, "Make it five.", anchor);
    yield* tab.settle();
    const commentId = server.events.find((e) => e.kind === "comment").id;

    const held = tab.hold("/api/event");
    yield* tab.undoLast();
    assert.equal(tab.draft(ctx)?.text, "Make it five.");
    server.peer().edit(commentId, "Make it six.", commentId);
    held.release();
    yield* tab.settle();
    assert.deepEqual(takenKinds(server), []);
    assert.equal(tab.draft(ctx), null);
    assert.equal(allMsgs(tab, commentId)[0].text, "Make it six.");
  }),
);

effectTest(
  "a reload keeps the words of an unsent reply being taken back without error",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const root = server.append({ kind: "comment", text: ASKED }).id;
      const tab = yield* openTab(server);
      const held = tab.hold("/api/event");
      sendReply(tab, root, "Make it five.");
      yield* tab.undoLast();
      yield* tab.settle();
      // Tab closes while both reply and undo are still held (neither reached the server).
      // Fail held requests on unload just as a closing browser aborts held routes.
      yield* tab.close({ pagehide: true });
      while (held.queued.length) held.queued.shift().fail("closed");
      held.release();
      assert.equal(server.events.filter((e) => e.kind === "reply").length, 0);

      const reloaded = yield* openTab(server);
      yield* reloaded.settle();
      assert.equal(stayingError(readAtom), null);
      assert.equal(reloaded.draft(replyContext(root))?.text, "Make it five.");
      assert.equal(allMsgs(reloaded, root).length, 1);
    }),
);

for (const [act, lands, named] of [
  ["pick", "the act", "Undo failed: Hold it"],
  ["pick", "the act and its undo", null],
  ["pick", "neither", null],
  ["setting", "the act", "Undo failed: Changed “Which van?”"],
]) {
  effectTest(
    `a reload over a ${act} being taken back, where log has ${lands}, says ${named ? "it stands" : "nothing"}`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: VAN_HTML });
        const tab = yield* openTab(server);
        const held = tab.hold("/api/event");
        if (act === "pick") {
          tab.act("pick", "choose", { value: ["pick-b"] }, { summary: "Hold it" });
        } else {
          tab.act(
            "van",
            "tune",
            { values: { lift: true } },
            { summary: "Changed “Which van?”" },
          );
        }
        const sent = yield* Effect.promise(() => held.next());
        yield* tab.undoLast();
        yield* tab.settle();
        if (lands !== "neither") {
          sent.continueWithoutAnswer();
        }
        if (lands === "the act and its undo") {
          const id = server.events.findLast((e) => e.kind === "action").id;
          server.peer().undo(id);
        }
        yield* tab.close({ pagehide: true });
        held.release();

        const reloaded = yield* openTab(server);
        yield* reloaded.settle();
        const err = stayingError(readAtom);
        if (named) {
          assert.ok(err?.message.includes(named), `got ${err?.message}`);
          assert.deepEqual(takenKinds(server), []);
          const id = server.events.findLast((e) => e.kind === "action").id;
          server.peer().undo(id);
          yield* reloaded.settle();
          assert.equal(stayingError(readAtom), null);
        } else {
          assert.equal(err, null);
        }
      }),
  );
}

effectTest("another tab taking the same reply back leaves the one before it", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: POLICY_HTML });
    const root = server.append({ kind: "comment", text: ASKED }).id;
    const tab = yield* openTab(server);
    sendReply(tab, root, "Make it five.");
    yield* tab.settle();

    const held = tab.hold("/api/event");
    sendReply(tab, root, "Or six.");
    const sent = yield* Effect.promise(() => held.next());
    yield* tab.undoLast();
    assert.equal(allMsgs(tab, root).length, 2);

    const [status, answer] = server.admit(sent.body, { broadcast: false });
    assert.equal(status, 200);
    const id = server.events.findLast((e) => e.kind === "reply").id;
    server.peer().undo(id);
    assert.deepEqual(takenKinds(server), ["reply"]);

    sent.fulfill(200, answer);
    held.release();
    yield* tab.settle();
    assert.equal(allMsgs(tab, root).length, 2);
    assert.equal(tab.draft(replyContext(root))?.text, "Or six.");
    assert.deepEqual(
      server.events
        .filter((e) => e.kind === "undo")
        .map((u) => server.events.find((e) => e.id === u.undoes)?.text),
      ["Or six."],
    );
  }),
);

effectTest(
  "two undos take back a reply and the comment above it, both still being sent",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const tab = yield* openTab(server);
      const held = tab.hold("/api/event");

      const sentComment = sendComment(tab, PAGE_DRAFT, "Why seven?");
      sendReply(tab, sentComment.attempt, "Make it five.", sentComment.id);
      yield* tab.undoLast();
      assert.equal(tab.draft(replyContext(sentComment.attempt))?.text, "Make it five.");
      yield* tab.undoLast();
      const both = "Why seven?\n\nMake it five.";
      assert.equal(tab.draft(PAGE_DRAFT)?.text, both);

      held.release();
      yield* tab.settle();
      assert.deepEqual(takenKinds(server), ["reply", "comment"]);
      assert.equal(tab.draft(PAGE_DRAFT)?.text, both);
    }),
);

for (const [stands, expectedTexts] of [
  ["nothing", [`${ASKED}\n\nMake it five.`]],
  ["the agent's progress", [`${ASKED}\n\nMake it five.`]],
  ["the agent's answer", [ASKED, "Make it five."]],
]) {
  effectTest(
    `a comment taken back brings reply words under it unless thread stays (${stands})`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: POLICY_HTML });
        const root = server.append({
          kind: "comment",
          text: ASKED,
          anchor: { element: "keep" },
        }).id;
        if (stands !== "nothing") {
          server.append({
            kind: "reply",
            author: "agent",
            agent: "Agent",
            parent: root,
            text: "Reading the policy.",
            ...(stands === "the agent's progress" ? { progress: true } : {}),
          });
        }
        const tab = yield* openTab(server);
        const rCtx = replyContext(root);
        saveDraft(rCtx, "Make it five.");

        const held = tab.hold("/api/event");
        yield* tab.undoLast();
        const cCtx = anchoredCommentBoxCtx({ element: "keep" });
        const activeTexts = () =>
          [tab.draft(cCtx)?.text, tab.draft(rCtx)?.text].filter(Boolean).sort();
        assert.deepEqual(activeTexts(), expectedTexts);

        held.release();
        yield* tab.settle();
        assert.deepEqual(takenKinds(server), ["comment"]);
        assert.equal(tab.threads().length, stands === "the agent's answer" ? 1 : 0);
        assert.deepEqual(activeTexts(), expectedTexts);
      }),
  );
}

effectTest(
  "a new version arriving while an undo is on its way brings nothing back",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const root = server.append({ kind: "comment", text: ASKED }).id;
      const tab = yield* openTab(server);
      const held = tab.hold("/api/event");
      sendReply(tab, root, "Make it five.");
      yield* tab.undoLast();

      server.publish(2, POLICY_HTML.replace("Hold it", "Wait"), { text: "v2" });
      yield* tab.settle();
      assert.equal(allMsgs(tab, root).length, 1);
      assert.equal(tab.draft(replyContext(root))?.text, "Make it five.");

      held.release();
      yield* tab.settle();
      assert.deepEqual(takenKinds(server), ["reply"]);
      assert.equal(tab.state().active.revision, 2);
      assert.equal(allMsgs(tab, root).length, 1);
      assert.equal(tab.draft(replyContext(root))?.text, "Make it five.");
    }),
);

// ---------- Logged undo protocol & state-machine contracts ----------

effectTest(
  "undo takes back the thread the user resolved, leaving agent resolve closed",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: POLICY_HTML });
      const mine = server.append({ kind: "comment", text: "One." }).id;
      const agents = server.append({ kind: "comment", text: "Two." }).id;
      server.append({ kind: "comment", text: "Three." });
      server.append({ kind: "resolve", author: "agent", agent: "A", thread: agents });

      const tab = yield* openTab(server);
      tab.threadActions.setResolved(mine, true);
      yield* tab.settle();
      yield* tab.undoLast();
      yield* tab.settle();

      const userResolve = server.events.find(
        (e) => e.kind === "resolve" && e.author === "user",
      );
      assert.deepEqual(undoneIds(server), [userResolve.id]);
      assert.deepEqual(
        server.events.filter((e) => e.kind === "reopen"),
        [],
      );
      assert.equal(Boolean(tab.threads().find((t) => t.id === mine).resolved), false);
      assert.equal(Boolean(tab.threads().find((t) => t.id === agents).resolved), true);
    }),
);

effectTest(
  "undo takes a delivered choice, and a second undo in flight takes the older choice",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: UNDO_HTML });
      const older = server.append({
        kind: "action",
        widget: "picks",
        verb: "choose",
        detail: { value: ["opt-a"] },
      });
      const newer = server.append({
        kind: "action",
        widget: "picks",
        verb: "choose",
        detail: { value: ["opt-b"] },
      });
      server.append({
        kind: "delivery",
        author: "page",
        events: [older.id, newer.id],
        phase: "opened",
        session: "show-then-take",
        turn: "turn-1",
      });

      const tab = yield* openTab(server);
      const held = tab.hold("/api/event");
      yield* tab.undoLast();
      const w1 = yield* Effect.promise(() => held.next());
      assert.deepEqual(tab.widgetState("picks").choose?.value, ["opt-a"]);

      yield* tab.undoLast();
      assert.deepEqual(tab.widgetState("picks").choose?.value, ["opt-b"]);
      w1.continue();
      held.release();
      yield* tab.settle();
      assert.deepEqual(undoneIds(server), [newer.id, older.id]);
    }),
);

effectTest("undo walks back through a draft edit and a pick without toggling", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: UNDO_HTML });
    const tab = yield* openTab(server);

    const dCtx = widgetDraft("note-cli", "edit");
    saveDraft(dCtx, "Rewritten.", { over: "First line.\n\nSecond line." });
    tab.sendWidgetEdit("note-cli");
    yield* tab.settle();
    tab.act("picks", "choose", { value: ["opt-a"] });
    yield* tab.settle();

    yield* tab.undoLast();
    yield* tab.settle();
    assert.deepEqual(tab.widgetState("picks").choose?.value, ["opt-b"]);
    yield* tab.undoLast();
    yield* tab.settle();
    assert.equal(
      tab.widgetState("note-cli").edit?.value,
      "First line.\n\nSecond line.",
    );

    const acts = server.events.filter((e) => e.kind === "action");
    assert.deepEqual(
      acts.map((e) => [e.verb, e.detail]),
      [
        ["edit", { value: "Rewritten." }],
        ["choose", { value: ["opt-a"] }],
      ],
    );
    assert.deepEqual(undoneIds(server), [acts[1].id, acts[0].id]);
  }),
);

effectTest(
  "undo takes back a board move written into v2 while keeping v2 placement",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: BOARD_HTML });
      const tab = yield* openTab(server);
      tab.act("board", "move", { unit: "card-baffle", value: "col-done", rank: "0i" });
      yield* tab.settle();

      const card =
        '<lf-card id="card-baffle" label="Squirrel baffle"><strong>Squirrel baffle</strong></lf-card>';
      const done = '<lf-column id="col-done" label="Done">';
      server.publish(2, BOARD_HTML.replace(card, "").replace(done, `${done}${card}`), {
        text: "carried",
      });
      yield* tab.settle();
      assert.equal(
        tab.widgetState("board").move?.units?.["card-baffle"]?.value,
        "col-done",
      );

      yield* tab.undoLast();
      yield* tab.settle();
      assert.equal(undoneIds(server).length, 1);
      assert.equal(
        tab.widgetState("board").move?.units?.["card-baffle"]?.value ?? "col-done",
        "col-done",
      );
      assert.equal(
        tab.widgetState("board").move?.value?.["col-done"]?.includes("card-baffle"),
        true,
      );
    }),
);

effectTest(
  "undo withdraws an unsent board move queued behind it without overtaking",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: BOARD_HTML });
      const tab = yield* openTab(server);
      tab.act("board", "move", { unit: "card-heater", value: "col-done", rank: "0i" });
      yield* tab.settle();

      const held = tab.hold("/api/event");
      tab.act("board", "move", { unit: "card-baffle", value: "col-done", rank: "0j" });
      const moveReq = yield* Effect.promise(() => held.next());
      const postsBeforeUndo = tab.requests.filter(
        (r) => r.path === "/api/event",
      ).length;
      yield* tab.undoLast();
      assert.deepEqual(tab.widgetState("board").move?.value?.["col-todo"], [
        "card-baffle",
      ]);
      assert.equal(
        tab.requests.filter((r) => r.path === "/api/event").length,
        postsBeforeUndo,
        "undo must wait behind the in-flight move it withdraws",
      );

      moveReq.continue();
      held.release();
      yield* tab.settle();
      assert.deepEqual(tab.widgetState("board").move?.value?.["col-todo"], [
        "card-baffle",
      ]);
      assert.deepEqual(tab.widgetState("board").move?.value?.["col-done"], [
        "card-heater",
      ]);
      assert.equal(undoneIds(server).length, 1);
    }),
);

// ---------- Acts over unseen changes (`through_seq` & unit isolation) ----------

for (const reloads of [false, true]) {
  effectTest(
    `a second act before the first is answered leaves another device's change (reloads=${reloads})`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({
          html: DINNER_HTML,
          extraRegistry: SEATS_DECL,
        });
        const phone = yield* openTab(server);
        const stopRefuse = phone.refuse("/api/event");
        moveSeat(phone, "Ada");
        yield* phone.settle();

        server
          .peer()
          .action("seats", "seat", { far: ["Ben"] }, { summary: "Moved Ben" });
        // Receive the peer's state reading while Ada is still unanswered (matching `told(phone)`),
        // so `authoritative.browser.basis.through_seq` advances to Ben's seq while Ada still
        // holds `through_seq = 0`; Cy must inherit Ada's `through_seq = 0` rather than Ben's.
        yield* phone.services.stateApplication.receiveState(server.state());
        yield* phone.settle();
        assert.deepEqual(phone.widgetState("seats").seat?.detail?.far, ["Ada"]);

        moveSeat(phone, "Cy");
        yield* phone.settle();
        assert.deepEqual(phone.widgetState("seats").seat?.detail?.far, ["Ada", "Cy"]);

        if (reloads) {
          yield* phone.close({ pagehide: true });
          const next = yield* openTab(server);
          yield* next.settle();
          assert.deepEqual(next.widgetState("seats").seat?.detail?.far, ["Ben"]);
          assert.ok(
            next.errors().some((e) => /Not (saved|sent): .*Moved Cy/.test(e.message)),
          );
        } else {
          stopRefuse();
          yield* phone.advance(2500);
          assert.deepEqual(phone.widgetState("seats").seat?.detail?.far, ["Ben"]);
          assert.ok(
            phone.errors().some((e) => /Not (saved|sent): .*Moved Cy/.test(e.message)),
          );
        }
      }),
  );
}

effectTest(
  "a table row the user saw change is theirs to change while another row is unanswered",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({
        html: DINNER_HTML,
        extraRegistry: SEATS_DECL,
      });
      const phone = yield* openTab(server);
      const stopRefuse = phone.refuse("/api/event");
      phone.act("menu", "mark", { row: "soup", answer: "Yes" });
      yield* phone.settle();

      server.peer().action("menu", "mark", { row: "tart", answer: "Yes" });
      // Fetch state while soup is held so phone actually sees peer's tart=Yes!
      const stateNow = server.state();
      yield* phone.services.stateApplication.receiveState(stateNow);
      yield* phone.settle();
      assert.equal(phone.widgetState("menu").mark?.units?.tart?.detail?.answer, "Yes");

      phone.act("menu", "mark", { row: "tart", answer: "No" });
      stopRefuse();
      yield* phone.advance(2500);

      assert.equal(phone.widgetState("menu").mark?.units?.soup?.detail?.answer, "Yes");
      assert.equal(phone.widgetState("menu").mark?.units?.tart?.detail?.answer, "No");
    }),
);

effectTest(
  "an act made after the first is answered or undone goes in over another device's change",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({
        html: DINNER_HTML,
        extraRegistry: SEATS_DECL,
      });
      const phone = yield* openTab(server);
      moveSeat(phone, "Ada");
      yield* phone.settle();
      server.peer().action("seats", "seat", { far: ["Ada", "Ben"] });
      yield* phone.settle();
      moveSeat(phone, "Cy");
      yield* phone.settle();
      assert.deepEqual(phone.widgetState("seats").seat?.detail?.far, [
        "Ada",
        "Ben",
        "Cy",
      ]);

      // Now hold an unanswered act, peer writes, phone hears it, undoes unanswered act, then sends over peer.
      const stopRefuse = phone.refuse("/api/event");
      moveSeat(phone, "Dee");
      yield* phone.settle();
      server.peer().action("seats", "seat", { far: ["Ben"] });
      yield* phone.services.stateApplication.receiveState(server.state());
      yield* phone.settle();
      yield* phone.undoLast();
      assert.deepEqual(phone.widgetState("seats").seat?.detail?.far, ["Ben"]);
      moveSeat(phone, "Cy");
      stopRefuse();
      yield* phone.advance(2500);
      assert.deepEqual(phone.widgetState("seats").seat?.detail?.far, ["Ben", "Cy"]);
    }),
);

effectTest(
  "a move goes in as its tab reloads over own admitted move once a later one is undone",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({
        html: DINNER_HTML,
        extraRegistry: SEATS_DECL,
      });
      const tab = yield* openTab(server);
      const held = tab.hold("/api/event");
      moveSeat(tab, "Ada");
      const first = yield* Effect.promise(() => held.next());
      moveSeat(tab, "Ben");
      assert.deepEqual(tab.widgetState("seats").seat?.detail?.far, ["Ada", "Ben"]);

      first.continue();
      const second = yield* Effect.promise(() => held.next());
      yield* tab.settle();
      moveSeat(tab, "Cy");
      yield* tab.settle();
      assert.deepEqual(tab.widgetState("seats").seat?.detail?.far, [
        "Ada",
        "Ben",
        "Cy",
      ]);
      yield* tab.undoLast();
      yield* tab.settle();
      assert.deepEqual(tab.widgetState("seats").seat?.detail?.far, ["Ada", "Ben"]);

      // Tab reloads while Ben's move is still in flight; the browser aborts Ben's POST
      // on unload, `keepUnsentActs` saves Ben into `lf-unsent-act` (with Cy already undone
      // and omitted), and the reloaded tab replays Ben over Ada with its carried `through_seq`.
      yield* tab.close({ pagehide: true });
      second.fail("unloaded");
      held.release();
      assert.deepEqual(
        server.events.filter((e) => e.kind === "action").map((e) => e.detail),
        [{ far: ["Ada"] }],
      );
      const reloaded = yield* openTab(server);
      yield* reloaded.settle();
      assert.deepEqual(reloaded.widgetState("seats").seat?.detail?.far, ["Ada", "Ben"]);
      assert.deepEqual(server.events.at(-1)?.detail, { far: ["Ada", "Ben"] });
      assert.equal(stayingError(readAtom), null);
    }),
);

// ---------- Cross-tab & cross-version undo convergence ----------

effectTest(
  "undoing a superseded board move leaves the peer's later move in force",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: BOARD_HTML });
      const stale = yield* openTab(server);
      stale.act("board", "move", {
        unit: "card-baffle",
        value: "col-done",
        rank: "0i",
      });
      yield* stale.settle();

      // Cut stale tab off from stream updates while peer moves card-baffle back to col-todo above heater.
      // Authored cards use ranks `"1"`, `"2"`, ... (`authoredRank`), so `"0i"` sorts before `"1"`.
      const stopStream = stale.refuse("/api/stream");
      server.dropStreams();
      server.peer().action("board", "move", {
        unit: "card-baffle",
        value: "col-todo",
        rank: "0i",
      });
      // Wait until stale hears nothing, then undo its earlier move; server accepts the undo,
      // and once stream resumes, stale adopts the peer's later move in force.
      yield* stale.undoLast();
      stopStream();
      yield* stale.services.stateApplication.receiveState(server.state());
      yield* stale.settle();
      assert.equal(server.events.at(-1)?.kind, "undo");
      assert.deepEqual(stale.widgetState("board").move?.value?.["col-todo"], [
        "card-baffle",
        "card-heater",
      ]);
    }),
);

effectTest("a tab on v2 hears an undo made on pinned v1", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: UNDO_HTML });
    const peer = server.peer();
    const [, pickBody] = peer.action(
      "picks",
      "choose",
      { value: ["opt-a"] },
      { revision: 1 },
    );
    server.publish(2, UNDO_HTML, { text: "unchanged" });

    const movedOn = yield* openTab(server);
    assert.equal(movedOn.state().active.revision, 2);
    assert.deepEqual(movedOn.widgetState("picks").choose?.value, ["opt-a"]);

    // Pinned v1 tab undoes its v1 pick.
    peer.undo(pickBody.event.id);
    yield* movedOn.settle();
    assert.deepEqual(movedOn.widgetState("picks").choose?.value, ["opt-b"]);
  }),
);

// ---------- Ordered draft edits, pinned versions, and acknowledged decisions ----------

effectTest(
  "ordered draft edits, pinned version views, and acknowledged decisions across v2",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: JOURNEY_V1 });
      const tab = yield* openTab(server);
      const edits = [
        "Run the migration before deploying. It takes one minute.",
        "Run the migration after the backup. It takes two minutes.",
      ];
      for (const text of edits) {
        const ctx = widgetDraft("draft-ops", "edit");
        saveDraft(ctx, text);
        tab.sendWidgetEdit("draft-ops");
        yield* tab.settle();
        assert.equal(tab.widgetState("draft-ops").edit?.value, text);
      }
      const actions = server.events.filter((e) => e.kind === "action");
      assert.deepEqual(
        actions.map((e) => e.detail.value),
        edits,
      );
      assert.deepEqual(
        actions.map((e) => e.verb),
        ["edit", "edit"],
      );

      // Move card and acknowledge through current seq, then publish v2.
      tab.act("board", "move", { unit: "card-x", value: "col-done", rank: "0i" });
      yield* tab.settle();
      server.append({
        kind: "delivery",
        author: "page",
        events: server.events.map((e) => e.id),
        phase: "opened",
        session: null,
        turn: null,
      });
      server.append({
        kind: "ack",
        author: "page",
        through: Math.max(...server.events.map((e) => e.seq)),
      });
      server.publish(2, JOURNEY_V2, { text: "v2" });
      yield* tab.settle();
      assert.equal(tab.widgetState("draft-ops").edit?.value, edits[1]);
      assert.equal(tab.widgetState("board").move?.units?.["card-x"]?.value, "col-done");

      // Edit on v2; pinned v1 view still shows only edits logged up to v1.
      server
        .peer()
        .action(
          "draft-ops",
          "edit",
          { value: "Second version body." },
          { revision: 2 },
        );
      yield* tab.close();

      const pinnedV1 = yield* openTab(server, { viewRevision: 1 });
      assert.equal(pinnedV1.widgetState("draft-ops").edit?.value, edits[1]);
      yield* pinnedV1.close();

      const pinnedV2 = yield* openTab(server, { viewRevision: 2 });
      assert.equal(
        pinnedV2.widgetState("draft-ops").edit?.value,
        "Second version body.",
      );
    }),
);
