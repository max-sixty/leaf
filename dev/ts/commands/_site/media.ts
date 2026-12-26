/**
 * Publish content-addressed media used by example pages to `max-sixty/leaf-assets`,
 * moving Leaf's pin to the new revision (`leaf-dev site media`).
 */
import fs from "node:fs";
import path from "node:path";
import { Console, Effect, FileSystem } from "effect";
import { Argument, Command } from "effect/cli";
import { FileLock } from "../../../../server/platform/file-lock.ts";
import { mediaName } from "../../../../server/serving/media.ts";
import { MEDIA_DIR, MEDIA_TYPES } from "../../../../server/source/urls.ts";
import { userError } from "../../lib/cli.ts";
import { cloneAssets, publishAssets } from "../../lib/leaf-assets.ts";
import { asUserError } from "./common.ts";

export const mediaCommand = Command.make(
  "media",
  {
    files: Argument.File("files", { mustExist: true }).pipe(
      Argument.variadic({ min: 1 }),
    ),
  },
  Effect.fn(function* ({ files }) {
    for (const file of files) {
      const ext = path.extname(file).toLowerCase();
      if (!Object.hasOwn(MEDIA_TYPES, ext)) {
        const supported = Object.keys(MEDIA_TYPES).sort().join(", ");
        return yield* userError(`${file}: not a media type leaf serves — ${supported}`);
      }
    }
    const fsService = yield* FileSystem.FileSystem;
    const named = new Map<string, string>();
    const revision = yield* Effect.scoped(
      Effect.gen(function* () {
        const scratch = yield* fsService
          .makeTempDirectoryScoped({ prefix: "leaf-assets-" })
          .pipe(Effect.mapError(asUserError));
        const checkout = yield* cloneAssets(scratch);
        const target = path.join(checkout, "examples", "media");
        fs.mkdirSync(target, { recursive: true });
        for (const file of files) {
          const data = fs.readFileSync(file);
          const name = mediaName(data, path.extname(file));
          const dest = path.join(target, name);
          if (!fs.existsSync(dest)) fs.writeFileSync(dest, data);
          named.set(name, file);
        }
        return yield* publishAssets(
          checkout,
          `Add ${named.size} example media file(s)`,
        );
      }),
    ).pipe(Effect.provide(FileLock.layer));

    for (const [name, file] of named) {
      yield* Console.log(`/${MEDIA_DIR}/${name}  ${file}`);
    }
    yield* Console.log(`  max-sixty/leaf-assets@${revision}`);
  }),
).pipe(
  Command.withShortDescription(
    "Publish media for the example pages to max-sixty/leaf-assets.",
  ),
  Command.withDescription(
    "Publish media for the example pages to max-sixty/leaf-assets.\n\n" +
      "Each is named by its bytes, as `leaf page media` names it, and added beside " +
      "the catalog's other media; the pin moves to the new revision. Prints the path " +
      "each page names the media by.",
  ),
);
