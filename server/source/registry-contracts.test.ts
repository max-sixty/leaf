/**
 * Registry door, schema completion, browser-registry projection, candidate/revision
 * caching, and atomic package-snapshot contracts.
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Equal, FileSystem, Layer, Path } from "effect";
import { FileLock } from "../platform/file-lock";
import { activateSource, sourceStamp, withActivatedPage } from "../records/activation";
import { loadPageSnapshotView } from "../records/admission";
import { checkSource } from "../records/source-checks";
import { browserRegistry, ServingRuntime } from "../serving/runtime";
import { pluginRoot, walkDirectoryFiles } from "../storage/files";
import { inspectPage } from "./inspect";
import { packageLayer, readPackage, readPageCandidate } from "./layer";
import {
  composeRegistry,
  detailSchema,
  ELEMENT_ID,
  elementDeclaration,
  isElementName,
  MODULES,
  stateSpecs,
} from "./registry";
import {
  CLOSED,
  composeBase,
  DEL,
  findFinding as find,
  LAYERS,
  mutateRegistry as mutate,
  type Obj,
  ok,
  patch,
  refused,
  refuseRegistry as refuse,
  stateful,
  STR,
  TestLayer,
  WIDGETS,
  writeFile,
  writeJson,
  writePage,
} from "./registry-test-helpers";
import { listRevisions, loadRevision, RevisionCache } from "./revisions";
import {
  checkSchema,
  dereferenceSchema,
  type JsonSchema,
  unresolvedSchemaReference,
} from "./schema";

const check = (schema: JsonSchema) => {
  const deref = dereferenceSchema(schema);
  return (value: unknown) => deref.validateSubschema(deref.root, value);
};
const decl = (tag: string, verbatim = false): Obj => ({
  description: `Test ${tag}.`,
  ...(verbatim ? { verbatim: true } : {}),
});

describe("source/registry contracts", () => {
  it("closes verb details, accepts empty closed objects, and completes omitted defaults", () => {
    const ans = "lf-options.verbs.answer.detail";
    const cases: ReadonlyArray<
      readonly [string, string, Record<string, unknown>, (Obj | undefined)?, string?]
    > = [
      [
        "invalid-declaration",
        "lf-options",
        { [`${ans}.patternProperties`]: { "^resolv": STR } },
      ],
      ["invalid-declaration", "lf-options", { [`${ans}.allOf`]: [{}] }],
      [
        "invalid-declaration",
        "lf-suggestion",
        { "lf-suggestion.verbs.decide.detail.type": "string" },
      ],
      [
        "verb-detail-schema",
        "lf-options",
        { [`${ans}.properties`]: { host: { type: "string", format: "hostname" } } },
        { keyword: "format" },
      ],
      [
        "invalid-declaration",
        "lf-options",
        { [`${ans}.additionalProperties`]: DEL },
        undefined,
        "at `verbs.answer.detail",
      ],
    ];
    for (const [code, tag, ops, values, said] of cases) {
      const hit = refuse(ops, code, tag, values);
      if (said !== undefined) assert.include(hit.said, said);
    }

    ok(mutate({ "lf-suggestion.verbs.empty": { unit: "widget", detail: CLOSED } }));
    const checkEmpty = check(detailSchema({}, { unit: "widget", detail: CLOSED }));
    assert.isNull(checkEmpty({}));
    assert.isNotNull(checkEmpty({ extra: 1 }));

    const named = { properties: { note: STR }, required: ["note"] };
    const written = { type: "object", ...named, additionalProperties: false };
    const reg = composeBase(
      {
        "lf-unsaid": {
          description: "Block.",
          verbs: { note: { unit: "widget", detail: named } },
        },
        "lf-written": {
          description: "Block.",
          verbs: { note: { unit: "widget", detail: written } },
        },
      },
      ["page/widgets/lf-unsaid.js", "page/widgets/lf-written.js"],
    );
    const unsaid = elementDeclaration(reg, "lf-unsaid")!;
    const said = elementDeclaration(reg, "lf-written")!;
    assert.deepStrictEqual(unsaid.verbs, said.verbs);
    assert.deepStrictEqual(
      Object.keys(unsaid.verbs!["note"]!.detail!),
      Object.keys(written),
    );
    assert.isTrue(
      Equal.equals(
        { ...reg.$states["lf-unsaid"]!["note"]!.definition, origin: "" },
        { ...reg.$states["lf-written"]!["note"]!.definition, origin: "" },
      ),
    );
    const checkNote = check(detailSchema(unsaid, unsaid.verbs!["note"]!));
    assert.isNull(checkNote({ note: "kept" }));
    assert.isNotNull(checkNote({ note: "kept", stray: "x" }));
  });

  it.live("sweeps every shipped package's composed verb detailSchemas", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const pkgRoot = path.join(yield* pluginRoot(), "packages");
      const dirs = (yield* fs.readDirectoryEntries(pkgRoot))
        .filter((e) => e.type === "Directory")
        .map((e) => path.join(pkgRoot, e.name))
        .sort();
      assert.isAtLeast(dirs.length, 3);

      let verbs = 0;
      for (const dir of dirs) {
        const snap = yield* readPackage(dir);
        const layer = yield* packageLayer(snap);
        const decls = layer.flatMap((p) =>
          p.registryText !== undefined ? [JSON.parse(p.registryText) as Obj] : [],
        );
        const mods = layer.flatMap((p) =>
          p.files.filter((f) => f.startsWith("widgets/") && f.endsWith(".js")),
        );
        const reg = ok(
          composeRegistry({
            layerDeclarations: decls,
            packageNames: [snap.name],
            widgetPaths: mods,
            source: `${snap.name}/registry.json`,
          }),
        ).registry;
        for (const tag of Object.keys(reg).filter(isElementName)) {
          const entry = elementDeclaration(reg, tag)!;
          for (const [verb, spec] of stateSpecs(entry)) {
            const schema = detailSchema(entry, spec);
            checkSchema(schema);
            assert.isNull(
              unresolvedSchemaReference(schema),
              `${snap.name} <${tag}>.${verb}`,
            );
            verbs++;
          }
        }
      }
      assert.isAtLeast(verbs, 10);
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it("refuses malformed schemas/extensions/selectors/fold units, requires modules, and auto-requires id", () => {
    const extBad: ReadonlyArray<readonly [string, unknown]> = [
      ["question", []],
      ["question", { when: { settled: [false] } }],
      ["content", "words"],
      ["owners", []],
      ["refers", {}],
      ["verbs", []],
      ["verbatim", "false"],
      ["work", []],
      ["work", { seat: "content" }],
    ];
    for (const [k, v] of extBad)
      refuse({ [`lf-options.${k}`]: v }, "invalid-declaration", "lf-options");
    refuse({ "lf-options": { attributes: {} } }, "invalid-declaration", "lf-options");
    refuse(
      { "lf-options": { description: "d", attributes: { type: "not-a-schema-type" } } },
      "attributes-schema",
      "lf-options",
    );
    for (const selector of ["lf-options[", "LF-options", "lf_options"]) {
      refuse(
        (r) => {
          r[selector] = r["lf-options"];
          delete r["lf-options"];
        },
        "layer-idiom",
        undefined,
        { selector },
      );
    }
    const badUnitDetail = {
      ...CLOSED,
      properties: { option: { type: "integer" } },
      required: ["option"],
    };
    refuse(
      { "lf-options.verbs.add": { unit: "option", detail: badUnitDetail } },
      "unit-type",
      "lf-options",
      { verb: "add", unit: "option" },
    );

    const feed = { contract: "text-document", source: "source", property: "value" };
    for (const [key, extra] of [
      ["verbs", { verbs: { act: { detail: {} } } }],
      ["shadow", { shadow: true }],
      ["inputs", { inputs: { feed } }],
    ] as const) {
      const res = composeRegistry({
        layerDeclarations: LAYERS,
        pageDeclarations: { "lf-bare": { description: "Bare.", ...extra } },
        packageNames: [],
        widgetPaths: WIDGETS,
        source: "page/registry.json",
      });
      const hit = find(refused(res), "needs-module", "lf-bare");
      assert.isDefined(hit, key);
      assert.include((hit!.values as { keys: ReadonlyArray<string> }).keys, key);
    }

    const stamped = composeBase({
      "lf-listed": {
        description: "Overrides id.",
        attributes: {
          properties: { label: STR, id: { type: "integer", pattern: "^anything$" } },
        },
      },
    });
    const firstProp = Object.entries(
      elementDeclaration(stamped, "lf-listed")!.attributes.properties!,
    )[0];
    assert.deepStrictEqual(firstProp, [
      "id",
      { type: "string", pattern: `^${ELEMENT_ID}$` },
    ]);

    const autoId: ReadonlyArray<readonly [string, Obj, boolean]> = [
      ["verbs", { verbs: { act: { detail: {} } } }, true],
      [
        "question",
        { question: { answer: "act" }, verbs: { act: { detail: {} } } },
        true,
      ],
      ["views", { views: { members: "section" } }, false],
      [
        "reading-role",
        {
          "reading-role": "pane",
          attributes: { properties: { label: STR }, required: ["label"] },
        },
        false,
      ],
      ["visual", { visual: { prefixes: ["part:"] } }, false],
    ];
    for (const [key, extra, mod] of autoId) {
      const reg = composeBase(
        { "lf-sample-tag": { description: `Tag with ${key}`, ...extra } },
        mod ? ["page/widgets/lf-sample-tag.js"] : [],
      );
      assert.include(
        elementDeclaration(reg, "lf-sample-tag")!.attributes.required ?? [],
        "id",
        key,
      );
    }
  });

  it("checks agent verbs, predicates, retirement verbs, cross-entry order, and multi-faults", () => {
    const taskStatus = "lf-test-task.verbs.status";
    const verbCases: ReadonlyArray<readonly [string, Record<string, unknown>, Obj?]> = [
      ["invalid-declaration", { [`${taskStatus}.record`]: { kind: "body" } }],
      [
        "invalid-declaration",
        { [`${taskStatus}.record`]: { kind: "position", within: "lf-column" } },
      ],
      ["invalid-declaration", { [`${taskStatus}.record`]: DEL }],
      ["record-type", { [`${taskStatus}.record.attr`]: "phase" }, { attr: "phase" }],
      ["invalid-declaration", { [`${taskStatus}.detail`]: CLOSED }],
      ["invalid-declaration", { "lf-options.verbs.choose.text": true }],
      [
        "question-answer",
        {
          "lf-options.verbs.choose.words": DEL,
          "lf-options.verbs.choose.writer": "agent",
        },
      ],
      ["body-content", { "lf-draft.content": "markup" }],
      ["attribute-content", { "lf-options.content": "empty" }, { content: "empty" }],
      ["attribute-content", { "lf-options.content": "data" }, { content: "data" }],
      [
        "attribute-content",
        { "lf-options.content": "markdown" },
        { content: "markdown" },
      ],
    ];
    for (const [code, ops, values] of verbCases) refuse(ops, code, undefined, values);
    refuse(
      (r) => (r["lf-test-bare"] = structuredClone(r["lf-test-task"])),
      "needs-module",
    );

    // Cross-entry checks wait for all entries to validate (child before malformed parent).
    refuse(
      (r) => {
        const child = r["lf-old"];
        delete r["lf-old"];
        patch(r, { "lf-suggestion.verbs": 42 });
        const reordered: Obj = { "lf-old": child, ...r };
        for (const k of Object.keys(r)) delete r[k];
        Object.assign(r, reordered);
      },
      "invalid-declaration",
      "lf-suggestion",
    );

    // Retirement verbs fold by parent widget (`part` -> deciding-verb, `agent` -> invalid-declaration).
    refuse(
      {
        "lf-suggestion.verbs.decide.detail.properties.part": STR,
        "lf-suggestion.verbs.decide.detail.required": ["outcome", "part"],
        "lf-suggestion.verbs.decide.unit": "part",
      },
      "deciding-verb",
      "lf-suggestion",
      { verb: "decide" },
    );
    refuse(
      {
        "lf-suggestion.question": DEL,
        "lf-suggestion.attributes.properties.resolves": DEL,
        "lf-suggestion.attributes.properties.outcome": {
          type: "string",
          enum: ["accept", "reject"],
        },
        "lf-suggestion.verbs.decide.writer": "agent",
        "lf-suggestion.verbs.decide.detail": DEL,
        "lf-suggestion.verbs.decide.record": { kind: "value", attr: "outcome" },
      },
      "invalid-declaration",
      "lf-suggestion",
    );

    // Deciding verb without outcomes is reported by BOTH parent and child in one run.
    const noOutcome = refused(
      mutate({
        "lf-suggestion.verbs.decide.detail.properties.outcome": DEL,
        "lf-suggestion.verbs.decide.detail.required": [],
      }),
    );
    assert.isDefined(find(noOutcome, "question-blanket", "lf-suggestion"));
    assert.isDefined(
      find(noOutcome, "retired-when", "lf-old", { owner: "lf-suggestion" }),
    );

    const preds: ReadonlyArray<readonly [string, Obj, string | null, Obj?]> = [
      [
        "lf-options",
        { answer: "choose", when: { pick: [true] } },
        "undeclared-attributes",
        { key: "question", names: ["pick"] },
      ],
      [
        "lf-options",
        { answer: "choose", when: { settled: ["yes"] } },
        "predicate-schema",
        { key: "question", attr: "settled", value: "yes" },
      ],
      ["lf-options", { answer: "choose", when: { id: [true] } }, null],
      [
        "lf-test-task",
        { answer: "status", when: { status: ["reviewing"] } },
        "predicate-schema",
        { key: "question", attr: "status", value: "reviewing" },
      ],
      [
        "lf-suggestion",
        { answer: "decide", all: "approve" },
        "question-blanket",
        { outcome: "approve" },
      ],
    ];
    for (const [tag, question, code, values] of preds) {
      const res = mutate({ [`${tag}.question`]: question });
      if (code === null) ok(res);
      else assert.isDefined(find(refused(res), code, tag, values), tag);
    }

    const attrs = { ...CLOSED, properties: {} };
    assert.deepStrictEqual(
      refused(
        mutate({
          "lf-alpha": { description: "", attributes: attrs },
          "lf-beta": { description: "b", attributes: attrs, refers: [] },
          "$data.contracts.bad": { description: "x", schema: { type: 3 } },
        }),
      ).map((f) => [f.code, f.at]),
      [
        ["contract-schema", undefined],
        ["invalid-declaration", "<lf-alpha>"],
        ["invalid-declaration", "<lf-beta>"],
      ],
    );
  });

  it.live(
    "browserRegistry keeps every $ fact the browser reads and strips agent-only facts",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* pluginRoot();
        const readFacts = new Set<string>();
        for (const rel of ["browser/runtime", "packages"]) {
          const files = yield* walkDirectoryFiles(path.join(root, rel), {
            regularFilesOnly: true,
          });
          for (const file of files) {
            if (!file.relPath.endsWith(".ts")) continue;
            const text = yield* fs.readFileString(file.fullPath);
            for (const m of text.matchAll(/\bregistry\??\.(\$\w+)/g))
              readFacts.add(m[1]!);
          }
        }
        assert.isAbove(readFacts.size, 0);

        const descProp = { type: "string", description: "What it shows." };
        const whole = composeBase({
          "lf-local": {
            description: "Agent description.",
            example: "<lf-local></lf-local>",
            instructions: "Agent instructions.",
            attributes: {
              properties: { description: descProp },
              required: ["description"],
            },
          },
        });
        const served = browserRegistry({
          ...whole,
          $layer: { packages: [], identity: "one" },
        });
        const servedKeys = new Set(Object.keys(served));
        const wholeKeys = new Set(Object.keys(whole));

        for (const fact of readFacts) assert.isTrue(servedKeys.has(fact), fact);
        for (const key of servedKeys) assert.isTrue(wholeKeys.has(key), key);
        for (const key of wholeKeys)
          if (!key.startsWith("$")) assert.isTrue(servedKeys.has(key), key);
        for (const s of ["$events", "$data", "$tones", "$passages", "$names"]) {
          assert.isFalse(servedKeys.has(s), s);
        }
        const local = served["lf-local"] as Obj;
        assert.isUndefined(local["description"]);
        assert.isUndefined(local["example"]);
        assert.isUndefined(local["instructions"]);
        const props = (local["attributes"] as Obj)["properties"] as Obj;
        assert.deepStrictEqual(props["description"], STR);
      }).pipe(Effect.provide(BunServices.layer)),
  );
});

describe("source/vocabulary runtime contracts", () => {
  it.live(
    "handles pre-r1 candidates, broken page/registry.json on live r1, and deleted widget modules",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-vocab-" });

        // 1. Pre-r1 candidate vocabulary in readPageCandidate & loadPageSnapshotView.
        const preDir = path.join(tmp, "pre-r1");
        const localDecl = decl("lf-local");
        yield* writePage(preDir, {
          files: { "page/registry.json": JSON.stringify({ "lf-local": localDecl }) },
        });
        assert.deepStrictEqual(listRevisions([]), []);
        const candReg = (yield* readPageCandidate(preDir))!.registry;
        const viewReg = (yield* loadPageSnapshotView(preDir, [], [])).registry(null)!;
        for (const reg of [candReg, viewReg]) {
          assert.strictEqual(
            elementDeclaration(reg, "lf-local")?.description,
            localDecl["description"],
          );
        }
        yield* writeJson(preDir, "page/registry.json", {
          "lf-local": { ...localDecl, description: "Updated." },
        });
        const updated = (yield* readPageCandidate(preDir))!.registry;
        assert.strictEqual(
          elementDeclaration(updated, "lf-local")?.description,
          "Updated.",
        );

        // 2. Broken page/registry.json keeps live r1 served.
        const brokenDir = path.join(tmp, "broken-reg");
        yield* writePage(brokenDir);
        assert.strictEqual((yield* activateSource(brokenDir)).revision, 1);
        const brokenDecls: ReadonlyArray<readonly [unknown, string]> = [
          [[], "registry-json"],
          [
            { "lf-local": { description: "x", flow: { when: { pick: [true] } } } },
            "undeclared-attributes",
          ],
          [
            {
              "lf-local": {
                description: "x",
                owners: ["lf-suggestoin"],
                "retired-when": "accept",
              },
            },
            "retired-when",
          ],
        ];
        for (const [decls, code] of brokenDecls) {
          yield* writeJson(brokenDir, "page/registry.json", decls);
          assert.isTrue(
            (yield* checkSource(brokenDir, [])).errors.some((f) => f.code === code),
          );
          const live = yield* activateSource(brokenDir);
          assert.strictEqual(live.revision, 1);
          assert.isFalse(live.created);
          assert.isNotNull(live.error);
        }

        // 3. Deleting page/widgets/lf-local.js invalidates held activation -> needs-module.
        const modDir = path.join(tmp, "gone-mod");
        yield* writePage(modDir, {
          files: {
            "page/registry.json": JSON.stringify({ "lf-local": stateful("lf-local") }),
            "page/widgets/lf-local.js": "export function upgrade() {}\n",
          },
        });
        const first = yield* withActivatedPage(modDir, ({ held, activeReading }) =>
          Effect.succeed({ held, registry: activeReading!.reading.registry }),
        );
        assert.strictEqual(
          first.registry[MODULES]["lf-local"],
          "page/widgets/lf-local.js",
        );
        yield* fs.remove(path.join(modDir, "page", "widgets", "lf-local.js"));
        const after = yield* withActivatedPage(
          modDir,
          ({ activation, checked }) => Effect.succeed({ activation, checked }),
          { held: first.held! },
        );
        assert.isTrue(
          after.checked!.errors.some(
            (f) => f.code === "needs-module" && f.at === "<lf-local>",
          ),
        );
        assert.strictEqual(after.activation.revision, 1);
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "invalidates caches on replaced path/widget edits and skips layer CSS parsing on fresh reads",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-cache-" });

        // 1. Replacing a page at the same path invalidates RevisionCache.
        const reused = path.join(tmp, "reused");
        yield* writePage(reused, { packages: ["diff"] });
        const ev1 = yield* withActivatedPage(reused, ({ tx }) =>
          Effect.succeed(tx.events),
        );
        const loaded1 = yield* loadRevision(reused, 1, ev1);
        assert.isDefined(elementDeclaration(loaded1.reading.registry, "lf-diff"));

        yield* fs.remove(reused, { recursive: true });
        yield* writePage(reused, { packages: ["table"] });
        const ev2 = yield* withActivatedPage(reused, ({ tx }) =>
          Effect.succeed(tx.events),
        );
        const loaded2 = yield* loadRevision(reused, 1, ev2);
        assert.notStrictEqual(loaded2, loaded1);
        assert.isUndefined(elementDeclaration(loaded2.reading.registry, "lf-diff"));
        assert.isDefined(elementDeclaration(loaded2.reading.registry, "lf-table"));

        // 2. Adding & editing page/widgets/lf-options.js updates candidate & sourceStamp.
        const stamp0 = yield* sourceStamp(reused);
        const optMod = "page/widgets/lf-options.js";
        yield* writeFile(reused, optMod, "export function upgrade() {}\n");
        const stamp1 = yield* sourceStamp(reused);
        assert.notStrictEqual(stamp1, stamp0);
        assert.strictEqual(
          (yield* readPageCandidate(reused))!.registry[MODULES]["lf-options"],
          optMod,
        );
        yield* writeFile(
          reused,
          optMod,
          "export function upgrade() { return true; }\n",
        );
        assert.notStrictEqual(yield* sourceStamp(reused), stamp1);

        // 3. Fresh unchanged activation reads zero layer CSS files; held skips checkSource.
        const freshHtml =
          '<!doctype html><html><head><title>Fresh</title><style>main { color: red; }</style></head><body><main><section id="s1"><p>Hi</p></section></main></body></html>';
        for (const declares of [false, true]) {
          const freshDir = path.join(tmp, `fresh-${declares}`);
          const files = declares
            ? { "page/registry.json": JSON.stringify({ "lf-local": decl("lf-local") }) }
            : {};
          yield* writePage(freshDir, { html: freshHtml, files });
          assert.isNull((yield* activateSource(freshDir)).error);

          const cssReads: Array<string> = [];
          const spyFs: FileSystem.FileSystem = {
            ...fs,
            readFile: (p) => (p.endsWith(".css") && cssReads.push(p), fs.readFile(p)),
            readFileString: (p, enc) => (
              p.endsWith(".css") && cssReads.push(p),
              fs.readFileString(p, enc)
            ),
          };
          const freshLayer = FileLock.layer.pipe(
            Layer.provideMerge(RevisionCache.layer),
            Layer.provideMerge(Layer.succeed(FileSystem.FileSystem, spyFs)),
            Layer.provideMerge(Layer.succeed(Path.Path, path)),
          );
          const { first, second } = yield* Effect.gen(function* () {
            const first = yield* withActivatedPage(freshDir, ({ activation, held }) =>
              Effect.succeed({ activation, held }),
            );
            const second = yield* withActivatedPage(
              freshDir,
              ({ checked, activation }) => Effect.succeed({ checked, activation }),
              { held: first.held! },
            );
            return { first, second };
          }).pipe(Effect.provide(freshLayer, { local: true }));

          assert.deepStrictEqual(first.activation, {
            revision: 1,
            error: null,
            created: false,
          });
          assert.deepStrictEqual(cssReads, []);
          assert.isNull(second.checked);
          assert.isFalse(second.activation.created);
        }
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "composes one atomic package installation across candidate, revision, execution, and inspection",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-atomic-pkg-" });
        const stateHome = path.join(tmp, "xdg-state");
        const namesDir = path.join(stateHome, "leaf", "packages", "names");
        yield* fs.makeDirectory(namesDir, { recursive: true });

        const snapshots: Array<string> = [];
        for (const tag of ["lf-first", "lf-second"] as const) {
          const snap = path.join(tmp, tag, "swapped");
          yield* writeFile(snap, `widgets/${tag}.js`, "export {};\n");
          yield* writeJson(snap, "registry.json", { [tag]: decl(tag, true) });
          snapshots.push(yield* fs.realPath(snap));
        }

        const linkPath = path.join(namesDir, "swapped");
        yield* fs.symlink(snapshots[0]!, linkPath);
        const envLayer = ConfigProvider.layer(
          ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome }),
        );
        const pageDir = path.join(tmp, "page");
        yield* writePage(pageDir, { packages: ["swapped"] });
        assert.isNull(
          (yield* activateSource(pageDir).pipe(Effect.provide(envLayer))).error,
        );

        const { artifact } = yield* loadRevision(pageDir, 1).pipe(
          Effect.provide(envLayer),
        );
        const makeFsLayer = (swapAt: number) => {
          let nextIdx = 0;
          const swappingFs: FileSystem.FileSystem = {
            ...fs,
            realPath: (p) =>
              p === linkPath
                ? Effect.succeed(snapshots[nextIdx++ < swapAt ? 0 : 1]!)
                : fs.realPath(p),
          };
          return Layer.mergeAll(FileLock.layer, RevisionCache.layer).pipe(
            Layer.provideMerge(
              Layer.mergeAll(
                Layer.succeed(FileSystem.FileSystem, swappingFs),
                Layer.succeed(Path.Path, path),
                envLayer,
              ),
            ),
          );
        };
        const makeExecLayer = (swapAt: number) =>
          ServingRuntime.layer.pipe(Layer.provideMerge(makeFsLayer(swapAt)));

        const oneTag = (names: Iterable<string>, label: string) => {
          const set = new Set(names);
          const matched = ["lf-first", "lf-second"].filter((t) => set.has(t));
          assert.strictEqual(matched.length, 1, `${label}: ${JSON.stringify(matched)}`);
          return matched[0]!;
        };

        const seenExec = new Set<string>();
        for (const swapAt of [0, 1, 2, 3, 4]) {
          const cand = yield* readPageCandidate(pageDir).pipe(
            Effect.provide(makeFsLayer(swapAt), { local: true }),
          );
          oneTag(Object.keys(cand!.registry), `candidate@${swapAt}`);

          const loaded = yield* loadRevision(pageDir, 1).pipe(
            Effect.provide(makeFsLayer(swapAt), { local: true }),
          );
          oneTag(Object.keys(loaded.reading.registry), `revision@${swapAt}`);

          const exec = yield* ServingRuntime.use((rt) =>
            rt.executing(artifact, pageDir),
          ).pipe(Effect.provide(makeExecLayer(swapAt), { local: true }));
          const servedReg = JSON.parse(
            new TextDecoder().decode(exec.resources.get("/registry.json")!.data),
          ) as Obj;
          const execTag = oneTag(Object.keys(servedReg), `execution@${swapAt}`);
          seenExec.add(execTag);
          const otherTag = execTag === "lf-first" ? "lf-second" : "lf-first";
          assert.isTrue(exec.resources.has(`/widgets/${execTag}.js`));
          assert.isFalse(exec.resources.has(`/widgets/${otherTag}.js`));

          const inspected = yield* inspectPage(pageDir, 1).pipe(
            Effect.provide(makeFsLayer(swapAt), { local: true }),
          );
          const jsNames = inspected.javascript.sources
            .filter((s) => s.kind === "file")
            .map((s) => path.parse(s.path).name);
          oneTag(jsNames, `inspection@${swapAt}`);
        }
        assert.deepStrictEqual(seenExec, new Set(["lf-first", "lf-second"]));
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );
});
