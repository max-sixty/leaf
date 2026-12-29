/**
 * Pure synchronous filesystem path helpers shared across `dev/ts/`.
 *
 * Runs under Node as well as Bun (`errors.ts` says why).
 */
import fs from "node:fs";
import path from "node:path";

export const fileStem = (filePath: string): string =>
  path.basename(filePath, path.extname(filePath));

export const toPosix = (p: string): string => p.split(path.sep).join("/");

/** `target` with the links of whatever part of it exists resolved. */
export const resolvePath = (target: string): string => {
  const tail: Array<string> = [];
  let cur = path.resolve(target);
  while (!fs.existsSync(cur)) {
    tail.unshift(path.basename(cur));
    cur = path.dirname(cur);
  }
  return path.join(fs.realpathSync(cur), ...tail);
};
