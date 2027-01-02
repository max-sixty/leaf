/* Kept unsent words (`lf-unsent:*`) and unsent acts (`lf-unsent-act:*`) across
   outages, reloads, peer edits, revisions, and passive-session promotion.

   Covers the pure state-machine and storage/recovery contracts of `Drafts.layer`
   and `undo.ts` (`unsentLayer`, `threadPlace`, `overIn`, `keepUnsent`, `takeLeft`)
   in-process over the real server fold and Effect `HttpClient` DI. */
import assert from "node:assert/strict";
import { Effect } from "/vendor/effect-ui.js";
import { readAtom } from "/runtime/base/state-atom.js";
import {
  PAGE_DRAFT,
  anchoredCommentBoxCtx,
  anchoredCommentBoxPayload,
  clearDraft,
  replyContext,
  rewriteContext,
  saveDraft,
  widgetDraft,
} from "/runtime/records/drafts.js";
import { discardDraft } from "/runtime/records/draft-delivery.js";
import { PAGE_SCOPE, newAttempt } from "/runtime/state/storage.js";
import { errorsAtom, stayingError } from "/runtime/transport/errors.js";
import { effectTest } from "./effect-test.mjs";
import {
  clearBrowserStorage,
  createPageServer,
  openTab,
  storageEntries,
} from "./in-process-page.mjs";

const FIRST = "First unsent note.";
const SECOND = "Second unsent note.";
const NOT_SENT = "Not sent. Kept as a draft";
const SHORT = "2 short, ribbon ran out";
const NAMED_SHORT = `Not sent: “${SHORT}”`;

const NOTED_HTML =
  '<main><p id="p1">First passage.</p><p id="p2">Second passage.</p></main>';
const NOTED_DRAFT_HTML =
  '<main><p id="p1">First passage.</p><lf-draft id="note"><pre>As it was.</pre></lf-draft></main>';

const choice = (id, a, b, label) =>
  `<lf-group id="${id}-ask" label="${label}"><h2>${label}</h2><lf-options id="${id}">` +
  `<lf-option id="${a.toLowerCase()}">${a}</lf-option>` +
  `<lf-option id="${b.toLowerCase()}">${b}</lf-option></lf-options></lf-group>`;

const TRIP_HTML =
  `<h1>Trip</h1><p id="boat">The boat leaves at nine.</p><p id="train-p">The train leaves at ten.</p>` +
  choice("where", "North", "South", "Where?") +
  choice("when", "June", "July", "When?") +
  choice("how", "Train", "Bus", "How?");

const BOARD_HTML =
  '<h1>Board</h1><lf-board id="board">' +
  '<lf-column id="todo"><h2>To do</h2><lf-card id="heater">Heater</lf-card></lf-column>' +
  '<lf-column id="done"><h2>Done</h2></lf-column></lf-board>';

const BADGES_HTML =
  '<h1>Badges</h1><lf-playground id="badges" label="Which badges?" settled>' +
  '<form><label><input type="checkbox" name="tests"> Tests</label>' +
  "<button>Send my picks</button></form></lf-playground>";

const order = (n, line = `<label>Short on ${n} <input name="s${n}"></label>`) =>
  `<label>Order ${n} <select name="o${n}"><option>Packing</option><option>Ready</option></select></label>${line}`;
const packingHtml = (fields, before = "") =>
  `<h1>Orders</h1>${before}<lf-playground id="packing" label="Packing" settled><form>${fields}</form></lf-playground>`;
const ORDERS = order(14) + order(15);
const PACKING_HTML = packingHtml(ORDERS);

const unsentKeys = () => Object.keys(storageEntries("lf-unsent:"));
const unsentActEntries = () =>
  Object.entries(storageEntries("lf-unsent-act:")).map(([, v]) => JSON.parse(v));

const passageAnchor = (element = "p1") => ({ element, quote: "First passage." });
const passageCtx = (element = "p1") => anchoredCommentBoxCtx(passageAnchor(element));
const passagePayload = (element = "p1") =>
  anchoredCommentBoxPayload(passageAnchor(element));

const pickOption = (tab, widget, option, label) =>
  tab.act(
    widget,
    "choose",
    { value: [option] },
    { summary: label ?? option[0].toUpperCase() + option.slice(1) },
  );

const tuneForm = (tab, values, { widget = "packing", inputs = {} } = {}) => {
  for (const [name, value] of Object.entries(inputs)) {
    const input = tab.host.querySelector(`[id="${widget}"] [name="${name}"]`);
    if (input) input.value = value;
  }
  return tab.act(widget, "tune", { values }, { summary: "Changed “Packing”" });
};

const commentsOf = (server) =>
  server.events.filter((e) => e.kind === "comment").map((e) => e.text);

const actsOf = (server) =>
  server.events.filter((e) => e.kind === "action").map((e) => e.verb);

const formValuesOf = (server) =>
  server.events
    .filter((e) => e.kind === "action" || e.kind === "undo")
    .map((e) => (e.kind === "undo" ? "undo" : e.detail.values));

const saysNotSent = (tab) => tab.errors().some((e) => e.message === NOT_SENT);

const stayingMessages = () => {
  const s = stayingError(readAtom);
  return s ? s.message : "";
};

// ---------- lf-unsent:* (kept draft words) ----------

for (const sent of [true, false]) {
  effectTest(
    `server gone: ${sent ? "a sent comment goes" : "typed words come back"}`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: NOTED_HTML });
        const tab = yield* openTab(server);
        tab.setOffline(true);
        const ctx = passageCtx();
        saveDraft(ctx, FIRST, passagePayload());
        if (sent) {
          tab.sendComment(ctx, { anchor: passageAnchor() });
          assert.equal(tab.unresolved().length, 1);
        }
        yield* tab.settle();
        assert.ok(unsentKeys().length >= 1);
        yield* tab.close({ pagehide: true });

        const reopened = yield* openTab(server);
        yield* reopened.settle();
        assert.equal(reopened.draft(ctx)?.text ?? null, sent ? null : FIRST);
        assert.equal(unsentKeys().length, 0);
        assert.equal(saysNotSent(reopened), false);
        assert.deepEqual(commentsOf(server), sent ? [FIRST] : []);
        if (sent) assert.deepEqual(server.events.at(-1).anchor, passageAnchor());
      }),
  );
}

effectTest("unreadable localStorage entries leave valid kept words intact", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: NOTED_HTML });
    const tab = yield* openTab(server);
    tab.setOffline(true);
    const ctx = passageCtx();
    saveDraft(ctx, FIRST, passagePayload());
    yield* tab.settle();
    localStorage.setItem(`${PAGE_SCOPE}lf-unsent:empty`, "{}");
    localStorage.setItem(`${PAGE_SCOPE}lf-unsent:bad`, "not JSON");
    yield* tab.close({ pagehide: true });

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.equal(reopened.draft(ctx)?.text, FIRST);
  }),
);

