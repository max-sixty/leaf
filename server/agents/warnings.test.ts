import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path, type Scope } from "effect";
import { runMainCli } from "../commands/cli-test-helpers";
import type { WholePageState } from "../commands/page-state";
import { FileLock } from "../platform/file-lock";
import { answerRef } from "../records/tasks";
import { starterWidgetModule } from "../pages/packages";
import { activateCheckedEvent } from "../records/activation";
import { checkSource } from "../records/source-checks";
import { withPageTransaction } from "../records/transaction";
import { SERVICE, SERVICE_FILE } from "../serving/service-record";
import { sourceReading } from "../source/data";
import { EMPTY_COMPOSED_REGISTRY } from "../source/registry";
import { RevisionCache } from "../source/revisions";
import { canonicalPath } from "../storage/files";

interface Told {
  readonly id: string;
  readonly source_error?: string | null;
  readonly findings?: ReadonlyArray<{
    readonly code: string;
    readonly at?: string;
    readonly text?: string;
    readonly values: Readonly<Record<string, unknown>>;
  }>;
}

const document = (main: string, head = "") =>
  `<!doctype html><html lang="en"><head><title>Plan</title>${head}</head><body>${main}</body></html>`;

/** A page the CLI made, with the CLI and the user's side of its log. */
const makePage = (main: string, packages: ReadonlyArray<string> = []) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const dir = yield* canonicalPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "leaf-advice-" }),
    );
    const page = pathService.join(dir, "page");
    const run = (...args: ReadonlyArray<string>) =>
      runMainCli(args, {
        env: {
          XDG_STATE_HOME: pathService.join(dir, "state"),
          CLAUDE_CODE_SESSION_ID: "advice-1",
          CLAUDE_PID: String(process.pid),
          // What a check says of the source takes no drawing, so none waits for a browser.
          LEAF_BROWSER_EXECUTABLE: pathService.join(dir, "no-browser"),
        },
      }).pipe(
        Effect.map(({ exitCode, stdout, stderr }): Told => {
          assert.strictEqual(exitCode, 0, stderr || stdout);
          const told: Told = JSON.parse(stdout);
          if (told.findings === undefined) return told;
          const findings = told.findings.filter(({ code }) => code !== "no-browser");
          return { ...told, findings };
        }),
        Effect.scoped,
      );
    const write = (html: string) =>
      fs.writeFileString(pathService.join(page, "index.html"), html);
    const heard = (told: Told) =>
      (told.findings ?? []).map(({ code, values }) => [
        code,
        values["thread"] ?? values["element"],
      ]);
    const user = (event: Readonly<Record<string, unknown>>) =>
      withPageTransaction(page, {}, (txn) =>
        txn.appendAdmitted({ author: "user", ...event }),
      ).pipe(
        Effect.map(({ record }) => record.id),
        Effect.provide(Layer.mergeAll(FileLock.layer, RevisionCache.layer)),
      );
    yield* run(
      "page",
      "init",
      page,
      ...packages.flatMap((name) => ["--package", name]),
    );
    yield* write(document(main));
    yield* run("page", "publish", page, "--text", "First");
    return { page, run, write, heard, user };
  });

const scoped = <A, E>(
  effect: Effect.Effect<A, E, Layer.Success<typeof BunServices.layer> | Scope.Scope>,
) => effect.pipe(Effect.scoped, Effect.provide(BunServices.layer));

