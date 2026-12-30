import { BunServices } from "@effect/platform-bun";
import { ConfigProvider, Effect, FileSystem, Path, Result } from "effect";
import { describe, expect, it } from "vitest";
import { FILE_BINDINGS_FILE } from "../storage/files";
import {
  DATA_SOURCE_RECORD,
  type DataSourceEntry,
  dataDocumentReadings,
  dataVersion,
  declaredDataBindings,
  jmespathSearch,
  judgeDataReading,
  mergeDataDocumentReadings,
  payloadError,
  readData,
  sourceReading,
  resourceUrls,
  sourceFilePath,
  valueRevision,
} from "./data";
import { FILE_BINDINGS_RECORD, hostBindingsPath } from "./file-bindings";
import { parseSourceDocument } from "./html";
import { type ComposedRegistry, EMPTY_COMPOSED_REGISTRY } from "./registry";

const runScoped = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    FileSystem.FileSystem | Path.Path | import("effect/Scope").Scope
  >,
) => Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(BunServices.layer)));

const counting = (contract: string, type: string): ComposedRegistry => ({
  ...EMPTY_COMPOSED_REGISTRY,
  $data: {
    description: "",
    contracts: { [contract]: { description: "", schema: { type } } },
  },
});

const publish = (path: string, contract: string, run: string, value: unknown) =>
  DATA_SOURCE_RECORD.write(path, {
    contract,
    run,
    updated: "2026-01-01T00:00:00Z",
    value,
  });

