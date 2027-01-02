/* Words this document holds that the page's server never took, met by another tab's
   or device's generation of their draft there (`adopt`, runtime/records/drafts.js). The server
   below answers each draft write as `server/serving/drafts.ts` does: it takes the write
   only over a generation the write names or over none, and answers with what it holds. */
import assert from "node:assert/strict";
import test, { after } from "node:test";
import * as TestClock from "effect/testing/TestClock";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);

/** @type {Map<string, {attempt: string, text: string, parts?: {attempt: string, start: number, end: number}[], payload?: object, version: number}>} */
const server = new Map();
let version = 0;
// Answers the test holds back, released in the order the writes went out.
/** @type {(() => void)[] | null} */
let held = null;
// Whether draft writes fail as they do while the server is out of reach.
let unreachable = false;
// Each draft write's request, settled or not, for a test that reads what follows it.
/** @type {Promise<unknown>[]} */
const draftWrites = [];
// What the last draft write told the server.
/** @type {any} */
let lastWrite = null;
// A canonical page also posts diagnostic interactions, which the server takes.
globalThis.fetch = (url, init) => {
  const answer = answerFetch(url, init);
  if (String(url).endsWith("/api/draft")) draftWrites.push(answer);
  return answer;
};
/** @param {RequestInfo | URL} url @param {RequestInit} [init] */
const answerFetch = async (url, init) => {
  if (String(url).endsWith("/api/drafts"))
    return Response.json({
      store: "store",
      version,
      drafts: Object.fromEntries(server),
    });
  if (!String(url).endsWith("/api/draft")) return new Response(null, { status: 204 });
  if (unreachable) throw new TypeError("Failed to fetch");
  const { context, expect, record } = (lastWrite = JSON.parse(String(init?.body)));
  const current = server.get(context) ?? null;
  const written = current === null || expect.includes(current.attempt);
  if (written) {
    version += 1;
    if (record.settled) server.delete(context);
    else server.set(context, { ...record, version });
  }
  const answer = {
    written,
    store: "store",
    version,
    record: server.get(context) ?? null,
  };
  if (held) await new Promise((resolve) => held?.push(() => resolve(undefined)));
  return Response.json(answer);
};
import { servedState } from "../served.mjs";

const { Effect, Layer } = await import("/vendor/effect-ui.js");
const { openLayer } = await import("./open-layer.mjs");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { coreServicesLayer } = await import("/runtime/document-root.js");
const {
  Drafts,
  PAGE_DRAFT,
  clearDraft,
  currentWritingPlace,
  draftHasContent,
  draftsWaiting,
  holdReply,
  isSavedPageDraft,
  keepWritingPlace,
  latestSavedPageDraft,
  loadDraft,
  anchoredCommentBoxCtx,
  anchoredCommentBoxPayload,
  isAnchoredCommentBoxDraft,
  draftAtom,
  draftsAtom,
  hasWritingPlaceAtom,
  saveDraft,
  savedWritingSelection,
} = await import("/runtime/records/drafts.js");
const clockedServices = coreServicesLayer.pipe(Layer.provideMerge(TestClock.layer()));
let services = openLayer(clockedServices);
/** Passes the second between the saves of words being typed. */
const passSaveGap = () =>
  Effect.runPromise(Effect.provide(TestClock.adjust(1000), services.context));
after(() => services.close());
const { usePageInputs } = await import("./page-inputs.mjs");
usePageInputs();
const { applicationState } = await import("/runtime/state/semantic-state.js");
const { errorsAtom } = await import("/runtime/transport/errors.js");
const { PAGE_SCOPE } = await import("/runtime/state/storage.js");
const { readAtom } = await import("/runtime/base/state-atom.js");
const {
  captureDraftEditing,
  closeDraft,
  registerDraftEditor,
  registerDraftHost,
  rememberWriting,
  standsAtDraft,
} = await import("/runtime/records/draft-editors.js");
const subscribeDraft = (
  /** @type {string} */ ctx,
  /** @type {(value: string | null, payload: unknown, ahead: string | undefined) => void} */ onChange,
) =>
  documentRuntime.registry.subscribe(draftAtom(ctx), (next) =>
    onChange(
      next && !next.sending ? next.text : null,
      next && !next.sending ? next.payload : undefined,
      next && !next.sending ? next.ahead : undefined,
    ),
  );
const { giveBackWords, keepRefusedWords, sendDraft, sendMessage, settleSent } =
  await import("/runtime/records/draft-delivery.js");
const { acts } = await import("./acts.mjs");
const { makeWritingResume, parkPageDraft } =
  await import("/runtime/records/draft-resume.js");
const makeResume = (answers) =>
  Effect.runSync(
    makeWritingResume.pipe(
      Effect.provide(
        Layer.merge(acts(answers), Layer.succeedContext(services.context)),
      ),
    ),
  );

/** Sends the draft at `ctx`, for the test to answer as Delivery does: its words settled or
 * given back, then its sender told (host/delivery.js, `answer`).
 * @param {string} ctx @param {boolean} [apart] */
const sends = (ctx, apart) => {
  /** @type {PromiseWithResolvers<true | null>} */
  const { promise, resolve } = Promise.withResolvers();
  let attempt = "";
  const sending = sendDraft(
    ctx,
    () => true,
    (sent) => {
      attempt = sent;
      return promise;
    },
    { apart },
  );
  return {
    accept: () => {
      settleSent(attempt);
      resolve(true);
      return sending;
    },
    refuse: () => {
      keepRefusedWords([attempt]);
      resolve(null);
      return sending;
    },
  };
};
/** Another tab's or device's generation of the draft at `ctx`, written to the server
 * behind this document. @param {string} ctx @param {string} text @param {object} [payload] */
const writtenElsewhere = (ctx, text, payload) => {
  version += 1;
  server.set(ctx, { attempt: `elsewhere-${ctx}`, text, payload, version });
};
/** Waits until every draft write has settled and the document has heard each answer
 * or failure: the handlers run in the request's own microtasks, so a timer turn after
 * the last request settles follows them, and a write an answer or the gap between saves
 * sends next joins the wait. */
const writesSettled = async () => {
  for (let seen = -1; seen !== draftWrites.length;) {
    seen = draftWrites.length;
    await Promise.allSettled(draftWrites);
    await new Promise((resolve) => setTimeout(resolve));
    await passSaveGap();
    await new Promise((resolve) => setTimeout(resolve));
  }
};
const leave = () =>
  window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
/** The words and payload every view of the draft at `ctx` was last told of, once the
 * writes made from here on have been answered.
 * @param {string} ctx @returns {Promise<{value: string | null, payload: unknown} | null>} */
const told = async (ctx) => {
  /** @type {{value: string | null, payload: unknown} | null} */
  let last = null;
  const off = subscribeDraft(ctx, (value, payload) => (last = { value, payload }));
  await writesSettled();
  off();
  return last;
};

