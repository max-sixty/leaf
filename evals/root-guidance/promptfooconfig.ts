/**
 * Given only Leaf's root text, the root `AGENTS.md` with the `SOUL.md` it imports, does
 * a fresh agent make the calls the maintainer has made? README.md says how to run it
 * and read the results.
 *
 * A column is one arm, a version of the root text: `head` is this working tree's, and
 * `base` is the text at the merge base, declared only where it differs from `head`. A
 * row is one situation in `situations.json`, or in the file `ROOT_GUIDANCE_SITUATIONS`
 * names, which holds a change's own situations while it scores them.
 *
 * This is a TypeScript config because the arms are read from the tree.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

interface Situation {
  readonly id: string;
  readonly kind: "call" | "holds";
  readonly source: string;
  readonly text: string;
  readonly ask: string;
  readonly rubric: string;
}

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, "../..");
const IMPORT = "@skills/leaf/SOUL.md\n";

const git = (...args: ReadonlyArray<string>): string =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });

/**
 * The root text as `read` finds its two files: `AGENTS.md`, with the line that imports
 * `SOUL.md` replaced by that file's text below its title.
 */
function rootText(read: (file: string) => string): string {
  const around = read("AGENTS.md").split(IMPORT);
  if (around.length !== 2)
    throw new Error(`AGENTS.md must import SOUL.md once, as ${IMPORT.trim()}`);
  const soul = read("skills/leaf/SOUL.md");
  return around.join(soul.slice(soul.indexOf("\n") + 1).replace(/^\n+/, ""));
}

const base = git("merge-base", "HEAD", "origin/main").trim();
const baseText = rootText((file) => git("show", `${base}:${file}`));
const headText = rootText((file) => readFileSync(path.join(ROOT, file), "utf8"));
const arms = {
  ...(baseText === headText ? {} : { base: baseText }),
  head: headText,
};

const readSituations = (file: string): ReadonlyArray<Situation> =>
  JSON.parse(readFileSync(file, "utf8")) as ReadonlyArray<Situation>;
const scored = Bun.env["ROOT_GUIDANCE_SITUATIONS"];
const situations: ReadonlyArray<Situation> = [
  ...readSituations(path.join(HERE, "situations.json")),
  ...(scored ? readSituations(path.resolve(ROOT, scored)) : []),
];

export default {
  description: `Root guidance on ${git("describe", "--always", "--dirty").trim()}${
    "base" in arms ? `, against ${base.slice(0, 10)}` : ""
  }`,
  prompts: ["{{text}}\n\n{{ask}}"],
  providers: Object.entries(arms).map(([arm, text]) => ({
    id: "file://provider.ts",
    label: arm,
    config: { arm, text },
  })),
  tests: situations.map(({ id, kind, source, text, ask, rubric }) => ({
    description: id,
    vars: { text, ask },
    metadata: { kind, source, rubric },
    // A metric per kind, so Promptfoo totals each arm's calls apart from its guardrails.
    assert: [{ type: "javascript", value: "file://grade.ts", metric: kind }],
  })),
  outputPath: path.join(ROOT, ".tmp/root-guidance/results.json"),
  sharing: false,
  evaluateOptions: { maxConcurrency: 6, cache: false },
};
