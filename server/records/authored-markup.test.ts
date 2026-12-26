/**
 * Contract tests for authored markup checks, foreign graphics preservation,
 * sample isolation & layout propagation, CSS syntax/advice across holders,
 * sampled thread history, and fixture gates.
 */
import { Effect, Layer, type Scope } from "effect";
import { describe, expect, it } from "vitest";
import { revisionAdvice } from "../agents/advice";
import { Thread } from "../agents/thread";
import { runMainCli } from "../commands/cli-test-helpers";
import { type StructuredFinding, toStructuredFinding } from "../platform/refusals";
import { composeDocument, deliveryAddress } from "../serving/delivery";
import { ServingRuntime } from "../serving/runtime";
import { makeSampleRegistry } from "../serving/samples";
import {
  type AuthoringElement,
  elementAttrs,
  isHtmlElement,
  parseSourceDocument,
} from "../source/html";
import { readPageCandidate } from "../source/layer";
import { enclosingIds, pagePassages } from "../source/passages";
import type { RegistryObject } from "../source/registry";
import { loadRevision } from "../source/revisions";
import { activateSource } from "./activation";
import {
  type InitializedPageContext,
  SESSIONLESS_ENV,
  boundTwice,
  makeTestAgentsLayer,
  withInitializedPage,
} from "./contract-test-helpers";
import { type EventRecord, readEvents, toEventRecord } from "./events";
import { checkSource, initialSampleEvents } from "./source-checks";
import { buildThreads, sampleEvents } from "./threads";
import { withPageTransaction } from "./transaction";

const PAGE = `<!doctype html>
<html lang="en">
<head><title>Plan</title></head>
<body>
<main>
<section id="plan">
  <h2>Plan</h2>
  <p>The nightly backfill moves to Tuesdays so it stops colliding with the report run.</p>
  <lf-group id="plan-choice-decision" label="Which plan should lead?">
    <h3 id="plan-choice-question">Which plan should lead?</h3>
    <lf-options id="picks">
      <lf-option id="flag-first" label="Flag first"><strong>Flag first</strong></lf-option>
      <lf-option id="ship-all" label="Ship all"><strong>Ship all</strong></lf-option>
    </lf-options>
  </lf-group>
</section>
</main>
</body>
</html>
`;

const styled = (css: string, body = '<p id="x">Hello</p>'): string =>
  `<!doctype html>\n<html lang="en">\n<head>\n<title>Styled</title>\n<style>${css}</style>\n</head>\n<body>\n<main>\n<section id="plan">\n  <h2>Plan</h2>\n  ${body}\n</section>\n</main>\n</body>\n</html>\n`;

const makeMarkupLayer = (stateHome: string) =>
  ServingRuntime.layer.pipe(Layer.provideMerge(makeTestAgentsLayer(stateHome)));

const composedLayout = (
  html: string,
  registry: RegistryObject = {},
): string | undefined => {
  const full = /<head[\s>]/i.test(html)
    ? html
    : `<!doctype html><html><head><title>L</title></head><body>${html}</body></html>`;
  const composed = composeDocument({
    document: parseSourceDocument(full),
    revision: 1,
    version: null,
    executable: "exec",
    resources: new Map(),
    registry,
    delivery: { address: deliveryAddress("/root", "/revision") },
  });
  return /\bdata-lf-layout="([^"]*)"/.exec(composed)?.[1];
};

type PageEnv = Layer.Success<ReturnType<typeof makeMarkupLayer>>;

const withPage = <A, E>(
  use: (
    ctx: InitializedPageContext & {
      readonly check: Effect.Effect<
        {
          readonly errors: ReadonlyArray<StructuredFinding>;
          readonly notes: ReadonlyArray<StructuredFinding>;
          readonly all: ReadonlyArray<StructuredFinding>;
        },
        unknown,
        PageEnv
      >;
      readonly sampleFindings: (
        holder: "page" | "message",
        source: string,
      ) => Effect.Effect<ReadonlyArray<StructuredFinding>, unknown, PageEnv>;
    },
  ) => Effect.Effect<A, E, PageEnv | Scope.Scope>,
): Promise<A> =>
  withInitializedPage(
    { prefix: "leaf-markup-", html: PAGE, packages: ["diff"], layer: makeMarkupLayer },
    (ctx) => {
      const check = Effect.gen(function* () {
        const events = yield* readEvents(ctx.pageDir);
        const res = yield* checkSource(ctx.pageDir, events);
        const advice = yield* revisionAdvice(ctx.pageDir, res, {
          events,
          activation: null,
          after: 0,
        });
        return { errors: res.errors, notes: advice, all: [...res.errors, ...advice] };
      });
      const sampleFindings = (
        holder: "page" | "message",
        source: string,
      ): Effect.Effect<ReadonlyArray<StructuredFinding>, unknown, PageEnv> =>
        Effect.gen(function* () {
          if (holder === "page") {
            yield* ctx.writeHtml(PAGE.replace("</main>", `${source}</main>`));
            return (yield* check).all;
          }
          yield* ctx.writeHtml(PAGE);
          yield* activateSource(ctx.pageDir);
          const thread = yield* Thread;
          const res = yield* withPageTransaction(ctx.pageDir, {}, (tx) =>
            thread.openThread(tx, `Try it:\n\n${source}`, { title: "Agent thread" }),
          ).pipe(Effect.result);
          return res._tag === "Failure"
            ? res.failure._tag === "RefusedError"
              ? (res.failure.findings ?? []).map(toStructuredFinding)
              : []
            : res.success[1];
        });
      return use({ ...ctx, check, sampleFindings });
    },
  );

