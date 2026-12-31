/**
 * Product page, schema contract, example excerpt, captured event-log, CLI
 * documentation, and harness-matrix invariants.
 */
import { assert, it } from "@effect/vitest";
import { parsePatch } from "diff";
import { Effect, FileSystem, Path, Predicate } from "effect";
import { Window } from "happy-dom";
import { ENVIRONMENT_SPECS } from "../agents/harnesses/index";
import { agentWorkspaceLayer, Workspace } from "../agents/test-helpers";
import { subcommandLoaders } from "../commands/loaders";
import { cmdPackageCheck } from "../pages/packages";
import { cmdInit } from "../pages/vendoring";
import { readEvents } from "../records/events";
import { cmdStamp } from "../records/stamping";
import { withPageTransaction } from "../records/transaction";
import { checkSchema } from "./schema";

const ENVIRONMENT_HARNESSES = new Set(ENVIRONMENT_SPECS.map((spec) => spec.name));
const ROOT_CLI_OPTIONS: ReadonlySet<string> = new Set([
  "--root",
  "--version",
  "--help",
  "-h",
]);

const domParser = new new Window().DOMParser();
const parseDoc = (html: string) => domParser.parseFromString(html, "text/html");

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

const codeBlockText = (doc: ReturnType<typeof parseDoc>, blockId: string): string => {
  const pre = doc.querySelector(`lf-code#${blockId} > pre`);
  assert.isNotNull(pre, `missing lf-code#${blockId} > pre`);
  return (pre!.textContent ?? "").replace(/^\n+/, "");
};

const linksIn = (html: string) =>
  [...parseDoc(html).querySelectorAll("a[href]")].map(
    (el) => [el.getAttribute("href")!, el.textContent ?? ""] as const,
  );