effectTest("words written on a page that never read /api/state come back", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: NOTED_HTML });
    const tab = yield* openTab(server, {
      initialDrafts: false,
      beforeStart: (http) => http.refuse("/api/**"),
    });
    const ctx = passageCtx();
    saveDraft(ctx, FIRST, passagePayload());
    tab.sendComment(ctx, { anchor: passageAnchor() });
    saveDraft(PAGE_DRAFT, SECOND);
    yield* tab.settle();
    assert.equal(unsentKeys().length, 2);
    yield* tab.close({ pagehide: true });

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.equal(unsentKeys().length, 0);
    assert.equal(reopened.draft(ctx), null);
    assert.equal(reopened.draft(PAGE_DRAFT)?.text, SECOND);
    assert.deepEqual(commentsOf(server), [FIRST]);
  }),
);

for (const thenWords of [null, SECOND]) {
  effectTest(
    `comment the log already took does not come back (${thenWords ? "then another" : "alone"})`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: NOTED_HTML });
        const tab = yield* openTab(server);
        tab.refuse("/api/draft");
        const ctx = passageCtx();
        saveDraft(ctx, FIRST, passagePayload());
        yield* tab.settle();
        assert.equal(unsentKeys().length, 1);

        const heldEvent = tab.hold("/api/event");
        tab.refuse("/api/stream");
        tab.refuse("/api/state");
        server.dropStreams();
        tab.sendComment(ctx, { anchor: passageAnchor() });
        const req = yield* Effect.promise(() => heldEvent.next());
        req.continueWithoutAnswer();
        if (thenWords) {
          saveDraft(ctx, thenWords, passagePayload());
        }
        yield* tab.settle();
        assert.deepEqual(commentsOf(server), [FIRST]);
        yield* tab.close({ pagehide: true });

        const reopened = yield* openTab(server);
        yield* reopened.settle();
        assert.equal(unsentKeys().length, 0);
        assert.equal(reopened.draft(ctx)?.text ?? null, thenWords);
        assert.equal(saysNotSent(reopened), false);
        assert.deepEqual(commentsOf(server), [FIRST]);
      }),
  );
}

for (const answered of [false, true]) {
  effectTest(
    `sent words the log never took go, and those saved after them come back (saves ${answered ? "answered" : "unanswered"})`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: NOTED_HTML });
        const tab = yield* openTab(server);
        saveDraft(PAGE_DRAFT, FIRST);
        yield* tab.settle();

        tab.refuse("/api/event");
        tab.refuse("/api/drafts");
        const draftHold = answered ? null : tab.hold("/api/draft");

        tab.sendComment(PAGE_DRAFT);
        saveDraft(PAGE_DRAFT, "Then");
        if (draftHold) {
          const r1 = yield* Effect.promise(() => draftHold.next());
          r1.continueWithoutAnswer();
        }
        yield* tab.settle();
        saveDraft(PAGE_DRAFT, SECOND);
        if (draftHold) {
          const r2 = yield* Effect.promise(() => draftHold.next());
          r2.continueWithoutAnswer();
        }
        yield* tab.settle();
        // Tab dies without pagehide/visibilitychange (crash/ENDED).
        yield* tab.close({ pagehide: false, hidden: false });

        const reopened = yield* openTab(server);
        yield* reopened.settle();
        assert.equal(unsentKeys().length, 0);
        assert.deepEqual(commentsOf(server), [FIRST]);
        assert.equal(reopened.draft(PAGE_DRAFT)?.text, SECOND);
      }),
  );
}

effectTest("sent words leave a second window's draft once the log takes them", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: NOTED_HTML });
    const tab = yield* openTab(server);
    saveDraft(PAGE_DRAFT, FIRST);
    yield* tab.settle();
    const firstAttempt = server.readDrafts().drafts[PAGE_DRAFT].attempt;

    const heldEvent = tab.hold("/api/event");
    tab.sendComment(PAGE_DRAFT);
    const sendReq = yield* Effect.promise(() => heldEvent.next());
    saveDraft(PAGE_DRAFT, SECOND);
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, SECOND);

    // Second tab in same browser opens while FIRST is still unsent in localStorage
    // and joins SECOND + FIRST, then types more.
    const joinedText = `${SECOND}\n\n${FIRST} Typed since.`;
    const joinedAttempt = newAttempt();
    const secondDraft = server.readDrafts().drafts[PAGE_DRAFT];
    server.writeDraft({
      context: PAGE_DRAFT,
      expect: [secondDraft.attempt],
      record: {
        attempt: joinedAttempt,
        text: joinedText,
        parts: [
          { attempt: secondDraft.attempt, start: 0, end: SECOND.length },
          {
            attempt: firstAttempt,
            start: SECOND.length + 2,
            end: SECOND.length + 2 + FIRST.length,
          },
        ],
      },
    });
    yield* tab.settle();
    assert.equal(tab.draft(PAGE_DRAFT)?.text, joinedText);

    // Now the original send lands in the log: server evicts FIRST's part via withoutParts.
    sendReq.continue();
    heldEvent.release();
    yield* tab.settle();
    const expectedLeft = `${SECOND}\n\nTyped since.`;
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, expectedLeft);
    assert.equal(tab.draft(PAGE_DRAFT)?.text, expectedLeft);
    assert.deepEqual(commentsOf(server), [FIRST]);
  }),
);

effectTest("a comment the log refused stays a draft as the page opens again", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: NOTED_HTML });
    const tab = yield* openTab(server);
    tab.refuse("/api/event", {
      status: 400,
      body: { ok: false, final: true, error: "refused" },
    });
    const ctx = passageCtx();
    saveDraft(ctx, FIRST, passagePayload());
    tab.sendComment(ctx, { anchor: passageAnchor() });
    yield* tab.settle();
    assert.equal(tab.unresolved().length, 0);
    assert.equal(tab.draft(ctx)?.text, FIRST);
    yield* tab.close({ pagehide: true });

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.equal(unsentKeys().length, 0);
    assert.equal(reopened.draft(ctx)?.text, FIRST);
    assert.deepEqual(commentsOf(server), []);
  }),
);

effectTest("cleared comment drafts stay away after outage", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: NOTED_HTML });
    const tab = yield* openTab(server);
    saveDraft(PAGE_DRAFT, FIRST);
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, FIRST);

    tab.setOffline(true);
    clearDraft(PAGE_DRAFT);
    const ctx = passageCtx();
    saveDraft(ctx, SECOND, passagePayload());
    yield* tab.settle();
    assert.equal(unsentKeys().length, 2);
    clearDraft(ctx);
    yield* tab.settle();
    assert.equal(
      Object.values(storageEntries("lf-unsent:")).some((v) => v.includes(SECOND)),
      false,
    );
    yield* tab.close({ pagehide: true });

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.equal(unsentKeys().length, 0);
    assert.equal(reopened.draft(PAGE_DRAFT), null);
    assert.equal(reopened.draft(ctx), null);
    assert.deepEqual(server.readDrafts().drafts, {});
  }),
);

