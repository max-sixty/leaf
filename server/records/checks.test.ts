import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Layer, Path } from "effect";
import { describe, expect, it } from "vitest";
import { parseSourceDocument } from "../source/html";
import {
  composePageFromSnapshots,
  readLayerPackages,
  readPageCandidate,
} from "../source/layer";
import { createSourceReading, questionSources } from "../source/reading";
import { type ComposedRegistry, KERNEL_PROTOCOL } from "../source/registry";
import { RevisionCache } from "../source/revisions";
import { pluginRoot } from "../storage/files";
import type { EventRecord } from "./events";
import {
  markupFindings,
  messageScriptBodies,
  questionErrors,
  splitPreformatted,
} from "./markup-checks";
import {
  authoredDocumentChecks,
  checkSource,
  messageMarkupFindings,
  revisionMoves,
  textMediaErrors,
} from "./source-checks";

const runScoped = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    FileSystem.FileSystem | Path.Path | RevisionCache | import("effect/Scope").Scope
  >,
) =>
  Effect.runPromise(
    Effect.scoped(effect).pipe(
      Effect.provide(Layer.mergeAll(BunServices.layer, RevisionCache.layer)),
    ),
  );

const makeTempPage = (html: string, packages: ReadonlyArray<string> = ["default"]) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const dir = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "leaf-checks-test-" }),
    );
    yield* fs.writeFileString(
      pathService.join(dir, "layer.json"),
      JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL}`, packages }),
    );
    yield* fs.writeFileString(pathService.join(dir, "events.jsonl"), "");
    yield* fs.writeFileString(pathService.join(dir, "index.html"), html);
    return dir;
  });

describe("records/markup-checks & records/source-checks", () => {
  it("reports structural repairs, reserved markers, duplicate ids, unknown attributes, and unknown widgets with package hints", async () => {
    await runScoped(
      Effect.gen(function* () {
        const pageDir = yield* makeTempPage(
          [
            "<!doctype html>",
            "<html>",
            "<head><title>Broken</title><base href='https://evil.example/'></head>",
            "<body>",
            '  <section id="dup" class="lf-chrome"><p>Hello</p></section>',
            '  <section id="dup"><p>Second</p></section>',
            '  <section id="lf-mine"><p>Reserved</p></section>',
            '  <div data-width="giant"><p>Bad width</p></div>',
            '  <lf-group id="g1"><h2>Pick</h2><lf-options id="opt" bogus="1"><lf-option id="a">A</lf-option></lf-options></lf-group>',
            '  <lf-diagram id="d1"></lf-diagram>',
            "</body>",
            "</html>",
          ].join("\n"),
          ["default"],
        );

        const checked = yield* checkSource(pageDir, []);
        const codes = new Set(checked.errors.map((f) => f.code));
        expect(codes.has("document-declaration")).toBe(true);
        expect(codes.has("duplicate-ids")).toBe(true);
        expect(codes.has("reserved-ids")).toBe(true);
        expect(codes.has("reserved-markers")).toBe(true);
        expect(codes.has("allocation-value")).toBe(true);
        expect(codes.has("unknown-widget")).toBe(true);
        const unknown = checked.errors.find((f) => f.code === "unknown-widget");
        expect(unknown?.text).toContain("--package diagram");

        const badAttr = checked.errors.find((f) => f.code === "attribute-schema");
        expect(badAttr?.text).toContain("unknown attribute 'bogus'");
        expect(badAttr?.text).not.toContain(
          "does not match additional properties schema",
        );
      }),
    );
  });

  it("preserves full human-readable refusal text for missing CSS, broken page/registry.json, and missing media", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;

        // Missing stylesheet
        const cssPage = yield* makeTempPage(
          '<!doctype html><html><head><title>CSS</title><link rel="stylesheet" href="page/missing.css"></head><body><section id="s1"><p>hi</p></section></body></html>',
        );
        const cssChecked = yield* checkSource(cssPage, []);
        expect(cssChecked.errors).toHaveLength(1);
        expect(cssChecked.errors[0]?.code).toBe("dependency-unreadable");
        expect(cssChecked.errors[0]?.text).toContain("/page/missing.css");
        expect(cssChecked.errors[0]?.text).toContain("No such file");

        // Missing media
        const mediaPage = yield* makeTempPage(
          '<!doctype html><html><head><title>Media</title></head><body><section id="s1"><img src="/media/0123456789abcdef.png" alt="x"></section></body></html>',
        );
        const mediaChecked = yield* checkSource(mediaPage, []);
        expect(mediaChecked.errors).toHaveLength(1);
        expect(mediaChecked.errors[0]?.code).toBe("missing-media");
        expect(mediaChecked.errors[0]?.text).toBe(
          "/media/0123456789abcdef.png isn't in the page directory; `leaf page media` puts it there (refused so that the user sees what the agent wrote)",
        );

        // Broken page/registry.json
        const regPage = yield* makeTempPage(
          '<!doctype html><html><head><title>Reg</title></head><body><section id="s1"><p>hi</p></section></body></html>',
        );
        yield* fs.makeDirectory(pathService.join(regPage, "page"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(regPage, "page", "registry.json"),
          "{not valid json",
        );
        const regChecked = yield* checkSource(regPage, []);
        expect(regChecked.errors).toHaveLength(1);
        expect(regChecked.errors[0]?.code).toBe("registry-json");
        expect(regChecked.errors[0]?.text).toContain("must be a JSON object");
        expect(regChecked.errors[0]?.text).toContain("refused so that");
      }),
    );
  });

  it("halts downstream checks on self-closing/unclosed tags and reports unclosed formatting tags across blocks once", async () => {
    await runScoped(
      Effect.gen(function* () {
        const selfPage = yield* makeTempPage(
          '<!doctype html><html><head><title>Self</title></head><body><div id="a" />text</body></html>',
        );
        const selfChecked = yield* checkSource(selfPage, []);
        expect(selfChecked.errors.some((f) => f.code === "self-closing")).toBe(true);

        const unclosedPage = yield* makeTempPage(
          "<!doctype html><html><head><title>Unclosed</title></head><body><p><b>one</p><p>two</p></body></html>",
        );
        const unclosedChecked = yield* checkSource(unclosedPage, []);
        const unclosedErr = unclosedChecked.errors.find((f) => f.code === "unclosed");
        expect(unclosedErr).toBeDefined();
        expect(
          (unclosedErr?.values as Record<string, unknown> | undefined)?.["elements"],
        ).toEqual([{ tag: "b", line: 1 }]);

        const templatePage = yield* makeTempPage(
          "<!doctype html><html><head><title>Row</title></head><body><template id='row'><div><span><b>one</span></div></template></body></html>",
        );
        const templateChecked = yield* checkSource(templatePage, []);
        expect(
          templateChecked.errors.find((f) => f.code === "unclosed")?.values,
        ).toEqual({ elements: [{ tag: "b", line: 1 }] });
      }),
    );
  });

  it("catches message-HTML defects: split <pre>, <script type=text/plain> body, <style>, and missing /media/", async () => {
    await runScoped(
      Effect.gen(function* () {
        const pageDir = yield* makeTempPage(
          '<!doctype html><html><head><title>T</title></head><body><section id="s1"><p>hi</p></section></body></html>',
        );
        const candidate = yield* readPageCandidate(pageDir);
        const registry: ComposedRegistry = candidate!.registry;

        const splitFrag = parseSourceDocument(
          '<lf-code id="m1"><pre>line1<p>line2</p></pre></lf-code>',
        );
        expect(splitPreformatted(splitFrag).map((f) => f.code)).toEqual(["split-pre"]);

        const scriptBodyFrag = parseSourceDocument(
          '<lf-code id="m2"><script type="text/plain">x</script></lf-code>',
        );
        expect(
          messageScriptBodies(scriptBodyFrag, registry).map((f) => f.code),
        ).toEqual(["message-script-body"]);

        const styledFrag = parseSourceDocument(
          '<style>body { color: red; }</style><p id="s1">clash</p>',
        );
        const pageDoc = parseSourceDocument(
          '<!doctype html><html><head><title>T</title></head><body><section id="s1"><p>hi</p></section></body></html>',
        );
        const findings = yield* messageMarkupFindings({
          pageDir,
          frag: styledFrag,
          events: [],
          registry,
          page: pageDoc,
          priorIds: new Set(),
          supplied: new Set(),
          threadId: null,
        });
        const msgCodes = new Set(findings.map((f) => f.code));
        expect(msgCodes.has("message-style")).toBe(true);
        expect(msgCodes.has("ids-taken")).toBe(true);

        const mediaFindings = yield* textMediaErrors(
          "See ![pic](/media/0123456789abcdef.png) and [bad](/media/not-valid-name.png)",
          pageDir,
        );
        expect(mediaFindings.map((f) => f.code).sort()).toEqual([
          "missing-media",
          "unserved-media",
        ]);
      }),
    );
  });

  it("validates live sample fixtures and refuses malformed sample history scripts", async () => {
    await runScoped(
      Effect.gen(function* () {
        const pageDir = yield* makeTempPage(
          [
            "<!doctype html>",
            "<html><head><title>Samples</title></head><body>",
            '  <script id="seed" type="application/json">[{"kind": "unknown-kind"}]</script>',
            '  <template data-sample id="demo" data-sample-events="seed">',
            "    <!doctype html><html><head><title>Child</title></head><body><section id='c1'><p>Hello world</p></section></body></html>",
            "  </template>",
            "  <template data-sample><p>No id</p></template>",
            "</body></html>",
          ].join("\n"),
        );
        const checked = yield* checkSource(pageDir, []);
        expect(checked.errors.find((f) => f.code === "unnamed-sample")?.at).toBe(
          "<template>",
        );
        const fixtureErr = checked.errors.find((f) => f.code === "fixture-event");
        expect(fixtureErr).toBeDefined();
        expect(fixtureErr?.samples).toEqual(["demo"]);
        expect(fixtureErr?.text).toContain("sample 'demo':");
        expect(fixtureErr?.values["findings"]).toMatchObject([
          { code: "unknown-kind", values: { kind: "unknown-kind" } },
        ]);
      }),
    );
  });

  it("relocates open thread anchors when a quote disappears or an element is removed", async () => {
    await runScoped(
      Effect.gen(function* () {
        const html1 =
          '<!doctype html><html><head><title>V1</title></head><body><section id="s1"><p>Original phrase here.</p></section><section id="s2"><p>Doomed section.</p></section></body></html>';
        const pageDir = yield* makeTempPage(html1);
        const candidate = yield* readPageCandidate(pageDir);
        const registry = candidate!.registry;
        const prevReading = createSourceReading(parseSourceDocument(html1), registry);
        const nextDoc = parseSourceDocument(
          '<!doctype html><html><head><title>V2</title></head><body><section id="s1"><p>Completely rewritten words.</p></section></body></html>',
        );
        const nextReading = createSourceReading(nextDoc, registry);

        const events: ReadonlyArray<EventRecord> = [
          {
            id: "t-quote",
            seq: 1,
            ts: "2026-12-24T10:00:00+00:00",
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Note on phrase",
            anchor: { element: "s1", quote: "Original phrase" },
            attention: true,
          },
          {
            id: "t-gone",
            seq: 2,
            ts: "2026-12-24T10:01:00+00:00",
            kind: "comment",
            author: "user",
            revision: 1,
            text: "Note on doomed",
            anchor: { element: "s2" },
            attention: true,
          },
        ];

        const moves = yield* revisionMoves(
          pageDir,
          events,
          nextReading,
          { active: 1, candidate: 2, unchanged: false },
          prevReading,
        );
        expect(moves).toEqual({
          "t-quote": { element: "s1" },
          "t-gone": null,
        });

        const cleanErrs = authoredDocumentChecks(
          nextDoc,
          [],
          registry,
          new Set(),
        ).filter((f) => f.refuses);
        expect(cleanErrs).toEqual([]);
      }),
    );
  });

  it("requires an id on lf-options and admits interactive widgets inside lf-sample", async () => {
    await runScoped(
      Effect.gen(function* () {
        const pageDir = yield* makeTempPage(
          "<!doctype html><html><head><title>T</title></head><body><p>Hi</p></body></html>",
        );
        const registry = (yield* readPageCandidate(pageDir))!.registry;

        const missingId = markupFindings(
          parseSourceDocument(
            '<lf-options><lf-option id="o1" label="A"><strong>A</strong></lf-option></lf-options>',
          ),
          registry,
        );
        expect(
          missingId.some(
            (f) =>
              f.code === "attribute-schema" &&
              f.at === "<lf-options>" &&
              f.values["keyword"] === "required",
          ),
        ).toBe(true);

        const quotedInteractive = markupFindings(
          parseSourceDocument(
            '<lf-sample id="sp" label="a decision">' +
              '<lf-options id="g"><lf-option id="o1" label="A"><strong>A</strong></lf-option></lf-options>' +
              '<lf-board id="b"><lf-column id="c" label="To do">' +
              '<lf-card id="k" label="Card"><strong>Card</strong></lf-card></lf-column></lf-board>' +
              "</lf-sample>",
          ),
          registry,
        );
        expect(quotedInteractive).toEqual([]);
      }),
    );
  });

  it("requires every asking widget on a page to stand in a named lf-group, except settled/sample/suggestion/message widgets", async () => {
    await runScoped(
      Effect.gen(function* () {
        const pageDir = yield* makeTempPage(
          "<!doctype html><html><head><title>Q</title></head><body><p>Hi</p></body></html>",
        );
        const registry = (yield* readPageCandidate(pageDir))!.registry;

        const first =
          '<lf-options id="g-one">' +
          '<lf-option id="o-one" label="One"><strong>One</strong></lf-option>' +
          "</lf-options>";
        const second = first.replaceAll("one", "two").replaceAll("One", "Two");

        const refused = (body: string) =>
          questionErrors(parseSourceDocument(`<main>${body}</main>`), registry).map(
            (f) => [f.code, f.at] as const,
          );
        const prompts = (body: string) =>
          questionSources(parseSourceDocument(`<main>${body}</main>`), registry)
            .prompts;

        const group = (inner: string) =>
          `<lf-group id="d" label="Choose">${inner}</lf-group>`;

        for (const named of [
          group(`<p>Context.</p>${first}`),
          group(`<div><p>Context.</p>${first}</div>`),
          `<lf-group id="d"><h2>Choose</h2><p>Context.</p>${first}</lf-group>`,
          `<lf-group id="d"><hgroup><p>Step 1</p><h2>Choose</h2></hgroup>${first}</lf-group>`,
          `<lf-group id="d" label="Choose"><h2>Longer heading</h2>${first}</lf-group>`,
        ]) {
          expect(refused(named), named).toEqual([]);
          expect(prompts(named).get("g-one"), named).toEqual({
            text: "Choose",
            target: "d",
          });
        }

        const shared = group(`${first}${second}`);
        expect(prompts(shared).get("g-two")).toEqual(prompts(shared).get("g-one"));

        const nested = group(
          `<lf-group id="part" label="First part">${first}</lf-group>`,
        );
        expect(prompts(nested).get("g-one")).toEqual({
          text: "First part",
          target: "part",
        });

        for (const ungrouped of [
          first,
          `<section id="d"><h2>Choose</h2>${first}</section>`,
          `<section id="d" role="group" aria-label="Choose">${first}</section>`,
          `<fieldset id="d"><legend>Choose</legend>${first}</fieldset>`,
        ]) {
          expect(refused(ungrouped), ungrouped).toEqual([
            ["unnamed-question", "<lf-options id=g-one>"],
          ]);
        }
        expect(prompts(first).get("g-one")).toEqual({ text: "", target: "g-one" });

        const [directFinding] = questionErrors(
          parseSourceDocument(`<main>${first}</main>`),
          registry,
        );
        expect(directFinding).toBeDefined();
        expect(directFinding!.refuses).toBe(true);
        expect(directFinding!.text).toContain('<lf-group id="…">');

        for (const unnamed of [
          `<lf-group id="d" label=" ">${first}</lf-group>`,
          `<lf-group id="d"><p>Context.</p><h2>Later</h2>${first}</lf-group>`,
        ]) {
          const [finding] = questionErrors(
            parseSourceDocument(`<main>${unnamed}</main>`),
            registry,
          );
          expect(finding).toBeDefined();
          expect([finding!.code, finding!.values["group"]]).toEqual([
            "unnamed-question",
            "<lf-group id=d>",
          ]);
          expect(prompts(unnamed).get("g-one")).toEqual({ text: "", target: "d" });
        }

        // A widget declaring its own label passes `questionErrors`.
        const optionsDecl = registry["lf-options"] as Record<string, unknown>;
        const optionsAttrs = optionsDecl["attributes"] as Record<string, unknown>;
        const labelled: ComposedRegistry = {
          ...registry,
          "lf-options": {
            ...optionsDecl,
            attributes: {
              ...optionsAttrs,
              properties: {
                ...(optionsAttrs["properties"] as Record<string, unknown>),
                label: { type: "string" },
              },
            },
          },
        };
        const selfNamed = first.replace('id="g-one"', 'id="g-one" label="Which one?"');
        expect(
          questionErrors(parseSourceDocument(`<main>${selfNamed}</main>`), labelled),
        ).toEqual([]);

        // Settled widgets, samples (normal or interactive), inline suggestions, and message markup need no group.
        expect(refused(first.replace('id="g-one"', 'id="g-one" settled'))).toEqual([]);
        for (const mode of ["", " interactive"]) {
          expect(
            refused(`<lf-sample id="s" label="a question"${mode}>${first}</lf-sample>`),
          ).toEqual([]);
        }
        const suggestion =
          '<lf-suggestion id="s"><lf-old>daily</lf-old><lf-new>weekly</lf-new></lf-suggestion>';
        expect(refused(`<p>Refill ${suggestion}.</p>`)).toEqual([]);
        expect(markupFindings(parseSourceDocument(first), registry)).toEqual([]);
      }),
    );
  });

  it("allows standard global HTML attributes on widgets while refusing data-lf-, hidden, inert, and non-global attributes", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const packageNames = JSON.parse(
          yield* fs.readFileString(pathService.join(root, "examples", "layer.json")),
        ) as ReadonlyArray<string>;
        const snapshots = yield* readLayerPackages({ packages: packageNames }, root);
        const { registry } = yield* composePageFromSnapshots({
          packages: snapshots,
          packageNames,
          pageRegistryPath: pathService.join(root, "examples", "page", "registry.json"),
          pageWidgets: [],
          layerPath: pathService.join(root, "examples", "layer.json"),
        });

        const refused = (attributes: string) =>
          markupFindings(
            parseSourceDocument(
              '<lf-group id="kind-ask" label="Choose a route"><h2 id="kind-ask-h">Choose a route</h2>' +
                '<lf-options id="kind-options">' +
                `<lf-option id="route" ${attributes}>Page</lf-option>` +
                '<lf-option id="other">Ticket</lf-option>' +
                "</lf-options></lf-group>",
            ),
            registry,
          )
            .filter((e) => e.code === "attribute-schema")
            .map((e) => [e.code, e.values["keyword"], e.values["path"]] as const);

        expect(refused('value="5xx-pages"')).toEqual([]);
        expect(refused('class="route"')).toEqual([]);
        expect(refused('style="grid-column: 2"')).toEqual([]);
        expect(
          refused(
            'title="Route" lang="en" dir="ltr" aria-describedby="route-note"' +
              ' data-group="routing" data-test_id="r.1"',
          ),
        ).toEqual([]);
        expect(
          refused(
            'role="radio" tabindex="0" translate="no" spellcheck="false" accesskey="r"' +
              ' itemprop="route" slot="pick" onclick="pick()"',
          ),
        ).toEqual([]);
        for (const bad of ['data-lf-said="x"', "hidden", "inert", 'colspan="2"']) {
          expect(refused(bad), bad).toEqual([
            ["attribute-schema", "additionalProperties", []],
          ]);
        }
      }),
    );
  });
});
