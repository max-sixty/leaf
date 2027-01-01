// The formatter's settings, which oxfmt finds here.
export default {
  printWidth: 88,
  // package.json keeps its authored key order.
  sortPackageJson: false,
  ignorePatterns: [
    // TOML keeps its authors' layout, such as uv's one-per-line dependency lists.
    "**/*.toml",
    // Bundled JavaScript keeps the compiler's layout and minification.
    "browser/vendor/",
    "packages/**/vendor/",
    "server/vendor/",
    // Generated sources keep the bytes their producer writes and checks
    // (`build/styles.ts`, `build/browser/build.ts`, `build/browser/contract-types.ts`).
    "browser/styles/vendor/",
    "browser/types/public/",
    "browser/types/{contract,kernel}.ts",
    "{browser,packages/*}/registry.d.ts",
    // Compiler paths keep the browser build's generated JSON layout.
    "browser/types/tsconfig.paths.json",
    // Padding the glossary's table cells would take the file past the harness's
    // 30,000-character single-read limit.
    ".claude/skills/developing-leaf/references/glossary.md",
    // Package locks, Tend workflows, recorded test output and the protocol baseline
    // keep their producers' bytes.
    "**/pnpm-lock.yaml",
    ".github/workflows/tend-*.yaml",
    "build/browser/protocol-baseline.json",
  ],
};