effectTest("discarded lf-draft edit stays away after outage", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: NOTED_DRAFT_HTML });
    const tab = yield* openTab(server);
    const ctx = widgetDraft("note", "edit");
    saveDraft(ctx, FIRST, { over: "As it was." });
    yield* tab.settle();
    assert.equal(server.readDrafts().drafts[ctx]?.text, FIRST);

    tab.setOffline(true);
    discardDraft(ctx);
    yield* tab.settle();
    assert.equal(unsentKeys().length, 1);
    yield* tab.close({ pagehide: true });

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.equal(unsentKeys().length, 0);
    assert.deepEqual(server.readDrafts().drafts, {});
  }),
);

for (const finish of ["sends", "clears"]) {
  effectTest(`words finished in another tab stay finished (${finish})`, () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: NOTED_HTML });
      const tab = yield* openTab(server);
      const draftHold = tab.hold("/api/draft");
      tab.refuse("/api/stream");
      tab.refuse("/api/state");
      tab.refuse("/api/drafts");
      server.dropStreams();

      saveDraft(PAGE_DRAFT, FIRST);
      const req = yield* Effect.promise(() => draftHold.next());
      req.continueWithoutAnswer();
      yield* tab.settle();
      assert.equal(unsentKeys().length, 1);
      yield* tab.close({ pagehide: true });

      // Second tab reads FIRST from server, then writes SECOND over it (superseding
      // FIRST in `unanswered`) and sends SECOND, or clears FIRST.
      const peer = server.peer();
      const onServer = server.readDrafts().drafts[PAGE_DRAFT];
      assert.equal(onServer.text, FIRST);
      if (finish === "sends") {
        const nextAttempt = peer.attempt();
        peer.writeDraft(PAGE_DRAFT, SECOND, {
          attempt: nextAttempt,
          expect: [onServer.attempt],
          unanswered: [onServer.attempt],
        });
        const [status] = peer.comment(SECOND, { attempt: nextAttempt });
        assert.equal(status, 200);
      } else {
        peer.clearDraft(PAGE_DRAFT, onServer.attempt);
      }

      const reopened = yield* openTab(server);
      yield* reopened.settle();
      assert.equal(unsentKeys().length, 0);
      assert.equal(reopened.draft(PAGE_DRAFT), null);
    }),
  );
}

effectTest("two tabs closed at once merge both drafts", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: NOTED_HTML });

    const tab1 = yield* openTab(server);
    tab1.setOffline(true);
    saveDraft(PAGE_DRAFT, FIRST);
    yield* tab1.settle();
    yield* tab1.close({ pagehide: true });

    const tab2 = yield* openTab(server, {
      initialDrafts: false,
      beforeStart: (http) => http.setOffline(true),
    });
    // Tab 2 started with no drafts of its own; simulate a second tab writing SECOND
    // concurrently before both closed offline.
    const tab2Entry = {
      ctx: PAGE_DRAFT,
      record: { attempt: newAttempt(), text: SECOND },
      pending: { attempt: null },
      store: server.drafts.store,
      version: 0,
      ours: [],
      at: Date.now() + 10,
    };
    localStorage.setItem(
      `${PAGE_SCOPE}lf-unsent:${tab2Entry.record.attempt}`,
      JSON.stringify(tab2Entry),
    );
    yield* tab2.close();
    assert.equal(unsentKeys().length, 2);

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.equal(unsentKeys().length, 0);
    assert.equal(reopened.draft(PAGE_DRAFT)?.text, `${FIRST}\n\n${SECOND}`);
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, `${FIRST}\n\n${SECOND}`);
  }),
);

for (const saved of [false, true]) {
  effectTest(
    `two comments sent on one passage both go, in order (${saved ? "saved" : "unsaved"})`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: NOTED_HTML });
        const tab = yield* openTab(server);
        const ctx = passageCtx();
        if (saved) {
          saveDraft(ctx, FIRST, passagePayload());
          yield* tab.settle();
        }
        tab.setOffline(true);
        if (!saved) saveDraft(ctx, FIRST, passagePayload());
        tab.sendComment(ctx, { anchor: passageAnchor() });
        saveDraft(ctx, SECOND, passagePayload());
        tab.sendComment(ctx, { anchor: passageAnchor() });
        yield* tab.settle();
        assert.equal(unsentActEntries().length, 2);
        yield* tab.close({ pagehide: true });

        const reopened = yield* openTab(server);
        yield* reopened.settle();
        assert.equal(unsentKeys().length, 0);
        assert.equal(reopened.draft(ctx), null);
        assert.deepEqual(commentsOf(server), [FIRST, SECOND]);
      }),
  );
}

effectTest(
  "a comment, its rewrite and a reply under it go in the order they were sent",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: NOTED_HTML });
      const tab = yield* openTab(server);
      tab.setOffline(true);
      saveDraft(PAGE_DRAFT, FIRST);
      const { id } = tab.sendComment(PAGE_DRAFT);
      saveDraft(rewriteContext(id), SECOND);
      tab.sendEdit(id, { base: id });
      saveDraft(replyContext(id), "And this.");
      tab.sendReply(id);
      yield* tab.settle();
      yield* tab.close({ pagehide: true });

      const reopened = yield* openTab(server);
      yield* reopened.settle();
      assert.deepEqual(
        server.events
          .filter(({ author }) => author === "user")
          .map(({ kind, text }) => [kind, text]),
        [
          ["comment", FIRST],
          ["edit", SECOND],
          ["reply", "And this."],
        ],
      );
      assert.equal(unsentKeys().length, 0);
      assert.deepEqual(server.readDrafts().drafts, {});
      assert.deepEqual(reopened.errors(), []);
    }),
);

effectTest(
  "a comment refused as it goes again comes back once, and isn't sent after",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: NOTED_HTML });
      const tab = yield* openTab(server);
      tab.setOffline(true);
      saveDraft(PAGE_DRAFT, FIRST);
      tab.sendComment(PAGE_DRAFT);
      yield* tab.settle();
      yield* tab.close({ pagehide: true });

      const refused = yield* openTab(server, {
        beforeStart: (http) =>
          http.refuse("/api/event", {
            status: 400,
            body: { ok: false, final: true, error: "refused" },
          }),
      });
      yield* refused.settle();
      assert.equal(refused.draft(PAGE_DRAFT)?.text, FIRST);
      assert.match(refused.errors()[0].message, /Comment not saved — refused/);
      assert.equal(unsentActEntries().length, 0);
      yield* refused.close({ pagehide: true });

      const reopened = yield* openTab(server);
      yield* reopened.settle();
      assert.deepEqual(commentsOf(server), []);
      assert.equal(reopened.draft(PAGE_DRAFT)?.text, FIRST);
    }),
);

