/**
 * The demo agent's answer to a press on a page's own control: where its words go, and
 * that the press ends only with them on the page.
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Path } from "effect";
import { describe, expect, test } from "vitest";
import { Presence } from "../../server/agents/presence";
import { readEnv } from "../../server/platform/util";
import { readEvents } from "../../server/records/events";
import { withPageTransaction } from "../../server/records/transaction";
import { answerWordless } from "./answer-choice.ts";
import {
  initPageFixture,
  initPageWithARequest,
  makeIsolatedWebsiteLayer,
  pressRow,
} from "./test-fixtures";

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Shadows</title>
<meta name="description" content="Choose the shadows."></head>
<body><main class="layout-column"><h1>Shadows</h1>
<lf-playground id="scale" label="Which scale?"><form><fieldset><button type="button">Soft</button></fieldset>
<footer><button>Save</button><button type="reset">Reset</button></footer></form></lf-playground>
<lf-group id="when-ask" label="When?"><lf-options id="when"><lf-option id="now">Now</lf-option><lf-option id="later">Later</lf-option></lf-options></lf-group>
<lf-deck id="cards"><lf-group id="card-ask" label="Keep it?"><lf-options id="card"><lf-option id="keep">Keep</lf-option></lf-options></lf-group><lf-group id="second-ask" label="Send it?"><lf-options id="second"><lf-option id="send">Send</lf-option></lf-options></lf-group></lf-deck>
</main></body></html>
`;

type Detail = Readonly<Record<string, unknown>>;

const openPage = Effect.fnUntraced(function* (
  init: (pageDir: string) => ReturnType<typeof initPageFixture>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-answer-choice-" });
  const pageDir = path.join(root, "page");
  const stateRoot = path.join(root, "state");
  const install = path.resolve(".");
  const pathVariable = `${path.join(install, "bin")}:${yield* readEnv("PATH")}`;
  const layer = makeIsolatedWebsiteLayer({ stateRoot });
  yield* init(pageDir).pipe(Effect.provide(layer));
  return {
    press: (widget: string, detail: Detail) =>
      withPageTransaction(pageDir, {}, (tx) =>
        tx.appendAdmitted({
          kind: "action",
          author: "user",
          revision: 1,
          widget,
          verb: "words" in detail ? "answer" : "choose",
          detail,
          answered: true,
        }),
      ).pipe(
        Effect.map(({ record }) => record.id),
        Effect.provide(layer),
      ),
    pressRow: (verb?: "archive" | "edit") =>
      pressRow(pageDir, verb).pipe(
        Effect.map(({ id }) => id),
        Effect.provide(layer),
      ),
    answer: (...args: ReadonlyArray<string>) => {
      const done = Bun.spawnSync(
        [path.join(install, "worker/server/answer-choice"), ...args],
        {
          cwd: pageDir,
          env: {
            ...process.env,
            LEAF_INSTALL: install,
            PATH: pathVariable,
            XDG_STATE_HOME: stateRoot,
            XDG_CONFIG_HOME: path.join(stateRoot, "config"),
          },
        },
      );
      return { exitCode: done.exitCode, output: `${done.stdout}${done.stderr}` };
    },
    undo: (press: string) =>
      withPageTransaction(pageDir, {}, (tx) =>
        tx.appendAdmitted({
          kind: "undo",
          author: "user",
          undoes: press,
          answered: false,
        }),
      ).pipe(Effect.provide(layer)),
    /** Ends a turn that took `presses` and failed, and returns the controls the site answered. */
    fail: (...presses: ReadonlyArray<string>) =>
      withPageTransaction(pageDir, {}, (tx) =>
        tx.appendAdmitted({
          kind: "pickup",
          author: "page",
          phase: "failed",
          session: "demo",
          turn: null,
          failure: "the model went away",
          events: presses,
        }),
      ).pipe(
        Effect.andThen(answerWordless(pageDir, new Set(presses))),
        Effect.provide(layer),
      ),
    source: fs.readFileString(path.join(pageDir, "index.html")),
    owed: Effect.gen(function* () {
      const { work } = yield* (yield* Presence).readWork(
        pageDir,
        yield* readEvents(pageDir),
      );
      return work.answers.map(({ input }) => input);
    }).pipe(Effect.provide(layer)),
  };
});

const onPage = <E>(
  use: (
    page: Effect.Success<ReturnType<typeof openPage>>,
  ) => Effect.Effect<void, E, FileSystem.FileSystem | Path.Path>,
  init = (pageDir: string) =>
    initPageFixture(pageDir, PAGE, { packages: ["default", "deck", "playground"] }),
) =>
  Effect.runPromise(
    openPage(init).pipe(
      Effect.flatMap(use),
      Effect.scoped,
      Effect.provide(BunServices.layer),
    ),
  );

const placed: ReadonlyArray<
  readonly [
    name: string,
    widget: string,
    first: Detail,
    around: readonly [string, string],
    next: Detail,
  ]
