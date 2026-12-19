/* Compiled from state.ts by build/typescript.mjs; edit that file. */ /* The promises behind each event the browser is sending to the server.

   `applicationState` holds every unresolved event, in order, and where each stands.
   This ledger keeps only the promises a sender awaits, by attempt id: `answer`, which
   resolves with the admitted event or with null when it is refused, and `read`. A
   handle's `event` and `admitted` read the latest entry for its attempt. `read`
   resolves in `present`, as a reading that logs the event is applied.

   A gesture the log has answered, by logging or refusing it, keeps its thread gestured
   until the page has drawn the answer (`drawn`), so no place of the thread takes the
   gesture's own logged words for news to hold back (records/thread/held-news.js). Every
   surface draws a reading before the frame that shows it, a card measuring what it
   drew a flush after drawing it (records/thread/card.js, `Measured`) and a package's
   reader painting its parts after the document's root has drawn, so the gesture leaves
   with that frame, as the document root's hold on the user's place does
   (readings/user-place.js, `ReadingPlace`). */
import { nextRender } from "../../lib/frame-pass.js";
import { applicationState, readApplication } from "../../state/semantic-state.js";











export function createPendingLedger({
  newAttempt,
  enqueue,
}


 ) {
  const handles = new Map                        ();
  const sending = () => readApplication().effective.sending;
  // The answers to `attempts` stand drawn once the frame that shows them is drawn (the
  // header).
  const drawn = (attempts                   ) => {
    if (attempts.length) nextRender(() => applicationState.markDrawn(attempts));
  };

  return {
    enqueue(event                ) {
      const attempted = { ...event, attempt: event.attempt || newAttempt() };
      // An attempt names one gesture while the application's ledger holds it or its
      // sender still waits for its answer, which can outlast the ledger's hold once a
      // reading logs the gesture.
      if (handles.has(attempted.attempt) || applicationState.entry(attempted.attempt))
        return null;
      const { promise: answer, resolve }                                     =
        Promise.withResolvers();
      const { promise: read, resolve: resolveRead }                              =
        Promise.withResolvers();
      const current = () => applicationState.entry(attempted.attempt);
      const handle                 = {
        get event() {
          return current()?.event ?? attempted;
        },
        get admitted() {
          return current()?.admitted ?? null;
        },
        answer,
        read,
        resolve(value) {
          resolve(value);
          handles.delete(attempted.attempt);
        },
        resolveRead,
      };
      handles.set(attempted.attempt, handle);
      enqueue(attempted);
      return handle;
    },
    nextSending: () => {
      const [attempt] = sending();
      return attempt ? handles.get(attempt) : null;
    },
    /** The gestures refused with `entry`, each passed to `cover` and then answered null
     * here, so whatever `cover` holds back is held before the gesture's sender hears. */
    refuse(
      entry                ,
      cover                           ,
    )                                                       {
      return applicationState.refuse(entry.event.attempt).flatMap((attempt) => {
        const handle = handles.get(attempt);
        if (handle) cover(attempt);
        handle?.resolve(null);
        return handle ? [{ attempt, answer: handle.answer }] : [];
      });
    },
    accept(entry                , event       ) {
      applicationState.accept(entry.event.attempt, event);
    },
    // A reading that logs these events has been applied; each that carries an attempt
    // is that gesture's receipt, which the page has drawn by the frame that follows.
    present(events                  ) {
      const attempts = events.flatMap((event) => (event.attempt ? [event.attempt] : []));
      for (const event of events)
        if (event.attempt) handles.get(event.attempt)?.resolveRead(event);
      drawn(attempts);
    },
    drawn,
    nameEvents(entry                ) {
      return applicationState.nameEvents(entry.event);
    },
  };
}