describe("source/data — JMESPath, contracts, publications & bound files", () => {
  it("evaluates full JMESPath expressions cleanly (nested flattens, functions, and __proto__ safety)", () => {
    const sample = {
      images: [
        { url: "/media/a.png", width: 100 },
        { url: "/media/b.png", width: 200 },
      ],
      optional: "/media/cover.png",
      nested: [[1, 2], [3]],
      builds: [
        { images: [{ url: "/media/b1.png" }, { url: "/media/b2.png" }] },
        { images: [{ url: "/media/b3.png" }] },
      ],
      a: [{ b: [1, 2] }, { b: [3] }],
      m: [[[1]], [[2, 3]]],
    };

    const unwrap = (expr: string) => {
      const res = jmespathSearch(expr, sample);
      expect(Result.isSuccess(res)).toBe(true);
      return Result.isSuccess(res) ? res.success : undefined;
    };

    expect(unwrap("images[].url")).toEqual(["/media/a.png", "/media/b.png"]);
    expect(unwrap("optional")).toBe("/media/cover.png");
    expect(unwrap("images[?width > `150`].url")).toEqual(["/media/b.png"]);
    expect(unwrap("images[0].url")).toBe("/media/a.png");
    expect(unwrap("images[-1].url")).toBe("/media/b.png");
    expect(unwrap("nested[]")).toEqual([1, 2, 3]);
    expect(unwrap("images[*].{u: url}")).toEqual([
      { u: "/media/a.png" },
      { u: "/media/b.png" },
    ]);
    expect(unwrap("builds[].images[].url")).toEqual([
      "/media/b1.png",
      "/media/b2.png",
      "/media/b3.png",
    ]);
    expect(unwrap("a[*].b[]")).toEqual([1, 2, 3]);
    expect(unwrap("m[][]")).toEqual([1, 2, 3]);
    expect(unwrap("length(images)")).toBe(2);
    expect(unwrap("__proto__")).toBeNull();
    expect(unwrap("missing.path")).toBeNull();

    const invalid = jmespathSearch("images[", sample);
    expect(Result.isFailure(invalid)).toBe(true);
  });

  it("extracts and validates media resource URLs declared by data contracts", () => {
    const contractDecl = {
      schema: {
        type: "object",
        properties: {
          images: {
            type: "array",
            items: {
              type: "object",
              properties: { url: { type: "string" } },
              required: ["url"],
            },
          },
          optional: { type: ["string", "null"] },
        },
        required: ["images"],
      },
      resources: ["images[].url", "optional"],
    };
    const registry: ComposedRegistry = {
      ...EMPTY_COMPOSED_REGISTRY,
      $data: {
        description: "",
        contracts: { "gallery/v1": { description: "", ...contractDecl } },
      },
    };

    const valid = {
      images: [{ url: "/media/0123456789abcdef.png" }],
      optional: null,
    };
    const extracted = resourceUrls(valid, contractDecl);
    expect(Result.isSuccess(extracted)).toBe(true);
    if (Result.isSuccess(extracted)) {
      expect([...extracted.success]).toEqual(["/media/0123456789abcdef.png"]);
    }
    expect(payloadError("source 'g'", "gallery/v1", valid, registry)).toBeNull();

    const badUrl = {
      images: [{ url: "javascript:alert(1)" }],
    };
    expect(payloadError("source 'g'", "gallery/v1", badUrl, registry)).toContain(
      "/media/",
    );

    expect(payloadError("source 'g'", "unknown-contract", valid, registry)).toContain(
      "undeclared contract",
    );
  });

  it("hashes value revisions deterministically and detects data binding conflicts", () => {
    expect(valueRevision({ a: 1, b: 2 })).toMatch(/^[a-f0-9]{16}$/);
    expect(valueRevision({ a: 1, b: 2 })).toBe(valueRevision({ a: 1, b: 2 }));
    expect(valueRevision({ a: 1, b: 2 })).not.toBe(valueRevision({ a: 1, b: 3 }));

    // Two errored sources with different prose hash to the same dataVersion.
    const errA = dataVersion({
      s: {
        contract: "series",
        revision: "aaaa",
        run: "r1",
        updated: "2026-12-24T10:00:00+00:00",
        error: "error wording A",
      },
    });
    const errB = dataVersion({
      s: {
        contract: "series",
        revision: "aaaa",
        run: "r1",
        updated: "2026-12-24T10:00:00+00:00",
        error: "completely different prose B",
      },
    });
    expect(errA).toBe(errB);

    const registry: ComposedRegistry = {
      ...EMPTY_COMPOSED_REGISTRY,
      "lf-alpha": {
        description: "",
        attributes: {
          type: "object",
          properties: { id: { type: "string" }, src: { type: "string" } },
        },
        content: "empty",
        inputs: { data: { source: "src", contract: "c/one" } },
      },
      "lf-beta": {
        description: "",
        attributes: {
          type: "object",
          properties: { id: { type: "string" }, src: { type: "string" } },
        },
        content: "empty",
        inputs: { data: { source: "src", contract: "c/two" } },
      },
    };
    const doc = parseSourceDocument(
      '<!doctype html><html><head></head><body><lf-alpha id="a" src="shared"></lf-alpha><lf-beta id="b" src="shared"></lf-beta></body></html>',
    );
    const { bindings, conflicts } = declaredDataBindings(doc.lfElements, registry);
    expect(bindings.get("shared")).toBe("c/one");
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.source).toBe("shared");

    const merged = mergeDataDocumentReadings([
      { elements: doc.lfElements, document: "revision r1", registry },
    ]);
    expect(merged.conflicts).toHaveLength(1);

    // `dataDocumentReadings` orders sample templates before their parent document,
    // so parent bindings override same-source sample bindings without conflicts.
    const docWithSample = parseSourceDocument(
      '<!doctype html><html><head></head><body><template id="s1" data-sample><lf-alpha id="sa" src="shared"></lf-alpha></template><lf-beta id="pb" src="shared"></lf-beta></body></html>',
    );
    const readings = dataDocumentReadings(docWithSample, "index.html", registry);
    expect(readings.map((r) => r.document)).toEqual([
      "index.html sample 's1'",
      "index.html",
    ]);
    const rebound = mergeDataDocumentReadings(readings);
    expect(rebound.conflicts).toHaveLength(0);
    expect(rebound.bindings.get("shared")).toBe("c/two");
  });

  it("reads/writes data publications and lets granted bound files override same-id publications", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-data-test-" }),
        );
        const pageDir = pathService.join(root, "page");
        const stateHome = pathService.join(root, "state");
        yield* fs.makeDirectory(pageDir, { recursive: true });
        const boundPath = pathService.join(root, "draft.md");
        yield* fs.writeFileString(boundPath, "# Bound\n");

        const registry: ComposedRegistry = {
          ...EMPTY_COMPOSED_REGISTRY,
          $data: {
            description: "",
            contracts: {
              "text-document": {
                description: "",
                schema: {
                  type: "object",
                  properties: {
                    key: { type: "string" },
                    name: { type: "string" },
                    text: { type: "string" },
                    revision: { type: "string" },
                  },
                  required: ["name", "text"],
                },
              },
              metrics: {
                description: "",
                schema: {
                  type: "object",
                  properties: { count: { type: "integer" } },
                  required: ["count"],
                },
              },
            },
          },
        };

        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome }),
        );

        yield* Effect.gen(function* () {
          yield* fs.makeDirectory(pathService.join(pageDir, "data"), {
            recursive: true,
          });
          yield* DATA_SOURCE_RECORD.write(
            pathService.join(pageDir, "data", "stats.json"),
            {
              contract: "metrics",
              run: "run-1",
              updated: "2026-12-24T10:00:00+00:00",
              value: { count: 42 },
            },
          );
          yield* DATA_SOURCE_RECORD.write(
            pathService.join(pageDir, "data", "notes.json"),
            {
              contract: "metrics",
              run: "run-2",
              updated: "2026-12-24T10:00:00+00:00",
              value: { count: 1 },
            },
          );
          yield* FILE_BINDINGS_RECORD.write(
            pathService.join(pageDir, FILE_BINDINGS_FILE),
            { bindings: { notes: boundPath } },
          );
          const hostPath = yield* hostBindingsPath(pageDir);
          yield* fs.makeDirectory(pathService.dirname(hostPath), {
            recursive: true,
          });
          yield* FILE_BINDINGS_RECORD.write(hostPath, {
            bindings: { notes: boundPath },
          });

          const stored = yield* readData(pageDir, registry);
          expect(stored.sources["stats"]?.value).toEqual({ count: 42 });
          expect(stored.sources["notes"]?.contract).toBe("text-document");
          expect(stored.sources["notes"]?.value).toEqual({
            key: "notes",
            name: "draft.md",
            text: "# Bound\n",
            revision: expect.stringMatching(/^[a-f0-9]{64}$/),
          });
          expect(stored.version).toBe(dataVersion(stored.sources));

          const pub = yield* DATA_SOURCE_RECORD.read(
            pathService.join(pageDir, "data", "stats.json"),
          );
          expect(pub?.contract).toBe("metrics");
        }).pipe(Effect.provide(envLayer));
      }),
    );
  });

  it("moves a source's version, not its value's revision, with the run, contract and schema", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const pageDir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-data-" });
        const source = sourceFilePath(pageDir, "numbers", pathService);

        yield* publish(source, "integer", "run-1", 1);
        const first = yield* readData(pageDir, counting("integer", "integer"));
        yield* publish(source, "integer", "run-2", 1);
        const rerun = yield* readData(pageDir, counting("integer", "integer"));
        expect(rerun.sources["numbers"]).toEqual({
          ...first.sources["numbers"],
          run: "run-2",
        });

        yield* publish(source, "count", "run-2", 1);
        const rebound = yield* readData(pageDir, counting("count", "integer"));
        expect(rebound.sources["numbers"]).toEqual({
          ...rerun.sources["numbers"],
          contract: "count",
        });

        const invalid = yield* readData(pageDir, counting("count", "string"));
        const { value: _value, ...unread } = rebound.sources["numbers"]!;
        expect(invalid.sources["numbers"]).toEqual({
          ...unread,
          error: expect.any(String),
        });

        const versions = [first, rerun, rebound, invalid].map((data) => data.version);
        expect(new Set(versions).size).toBe(4);
        expect(yield* readData(pageDir, counting("count", "integer"))).toEqual(rebound);
      }),
    );
  });

  it("reads one complete publication when another replaces it mid-read", async () => {
    await runScoped(
      Effect.gen(function* () {
        const disk = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const pageDir = yield* disk.makeTempDirectoryScoped({ prefix: "leaf-data-" });
        const source = sourceFilePath(pageDir, "numbers", pathService);
        yield* publish(source, "integer", "run-1", 1);
        const read = sourceReading(pageDir, "numbers", counting("integer", "integer"));
        const replacing = FileSystem.make({
          ...disk,
          readFile: (target) =>
            Effect.tap(disk.readFile(target), () =>
              publish(source, "integer", "run-2", 2).pipe(
                Effect.provideService(FileSystem.FileSystem, disk),
                Effect.provideService(Path.Path, pathService),
              ),
            ),
        });
        expect(
          yield* Effect.provideService(read, FileSystem.FileSystem, replacing),
        ).toMatchObject({ run: "run-1", value: 1 });
        expect(yield* read).toMatchObject({ run: "run-2", value: 2 });
      }),
    );
  });

  it("caches judgeDataReading verdicts by contract spec, contract name, and value object", () => {
    let reads = 0;
    const value = {
      get count() {
        reads += 1;
        return 1;
      },
    };
    const spec = {
      description: "",
      schema: {
        type: "object",
        properties: { count: { type: "integer" } },
        required: ["count"],
      },
    };
    const reg: ComposedRegistry = {
      ...EMPTY_COMPOSED_REGISTRY,
      $data: { description: "", contracts: { first: spec, second: spec } },
    };
    const entry: DataSourceEntry = {
      contract: "first",
      revision: "0000000000000000",
      run: "run-1",
      updated: "2026-01-01T00:00:00Z",
      value,
    };

    expect(judgeDataReading("s", entry, reg).error).toBeUndefined();
    const afterFirst = reads;
    expect(afterFirst).toBeGreaterThan(0);

    // Same spec, contract name, and value object hits cache.
    expect(judgeDataReading("s", entry, reg).error).toBeUndefined();
    expect(reads).toBe(afterFirst);

    // Different contract name sharing the same spec object re-validates.
    expect(
      judgeDataReading("s", { ...entry, contract: "second" }, reg).error,
    ).toBeUndefined();
    expect(reads).toBeGreaterThan(afterFirst);

    // A new spec object invalidates the cache.
    const afterSecond = reads;
    const nextReg: ComposedRegistry = {
      ...EMPTY_COMPOSED_REGISTRY,
      $data: {
        description: "",
        contracts: { first: { ...spec } },
      },
    };
    expect(judgeDataReading("s", entry, nextReg).error).toBeUndefined();
    expect(reads).toBeGreaterThan(afterSecond);

    // External payloadError calls always re-validate in case the caller mutated value.
    const afterNext = reads;
    expect(payloadError("source 's'", "first", value, nextReg)).toBeNull();
    expect(reads).toBeGreaterThan(afterNext);

    // Invalid verdict caches by contract name and preserves the caller's source name.
    const badSpec = {
      description: "",
      schema: {
        type: "object",
        properties: { count: { type: "string" } },
        required: ["count"],
      },
    };
    const badReg: ComposedRegistry = {
      ...EMPTY_COMPOSED_REGISTRY,
      $data: { description: "", contracts: { first: badSpec, second: badSpec } },
    };
    reads = 0;
    const errA = judgeDataReading("alpha", entry, badReg).error;
    const afterBadA = reads;
    const errB = judgeDataReading("beta", entry, badReg).error;
    expect(reads).toBe(afterBadA);
    expect(errA).toContain("source 'alpha'");
    expect(errB).toContain("source 'beta'");
    const errOther = judgeDataReading(
      "beta",
      { ...entry, contract: "second" },
      badReg,
    ).error;
    expect(errOther).toContain("contract 'second'");
    expect(reads).toBeGreaterThan(afterBadA);
  });
});
