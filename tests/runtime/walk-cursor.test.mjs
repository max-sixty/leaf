import assert from "node:assert/strict";
import test from "node:test";

const {
  IDLE,
  beginStep,
  onInputEvent,
  onLetGoEvent,
  onLocationEvent,
  readParked,
  settleStep,
} = await import("/runtime/records/walk-cursor.js");

const counter = () => {
  let n = 0;
  return () => ++n;
};

test("single-stop settled stay-put and in-flight reuse", () => {
  const nextToken = counter();
  // Settled on the only stop -> stay without starting a flight.
  const stay = beginStep(IDLE, {
    walk: "thread",
    dir: 1,
    stops: ["t1"],
    nextToken,
    resolveSettled: () => ({ current: "t1", next: "t1" }),
  });
  assert.deepEqual(stay.outcome, { kind: "stay", target: "t1" });
  assert.equal(stay.state.tag, "idle");

  // Explicit stay: false (e.g. `m` from thread wrapper to a specific message inside it)
  // still runs arrival instead of staying put.
  const forceArrive = beginStep(IDLE, {
    walk: "queue",
    dir: 1,
    stops: ["thread:t1"],
    nextToken,
    resolveSettled: () => ({ current: "thread:t1", next: "thread:t1", stay: false }),
  });
  assert.deepEqual(forceArrive.outcome, {
    kind: "arrive",
    token: 1,
    target: "thread:t1",
  });

  // Second press while already arriving at the only stop reuses the active flight.
  const reused = beginStep(forceArrive.state, {
    walk: "queue",
    dir: 1,
    stops: ["thread:t1"],
    nextToken,
    resolveSettled: () => {
      throw new Error("should not read settled origin while in flight");
    },
  });
  assert.deepEqual(reused.outcome, { kind: "reuse", token: 1, target: "thread:t1" });
  assert.equal(reused.state, forceArrive.state);
});

test("rapid chaining steps from in-flight target, tracks left drafts, and ignores stale settlements", () => {
  const nextToken = counter();
  const stops = ["draft:a", "draft:b", "t3"];
  const isDraft = (key) => key.startsWith("draft:");

  // Start settled on draft:a -> step 1 heads to draft:b (records draft:a as left).
  const step1 = beginStep(IDLE, {
    walk: "thread",
    dir: 1,
    stops,
    nextToken,
    trackLeft: isDraft,
    resolveSettled: () => ({ current: "draft:a", next: "draft:b" }),
  });
  assert.deepEqual(step1.outcome, { kind: "arrive", token: 1, target: "draft:b" });

  // Rapid second press before step 1 settles -> steps from draft:b to t3 (records draft:b too).
  const step2 = beginStep(step1.state, {
    walk: "thread",
    dir: 1,
    stops,
    nextToken,
    trackLeft: isDraft,
    resolveSettled: () => {
      throw new Error("should step from in-flight target");
    },
  });
  assert.deepEqual(step2.outcome, { kind: "arrive", token: 2, target: "t3" });

  // Stale settlement for token 1 is ignored and leaves step 2 intact.
  const stale = settleStep(step2.state, 1, false);
  assert.equal(stale.active, false);
  assert.deepEqual(stale.closeLeft, []);
  assert.equal(stale.state, step2.state);

  // Settlement for token 2 returns idle and closes both left drafts.
  const done = settleStep(step2.state, 2, true);
  assert.equal(done.active, true);
  assert.equal(done.state.tag, "idle");
  assert.deepEqual(done.closeLeft, ["draft:a", "draft:b"]);

  // Cycling forward then immediately back onto the starting draft does not close it.
  const out = beginStep(IDLE, {
    walk: "thread",
    dir: 1,
    stops: ["draft:a", "t2"],
    nextToken,
    trackLeft: isDraft,
    resolveSettled: () => ({ current: "draft:a", next: "t2" }),
  });
  const back = beginStep(out.state, {
    walk: "thread",
    dir: -1,
    stops: ["draft:a", "t2"],
    nextToken,
    trackLeft: isDraft,
    resolveSettled: () => {
      throw new Error("should step from in-flight target");
    },
  });
  const backSettled = settleStep(back.state, back.outcome.token, true);
  assert.equal(backSettled.active, true);
  assert.deepEqual(backSettled.closeLeft, []);
});

