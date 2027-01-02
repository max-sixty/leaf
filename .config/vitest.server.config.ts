import process from "node:process";

const failing = `${import.meta.dirname}/../tests/fixtures/programs/failing`;

export default {
  resolve: {
    // The bundle `bin/leaf` loads. The copy in `node_modules` leaves a clone of Chrome
    // behind at each launch on macOS (`build/vendor.ts`).
    alias: {
      "playwright-core": `${import.meta.dirname}/../server/vendor/playwright-core.js`,
    },
  },
  test: {
    include: ["server/**/*.test.ts", "worker/server/**/*.test.ts"],
    globalSetup: [
      "server/platform/vitest-setup.ts",
      "tests/e2e/harness/browser-install.ts",
    ],
    // A page server asks a harness's program to title threads, so ones that fail at once
    // come ahead of the developer's own. How a page's link opens depends on whether
    // Leaf runs over SSH or in a container (`pageLinks`), so these tests read as neither.
    env: {
      PATH: `${failing}:${process.env.PATH ?? ""}`,
      SSH_CONNECTION: "",
      TERM_PROGRAM: "vscode",
    },
    testTimeout: 300_000,
    tags: [{ name: "integration" }],
  },
};
