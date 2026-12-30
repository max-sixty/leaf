/* What the floating panel's empty field says and offers at its end
 * (panel/field-readings.js), from the moment's facts. */
import assert from "node:assert/strict";
import test from "node:test";
import { passingWords, readField } from "/runtime/panel/field-readings.js";
import { leafText, wordsText } from "/runtime/base/voice.js";

/** A press one of whose keys would make it from where focus sits.
 *  @param {string} word */
const press = (word) => ({ word, keys: ["k"], run: () => {} });
const CLOSE = press("Close");
const NEXT_CHANGE = press("Next change");
const NEXT_MATCH = press("Next match");
const NEXT_QUESTION = press("Next question");
const NEXT_THREAD = press("Next thread");
const REOPEN = press("Reopen");

// The page's field at rest under a keyboard: nothing of the user's stands, so the
// status claims it.
const facts = (over = {}) => ({
  thread: false,
  keys: true,
  writing: false,
  error: null,
  selected: null,
  notice: null,
  goTo: null,
  still: false,
  standing: () => [],
  destination: () => leafText(over.thread ? "Reply…" : "Comment…"),
  status: () => [leafText("Running the browser suite")],
  close: () => null,
  walkPress: () => null,
  pagePress: () => null,
  ...over,
});
const said = (moment) => wordsText(readField(moment).words);

// Every reading's facts at once, on an older version.
const everything = {
  error: { message: "v3 not loaded" },
  writing: true,
  selected: "“the queue fills”",
  notice: { message: "Updated to v4", press: null, owned: false },
  standing: () => [leafText("v1 of 2")],
};

test("the status is the page field's own words, after where the user stands", () => {
  const reading = readField(
    facts({ standing: () => [leafText("v1 of 2")], pagePress: () => NEXT_QUESTION }),
  );
  assert.equal(reading.says, "status");
  assert.equal(wordsText(reading.words), "v1 of 2 · Running the browser suite");
  assert.deepEqual(
    [wordsText(reading.lead), reading.end, reading.offers],
    ["v1 of 2 · ", NEXT_QUESTION, false],
  );
  assert.equal(readField(facts()).end, "Comment…");
});

// A press none of whose keys would make it now leaves the end, unless it acts the same
// from anywhere, as Open latest does while the caret is in a box.
test("a press stands at the end where a key of its runs, or where it acts from anywhere", () => {
  const keyless = { ...NEXT_QUESTION, keys: [] };
  assert.equal(readField(facts({ pagePress: () => keyless })).end, "Comment…");
  const latest = { word: "Open latest", keys: [], anywhere: true, run: () => {} };
  assert.equal(readField(facts({ pagePress: () => latest })).end, latest);
  // A notice's own press holds the end even while it can't run, which then offers
  // nothing.
  const notice = {
    message: "Resolved",
    press: { ...NEXT_THREAD, keys: [] },
    owned: true,
  };
  assert.equal(readField(facts({ notice })).end, null);
});

// Standing words take a separator only where something follows them: none while a
// newer version waits and the status with it, which the field draws from the lead,
// and one before words selected on the page.
test("the field's standing words end where nothing follows them", () => {
  const ready = { standing: () => [leafText("v4 is ready")], status: () => [] };
  assert.equal(said(facts(ready)), "v4 is ready");
  assert.equal(wordsText(readField(facts(ready)).lead), "v4 is ready");
  assert.equal(
    said(facts({ ...ready, selected: "“the queue fills”" })),
    "v4 is ready · “the queue fills”",
  );
});

test("something of the user's takes the status's place while it stands, in order", () => {
  const ahead = [];
  const cleared = { ...everything };
  for (const [says, fact, none] of [
    ["error", "error", null],
    ["destination", "writing", false],
    ["selection", "selected", null],
    ["notice", "notice", null],
  ]) {
    assert.equal(readField(facts(cleared)).says, says, `after ${ahead.join(", ")}`);
    cleared[fact] = none;
    ahead.push(says);
  }
  assert.equal(readField(facts(cleared)).says, "status");
});

test("selected words name what a press on the field does, as at rest", () => {
  const selection = readField(facts({ selected: "“the queue fills”", goTo: "Thread" }));
  assert.deepEqual(
    [wordsText(selection.words), selection.end, selection.offers],
    ["Thread · “the queue fills”", "Comment…", true],
  );
  // A finger is shown nothing at the end, so the words say it.
  const touched = facts({ selected: "“the queue fills”", keys: false });
  assert.deepEqual(
    [said(touched), readField(touched).end],
    ["Comment on “the queue fills”", ""],
  );
  // An open thread's field says them too, where the panel gives it a finger's words.
  assert.equal(said({ ...touched, thread: true }), "Comment on “the queue fills”");
});