test("two copies that meet both stand, whatever letters they share", async () => {
  for (const [ctx, theirs, mine, both] of [
    ["within", "I don't know yet.", "no", "I don't know yet.\n\nno"],
    ["start", "No", "Not now, ask Sam.", "No\n\nNot now, ask Sam."],
    ["same", "Fit the bracket.", "Fit the bracket. ", "Fit the bracket. "],
    ["blank", "Fit the bracket.", " ", "Fit the bracket."],
  ]) {
    writtenElsewhere(`reply:${ctx}`, theirs);
    const joined = told(`reply:${ctx}`);
    saveDraft(`reply:${ctx}`, mine);
    assert.equal((await joined)?.value, both, ctx);
    assert.equal(server.get(`reply:${ctx}`)?.text, both, ctx);
  }
});

/** The words of the draft at `ctx` that each generation put there, as the server holds
 * them. @param {string} ctx */
const partsOf = (ctx) => {
  const { text = "", parts = [] } = server.get(ctx) ?? {};
  return Object.fromEntries(
    parts.map(({ attempt, start, end }) => [attempt, text.slice(start, end)]),
  );
};

test("a joined draft knows each copy's words through what is typed around them", async () => {
  const ctx = "reply:parts";
  const theirs = `elsewhere-${ctx}`;
  writtenElsewhere(ctx, "Fit the bracket.");
  saveDraft(ctx, "Run the cable.");
  const mine = loadDraft(ctx)?.attempt ?? "";
  await writesSettled();
  assert.deepEqual(partsOf(ctx), {
    [theirs]: "Fit the bracket.",
    [mine]: "Run the cable.",
  });

  // The first letter typed is the one that follows it.
  for (const typed of ["F", "", "Fir", "First: "])
    saveDraft(ctx, `${typed}Fit the bracket.\n\nRun the cable.`);
  saveDraft(ctx, "First: Fit the bracket. Twice.\n\nRun the cable.");
  await writesSettled();
  assert.deepEqual(partsOf(ctx), {
    [theirs]: "Fit the bracket.",
    [mine]: "Run the cable.",
  });

  // Words the user has changed are the draft's own.
  saveDraft(ctx, "First: Fit a bracket. Twice.\n\nRun the cable.");
  await writesSettled();
  assert.deepEqual(partsOf(ctx), { [mine]: "Run the cable." });

  // So are words written over the whole draft that end as the part did.
  saveDraft(ctx, "Then Run the cable.");
  await writesSettled();
  assert.deepEqual(partsOf(ctx), {});
});

test("a join takes in a generation's words once, and none that were written over", async () => {
  const ctx = "reply:over";
  saveDraft(ctx, "Fit the bracket.");
  await writesSettled();
  const start = loadDraft(ctx)?.attempt ?? "";
  // Another device joined those words to its own, as this one went on writing them.
  const text = "Fit the bracket.\n\nRun the cable.";
  const parts = [
    { attempt: start, start: 0, end: 16 },
    { attempt: "theirs", start: 18, end: 32 },
  ];
  version += 1;
  server.set(ctx, { attempt: "joined", text, parts, version });
  const joined = told(ctx);
  saveDraft(ctx, "Fit the bracket. Use M6.");
  assert.equal((await joined)?.value, "Run the cable.\n\nFit the bracket. Use M6.");

  // It then cleared what it knew of, while this one's next words were on their way.
  writtenElsewhere(ctx, "");
  const cleared = told(ctx);
  saveDraft(ctx, `${loadDraft(ctx)?.text} And tape.`);
  await cleared;
  assert.equal(
    server.get(ctx)?.text,
    "Run the cable.\n\nFit the bracket. Use M6. And tape.",
  );
});

const ink = {
  strokes: [
    [
      [0, 0],
      [10, 10],
    ],
  ],
  box: [100, 100],
  viewport: [800, 600],
  scheme: "light",
};
/** @param {typeof ink | null} drawing */
const comment = (drawing) =>
  anchoredCommentBoxPayload({
    anchor: { element: "prose" },
    revision: 1,
    suggest: false,
    about: null,
    drawing,
  });

test("words joined from both copies keep this document's payload, else the other's", async () => {
  await writesSettled();
  const before = draftWrites.length;
  const theirInk = comment({
    ...ink,
    strokes: [
      [
        [10, 0],
        [0, 10],
      ],
    ],
  });
  const myInk = comment(ink);
  writtenElsewhere("comment:mine", "Theirs.", theirInk);
  const mine = told("comment:mine");
  saveDraft("comment:mine", "Mine.", myInk);
  assert.deepEqual(await mine, {
    value: "Theirs.\n\nMine.",
    payload: myInk,
  });
  await writesSettled();
  assert.equal(
    draftWrites.length - before,
    2,
    "a conflict merge sends one rejected write and one merged write, not a duplicate third",
  );

  writtenElsewhere("comment:theirs", "Theirs.", theirInk);
  const theirs = told("comment:theirs");
  saveDraft("comment:theirs", "Mine.");
  assert.deepEqual(await theirs, {
    value: "Theirs.\n\nMine.",
    payload: theirInk,
  });
});

test("a widget's draft joined from two copies keeps what either says beside its words", async () => {
  const ctx = "widget:edit:letter";
  writtenElsewhere(ctx, "Theirs.", { base: "First.", tone: "theirs" });
  const joined = told(ctx);
  saveDraft(ctx, "Mine.", { length: "short", tone: "mine" });
  assert.deepEqual(await joined, {
    value: "Theirs.\n\nMine.",
    payload: { base: "First.", length: "short", tone: "mine" },
  });

  // The other copy holds the same words, but not what stands beside them.
  writtenElsewhere(`${ctx} held`, "Fit the bracket.", { over: "a" });
  const held = told(`${ctx} held`);
  saveDraft(`${ctx} held`, "Fit the bracket.", { over: "a", undone: "b" });
  const kept = {
    value: "Fit the bracket.",
    payload: { over: "a", undone: "b" },
  };
  assert.deepEqual(await held, kept);
  assert.deepEqual(server.get(`${ctx} held`)?.payload, kept.payload);

  // Words given back to a box the user has begun.
  saveDraft(`${ctx} back`, "Begun since.", { over: "b" });
  giveBackWords(`${ctx} back`, "Refused.", { over: "a", undone: "Refused." });
  assert.deepEqual(loadDraft(`${ctx} back`)?.payload, {
    over: "b",
    undone: "Refused.",
  });
  await writesSettled();
});

test("fields two devices changed at once each keep their newer words", async () => {
  for (const [ctx, saved] of [
    ["widget:file:editor both", {}],
    ["widget:file:editor put-away", { gone: "saved since" }],
  ]) {
    saveDraft(ctx, "", { phone: "a line", laptop: "one", ...saved });
    await writesSettled();
    // The laptop wrote on in its field, and put away one this document still holds.
    writtenElsewhere(ctx, "", { phone: "a line", laptop: "one two" });
    const joined = told(ctx);
    saveDraft(ctx, "", { phone: "a line more", laptop: "one", ...saved });
    const both = { phone: "a line more", laptop: "one two" };
    assert.deepEqual((await joined)?.payload, both, ctx);
    assert.deepEqual(server.get(ctx)?.payload, both, ctx);
  }
});