test("a let-go while a step is in flight leaves the step to land, resuming from the let-go if it doesn't", () => {
  const nextToken = counter();
  const step = beginStep(IDLE, {
    walk: "thread",
    dir: 1,
    stops: ["t1", "draft:a"],
    nextToken,
    resolveSettled: () => ({ current: "t1", next: "draft:a" }),
  });
  // The arrival opens the comment's box, which closes the card the user stood in.
  const place = { kind: "placed", node: "card", place: "p1", thread: "t1" };
  const letGo = onLetGoEvent(step.state, place);
  assert.equal(letGo.tag, "stepping");
  const landed = settleStep(letGo, step.outcome.token, true);
  assert.equal(landed.active, true);
  // An arrival that doesn't land leaves the walk parked where the user let go.
  const missed = settleStep(letGo, step.outcome.token, false);
  assert.equal(missed.active, false);
  assert.deepEqual(missed.state, { tag: "parked", parked: place });
  assert.equal(onLetGoEvent(step.state, { kind: "clear" }).fallback, null);
});

test("in-flight retirement on modifiers, walk switch, non-walk input, and disappearing stop", () => {
  const nextToken = counter();
  const s1 = beginStep(IDLE, {
    walk: "thread",
    dir: 1,
    stops: ["t1", "t2", "t3"],
    nextToken,
    resolveSettled: () => ({ current: "t1", next: "t2" }),
  }).state;

  // Modifier keydown and same-walk key keep stepping alive.
  assert.equal(
    onInputEvent(s1, {
      leavingPage: false,
      scrollKey: false,
      modifier: true,
      keepsWalk: null,
    }),
    s1,
  );
  assert.equal(
    onInputEvent(s1, {
      leavingPage: false,
      scrollKey: false,
      modifier: false,
      keepsWalk: "thread",
    }),
    s1,
  );

  // Focus changes during an arrival do not clear stepping.
  assert.equal(onLocationEvent(s1, true), s1);

  // Unrelated input stops chaining so the next press reads settled origin, while
  // letting the in-flight arrival still settle and close stops it left behind.
  const leavingDraft = beginStep(IDLE, {
    walk: "thread",
    dir: 1,
    stops: ["draft:a", "t2", "t3"],
    nextToken,
    trackLeft: (key) => key.startsWith("draft:"),
    resolveSettled: () => ({ current: "draft:a", next: "t2" }),
  });
  const interrupted = onInputEvent(leavingDraft.state, {
    leavingPage: true,
    scrollKey: false,
    modifier: false,
    keepsWalk: null,
  });
  assert.equal(interrupted.tag, "stepping");
  assert.equal(interrupted.chaining, false);
  // Still lands -> active: true and draft:a closes.
  const settledAfterInput = settleStep(interrupted, leavingDraft.outcome.token, true);
  assert.equal(settledAfterInput.active, true);
  assert.equal(settledAfterInput.state.tag, "idle");
  assert.deepEqual(settledAfterInput.closeLeft, ["draft:a"]);
  // Pressing again before settlement does not chain, supersedes token 1, and carries leftStops.
  let settledAfterInterrupt = false;
  const superseded = beginStep(interrupted, {
    walk: "thread",
    dir: 1,
    stops: ["draft:a", "t2", "t3"],
    nextToken,
    trackLeft: (key) => key.startsWith("draft:"),
    resolveSettled: () => {
      settledAfterInterrupt = true;
      return { current: null, next: "t3" };
    },
  });
  assert.equal(settledAfterInterrupt, true);
  assert.equal(
    settleStep(superseded.state, leavingDraft.outcome.token, true).active,
    false,
  );
  const supersededSettled = settleStep(
    superseded.state,
    superseded.outcome.token,
    true,
  );
  assert.equal(supersededSettled.active, true);
  assert.deepEqual(supersededSettled.closeLeft, ["draft:a"]);

  // Non-leaving input mid-flight from a parked stop exposes fallback to readParked,
  // and a failed settlement restores parked.
  const parkedPlaced = onLetGoEvent(IDLE, {
    kind: "placed",
    node: "view",
    place: "para",
    thread: "t1",
  });
  const fromPark = beginStep(parkedPlaced, {
    walk: "thread",
    dir: 1,
    stops: ["t1", "t2"],
    nextToken,
    resolveSettled: () => ({ current: null, next: "t1" }),
  });
  const nonLeaving = onInputEvent(fromPark.state, {
    leavingPage: false,
    scrollKey: false,
    modifier: false,
    keepsWalk: null,
  });
  assert.deepEqual(
    readParked(nonLeaving, { isPlaceVisible: () => true, currentScrollChoice: 0 }),
    parkedPlaced.parked,
  );
  assert.deepEqual(
    settleStep(nonLeaving, fromPark.outcome.token, false).state,
    parkedPlaced,
  );
  // Real focus on a target clears the held fallback without dropping the in-flight token.
  const focusedTarget = onLocationEvent(nonLeaving, true);
  assert.equal(
    readParked(focusedTarget, { isPlaceVisible: () => true, currentScrollChoice: 0 }),
    null,
  );
  assert.equal(settleStep(focusedTarget, fromPark.outcome.token, true).active, true);

  // Switching walks or losing the target stop falls back to resolveSettled.
  let settledCalled = false;
  const switched = beginStep(s1, {
    walk: "queue",
    dir: 1,
    stops: ["q1", "q2"],
    nextToken,
    resolveSettled: () => {
      settledCalled = true;
      return { current: null, next: "q1" };
    },
  });
  assert.equal(settledCalled, true);
  assert.equal(switched.outcome.kind, "arrive");
  assert.equal(switched.outcome.target, "q1");

  let droppedCalled = false;
  const dropped = beginStep(s1, {
    walk: "thread",
    dir: 1,
    stops: ["t1", "t3"],
    nextToken,
    resolveSettled: () => {
      droppedCalled = true;
      return { current: null, next: "t3" };
    },
  });
  assert.equal(droppedCalled, true);
  assert.equal(dropped.outcome.kind, "arrive");
  assert.equal(dropped.outcome.target, "t3");
});