test("a thread keeps Reply beside its turn and Go-to word", () => {
  const thread = readField(facts({ thread: true }));
  assert.deepEqual(
    [thread.says, wordsText(thread.words), thread.end, thread.offers],
    ["turn", "", "Reply…", true],
  );
  const goTo = readField(facts({ thread: true, goTo: "No visible threads" }));
  assert.deepEqual([goTo.says, goTo.end], ["notice", "Reply…"]);
  const resolved = readField(
    facts({
      thread: true,
      destination: () => leafText("Reply to reopen…"),
      threadPress: () => REOPEN,
    }),
  );
  assert.deepEqual(
    [resolved.says, wordsText(resolved.words), resolved.end, resolved.offers],
    ["turn", "", REOPEN, false],
  );
  const resolvedFallback = readField(
    facts({ thread: true, destination: () => leafText("Reply to reopen…") }),
  );
  assert.deepEqual(
    [
      resolvedFallback.says,
      wordsText(resolvedFallback.words),
      resolvedFallback.end,
      resolvedFallback.offers,
    ],
    ["turn", "", "Reply to reopen…", true],
  );
});

test("to a finger a thread's field says at rest what it says once tapped", () => {
  const finger = {
    thread: true,
    keys: false,
    destination: () => leafText("Reply to reopen…"),
  };
  const rest = readField(facts(finger));
  assert.deepEqual(
    [rest.says, wordsText(rest.words), rest.end, rest.offers],
    ["turn", "Reply to reopen…", "", true],
  );
  assert.equal(said(facts({ ...finger, writing: true })), "Reply to reopen…");
  // In a mode too, since the tap ends the mode.
  assert.equal(said(facts({ ...finger, still: true })), "Reply to reopen…");
  // The page's field says the status to a finger as to a keyboard, and that it takes
  // words. A passing notice keeps the room for its own.
  const status = facts({ keys: false });
  assert.deepEqual(
    [said(status), readField(status).end],
    ["Running the browser suite", "Comment…"],
  );
  const notice = { message: "Link copied", press: null, owned: false };
  assert.equal(readField(facts({ keys: false, notice })).end, "");
});

test("a notice leads with nothing, a Go-to word with where the user stands", () => {
  const behind = facts({ ...everything, error: null, writing: false });
  assert.equal(said({ ...behind, selected: null }), "Updated to v4");
  const goTo = readField({
    ...behind,
    selected: null,
    notice: null,
    goTo: "Thread",
  });
  assert.equal(wordsText(goTo.words), "v1 of 2 · Thread");
  assert.equal(said(behind), "v1 of 2 · “the queue fills”");
});

test("while a mode stands the field's end offers its Close, on the page and in a thread", () => {
  const still = { still: true, close: () => CLOSE, pagePress: () => NEXT_QUESTION };
  const page = readField(facts(still));
  assert.deepEqual(
    [wordsText(page.words), page.end],
    ["Running the browser suite", CLOSE],
  );
  // Where Escape would close something over the mode first, the end says what writing
  // there does, which ends the mode.
  assert.equal(readField(facts({ ...still, close: () => null })).end, "Comment…");
  assert.equal(readField(facts({ ...still, keys: false })).end, "Comment…");
  const thread = readField(facts({ ...still, thread: true }));
  assert.deepEqual(
    [thread.says, wordsText(thread.words), thread.end],
    ["turn", "", CLOSE],
  );
  assert.equal(
    readField(facts({ ...still, error: { message: "v3 not loaded" } })).end,
    CLOSE,
  );
  // Words selected on the page are commented on in a box of their own.
  assert.equal(
    readField(facts({ ...still, selected: "“the queue fills”" })).end,
    "Comment…",
  );
  const resolved = {
    message: "Resolved “Retries”",
    press: NEXT_THREAD,
    owned: true,
    news: false,
  };
  assert.equal(
    readField(facts({ ...still, thread: true, notice: resolved })).end,
    NEXT_THREAD,
  );
});

test("a gesture's notice with a press says it over an error, and offers its press", () => {
  const resolved = {
    message: "Resolved “Retries”",
    press: NEXT_THREAD,
    owned: true,
    news: false,
  };
  const over = facts({ error: { message: "v3 not loaded" }, notice: resolved });
  assert.deepEqual(
    [said(over), readField(over).end],
    ["Resolved “Retries”", NEXT_THREAD],
  );
  assert.equal(readField(facts({ ...over, thread: true })).end, NEXT_THREAD);
  assert.equal(said({ ...over, writing: true }), "v3 not loaded");
  // News answers no gesture of the user's, so it leaves the error the field's words.
  const news = {
    message: "2 changes since v1",
    press: NEXT_THREAD,
    owned: true,
    news: true,
  };
  assert.equal(said({ ...over, notice: news }), "v3 not loaded");
});

test("words selected on the page are offered over an error, which comes back after", () => {
  const over = facts({
    keys: false,
    error: { message: "v3 not loaded" },
    selected: "“the queue fills”",
  });
  assert.equal(said(over), "Comment on “the queue fills”");
  assert.equal(said({ ...over, writing: true }), "v3 not loaded");
  assert.equal(said({ ...over, selected: null }), "v3 not loaded");
});

