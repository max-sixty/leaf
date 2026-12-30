import { BunServices } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import {
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Path,
  PlatformError,
} from "effect";
import { runScrubbed } from "../platform/launcher-test-helpers";
import { readEvents } from "../records/events";
import { RevisionCache, revisionEvents } from "../source/revisions";
import { pluginRoot } from "../storage/files";
import { ServingRuntime } from "./runtime";
import { inDirectory } from "./serving-test-helpers";

/** The identity of this tree with `edited` altered. */
const identity = Effect.fnUntraced(function* (edited?: string) {
  const fs = yield* FileSystem.FileSystem;
  const target = edited && (yield* Path.Path).join(yield* pluginRoot(), edited);
  let sawTarget = false;
  const result = yield* ServingRuntime.use((runtime) =>
    Effect.succeed(runtime.identity),
  ).pipe(
    Effect.provide(ServingRuntime.layer),
    Effect.provideService(
      FileSystem.FileSystem,
      FileSystem.make({
        ...fs,
        readFile: (path) =>
          Effect.map(fs.readFile(path), (data) => {
            if (path !== target) return data;
            sawTarget = true;
            const extra = path.endsWith(".ts")
              ? new TextEncoder().encode("\nexport const __edited = 1;\n")
              : new Uint8Array([10]);
            return new Uint8Array([...data, ...extra]);
          }),
      }),
    ),
  );
  if (target !== undefined) expect(sawTarget, `${edited} must be read`).toBe(true);
  return result;
});

it.effect(
  "a page's own package changes its layer's identity, except by its instructions",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const page = yield* fs.makeTempDirectoryScoped();
      const kit = pathService.join(page, "kit");
      yield* fs.makeDirectory(pathService.join(kit, "instructions"), {
        recursive: true,
      });
      yield* fs.writeFileString(
        pathService.join(kit, "theme.css"),
        "p { color: red; }\n",
      );
      const layer = ServingRuntime.use((r) => r.layerMetadata(page, ["./kit"]));
      const before = yield* layer;
      yield* fs.writeFileString(
        pathService.join(kit, "instructions/author.md"),
        "Use it.\n",
      );
      expect(yield* layer).toEqual(before);
      yield* fs.writeFileString(
        pathService.join(kit, "theme.css"),
        "p { color: blue; }\n",
      );
      expect(yield* layer).not.toEqual(before);
    }).pipe(
      Effect.provide(Layer.provideMerge(ServingRuntime.layer, BunServices.layer)),
    ),
);

