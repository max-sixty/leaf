import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Path, Result } from "effect";
import { describe, expect, it } from "vitest";
import { parseEvents } from "../records/events";
import { buildThreads } from "../records/threads";
import { pluginRoot, walkDirectoryFiles } from "../storage/files";
import { captureAnchor, copies } from "./anchor-capture";
import { parseSourceDocument } from "./html";
import { composePageFromSnapshots, readLayerPackages } from "./layer";
import { pagePassages } from "./passages";
import { type ComposedRegistry, EMPTY_COMPOSED_REGISTRY } from "./registry";

describe("source/passages and source/anchor-capture", () => {
  it("keeps whole characters around a quote", () => {
    const balloons = "🎈".repeat(40);
    const document = parseSourceDocument(
      `<!doctype html><html><head><title>T</title></head><body><p id="p">${balloons}target${balloons}</p></body></html>`,
    );
    const captured = captureAnchor(document, EMPTY_COMPOSED_REGISTRY, "target", null);
    expect(Result.getOrThrow(captured).anchor).toMatchObject({
      prefix: "🎈".repeat(24),
      suffix: "🎈".repeat(24),
    });
  });

  it("separates quoted words at an explicit line break", () => {
    const document = parseSourceDocument(
      "<main><p id='line'>Short label here<br>Then a second line.</p></main>",
    );
    expect(pagePassages(document).text).toBe("Short label here Then a second line.");
  });

  it("shows no space before a closing mark or after an opening one across element edges", () => {
    const document = parseSourceDocument(
      '<main><lf-option id="punctuated"><strong>Leave it</strong>; the send keeps ' +
        "<code>Foo</code>'s place (<code>beta</code>).</lf-option>" +
        '<lf-option id="chipped"><small class="lf-tag">recommended</small>' +
        "<strong>Apply</strong>Ship it.</lf-option>" +
        '<lf-option id="quoted"><small class="lf-tag">recommended</small>' +
        '<strong>"Update" for mixed input</strong></lf-option></main>',
    );
    expect(pagePassages(document).text).toBe(
      "Leave it; the send keeps Foo's place (beta). recommended Apply Ship it. " +
        'recommended "Update" for mixed input',
    );
  });

  it("quotes data-widget prose members without admitting hidden source or excluded subtrees", () => {
    const registry: ComposedRegistry = {
      ...EMPTY_COMPOSED_REGISTRY,
      $modules: { "lf-source": "widgets/lf-source.js" },
      "lf-source": { content: "data" },
      "lf-remark": { content: "markup", owners: ["lf-source"] },
    };
    const document = parseSourceDocument(
      '<p>Before.</p><lf-source id="source"><pre>Hidden source ' +
        "<lf-remark>Still source.</lf-remark></pre>" +
        '<lf-remark id="remark">A <em>readable</em> remark.</lf-remark>' +
        "<aside>Undeclared body.</aside></lf-source><p>After.</p>",
    );
    expect(pagePassages(document, registry).text).toBe(
      "Before. A readable remark. After.",
    );

    // A member declaration does not reopen an excluded subtree.
    const hidden = parseSourceDocument(
      '<div class="lf-ui"><lf-source><lf-remark>Hidden remark.</lf-remark></lf-source></div>',
    );
    expect(pagePassages(hidden, registry).text).toBe("");
  });

  it("resolves every standing seed anchor in examples/**/*.jsonl unambiguously against its page", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const examplesDir = pathService.join(root, "examples");
        const defaultManifestPath = pathService.join(examplesDir, "layer.json");

        const walked = yield* walkDirectoryFiles(examplesDir, {
          regularFilesOnly: true,
        });
        const jsonlFiles = walked
          .filter((entry) => entry.relPath.endsWith(".jsonl"))
          .sort((a, b) => a.relPath.localeCompare(b.relPath));
        expect(jsonlFiles.length).toBeGreaterThan(0);

        for (const entry of jsonlFiles) {
          const jsonlPath = entry.fullPath;
          const stemPath = jsonlPath.slice(0, -".jsonl".length);
          const htmlPath = `${stemPath}.html`;
          const relLabel = `examples/${entry.relPath}`;
          expect(
            yield* fs.exists(htmlPath),
            `missing HTML companion for ${relLabel}`,
          ).toBe(true);

          const manifests = yield* Effect.filter(
            [`${stemPath}.layer.json`, defaultManifestPath],
            (path) => fs.exists(path),
          );
          const manifestPath = manifests[0]!;
          const packageNames = JSON.parse(
            yield* fs.readFileString(manifestPath),
          ) as ReadonlyArray<string>;
          const packages = yield* readLayerPackages(
            { packages: [...packageNames] },
            root,
          );

          const overlayDir = `${stemPath}.page`;
          const overlayPath = pathService.join(overlayDir, "registry.json");
          const rawPageRegistry = (yield* fs.exists(overlayPath))
            ? yield* fs.readFileString(overlayPath)
            : undefined;
          const overlayWidgetsDir = pathService.join(overlayDir, "widgets");
          const pageWidgets = (yield* fs.exists(overlayWidgetsDir))
            ? (yield* fs.readDirectoryEntries(overlayWidgetsDir))
                .filter((w) => w.type === "File" && /^lf-.*\.js$/.test(w.name))
                .map((w) => `page/widgets/${w.name}`)
                .sort()
            : [];
          const composed = yield* composePageFromSnapshots({
            packages,
            packageNames,
            rawPageRegistry,
            pageRegistryPath: overlayPath,
            pageWidgets,
            layerPath: manifestPath,
          });

          const document = parseSourceDocument(yield* fs.readFileString(htmlPath));
          const reading = pagePassages(document, composed.registry);
          const events = parseEvents(yield* fs.readFile(jsonlPath)).filter(
            (ev) => ev.kind !== "action",
          );
          const threads = buildThreads(events, { within: new Map() });

          for (const [threadId, thread] of threads) {
            const anchor = thread.anchor;
            if (anchor === null) continue;
            const section = anchor.element ?? null;
            if (section !== null) {
              expect(
                document.ids.has(section),
                `${relLabel} thread ${threadId}: missing section ${JSON.stringify(section)}`,
              ).toBe(true);
            }
            const quote = anchor.quote;
            if (!quote) continue;
            expect(
              copies(reading, quote, section),
              `${relLabel} thread ${threadId}: ${JSON.stringify(quote)} in section ${JSON.stringify(section)}`,
            ).toHaveLength(1);
          }
        }
      }).pipe(Effect.provide(BunServices.layer)),
    );
  });
});
