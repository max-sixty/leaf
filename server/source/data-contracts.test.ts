/**
 * Contract tests for data contracts, widget data inputs, revendoring,
 * revision-captured registries, binding conflicts, and typed widget outputs.
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, Result } from "effect";
import { describe, expect, it } from "vitest";
import { Thread } from "../agents/thread";
import { cmdPackageCheck } from "../pages/packages";
import { cmdInit } from "../pages/vendoring";
import { activateSource } from "../records/activation";
import {
  type InitializedPageContext,
  boundTwice,
  type makeTestAgentsLayer,
  withInitializedPage,
} from "../records/contract-test-helpers";
import { composeDefaultRegistryResult } from "./registry-test-helpers";
import { readEvents, toEventRecord } from "../records/events";
import { markupFindings, referenceErrors } from "../records/markup-checks";
import { cmdDataSet, pageDataBindingInventory } from "../records/page-data";
import { checkSource } from "../records/source-checks";
import { withPageTransaction } from "../records/transaction";
import { readData, suppliedSources } from "../source/data";
import { parseSourceDocument } from "../source/html";
import { readPageCandidate } from "../source/layer";
import {
  type ComposedRegistry,
  type RegistryObject,
  validateRegistry,
} from "../source/registry";
import { listRevisions, loadRevision } from "../source/revisions";

const REPO_ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");

const BASE_HTML =
  '<!doctype html><html lang="en"><head><title>Data Contracts</title></head><body><main>' +
  '<section id="plan"><h2>Plan</h2><p>Ship dark mode.</p></section></main></body></html>\n';

const dataInputWidget = (
  contract: string,
  schema: Record<string, unknown>,
  tag = "lf-test-data",
): RegistryObject => ({
  $data: {
    contracts: { [contract]: { description: `Contract ${contract}.`, schema } },
  },
  [tag]: {
    description: `Widget ${tag}.`,
    attributes: {
      type: "object",
      properties: { source: { type: "string" } },
      required: ["source"],
      additionalProperties: false,
    },
    content: "empty",
    inputs: { data: { contract, source: "source" } },
    example: `<${tag} id="ex-${tag}" source="example"></${tag}>`,
    instructions: `Use ${tag}.`,
  },
});

const composeLayer = (
  extra: ReadonlyArray<RegistryObject>,
  extraWidgets: ReadonlyArray<string> = [],
) => composeDefaultRegistryResult(extra, extraWidgets, "test-registry");

const withPage = <A, E>(
  use: (
    ctx: InitializedPageContext,
  ) => Effect.Effect<
    A,
    E,
    import("effect").Layer.Success<ReturnType<typeof makeTestAgentsLayer>>
  >,
  packages: ReadonlyArray<string> = [],
): Promise<A> =>
  withInitializedPage({ prefix: "leaf-dc-", html: BASE_HTML, packages }, use);

const pageOwnedFilesRegistry = (): RegistryObject => ({
  $data: {
    contracts: {
      "local-files": {
        description: "Page-owned file payloads.",
        schema: {
          type: "object",
          properties: {
            files: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  key: { type: "string" },
                  patch: { type: "string" },
                  body: { type: "string" },
                },
                required: ["key", "patch", "body"],
                additionalProperties: false,
              },
            },
          },
          required: ["files"],
          additionalProperties: false,
        },
        records: { items: "files", key: "key" },
      },
    },
  },
  "lf-local-data": {
    description: "Local files viewer.",
    attributes: {
      type: "object",
      properties: { source: { type: "string" } },
      required: ["source"],
      additionalProperties: false,
    },
    inputs: { document: { contract: "local-files", source: "source" } },
    example: '<lf-local-data id="example-local-data" source="example"></lf-local-data>',
  },
});

describe("Data contracts and widget inputs", () => {
  it("validates data contracts, widget input completeness, source metadata, and non-replay-writable source attributes", async () => {
    const contractCases: ReadonlyArray<
      readonly [RegistryObject, string, Readonly<Record<string, unknown>>]
    > = [
      [
        { "Bad Name": { description: "x", schema: {} } },
        "layer-facts",
        { path: ["$data", "contracts", "Bad Name"] },
      ],
      [
        { builds: { schema: {} } },
        "layer-facts",
        { path: ["$data", "contracts", "builds", "description"] },
      ],
      [
        { builds: { description: "Build facts.", schema: { type: "nope" } } },
        "contract-schema",
        { contract: "builds" },
      ],
      [
        {
          builds: {
            description: "Build facts.",
            schema: { $ref: "https://schemas.example/build.json" },
          },
        },
        "contract-reference",
        { contract: "builds", reference: "https://schemas.example/build.json" },
      ],
      [
        {
          builds: {
            description: "Build facts.",
            schema: { $defs: {}, $ref: "#/$defs/missing" },
          },
        },
        "contract-reference",
        { contract: "builds", reference: "#/$defs/missing" },
      ],
      [
        {
          builds: {
            description: "Build facts.",
            schema: {},
            resources: "images[].url",
          },
        },
        "layer-facts",
        { path: ["$data", "contracts", "builds", "resources"] },
      ],
    ];
    await withPage(({ pageDir, writePageRegistry }) =>
      Effect.gen(function* () {
        for (const [contracts, expectedCode, expectedValues] of contractCases) {
          yield* writePageRegistry({ $data: { contracts } });
          const matched = (yield* checkSource(pageDir, [])).errors.find(
            (f) => f.code === expectedCode,
          );
          expect(matched, expectedCode).toBeDefined();
          expect(matched?.values).toMatchObject(expectedValues);
        }
      }),
    );

    // Complete widget data input contract (`property: "state"` and empty `instructions` refused).
    for (const mutate of [
      (entry: RegistryObject) => {
        ((entry["inputs"] as RegistryObject)["data"] as RegistryObject)["property"] =
          "state";
      },
      (entry: RegistryObject) => {
        entry["instructions"] = "";
      },
    ]) {
      const decl = dataInputWidget("project-feed", { type: "array" });
      mutate(decl["lf-test-data"] as RegistryObject);
      const res = composeLayer([decl], ["widgets/lf-test-data.js"]);
      expect(
        Result.isFailure(res) && [res.failure[0]?.code, res.failure[0]?.at],
      ).toEqual(["invalid-declaration", "<lf-test-data>"]);
    }

    // Source attribute accepts ordinary schema metadata and optionality.
    const metaDecl = dataInputWidget("project-feed", { type: "array" });
    const metaAttrs = (metaDecl["lf-test-data"] as RegistryObject)[
      "attributes"
    ] as RegistryObject;
    ((metaAttrs["properties"] as RegistryObject)["source"] as RegistryObject)[
      "description"
    ] = "The page-owned feed id.";
    metaAttrs["required"] = [];
    const metaComposed = composeLayer([metaDecl], ["widgets/lf-test-data.js"]);
    expect(
      Result.isSuccess(metaComposed) &&
        Result.isSuccess(validateRegistry(metaComposed.success.registry, "test")),
    ).toBe(true);

    // Data source attribute cannot also be replay-writable (`binding-written`).
    const replayDecl = dataInputWidget("project-feed", { type: "array" });
    (replayDecl["lf-test-data"] as RegistryObject)["verbs"] = {
      rebind: { unit: "widget", record: { kind: "value", attr: "source" } },
    };
    const replayRes = composeLayer([replayDecl], ["widgets/lf-test-data.js"]);
    expect(
      Result.isFailure(replayRes) && [
        replayRes.failure[0]?.code,
        replayRes.failure[0]?.at,
        replayRes.failure[0]?.values?.["attrs"],
      ],
    ).toEqual(["binding-written", "<lf-test-data>", ["source"]]);
  });

  it("keeps pre-r1 bindings and skips unreadable edits when revendoring", async () => {
    await withPage(({ pageDir, fs, path, writeHtml }) =>
      Effect.gen(function* () {
        yield* writeHtml(
          BASE_HTML.replace(
            "</main>",
            '<lf-text-document id="report" source="report"></lf-text-document></main>',
          ),
        );
        const beforeRevs = listRevisions(yield* readEvents(pageDir));
        yield* cmdDataSet(pageDir, "report", "New report.");
        expect(listRevisions(yield* readEvents(pageDir))).toEqual(beforeRevs);

        yield* cmdInit(pageDir, { selected: [] });
        expect((yield* suppliedSources(pageDir)).has("report")).toBe(true);
        const cand = (yield* readPageCandidate(pageDir))!;
        const afterInit = (yield* readData(pageDir, cand.registry)).sources["report"];
        expect([afterInit?.contract, afterInit?.value]).toEqual([
          "text-document",
          "New report.",
        ]);

        // Activate r1, update report, corrupt working index.html -> revendor succeeds & check reports not-utf8.
        const activated = yield* activateSource(pageDir);
        expect([activated.error, activated.created]).toEqual([null, true]);
        yield* cmdDataSet(pageDir, "report", "Retained report.");
        const revsAfter = listRevisions(yield* readEvents(pageDir));
        const indexPath = path.join(pageDir, "index.html");
        yield* fs.writeFile(indexPath, Uint8Array.of(0xff));

        yield* cmdInit(pageDir, { selected: [] });
        expect((yield* suppliedSources(pageDir)).has("report")).toBe(true);
        const afterCorrupt = (yield* readData(pageDir, cand.registry)).sources[
          "report"
        ];
        expect([afterCorrupt?.contract, afterCorrupt?.value]).toEqual([
          "text-document",
          "Retained report.",
        ]);
        expect(listRevisions(yield* readEvents(pageDir))).toEqual(revsAfter);
        expect(Array.from(yield* fs.readFile(indexPath))).toEqual([0xff]);
        expect(
          (yield* checkSource(pageDir, yield* readEvents(pageDir))).errors.map(
            (f) => f.code,
          ),
        ).toEqual(["not-utf8"]);
      }),
    );
  });

  it("evolves page-owned data contracts across revisions while binding inventory retains captured registries", async () => {
    for (const change of [
      "schema",
      "records",
      "resources",
      "description",
      "empty-resources",
    ] as const) {
      await withPage(({ pageDir, writeHtml, writePageRegistry }) =>
        Effect.gen(function* () {
          const decl = pageOwnedFilesRegistry();
          yield* writePageRegistry(decl);
          yield* writeHtml(
            BASE_HTML.replace(
              "</section>",
              '<lf-local-data id="local-data" source="files"></lf-local-data></section>',
            ),
          );
          expect((yield* activateSource(pageDir)).created).toBe(true);
          yield* cmdDataSet(pageDir, "files", {
            files: [{ key: "app.py", patch: "old", body: "new" }],
          });
          const oldRegistry = (yield* loadRevision(
            pageDir,
            1,
            yield* readEvents(pageDir),
          ))!.reading.registry;

          const updated = structuredClone(decl);
          const contract = (
            (updated["$data"] as RegistryObject)["contracts"] as RegistryObject
          )["local-files"] as RegistryObject;
          if (change === "records")
            (contract["records"] as RegistryObject)["key"] = "body";
          else if (change === "resources") contract["resources"] = ["optional"];
          else if (change === "schema")
            (
              ((contract["schema"] as RegistryObject)["properties"] as RegistryObject)[
                "files"
              ] as RegistryObject
            )["minItems"] = 1;
          else if (change === "description")
            contract["description"] =
              "A clearer description of the same file payloads.";
          else contract["resources"] = [];
          yield* writePageRegistry(updated);
          expect((yield* activateSource(pageDir)).created).toBe(true);
          if (change === "description" || change === "empty-resources") return;

          const value = {
            files: [
              { key: "app.py", patch: "next", body: "other" },
              ...(change === "records"
                ? [{ key: "app.py", patch: "next", body: "more" }]
                : []),
            ],
          };
          yield* cmdDataSet(pageDir, "files", value);
          yield* cmdInit(pageDir, { selected: [] });
          const current = (yield* readPageCandidate(pageDir))!.registry;
          expect((yield* readData(pageDir, current)).sources["files"]?.value).toEqual(
            value,
          );
          const oldEntry = (yield* readData(pageDir, oldRegistry)).sources["files"];
          if (change === "records")
            expect(oldEntry?.error).toContain('repeated ["app.py"]');
          else expect(oldEntry?.value).toEqual(value);
        }),
      );
    }

    // Binding inventory uses each document's captured revision registry (and current on bootstrap).
    await withPage(({ dir, pageDir, path, writeHtml, writePageRegistry }) =>
      Effect.gen(function* () {
        const decl = pageOwnedFilesRegistry();
        yield* writePageRegistry(decl);
        const withWidget = BASE_HTML.replace(
          "</section>",
          '<lf-local-data id="local-data" source="files"></lf-local-data></section>',
        );
        yield* writeHtml(withWidget);
        expect((yield* activateSource(pageDir)).created).toBe(true);

        const renamed = structuredClone(decl);
        const inputs = (renamed["lf-local-data"] as RegistryObject)[
          "inputs"
        ] as RegistryObject;
        inputs["renamed"] = inputs["document"];
        delete inputs["document"];
        yield* writePageRegistry(renamed);
        yield* writeHtml(withWidget.replace("</main>", "<p>Next version.</p></main>"));
        expect((yield* activateSource(pageDir)).created).toBe(true);

        const current = (yield* readPageCandidate(pageDir))!.registry;
        const replyEvent = toEventRecord(
          {
            id: "feed-reply",
            seq: 10,
            ts: "2026-09-19T12:00:00+00:00",
            kind: "reply",
            author: "agent",
            revision: 1,
            attention: false,
            text: '<lf-local-data id="reply-data" source="reply-feed"></lf-local-data>',
          },
          10,
        );
        const inv = yield* pageDataBindingInventory(pageDir, current, [
          ...(yield* readEvents(pageDir)),
          replyEvent,
        ]);
        expect(inv["reply-feed"]?.consumers).toEqual([
          {
            widget: "reply-data",
            input: "document",
            document: "event 'feed-reply' markup",
          },
        ]);

        const bootstrap = yield* pageDataBindingInventory(
          path.join(dir, "bootstrap"),
          current,
          [toEventRecord({ ...replyEvent, revision: undefined }, 1)],
        );
        expect(bootstrap).toEqual({
          "reply-feed": {
            contract: "local-files",
            consumers: [
              {
                widget: "reply-data",
                input: "renamed",
                document: "event 'feed-reply' markup",
              },
            ],
          },
        });
      }),
    );
  });

  it("scopes binding conflicts per document, names each reading widget, checks copied sample messages under current registry, and checks publishing replies under saved edits", async () => {
    await withPage(
      ({ pageDir, writeHtml }) =>
        Effect.gen(function* () {
          yield* activateSource(pageDir);
          yield* writeHtml(
            BASE_HTML.replace(
              "</main>",
              `${boundTwice("shared")}<lf-text-document id="more" source="shared"></lf-text-document></main>`,
            ),
          );
          const conflicts = (yield* checkSource(
            pageDir,
            yield* readEvents(pageDir),
          )).errors.filter((f) => f.code === "contract-conflict");
          expect(
            conflicts.map((c) => [
              (c.values["first"] as Record<string, unknown>)["tag"],
              (c.values["then"] as Record<string, unknown>)["widget"],
            ]),
          ).toEqual([
            ["lf-diff", "shared-text"],
            ["lf-diff", "more"],
          ]);

          const message = "The plan:\n\n<p><strong>Flag first</strong></p>";
          yield* (yield* Thread).cmdComment(pageDir, message, { title: "Plan" });
          expect(
            (yield* readEvents(pageDir))
              .filter((e) => e.kind === "comment")
              .map((e) => e.text),
          ).toEqual([message]);
        }),
      ["diff"],
    );

    const twoWidgets = (otherContract: string): RegistryObject => {
      const base = dataInputWidget("rows", { type: "array" });
      const other = structuredClone(base["lf-test-data"] as RegistryObject);
      ((other["inputs"] as RegistryObject)["data"] as RegistryObject)["contract"] =
        otherContract;
      return {
        $data: {
          contracts: {
            rows: { description: "Rows.", schema: { type: "array" } },
            "other-rows": { description: "Other rows.", schema: { type: "array" } },
          },
        },
        "lf-test-data": base["lf-test-data"]!,
        "lf-test-other": other,
      };
    };
    const bothViewsMsg =
      "Both views of one feed.\n\n" +
      '<lf-test-data id="rows-view" source="shared"></lf-test-data>\n' +
      '<lf-test-other id="other-view" source="shared"></lf-test-other>';

    await withPage(({ pageDir, writeHtml, writePageRegistry }) =>
      Effect.gen(function* () {
        yield* writePageRegistry(twoWidgets("rows"));
        expect((yield* activateSource(pageDir)).error).toBeNull();
        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({
            kind: "comment",
            id: "aabb0011",
            author: "agent",
            revision: 1,
            text: bothViewsMsg,
          }),
        );
        yield* writePageRegistry(twoWidgets("other-rows"));
        yield* writeHtml(
          BASE_HTML.replace(
            "</main>",
            '<template id="practice" data-sample data-sample-threads="aabb0011"><h1>Child</h1></template></main>',
          ),
        );
        const [conflict] = (yield* checkSource(
          pageDir,
          yield* readEvents(pageDir),
        )).errors.filter((f) => f.code === "contract-conflict");
        expect(conflict?.samples).toEqual(["practice"]);
        expect(conflict?.values["then"]).toEqual({
          contract: "other-rows",
          document: "copied message 'aabb0011'",
          tag: "lf-test-other",
          widget: "other-view",
          input: "data",
          line: 2,
        });
      }),
    );

    for (const move of [false, true]) {
      await withPage(({ pageDir, writePageRegistry }) =>
        Effect.gen(function* () {
          yield* writePageRegistry(twoWidgets("rows"));
          expect((yield* activateSource(pageDir)).error).toBeNull();
          yield* writePageRegistry(twoWidgets("other-rows"));
          const opened = (yield* withPageTransaction(pageDir, {}, (tx) =>
            tx.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              text: "Show both.",
            }),
          )).record;
          const err = yield* (yield* Thread)
            .postReply(
              pageDir,
              { parent: opened.id, responds: opened.id },
              { text: bothViewsMsg, done: true, ...(move ? { element: "plan" } : {}) },
            )
            .pipe(Effect.flip);
          expect(
            err._tag === "RefusedError" && err.findings?.map((f) => f.code),
          ).toEqual(["contract-conflict"]);
          expect((yield* readEvents(pageDir)).some((e) => e.kind === "reply")).toBe(
            false,
          );
        }),
      );
    }
  });

  it("validates typed widget outputs, input-binding composition, cross-package outputs, and board card choice checks", async () => {
    const makePairRegistry = (
      producerOutputs?: Record<string, { contract: string }>,
      consumerHasSource = true,
    ): ComposedRegistry => {
      const res = composeLayer([
        {
          $data: {
            contracts: {
              rows: { description: "Rows.", schema: { type: "array" } },
              other: { description: "Other.", schema: { type: "array" } },
            },
          },
          "lf-producer": {
            description: "Produces rows.",
            content: "empty",
            ...(producerOutputs !== undefined ? { outputs: producerOutputs } : {}),
          },
          "lf-consumer": {
            description: "Consumes rows.",
            content: "empty",
            inputs: {
              rows: {
                contract: "rows",
                ...(consumerHasSource ? { source: "source" } : {}),
                reference: "for",
              },
            },
          },
        },
      ]);
      if (Result.isFailure(res))
        throw new Error(res.failure.map((f) => f.text).join("; "));
      return res.success.registry as unknown as ComposedRegistry;
    };
    const bindingErrors = (reg: ComposedRegistry, binding: string) => {
      const doc = parseSourceDocument(
        `<lf-producer id="feed"></lf-producer><p id="plain">Words</p><lf-consumer id="consumer" ${binding}></lf-consumer>`,
      );
      return [
        ...markupFindings(doc, reg),
        ...referenceErrors(doc.lfElements, reg, doc.ids, doc.byId, {
          threadIds: new Set(),
          taskIds: new Set(),
        }),
      ];
    };

    expect(
      bindingErrors(makePairRegistry({ rows: { contract: "rows" } }), 'for="feed"'),
    ).toEqual([]);
    expect(
      bindingErrors(
        makePairRegistry({ rows: { contract: "rows" } }),
        'source="external"',
      ),
    ).toEqual([]);
    expect(
      bindingErrors(
        makePairRegistry({ rows: { contract: "rows" } }, false),
        'for="feed"',
      ),
    ).toEqual([]);
    expect(
      bindingErrors(
        makePairRegistry({ rows: { contract: "rows" }, more: { contract: "other" } }),
        'for="feed"',
      ),
    ).toEqual([]);
    const ambiguous = bindingErrors(
      makePairRegistry({ rows: { contract: "rows" }, more: { contract: "rows" } }),
      'for="feed"',
    );
    expect([
      ambiguous.map((f) => f.code),
      ambiguous[0]?.text.includes("'rows', 'more'"),
    ]).toEqual([["output-contract"], true]);
    for (const [outputs, binding, code] of [
      [{ rows: { contract: "other" } }, 'for="feed"', "output-contract"],
      [undefined, 'for="feed"', "output-contract"],
      [{ rows: { contract: "rows" } }, 'for="plain"', "output-contract"],
      [{ rows: { contract: "rows" } }, 'for="gone"', "unknown-reference"],
    ] as const) {
      expect(
        bindingErrors(makePairRegistry(outputs), binding).map((f) => f.code),
      ).toEqual([code]);
    }

    // Composing declares input-bound attributes & refers; malformed shapes reach validation cleanly.
    const rowsContract = {
      $data: {
        contracts: { rows: { description: "Rows.", schema: { type: "array" } } },
      },
    };
    const baseInput = {
      description: "Reader.",
      inputs: { rows: { contract: "rows", source: "source", reference: "for" } },
    };
    for (const [declared, expectFor, expectRefers] of [
      [{}, { type: "string" }, { for: {} }],
      [
        {
          attributes: {
            properties: { about: { type: "string" }, for: { minLength: 2 } },
          },
          refers: { about: {} },
        },
        { minLength: 2 },
        { about: {}, for: {} },
      ],
      [
        {
          attributes: { properties: { source: { type: "string" }, for: true } },
          refers: { for: {} },
        },
        true,
        { for: {} },
      ],
    ] as const) {
      const composed = composeLayer([
        rowsContract,
        { "lf-reader": { ...baseInput, ...declared } },
      ]);
      expect(Result.isSuccess(composed)).toBe(true);
      if (Result.isSuccess(composed)) {
        const reader = composed.success.registry["lf-reader"] as RegistryObject;
        const props = (reader["attributes"] as RegistryObject)[
          "properties"
        ] as RegistryObject;
        expect([props["for"], props["source"] !== undefined, reader["refers"]]).toEqual(
          [expectFor, true, expectRefers],
        );
      }
    }
    for (const malformed of [
      { attributes: { properties: ["for"] }, refers: ["for"] },
      { inputs: { rows: { contract: "rows", reference: ["for"] } } },
      { inputs: ["rows"] },
    ]) {
      const res = composeLayer([
        rowsContract,
        { "lf-reader": { ...baseInput, ...malformed } },
      ]);
      expect(Result.isFailure(res) && res.failure[0]?.code).toBe("invalid-declaration");
    }

    // Cross-package output composition (`tests/fixtures/packages/{shortlist,finalists}`).
    const finalistsCheck = await Effect.runPromise(
      cmdPackageCheck(`${REPO_ROOT}/tests/fixtures/packages/finalists`).pipe(
        Effect.provide(BunServices.layer),
      ),
    );
    expect([
      finalistsCheck.status,
      finalistsCheck.findings.filter((f) => f.severity === "error"),
    ]).toEqual([0, []]);

    await withPage(
      ({ pageDir, writeHtml }) =>
        Effect.gen(function* () {
          const checkTarget = (target: string) =>
            writeHtml(
              '<!doctype html><html lang="en"><head><title>Final round</title></head><body><main>' +
                '<lf-shortlist id="hires"><ul><li><button type="button" commandfor="hires" command="--toggle" value="ada">Ada Lovelace</button></li></ul></lf-shortlist>' +
                `<p id="plain">No shortlist here.</p><lf-finalists id="finalists" for="${target}"></lf-finalists></main></body></html>`,
            ).pipe(
              Effect.andThen(checkSource(pageDir, [])),
              Effect.map(
                (c) =>
                  [
                    c.errors.length === 0 ? 0 : 1,
                    c.errors
                      .filter((f) => f.code === "output-contract")
                      .map((f) => [f.at, f.values]),
                  ] as const,
              ),
            );
          expect(yield* checkTarget("hires")).toEqual([0, []]);
          expect(yield* checkTarget("plain")).toEqual([
            1,
            [
              [
                "<lf-finalists>",
                {
                  line: 1,
                  input: "shortlist",
                  target: "plain",
                  outputs: [],
                  contract: "shortlist",
                },
              ],
            ],
          ]);
        }),
      ["./tests/fixtures/packages/shortlist", "./tests/fixtures/packages/finalists"],
    );

    // `<lf-card for="...">` binds only a widget holding a `choice` output.
    await withPage(({ pageDir, writeHtml }) =>
      Effect.gen(function* () {
        const checkCard = (target: string) =>
          writeHtml(
            '<!doctype html><html lang="en"><head><title>Plan</title></head><body><main>' +
              '<lf-group id="rail-section" label="Keep the rail?"><lf-options id="rail"><lf-option id="PAY-142">Next</lf-option></lf-options></lf-group>' +
              `<lf-board id="plan"><lf-column id="plan-open" label="Undecided"><lf-card id="plan-rail" label="Keep the rail" for="${target}">Keep the rail</lf-card></lf-column>` +
              '<lf-column id="plan-next" label="Next" value="PAY-142"></lf-column></lf-board></main></body></html>',
          ).pipe(
            Effect.andThen(checkSource(pageDir, [])),
            Effect.map(
              (c) =>
                [
                  c.errors.length === 0 ? 0 : 1,
                  c.errors
                    .filter((f) => f.code === "output-contract")
                    .map((f) => [f.at, f.values["target"]]),
                ] as const,
            ),
          );
        expect(yield* checkCard("rail")).toEqual([0, []]);
        expect(yield* checkCard("rail-section")).toEqual([
          1,
          [["<lf-card>", "rail-section"]],
        ]);
      }),
    );
  });
});
