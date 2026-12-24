import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Option, Path } from "effect";
import { loadSettings, parseSettings, userInstructions } from "./toml-trial.ts";

describe("TOML parity trial (effect/encoding/Toml vs machine.py:settings)", () => {
  it.effect(
    "parses valid keys, multiline instructions, and ignores unknown keys of any type",
    () =>
      Effect.gen(function* () {
        const toml = [
          "# Leaf machine settings",
          'host = "devbox.internal"',
          'instructions = """',
          "  Keep charts minimal.",
          '"""',
          "full_trace = true",
          "",
          "# Unknown keys from a newer Leaf or mistyped names are ignored without inspection",
          "future_number = 42",
          'future_list = ["a", "b"]',
          "future_timestamp = 2026-04-20T12:00:00Z",
          "[future_table]",
          "enabled = false",
        ].join("\n");

        const settings = yield* parseSettings(toml, "/tmp/config.toml");
        assert.deepStrictEqual(settings, {
          host: "devbox.internal",
          instructions: "  Keep charts minimal.\n",
          full_trace: true,
        });
        assert.deepStrictEqual(
          userInstructions(settings),
          Option.some("Keep charts minimal."),
        );
        assert.isTrue(Option.isNone(userInstructions({ instructions: "   \n\t " })));
        assert.isTrue(Option.isNone(userInstructions({})));
      }),
  );

  it.effect("refuses wrong value types for known keys naming the file path", () =>
    Effect.gen(function* () {
      const badTrace = yield* Effect.flip(
        parseSettings('full_trace = "true"', "/home/u/.config/leaf/config.toml"),
      );
      assert.strictEqual(badTrace._tag, "SettingsError");
      assert.include(badTrace.message, "/home/u/.config/leaf/config.toml");
      assert.include(badTrace.message, "full_trace takes true or false");

      const badHost = yield* Effect.flip(
        parseSettings("host = 8080", "/home/u/.config/leaf/config.toml"),
      );
      assert.include(badHost.message, "host takes a string");

      const badInstructions = yield* Effect.flip(
        parseSettings("instructions = false", "/home/u/.config/leaf/config.toml"),
      );
      assert.include(badInstructions.message, "instructions takes a string");
    }),
  );

  it.effect("refuses malformed TOML naming the file path", () =>
    Effect.gen(function* () {
      const unclosed = yield* Effect.flip(
        parseSettings("full_trace = [", "/etc/leaf/config.toml"),
      );
      assert.strictEqual(unclosed._tag, "SettingsError");
      assert.include(unclosed.message, "/etc/leaf/config.toml");

      const duplicate = yield* Effect.flip(
        parseSettings('host = "a"\nhost = "b"\n', "/etc/leaf/config.toml"),
      );
      assert.strictEqual(duplicate._tag, "SettingsError");
      assert.include(duplicate.message, "/etc/leaf/config.toml");
    }),
  );

  it.effect(
    "returns {} when config.toml does not exist and reads real files via FileSystem",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-toml-" });
        const missing = path.join(dir, "config.toml");

        assert.deepStrictEqual(yield* loadSettings(missing), {});

        yield* fs.writeFileString(missing, 'host = "127.0.0.1"\nfull_trace = false\n');
        assert.deepStrictEqual(yield* loadSettings(missing), {
          host: "127.0.0.1",
          full_trace: false,
        });
      }).pipe(Effect.provide(BunServices.layer)),
  );
});
