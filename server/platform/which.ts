/** Locate executables on `PATH` using `Bun.which`. */
import { Effect } from "effect";
import { readEnv } from "./util";

/** Locate an executable on `pathEnv` using `Bun.which`. */
export const findOnPath = (
  command: string,
  pathEnv: string | undefined,
): Effect.Effect<string | undefined> =>
  Effect.sync(() => {
    if (!pathEnv) return undefined;
    return Bun.which(command, { PATH: pathEnv }) ?? undefined;
  });

/** Locate an executable on the ambient `PATH` using `Bun.which`. */
export const findExecutable = (command: string): Effect.Effect<string | undefined> =>
  readEnv("PATH").pipe(Effect.flatMap((pathEnv) => findOnPath(command, pathEnv)));
