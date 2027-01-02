/** `leaf sandbox {allow, disallow}`: what each does to the user's Claude Code settings. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import { runScrubbed } from "../platform/launcher-test-helpers";
import { agentsLayer, inDirectory } from "../serving/serving-test-helpers";
import { launcher } from "../storage/files";

const settingsAfter = Effect.fn("test.settingsAfter")(function* (
  dir: string,
  verb: "allow" | "disallow",
) {
  const ran = yield* runScrubbed(yield* launcher(), ["sandbox", verb], {
    env: {
      XDG_STATE_HOME: `${dir}/state`,
      XDG_CONFIG_HOME: `${dir}/config`,
      CLAUDE_CONFIG_DIR: `${dir}/claude`,
    },
  });
  assert.strictEqual(ran.exitCode, 0, ran.stderr);
  const fs = yield* FileSystem.FileSystem;
  return {
    said: ran.stdout,
    text: yield* fs.readFileString(`${dir}/claude/settings.json`),
  };
});

describe("leaf sandbox", () => {
  it.live("adds the bridge's address, and takes out only what it added", () =>
    inDirectory(agentsLayer, (dir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const settings = {
          theme: "dark",
          sandbox: { enabled: true, network: { allowedDomains: ["example.com"] } },
        };
        yield* fs.makeDirectory(`${dir}/claude`);
        yield* fs.writeFileString(
          `${dir}/claude/settings.json`,
          JSON.stringify(settings),
        );
        // A second yes finds the address there, and it is still Leaf's to take out.
        yield* settingsAfter(dir, "allow");
        const allowed = yield* settingsAfter(dir, "allow");
        assert.deepStrictEqual(JSON.parse(allowed.text), {
          theme: "dark",
          sandbox: {
            enabled: true,
            network: { allowedDomains: ["example.com", "127.0.0.1"] },
          },
        });
        const disallowed = yield* settingsAfter(dir, "disallow");
        assert.deepStrictEqual(JSON.parse(disallowed.text), settings);
      }),
    ),
  );

  const own = '{"sandbox":{"network":{"allowedDomains":["127.0.0.1"]}}}';
  for (const [what, text, linked, said] of [
    ["the address the user added", own, false, "already let"],
    ["a file with comments", '{\n  // Mine.\n  "theme": "dark",\n}', false, "left"],
    ["a list in another shape", '{"sandbox":{"network":[]}}', false, "left"],
    ["a linked file", '{"theme":"dark"}', true, "left"],
  ] as const) {
    it.live(`leaves ${what} as it is`, () =>
      inDirectory(agentsLayer, (dir) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* fs.makeDirectory(`${dir}/claude`);
          const file = `${dir}/${linked ? "dotfiles" : "claude/settings"}.json`;
          yield* fs.writeFileString(file, text);
          if (linked) yield* fs.symlink(file, `${dir}/claude/settings.json`);
          const allowed = yield* settingsAfter(dir, "allow");
          assert.include(allowed.said, said);
          assert.strictEqual(allowed.text, text);
          assert.strictEqual((yield* settingsAfter(dir, "disallow")).text, text);
        }),
      ),
    );
  }
});
