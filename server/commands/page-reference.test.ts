import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { LAYER_FILE } from "../source/layer";
import { KERNEL_PROTOCOL, type RegistryObject } from "../source/registry";
import { EVENTS_FILE, pluginRoot } from "../storage/files";
import { getMainTs, runMainCli, runProcess } from "./cli-test-helpers";

describe("commands/page-reference (production main.ts CLI, refusals, and EPIPE)", () => {
  it.live(
    "runs `server/main.ts page reference` end-to-end: valid PAGE & PAGE/index.html, --help, usage error, structured refusals, and quiet EPIPE",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const mainTs = yield* getMainTs;
        const root = yield* pluginRoot();
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ref-cli-" });
        const pageDir = pathService.join(tmp, "demo");
        yield* fs.makeDirectory(pageDir);
        yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
        yield* fs.writeFileString(
          pathService.join(pageDir, LAYER_FILE),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["reading", "diff", "monitoring"],
          }),
        );

        // Success via PAGE directory (prunes internal $events and $keys)
        const okDir = yield* runMainCli(["page", "reference", pageDir]);
        assert.strictEqual(okDir.exitCode, 0, okDir.stderr);
        assert.strictEqual(okDir.stderr, "");
        const parsed = JSON.parse(okDir.stdout.trim()) as RegistryObject;
        assert.isUndefined(parsed["$events"]);
        assert.isUndefined(parsed["$keys"]);
        assert.isDefined(parsed["lf-diff"]);
        assert.isDefined(parsed["lf-options"]);
        assert.deepStrictEqual(parsed["$layer"], {
          packages: ["reading", "diff", "monitoring"],
        });
        assert.isDefined(
          ((parsed["$data"] as RegistryObject)["contracts"] as RegistryObject)[
            "unified-diff"
          ],
        );
        const instructions = parsed["$instructions"] as Record<
          string,
          Record<string, string>
        >;
        assert.deepStrictEqual(Object.keys(instructions), ["author", "coordinator"]);
        assert.deepStrictEqual(Object.keys(instructions["author"]!), [
          "reading",
          "diff",
          "monitoring",
        ]);

        // Exact top-level key lookup via variadic [name...]
        const scoped = yield* runMainCli([
          "page",
          "reference",
          pageDir,
          "lf-options",
          "lf-option",
          "$instructions",
        ]);
        assert.strictEqual(scoped.exitCode, 0, scoped.stderr);
        assert.strictEqual(scoped.stderr, "");
        const scopedJson = JSON.parse(scoped.stdout.trim()) as RegistryObject;
        assert.deepStrictEqual(Object.keys(scopedJson), [
          "lf-options",
          "lf-option",
          "$instructions",
        ]);
        assert.deepStrictEqual(scopedJson["lf-options"], parsed["lf-options"]);
        assert.deepStrictEqual(scopedJson["lf-option"], parsed["lf-option"]);
        assert.deepStrictEqual(scopedJson["$instructions"], parsed["$instructions"]);

        const canonPageDir = yield* fs.realPath(pageDir);
        // Unknown key from a bundled package refuses (exit 1) with exact `leaf page init --package` hint
        const missingBundled = yield* runMainCli([
          "page",
          "reference",
          pageDir,
          "lf-diagram",
        ]);
        assert.strictEqual(missingBundled.exitCode, 1);
        const missingBundledErr = String(
          (JSON.parse(missingBundled.stdout.trim()) as Record<string, unknown>)[
            "error"
          ],
        );
        assert.include(missingBundledErr, "'lf-diagram'");
        assert.include(
          missingBundledErr,
          `leaf page init --package reading --package diff --package monitoring --package diagram ${canonPageDir}`,
        );

        // Unknown key from an installed package also hints `leaf page init --package`
        const xdgState = pathService.join(tmp, "xdg-state");
        const installedSnap = pathService.join(tmp, "installed-kit");
        yield* fs.makeDirectory(installedSnap, { recursive: true });
        yield* fs.writeFileString(
          pathService.join(installedSnap, "registry.json"),
          JSON.stringify({
            "lf-custom-widget": { description: "Custom installed widget." },
          }),
        );
        const namesDir = pathService.join(xdgState, "leaf", "packages", "names");
        yield* fs.makeDirectory(namesDir, { recursive: true });
        yield* fs.symlink(installedSnap, pathService.join(namesDir, "custom-kit"));
        const missingInstalled = yield* runMainCli(
          ["page", "reference", pageDir, "lf-custom-widget"],
          { env: { XDG_STATE_HOME: xdgState } },
        );
        assert.strictEqual(missingInstalled.exitCode, 1);
        assert.include(
          String(
            (JSON.parse(missingInstalled.stdout.trim()) as Record<string, unknown>)[
              "error"
            ],
          ),
          `leaf page init --package reading --package diff --package monitoring --package custom-kit ${canonPageDir}`,
        );

        // Unknown keys with no package provider (including pruned $events/$keys & prototype keys) refuse cleanly
        for (const bogus of ["lf-bogus", "$events", "$keys", "toString"]) {
          const unknownRes = yield* runMainCli(["page", "reference", pageDir, bogus]);
          assert.strictEqual(unknownRes.exitCode, 1, bogus);
          const errMsg = String(
            (JSON.parse(unknownRes.stdout.trim()) as Record<string, unknown>)["error"],
          );
          assert.include(errMsg, `'${bogus}'`);
          assert.notInclude(errMsg, "leaf page init");
        }

        // Success via PAGE/index.html
        const okHtml = yield* runMainCli([
          "page",
          "reference",
          pathService.join(pageDir, "index.html"),
        ]);
        assert.strictEqual(okHtml.exitCode, 0, okHtml.stderr);
        assert.strictEqual(okHtml.stdout, okDir.stdout);

        // Piped to `head -c 64` (triggers EPIPE on >100KB output) exits 0 quietly
        const pipeCmd = `set -o pipefail; ${JSON.stringify(process.execPath)} --no-install ${JSON.stringify(mainTs)} page reference ${JSON.stringify(pageDir)} | head -c 64`;
        const piped = yield* runProcess("bash", ["-c", pipeCmd], { cwd: root });
        assert.strictEqual(piped.exitCode, 0, piped.stderr);
        assert.strictEqual(piped.stderr, "");
        assert.isTrue(piped.stdout.startsWith('{"$public-modules":'));

        // --help prints plain text ending with the RESULT schema
        const help = yield* runMainCli(["page", "reference", "--help"]);
        assert.strictEqual(help.exitCode, 0, help.stderr);
        assert.include(help.stdout, "Print the elements a page may use");
        assert.include(help.stdout, "\nRESULT\n");
        assert.include(help.stdout, "  $layer?: object");
        assert.include(help.stdout, "  $instructions?: {[key]: {[key]: string}}");
        assert.include(help.stdout, "  $modules?: {[key]: string}");
        assert.include(help.stdout, "  $data?: object");

        // Usage error -> exit 2, JSON refusal on stdout (silent stderr when merged via LEAF_STDERR_APART=0)
        const usageErr = yield* runMainCli(["page", "reference", "--bogus", pageDir], {
          env: { LEAF_STDERR_APART: "0" },
        });
        assert.strictEqual(usageErr.exitCode, 2);
        assert.strictEqual(usageErr.stderr, "");
        const usageJson = JSON.parse(usageErr.stdout.trim()) as Record<string, unknown>;
        assert.include(String(usageJson["error"]), "--bogus");
        assert.isString(usageJson["usage"]);

        // Invalid page/registry.json -> exit 1, refusal JSON with findings on stdout + human line on stderr when LEAF_STDERR_APART=1
        yield* fs.makeDirectory(pathService.join(pageDir, "page"));
        yield* fs.writeFileString(
          pathService.join(pageDir, "page", "registry.json"),
          JSON.stringify({
            "lf-bad": { description: "Bad.", attributes: { type: "wrong" } },
          }),
        );
        const badDecl = yield* runMainCli(["page", "reference", pageDir], {
          env: { LEAF_STDERR_APART: "1" },
        });
        assert.strictEqual(badDecl.exitCode, 1);
        assert.include(badDecl.stderr, "leaf: ");
        const badDeclJson = JSON.parse(badDecl.stdout.trim()) as {
          error: string;
          findings: Array<Record<string, unknown>>;
        };
        assert.strictEqual(badDeclJson.findings.length, 1);
        assert.strictEqual(badDeclJson.findings[0]!["code"], "attributes-schema");
        assert.strictEqual(badDeclJson.findings[0]!["at"], "<lf-bad>");
        assert.isUndefined(badDeclJson.findings[0]!["text"]);

        // Duplicate package in layer.json -> exit 1 on stdout
        yield* fs.remove(pathService.join(pageDir, "page", "registry.json"));
        yield* fs.writeFileString(
          pathService.join(pageDir, LAYER_FILE),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["reading", "reading"],
          }),
        );
        const dupRes = yield* runMainCli(["page", "reference", pageDir]);
        assert.strictEqual(dupRes.exitCode, 1);
        const dupJson = JSON.parse(dupRes.stdout.trim()) as {
          findings: Array<Record<string, unknown>>;
        };
        assert.strictEqual(dupJson.findings[0]!["code"], "layer-unavailable");

        // Missing layer.json -> exit 1 on stdout
        yield* fs.remove(pathService.join(pageDir, LAYER_FILE));
        const noLayer = yield* runMainCli(["page", "reference", pageDir]);
        assert.strictEqual(noLayer.exitCode, 1);
        const noLayerJson = JSON.parse(noLayer.stdout.trim()) as {
          readonly error: string;
          readonly findings: ReadonlyArray<{ readonly code: string }>;
        };
        assert.include(noLayerJson.error, `has no ${LAYER_FILE}`);
        assert.strictEqual(noLayerJson.findings[0]?.code, "no-layer");

        // Newer protocol -> exit 1 on stdout with newer-layer finding
        yield* fs.writeFileString(
          pathService.join(pageDir, LAYER_FILE),
          JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL + 5}`, packages: [] }),
        );
        const newer = yield* runMainCli(["page", "reference", pageDir]);
        assert.strictEqual(newer.exitCode, 1);
        const newerJson = JSON.parse(newer.stdout.trim()) as {
          error: string;
          findings: Array<Record<string, unknown>>;
        };
        assert.strictEqual(newerJson.findings[0]!["code"], "newer-layer");
        assert.include(newerJson.error, "Use a newer Leaf");

        // Uninitialized directory -> exit 1 on stdout
        const uninit = pathService.join(tmp, "uninit");
        yield* fs.makeDirectory(uninit);
        const uninitRes = yield* runMainCli(["page", "reference", uninit]);
        assert.strictEqual(uninitRes.exitCode, 1);
        assert.include(
          String(
            (JSON.parse(uninitRes.stdout.trim()) as Record<string, unknown>)["error"],
          ),
          "is not an initialized page",
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    { tags: ["integration"] },
  );
});