test("an ink edit and a text edit survive either write order, including removing ink", async () => {
  for (const [before, after] of [
    [null, ink],
    [ink, null],
  ]) {
    for (const localInk of [true, false]) {
      const ctx = `comment:${before ? "remove" : "draw"}-${localInk}`;
      if (before) {
        saveDraft(ctx, "", comment(before));
        await writesSettled();
      }
      writtenElsewhere(ctx, localInk ? "Note" : "", comment(localInk ? before : after));
      saveDraft(ctx, localInk ? "" : "Note", comment(localInk ? after : before));
      await writesSettled();
      const stored = server.get(ctx);
      assert.equal(stored?.text, "Note", ctx);
      assert.ok(isAnchoredCommentBoxDraft(stored?.payload));
      assert.deepEqual(stored.payload.drawing, after, ctx);
      assert.equal(loadDraft(ctx)?.attempt, stored?.attempt, ctx);
    }
  }
});

test("a different touch time alone doesn't rewrite a drawing", async () => {
  const ctx = "comment:touched";
  const payload = { ...comment(ink), touched: 1 };
  writtenElsewhere(ctx, "Same words.", payload);
  const same = told(ctx);
  saveDraft(ctx, "Same words.", { ...comment(ink), touched: 2 });
  assert.deepEqual(await same, { value: "Same words.", payload });
  assert.equal(server.get(ctx)?.attempt, "elsewhere-comment:touched");
});

test("words this document is sending give way to another tab's", async () => {
  writtenElsewhere("reply:sending", "Words another tab wrote.");
  held = [];
  saveDraft("reply:sending", "Words sent before their write was answered.");
  const { accept } = sends("reply:sending");
  const answered = told("reply:sending");
  const release = held;
  held = null;
  for (const answer of release) answer();
  assert.equal((await answered).value, "Words another tab wrote.");
  await accept();
  assert.equal(loadDraft("reply:sending")?.text, "Words another tab wrote.");
  assert.equal(server.get("reply:sending")?.text, "Words another tab wrote.");
});

test("a draft put away has the server refuse the words it went over, unless they're being sent", async () => {
  for (const isSent of [false, true]) {
    const ctx = `widget:choose:${isSent ? "sent" : "saved"}`;
    held = [];
    saveDraft(ctx, "By boat");
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(held.length, 1);
    const over = loadDraft(ctx)?.attempt;
    const sent = isSent && sends(ctx);
    // Words given back and put away again while the first write is out, as a pick over
    // an answer and its undo do.
    saveDraft(ctx, "By boat");
    clearDraft(ctx);
    const release = held;
    held = null;
    for (const answer of release) answer();
    await writesSettled();
    assert.equal(lastWrite.record.settled, true);
    assert.deepEqual(lastWrite.unanswered ?? [], isSent ? [] : [over]);
    if (sent) await sent.accept();
  }
});

test("a refused save comes back beside words that never held it, not over ones that did", async () => {
  for (const [ctx, saved, left] of /** @type {const} */ ([
    ["rewrite:apart", false, "Saved here.\n\nWritten elsewhere."],
    ["rewrite:over", true, "Written elsewhere."],
  ])) {
    if (!saved) held = [];
    saveDraft(ctx, "Saved here.");
    if (saved) await writesSettled();
    const { refuse } = sends(ctx);
    writtenElsewhere(ctx, "Written elsewhere.");
    const release = held ?? [];
    held = null;
    for (const answer of release) answer();
    services.get(Drafts).syncDrafts({ store: "store", version });
    await writesSettled();
    await refuse();
    assert.equal(loadDraft(ctx)?.text, left);
  }
});

test("refusing a sending message carries its queued or unsent rewrite into its own box", async () => {
  await writesSettled();
  const payload = { anchor: { element: "p1" } };

  // 1. Queued rewrite behind a refused message replaces the stale original in its box.
  saveDraft("comment:p1", "Original words.", payload);
  const first = sendMessage(
    "comment:p1",
    () => true,
    () => Promise.resolve(null),
  );
  assert.ok(first);
  const rewriteCtx = `rewrite:${first.id}`;
  saveDraft(rewriteCtx, "Revised words.", { over: first.id });
  let queuedAttempt = "";
  sendDraft(
    rewriteCtx,
    () => true,
    (att) => {
      queuedAttempt = att;
      return Promise.resolve(null);
    },
    { apart: false },
  );
  assert.equal(loadDraft(rewriteCtx), null);
  keepRefusedWords([first.attempt, queuedAttempt]);
  assert.equal(loadDraft("comment:p1")?.text, "Revised words.");
  assert.deepEqual(loadDraft("comment:p1")?.payload, payload);
  assert.equal(loadDraft(rewriteCtx), null);
  clearDraft("comment:p1");

  // 2. Unsent open rewrite behind a refused reply where newer words were typed since.
  saveDraft("reply:t1", "Original reply.");
  const second = sendMessage(
    "reply:t1",
    () => true,
    () => Promise.resolve(null),
  );
  assert.ok(second);
  saveDraft("reply:t1", "Later reply.");
  saveDraft(`rewrite:${second.id}`, "Edited reply.", { over: second.id });
  keepRefusedWords([second.attempt]);
  assert.equal(loadDraft("reply:t1")?.text, "Edited reply.\n\nLater reply.");
  assert.equal(loadDraft(`rewrite:${second.id}`), null);
  clearDraft("reply:t1");
  await writesSettled();
});

/** What the browser keeps of this page's drafts, each entry's record by its draft.
 * @returns {Map<string, any>} */
const keptInBrowser = () =>
  new Map(
    Object.keys(localStorage)
      .filter((key) => key.includes("lf-unsent:"))
      .map((key) => JSON.parse(localStorage.getItem(key) ?? "null"))
      .map((entry) => [entry.ctx, entry.record]),
  );

// Only the log says whether it took the words, so a page going away leaves them, and a
// store that replaced this one takes them in as unsent where it didn't.
test("a page going away leaves the browser the saved words it is sending", async () => {
  saveDraft("reply:leaving", "Words sent as the page went away.");
  for (let turn = 0; draftsWaiting().length && turn < 100; turn += 1)
    await new Promise((resolve) => setTimeout(resolve));
  assert.equal(draftsWaiting().length, 0);
  assert.equal(keptInBrowser().has("reply:leaving"), false);
  sends("reply:leaving");
  window.dispatchEvent(new Event("pagehide"));
  assert.equal(
    keptInBrowser().get("reply:leaving")?.text,
    "Words sent as the page went away.",
  );
});

