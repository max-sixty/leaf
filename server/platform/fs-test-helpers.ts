/** Shared Effect filesystem write helpers for tests under `server/`. */
import * as fs from "node:fs";
import { Effect, FileSystem, Path } from "effect";

/** Synchronously rename `from` to `to` for synchronous test callbacks outside `server/platform/`. */
export const renameSync = (from: string, to: string): void => {
  fs.renameSync(from, to);
};

/** Write `content` to `filePath`, creating parent directories as needed. */
export const writeFile = Effect.fnUntraced(function* (
  filePath: string,
  content: string | Uint8Array,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  yield* fs.makeDirectory(pathService.dirname(filePath), { recursive: true });
  if (typeof content === "string") yield* fs.writeFileString(filePath, content);
  else yield* fs.writeFile(filePath, content);
});

/** Write JSON-serialized `value` to `filePath`, creating parent directories as needed. */
export const writeJsonFile = (filePath: string, value: unknown) =>
  writeFile(filePath, JSON.stringify(value));

/** Write a map of relative paths under `root`, creating parent directories as needed. */
export const writeFiles = Effect.fnUntraced(function* (
  root: string,
  files: Readonly<Record<string, string | Uint8Array>>,
) {
  const pathService = yield* Path.Path;
  for (const [rel, body] of Object.entries(files)) {
    yield* writeFile(pathService.join(root, rel), body);
  }
});
