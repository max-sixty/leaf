/* `<lf-inbox>` pure data rules (`packages/inbox/widgets/inbox-model.js`): flattening
 * `ServedLivePage.questions`, host rewriting via `lib/same-host-url.js`, `?focus=`
 * and open-page URLs, snooze signatures, filtering, next-key selection, and warm-iframe
 * prefetch candidates. */

import assert from "node:assert/strict";
import test from "node:test";

import {
  buildFocusUrl,
  buildOpenPageUrl,
  flattenLiveDecisions,
  focusTargetFor,
  isSnoozed,
  nextKeyAfter,
  partitionDecisions,
  prefetchCandidates,
  provenanceLabel,
  snoozeSignature,
  toggleSnoozed,
} from "../../packages/inbox/widgets/inbox-model.js";

const BASE = { protocol: "http:", hostname: "leaf.maxroos.com" };

function livePage(overrides = {}) {
  return {
    page_key: "p1",
    url: "http://127.0.0.1:41001/p1/?t=secret",
    title: "Retry Backoff Review",
    claim_session: "s1",
    session_name: "auth-retry",
    session_cwd: "/Users/max/workspace/leaf",
    agent: "Claude",
    activity: {
      presence: "here",
      state: "idle",
      reason: null,
      intervention: null,
      detail: "",
      detail_source: null,
      counts: { running: 0, waiting: 0, stalled: 0, undelivered: 0 },
      ts: "2026-12-23T18:00:00Z",
    },
    questions: [
      {
        id: "widget:choice-1",
        kind: "widget",
        title: "Pick backoff schedule",
        target: "dec-backoff",
        thread: null,
      },
    ],
    threads: { open: 0, unread: 0 },
    ...overrides,
  };
}

test("flattenLiveDecisions splits multi-question pages and orders active sessions first", () => {
  const stranded = livePage({
    page_key: "p0",
    title: "Alpha Stranded",
    activity: { ...livePage().activity, presence: "gone" },
    questions: [
      {
        id: "widget:q0",
        kind: "widget",
        title: "Old question",
        target: "dec-0",
        thread: null,
      },
    ],
  });
  const active = livePage({
    page_key: "p1",
    title: "Retry Backoff Review",
    questions: [
      {
        id: "widget:q1",
        kind: "widget",
        title: "Schedule?",
        target: "dec-1",
        thread: null,
      },
      {
        id: "message:m1",
        kind: "message",
        title: "Clarify cap?",
        target: null,
        thread: "t42",
      },
    ],
  });

  const items = flattenLiveDecisions([stranded, active]);
  assert.deepEqual(
    items.map((d) => d.key),
    ["p1:widget:q1", "p1:message:m1", "p0:widget:q0"],
  );
  assert.equal(focusTargetFor(items[0]), "dec-1");
  assert.equal(focusTargetFor(items[1]), "thread:t42");
  assert.equal(provenanceLabel(items[0]), "Retry Backoff Review · auth-retry");
});

test("buildFocusUrl and buildOpenPageUrl rewrite host via shared same-host-url helper", () => {
  const [d] = flattenLiveDecisions([livePage()]);
  assert.equal(
    buildFocusUrl(d, BASE),
    "http://leaf.maxroos.com:41001/p1/?t=secret&focus=dec-backoff",
  );
  assert.equal(
    buildOpenPageUrl(d, BASE),
    "http://leaf.maxroos.com:41001/p1/?t=secret#dec-backoff",
  );
});

test("snooze signature resurfaces automatically when question changes", () => {
  const [d1] = flattenLiveDecisions([livePage()]);
  const { next: snoozed, nowSnoozed } = toggleSnoozed({}, d1);
  assert.equal(nowSnoozed, true);
  assert.equal(isSnoozed(d1, snoozed), true);
  assert.equal(snoozeSignature(d1), "widget:choice-1:Pick backoff schedule");

  const [d2] = flattenLiveDecisions([
    livePage({
      questions: [
        {
          id: "widget:choice-1",
          kind: "widget",
          title: "Pick updated backoff schedule",
          target: "dec-backoff",
          thread: null,
        },
      ],
    }),
  ]);
  assert.equal(isSnoozed(d2, snoozed), false);

  const { next: unsnoozed, nowSnoozed: second } = toggleSnoozed(snoozed, d1);
  assert.equal(second, false);
  assert.equal(isSnoozed(d1, unsnoozed), false);
});

