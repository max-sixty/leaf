/**
 * Product page, schema contract, example excerpt, captured event-log, CLI
 * documentation, harness-matrix, and corpus composition invariants
 * (ported from `tests/model/test_product_page.py`).
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { parsePatch } from "diff";
import { Bytes, Effect, FileSystem, Layer, Path, Predicate } from "effect";
import { LiveAgentsLayer } from "../agents/live-layer";
import { mcpCommand } from "../agents/mcp";
import { dataCommand } from "../commands/data";
import { deliveryCommand } from "../commands/delivery";
import { fileCommand } from "../commands/file";
import { codexCommand, hookCommand, sessionEndCommand } from "../commands/hook";
import { packageCommand } from "../commands/package";
import { pageCommand } from "../commands/page-events";
import { connectionCommand } from "../commands/page-export";
import { serverCommand } from "../commands/server";
import { sessionCommand } from "../commands/session";
import { taskCommand } from "../commands/task";
import { threadCommand } from "../commands/thread";
import { waitCommand } from "../commands/wait";
import { cmdPackageCheck } from "../pages/packages";
import { cmdInit } from "../pages/vendoring";
import { readEvents } from "../records/events";
import { cmdStamp } from "../records/stamping";
import { withPageTransaction } from "../records/transaction";
import { canonicalJsonString, declaredRecords } from "../storage/records";
import {
  type HtmlElement,
  type HtmlNode,
  elementAttrs,
  isHtmlElement,
  isHtmlTemplate,
  isHtmlText,
  parseSourceDocument,
  relTokens,
} from "./html";
import { isElementName, mergeLayerDeclarations, type RegistryObject } from "./registry";
import { checkSchema } from "./schema";

const baseLayer = LiveAgentsLayer.pipe(Layer.provideMerge(BunServices.layer));

const repoRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  return yield* fs.realPath(pathService.resolve(import.meta.dirname, "../.."));
});

const readRepoText = (rel: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    return yield* fs.readFileString(pathService.join(yield* repoRoot, rel));
  });

const readRepoJson = <T>(rel: string) =>
  readRepoText(rel).pipe(Effect.map((text) => JSON.parse(text) as T));

const environmentHarnesses = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const entries = yield* fs.readDirectory(
    pathService.join(yield* repoRoot, "server/agents/harnesses"),
  );
  const nonEnv = new Set(["index.ts", "types.ts", "embedded.ts"]);
  return new Set(
    entries
      .filter((name) => name.endsWith(".ts") && !nonEnv.has(name))
      .map((name) => name.slice(0, -".ts".length)),
  );
});

const findElements = (
  root: { readonly childNodes?: ReadonlyArray<HtmlNode> },
  predicate: (el: HtmlElement, ancestors: ReadonlyArray<HtmlElement>) => boolean,
): Array<HtmlElement> => {
  const out: Array<HtmlElement> = [];
  const walk = (
    nodes: ReadonlyArray<HtmlNode> | undefined,
    ancestors: ReadonlyArray<HtmlElement>,
  ) => {
    if (nodes === undefined) return;
    for (const node of nodes) {
      if (!isHtmlElement(node)) continue;
      if (predicate(node, ancestors)) out.push(node);
      const next = [...ancestors, node];
      walk(node.childNodes, next);
      if (isHtmlTemplate(node)) walk(node.content.childNodes, next);
    }
  };
  walk(root.childNodes, []);
  return out;
};

const textContent = (node: HtmlNode): string => {
  if (isHtmlText(node)) return node.value;
  if (!isHtmlElement(node)) return "";
  let out = "";
  for (const child of node.childNodes) out += textContent(child);
  if (isHtmlTemplate(node)) {
    for (const child of node.content.childNodes) out += textContent(child);
  }
  return out;
};

const hasClass = (el: HtmlElement, name: string): boolean =>
  (elementAttrs(el)["class"] ?? "").split(/\s+/).includes(name);

const codeBlockText = (
  doc: ReturnType<typeof parseSourceDocument>,
  blockId: string,
): string => {
  const [block] = findElements(
    doc.tree,
    (el) => el.tagName === "lf-code" && elementAttrs(el)["id"] === blockId,
  );
  assert.isDefined(block, `missing lf-code#${blockId}`);
  const pre = block!.childNodes.find(
    (child): child is HtmlElement => isHtmlElement(child) && child.tagName === "pre",
  );
  assert.isDefined(pre, `missing lf-code#${blockId} > pre`);
  return textContent(pre!).replace(/^\n+/, "");
};

const parseConcatenatedJson = (text: string): Array<Record<string, unknown>> => {
  const records: Array<Record<string, unknown>> = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text[i]!)) i++;
    if (i >= text.length) break;
    let depth = 0;
    let inString = false;
    let escaped = false;
    const start = i;
    for (; i < text.length; i++) {
      const ch = text[i]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
      } else if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth += 1;
      } else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          i += 1;
          break;
        }
      }
    }
    records.push(JSON.parse(text.slice(start, i)) as Record<string, unknown>);
  }
  return records;
};

/** Format event records as `docs/internals.html`'s `#captured-log` prints them. */
const shownLog = (records: ReadonlyArray<Record<string, unknown>>): string => {
  const width = 96;
  const isPlainObj = (v: unknown): v is Record<string, unknown> =>
    Predicate.isObject(v) && !Array.isArray(v);
  const field = (key: string, value: unknown, indent = 0): string => {
    const line = `${JSON.stringify(key)}: ${canonicalJsonString(value)}`;
    if (!isPlainObj(value) || line.length + indent <= width) return line;
    const members = Object.entries(value).map(([k, v]) => field(k, v, indent + 2));
    return `${JSON.stringify(key)}: {${members.join(`,\n${" ".repeat(indent + 3)}`)}}`;
  };
  return records
    .map((record) => {
      const groups: Array<Array<string>> = [];
      let current: Array<string> = [];
      for (const [key, value] of Object.entries(record)) {
        const nested = isPlainObj(value);
        if (current.length > 0 && (nested || key === "id")) {
          groups.push(current);
          current = [];
        }
        current.push(field(key, value));
        if (nested) {
          groups.push(current);
          current = [];
        }
      }
      if (current.length > 0) groups.push(current);
      return `{${groups.map((g) => g.join(", ")).join(",\n ")}}`;
    })
    .join("\n");
};

