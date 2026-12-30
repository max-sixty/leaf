import { assert, describe, it } from "@effect/vitest";
import { Result } from "effect";
import {
  lintPackage,
  packageImportedSheets,
  packageLintContext,
  unsetProperties,
} from "./package-lint";
import { composeRegistry, declarationWarnings } from "./registry";

const enc = (text: string) => new TextEncoder().encode(text);

const pkgFrom = (files: Record<string, string>, root = "/tmp/demo-pkg") => ({
  root,
  bytes: new Map(Object.entries(files).map(([k, v]) => [k, enc(v)])),
  registryText: files["registry.json"],
});

describe("source/package-lint", () => {
  it("tracks transitive @import sheet roles, skips vendor/, and applies bound: end widget options", () => {
    const pkg = pkgFrom({
      "registry.json": JSON.stringify({
        "lf-feed": {
          description: "Live feed.",
          scrollable: "end",
          example: '<lf-feed id="f"></lf-feed>',
        },
      }),
      "chrome.css": '@import "./styles/chrome-part.css";\n',
      "styles/chrome-part.css":
        "@media (width <= 40rem) { [part~='panel'] { --lf-r: 4px; } }\n",
      "widget-shadow.css": '@import "./styles/shadow-part.css";\n',
      "styles/shadow-part.css": "button { color: inherit; }\n",
      "defaults.css": "lf-feed { color red; margin: 0; }\n",
      "vendor/third-party.css": "@media (max-width: 600px) { div { z-index: 999; } }\n",
      "vendor/third-party.js": "localStorage.setItem('a', 'b');\n",
      "widgets/lf-feed.js":
        'export function bump(el) { el.scrollTo({ top: 999, behavior: "instant" }); }\n',
    });

    const ctx = packageLintContext(pkg);
    assert.deepStrictEqual(
      ctx.chromeSheets,
      new Set(["chrome.css", "styles/chrome-part.css"]),
    );
    assert.deepStrictEqual(
      ctx.shadowSheets,
      new Set(["widget-shadow.css", "styles/shadow-part.css"]),
    );
    assert.deepStrictEqual(
      packageImportedSheets(pkg.bytes, pkg.root, ["defaults.css"]),
      new Set(["defaults.css"]),
    );

    const findings = lintPackage(pkg);
    assert.deepStrictEqual(
      findings.map((f) => [f.code, f.values?.["sheet"] ?? f.values?.["file"]]),
      [
        ["css-dropped", "/tmp/demo-pkg/defaults.css"],
        ["css-widget-shadow-scoped", "/tmp/demo-pkg/styles/shadow-part.css"],
        ["js-scroll-write", "/tmp/demo-pkg/widgets/lf-feed.js"],
      ],
    );
  });

  it("reports unset-property advice across package sheets excluding composed and runtime properties", () => {
    const pkg = pkgFrom({
      "defaults.css":
        "lf-box {\n  color: var(--missing-a);\n  background: var(--from-rt);\n  border-color: var(--from-composed);\n  outline-color: var(--missing-a);\n}\n",
    });
    const composedFiles = new Map([
      ["/theme.css", { data: enc(":root { --from-composed: #fff; }\n") }],
    ]);
    const runtimeProps = {
      names: new Set(["--from-rt"]),
      prefixes: ["--lf-shot-"],
    };

    const found = unsetProperties(pkg, composedFiles, runtimeProps);
    assert.strictEqual(found.length, 1);
    assert.strictEqual(found[0]!.code, "unset-property");
    assert.strictEqual(found[0]!.severity, "warning");
    assert.deepStrictEqual(found[0]!.values, {
      sheet: "/tmp/demo-pkg/defaults.css",
      property: "--missing-a",
      rows: [2, 5],
    });
    assert.include(found[0]!.text, "on lines 2, 5");
  });

  it("reports declaration advice for undeclared-event-kind and position-container", () => {
    const pkgDeclarations = {
      $events: {
        handling: { "future-event": [{ text: "Handle future event." }] },
        answering: { "future-answer": [{ text: "Answer future." }] },
      },
      "lf-board": {
        description: "Board.",
        content: "members",
        verbs: {
          move: { record: { kind: "position", within: "lf-nowhere" } },
        },
        example: '<lf-board id="b"></lf-board>',
      },
      "lf-lane": {
        description: "Lane.",
        owners: ["lf-board"],
        content: "members",
        example: '<lf-lane id="l"></lf-lane>',
      },
      "lf-card": {
        description: "Card.",
        owners: ["lf-lane"],
        example: '<lf-card id="c"></lf-card>',
      },
      "lf-lonely": {
        description: "Lonely reorderable.",
        content: "members",
        verbs: {
          sort: { record: { kind: "position", within: "lf-nowhere" } },
        },
        example: '<lf-lonely id="x"></lf-lonely>',
      },
    };
    const baseFacts = {
      $languages: { names: [], paths: {} },
      $tones: { names: [] },
      $data: { description: "Contracts.", contracts: {} },
      $reactions: { emoji: [] },
    };
    const composed = composeRegistry({
      layerDeclarations: [baseFacts, pkgDeclarations],
      packageNames: [],
      widgetPaths: ["widgets/lf-board.js", "widgets/lf-lonely.js"],
      source: "test/registry.json",
    });
    assert.isTrue(Result.isSuccess(composed));
    const { registry } = Result.getOrThrow(composed);

    const advice = declarationWarnings(pkgDeclarations, registry, "test/registry.json");
    assert.deepStrictEqual(
      advice.map((f) => [f.code, f.at, f.severity]),
      [
        ["undeclared-event-kind", undefined, "warning"],
        ["undeclared-event-kind", undefined, "warning"],
        ["position-container", "<lf-board>", "warning"],
        ["position-container", "<lf-lonely>", "warning"],
      ],
    );
    assert.strictEqual(advice[0]!.values?.["key"], "handling");
    assert.strictEqual(advice[1]!.values?.["key"], "answering");
    assert.deepStrictEqual(advice[2]!.values?.["containers"], ["lf-board", "lf-lane"]);
    assert.include(advice[2]!.text, "to <lf-board> or <lf-lane>");
    assert.deepStrictEqual(advice[3]!.values?.["containers"], []);
    assert.include(advice[3]!.text, "to this widget's own tag");
  });
});