// Words no write is carrying go with the document, so leaving asks first; words the
// server has taken leave quietly.
test("leaving asks first while words wait that no write carries", async () => {
  await writesSettled();
  const waiting = draftsWaiting().length;
  assert.equal(leave(), true);
  unreachable = true;
  saveDraft("reply:stranded", "Words typed while the server was away.");
  await writesSettled();
  assert.equal(draftsWaiting().length, waiting + 1);
  assert.equal(leave(), false);
  unreachable = false;
  saveDraft("reply:stranded", "Words typed while the server was away, and after.");
  await writesSettled();
  assert.equal(
    server.get("reply:stranded")?.text,
    "Words typed while the server was away, and after.",
  );
  assert.equal(draftsWaiting().length, waiting);
  assert.equal(leave(), true);
});

// A pick or a sent comment lives in this document alone until the log answers for it.
test("leaving asks first while a gesture has no answer", async () => {
  await writesSettled();
  assert.equal(leave(), true);
  applicationState.enqueue(
    { kind: "comment", text: "Sent as the connection died.", attempt: "unanswered" },
    "2026-12-01T00:00:00Z",
  );
  assert.equal(leave(), false);
  applicationState.refuse("unanswered");
  assert.equal(leave(), true);
});

// Pressing Send while the server is out of reach masks the box while the send retries,
// so leaving before the server takes the draft or the send must still ask first.
test("leaving asks first while an unsaved draft is waiting to send offline", async () => {
  await writesSettled();
  const waiting = draftsWaiting().length;
  assert.equal(leave(), true);
  unreachable = true;
  saveDraft("reply:stranded-send", "Words sent while the server was away.");
  await writesSettled();
  assert.equal(draftsWaiting().length, waiting + 1);
  const { accept } = sends("reply:stranded-send");
  assert.equal(leave(), false);
  unreachable = false;
  await accept();
  await writesSettled();
  assert.equal(draftsWaiting().length, waiting);
  assert.equal(leave(), true);
});

// The layer hears of every edit, whichever draft it is in.
test("typing in one draft sends no other draft's lost write again", async () => {
  await writesSettled();
  unreachable = true;
  saveDraft("reply:lost", "Typed while the server was away.");
  await writesSettled();
  const writes = draftWrites.length;
  saveDraft("reply:typed-in", "Another thought.");
  await writesSettled();
  assert.equal(draftWrites.length, writes + 1);
  unreachable = false;
  for (const ctx of ["reply:lost", "reply:typed-in"]) clearDraft(ctx);
  await writesSettled();
});

// A comment's drawing is the user's work as its words are, so a draft holding only a
// drawing that no write carries asks before leaving too.
test("leaving asks first while a drawing waits that no write carries", async () => {
  const payload = comment(ink);
  await writesSettled();
  const waiting = draftsWaiting().length;
  assert.equal(leave(), true);
  unreachable = true;
  saveDraft("comment:drawn", "", payload);
  await writesSettled();
  assert.equal(draftsWaiting().length, waiting + 1);
  assert.equal(leave(), false);
  unreachable = false;
  saveDraft("comment:drawn", "", payload);
  await writesSettled();
  assert.deepEqual(server.get("comment:drawn")?.payload, payload);
  assert.equal(draftsWaiting().length, waiting);
  assert.equal(leave(), true);
});

test("taking a comment back restores its ink beside new words or its words beside new ink", async () => {
  for (const returnInk of [true, false]) {
    const ctx = `comment:undo-${returnInk}`;
    const current = { ...comment(returnInk ? null : ink), about: "design" };
    saveDraft(ctx, returnInk ? "Note" : "", current);
    giveBackWords(ctx, returnInk ? "" : "Note", comment(returnInk ? ink : null));
    assert.equal(loadDraft(ctx)?.text, "Note");
    assert.deepEqual(loadDraft(ctx)?.payload, { ...current, drawing: ink });
  }
  await writesSettled();
});

// Words an undo gives back to a box the user has begun keep what the box holds, even
// only whitespace, and the box's own payload rather than the sent message's.
test("words given back to a box holding only whitespace keep it and its payload", async () => {
  const own = { anchor: { says: "the bracket" }, mode: "comment" };
  saveDraft("comment:spaced", "  ", own);
  await writesSettled();
  const back = told("comment:spaced");
  giveBackWords("comment:spaced", "Fit the bracket.", {
    anchor: { says: "the cable" },
  });
  const { value, payload } = await back;
  assert.equal(value, "Fit the bracket.\n\n  ");
  assert.deepEqual(payload, own);
  assert.deepEqual(loadDraft("comment:spaced")?.payload, own);
});

// A reaction writes no words, so taking back one that opened a thread gives back only
// the reply begun under that thread, to the passage's box, and with none begun leaves
// the passage's box as it stands.
test("words given back with none of their own bring only the reply under them", async () => {
  saveDraft("reply:reacted", "Also check the cap.", {});
  await writesSettled();
  const passage = { anchor: { says: "the cap" } };
  giveBackWords("comment:reacted", "", passage, "reply:reacted");
  assert.equal(loadDraft("comment:reacted")?.text, "Also check the cap.");
  assert.deepEqual(loadDraft("comment:reacted")?.payload, passage);
  assert.equal(loadDraft("reply:reacted"), null);
  giveBackWords("comment:untouched", "", passage, "reply:none");
  assert.equal(loadDraft("comment:untouched"), null);
});

/** Has this document look at the server and read the drafts it holds, as a look that
 * finds their version moved does, until the draft at `ctx` reads `text`.
 * @param {string} ctx @param {string} text */
const lookedFor = async (ctx, text) => {
  services.get(Drafts).syncDrafts({ store: "store", version });
  for (let turn = 0; readAtom(draftAtom(ctx))?.text !== text && turn < 100; turn += 1)
    await new Promise((resolve) => setTimeout(resolve));
};

// A box open on a draft follows its reading, so another tab's words reach it, and a box
// opened once every view of the draft has gone reads the draft as it now stands.
test("a draft's reading follows another tab's writes, with a view open on it or none", async () => {
  const ctx = "reply:followed";
  /** @type {(string | null)[]} */
  const heard = [];
  const off = subscribeDraft(ctx, (value) => heard.push(value));
  writtenElsewhere(ctx, "Fit the bracket.");
  await lookedFor(ctx, "Fit the bracket.");
  assert.deepEqual(heard, ["Fit the bracket."]);
  off();

  writtenElsewhere(ctx, "Fit the bracket, then the cable.");
  await lookedFor(ctx, "Fit the bracket, then the cable.");
  assert.equal(readAtom(draftAtom(ctx))?.text, "Fit the bracket, then the cable.");
  assert.deepEqual(heard, ["Fit the bracket."]);
});

// Words a refusal gives back ahead of those the user typed since reach the box once,
// already saying which words go ahead, so the box puts them before its own and keeps
// its caret and history (records/comment-field.js, `AttachEditor`),
// rather than first taking the whole as new words.
test("a refused send's words reach their box once, ahead of the words typed since", async () => {
  const ctx = "reply:refused-ahead";
  saveDraft(ctx, "First draft");
  const { refuse } = sends(ctx, true);
  saveDraft(ctx, "Second thought");
  /** @type {{value: string | null, ahead: string | undefined}[]} */
  const heard = [];
  const off = subscribeDraft(ctx, (value, _payload, ahead) =>
    heard.push({ value, ahead }),
  );
  await refuse();
  off();
  assert.deepEqual(heard, [
    { value: "First draft\n\nSecond thought", ahead: "First draft\n\n" },
  ]);
  await writesSettled();
});

