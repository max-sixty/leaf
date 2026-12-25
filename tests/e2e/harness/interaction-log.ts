/** What a tab's interaction log (`browser/runtime/transport/interaction-log.ts`) sends the
 *  server, and what the server keeps of it. */
import fs from "node:fs";
import path from "node:path";
import type { Page, Response } from "playwright/test";

/** One record of the log, naming the fields specs read. Which it holds depends on its
 *  `type`. */
export interface Observation {
  readonly type?: string;
  readonly source?: string;
  readonly tab?: string;
  readonly attempt?: string;
  readonly target?: readonly string[];
  readonly control?: string;
  readonly textBox?: boolean;
  readonly key?: string;
  readonly code?: string;
  readonly value?: string;
  readonly touches?: readonly unknown[];
  readonly path?: string;
  readonly status?: number;
  readonly monotonic_ms?: number;
  readonly visibility?: string;
  readonly [field: string]: unknown;
}

/** Set the user's `full_trace`, so the server keeps browser records whole. */
export function setFullTrace(env: NodeJS.ProcessEnv): void {
  const dir = path.join(env["XDG_CONFIG_HOME"]!, "leaf");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "config.toml"), "full_trace = true\n", "utf8");
}

/** Wait for the server to accept a batch holding a record `matching` accepts, or one of
 *  that type. Every record queued before it is then in the file. */
export function interactionLogged(
  page: Page,
  matching: string | ((record: Observation) => boolean),
): Promise<Response> {
  const matches =
    typeof matching === "string"
      ? (record: Observation) => record.type === matching
      : matching;
  return page.waitForResponse((response) => {
    if (!response.url().endsWith("/api/interaction") || !response.ok()) return false;
    const body = response.request().postDataJSON() as {
      entries?: Observation[];
    } | null;
    return Boolean(body?.entries?.some(matches));
  });
}

/** The file the server keeps the log in, beside its own request records. */
export const observationsPath = (pageDir: string): string =>
  path.join(pageDir, "observations.jsonl");

export function readObservations(pageDir: string): Observation[] {
  const file = observationsPath(pageDir);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as Observation);
}
