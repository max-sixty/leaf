export default {
  test: {
    include: ["dev/ts/**/*.test.ts"],
    testTimeout: 120_000,
    globalSetup: ["tests/e2e/harness/browser-install.ts"],
    // Playwright sends this module's loader to the page as source, where Vite's rewrite
    // of its `import()` names a function the page doesn't have.
    server: { deps: { external: [/\/tests\/e2e\/harness\/in-page\.ts$/] } },
  },
};
