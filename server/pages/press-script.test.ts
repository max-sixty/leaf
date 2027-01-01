/** A press whose verb `runs` a script of the package that declares its widget. */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { LiveAgentsLayer } from "../agents/live-layer";
import { eventually as whenever } from "../agents/test-helpers";
import { activateSource } from "../records/activation";
import { readEvents } from "../records/events";
import {
  inDirectory,
  noopWakeLayer,
  requests,
  SharedServingRuntimeLayer,
} from "../serving/serving-test-helpers";
import { startManagedPageServer, startTemporaryPageServer } from "./hosting";
import { cmdPackageCheck, cmdPackageInit, cmdPackageInstall } from "./packages";
import { cmdInit } from "./vendoring";

const eventually = <A, E, R>(read: Effect.Effect<A | undefined, E, R>) =>
  whenever(read).pipe(Effect.timeout("20 seconds"));

/** The kinds of the events that woke the page's agent. */
const woken: Array<string> = [];

const layer = (env: { readonly XDG_STATE_HOME: string }) =>
  Layer.mergeAll(
    SharedServingRuntimeLayer,
    noopWakeLayer({
      wakePage: (_page, { kind }) => Effect.sync(() => void woken.push(kind)),
    }),
  ).pipe(
    Layer.provideMerge(LiveAgentsLayer),
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
    Layer.provideMerge(BunServices.layer),
  );

const PAGE = `<!doctype html><html lang="en"><head><title>P</title></head>
<body><main><h1 id="h">Runs</h1><lf-runner id="r"></lf-runner></main></body></html>`;

/** A package whose `<lf-runner>` runs `scripts/note.ts`, which writes its arguments beside
 *  the page and exits 3 where the press says `bad`. */
const makePackage = Effect.fnUntraced(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* cmdPackageInit(root, ["lf-runner"]);
  const path = `${root}/registry.json`;
  const registry = JSON.parse(yield* fs.readFileString(path));
  const { question: _question, ...declared } = registry["lf-runner"];
  const go = {
    detail: { properties: { n: { type: "string" } }, required: ["n"] },
    unit: "n",
    runs: "note.ts",
  };
  registry["lf-runner"] = { ...declared, verbs: { go } };
  yield* fs.writeFileString(path, JSON.stringify(registry));
  yield* fs.makeDirectory(`${root}/scripts`, { recursive: true });
  yield* fs.writeFileString(
    `${root}/scripts/note.ts`,
    `import { appendFileSync, readFileSync } from "node:fs";
const [page, id] = process.argv.slice(2);
appendFileSync(page + "/../ran.jsonl", JSON.stringify([page, id]) + "\\n");
const event = readFileSync(page + "/events.jsonl", "utf8").split("\\n").filter(Boolean)
  .map((line) => JSON.parse(line)).find((one) => one.id === id);
if (event.detail.n === "bad") {
  console.error("bad press");
  process.exit(3);
}
`,
  );
  yield* cmdPackageInstall(root);
  return registry;
});

const makePage = Effect.fnUntraced(function* (
  dir: string,
  name: string,
  selected: ReadonlyArray<string> = ["runner"],
) {
  const fs = yield* FileSystem.FileSystem;
  const page = `${dir}/${name}`;
  yield* fs.makeDirectory(page, { recursive: true });
  yield* cmdInit(page, { selected });
  yield* fs.writeFileString(`${page}/index.html`, PAGE);
  assert.isNull((yield* activateSource(page)).error);
  return page;
});

const press = (n: string, attempt: string) => ({
  kind: "action",
  revision: 1,
  widget: "r",
  verb: "go",
  detail: { n },
  attempt: attempt.padEnd(16, "-"),
});

