// knip, run by pre-commit's `knip` hook: the modules, exports and types nothing reads,
// and the static import cycles, which leave the modules in them no order to evaluate
// in: whichever runs first can read another's bindings before they exist.
//
// Knip follows imports from the entries, the modules something other than an import
// loads, and resolves a root-absolute specifier the way a served page answers it: the
// composed `/runtime/`, `/vendor/` and `/widgets/` directories (tests/served-paths.mjs)
// and the render check's probes at `/probes/`. An entry's own exports count as read,
// since its loader reads them by name, so an unused one there goes unreported. A
// namespace import that its module both reads members of and passes whole counts as
// reading only those members (knip's guide, "Namespace Imports"), so hand the
// receiver what it calls.
//
// It replaced a check of Leaf's own that counted an export read wherever a Python,
// HTML or Markdown file named it as a word, which kept every facade re-export whose
// name the package references document alive.
import { relative } from "node:path";
import { typescriptModules } from "../build/typescript.mjs";
import { ROOTS } from "../tests/served-paths.mjs";

// TypeScript's `paths` takes the first candidate that holds the name, so the root a
// served page prefers comes first.
const composed = (directory) =>
  ROOTS.toReversed().map((root) => `${relative(".", root)}/${directory}/*`);

export default {
  entry: [
    // Boot, the public package API, and what pages, samples and exports load by URL.
    "browser/leaf.js",
    "browser/runtime/{widget-api,effect-widget,threads}.js",
    "browser/runtime/{bootstrap,host/sample,base/offline-delivery,lib/copied-controls}.js",
    // A widget module, which its registry entry names by tag.
    "{browser,packages/*,docs/*,tests/fixtures/packages/*}/widgets/lf-*.js",
    // The render check's probes, and the script an export draws its page with.
    "server/render/render-probes/*.ts",
    "server/pages/static-export.js",
    // Scripts the suite injects into pages, and the pages' own.
    "tests/*.{js,mjs}",
    "tests/fixtures/**/*.js",
    // The in-page modules, whose exports `inPage` calls by name (dev/in_page/AGENTS.md).
    "{tests,dev}/in_page/*.js",
    "examples/**/*.js",
    // Programs Node, Bun, the Workers runtime and the harnesses run.
    "tests/served-records.ts",
    "tests/runtime/*.test.mjs",
    // What Bun preloads for each of them (`.config/bunfig.runtime.toml`).
    "tests/runtime/dom.mjs",
    "tests/e2e/**/*.spec.ts",
    "tests/e2e/leaf-host/main.ts",
    "server/main.ts",
    "server/platform/{build,flock-worker,vitest-setup}.ts",
    "server/platform/start.js",
    "server/**/*.test.ts",
    ".config/vitest.server.config.ts",
    "dev/ts/main.ts",
    "dev/ts/panel-paint.ts",
    "dev/ts/drawn-parts.ts",
    "dev/ts/**/*.test.ts",
    "dev/ts/bench-server.ts",
    "evals/{control-legibility,root-guidance}/*.ts",
    "evals/parent-keeps-leaf-responsive/{check,suite_lab/suite_lab}.ts",
    "dev/ts/commands/*.ts",
    ".config/vitest.dev.config.ts",
    "{build,.github/scripts}/**/*.mjs",
    "dev/**/*.{js,mjs,cjs}",
    "evals/**/*.{js,cjs}",
    "hooks/*.ts",
    "hooks/scripts/*.ts",
    "roam/server.ts",
    "roam/web.tsx",
    "roam/worker.ts",
    "roam/test/*.test.ts",
    "packages/*/scripts/*.ts",
    ".claude/skills/developing-leaf/scripts/*.ts",
    // Ambient declarations, which nothing imports.
    "browser/types/{markdown-it-task-lists,markdown-source,native-modules,runtime-globals,vendor-assets,widgets}.ts",
    "sidecars/*/{main.mjs,app.js}",
    "worker/{src/index,test/**/*}.ts",
    "worker/server/{answer-choice,main,stalls-worker}.ts",
    "worker/server/**/*.test.ts",
    ".config/{dependency-cruiser,eslint.config}.mjs",
    "oxfmt.config.ts",
    // A TypeScript module whose compiled `.js` stands beside it (build/typescript.mjs):
    // knip resolves `.js` specifiers to the sibling `.js` before `.ts`, so listing the
    // `.ts` modules as entries keeps the types they import (e.g. `domain.ts`) marked
    // used while value exports and cycles are checked through the compiled `.js`.
    ...(await typescriptModules()),
  ],
  project: ["**/*.{js,mjs,cjs,ts}", "!**/vendor/**"],
  // Declarations generated per schema definition or bundle export, whichever a reader
  // selects.
  ignore: ["browser/types/{contract,kernel}.ts"],
  paths: {
    "/runtime/*": composed("runtime"),
    "/vendor/*": composed("vendor"),
    "/widgets/*": composed("widgets"),
    "/probes/*": ["server/render/render-probes/*"],
  },
  ignoreDependencies: [
    // Loaded by string preset name in `.config/eslint.config.mjs` and `tests/runtime/lint-rule.mjs`.
    "@babel/preset-typescript",
    // Referenced in `worker/tsconfig.json` `compilerOptions.types`.
    "@cloudflare/workers-types",
    // The running Pi Roam supplies the plugin API and React (roam/web.tsx).
    "@earendil-works/pi-roam",
    "react",
    // Transitive TypeScript plugin bundled with `@effect/tsgo` and listed in `tsconfig.json` files.
    "@effect/language-service",
    // Direct version pin for CodeMirror's bundled Lezer core (`browser/vendor/codemirror.esm.js`).
    "@lezer/common",
    // CLI version read from `package.json` in `worker/Dockerfile` and `worker/test/config.test.ts`.
    "@openai/codex",
    // Dynamically imported per language in `build/vendor.mjs` and mapped in `browser/types/tsconfig.paths.json`.
    "@shikijs/langs",
    // Type declarations for `markdown-it` (`browser/types/markdown-source.ts`, `server/vendor/markdown-it.js`).
    "@types/markdown-it",
    // Ambient host modules supplied by Claude Code and the Antigravity Desktop sidecar runtime.
    "claude-code",
    "sidecar_sdk",
  ],
  include: [
    "files",
    "exports",
    "types",
    "cycles",
    "dependencies",
    "devDependencies",
    "unlisted",
  ],
  // Knip grades a cycle a warning by default, which exits 0.
  rules: { cycles: "error" },
};