test("partitionDecisions filters and separates snoozed items; prefetch skips active page", () => {
  const items = flattenLiveDecisions([
    livePage({
      page_key: "p1",
      title: "Alpha",
      questions: [
        {
          id: "widget:q1",
          kind: "widget",
          title: "Retry schedule",
          target: "d1",
          thread: null,
        },
        {
          id: "widget:q2",
          kind: "widget",
          title: "Rollout guards",
          target: "d2",
          thread: null,
        },
      ],
    }),
    livePage({
      page_key: "p2",
      url: "http://127.0.0.1:41002/p2/?t=s",
      title: "Beta",
      questions: [
        {
          id: "widget:q3",
          kind: "widget",
          title: "Roaring bitmaps",
          target: "d3",
          thread: null,
        },
      ],
    }),
    livePage({
      page_key: "p3",
      url: "http://127.0.0.1:41003/p3/?t=s",
      title: "Gamma",
      questions: [
        {
          id: "widget:q4",
          kind: "widget",
          title: "Callout tokens",
          target: "d4",
          thread: null,
        },
      ],
    }),
  ]);

  const { next: snoozed } = toggleSnoozed({}, items[3]);
  const part = partitionDecisions(items, snoozed, "");
  assert.deepEqual(
    part.open.map((d) => d.key),
    ["p1:widget:q1", "p1:widget:q2", "p2:widget:q3"],
  );
  assert.deepEqual(
    part.snoozedItems.map((d) => d.key),
    ["p3:widget:q4"],
  );

  const filtered = partitionDecisions(items, snoozed, "roaring");
  assert.deepEqual(
    filtered.open.map((d) => d.key),
    ["p2:widget:q3"],
  );

  assert.equal(nextKeyAfter(part.open, "p1:widget:q1"), "p1:widget:q2");
  assert.equal(nextKeyAfter(part.open, "p2:widget:q3"), "p1:widget:q2");
  assert.equal(nextKeyAfter([part.open[0]], "p1:widget:q1"), null);

  const prefetched = prefetchCandidates(items, "p1:widget:q1", 2);
  assert.deepEqual(
    prefetched.map((d) => d.pageKey),
    ["p2", "p3"],
  );
});

test("createEmbedStagePool drops evicted frames so reopening a page posts the new target", async () => {
  const { createEmbedStagePool } = await import("/runtime/lib/embed-stage.js");
  const container = document.createElement("div");
  const controller = new AbortController();
  const focusMeta = new WeakMap();
  const posted = [];

  const pool = createEmbedStagePool({
    container,
    frameClass: "lf-inbox-frame",
    signal: controller.signal,
    maxFrames: 2,
    onLoad: (entry) => {
      const meta = focusMeta.get(entry);
      if (meta) pool.postFocus(entry, { ...meta, land: true });
    },
    onReturn: () => {},
    focusFrame: () => true,
  });

  const attachSpy = (entry) => {
    Object.defineProperty(entry.iframe, "contentWindow", {
      configurable: true,
      value: {
        postMessage: (msg, origin) => posted.push({ key: entry.key, msg, origin }),
      },
    });
  };

  try {
    // Open page A on q1, then fill and exceed the 2-frame pool so A is evicted.
    const a1 = pool.ensure({
      key: "pA",
      title: "Page A",
      url: "http://127.0.0.1:41001/pA/?focus=q1",
      onCreate: (entry) => {
        focusMeta.set(entry, { target: "q1", expanded: false });
      },
    });
    attachSpy(a1);
    pool.activate("pA");
    a1.iframe.dispatchEvent(new Event("load"));

    const b = pool.ensure({
      key: "pB",
      title: "Page B",
      url: "http://127.0.0.1:41002/pB/?focus=qb",
      onCreate: (entry) => {
        focusMeta.set(entry, { target: "qb", expanded: false });
      },
    });
    attachSpy(b);
    pool.activate("pB");

    const c = pool.ensure({
      key: "pC",
      title: "Page C",
      url: "http://127.0.0.1:41003/pC/?focus=qc",
      onCreate: (entry) => {
        focusMeta.set(entry, { target: "qc", expanded: false });
      },
    });
    attachSpy(c);
    pool.activate("pC");
    assert.equal(pool.has("pA"), false);

    // Reopen page A on q2: must create a new frame and post target q2, not stale q1.
    posted.length = 0;
    const a2 = pool.ensure({
      key: "pA",
      title: "Page A",
      url: "http://127.0.0.1:41001/pA/?focus=q2",
      onCreate: (entry) => {
        focusMeta.set(entry, { target: "q2", expanded: false });
      },
    });
    assert.notEqual(a2, a1);
    attachSpy(a2);
    pool.activate("pA");
    a2.iframe.dispatchEvent(new Event("load"));

    const focusMessages = posted.filter((p) => p.msg.kind === "focus");
    assert.equal(focusMessages.length, 1);
    assert.equal(focusMessages[0].msg.target, "q2");
  } finally {
    controller.abort();
    pool.dispose();
  }
});
