/** What agents and the user do to threads, through `Thread` and the page's own log. */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path, type Scope } from "effect";
import { runMainCli } from "../commands/cli-test-helpers";
import {
  type ThreadPageState,
  type WholePageState,
  cmdPageState,
} from "../commands/page-state";
import { type EventMap, type EventRecord, readEvents } from "../records/events";
import { actionSummary } from "../records/facts";
import { cmdReport } from "../records/reports";
import { checkSource } from "../records/source-checks";
import { cmdStamp } from "../records/stamping";
import { answerRef, startReading } from "../records/tasks-workflows";
import { buildThreads, threadStructure, unansweredUpdates } from "../records/threads";
import { withPageTransaction } from "../records/transaction";
import { LAYER_FILE } from "../source/layer";
import { KERNEL_PROTOCOL } from "../source/registry";
import { EVENTS_FILE, canonicalPath, pluginRoot } from "../storage/files";
import { Claims } from "./claims";
import { Delivery } from "./delivery";
import { Harnesses } from "./harnesses/index";
import { LiveAgentsLayer } from "./live-layer";
import { Sessions } from "./sessions";
import { Thread } from "./thread";

const PAGE = `<!doctype html>
<html lang="en"><head><title>t</title></head><body><main>
<section id="plan"><h2>Plan</h2><p id="flag-first">Ship dark.</p></section>
</main></body></html>
`;
const withInPlan = (markup: string) =>
  PAGE.replace("</section>", `${markup}</section>`);

const envOf = (stateHome: string, session = "test-session", agent?: string) => ({
  XDG_STATE_HOME: stateHome,
  CLAUDE_CODE_SESSION_ID: session,
  CLAUDE_PID: String(process.pid),
  LEAF_AGENT: agent,
  LEAF_SESSION_ID: undefined,
  CODEX_THREAD_ID: undefined,
  PI_SESSION_ID: undefined,
  ANTIGRAVITY_CONVERSATION_ID: undefined,
});

/** The services as one session's commands have them. */
const sessionLayer = (env: Record<string, string | undefined>) =>
  LiveAgentsLayer.pipe(
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnvRecord(env))),
    Layer.provideMerge(BunServices.layer),
  );

interface PageOptions {
  readonly html?: string;
  readonly workPackage?: boolean;
  readonly session?: string;
  readonly agent?: string;
}

