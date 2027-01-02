import { readdir } from "node:fs/promises";
import path from "node:path";

/** The layer's directory, then each package's in name order, relative to the tree at
 * `directory`. */
export const sourceRoots = async (directory: string): Promise<string[]> => [
  "browser",
  ...(await readdir(path.join(directory, "packages"), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => `packages/${name}`)
    .sort(),
];
