/**
 * Module URL, revision capture, delivery, and offline export contracts.
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Layer, Path, Result } from "effect";
import { Base64 } from "effect/encoding";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LiveAgentsLayer } from "../agents/live-layer";
import { decodeExportBundle } from "../pages/export-test-helpers";
import { cmdExport } from "../pages/exporting";
import { cmdInit } from "../pages/vendoring";
import { RefusedError } from "../platform/refusals";
import { activateSource } from "../records/activation";
import { withPageTransaction } from "../records/transaction";
import { analyzeCss } from "../source/css";
import * as cssModule from "../source/css";
import {
  type HtmlElement,
  type HtmlNode,
  type SourceDocument,
  elementAttrs,
  isHtmlElement,
  isHtmlTemplate,
  parseSourceDocument,
} from "../source/html";
import { type PackageSnapshot, readPackage } from "../source/layer";
import { composeLayerFiles, readPublicModules } from "../source/layer-sheets";
import {
  type ComposedRegistry,
  EMPTY_COMPOSED_REGISTRY,
  type RegistryObject,
} from "../source/registry";
import {
  captureCandidateArtifact,
  reloadDigest,
  loadRevision,
} from "../source/revisions";
import { dependencyReference, resolveDependency } from "../source/urls";
import { REVISIONS_DIR, pluginRoot } from "../storage/files";
import {
  type Address,
  type Delivery,
  composeDocument,
  deliverResource,
  deliveredResource,
  deliveryAddress,
  rebaseCss,
} from "./delivery";
import { jsonScript } from "./document-markers";
import { ServingRuntime, type ServingResource } from "./runtime";

const PAGE_ROOT = "/p/user";
const ROOT = `${PAGE_ROOT}/revisions/r1-0123456789abcdef`;
const ADDRESS = deliveryAddress(PAGE_ROOT, ROOT);
const PAGE =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Delivery</title></head>' +
  '<body><main class="layout-column"><h1 id="title">Delivery</h1>' +
  '<section id="plan"><h2>Plan</h2><p>Ship dark.</p></section></main></body></html>';

const enc = new TextEncoder();
const dec = new TextDecoder();
const res = (text: string, mime: string): ServingResource => ({
  data: enc.encode(text),
  mime,
});
const deliverText = (
  text: string,
  mime: string,
  path: string,
  addr: Address = ADDRESS,
) => dec.decode(deliverResource(res(text, mime), path, addr).data);
const decl = (content: "markup" | "empty" = "markup") => ({
  description: "W",
  content,
  attributes: { type: "object", properties: { id: { type: "string" } } },
});

let publicModules: ReadonlySet<string>;
let kernel: PackageSnapshot;
let runtimeLayer: Layer.Layer<ServingRuntime>;

beforeAll(async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        publicModules = yield* readPublicModules();
        const path = yield* Path.Path;
        kernel = yield* readPackage(path.join(yield* pluginRoot(), "browser"));
        runtimeLayer = Layer.succeed(ServingRuntime, yield* ServingRuntime);
      }),
    ).pipe(
      Effect.provide(ServingRuntime.layer.pipe(Layer.provideMerge(BunServices.layer))),
    ),
  );
});

const makeLayer = () =>
  Layer.mergeAll(LiveAgentsLayer, runtimeLayer).pipe(
    Layer.provideMerge(BunServices.layer),
  );
type Env = Layer.Success<ReturnType<typeof makeLayer>>;
const runTemp = <A, E>(
  fn: (
    temp: string,
    fs: FileSystem.FileSystem,
    path: Path.Path,
  ) => Effect.Effect<A, E, Env | import("effect/Scope").Scope>,
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const temp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-deliv-" });
        return yield* fn(temp, fs, path);
      }),
    ).pipe(Effect.provide(makeLayer())),
  );

const writeTree = (
  root: string,
  files: Readonly<Record<string, string | Uint8Array>>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    for (const [rel, body] of Object.entries(files)) {
      const full = path.join(root, rel);
      yield* fs.makeDirectory(path.dirname(full), { recursive: true });
      if (typeof body === "string") yield* fs.writeFileString(full, body);
      else yield* fs.writeFile(full, body);
    }
  });

const initWithPkg = (pageDir: string, pkgDir?: string) =>
  Effect.gen(function* () {
    if (!pkgDir) return yield* cmdInit(pageDir, { selected: [] });
    const rel = (yield* Path.Path).relative(process.cwd(), pkgDir);
    return yield* cmdInit(pageDir, {
      selected: [rel.startsWith(".") ? rel : `./${rel}`],
    });
  });

const compose = (
  html: string,
  delivery: Delivery = { address: ADDRESS },
  opts?: {
    readonly resources?: ReadonlyMap<string, ServingResource>;
    readonly registry?: RegistryObject;
  },
) =>
  composeDocument({
    document: parseSourceDocument(html),
    revision: 1,
    version: null,
    reloadDigest: "sha256:fixture",
    resources: opts?.resources ?? new Map(),
    registry: opts?.registry ?? {},
    delivery,
  });

const capture = (
  dir: string,
  html: string,
  registry: ComposedRegistry = EMPTY_COMPOSED_REGISTRY,
) =>
  captureCandidateArtifact(dir, parseSourceDocument(html), {
    packages: [kernel],
    registry,
  });

const findEls = (
  nodes: ReadonlyArray<HtmlNode>,
  pred: (e: HtmlElement) => boolean,
  out: Array<HtmlElement> = [],
) => {
  for (const n of nodes) {
    if (!isHtmlElement(n)) continue;
    if (pred(n)) out.push(n);
    findEls(n.childNodes, pred, out);
    if (isHtmlTemplate(n)) findEls(n.content.childNodes, pred, out);
  }
  return out;
};
const byTag = (doc: SourceDocument, tag: string) =>
  findEls(doc.tree.childNodes, (e) => e.tagName === tag);
const textOf = (nodes: ReadonlyArray<HtmlNode>): string =>
  nodes
    .map((n) =>
      "value" in n && typeof n.value === "string"
        ? n.value
        : isHtmlElement(n)
          ? textOf(n.childNodes)
          : "",
    )
    .join("");

const exportRuntime = (pageDir: string, outPath: string) =>
  Effect.gen(function* () {
    yield* cmdExport(pageDir, outPath, { runtime: true });
    const html = yield* (yield* FileSystem.FileSystem).readFileString(outPath);
    const bundle = decodeExportBundle(html);
    const mapScript = parseSourceDocument(bundle.document).inlineScripts.find(
      (s) => s.attrs["type"] === "importmap",
    )!;
    const map = (
      JSON.parse(mapScript.body) as { readonly imports: Record<string, string> }
    ).imports;
    return { html, bundle, map };
  });

const bodyOf = (docHtml: string): string => {
  const doc = parseSourceDocument(docHtml);
  const body = byTag(doc, "body")[0];
  expect(body).toBeDefined();
  return docHtml.slice(
    body!.sourceCodeLocation!.startTag!.endOffset,
    body!.sourceCodeLocation!.endTag?.startOffset ?? docHtml.length,
  );
};
const sourceTemplateOf = (docHtml: string): string => {
  const doc = parseSourceDocument(docHtml);
  const body = byTag(doc, "body")[0];
  expect(body).toBeDefined();
  const tpl = body!.childNodes.find(
    (node): node is HtmlElement =>
      isHtmlElement(node) &&
      node.tagName === "template" &&
      elementAttrs(node)["id"] === "lf-source",
  );
  expect(tpl).toBeDefined();
  return docHtml.slice(
    tpl!.sourceCodeLocation!.startTag!.endOffset,
    tpl!.sourceCodeLocation!.endTag!.startOffset,
  );
};

const cssLit = (value: string): string =>
  `"${[...value]
    .map((ch) => {
      const code = ch.charCodeAt(0);
      if (ch === '"' || ch === "\\") return `\\${ch}`;
      return code <= 0x1f || code === 0x7f ? `\\${code.toString(16)} ` : ch;
    })
    .join("")}"`;

const RT_STUBS: ReadonlyMap<string, ServingResource> = new Map([
  ["/runtime/prepaint.js", res("// prepaint", "application/javascript")],
  ...[
    "/runtime/chrome.css",
    "/chrome.css",
    "/runtime/marks.css",
    "/runtime/annotations/annotation-overlay/annotation-chrome.css",
    "/runtime/annotations/annotation-overlay/annotation-theme.css",
  ].map((p) => [p, res("", "text/css")] as const),
]);

describe("capture and delivery URL resolution parity", () => {
  it.each<[string, string, string, string]>([
    [
      " ./page/État%20v1.svg?theme=dark#shape ",
      "/index.html",
      "/page/État v1.svg",
      "?theme=dark#shape",
    ],
    ["./child%2Fimage.svg", "/page/main.css", "/page/child/image.svg", ""],
    ["./im\tage.svg", "/page/main.css", "/page/image.svg", ""],
    ["./im\nage.svg", "/page/main.css", "/page/image.svg", ""],
    ["./sub\\image.svg", "/page/main.css", "/page/sub/image.svg", ""],
    ["http:/page/image.svg", "/index.html", "/page/image.svg", ""],
    ["https:page/image.svg", "/index.html", "/page/image.svg", ""],
    ["HTTPS :image.svg", "/page/main.css", "/page/HTTPS :image.svg", ""],
    ["./next.svg", "/page/?#%dir/main.css", "/page/?#%dir/next.svg", ""],
    ["/page/%252e%252e/value.svg", "/index.html", "/page/%2e%2e/value.svg", ""],
  ])(
    "resolves %s from %s identically in capture and delivery",
    (ref, importer, logical, suffix) => {
      expect(resolveDependency(ref, importer, publicModules)).toEqual(
        Result.succeed(logical),
      );
      const seen: Array<string> = [];
      rebaseCss(
        `a { background: url(${cssLit(ref)}); }`,
        importer,
        (t) => (seen.push(t), t),
      );
      expect(seen).toEqual([
        logical.split("/").map(encodeURIComponent).join("/") + suffix,
      ]);
    },
  );

  it.each([
    "https://leaf.invalid/page/image.svg",
    "https://relative.invalid/page/image.svg",
    "http://leaf.invalid/page/image.svg",
    "http://relative.invalid/page/image.svg",
    "https:///page/image.svg",
    "//leaf.invalid/page/image.svg",
    "//relative.invalid/page/image.svg",
    "\\\\leaf.invalid\\page\\image.svg",
    "\\\\other-host\\page\\image.svg",
    "data:image/png,abc",
    " \t#paint \n",
    " # ",
  ])("leaves non-local or fragment reference %s untouched", (ref) => {
    expect(dependencyReference(ref, "/page/image.svg")).toEqual(Result.succeed(null));
    const seen: Array<string> = [];
    rebaseCss(
      `a { background: url(${cssLit(ref)}); }`,
      "/page/image.svg",
      (t) => (seen.push(t), t),
    );
    expect(seen).toEqual([]);
  });

  it("refuses uncapturable URLs, keeps self-resource fragments, rebases CSS @import, and keeps JS absolute imports uncaptured", () =>
    runTemp((dir) =>
      Effect.gen(function* () {
        for (const bad of [
          "https:",
          "https:#paint",
          "https://[",
          "ftp://example.test/image.svg",
        ]) {
          expect(
            yield* capture(dir, `<img src="${bad}">`).pipe(Effect.flip),
          ).toBeInstanceOf(RefusedError);
        }

        const selfSeen: Array<string> = [];
        rebaseCss(
          'a { filter: url("./image.svg#paint"); }',
          "/page/image.svg",
          (t) => (selfSeen.push(t), t),
        );
        expect(selfSeen).toEqual(["/page/image.svg#paint"]);

        const revAddr = deliveryAddress("", "/revision");
        expect(
          deliverText(
            '@import " ./palette.css ";',
            "text/css",
            "/page/main.css",
            revAddr,
          ),
        ).toBe('@import "/revision/page/palette.css";');

        for (const scheme of ["http", "https"] as const) {
          for (const target of ["/page/external.mjs", "page/external.mjs"] as const) {
            const src = `import "${scheme}:${target}";`;
            yield* writeTree(dir, { "page/app.mjs": src });
            const art = yield* capture(
              dir,
              '<script type="module" src="page/app.mjs"></script>',
            );
            expect(art.resources.has("/page/app.mjs")).toBe(true);
            expect(art.resources.has("/page/external.mjs")).toBe(false);
            expect(
              deliverText(src, "application/javascript", "/page/app.mjs", revAddr),
            ).toBe(src);
          }
        }
      }),
    ));
});

describe("module URL spelling, offline export closure, and widget import boundaries", () => {
  const SPELLED: ReadonlyArray<readonly [name: string, spec: string]> = [
    ["État+v1.mjs", "État+v1.mjs"],
    ["💧state.mjs", "💧state.mjs"],
    ['"state.mjs', "%22state.mjs"],
    ["my 100%20state.mjs", "my%20100%2520state.mjs"],
    ["#state.mjs", "%23state.mjs"],
    ["?state.mjs", "%3Fstate.mjs"],
  ];

  it("preserves spelled module URLs across delivery, capture, and export plus CSS query/fragment suffixes", () =>
    runTemp((temp, _fs, path) =>
      Effect.gen(function* () {
        const addr = deliveryAddress("", "/revisions/r1-package");
        const cssOut = deliverText(
          'main { background: url("/runtime/État.svg?theme=dark#shape"); mask: url("/vendor/État.svg?theme=dark#shape"); cursor: url("/page/leaf%23shape.svg?theme=dark#shape"), auto; }',
          "text/css",
          "/theme.css",
          addr,
        );
        for (const expected of [
          "/runtime/%C3%89tat.svg?theme=dark#shape",
          "/vendor/%C3%89tat.svg?theme=dark#shape",
          "/page/leaf%23shape.svg?theme=dark#shape",
        ]) {
          expect(cssOut).toContain(`url("/revisions/r1-package${expected}")`);
        }

        for (const [name, spec] of [
          ...SPELLED,
          ["my state.mjs", "my state.mjs"] as const,
        ]) {
          for (const dir of ["vendor", "page"] as const) {
            const mod = `import { once } from "/${dir}/${spec}"; export const v = once();`;
            const importer =
              dir === "page"
                ? "/page/widgets/lf-risk-note.js"
                : "/widgets/lf-risk-note.js";
            const out = deliverText(mod, "application/javascript", importer, addr);
            if (dir === "page") expect(out).toContain(addr(`/${dir}/${spec}`));
            else expect(out).toBe(mod);
          }
          if (name === "my 100%20state.mjs") {
            for (const form of [
              `export { once } from "/page/${spec}";`,
              `export const l = import("/page/${spec}");`,
            ]) {
              expect(
                deliverText(
                  form,
                  "application/javascript",
                  "/page/widgets/lf-risk-note.js",
                  addr,
                ),
              ).toContain(addr(`/page/${spec}`));
            }
          }
        }

        const pageDir = path.join(temp, "page");
        yield* initWithPkg(pageDir);
        const names = ["app.mjs", ...SPELLED.map(([n]) => n)];
        yield* writeTree(pageDir, {
          "page/helper.mjs": "export const helper = true;\n",
          "page/#one.svg": "<svg/>",
          ...Object.fromEntries(
            names.map((n) => [
              `page/${n}`,
              'import "./helper.mjs"; export const entry = true;\n',
            ]),
          ),
          "index.html":
            "<!doctype html><html><head><title>Entries</title>" +
            names
              .map(
                (n) =>
                  `<script type="module" src="./page/${encodeURIComponent(n)}"></script>`,
              )
              .join("") +
            "</head><body><main><h1>Entries</h1></main></body></html>",
        });

        const { bundle, map } = yield* exportRuntime(
          pageDir,
          path.join(temp, "out.html"),
        );
        const srcs = parseSourceDocument(sourceTemplateOf(bundle.document))
          .externalScripts.filter((s) => !("data-lf-runtime" in s.attrs))
          .map((s) => s.attrs["src"]);
        for (const name of names) {
          const mapped = map[`leaf:/page/${name}`];
          expect(mapped, name).toBeDefined();
          expect(srcs).toContain(mapped);
          expect(mapped! in bundle.resources).toBe(true);
        }
        expect(map["leaf:/page/helper.mjs"]).toBeDefined();
      }),
    ));

  it("exports with current layer widgets, shares runtime vendor modules, keeps distinct offline identities, and closes script-only refs", () =>
    runTemp((temp, fs, path) =>
      Effect.gen(function* () {
        const pkgDir = path.join(temp, "custom-pkg");
        const same = "export const key = Symbol('k');\n";
        yield* writeTree(pkgDir, {
          "registry.json": JSON.stringify({
            "lf-container": decl(),
            "lf-local": decl(),
          }),
          "widgets/lf-container.js":
            'import * as eui from "/vendor/effect-ui.js";\nimport { offer } from "/runtime/widget-api.js";\nexport const Share = { eui, offer };\n',
          "widgets/lf-local.js": same,
        });

        const pageDir = path.join(temp, "page");
        yield* initWithPkg(pageDir, pkgDir);
        yield* writeTree(pageDir, {
          "page/a.js": same,
          "page/b.js": same,
          "page/entry.js": 'import "./a.js";\nimport "./b.js";\n',
          "index.html":
            '<!doctype html><html><head><title>Closure</title><script type="module" src="page/entry.js"></script>' +
            '<script type="module" src="/widgets/lf-container.js"></script><script type="module" src="/runtime/lib/text-width.js"></script>' +
            '</head><body><main><lf-local id="l1">Note</lf-local></main></body></html>',
        });
        expect((yield* activateSource(pageDir)).created).toBe(true);
        const r1 = (yield* loadRevision(pageDir, 1)).artifact;
        expect(r1.resources.has("/runtime/lib/text-width.js")).toBe(false);
        expect(r1.resources.has("/widgets/lf-container.js")).toBe(false);

        const { bundle, map } = yield* exportRuntime(
          pageDir,
          path.join(temp, "e1.html"),
        );
        expect(map["leaf:/page/a.js"]).not.toBe(map["leaf:/page/b.js"]);
        expect(map["leaf:/page/a.js"]).not.toBe(map["leaf:/widgets/lf-local.js"]);
        for (const k of [
          "leaf:/widgets/lf-container.js",
          "leaf:/runtime/widget-api.js",
          "leaf:/runtime/lib/text-width.js",
        ]) {
          expect(map[k], k).toBeDefined();
        }
        expect(bundle.resources[map["leaf:/widgets/lf-container.js"]!]?.text).toContain(
          '"leaf:/vendor/effect-ui.js"',
        );

        yield* fs.remove(
          path.join(pageDir, "package-copies", "custom-pkg", "widgets", "lf-local.js"),
        );
        expect((yield* activateSource(pageDir)).created).toBe(false);
        expect(
          (yield* exportRuntime(pageDir, path.join(temp, "e2.html"))).map[
            "leaf:/widgets/lf-local.js"
          ],
        ).toBeUndefined();
      }),
    ));

  it("allows page widgets to import layer widgets & page aliases, skips missing widgets, and refuses private runtime imports", () =>
    runTemp((temp, _fs, path) =>
      Effect.gen(function* () {
        const privDir = path.join(temp, "priv");
        const vocab: ComposedRegistry = {
          ...EMPTY_COMPOSED_REGISTRY,
          "lf-child": {},
          $modules: { "lf-child": "page/widgets/lf-child.js" },
        };
        for (const spec of ["/leaf.js", "/runtime/events.js", "/widgets/../leaf.js"]) {
          yield* writeTree(privDir, {
            "page/widgets/lf-child.js": `import "${spec}";\nexport default {};\n`,
          });
          const err = yield* capture(
            privDir,
            "<main><lf-child></lf-child></main>",
            vocab,
          ).pipe(Effect.flip);
          expect(
            err instanceof RefusedError &&
              err.findings?.some((f) => f.code === "module-outside-page"),
          ).toBe(true);
        }

        const pkgDir = path.join(temp, "layer-pkg");
        yield* writeTree(pkgDir, {
          "registry.json": JSON.stringify({ "lf-layer-box": decl() }),
          "widgets/lf-layer-box.js": "export const Share = { key: 1 };\n",
        });
        const pageDir = path.join(temp, "page");
        yield* initWithPkg(pageDir, pkgDir);
        const childSrc =
          'import { Share } from "/widgets/lf-layer-box.js";\nimport { PageShare } from "/widgets/lf-page-box.js";\n' +
          'import "/widgets/lf-missing.js";\nexport default { Share, PageShare };\n';
        yield* writeTree(pageDir, {
          "page/registry.json": JSON.stringify({
            "lf-page-box": decl(),
            "lf-head-box": decl(),
            "lf-child": decl("empty"),
          }),
          "page/widgets/lf-page-box.js": "export const PageShare = { key: 2 };\n",
          "page/widgets/lf-head-box.js": "export const HeadShare = { key: 3 };\n",
          "page/widgets/lf-child.js": childSrc,
          "page/ignored.js": "export const ignored = true;\n",
          "index.html":
            '<!doctype html><html><head><title>A</title><script type="module" src="/widgets/lf-head-box.js"></script>' +
            '<script type="text/plain">import "./page/ignored.js";</script></head>' +
            '<body><main><lf-child id="c1"></lf-child></main></body></html>',
        });

        expect(
          deliverText(
            childSrc,
            "application/javascript",
            "/page/widgets/lf-child.js",
            deliveryAddress("", "/revisions/r1-layer"),
          ),
        ).toContain('"/revisions/r1-layer/widgets/lf-layer-box.js"');

        const { bundle, map } = yield* exportRuntime(
          pageDir,
          path.join(temp, "aliases.html"),
        );
        expect(map["leaf:/widgets/lf-layer-box.js"]).toBeDefined();
        expect(map["leaf:/widgets/lf-page-box.js"]).toBe(
          map["leaf:/page/widgets/lf-page-box.js"],
        );
        expect(map["leaf:/widgets/lf-head-box.js"]).toBeDefined();
        expect(map["leaf:/widgets/lf-head-box.js"]).toBe(
          map["leaf:/page/widgets/lf-head-box.js"],
        );
        expect(map["leaf:/widgets/lf-missing.js"]).toBeUndefined();
        expect(map["leaf:/page/ignored.js"]).toBeUndefined();
        expect(
          bundle.resources[map["leaf:/page/widgets/lf-child.js"]!]?.text,
        ).toContain('"leaf:/widgets/lf-layer-box.js"');
      }),
    ));
});

describe("document resource collection, deep graphs, and CSS/HTML delivery", () => {
  it("normalizes document/media refs, refuses escaping/missing refs, preserves external & /icon.svg, and ignores non-resource attrs", () =>
    runTemp((dir, fs, path) =>
      Effect.gen(function* () {
        const IMAGE = "abcdef0123456789.svg";
        for (const markup of [
          '<p title="https:">Hi</p>',
          '<p title="https:/">Hi</p>',
          '<p title="https:#x">Hi</p>',
          '<p title="mailto:hello@example.com">Hi</p>',
          '<div data="page/notes.txt">Hi</div>',
          '<a href="mailto:hello@example.com">Hi</a>',
          '<a href="#page/notes.txt">Hi</a>',
          '<a href="/versions/v1.html">Hi</a>',
          '<a href="https://example.com/page/notes.txt">Hi</a>',
          '<iframe src="about:blank"></iframe>',
        ]) {
          const d = parseSourceDocument(markup);
          expect(d.authoring.mediaRefs.size + d.resourceRefs.size).toBe(0);
        }
        expect(
          parseSourceDocument(
            '<a href=" /media/im%61ge.svg?download=1 ">Image</a><lf-compare before="media/image.svg">',
          ).authoring.mediaRefs,
        ).toEqual(new Set(["/media/image.svg"]));

        yield* writeTree(dir, {
          [`page/${IMAGE}`]: '<svg xmlns="http://www.w3.org/2000/svg"/>',
          [`media/${IMAGE}`]: '<svg xmlns="http://www.w3.org/2000/svg"/>',
        });
        const addr = deliveryAddress("/root", "/revision");
        for (const prefix of ["page", "media"] as const) {
          for (const ref of [
            ` ${prefix}/${IMAGE} `,
            `${prefix}\\${IMAGE}`,
            `${prefix}/%61bcdef0123456789.svg`,
          ]) {
            const html = `<!doctype html><html><head><title>T</title></head><body><main><img src="${ref}"></main></body></html>`;
            expect(
              (yield* capture(dir, html)).resources.has(`/${prefix}/${IMAGE}`),
            ).toBe(true);
            expect(compose(html, { address: addr })).toContain(
              prefix === "media" ? `/root/media/${IMAGE}` : `/revision/page/${IMAGE}`,
            );
          }
        }
        for (const bad of [
          '<img src="/page/%00.svg">',
          '<img src="/page/../secret.svg">',
          '<img src="/page/%2e%2e/secret.svg">',
        ]) {
          expect(yield* capture(dir, bad).pipe(Effect.flip)).toBeInstanceOf(
            RefusedError,
          );
        }
        for (const missing of [
          '<svg><image href="/page/missing.svg"></image></svg>',
          '<a href="page/missing.svg">Draw</a>',
        ]) {
          const err = yield* capture(
            dir,
            PAGE.replace("</main>", `${missing}</main>`),
          ).pipe(Effect.flip);
          expect(err instanceof RefusedError ? err.findings : []).toMatchObject([
            { code: "dependency-unreadable", values: { file: "/page/missing.svg" } },
          ]);
        }

        const cleanDir = path.join(dir, "clean");
        yield* fs.makeDirectory(cleanDir, { recursive: true });
        const rt = yield* ServingRuntime;
        for (const ref of [
          "https://leaf.invalid/page/image.svg",
          "\\\\leaf.invalid\\page\\image.svg",
          "/icon.svg",
        ]) {
          const art = yield* capture(cleanDir, `<img src="${ref}">`);
          expect(art.resources.size).toBe(0);
          expect((yield* rt.executing(art, cleanDir)).resources.has("/icon.svg")).toBe(
            true,
          );
        }
      }),
    ));

  it("walks 1200-deep cyclic JS/CSS capture once and exports cyclic CSS @import preserving layers, supports, namespaces, and fragments", () =>
    runTemp((temp, fs, path) =>
      Effect.gen(function* () {
        const deepDir = path.join(temp, "deep");
        const depth = 1200;
        const files: Record<string, string> = {
          "page/shared.js": "export const shared = true;",
          "page/first.css": '@import "./second.css";',
          "page/second.css": '@import "./first.css";',
        };
        for (let i = 0; i < depth; i++)
          files[`page/${i}.js`] =
            `import "./${(i + 1) % depth}.js"; import "./shared.js";`;
        yield* writeTree(deepDir, files);
        const reads: Array<string> = [];
        const countingFs = Layer.succeed(
          FileSystem.FileSystem,
          FileSystem.make({ ...fs, readFile: (p) => (reads.push(p), fs.readFile(p)) }),
        );
        const art = yield* capture(
          deepDir,
          PAGE.replace(
            "</head>",
            '<script type="module" src="/page/0.js"></script><link rel="stylesheet" href="/page/first.css"></head>',
          ),
        ).pipe(Effect.provide(countingFs));
        expect(reads.length).toBe(depth + 3);
        expect(new Set(reads).size).toBe(depth + 3);
        expect(art.resources.size).toBe(depth + 3);

        const cssPage = path.join(temp, "css-cycle");
        yield* initWithPkg(cssPage);
        yield* writeTree(cssPage, {
          ...Object.fromEntries(
            [0, 1, 2].map((i) => [
              `page/${i}.css`,
              `@import "./${(i + 1) % 3}.css" layer(order) supports(display: grid) screen;\n` +
                `@namespace svg "http://www.w3.org/2000/svg";\n.sheet-${i} { color: red; background-image: url('./badge.svg#mark'); }\n`,
            ]),
          ),
          "page/badge.svg": "<svg/>",
          "index.html": PAGE.replace(
            "</head>",
            '<link rel="stylesheet" href="/page/0.css"></head>',
          ),
        });
        const { html: exportedHtml, bundle } = yield* exportRuntime(
          cssPage,
          path.join(temp, "css-cycle.html"),
        );
        let bundleCss = parseSourceDocument(bundle.document).styleBlocks.find((b) =>
          b.css.includes(".sheet-0"),
        )!.css;
        let fallbackCss = parseSourceDocument(exportedHtml).styleBlocks.find((b) =>
          b.css.includes(".sheet-0"),
        )!.css;
        for (let i = 0; i < 3; i++) {
          for (const css of [bundleCss, fallbackCss]) {
            expect(css).toContain(`.sheet-${i}`);
            expect(css).toContain("layer(order) supports(display: grid) screen;");
            expect(css).toContain('@namespace svg "http://www.w3.org/2000/svg";');
          }
          expect(bundleCss).toContain("#mark");
          expect(fallbackCss).not.toContain("background-image");
          bundleCss =
            bundle.resources[/@import\s+"([^"]+)"/.exec(bundleCss)![1]!]?.text ?? "";
          const b64 = Base64.decode(
            /@import\s+"data:text\/css;base64,([^"]*)"/.exec(fallbackCss)![1]!,
          );
          fallbackCss = b64._tag === "Success" ? dec.decode(b64.success) : "ERR";
        }
        expect(bundleCss).toBe("");
        expect(fallbackCss).toBe("");
      }),
    ));

  it("rewrites exact HTML spans (CRLF), case-insensitive rel=StyleSheet, CORS trailing slash, and CSS escapes/unavailable/single-parse/layer sheets", () =>
    runTemp((temp, _fs, path) =>
      Effect.gen(function* () {
        const src = `<!doctype html><html><head><title>🍂 route ./page/app.js</title>
<script type="module" src=./page/app.js></script>
<script type="module">
const prose = 'import "./page/unused.js"';
const api = "/api/state";
import "./page/inline.js";
const lazy = () => import('/page/later.js');
</script>
<link rel=stylesheet href="page/style.css">
<style>main { background: url(./page/background.svg#leaf) }</style>
</head><body><main>
<p title="./page/app.js">A literal /page/app.js and &amp; spelling.</p>
<img src="./page/café.svg#leaf" alt='🍂 /page/café.svg'>
<img srcset="./page/café.svg 1x, /page/poster.png 2x" alt="Responsive leaf">
<video poster="/page/poster.png"></video>
<svg><image href="/page/café.svg#leaf"></image><filter><feImage href="/page/poster.png"></feImage></filter></svg>
<img src="data:image/svg+xml;base64,PHN2Zy8+" alt="Embedded">
<div style="background: url(&quot;./page/inline.svg&quot;); color: red">Text</div>
</main></body></html>`.replaceAll("\n", "\r\n");

        const delivered = compose(src, { address: ADDRESS, runtime: "" });
        const headDoc = parseSourceDocument(delivered);
        const bodyDoc = parseSourceDocument(bodyOf(delivered));
        const scriptsDoc = parseSourceDocument(sourceTemplateOf(delivered));
        expect(scriptsDoc.externalScripts[0]!.attrs["src"]).toBe(`${ROOT}/page/app.js`);
        const authLink = headDoc.links.find(
          (l) => l.attrs["rel"] === "stylesheet" && !("data-lf-runtime" in l.attrs),
        );
        expect(authLink?.attrs["href"]).toBe(`${ROOT}/page/style.css`);
        expect(delivered).toContain(`import "${ROOT}/page/inline.js";`);
        expect(delivered).toContain(`import("${ROOT}/page/later.js")`);

        const imgs = byTag(bodyDoc, "img");
        expect(elementAttrs(imgs[0]!)["src"]).toBe(`${ROOT}/page/caf%C3%A9.svg#leaf`);
        expect(elementAttrs(imgs[1]!)["srcset"]).toBe(
          `${ROOT}/page/caf%C3%A9.svg 1x, ${ROOT}/page/poster.png 2x`,
        );
        expect(elementAttrs(byTag(bodyDoc, "video")[0]!)["poster"]).toBe(
          `${ROOT}/page/poster.png`,
        );
        expect(elementAttrs(byTag(bodyDoc, "image")[0]!)["href"]).toBe(
          `${ROOT}/page/caf%C3%A9.svg#leaf`,
        );
        expect(elementAttrs(byTag(bodyDoc, "feImage")[0]!)["href"]).toBe(
          `${ROOT}/page/poster.png`,
        );
        expect(
          headDoc.styleBlocks.some((s) =>
            s.css.includes(`${ROOT}/page/background.svg#leaf`),
          ),
        ).toBe(true);
        expect(bodyDoc.inlineStyles[0]!.style).toContain(`${ROOT}/page/inline.svg`);
        for (const kept of [
          "<title>🍂 route ./page/app.js</title>",
          "const prose = 'import \"./page/unused.js\"';",
          'const api = "/api/state";',
          '<p title="./page/app.js">A literal /page/app.js and &amp; spelling.</p>',
          'alt="🍂 /page/café.svg"',
          '<img src="data:image/svg+xml;base64,PHN2Zy8+" alt="Embedded">',
        ]) {
          expect(delivered).toContain(kept);
        }

        // Case-insensitive rel=StyleSheet & CORS unquoted trailing slash (`title=a/`).
        const ciHtml =
          '<!doctype html><html><head><link rel="StyleSheet" media="screen" href="/page/style.css">' +
          '<link rel=stylesheet href="/theme.css" title=a/></head><body><main></main></body></html>';
        const ciLinks = parseSourceDocument(compose(ciHtml)).links;
        expect(ciLinks.find((l) => l.attrs["media"] === "screen")?.attrs["href"]).toBe(
          `${ROOT}/page/style.css`,
        );
        expect(
          ciLinks.find((l) => l.attrs["title"] !== undefined)?.attrs["title"],
        ).toBe("a/");
        expect(
          compose(ciHtml, {
            address: ADDRESS,
            inlineStylesheet: (p) =>
              p === "/page/style.css" ? "main { color: green; }" : undefined,
          }),
        ).toContain('<style media="screen">main { color: green; }</style>');

        const complexCss = `/* url(../not-an-asset.png) */