/** A page stamped as v1 by its session, with what the tests do to it. */
const makePage = Effect.fnUntraced(function* (options: PageOptions) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-thread-test-" });
  const pageDir = yield* canonicalPath(pathService.join(root, "page"));
  const env = envOf(pathService.join(root, "state"), options.session, options.agent);
  const write = (html: string) =>
    fs.writeFileString(pathService.join(pageDir, "index.html"), html);
  const packages = ["default"];
  if (options.workPackage) {
    const work = pathService.join(yield* pluginRoot(), "tests/fixtures/packages/work");
    packages.push(pathService.relative(pageDir, work));
  }
  yield* fs.makeDirectory(pageDir);
  yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
  yield* fs.writeFileString(
    pathService.join(pageDir, LAYER_FILE),
    JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL}`, packages }),
  );
  yield* write(options.html ?? PAGE);

  const append = (event: Record<string, unknown>) =>
    withPageTransaction(pageDir, {}, (txn) =>
      txn.appendAdmitted({ author: "user", ...event }),
    ).pipe(Effect.map(({ record }) => record));
  const say = (text: string, parent?: string) =>
    append({
      ...(parent === undefined ? { kind: "comment" } : { kind: "reply", parent }),
      revision: 1,
      text,
    });
  return { root, pageDir, env, write, append, say, events: readEvents(pageDir) };
});

const onPage = <A, E>(
  use: (
    page: Effect.Success<ReturnType<typeof makePage>> & {
      readonly thread: typeof Thread.Service;
      readonly answer: (
        to: string,
        reply: Parameters<typeof Thread.Service.postAnswer>[1],
      ) => ReturnType<typeof Thread.Service.postAnswer>;
    },
  ) => Effect.Effect<
    A,
    E,
    Layer.Success<ReturnType<typeof sessionLayer>> | Scope.Scope
  >,
  options: PageOptions = {},
) =>
  Effect.gen(function* () {
    const page = yield* makePage(options);
    return yield* Effect.gen(function* () {
      const thread = yield* Thread;
      const voice = yield* (yield* Harnesses).messageIdentity;
      yield* cmdStamp(page.pageDir, "v1", { voice });
      return yield* use({
        ...page,
        thread,
        answer: (to, reply) =>
          thread.postAnswer(answerRef(page.pageDir, to, null), reply),
      });
    }).pipe(Effect.provide(sessionLayer(page.env)));
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer));

const wholeState = (pageDir: string, options?: Parameters<typeof cmdPageState>[2]) =>
  cmdPageState(pageDir, undefined, options).pipe(
    Effect.map((state) => state as WholePageState),
  );
const threadState = (pageDir: string, id: string) =>
  cmdPageState(pageDir, id).pipe(Effect.map((state) => state as ThreadPageState));

/** The updates the agent owes an answer, each with the message it is about. */
const owed = (pageDir: string) =>
  wholeState(pageDir).pipe(
    Effect.map(({ activity, tasks, workflows }) =>
      activity.answers.map(({ answer, id }) => {
        const task = tasks.find((t) => t["id"] === id)!;
        const input = (task["source"] as { readonly id: string }).id;
        return [input, workflows.find((w) => w.input === input)!.message, answer];
      }),
    ),
  );

/** One event as a delivery hands it over, and its handling in words. */
const delivered = Effect.fnUntraced(function* (pageDir: string, event: EventRecord) {
  const delivery = yield* Delivery;
  const { batches } = yield* withPageTransaction(pageDir, {}, (txn) =>
    delivery
      .batchData(pageDir, txn, [event])
      .pipe(Effect.flatMap((batch) => delivery.recordDelivery([batch]))),
  );
  const batch = batches[0]!;
  const said = batch.events[0]!;
  return {
    text: said["text"],
    was: said["was"],
    told: (said["handling"] as ReadonlyArray<string>)
      .map((ref) => batch.handling![ref]!)
      .join("\n"),
    title: batch.threads[0]!["title"],
    texts: (
      batch.threads[0]!["messages"] as ReadonlyArray<Record<string, unknown>>
    ).map((m) => m["text"]),
  };
});

const options = (name: string, ...picks: ReadonlyArray<string>) =>
  `<lf-options id="${name}">` +
  picks.map((p) => `<lf-option id="${name}-${p}">${p}</lf-option>`).join("") +
  "</lf-options>";

describe("agents/thread", () => {
  it.live(
    "lets a reply's widget name an element on the page, and none that isn't",
    () =>
      onPage(
        ({ answer, say }) =>
          Effect.gen(function* () {
            const { id } = yield* say("Act?");
            const assign = (target: string) =>
              answer(id, {
                done: true,
                text:
                  'Assigned:\n\n<lf-test-plan id="quoted"><lf-test-worker id="quoted-worker"' +
                  ` state="working" target="${target}"><strong>Worker</strong>` +
                  "</lf-test-worker></lf-test-plan>",
              });
            const dangling = yield* assign("nowhere").pipe(Effect.flip);
            assert.include(dangling.message, 'target="nowhere" names no element');
            assert.strictEqual((yield* assign("goal")).responds, id);
          }),
        {
          workPackage: true,
          html: withInPlan(
            '<lf-test-plan id="hub"><lf-test-task id="goal" status="active">' +
              "<strong>Goal</strong></lf-test-task></lf-test-plan>",
          ),
        },
      ),
  );

  it.live("gives an id to one element across the page and its messages", () =>
    onPage(({ answer, events, pageDir, say, thread, write }) =>
      Effect.gen(function* () {
        const { id: parent } = yield* say("hm");
        const pick = (markup: string) => ({ text: `Pick:\n\n${markup}` });
        const refused = (reply: { readonly text: string }) =>
          thread.postReply(pageDir, { parent }, reply).pipe(
            Effect.flip,
            Effect.map(({ message }) => message),
          );

        assert.include(yield* refused(pick('<p id="flag-first">A</p>')), "flag-first");
        yield* answer(parent, { done: true, ...pick(options("q1", "a")) });
        assert.include(yield* refused(pick(options("q1", "b"))), "q1");
        assert.include(
          yield* refused(pick('<p id="q2">A</p><p id="q2">B</p>')),
          "duplicate ids",
        );
        assert.include(yield* refused(pick(options("lf-pick", "a"))), "lf- namespace");

        // The user's words claim no id, however they quote a tag.
        const quoted = yield* say('why not <lf-diagram id="quoted"> here?', parent);
        yield* answer(quoted.id, { done: true, ...pick(options("quoted", "a")) });

        yield* write(withInPlan('<p id="q1">stolen</p>'));
        const { errors } = yield* checkSource(pageDir, yield* events);
        assert.deepStrictEqual(
          errors.map((f) => [f.code, f.values["ids"]]),
          [["ids-taken-by-messages", ["q1"]]],
        );
      }),
    ),
  );

  it.live("signs each event with its own session, leaving the claim the hub's", () =>
    onPage(
      ({ env, events, pageDir, root, say }) =>
        Effect.gen(function* () {
          const claims = yield* Claims;
          const hub = (yield* (yield* Harnesses).fromEnv)!;
          yield* claims.publish(pageDir, yield* claims.prepare(hub, pageDir, root));
          const { id: parent } = yield* say("status?");
          const as = (session: string, agent: string) =>
            Effect.provide(sessionLayer(envOf(env.XDG_STATE_HOME, session, agent)));

          yield* Effect.gen(function* () {
            const thread = yield* Thread;
            const voice = yield* (yield* Harnesses).messageIdentity;
            yield* cmdReport(pageDir, "t-parser", "status", ["value=review"], {
              voice,
            });
            yield* thread.postAnswer(answerRef(pageDir, parent, "hub"), {
              done: true,
              text: "The work is ready.",
            });
          }).pipe(as("worker-1", "Indexer"));
          yield* Effect.gen(function* () {
            yield* (yield* Thread).postReply(pageDir, { parent }, { text: "running" });
          }).pipe(as("worker-2", "Crawler"));

          assert.deepStrictEqual(
            (yield* events)
              .filter((e) => ["version", "report", "reply"].includes(e.kind))
              .map((e) => [e.kind, e["agent"], e["session"]]),
            [
              ["version", "Hub", "hub"],
              ["report", "Indexer", "worker-1"],
              ["reply", "Indexer", "worker-1"],
              ["reply", "Crawler", "worker-2"],
            ],
          );
          const { claim } = (yield* claims.read(pageDir))!;
          assert.deepStrictEqual([claim.id, claim.agent], ["hub", "Hub"]);
          assert.strictEqual((yield* wholeState(pageDir)).agent, "Hub");
        }),
      {
        workPackage: true,
        session: "hub",
        agent: "Hub",
        html: withInPlan(
          '<lf-test-tasks id="tree"><lf-test-task id="t-parser" status="active">' +
            "<strong>Parser</strong></lf-test-task></lf-test-tasks>",
        ),
      },
    ),
  );

  it.live("takes an owed update in hand with a progress line, and still owes it", () =>
    onPage(
      ({ events, pageDir, root, say, thread }) =>
        Effect.gen(function* () {
          const claims = yield* Claims;
          const harness = (yield* (yield* Harnesses).fromEnv)!;
          yield* claims.publish(pageDir, yield* claims.prepare(harness, pageDir, root));
          yield* (yield* Sessions).promptTurn(harness.session, "turn-1");
          const { id } = yield* say("Check the schedule.");
          const reference = answerRef(pageDir, id, "worker");
          const progress = (text: string) =>
            thread.postAnswer(reference, { ephemeral: true, text });
          const running = wholeState(pageDir).pipe(
            Effect.map(({ workflows }) =>
              workflows.map((w) => [w.state, w.detail, w.task]),
            ),
          );

          const refused = yield* progress("The camera.\n\nThen the clock.").pipe(
            Effect.flip,
          );
          assert.include(refused.message, "reply event is invalid");

          const update = yield* progress("Checking the camera.");
          const asks = yield* thread
            .cmdEdit(pageDir, update.id, `Which?\n\n${options("camera", "a", "b")}`)
            .pipe(Effect.flip);
          assert.include(asks.message, "it cannot hold a widget");
          assert.isFalse("responds" in update);
          assert.strictEqual(startReading(update)?.item, id);
          assert.deepStrictEqual((yield* events).at(-1), update);
          assert.deepStrictEqual(yield* running, [
            ["running", "Checking the camera.", id],
          ]);
          yield* progress("Checking the clock.");
          assert.deepStrictEqual(yield* running, [
            ["running", "Checking the clock.", id],
          ]);

          yield* thread.postAnswer(reference, { done: true, text: "It works." });
          assert.deepStrictEqual(yield* running, []);
          // With nothing owed, progress takes nothing in hand and may run long.
          const later = yield* thread.postReply(
            pageDir,
            { parent: id },
            { ephemeral: true, text: "The clock drifts.\n\nWatching it." },
          );
          assert.isNull(startReading(later));
        }),
      { session: "worker" },
    ),
  );

  it.live("asks the user only through a declared question", () =>
    onPage(({ answer, pageDir, say, thread }) =>
      Effect.gen(function* () {
        const { id: parent } = yield* say("status?");
        yield* answer(parent, { done: true, text: "Complete." });
        const ask = (reply: { readonly question?: true }) =>
          thread.postReply(pageDir, { parent }, { text: "Which store?", ...reply });
        yield* ask({});
        const asking = yield* ask({ question: true });
        assert.deepStrictEqual(
          (yield* wholeState(pageDir)).work_lists.questions.map(({ id }) => id),
          [`message:${asking.id}`],
        );
      }),
    ),
  );

  it.live("shows an agent's edit in place of its words, whoever made it", () =>
    onPage(({ append, env, events, pageDir, thread }) =>
      Effect.gen(function* () {
        const root = yield* thread.cmdComment(pageDir, "Pending.", { title: "Index" });
        yield* thread.cmdEdit(pageDir, root.id, "Complete.");
        yield* thread.cmdEdit(pageDir, root.id, "Complete and verified.");
        const shown = threadState(pageDir, root.id).pipe(
          Effect.map(({ content }) =>
            content.map((m) => [m["message"], m["text"], Boolean(m["edited"])]),
          ),
        );
        assert.deepStrictEqual(yield* shown, [
          [root.id, "Complete and verified.", true],
        ]);
        assert.deepStrictEqual(
          (yield* events).slice(1).map((e) => [e.kind, e["text"]]),
          [
            ["comment", "Pending."],
            ["edit", "Complete."],
            ["edit", "Complete and verified."],
          ],
        );

        const unsigned = yield* append({
          kind: "reply",
          author: "agent",
          parent: root.id,
          revision: 1,
          text: "No session owns this.",
        });
        yield* Effect.gen(function* () {
          for (const { id } of [root, unsigned]) {
            const [edit] = yield* (yield* Thread).cmdEdit(pageDir, id, "Taken over.");
            assert.deepStrictEqual(
              [edit!["message"], edit!["session"]],
              [id, "worker-2"],
            );
          }
        }).pipe(Effect.provide(sessionLayer(envOf(env.XDG_STATE_HOME, "worker-2"))));
      }),
    ),
  );

  it.live("owes the user's rewrite, or their deletion, an answer", () =>
    onPage(({ answer, append, pageDir, say }) =>
      Effect.gen(function* () {
        const asked = yield* say("Chart 2024.");
        const rewrite = (text: string, base: string) =>
          append({ kind: "edit", message: asked.id, base, text });
        const owes = owed(pageDir).pipe(Effect.map((all) => all.map(([id]) => id)));
        yield* answer(asked.id, { done: true, text: "Charted 2024." });
        assert.deepStrictEqual(yield* owes, []);

        const edit = yield* rewrite("Chart 2025.", asked.id);
        assert.strictEqual(edit.attention, true);
        assert.deepStrictEqual(yield* owed(pageDir), [
          [edit.id, asked.id, { kind: "reply", parent: asked.id, responds: edit.id }],
        ]);
        const handed = yield* delivered(pageDir, edit);
        assert.deepStrictEqual(
          [handed.text, handed.was, handed.texts],
          ["Chart 2025.", "Chart 2024.", ["Chart 2025.", "Charted 2024."]],
        );
        assert.include(handed.told, "user rewrote");
        const settled = yield* answer(edit.id, { done: true, text: "Charted 2025." });
        assert.deepStrictEqual([settled.parent, settled.responds], [asked.id, edit.id]);
        assert.deepStrictEqual(yield* owes, []);

        yield* append({ kind: "resolve", thread: asked.id });
        const again = yield* rewrite("Chart both.", edit.id);
        assert.isNull((yield* wholeState(pageDir)).threads[0]!.resolved);
        assert.deepStrictEqual(yield* owes, [again.id]);

        // A question asked since the rewritten words stays the user's to answer.
        const asking = yield* answer(again.id, {
          question: true,
          text: "Which first?",
        });
        const typo = yield* rewrite("Chart both!", again.id);
        assert.strictEqual(
          (yield* wholeState(pageDir)).threads[0]!.leading,
          `message:${asking.id}`,
        );
        assert.deepStrictEqual(yield* owes, [typo.id]);

        const gone = yield* rewrite("", typo.id);
        assert.deepStrictEqual(yield* owes, [gone.id]);
        const deletion = yield* delivered(pageDir, gone);
        assert.deepStrictEqual(
          [deletion.text, deletion.was, deletion.texts[0]],
          ["", "Chart both!", ""],
        );
        assert.include(deletion.told, "deleted");
        assert.notInclude(deletion.told, "user rewrote");
        yield* answer(gone.id, { noReply: true });
        assert.deepStrictEqual(yield* owes, []);
      }),
    ),
  );

  it.live("rewrites the HTML in a message, and says where the user's answer went", () =>
    onPage(({ append, env, events, pageDir, write }) =>
      Effect.gen(function* () {
        const leaf = (...args: ReadonlyArray<string>) =>
          runMainCli(args, { env }).pipe(
            Effect.map(({ exitCode, stdout }) => {
              const printed = JSON.parse(stdout) as {
                readonly id: string;
                readonly records?: ReadonlyArray<{ readonly revision: number }>;
                readonly findings?: ReadonlyArray<{
                  readonly code: string;
                  readonly at?: string;
                  readonly values: { readonly kept?: boolean };
                }>;
              };
              return {
                ...printed,
                exitCode,
                told: (printed.findings ?? []).map((f) => [
                  f.code,
                  f.at,
                  f.values.kept,
                ]),
              };
            }),
          );
        const create = (text: string) =>
          leaf("thread", "create", pageDir, "--title=Ask", `--text=${text}`);
        const edit = (id: string, text: string) =>
          leaf("thread", "edit", pageDir, id, `--text=${text}`);
        const choose = (widget: string, detail: Record<string, unknown>) =>
          append({
            ...{ kind: "action", revision: 1, widget, verb: "choose", detail },
            answered: true,
          });
        const advice = (widget: string, kept: boolean) => [
          ["edit-answered-widget", `<lf-options id=${widget}>`, kept],
        ];
        const structure = events.pipe(Effect.map(threadStructure));

        const asked = yield* create(`Ship it?\n\n${options("ship", "now")}`);
        const chosen = yield* choose("ship", { value: ["ship-now"] });
        yield* write(PAGE.replace("<title>t</title>", "<title>Second</title>"));
        yield* cmdStamp(pageDir, "v2");

        const relabel = options("ship", "now", "later").replace(">now<", ">tonight<");
        const relabelled = yield* edit(asked.id, `Ship it?\n\n${relabel}`);
        assert.strictEqual(relabelled.records![0]!.revision, 2);
        assert.deepStrictEqual(relabelled.told, advice("ship", true));
        assert.isTrue((yield* structure).byId.has("ship-later"));

        // An answer in the user's own words rests on the widget alone.
        const route = yield* create(`Which route?\n\n${options("route", "a")}`);
        yield* choose("route", { value: [], words: ["Mine"] });
        const reworded = yield* edit(route.id, `Which?\n\n${options("route", "b")}`);
        assert.deepStrictEqual(reworded.told, advice("route", true));

        for (const text of [`Ship it?\n\n${options("ship", "later")}`, "Withdrawn."]) {
          assert.deepStrictEqual(
            (yield* edit(asked.id, text)).told,
            advice("ship", false),
          );
        }
        assert.isFalse((yield* structure).ids.has("ship"));
        const said = (yield* events).find((e) => e.id === chosen.id)!;
        assert.deepStrictEqual(actionSummary(said as EventMap["action"]), {
          form: "choice",
          chosen: ["now"],
        });

        // The ids stay the message's own, for it to take back and no other to take.
        const taken = yield* create(`Ship it?\n\n${options("ship", "now")}`);
        assert.deepStrictEqual(
          [taken.exitCode, taken.findings![0]!.code],
          [1, "ids-taken"],
        );
        const restored = yield* edit(asked.id, `Ship it?\n\n${options("ship", "now")}`);
        assert.strictEqual(restored.exitCode, 0);

        const plain = yield* create("Which store?");
        const widened = yield* edit(plain.id, `Which?\n\n${options("store", "redis")}`);
        assert.deepStrictEqual([widened.exitCode, widened.told], [0, []]);
        assert.isTrue((yield* structure).fragments.get(plain.id)!.byId.has("store"));
        const before = yield* events;
        const clash = yield* edit(plain.id, `Which?\n\n${options("ship", "redis")}`);
        assert.deepStrictEqual(
          [clash.exitCode, clash.findings![0]!.code],
          [1, "ids-taken"],
        );
        assert.deepStrictEqual(yield* events, before);
      }),
    ),
  );

  it.live("edits by the live revision's contract while the next one is broken", () =>
    onPage(({ events, pageDir, thread }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { id } = yield* thread.cmdComment(pageDir, "Old.", { title: "Note" });
        yield* fs.makeDirectory(`${pageDir}/page`);
        yield* fs.writeFileString(`${pageDir}/page/registry.json`, "{");
        yield* thread.cmdEdit(pageDir, id, "Revised.");
        assert.strictEqual((yield* events).at(-1)!["text"], "Revised.");
      }),
    ),
  );

  it.live("refuses a message, whatever it holds, on a page with no layer.json", () =>
    onPage(({ answer, events, pageDir, say, thread }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { id } = yield* say("hm");
        yield* fs.remove(`${pageDir}/${LAYER_FILE}`);
        const before = yield* events;
        for (const post of [
          answer(id, { done: true, text: "See:" }),
          answer(id, { done: true, text: `See:\n\n${options("f", "a")}` }),
          thread.cmdComment(pageDir, "Still posts", { quote: "Ship dark", title: "N" }),
        ]) {
          const { message } = yield* Effect.flip(post);
          assert.include(message, "has no layer.json");
          assert.include(message, "run `leaf page init`");
        }
        assert.deepStrictEqual(yield* events, before);
      }),
    ),
  );

  it.live("reads a reaction as a message", () =>
    onPage(({ append, pageDir, thread }) =>
      Effect.gen(function* () {
        const react = (emoji: string, on = {}) =>
          append({ kind: "comment", revision: 1, emoji, ...on });
        const bare = yield* react("✂️", {
          anchor: { element: "plan", quote: "Ship dark" },
        });
        const { id: parent } = yield* react("❌");
        const reply = yield* thread.postReply(pageDir, { parent }, { text: "Which?" });
        assert.deepStrictEqual(
          (yield* wholeState(pageDir)).threads.map(({ id }) => id),
          [bare.id, parent],
        );
        const { content } = yield* threadState(pageDir, parent);
        assert.deepStrictEqual(
          content.map((m) => [m["message"], m["emoji"], m["text"]]),
          [
            [parent, "❌", undefined],
            [reply.id, undefined, "Which?"],
          ],
        );
      }),
    ),
  );

  // Each gesture the agent answered keeps its place once taken back, reading Deleted
  // with what it said. One nothing stands on leaves every reading.
  it.live("keeps a reaction's place once the agent has answered it", () =>
    onPage(({ append, events, pageDir, thread }) =>
      Effect.gen(function* () {
        const react = (emoji: string, on: Record<string, unknown>) =>
          append({ revision: 1, emoji, ...on });
        const reply = (parent: string, text: string) =>
          thread.postReply(pageDir, { parent }, { text });
        const mark = yield* react("✂️", {
          kind: "comment",
          anchor: { element: "plan", quote: "Ship dark" },
        });
        const answer = yield* reply(mark.id, "Which part is long?");
        const nod = yield* react("👍", { kind: "reply", parent: answer.id });
        const kept = yield* reply(nod.id, "Keeping that part.");
        const loose = yield* react("👍", { kind: "reply", parent: kept.id });
        yield* thread.cmdResolve(pageDir, loose.id);

        const undo = ({ id }: EventRecord) => append({ kind: "undo", undoes: id });
        const undone = [yield* undo(loose), yield* undo(nod), yield* undo(mark)];
        assert.isTrue(undone.every(({ attention }) => attention));
        const [, undoneNod, undoneMark] = undone;

        const folded = buildThreads(yield* events, { within: new Map() }).get(mark.id)!;
        const taken = ({ id, ts }: EventRecord, was: string) => ({ id, ts, was });
        assert.deepStrictEqual(
          folded.msgs.map((m) => [m.id, m.emoji, m.text, m.withdrawn]),
          [
            [mark.id, undefined, "", taken(undoneMark!, "✂️")],
            [answer.id, undefined, "Which part is long?", undefined],
            [nod.id, undefined, "", taken(undoneNod!, "👍")],
            [kept.id, undefined, "Keeping that part.", undefined],
          ],
        );
        assert.deepStrictEqual(unansweredUpdates(folded), []);
        assert.strictEqual(folded.resolved?.kind, "resolve");
        const { threads } = yield* wholeState(pageDir, { includeFinished: true });
        assert.deepStrictEqual(
          threads.map(({ id }) => id),
          [mark.id],
        );
      }),
    ),
  );

  it.live("keeps a message's place once the agent has answered it", () =>
    onPage(({ answer, append, events, pageDir, say }) =>
      Effect.gen(function* () {
        const asked = yield* say("Too long?");
        const which = yield* answer(asked.id, { question: true, text: "Which part?" });
        const said = yield* say("The rollout section.", which.id);
        const kept = yield* answer(said.id, { done: true, text: "Cutting it." });
        const loose = yield* say("And the appendix.", kept.id);
        const lone = yield* say("Typo here.");

        const undo = ({ id }: EventRecord) => append({ kind: "undo", undoes: id });
        const undone = [yield* undo(lone), yield* undo(loose), yield* undo(said)];
        assert.isTrue(undone.every(({ attention }) => attention));
        const { id, ts } = undone[2]!;

        const threads = buildThreads(yield* events, { within: new Map() });
        assert.deepStrictEqual([...threads.keys()], [asked.id]);
        const folded = threads.get(asked.id)!;
        assert.deepStrictEqual(
          folded.msgs.map((m) => [m.id, m.text, m.withdrawn]),
          [
            [asked.id, "Too long?", undefined],
            [which.id, "Which part?", undefined],
            [said.id, "", { id, ts, was: "The rollout section." }],
            [kept.id, "Cutting it.", undefined],
          ],
        );
        assert.deepStrictEqual(unansweredUpdates(folded), []);
        assert.deepStrictEqual(yield* owed(pageDir), []);
      }),
    ),
  );

  it.live("names a thread from its first words, and renames it when asked", () =>
    onPage(({ answer, pageDir, say, thread }) =>
      Effect.gen(function* () {
        const words = "I was wondering whether the workshop should use the terrace.";
        const root = yield* say(words);
        const title = wholeState(pageDir).pipe(
          Effect.map(({ threads }) => threads[0]!.title),
        );
        assert.isNull(yield* title);
        const reply = yield* answer(root.id, { done: true, text: "It works." });
        assert.strictEqual(reply["title"], words);
        yield* thread.postReply(
          pageDir,
          { parent: root.id },
          { text: "Check access." },
        );
        assert.strictEqual(yield* title, words);

        const [renamed] = yield* thread.cmdEdit(pageDir, root.id, undefined, {
          title: "Terrace access",
        });
        assert.deepStrictEqual(
          [renamed!.kind, renamed!["thread"], renamed!["title"], yield* title],
          ["thread_title", root.id, "Terrace access", "Terrace access"],
        );
        const batch = yield* withPageTransaction(pageDir, {}, (txn) =>
          Effect.flatMap(Delivery, ({ batchData }) =>
            batchData(pageDir, txn, [renamed!]),
          ),
        );
        const { messages, title: handed } = batch.threads[0]!;
        assert.strictEqual(handed, "Terrace access");
        assert.deepStrictEqual(
          (messages as ReadonlyArray<Record<string, unknown>>).map((m) => m["text"]),
          [words, "It works.", "Check access."],
        );
      }),
    ),
  );
});
