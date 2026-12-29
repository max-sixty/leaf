/**
 * An answer given from another page, such as a press in Fleet's Summary.
 *
 * Two servers carry it. The user's tab posts it to its own page's server
 * (`/api/pages/<page_key>/answer`), which hands it on, unread, to the server of the page
 * that asked (`/api/answer`, `handOn`): a tab reaches no other page's server, since those
 * are other origins, and that page may run another Leaf. The page that asked writes the
 * action its own widget would have sent and admits it as it admits that one
 * (`acceptAnswer`), so its log, its tabs and its agent hold nothing that says the press
 * was made elsewhere.
 */
import { BunHttpClient } from "@effect/platform-bun";
import { Effect } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { RefusedError } from "../platform/refusals";
import { type OutsideAnswer, answerAction } from "../records/choices";
import { readEvents } from "../records/events";
import { pageWork } from "../records/workflows";
import { latestRevision, loadRevision } from "../source/revisions";
import { keyScope } from "./lifetime";
import { type AcceptEventOptions, acceptEvent, eventRejection } from "./event-endpoint";

/** Record an answer to one of the questions of the page at `pageDir`. */
export const acceptAnswer = Effect.fn("answers.acceptAnswer")(function* (
  pageDir: string,
  answer: typeof OutsideAnswer.Type,
  options?: AcceptEventOptions,
) {
  const events = yield* readEvents(pageDir);
  const revision = latestRevision(events);
  if (revision !== null) {
    const { reading } = yield* loadRevision(pageDir, revision, events);
    const action = answerAction(pageWork(events, reading, revision), answer);
    if (action) return yield* acceptEvent(pageDir, { ...action, revision }, options);
  }
  return eventRejection({}, new RefusedError({ reason: "The question has changed" }));
});

/** Post `answer` to a listed page, and give back what its server said. */
export const handOn = Effect.fn("answers.handOn")(
  function* (
    page: Readonly<Record<string, unknown>>,
    answer: Readonly<Record<string, unknown>>,
  ) {
    const address = new URL(String(page["url"]));
    const door = new URL("api/answer", address);
    door.search = address.search;
    const response = yield* HttpClient.execute(
      HttpClientRequest.post(door).pipe(
        // Refused where another page has since taken the port.
        HttpClientRequest.setHeader("Leaf-Page", keyScope(String(page["page_key"]))),
        HttpClientRequest.bodyJsonUnsafe(answer),
      ),
    );
    return { status: response.status, body: yield* response.json };
  },
  Effect.provide(BunHttpClient.layerOptions({ proxy: false })),
);