@import "./theme.css" layer(palette);
@import url('../shared.css') screen;
@media screen { .leaf {
  background-image: url(../images/leaf.svg#shape); mask-image: url("/page/mask.svg#mask");
  cursor: url(../images/a%23b.svg), auto; border-image-source: url("../images/\\6c eaf.svg#escaped");
  filter: url(#local); content: "url(../not-an-asset.png)"; --embedded: url("data:image/svg+xml;base64,PHN2Zy8+");
  background-image: image-set(url(../images/1x.png) 1x, "../images/2x.png" 2x);
} }`;
        const rebased = deliverText(complexCss, "text/css", "/page/styles/main.css");
        for (const part of [
          `@import "${ROOT}/page/styles/theme.css" layer(palette);`,
          `url("${ROOT}/page/shared.css") screen;`,
          `url("${ROOT}/page/images/leaf.svg#shape")`,
          `url("${ROOT}/page/mask.svg#mask")`,
          `url("${ROOT}/page/images/a%23b.svg")`,
          `url("${ROOT}/page/images/leaf.svg#escaped")`,
          "filter: url(#local)",
          'content: "url(../not-an-asset.png)";',
          'url("data:image/svg+xml;base64,PHN2Zy8+")',
          `image-set(url("${ROOT}/page/images/1x.png") 1x, "${ROOT}/page/images/2x.png" 2x)`,
          "/* url(../not-an-asset.png) */",
        ]) {
          expect(rebased).toContain(part);
        }
        expect(analyzeCss(rebased, "/page/styles/main.css").syntaxErrors).toEqual([]);

        for (const sheet of [
          "p { background: u\\72l(img.png) }",
          "p { background: image\\-set('img.png' 1x) }",
          "@\\69mport 'img.png.css';",
          "p { background: url(' img.png') }",
          "p { background: url('img.png' cross-origin(anonymous)) }",
        ]) {
          const asked: Array<string> = [];
          expect(
            rebaseCss(sheet, "/page/style.css", (u) => (asked.push(u), "/v1/a.png")),
          ).toContain("/v1/a.png");
          expect(["/page/img.png", "/page/img.png.css"]).toContain(asked[0]);
        }
        for (const sheet of [
          "@supports (background: url(x.png)) { main { color: red } }",
          "@layer foo(x) { main { mask: url(x.png); color: red } }",
        ]) {
          expect(analyzeCss(sheet, "s.css").references).toEqual(["x.png"]);
          expect(rebaseCss(sheet, "/page/s.css", () => undefined)).toContain(
            "color: red",
          );
        }
        const besideBroken = rebaseCss(
          'main { broken; background: url("x.png"); color: red }',
          "/page/s.css",
          () => undefined,
        );
        expect(besideBroken).toContain("color: red");
        expect(besideBroken).not.toContain("x.png");

        // Single-parse caching across repeated delivery keeps comments.
        const cached = res(
          "/* keep-9317 */ main { background: url(./a-9317.png); }",
          "text/css",
        );
        const spy = vi.spyOn(cssModule, "extractCssUrlSpans");
        try {
          for (const n of ["one", "two"]) {
            expect(
              dec.decode(
                deliverResource(cached, "/page/s.css", () => `/${n}.png`).data,
              ),
            ).toBe(`/* keep-9317 */ main { background: url("/${n}.png"); }`);
          }
          expect(spy).toHaveBeenCalledTimes(1);
        } finally {
          spy.mockRestore();
        }

        // Layer sheet composition expands @import into /theme.css & /shadow.css and rebases URLs.
        yield* writeTree(temp, {
          "kernel/base.css": "html { color: blue; }",
          "pkg/defaults.css":
            '@import "./styles/part.css" layer(part);\n.a { background: url(/vendor/a.png) }',
          "pkg/styles/part.css":
            "@media print { .b { mask: image-set('/vendor/b.png' 1x, url(\"/vendor/c.png\") 2x) /* url(/vendor/no.png) */; content: 'url(/vendor/no.png)' } }",
        });
        const files = yield* composeLayerFiles([
          yield* readPackage(path.join(temp, "kernel")),
          yield* readPackage(path.join(temp, "pkg")),
        ]);
        for (const name of ["/theme.css", "/shadow.css"] as const) {
          const out = dec.decode(deliverResource(files.get(name)!, name, ADDRESS).data);
          for (const ch of ["a", "b", "c"])
            expect(out).toContain(`"${ROOT}/vendor/${ch}.png"`);
          expect(out).toContain("'url(/vendor/no.png)'");
        }
      }),
    ));

  it("reads one stylesheet URL set across capture and delivery, and shares unchanged revision files on disk", () =>
    runTemp((temp, fs, path) =>
      Effect.gen(function* () {
        const pageDir = path.join(temp, "parity");
        yield* initWithPkg(pageDir);
        yield* writeTree(pageDir, {
          "page/style.css":
            '@import "./base.css";\n@supports (display: grid) { @import "./ignored.css"; @import url(./ignored.css); }\n' +
            'main { background: image-set("./a.png" 1x, url(./b.png) 2x); }\n@font-face { src: url(/page/f.woff2) format("woff2"); }\n',
          "page/base.css": "",
          "page/a.png": "",
          "page/b.png": "",
          "page/f.woff2": "",
          "index.html": PAGE.replace(
            "</head>",
            '<link rel="stylesheet" href="page/style.css"></head>',
          ),
        });
        expect((yield* activateSource(pageDir)).created).toBe(true);
        const r1 = (yield* loadRevision(pageDir, 1)).artifact;
        const delivered = dec.decode(
          deliverResource(
            r1.resources.get("/page/style.css")!,
            "/page/style.css",
            ADDRESS,
          ).data,
        );
        for (const logical of [
          "/page/base.css",
          "/page/a.png",
          "/page/b.png",
          "/page/f.woff2",
        ]) {
          expect(r1.resources.has(logical)).toBe(true);
          expect(delivered).toContain(`"${ROOT}${logical}"`);
        }
        expect(delivered).toContain(
          '@import "./ignored.css"; @import url(./ignored.css);',
        );

        const shareDir = path.join(temp, "share");
        yield* initWithPkg(shareDir);
        const html = PAGE.replace(
          "</head>",
          '<link rel="stylesheet" href="page/base.css"><link rel="stylesheet" href="page/style.css"></head>',
        );
        yield* writeTree(shareDir, {
          "page/base.css": "main { margin: 0; }",
          "page/style.css": "main { color: red; }",
          "index.html": html,
        });
        expect((yield* activateSource(shareDir)).created).toBe(true);
        yield* writeTree(shareDir, {
          "page/style.css": "main { color: blue; }",
          "index.html": html.replace("Ship dark.", "Ship it dark."),
        });
        expect((yield* activateSource(shareDir)).created).toBe(true);

        const rev1 = (yield* loadRevision(shareDir, 1)).artifact;
        const rev2 = (yield* loadRevision(shareDir, 2)).artifact;
        expect(rev1.resources.get("/page/base.css")!.digest).toBe(
          rev2.resources.get("/page/base.css")!.digest,
        );
        expect(dec.decode(rev1.resources.get("/page/style.css")!.data)).toBe(
          "main { color: red; }",
        );
        expect(dec.decode(rev2.resources.get("/page/style.css")!.data)).toBe(
          "main { color: blue; }",
        );
        expect(
          (yield* fs.readDirectory(path.join(shareDir, REVISIONS_DIR))).filter((f) =>
            f.endsWith(".css"),
          ),
        ).toHaveLength(3);
      }),
    ));
});

describe("providers, media roots, shadow roots, entry resolution, and runtime composition", () => {
  it("rebases page-widget imports vs untouched layer/binary files, forwards widget alias exports, and resolves/overrides lazy providers", () =>
    runTemp((temp, fs, path) =>
      Effect.gen(function* () {
        const widgetSrc =
          'import { local } from "../helper.js";\nimport { offer } from "/runtime/widget-api.js";\nexport { value } from "./value.js";\nconst plain = "../helper.js";\n';
        expect(
          deliverText(widgetSrc, "application/javascript", "/page/widgets/lf-local.js"),
        ).toBe(
          widgetSrc
            .replace('from "../helper.js"', `from "${ROOT}/page/helper.js"`)
            .replace(
              'from "/runtime/widget-api.js"',
              `from "${ROOT}/runtime/widget-api.js"`,
            )
            .replace('from "./value.js"', `from "${ROOT}/page/widgets/value.js"`),
        );
        const png: ServingResource = {
          data: new Uint8Array([0, 255]),
          mime: "image/png",
        };
        const layerJs = res(
          'import { a } from "/runtime/a.js"; fetch("/api/state")',
          "application/javascript",
        );
        expect(deliverResource(png, "/page/image.png", ADDRESS)).toEqual(png);
        expect(deliverResource(layerJs, "/runtime/state.js", ADDRESS)).toEqual(layerJs);
        expect(
          deliverText(
            '.mark { mask: url("/icon.svg") }',
            "text/css",
            "/runtime/chrome.css",
          ),
        ).toBe(`.mark { mask: url("${ROOT}/icon.svg") }`);

        const rt = yield* ServingRuntime;
        const root = yield* pluginRoot();
        const provider = "/vendor/floating-ui.esm.js";
        const posMod = `export const position = () => import("${provider}");`;

        const pageDir = path.join(temp, "lazy");
        yield* initWithPkg(pageDir);
        yield* writeTree(pageDir, {
          "page/position.js": posMod,
          "page/widgets/lf-options.js": "export default function Widget() {}\n",
          "index.html": PAGE.replace(
            "</head>",
            '<script type="module" src="/page/position.js"></script></head>',
          ),
        });
        expect((yield* activateSource(pageDir)).error).toBeNull();
        const art = (yield* loadRevision(pageDir, 1)).artifact;
        expect(art.resources.has(provider)).toBe(false);
        const exec = yield* rt.executing(art, pageDir);
        expect(exec.resources.get(provider)!.data).toEqual(
          yield* fs.readFile(path.join(root, "browser", provider.slice(1))),
        );
        expect(
          dec.decode(
            deliverResource(
              art.resources.get("/page/position.js")!,
              "/page/position.js",
              ADDRESS,
            ).data,
          ),
        ).toBe(posMod.replace(provider, ROOT + provider));
        const aliasText = dec.decode(
          deliveredResource(exec, "/widgets/lf-options.js", ADDRESS)!.data,
        );
        expect(aliasText).toContain(
          `export * from "${ROOT}/page/widgets/lf-options.js";`,
        );
        expect(aliasText).toContain(
          `export { default } from "${ROOT}/page/widgets/lf-options.js";`,
        );

        const pkgDir = path.join(temp, "positioning");
        const own = enc.encode("export const computePosition = () => 'package own';");
        yield* writeTree(pkgDir, { [provider.slice(1)]: own });
        const overridePage = path.join(temp, "override");
        yield* initWithPkg(overridePage, pkgDir);
        yield* writeTree(overridePage, { "index.html": PAGE });
        expect((yield* activateSource(overridePage)).error).toBeNull();
        const overrideArt = (yield* loadRevision(overridePage, 1)).artifact;
        expect(overrideArt.resources.has(provider)).toBe(false);
        expect(
          new Uint8Array(
            (yield* rt.executing(overrideArt, overridePage)).resources.get(provider)!
              .data,
          ),
        ).toEqual(own);
      }),
    ));

  it("addresses media at page root across all 7 forms, opens closed shadow roots, and resolves every entry across public roots", () =>
    runTemp((temp, _fs, path) =>
      Effect.gen(function* () {
        const media = "/media/0123456789abcdef.png";
        yield* writeTree(temp, {
          "media/0123456789abcdef.png": new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
        });

        const mediaHtml = PAGE.replace(
          "</head>",
          `<style>main { background: url(${media}) }</style></head>`,
        ).replace(
          "</main>",
          `<p><a href="${media}">Shot</a> is at ${media}.</p><img src="${media}" alt="Shot">` +
            `<div style="background: url(${media})"></div><lf-shot before="${media}" after="${media}"></lf-shot>` +
            `<div><template shadowrootmode="open"><img src="${media}" alt="Shot"></template></div></main>`,
        );
        expect((yield* capture(temp, mediaHtml)).resources.has(media)).toBe(true);
        const deliveredMedia = compose(mediaHtml);
        expect(deliveredMedia.split(PAGE_ROOT + media).length - 1).toBe(7);
        expect(
          deliveredMedia.replaceAll(PAGE_ROOT + media, "").split(media).length - 1,
        ).toBe(1);

        const shadowOut = compose(
          PAGE.replace(
            "</main>",
            `<div id="porch"><template shadowrootmode="closed"><img src="${media}" alt="Shot"></template></div>` +
              '<div><template shadowrootmode="ajar"></template></div></main>',
          ),
        );
        expect(shadowOut).toContain('<template shadowrootmode="open">');
        expect(shadowOut).toContain(`src="${PAGE_ROOT}${media}"`);
        expect(shadowOut).toContain('<template shadowrootmode="ajar">');

        const entryDir = path.join(temp, "entries");
        yield* writeTree(entryDir, {
          "page/font.woff2": "wOF2",
          "page/app.js": 'import "./helper.js";',
          "page/helper.js": 'document.body.dataset.helper = "ready";',
          "page/style.css": 'main { background-image: url("./image.svg"); }',
          "page/image.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>',
          "page/image-2.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>',
          "page/notes.txt": "Notes",
        });
        const opened: Readonly<Record<string, string>> = {
          a: "href",
          area: "href",
          iframe: "src",
          object: "data",
          form: "action",
          button: "formaction",
        };
        const entryHtml = PAGE.replace(
          "</head>",
          '<link rel="preload" href="/page/font.woff2" as="font" crossorigin>' +
            '<link rel="modulepreload" href="/page/helper.js"><link rel="icon" href="page/image.svg">' +
            '<script type="module" src="./page/app.js"></script><link rel="stylesheet" href="page/style.css"></head>',
        ).replace(
          "</main>",
          '<svg><image href="./page/image.svg"></image></svg>' +
            '<img srcset="./page/image.svg 1x, ./page/image-2.svg 2x" alt="Leaf">' +
            Object.entries(opened)
              .map(
                ([tag, attr]) =>
                  `<${tag} class="opens" ${attr}="page/notes.txt?raw=1#last">${tag === "area" ? "" : `</${tag}>`}`,
              )
              .join("") +
            "</main>",
        );
        const entryArt = yield* capture(entryDir, entryHtml);
        const composed = compose(entryHtml, { address: ADDRESS, runtime: "" });
        const headParsed = parseSourceDocument(composed);
        const ssrOnly = bodyOf(composed).replace(
          /<template id="lf-source">[\s\S]*<\/template>/,
          "",
        );
        const bodyParsed = parseSourceDocument(ssrOnly);
        const scriptsParsed = parseSourceDocument(sourceTemplateOf(composed));
        const openEls = findEls(
          bodyParsed.tree.childNodes,
          (e) => elementAttrs(e)["class"] === "opens",
        );
        expect(openEls).toHaveLength(6);
        const entries = [
          scriptsParsed.externalScripts[0]!.attrs["src"]!,
          ...headParsed.links
            .filter((l) => !("data-lf-runtime" in l.attrs))
            .map((l) => l.attrs["href"]!),
          elementAttrs(byTag(bodyParsed, "image")[0]!)["href"]!,
          ...elementAttrs(byTag(bodyParsed, "img")[0]!)
            ["srcset"]!.split(",")
            .map((c) => c.trim().split(/\s+/)[0]!),
          ...openEls.map((e) => elementAttrs(e)[opened[e.tagName]!]!),
        ];
        for (const base of ["/p/user/", "/p/user/versions/v1.html", `${ROOT}.html`]) {
          for (const entry of entries) {
            const reqPath = new URL(entry, `https://leaf.example${base}`).pathname;
            expect(reqPath.startsWith(`${ROOT}/`), `${base} -> ${entry}`).toBe(true);
            const logical = reqPath.slice(ROOT.length);
            expect(entryArt.resources.has(logical), logical).toBe(true);
            expect(
              deliverResource(entryArt.resources.get(logical)!, logical, ADDRESS),
            ).toBeDefined();
          }
        }
      }),
    ));

  it("enforces reload-digest boundaries, cross-Leaf digest parity, jsonScript escaping, host marks, source template wrapping, and plain-text <pre> rewrites", () =>
    runTemp((dir) =>
      Effect.gen(function* () {
        const hostile = "</script><!--<script>alert(1)</script>";
        const serialized = jsonScript({ said: hostile });
        expect(serialized).not.toContain("<");
        expect((JSON.parse(serialized) as { said: string }).said).toBe(hostile);

        const rtDelivery: Delivery = {
          address: ADDRESS,
          importMap: { imports: { "/runtime/": `${ROOT}/runtime/` } },
          runtime: "<script data-lf-runtime></script>",
          pageRoot: PAGE_ROOT,
        };

        for (const explicitHtml of [true, false]) {
          const base =
            '<!doctype html><html lang="en"><head><title>T</title></head><body><main><script type="module">window.ran = 1;</script><p>Text.</p></main></body></html>';
          const out = compose(
            explicitHtml
              ? base
              : base.replace('<html lang="en">', "").replace("</html>", ""),
            {
              address: ADDRESS,
              importMap: rtDelivery.importMap!,
              pageRoot: PAGE_ROOT,
              htmlAttributes: { "data-lf-contained": "", inert: "" },
            },
          );
          expect(out.startsWith("<!doctype html>")).toBe(true);
          const attrs = elementAttrs(byTag(parseSourceDocument(out), "html")[0]!);
          expect("data-lf-contained" in attrs).toBe(true);
          expect("inert" in attrs).toBe(true);
          expect(out).toContain("<p>Text.</p>");
        }

        const rtSrc =
          '<!doctype html><html><head><script>window.early = 1</script><script type="module">import "/page/a.js"</script>' +
          '<script nomodule src="/page/old.js"></script>' +
          '<script type="application/json" id="cfg">{"a":1}</script><title>Demo</title></head>' +
          '<body class="custom"><main class="layout-column"><p>Hello</p><lf-board id="b"></lf-board><template><script>inside()</script></template></main></body></html>';
        const rtOut = compose(rtSrc, rtDelivery, {
          resources: RT_STUBS,
          registry: { "lf-board": { space: "wide" } },
        });
        const rtDoc = parseSourceDocument(rtOut);
        const headEl = byTag(rtDoc, "head")[0]!;
        const bodyEl = byTag(rtDoc, "body")[0]!;
        expect(elementAttrs(byTag(rtDoc, "html")[0]!)["data-lf-layout"]).toBe("column");
        expect(elementAttrs(bodyEl)["class"]).toBe("custom");
        expect(rtOut).toContain('data-lf-space="wide"');
        const viewport = findEls(
          headEl.childNodes,
          (e) => e.tagName === "meta" && elementAttrs(e)["name"] === "viewport",
        );
        expect(viewport.some((m) => "data-lf-runtime" in elementAttrs(m))).toBe(true);
        const headScripts = findEls(headEl.childNodes, (e) => e.tagName === "script");
        expect(headScripts.some((s) => "nomodule" in elementAttrs(s))).toBe(true);
        expect(headScripts.some((s) => elementAttrs(s)["id"] === "cfg")).toBe(true);
        expect(
          headScripts.some((s) => textOf(s.childNodes).includes("window.early")),
        ).toBe(false);
        expect(bodyEl.childNodes.filter(isHtmlElement).map((e) => e.tagName)).toEqual([
          "main",
          "template",
        ]);
        expect(rtOut).toContain('<template id="lf-source">');
        expect(rtOut).not.toContain('<template id="lf-scripts">');
        expect(rtOut).toContain("data-lf-eui-state");
        const tmpl = sourceTemplateOf(rtOut);
        expect(tmpl).toContain(
          `<script type="module">import "${ROOT}/page/a.js"</script>`,
        );
        expect(tmpl).toContain("<script>window.early = 1</script>");
        expect(tmpl.indexOf("window.early = 1")).toBeLessThan(
          tmpl.indexOf(`import "${ROOT}/page/a.js"`),
        );
        expect(bodyOf(rtOut)).toContain(
          "<template><script>inside()</script></template>",
        );

        // Runtime document fetches (`skipSsr: true`) omit the SSR body and
        // `data-lf-eui-state` while keeping `<template id="lf-source">`.
        const fetchOut = compose(
          rtSrc,
          { ...rtDelivery, skipSsr: true },
          { resources: RT_STUBS, registry: { "lf-board": { space: "wide" } } },
        );
        const fetchBody = parseSourceDocument(fetchOut)
          .tree.childNodes.flatMap((n) => (isHtmlElement(n) ? n.childNodes : []))
          .find((n) => isHtmlElement(n) && n.tagName === "body");
        expect(fetchBody && isHtmlElement(fetchBody)).toBe(true);
        expect(
          fetchBody && isHtmlElement(fetchBody)
            ? fetchBody.childNodes.filter(isHtmlElement).map((e) => e.tagName)
            : [],
        ).toEqual(["template"]);
        expect(fetchOut).not.toContain("data-lf-eui-state");
        expect(sourceTemplateOf(fetchOut)).toBe(tmpl);

        const plainSrc =
          "<!doctype html><html><head><title>D</title></head><body><main>" +
          '<lf-code id="c"><script type="text/plain">\n\nif a < b & c > d:\n    pass</script></lf-code>' +
          '<lf-draft id="d"><script type="text/plain">\n**Readable** fallback</script></lf-draft>' +
          "<script>window.ran = true</script></main></body></html>";
        const plainReg: ComposedRegistry = {
          ...EMPTY_COMPOSED_REGISTRY,
          "lf-code": { content: "data" },
          "lf-draft": { content: "markdown" },
        };
        for (const variant of ["fallback", "unavailable", "runtime"] as const) {
          const out = compose(
            plainSrc,
            variant === "runtime"
              ? rtDelivery
              : { address: variant === "fallback" ? ADDRESS : () => undefined },
            {
              resources: variant === "runtime" ? RT_STUBS : new Map(),
              registry: plainReg,
            },
          );
          const parsed = parseSourceDocument(variant === "runtime" ? bodyOf(out) : out);
          const codeEl = byTag(parsed, "lf-code")[0]!;
          const draftEl = byTag(parsed, "lf-draft")[0]!;
          expect(findEls(codeEl.childNodes, (e) => e.tagName === "script")).toEqual([]);
          expect(findEls(draftEl.childNodes, (e) => e.tagName === "script")).toEqual(
            [],
          );
          expect(
            textOf(
              findEls(codeEl.childNodes, (e) => e.tagName === "pre")[0]!.childNodes,
            ),
          ).toBe("\nif a < b & c > d:\n    pass");
          if (variant === "runtime") {
            const mdBody = findEls(
              draftEl.childNodes,
              (e) =>
                e.tagName === "div" && elementAttrs(e)["class"] === "lf-markdown-body",
            )[0]!;
            expect(elementAttrs(mdBody)["data-lf-source-words"]).toBe(
              "**Readable** fallback",
            );
            expect(textOf(mdBody.childNodes)).toBe("Readable fallback\n");
          } else {
            expect(
              textOf(
                findEls(draftEl.childNodes, (e) => e.tagName === "pre")[0]!.childNodes,
              ),
            ).toBe("**Readable** fallback");
          }
        }

        const cap = (markup: string, reg: ComposedRegistry = EMPTY_COMPOSED_REGISTRY) =>
          Effect.map(capture(dir, markup, reg), (art) => ({
            digest: art.digest,
            exec: reloadDigest(parseSourceDocument(markup), art),
          }));

        const script =
          "<script>window.executions = (window.executions || 0) + 1;</script>";
        const base =
          "<html><head></head><body><header></header><main></main></body></html>";
        const inMain = yield* cap(base.replace("</main>", `${script}</main>`));
        const inHeader = yield* cap(base.replace("</header>", `${script}</header>`));
        const inBody = yield* cap(base.replace("</body>", `${script}</body>`));
        const inHead = yield* cap(base.replace("</head>", `${script}</head>`));
        expect(inMain.digest).not.toBe(inHeader.digest);
        expect(inMain.exec).toBe(inBody.exec);
        expect(inHeader.exec).toBe(inBody.exec);
        expect(inHead.exec).not.toBe(inBody.exec);

        const wrap = (b: string) =>
          `<!doctype html><html><head><title>L</title></head><body><main>${b}</main></body></html>`;
        const wPre = yield* cap(
          wrap('<lf-code id="c"><pre>\nx &lt; 1\n</pre></lf-code>'),
          plainReg,
        );
        const wS1 = yield* cap(
          wrap(
            '<lf-code id="c"><script type="text/plain">\nx < 1\n</script></lf-code>',
          ),
          plainReg,
        );
        const wS2 = yield* cap(
          wrap(
            '<lf-code id="c"><script type="text/plain">\nx < 2\n</script></lf-code>',
          ),
          plainReg,
        );
        const wJson = yield* cap(
          wrap(
            '<lf-code id="c"><script type="text/plain">\nx < 2\n</script></lf-code><script type="application/json">{"boot":1}</script>',
          ),
          plainReg,
        );
        expect(wPre.exec).toBe(wS2.exec);
        expect(wS1.exec).toBe(wS2.exec);
        expect(wJson.exec).not.toBe(wS2.exec);

        const serving = yield* cap(PAGE, {
          ...EMPTY_COMPOSED_REGISTRY,
          $layer: { packages: [], identity: "serving" },
          "lf-note": { description: "A." },
        });
        const newer = yield* cap(PAGE, {
          ...EMPTY_COMPOSED_REGISTRY,
          $layer: { packages: [], identity: "newer" },
          "lf-note": { description: "B." },
        });
        expect(newer.digest).toBe(serving.digest);
        yield* writeTree(dir, { "page/registry.json": '{"lf-note": {}}' });
        const withPageReg = yield* cap(PAGE, {
          ...EMPTY_COMPOSED_REGISTRY,
          $layer: { packages: [], identity: "serving" },
          "lf-note": { description: "A." },
        });
        expect(withPageReg.exec).not.toBe(serving.exec);
      }),
    ));

  it("exports with the exporting Leaf's runtime rather than the capturing Leaf's", () =>
    runTemp((temp, fs, path) =>
      Effect.gen(function* () {
        const pageDir = path.join(temp, "page");
        yield* cmdInit(pageDir, { selected: [] });
        yield* fs.writeFileString(path.join(pageDir, "index.html"), PAGE);
        const act = yield* activateSource(pageDir);
        expect(act.error).toBeNull();
        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({
            kind: "version",
            author: "agent",
            version: 1,
            revision: act.revision!,
            text: "Exported",
          }),
        );

        const baseRuntime = yield* ServingRuntime;
        const marker = "/* the exporting Leaf's runtime */";
        const markerBytes = enc.encode(marker);
        const exporterRuntime = ServingRuntime.of({
          ...baseRuntime,
          executing: (artifact, dir) =>
            baseRuntime.executing(artifact, dir).pipe(
              Effect.map((exec) => {
                const prepaint = exec.resources.get("/runtime/prepaint.js")!;
                const combined = new Uint8Array(
                  prepaint.data.byteLength + markerBytes.byteLength,
                );
                combined.set(prepaint.data, 0);
                combined.set(markerBytes, prepaint.data.byteLength);
                const nextResources = new Map(exec.resources);
                nextResources.set("/runtime/prepaint.js", {
                  ...prepaint,
                  data: combined,
                });
                return { ...exec, resources: nextResources };
              }),
            ),
        });

        const out = path.join(temp, "export.html");
        yield* cmdExport(pageDir, out, { version: 1, runtime: true }).pipe(
          Effect.provideService(ServingRuntime, exporterRuntime),
        );
        const html = (yield* fs.readFileString(out)).replace(/^\uFEFF/, "");
        expect(decodeExportBundle(html).document).toContain(marker);
      }),
    ));
});