effectTest("an answer in words is kept unsent, and an error says so", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: TRIP_HTML });
    const tab = yield* openTab(server);
    tab.setOffline(true);
    const ctx = widgetDraft("where", "choose");
    saveDraft(ctx, FIRST);
    tab.sendOptionsWords("where");
    yield* tab.settle();
    yield* tab.close({ pagehide: true });

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.deepEqual(actsOf(server), []);
    assert.equal(reopened.draft(ctx)?.text, FIRST);
    assert.ok(saysNotSent(reopened));
    yield* reopened.close({ pagehide: true });

    const again = yield* openTab(server);
    yield* again.settle();
    assert.equal(again.draft(ctx)?.text, FIRST);
    assert.equal(saysNotSent(again), false);
  }),
);

for (const [meanwhile, goes] of [
  ["nothing was added", true],
  ["only the first of two went", true],
  ["the agent asked something else", false],
  ["the thread was resolved", false],
])
  effectTest(
    `a reply ${goes ? "goes" : "comes back unsent"} where ${meanwhile} since`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: NOTED_HTML });
        const { id } = server.append({ kind: "comment", text: "Which one?" });
        server.append({
          kind: "reply",
          author: "agent",
          agent: "Claude",
          parent: id,
          text: "Keep these?",
        });
        const tab = yield* openTab(server);
        const held = tab.hold("/api/event");
        const ctx = replyContext(id);
        for (const text of [FIRST, SECOND]) {
          saveDraft(ctx, text);
          tab.sendReply(id);
        }
        if (meanwhile.startsWith("only the first"))
          (yield* Effect.promise(() => held.next())).continue();
        yield* tab.settle();
        yield* tab.close();

        if (meanwhile.startsWith("the agent"))
          server.append({
            kind: "reply",
            author: "agent",
            agent: "Claude",
            parent: id,
            text: "Do you want these deleted?",
          });
        else if (!goes) server.append({ kind: "resolve", thread: id });

        const reopened = yield* openTab(server);
        yield* reopened.settle();
        const replies = server.events
          .filter(({ kind, author }) => kind === "reply" && author === "user")
          .map(({ text }) => text);
        assert.deepEqual(replies, goes ? [FIRST, SECOND] : []);
        assert.equal(
          reopened.draft(ctx)?.text,
          goes ? undefined : `${FIRST}\n\n${SECOND}`,
        );
        assert.deepEqual(
          reopened.errors().map(({ message }) => message),
          goes ? [] : [NOT_SENT],
        );
        assert.equal(
          Boolean(reopened.threads()[0].resolved),
          meanwhile.includes("resolved"),
        );
      }),
  );

for (const become of ["rewrites and sends", "discards"])
  effectTest(`another device ${become} the words of an unsent comment`, () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: NOTED_HTML });
      const tab = yield* openTab(server);
      saveDraft(PAGE_DRAFT, FIRST);
      yield* tab.settle();
      tab.refuse("/api/event");
      tab.sendComment(PAGE_DRAFT);
      yield* tab.settle();
      yield* tab.close();
      const kept = { ...localStorage };

      clearBrowserStorage();
      const other = yield* openTab(server);
      assert.equal(other.draft(PAGE_DRAFT)?.text, FIRST);
      if (become === "discards") discardDraft(PAGE_DRAFT);
      else {
        // Each letter is a generation of its own.
        for (const text of ["Use", "Use this"]) {
          saveDraft(PAGE_DRAFT, text);
          yield* other.settle();
        }
        saveDraft(PAGE_DRAFT, SECOND);
        other.sendComment(PAGE_DRAFT);
      }
      yield* other.settle();
      yield* other.close();
      Object.assign(localStorage, kept);

      let held;
      const reopened = yield* openTab(server, {
        beforeStart: (http) => (held = http.hold("/api/draft")),
      });
      yield* reopened.settle();
      held.release();
      yield* reopened.settle();
      assert.deepEqual(commentsOf(server), become === "discards" ? [] : [SECOND]);
      assert.equal(reopened.draft(PAGE_DRAFT), null);
      assert.equal(unsentActEntries().length, 0);
    }),
  );

effectTest("an unsent comment goes beside words another device joined to it", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: NOTED_HTML });
    const tab = yield* openTab(server);
    tab.refuse("/api/event");
    const sent = tab.hold("/api/draft");
    saveDraft(PAGE_DRAFT, FIRST);
    tab.sendComment(PAGE_DRAFT);
    sent.release();
    yield* tab.settle();
    yield* tab.close();
    const kept = { ...localStorage };
    const onServer = server.readDrafts();

    // It had yet to hear of the comment as its user began words of their own.
    clearBrowserStorage();
    server.replaceDraftsStore();
    let writes;
    const other = yield* openTab(server, {
      beforeStart: (http) => (writes = http.hold("/api/draft")),
    });
    saveDraft(PAGE_DRAFT, SECOND);
    yield* other.settle();
    const { version: _, ...record } = onServer.drafts[PAGE_DRAFT];
    server.writeDraft({ context: PAGE_DRAFT, expect: [], record });
    writes.release();
    yield* other.settle();
    assert.equal(other.draft(PAGE_DRAFT)?.text, `${FIRST}\n\n${SECOND}`);
    yield* other.close();
    Object.assign(localStorage, kept);

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.deepEqual(commentsOf(server), [FIRST]);
    assert.equal(reopened.draft(PAGE_DRAFT)?.text, SECOND);
  }),
);

effectTest("rewrites of one message go in order, a deletion included", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: NOTED_HTML });
    const { id } = server.append({ kind: "comment", text: "As sent." });
    const tab = yield* openTab(server);
    tab.setOffline(true);
    const ctx = rewriteContext(id);
    let base = id;
    for (const text of [FIRST, SECOND, ""]) {
      saveDraft(ctx, text);
      tab.sendEdit(id, { base });
      base = tab.unresolved().at(-1).localId;
    }
    yield* tab.settle();
    yield* tab.close();

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.deepEqual(
      server.events.filter(({ kind }) => kind === "edit").map(({ text }) => text),
      [FIRST, SECOND, ""],
    );
    assert.deepEqual(reopened.errors(), []);
  }),
);

