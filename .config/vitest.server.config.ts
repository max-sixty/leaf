import process from "node:process";

const failing = `${import.meta.dirname}/../tests/fixtures/programs/failing`;

export default {
  test: {
    include: ["server/**/*.test.ts", "worker/server/**/*.test.ts"],
    globalSetup: ["server/platform/vitest-setup.ts"],
    // A page server asks a harness's program to title threads, so ones that fail at once
    // come ahead of the developer's own.
    env: { PATH: `${failing}:${process.env.PATH ?? ""}` },
    testTimeout: 300_000,
    tags: [{ name: "integration" }],
  },
};