describe("agents/warnings", () => {
  it.live(
    "names a thread the change moved and words the user's edit hides, in the check and the first reply",
    () =>
      scoped(
        Effect.gen(function* () {
          const main = (part: string, day: string, attrs = "") =>
            `<p id="intro">The feeder needs a ${part}.</p>` +
            `<lf-draft id="note"${attrs}><pre>It moves on ${day}.</pre></lf-draft>`;
          const { page, run, write, heard, user } = yield* makePage(
            main("steel bracket", "Monday"),
          );
          const thread = (...args: ReadonlyArray<string>) =>
            run("thread", "create", page, "--title", "T", "--text", "x", ...args);
          const reply = (id: string, ...args: ReadonlyArray<string>) =>
            run("thread", "reply", page, id, "--text", "Done.", ...args);
          const check = run("page", "check", page).pipe(Effect.map(heard));
          const quoted = (yield* thread("--quote", "steel bracket")).id;
          const other = (yield* thread()).id;
          yield* user({
            kind: "action",
            revision: 1,
            widget: "note",
            verb: "edit",
            detail: { value: "It moves on Tuesday." },
          });

          yield* write(document(main("copper hinge", "Friday")));
          const moved = ["relocated-anchor", quoted];
          const covered = ["covered-rewrite", "note"];
          assert.deepStrictEqual(yield* check, [moved, covered]);
          assert.deepStrictEqual(heard(yield* reply(other)), [moved, covered]);
          assert.deepStrictEqual(heard(yield* reply(other)), []);
          assert.deepStrictEqual(yield* check, [moved, covered]);

          yield* write(document(main("brass hinge", "Friday", " invalidated")));
          const placed = yield* reply(quoted, "--quote", "brass hinge");
          assert.deepStrictEqual(heard(placed), []);
          assert.deepStrictEqual(yield* check, []);

          // An answer says nothing of the lines its page gained, only of the user's edit,
          // which no delivery has handed over.
          const asked = yield* user({
            kind: "comment",
            revision: 3,
            text: "Then what?",
          });
          yield* write(
            document(main("brass hinge", "Friday") + "<p>Then it ships.</p>"),
          );
          const answer = answerRef(page, asked, null);
          const said = yield* run(
            "thread",
            "reply",
            answer,
            "--done",
            "--text",
            "Shipped.",
          );
          assert.deepStrictEqual(
            heard(said).map(([code]) => code),
            ["changed-meanwhile"],
          );
        }),
      ),
    { tags: ["integration"] },
  );

  it.live(
    "names the user's move into a place a revision takes out, until their card is placed",
    () =>
      scoped(
        Effect.gen(function* () {
          const board = (...columns: ReadonlyArray<readonly [string, string]>) =>
            `<lf-board id="seats">${columns
              .map(
                ([id, cards]) =>
                  `<lf-column id="${id}" label="${id}">${[...cards]
                    .map(
                      (card) =>
                        `<lf-card id="${card}" label="${card}">${card}</lf-card>`,
                    )
                    .join("")}</lf-column>`,
              )
              .join("")}</lf-board>`;
          const { page, run, write, heard, user } = yield* makePage(
            board(["one", "ab"], ["two", ""], ["three", ""]),
          );
          const move = (unit: string, value: string) =>
            user({
              kind: "action",
              revision: 1,
              widget: "seats",
              verb: "move",
              detail: { unit, value, rank: "i" },
            });
          const standing = run("page", "state", page).pipe(
            Effect.map((told) =>
              (told as unknown as WholePageState).state.map(({ unit, detail }) => [
                unit,
                detail["value"],
              ]),
            ),
          );
          const check = run("page", "check", page).pipe(Effect.map(heard));
          const publish = run("page", "publish", page, "--text", "Next");
          yield* move("a", "three");
          yield* move("a", "two");
          yield* move("b", "three");
          const thread = (yield* run(
            ...["thread", "create", page, "--title", "T", "--text", "x"],
          )).id;
          const reply = run("thread", "reply", page, thread, "--text", "Done.").pipe(
            Effect.map(heard),
          );

          // `a` goes back to where the page has it, not to the move the user replaced.
          yield* write(document(board(["one", "ab"], ["three", ""])));
          const lost = [["unplaced-moves", "seats"]];
          assert.deepStrictEqual(yield* check, lost);
          yield* publish;
          assert.deepStrictEqual(yield* standing, [["b", "three"]]);
          assert.deepStrictEqual(yield* reply, lost);
          assert.deepStrictEqual(yield* reply, []);

          // A later revision that leaves the board alone did nothing to the move.
          const after = (words: string) =>
            write(document(`${board(["one", "ab"], ["three", ""])}<p>${words}</p>`));
          yield* after("Doors open at six.");
          assert.deepStrictEqual(yield* check, []);
          yield* publish;
          yield* after("Doors open at seven.");
          assert.deepStrictEqual(yield* check, []);

          yield* write(document(board(["one", "b"], ["three", "a"])));
          assert.deepStrictEqual(yield* check, []);
          yield* publish;

          yield* write(document(board(["one", "ab"], ["two", ""], ["three", ""])));
          yield* publish;
          assert.deepStrictEqual(yield* standing, [
            ["a", "two"],
            ["b", "three"],
          ]);
        }),
      ),
    { tags: ["integration"] },
  );

  it.live(
    "names the user's pick of an option a revision renames or takes out",
    () =>
      scoped(
        Effect.gen(function* () {
          const question = (...options: ReadonlyArray<string>) =>
            `<lf-group id="ask" label="How should it page?"><lf-options id="how">${options
              .map(
                (id) => `<lf-option id="${id}" label="By ${id}">By ${id}</lf-option>`,
              )
              .join("")}</lf-options></lf-group>`;
          const { page, run, write, heard, user } = yield* makePage(
            question("cursor", "offset"),
          );
          const check = run("page", "check", page).pipe(Effect.map(heard));
          const publish = run("page", "publish", page, "--text", "Next");
          const thread = (yield* run(
            ...["thread", "create", page, "--title", "T", "--text", "x"],
          )).id;
          const reply = run("thread", "reply", page, thread, "--text", "Done.").pipe(
            Effect.map(heard),
          );
          const waiting = run("page", "state", page).pipe(
            Effect.map((told) => {
              const { state, work_lists } = told as unknown as WholePageState;
              return [state.map(({ detail }) => detail), work_lists.questions.length];
            }),
          );
          yield* user({
            kind: "action",
            revision: 1,
            widget: "how",
            verb: "choose",
            detail: { value: ["cursor"] },
          });
          assert.deepStrictEqual(yield* waiting, [[{ value: ["cursor"] }], 0]);

          yield* write(document(question("keyset", "offset")));
          const lost = [["unplaced-picks", "how"]];
          assert.deepStrictEqual(yield* check, lost);
          yield* publish;
          assert.deepStrictEqual(yield* waiting, [
            [{ value: [], removed: { cursor: "By cursor" } }],
            1,
          ]);
          assert.deepStrictEqual(yield* reply, lost);
          assert.deepStrictEqual(yield* reply, []);

          yield* write(document(question("keyset", "offset", "more")));
          assert.deepStrictEqual(yield* check, []);
          yield* write(document(question("cursor", "offset", "more")));
          yield* publish;
          assert.deepStrictEqual(yield* waiting, [[{ value: ["cursor"] }], 0]);
        }),
      ),
    { tags: ["integration"] },
  );

  it.live(
    "names a thread whose selected words a data write dropped, until a reply places it",
    () =>
      scoped(
        Effect.gen(function* () {
          const { page, run, write, heard, user } = yield* makePage("<p>Soon.</p>");
          const save = (text: string) =>
            run(
              ...[
                "data",
                "set",
                page,
                "essay",
                "--contract",
                "text-document",
                "--text",
              ],
              JSON.stringify({ key: "essay", name: "essay.md", text, revision: "1" }),
            );
          yield* save("Tasks *compact early*, and debugging pays.");
          yield* write(
            document(
              '<section id="essay"><h2 id="h">Essay</h2><lf-text-document id="doc"' +
                ' source="essay" preview="markdown"></lf-text-document></section>',
            ),
          );
          yield* run("page", "publish", page, "--text", "Essay");
          const shown = yield* sourceReading(page, "essay", EMPTY_COMPOSED_REGISTRY);
          const select = (quote: string) =>
            user({
              kind: "comment",
              revision: 2,
              text: "Is this right?",
              anchor: {
                element: "doc",
                item: "preview",
                source: "essay",
                source_revision: shown!.revision,
                identity: "preview:essay",
                quote,
              },
            });
          yield* select("Tasks compact early");
          const pays = yield* select("debugging pays");
          const check = run("page", "check", page).pipe(Effect.map(heard));
          assert.deepStrictEqual(yield* check, []);
          yield* save("Tasks *compact early*, and debugging costs.");
          assert.deepStrictEqual(yield* check, [["dropped-quote", pays]]);
          const reply = (...args: ReadonlyArray<string>) =>
            run(
              "thread",
              "reply",
              page,
              pays,
              "--done",
              "--text",
              "Reworded.",
              ...args,
            );
          assert.deepInclude(heard(yield* reply()), ["dropped-quote", pays]);
          assert.notDeepInclude(heard(yield* reply("--element", "essay")), [
            "dropped-quote",
            pays,
          ]);
          assert.deepStrictEqual(yield* check, []);
        }),
      ),
    { tags: ["integration"] },
  );

  it.live(
    "names a thread that an invalidated element reopened, wherever a check reads threads",
    () =>
      scoped(
        Effect.gen(function* () {
          const { page, run, write, heard, user } = yield* makePage("<p>Soon.</p>", [
            "default",
            "diagram",
          ]);
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const own = pathService.join(page, "page");
          yield* fs.makeDirectory(pathService.join(own, "widgets"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            pathService.join(own, "registry.json"),
            JSON.stringify({
              "lf-confirm": {
                description: "Terms to confirm.",
                attributes: {
                  properties: {
                    label: { type: "string" },
                    resolves: { type: "string" },
                  },
                  required: ["id"],
                },
                question: "confirm",
                verbs: { confirm: { detail: {} } },
                example: '<lf-confirm id="sure" label="Confirm">Terms</lf-confirm>',
              },
            }),
          );
          yield* fs.writeFileString(
            pathService.join(own, "widgets", "lf-confirm.js"),
            "export default class extends HTMLElement {}\n",
          );
          const save = (text: string) =>
            run(
              ...["data", "set", page, "essay", "--contract", "text-document"],
              ...["--text", JSON.stringify({ name: "essay.md", text })],
            );
          yield* save("Debugging pays.");
          const main = (
            part: string,
            node: string,
            threads: ReadonlyArray<string> = [],
            attrs = "",
          ) =>
            document(
              `<h1 id="top">Plan</h1><p id="intro">The feeder needs a ${part}.</p>` +
                '<lf-text-document id="doc" source="essay" preview="markdown"></lf-text-document>' +
                `<lf-diagram id="flow"><pre>\nflowchart TD\n  accTitle: t\n  accDescr: d\n  ${node} --> Hopper\n</pre></lf-diagram>` +
                threads
                  .map(
                    (thread, i) =>
                      `<lf-confirm id="c${i}" label="Confirm" resolves="${thread}">` +
                      `<p id="terms${i}"${attrs}>Terms ${i}.</p></lf-confirm>`,
                  )
                  .join(""),
            );
          yield* write(main("steel bracket", "Seed"));
          yield* run("page", "publish", page, "--text", "Feeder");
          const shown = yield* sourceReading(page, "essay", EMPTY_COMPOSED_REGISTRY);
          const threads: Array<string> = [];
          for (const anchor of [
            { element: "intro", quote: "steel bracket" },
            {
              element: "doc",
              item: "preview",
              source: "essay",
              source_revision: shown!.revision,
              identity: "preview:essay",
              quote: "Debugging pays",
            },
            { element: "flow", part: "node:Seed" },
          ]) {
            threads.push(
              yield* user({ kind: "comment", revision: 2, text: "Sure?", anchor }),
            );
          }
          yield* write(main("steel bracket", "Seed", threads));
          yield* run("page", "publish", page, "--text", "Terms");
          for (const i of threads.keys()) {
            yield* user({
              kind: "action",
              revision: 3,
              widget: `c${i}`,
              verb: "confirm",
              detail: {},
            });
          }
          yield* write(main("steel bracket", "Seed", threads, " invalidated"));
          yield* run("page", "publish", page, "--text", "New terms");
          yield* write(main("copper hinge", "Grain", threads));
          yield* run("page", "publish", page, "--text", "New parts");
          yield* save("Debugging costs.");

          // The check exits 1, for the part not drawn and the widget that draws nothing.
          const { stdout } = yield* runMainCli(["page", "check", "--render", page], {
            env: { XDG_STATE_HOME: pathService.join(page, "..", "state") },
          });
          assert.includeDeepMembers(heard(JSON.parse(stdout)), [
            ["relocated-anchor", threads[0]],
            ["dropped-quote", threads[1]],
            ["undrawn-part", threads[2]],
          ]);
        }),
      ),
    { tags: ["integration"] },
  );

  it.live(
    "advises on what the source does that its author may not have meant",
    () =>
      scoped(
        Effect.gen(function* () {
          const { page, run, write } = yield* makePage("<p>Soon.</p>");
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          yield* fs.makeDirectory(pathService.join(page, "page"), { recursive: true });
          yield* fs.writeFileString(
            pathService.join(page, "page", "own.css"),
            "p { color: red } q { color }",
          );
          yield* write(
            document(
              '<main data-width="wide"><h1 id="top">Use `test` on <code>`main`</code></h1>\n' +
                "<p>See [it](https://example.com) or https://example.com, *.py.</p>\n" +
                '<section><h2>Loose</h2><p id="within">Words.</p></section><pre>make</pre>\n' +
                '<figure><img src="data:," alt="Drawn"></figure><img src="data:," alt="">\n' +
                '<section id="two"><svg></svg><p>and</p><svg><g id="in"/></svg></section>\n' +
                '<section id="one"><header><h3>One</h3></header><pre>x</pre></section>' +
                '<table id="kept" data-width="wide"><tr><td>1</td></tr></table></main>',
            ),
          );
          const { findings } = yield* run("page", "check", page);
          const blocks = (code: string) =>
            findings!
              .filter((finding) => finding.code === code)
              .flatMap(
                ({ values }) =>
                  values["elements"] as ReadonlyArray<
                    Readonly<Record<string, unknown>>
                  >,
              );
          assert.deepStrictEqual(blocks("literal-markdown"), [
            { tag: "h1", line: 1 },
            { tag: "p", line: 2 },
          ]);
          assert.deepStrictEqual(blocks("unpointable-section"), [
            { tag: "section", line: 3 },
          ]);
          assert.deepStrictEqual(blocks("unpointable"), [
            { tag: "pre", line: 3 },
            { tag: "img", line: 4 },
          ]);
          assert.deepStrictEqual(blocks("unpointable-wide"), [
            { tag: "svg", line: 5, enclosing: "two" },
            { tag: "svg", line: 5, enclosing: "two" },
          ]);
          assert.deepStrictEqual(
            findings!
              .filter(({ code }) => code === "inert-allocation")
              .map(({ at, values }) => [at, values["holds"]]),
            [["<main>", "content"]],
          );
          assert.deepStrictEqual(
            findings!
              .filter(({ code }) => code === "css-dropped")
              .map(({ values }) => values["sheet"]),
            ["/page/own.css"],
          );
        }),
      ),
    { tags: ["integration"] },
  );

  it.live(
    "says when the page's server runs another Leaf",
    () =>
      scoped(
        Effect.gen(function* () {
          const { page, run, heard } = yield* makePage("<p>Soon.</p>");
          const pathService = yield* Path.Path;
          yield* Effect.acquireRelease(
            run("server", "start", "--lifetime", "persistent", page),
            () => run("server", "stop", page).pipe(Effect.orDie),
          );
          assert.deepStrictEqual(heard(yield* run("page", "check", page)), []);
          const file = pathService.join(page, SERVICE_FILE);
          const service = (yield* SERVICE.read(file))!;
          yield* SERVICE.write(file, {
            ...service,
            runtime: { ...service.runtime, commit: "0123456789ab" },
          });
          const { findings } = yield* run("page", "check", page);
          assert.deepStrictEqual(
            findings!.map(({ code }) => code),
            ["another-leaf-serving"],
          );
          assert.include(findings![0]!.text, `leaf server start ${page}`);
          assert.include(findings![0]!.text, "0123456789ab");

          // Same commit at a different checkout path also notes `another-leaf-serving`.
          yield* SERVICE.write(file, {
            ...service,
            runtime: {
              ...service.runtime,
              path: pathService.join(page, "..", "another-checkout"),
            },
          });
          const elsewhere = yield* run("page", "check", page);
          assert.deepStrictEqual(
            elsewhere.findings!.map(({ code }) => code),
            ["another-leaf-serving"],
          );
          assert.include(elsewhere.findings![0]!.text, "another-checkout");

          // A stopped server (`serverId: ""`) draws no note even with another commit.
          yield* SERVICE.write(file, {
            ...service,
            serverId: "",
            runtime: { ...service.runtime, commit: "0123456789ab" },
          });
          assert.deepStrictEqual(heard(yield* run("page", "check", page)), []);
        }),
      ),
    { tags: ["integration"] },
  );

  it.live(
    "counts what the user did under a verb the widget no longer declares, until it's back",
    () =>
      scoped(
        Effect.gen(function* () {
          const { page, run, write, user } = yield* makePage("<p>Soon.</p>");
          const fs = yield* FileSystem.FileSystem;
          const own = (yield* Path.Path).join(page, "page");
          yield* fs.makeDirectory(`${own}/widgets`, { recursive: true });
          yield* fs.writeFileString(
            `${own}/widgets/lf-rota.ts`,
            starterWidgetModule("lf-rota"),
          );
          const declare = (verb: string, field: string) =>
            fs.writeFileString(
              `${own}/registry.json`,
              JSON.stringify({
                "lf-rota": {
                  description: "Who works when.",
                  attributes: { required: ["id"] },
                  verbs: {
                    [verb]: {
                      detail: {
                        properties: {
                          day: { type: "string" },
                          [field]: { type: "string" },
                        },
                        required: ["day", field],
                      },
                      unit: "day",
                    },
                  },
                  example: '<lf-rota id="r">Week</lf-rota>',
                },
              }),
            );
          const heard = (command: string) =>
            run("page", command, page).pipe(
              Effect.map(({ findings }) =>
                (findings ?? [])
                  .filter(({ code }) => code === "stopped-actions")
                  .map(({ values }) => values),
              ),
            );
          yield* declare("swap", "who");
          yield* write(document('<lf-rota id="week">Week</lf-rota>'));
          assert.deepStrictEqual(yield* heard("claim"), []);
          for (const [day, who] of [
            ["mon", "Ada"],
            ["mon", "Bo"],
            ["tue", "Cy"],
          ]) {
            yield* user({
              kind: "action",
              revision: 2,
              widget: "week",
              verb: "swap",
              detail: { day, who },
            });
          }
          assert.deepStrictEqual(yield* heard("check"), []);

          const lost = [{ element: "week", verb: "swap", count: 2 }];
          for (const [verb, field] of [
            ["move", "who"],
            ["swap", "person"],
          ] as const) {
            yield* declare(verb, field);
            assert.deepStrictEqual(yield* heard("check"), lost);
            assert.deepStrictEqual(yield* heard("claim"), lost);
          }
          yield* declare("swap", "who");
          assert.deepStrictEqual(yield* heard("claim"), []);
        }),
      ),
    300_000,
  );

  it.live(
    "says on a start that claims nothing why the saved page isn't live",
    () =>
      scoped(
        Effect.gen(function* () {
          const { page, run, write } = yield* makePage("<p>Soon.</p>");
          const start = run("server", "start", "--lifetime", "persistent", page);
          const live = yield* Effect.acquireRelease(start, () =>
            run("server", "stop", page).pipe(Effect.orDie),
          );
          assert.isNull(live.source_error);
          assert.property(live, "next");
          yield* write(document('<p id="a">One</p><p id="a">Two</p>'));
          const refused = yield* start;
          assert.include(refused.source_error, '"a"');
          assert.notProperty(refused, "next");
          // No session hears what a handoff tells one.
          assert.notProperty(refused, "questions");
          assert.notProperty(refused, "findings");
        }),
      ),
    { tags: ["integration"] },
  );

  it.live(
    "says on a start what a check says of a page without its layer",
    () =>
      scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { page, run } = yield* makePage("<p>Soon.</p>");
          const told = (...args: ReadonlyArray<string>) =>
            runMainCli(args, {
              env: { XDG_STATE_HOME: pathService.join(page, "..", "state") },
            }).pipe(
              Effect.map(({ stdout }) => JSON.parse(stdout)),
              Effect.scoped,
            );
          const layer = pathService.join(page, "layer.json");
          const saved = yield* fs.readFileString(layer);
          const start = ["server", "start", "--lifetime", "persistent", page];
          const refused = Effect.gen(function* () {
            yield* fs.remove(layer);
            const { findings } = yield* told("page", "check", page);
            const { text, ...finding } = findings[0];
            assert.strictEqual(finding.code, "no-layer");
            assert.deepStrictEqual(yield* told(...start), {
              error: text,
              findings: [finding],
            });
            yield* fs.writeFileString(layer, saved);
          });
          yield* refused;
          yield* Effect.acquireRelease(told(...start), () =>
            run("server", "stop", page).pipe(Effect.orDie),
          );
          yield* refused;
        }),
      ),
    { tags: ["integration"] },
  );

  it.live("advises on a message's HTML as it posts", () =>
    scoped(
      Effect.gen(function* () {
        const { page, run } = yield* makePage("<p>Soon.</p>");
        const posted = yield* run(
          ...["thread", "create", page, "--title", "T"],
          ...["--text", "<p>Set `test` first.</p>"],
        );
        assert.deepStrictEqual(
          posted.findings?.map(({ code }) => code),
          ["literal-markdown"],
        );
      }),
    ),
  );

  it.live(
    "keeps a changed page that declares a key Leaf doesn't know from going live, and opens one that stands",
    () =>
      scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { page, run, user } = yield* makePage("<p>Soon.</p>");
          const own = pathService.join(page, "page");
          yield* fs.makeDirectory(pathService.join(own, "widgets"), {
            recursive: true,
          });
          yield* fs.writeFileString(
            pathService.join(own, "widgets", "lf-parts.js"),
            'import { goneName } from "/runtime/leaf.js";\nexport default null;\n',
          );
          yield* fs.writeFileString(
            pathService.join(own, "registry.json"),
            JSON.stringify({
              "lf-parts": {
                description: "Counts parts.",
                attributes: { properties: { count: { type: "string" } } },
                verbs: { count: { record: { kind: "value", attr: "count" } } },
                asks: "count",
              },
            }),
          );
          const thread = yield* user({
            kind: "comment",
            revision: 1,
            text: "How many?",
          });
          for (const args of [
            ["page", "check", page],
            ["page", "publish", page, "--text", "Second"],
            ["thread", "reply", page, thread, "--done", "--text", "<p>Three.</p>"],
          ]) {
            const { exitCode, stdout } = yield* runMainCli(args, {
              env: {
                XDG_STATE_HOME: pathService.join(page, "..", "state"),
                CLAUDE_CODE_SESSION_ID: "advice-1",
                CLAUDE_PID: String(process.pid),
              },
            });
            assert.strictEqual(exitCode, 1, stdout);
            assert.include(stdout, "take out `lf-parts.asks`");
            assert.include(stdout, "exports no `goneName`");
          }
          const standing = Effect.map(
            run("page", "state", page),
            (told) =>
              told as unknown as {
                readonly source: { readonly error: string | null };
                readonly active: { readonly revision: number };
              },
          );
          const saved = yield* standing;
          assert.include(saved.source.error ?? "", "take out `lf-parts.asks`");
          assert.strictEqual(saved.active.revision, 1);

          // As a Leaf that knew both names would have put it live, with an answer.
          yield* withPageTransaction(page, {}, (tx) =>
            Effect.gen(function* () {
              const checked = yield* checkSource(page, tx.events);
              const event = {
                kind: "reply",
                author: "agent",
                parent: thread,
                text: "Three.",
              };
              yield* activateCheckedEvent(tx, { ...checked, errors: [] }, event);
            }),
          ).pipe(Effect.provide(Layer.mergeAll(FileLock.layer, RevisionCache.layer)));
          const opened = yield* standing;
          assert.isNull(opened.source.error);
          assert.strictEqual(opened.active.revision, 2);
          const { findings } = yield* run("page", "check", page);
          assert.deepStrictEqual(
            findings?.map(({ code }) => code),
            ["unknown-key", "import-name"],
          );
          // The widget is broken for the user until it is mended, so every command says so.
          const next = yield* user({ kind: "comment", revision: 2, text: "And now?" });
          const { id: task } = yield* run(
            ...["task", "create", page, "page", "--title", "Count"],
          );
          for (const args of [
            ["thread", "reply", page, next, "--done", "--text", "<p>Still three.</p>"],
            ["thread", "reply", page, next, "--text", "<p>Or four.</p>"],
            ["thread", "edit", page, thread, "--title", "Parts"],
            ["task", "status", page, task, "done"],
          ]) {
            const told = yield* run(...args);
            assert.deepStrictEqual(
              told.findings?.map(({ code }) => code),
              ["import-name"],
              args.join(" "),
            );
          }
        }),
      ),
  );

  it.live("names a link to a file that the page doesn't hold, until it does", () =>
    scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const { page, run, write } = yield* makePage("<p>Soon.</p>");
        const href = "./src/main.html#L10";
        const home = "index.html";
        yield* write(
          document(
            `<p>See <a href="${href}">line 10</a>, or <a href="${home}">all</a>.</p>`,
          ),
        );
        const dead = yield* run("page", "check", page);
        assert.deepStrictEqual(
          dead.findings?.map(({ code, values }) => [code, values]),
          [
            [
              "dead-link",
              {
                links: [
                  { href, line: 1 },
                  { href: home, line: 1 },
                ],
              },
            ],
          ],
        );
        const folder = pathService.join(page, "page", "src");
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* fs.writeFileString(pathService.join(folder, "main.html"), "<p>10</p>");
        yield* fs.writeFileString(pathService.join(page, "page", home), "<p>All</p>");
        assert.deepStrictEqual((yield* run("page", "check", page)).findings, []);
      }),
    ),
  );

  it.live(
    "names a link to a bound file until the page is given it, and once it is moved",
    () =>
      scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const { page, run, write } = yield* makePage("<p>Soon.</p>");
          const href = "/files/letter";
          yield* write(
            document(
              `<p><a href="${href}">The letter</a>, or <a href="/files/own">mine</a>.</p>`,
            ),
          );
          const own = pathService.join(page, "page", "files");
          yield* fs.makeDirectory(own, { recursive: true });
          yield* fs.writeFileString(pathService.join(own, "own"), "Mine");
          const dead = [["dead-link", { links: [{ href, line: 1 }] }]];
          const found = run("page", "check", page).pipe(
            Effect.map(({ findings }) =>
              findings?.map(({ code, values }) => [code, values]),
            ),
          );
          assert.deepStrictEqual(yield* found, dead);
          const letter = pathService.join(pathService.dirname(page), "letter.docx");
          yield* fs.writeFile(letter, Uint8Array.of(0x50, 0x4b, 0, 0xff));
          yield* run("file", "bind", page, "letter", letter);
          assert.deepStrictEqual(yield* found, []);
          yield* fs.rename(letter, `${letter}.old`);
          assert.deepStrictEqual(yield* found, dead);
          yield* fs.rename(`${letter}.old`, letter);
          yield* run("file", "unbind", page, "letter");
          assert.deepStrictEqual(yield* found, dead);
        }),
      ),
  );

  it.live("says why a widget can't show a bound file that isn't UTF-8", () =>
    scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const { page, run, write } = yield* makePage("<p>Soon.</p>");
        yield* write(
          document('<lf-text-document id="v" source="values"></lf-text-document>'),
        );
        const values = pathService.join(pathService.dirname(page), "values.csv");
        const codes = run("page", "check", page).pipe(
          Effect.map(({ findings }) => findings?.map(({ code }) => code)),
        );
        yield* fs.writeFile(values, Uint8Array.of(0x50, 0xe9, 0x0a));
        yield* run("file", "bind", page, "values", values);
        const { findings } = yield* run("page", "check", page);
        assert.deepStrictEqual(
          findings?.map(({ code }) => code),
          ["unreadable-data"],
        );
        assert.include(
          String(findings![0]!.values["error"]),
          "File must be UTF-8 text.",
        );
        yield* fs.writeFileString(values, "café\n");
        yield* run("file", "bind", page, "values", values);
        assert.deepStrictEqual(yield* codes, []);
      }),
    ),
  );

  it.live("advises on the declarations of a package `page init` selects", () =>
    scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const { page, run, write } = yield* makePage("<p>Soon.</p>");
        const chip = pathService.join(pathService.dirname(page), "chip");
        yield* run("package", "init", chip, "--widget", "lf-chip");
        const file = pathService.join(chip, "registry.json");
        const declared = JSON.parse(yield* fs.readFileString(file));
        yield* fs.writeFileString(
          file,
          JSON.stringify({
            "lf-chip": { ...declared["lf-chip"], asks: "choose" },
            $events: { handling: { whisper: [{ text: "Say what you did." }] } },
          }),
        );
        const checked = yield* runMainCli(["package", "check", chip], {});
        assert.strictEqual(checked.exitCode, 1, checked.stdout);
        const said = (registry: string, { findings }: Told) =>
          assert.deepStrictEqual(
            findings?.map(({ code, values }) => [code, values["registry"]]),
            [
              ["unknown-key", registry],
              ["undeclared-event-kind", registry],
            ],
          );
        said(
          file,
          yield* run(
            "page",
            "init",
            "--package",
            pathService.relative(process.cwd(), chip),
            page,
          ),
        );
        yield* write(document("<p>Now.</p>"));
        said(
          pathService.join(page, "package-copies", "chip", "registry.json"),
          yield* run("page", "publish", page, "--text", "Second"),
        );
      }),
    ),
  );

  it.live(
    "reports covered-rewrite on reply and check until the draft is marked with the edit it names, or matches it",
    () =>
      scoped(
        Effect.gen(function* () {
          const { page, run, write, user } = yield* makePage(
            '<lf-draft id="d1"><pre>Ship the flag dark.</pre></lf-draft>',
          );
          const edit = (text: string) =>
            Effect.gen(function* () {
              const state = (yield* run("page", "state", page)) as unknown as {
                active: { revision: number };
              };
              return yield* user({
                kind: "action",
                revision: state.active.revision,
                widget: "d1",
                verb: "edit",
                detail: { value: text },
              });
            });
          const writeDraft = (words: string, attrs = "") =>
            write(document(`<lf-draft id="d1"${attrs}><pre>${words}</pre></lf-draft>`));
          const heardEdits = Effect.gen(function* () {
            const state = (yield* run("page", "state", page)) as unknown as {
              active: { revision: number };
            };
            const asked = yield* user({
              kind: "comment",
              revision: state.active.revision,
              text: "Reword the draft.",
            });
            const noted = yield* run(
              "thread",
              "reply",
              answerRef(page, asked, null),
              "--done",
              "--text",
              "Reworded.",
            );
            const checked = yield* run("page", "check", page);
            const extract = (told: Told) =>
              (told.findings ?? [])
                .filter((f) => f.code === "covered-rewrite")
                .map((f) => f.values["edit"]);
            const fromReply = extract(noted);
            const fromCheck = extract(checked);
            assert.deepStrictEqual(fromReply, fromCheck);
            return fromReply;
          });

          const cut = yield* edit("Cut the flag; backfill first.");
          yield* writeDraft("Ship it to everyone.");
          assert.deepStrictEqual(yield* heardEdits, [cut]);
          yield* writeDraft("Ship it to **everyone**.");
          assert.deepStrictEqual(yield* heardEdits, [cut]);
          const told = (id: string) =>
            user({
              kind: "delivery",
              author: "page",
              events: [id],
              phase: "opened",
              session: null,
              turn: null,
            });
          yield* told(cut);
          yield* writeDraft("Ship it to a tenth.", ` invalidated="${cut}"`);
          assert.deepStrictEqual(yield* heardEdits, []);

          const monday = yield* edit("Ship it on Monday.");
          yield* told(monday);
          yield* writeDraft("Ship it to a half.", ` invalidated="${cut}"`);
          assert.deepStrictEqual(yield* heardEdits, [monday]);
          yield* writeDraft("Ship it to a half.", ` invalidated="${monday}"`);
          assert.deepStrictEqual(yield* heardEdits, []);

          yield* edit("Ship it on Tuesday.");
          yield* writeDraft("Ship it on Tuesday.");
          assert.deepStrictEqual(yield* heardEdits, []);
        }),
      ),
    { tags: ["integration"] },
  );
});
