import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Layer, Path } from "effect";
import { describe, expect, it } from "vitest";
import { parseSourceDocument, sha256Digest } from "../source/html";
import { inspectPage } from "../source/inspect";
import { readPageCandidate } from "../source/layer";
import { pagePassages } from "../source/passages";
import { createSourceReading, questionSources } from "../source/reading";
import { type ComposedRegistry, KERNEL_PROTOCOL } from "../source/registry";
import { RevisionCache } from "../source/revisions";
import { FileLock } from "../platform/file-lock";
import { type EventRecord, readEvents, toEventRecord } from "./events";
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
import { cmdStamp } from "./stamping";
import { TEST_PAGE, TEST_PAGE_GROUP } from "./test-helpers";

const runScoped = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    | Layer.Success<typeof BunServices.layer>
    | RevisionCache
    | import("effect/Scope").Scope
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

        // A picture the page serves nothing for is a gap in the user's message.
        const fs = yield* FileSystem.FileSystem;
        yield* fs.makeDirectory(`${pageDir}/page`, { recursive: true });
        yield* fs.writeFileString(`${pageDir}/page/own.png`, "x");
        const lost = [
          "before.png",
          "/home/me/before.png",
          "file:///before.png",
          "null",
        ];
        const shown = [
          "/page/own.png",
          "https://example.com/a.png",
          "data:image/gif;,",
        ];
        const refs = [...lost, ...shown];
        const drawn = yield* messageMarkupFindings({
          pageDir,
          frag: parseSourceDocument(refs.map((ref) => `<img src="${ref}">`).join("")),
          events: [],
          registry,
          page: pageDoc,
          priorIds: new Set(),
          supplied: new Set(),
          threadId: null,
        });
        const written = yield* textMediaErrors(
          `${refs.map((ref) => `![pic](${ref})`).join(" ")} [notes](before.png)`,
          pageDir,
        );
        for (const found of [drawn, written]) {
          expect(found.map((f) => [f.code, f.values["ref"]] as const).sort()).toEqual(
            lost.toSorted().map((ref) => ["unserved-media", ref]),
          );
        }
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
          '<!doctype html><html><head><title>V1</title></head><body><section id="s1"><p>Original phrase here.</p></section><section id="s2"><p>Doomed section.</p></section><ul id="rows"><li>Oak desk</li><li>Pine shelf</li><li>Oak stool</li><li>Oak chair</li></ul></body></html>';
        const pageDir = yield* makeTempPage(html1);
        const candidate = yield* readPageCandidate(pageDir);
        const registry = candidate!.registry;
        const prevReading = createSourceReading(parseSourceDocument(html1), registry);
        const nextDoc = parseSourceDocument(
          '<!doctype html><html><head><title>V2</title></head><body><section id="s1"><p>Completely rewritten words.</p></section><ul id="rows"><li>Oak chair</li><li>Elm shelf</li></ul></body></html>',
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
          ...["Oak stool", "Oak chair"].map((last, at) => ({
            id: `t-rows-${at}`,
            seq: 3 + at,
            ts: "2026-12-24T10:02:00+00:00",
            kind: "comment" as const,
            author: "user" as const,
            revision: 1,
            text: "Note on two rows, past a hidden one",
            anchor: {
              element: "rows",
              quote: `Oak desk ${last}`,
              passages: ["Oak desk", last].map((quote) => ({ element: "rows", quote })),
            },
            attention: true,
          })),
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
          // Neither row is there; of the other thread's rows, one still is.
          "t-rows-0": { element: "rows" },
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

  const allFindings = (checked: Effect.Success<ReturnType<typeof checkSource>>) => [
    ...checked.errors,
    ...checked.notes,
  ];

  const matchFindings = <
    T extends {
      readonly code: string;
      readonly at?: string;
      readonly values: Readonly<Record<string, unknown>>;
    },
  >(
    findings: ReadonlyArray<T>,
    code: string,
    at?: string,
    values?: Readonly<Record<string, unknown>>,
  ) =>
    findings.filter(
      (f) =>
        f.code === code &&
        (at === undefined || f.at === at) &&
        (values === undefined ||
          Object.entries(values).every(
            ([k, v]) => JSON.stringify(f.values[k]) === JSON.stringify(v),
          )),
    );

  const checkHtml = (html: string, packages?: ReadonlyArray<string>) =>
    makeTempPage(html, packages).pipe(Effect.flatMap((dir) => checkSource(dir, [])));

  it("admits noscript/template/body siblings while keeping hidden words unquotable and enforcing head/body/asset boundaries", async () => {
    await runScoped(
      Effect.gen(function* () {
        for (const [snippet, hidden] of [
          ["<noscript>Fallback words.</noscript>", "Fallback words."],
          ['<template id="row"><p>Cloned words.</p></template>', "Cloned words."],
        ] as const) {
          const src = TEST_PAGE.replace("<h2>Plan</h2>", `<h2>Plan</h2>${snippet}`);
          expect(allFindings(yield* checkHtml(src))).toEqual([]);
          const text = pagePassages(parseSourceDocument(src), {}).text;
          expect(text).toContain("Plan");
          expect(text).not.toContain(hidden);
        }

        const siblingsSrc = TEST_PAGE.replace(
          "<main>",
          '<header id="banner">Banner words</header><nav id="nav">Navigation</nav><main>',
        ).replace(
          "</main>",
          '</main><footer id="footer">Footer words</footer>Authored tail' +
            '<aside id="aside">Aside words</aside>' +
            '<lf-group id="tail-q" label="Which tail?"><lf-options id="tail-choice">' +
            '<lf-option id="tail">A sibling option</lf-option></lf-options></lf-group>',
        );
        expect(allFindings(yield* checkHtml(siblingsSrc))).toEqual([]);
        const sibPassages = pagePassages(parseSourceDocument(siblingsSrc), {});
        expect(sibPassages.text.startsWith("Banner words Navigation")).toBe(true);
        expect(sibPassages.text).toContain(
          "Footer words Authored tail Aside words A sibling option",
        );
        expect([
          sibPassages.enclosing.get("banner"),
          sibPassages.enclosing.get("footer"),
        ]).toEqual([["banner"], ["footer"]]);

        for (const [html, code, found] of [
          [
            TEST_PAGE.replace("<body>", "").replace("</body>", ""),
            "body-count",
            "found none",
          ],
          [
            TEST_PAGE.replace("<head>", "").replace("</head>", ""),
            "head-count",
            "found none",
          ],
          [
            TEST_PAGE.replace("</html>", "<head></head></html>"),
            "head-count",
            "found 2, at",
          ],
        ] as const) {
          expect(
            matchFindings((yield* checkHtml(html)).errors, code).map(
              ({ text }) => text,
            ),
          ).toEqual([expect.stringContaining(found)]);
        }

        for (const [asset, code, at, values] of [
          [
            '<script type="module" src="/leaf.js"></script>',
            "module-outside-page",
            undefined,
            { file: "/index.html", specifier: "/leaf.js" },
          ],
          [
            '<link rel="stylesheet" href="/theme.css" media="print">',
            "dependency-outside-page",
            undefined,
            { file: "/index.html", specifier: "/theme.css" },
          ],
          [
            '<base href="https://outside.example/">',
            "document-declaration",
            "<base>",
            {},
          ],
          [
            '<meta http-equiv="Content-Security-Policy" content="default-src none">',
            "document-declaration",
            "<meta>",
            {},
          ],
          [
            '<script type="importmap">{"imports": {}}</script>',
            "document-declaration",
            "<script>",
            {},
          ],
        ] as ReadonlyArray<
          readonly [string, string, string | undefined, Record<string, unknown>]
        >) {
          const checked = yield* checkHtml(
            TEST_PAGE.replace("</head>", `${asset}\n</head>`),
          );
          expect(checked.errors).toHaveLength(1);
          expect(matchFindings(checked.errors, code, at, values)).toHaveLength(1);
        }
      }),
    );
  });

  it("rejects widget, self-closing, data-body, container, tabs, suggestion, and literal-markdown issues with repair hints", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;

        // 1. Self-closing tags (widget + plain HTML) halt downstream widget checks
        const link =
          '<a href="https://example.test/jobs/backfill.py#L88"><code>jobs/backfill.py:88</code></a>';
        const selfClose = yield* checkHtml(
          TEST_PAGE.replace(
            link,
            '<lf-gloss id="short-gloss"/><figure/><lf-bogus></lf-bogus>',
          ).replace(
            "</main>",
            '<lf-options id="loose"><lf-option id="loose-a">A</lf-option></lf-options></main>',
          ),
        );
        expect(
          matchFindings(selfClose.errors, "self-closing").map((f) => f.at),
        ).toEqual(["<lf-gloss>", "<figure>"]);
        expect(matchFindings(selfClose.errors, "unknown-widget")).toEqual([]);
        expect(matchFindings(selfClose.errors, "unnamed-question")).toEqual([]);

        // Self-closed <script/> closed by later </script> reports self-closing, not unclosed
        const selfScript = yield* checkHtml(
          TEST_PAGE.replace(
            "</main>",
            '<script type="module" src="/page/a.js"/><p>Words</p>' +
              '<script type="module" src="/page/b.js"></script></main>',
          ),
        );
        expect(matchFindings(selfScript.errors, "unclosed")).toEqual([]);
        expect(
          matchFindings(selfScript.errors, "self-closing").map((f) => f.at),
        ).toEqual(["<script>"]);

        // 2. Widget violations across diagram, column, option
        const violations = yield* checkHtml(
          TEST_PAGE.replace(
            "</main>",
            "<lf-bogus></lf-bogus>" +
              '<lf-column id="bad-tone" label="S" tone="medium"></lf-column>' +
              '<lf-option id="stray" label="S"><strong>S</strong></lf-option>' +
              '<lf-diagram id="bad:id"><pre>graph LR</pre><em>x</em></lf-diagram>' +
              '<lf-diagram id="bare-body">graph LR</lf-diagram></main>',
          ).replace('<lf-option id="flag-first"', "<lf-option"),
          ["default", "diagram"],
        );
        expect(
          matchFindings(violations.errors, "unknown-widget", "<lf-bogus>"),
        ).toHaveLength(1);
        expect(
          matchFindings(violations.errors, "attribute-schema", "<lf-column>", {
            keyword: "enum",
            path: ["tone"],
          }),
        ).toHaveLength(1);
        expect(
          matchFindings(violations.errors, "not-member", "<lf-option>", {
            owners: ["lf-options"],
          }),
        ).toHaveLength(1);
        expect(
          matchFindings(violations.errors, "attribute-schema", "<lf-option>", {
            keyword: "required",
          }),
        ).toHaveLength(1);
        expect(
          matchFindings(violations.errors, "attribute-schema", "<lf-diagram>", {
            keyword: "pattern",
            path: ["id"],
          }),
        ).toHaveLength(1);
        expect(
          matchFindings(violations.errors, "data-body").map(
            (f) => f.values["children"],
          ),
        ).toEqual([["pre", "em"], []]);
        expect(
          matchFindings(violations.errors, "text-outside-pre", "<lf-diagram>"),
        ).toHaveLength(1);

        // 3. Self-repairing hints (package hint, required/allowed/example)
        const hints = yield* checkHtml(
          "<!doctype html><html><head><title>Hints</title></head><body><main>" +
            '<lf-diagram id="flow"><pre>flowchart TD\nA-->B</pre></lf-diagram>' +
            "<lf-bogus></lf-bogus>" +
            '<lf-pane id="p1" bogus="1"><p>Hi</p></lf-pane>' +
            '<lf-option id="stray" label="S"><strong>S</strong></lf-option>' +
            '<lf-toc id="toc">unexpected</lf-toc>' +
            '<lf-chart id="c1">not-a-pre</lf-chart></main></body></html>',
          ["default", "reading"],
        );
        const [diagram] = matchFindings(hints.errors, "unknown-widget", "<lf-diagram>");
        expect(diagram?.values["packages"]).toEqual(["diagram"]);
        expect(diagram?.text).toContain("--package diagram");
        const [bogus] = matchFindings(hints.errors, "unknown-widget", "<lf-bogus>");
        expect("packages" in bogus!.values).toBe(false);
        expect(bogus?.text).not.toContain("--package");
        const [paneExtra] = matchFindings(
          hints.errors,
          "attribute-schema",
          "<lf-pane>",
          {
            keyword: "additionalProperties",
          },
        );
        expect(paneExtra?.values["allowed"] as ReadonlyArray<string>).toContain(
          "label",
        );
        expect(String(paneExtra?.values["example"])).toMatch(/^<lf-pane /);
        expect(paneExtra?.text).toContain("unknown attribute ");
        expect(paneExtra?.text).toContain("allowed:");
        expect(paneExtra?.text).toContain("example: <lf-pane ");
        const [strayOpt] = matchFindings(hints.errors, "not-member", "<lf-option>");
        expect(String(strayOpt?.values["example"])).toMatch(/^<lf-option /);
        const [tocErr] = matchFindings(hints.errors, "content-empty", "<lf-toc>");
        expect(String(tocErr?.values["example"])).toContain("<lf-toc ");
        const [chartErr] = matchFindings(hints.errors, "data-body", "<lf-chart>");
        expect(String(chartErr?.values["example"])).toContain(
          "<pre>…</pre></lf-chart>",
        );

        // 4. Document text from <pre> OR binding, never both, plus lf-diff pairing rules
        const dataBodyCheck = yield* checkHtml(
          TEST_PAGE.replace(
            "<h2>Plan</h2>",
            "<h2>Plan</h2>" +
              '<lf-text-document id="bound" source="notes"></lf-text-document>' +
              '<lf-text-document id="written" label="CHANGELOG.md" preview="markdown"><pre>**Fixed** a crash.</pre></lf-text-document>' +
              '<lf-text-document id="unnamed"><pre>Text</pre></lf-text-document>' +
              '<lf-text-document id="both" source="notes"><pre>Unseen</pre></lf-text-document>' +
              '<lf-code id="bare-code"></lf-code>' +
              '<lf-code id="following" for="written"><pre>x = 1</pre></lf-code>' +
              '<lf-code id="following-bare" for="written"></lf-code>' +
              '<lf-diff id="compared" before="committed" after="current"></lf-diff>' +
              '<lf-diff id="half" before="committed"></lf-diff>' +
              '<lf-diff id="unpaired" after="current"></lf-diff>' +
              '<lf-diff id="patch-too" source="patch" before="committed" after="current"></lf-diff>',
          ),
          ["default", "diff"],
        );
        expect(
          matchFindings(dataBodyCheck.errors, "data-body").map((f) => [
            f.at,
            f.values["bound"],
          ]),
        ).toEqual([
          ["<lf-text-document>", true],
          ["<lf-code>", false],
          ["<lf-code>", false],
        ]);
        expect(
          matchFindings(dataBodyCheck.errors, "attribute-schema").map((f) => [
            f.at,
            f.values["keyword"],
          ]),
        ).toEqual([
          ["<lf-text-document>", "required"],
          ["<lf-diff>", "anyOf"],
          ["<lf-diff>", "dependentRequired"],
          ["<lf-diff>", "not"],
        ]);

        // 5. Literal markdown advice includes **bold** and skips <samp>/<code>/globs/URLs
        const mdAdvice = yield* checkHtml(
          TEST_PAGE.replace(
            "<h2>Plan</h2>",
            "<h2>Plan</h2>\n" +
              "<h3>Require `test` on `main` again</h3>\n" +
              "<p>See [the issue](https://example.com/4045), <strong>**now**</strong>.</p>\n" +
              "<p>Run <code>`x`</code>, <samp>`y`</samp> and leaf/__init__.py on *.py, or see https://example.com.</p>",
          ),
        );
        expect(mdAdvice.errors).toEqual([]);
        const [litMd] = matchFindings(mdAdvice.notes, "literal-markdown");
        expect(litMd?.severity).toBe("warning");
        expect(
          (litMd?.values["elements"] as ReadonlyArray<{ tag: string }>).map(
            (e) => e.tag,
          ),
        ).toEqual(["h3", "p", "strong"]);

        // Numbers LaTeX gives by itself advise where a page's numbers would clash
        const equation = "\\begin{equation} a = b \\end{equation}";
        for (const [numbers, references, ...sources] of [
          [0, 0, equation],
          [0, 0, "\\begin{align} a \\\\ b \\end{align}", "a \\tag{3}"],
          [2, 0, equation, "\\begin {equation} c \\end {equation}", "a \\tag{3}"],
          [0, 0, equation, "a \\tag{2}", "b \\tag*{A}"],
          [
            1,
            0,
            "\\begin{align} a %\\notag\n\\\\ b \\notag \\end{align}",
            "c \\tag{1}",
          ],
          [0, 1, "a %\\eqref{x}", "\\verb|\\eqref{x}|", "\\eqref{x}"],
        ] as const) {
          const formulas = sources.map(
            (latex, i) =>
              `<pre id="f${i}"><code class="language-math">${latex}</code></pre>`,
          );
          const { notes } = yield* checkHtml(
            TEST_PAGE.replace("<h2>Plan</h2>", `<h2>Plan</h2>${formulas.join("")}`),
          );
          const count = (code: string) =>
            matchFindings(notes, code).flatMap(({ values }) => values["elements"])
              .length;
          expect(
            [count("formula-numbers"), count("formula-references")],
            sources.join(),
          ).toEqual([numbers, references]);
        }

        // A mistake Temml throws a plain error for is noted as one it parses and refuses is
        const mistakes = [
          "\\frac{a}{",
          "\\begin{array} \\\\ a \\end{array}",
          "\\begin{array}{\\frac12} 1 \\end{array}",
        ].map((latex) => `<p><code class="language-math">${latex}</code></p>`);
        const refused = yield* checkHtml(
          TEST_PAGE.replace("<h2>Plan</h2>", `<h2>Plan</h2>\n${mistakes.join("\n")}`),
        );
        const [formulaNote] = matchFindings(refused.notes, "formula-refused");
        expect(formulaNote?.values["formulas"]).toEqual([
          { line: expect.any(Number), reason: expect.stringContaining("expected '}'") },
          { line: expect.any(Number), reason: expect.stringContaining("type cr") },
          { line: expect.any(Number), reason: expect.stringContaining("type genfrac") },
        ]);

        // 6. Loose content in items container, tabs structural violations, suggestion shapes
        const looseContainer = yield* checkHtml(
          TEST_PAGE.replace(
            TEST_PAGE_GROUP,
            `${TEST_PAGE_GROUP}\nloose text\n<p>stray</p>\n<br/>`,
          ),
        );
        expect(
          matchFindings(looseContainer.errors, "stray-members", "<lf-options>", {
            admits: ["lf-option"],
            found: ["br", "p"],
          }),
        ).toHaveLength(1);
        expect(
          matchFindings(looseContainer.errors, "loose-text", "<lf-options>"),
        ).toHaveLength(1);

        const badTabs = yield* checkHtml(
          TEST_PAGE.replace(
            TEST_PAGE_GROUP,
            '<lf-tabs id="ws">\n  loose text\n  <lf-tab id="ws-a"><p>x</p></lf-tab>\n</lf-tabs>\n' +
              '<lf-tab id="ws-stray" label="Stray"><p>y</p></lf-tab>\n' +
              TEST_PAGE_GROUP,
          ),
        );
        expect(
          matchFindings(badTabs.errors, "attribute-schema", "<lf-tab>", {
            keyword: "required",
          }),
        ).toHaveLength(1);
        expect(
          matchFindings(badTabs.errors, "not-member", "<lf-tab>", {
            owners: ["lf-tabs"],
          }),
        ).toHaveLength(1);
        expect(matchFindings(badTabs.errors, "loose-text", "<lf-tabs>")).toHaveLength(
          1,
        );

        for (const [markup, code, at] of [
          [
            `<lf-suggestion id="sug-a"></lf-suggestion>${TEST_PAGE_GROUP}`,
            "empty-suggestion",
            "<lf-suggestion id=sug-a>",
          ],
          [
            `<lf-old><p>orphan</p></lf-old>${TEST_PAGE_GROUP}`,
            "not-member",
            "<lf-old>",
          ],
        ] as const) {
          const sugCheck = yield* checkHtml(TEST_PAGE.replace(TEST_PAGE_GROUP, markup));
          expect(matchFindings(sugCheck.errors, code, at)).toHaveLength(1);
        }

        // 7. Custom pane reading-role across packages + transition attributes on first version
        const paneDir = yield* makeTempPage(
          TEST_PAGE.replace("<main>", '<main class="layout-workspace">').replace(
            TEST_PAGE.slice(
              TEST_PAGE.indexOf('<lf-group id="plan-questions"'),
              TEST_PAGE.indexOf("</main>"),
            ),
            "<header><h2>Plan</h2></header>" +
              '<div id="regions" style="display: grid; grid-template-columns: 1fr 2fr">' +
              '<lf-zone id="queue" label="Queue"><p>First</p></lf-zone>' +
              '<lf-pane id="detail" label="Detail"><p>Second</p></lf-pane></div>' +
              "<footer><p>Finish</p></footer>",
          ),
        );
        yield* fs.makeDirectory(pathService.join(paneDir, "page"), { recursive: true });
        yield* fs.writeFileString(
          pathService.join(paneDir, "page", "registry.json"),
          JSON.stringify({
            "lf-zone": {
              description: "Custom pane",
              attributes: {
                properties: { label: { type: "string" } },
                required: ["id", "label"],
              },
              content: "markup",
              "reading-role": "pane",
            },
          }),
        );
        expect((yield* checkSource(paneDir, [])).errors).toEqual([]);

        const transDir = yield* makeTempPage(
          TEST_PAGE.replace(
            "<h2>Plan</h2>",
            '<h2>Plan</h2><lf-draft id="d1" invalidated><pre>Words.</pre></lf-draft>',
          ),
        );
        for (const words of ["Words.", "New words."]) {
          yield* fs.writeFileString(
            pathService.join(transDir, "index.html"),
            TEST_PAGE.replace(
              "<h2>Plan</h2>",
              `<h2>Plan</h2><lf-draft id="d1" invalidated><pre>${words}</pre></lf-draft>`,
            ),
          );
          expect(
            (yield* checkSource(transDir, yield* readEvents(transDir))).errors,
          ).toEqual([]);
          yield* cmdStamp(transDir, "explicit declaration").pipe(
            Effect.provide(FileLock.layer),
          );
        }
      }),
    );
  });

  it("checks resolves thread refs, button commandfor/command invokers, and cross-message id isolation", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;

        const commentEvent: EventRecord = toEventRecord(
          {
            kind: "comment",
            id: "c1",
            author: "user",
            revision: 1,
            ts: "2026-12-25T10:00:00Z",
            text: "Revise this",
            attention: true,
          },
          1,
        );

        // 1. `resolves` on both lf-suggestion and custom answering lf-options
        for (const widget of ["lf-suggestion", "lf-options"] as const) {
          const src =
            widget === "lf-suggestion"
              ? TEST_PAGE.replace(
                  TEST_PAGE_GROUP,
                  '<lf-suggestion id="answer" resolves="plan"><lf-new><p>Proposed</p></lf-new></lf-suggestion>' +
                    TEST_PAGE_GROUP,
                )
              : TEST_PAGE.replace(
                  TEST_PAGE_GROUP,
                  '<lf-options id="answer" resolves="plan">',
                );
          const dir = yield* makeTempPage(src);
          if (widget === "lf-options") {
            const baseCandidate = (yield* readPageCandidate(dir))!;
            const opts = structuredClone(baseCandidate.registry["lf-options"]) as {
              attributes: { properties: Record<string, unknown> };
            };
            opts.attributes.properties["resolves"] = { type: "string" };
            yield* fs.makeDirectory(pathService.join(dir, "page"), { recursive: true });
            yield* fs.writeFileString(
              pathService.join(dir, "page", "registry.json"),
              JSON.stringify({ "lf-options": opts }),
            );
          }
          const bad = yield* checkSource(dir, []);
          expect(bad.errors).toEqual([]);
          const [advice] = matchFindings(
            bad.notes,
            "unknown-thread",
            `<${widget} id=answer>`,
            {
              resolves: "plan",
            },
          );
          expect(advice?.severity).toBe("warning");

          yield* fs.writeFileString(
            pathService.join(dir, "index.html"),
            src.replace('resolves="plan"', 'resolves="c1"'),
          );
          const ok = yield* checkSource(dir, [commentEvent]);
          expect(ok.errors).toEqual([]);
          expect(matchFindings(ok.notes, "unknown-thread")).toEqual([]);
        }

        // 2. Message widget `resolves`, button invokers (`commandfor`/`command`), and cross-message id isolation
        const dir = yield* makeTempPage(
          TEST_PAGE.replace(
            "</main>",
            '<lf-code id="film"><pre>1</pre></lf-code><dialog id="more"></dialog></main>',
          ),
        );
        const candidate = (yield* readPageCandidate(dir))!;
        const reg = structuredClone(candidate.registry);
        (
          (reg["lf-options"] as Record<string, unknown>)["attributes"] as {
            properties: Record<string, unknown>;
          }
        ).properties["resolves"] = { type: "string" };
        const pageDoc = parseSourceDocument(
          yield* fs.readFileString(pathService.join(dir, "index.html")),
        );

        const checkMsg = (markup: string, events: ReadonlyArray<EventRecord> = []) =>
          messageMarkupFindings({
            pageDir: dir,
            frag: parseSourceDocument(markup),
            events,
            registry: reg,
            page: pageDoc,
            priorIds: new Set(),
            supplied: new Set(),
            threadId: null,
          });

        const msgResolves =
          '<lf-options id="answer" resolves="plan"><lf-option id="approve" label="Approve"><strong>Approve</strong></lf-option></lf-options>';
        expect(
          matchFindings(yield* checkMsg(msgResolves), "unknown-thread", undefined, {
            resolves: "plan",
          }),
        ).toHaveLength(1);
        expect(
          yield* checkMsg(msgResolves.replace('resolves="plan"', 'resolves="c1"'), [
            commentEvent,
          ]),
        ).toEqual([]);

        // Button invokers in messages & on page
        const btn = (target: string, command: string) =>
          checkMsg(`<button commandfor="${target}" command="${command}">Go</button>`);
        expect(yield* btn("film", "--seek")).toEqual([]);
        expect(yield* btn("more", "show-modal")).toEqual([]);
        expect(yield* btn("more", "SHOW-MODAL")).toEqual([]);
        expect(
          matchFindings(yield* btn("flim", "--seek"), "unknown-reference", undefined, {
            attr: "commandfor",
            target: "flim",
          }),
        ).toHaveLength(1);
        expect(
          matchFindings(yield* btn("film", "seek"), "unknown-command", undefined, {
            command: "seek",
          }),
        ).toHaveLength(1);
        expect(
          matchFindings(
            yield* checkMsg('<button commandfor="film">Go</button>'),
            "unknown-command",
            undefined,
            { command: "" },
          ),
        ).toHaveLength(1);
        expect(
          matchFindings(
            yield* checkMsg(
              '<lf-code id="film"><pre>1</pre></lf-code><button commandfor="film" command="--seek">Go</button>',
            ),
            "ids-taken",
            undefined,
            { ids: ["film"] },
          ),
        ).toHaveLength(1);

        const pageBtn = yield* checkHtml(
          TEST_PAGE.replace(
            "</main>",
            '<button commandfor="nowhere" command="seek">Go</button></main>',
          ),
        );
        expect(
          matchFindings(pageBtn.errors, "unknown-reference", undefined, {
            attr: "commandfor",
            target: "nowhere",
          }),
        ).toHaveLength(1);

        // Cross-message id reference refused
        const earlierMsg: EventRecord = toEventRecord(
          {
            kind: "comment",
            id: "c-earlier",
            author: "agent",
            revision: 1,
            ts: "2026-12-25T10:00:00Z",
            text: 'Here\n\n<lf-code id="earlier"><pre>1</pre></lf-code>',
            attention: false,
          },
          1,
        );
        expect(
          matchFindings(
            yield* checkMsg('<lf-tally id="count" for="earlier"></lf-tally>', [
              earlierMsg,
            ]),
            "unknown-reference",
            undefined,
            { attr: "for", target: "earlier" },
          ),
        ).toHaveLength(1);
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

        const unnamed = (html: string) =>
          markupFindings(parseSourceDocument(html), {
            ...registry,
            "lf-place": {
              description: "A spot.",
              attributes: {},
              owners: ["lf-seats"],
            },
            "lf-guest": {
              description: "A guest.",
              attributes: {},
              owners: ["lf-place", "lf-group"],
            },
            "lf-seats": {
              description: "Guests in places.",
              attributes: { properties: { id: {} } },
              verbs: {
                seat: {
                  unit: "unit",
                  record: { kind: "position", within: "lf-place" },
                },
              },
            },
          } as typeof registry)
            .filter((f) => f.values["reason"] === "needs the attribute 'id'")
            .map((f) => f.at);
        expect(
          unnamed(
            '<lf-seats id="s"><lf-place><lf-guest>Ana</lf-guest></lf-place></lf-seats>',
          ),
        ).toEqual(["<lf-place>", "<lf-guest>"]);
        // The same tag needs none where nothing records its place.
        expect(
          unnamed('<lf-group id="g" label="Here"><lf-guest>Ana</lf-guest></lf-group>'),
        ).toEqual([]);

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
        const labeled: ComposedRegistry = {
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
          questionErrors(parseSourceDocument(`<main>${selfNamed}</main>`), labeled),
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
        const pageDir = yield* makeTempPage(
          "<!doctype html><html><head><title>T</title></head><body><p>Hi</p></body></html>",
        );
        const registry = (yield* readPageCandidate(pageDir))!.registry;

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

        for (const global of [
          'value="5xx-pages"',
          'class="route"',
          'style="grid-column: 2"',
          'title="Route" lang="en" dir="ltr" aria-describedby="route-note"',
          'data-group="routing" data-test_id="r.1"',
          'role="radio" tabindex="0" translate="no" spellcheck="false" accesskey="r"',
          'itemprop="route" slot="pick" onclick="pick()"',
        ]) {
          expect(refused(global), global).toEqual([]);
        }
        for (const bad of ['data-lf-said="x"', "hidden", "inert", 'colspan="2"']) {
          expect(refused(bad), bad).toEqual([
            ["attribute-schema", "additionalProperties", []],
          ]);
        }
      }),
    );
  });

  it("strips a leading UTF-8 BOM in index.html so checkSource and inspectPage agree", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const body =
          '<!doctype html><html><head><title>BOM</title></head><body><section id="s1"><p>Hello</p></section></body></html>';
        const pageDir = yield* makeTempPage("");
        yield* fs.writeFile(
          pathService.join(pageDir, "index.html"),
          new TextEncoder().encode(`\ufeff${body}`),
        );

        const checked = yield* checkSource(pageDir, []);
        const inspected = yield* inspectPage(pageDir).pipe(
          Effect.provide(FileLock.layer),
        );

        expect(checked.errors).toEqual([]);
        expect(checked.reading.document.html).toBe(body);
        expect(checked.reading.document.title).toBe("BOM");
        expect(checked.reading.document.digest).toBe(
          sha256Digest(new TextEncoder().encode(body)),
        );
        expect(checked.reading.document.digest).toBe(inspected.basis.source_digest);
        expect(checked.artifact?.digest).toBe(inspected.basis.artifact_digest);
      }),
    );
  });
});