// A box stops showing words as it sends them, and the send's acceptance settles them;
// lifting the mask and settling are one change, so the words never stand in the box
// again on the way.
test("a refused send's words already joined to the draft by another window stand once", async () => {
  const ctx = "comment:refused-joined";
  saveDraft(ctx, "Fit the bracket.");
  const attempt = loadDraft(ctx)?.attempt ?? "";
  const { refuse } = sends(ctx, true);
  saveDraft(ctx, "Run the cable.");
  await writesSettled();
  const text = "Run the cable.\n\nFit the bracket.";
  writtenElsewhere(ctx, text);
  Object.assign(server.get(ctx) ?? {}, { parts: [{ attempt, start: 16, end: 32 }] });
  services.get(Drafts).syncDrafts({ store: "store", version });
  await writesSettled();
  await refuse();
  assert.equal(loadDraft(ctx)?.text, text);
});

test("an accepted send never shows its words in their box again", async () => {
  const ctx = "reply:accepted";
  saveDraft(ctx, "Sent words.");
  await writesSettled();
  /** @type {(string | null)[]} */
  const heard = [];
  const off = subscribeDraft(ctx, (value) => heard.push(value));
  await sends(ctx).accept();
  await writesSettled();
  off();
  assert.deepEqual([...new Set(heard)], [null]);
  assert.equal(loadDraft(ctx), null);
});

test("DraftHost unifies prefix hosts and registerDraftEditor resume hosts", async () => {
  const staticField = document.createElement("textarea");
  staticField.value = "static words";
  document.body.append(staticField);
  const dynamicField = document.createElement("textarea");
  dynamicField.value = "dynamic words";
  document.body.append(dynamicField);
  const frameEl = document.createElement("div");
  frameEl.tabIndex = -1;
  document.body.append(frameEl);
  let closed = false;
  let revealed = null;

  const offStatic = registerDraftEditor("host:static", {
    input: staticField,
    resume: () => ({ where: staticField, input: () => staticField }),
  });
  const offDynamic = registerDraftEditor("host:dynamic", {
    input: dynamicField,
  });
  const offPrefixOld = registerDraftHost("prefix:", {
    reveal: async () => null,
  });
  const offPrefix = registerDraftHost("prefix:", {
    holds: (ctx) => ctx !== "prefix:gone",
    reveal: async (ctx) => {
      revealed = ctx;
      return null;
    },
    destination: (ctx) =>
      ctx === "prefix:framed"
        ? {
            where: staticField,
            input: () => staticField,
            frame: () => frameEl,
            close: () => {
              closed = true;
            },
          }
        : null,
  });

  try {
    // Stale unregister from a replaced prefix host must not drop the newer host.
    offPrefixOld();

    // Each editor is found by its own box.
    assert.equal(captureDraftEditing(staticField)?.context, "host:static");
    assert.equal(captureDraftEditing(dynamicField)?.context, "host:dynamic");

    // Prefix host handles standsAtDraft, closeDraft, showDraft, and custom reveal.
    frameEl.focus();
    assert.equal(standsAtDraft("prefix:framed"), true);
    assert.equal(standsAtDraft("host:static"), false);
    closeDraft("prefix:framed");
    assert.equal(closed, true);

    let arrivedVia = null;
    const resume = makeResume({
      arriveEditor: async (resolve, { onFrame }) => {
        arrivedVia = resolve();
        return onFrame ? (arrivedVia?.frame?.() ?? null) : null;
      },
    });
    assert.equal(await resume.showDraft("prefix:framed"), true);
    assert.equal(arrivedVia?.frame?.(), frameEl);

    // Prefix host takes precedence over an exact host for the same context.
    arrivedVia = null;
    const offOverlap = registerDraftEditor("prefix:item", {
      input: staticField,
      resume: () => ({ where: staticField, input: () => staticField }),
    });
    try {
      await resume.resumeDraft("prefix:item");
      assert.equal(revealed, "prefix:item");
      assert.equal(arrivedVia, null);
    } finally {
      offOverlap();
    }

    // Exact host from registerDraftEditor({ resume }) resolves through arriveEditor,
    // while showDraft declines hosts whose destination declares no frame.
    assert.equal(await resume.showDraft("host:static"), false);
    await resume.resumeDraft("host:static");
    assert.equal(arrivedVia?.where, staticField);

    // Double-unsubscribing an earlier editor must not wipe a newly subscribed editor.
    offStatic();
    const offStatic2 = registerDraftEditor("host:static", {
      input: staticField,
      resume: () => ({ where: dynamicField, input: () => staticField }),
    });
    try {
      offStatic();
      arrivedVia = null;
      await resume.resumeDraft("host:static");
      assert.equal(arrivedVia?.where, dynamicField);
    } finally {
      offStatic2();
    }

    // When holds(ctx) returns false on the active revision, words move to PAGE_DRAFT;
    // when holds(ctx) returns true, words stay in their own draft.
    applicationState.identify(1, 1, true);
    applicationState.adopt(servedState({ active: { revision: 1, version: 1 } }));
    saveDraft("prefix:kept", "Kept words.");
    await resume.resumeDraft("prefix:kept");
    assert.equal(loadDraft("prefix:kept")?.text, "Kept words.");

    saveDraft("prefix:gone", "Orphaned words.");
    await resume.resumeDraft("prefix:gone");
    assert.equal(loadDraft(PAGE_DRAFT)?.text.includes("Orphaned words."), true);
    await writesSettled();
    assert.equal(loadDraft("prefix:gone"), null);

    // A writing place whose words are gone says so and goes, rather than promise them.
    const said = () => readAtom(errorsAtom).map(({ message }) => message);
    keepWritingPlace({ context: "prefix:lost", selection: null, generation: "lost" });
    await resume.resumeDraft("prefix:lost");
    assert.equal(said().at(-1), "No draft here");
    assert.notEqual(currentWritingPlace()?.context, "prefix:lost");

    // Input events on both static and dynamic editors update writing place.
    staticField.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    dynamicField.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    assert.equal(readAtom(hasWritingPlaceAtom), true);
  } finally {
    offPrefix();
    offStatic();
    offDynamic();
    staticField.remove();
    dynamicField.remove();
    frameEl.remove();
  }
  assert.equal(captureDraftEditing(staticField), null);
  assert.equal(captureDraftEditing(dynamicField), null);
});

