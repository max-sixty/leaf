export default {
  test: {
    globalSetup: ["server/platform/vitest-setup.ts"],
    testTimeout: 30_000,
  },
};