> = [
  [
    "a form",
    "scale",
    { values: {}, changed: [] },
    ["Reset</button>", "</footer>"],
    { values: {}, changed: [] },
  ],
  [
    "an option",
    "when",
    { value: ["now"] },
    ["Now", "</lf-option>"],
    { value: ["later"] },
  ],
  [
    "their own words",
    "when",
    { value: [], words: ["On Monday"] },
    ["</lf-options>", "</lf-group>"],
    { value: ["later"] },
  ],
  [
    "a card in a deck",
    "card",
    { value: ["keep"] },
    ["</lf-group>", "<lf-deck"],
    { value: [] },
  ],
];

describe("answer-choice", () => {
  test.each(placed)(
    "answers %s where the visitor pressed, and the next answer takes its place",
    (_name, widget, first, [before, after], next) =>
      onPage((page) =>
        Effect.gen(function* () {
          yield* page.press(widget, first);
          expect(page.answer(widget, "this", "do that")).toMatchObject({ exitCode: 0 });
          const [ahead, , rest] = (yield* page.source).split(
            /<(p|dialog)\b[^>]*demo-choice.*?<\/\1>/,
          ) as [string, string, string];
          expect(ahead.trimEnd().endsWith(before)).toBe(true);
          expect(rest.trimStart().startsWith(after)).toBe(true);

          yield* page.press(widget, next);
          expect(page.answer(widget, "it", "stop")).toMatchObject({ exitCode: 0 });
          const again = yield* page.source;
          expect(again.match(/You chose/g)).toHaveLength(1);
          expect(again).toContain("You chose it");
          expect(yield* page.owed).toEqual([]);
        }),
      ),
  );

  test("controls side by side keep their own answers", () =>
    onPage((page) =>
      Effect.gen(function* () {
        for (const widget of ["when", "card"]) {
          yield* page.press(widget, { value: [] });
          expect(page.answer(widget, "this", "do that")).toMatchObject({ exitCode: 0 });
        }
        expect((yield* page.source).match(/You chose this/g)).toHaveLength(2);
      }),
    ));

  test("the site leaves the agent's answer to a deck's latest press, and answers no press taken back", () =>
    onPage((page) =>
      Effect.gen(function* () {
        const [first, second] = [
          yield* page.press("card", { value: ["keep"] }),
          yield* page.press("second", { value: ["send"] }),
        ];
        for (const widget of ["card", "second"]) {
          expect(page.answer(widget, "this", "do that")).toMatchObject({ exitCode: 0 });
        }
        const answered = yield* page.source;
        expect(answered).toContain(`data-press="${second}"`);
        expect(yield* page.fail(first, second)).toEqual([]);
        expect(yield* page.source).toBe(answered);

        const withdrawn = yield* page.press("when", { value: ["now"] });
        yield* page.undo(withdrawn);
        expect(yield* page.fail(withdrawn)).toEqual([]);
        expect(yield* page.source).toBe(answered);

        const standing = yield* page.press("when", { value: ["later"] });
        expect(yield* page.fail(standing)).toEqual(["when"]);
      }),
    ));

  test("an answer writes the words and ends the press, and a refusal changes nothing", () =>
    onPage((page) =>
      Effect.gen(function* () {
        const pick = yield* page.press("when", { value: ["now"] });
        expect(yield* page.owed).toEqual([pick]);

        const unknown = page.answer(pick, "to go < first", "backfill it.");
        expect(unknown.exitCode).toBe(1);
        expect(unknown.output).toContain(
          `no press on '${pick}' waits for an answer; controls whose press does: when`,
        );
        const long = page.answer("when", "a".repeat(100), "b".repeat(11));
        expect(long.exitCode).toBe(1);
        expect(long.output).toContain(
          "both together take at most 110 characters, and these are 111",
        );
        expect(yield* page.source).toBe(PAGE);
        expect(yield* page.owed).toEqual([pick]);

        expect(page.answer("when", "to go < first", "backfill it.")).toMatchObject({
          exitCode: 0,
        });
        expect(yield* page.source).toContain(
          "You chose to go &lt; first. In your own project, the agent would backfill it. " +
            "This is a demo",
        );
        expect(yield* page.owed).toEqual([]);
      }),
    ));

  test("a press that only asks for the agent is answered after its control, in a box of its own", () =>
    onPage(
      (page) =>
        Effect.gen(function* () {
          yield* page.pressRow("edit");
          const refused = page.answer("row", "to archive it", "file it");
          expect(refused.exitCode).toBe(1);
          expect(refused.output).toContain("controls whose press does: none");

          for (const chose of ["to archive it", "to archive it again"]) {
            const press = yield* page.pressRow();
            expect(page.answer("row", chose, "file it")).toMatchObject({ exitCode: 0 });
            const source = yield* page.source;
            expect(source.match(/You chose/g)).toHaveLength(1);
            expect(source).toContain(
              `</lf-archive>\n<dialog open id="answer-${press}" ` +
                `class="demo-choice demo-choice-after" data-control="row" data-press="${press}">` +
                `<p>You chose ${chose}. In your own project, the agent would file it.`,
            );
            expect(source).toContain(
              `<button command="close" commandfor="answer-${press}">Close</button></dialog>`,
            );
          }

          const other = page.answer("this", "that", "do it");
          expect(other.exitCode).toBe(1);
          expect(other.output).toContain("controls whose press does: row");
        }),
      initPageWithARequest,
    ));
});