test("an edit to one draft wakes its own view, however many drafts the page holds", () => {
  // Who hears one draft's news, and how many functions it runs: each view's callback,
  // and each listener the views leave on the document or the window to hear the news
  // there.
  const tell = (drafts) => {
    let woken = 0;
    let inListener = false;
    const heard = [];
    const wakes = new WeakMap();
    const spied = [document, window].map((target) => {
      const { addEventListener, removeEventListener } = target;
      target.addEventListener = (type, listener, options) => {
        const wake = (event) => {
          woken += 1;
          inListener = true;
          try {
            listener(event);
          } finally {
            inListener = false;
          }
        };
        wakes.set(listener, wake);
        addEventListener.call(target, type, wake, options);
      };
      target.removeEventListener = (type, listener, options) =>
        removeEventListener.call(
          target,
          type,
          wakes.get(listener) ?? listener,
          options,
        );
      return () => {
        target.addEventListener = addEventListener;
        target.removeEventListener = removeEventListener;
      };
    });
    const hear = (who) => (said) => {
      if (!inListener) woken += 1;
      heard.push(`${who}: ${said}`);
    };
    const offs = Array.from({ length: drafts }, (_, index) =>
      subscribeDraft(`reply:wakes-${drafts}-${index}`, hear(`view ${index}`)),
    );
    try {
      woken = 0;
      saveDraft(`reply:wakes-${drafts}-0`, "Fit the bracket.");
    } finally {
      for (const off of offs) off();
      for (const restore of spied) restore();
    }
    return { woken, heard };
  };
  for (const drafts of [8, 64])
    assert.deepEqual(tell(drafts), { woken: 1, heard: ["view 0: Fit the bracket."] });
});

test("typing in a draft's box records its place by the box, however many boxes the page holds", () => {
  for (const boxes of [8, 64]) {
    const fields = Array.from({ length: boxes }, () =>
      document.body.appendChild(document.createElement("textarea")),
    );
    const offs = fields.map((input, index) =>
      registerDraftEditor(`reply:typed-${boxes}-${index}`, { input }),
    );
    // A word typed in a part of the box, as a rich box's editor holds one.
    const part = fields.at(-1).appendChild(document.createElement("span"));
    part.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    assert.equal(currentWritingPlace()?.context, `reply:typed-${boxes}-${boxes - 1}`);
    for (const off of offs) off();
    for (const field of fields) field.remove();
  }
});

test("a comment draft's words leave the drafts list as it stood, and its drawing or place moves it", () => {
  // The page's ink follows the list (annotations/composing/drawing-ink.js), so words
  // typed here or in another tab redraw none of it.
  const anchor = { element: "ink-list" };
  const ctx = anchoredCommentBoxCtx(anchor);
  /** @param {string} text @param {number[][]} strokes @param {object} [at] */
  const save = (text, strokes, at = anchor) =>
    saveDraft(
      ctx,
      text,
      anchoredCommentBoxPayload({
        anchor: at,
        revision: 1,
        suggest: false,
        about: null,
        drawing: { strokes },
      }),
    );
  save("Words", [[0, 0, 1, 1]]);
  const listed = readAtom(draftsAtom);
  save("Words, more of them", [[0, 0, 1, 1]]);
  assert.equal(readAtom(draftsAtom), listed);
  save("Words, more of them", [
    [0, 0, 1, 1],
    [1, 1, 2, 2],
  ]);
  const drawn = readAtom(draftsAtom);
  assert.notEqual(drawn, listed);
  save(
    "Words, more of them",
    [
      [0, 0, 1, 1],
      [1, 1, 2, 2],
    ],
    { element: "ink-list-moved" },
  );
  assert.notEqual(readAtom(draftsAtom), drawn);
});

test("saving and resuming a panel draft parks and swaps through PAGE_DRAFT cleanly", async () => {
  await writesSettled();
  const field = document.body.appendChild(document.createElement("textarea"));
  let current = "First general thought";
  field.value = current;
  const stopSub = subscribeDraft(PAGE_DRAFT, (value) => {
    current = value ?? "";
    field.value = current;
  });
  const stopReg = registerDraftEditor(PAGE_DRAFT, {
    input: field,
    resume: () => ({ where: field, input: () => field }),
  });
  const off = () => {
    stopSub();
    stopReg();
  };
  const resume = makeResume({
    arriveEditor: async (resolve) => resolve()?.input() ?? null,
  });
  try {
    saveDraft(PAGE_DRAFT, current);
    await writesSettled();

    // Parking clears PAGE_DRAFT locally immediately before server settlement completes.
    held = [];
    const firstCtx = parkPageDraft([current.length, current.length]);
    assert.ok(firstCtx && isSavedPageDraft(firstCtx));
    assert.equal(loadDraft(PAGE_DRAFT), null);
    assert.equal(field.value, "");
    const listed = readAtom(draftsAtom).find((d) => d.context === firstCtx);
    assert.equal(listed?.part, "page");

    const release = held;
    held = null;
    for (const answer of release) answer();
    await writesSettled();
    assert.equal(server.get(firstCtx)?.text, "First general thought");
    assert.equal(server.get(PAGE_DRAFT), undefined);

    // Resuming firstCtx while PAGE_DRAFT holds unsent words and a held refused reply
    // parks PAGE_DRAFT with its held reply without leaking it onto the resumed draft.
    saveDraft(PAGE_DRAFT, "Unsent in box");
    assert.equal(
      holdReply(PAGE_DRAFT, "Refused reply on panel", "returned-reply"),
      true,
    );
    await writesSettled();
    await resume.resumeDraft(firstCtx);
    assert.equal(loadDraft(PAGE_DRAFT)?.text, "First general thought");
    assert.equal(loadDraft(PAGE_DRAFT)?.held, undefined);
    assert.equal(field.value, "First general thought");
    assert.equal(loadDraft(firstCtx), null);
    const parked = readAtom(draftsAtom).find(
      (d) =>
        isSavedPageDraft(d.context) && loadDraft(d.context)?.text === "Unsent in box",
    );
    assert.ok(parked);
    assert.equal(loadDraft(parked.context)?.held, "Refused reply on panel");
    await writesSettled();
    assert.equal(server.get(firstCtx), undefined);
    assert.equal(server.get(PAGE_DRAFT)?.held, undefined);
    assert.equal(server.get(parked.context)?.held, "Refused reply on panel");
  } finally {
    clearDraft(PAGE_DRAFT);
    for (const draft of readAtom(draftsAtom))
      if (isSavedPageDraft(draft.context)) clearDraft(draft.context);
    off();
    field.remove();
    await writesSettled();
  }
});

test("a drafts reading during a queued edit does not bring back a parked general draft", async () => {
  await writesSettled();
  held = [];
  saveDraft(PAGE_DRAFT, "First keystroke");
  saveDraft(PAGE_DRAFT, "Second keystroke");
  const parkedCtx = parkPageDraft([16, 16]);
  assert.ok(parkedCtx && isSavedPageDraft(parkedCtx));

  // A reading arriving while the server still holds the earlier generation leaves
  // PAGE_DRAFT settled locally and lets the settle write finish cleanly.
  version += 5;
  services.get(Drafts).syncDrafts({ store: "store", version });
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(draftHasContent(PAGE_DRAFT), false);
  assert.equal(loadDraft(parkedCtx)?.text, "Second keystroke");

  window.dispatchEvent(new Event("pagehide"));
  assert.equal(keptInBrowser().get(PAGE_DRAFT)?.settled, true);
  assert.equal(keptInBrowser().get(parkedCtx)?.text, "Second keystroke");

  const release = held;
  held = null;
  for (const answer of release) answer();
  await writesSettled();
  assert.equal(server.get(PAGE_DRAFT), undefined);
  assert.equal(server.get(parkedCtx)?.text, "Second keystroke");

  clearDraft(parkedCtx);
  await writesSettled();
});

