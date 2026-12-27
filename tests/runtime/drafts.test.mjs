/* Words this document holds that the page's server never took, met by another tab's
   or device's generation of their draft there (`adopt`, runtime/records/drafts.js). The server
   below answers each draft write as `server/serving/drafts.ts` does: it takes the write
   only over a generation the write names or over none, and answers with what it holds. */
import assert from "node:assert/strict";
import test from "node:test";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);

/** @type {Map<string, {attempt: string, text: string, payload?: object, version: number}>} */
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

const { coreServicesLayer } = await import("/runtime/document-root.js");
const { getService, provideDocumentLayer } =
  await import("/runtime/base/document-context.js");
let closeServices = provideDocumentLayer(document, coreServicesLayer);
await import("./page-inputs.mjs");
const { applicationState } = await import("/runtime/state/semantic-state.js");
const { errorsAtom } = await import("/runtime/transport/errors.js");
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
const { PAGE_SCOPE } = await import("/runtime/state/storage.js");
const { readAtom } = await import("/runtime/base/state-atom.js");
const {
  captureDraftEditing,
  closeDraft,
  registerDraftHost,
  rememberWriting,
  standsOnDraft,
  watchDraft,
} = await import("/runtime/records/draft-editors.js");
const { giveBackWords, sendDraft, sendMessage } =
  await import("/runtime/records/draft-delivery.js");
const { createWritingResume, parkPageDraft } =
  await import("/runtime/records/draft-resume.js");

/** Another tab's or device's generation of the draft at `ctx`, written to the server
 * behind this document. @param {string} ctx @param {string} text @param {object} [payload] */
const writtenElsewhere = (ctx, text, payload) => {
  version += 1;
  server.set(ctx, { attempt: `elsewhere-${ctx}`, text, payload, version });
};
/** Waits until every draft write has settled and the document has heard each answer
 * or failure: the handlers run in the request's own microtasks, so a timer turn after
 * the last request settles follows them, and a write an answer sends next joins the
 * wait. */