describe("Authored markup & sample contracts", () => {
  it("enforces exact reserved markers, allocation values (bound/width/rail), arbitrary element references, and initialized-page requirement", async () => {
    await withPage(({ dir, fs, path, writeHtml, check }) =>
      Effect.gen(function* () {
        yield* writeHtml(
          PAGE.replace(
            "<h2>Plan</h2>",
            '<h2>Plan</h2><div class="lf-chrome"><p id="w">words</p></div>' +
              '<p id="q" class="lf-quiet">said out of sight</p>' +
              '<p id="n" class="lf-not-coined-yet">a name the runtime has not taken</p>' +
              '<p id="k" class="note">an ordinary class the author owns</p>' +
              '<div id="s" class="lf-scroll">a box the page scrolls</div>' +
              '<button id="b" class="lf-btn lf-commit">Send</button>' +
              '<p id="g" data-lf-gen="1">generated-looking</p>',
          ),
        );
        expect(
          (yield* check).errors
            .filter((f) => f.code === "reserved-markers")
            .map((f) => [f.at, f.values["markers"]]),
        ).toEqual([
          ["<div>", ["lf-chrome"]],
          ["<p>", ["lf-quiet"]],
          ["<p>", ["lf-not-coined-yet"]],
          ["<button>", ["lf-btn", "lf-commit"]],
          ["<p>", ["data-lf-gen"]],
        ]);

        const bare = path.join(dir, "bare");
        yield* fs.makeDirectory(bare, { recursive: true });
        yield* fs.writeFileString(path.join(bare, "index.html"), PAGE);
        expect((yield* checkSource(bare, [])).errors.map((f) => f.code)).toEqual([
          "no-layer",
        ]);

        for (const [html, at, attr, value, allowed] of [
          [
            PAGE.replace(
              "<h2>Plan</h2>",
              '<h2>Plan</h2><pre data-bound="bottom">log</pre>',
            ),
            "<pre>",
            "data-bound",
            "bottom",
            ["start", "end"],
          ],
          [
            PAGE.replace(
              "<h2>Plan</h2>",
              '<h2>Plan</h2><table data-width="full"><tr><td>A</td></tr></table>',
            ),
            "<table>",
            "data-width",
            "full",
            ["wide", "available"],
          ],
          [
            PAGE.replace("<body>", '<body data-rail="left">'),
            "<body>",
            "data-rail",
            "left",
            ["right", "none"],
          ],
        ] as const) {
          yield* writeHtml(html);
          const found = (yield* check).errors.find(
            (f) => f.code === "allocation-value" && f.at === at,
          );
          expect(found?.values).toMatchObject({ attr, value, allowed });
        }
        yield* writeHtml(PAGE.replace("<body>", '<body data-rail="none">'));
        expect((yield* check).errors).toEqual([]);

        for (const target of ["Plan_Notes", "missing-notes"] as const) {
          yield* writeHtml(
            PAGE.replace('<section id="plan"', '<section id="Plan_Notes"').replace(
              '<lf-option id="flag-first" label="Flag first">',
              `<lf-option id="flag-first" label="Flag first" for="${target}">`,
            ),
          );
          const errs = (yield* check).errors;
          expect(
            errs.some((f) => f.code === "attribute-schema" && f.at === "<lf-option>"),
          ).toBe(false);
          expect(errs.some((f) => f.code === "unknown-reference")).toBe(
            target === "missing-notes",
          );
        }
      }),
    );
  });

  it("preserves foreign SVG verbatim, isolates sample identities, and propagates layouts from sample templates, bare main children, and views", () => {
    const graphic =
      '<svg id="plot" viewBox="0 0 10 10">\r\n<circle cx="5" cy="5" r="4"/>\r\n' +
      '<svg><text x="0">A &amp; B</text></svg><foreignObject><p>HTML <strong>inside</strong></p></foreignObject>\r\n</svg >';
    const [main] = parseSourceDocument(
      `<main>Préface\r\n${graphic}<p id="after">After</p></main>`,
    ).authoring.content as [AuthoringElement];
    const [, image, after] = main.content as [
      string,
      AuthoringElement,
      AuthoringElement,
    ];
    expect([
      image.markup,
      image.content,
      image.line,
      after.attrs["id"],
      after.content,
    ]).toEqual([graphic, [], 2, "after", ["After"]]);

    const sampleDoc = parseSourceDocument(
      '<main><p id="visible">Visible words.</p><template id="practice" data-sample>' +
        '<lf-group id="nested-ask" label="Hidden question"><h2 id="nested-ask-h">Hidden question</h2>' +
        '<lf-options id="nested-options"><lf-option id="nested-choice">Hidden answer</lf-option></lf-options></lf-group></template></main>',
    );
    expect([
      sampleDoc.authoring.errors,
      sampleDoc.lfElements,
      sampleDoc.byId.has("nested-options"),
      pagePassages(sampleDoc).text,
    ]).toEqual([[], [], false, "Visible words."]);
    const [practice] = sampleDoc.samples;
    expect([
      practice!.document.byId.has("nested-options"),
      composedLayout(practice!.document.html),
    ]).toEqual([true, "column"]);

    const [desk] = parseSourceDocument(
      '<main><template id="desk" data-sample class="layout-workspace custom-desk"><header><h1>Desk</h1></header><div>Body</div></template></main>',
    ).samples;
    expect(composedLayout(desk!.document.html)).toBe("workspace");
    const htmlEl = desk!.document.tree.childNodes.find(
      (n) => isHtmlElement(n) && n.tagName === "html",
    );
    const bodyEl =
      htmlEl && isHtmlElement(htmlEl)
        ? htmlEl.childNodes.find((n) => isHtmlElement(n) && n.tagName === "body")
        : undefined;
    const mainEl =
      bodyEl && isHtmlElement(bodyEl)
        ? bodyEl.childNodes.find((n) => isHtmlElement(n) && n.tagName === "main")
        : undefined;
    expect(mainEl && isHtmlElement(mainEl) ? elementAttrs(mainEl).class : "").toBe(
      "layout-workspace custom-desk",
    );

    expect(
      composedLayout(
        '<main><section class="layout-column"><p>Words.</p></section></main>',
      ),
    ).toBe("column");
    expect(
      composedLayout(
        '<main><section class="layout-column"><p>Words.</p></section><section class="layout-workspace" hidden><p>Queue.</p></section></main>',
      ),
    ).toBe("column");

    const viewsReg: RegistryObject = {
      "lf-tabs": { views: { members: "lf-tab" } },
      "lf-steps": { views: { members: "section" } },
    };
    expect(
      composedLayout(
        '<main><header><h1>Review</h1></header><lf-tabs id="views"><lf-tab id="try" label="Try"><div class="layout-workspace"></div></lf-tab>' +
          '<lf-tab id="read" label="Read"><article class="layout-column"></article></lf-tab></lf-tabs></main>',
        viewsReg,
      ),
    ).toBe("workspace column");
    for (const noLayout of [
      '<main><lf-tabs id="tabs"><lf-tab id="one" label="One"><p>Plain.</p></lf-tab></lf-tabs></main>',
      '<main><section><div><div class="layout-workspace"></div></div></section></main>',
      '<main><lf-steps id="steps"><aside><div class="layout-column"></div></aside><section id="step"><p>Step.</p></section></lf-steps></main>',
    ]) {
      expect(composedLayout(noLayout, viewsReg)).toBeUndefined();
    }
  });

  it("validates sample documents, binding-conflict ownership, missing media, self-thread loops, authored lines, forward thread refs, and message multi-fault / split-pre rules", async () => {
    await withPage(({ pageDir, writeHtml, check, sampleFindings }) =>
      Effect.gen(function* () {
        const nestedDup =
          '<template id="nested" data-sample><p id="twice">One</p><p id="twice">Two</p></template>';
        for (const [markup, code, samples, holder] of [
          [
            '<lf-unknown id="bad">Unknown</lf-unknown>',
            "unknown-widget",
            ["practice"],
            "page",
          ],
          [
            '<lf-draft id="change" restated><pre>Text</pre></lf-draft>',
            null,
            [],
            "page",
          ],
          [
            "<template data-sample><h1>Child</h1></template>",
            "unnamed-sample",
            ["practice"],
            "page",
          ],
          [
            '<p id="duplicate">One</p><p id="duplicate">Two</p>',
            "duplicate-ids",
            ["practice"],
            "page",
          ],
          [nestedDup, "duplicate-ids", ["practice", "nested"], "page"],
          [nestedDup, "duplicate-ids", ["practice", "nested"], "message"],
          [boundTwice("shared"), "contract-conflict", ["practice"], "message"],
        ] as const) {
          const errs = (yield* sampleFindings(
            holder,
            `<template id="practice" data-sample>${markup}</template>`,
          )).filter((f) => f.severity === "error");
          if (code === null) expect(errs).toEqual([]);
          else
            expect(errs.filter((f) => f.code === code).map((f) => f.samples)).toEqual([
              samples,
            ]);
        }

        // Binding conflict reported once by each document's own gate.
        const history = [
          { kind: "comment", id: "aabb0011", author: "agent", text: "Open" },
          {
            kind: "reply",
            parent: "aabb0011",
            author: "agent",
            revision: 1,
            text: `Both:\n\n${boundTwice("fixture-feed")}`,
          },
        ];
        yield* writeHtml(
          PAGE.replace(
            "</main>",
            `${boundTwice("page-feed")}<script id="fixture" type="application/json">${JSON.stringify(history)}</script>` +
              `<template id="practice" data-sample data-sample-events="fixture"><h1>Child</h1>${boundTwice("sample-feed")}</template></main>`,
          ),
        );
        const cErrs = (yield* check).errors;
        expect(
          cErrs
            .filter((f) => f.code === "contract-conflict")
            .map((f) => [f.samples ?? [], f.values["source"]]),
        ).toEqual([
          [[], "page-feed"],
          [["practice"], "sample-feed"],
        ]);
        const [fMarkup] = cErrs.filter(
          (f) => f.code === "fixture-markup" && f.values["event"] === 2,
        );
        expect(
          (fMarkup?.values["findings"] as ReadonlyArray<Record<string, unknown>>).map(
            (n) => [n["code"], (n["values"] as Record<string, unknown>)["source"]],
          ),
        ).toEqual([["contract-conflict", "fixture-feed"]]);

        // Missing media in nested samples reported once on page, per-child on message.
        const pic = '<img src="/media/0000000000000009.png" alt="shot">';
        const nestedPic = `<template id="practice" data-sample><p>${pic}</p><template id="nested" data-sample><p>${pic}</p></template></template>`;
        for (const holder of ["page", "message"] as const) {
          const missing = (yield* sampleFindings(holder, nestedPic)).filter(
            (f) =>
              f.code === "missing-media" &&
              f.values["ref"] === "/media/0000000000000009.png",
          );
          expect(missing.map((f) => f.samples ?? [])).toEqual(
            holder === "page" ? [[]] : [["practice"], ["practice", "nested"]],
          );
        }

        // Sample authored line numbers (top-level & nested).
        for (const nested of [false, true]) {
          let inner = '<lf-unknown\n id="bad">Unknown</lf-unknown>';
          if (nested)
            inner = `<template\n id="nested"\n data-sample>\n${inner}</template>`;
          const src = PAGE.replace(
            "</main>",
            `<template\n id="practice"\n data-sample>\n${inner}</template></main>`,
          );
          yield* writeHtml(src);
          const expectedLine = src
            .slice(0, src.indexOf("<lf-unknown"))
            .split("\n").length;
          expect(
            (yield* check).errors.map((f) => [f.code, f.samples, f.values["line"]]),
          ).toEqual([
            [
              "unknown-widget",
              nested ? ["practice", "nested"] : ["practice"],
              expectedLine,
            ],
          ]);
        }

        // Message sample self-thread cycle refused for both agent reply and fixture.
        const loopSample =
          '<lf-sample id="loop"><template id="loop-page" data-sample data-sample-threads="aabb0011"><h1>Loop</h1></template></lf-sample>';
        yield* writeHtml(PAGE);
        yield* activateSource(pageDir);
        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({
            kind: "comment",
            id: "aabb0011",
            author: "agent",
            revision: 1,
            text: "Open",
          }),
        );
        const thread = yield* Thread;
        const loopErr = yield* thread
          .postReply(
            pageDir,
            { parent: "aabb0011" },
            { text: `Try:\n\n${loopSample}`, done: true },
          )
          .pipe(Effect.flip);
        expect(
          loopErr._tag === "RefusedError" &&
            loopErr.findings?.some(
              (f) => f.code === "sample-loop" && f.values["thread"] === "aabb0011",
            ),
        ).toBe(true);

        const fLoop = yield* sampleFindings(
          "page",
          `<script id="fixture" type="application/json">${JSON.stringify([
            { kind: "comment", id: "aabb0011", author: "agent", text: "Open" },
            {
              kind: "reply",
              parent: "aabb0011",
              author: "agent",
              revision: 1,
              text: `Try:\n\n${loopSample}`,
            },
          ])}</script><template id="practice" data-sample data-sample-events="fixture"><h1 id="child">Child</h1></template>`,
        );
        const [fLoopMarkup] = fLoop.filter(
          (f) => f.code === "fixture-markup" && f.values["kind"] === "reply",
        );
        expect(
          (
            fLoopMarkup?.values["findings"] as ReadonlyArray<Record<string, unknown>>
          ).some(
            (n) =>
              n["code"] === "sample-loop" &&
              (n["values"] as Record<string, unknown>)["thread"] === "aabb0011",
          ),
        ).toBe(true);

        // Forward thread reference checked beside available thread history.
        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({
            kind: "reply",
            parent: "aabb0011",
            author: "agent",
            revision: 1,
            text: 'An answer\n\n<lf-code id="duplicate">\n<pre><code class="language-python">1</code></pre></lf-code>',
          }),
        );
        yield* writeHtml(
          PAGE.replace(
            "</main>",
            '<template id="practice" data-sample data-sample-threads="aabb0011 aabb0022"><h1 id="duplicate">Child</h1></template></main>',
          ),
        );
        expect((yield* check).errors.map((f) => [f.code, f.samples, f.values])).toEqual(
          [["ids-taken-by-messages", ["practice"], { ids: ["duplicate"] }]],
        );

        // Multi-fault refusal names every independent fault; fixed version posts; split-pre suppresses cascade.
        yield* writeHtml(PAGE);
        yield* activateSource(pageDir);
        const msg = (
          id: string,
          style: string,
          attr: string,
          target: string,
          sample: string,
        ) =>
          `<div id="${id}">${style}<lf-options id="pick"${attr}><lf-option id="a" label="A">A</lf-option></lf-options>` +
          `<button commandfor="${target}" command="show-popover">More</button>${sample}</div>`;
        const multiErr = yield* thread
          .cmdComment(
            pageDir,
            msg(
              "plan",
              "<style>p { color: red }</style>",
              ' colour="red"',
              "nobody",
              '<template id="child" data-sample><lf-unknown></lf-unknown></template>',
            ),
            { title: "Ask" },
          )
          .pipe(Effect.flip);
        expect(
          multiErr._tag === "RefusedError" &&
            (multiErr.findings ?? [])
              .map(toStructuredFinding)
              .filter((f) => f.refuses)
              .map((f) => f.code)
              .sort(),
        ).toEqual([
          "attribute-schema",
          "ids-taken",
          "message-style",
          "unknown-reference",
          "unknown-widget",
        ]);
        yield* thread.cmdComment(pageDir, msg("plan-note", "", "", "plan", ""), {
          title: "Ask",
        });

        const splitErr = yield* thread
          .cmdComment(
            pageDir,
            '<lf-code id="split">\n<pre>one\n\n```\ntwo</pre>\n</lf-code>',
            { title: "Quote" },
          )
          .pipe(Effect.flip);
        expect(
          splitErr._tag === "RefusedError" &&
            (splitErr.findings ?? []).map((f) => f.code),
        ).toEqual(["split-pre"]);
      }),
    );
  });

  it("enforces CSS syntax across <style>, inline styles, <template>, and shadow roots without dropping advice or rebasing valid URLs", async () => {
    await withPage(({ pageDir, fs, path, writeHtml, check }) =>
      Effect.gen(function* () {
        yield* fs.makeDirectory(path.join(pageDir, "page"), { recursive: true });
        yield* fs.writeFileString(path.join(pageDir, "page", "x.svg"), "<svg/>");
        const droppedSrc = styled(".page { broken; background: url(/page/x.svg); }");
        yield* writeHtml(droppedSrc);
        const dropCheck = yield* check;
        expect(dropCheck.errors).toEqual([]);
        expect(dropCheck.notes.map((f) => [f.code, f.severity])).toContainEqual([
          "css-dropped",
          "advice",
        ]);
        expect(
          composeDocument({
            document: parseSourceDocument(droppedSrc),
            revision: 1,
            version: null,
            executable: "exec",
            resources: new Map(),
            registry: {},
            delivery: { address: deliveryAddress("/root", "/revision") },
          }),
        ).toContain("/revision/page/x.svg");

        // Earlier <style>/*</style> EOF comment cannot mask later <style> or inline style errors.
        yield* writeHtml(
          styled(
            '.page { color: "unterminated\n; }',
            '<p style="color red">Independent stylesheets are checked.</p>',
          ).replace("<style>", "<style>/*</style>\n<style>"),
        );
        expect(
          (yield* check).errors
            .filter((f) => f.code === "css-syntax")
            .map((f) => f.values["sheet"]),
        ).toEqual(["page <style> (line 6)", "<p style> (line 13)"]);

        // Inline style syntax errors refused across page, <template>, open/closed shadow roots, and message.
        yield* writeHtml(PAGE);
        yield* activateSource(pageDir);
        const thread = yield* Thread;
        for (const badStyle of ["color: red; } }", "& { color: red; }"] as const) {
          for (const [door, wrap] of [
            ["page", (s: string) => s],
            ["page", (s: string) => `<template>${s}</template>`],
            [
              "page",
              (s: string) =>
                `<div><template shadowrootmode="open">${s}</template></div>`,
            ],
            [
              "page",
              (s: string) =>
                `<div><template shadowrootmode="closed">${s}</template></div>`,
            ],
            ["message", (s: string) => s],
          ] as const) {
            const markup = wrap(`<p style="${badStyle}">Shown</p>`);
            const findings =
              door === "page"
                ? yield* writeHtml(styled("", markup)).pipe(
                    Effect.andThen(check),
                    Effect.map((c) => c.errors.filter((f) => f.code === "css-syntax")),
                  )
                : yield* thread
                    .cmdComment(pageDir, `Look:\n\n${markup}`, { title: "CSS" })
                    .pipe(
                      Effect.flip,
                      Effect.map((e) =>
                        e._tag === "RefusedError"
                          ? (e.findings ?? []).map(toStructuredFinding)
                          : [],
                      ),
                    );
            expect([findings.length, findings[0]?.code]).toEqual([1, "css-syntax"]);
            expect(String(findings[0]?.values["sheet"])).toMatch(/^<p style>/);
          }
        }

        // Unparsable sheet reports ONLY css-syntax (no spurious css-dropped) across page, page-sample, message-sample.
        const badSample =
          '<template id="practice" data-sample><style>p { ] }</style><h1>Child</h1></template>';
        for (const door of ["page", "page-sample", "message-sample"] as const) {
          const all =
            door === "message-sample"
              ? yield* thread
                  .cmdComment(pageDir, `Try:\n\n${badSample}`, { title: "Bad CSS" })
                  .pipe(
                    Effect.flip,
                    Effect.map((e) =>
                      e._tag === "RefusedError"
                        ? (e.findings ?? []).map(toStructuredFinding)
                        : [],
                    ),
                  )
              : yield* writeHtml(
                  door === "page-sample" ? styled("", badSample) : styled("p { ] }"),
                ).pipe(
                  Effect.andThen(check),
                  Effect.map((c) => c.all),
                );
          expect(
            all
              .filter((f) => f.severity === "error")
              .map((f) => [f.code, f.values["message"]]),
          ).toEqual([["css-syntax", "Unmatched ]"]]);
          expect(all.some((f) => f.code === "css-dropped")).toBe(false);
        }

        // Dropped declaration inside a message sample is advice (emitted beside `thread create`).
        yield* writeHtml(PAGE);
        yield* activateSource(pageDir);
        const created = yield* runMainCli(
          [
            "thread",
            "create",
            pageDir,
            "--title",
            "Advice",
            "--text",
            'Try:\n\n<template id="practice" data-sample><style>p { broken; }</style><h1>Child</h1></template>',
          ],
          {
            env: {
              XDG_STATE_HOME: path.join(path.dirname(pageDir), "state"),
              ...SESSIONLESS_ENV,
            },
          },
        );
        expect(created.exitCode).toBe(0);
        const findings =
          (
            JSON.parse(created.stdout) as {
              readonly findings?: ReadonlyArray<{
                readonly code: string;
                readonly severity: string;
              }>;
            }
          ).findings ?? [];
        expect(findings.map((f) => [f.code, f.severity])).toEqual([
          ["css-dropped", "advice"],
        ]);
      }),
    );
  });

  it("seeds sampled threads faithfully across parent revisions/retractions, enforces fixture refusals and message gate, and keeps fixture anchor context", async () => {
    const sugDoc = parseSourceDocument(
      '<main><lf-suggestion id="sug-a" resolves="c1"><p id="sug-note">Refill when half-empty.</p></lf-suggestion></main>',
    );
    const within = enclosingIds(sugDoc);
    const parentEvents: ReadonlyArray<EventRecord> = [
      toEventRecord(
        {
          kind: "comment",
          id: "c1",
          seq: 1,
          revision: 1,
          author: "user",
          ts: "t",
          text: "Refill less often?",
          anchor: { element: "sug-a" },
          attention: true,
        },
        1,
      ),
      toEventRecord(
        {
          kind: "action",
          id: "first",
          seq: 2,
          revision: 1,
          author: "user",
          ts: "t",
          widget: "sug-a",
          verb: "decide",
          detail: { outcome: "defer" },
          meaning: { unit: "sug-a", depends: [], answer: null },
          facts: {},
          attention: false,
        },
        2,
      ),
      toEventRecord(
        {
          kind: "action",
          id: "accept",
          seq: 3,
          revision: 1,
          author: "user",
          ts: "t",
          widget: "sug-a",
          verb: "decide",
          detail: { outcome: "accept" },
          meaning: { unit: "sug-a", depends: ["sug-note"], answer: "c1" },
          facts: {},
          attention: false,
        },
        3,
      ),
      toEventRecord(
        {
          kind: "version",
          id: "v2",
          seq: 4,
          revision: 2,
          version: 2,
          author: "agent",
          ts: "t",
          text: "Reworded the rule.",
          restated: ["sug-note"],
          attention: false,
        },
        4,
      ),
    ];
    expect(buildThreads(parentEvents, { within }).get("c1")?.resolved).toBeNull();
    const copied = sampleEvents(sugDoc, parentEvents, new Set(["c1"])).map((e, i) =>
      toEventRecord(e, i + 1),
    );
    expect([
      copied.map((e) => e.id),
      buildThreads(copied, { within }).get("c1")?.resolved,
    ]).toEqual([["c1", "first"], null]);

    // Copied thread stands where a later revision moved it regardless of which event brought the revision.
    for (const broughtBy of ["a read", "a stamp", "another thread's reply"] as const) {
      await withPage(({ pageDir, writeHtml }) =>
        Effect.gen(function* () {
          const rule = '<p id="rule">Refill when nearly empty.</p>';
          yield* writeHtml(
            PAGE.replace(
              "</main>",
              `${rule}<template id="practice" data-sample data-sample-threads="aabb0011"><h1>Practice</h1>${rule}</template></main>`,
            ),
          );
          yield* activateSource(pageDir);
          const loaded = (yield* loadRevision(pageDir, 1, yield* readEvents(pageDir)))!;
          const executing = yield* (yield* ServingRuntime).executing(
            loaded.artifact,
            pageDir,
          );
          const about = { element: "rule", quote: "half-empty" };
          const log: ReadonlyArray<EventRecord> = [
            toEventRecord(
              {
                kind: "comment",
                id: "aabb0011",
                seq: 1,
                revision: 1,
                author: "user",
                attention: true,
                ts: "t",
                text: "Less often?",
                anchor: about,
              },
              1,
            ),
            toEventRecord(
              {
                kind: "comment",
                id: "aabb0022",
                seq: 2,
                revision: 1,
                author: "user",
                attention: true,
                ts: "t",
                text: "Elsewhere",
                anchor: { element: "rule" },
              },
              2,
            ),
            toEventRecord(
              {
                id: "aabb0033",
                seq: 3,
                ts: "t",
                revision: 2,
                attention: false,
                activation: "r2-0123456789abcdef",
                moved: { aabb0011: { element: "rule" } },
                ...(broughtBy === "a read"
                  ? { kind: "activation", author: "page" }
                  : broughtBy === "a stamp"
                    ? { kind: "version", author: "agent", version: 2, text: "Reworded" }
                    : {
                        kind: "reply",
                        author: "agent",
                        parent: "aabb0022",
                        text: "Reworded",
                      }),
              },
              3,
            ),
          ];
          const child = yield* (yield* makeSampleRegistry(() =>
            Effect.succeed(undefined as never),
          )).create({
            parentDir: pageDir,
            executing,
            events: log,
            data: { version: "empty", sources: {} },
            templateId: "practice",
            assetRoot: null,
          });
          const childLog = yield* readEvents(child.directory);
          const t = buildThreads(childLog, { within: new Map() }).get("aabb0011")!;
          expect([t.anchor, t.root.anchor]).toEqual([{ element: "rule" }, about]);
          expect(JSON.stringify(childLog)).not.toMatch(/Reworded|Elsewhere/);
        }),
      );
    }

    // Fixture refusals, fixture message markup gate, and anchor context preservation.
    await withPage(({ pageDir, writeHtml, check, sampleFindings }) =>
      Effect.gen(function* () {
        const jsonType = 'type="application/json"';
        const evAttr = 'data-sample-events="fixture"';
        const cases: ReadonlyArray<
          readonly [
            string,
            string,
            string,
            string,
            Readonly<Record<string, unknown>>,
            "page" | "message",
          ]
        > = [
          [
            "[]",
            jsonType,
            'data-sample-events="missing"',
            "sample-history",
            {},
            "page",
          ],
          [
            "[]",
            `${jsonType} src="/page/history.json"`,
            evAttr,
            "sample-history",
            {},
            "page",
          ],
          [
            '[{"kind":"comment","text":NaN}]',
            jsonType,
            evAttr,
            "sample-history",
            {},
            "page",
          ],
          ["{", jsonType, evAttr, "sample-history", {}, "page"],
          ["{}", jsonType, evAttr, "sample-history", {}, "page"],
          ["[1]", jsonType, evAttr, "sample-history", {}, "page"],
          ['[{"kind": []}]', jsonType, evAttr, "fixture-event", { event: 1 }, "page"],
          [
            '[{"kind":"reply","parent":"absent","text":"Reply"}]',
            jsonType,
            evAttr,
            "fixture-event",
            { event: 1 },
            "page",
          ],
          [
            '[{"kind":"comment","id":"aabb0011","text":"One"},{"kind":"comment","id":"aabb0011","text":"Two"}]',
            jsonType,
            evAttr,
            "fixture-id-repeated",
            { event: 2, id: "aabb0011" },
            "page",
          ],
          [
            '[{"kind":"comment","text":"![shot](/media/0000000000000009.png)"}]',
            jsonType,
            evAttr,
            "fixture-media",
            { event: 1 },
            "page",
          ],
          [
            '[{"kind":"comment","id":"child","text":"Collision"}]',
            jsonType,
            evAttr,
            "ids-taken-by-events",
            { ids: ["child"] },
            "page",
          ],
          [
            '[{"kind":"comment","id":"child","text":"Collision"}]',
            jsonType,
            evAttr,
            "ids-taken-by-events",
            { ids: ["child"] },
            "message",
          ],
          [
            '[{"kind":"action","widget":"absent","verb":"choose","detail":{"value":[]}}]',
            jsonType,
            evAttr,
            "fixture-event",
            { event: 1 },
            "page",
          ],
          [
            '[{"kind":"action"}]',
            jsonType,
            evAttr,
            "fixture-event",
            { event: 1 },
            "page",
          ],
          [
            '[{"kind":"comment","text":"Bad clock","ts":"yesterday"}]',
            jsonType,
            evAttr,
            "fixture-ts",
            { event: 1 },
            "page",
          ],
        ];
        for (const [
          historyJson,
          scriptAttrs,
          tplAttrs,
          code,
          values,
          holder,
        ] of cases) {
          const findings = yield* sampleFindings(
            holder,
            `<script id="fixture" ${scriptAttrs}>${historyJson}</script><template id="practice" data-sample ${tplAttrs}><h1 id="child">Child</h1></template>`,
          );
          const matched = findings.filter(
            (f) =>
              f.code === code &&
              Object.entries(values).every(
                ([k, v]) => JSON.stringify(f.values[k]) === JSON.stringify(v),
              ),
          );
          expect(
            matched.map((f) => f.samples),
            `${code}: ${historyJson}`,
          ).toEqual([["practice"]]);
        }

        for (const [markup, code] of [
          ['<lf-unknown id="widget">Unknown</lf-unknown>', "unknown-widget"],
          [
            '<lf-code id="child">\n<pre><code class="language-python">1</code></pre></lf-code>',
            "ids-taken",
          ],
          [
            '<lf-code id="code">\n<pre><code class="language-python">1</code></pre></lf-code>\n<style>p {color:red}</style>',
            "message-style",
          ],
        ] as const) {
          yield* writeHtml(
            PAGE.replace(
              "</main>",
              `<script id="fixture" type="application/json">${JSON.stringify([{ kind: "comment", author: "agent", text: `Example\n\n${markup}` }])}</script>` +
                '<template id="practice" data-sample data-sample-events="fixture"><h1 id="child">Child</h1></template></main>',
            ),
          );
          const [refused] = (yield* check).errors.filter(
            (f) =>
              f.code === "fixture-markup" &&
              f.values["kind"] === "comment" &&
              f.values["event"] === 1,
          );
          expect(refused?.samples).toEqual(["practice"]);
          expect(
            (
              refused?.values["findings"] as ReadonlyArray<Record<string, unknown>>
            ).some((n) => n["code"] === code),
          ).toBe(true);
        }

        const anchor = { element: "child-p", quote: "preflight", prefix: "First" };
        const anchorSrc = PAGE.replace(
          "</main>",
          `<script id="fixture" type="application/json">${JSON.stringify([{ kind: "comment", author: "user", text: "x", anchor }])}</script>` +
            '<template id="practice" data-sample data-sample-events="fixture"><div id="child-p">First <b>pre</b><em>flight</em> alpha. Later preflight beta.</div></template></main>',
        );
        yield* writeHtml(anchorSrc);
        const holderDoc = parseSourceDocument(anchorSrc);
        const seeded = yield* initialSampleEvents({
          pageDir,
          parent: holderDoc,
          parentEvents: [],
          holder: holderDoc,
          template: holderDoc.samples[0]!,
          registry: (yield* readPageCandidate(pageDir))!.registry,
          supplied: new Set(),
        });
        expect([
          seeded.events.filter((e) => e.kind === "comment").map((e) => e.anchor),
          seeded.notes,
        ]).toEqual([[anchor], []]);
      }),
    );
  });
});