test("latestSavedPageDraft orders saved panel drafts most-recent-first", async () => {
  await writesSettled();
  saveDraft(PAGE_DRAFT, "First panel draft");
  const firstCtx = parkPageDraft([5, 5]);
  saveDraft(PAGE_DRAFT, "Second panel draft");
  const secondCtx = parkPageDraft([6, 6]);
  assert.equal(latestSavedPageDraft(), secondCtx);
  clearDraft(secondCtx);
  assert.equal(latestSavedPageDraft(), firstCtx);
  clearDraft(firstCtx);
  assert.equal(latestSavedPageDraft(), null);
  await writesSettled();
});

test("stalled draft read and write response bodies abort on supersession or close while pagehide keeps keepalive", async (t) => {
  const realFetch = globalThis.fetch;
  /** @type {AbortSignal[]} */
  const readSignals = [];
  /** @type {AbortSignal[]} */
  const writeSignals = [];
  /** @type {boolean[]} */
  const keepalives = [];
  const readStarted = Promise.withResolvers();
  const readAborted = Promise.withResolvers();
  const writeStarted = Promise.withResolvers();
  const writeAborted = Promise.withResolvers();
  const stalledJson = (started, signal, aborted) => {
    signal?.addEventListener("abort", () => aborted.resolve(), { once: true });
    return new Response(
      new globalThis.ReadableStream(
        {
          pull() {
            started.resolve();
          },
        },
        { highWaterMark: 0 },
      ),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === "/api/drafts") {
      if (init?.signal) readSignals.push(init.signal);
      return stalledJson(readStarted, init?.signal, readAborted);
    }
    if (path === "/api/draft") {
      keepalives.push(Boolean(init?.keepalive));
      if (init?.signal) writeSignals.push(init.signal);
      if (!init?.keepalive)
        return stalledJson(writeStarted, init?.signal, writeAborted);
      return Response.json({
        written: true,
        store: "store",
        version,
        record: null,
      });
    }
    return new Response(null, { status: 204 });
  };

  services.close();
  const isolated = openLayer(clockedServices);
  t.after(() => {
    globalThis.fetch = realFetch;
    isolated.close();
    services = openLayer(clockedServices);
  });

  isolated.get(Drafts).syncDrafts({ store: "store", version });
  await readStarted.promise;
  assert.equal(readSignals.length, 1);
  assert.equal(readSignals[0].aborted, false);

  // A stalled ordinary draft write must abort alongside the stalled read when their
  // layer closes, while a pagehide draft write still sends with `keepalive: true`.
  saveDraft("comment:stalled-body", "typed words");
  await writeStarted.promise;
  assert.equal(writeSignals.length, 1);
  assert.equal(writeSignals[0].aborted, false);
  assert.equal(keepalives[0], false);

  window.dispatchEvent(new Event("pagehide"));
  assert.equal(keepalives.at(-1), true);

  isolated.close();
  await Promise.all([readAborted.promise, writeAborted.promise]);
  assert.equal(readSignals[0].aborted, true);
  assert.equal(writeSignals[0].aborted, true);
  clearDraft("comment:stalled-body");
});

test("writing-place selections bind to draft attempt, track earlier drafts in place, and clear on settlement", async (t) => {
  await writesSettled();
  const makeField = (value, start, end = start) => {
    const field = document.body.appendChild(document.createElement("textarea"));
    field.value = value;
    field.setSelectionRange(start, end);
    return field;
  };
  const ctxA = "reply:attempt-a";
  const ctxB = "reply:attempt-b";
  const ctxDraw = "comment:attempt-draw";
  const ctxOrphan = "orphan:none";
  const fieldA = makeField("hello world", 5);
  const fieldB = makeField("second draft", 6);
  const offs = [
    registerDraftEditor(ctxA, { input: fieldA }),
    registerDraftEditor(ctxB, { input: fieldB }),
  ];
  t.after(async () => {
    for (const off of offs) off();
    fieldA.remove();
    fieldB.remove();
    for (const ctx of [ctxA, ctxB, ctxDraw, ctxOrphan, PAGE_DRAFT]) clearDraft(ctx);
    await writesSettled();
  });

  // Async input -> saveDraft ordering (CommentField) advances the recorded attempt.
  fieldA.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  saveDraft(ctxA, "hello world");
  assert.equal(currentWritingPlace()?.attempt, loadDraft(ctxA)?.attempt);
  assert.deepEqual(savedWritingSelection(ctxA), [5, 5, "none"]);

  // Sync saveDraft -> input ordering (lf-draft) also binds to the new attempt.
  saveDraft(ctxA, "hello!");
  fieldA.value = "hello!";
  fieldA.setSelectionRange(3, 3);
  fieldA.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  assert.deepEqual(savedWritingSelection(ctxA), [3, 3, "none"]);

  // Editing ctxB puts ctxA behind it; moving the caret in ctxA updates it without reordering.
  saveDraft(ctxB, "second draft");
  fieldB.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  assert.equal(currentWritingPlace()?.context, ctxB);
  fieldA.focus();
  fieldA.setSelectionRange(2, 2);
  fieldA.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowLeft", bubbles: true }));
  assert.equal(currentWritingPlace()?.context, ctxB);
  assert.deepEqual(savedWritingSelection(ctxA), [2, 2, "none"]);

  // Mounting a fresh editor for ctxA restores its saved caret; a remote draft attempt drops it.
  const fresh = makeField("hello!", 6);
  offs.push(registerDraftEditor(ctxA, { input: fresh }));
  assert.deepEqual([fresh.selectionStart, fresh.selectionEnd], [2, 2]);
  fresh.remove();

  await writesSettled();
  writtenElsewhere(ctxA, "written elsewhere");
  services.get(Drafts).syncDrafts({ store: "store", version });
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(savedWritingSelection(ctxA), null);
  // Re-saving over another tab's attempt (as openedRewrite does) does not re-bind the old caret.
  saveDraft(ctxA, "written elsewhere", { over: "v2" });
  assert.equal(savedWritingSelection(ctxA), null);
  const afterRemote = makeField("written elsewhere", 17);
  offs.push(registerDraftEditor(ctxA, { input: afterRemote }));
  assert.deepEqual([afterRemote.selectionStart, afterRemote.selectionEnd], [17, 17]);
  afterRemote.remove();

  // Settling an earlier in-flight send leaves a newer edit's selection intact.
  const { accept } = sends(ctxB);
  saveDraft(ctxB, "newer words");
  fieldB.value = "newer words";
  fieldB.setSelectionRange(4, 4);
  fieldB.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  await accept();
  assert.deepEqual(savedWritingSelection(ctxB), [4, 4, "none"]);

  // Sending a reply clears its selection to null (even after ArrowRight while empty)
  // while keeping Resume writing on the reply context after acceptance.
  const sentGate = Promise.withResolvers();
  const reply = sendMessage(
    ctxB,
    () => true,
    () => sentGate.promise,
    () => {},
  );
  assert.equal(currentWritingPlace()?.context, ctxB);
  assert.equal(currentWritingPlace()?.selection, null);
  assert.equal(currentWritingPlace()?.attempt, null);
  fieldB.value = "";
  fieldB.setSelectionRange(0, 0);
  fieldB.focus();
  fieldB.dispatchEvent(
    new KeyboardEvent("keyup", { key: "ArrowRight", bubbles: true }),
  );
  assert.equal(currentWritingPlace()?.selection, null);
  settleSent(reply?.attempt ?? "");
  sentGate.resolve(true);
  await sentGate.promise;
  assert.equal(currentWritingPlace()?.context, ctxB);
  assert.equal(currentWritingPlace()?.selection, null);

  // Another tab writing into that reply after send lands at its end rather than [0, 0].
  await writesSettled();
  writtenElsewhere(ctxB, "from elsewhere");
  services.get(Drafts).syncDrafts({ store: "store", version });
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(savedWritingSelection(ctxB), null);
  /** @type {unknown} */
  let arrivedCaret = null;
  const resume = makeResume({
    arriveEditor: async (_resolve, { caret }) => {
      arrivedCaret = caret;
      return null;
    },
  });
  await resume.resumeDraft(ctxB);
  assert.deepEqual(arrivedCaret, [14, 14]);
  clearDraft(ctxB);

  // clearDraft drops the current writing place and promotes a drawing-only draft behind it.
  saveDraft(ctxDraw, "", comment(ink));
  rememberWriting(null, ctxDraw);
  saveDraft(ctxB, "temporary");
  fieldB.value = "temporary";
  fieldB.setSelectionRange(1, 1);
  fieldB.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  clearDraft(ctxB);
  assert.equal(currentWritingPlace()?.context, ctxDraw);

  // Remote settlement removes the matching writing place from the live stack.
  await writesSettled();
  version += 1;
  server.delete(ctxDraw);
  services.get(Drafts).syncDrafts({ store: "store", version });
  await new Promise((resolve) => setTimeout(resolve));
  assert.notEqual(currentWritingPlace()?.context, ctxDraw);
  assert.equal(savedWritingSelection(ctxDraw), null);

  // moveToPage with selection: null places the caret at the end of the moved words.
  saveDraft(PAGE_DRAFT, "base");
  saveDraft(ctxOrphan, "orphan");
  rememberWriting(null, ctxOrphan);
  arrivedCaret = null;
  offs.push(
    registerDraftHost("orphan:", {
      holds: () => false,
      destination: () => null,
    }),
  );
  await resume.resumeDraft(ctxOrphan);
  assert.deepEqual(arrivedCaret, [12, 12]);
});