const writesSettled = async () => {
  for (let seen = -1; seen !== draftWrites.length;) {
    seen = draftWrites.length;
    await Promise.allSettled(draftWrites);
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
  const off = watchDraft(ctx, (value, payload) => (last = { value, payload }));
  await writesSettled();
  off();
  return last;
};

test("words one copy already holds don't come twice", async () => {
  writtenElsewhere("reply:longer-here", "  Fit the bracket.\n");
  const longer = told("reply:longer-here");
  saveDraft("reply:longer-here", "Fit the bracket. Then the cable.");
  assert.equal((await longer).value, "Fit the bracket. Then the cable.");
  const kept = server.get("reply:longer-here");
  assert.equal(kept?.text, "Fit the bracket. Then the cable.");
  assert.notEqual(kept?.attempt, "elsewhere-reply:longer-here");

  writtenElsewhere("reply:longer-there", "Fit the bracket. Then the cable.");
  const shorter = told("reply:longer-there");
  saveDraft("reply:longer-there", "the bracket.");
  assert.equal((await shorter).value, "Fit the bracket. Then the cable.");
  assert.equal(
    loadDraft("reply:longer-there")?.attempt,
    "elsewhere-reply:longer-there",
  );
  assert.equal(
    server.get("reply:longer-there")?.attempt,
    "elsewhere-reply:longer-there",
  );

  writtenElsewhere("reply:space-here", "Fit the bracket.");
  const spaced = told("reply:space-here");
  saveDraft("reply:space-here", "Fit the bracket. ");
  assert.equal((await spaced).value, "Fit the bracket. ");

  // As two devices join the same words, each puts its own last.
  writtenElsewhere("reply:both", "Fit the bracket.\n\nMeasure it.\n\nThen the cable.");
  const joined = told("reply:both");
  saveDraft("reply:both", "Then the cable.\n\nFit the bracket. Twice.");
  assert.equal(
    (await joined).value,
    "Measure it.\n\nThen the cable.\n\nFit the bracket. Twice.",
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
  const ctx = "widget:launch:fleet";
  writtenElsewhere(ctx, "Theirs.", { repo: "leaf", branch: "theirs" });
  const joined = told(ctx);
  saveDraft(ctx, "Mine.", { model: "small", branch: "mine" });
  assert.deepEqual(await joined, {
    value: "Theirs.\n\nMine.",
    payload: { repo: "leaf", model: "small", branch: "mine" },
  });

  // The other copy already holds these words, but not what stands beside them.
  writtenElsewhere(`${ctx} held`, "Fit the bracket. Then the cable.", { over: "a" });
  const held = told(`${ctx} held`);
  saveDraft(`${ctx} held`, "Fit the bracket.", { over: "a", typed: true });
  const kept = {
    value: "Fit the bracket. Then the cable.",
    payload: { over: "a", typed: true },
  };
  assert.deepEqual(await held, kept);
  assert.deepEqual(server.get(`${ctx} held`)?.payload, kept.payload);

  // Words given back to a box the user has begun.
  saveDraft(`${ctx} back`, "Begun since.", { over: "b" });
  giveBackWords(`${ctx} back`, "Refused.", { over: "a", typed: true });
  assert.deepEqual(loadDraft(`${ctx} back`)?.payload, { over: "b", typed: true });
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
  /** @type {(sent: boolean) => void} */
  let accept = () => {};
  const sending = sendDraft(
    "reply:sending",
    () => true,
    () => new Promise((resolve) => (accept = resolve)),
  );
  const answered = told("reply:sending");
  const release = held;
  held = null;
  for (const answer of release) answer();
  assert.equal((await answered).value, "Words another tab wrote.");
  accept(true);
  await sending;
  assert.equal(loadDraft("reply:sending")?.text, "Words another tab wrote.");
  assert.equal(server.get("reply:sending")?.text, "Words another tab wrote.");
});

test("a draft put away has the server refuse the words it went over, unless they're being sent", async () => {
  for (const isSent of [false, true]) {
    const ctx = `widget:choose:${isSent ? "sent" : "saved"}`;
    held = [];
    saveDraft(ctx, "By boat");
    const over = loadDraft(ctx)?.attempt;
    /** @type {(sent: boolean) => void} */
    let accept = () => {};
    const sending =
      isSent &&
      sendDraft(
        ctx,
        () => true,
        () => new Promise((resolve) => (accept = resolve)),
      );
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
    accept(true);
    await sending;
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
    /** @type {(sent: null) => void} */
    let refuse = () => {};
    const sending = sendDraft(
      ctx,
      () => true,
      () => new Promise((resolve) => (refuse = resolve)),
    );
    writtenElsewhere(ctx, "Written elsewhere.");
    const release = held ?? [];
    held = null;
    for (const answer of release) answer();
    getService(Drafts).hearDrafts({ store: "store", version });
    await writesSettled();
    refuse(null);
    await sending;
    assert.equal(loadDraft(ctx)?.text, left);
  }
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
  void sendDraft(
    "reply:leaving",
    () => true,
    () => new Promise(() => {}),
  );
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
  let resolveSend = () => {};
  const sending = sendDraft(
    "reply:stranded-send",
    () => true,
    () => new Promise((resolve) => (resolveSend = resolve)),
  );
  assert.equal(leave(), false);
  unreachable = false;
  resolveSend(true);
  await sending;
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
  giveBackWords("comment:reacted", "", passage, { under: "reply:reacted" });
  assert.equal(loadDraft("comment:reacted")?.text, "Also check the cap.");
  assert.deepEqual(loadDraft("comment:reacted")?.payload, passage);
  assert.equal(loadDraft("reply:reacted"), null);
  giveBackWords("comment:untouched", "", passage, { under: "reply:none" });
  assert.equal(loadDraft("comment:untouched"), null);
});

/** Has this document look at the server and read the drafts it holds, as a look that
 * finds their version moved does, until the draft at `ctx` reads `text`.
 * @param {string} ctx @param {string} text */
const lookedFor = async (ctx, text) => {
  getService(Drafts).hearDrafts({ store: "store", version });
  for (let turn = 0; readAtom(draftAtom(ctx))?.text !== text && turn < 100; turn += 1)
    await new Promise((resolve) => setTimeout(resolve));
};

// A box open on a draft follows its reading, so another tab's words reach it, and a box
// opened once every view of the draft has gone reads the draft as it now stands.
test("a draft's reading follows another tab's writes, with a view open on it or none", async () => {
  const ctx = "reply:followed";
  /** @type {(string | null)[]} */
  const heard = [];
  const off = watchDraft(ctx, (value) => heard.push(value));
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
  /** @type {() => void} */
  let refuse = () => {};
  const sending = sendDraft(
    ctx,
    () => true,
    () => new Promise((resolve) => (refuse = () => resolve(null))),
    true,
  );
  saveDraft(ctx, "Second thought");
  /** @type {{value: string | null, ahead: string | undefined}[]} */
  const heard = [];
  const off = watchDraft(ctx, (value, _payload, ahead) => heard.push({ value, ahead }));
  refuse();
  await sending;
  off();
  assert.deepEqual(heard, [
    { value: "First draft\n\nSecond thought", ahead: "First draft\n\n" },
  ]);
  await writesSettled();
});

// A box stops showing words as it sends them, and the send's acceptance settles them;
// lifting the mask and settling are one change, so the words never stand in the box
// again on the way.
test("an accepted send never shows its words in their box again", async () => {
  const ctx = "reply:accepted";
  saveDraft(ctx, "Sent words.");
  await writesSettled();
  /** @type {(string | null)[]} */
  const heard = [];
  const off = watchDraft(ctx, (value) => heard.push(value));
  await sendDraft(
    ctx,
    () => true,
    async () => true,
  );
  await writesSettled();
  off();
  assert.deepEqual([...new Set(heard)], [null]);
  assert.equal(loadDraft(ctx), null);
});

test("DraftHost unifies prefix hosts and watchDraft resume hosts", async () => {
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

  const offStatic = watchDraft("host:static", () => {}, {
    input: staticField,
    resume: () => ({ where: staticField, input: () => staticField }),
  });
  const offDynamic = watchDraft("host:dynamic", () => {}, {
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

    // Prefix host handles standsOnDraft, closeDraft, showDraft, and custom reveal.
    frameEl.focus();
    assert.equal(standsOnDraft("prefix:framed"), true);
    assert.equal(standsOnDraft("host:static"), false);
    closeDraft("prefix:framed");
    assert.equal(closed, true);

    let arrivedVia = null;
    const resume = createWritingResume({
      arriveEditor: async (resolve, { onFrame }) => {
        arrivedVia = resolve();
        return onFrame ? (arrivedVia?.frame?.() ?? null) : null;
      },
    });
    assert.equal(await resume.showDraft("prefix:framed"), true);
    assert.equal(arrivedVia?.frame?.(), frameEl);

    // Prefix host takes precedence over an exact host for the same context.
    arrivedVia = null;
    const offOverlap = watchDraft("prefix:item", () => {}, {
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

    // Exact host from watchDraft({ resume }) resolves through arriveEditor,
    // while showDraft declines hosts whose destination declares no frame.
    assert.equal(await resume.showDraft("host:static"), false);
    await resume.resumeDraft("host:static");
    assert.equal(arrivedVia?.where, staticField);

    // Double-unsubscribing an earlier editor must not wipe a newly subscribed editor.
    offStatic();
    const offStatic2 = watchDraft("host:static", () => {}, {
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
      watchDraft(`reply:wakes-${drafts}-${index}`, hear(`view ${index}`)),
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
      watchDraft(`reply:typed-${boxes}-${index}`, () => {}, { input }),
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
  const off = watchDraft(
    PAGE_DRAFT,
    (value) => {
      current = value ?? "";
      field.value = current;
    },
    {
      input: field,
      resume: () => ({ where: field, input: () => field }),
    },
  );
  const resume = createWritingResume({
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
  getService(Drafts).hearDrafts({ store: "store", version: version + 5 });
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

  closeServices();
  const close = provideDocumentLayer(document, coreServicesLayer);
  t.after(() => {
    globalThis.fetch = realFetch;
    close();
    closeServices = provideDocumentLayer(document, coreServicesLayer);
  });

  getService(Drafts).hearDrafts({ store: "store", version });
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

  close();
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
    watchDraft(ctxA, () => {}, { input: fieldA }),
    watchDraft(ctxB, () => {}, { input: fieldB }),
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
  offs.push(watchDraft(ctxA, () => {}, { input: fresh }));
  assert.deepEqual([fresh.selectionStart, fresh.selectionEnd], [2, 2]);
  fresh.remove();

  await writesSettled();
  writtenElsewhere(ctxA, "written elsewhere");
  getService(Drafts).hearDrafts({ store: "store", version });
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(savedWritingSelection(ctxA), null);
  // Re-saving over another tab's attempt (as openedRewrite does) does not re-bind the old caret.
  saveDraft(ctxA, "written elsewhere", { over: "v2" });
  assert.equal(savedWritingSelection(ctxA), null);
  const afterRemote = makeField("written elsewhere", 17);
  offs.push(watchDraft(ctxA, () => {}, { input: afterRemote }));
  assert.deepEqual([afterRemote.selectionStart, afterRemote.selectionEnd], [17, 17]);
  afterRemote.remove();

  // Settling an earlier in-flight send leaves a newer edit's selection intact.
  const gate = Promise.withResolvers();
  const sending = sendDraft(
    ctxB,
    () => true,
    () => gate.promise,
  );
  saveDraft(ctxB, "newer words");
  fieldB.value = "newer words";
  fieldB.setSelectionRange(4, 4);
  fieldB.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  gate.resolve(true);
  await sending;
  assert.deepEqual(savedWritingSelection(ctxB), [4, 4, "none"]);

  // Sending a reply clears its selection to null (even after ArrowRight while empty)
  // while keeping Resume writing on the reply context after acceptance.
  const sentGate = Promise.withResolvers();
  sendMessage(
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
  sentGate.resolve(true);
  await sentGate.promise;
  assert.equal(currentWritingPlace()?.context, ctxB);
  assert.equal(currentWritingPlace()?.selection, null);

  // Another tab writing into that reply after send lands at its end rather than [0, 0].
  await writesSettled();
  writtenElsewhere(ctxB, "from elsewhere");
  getService(Drafts).hearDrafts({ store: "store", version });
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(savedWritingSelection(ctxB), null);
  /** @type {unknown} */
  let arrivedCaret = null;
  const resume = createWritingResume({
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
  getService(Drafts).hearDrafts({ store: "store", version });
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
  const offB = watchDraft(ctxB, () => {}, { input: fieldB });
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