effectTest("an edit another device went over comes back with the log's refusal", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: NOTED_HTML });
    const { id } = server.append({ kind: "comment", text: "As sent." });
    const tab = yield* openTab(server);
    tab.setOffline(true);
    saveDraft(rewriteContext(id), FIRST);
    tab.sendEdit(id, { base: id });
    yield* tab.settle();
    yield* tab.close();
    server.append({ kind: "edit", message: id, text: SECOND, base: id });

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.equal(server.events.filter(({ kind }) => kind === "edit").length, 1);
    assert.equal(reopened.draft(rewriteContext(id))?.text, FIRST);
    assert.match(reopened.errors()[0].message, /^Edit not saved/);
  }),
);

effectTest("a message sent again after it came back is kept again", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: NOTED_HTML });
    const { id } = server.append({ kind: "comment", text: "Which one?" });
    const ctx = replyContext(id);
    let tab = yield* openTab(server);
    tab.setOffline(true);
    saveDraft(ctx, FIRST);
    tab.sendReply(id);
    yield* tab.settle();
    yield* tab.close();
    server.append({
      kind: "reply",
      author: "agent",
      agent: "Claude",
      parent: id,
      text: "?",
    });

    tab = yield* openTab(server);
    yield* tab.settle();
    assert.equal(tab.draft(ctx)?.text, FIRST);
    tab.setOffline(true);
    tab.sendReply(id);
    yield* tab.settle();
    yield* tab.close();

    tab = yield* openTab(server);
    yield* tab.settle();
    assert.equal(server.events.at(-1).text, FIRST);
    assert.equal(tab.draft(ctx), null);
  }),
);

effectTest("a comment goes though its tab, then the next, ended before an answer", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: NOTED_HTML });
    const tab = yield* openTab(server);
    tab.hold("/api/event");
    saveDraft(PAGE_DRAFT, FIRST);
    tab.sendComment(PAGE_DRAFT);
    yield* tab.advance(1000);
    yield* tab.close();

    const next = yield* openTab(server, {
      beforeStart: (http) => http.hold("/api/event"),
    });
    yield* next.advance(1000);
    yield* next.close();

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.deepEqual(commentsOf(server), [FIRST]);
  }),
);

effectTest("words begun under an unsent comment stay under it as it goes", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: NOTED_HTML });
    const tab = yield* openTab(server);
    tab.setOffline(true);
    const ctx = passageCtx();
    saveDraft(ctx, FIRST, passagePayload());
    const sent = tab.sendComment(ctx, { anchor: passageAnchor() });
    assert.ok(sent);
    const rCtx = replyContext(sent.attempt);
    saveDraft(rCtx, SECOND);
    yield* tab.settle();
    assert.equal(unsentKeys().length, 2);
    yield* tab.close({ pagehide: true });

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.equal(unsentKeys().length, 0);
    assert.equal(reopened.draft(ctx), null);
    assert.deepEqual(commentsOf(server), [FIRST]);
    assert.equal(reopened.draft(rCtx)?.text, SECOND);
  }),
);

for (const last of [FIRST, SECOND]) {
  const typed = last === SECOND ? "typed as the page hides" : "saved before";
  effectTest(
    `words ${typed} outlive a background drop when server loses drafts.json`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: NOTED_HTML });
        const tab = yield* openTab(server);
        saveDraft(PAGE_DRAFT, FIRST);
        yield* tab.settle();
        assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, FIRST);

        if (last !== FIRST) saveDraft(PAGE_DRAFT, last);
        tab.setHidden(true);
        yield* tab.settle();
        assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, last);
        // Tab killed in background without pagehide; server starts fresh drafts store.
        yield* tab.close({ pagehide: false, hidden: false });
        server.replaceDraftsStore({ broadcast: false });

        const reopened = yield* openTab(server);
        yield* reopened.settle();
        assert.equal(reopened.draft(PAGE_DRAFT)?.text, last);
        assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, last);
        assert.equal(unsentKeys().length, 0);
      }),
  );
}

effectTest("words stay kept across a published page that hears of no drafts", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: NOTED_HTML });
    const tab = yield* openTab(server);
    saveDraft(PAGE_DRAFT, FIRST);
    yield* tab.settle();
    yield* tab.close({ pagehide: true });
    server.replaceDraftsStore({ broadcast: false });

    // Published page served without <script id="lf-drafts"> and with /api/** blocked.
    const published = yield* openTab(server, {
      initialDrafts: false,
      beforeStart: (http) => http.refuse("/api/**"),
    });
    yield* published.settle();
    assert.equal(published.draft(PAGE_DRAFT)?.text, FIRST);
    assert.equal(unsentKeys().length, 1);
    yield* published.close({ pagehide: false, hidden: false });

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.equal(server.readDrafts().drafts[PAGE_DRAFT]?.text, FIRST);
    assert.equal(unsentKeys().length, 0);
  }),
);

effectTest("ordinary online session writes zero lf-unsent entries", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    let keptWrites = 0;
    const storageProto = Object.getPrototypeOf(localStorage);
    const origSetItem = storageProto.setItem;
    storageProto.setItem = function (k, v) {
      if (String(k).includes("lf-unsent:")) keptWrites += 1;
      return origSetItem.call(this, k, v);
    };
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        storageProto.setItem = origSetItem;
      }),
    );

    const server = createPageServer({ html: NOTED_HTML });
    const tab = yield* openTab(server);
    const ctx = passageCtx();
    saveDraft(
      ctx,
      "Fifty characters typed one after another, no less.",
      passagePayload(),
    );
    tab.sendComment(ctx, { anchor: passageAnchor() });
    yield* tab.settle();
    saveDraft(PAGE_DRAFT, SECOND);
    yield* tab.settle();
    assert.deepEqual(unsentKeys(), []);
    assert.equal(keptWrites, 0);
    yield* tab.close();

    const reloaded = yield* openTab(server);
    yield* reloaded.settle();
    assert.equal(reloaded.draft(PAGE_DRAFT)?.text, SECOND);
    assert.deepEqual(unsentKeys(), []);
    reloaded.sendComment(PAGE_DRAFT);
    yield* reloaded.settle();
    assert.equal(reloaded.draft(PAGE_DRAFT), null);
    assert.deepEqual(unsentKeys(), []);
    assert.deepEqual(commentsOf(server).sort(), [
      "Fifty characters typed one after another, no less.",
      SECOND,
    ]);
  }),
);

// ---------- lf-unsent-act:* (unsent acts & quiet-act replay) ----------

effectTest("pick that arrives after its page reloads leaves no line", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: TRIP_HTML });
    const tab = yield* openTab(server);
    const heldEvent = tab.hold("/api/event");
    pickOption(tab, "where", "north", "North");
    const req = yield* Effect.promise(() => heldEvent.next());
    yield* tab.settle();
    assert.equal(unsentActEntries().length, 1);
    yield* tab.close();

    const reloaded = yield* openTab(server);
    yield* reloaded.settle();
    assert.ok(stayingMessages().includes("Not sent: North"));

    // Late arrival of the exact event clears both the error and localStorage entry.
    server.admit(req.body);
    yield* reloaded.settle();
    assert.deepEqual(reloaded.widgetState("where").choose?.value, ["north"]);
    assert.equal(stayingMessages(), "");
    assert.equal(unsentActEntries().length, 0);
  }),
);