describe("pages/press-script", () => {
  it.live(
    "runs the script once for each press on a served page, and tells the agent of one that failed",
    () =>
      inDirectory(layer, (dir) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* makePackage(`${dir}/runner`);
          const page = yield* makePage(dir, "page");
          const { post, get } = requests(
            yield* startManagedPageServer(page, {
              host: "127.0.0.1",
              bind: "127.0.0.1",
              lifetime: "persistent",
            }),
          );
          const ran = fs.readFileString(`${dir}/ran.jsonl`).pipe(
            Effect.map((text) =>
              text
                .trim()
                .split("\n")
                .map((line) => JSON.parse(line)),
            ),
            Effect.orElseSucceed((): Array<unknown> => []),
          );
          woken.length = 0;

          const [status, first] = yield* post("/api/event", press("a", "one"));
          assert.deepStrictEqual([status, first["needs_reply"]], [200, false]);
          const { id } = first["event"];
          yield* eventually(ran.pipe(Effect.map((all) => all[0])));
          // The browser sends an act again where the answer was lost.
          assert.strictEqual(
            (yield* post("/api/event", press("a", "one")))[1]["event"].id,
            id,
          );

          const undo = { kind: "undo", undoes: id, attempt: "two".padEnd(16, "-") };
          const [refused, why] = yield* post("/api/event", undo);
          assert.deepStrictEqual(
            [refused, why["findings"][0].code],
            [400, "ran-script"],
          );
          const state = yield* get("/api/state").pipe(
            Effect.flatMap((answer) => Effect.promise(() => answer.text())),
          );
          assert.include(state, '"undo":[]');
          assert.deepStrictEqual(woken, []);

          const bad = (yield* post("/api/event", press("bad", "three")))[1]["event"].id;
          const error = yield* eventually(
            readEvents(page).pipe(
              Effect.map((events) => events.find(({ kind }) => kind === "error")),
            ),
          );
          const text = String(error["text"]);
          assert.strictEqual(
            text,
            `<lf-runner> ran note.ts for the user's press ${bad}, which failed: exit 3. bad press`,
          );
          yield* eventually(Effect.sync(() => woken[0]));
          assert.deepStrictEqual(woken, ["error"]);
          assert.deepStrictEqual(yield* ran, [
            [page, id],
            [page, bad],
          ]);

          // A page's copy of a package it selects by path leaves its scripts out.
          const path = (yield* Path.Path).relative(process.cwd(), `${dir}/runner`);
          const copied = requests(
            yield* startManagedPageServer(yield* makePage(dir, "copied", [path]), {
              host: "127.0.0.1",
              bind: "127.0.0.1",
              lifetime: "persistent",
            }),
          );
          yield* copied.post("/api/event", press("a", "one"));
          const lacking = yield* eventually(
            readEvents(`${dir}/copied`).pipe(
              Effect.map((events) => events.find(({ kind }) => kind === "error")),
            ),
          );
          assert.include(String(lacking["text"]), "install the package");
        }),
      ),
  );

  it.live("runs nothing from a temporary server or a live sample", () =>
    inDirectory(layer, (dir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* makePackage(`${dir}/runner`);
        // `leaf page try`, `page check` and developer previews serve this way.
        const temporary = requests(
          yield* startTemporaryPageServer(yield* makePage(dir, "copy")),
        );
        const page = requests(
          yield* startManagedPageServer(yield* makePage(dir, "page"), {
            host: "127.0.0.1",
            bind: "127.0.0.1",
            lifetime: "persistent",
          }),
        );
        const sample = yield* page.post("/api/samples", { source: PAGE });
        const inside = new URL(sample[1]["url"], "http://leaf").pathname;
        const within = inside.slice(inside.indexOf("/api/samples/")).replace(/\/$/, "");
        for (const [post, path] of [
          [temporary.post, "/api/event"],
          [page.post, `${within}/api/event`],
        ] as const) {
          const [status, body] = yield* post(path, press("a", "one"));
          assert.deepStrictEqual(
            [status, body["ok"]],
            [200, true],
            JSON.stringify(body),
          );
        }
        // A press on the page itself, whose script has run, shows the others' would have.
        yield* page.post("/api/event", press("a", "one"));
        const ran = yield* eventually(
          fs
            .readFileString(`${dir}/ran.jsonl`)
            .pipe(Effect.orElseSucceed(() => undefined)),
        );
        assert.lengthOf(ran.trim().split("\n"), 1);
        assert.include(ran, `"${dir}/page"`);
      }),
    ),
  );

  it.live("refuses a declaration no script can answer", () =>
    inDirectory(layer, (dir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = `${dir}/runner`;
        const registry = yield* makePackage(root);
        const said = (yield* cmdPackageCheck(root)).findings.map(({ text }) => text);
        assert.notInclude(said.join("\n"), "note.ts");

        // A page's own registry has no scripts.
        const page = yield* makePage(dir, "page");
        yield* fs.makeDirectory(`${page}/page/widgets`, { recursive: true });
        yield* fs.copyFile(
          `${root}/widgets/lf-runner.ts`,
          `${page}/page/widgets/lf-runner.ts`,
        );
        yield* fs.writeFileString(
          `${page}/page/registry.json`,
          JSON.stringify({ "lf-runner": registry["lf-runner"] }),
        );
        assert.include(
          String((yield* activateSource(page)).error),
          "`runs` a script, which only a package has",
        );

        const both = structuredClone(registry);
        both["lf-runner"].verbs.go.task = true;
        yield* fs.writeFileString(`${root}/registry.json`, JSON.stringify(both));
        assert.include(
          (yield* cmdPackageCheck(root)).findings[0]!.text,
          "cannot declare both `task` and `runs`",
        );

        const asks = structuredClone(registry);
        asks["lf-runner"].question = "go";
        asks["lf-runner"].verbs.go = { record: { attr: "n" }, runs: "note.ts" };
        asks["lf-runner"].attributes.properties = { n: { type: "string" } };
        yield* fs.writeFileString(`${root}/registry.json`, JSON.stringify(asks));
        assert.include(
          (yield* cmdPackageCheck(root)).findings[0]!.text,
          "and that `runs` no script",
        );

        yield* fs.writeFileString(`${root}/registry.json`, JSON.stringify(registry));
        yield* fs.remove(`${root}/scripts/note.ts`);
        const missing = "verb `go` runs note.ts, which is not in";
        const checked = yield* cmdPackageCheck(root);
        assert.strictEqual(checked.status, 1);
        assert.include(checked.findings[0]!.text, missing);
        const installed = yield* cmdPackageInstall(root).pipe(Effect.flip);
        assert.include(String((installed as { reason?: string }).reason), missing);
      }),
    ),
  );
});
