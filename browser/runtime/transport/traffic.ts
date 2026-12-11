/* What this tab has said to the server and heard back, counted at the door each trip
   goes through and painted on the root element as one fact (data-lf-traffic). A reader
   outside the page — the suite, a probe — waits on the runtime's own ledger, rather than
   rebuilding one from the browser's request events: that copy was a second
   representation of the delivery lifecycle, and it needed a protocol of its own to stay
   in step with the first — a post a reload killed mid-flight that no event reported, a
   waiter the browser woke before the listeners that counted, a body read that could not
   run out. Counts are the document's: a navigation starts the ledger over with the page
   that carries it, and a page that has not booted paints nothing.

   On `<html>` rather than `<body>` because the body is what the page's observers watch —
   design mode relays every page mutation into a legend layout — and a counter that
   moves on every trip is not a page movement. The root carries no authored share that
   activation would replace.

   `sends` and `acked` are posts to /api/event and /api/media, counted as issued and as
   ended whichever way — the answer's body read, refused, or failed — so a retry is a
   second send. `asked` and `heard` are the same pair for reads of /api/state, `heard`
   once the body has been read or the read has failed. `received` and `applied` are the
   same pair for the state an answer through either door carries: `received` as the page
   takes it in hand, `applied` once the page has adopted it, dropped it as overtaken or
   failed to show it (host/state-application.js, `receiveState`). `pending` names the
   attempts the published semantic state still holds as sending, in ledger order, and
   changes with the publication that accepts or refuses one: an entry behind a head that
   is retrying stays pending until its turn, even where a read has already shown its
   attempt landed, because an applied reading does not replace a delivery outcome. A
   bookkeeping event (host/delivery.js), the page's error report, and a media upload
   (layer-client.js) never enter that ledger.

   So a wait for "what this page sent has come back, and the page has taken in the
   server's reading of it" consumes three facts: every send acked, nothing pending, and
   every state received applied. A gesture's state is received before its attempt leaves
   `pending`, and a bookkeeping post's in the task that counts its `acked`, so no paint
   between them satisfies all three. */
import { Context, Effect, Layer } from "/vendor/effect-ui.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { setRuntimeRootAttribute } from "../state/root-state.js";

export type TrafficKey = "sends" | "acked" | "asked" | "heard" | "received" | "applied";

export type TrafficPending = Readonly<{
  subscribe: (listener: (attempts: readonly string[]) => void) => () => void;
}>;

export type TrafficService = Readonly<{
  count: (key: TrafficKey) => void;
  watchPending: (sending: TrafficPending) => () => void;
}>;

function createTraffic(doc: Document = document): TrafficService {
  const ledger: {
    sends: number;
    acked: number;
    asked: number;
    heard: number;
    received: number;
    applied: number;
    pending: string[];
  } = {
    sends: 0,
    acked: 0,
    asked: 0,
    heard: 0,
    received: 0,
    applied: 0,
    pending: [],
  };

  function paint() {
    setRuntimeRootAttribute(
      doc.documentElement,
      PAGE_PAINT_ATTRIBUTE.traffic,
      JSON.stringify(ledger),
    );
  }

  return {
    count(key) {
      ledger[key] += 1;
      paint();
    },
    watchPending(sending) {
      let first = true;
      return sending.subscribe((attempts) => {
        const initial = first;
        first = false;
        if (initial && !attempts.length) return;
        ledger.pending = [...attempts];
        paint();
      });
    },
  };
}

export class Traffic extends Context.Service<Traffic, TrafficService>()(
  "leaf/Traffic",
) {
  static readonly layer = (sending?: TrafficPending) =>
    Layer.effect(
      Traffic,
      Effect.gen(function* () {
        const traffic = createTraffic();
        const stop = sending ? traffic.watchPending(sending) : undefined;
        if (stop) yield* Effect.addFinalizer(() => Effect.sync(stop));
        return traffic;
      }),
    );
}
