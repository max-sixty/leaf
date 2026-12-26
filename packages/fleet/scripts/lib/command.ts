/**
 * What each of Fleet's commands shares: how it reads its arguments and fails, and the
 * paths it names.
 */
import { realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";

/** A step that wasn't taken, in words for the user. */
export class FleetError extends Error {}

export const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Say how a command was misused, and exit 2. */
export function misused(usage: string, why: string): never {
  console.error(`${usage}\n\n${why}`);
  process.exit(2);
}

/** This command's arguments, or its usage where they ask for help or don't fit. */
export function commandLine<
  const Options extends NonNullable<ParseArgsConfig["options"]>,
>(usage: string, options: Options, positionals: number) {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(usage);
    process.exit(0);
  }
  try {
    const read = parseArgs({ args, options, allowPositionals: true });
    if (read.positionals.length === positionals) return read;
  } catch (error) {
    misused(usage, message(error));
  }
  misused(usage, `it takes ${positionals} arguments besides its options`);
}

/** Run a command to its exit status, printing a `FleetError` in its own words. */
export async function runCommand(
  body: () => Promise<number | void> | number | void,
): Promise<void> {
  try {
    process.exitCode = (await body()) ?? 0;
  } catch (error) {
    if (!(error instanceof FleetError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}

/** `path` with a leading `~` as the home directory. */
export const expandHome = (path: string): string =>
  path.replace(/^~(?=\/|$)/, () => homedir());

/** `path` absolute and through its links, or as written where nothing is there. */
export function canonical(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

const entry = (path: string) => {
  try {
    return statSync(path);
  } catch {
    return undefined;
  }
};
export const isFile = (path: string): boolean => entry(path)?.isFile() ?? false;
export const isDirectory = (path: string): boolean =>
  entry(path)?.isDirectory() ?? false;

/** Leaf's state home, which holds what these commands keep between runs. */
export const stateHome = (): string =>
  join(process.env["XDG_STATE_HOME"] || join(homedir(), ".local", "state"), "leaf");

/** The file under `kind` in the state home that belongs to the Fleet page at `page`. */
export const pageRecord = (kind: string, page: string, suffix: string): string =>
  join(
    stateHome(),
    kind,
    new Bun.CryptoHasher("sha256").update(canonical(page)).digest("hex").slice(0, 16) +
      suffix,
  );

/** The lines of a stream of UTF-8 text, each as it completes. */
export async function* linesOf(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<string, void> {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of stream) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop()!;
    yield* lines;
  }
  if (rest) yield rest;
}