test("dropping the current writing place falls back past a whitespace-only draft", async (t) => {
  await writesSettled();
  const ctxWords = "reply:fallback-words";
  const ctxSpace = "reply:fallback-space";
  const ctxTop = "reply:fallback-top";
  t.after(async () => {
    for (const ctx of [ctxWords, ctxSpace, ctxTop]) clearDraft(ctx);
    await writesSettled();
  });

  // Behind the current place stand a draft of words and, nearer, one of only spaces,
  // which the drafts list doesn't show; Resume writing returns to the words.
  saveDraft(ctxWords, "kept words");
  rememberWriting(null, ctxWords);
  saveDraft(ctxSpace, "   ");
  rememberWriting(null, ctxSpace);
  saveDraft(ctxTop, "temporary");
  rememberWriting(null, ctxTop);
  assert.equal(currentWritingPlace()?.context, ctxTop);
  clearDraft(ctxTop);
  assert.equal(currentWritingPlace()?.context, ctxWords);
});

test("writing places follow cross-tab storage events without clobbering newer tabs", async (t) => {
  await writesSettled();
  const key = `${PAGE_SCOPE}lf-writing-place`;
  const ctxA = "reply:xtab-a";
  const ctxB = "reply:xtab-b";
  const fieldB = document.body.appendChild(document.createElement("textarea"));
  fieldB.value = "tab b words";
  fieldB.setSelectionRange(5, 5);
  const offB = registerDraftEditor(ctxB, { input: fieldB });
  t.after(async () => {
    offB();
    fieldB.remove();
    for (const ctx of [ctxA, ctxB]) clearDraft(ctx);
    localStorage.removeItem(key);
    window.dispatchEvent(new window.StorageEvent("storage", { key }));
    await writesSettled();
  });

  // Start from an empty cross-tab stack and observe reactive presence changes.
  localStorage.removeItem(key);
  window.dispatchEvent(new window.StorageEvent("storage", { key }));
  assert.equal(currentWritingPlace(), null);
  assert.equal(readAtom(hasWritingPlaceAtom), false);

  // This tab writes ctxB, then another tab writes ctxA ahead of it in localStorage.
  saveDraft(ctxB, "tab b words");
  fieldB.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  const attemptB = loadDraft(ctxB)?.attempt ?? null;
  saveDraft(ctxA, "tab a words");
  const attemptA = loadDraft(ctxA)?.attempt ?? null;
  const fromOtherTab = [
    {
      context: ctxA,
      selection: [3, 3, "none"],
      attempt: attemptA,
      generation: "gen-a",
    },
    {
      context: ctxB,
      selection: [5, 5, "none"],
      attempt: attemptB,
      generation: "gen-b",
    },
  ];
  localStorage.setItem(key, JSON.stringify(fromOtherTab));
  window.dispatchEvent(new window.StorageEvent("storage", { key }));
  assert.equal(currentWritingPlace()?.context, ctxA);
  assert.equal(readAtom(hasWritingPlaceAtom), true);
  assert.deepEqual(savedWritingSelection(ctxA), [3, 3, "none"]);

  // Moving the caret in ctxB updates ctxB in place without dropping or reordering ctxA.
  fieldB.focus();
  fieldB.setSelectionRange(2, 2);
  fieldB.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowLeft", bubbles: true }));
  assert.equal(currentWritingPlace()?.context, ctxA);
  assert.deepEqual(savedWritingSelection(ctxA), [3, 3, "none"]);
  assert.deepEqual(savedWritingSelection(ctxB), [2, 2, "none"]);

  // Another tab clearing lf-writing-place updates currentWritingPlace and hasWritingPlaceAtom.
  localStorage.removeItem(key);
  window.dispatchEvent(new window.StorageEvent("storage", { key }));
  assert.equal(currentWritingPlace(), null);
  assert.equal(readAtom(hasWritingPlaceAtom), false);
});
