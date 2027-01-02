/** What a harness session's own records say of it, kept beside what it writes. */
import { Effect, Layer } from "effect";
import { providing } from "../platform/util";
import { SessionContext } from "../records/transaction";
import { Claims } from "./claims";
import { Harnesses } from "./harnesses/index";
import type { PageClaim } from "./schemas";
import { Sessions, turnIdOf } from "./sessions";

export const sessionContext = Effect.fn("sessionContext")(function* (
  session: string,
  claim: PageClaim | null,
) {
  const owner = claim?.id === session ? claim : null;
  const harnesses = yield* Harnesses;
  const writer = owner === null ? yield* harnesses.fromEnv : null;
  const lifecycle = yield* (yield* Sessions)
    .readLifecycle(session)
    .pipe(Effect.orElseSucceed(() => null));
  const harness = owner?.harness ?? (writer?.session === session ? writer.name : null);
  return {
    harness,
    name:
      harness === null
        ? null
        : yield* harnesses.sessionName(
            { harness, id: session, generation: lifecycle?.generation ?? "" },
            lifecycle,
          ),
    cwd: owner?.cwd ?? null,
    transcript_path: lifecycle?.transcriptPath ?? null,
    turn: turnIdOf(lifecycle),
    provider: lifecycle?.providerNamedTurns ?? null,
  };
});

export const SessionContextLayer = Layer.effect(
  SessionContext,
  Effect.gen(function* () {
    const claims = yield* Claims;
    const provide = yield* providing(Harnesses, Sessions);
    return (pageDir: string, session: string) =>
      claims.read(pageDir).pipe(
        Effect.orElseSucceed(() => null),
        Effect.flatMap((held) => sessionContext(session, held?.claim ?? null)),
        provide,
      );
  }),
);