test("parked state survives chrome-list peeks and scroll anchoring, and retires on real moves", () => {
  // Placeless thread parked at scrollChoice 5.
  const parkedGeneral = onLetGoEvent(IDLE, {
    kind: "placeless",
    thread: "g2",
    scrollChoice: 5,
  });
  assert.equal(parkedGeneral.tag, "parked");

  // Peeking at a chrome list (non-target focus + Escape out of chrome) preserves parked.
  const inList = onLocationEvent(parkedGeneral, false);
  const afterListEscape = onLetGoEvent(inList, { kind: "chrome" });
  assert.equal(afterListEscape, parkedGeneral);

  // Scroll anchoring leaves scrollChoices unchanged -> parked remains valid.
  const kept = readParked(afterListEscape, {
    isPlaceVisible: () => true,
    currentScrollChoice: 5,
  });
  assert.deepEqual(kept, { kind: "placeless", thread: "g2", scrollChoice: 5 });

  // Reader-chosen scroll expires placeless parked target.
  assert.equal(
    readParked(afterListEscape, {
      isPlaceVisible: () => true,
      currentScrollChoice: 6,
    }),
    null,
  );

  // A failed arrival from a parked stop restores the parked target.
  const failedFromPark = beginStep(parkedGeneral, {
    walk: "thread",
    dir: 1,
    stops: ["g1", "g2"],
    nextToken: counter(),
    resolveSettled: () => ({ current: null, next: "g2" }),
  });
  assert.equal(failedFromPark.state.tag, "stepping");
  const restored = settleStep(
    failedFromPark.state,
    failedFromPark.outcome.token,
    false,
  );
  assert.equal(restored.active, false);
  assert.deepEqual(restored.state, parkedGeneral);

  // Native scroll key immediately retires placeless parked target, but not placed.
  assert.equal(
    onInputEvent(parkedGeneral, {
      leavingPage: false,
      scrollKey: true,
      modifier: false,
      keepsWalk: null,
    }).tag,
    "idle",
  );

  // Placed parked target survives scroll key while visible, retires when offscreen or left.
  const placed = onLetGoEvent(IDLE, {
    kind: "placed",
    node: "view",
    place: "para",
    thread: "t2",
  });
  assert.equal(
    onInputEvent(placed, {
      leavingPage: false,
      scrollKey: true,
      modifier: false,
      keepsWalk: null,
    }),
    placed,
  );
  assert.equal(onLetGoEvent(placed, { kind: "chrome" }), placed);
  assert.equal(
    readParked(placed, { isPlaceVisible: () => false, currentScrollChoice: 5 }),
    null,
  );
  assert.equal(onLocationEvent(placed, true).tag, "idle");
  assert.equal(
    onInputEvent(placed, {
      leavingPage: true,
      scrollKey: false,
      modifier: false,
      keepsWalk: null,
    }).tag,
    "idle",
  );
  assert.equal(onLetGoEvent(placed, { kind: "clear" }).tag, "idle");
});