describe("ServingRuntime.identity", () => {
  it.effect.each([
    "browser/base.css",
    "browser/layouts.css",
    "browser/styles/tokens.css",
    "browser/styles/components/element-marks.css",
    "browser/styles/components/controls.css",
    "packages/default/styles/tally.css",
    "packages/default/registry.json",
    "packages/default/widgets/lf-options.ts",
    "packages/ui/vendor/ui-faces.css",
  ])("follows %s, which an open page runs", (path) =>
    Effect.gen(function* () {
      expect(yield* identity(path)).not.toBe(yield* identity());
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.effect.each([
    "packages/ui/instructions/author.md",
    "server/render/render-probes/layout.ts",
  ])("ignores %s, which no open page runs", (path) =>
    Effect.gen(function* () {
      expect(yield* identity(path)).toBe(yield* identity());
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.effect("carries no TypeScript source in ServingRuntime.source or probes", () =>
    ServingRuntime.use((runtime) =>
      Effect.sync(() => {
        expect([...runtime.source.keys()].filter((p) => p.endsWith(".ts"))).toEqual([]);
        expect([...runtime.probes.keys()].filter((p) => p.endsWith(".ts"))).toEqual([]);
        expect(runtime.probes.has("/probes/index.js")).toBe(true);
        expect(runtime.probes.has("/probes/layout.js")).toBe(true);
        expect(runtime.probes.has("/probes/driver.js")).toBe(false);
      }),
    ).pipe(Effect.provide(Layer.provideMerge(ServingRuntime.layer, BunServices.layer))),
  );

  it.live("follows edits to .ts runtime and package modules when .js is absent", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const temp = yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: "leaf-runtime-id-ts-" }),
      );
      const leafTs = pathService.join(temp, "browser", "leaf.ts");
      const widgetTs = pathService.join(
        temp,
        "packages",
        "sample",
        "widgets",
        "lf-sample.ts",
      );
      const probeTs = pathService.join(
        temp,
        "server",
        "render",
        "render-probes",
        "layout.ts",
      );
      for (const [file, content] of [
        [leafTs, "export const boot: number = 1;\n"],
        [widgetTs, "export const widget: number = 1;\n"],
        [probeTs, "export const probe: number = 1;\n"],
      ] as const) {
        yield* fs.makeDirectory(pathService.dirname(file), { recursive: true });
        yield* fs.writeFileString(file, content);
      }
      const before = (yield* ServingRuntime.make(temp)).identity;
      yield* fs.writeFileString(leafTs, "export const boot: number = 22;\n");
      const afterLeaf = (yield* ServingRuntime.make(temp)).identity;
      expect(afterLeaf).not.toBe(before);
      yield* fs.writeFileString(widgetTs, "export const widget: number = 33;\n");
      expect((yield* ServingRuntime.make(temp)).identity).not.toBe(afterLeaf);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.effect("concurrent cold vocabulary lookups compose the page's layer once", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const page = yield* fs.makeTempDirectoryScoped();
      const kit = pathService.join(page, "kit");
      yield* fs.makeDirectory(kit);
      const regPath = pathService.join(kit, "registry.json");
      yield* fs.writeFileString(regPath, "{}");

      let regReads = 0;
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const countingFs = FileSystem.make({
        ...fs,
        readFile: (path) =>
          path === regPath
            ? Effect.gen(function* () {
                regReads += 1;
                yield* Deferred.succeed(entered, undefined);
                yield* Deferred.await(release);
                return yield* fs.readFile(path);
              })
            : fs.readFile(path),
      });

      const artifact = {
        digest: "sha256:0000000000000000",
        html: new TextEncoder().encode("<p>Hi</p>"),
        packages: ["./kit"],
        hasLayerPackages: true,
        manifestBytes: new Uint8Array(0),
        resources: new Map(),
      };
      const results = yield* RevisionCache.use((cache) =>
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(
            Effect.all(
              Array.from({ length: 8 }, () => cache.vocabulary(artifact, page)),
              { concurrency: "unbounded" },
            ),
          );
          yield* Deferred.await(entered);
          yield* Deferred.succeed(release, undefined);
          return yield* Fiber.join(fiber);
        }),
      ).pipe(
        Effect.provide(RevisionCache.layer),
        Effect.provideService(FileSystem.FileSystem, countingFs),
      );

      expect(regReads).toBe(1);
      expect(results).toHaveLength(8);
      for (const vocab of results) expect(vocab).toBe(results[0]);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.effect("reuses cached ExecutingArtifact across distinct artifact objects", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const page = yield* fs.makeTempDirectoryScoped();
      const runtime = yield* ServingRuntime;
      const makeArtifact = (n: number) => ({
        digest: `sha256:${n.toString(16).padStart(16, "0")}`,
        html: new TextEncoder().encode(`<p>Rev ${n}</p>`),
        packages: [] as ReadonlyArray<string>,
        hasLayerPackages: false,
        manifestBytes: new Uint8Array(0),
        resources: new Map(),
      });

      const first = yield* runtime.executing(makeArtifact(1), page);
      const second = yield* runtime.executing(makeArtifact(1), page);
      expect(second).toBe(first);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.provideMerge(ServingRuntime.layer, BunServices.layer)),
    ),
  );

  it.effect(
    "does not retain failed lookups and falls back to last cached array-keyed layer/vocabulary on removal",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const page = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
        const kit = pathService.join(page, "kit");
        const regPath = pathService.join(kit, "registry.json");
        const themePath = pathService.join(kit, "theme.css");
        yield* fs.makeDirectory(kit);
        yield* fs.writeFileString(regPath, "{}");
        yield* fs.writeFileString(themePath, "p { color: red; }\n");

        // Fail once per target on the exact same key (unchanged pkgStamp) so a cache
        // that retains failures would fail the immediate retry too.
        const failOnce = new Set([regPath, themePath]);
        const flakyFs = FileSystem.make({
          ...fs,
          readFile: (path) =>
            failOnce.delete(path)
              ? Effect.fail(
                  PlatformError.systemError({
                    _tag: "Unknown",
                    module: "FileSystem",
                    method: "readFile",
                    pathOrDescriptor: path,
                    description: "transient read fault",
                  }),
                )
              : fs.readFile(path),
        });

        const makeArtifact = () => ({
          digest: "sha256:abcdef0123456789",
          html: new TextEncoder().encode("<p>Hi</p>"),
          packages: ["./kit"] as ReadonlyArray<string>,
          hasLayerPackages: true,
          manifestBytes: new Uint8Array(0),
          resources: new Map(),
        });

        yield* Effect.gen(function* () {
          const runtime = yield* ServingRuntime;
          const revCache = yield* RevisionCache;

          expect(
            (yield* Effect.result(revCache.vocabulary(makeArtifact(), page)))._tag,
          ).toBe("Failure");
          const vocab = yield* revCache.vocabulary(makeArtifact(), page);

          expect(
            (yield* Effect.result(runtime.executing(makeArtifact(), page)))._tag,
          ).toBe("Failure");
          const exec = yield* runtime.executing(makeArtifact(), page);

          // Removing `./kit` changes pkgStamp and triggers RefusedError; `cacheGetOrLast`
          // must match the array-valued `packages`/`widgets` keys and return the last good entry.
          yield* fs.remove(kit, { recursive: true });
          expect(yield* revCache.vocabulary(makeArtifact(), page)).toBe(vocab);
          const kept = yield* runtime.executing(makeArtifact(), page);
          expect(kept.identity).toBe(exec.identity);
          expect(kept.layerIdentity).toBe(exec.layerIdentity);

          // Restoring `./kit` with different CSS refreshes immediately.
          yield* fs.makeDirectory(kit);
          yield* fs.writeFileString(regPath, "{}");
          yield* fs.writeFileString(themePath, "p { color: blue; }\n");
          const refreshed = yield* runtime.executing(makeArtifact(), page);
          expect(refreshed).not.toBe(exec);
          expect(refreshed.layerIdentity).not.toBe(exec.layerIdentity);
        }).pipe(
          Effect.provide(
            Layer.mergeAll(ServingRuntime.layer, RevisionCache.layer).pipe(
              Layer.provide(Layer.succeed(FileSystem.FileSystem, flakyFs)),
            ),
          ),
          Effect.provideService(FileSystem.FileSystem, flakyFs),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});

/** A copy of this Leaf, run as an installed one is, and the page it makes and serves. */
const installedLeaf = Effect.fn("test.installedLeaf")(function* (
  dir: string,
  env: { readonly XDG_STATE_HOME: string },
) {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* pluginRoot();
  const copy = `${dir}/leaf`;
  const page = `${dir}/page`;
  for (const part of ["bin", "browser", "packages", "server"]) {
    yield* fs.copy(`${root}/${part}`, `${copy}/${part}`);
  }
  const run = (args: ReadonlyArray<string>, from = copy) =>
    runScrubbed(`${from}/bin/leaf`, args, { cwd: dir, env });
  const leaf = Effect.fnUntraced(function* (...args: ReadonlyArray<string>) {
    const { exitCode, stderr, stdout } = yield* run(args);
    expect(exitCode, stderr || stdout).toBe(0);
    return JSON.parse(stdout);
  });
  /** Write a version of the page that selects `packages`. */
  const version = Effect.fnUntraced(function* (...packages: ReadonlyArray<string>) {
    const selected = packages.flatMap((each) => ["--package", each]);
    yield* leaf("page", "init", ...selected, page);
    const words = `Wears ${packages.length} packages`;
    yield* fs.writeFileString(
      `${page}/index.html`,
      `<!doctype html><html lang="en"><head><title>P</title></head><body><main><p>${words}</p></main></body></html>`,
    );
    yield* leaf("page", "publish", page, "--text", words);
  });
  // The checkout stops the server, since a test may have removed the copy.
  const serve = Effect.acquireRelease(leaf("server", "start", page), () =>
    run(["server", "stop", page], root).pipe(Effect.scoped, Effect.orDie),
  ).pipe(Effect.map(({ url }) => new URL(url)));
  return { copy, page, run, serve, version };
});

const read = (url: URL) => Effect.promise(() => fetch(url).then((got) => got.text()));

describe("a server's packages", () => {
  it.live.each(["replaced", "removed"] as const)(
    "an earlier version wears the packages its server started with (%s)",
    (update) =>
      inDirectory(
        () => BunServices.layer,
        (dir, env) =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const { copy, page, serve, version } = yield* installedLeaf(dir, env);
            yield* fs.makeDirectory(`${dir}/project/widgets`, { recursive: true });
            yield* fs.writeFileString(
              `${dir}/project/widgets/helper.js`,
              'export { Html } from "/vendor/effect-ui.js";\n',
            );
            yield* version("motion", "./project");
            yield* version("reading");
            const url = yield* serve;

            const sheet = `${copy}/packages/motion/defaults.css`;
            yield* fs.writeFileString(sheet, ".from-the-update {}");
            if (update === "removed") {
              yield* fs.remove(`${copy}/browser`, { recursive: true });
              yield* fs.remove(`${copy}/packages`, { recursive: true });
            }

            const first = revisionEvents(yield* readEvents(page)).get(1)!;
            const at = (path: string) =>
              new URL(`${path}${url.search}`, new URL("revisions/", url));
            const document = yield* read(at(`${first.activation}.html`));
            const sheets = [...document.matchAll(/href="([^"]*theme[^"]*css)"/g)];
            const css = yield* Effect.forEach(sheets, ([, href]) => read(at(href!)));
            expect(css.join("")).toContain("lf-motion");
            expect(css.join("")).not.toContain(".from-the-update");
          }),
      ),
    { tags: ["integration"] },
  );

  it.live(
    "a server starts beside a misshapen package its page doesn't select",
    () =>
      inDirectory(
        () => BunServices.layer,
        (dir, env) =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const { copy, page, run, serve, version } = yield* installedLeaf(dir, env);
            yield* version("reading");
            // An editor's lock file is a link to nowhere.
            yield* fs.symlink(
              "nobody@host",
              `${copy}/packages/diff/widgets/.#helper.js`,
            );
            expect(yield* read(yield* serve)).toContain("Wears 1 packages");
            const refused = yield* run(["page", "init", "--package", "diff", page]);
            expect(refused.exitCode).toBe(1);
            expect(refused.stdout).toContain("must be a file or real directory");
          }),
      ),
    { tags: ["integration"] },
  );
});
