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
    "server/render/render-probes/*.js",
    "server/pages/static-export.js",
    // Scripts the suite injects into pages, and the pages' own.
    "tests/*.{js,mjs}",
    "tests/fixtures/**/*.js",
    // The in-page modules, whose exports Python calls by name
    // (dev/leaf_dev/in_page/__init__.py).
    "{tests,dev/leaf_dev}/in_page/*.js",
    "examples/**/*.{js,mjs}",
    // Programs Node, Bun, the Workers runtime and the harnesses run.
    "tests/render-check.ts",
    "tests/served-records.ts",
    "tests/runtime/*.test.mjs",
    // What Bun preloads for each of them (`.config/bunfig.runtime.toml`).
    "tests/runtime/dom.mjs",
    "tests/e2e/**/*.spec.ts",
    "tests/e2e/harness/global-setup.ts",
    "tests/e2e/leaf-host/main.ts",
    ".config/playwright.config.ts",
    "server/main.ts",
    "server/platform/{build,flock-worker,vitest-setup}.ts",
    "server/platform/start.js",
    // Canonical served-state schema catalog; each definition is exported for callers and docs.
    "server/serving/served-state.ts",
    "server/**/*.test.ts",
    ".config/vitest.server.config.ts",
    "dev/ts/main.ts",
    "dev/ts/panel-paint.ts",
    "dev/ts/lib/arm-records.ts",
    "dev/ts/**/*.test.ts",
    "dev/ts/bench-server.ts",
    "dev/ts/server-bridge.ts",
    "dev/ts/commands/*.ts",
    ".config/vitest.dev.config.ts",
    "{build,dev,evals,.github/scripts}/**/*.{js,mjs,cjs}",
    "hooks/*.ts",
    "hooks/scripts/*.ts",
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
  ignore: ["browser/types/contract.ts"],
  paths: {
    "/runtime/*": composed("runtime"),
    "/vendor/*": composed("vendor"),
    "/widgets/*": composed("widgets"),
    "/probes/*": ["server/render/render-probes/*"],
  },
  include: ["files", "exports", "types", "cycles"],
  // Knip grades a cycle a warning by default, which exits 0.
  rules: { cycles: "error" },
};