const shlexSplit = (line: string): Array<string> => {
  const tokens: Array<string> = [];
  for (const match of line.matchAll(/'([^']*)'|"((?:\\.|[^"\\])*)"|(\S+)/g)) {
    tokens.push(match[1] ?? match[2]?.replace(/\\(.)/g, "$1") ?? match[3]!);
  }
  return tokens;
};

interface CliCommandNode {
  readonly name: string;
  readonly subcommands: ReadonlyArray<{
    readonly commands: ReadonlyArray<CliCommandNode>;
  }>;
}

const ROOT_CLI_COMMANDS: ReadonlyArray<CliCommandNode> = [
  serverCommand,
  pageCommand,
  packageCommand,
  dataCommand,
  fileCommand,
  connectionCommand,
  sessionCommand,
  deliveryCommand,
  threadCommand,
  taskCommand,
  waitCommand,
  hookCommand,
  sessionEndCommand,
  codexCommand,
  mcpCommand,
];

const ROOT_CLI_OPTIONS: ReadonlySet<string> = new Set([
  "--root",
  "--version",
  "--help",
  "-h",
]);

const resolveCliCommandPath = (tokens: ReadonlyArray<string>): Array<string> => {
  const first = tokens[0];
  if (first === undefined) return [];
  if (ROOT_CLI_OPTIONS.has(first)) return [first];
  let pool: ReadonlyArray<CliCommandNode> = ROOT_CLI_COMMANDS;
  const matched: Array<string> = [];
  for (const token of tokens) {
    const found = pool.find((cmd) => cmd.name === token);
    if (found === undefined) break;
    matched.push(token);
    pool = found.subcommands.flatMap((group) => group.commands);
  }
  return matched;
};

const htmlFilesIn = (relDir: string, exclude: ReadonlySet<string> = new Set()) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const dir = pathService.join(yield* repoRoot, relDir);
    return (yield* fs.readDirectory(dir))
      .filter((name) => name.endsWith(".html") && !exclude.has(name))
      .sort()
      .map((name) => pathService.join(dir, name));
  });

const linksIn = (html: string): Array<readonly [href: string, text: string]> => {
  const doc = parseSourceDocument(html);
  return findElements(
    doc.tree,
    (el) => el.tagName === "a" && "href" in elementAttrs(el),
  ).map((el) => [elementAttrs(el)["href"]!, textContent(el)] as const);
};