effectTest("picks left unsent in two tabs are both named", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: TRIP_HTML });
    const tab1 = yield* openTab(server);
    tab1.setOffline(true);
    pickOption(tab1, "where", "north", "North");
    yield* tab1.settle();
    yield* tab1.close();

    const tab2 = yield* openTab(server, {
      beforeStart: (http) => http.refuse("/api/event"),
    });
    tab2.setOffline(true);
    pickOption(tab2, "when", "june", "June");
    yield* tab2.settle();
    assert.equal(unsentActEntries().length, 2);
    yield* tab2.close();

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    const msgs = readAtom(errorsAtom).map((e) => e.message);
    assert.ok(msgs.some((m) => m.includes("Not sent: June")));
    assert.ok(msgs.some((m) => m.includes("Not sent: North")));
  }),
);

effectTest("playground sent while server gone is named by its button", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: BADGES_HTML });
    const tab = yield* openTab(server);
    tab.setOffline(true);
    tab.act(
      "badges",
      "choose",
      { values: { tests: false } },
      { summary: "Tests: false" },
    );
    yield* tab.settle();
    assert.equal(unsentActEntries().length, 1);
    yield* tab.close();

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.ok(stayingMessages().includes("Not sent: Tests: false in “Which badges?”"));
    assert.deepEqual(actsOf(server), []);
  }),
);

effectTest("move left offline is made as the page opens again", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: BOARD_HTML });
    const tab = yield* openTab(server);
    tab.setOffline(true);
    tab.act(
      "board",
      "move",
      { unit: "heater", value: "done", rank: "0i" },
      { summary: "Moved to Done" },
    );
    yield* tab.settle();
    assert.equal(unsentActEntries().length, 1);
    yield* tab.close();

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.equal(reopened.widgetState("board").move?.units?.heater?.value, "done");
    assert.deepEqual(actsOf(server), ["move"]);
    assert.equal(stayingMessages(), "");
    assert.equal(unsentActEntries().length, 0);
  }),
);

effectTest("pick left with a page comment is named over its words", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: TRIP_HTML });
    const tab = yield* openTab(server);
    tab.setOffline(true);
    pickOption(tab, "where", "north", "North");
    saveDraft(PAGE_DRAFT, FIRST);
    yield* tab.settle();
    yield* tab.close({ pagehide: true });

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.ok(stayingMessages().includes("Not sent: North in “Where?”"));
    assert.equal(reopened.draft(PAGE_DRAFT)?.text, FIRST);

    // Clicking Show passes the staying error into the Errors list and shows the widget.
    const err = stayingError(readAtom);
    assert.ok(err?.press?.run);
    err.press.run();
    yield* reopened.settle();
    assert.equal(stayingMessages(), "");
    assert.ok(
      reopened.errors().some((e) => e.passed && e.message.includes("Not sent: North")),
    );
    assert.equal(reopened.travel.shownElements[0]?.place?.id, "where");

    reopened.sendComment(PAGE_DRAFT);
    yield* reopened.settle();
    assert.deepEqual(commentsOf(server), [FIRST]);

    pickOption(reopened, "where", "north", "North");
    yield* reopened.settle();
    assert.equal(
      reopened.errors().some((e) => e.message.includes("Not sent: North")),
      false,
    );
  }),
);

effectTest("page revision meanwhile still leaves unsent pick named", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: TRIP_HTML });
    server.append({ kind: "seen", revision: 1 });
    const tab = yield* openTab(server);
    tab.setOffline(true);
    pickOption(tab, "where", "north", "North");
    yield* tab.settle();
    yield* tab.close();

    server.publish(2, TRIP_HTML.replace("<h1>Trip</h1>", "<h1>Trips</h1>"), {
      text: "renamed",
    });
    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.ok(stayingMessages().includes("Not sent: North"));
  }),
);

effectTest("multiple unsent acts exclude undone and admitted ones", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: TRIP_HTML });
    const tab = yield* openTab(server);
    tab.setOffline(true);
    pickOption(tab, "when", "june", "June");
    yield* tab.settle();
    yield* tab.undoLast();
    yield* tab.settle();
    pickOption(tab, "where", "south", "South");
    pickOption(tab, "when", "july", "July");
    pickOption(tab, "how", "train", "Train");
    yield* tab.settle();
    const acts = unsentActEntries();
    const south = acts.find((a) => a.words.includes("South"));
    assert.ok(south);
    yield* tab.close();

    // South arrives independently before reopen.
    server.admit({
      kind: "action",
      revision: 1,
      widget: "where",
      verb: "choose",
      detail: { value: ["south"] },
      attempt: south.attempt,
    });

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.deepEqual(reopened.widgetState("where").choose?.value, ["south"]);
    assert.ok(stayingMessages().includes("Not sent: Train in “How?”"));
    assert.equal(
      reopened.errors().some((e) => e.message.includes("June")),
      false,
    );

    pickOption(reopened, "how", "train", "Train");
    yield* reopened.settle();
    assert.ok(stayingMessages().includes("Not sent: July in “When?”"));
    assert.deepEqual(
      reopened.errors().map((e) => e.message),
      ["Not sent: July in “When?”"],
    );
  }),
);

for (const late of [false, true]) {
  effectTest(`passive visitor first pick (${late ? "late" : "landed"})`, () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({
        html: TRIP_HTML,
        passive: true,
        release: "r",
      });
      const tab = yield* openTab(server);
      assert.equal(tab.services.serverClient.sessionIsActive(), false);
      const heldEvent = tab.hold("/api/event");
      pickOption(tab, "where", "north", "North");
      const req = yield* Effect.promise(() => heldEvent.next());
      req.fail("refused");
      yield* tab.settle();
      assert.equal(server.sessionMode, "passive");
      yield* tab.close();

      if (!late) server.admit(req.body);

      const reloaded = yield* openTab(server);
      yield* reloaded.settle();
      if (late) {
        assert.ok(stayingMessages().includes("Not sent: North"));
        server.admit(req.body);
        yield* reloaded.settle();
      }
      assert.deepEqual(reloaded.widgetState("where").choose?.value, ["north"]);
      assert.equal(stayingMessages(), "");
      assert.equal(unsentActEntries().length, 0);
      assert.deepEqual(actsOf(server), ["choose"]);
    }),
  );
}

// ---------- Form quiet-act changes left without signal ----------