/** One line of JSON with a space after each comma and colon. */
const spacedJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(spacedJson).join(", ")}]`;
  if (!Predicate.isObject(value)) return JSON.stringify(value);
  const members = Object.entries(value).map(
    ([k, v]) => `${JSON.stringify(k)}: ${spacedJson(v)}`,
  );
  return `{${members.join(", ")}}`;
};

/** Format event records as `docs/internals.html`'s `#captured-log` prints them. */
const shownLog = (records: ReadonlyArray<Record<string, unknown>>): string => {
  const width = 96;
  const isPlainObj = (v: unknown): v is Record<string, unknown> =>
    Predicate.isObject(v) && !Array.isArray(v);
  const field = (key: string, value: unknown, indent = 0): string => {
    const line = `${JSON.stringify(key)}: ${spacedJson(value)}`;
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

interface CliCommandNode {
  readonly name: string;
  readonly subcommands: ReadonlyArray<{
    readonly commands: ReadonlyArray<CliCommandNode>;
  }>;
}

const isValidCliCommand = (
  rootCommands: ReadonlyArray<CliCommandNode>,
  tokens: ReadonlyArray<string>,
): boolean => {
  const first = tokens[0];
  if (first === undefined) return false;
  if (ROOT_CLI_OPTIONS.has(first)) return true;
  let pool: ReadonlyArray<CliCommandNode> = rootCommands;
  for (const token of tokens) {
    if (pool.length === 0 || (pool !== rootCommands && token.startsWith("-"))) {
      return true;
    }
    const found = pool.find((cmd) => cmd.name === token);
    if (found === undefined) return false;
    pool = found.subcommands.flatMap((group) => group.commands);
  }
  return true;
};

it.layer(agentWorkspaceLayer({ prefix: "leaf-prod-" }), {
  excludeTestServices: true,
  buildPerTest: true,
})("source/product-page contracts", (it) => {
  it.effect(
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
      }),
  );

  it.effect("docs pages leave delivery markup to Leaf", () =>
    Effect.gen(function* () {
      const { fs, path: pathService } = yield* Workspace;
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
    }),
  );

  it.effect(
    "every published source declares a title and a unique non-empty description",
    () =>
      Effect.gen(function* () {
        const { fs, path: pathService } = yield* Workspace;
        const sources = [
          ...(yield* htmlFilesIn("docs")),
          ...(yield* htmlFilesIn("examples", new Set(["corpus.html"]))),
          ...(yield* htmlFilesIn("examples/developer")),
        ].sort();
        const descriptions = new Map<string, string>();
        for (const page of sources) {
          const name = pathService.basename(page);
          const doc = parseDoc(yield* fs.readFileString(page));
          assert.isNotEmpty(doc.title.trim(), name);
          const metas = [...doc.querySelectorAll('meta[name="description"]')].map(
            (el) => el.getAttribute("content") ?? "",
          );
          assert.strictEqual(metas.length, 1, `${name}: expected 1 meta description`);
          assert.isNotEmpty(metas[0]!.trim(), `${name}: empty meta description`);
          descriptions.set(name, metas[0]!);
        }
        assert.strictEqual(
          new Set(descriptions.values()).size,
          descriptions.size,
          "published pages must not share duplicate meta descriptions",
        );
      }),
  );

  it.effect("extension and internals references link the concepts they explain", () =>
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
    }),
  );

  it.effect(
    "package catalog links each optional package to its instructions and the examples that use it",
    () =>
      Effect.gen(function* () {
        const { fs, path: pathService } = yield* Workspace;
        const root = yield* repoRoot;
        const doc = parseDoc(yield* readRepoText("docs/extending.html"));
        const cards = [...doc.querySelectorAll(".package-card")];
        const bundled: Array<string> = [];
        for (const name of yield* fs.readDirectory(
          pathService.join(root, "packages"),
        )) {
          if (name === "default") continue;
          if (
            (yield* fs.stat(pathService.join(root, "packages", name))).type ===
            "Directory"
          ) {
            bundled.push(name);
          }
        }
        assert.deepStrictEqual(
          new Set(cards.map((c) => c.getAttribute("data-package"))),
          new Set(bundled),
        );
        assert.strictEqual(cards.length, bundled.length);

        // Every published example: a top-level page or a developer gallery,
        // with its own package selection or its directory's.
        const examplesDir = pathService.join(root, "examples");
        const readJson = (file: string) =>
          fs.readFileString(file).pipe(Effect.map((t) => JSON.parse(t) as unknown));
        const directoryPackages = (yield* readJson(
          pathService.join(examplesDir, "layer.json"),
        )) as Array<string>;
        const examples: Array<{
          stem: string;
          markup: string;
          packages: ReadonlyArray<string>;
        }> = [];
        for (const dir of [examplesDir, pathService.join(examplesDir, "developer")]) {
          for (const name of yield* fs.readDirectory(dir)) {
            // `leaf-dev generate corpus` writes an unpublished snapshot here.
            if (
              !name.endsWith(".html") ||
              (dir === examplesDir && name === "corpus.html")
            )
              continue;
            const stem = name.slice(0, -".html".length);
            const layer = pathService.join(dir, `${stem}.layer.json`);
            const packages = (yield* fs.exists(layer))
              ? ((yield* readJson(layer)) as Array<string>)
              : directoryPackages;
            const markup = yield* fs.readFileString(pathService.join(dir, name));
            examples.push({ stem, markup, packages });
          }
        }

        const instructionsPrefix = "https://github.com/max-sixty/leaf/blob/main/";
        for (const card of cards) {
          const pkg = card.getAttribute("data-package")!;
          const instructions = `packages/${pkg}/instructions/author.md`;
          assert.strictEqual(
            card.querySelector("h3 a")?.getAttribute("href"),
            `${instructionsPrefix}${instructions}`,
            pkg,
          );
          assert.strictEqual(
            (yield* fs.stat(pathService.join(root, instructions))).type,
            "File",
            instructions,
          );
          const linked = [...card.querySelectorAll(".package-examples a")].map(
            (a) => a.getAttribute("href") ?? "",
          );
          assert.strictEqual(
            card.querySelector(".package-uses > summary")?.textContent,
            `${linked.length} example${linked.length === 1 ? "" : "s"}`,
            pkg,
          );
          const selecting = examples.filter((x) => x.packages.includes(pkg));
          const registry = pathService.join(root, "packages", pkg, "registry.json");
          if (!(yield* fs.exists(registry))) {
            // A theme styles every page that selects it, so one such page shows it.
            assert.isNotEmpty(linked, pkg);
            for (const href of linked) {
              assert.isTrue(
                selecting.some((x) => href === `/examples/${x.stem}/`),
                `${pkg}: ${href}`,
              );
            }
            continue;
          }
          const tags = Object.keys(
            (yield* readJson(registry)) as Record<string, unknown>,
          ).filter((key) => key.startsWith("lf-"));
          const using = selecting
            .filter((x) =>
              tags.some((tag) => new RegExp(`<${tag}[\\s>/]`).test(x.markup)),
            )
            .map((x) => `/examples/${x.stem}/`);
          assert.deepStrictEqual(new Set(linked), new Set(using), pkg);
          assert.strictEqual(linked.length, using.length, pkg);
        }
      }),
  );

  it.effect("every link to the repository names what this tree holds", () =>
    Effect.gen(function* () {
      const { fs, path: pathService } = yield* Workspace;
      const root = yield* repoRoot;
      const repoLink =
        /https:\/\/github\.com\/max-sixty\/leaf\/(blob|tree)\/main\/([^#]*)/g;
      const linked: Array<readonly [string, string]> = [];
      for (const name of ["how-it-works", "internals", "extending", "using"] as const) {
        for (const [href] of linksIn(yield* readRepoText(`docs/${name}.html`))) {
          for (const match of href.matchAll(repoLink)) {
            linked.push([match[1]!, match[2]!]);
          }
        }
      }
      assert.isAbove(linked.length, 0);
      for (const [kind, rel] of linked) {
        const expected = kind === "blob" ? "File" : "Directory";
        assert.strictEqual(
          (yield* fs.stat(pathService.join(root, rel))).type,
          expected,
          rel,
        );
      }
    }),
  );

  it.effect(
    "extending declarations match docs/verdict and pass leaf package check",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: pathService } = yield* Workspace;
        const doc = parseDoc(yield* readRepoText("docs/extending.html"));
        const verdict = doc.querySelector("#verdict-registry");
        const data = doc.querySelector("#data-registry");
        assert.isNotNull(verdict);
        assert.isNotNull(data);
        assert.deepStrictEqual(
          JSON.parse(verdict!.textContent ?? ""),
          yield* readRepoJson("docs/verdict/registry.json"),
        );

        const pkgDir = at("pkg");
        yield* fs.makeDirectory(pathService.join(pkgDir, "widgets"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(pkgDir, "registry.json"),
          data!.textContent ?? "",
        );
        yield* fs.writeFileString(
          pathService.join(pkgDir, "widgets/lf-bars.js"),
          "export default null;\n",
        );
        const checked = yield* cmdPackageCheck(pkgDir);
        assert.strictEqual(checked.status, 0);
        assert.deepStrictEqual(checked.findings, []);
      }),
  );

  it.effect("internals shows the docs/verdict example widget files verbatim", () =>
    Effect.gen(function* () {
      const doc = parseDoc(yield* readRepoText("docs/internals.html"));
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
    }),
  );

  it.effect(
    "pr-walkthrough code excerpts and inline key hunk match the captured patch",
    () =>
      Effect.gen(function* () {
        const doc = parseDoc(yield* readRepoText("examples/pr-walkthrough.html"));
        const manifest = yield* readRepoJson<{
          $captures: Record<string, { file: string }>;
        }>("examples/pr-walkthrough.data.json");

        const patchSource = doc
          .querySelector("#pr-exact-patch")!
          .getAttribute("source")!;
        const captureFile = manifest.$captures[patchSource]!.file;
        const parsedPatch = parsePatch(yield* readRepoText(`examples/${captureFile}`));
        const stripPrefix = (name: string | undefined) =>
          (name ?? "").replace(/^[ab]\//, "");
        const filesByPath = new Map(
          parsedPatch.map((file) => [stripPrefix(file.newFileName), file] as const),
        );

        const blocks = [...doc.querySelectorAll("lf-code")];
        assert.isAbove(blocks.length, 0);
        for (const block of blocks) {
          const blockId = block.getAttribute("id")!;
          const filePath = doc.querySelector(`#${blockId}-source code`)!.textContent!;
          const patchFile = filesByPath.get(filePath)!;

          const right = new Map<number, string>();
          for (const hunk of patchFile.hunks) {
            let lineNo = hunk.newStart;
            for (const line of hunk.lines) {
              if (line.startsWith("-") || line.startsWith("\\")) continue;
              right.set(lineNo++, `${line.slice(1)}\n`);
            }
          }

          const numbers: Array<number> = [];
          for (const interval of (block.getAttribute("lines") ?? "").split(",")) {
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
          const expectedText = numbers
            .map((n) => {
              const line = right.get(n);
              assert.isDefined(
                line,
                `${blockId}: missing patch line ${n} in ${filePath}`,
              );
              return line!;
            })
            .join("");
          assert.strictEqual(
            (block.querySelector("pre")!.textContent ?? "").replace(/^\n+/, ""),
            expectedText,
            blockId,
          );
        }

        const [shown] = parsePatch(
          (doc.querySelector("#pr-key-hunk pre")!.textContent ?? "").replace(
            /^\n+/,
            "",
          ),
        );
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
      }),
  );

  it.effect("how-it-works shows event records whose fields the kernel declares", () =>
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
      const doc = parseDoc(yield* readRepoText("docs/how-it-works.html"));
      const lines = [...doc.querySelectorAll("#exchange pre code")].map(
        (el) => el.textContent ?? "",
      );
      assert.strictEqual(lines.length, 5);
      for (const line of lines) {
        const record = JSON.parse(
          line.replaceAll(/,\s*…/g, "").replaceAll("[… ", "["),
        ) as Record<string, unknown>;
        const declared =
          kernel.$events.kinds[String(record["kind"])]!.record.properties;
        for (const key of Object.keys(record)) {
          assert.isTrue(key in declared, `${line}: undeclared key '${key}'`);
        }
        if (Predicate.isObject(record["anchor"])) {
          // A reply's anchor refers to the comment's.
          const anchorProps =
            kernel.$events.kinds["comment"]!.record.properties["anchor"]!.properties!;
          for (const key of Object.keys(record["anchor"])) {
            assert.isTrue(
              key in anchorProps,
              `${line}: undeclared anchor key '${key}'`,
            );
          }
        }
      }
    }),
  );

  it.effect(
    "internals event-log page shows the exact records the admission door writes and places notes on their opening lines",
    () =>
      Effect.gen(function* () {
        const { at, fs, path: pathService } = yield* Workspace;
        const source = parseDoc(yield* readRepoText("docs/internals.html"));
        const sampleHtml = source.querySelector("lf-sample#try-sample")!.innerHTML;

        const pageDir = at("page");
        yield* cmdInit(pageDir, { selected: [] });
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          `<!doctype html><html lang="en"><head><title>Release question</title><meta name="description" content="The sample."></head><body><main>${sampleHtml}</main></body></html>`,
        );
        yield* cmdStamp(pageDir, "v1");

        const shownText = codeBlockText(source, "captured-log");
        const shown = shownText
          .trim()
          .split(/\n(?=\{)/)
          .map((chunk) => JSON.parse(chunk) as Record<string, unknown>);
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
          "summary",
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

        const positions = [
          ...source.querySelectorAll("lf-code#captured-log > lf-note"),
        ].map((note) => Number.parseInt(note.getAttribute("at")!, 10));
        assert.deepStrictEqual(
          positions,
          expected,
          `place #captured-log's notes at ${JSON.stringify(expected)}`,
        );
      }),
  );

  it.effect(
    "internals event-log page quotes lf-options verbs and question with accurate notes",
    () =>
      Effect.gen(function* () {
        const source = parseDoc(yield* readRepoText("docs/internals.html"));
        const entry = (yield* readRepoJson<{
          "lf-options": { verbs: unknown; question: unknown };
        }>("packages/default/registry.json"))["lf-options"];

        const block = codeBlockText(source, "options-verbs");
        assert.deepStrictEqual(JSON.parse(`{${block}}`), {
          verbs: entry.verbs,
          question: entry.question,
        });

        const lines = block.split("\n");
        const noted = [
          ...source.querySelectorAll("lf-code#options-verbs > lf-note"),
        ].map((note) =>
          lines[Number.parseInt(note.getAttribute("at")!, 10) - 1]!.trim(),
        );
        const explained = [
          '"choose": ',
          '"record": ',
          '"words": ',
          '"mark": ',
          '"question": ',
        ];
        assert.strictEqual(noted.length, explained.length);
        assert.deepStrictEqual(
          noted.map((line, idx) => line.slice(0, explained[idx]!.length)),
          explained,
          JSON.stringify(noted),
        );
      }),
  );

  it.effect(
    "every leaf command shown across docs pages exists in Leaf's live CLI tree",
    () =>
      Effect.gen(function* () {
        const { fs, path: pathService } = yield* Workspace;
        const rootCommands = yield* Effect.forEach(
          Object.values(subcommandLoaders),
          (load) => Effect.promise<CliCommandNode>(() => load()),
          { concurrency: "unbounded" },
        );
        const shown: Array<readonly [source: string, line: string]> = [];
        for (const page of yield* htmlFilesIn("docs")) {
          const name = pathService.basename(page);
          const doc = parseDoc(yield* fs.readFileString(page));
          for (const pre of doc.querySelectorAll("pre")) {
            for (const match of (pre.textContent ?? "").matchAll(
              /^\$ +leaf +(.+)$/gm,
            )) {
              shown.push([name, match[1]!]);
            }
          }
          for (const code of doc.querySelectorAll(":not(pre) > code")) {
            const match = /^leaf +([\s\S]+)$/.exec(code.textContent ?? "");
            if (match !== null) shown.push([name, match[1]!]);
          }
        }

        // Also scan backticked `leaf ...` commands in composed $keys and schema descriptions.
        for (const rel of [
          "browser/registry.json",
          "browser/runtime/kernel-registry.json",
          "server/records/served-readings.ts",
          "server/serving/served-state.ts",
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
          .filter(([, line]) => !isValidCliCommand(rootCommands, line.split(/\s+/)))
          .map(([src, line]) => `${src}: leaf ${line}`);
        assert.deepStrictEqual(
          unknown,
          [],
          `these pages show commands leaf hasn't got:\n  ${unknown.join("\n  ")}`,
        );
      }),
  );

  it.effect(
    "internals harness matrix covers every registered environment harness",
    () =>
      Effect.gen(function* () {
        const doc = parseDoc(yield* readRepoText("docs/internals.html"));
        const columns = new Set(
          [
            ...doc.querySelectorAll(
              "table#harness-support-table thead th[data-harness]",
            ),
          ].map((cell) => cell.getAttribute("data-harness")!),
        );
        assert.deepStrictEqual(columns, ENVIRONMENT_HARNESSES);
      }),
  );

  it.effect("how-it-works names every supported environment harness", () =>
    Effect.gen(function* () {
      const doc = parseDoc(yield* readRepoText("docs/how-it-works.html"));
      const rows = new Set(
        [...doc.querySelectorAll("tr[data-harness]")].map((row) =>
          row.getAttribute("data-harness")!,
        ),
      );
      assert.deepStrictEqual(rows, ENVIRONMENT_HARNESSES);
    }),
  );
});