describe("source/product-page contracts", () => {
  it.live(
    "declares closed, Draft 2020-12 valid records for every kernel event kind",
    () =>
      Effect.gen(function* () {
        const kernel = yield* readRepoJson<{
          $events: {
            kinds: Record<
              string,
              {
                record: {
                  type: string;
                  additionalProperties: boolean;
                  properties: Record<string, unknown>;
                  required: ReadonlyArray<string>;
                };
                browser?: unknown;
              }
            >;
          };
        }>("browser/runtime/kernel-registry.json");
        const kinds = kernel.$events.kinds;
        assert.isAbove(Object.keys(kinds).length, 0);
        const envelope = ["id", "ts", "author", "kind", "seq"];
        for (const [kind, contract] of Object.entries(kinds)) {
          checkSchema(contract.record);
          if (contract.browser !== undefined) checkSchema(contract.browser);
          assert.strictEqual(contract.record.type, "object", kind);
          assert.strictEqual(contract.record.additionalProperties, false, kind);
          assert.deepStrictEqual(
            contract.record.properties["kind"],
            { const: kind },
            kind,
          );
          for (const field of envelope) {
            assert.isTrue(
              field in contract.record.properties,
              `${kind}: missing envelope property '${field}'`,
            );
            assert.include(
              contract.record.required,
              field,
              `${kind}: envelope property '${field}' not required`,
            );
          }
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("docs pages leave delivery markup to Leaf", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const pages = yield* htmlFilesIn("docs");
      assert.isAbove(pages.length, 0);
      for (const page of pages) {
        const name = pathService.basename(page);
        const text = yield* fs.readFileString(page);
        assert.notInclude(text, 'href="/theme.css"', name);
        assert.notInclude(text, 'src="/leaf.js"', name);
        assert.notInclude(text, "Content-Security-Policy", name);
        assert.include(text, '<body class="site-page', name);
      }
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "every published source declares a title and a unique non-empty description",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const sources = [
          ...(yield* htmlFilesIn("docs")),
          ...(yield* htmlFilesIn("examples", new Set(["corpus.html"]))),
          ...(yield* htmlFilesIn("examples/developer")),
        ].sort();
        const descriptions = new Map<string, string>();
        for (const page of sources) {
          const name = pathService.basename(page);
          const parsed = parseSourceDocument(yield* fs.readFileString(page));
          assert.isNotEmpty(parsed.title, name);
          const metas = findElements(
            parsed.tree,
            (el) =>
              el.tagName === "meta" &&
              elementAttrs(el)["name"]?.toLowerCase() === "description",
          ).map((el) => elementAttrs(el)["content"] ?? "");
          assert.strictEqual(metas.length, 1, `${name}: expected 1 meta description`);
          assert.isNotEmpty(metas[0]!.trim(), `${name}: empty meta description`);
          descriptions.set(name, metas[0]!);
        }
        assert.strictEqual(
          new Set(descriptions.values()).size,
          descriptions.size,
          "published pages must not share duplicate meta descriptions",
        );
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("extension and internals references link the concepts they explain", () =>
    Effect.gen(function* () {
      const extendingHrefs = new Set(
        linksIn(yield* readRepoText("docs/extending.html")).map(([href]) => href),
      );
      for (const required of [
        "#keys",
        "/internals/#event-log",
        "/examples/feature-gallery/",
        "/examples/thread-panel-gallery/",
      ]) {
        assert.isTrue(extendingHrefs.has(required), `extending missing ${required}`);
      }

      const internalsLinks = linksIn(yield* readRepoText("docs/internals.html"));
      for (const [href, text] of [
        ["/extending/#keys", "registry"],
        ["#event-log", "event log"],
      ] as const) {
        assert.isTrue(
          internalsLinks.some(([h, t]) => h === href && t === text),
          `internals missing link (${href}, ${text})`,
        );
      }
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("package catalog routes every optional package to inspectable content", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const root = yield* repoRoot;
      const doc = parseSourceDocument(yield* readRepoText("docs/extending.html"));
      const cards = findElements(
        doc.tree,
        (el) => el.tagName === "a" && hasClass(el, "package-card"),
      );
      const bundled: Array<string> = [];
      for (const name of yield* fs.readDirectory(pathService.join(root, "packages"))) {
        if (name === "default") continue;
        if (
          (yield* fs.stat(pathService.join(root, "packages", name))).type ===
          "Directory"
        ) {
          bundled.push(name);
        }
      }

      assert.deepStrictEqual(
        new Set(cards.map((c) => elementAttrs(c)["data-package"])),
        new Set(bundled),
      );
      assert.strictEqual(cards.length, bundled.length);

      const sourcePrefix = "https://github.com/max-sixty/leaf/blob/main/";
      for (const card of cards) {
        const href = elementAttrs(card)["href"] ?? "";
        if (href.startsWith("/examples/")) {
          assert.isTrue(href.endsWith("/"), href);
        } else {
          assert.isTrue(href.startsWith(sourcePrefix), href);
          const rel = href.slice(sourcePrefix.length);
          assert.strictEqual(
            (yield* fs.stat(pathService.join(root, rel))).type,
            "File",
            rel,
          );
        }
      }
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("extending declarations match docs/verdict and pass leaf package check", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const doc = parseSourceDocument(yield* readRepoText("docs/extending.html"));
      const [verdict] = findElements(
        doc.tree,
        (el) => elementAttrs(el)["id"] === "verdict-registry",
      );
      const [data] = findElements(
        doc.tree,
        (el) => elementAttrs(el)["id"] === "data-registry",
      );
      assert.isDefined(verdict);
      assert.isDefined(data);
      assert.deepStrictEqual(
        JSON.parse(textContent(verdict!)),
        yield* readRepoJson("docs/verdict/registry.json"),
      );

      const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ext-pkg-" });
      yield* fs.makeDirectory(pathService.join(tmp, "widgets"), { recursive: true });
      yield* fs.writeFileString(
        pathService.join(tmp, "registry.json"),
        textContent(data!),
      );
      yield* fs.writeFileString(
        pathService.join(tmp, "widgets/lf-bars.js"),
        "export default null;\n",
      );
      const checked = yield* cmdPackageCheck(tmp);
      assert.strictEqual(checked.status, 0);
      assert.deepStrictEqual(checked.findings, []);
    }).pipe(Effect.scoped, Effect.provide(baseLayer)),
  );

  it.live("internals shows the docs/verdict example widget files verbatim", () =>
    Effect.gen(function* () {
      const doc = parseSourceDocument(yield* readRepoText("docs/internals.html"));
      for (const [blockId, file] of [
        ["verdict-declaration", "registry.json"],
        ["verdict-module", "widgets/lf-verdict.js"],
        ["verdict-stylesheet", "defaults.css"],
      ] as const) {
        assert.strictEqual(
          codeBlockText(doc, blockId).replace(/\n+$/, ""),
          (yield* readRepoText(`docs/verdict/${file}`)).replace(/\n+$/, ""),
          file,
        );
      }
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "pr-walkthrough code excerpts and inline key hunk match the captured patch",
    () =>
      Effect.gen(function* () {
        const doc = parseSourceDocument(
          yield* readRepoText("examples/pr-walkthrough.html"),
        );
        const manifest = yield* readRepoJson<{
          $captures: Record<string, { file: string }>;
        }>("examples/pr-walkthrough.data.json");

        const [exactPatchEl] = findElements(
          doc.tree,
          (el) => elementAttrs(el)["id"] === "pr-exact-patch",
        );
        const captureFile =
          manifest.$captures[elementAttrs(exactPatchEl!)["source"]!]!.file;
        const parsedPatch = parsePatch(yield* readRepoText(`examples/${captureFile}`));
        const stripPrefix = (name: string | undefined) =>
          (name ?? "").replace(/^[ab]\//, "");
        const filesByPath = new Map(
          parsedPatch.map((file) => [stripPrefix(file.newFileName), file] as const),
        );

        const blocks = findElements(doc.tree, (el) => el.tagName === "lf-code");
        assert.isAbove(blocks.length, 0);
        for (const block of blocks) {
          const blockId = elementAttrs(block)["id"]!;
          const [label] = findElements(
            doc.tree,
            (el) => elementAttrs(el)["id"] === `${blockId}-source`,
          );
          const [codeEl] = findElements(label!, (el) => el.tagName === "code");
          const patchFile = filesByPath.get(textContent(codeEl!))!;

          const right = new Map<number, string>();
          for (const hunk of patchFile.hunks) {
            let lineNo = hunk.newStart;
            for (const line of hunk.lines) {
              if (line.startsWith("-") || line.startsWith("\\")) continue;
              right.set(lineNo++, `${line.slice(1)}\n`);
            }
          }

          const numbers: Array<number> = [];
          for (const interval of (elementAttrs(block)["lines"] ?? "").split(",")) {
            const bounds = interval.split("-").map((b) => Number.parseInt(b, 10));
            for (let n = bounds[0]!; n <= bounds[bounds.length - 1]!; n++) {
              numbers.push(n);
            }
          }
          assert.deepStrictEqual(
            numbers,
            [...new Set(numbers)].sort((a, b) => a - b),
            blockId,
          );
          const [pre] = findElements(block, (el) => el.tagName === "pre");
          assert.strictEqual(
            textContent(pre!).replace(/^\n+/, ""),
            numbers.map((n) => right.get(n) ?? "").join(""),
            blockId,
          );
        }

        const [keyHunk] = findElements(
          doc.tree,
          (el) => elementAttrs(el)["id"] === "pr-key-hunk",
        );
        const [keyPre] = findElements(keyHunk!, (el) => el.tagName === "pre");
        const [shown] = parsePatch(textContent(keyPre!).replace(/^\n+/, ""));
        const shownPath = stripPrefix(shown!.newFileName);
        const captured = filesByPath.get(shownPath)!;
        assert.strictEqual(shown!.oldFileName, captured.oldFileName);
        assert.strictEqual(shown!.newFileName, captured.newFileName);
        assert.strictEqual(shown!.index, captured.index);
        const formatHunk = (h: (typeof captured.hunks)[number]) =>
          `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@\n${h.lines.join("\n")}`;
        const capturedHunks = new Set(captured.hunks.map(formatHunk));
        assert.isAbove(shown!.hunks.length, 0);
        for (const hunk of shown!.hunks) {
          assert.isTrue(capturedHunks.has(formatHunk(hunk)), shownPath);
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("how-it-works shows event records whose fields the kernel declares", () =>
    Effect.gen(function* () {
      const kernel = yield* readRepoJson<{
        $events: {
          kinds: Record<
            string,
            {
              record: {
                properties: Record<string, { properties?: Record<string, unknown> }>;
              };
            }
          >;
        };
      }>("browser/runtime/kernel-registry.json");
      const doc = parseSourceDocument(yield* readRepoText("docs/how-it-works.html"));
      const [exchange] = findElements(
        doc.tree,
        (el) => elementAttrs(el)["id"] === "exchange",
      );
      const lines = findElements(
        exchange!,
        (el, ancestors) =>
          el.tagName === "code" && ancestors.some((a) => a.tagName === "pre"),
      ).map(textContent);
      assert.strictEqual(lines.length, 5);
      for (const line of lines) {
        const record = JSON.parse(
          line.replaceAll(", …}", "}").replaceAll("[… ", "["),
        ) as Record<string, unknown>;
        const declared =
          kernel.$events.kinds[String(record["kind"])]!.record.properties;
        for (const key of Object.keys(record)) {
          assert.isTrue(key in declared, `${line}: undeclared key '${key}'`);
        }
        if (Predicate.isObject(record["anchor"])) {
          const anchorProps = declared["anchor"]?.properties ?? {};
          for (const key of Object.keys(record["anchor"])) {
            assert.isTrue(
              key in anchorProps,
              `${line}: undeclared anchor key '${key}'`,
            );
          }
        }
      }
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "internals event-log page shows the exact records the admission door writes and places notes on their opening lines",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const internalsText = yield* readRepoText("docs/internals.html");
        const source = parseSourceDocument(internalsText);
        const [sampleEl] = findElements(
          source.tree,
          (el) => el.tagName === "lf-sample" && elementAttrs(el)["id"] === "try-sample",
        );
        const loc = sampleEl!.sourceCodeLocation!;
        const sampleHtml = internalsText.slice(
          loc.startTag!.endOffset,
          loc.endTag!.startOffset,
        );

        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-event-log-" });
        const pageDir = pathService.join(tmp, "page");
        yield* cmdInit(pageDir, { selected: [] });
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          `<!doctype html><html lang="en"><head><title>Release question</title><meta name="description" content="The sample."></head><body><main>${sampleHtml}</main></body></html>`,
        );
        yield* cmdStamp(pageDir, "v1");

        const shownText = codeBlockText(source, "captured-log");
        const shown = parseConcatenatedJson(shownText);
        assert.deepStrictEqual(
          shown.map((r) => r["kind"]),
          ["action", "action", "undo", "undo"],
        );

        const commandFields = [
          "kind",
          "revision",
          "widget",
          "verb",
          "detail",
          "answered",
          "attempt",
        ] as const;
        const ids = new Map<string, string>();
        yield* withPageTransaction(pageDir, {}, (tx) =>
          Effect.gen(function* () {
            for (const record of shown) {
              const command: Record<string, unknown> = { author: "user" };
              for (const field of commandFields) {
                if (field in record) command[field] = record[field];
              }
              if (typeof record["undoes"] === "string") {
                command["undoes"] = ids.get(record["undoes"])!;
              }
              const { record: accepted } = yield* tx.appendAdmitted(command);
              ids.set(String(record["id"]), accepted.id);
            }
          }),
        );

        const stored = (yield* readEvents(pageDir)).slice(1);
        assert.strictEqual(stored.length, shown.length);
        const comparable = stored.map((replayed, index) => {
          const record = shown[index]!;
          return {
            ...replayed,
            id: record["id"],
            ts: record["ts"],
            ...("undoes" in record ? { undoes: record["undoes"] } : {}),
          } as Record<string, unknown>;
        });
        assert.deepStrictEqual(
          comparable,
          shown,
          `the door now stores these records; paste them into #captured-log:\n${shownLog(comparable)}`,
        );
        assert.strictEqual(shownText.replace(/\n+$/, ""), shownLog(shown));

        const lines = shownText.replace(/\n+$/, "").split("\n");
        const starts = lines
          .map((line, idx) => (line.startsWith("{") ? idx + 1 : -1))
          .filter((n) => n > 0);
        const lastLine = (recordIdx: number) =>
          recordIdx + 1 < starts.length ? starts[recordIdx + 1]! - 1 : lines.length;
        const lineOf = (recordIdx: number, key: string): number => {
          const found: Array<number> = [];
          for (let n = starts[recordIdx]!; n <= lastLine(recordIdx); n++) {
            if (lines[n - 1]!.trimStart().startsWith(`"${key}": `)) found.push(n);
          }
          assert.strictEqual(found.length, 1);
          return found[0]!;
        };

        const answeredIdx = shown.findIndex(
          (r) => Predicate.isObject(r["meaning"]) && "answer" in r["meaning"],
        );
        const undoIdx = shown.findIndex((r) => r["kind"] === "undo");
        const expected = [
          starts[0]!,
          lineOf(0, "meaning"),
          lineOf(0, "facts"),
          lineOf(0, "id"),
          lineOf(answeredIdx, "answer"),
          starts[undoIdx]!,
        ];
        assert.include(lines[expected[4]! - 1]!, '"answer": ');

        const [capturedBlock] = findElements(
          source.tree,
          (el) => el.tagName === "lf-code" && elementAttrs(el)["id"] === "captured-log",
        );
        const positions = capturedBlock!.childNodes
          .filter(
            (child): child is HtmlElement =>
              isHtmlElement(child) && child.tagName === "lf-note",
          )
          .map((note) => Number.parseInt(elementAttrs(note)["at"]!, 10));
        assert.deepStrictEqual(
          positions,
          expected,
          `place #captured-log's notes at ${JSON.stringify(expected)}`,
        );
      }).pipe(Effect.scoped, Effect.provide(baseLayer)),
  );

  it.live(
    "internals event-log page quotes lf-options verbs and awaits with accurate notes",
    () =>
      Effect.gen(function* () {
        const source = parseSourceDocument(yield* readRepoText("docs/internals.html"));
        const entry = (yield* readRepoJson<{
          "lf-options": { verbs: unknown; awaits: unknown };
        }>("packages/default/registry.json"))["lf-options"];

        const block = codeBlockText(source, "options-verbs");
        assert.deepStrictEqual(JSON.parse(`{${block}}`), {
          verbs: entry.verbs,
          awaits: entry.awaits,
        });

        const lines = block.split("\n");
        const [optionsBlock] = findElements(
          source.tree,
          (el) =>
            el.tagName === "lf-code" && elementAttrs(el)["id"] === "options-verbs",
        );
        const noted = optionsBlock!.childNodes
          .filter(
            (child): child is HtmlElement =>
              isHtmlElement(child) && child.tagName === "lf-note",
          )
          .map((note) =>
            lines[Number.parseInt(elementAttrs(note)["at"]!, 10) - 1]!.trim(),
          );
        const explained = [
          '"choose": ',
          '"record": ',
          '"words": ',
          '"answer": ',
          '"awaits": ',
          '"value": ',
          '"when": ',
          '"receipt": ',
        ];
        assert.strictEqual(noted.length, explained.length);
        assert.deepStrictEqual(
          noted.map((line, idx) => line.slice(0, explained[idx]!.length)),
          explained,
          JSON.stringify(noted),
        );
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "every leaf command shown across docs pages exists in Leaf's live CLI tree",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const shown: Array<readonly [source: string, line: string]> = [];
        for (const page of yield* htmlFilesIn("docs")) {
          const name = pathService.basename(page);
          const doc = parseSourceDocument(yield* fs.readFileString(page));
          for (const pre of findElements(doc.tree, (el) => el.tagName === "pre")) {
            for (const match of textContent(pre).matchAll(/^\$ +leaf +(.+)$/gm)) {
              shown.push([name, match[1]!]);
            }
          }
          for (const code of findElements(
            doc.tree,
            (el, ancestors) =>
              el.tagName === "code" && !ancestors.some((a) => a.tagName === "pre"),
          )) {
            const match = /^leaf +([\s\S]+)$/.exec(textContent(code));
            if (match !== null) shown.push([name, match[1]!]);
          }
        }

        // Also scan backticked `leaf ...` commands in composed $keys and schema descriptions.
        for (const rel of [
          "browser/registry.json",
          "browser/runtime/kernel-registry.json",
          "server/serving/state.schema.json",
        ]) {
          for (const match of (yield* readRepoText(rel)).matchAll(/`leaf +([^`]+)`/g)) {
            shown.push([rel, match[1]!]);
          }
        }

        assert.isAbove(
          shown.length,
          10,
          `only ${shown.length} leaf commands found in the docs — the sweep is reading past them rather than checking them`,
        );

        const unknown = shown
          .filter(([, line]) => resolveCliCommandPath(shlexSplit(line)).length === 0)
          .map(([src, line]) => `${src}: leaf ${line}`);
        assert.deepStrictEqual(
          unknown,
          [],
          `these pages show commands leaf hasn't got:\n  ${unknown.join("\n  ")}`,
        );
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "data-structures page covers every declared schema group and every reference resolves",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const serverDir = pathService.join(yield* repoRoot, "server");
        for (const rel of yield* fs.readDirectory(serverDir, { recursive: true })) {
          if (
            !rel.endsWith(".ts") ||
            rel.endsWith(".test.ts") ||
            rel.startsWith("vendor/")
          ) {
            continue;
          }
          const full = pathService.join(serverDir, rel);
          if (
            (yield* fs.stat(full)).type === "File" &&
            (yield* fs.readFileString(full)).includes("defineRecord")
          ) {
            yield* Effect.promise(() => import(full));
          }
        }

        const doc = parseSourceDocument(
          yield* readRepoText("docs/data-structures.html"),
        );
        const lists = findElements(
          doc.tree,
          (el) => el.tagName === "div" && hasClass(el, "schema-list"),
        ).map((el) => elementAttrs(el)["data-schemas"]);
        assert.deepStrictEqual(
          new Set(lists),
          new Set(["served", "events", "records", "interactions"]),
        );

        const servedSchema = yield* readRepoJson<{ $defs: Record<string, unknown> }>(
          "server/serving/state.schema.json",
        );
        const kernel = yield* readRepoJson<{
          $events: { kinds: Record<string, unknown> };
        }>("browser/runtime/kernel-registry.json");
        const records = declaredRecords();
        assert.isAbove(records.size, 0);

        const entries = new Set<string>([
          "served-state",
          "event-envelope",
          "interaction-batch",
          "record-draft",
          "record-layer",
          ...Object.keys(servedSchema.$defs).map((name) => `served-${name}`),
          ...Object.keys(kernel.$events.kinds).map((kind) => `event-${kind}`),
          ...[...records.keys()].map((kind) => `record-${kind}`),
        ]);

        const refs: Array<string> = [];
        const collectRefs = (node: unknown) => {
          if (Array.isArray(node)) {
            for (const item of node) collectRefs(item);
          } else if (Predicate.isObject(node)) {
            if (typeof node["$ref"] === "string") refs.push(node["$ref"]);
            for (const value of Object.values(node)) collectRefs(value);
          }
        };
        collectRefs(servedSchema);
        collectRefs(kernel.$events.kinds);

        const missing: Array<string> = [];
        for (const ref of refs) {
          const [uri = "", pointer = ""] = ref.split("#", 2);
          let target: string | null = null;
          if (uri === "") {
            target = `served-${pointer.replace(/^\/\$defs\//, "").split("/", 1)[0] || "state"}`;
          } else if (uri === "leaf:event") {
            target = "events";
          } else if (uri.startsWith("leaf:event/") || uri.startsWith("leaf:message/")) {
            target = `event-${uri.replace(/^leaf:(?:event|message)\//, "")}`;
          }
          if (target !== null && target !== "events" && !entries.has(target)) {
            missing.push(target);
          }
        }
        assert.deepStrictEqual(missing, [], "unresolved schema $ref targets");
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("internals harness matrix covers every registered environment harness", () =>
    Effect.gen(function* () {
      const doc = parseSourceDocument(yield* readRepoText("docs/internals.html"));
      const [table] = findElements(
        doc.tree,
        (el) =>
          el.tagName === "table" && elementAttrs(el)["id"] === "harness-support-table",
      );
      const columns = new Set(
        findElements(
          table!,
          (el, ancestors) =>
            el.tagName === "th" &&
            "data-harness" in elementAttrs(el) &&
            ancestors.some((a) => a.tagName === "thead"),
        ).map((cell) => elementAttrs(cell)["data-harness"]!),
      );
      assert.deepStrictEqual(columns, yield* environmentHarnesses);
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("how-it-works names every supported environment harness", () =>
    Effect.gen(function* () {
      const doc = parseSourceDocument(yield* readRepoText("docs/how-it-works.html"));
      const rows = new Set(
        findElements(
          doc.tree,
          (el) => el.tagName === "tr" && "data-harness" in elementAttrs(el),
        ).map((row) => elementAttrs(row)["data-harness"]!),
      );
      assert.deepStrictEqual(rows, yield* environmentHarnesses);
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "every composable example keeps disjoint ids, tags, declarations, and page files for the corpus",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const defaultPackages =
          yield* readRepoJson<ReadonlyArray<string>>("examples/layer.json");

        const packagesFor = (sourcePath: string) =>
          Effect.gen(function* () {
            const stem = pathService.parse(sourcePath).name;
            const dir = pathService.dirname(sourcePath);
            for (const candidate of [
              pathService.join(dir, `${stem}.layer.json`),
              pathService.join(dir, "layer.json"),
              ...(dir.endsWith("/examples/developer")
                ? [pathService.join(pathService.dirname(dir), "layer.json")]
                : []),
            ]) {
              if (yield* fs.exists(candidate)) {
                return JSON.parse(
                  yield* fs.readFileString(candidate),
                ) as ReadonlyArray<string>;
              }
            }
            return defaultPackages;
          });

        const authored = [
          ...(yield* htmlFilesIn("examples", new Set(["corpus.html"]))),
          ...(yield* htmlFilesIn("examples/developer")),
          ...(yield* htmlFilesIn("tests/fixtures/pages")),
        ];

        const inputs: Array<{
          readonly path: string;
          readonly name: string;
          readonly stem: string;
          readonly parsed: ReturnType<typeof parseSourceDocument>;
        }> = [];
        for (const sourcePath of authored) {
          const parsed = parseSourceDocument(yield* fs.readFileString(sourcePath));
          const pkgs = yield* packagesFor(sourcePath);
          const [body] = findElements(parsed.tree, (el) => el.tagName === "body");
          const wholeDocument =
            (pkgs.length === 1 && pkgs[0] === "ui") ||
            (body?.childNodes ?? [])
              .filter(isHtmlElement)
              .some((el) => !["main", "script", "template"].includes(el.tagName));
          if (!wholeDocument) {
            inputs.push({
              path: sourcePath,
              name: pathService.basename(sourcePath),
              stem: pathService.parse(sourcePath).name,
              parsed,
            });
          }
        }
        assert.isAbove(inputs.length, 0);

        // 1. Disjoint ids, single <main>, and valid head <style> (`corpus.build`).
        const owner = new Map<string, string>([
          ["corpus", "corpus.html"],
          ["corpus-lede", "corpus.html"],
        ]);
        for (const { name, stem, parsed } of inputs) {
          assert.strictEqual(
            findElements(parsed.tree, (el) => el.tagName === "main").length,
            1,
            `${name}: expected exactly one <main>…</main>`,
          );
          for (const el of findElements(
            parsed.tree,
            (node, ancestors) =>
              ancestors[ancestors.length - 1]?.tagName === "head" &&
              (node.tagName === "style" ||
                node.tagName === "script" ||
                (node.tagName === "link" &&
                  relTokens(elementAttrs(node)).has("stylesheet"))),
          )) {
            if (el.tagName === "style") {
              assert.isDefined(
                el.sourceCodeLocation?.startTag,
                `${name}: unreadable authored style`,
              );
              assert.isDefined(
                el.sourceCodeLocation?.endTag,
                `${name}: unreadable authored style`,
              );
            }
          }
          for (const id of [`corpus-${stem}`, ...parsed.allIds]) {
            assert.isFalse(
              owner.has(id),
              `id '${id}' is in both ${owner.get(id)} and ${name}; rename one`,
            );
            owner.set(id, name);
          }
        }

        // 2. Disjoint custom tags, compatible `$` declarations, and page files (`corpus.build_page`).
        const declarations: Record<string, unknown> = {};
        const pageFiles = new Map<string, Uint8Array>();
        for (const { path: sourcePath } of inputs) {
          const pageDir = sourcePath.replace(/\.html$/, ".page");
          if (!(yield* fs.exists(pageDir))) continue;
          const regPath = pathService.join(pageDir, "registry.json");
          if (yield* fs.exists(regPath)) {
            const registry = JSON.parse(
              yield* fs.readFileString(regPath),
            ) as RegistryObject;
            const shared: Record<string, unknown> = {};
            const owned: Array<readonly [string, unknown]> = [];
            for (const [key, entry] of Object.entries(registry)) {
              if (isElementName(key)) owned.push([key, entry]);
              else shared[key] = entry;
            }
            mergeLayerDeclarations(declarations, shared);
            for (const [tag, entry] of owned) {
              assert.isFalse(
                tag in declarations,
                `corpus examples both declare '${tag}'`,
              );
              declarations[tag] = entry;
            }
          }
          for (const rel of (yield* fs.readDirectory(pageDir, {
            recursive: true,
          })).sort()) {
            if (rel === "registry.json") continue;
            const full = pathService.join(pageDir, rel);
            if ((yield* fs.stat(full)).type !== "File") continue;
            const bytes = yield* fs.readFile(full);
            if (rel === "theme.css") {
              pageFiles.set(rel, bytes);
              continue;
            }
            const existing = pageFiles.get(rel);
            if (existing !== undefined) {
              assert.isTrue(
                Bytes.Equivalence(existing, bytes),
                `corpus examples contribute conflicting page file '${rel}'`,
              );
            }
            pageFiles.set(rel, bytes);
          }
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );
});