test("a gesture's notice whose press can't run yet keeps the end and the error", () => {
  // A Resolve's Undo before the log has the Resolve: the end offers nothing, not the
  // page's own press, which would read as the notice's.
  const waiting = {
    message: "All threads resolved",
    press: null,
    owned: true,
    news: false,
  };
  const moment = facts({
    error: { message: "v3 not loaded" },
    notice: waiting,
    pagePress: () => NEXT_THREAD,
  });
  assert.deepEqual(
    [said(moment), readField(moment).end],
    ["All threads resolved", null],
  );
  const unowned = { ...waiting, owned: false };
  assert.equal(
    readField(facts({ notice: unowned, pagePress: () => NEXT_THREAD })).end,
    NEXT_THREAD,
  );
});

test("a live walk's press stands at the page field's end beside the status", () => {
  const walking = {
    walkPress: () => NEXT_MATCH,
    pagePress: () => NEXT_QUESTION,
    close: () => CLOSE,
  };
  const afterStep = readField(facts(walking));
  assert.deepEqual([afterStep.says, afterStep.end], ["status", NEXT_MATCH]);
  // In Changes, stepping changes takes the end over Close; at rest Close holds.
  assert.equal(
    readField(facts({ ...walking, still: true, walkPress: () => NEXT_CHANGE })).end,
    NEXT_CHANGE,
  );
  assert.equal(
    readField(facts({ ...walking, still: true, walkPress: () => null })).end,
    CLOSE,
  );
  // A notice's own press, typing, quoted words, an error, and an open thread keep theirs.
  const resolved = {
    message: "Resolved “Retries”",
    press: NEXT_THREAD,
    owned: true,
    news: false,
  };
  assert.equal(readField(facts({ ...walking, notice: resolved })).end, NEXT_THREAD);
  assert.equal(readField(facts({ ...walking, writing: true })).end, "");
  assert.equal(
    readField(facts({ ...walking, selected: "“the queue fills”" })).end,
    "Comment…",
  );
  assert.equal(
    readField(facts({ ...walking, error: { message: "v3 not loaded" } })).end,
    "",
  );
  assert.equal(readField(facts({ ...walking, thread: true })).end, "Reply…");
});

test("the folded panel's peek says what passes, in the field's order", () => {
  const notice = { message: "Updated to v4", press: null, owned: false };
  const moment = facts({ notice, goTo: "Thread" });
  assert.equal(passingWords(moment), "Updated to v4");
  assert.equal(passingWords({ ...moment, notice: null }), "Thread");
  assert.equal(passingWords({ ...moment, notice: null, goTo: null }), null);

  // Passing notices stay out of active page and thread drafts while still readable for the folded peek.
  const pageDraft = readField(facts({ writing: true, notice }));
  assert.equal(pageDraft.says, "destination");
  const threadDraft = readField(facts({ thread: true, writing: true, notice }));
  assert.equal(threadDraft.says, "destination");
  assert.equal(passingWords(facts({ writing: true, notice })), "Updated to v4");

  // A refused key stands as an error in the field even when focused/writing.
  const refused = readField(
    facts({
      writing: true,
      error: { message: "Lost access — open the agent’s link in a new tab" },
    }),
  );
  assert.equal(refused.says, "error");
  assert.match(wordsText(refused.words), /Lost access/);

  // Annotation hide notice offers its press inline and reads on folded peek; standing
  // "Annotations hidden" remains once the notice expires.
  const showAnnotations = press("Show annotations");
  const hiddenNotice = readField(
    facts({
      standing: () => [leafSays("Annotations hidden")],
      notice: {
        message: "Annotations hidden",
        press: showAnnotations,
        owned: true,
        news: false,
      },
    }),
  );
  assert.deepEqual(
    [hiddenNotice.says, wordsText(hiddenNotice.words), hiddenNotice.end],
    ["notice", "Annotations hidden", showAnnotations],
  );
  assert.equal(
    passingWords(
      facts({ notice: { message: "Annotations hidden", press: null, owned: false } }),
    ),
    "Annotations hidden",
  );
  const afterNotice = readField(
    facts({ standing: () => [leafSays("Annotations hidden")] }),
  );
  assert.equal(afterNotice.says, "status");
  assert.match(wordsText(afterNotice.words), /^Annotations hidden · /);
});

test("a ringed target's comment hint stands when no walk, page press, or mode claims the end", () => {
  const target = {
    word: "Comment on playground…",
    keys: ["c"],
    hint: true,
    run: () => {},
  };
  assert.equal(readField(facts({ commentPress: () => target })).end, target);
  // Higher-priority offers still win over the target comment hint.
  assert.equal(
    readField(facts({ commentPress: () => target, pagePress: () => NEXT_QUESTION }))
      .end,
    NEXT_QUESTION,
  );
  assert.equal(
    readField(facts({ commentPress: () => target, walkPress: () => NEXT_THREAD })).end,
    NEXT_THREAD,
  );
  assert.equal(
    readField(facts({ commentPress: () => target, still: true, close: () => CLOSE }))
      .end,
    CLOSE,
  );
  // When no keys stand for comment.create (as under a finger), the panel keeps Comment….
  assert.equal(
    readField(facts({ commentPress: () => ({ ...target, keys: [] }), keys: false }))
      .end,
    "Comment…",
  );
});
