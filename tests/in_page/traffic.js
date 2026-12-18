/* Compiled from traffic.ts by build/typescript.mjs; edit that file. */ /* What the page has sent and how much of it has come back, read for the suite's waits
   (render_harness.py, `_until`) off the ledger the runtime paints on the root for
   exactly this reader; runtime/transport/traffic.ts says what each count means.

   It imports only types, so it compiles to a script the harness installs before the
   page loads. A module a test calls would put a route on every page a test waits on, and
   each request of a routed page waits on the driver. */


const PAINTED                                                = "data-lf-traffic";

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

Object.assign(window, {
  lfTraffic: {
    /** The ledger as one reading, every field taken from the same paint: the paint
     *  itself, null where there is none yet, its fields, and what they come to. */
    read() {
      const painted = document.documentElement.getAttribute(PAINTED);
      const {
        sends,
        acked,
        asked,
        heard,
        received,
        applied,
        pending,
      }                       = painted === null ? NOTHING_SENT : JSON.parse(painted);
      // A browser trip is over when every post the page issued has ended, the outbox
      // holds no attempt without an outcome, and the page has applied every state an
      // answer carried. Each part misses what the others name. A gesture's request
      // failure ends its post but not its delivery, because the outbox keeps the same
      // attempt and retries; `acked` alone would return on that ambiguous edge. A post
      // that skips the outbox (a bookkeeping event such as `read`, host/delivery.ts; the
      // page's own `error` report and a media upload, transport/server-client.ts) leaves
      // `pending` empty while it is still on the wire; `pending` alone returns before
      // the server has it. And the page adopts the server's reading of a gesture after
      // its attempt leaves `pending`, once the frame painting the gesture has drawn
      // (host/state-application.ts), so a read straight after delivery alone finds the
      // tab's own copy: a pending thread id, an Undo not yet offered. A test that holds
      // requests on a route must release every one, that report included.
      const answered = acked === sends && !pending.length;
      const heardBack = answered && applied === received;
      return {
        painted,
        sends,
        acked,
        asked,
        heard,
        received,
        applied,
        pending,
        answered,
        heardBack,
      };
    },
  },
});