effectTest("a tab that reloads by itself sends each form change once", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: PACKING_HTML });
    const tab = yield* openTab(server);
    tab.setOffline(true);
    tuneForm(tab, { s14: SHORT }, { inputs: { s14: SHORT } });
    yield* tab.settle();
    tuneForm(tab, { s14: SHORT, o15: "Ready" }, { inputs: { s14: SHORT } });
    yield* tab.settle();
    assert.equal(unsentActEntries().length, 1);
    yield* tab.close();

    const r1 = yield* openTab(server);
    yield* r1.settle();
    assert.deepEqual(r1.widgetState("packing").tune?.detail?.values, {
      s14: SHORT,
      o15: "Ready",
    });
    assert.equal(unsentActEntries().length, 0);
    assert.equal(stayingMessages(), "");
    const sent = formValuesOf(server);
    assert.deepEqual(sent, [{ s14: SHORT, o15: "Ready" }]);
    yield* r1.close();

    const r2 = yield* openTab(server);
    yield* r2.settle();
    assert.deepEqual(formValuesOf(server), sent);
  }),
);

for (const undone of [false, true]) {
  effectTest(
    `a form change the server took, its answer lost, ${undone ? "stays undone from another device" : "goes in once"}`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: PACKING_HTML });
        const tab = yield* openTab(server);
        const heldEvent = tab.hold("/api/event");
        tuneForm(tab, { s14: SHORT }, { inputs: { s14: SHORT } });
        const req = yield* Effect.promise(() => heldEvent.next());
        req.continueWithoutAnswer();
        yield* tab.settle();
        assert.equal(unsentActEntries().length, 1);
        yield* tab.close();

        if (undone) {
          const peer = server.peer();
          const takenId = server.events.find((e) => e.kind === "action").id;
          peer.undo(takenId);
        }

        const reopened = yield* openTab(server);
        yield* reopened.settle();
        assert.equal(unsentActEntries().length, 0);
        assert.equal(stayingMessages(), "");
        assert.deepEqual(
          reopened.widgetState("packing").tune?.detail?.values ?? {},
          undone ? {} : { s14: SHORT },
        );
        assert.deepEqual(
          formValuesOf(server),
          undone ? [{ s14: SHORT }, "undo"] : [{ s14: SHORT }],
        );
      }),
  );
}

for (const from of ["another device", "another tab"]) {
  effectTest(
    `a later form change from ${from} stands, and the words lost are named`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: PACKING_HTML });
        const tab = yield* openTab(server);
        tab.setOffline(true);
        tuneForm(tab, { s14: SHORT }, { inputs: { s14: SHORT } });
        yield* tab.settle();
        assert.equal(unsentActEntries().length, 1);
        yield* tab.close();

        const otherBrowserId =
          from === "another tab" ? newAttempt().slice(0, 32) : "f".repeat(32);
        const other = server.peer(otherBrowserId);
        const [status] = other.action(
          "packing",
          "tune",
          { values: { s15: "Tape" } },
          { revision: 1 },
        );
        assert.equal(status, 200);

        const reopened = yield* openTab(server);
        yield* reopened.settle();
        assert.ok(stayingMessages().includes(NAMED_SHORT));
        assert.deepEqual(reopened.widgetState("packing").tune?.detail?.values, {
          s15: "Tape",
        });
        assert.deepEqual(formValuesOf(server), [{ s15: "Tape" }]);

        // Reloading still names the lost words until the user types them again.
        yield* reopened.close();
        const r2 = yield* openTab(server);
        yield* r2.settle();
        assert.ok(stayingMessages().includes(NAMED_SHORT));

        tuneForm(r2, { s14: "2 short", s15: "Tape" }, { inputs: { s14: "2 short" } });
        yield* r2.settle();
        assert.ok(stayingMessages().includes(NAMED_SHORT));

        tuneForm(r2, { s14: SHORT, s15: "Tape" }, { inputs: { s14: SHORT } });
        yield* r2.settle();
        assert.equal(stayingMessages(), "");
        assert.equal(unsentActEntries().length, 0);
      }),
  );
}

effectTest("a form change that arrives as the page puts one back stands", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: PACKING_HTML });
    const tab = yield* openTab(server);
    tab.setOffline(true);
    tuneForm(tab, { s14: SHORT }, { inputs: { s14: SHORT } });
    yield* tab.settle();
    yield* tab.close();

    // Another device writes while replay POST is in flight -> server refuses replay.
    let eventHold;
    const reopened = yield* openTab(server, {
      beforeStart: (http) => {
        eventHold = http.hold("/api/event");
      },
    });
    const replayReq = yield* Effect.promise(() => eventHold.next());
    const [peerStatus] = server
      .peer("d".repeat(32))
      .action("packing", "tune", { values: { s15: "Tape" } }, { revision: 1 });
    assert.equal(peerStatus, 200);
    replayReq.continue();
    eventHold.release();
    yield* reopened.settle();

    assert.ok(stayingMessages().includes(NAMED_SHORT));
    assert.deepEqual(formValuesOf(server), [{ s15: "Tape" }]);
    assert.equal(unsentActEntries().length, 1);
  }),
);

for (const dropped of ["one", "both"]) {
  effectTest(
    `of two tabs without a signal, ${dropped} closed, the later form change stands`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: PACKING_HTML });
        const one = yield* openTab(server);
        one.setOffline(true);
        tuneForm(one, { s14: SHORT }, { inputs: { s14: SHORT } });
        yield* one.settle();
        yield* one.close();

        // Second tab makes a later offline change in the same browser.
        const two = yield* openTab(server, {
          beforeStart: (http) => http.setOffline(true),
        });
        tuneForm(two, { s15: "Tape" }, { inputs: { s15: "Tape" } });
        yield* two.settle();
        if (dropped === "one") {
          two.setOffline(false);
          yield* two.advance(2500);
          assert.deepEqual(formValuesOf(server), [{ s15: "Tape" }]);
        }
        yield* two.close();

        const reopened = yield* openTab(server);
        yield* reopened.settle();
        assert.ok(stayingMessages().includes(NAMED_SHORT));
        assert.deepEqual(reopened.widgetState("packing").tune?.detail?.values, {
          s15: "Tape",
        });
        assert.deepEqual(formValuesOf(server), [{ s15: "Tape" }]);
      }),
  );
}