test("beginStep with an explicit target jumps cleanly mid-flight and from settled", () => {
  const nextToken = counter();
  const stops = ["d1", "t1", "t2", "t3"];
  const trackLeft = (key) => key.startsWith("d");

  // Starting from a settled draft, jumping directly to t3 tracks the left draft.
  const jump1 = beginStep(IDLE, {
    walk: "thread",
    dir: 1,
    target: "t3",
    stops,
    nextToken,
    trackLeft,
    resolveSettled: () => ({ current: "d1", next: "t1" }),
  });
  assert.deepEqual(jump1.outcome, { kind: "arrive", token: 1, target: "t3" });
  assert.deepEqual(jump1.state.leftStops, ["d1"]);

  // Clicking the same pip mid-flight reuses the in-flight arrival instead of stepping by dir.
  const sameTarget = beginStep(jump1.state, {
    walk: "thread",
    dir: 1,
    target: "t3",
    stops,
    nextToken,
    trackLeft,
    resolveSettled: () => {
      throw new Error("should not resolve settled while chaining");
    },
  });
  assert.deepEqual(sameTarget.outcome, { kind: "reuse", token: 1, target: "t3" });

  // Clicking a different pip mid-flight supersedes the earlier flight and ignores dir.
  const jump2 = beginStep(jump1.state, {
    walk: "thread",
    dir: 1,
    target: "t1",
    stops,
    nextToken,
    trackLeft,
    resolveSettled: () => {
      throw new Error("should not resolve settled while chaining");
    },
  });
  assert.deepEqual(jump2.outcome, { kind: "arrive", token: 2, target: "t1" });
  assert.equal(settleStep(jump2.state, 1, true).active, false);
  const landed = settleStep(jump2.state, 2, true);
  assert.equal(landed.active, true);
  assert.deepEqual(landed.closeLeft, ["d1"]);

  // A target missing from stops returns empty without disturbing idle/non-chaining state.
  const missing = beginStep(jump2.state, {
    walk: "thread",
    dir: 1,
    target: "gone",
    stops,
    nextToken,
    resolveSettled: () => ({ current: null, next: "t1" }),
  });
  assert.deepEqual(missing.outcome, { kind: "empty" });
  assert.equal(missing.state.chaining, false);
});

test("beginStep reports wrapped on settled, rapid-chained, and single-stop wraps only", () => {
  const nextToken = counter();
  const stops = ["q1", "q2"];

  // Entering from off-stop is not a wrap.
  const enter = beginStep(IDLE, {
    walk: "queue",
    dir: 1,
    stops,
    nextToken,
    resolveSettled: () => ({ current: null, next: "q1", stay: false }),
  });
  assert.equal(enter.wrapped, false);

  // Chaining q1 -> q2 is within bounds; chaining q2 -> q1 wraps; chaining q1 -> q2 backward wraps.
  const inBounds = beginStep(enter.state, {
    walk: "queue",
    dir: 1,
    stops,
    nextToken,
    resolveSettled: () => {
      throw new Error("should chain");
    },
  });
  assert.equal(inBounds.outcome.target, "q2");
  assert.equal(inBounds.wrapped, false);

  const chainForwardWrap = beginStep(inBounds.state, {
    walk: "queue",
    dir: 1,
    stops,
    nextToken,
    resolveSettled: () => {
      throw new Error("should chain");
    },
  });
  assert.equal(chainForwardWrap.outcome.target, "q1");
  assert.equal(chainForwardWrap.wrapped, true);

  const chainBackwardWrap = beginStep(chainForwardWrap.state, {
    walk: "queue",
    dir: -1,
    stops,
    nextToken,
    resolveSettled: () => {
      throw new Error("should chain");
    },
  });
  assert.equal(chainBackwardWrap.outcome.target, "q2");
  assert.equal(chainBackwardWrap.wrapped, true);

  // Settled wrap past either end reports wrapped; explicit target jump never wraps.
  const settledWrap = beginStep(IDLE, {
    walk: "queue",
    dir: 1,
    stops,
    nextToken,
    resolveSettled: () => ({ current: "q2", next: "q1", stay: false }),
  });
  assert.equal(settledWrap.wrapped, true);

  const explicitJump = beginStep(IDLE, {
    walk: "queue",
    dir: 1,
    target: "q1",
    stops,
    nextToken,
    resolveSettled: () => ({ current: "q2", next: "q1", stay: false }),
  });
  assert.equal(explicitJump.wrapped, false);

  // Single-stop settled and in-flight reuse both wrap.
  const only = beginStep(IDLE, {
    walk: "queue",
    dir: 1,
    stops: ["q1"],
    nextToken,
    resolveSettled: () => ({ current: "q1", next: "q1", stay: false }),
  });
  assert.equal(only.wrapped, true);
  const onlyReuse = beginStep(only.state, {
    walk: "queue",
    dir: 1,
    stops: ["q1"],
    nextToken,
    resolveSettled: () => {
      throw new Error("should chain");
    },
  });
  assert.equal(onlyReuse.outcome.kind, "reuse");
  assert.equal(onlyReuse.wrapped, true);
});
