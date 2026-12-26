/**
 * Answers written as a turn's final message, for a harness whose agent runs no command to
 * post them (`postsFinalMessage`). Stop posts the message and, where Leaf can't, keeps the
 * turn going to say why, as `leaf thread reply` would.
 */
import { Effect } from "effect";
import { errorMessage } from "../platform/refusals";
import { withPageTransaction } from "../records/transaction";
import type { HarnessInstance } from "./harnesses/types";
import { Presence } from "./presence";
import { Thread } from "./thread";

/**
 * Post `text`, the message a turn ended on, where one message waits on the page. Return
 * what to tell the agent where it wasn't posted.
 */
export const postFinalMessage = (
  harness: HarnessInstance,
  pageDir: string,
  text: string,
) =>
  Effect.gen(function* () {
    const presence = yield* Presence;
    const thread = yield* Thread;
    const { work } = yield* withPageTransaction(pageDir, {}, (tx) =>
      presence.readWork(pageDir, tx.events),
    );
    const [only, ...others] = work.answers.filter(
      ({ answer }) => answer.kind === "reply",
    );
    if (only === undefined) return null;
    const ref = only.answer.ref;
    if (
      others.length > 0 ||
      ref === undefined ||
      only.delivery_session !== harness.session
    ) {
      return (
        `${pageDir}: your last message wasn't posted, since more than one of the user's ` +
        "messages waits. Answer each in its thread, with what your last message said."
      );
    }
    const post = (place: { readonly element?: string }) =>
      thread.postAnswer(ref, {
        text,
        done: true,
        ...place,
        identity: { agent: harness.agent, session: harness.session },
      });
    yield* post({}).pipe(
      // An edit has rewritten the words that the thread is on, so it goes on what holds
      // them now.
      Effect.catchTag("RefusedError", (error) => {
        const element = error.findings?.find(({ code }) => code === "rewritten-anchor")
          ?.values["element"];
        return typeof element === "string" ? post({ element }) : Effect.fail(error);
      }),
    );
    return null;
  }).pipe(
    Effect.catch((error) =>
      Effect.succeed(
        `${pageDir}: your last message wasn't posted as the answer: ` +
          `${errorMessage(error)}. Mend that, then end on the whole answer again.`,
      ),
    ),
  );
