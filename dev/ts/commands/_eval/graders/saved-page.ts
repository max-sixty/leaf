/**
 * What the graders share: the shape of a Promptfoo `javascript` assertion's context and
 * result, and plain-promise readers of the page an author saved.
 *
 * Each grader module's default export is its assertion. Promptfoo imports it into its own
 * process, which must be Bun, since `server/` runs only there.
 */
import fs from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, type FileSystem, type Path, Predicate } from "effect";
import { type EventRecord, readEvents } from "../../../../../server/records/events.ts";
import { parseSourceDocument } from "../../../../../server/source/html.ts";
import { readLayerPackagesRaw } from "../../../../../server/source/layer.ts";
import { HTML_NAME_RE } from "../../../../../server/source/registry.ts";
import { canonicalPath, isWithinDir } from "../../../../../server/storage/files.ts";

export interface GraderContext {
  readonly config?: Readonly<Record<string, unknown>> | undefined;
  readonly providerResponse: {
    /** What the sample's executor saved (`dev/leaf_dev/authoring_eval.py`). */
    readonly metadata: {
      readonly work: string;
      readonly payload?: string | null;
      readonly check_output?: { readonly plain?: string; readonly render?: string };
      readonly check_log?: ReadonlyArray<{
        readonly input: {
          readonly command?: unknown;
          readonly args?: ReadonlyArray<unknown>;
        };
        readonly output?: string;
      }>;
    };
  };
}

export interface Grade {
  readonly pass: boolean;
  readonly score: number;
  readonly reason: string;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export const grade = (
  name: string,
  pass: boolean,
  reason: string,
  details: Readonly<Record<string, unknown>>,
): Grade => ({
  pass,
  score: pass ? 1 : 0,
  reason,
  metadata: { [name]: details },
});

export const savedPageDir = (context: GraderContext): string =>
  path.join(context.providerResponse.metadata.work, "page");

const read = <A, E>(
  effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
): Promise<A> => Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));

export const savedEvents = (page: string): Promise<ReadonlyArray<EventRecord>> =>
  read(readEvents(page));

/** The saved page's parsed markup, empty where the author wrote no page. */
export const savedDocument = (page: string) => {
  const index = path.join(page, "index.html");
  return parseSourceDocument(
    fs.existsSync(index) ? fs.readFileSync(index, "utf8") : "",
  );
};

/** A package the page selects by path and holds a copy of. */
export interface LocalPackage {
  readonly root: string;
  readonly declarations: Readonly<Record<string, unknown>>;
}

const declarationsIn = (root: string): LocalPackage["declarations"] => {
  try {
    const parsed: unknown = JSON.parse(
      fs.readFileSync(path.join(root, "registry.json"), "utf8"),
    );
    return Predicate.isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

/** The page's local packages, or none when it names one that isn't there. */
export const localPackages = (page: string): Promise<ReadonlyArray<LocalPackage>> =>
  read(
    Effect.gen(function* () {
      const pageDir = yield* canonicalPath(page);
      const specs = (yield* readLayerPackagesRaw(pageDir)) ?? [];
      const roots = specs
        .filter((name) => !HTML_NAME_RE.test(name))
        .map((name) => path.resolve(pageDir, name));
      if (!roots.every((root) => fs.existsSync(root))) return [];
      const found: Array<LocalPackage> = [];
      for (const candidate of roots) {
        const root = yield* canonicalPath(candidate);
        if (isWithinDir(root, pageDir)) {
          found.push({ root, declarations: declarationsIn(root) });
        }
      }
      return found;
    }),
  );

/** Files under `dir` whose names end in `suffix`, as sorted paths relative to it. */
export const filesUnder = (dir: string, suffix: string): ReadonlyArray<string> =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir, { recursive: true, encoding: "utf8" })
        .filter((rel) => rel.endsWith(suffix))
        .sort()
    : [];
