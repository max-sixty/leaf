export default {
  test: {
    include: ["dev/ts/**/*.test.ts"],
    testTimeout: 120_000,
    maxConcurrency: 3,
  },
};