for (const [how, nextHtml, stands] of [
  ["elsewhere on the page", packingHtml(ORDERS, "<p>Van at four.</p>"), true],
  ["without the field", packingHtml(order(14, "") + order(15)), false],
  ["with another form", packingHtml(ORDERS + order(16)), false],
]) {
  effectTest(
    `a version changed ${how} ${stands ? "takes the change" : "names it"}`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: PACKING_HTML });
        const tab = yield* openTab(server);
        tab.setOffline(true);
        tuneForm(tab, { s14: SHORT }, { inputs: { s14: SHORT } });
        yield* tab.settle();
        yield* tab.close();

        server.publish(2, nextHtml, { text: "changed" });
        const reopened = yield* openTab(server);
        yield* reopened.settle();
        if (stands) {
          assert.deepEqual(reopened.widgetState("packing").tune?.detail?.values, {
            s14: SHORT,
          });
          assert.equal(stayingMessages(), "");
          assert.equal(unsentActEntries().length, 0);
        } else {
          assert.ok(stayingMessages().includes(NAMED_SHORT));
        }
        assert.deepEqual(formValuesOf(server), stands ? [{ s14: SHORT }] : []);
      }),
  );
}

effectTest("an undo of a setting is named, and the setting stands", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: PACKING_HTML });
    const tab = yield* openTab(server);
    tuneForm(tab, { s14: SHORT }, { inputs: { s14: SHORT } });
    yield* tab.settle();
    assert.deepEqual(formValuesOf(server), [{ s14: SHORT }]);

    tab.setOffline(true);
    yield* tab.undoLast();
    yield* tab.settle();
    assert.equal(unsentActEntries().length, 1);
    assert.ok(unsentActEntries()[0].undoes);
    yield* tab.close();

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.ok(stayingMessages().includes("Undo failed: Changed “Packing”"));
    assert.deepEqual(reopened.widgetState("packing").tune?.detail?.values, {
      s14: SHORT,
    });
    assert.deepEqual(formValuesOf(server), [{ s14: SHORT }]);
  }),
);

effectTest("a form sent goes back in unsent, and its sending is named", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({
      html: packingHtml(`${ORDERS}<button>Send orders</button>`),
    });
    const tab = yield* openTab(server);
    tab.setOffline(true);
    tuneForm(tab, { s14: SHORT }, { inputs: { s14: SHORT } });
    tab.act(
      "packing",
      "choose",
      { values: { o14: "Packing", s14: SHORT, o15: "Packing", s15: "" } },
      { summary: `O14: Packing, s14: ${SHORT}` },
    );
    yield* tab.settle();
    yield* tab.close();

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.deepEqual(reopened.widgetState("packing").tune?.detail?.values, {
      s14: SHORT,
    });
    assert.ok(stayingMessages().includes(`Not sent: O14: Packing, s14: ${SHORT}`));
    assert.deepEqual(actsOf(server), ["tune"]);
  }),
);

for (const [reaches, blocked] of [
  ["nothing", "/api/**"],
  ["all but its sends", "/api/event"],
]) {
  effectTest(
    `a page opened again while ${reaches} gets through puts the form change back later`,
    () =>
      Effect.gen(function* () {
        clearBrowserStorage();
        const server = createPageServer({ html: PACKING_HTML });
        const tab = yield* openTab(server);
        tab.setOffline(true);
        tuneForm(tab, { s14: SHORT }, { inputs: { s14: SHORT } });
        yield* tab.settle();
        yield* tab.close();

        const between = yield* openTab(server, {
          beforeStart: (http) => http.refuse(blocked),
        });
        yield* between.settle();
        assert.equal(unsentActEntries().length, 1);
        yield* between.close();
        assert.deepEqual(formValuesOf(server), []);

        const reopened = yield* openTab(server);
        yield* reopened.settle();
        assert.deepEqual(reopened.widgetState("packing").tune?.detail?.values, {
          s14: SHORT,
        });
        assert.equal(stayingMessages(), "");
        assert.equal(unsentActEntries().length, 0);
        assert.deepEqual(formValuesOf(server), [{ s14: SHORT }]);
      }),
  );
}

// ---------- Unsent thread acts (`threadPlace` distinctions) ----------

effectTest("two messages given the same reaction are each named", () =>
  Effect.gen(function* () {
    clearBrowserStorage();
    const server = createPageServer({ html: TRIP_HTML });
    const boat = server.append({
      kind: "comment",
      text: "Is nine right?",
      anchor: { element: "boat" },
    }).id;
    const nine = server.append({
      kind: "reply",
      author: "agent",
      agent: "Agent",
      parent: boat,
      text: "Nine, from the pier.",
    }).id;
    const train = server.append({
      kind: "comment",
      text: "Is ten right?",
      anchor: { element: "train-p" },
    }).id;
    const ten = server.append({
      kind: "reply",
      author: "agent",
      agent: "Agent",
      parent: train,
      text: "Ten, from platform two.",
    }).id;

    const tab = yield* openTab(server);
    tab.refuse("/api/event");
    tab.threadActions.setReaction(boat, nine, "👍", true);
    tab.threadActions.setReaction(train, ten, "👍", true);
    yield* tab.settle();
    assert.equal(unsentActEntries().length, 2);
    yield* tab.close();

    const reopened = yield* openTab(server);
    yield* reopened.settle();
    assert.equal(reopened.errors().length, 2);
    assert.ok(reopened.errors().every((e) => e.message.includes("👍 reaction")));
  }),
);

effectTest(
  "two threads that open with the same words are each named when their resolves are lost",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: TRIP_HTML });
      const r1 = server.append({
        kind: "comment",
        text: "Is this still right?",
        anchor: { element: "boat" },
      }).id;
      const r2 = server.append({
        kind: "comment",
        text: "Is this still right?",
        anchor: { element: "train-p" },
      }).id;

      const tab = yield* openTab(server);
      tab.refuse("/api/event");
      tab.threadActions.setResolved(r1, true);
      tab.threadActions.setResolved(r2, true);
      yield* tab.settle();
      assert.equal(unsentActEntries().length, 2);
      yield* tab.close();

      const reopened = yield* openTab(server);
      yield* reopened.settle();
      assert.equal(reopened.errors().length, 2);
      assert.ok(
        reopened.errors().every((e) => e.message.includes("Not sent: Resolved")),
      );
    }),
);

effectTest(
  "a thread resolved then reopened without a signal is named by the reopen alone",
  () =>
    Effect.gen(function* () {
      clearBrowserStorage();
      const server = createPageServer({ html: TRIP_HTML });
      const root = server.append({
        kind: "comment",
        text: "Is nine right?",
        anchor: { element: "boat" },
      }).id;

      const tab = yield* openTab(server);
      tab.refuse("/api/event");
      tab.threadActions.setResolved(root, true);
      yield* tab.settle();
      tab.threadActions.setResolved(root, false);
      yield* tab.settle();
      assert.equal(unsentActEntries().length, 1);
      yield* tab.close();

      const reopened = yield* openTab(server);
      yield* reopened.settle();
      assert.equal(reopened.errors().length, 1);
      assert.match(reopened.errors()[0].message, /Not sent: Reopened/);
    }),
);
