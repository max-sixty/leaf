/**
 * Real-Chromium `package check --render` tests: missing-example advice and
 * distinct per-layout screens, clean starter widgets, and failing pressed
 * controls (`press-threw`) while leaving-page controls stay contained.
 *
 * @module-tag integration
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { runMainCli } from "../commands/cli-test-helpers";
import { writeFiles } from "../platform/fs-test-helpers";
import {
  addTestWidget,
  GIVER_REGISTRY,
  readWidgetFixture,
} from "../source/journey-test-helpers";

interface PackageCheckReport {
  readonly status: number;
  readonly findings: ReadonlyArray<{
    readonly code: string;
    readonly at?: string;
    readonly severity: string;
    readonly text: string;
    readonly values: Readonly<Record<string, unknown>>;
  }>;
  readonly browser: {
    readonly asked: ReadonlyArray<string>;
    readonly ran: ReadonlyArray<string>;
    readonly browser: string | null;
    readonly screenshots?: {
      readonly directory: string;
      readonly views: ReadonlyArray<{
        readonly shows: string;
        readonly files: ReadonlyArray<string>;
      }>;
    };
  } | null;
}

const chromiumExecutable = Effect.promise(() =>
  import("playwright-core").then((pw) => pw.chromium.executablePath()),
);

const widgetFindings = (
  pkgDir: string,
  env: Readonly<Record<string, string | undefined>>,
) =>
  Effect.gen(function* () {
    const ran = yield* runMainCli(["package", "check", pkgDir, "--render"], {
      env: { ...env },
    });
    const report = JSON.parse(ran.stdout) as PackageCheckReport;
    assert.deepStrictEqual(
      report.browser?.ran,
      ["widget quality"],
      ran.stdout + ran.stderr,
    );
    return report.findings;
  });

/** Declares the `throws-on-data` fixture as `<lf-rooms>`. */
const roomsRegistry = (examples: { readonly examples?: unknown } = {}) => ({
  $data: {
    contracts: {
      rooms: {
        description: "The names of the rooms.",
        schema: { type: "array", items: { type: "string" }, ...examples },
      },
    },
  },
  "lf-rooms": {
    description: "Lists the rooms.",
    attributes: { required: ["id"] },
    content: "empty",
    inputs: { rooms: { contract: "rooms", source: "source", property: "rooms" } },
    example: '<lf-rooms id="rooms" source="rooms"></lf-rooms>',
  },
});

