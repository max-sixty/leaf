/**
 * Generate files kept from their sources: the authored fixtures' corpus page.
 * (corpus)
 */
import { Console, Effect, Layer } from "effect";
import { Command } from "effect/cli";
import { FileLock } from "../../../server/platform/file-lock.ts";
import { RevisionCache } from "../../../server/source/revisions.ts";
import { generateCorpus } from "../lib/corpus.ts";

const GenerateLayer = Layer.mergeAll(FileLock.layer, RevisionCache.layer);

const corpusCommand = Command.make(
  "corpus",
  {},
  Effect.fn(function* () {
    const output = yield* generateCorpus().pipe(Effect.provide(GenerateLayer));
    yield* Console.log(output);
  }),
).pipe(
  Command.withDescription(
    "Generate the ignored examples/corpus.html snapshot and its companions.",
  ),
);

export default Command.make("generate").pipe(
  Command.withDescription(
    "Generate files kept from their sources: the authored fixtures' corpus page.",
  ),
  Command.withSubcommands([corpusCommand]),
);
