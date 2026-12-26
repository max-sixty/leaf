export default {
  test: {
    globalSetup: ["server/platform/vitest-setup.ts"],
    testTimeout: 300_000,
  },
};
