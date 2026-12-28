/* Compiled from traffic.ts by build/typescript.mjs; edit that file. */ /* One reading of what the page has sent and how much of it has come back, off the
   ledger the runtime paints on the root for exactly this reader. It is what the suite's
   waits ask (render_harness.py, `_until`); runtime/transport/traffic.ts says what each
   count means.

   The file is one function, whose source the harness hands `evaluate`
   (`READ_TRAFFIC`), so it reads any document, one no runtime has booted in included. A
   module a test calls would put a route on every page a test waits on, and each request
   of a routed page waits on the driver. */


() => {
  const ATTRIBUTE                                                = "data-lf-traffic";
  // What a page that has not booted, and so has painted no ledger, has sent.
  const NOTHING_SENT                       = {
    sends: 0,
    acked: 0,
    asked: 0,
    heard: 0,
    received: 0,
    applied: 0,
    pending: [],
  };
  const painted = document.documentElement.getAttribute(ATTRIBUTE);
  const {
    sends,
    acked,
    asked,
    heard,
    received,
    applied,
    pending,
  }                       = painted === null ? NOTHING_SENT : JSON.parse(painted);
  // A browser trip is over when every post the page issued has ended, the outbox holds
  // no attempt without an outcome, and the page has applied every state an answer
  // carried. Each part misses what the others name. A gesture's request failure ends its
  // post but not its delivery, because the outbox keeps the same attempt and retries;
  // `acked` alone would return on that ambiguous edge. A post that skips the outbox (a
  // bookkeeping event such as `read`, host/delivery.ts; the page's own `error` report
  // and a media upload, transport/server-client.ts) leaves `pending` empty while it is
  // still on the wire; `pending` alone returns before the server has it. And the page
  // adopts the server's reading of a gesture after its attempt leaves `pending`, once
  // the frame painting the gesture has drawn (host/state-application.ts), so a read
  // straight after delivery alone finds the tab's own copy: a pending thread id, an Undo
  // not yet offered. A test that holds requests on a route must release every one, that
  // report included.
  const answered = acked === sends && !pending.length;
  return {
    // The paint itself, null where there is none yet, which a wait watches for a change.
    painted,
    sends,
    acked,
    asked,
    heard,
    received,
    applied,
    pending,
    // What the page sent has all come back.
    answered,
    // It has, and the page has finished applying the state it brought.
    heardBack: answered && applied === received,
    // The reading as a wait that runs out prints it.
    words:
      `sends=${sends} acked=${acked} pending=${pending.length} asked=${asked} ` +
      `heard=${heard} received=${received} applied=${applied}`,
  };
};
