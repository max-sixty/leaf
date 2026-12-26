/**
 * Plugin payload, manifest, skill, root-instructions, and workflow invariants.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { decodeUtf8Strict } from "../source/urls";
import { isWithinDir, pluginRoot, statIfExists } from "./files";

const trackedFiles = Effect.fnUntraced(function* (root: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const out = yield* spawner.string(
    ChildProcess.make("git", ["-C", root, "ls-files", "-z"]),
  );
  return out.split("\0").filter((entry) => entry.length > 0);
});

describe("storage/payload (plugin payload, skills, instructions, and workflows)", () => {
  it.live(
    "Claude and Codex share one text-only plugin payload with canonical manifests, AGENTS.md, and lockfile policy",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const canonicalRoot = yield* fs.realPath(root);
        const readJson = (rel: string) =>
          fs
            .readFileString(pathService.join(root, rel))
            .pipe(Effect.map((text) => JSON.parse(text) as Record<string, unknown>));

        const claudeMarketplace = yield* readJson(".claude-plugin/marketplace.json");
        const codexMarketplace = yield* readJson(".agents/plugins/marketplace.json");
        const claudeManifest = yield* readJson(".claude-plugin/plugin.json");
        const codexManifest = yield* readJson(".codex-plugin/plugin.json");

        assert.strictEqual(
          (claudeMarketplace["plugins"] as Array<Record<string, unknown>>)[0]?.[
            "source"
          ],
          "./",
        );
        assert.deepStrictEqual(
          (codexMarketplace["plugins"] as Array<Record<string, unknown>>)[0]?.[
            "source"
          ],
          { source: "local", path: "./" },
        );
        assert.deepStrictEqual(
          (codexMarketplace["plugins"] as Array<Record<string, unknown>>)[0]?.[
            "policy"
          ],
          { installation: "AVAILABLE", authentication: "ON_INSTALL" },
        );
        assert.strictEqual(claudeManifest["name"], "leaf");
        assert.strictEqual(codexManifest["name"], "leaf");
        assert.isFalse("version" in claudeManifest);
        assert.isFalse("version" in codexManifest);

        for (const rel of [
          "bin/leaf",
          "pyproject.toml",
          "uv.lock",
          "hooks/hooks.json",
          "hooks/claude-code.ts",
          "hooks/codex.json",
          "hooks/scripts/background-watch.ts",
          ".antigravity-plugin/plugin.json",
          "hooks.json",
          "sidecars/leaf/sidecar.json",
          "sidecars/leaf/main.mjs",
          "sidecars/leaf/state.mjs",
          "skills/leaf/SKILL.md",
          "skills/leaf/references/authoring-questions.md",
          "skills/leaf/references/authoring-evidence.md",
          "skills/leaf/references/authoring-revisions.md",
          "skills/leaf/references/conversation-loop.md",
          "skills/leaf/references/handoff.md",
          "skills/leaf/references/threads.md",
          "skills/leaf/references/harnesses.md",
          "skills/leaf/references/page-checkpoints.md",
          "skills/leaf/references/extending-leaf.md",
          "skills/leaf/references/page-authoring.md",
          "skills/leaf/references/page-behavior.md",
          "skills/leaf/references/page-layout.md",
          "skills/leaf/references/page-margins-and-layers.md",
          "skills/leaf/references/live-samples.md",
          "skills/leaf/references/picture-parts.md",
          "skills/leaf/references/serving-pages.md",
          "skills/leaf-session-review/SKILL.md",
          "packages/default/registry.json",
          "packages/diagram/registry.json",
          "packages/diff/registry.json",
          "packages/playground/registry.json",
          "src/leaf/__main__.py",
        ]) {
          const stat = yield* statIfExists(pathService.join(root, rel));
          assert.strictEqual(stat?.type, "File", rel);
        }

        const tracked = yield* trackedFiles(root);
        assert.isAbove(tracked.length, 100);

        const agentsFiles = tracked.filter(
          (rel) => pathService.basename(rel) === "AGENTS.md",
        );
        assert.isNotEmpty(agentsFiles);

        const escapingSymlinks: Array<string> = [];
        const binaryFiles: Array<string> = [];
        const topDirs = new Set<string>();

        for (const rel of tracked) {
          const slash = rel.indexOf("/");
          if (slash > 0) {
            const top = rel.slice(0, slash);
            if (!top.startsWith(".")) topDirs.add(top);
          }
          const full = pathService.join(root, rel);
          const linfo = yield* fs
            .lstat(full)
            .pipe(Effect.orElseSucceed(() => undefined));
          if (linfo === undefined) continue;
          if (pathService.basename(rel) === "AGENTS.md") {
            assert.strictEqual(linfo.type, "File", rel);
          }
          if (linfo.type === "SymbolicLink") {
            const resolved = yield* fs.realPath(full);
            if (!isWithinDir(resolved, canonicalRoot)) {
              escapingSymlinks.push(rel);
            }
            continue;
          }
          if (linfo.type === "File") {
            const bytes = yield* fs.readFile(full);
            if (decodeUtf8Strict(bytes)._tag === "Failure") {
              binaryFiles.push(rel);
            }
          }
        }

        assert.deepStrictEqual(escapingSymlinks, []);
        assert.deepStrictEqual(
          binaryFiles,
          [],
          `binary files in the tree: ${binaryFiles.join(", ")}`,
        );

        // No custom package index or uv.toml; uv.lock is the sole .lock file.
        const pyprojectLines = (
          yield* fs.readFileString(pathService.join(root, "pyproject.toml"))
        ).split(/\r?\n/);
        assert.deepStrictEqual(
          pyprojectLines.filter(
            (line) => line.includes("index") && !line.trimStart().startsWith("#"),
          ),
          [],
        );
        assert.deepStrictEqual(
          tracked.filter((rel) => pathService.basename(rel) === "uv.toml"),
          [],
        );
        assert.deepStrictEqual(
          tracked.filter((rel) => rel.endsWith(".lock")),
          ["uv.lock"],
        );

        // Root AGENTS.md names every non-dot top-level directory in the tree.
        const rootAgents = yield* fs.readFileString(pathService.join(root, "AGENTS.md"));
        const unnamed = [...topDirs]
          .sort()
          .filter((dir) => !rootAgents.includes(`\`${dir}/`));
        assert.deepStrictEqual(unnamed, [], `unnamed in AGENTS.md: ${unnamed}`);
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "routes every shipped skill reference, caps every skill markdown file at 30k chars, and shares repository skills between Claude and Codex",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();

        // Every shipped skill routes every references/**/*.md file in SKILL.md.
        const skillFiles = (
          yield* fs.glob("*/SKILL.md", { root: pathService.join(root, "skills") })
        ).sort();
        assert.isNotEmpty(skillFiles);
        for (const relSkill of skillFiles) {
          const skillRoot = pathService.join(root, "skills", pathService.dirname(relSkill));
          const refDir = pathService.join(skillRoot, "references");
          if ((yield* statIfExists(refDir))?.type !== "Directory") continue;
          const skillText = yield* fs.readFileString(
            pathService.join(skillRoot, "SKILL.md"),
          );
          const refs = (yield* fs.glob("**/*.md", { root: refDir })).sort();
          assert.isNotEmpty(refs, `empty references dir under ${skillRoot}`);
          for (const ref of refs) {
            const relRef = `references/${ref}`;
            assert.include(skillText, relRef, `${skillRoot}: ${relRef}`);
          }
        }

        // Every skill markdown file under skills/ and .claude/skills/ stays <= 30,000 chars.
        const oversized: Record<string, number> = {};
        for (const base of ["skills", ".claude/skills"]) {
          const baseDir = pathService.join(root, base);
          const mds = (yield* fs.glob("**/*.md", { root: baseDir })).sort();
          for (const rel of mds) {
            const parts = rel.split("/");
            if (
              pathService.basename(rel) === "SKILL.md" ||
              parts.includes("references") ||
              parts.includes("instructions")
            ) {
              const text = yield* fs.readFileString(pathService.join(baseDir, rel));
              if (text.length > 30_000) {
                oversized[`${base}/${rel}`] = text.length;
              }
            }
          }
        }
        assert.deepStrictEqual(oversized, {});

        // .agents/skills symlink resolves to .claude/skills.
        const claudeSkills = pathService.join(root, ".claude", "skills");
        const codexSkills = pathService.join(root, ".agents", "skills");
        assert.strictEqual((yield* fs.lstat(codexSkills)).type, "SymbolicLink");
        assert.strictEqual(
          yield* fs.realPath(codexSkills),
          yield* fs.realPath(claudeSkills),
        );
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("workflow shell continuations use literal blocks rather than plain scalars", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* pluginRoot();
      const workflowsDir = pathService.join(root, ".github", "workflows");
      const files = (yield* fs.glob("*.y*ml", { root: workflowsDir })).sort();
      assert.isNotEmpty(files);
      const offenders: Array<string> = [];
      for (const rel of files) {
        const lines = (
          yield* fs.readFileString(pathService.join(workflowsDir, rel))
        ).split(/\r?\n/);
        lines.forEach((line, idx) => {
          if (/^\s*run:\s+.*\\\s*$/.test(line)) {
            offenders.push(`.github/workflows/${rel}:${idx + 1}`);
          }
        });
      }
      assert.deepStrictEqual(offenders, []);
    }).pipe(Effect.provide(BunServices.layer)),
  );
});
