/**
 * Read an eval workflow's own inputs: the task, prompts and native Promptfoo assertions
 * its YAML definition owns, the windows a run opens, and a task's pinned files.
 */
import fs from "node:fs";
import path from "node:path";
import { Effect } from "effect";
import { type ViewportWindow, WINDOWS } from "../../lib/browser.ts";
import { tryUser } from "../../lib/cli.ts";
import { copyTree } from "../../lib/fixtures.ts";
import { pinnedCopy } from "../../lib/leaf-assets.ts";
import { REPO_ROOT } from "../../lib/repo.ts";

export type WindowName = keyof typeof WINDOWS;

/** `evals/workflows/<name>.yaml`, in the shape its reader states. Each call returns a
 *  copy of its own, so a caller may complete one in place. */
export const definition = <A>(name: string): A =>
  Bun.YAML.parse(
    fs.readFileSync(path.join(REPO_ROOT, "evals", "workflows", `${name}.yaml`), "utf8"),
  ) as A;

/** `template` with each `{name}` slot filled. What fills a slot is not read for slots. */
export const fill = (
  template: string,
  values: Readonly<Record<string, string>>,
): string =>
  template.replace(/\{(\w+)\}/g, (_, name: string) => {
    if (!Object.hasOwn(values, name)) throw new Error(`nothing fills {${name}}`);
    return values[name]!;
  });

export const EVAL = definition<{
  readonly skill_prefix: string;
  readonly default_viewports: ReadonlyArray<WindowName>;
}>("eval");

export const DEFAULT_VIEWPORTS = EVAL.default_viewports;

/** The windows a run opens, whatever its cases. */
export const selectedViewports = (
  names: ReadonlyArray<WindowName> = DEFAULT_VIEWPORTS,
): Readonly<Record<string, ViewportWindow>> =>
  Object.fromEntries(names.map((name) => [name, WINDOWS[name]]));

/**
 * Copy the pinned files of `task`, where it has any, into an agent's `cwd`, each at its
 * path in the task's asset directory, and return that directory. A prompt names them by
 * those paths, which leave out `evals/<task>/`, since a task's name describes the
 * behavior it measures.
 */
export const stageTaskFiles = Effect.fn("evalCases.stageTaskFiles")(function* (
  task: string,
  cwd: string,
) {
  const files = yield* pinnedCopy(path.join(REPO_ROOT, "evals", task));
  if (files === null || !fs.existsSync(files)) return null;
  yield* tryUser(() => copyTree(files, cwd));
  return files;
});
