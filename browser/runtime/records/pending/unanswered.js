/* Compiled from unanswered.ts by build/typescript.mjs; edit that file. */ /* The gestures the log hasn't answered for, kept by this browser past their tab.

   Each stands in the browser's list from the gesture until the page's reading of the log
   holds it or the log refuses it. The page's next opening here sends again those a tab
   left, under their own attempts, so the log takes each once. The page then draws each as
   it draws any gesture still being sent, and says why where the log refuses one, such as
   an answer to a question asked again since.

   A gesture made from a draft is listed as one and never sent: its words come back as a
   draft, which the user sends (records/drafts.js, `tellUnsent`). One the user has since
   replaced from another tab or device isn't sent, since it would take the newer one's
   place, and a notice says so. */
import { Effect, Layer, Schema } from "/vendor/effect-ui.js";
import { stateOf, until } from "../../base/state-atom.js";
import { registered } from "../../lib/effect-helpers.js";
import { applicationState, readApplication } from "../../state/semantic-state.js";
import { writingEntry } from "../../state/storage.js";
import { getService } from "../../base/document-context.js";
import { afterPresentation } from "../../readings/presentation.js";
import { Notifications } from "../../transport/notifications.js";
import { fromDraft } from "../drafts.js";


const list = stateOf(
  writingEntry({
    key: "lf-unanswered",
    schema: Schema.Array(
      Schema.Struct({
        event: Schema.ObjectKeyword.pipe(
          Schema.refine((_event        )                    => true),
        ),
        draft: Schema.Boolean,
        ts: Schema.String,
        changes: Schema.String,
        // The last event of the log that its tab had read.
        seq: Schema.Number,
      }),
    ),
    defaultValue: () => [],
  }),
);

// What a gesture changes, so that a later one on the same thing is told from any other:
// a widget's state, by its coordinate, or what a gesture in a thread is of, which a
// resolve shares with a reopen.
const OF = ["thread", "parent", "anchor", "emoji", "text", "undoes", "widget", "verb"];
const changeOf = (event        , coordinate                           ) =>
  coordinate ??
  JSON.stringify(OF.map((key) => (event                           )[key]));

/** Keeps this tab's unanswered gestures in the browser, and hands `post` those a tab
 *  before it left. */
export const keepUnanswered = (post                             ) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      // Every attempt this tab has had in its ledger or taken from the list.
      const ours = new Set        ();
      const theirs = () => list.peek().filter(({ event }) => !ours.has(event.attempt));

      const keep = () => {
        const { unresolved, authoritative } = readApplication();
        for (const { event } of unresolved) ours.add(event.attempt);
        const others = theirs();
        if (!unresolved.length && others.length === list.peek().length) return;
        list.set([
          ...others,
          ...unresolved.map(({ event, timestamp, projection }) => ({
            event: event           ,
            draft: fromDraft(event.attempt),
            ts: timestamp,
            changes: changeOf(event, projection?.coordinate),
            seq: authoritative?.browser.basis.through_seq ?? 0,
          })),
        ]);
      };

      const sendLeft = () => {
        const { authoritative, effective } = readApplication();
        const left = theirs().toSorted((a, b) => (a.ts < b.ts ? -1 : 1));
        for (const { event } of left) ours.add(event.attempt);
        const at = new Map(
          effective.coverage.map(({ event, coordinate }) => [
            event.id,
            coordinate && JSON.stringify(coordinate),
          ]),
        );
        const logged = authoritative?.events ?? [];
        const others = logged.filter(
          ({ author, attempt }) => author === "user" && !ours.has(attempt ?? ""),
        );
        let replaced = false;
        for (const { event, draft, changes, seq } of left) {
          if (draft || logged.some(({ attempt }) => attempt === event.attempt))
            continue;
          if (
            others.some(
              (other) =>
                other.seq > seq && changeOf(other, at.get(other.id)) === changes,
            )
          )
            replaced = true;
          else post(event);
        }
        keep();
        if (replaced)
          void afterPresentation(() =>
            getService(Notifications).notice(
              "Earlier update not sent. A newer one stands",
            ),
          );
      };

      const reading = applicationState.select(({ unresolved, authoritative }) => ({
        unresolved,
        authoritative,
      }));
      // As the gesture is made, since one made on leaving the page is its last.
      yield* registered(() => reading.subscribe(keep));
      yield* Effect.promise(() => until((get) => get(reading.atom).authoritative)).pipe(
        Effect.andThen(Effect.sync(sendLeft)),
        Effect.forkScoped,
      );
    }),
  );