describe("render/widget-quality (`package check --render`)", () => {
  it.live("reports missing-example advice and saves distinct screens per layout", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wq-screens-" });
      const pkg = pathService.join(tmp, "package");
      const drawn = ["lf-first", "lf-second", "lf-third"] as const;
      for (const widget of ["lf-bare", ...drawn]) {
        yield* addTestWidget(pkg, widget, true);
      }
      const registryPath = pathService.join(pkg, "registry.json");
      const registry = JSON.parse(yield* fs.readFileString(registryPath)) as Record<
        string,
        Record<string, unknown>
      >;
      delete registry["lf-bare"]!["example"];
      yield* fs.writeFileString(registryPath, JSON.stringify(registry));

      const headlessShell = yield* chromiumExecutable;
      const ran = yield* runMainCli(["package", "check", pkg, "--render"], {
        env: {
          XDG_STATE_HOME: pathService.join(tmp, "state"),
          LEAF_BROWSER_EXECUTABLE: headlessShell,
        },
      });
      assert.strictEqual(ran.exitCode, 0, ran.stderr || ran.stdout);
      const report = JSON.parse(ran.stdout) as PackageCheckReport;
      assert.strictEqual(report.status, 0);
      assert.isNotNull(report.browser);
      const screens = report.browser!.screenshots!;
      assert.isDefined(screens);
      assert.deepStrictEqual(
        {
          asked: report.browser!.asked,
          ran: report.browser!.ran,
          browser: report.browser!.browser,
        },
        {
          asked: ["widget quality"],
          ran: ["widget quality"],
          browser: headlessShell,
        },
      );

      const shows = new Map<string, string>();
      for (const view of screens.views) {
        for (const file of view.files) {
          shows.set(file, view.shows);
        }
      }
      const actualFiles = (yield* fs.readDirectory(screens.directory)).sort();
      assert.deepStrictEqual(actualFiles, [...shows.keys()].sort());

      for (const layout of ["column", "workspace"] as const) {
        const named: Array<string> = [];
        for (const label of shows.values()) {
          if (label.endsWith(` the worked examples draw, in the ${layout} layout`)) {
            for (const match of label.matchAll(/<(lf-[a-z-]+)>/g)) {
              named.push(match[1]!);
            }
          }
        }
        assert.deepStrictEqual(
          named.sort(),
          [...drawn].sort(),
          JSON.stringify(screens),
        );
      }

      const images = new Set<string>();
      for (const name of shows.keys()) {
        const bytes = yield* fs.readFile(pathService.join(screens.directory, name));
        images.add(Buffer.from(bytes).toString("base64"));
      }
      assert.strictEqual(images.size, shows.size);
      assert.deepStrictEqual(
        report.findings.map((f) => [f.code, f.at, f.severity]),
        [["example", "<lf-bare>", "warning"]],
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("starter widgets from `package init --widget` leave nothing to advise", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wq-starter-" });
      const pkg = pathService.join(tmp, "package");
      const env = {
        XDG_STATE_HOME: pathService.join(tmp, "state"),
        LEAF_BROWSER_EXECUTABLE: yield* chromiumExecutable,
      };
      const init = yield* runMainCli(
        ["package", "init", pkg, "--widget", "lf-one", "--widget", "lf-two"],
        { env },
      );
      assert.strictEqual(init.exitCode, 0, init.stderr || init.stdout);
      assert.deepStrictEqual(yield* widgetFindings(pkg, env), []);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "draws an example with its contract's first one, and says where there is none",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wq-data-" });
        const pkg = pathService.join(tmp, "package");
        yield* writeFiles(pkg, {
          "registry.json": JSON.stringify(roomsRegistry()),
          "widgets/lf-rooms.js": yield* readWidgetFixture("throws-on-data"),
        });
        const env = {
          XDG_STATE_HOME: pathService.join(tmp, "state"),
          LEAF_BROWSER_EXECUTABLE: yield* chromiumExecutable,
        };
        assert.deepStrictEqual(
          (yield* widgetFindings(pkg, env)).map((f) => [
            f.code,
            f.at,
            f.values["contract"],
          ]),
          [["example-without-data", "<lf-rooms>", "rooms"]],
        );

        yield* writeFiles(pkg, {
          "registry.json": JSON.stringify(
            roomsRegistry({ examples: [["Attic", "Barn"]] }),
          ),
        });
        const [thrown, ...others] = yield* widgetFindings(pkg, env);
        assert.deepStrictEqual(others, []);
        assert.strictEqual(thrown!.code, "unreadable-examples");
        assert.include(String(thrown!.values["error"]), "no way to draw Attic, Barn");

        yield* writeFiles(pkg, {
          "registry.json": JSON.stringify(
            roomsRegistry({ examples: [["Attic"], "Barn"] }),
          ),
        });
        const wrong = yield* runMainCli(["package", "check", pkg], { env });
        assert.deepStrictEqual(
          (JSON.parse(wrong.stdout) as PackageCheckReport).findings.map((f) => f.code),
          ["contract-example"],
        );

        // Refusing text that only the contract's example gave is no fault of the widget's,
        // and its example can give it text it reads.
        const { "lf-rooms": declared } = roomsRegistry();
        const text = { ...declared.inputs.rooms, contract: "text-document" };
        const module = (yield* readWidgetFixture("throws-on-data"))
          .replaceAll("rooms:", "value:")
          .replace("h.props.rooms", "h.props.value")
          .replace("if (rooms)", 'if (rooms && String(rooms) !== "Attic")')
          .replace('rooms.join(", ")', "String(rooms)");
        const given = {
          ...declared,
          content: "data",
          inputs: { value: { ...text, property: "value" } },
        };
        yield* writeFiles(pkg, {
          "registry.json": JSON.stringify({ "lf-rooms": given }),
          "widgets/lf-rooms.js": module,
        });
        const [refused, ...rest] = yield* widgetFindings(pkg, env);
        assert.deepStrictEqual(rest, []);
        assert.strictEqual(refused!.code, "unreadable-examples");
        assert.include(refused!.text, "leave what the widget says");

        const example =
          '<lf-rooms id="rooms"><script type="text/plain">Attic</script></lf-rooms>';
        yield* writeFiles(pkg, {
          "registry.json": JSON.stringify({ "lf-rooms": { ...given, example } }),
        });
        assert.deepStrictEqual(yield* widgetFindings(pkg, env), []);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("holds the outputs a press publishes to the widget's declaration", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wq-outputs-" });
      const pkg = pathService.join(tmp, "package");
      yield* writeFiles(pkg, {
        "registry.json": JSON.stringify({
          ...GIVER_REGISTRY,
          "lf-untold": {
            description: "Publishes outputs it never declared.",
            content: "empty",
            example: "<lf-untold></lf-untold>",
          },
        }),
        "widgets/lf-giver.js": yield* readWidgetFixture("output-on-press"),
        "widgets/lf-untold.js": yield* readWidgetFixture("output-on-press"),
      });
      const findings = yield* widgetFindings(pkg, {
        XDG_STATE_HOME: pathService.join(tmp, "state"),
        LEAF_BROWSER_EXECUTABLE: yield* chromiumExecutable,
      });
      assert.deepStrictEqual(
        findings.map((f) => `${f.code} ${f.at} ${String(f.values["output"])}`).sort(),
        [
          "invalid-output <lf-giver id=giver> pick",
          "invalid-output <lf-giver id=giver> picked",
          "invalid-output <lf-untold> pick",
          "invalid-output <lf-untold> picked",
        ],
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "fails a widget whose parts take no comment, since its prefixes leave them out",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wq-parts-" });
        const pkg = pathService.join(tmp, "package");
        yield* addTestWidget(pkg, "lf-room", true);
        yield* fs.writeFileString(
          pathService.join(pkg, "widgets", "lf-room.js"),
          yield* readWidgetFixture("picked-part"),
        );
        const registryPath = pathService.join(pkg, "registry.json");
        const registry = JSON.parse(yield* fs.readFileString(registryPath)) as Record<
          string,
          Record<string, unknown>
        >;
        registry["lf-room"]!["visual"] = { prefixes: ["seat:"] };
        yield* fs.writeFileString(registryPath, JSON.stringify(registry));

        const findings = yield* widgetFindings(pkg, {
          XDG_STATE_HOME: pathService.join(tmp, "state"),
          LEAF_BROWSER_EXECUTABLE: yield* chromiumExecutable,
        });
        assert.deepStrictEqual(
          findings
            .filter(({ code }) => code === "visual-parts")
            .map(({ severity, values }) => [severity, values["problems"]]),
          [
            [
              "error",
              [{ kind: "unadmitted-parts", parts: ["thing:sofa", "thing:table"] }],
            ],
          ],
          JSON.stringify(findings),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("fails controls that throw when pressed without leaving the page", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-wq-press-" });
      const pkg = pathService.join(tmp, "package");
      const env = {
        XDG_STATE_HOME: pathService.join(tmp, "state"),
        LEAF_BROWSER_EXECUTABLE: yield* chromiumExecutable,
      };
      const init = yield* runMainCli(
        [
          "package",
          "init",
          pkg,
          "--widget",
          "lf-deletion",
          "--widget",
          "lf-leaving",
          "--widget",
          "lf-verdict",
          "--widget",
          "lf-sound",
        ],
        { env },
      );
      assert.strictEqual(init.exitCode, 0, init.stderr || init.stdout);

      const verdictPath = pathService.join(pkg, "widgets", "lf-verdict.ts");
      const verdictSource = yield* fs.readFileString(verdictPath);
      yield* fs.writeFileString(
        verdictPath,
        verdictSource.replace("RecordAction.make(", "RecordAction.record("),
      );
      yield* fs.writeFileString(
        pathService.join(pkg, "widgets", "lf-deletion.ts"),
        yield* readWidgetFixture("reasonless-deletion"),
      );
      yield* fs.writeFileString(
        pathService.join(pkg, "widgets", "lf-leaving.ts"),
        yield* readWidgetFixture("page-leaving-controls"),
      );

      const findings = yield* widgetFindings(pkg, env);
      const summary = findings
        .map((f) => `${f.code}|${f.at ?? ""}|${String(f.values["control"] ?? "")}`)
        .sort();
      assert.deepStrictEqual(
        summary,
        [
          "press-threw|<lf-deletion id=deletion>|Reason",
          "press-threw|<lf-verdict id=verdict>|Yes",
          // The types name the same fault, and the widgets are still drawn and pressed.
          "type-error||",
        ],
        JSON.stringify(findings),
      );
      const reported = new Map(
        findings.map((f) => [f.at ?? "", String(f.values["text"] ?? "")]),
      );
      assert.include(
        reported.get("<lf-verdict id=verdict>")!,
        ".record is not a function",
      );
      assert.include(
        reported.get("<lf-deletion id=deletion>")!,
        'no reason may be "Example"',
      );
      assert.isTrue(
        findings.every((f) => f.severity === "error"),
        JSON.stringify(findings),
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
